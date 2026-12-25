// Erweiterungen der Oberfläche: Teamdatei (gemeinsamer Datenstand), Rechnungen, Kalender,
// Projektverlauf und Werkstatt-Ansicht. Nur Methoden (keine Getter), damit sie sich in die
// Alpine-Komponente einmischen lassen.
import * as R from "./rechnen.js";
import { teamStand, stempeln, zusammenfuehren, uebernehmen, kanon } from "./abgleich.js";
import { auftragFesthalten } from "./ablauf.js";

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
    rechnungAnlegen(p, art, daten) {
      const k = this.kunde(p.kundeId);
      const faellig = new Date(); faellig.setDate(faellig.getDate() + R.zahl(this.db.werte.zahlungszielTage));
      const r = {
        id: id(), nr: this.nummer("rechnung"), art, projektId: p.id, projektNr: p.nr, betreff: p.betreff || p.titel, angebotNr: p.angebotNr || "",
        datum: heute(), leistungsdatum: this.neueRechnung.leistungsdatum || this.leistungsdatumVorschlag(p), faelligAm: `${faellig.getFullYear()}-${String(faellig.getMonth() + 1).padStart(2, "0")}-${String(faellig.getDate()).padStart(2, "0")}`, bezahltAm: "", storniert: false, stornoVon: "",
        kunde: k ? JSON.parse(JSON.stringify(k)) : null, mwstSatz: R.zahl(this.db.werte.mwst), abzuege: [], ...daten,
      };
      r.restNetto = r2(r.netto - r.abzuege.reduce((s, a) => s + a.netto, 0));
      r.mwst = r2(r.restNetto * r.mwstSatz / 100);
      r.brutto = r2(r.restNetto + r.mwst);
      this.db.rechnungen.unshift(r);
      this.verlauf(p, `${art} ${r.nr} erstellt`);
      this.melde(`${art} ${r.nr} erstellt.`);
      return this.db.rechnungen[0];
    },
    abschlagErstellen(p) {
      const prozent = R.zahl(this.neueRechnung.prozent);
      const netto = this.rech(p).netto;
      if (!p.kundeId) return this.melde("Bitte zuerst einen Kunden wählen.");
      if (!netto || prozent <= 0 || prozent > 100) return this.melde("Bitte Kalkulation und Prozentsatz prüfen.");
      const betrag = r2(netto * prozent / 100);
      const bisher = r2(this.abschlaegeVon(p).reduce((s, a) => s + a.netto, 0));
      if (r2(bisher + betrag) > netto) return this.melde(`Mit diesem Abschlag wäre mehr berechnet als die Auftragssumme (bisher ${this.euro(bisher)} von ${this.euro(netto)} netto).`);
      if (!confirm(`Abschlagsrechnung über ${this.euro(betrag)} netto erstellen? Rechnungen lassen sich danach nicht mehr ändern, nur stornieren.`)) return;
      const n = this.abschlaegeVon(p).length + 1;
      const r = this.rechnungAnlegen(p, "Abschlagsrechnung", { netto: betrag, positionen: [{ titel: `${n}. Abschlag (${this.fmt(prozent)} %) auf den Auftrag „${p.betreff || p.titel}“`, beschreibung: p.angebotNr ? `gemäß Angebot ${p.angebotNr}, Auftragssumme ${this.euro(netto)} netto` : `Auftragssumme ${this.euro(netto)} netto`, menge: 1, einzel: betrag, gesamt: betrag }] });
      this.druck = { art: "rechnung", id: r.id };
    },
    schlussErstellen(p) {
      const e = this.rech(p);
      if (!p.kundeId) return this.melde("Bitte zuerst einen Kunden wählen.");
      if (!e.netto) return this.melde("Die Kalkulation enthält noch keine Positionen.");
      const ab = this.abschlaegeVon(p);
      const art = ab.length ? "Schlussrechnung" : "Rechnung";
      if (r2(ab.reduce((s, a) => s + a.netto, 0)) > e.netto) return this.melde("Die Abschläge sind höher als die Auftragssumme. Bitte zuerst einen Abschlag stornieren oder die Kalkulation prüfen.");
      if (!confirm(`${art} über ${this.euro(e.netto)} netto erstellen? Rechnungen lassen sich danach nicht mehr ändern, nur stornieren.`)) return;
      const positionen = e.positionen.map((x) => ({ titel: x.position.titel, beschreibung: x.position.beschreibung, menge: x.stueck, einzel: x.einzel, gesamt: x.gesamt }));
      if (e.rabatt > 0) positionen.push({ titel: `Nachlass ${this.fmt(p.rabatt)} %`, beschreibung: "", menge: 1, einzel: -e.rabatt, gesamt: -e.rabatt });
      const r = this.rechnungAnlegen(p, art, { netto: e.netto, positionen, abzuege: ab.map((a) => ({ nr: a.nr, datum: a.datum, netto: a.netto })) });
      this.druck = { art: "rechnung", id: r.id };
    },
    rechnungStornieren(r) {
      if (r.storniert || r.art === "Stornorechnung") return;
      // Ein Abschlag, den eine gültige Schlussrechnung abzieht, bleibt stehen: sonst fehlt der Betrag am Ende ganz
      const schluss = r.art === "Abschlagsrechnung" && this.db.rechnungen.find((x) => x.projektId === r.projektId && !x.storniert && x.art === "Schlussrechnung" && (x.abzuege || []).some((a) => a.nr === r.nr));
      if (schluss) return this.melde(`Dieser Abschlag ist in der Schlussrechnung ${schluss.nr} abgezogen. Bitte zuerst die Schlussrechnung stornieren.`);
      if (!confirm(`Rechnung ${r.nr} stornieren? Es entsteht eine Stornorechnung mit eigener Nummer.`)) return;
      const p = this.db.projekte.find((x) => x.id === r.projektId);
      const s = { ...JSON.parse(JSON.stringify(r)), id: id(), nr: this.nummer("rechnung"), art: "Stornorechnung", datum: heute(), stornoVon: r.nr, bezahltAm: "", storniert: false, abzuege: (r.abzuege || []).map((a) => ({ ...a, netto: -a.netto })),
        positionen: r.positionen.map((x) => ({ ...x, einzel: -x.einzel, gesamt: -x.gesamt })), netto: -r.netto, restNetto: -r.restNetto, mwst: -r.mwst, brutto: -r.brutto };
      this.dialog = null;
      this.$nextTick(() => {
        r.storniert = true;
        this.db.rechnungen.unshift(s);
        if (p) this.verlauf(p, `Rechnung ${r.nr} storniert (${s.nr})`);
        this.melde(`Stornorechnung ${s.nr} erstellt.`);
      });
    },
    rechnungStatus(r) { return r.art === "Stornorechnung" ? "Storno" : r.storniert ? "storniert" : r.bezahltAm ? "bezahlt" : r.faelligAm < heute() ? "überfällig" : "offen"; },
    rechnungOffen(r) { return r.art !== "Stornorechnung" && !r.storniert && !r.bezahltAm; },
    offeneSumme() { return this.db.rechnungen.filter((r) => this.rechnungOffen(r)).reduce((s, r) => s + r.brutto, 0); },
    rechnungOeffnen(r) { this.dialog = { art: "rechnung", daten: r }; },
    rechnungDrucken(r) { this.dialog = null; this.druck = { art: "rechnung", id: r.id }; },
    druckRechnung() { return this.druck?.art === "rechnung" ? this.db.rechnungen.find((r) => r.id === this.druck.id) || null : null; },
    firmaVollstaendig() { const f = this.db.firma; return !!(f.iban && (f.steuernr || f.ustid)); },

    // =============== Verlauf, Aufwand ===============
    verlauf(p, text) { (p.verlauf ||= []).unshift({ zeit: new Date().toISOString(), text, wer: this.ich?.()?.name || "" }); if (p.verlauf.length > 200) p.verlauf.length = 200; },
    statusSetzen(p, s) {
      if (p.status === s) return;
      p.status = s;
      this.verlauf(p, `Status: ${s}`);
      // beim Auftrag festhalten, was beauftragt wurde: spätere Änderungen werden Nachträge
      if (this.db.status.indexOf(s) >= 2 && !p.auftragStand && (p.positionen || []).length) auftragFesthalten(this.db, p, heute());
      // zurück vor den Auftrag (z. B. versehentlich weitergeschaltet): wieder frei kalkulieren, solange kein Nachtrag ausgewiesen ist
      if (this.db.status.indexOf(s) < 2 && p.auftragStand && !(p.positionen || []).some((x) => x.nachtrag)) delete p.auftragStand;
      if (s === this.db.status.at(-1)) this.auftragAbschliessen(p);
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
      const montage = this.db.status.indexOf(p.status) >= 4;
      this.terminNeu(p);
      this.dialog.daten.art = montage ? "Montage" : this.db.status.indexOf(p.status) >= 2 ? "Fertigung" : "Aufmaß";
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
      if (!d.daten.titel.trim() || !d.daten.datum) return this.melde("Bitte Titel und Datum eintragen.");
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
    leistungsdatumVorschlag(p) { return (p?.abnahme?.unterschrieben && p.abnahme.datum) || heute(); },
    terminLoeschen(t) { this.db.termine = this.db.termine.filter((x) => x.id !== t.id); this.dialog = null; },
    alleTermine() {
      const ende = this.db.status.at(-1);
      // Steht die Montage schon als Termin mit Personen im Kalender, braucht es den Eintrag „Ganzes Team“ nicht noch einmal
      const geplant = (p) => this.db.termine.some((t) => t.projektId === p.id && t.art === "Montage" && t.datum <= p.montageTermin && (t.bis || t.datum) >= p.montageTermin);
      const montagen = this.db.projekte.filter((p) => p.montageTermin && p.status !== ende && !geplant(p)).map((p) => ({ id: "m" + p.id, fest: true, datum: p.montageTermin, zeit: "", titel: "Montage: " + p.titel, art: "Montage", person: "", projektId: p.id }));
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
    werkstatt() { return this.geraet.ansicht === "werkstatt" || this.rolle?.(this.ich?.())?.preise === false; },
    ansichtWerkstatt() { this.geraet.ansicht = "werkstatt"; this.geraetSpeichern(); this.route(); this.melde("Werkstatt-Ansicht: ohne Preise und Kalkulation."); },
    ansichtBuero() {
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
