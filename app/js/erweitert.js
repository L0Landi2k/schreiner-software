// Erweiterungen der Oberfläche: Teamdatei (gemeinsamer Datenstand), Rechnungen, Kalender,
// Projektverlauf und Werkstatt-Ansicht. Nur Methoden (keine Getter), damit sie sich in die
// Alpine-Komponente einmischen lassen.
import * as R from "./rechnen.js";
import { teamStand, stempeln, zusammenfuehren, uebernehmen, kanon } from "./abgleich.js";
import { auftragFesthalten, nachtragPruefen } from "./ablauf.js";
import * as B from "./belege.js";
import * as P from "./planung.js";
import * as AR from "./arten.js";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }; // Ortszeit, nicht UTC
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// kleiner Schlüssel-Wert-Speicher für das Datei-Handle (lässt sich nicht in localStorage ablegen)
function idb() {
  return new Promise((ok, fehler) => {
    const a = indexedDB.open("schreiner-plattform", 1);
    a.onupgradeneeded = () => a.result.createObjectStore("kv");
    a.onsuccess = () => ok(a.result);
    a.onerror = () => fehler(a.error);
  });
}
async function idbSetzen(k, v) { const d = await idb(); return new Promise((ok, f) => { const t = d.transaction("kv", "readwrite"); v === undefined ? t.objectStore("kv").delete(k) : t.objectStore("kv").put(v, k); t.oncomplete = ok; t.onerror = () => f(t.error); }); }
async function idbHolen(k) { const d = await idb(); return new Promise((ok, f) => { const q = d.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => ok(q.result); q.onerror = () => f(q.error); }); }
async function hash(text) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("schreiner-plattform:" + text));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const DATEITYP = [{ description: "Teamdatei der Schreiner-Plattform", accept: { "application/json": [".json"] } }];

/** Teamdatei als Datei auf dem PC (File System Access API). */
const dateiAblage = (h) => ({
  art: "datei", name: h.name, h,
  async marke() { return (await h.getFile()).lastModified; },
  async lesen() { return (await h.getFile()).text(); },
  async schreiben(text) { const w = await h.createWritable(); await w.write(text); await w.close(); return (await h.getFile()).lastModified; },
});

/** Teamdatei gelesen, aber kein gültiger Stand (halb geschrieben, abgeschnitten): kein Netzfehler. */
const defektFehler = () => Object.assign(new Error("Die Teamdatei ist beschädigt (kein vollständiger Datenstand)."), { defekt: true });
const DEFEKT_AB = 3; // so viele Leseversuche in Folge müssen scheitern, bevor das Neuschreiben angeboten wird
const DEFEKT_DAUER = new URLSearchParams(location.search).has("opfs") ? 0 : 20000; // und so lange muss es schon dauern (ms)

export function erweiterung(SCHLUESSEL, PROFIL, startBasis = null) {
  const HANDLE = "teamdatei" + PROFIL;
  // ablage = wo die Teamdatei liegt: Datei auf dem PC oder Microsoft 365 (cloud.js). Beide bieten marke(), lesen(), schreiben().
  // basis = Stand des letzten Abgleichs; liegt mit dem Datenstand zusammen im Gerätespeicher (speicher.js) und wird
  // nur in einer Transaktion mit ihm geschrieben.
  let ablage = null, basis = startBasis, laeuft = false, timer = null, gesehen = null, zuletzt = 0, defektZahl = 0, defektSeit = 0;

  return {
    // =============== Teamdatei ===============
    async teamStart() {
      this.team.unterstuetzt = "showOpenFilePicker" in window;
      const test = new URLSearchParams(location.search).get("opfs"); // nur für automatische Tests
      try {
        if (test) {
          const h = await (await navigator.storage.getDirectory()).getFileHandle(test, { create: true });
          setInterval(() => this.abgleichen(), 1500);
          if (!basis) return this.teamVerbinden(dateiAblage(h), true);
          return this.teamFortsetzen(dateiAblage(h));
        }
        setInterval(() => { if (!document.hidden) this.abgleichen(); }, 15000);
        const wach = () => { if (!document.hidden) this.abgleichen(false, true); };
        window.addEventListener("focus", wach);
        document.addEventListener("visibilitychange", wach);
        window.addEventListener("online", wach);
        if (this.geraet.cloud) return; // Microsoft 365: cloudStart() übernimmt nach der Anmeldung
        const h = (await idbHolen(HANDLE)) || null;
        if (!h) return;
        ablage = dateiAblage(h);
        Object.assign(this.team, { name: h.name, art: "datei" });
        const erlaubt = h.queryPermission ? await h.queryPermission({ mode: "readwrite" }) : "granted";
        if (erlaubt === "granted") { this.team.verbunden = true; this.abgleichen(); } else this.team.brauchtFreigabe = true;
      } catch (e) { console.warn("Teamdatei", e); }
    },
    async teamFreigeben() {
      try {
        if ((await ablage.h.requestPermission({ mode: "readwrite" })) === "granted") { this.team.brauchtFreigabe = false; this.team.verbunden = true; await this.abgleichen(); }
      } catch { this.melde("Freigabe nicht erteilt."); }
    },
    async teamNeu() {
      try { await this.teamVerbinden(dateiAblage(await window.showSaveFilePicker({ suggestedName: "schreiner-plattform-team.json", types: DATEITYP }))); }
      catch (e) { if (e.name !== "AbortError") this.melde("Teamdatei konnte nicht angelegt werden."); }
    },
    async teamOeffnen() {
      try { const [h] = await window.showOpenFilePicker({ types: DATEITYP }); await this.teamVerbinden(dateiAblage(h)); }
      catch (e) { if (e.name !== "AbortError") this.melde("Teamdatei konnte nicht geöffnet werden."); }
    },
    /** Erstes Verbinden: Der Stand der Teamdatei ersetzt den dieses Geräts. Liefert true bei Erfolg. */
    async teamVerbinden(a, still = false) {
      const text = await a.lesen();
      if (text.trim()) {
        let fern;
        try { fern = JSON.parse(text); } catch { fern = null; }
        if (!fern || !Array.isArray(fern.materialien) || !fern.werte) { this.melde("Diese Datei ist keine Teamdatei der Schreiner-Plattform."); return false; }
        const eigene = this.db.projekte.length + this.db.kunden.length;
        if (eigene && !still && kanon(teamStand(this.db).projekte.map((p) => p.id)) !== kanon((fern.projekte || []).map((p) => p.id)) && !confirm("Die Teamdatei enthält bereits Daten. Projekte und Kunden dieses Geräts werden durch den Teamstand ersetzt. Fortfahren?")) return false;
        uebernehmen(this.db, fern);
        basis = fern;
      } else basis = null;
      ablage = a; gesehen = null;
      if (!still && a.h) await idbSetzen(HANDLE, a.h).catch(() => {});
      Object.assign(this.team, { verbunden: true, brauchtFreigabe: false, anmelden: false, name: a.name, art: a.art });
      await this.abgleichen(true);
      if (!still) this.melde("Teamdatei verbunden.");
      return true;
    },
    /** Nach einem Neustart weiterarbeiten: Änderungen dieses Geräts bleiben erhalten und werden abgeglichen. */
    async teamFortsetzen(a) {
      ablage = a; gesehen = null;
      Object.assign(this.team, { verbunden: true, brauchtFreigabe: false, anmelden: false, name: a.name, art: a.art });
      await this.abgleichen(true);
    },
    async teamTrennen() {
      if (!confirm("Teamdatei trennen? Die Daten bleiben auf diesem Gerät und in der Datei erhalten.")) return;
      ablage = null; basis = null;
      await this.standSichern({ basis: null });
      await idbSetzen(HANDLE, undefined).catch(() => {});
      if (this.geraet.cloud) { delete this.geraet.cloud; this.geraetSpeichern(); }
      Object.assign(this.team, { verbunden: false, brauchtFreigabe: false, anmelden: false, name: "", art: "", zeit: null, status: "", fehler: "", defekt: false });
    },
    teamLaeuft() { return laeuft; },
    /** Ein anderes Fenster hat abgeglichen: dessen Basis gilt jetzt (gehört zum übernommenen Datenstand). */
    teamBasisSetzen(b) { basis = b; gesehen = null; },
    teamAnstossen() { if (this.srv?.aktiv) return this.serverAnstossen(); if (!this.team.verbunden) return; clearTimeout(timer); timer = setTimeout(() => this.abgleichen(), 1200); },
    /** erzwingen: Datei auf jeden Fall lesen. frisch: Wartezeit der Ablage (Microsoft 365) überspringen. */
    async abgleichen(erzwingen = false, frisch = false) {
      if (this.srv?.aktiv) return this.serverAbgleich();
      if (!ablage || !this.team.verbunden || laeuft) return;
      laeuft = true;
      let nochmal = false, uebernommen = null;
      try {
        // Ohne gemerkten Abgleichsstand gilt bei Unterschieden die Teamdatei (Stempel 0), Neues von hier bleibt erhalten.
        let lokal = stempeln(basis, teamStand(this.db), basis ? Date.now() : 0);
        const unveraendert = basis && kanon(lokal) === kanon(basis);
        if (!erzwingen && !frisch && unveraendert && Date.now() - zuletzt < (ablage.takt || 0)) return;
        zuletzt = Date.now();
        const marke = await ablage.marke();
        if (!erzwingen && unveraendert && marke === gesehen && !this.gs.fehler) { this.team.status = "ok"; this.team.zeit = new Date().toISOString(); return; }
        const text = await ablage.lesen();
        let fern = null;
        if (text.trim()) {
          // unvollständig synchronisierte Datei: Fehler, nächster Versuch. Bleibt es dabei, bietet das Büro das Neuschreiben an.
          try { fern = JSON.parse(text); } catch { throw defektFehler(); }
          if (!fern || typeof fern !== "object" || Array.isArray(fern)) throw defektFehler();
        }
        defektZahl = 0; defektSeit = 0; this.team.defekt = false;
        // Während des Abrufs kann weitergearbeitet worden sein: den Stand erst jetzt festhalten, damit
        // uebernehmen() keine Eingabe aus der Wartezeit überschreibt. Ab hier bis zum Übernehmen ohne Pause.
        lokal = stempeln(basis, teamStand(this.db), basis ? Date.now() : 0);
        const ziel = fern ? zusammenfuehren(lokal, fern, basis) : lokal;
        if (fern) {
          // Ab jetzt enthält der Datenstand den Teamstand. Bis Stand und neue Basis zusammen gesichert sind, schreibt
          // das Gerät den Datenstand nicht einzeln (sonst läge ein neuer Stand neben einer alten Basis).
          this.gsHalten();
          uebernehmen(this.db, ziel);
          uebernommen = fern;
        }
        gesehen = !fern || kanon(ziel) !== kanon(fern) ? await ablage.schreiben(JSON.stringify(ziel)) : marke;
        basis = ziel; uebernommen = null;
        // Erst wenn Datenstand und Basis auf dem Gerät liegen, gilt der Abgleich als abgeschlossen
        if (!(await this.standSichern({ basis: JSON.stringify(ziel) }))) { Object.assign(this.team, { status: "fehler", fehler: this.gs.fehler || "Auf diesem Gerät nicht gespeichert." }); return; }
        Object.assign(this.team, { zeit: new Date().toISOString(), status: "ok", fehler: "", anmelden: false });
        this.fotosAbgleichen?.();
      } catch (e) {
        if (uebernommen) {
          // Die Datei ließ sich nicht schreiben, ihr Stand ist aber schon übernommen: Der gelesene Stand ist jetzt der
          // gemeinsame Ausgangspunkt. Mit der alten Basis würden die fremden Änderungen als eigene, neue gestempelt.
          basis = uebernommen; gesehen = null;
          await this.standSichern({ basis: JSON.stringify(basis) });
        } else this.gsHalten(false);
        if (e.konflikt) nochmal = true; // jemand anderes hat gerade geschrieben: neu lesen und zusammenführen
        else {
          this.team.status = "fehler";
          this.team.fehler = String(e.message || e);
          if (e.defekt) {
            defektZahl++; defektSeit ||= Date.now();
            // nicht beim ersten Mal: OneDrive und Netzlaufwerke liefern kurzzeitig halbe Dateien
            if (defektZahl >= DEFEKT_AB && Date.now() - defektSeit >= Math.max(ablage?.takt || 0, DEFEKT_DAUER)) this.team.defekt = true;
          }
          if (e.anmelden) this.team.anmelden = true;
          if (e.name === "NotAllowedError" || e.name === "SecurityError") { this.team.verbunden = false; this.team.brauchtFreigabe = true; }
        }
      } finally { laeuft = false; }
      if (nochmal) setTimeout(() => this.abgleichen(true), 400 + Math.random() * 600);
    },
    /**
     * Selbstheilung: Die Teamdatei ist dauerhaft nicht lesbar (beschädigt). Das Büro schreibt sie aus dem Stand dieses
     * Geräts neu. Nie automatisch und nie bei bloßem Netzfehler; die anderen Geräte führen ihren Stand beim nächsten
     * Abgleich wieder dazu (je Datensatz, wie nach jeder überschriebenen Datei).
     */
    async teamNeuSchreiben() {
      if (this.werkstatt() || !ablage || !this.team.defekt || laeuft) return;
      if (!confirm(`Die Teamdatei „${this.team.name}“ ist beschädigt und lässt sich nicht lesen.\n\nSie wird jetzt aus dem Stand DIESES Geräts neu geschrieben. Was andere Geräte geändert und noch selbst gespeichert haben, kommt bei ihrem nächsten Abgleich wieder dazu. Was nur in der beschädigten Datei stand, ist verloren.\n\nTeamdatei neu schreiben?`)) return;
      laeuft = true;
      try {
        // Noch einmal lesen: Ist die Datei inzwischen wieder in Ordnung, wird ganz normal abgeglichen
        await ablage.marke();
        const text = await ablage.lesen();
        let heil = !text.trim();
        if (!heil) { try { const f = JSON.parse(text); heil = !!f && typeof f === "object" && !Array.isArray(f); } catch { heil = false; } }
        if (heil) { defektZahl = 0; defektSeit = 0; this.team.defekt = false; laeuft = false; this.melde("Die Teamdatei ist wieder lesbar. Es wird normal abgeglichen."); return this.abgleichen(true); }
        const lokal = stempeln(basis, teamStand(this.db), Date.now());
        gesehen = await ablage.schreiben(JSON.stringify(lokal));
        basis = lokal; defektZahl = 0; defektSeit = 0;
        const ok = await this.standSichern({ basis: JSON.stringify(lokal) });
        Object.assign(this.team, { defekt: false, zeit: new Date().toISOString(), status: ok ? "ok" : "fehler", fehler: ok ? "" : this.gs.fehler });
        this.melde("Teamdatei neu geschrieben.");
      } catch (e) {
        if (e.konflikt) { this.melde("Die Teamdatei wurde gerade von einem anderen Gerät geschrieben. Es wird neu abgeglichen."); setTimeout(() => this.abgleichen(true), 500); }
        else this.melde("Die Teamdatei ließ sich nicht schreiben: " + String(e.message || e));
      } finally { laeuft = false; }
    },
    teamText() {
      if (this.gs.fremd) return "In anderem Fenster geändert";
      if (this.gs.fehler) return "Nicht gespeichert";
      if (this.srv?.aktiv) {
        if (this.team.status === "fehler") return navigator.onLine === false ? "Offline, wird nachgeholt" : "Server nicht erreichbar";
        return "Abgeglichen" + (this.team.zeit ? " " + new Date(this.team.zeit).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "");
      }
      if (this.team.brauchtFreigabe) return "Teamdatei freigeben";
      if (this.team.anmelden) return "Bei Microsoft anmelden";
      if (!this.team.verbunden) return this.gespeichert ? "Auf diesem Gerät gespeichert" : "Speichert …";
      if (this.team.defekt) return "Teamdatei beschädigt";
      if (this.team.status === "fehler") return navigator.onLine === false ? "Offline, wird nachgeholt" : "Teamdatei nicht erreichbar";
      return "Team abgeglichen" + (this.team.zeit ? " " + new Date(this.team.zeit).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "");
    },

    // =============== Rechnungen ===============
    rechnungenVon(p) { return this.db.rechnungen.filter((r) => r.projektId === p.id); },
    abschlaegeVon(p) { return this.rechnungenVon(p).filter((r) => r.art === "Abschlagsrechnung" && !r.storniert); },
    hatSchluss(p) { return this.rechnungenVon(p).some((r) => (r.art === "Schlussrechnung" || r.art === "Rechnung") && !r.storniert); },
    /** Rechnung anlegen und festschreiben (Rechenweg und Kopie von Firma und Texten: belege.js). */
    rechnungAnlegen(p, art, daten) {
      const r = B.rechnungBauen(this.db, { id: id(), nr: this.nummer("rechnung"), art, projekt: p, kunde: this.kunde(p.kundeId), heute: heute(), leistungsdatum: this.neueRechnung.leistungsdatum || this.leistungsdatumVorschlag(p), daten });
      this.db.rechnungen.unshift(r);
      this.verlauf(p, `${art} ${r.nr} erstellt`);
      this.melde(`${art} ${r.nr} erstellt.`);
      return this.db.rechnungen[0];
    },
    /** Ohne Pflichtangaben (§ 14 UStG) und Bankverbindung keine Rechnung: sagen, was fehlt, und dorthin führen. */
    rechnungMoeglich() {
      const fehlt = B.firmaFehlt(this.db.firma);
      if (!fehlt.length) return true;
      this.melde(`Für Rechnungen fehlt in den Firmendaten: ${fehlt.join(", ")}.`);
      this.dialog = { art: "hinweis", titel: "Firmendaten unvollständig", text: `Für Rechnungen fehlt noch: ${fehlt.join(", ")}. Ohne diese Angaben ist eine Rechnung nicht gültig (§ 14 UStG) und der Kunde kann nicht überweisen.`, knopf: "Zu den Firmendaten", aktion: "zurFirma" };
      return false;
    },
    firmaFehlt() { return B.firmaFehlt(this.db.firma); },
    zurFirma() { this.dialog = null; this.einstTab = "firma"; this.gehe("einstellungen"); },
    async abschlagErstellen(p) {
      if (this.nrLaeuft) return;
      if (!p.kundeId) return this.melde("Bitte zuerst einen Kunden wählen.");
      if (!this.rechnungMoeglich()) return;
      const pruefen = (p) => B.abschlagDaten(p, this.rech(p).netto, this.neueRechnung.prozent, this.abschlaegeVon(p), this);
      let a = pruefen(p);
      if (a.fehler) return this.melde(a.fehler);
      if (!confirm(`Abschlagsrechnung über ${this.euro(a.betrag)} netto erstellen? Rechnungen lassen sich danach nicht mehr ändern, nur stornieren.`)) return;
      if (!(await this.nummerVorbereiten("rechnung"))) return;
      p = this.db.projekte.find((x) => x.id === p.id); // nach dem Abgleich frisch holen
      a = p ? pruefen(p) : { fehler: "Das Projekt gibt es nicht mehr." };
      if (a.fehler) return this.melde(a.fehler);
      const r = this.rechnungAnlegen(p, "Abschlagsrechnung", a.daten);
      const rid = r.id;
      await this.nummerMelden();
      this.druck = { art: "rechnung", id: rid };
    },
    async schlussErstellen(p) {
      if (this.nrLaeuft) return;
      if (!p.kundeId) return this.melde("Bitte zuerst einen Kunden wählen.");
      if (!this.rechnungMoeglich()) return;
      // Was seit dem Auftrag geändert und nicht als Nachtrag ausgewiesen ist, wird nicht still mit abgerechnet
      if (nachtragPruefen(this.db, p).offen) { this.dialog = { art: "abweichung", projektId: p.id }; return; }
      let s = B.schlussDaten(p, this.rech(p), this.abschlaegeVon(p), this);
      if (s.fehler) return this.melde(s.fehler);
      if (!confirm(`${s.art} über ${this.euro(s.daten.netto)} netto erstellen? Rechnungen lassen sich danach nicht mehr ändern, nur stornieren.`)) return;
      if (!(await this.nummerVorbereiten("rechnung"))) return;
      p = this.db.projekte.find((x) => x.id === p.id);
      if (!p || this.hatSchluss(p)) return this.melde("Zu diesem Projekt wurde inzwischen auf einem anderen Gerät eine Rechnung gestellt.");
      if (nachtragPruefen(this.db, p).offen) { this.dialog = { art: "abweichung", projektId: p.id }; return; }
      s = B.schlussDaten(p, this.rech(p), this.abschlaegeVon(p), this);
      if (s.fehler) return this.melde(s.fehler);
      const r = this.rechnungAnlegen(p, s.art, s.daten);
      const rid = r.id;
      await this.nummerMelden();
      this.druck = { art: "rechnung", id: rid };
    },
    /**
     * Vor dem Vergeben einer Rechnungs- oder Angebotsnummer: den Stand anderer Fenster und der Teamdatei holen, damit
     * zwei Geräte nicht dieselbe Nummer vergeben. Ist die Teamdatei nicht erreichbar, nur nach ausdrücklicher Bestätigung.
     */
    /** Eine eben vergebene Belegnummer sofort in die Teamdatei schreiben (und darauf warten), nicht erst nach der üblichen Wartezeit. */
    async nummerMelden(art = "rechnung") {
      if (!this.team.verbunden || this.srv?.aktiv) return;
      this.nrLaeuft = art;
      try {
        for (let i = 0; i < 100 && laeuft; i++) await new Promise((ok) => setTimeout(ok, 100));
        await this.abgleichen(true, true);
      } finally { this.nrLaeuft = ""; }
    },
    async nummerVorbereiten(art) {
      this.nrLaeuft = art;
      try {
        await this.gsFrisch?.();
        if (this.srv?.aktiv) return true; // der Server vergibt bei Doppeln selbst neu
        const eingerichtet = this.team.verbunden || this.team.brauchtFreigabe || this.team.anmelden || !!this.geraet.cloud;
        if (!eingerichtet) return true;
        if (this.team.verbunden) {
          for (let i = 0; i < 100 && laeuft; i++) await new Promise((ok) => setTimeout(ok, 100));
          await this.abgleichen(true, true);
        }
        if (this.team.verbunden && this.team.status === "ok") return true;
        const was = { angebot: "Angebotsnummer", projekt: "Projektnummer" }[art] || "Rechnungsnummer";
        return confirm(`Die Teamdatei ist gerade nicht erreichbar.\n\nOhne Verbindung kann dieselbe ${was} auf einem anderen Gerät vergeben werden. Trotzdem erstellen?`);
      } finally { this.nrLaeuft = ""; }
    },
    async rechnungStornieren(r) {
      if (r.storniert || r.art === "Stornorechnung" || this.nrLaeuft) return;
      // Ein Abschlag, den eine gültige Schlussrechnung abzieht, bleibt stehen: sonst fehlt der Betrag am Ende ganz
      const schluss = r.art === "Abschlagsrechnung" && this.db.rechnungen.find((x) => x.projektId === r.projektId && !x.storniert && x.art === "Schlussrechnung" && (x.abzuege || []).some((a) => a.nr === r.nr));
      if (schluss) return this.melde(`Dieser Abschlag ist in der Schlussrechnung ${schluss.nr} abgezogen. Bitte zuerst die Schlussrechnung stornieren.`);
      if (!confirm(`Rechnung ${r.nr} stornieren? Es entsteht eine Stornorechnung mit eigener Nummer.`)) return;
      const rid = r.id;
      if (!(await this.nummerVorbereiten("rechnung"))) return;
      r = this.db.rechnungen.find((x) => x.id === rid);
      if (!r || r.storniert) return this.melde("Diese Rechnung ist inzwischen storniert.");
      const p = this.db.projekte.find((x) => x.id === r.projektId);
      const s = B.stornoBauen(this.db, r, { id: id(), nr: this.nummer("rechnung"), heute: heute() });
      this.dialog = null;
      this.$nextTick(() => {
        r.storniert = true;
        this.db.rechnungen.unshift(s);
        if (p) this.verlauf(p, `Rechnung ${r.nr} storniert (${s.nr})`);
        const gezahlt = this.zlStand(r).guthaben;
        if (gezahlt > 0) this.dialog = { art: "hinweis", titel: "Zahlung erstatten oder verrechnen", text: `Auf die stornierte Rechnung ${r.nr} sind ${this.euro(gezahlt)} eingegangen. Bitte erstatten oder mit der neuen Rechnung verrechnen; die Zahlungen stehen weiter an der stornierten Rechnung.` };
        this.nummerMelden();
        this.melde(`Stornorechnung ${s.nr} erstellt.`);
      });
    },
    // Stand einer Rechnung folgt aus ihren Zahlungen (zahlungen.js, Oberfläche in zahlungsseite.js)
    rechnungStatus(r) { return this.zlStand(r).status; },
    rechnungOffen(r) { const s = this.zlStand(r); return s.zaehlt && !s.ausgeglichen; },
    offeneSumme() { return this.zlSummen().offen; },
    rechnungOeffnen(r) { this.dialog = { art: "rechnung", daten: r }; },
    rechnungDrucken(r) { this.dialog = null; this.druck = { art: "rechnung", id: r.id }; },
    druckRechnung() { return this.druck?.art === "rechnung" ? this.db.rechnungen.find((r) => r.id === this.druck.id) || null : null; },
    firmaVollstaendig() { return !B.firmaFehlt(this.db.firma).length; },

    // =============== Verlauf, Aufwand ===============
    /**
     * Eintrag in den Projektverlauf. extra.art = hinweis/aenderung/beleg/zeit (Filter im Reiter Akte, sonst aus dem
     * Text gelesen), extra.nurBuero = Eintrag nennt Beträge: Werkstatt-Ansicht und Server (rechte.py) lassen ihn weg.
     * Jeder Eintrag ist eine fachliche Änderung und setzt „Zuletzt geändert“.
     */
    verlauf(p, text, extra = {}) {
      const e = { zeit: new Date().toISOString(), text, wer: this.ich?.()?.name || "" };
      if (extra.art) e.art = extra.art;
      if (extra.nurBuero) e.nurBuero = true;
      (p.verlauf ||= []).unshift(e);
      if (p.verlauf.length > 200) p.verlauf.length = 200;
      p.geaendert = { zeit: e.zeit, wer: e.wer };
    },
    /** Liefert false, wenn vor dem Abschluss erst gefragt wird (offene Bestellung, Aufgabe oder Rechnung). */
    statusSetzen(p, s, { bestaetigt = false } = {}) {
      if (p.status === s) return true;
      const ziel = AR.statusKey(this.db, s), abAuftrag = AR.PHASEN.indexOf(ziel) >= AR.PHASEN.indexOf("auftrag");
      // Alternativ- und Bedarfspositionen: vor dem Auftrag wählt das Büro, was beauftragt ist (angebotseite.js)
      if (abAuftrag && !p.auftragStand && !bestaetigt && this.agWahlOffen(p).length) { this.agWahlDialog(p, s); return false; }
      if (ziel === "abgeschlossen" && !bestaetigt) {
        const offen = this.abschlussOffen(p);
        if (offen.length) { this.dialog = { art: "abschluss", projektId: p.id, titel: p.titel, status: s, offen }; return false; }
      }
      p.status = s;
      this.verlauf(p, `Status: ${s}`);
      this.checklistenAusloesen(p, s);
      // beim Auftrag festhalten, was beauftragt wurde: spätere Änderungen werden Nachträge
      if (abAuftrag && !p.auftragStand && R.zaehlPositionen(p).length) auftragFesthalten(this.db, p, heute());
      // zurück vor den Auftrag (z. B. versehentlich weitergeschaltet): wieder frei kalkulieren, solange kein Nachtrag ausgewiesen ist
      if (!abAuftrag && p.auftragStand && !(p.positionen || []).some((x) => x.nachtrag)) delete p.auftragStand;
      if (ziel === "abgeschlossen") { this.auftragAbschliessen(p); this.wartungNachAbschluss(p); }
      return true;
    },
    /** Status von Hand wählen (Leiste im Projekt): ohne das Rollen-Kennzeichen „löschen“ nur die Schritte der Werkstatt, vorwärts. */
    statusWaehlen(p, s) {
      if (p.status === s) return true;
      if (!this.statusErlaubt(p, s)) { this.melde(AR.statusVor(this.db, s, p.status) ? "Den Status zurücksetzen kann nur das Büro." : "Diesen Schritt setzt das Büro."); return false; }
      return this.statusSetzen(p, s);
    },
    stundenAlsPosition(p) {
      const std = this.istStunden(p);
      if (!std) return this.melde("Es sind noch keine Stunden gebucht.");
      p.positionen.push({ id: id(), titel: "Arbeiten nach Aufwand", beschreibung: `${this.fmt(std)} Stunden laut Zeiterfassung.`, stueck: 1, preisManuell: null, eingabe: null, zeilen: [{ id: id(), typ: "frei", name: "Arbeitszeit nach Aufwand", menge: 1, stunden: std, betrag: 0 }] });
      this.melde("Stunden als Position übernommen.");
      this.gehe("projekt", p.id, "kalkulation");
    },

    // =============== Kalender ===============
    terminNeu(projekt = null) { this.dialog = { art: "termin", neu: true, daten: { id: id(), datum: heute(), zeit: "", titel: "", art: "Termin", person: "", bis: "", stunden: "", projektId: projekt?.id || "", notiz: "" } }; },
    terminBearbeiten(t) { if (t.fest) return this.gehe("projekt", t.projektId, "akte"); this.dialog = { art: "termin", neu: false, daten: this.db.termine.find((x) => x.id === t.id) }; },
    /** Aus dem Projekt heraus einplanen: Art nach Phase, Titel steht schon da. */
    projektEinplanen(p) {
      const montage = AR.abPhase(this.db, p, "montage");
      this.terminNeu(p);
      this.dialog.daten.art = montage ? "Montage" : AR.abPhase(this.db, p, "auftrag") ? "Fertigung" : "Aufmaß";
      this.terminTitelAuto();
    },
    /** Titel aus Art und Projekt vorschlagen, solange niemand selbst einen getippt hat. */
    terminTitelAuto() {
      const d = this.dialog;
      if (!d?.neu || d.titelVonHand) return;
      const p = this.db.projekte.find((x) => x.id === d.daten.projektId);
      if (p) d.daten.titel = `${d.daten.art && d.daten.art !== "Termin" ? d.daten.art + ": " : ""}${p.titel}`;
    },
    terminPersonen() { const d = this.dialog; return d?.personen?.length ? d.personen : d?.daten?.person ? [d.daten.person] : []; },
    terminPersonUmschalten(name) {
      const d = this.dialog, liste = this.terminPersonen();
      d.personen = liste.includes(name) ? liste.filter((x) => x !== name) : [...liste, name];
      d.daten.person = d.personen[0] || "";
    },
    terminSpeichern() {
      const d = this.dialog;
      const fehler = B.terminFehler(d.daten);
      if (fehler) return this.melde(fehler);
      // Person an dem Tag abwesend (genehmigt): einmal warnen, nicht verbieten. Kollegen erfahren nur „abwesend“.
      const fehlt = P.terminTrifftAbwesenheit(this.db, d.daten, d.neu ? this.terminPersonen() : d.daten.person ? [d.daten.person] : []).join(", ");
      if (fehlt && d.abwGewarnt !== fehlt + d.daten.datum + (d.daten.bis || "")) { d.abwGewarnt = fehlt + d.daten.datum + (d.daten.bis || ""); d.abwWarnung = `${fehlt} ${fehlt.includes(",") ? "sind" : "ist"} in diesem Zeitraum abwesend. Trotzdem eintragen? Dann noch einmal auf „${d.neu ? "Anlegen" : "Fertig"}“.`; return; }
      const p = d.montage ? this.db.projekte.find((x) => x.id === d.daten.projektId) : null;
      // mehrere Personen gewählt: jede bekommt ihren eigenen Termin (eigene Zeile im Wochenplan, eigene Auslastung)
      const personen = d.neu || p ? this.terminPersonen() : [];
      const je = (extra = {}) => (personen.length > 1 ? personen.map((person) => ({ ...d.daten, ...extra, id: id(), person })) : [{ ...d.daten, ...extra }]);
      if (p) { p.montageTermin = d.daten.datum; this.verlauf(p, `Montage geplant am ${this.datum(d.daten.datum)}${personen.length ? " mit " + personen.join(", ") : ""}`); if (d.daten.person || d.daten.bis) this.db.termine.push(...je({ art: "Montage" })); }
      else if (d.neu) {
        this.db.termine.push(...je());
        // Montage im Kalender angelegt: Das Projekt kennt damit seinen Montagetermin (sonst fragt es weiter danach)
        const pm = d.daten.art === "Montage" ? this.db.projekte.find((x) => x.id === d.daten.projektId) : null;
        if (pm && !pm.montageTermin) { pm.montageTermin = d.daten.datum; this.verlauf(pm, `Montage geplant am ${this.datum(d.daten.datum)}${personen.length ? " mit " + personen.join(", ") : ""}`); }
      }
      if (d.neu && personen.length > 1) this.melde(`${personen.length} Personen eingeplant.`);
      this.dialog = null;
    },
    leistungsdatumVorschlag(p) { return (p?.abnahme?.unterschrieben && p.abnahme.datum) || p?.erledigt?.datum || heute(); },
    terminLoeschen(t) { this.db.termine = this.db.termine.filter((x) => x.id !== t.id); this.dialog = null; },
    alleTermine() {
      // Steht die Montage schon als Termin mit Personen im Kalender, braucht es den Eintrag „Ganzes Team“ nicht noch einmal
      const geplant = (p) => this.db.termine.some((t) => t.projektId === p.id && t.art === "Montage" && t.datum <= p.montageTermin && (t.bis || t.datum) >= p.montageTermin);
      const montagen = this.db.projekte.filter((p) => p.montageTermin && !AR.istAbgeschlossen(this.db, p) && !geplant(p)).map((p) => ({ id: "m" + p.id, fest: true, datum: p.montageTermin, zeit: "", titel: "Montage: " + p.titel, art: "Montage", person: "", projektId: p.id }));
      return [...montagen, ...this.db.termine].sort((a, b) => (a.datum + (a.zeit || "")).localeCompare(b.datum + (b.zeit || "")));
    },
    kalenderTage() {
      const ab = this.kalenderAlle ? "" : heute();
      const tage = new Map();
      for (const t of this.termineSichtbar()) if ((t.bis || t.datum) >= ab) (tage.get(t.datum) || tage.set(t.datum, []).get(t.datum)).push(t);
      return [...tage.entries()].map(([datum, termine]) => ({ datum, termine }));
    },
    tagName(d) {
      if (d === heute()) return "Heute";
      return new Date(d + "T12:00").toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });
    },
    kw(d) { const x = new Date(d + "T12:00"); x.setDate(x.getDate() + 4 - (x.getDay() || 7)); return Math.ceil(((x - new Date(x.getFullYear(), 0, 1)) / 864e5 + 1) / 7); },

    // =============== Werkstatt-Ansicht ===============
    // Ohne gewählte Person (neues Gerät) gilt die Ansicht ohne Preise, bis jemand gewählt ist (personFehlt in urlaubsseite.js)
    werkstatt() { return this.geraet.ansicht === "werkstatt" || this.rolle?.(this.ich?.())?.preise === false || !!this.personFehlt?.(); },
    ansichtWerkstatt() { this.geraet.ansicht = "werkstatt"; this.geraetSpeichern(); this.route(); this.melde("Werkstatt-Ansicht: ohne Preise und Kalkulation."); },
    ansichtBuero() {
      if (this.personFehlt()) return this.benutzerWahl();
      if (!this.db.pinHash) { this.geraet.ansicht = "buero"; this.geraetSpeichern(); return; }
      this.dialog = { art: "pin", eingabe: "" };
    },
    async pinPruefen() {
      if ((await hash(this.dialog.eingabe)) !== this.db.pinHash) return this.melde("PIN stimmt nicht.");
      const ziel = this.db.benutzer.find((b) => b.id === this.dialog.benutzerId);
      if (ziel) return this.benutzerAnwenden(ziel);
      this.geraet.ansicht = "buero"; this.geraetSpeichern(); this.dialog = null;
    },
    async pinSetzen() {
      const pin = (this.neuePin || "").trim();
      this.db.pinHash = pin ? await hash(pin) : "";
      this.neuePin = "";
      this.melde(pin ? "PIN gespeichert." : "PIN entfernt.");
    },
  };
}
