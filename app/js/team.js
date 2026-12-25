// Benutzer und Rollen je Gerät, Stempeluhr, Wochenplanung, Nachkalkulation, Scanner,
// Einrichtungsassistent und Einführung. Nur Methoden (keine Getter).
import * as R from "./rechnen.js";
import * as E from "./erkennen.js";
import * as P from "./planung.js";
import * as S from "./stunden.js";
import * as AR from "./arten.js";

const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }; // Ortszeit, nicht UTC
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };

/** Foto fürs Lesen verkleinern (Handyfotos sind unnötig groß). */
async function verkleinern(datei, max = 2200) {
  const bild = await createImageBitmap(datei);
  const f = Math.min(1, max / Math.max(bild.width, bild.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bild.width * f); c.height = Math.round(bild.height * f);
  c.getContext("2d").drawImage(bild, 0, 0, c.width, c.height);
  const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.86));
  return new Uint8Array(await blob.arrayBuffer());
}
const betragAus = (s) => R.zahl(String(s ?? "").replace(/[^\d.,-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, ""));

const WEGE = { neu: ["start", "firma", "team", "werte", "zusammen", "fertig"], dabei: ["start", "teamdatei", "ich", "fertig"] };

export function team() {
  return {
    // ---------- Benutzer und Rollen ----------
    ich() { return this.db.benutzer.find((b) => b.id === this.geraet.benutzerId) || null; },
    rolle(b) { return P.rolleVon(this.db, b); },
    rolleName(b) { return this.rolle(b)?.name || "ohne Rolle"; },
    siehtAlle() { const r = this.rolle(this.ich()); return !r || r.kalender === "alle"; },
    benutzerWahl() { this.dialog = { art: this.srv?.aktiv ? "zugang" : "benutzer" }; },
    // ---------- Anmeldung über Microsoft 365 (Person = Microsoft-Konto) ----------
    msAnmeldung() { return !!(this.db.outlook.anmeldung && this.outlookBereit()); },
    kontoBenutzer(konto = this.geraet.msKonto) {
      const k = String(konto || "").trim().toLowerCase();
      return k ? this.db.benutzer.find((b) => String(b.konto || "").trim().toLowerCase() === k) || null : null;
    },
    /** Nach der Microsoft-Anmeldung (frisch): die Person zum Konto wird die Person dieses Geräts.
     *  Sonst (Start, Token-Erneuerung) nur, wenn noch niemand gewählt ist: niemand wird mitten in der Arbeit umgeschaltet. */
    kontoUebernehmen(frisch = false) {
      if (!this.msAnmeldung() || (!frisch && this.ich())) return;
      const b = this.kontoBenutzer();
      if (b && b.id !== this.geraet.benutzerId) this.benutzerAnwenden(b);
    },
    msKontoWechseln(hinweis = "") {
      // geraet.msKonto ist das zuletzt von Microsoft bestätigte Konto. Der Wunsch ist nur ein Hinweis für die
      // Anmeldeseite, sonst würde schon das Abbrechen der Anmeldung zur anderen Person führen.
      delete this.geraet.msKonto;
      if (hinweis) this.geraet.msHinweis = hinweis; else delete this.geraet.msHinweis;
      this.geraetSpeichern();
      this.outlookAbmelden();
      this.outlookAnmelden(this.msZwecke().includes("datei") || this.geraet.cloud ? "datei" : "mail");
    },
    benutzerSetzen(b) {
      // Mit Microsoft-Anmeldung: Personen mit hinterlegtem Konto nur über ihr eigenes Konto
      if (this.msAnmeldung() && String(b.konto || "").trim()) {
        const mich = this.kontoBenutzer();
        if (mich?.id === b.id) return this.benutzerAnwenden(b);
        this.dialog = { art: "konto", benutzer: b };
        return;
      }
      // Wechsel von der Ansicht ohne Preise in eine mit Preisen nur mit der Büro-PIN
      if (this.rolle(b)?.preise && this.db.pinHash && this.werkstatt()) { this.dialog = { art: "pin", eingabe: "", benutzerId: b.id }; return; }
      this.benutzerAnwenden(b);
    },
    benutzerAnwenden(b) {
      this.geraet.benutzerId = b.id;
      this.geraet.ansicht = this.rolle(b)?.preise === false ? "werkstatt" : "buero";
      this.geraetSpeichern();
      this.dialog = null;
      this.route();
      if (!this.geraet.tour?.[b.id] && !this.assistent) this.tourStart();
    },
    benutzerNeu() {
      // Die erste Person eines leeren Betriebs ist, wer gerade einrichtet: Büro-Rolle und Person dieses Geräts.
      // Weitere Personen starten ohne Preise (erste Rolle ohne Preise, die nicht „nur Zeiten“ ist).
      const erste = !this.db.benutzer.some((b) => b.name && b.name.trim()) && !this.ich();
      const ohne = this.db.rollen.find((r) => !r.preise && !r.nurZeiten);
      const b = { id: id(), name: "", rolle: (erste ? this.db.rollen.find((r) => r.preise) : ohne)?.id || this.db.rollen[0]?.id || "", wochenstunden: R.zahl(S.wochenSoll(S.regeln(this.db))) };
      this.db.benutzer.push(b);
      if (erste) { this.geraet.benutzerId = b.id; this.geraet.ansicht = "buero"; this.geraetSpeichern(); }
    },
    benutzerLoeschen(b) {
      if (!confirm(`„${b.name || "Benutzer"}“ entfernen? Gebuchte Zeiten und Termine bleiben erhalten.`)) return;
      this.db.benutzer = this.db.benutzer.filter((x) => x.id !== b.id);
      if (this.geraet.benutzerId === b.id) { this.geraet.benutzerId = ""; this.geraetSpeichern(); }
    },
    rolleNeu() { this.db.rollen.push({ id: id(), name: "Neue Rolle", preise: false, kalender: "eigene" }); },
    rolleLoeschen(r) {
      if (this.db.benutzer.some((b) => b.rolle === r.id)) return this.melde("Diese Rolle ist noch Benutzern zugeordnet.");
      this.db.rollen = this.db.rollen.filter((x) => x.id !== r.id);
    },

    // ---------- Stempeluhr ----------
    meineUhr() { return this.geraet.benutzerId ? this.db.uhren.find((u) => u.benutzerId === this.geraet.benutzerId) || null : null; },
    uhrText(u) { return P.uhr(P.dauerStunden(u, this.jetzt)); },
    uhrProjekt(u) { return this.db.projekte.find((p) => p.id === u.projektId) || null; },
    uhrTitel(u) { const p = this.uhrProjekt(u); return p ? `${p.titel} · ${this.kundeName(p.kundeId)}` : "Ohne Auftrag"; },
    uhrProjekte() {
      const offen = (p) => !AR.istAbgeschlossen(this.db, p), auftrag = (p) => Number(AR.abPhase(this.db, p, "auftrag"));
      if (this.nurZeiten()) return this.nzProjekte().filter(offen);
      return this.db.projekte.filter(offen).sort((a, b) => auftrag(b) - auftrag(a));
    },
    uhrStart(projektId = this.uhr.projektId, gruppe = this.uhr.gruppe) {
      const ich = this.ich();
      if (!ich) { this.melde("Bitte zuerst auswählen, wer an diesem Gerät arbeitet."); return this.benutzerWahl(); }
      const laeuft = this.meineUhr();
      if (laeuft) { this.uhrStop(laeuft, true); if (this.db.uhren.some((x) => x.id === laeuft.id)) return; }
      const uhrNeu = { id: id(), benutzerId: ich.id, person: ich.name, projektId: projektId || "", gruppe: gruppe || "", start: new Date().toISOString(), pauseMs: 0, pauseSeit: null };
      // Feierabend schon eingetragen (Ende liegt noch vor uns): auch die neue Uhr endet dann von selbst
      const fa = this.meinFeierabend?.();
      if (fa?.art === "arbeit" && fa.ende) { const bis = new Date(`${fa.datum}T${fa.ende}`).getTime(); if (bis > Date.now()) uhrNeu.endetUm = new Date(bis).toISOString(); }
      this.db.uhren.push(uhrNeu);
      this.jetzt = Date.now();
      this.uhr.projektId = projektId || "";
      this.melde("Zeit läuft.");
    },
    uhrPause(u = this.meineUhr()) {
      if (!u) return;
      if (u.pauseSeit) { u.pauseMs = R.zahl(u.pauseMs) + (Date.now() - new Date(u.pauseSeit).getTime()); u.pauseSeit = null; }
      else u.pauseSeit = new Date().toISOString();
      this.jetzt = Date.now();
    },
    /** Uhr anhalten und die Zeit beim Projekt und beim Benutzer buchen. */
    uhrStop(u = this.meineUhr(), still = false, bisMs = null) {
      if (!u) return;
      // bisMs: Ende von außen (Feierabend eingetragen), nie vor dem Start und nie in der Zukunft
      const ende = bisMs && bisMs > new Date(u.start).getTime() ? Math.min(bisMs, Date.now()) : Date.now();
      let std = P.dauerStunden(u, ende);
      // Vergessene Uhr: immer nachfragen (auch beim stillen Beenden), nur nicht bei festem Ende durch den Feierabend
      if (std > 12 && !bisMs) {
        const eingabe = prompt(`Die Uhr${u.benutzerId !== this.geraet.benutzerId ? " von " + u.person : ""} läuft seit ${this.fmt(std, 1)} Stunden. Wie viele Stunden sollen gebucht werden?`, "8");
        if (eingabe === null) return;
        std = R.zahl(eingabe);
      }
      std = std > 0 ? P.rundeStunden(std, this.db.werte.zeitRundung) : 0;
      this.db.uhren = this.db.uhren.filter((x) => x.id !== u.id);
      if (std <= 0) return;
      const p = this.uhrProjekt(u);
      // Feste id aus der Uhr: beenden zwei Geräte dieselbe Uhr, führt der Abgleich zusammen statt doppelt zu buchen
      this.db.zeiten.unshift({ id: "z" + u.id, projektId: u.projektId, datum: P.ortsDatum(u.start), person: u.person, benutzerId: u.benutzerId, stunden: std, taetigkeit: u.gruppe || "Arbeit", gruppe: u.gruppe || "", quelle: "Stempeluhr", von: u.start, bis: new Date(ende).toISOString() });
      if (p) this.verlauf(p, `${u.person}: ${this.fmt(std)} Std. ${u.gruppe || "Arbeit"} gebucht`);
      if (!still) this.melde(`${this.fmt(std)} Std. gebucht${p ? " auf " + p.titel : ""}.`);
    },
    teamUhren() { return this.siehtAlle() ? this.db.uhren.filter((u) => u.benutzerId !== this.geraet.benutzerId) : []; },
    heuteStunden() { const ich = this.ich(); return ich ? this.db.zeiten.filter((z) => z.datum === heute() && (z.benutzerId === ich.id || z.person === ich.name)).reduce((s, z) => s + R.zahl(z.stunden), 0) : 0; },

    // ---------- Nachkalkulation ----------
    nachkalk(p) { return P.nachkalkulation(this.db, p); },
    /** Beim Abschluss: laufende Uhren buchen und Soll/Ist festhalten. */
    auftragAbschliessen(p) {
      for (const u of this.db.uhren.filter((x) => x.projektId === p.id)) this.uhrStop(u, true);
      const n = this.nachkalk(p);
      p.nachkalkulation = { datum: new Date().toISOString(), stundenSoll: n.stundenSoll, stundenIst: n.stundenIst, materialSoll: n.materialSoll, materialIst: n.materialIst, netto: n.netto, geplant: n.geplant, ergebnis: n.ergebnis, abweichung: n.abweichung, material: JSON.parse(JSON.stringify(n.material)) };
      this.verlauf(p, `Nachkalkulation festgehalten: ${this.fmt(n.stundenIst, 1)} von ${this.fmt(n.stundenSoll, 1)} Std.`);
      if (!this.werkstatt()) this.melde("Auftrag abgeschlossen. Die Nachkalkulation steht im Projekt.");
    },

    // ---------- Kalender: Wochenplanung ----------
    termineSichtbar() { return P.sichtbareTermine(this.db, this.alleTermine(), this.ich()); },
    wocheMontag() { return P.montag(heute(), this.kalenderWoche); },
    wochenplan() { return P.wochenplan(this.db, this.termineSichtbar(), this.wocheMontag(), this.ich()); },
    wocheTitel() {
      const tage = P.wochentage(this.wocheMontag(), 5), f = (d) => new Date(d + "T12:00").toLocaleDateString("de-DE", { day: "numeric", month: "long" });
      return `KW ${this.kw(tage[0])} · ${f(tage[0])} bis ${f(tage[4])}`;
    },
    tagKurz(d) { return new Date(d + "T12:00").toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "numeric" }); },
    istHeute(d) { return d === heute(); },
    terminFuer(datum, name) { this.terminNeu(); Object.assign(this.dialog.daten, { datum, person: name || "" }); },
    terminStunden(t) { return P.terminStunden(this.db, t); },
    auslastungKlasse(z) { return z.prozent > 100 ? "ueber" : z.prozent >= 85 ? "voll" : ""; },

    // ---------- Scanner (Handykamera) und Belege ----------
    async scanDatei(ev) {
      const datei = ev.target.files[0];
      ev.target.value = "";
      if (!datei) return;
      if (!this.db.ki.schluessel) { this.melde("Zum Lesen von Fotos braucht es den KI-Schlüssel. Bitte oben eintragen."); return; }
      this.postStatus.laeuft = true;
      try {
        const bytes = datei.type === "application/pdf" ? new Uint8Array(await datei.arrayBuffer()) : await verkleinern(datei);
        const daten = await this.kiBeleg(bytes, datei.type === "application/pdf" ? "application/pdf" : "image/jpeg");
        if (!daten) throw new Error("Der Scan konnte nicht gelesen werden.");
        const hinweis = { quelle: "Scan", datei: datei.name || "Foto", absender: daten.absender || "", betreff: daten.kommission || "" };
        const text = [daten.absender, daten.nummer ? "Lieferschein Nr. " + daten.nummer : "", daten.datum, daten.kommission ? "Kommission: " + daten.kommission : "", daten.kunde ? "Kommission: " + daten.kunde : "", daten.text].filter(Boolean).join("\n");
        const l = /liefer/i.test(daten.art || "") ? this.lieferscheinAusText(text, hinweis) : null;
        if (l) { this.melde(l.status === "zugeordnet" ? `Lieferschein gelesen und zugeordnet: ${this.lieferscheinZiel(l)}.` : "Lieferschein gelesen. Bitte die Zuordnung kurz prüfen."); if (l.status !== "zugeordnet") this.lieferscheinOeffnen(l); }
        else this.belegAnlegen(daten, "Scan");
      } catch (e) { this.melde("Scan fehlgeschlagen: " + String(e.message || e).slice(0, 90)); }
      this.postStatus.laeuft = false;
    },
    /** Foto oder PDF mit dem eigenen KI-Schlüssel lesen und die Kopfdaten strukturiert zurückgeben. */
    async kiBeleg(bytes, typ) {
      const ki = this.db.ki, quelle = { type: "base64", media_type: typ, data: b64(bytes) };
      const frage = 'Lies diesen Beleg einer Schreinerei (Lieferschein, Rechnung, Quittung oder Auftragsbestätigung). Antworte nur mit einem JSON-Objekt mit genau diesen Feldern: "art" (Lieferschein, Rechnung, Quittung, Auftragsbestätigung oder Sonstiges), "absender" (Firma, die den Beleg ausgestellt hat), "nummer" (Belegnummer), "datum" (TT.MM.JJJJ), "betrag" (Gesamtbetrag brutto als Zahl mit Punkt, sonst null), "kommission" (Kommission, Bauvorhaben oder Bestellnummer, sonst leer), "kunde" (genannter Endkunde oder Name in der Kommission, sonst leer), "text" (alle Artikelzeilen wörtlich, je Zeile: Artikelnummer, Bezeichnung, Menge mit Einheit). Was nicht lesbar ist, bleibt leer. Nichts erfinden.';
      const antwort = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": ki.schluessel, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
        body: JSON.stringify({ model: ki.modell, max_tokens: 4000, messages: [{ role: "user", content: [typ === "application/pdf" ? { type: "document", source: quelle } : { type: "image", source: quelle }, { type: "text", text: frage }] }] }),
      });
      const d = await antwort.json();
      if (!antwort.ok) throw new Error(d?.error?.message || antwort.status);
      if (d.stop_reason === "refusal") return null;
      const roh = (d.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
      try { return JSON.parse((roh.match(/\{[\s\S]*\}/) || [])[0]); } catch { return null; }
    },
    belegAnlegen(daten, quelle = "Datei") {
      const z = E.belegZuordnen(this.db, daten);
      const dm = String(daten.datum || "").match(/(\d{1,2})\.(\d{1,2})\.(20\d{2})/);
      const art = ["Rechnung", "Quittung", "Auftragsbestätigung", "Lieferschein"].find((a) => new RegExp(a.slice(0, 6), "i").test(daten.art || "")) || "Sonstiges";
      const b = { id: id(), art, absender: daten.absender || "", nummer: String(daten.nummer || ""), datum: dm ? `${dm[3]}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}` : heute(), betrag: typeof daten.betrag === "number" ? daten.betrag : betragAus(daten.betrag), projektId: z.projektId, lieferantId: z.lieferantId, zaehlt: art === "Quittung", sicher: z.sicher && !!z.projektId, quelle, eingang: new Date().toISOString(), notiz: "" };
      this.db.belege.unshift(b);
      const neu = this.db.belege[0], p = this.db.projekte.find((x) => x.id === neu.projektId);
      if (p && neu.sicher) this.verlauf(p, `${art} ${neu.nummer} von ${neu.absender || "unbekannt"} abgelegt`);
      if (this.werkstatt()) { this.melde(`${art} gelesen und an das Büro übergeben.`); return neu; }
      this.melde(p && neu.sicher ? `${art} abgelegt bei ${p.titel}.` : `${art} gelesen. Bitte das Projekt wählen.`);
      if (!(p && neu.sicher)) this.belegOeffnen(neu);
      return neu;
    },
    /** Rechnung aus PDF-Text ohne KI: Nummer, Datum und Betrag über feste Muster. */
    belegAusText(text, datei = "") {
      if (!/rechnung|quittung|kassenbon|auftragsbest/i.test(text)) return null;
      const zeilen = text.split(/\r?\n/).map((z) => z.trim()).filter(Boolean);
      const betrag = (text.match(/(?:gesamtbetrag|rechnungsbetrag|endbetrag|zu zahlen|summe brutto|gesamt)[^\d\n]{0,25}([\d.]+,\d{2})/i) || [])[1];
      return this.belegAnlegen({
        art: /auftragsbest/i.test(text) ? "Auftragsbestätigung" : /quittung|kassenbon/i.test(text) ? "Quittung" : "Rechnung",
        absender: zeilen[0] || datei, nummer: (text.match(/(?:Rechnung|Beleg|Auftrag)s?[\s.-]*(?:Nr\.?|Nummer)[\s.:#-]*([A-Z0-9][\w/-]{2,})/i) || [])[1] || "",
        datum: (text.match(/\b\d{1,2}\.\d{1,2}\.20\d{2}\b/) || [])[0] || "", betrag: betrag || null,
        kommission: zeilen.filter((z) => /komm(ission)?\b|bauvorhaben|\bbv\b|objekt|ihr zeichen/i.test(z)).join(" "), text,
      });
    },
    belegOeffnen(b) { this.dialog = { art: "beleg", daten: b }; },
    belegLoeschen(b) { if (!confirm("Diesen Beleg löschen?")) return; this.dialog = null; this.$nextTick(() => (this.db.belege = this.db.belege.filter((x) => x.id !== b.id))); },
    belegeOffen() { return this.db.belege.filter((b) => !b.projektId && !b.erledigt).length; },
    projektBelege(p) { return this.db.belege.filter((b) => b.projektId === p.id); },
    belegTitel(b) { return [b.art, b.nummer, b.absender].filter(Boolean).join(" · "); },

    // ---------- Einrichtungsassistent ----------
    assistentPruefen() { if (!this.db.meta.eingerichtet && !this.geraet.assistent && !this.db.projekte.length) this.assistentStart(); },
    assistentBei(schritt) { this.assistent = { weg: "dabei", schritt: Math.max(1, WEGE.dabei.indexOf(schritt)) }; },
    assistentStart() { this.assistent = { weg: "neu", schritt: 0 }; },
    assistentSchritt() { return WEGE[this.assistent.weg][this.assistent.schritt]; },
    assistentAnzahl() { return WEGE[this.assistent.weg].length; },
    assistentWeg(weg) { this.assistent.weg = weg; this.assistent.schritt = 1; if (weg === "neu" && !this.db.benutzer.length) this.benutzerNeu(); },
    assistentWeiter() {
      const s = this.assistentSchritt();
      if (s === "team" && !this.db.benutzer.some((b) => b.name.trim())) return this.melde("Bitte mindestens eine Person eintragen.");
      if ((s === "team" || s === "ich") && !this.ich()) return this.melde("Bitte wählen, wer an diesem Gerät arbeitet.");
      if (s === "teamdatei" && !this.team.verbunden) return this.melde("Bitte zuerst die Teamdatei öffnen.");
      this.assistent.schritt = Math.min(this.assistent.schritt + 1, this.assistentAnzahl() - 1);
    },
    assistentZurueck() { this.assistent.schritt = Math.max(0, this.assistent.schritt - 1); },
    assistentIch(b) {
      // Rolle mit Preisen und es gibt eine Büro-PIN (bestehender Betrieb): nur mit PIN, wie bei der Benutzerwahl
      if (this.rolle(b)?.preise && this.db.pinHash && this.geraet.benutzerId !== b.id && this.werkstatt()) { this.dialog = { art: "pin", eingabe: "", benutzerId: b.id }; return; }
      this.geraet.benutzerId = b.id; this.geraet.ansicht = this.rolle(b)?.preise === false ? "werkstatt" : "buero"; this.geraetSpeichern(); },
    assistentEnde(beispiel = false) {
      if (this.assistent?.weg === "neu" && this.assistentSchritt() === "fertig") this.db.meta.eingerichtet = true; // Überspringen lässt den Hinweis auf der Startseite stehen
      this.geraet.assistent = true;
      this.geraetSpeichern();
      this.assistent = null;
      if (beispiel) this.beispielLaden();
      this.route();
      if (this.ich()) this.tourStart();
    },

    // ---------- Einführung je Benutzer ----------
    tourKarten() {
      // 5-Minuten-Einführung: ein Auftrag von der Anfrage bis zur Rechnung, je Rolle
      const buero = [
        { icon: "home", titel: "Heute", text: "Die Startseite sagt dir, was heute dran ist: Angebote nachfassen, Material bestellen, Montage planen, Mängel beheben. Jede Zeile hat einen Knopf für den nächsten Schritt.", link: "#/start" },
        { icon: "camera", titel: "Aufmaß beim Kunden", text: "Im Projekt unter „Aufmaß“ auf „Zeichnen“: Raum skizzieren (Wände werden von selbst gerade), Maße eintippen oder per Bluetooth-Laser übernehmen, Fotos aufs Blatt legen und bemaßen, Notizen mit der Hand. Im Büro wird daraus mit „Kalkulieren“ die Position.", link: "#/projekte" },
        { icon: "zap", titel: "Schnellpreis und Bibliothek", text: "Maße eingeben, Preis ablesen. Oder fertige Bausteine wie Unterschrank, Innentür und Fensterbank mit Text aus der Bibliothek einfügen. Alle Werte änderst du unter Kalkulationswerte.", link: "#/schnellpreis" },
        { icon: "mail", titel: "Angebot senden und nachfassen", text: "„Angebot senden“ erstellt das PDF und die E-Mail und setzt eine Wiedervorlage. Meldet sich der Kunde nicht, steht er nach einer Woche auf „Heute“, mit fertiger Nachfass-Mail.", link: "#/projekte" },
        { icon: "truck", titel: "Bestellvorschlag", text: "Sobald beauftragt ist, rechnet die Plattform aus, was über alle Aufträge fehlt, abzüglich Lager, je Lieferant als fertige Bestell-Mail mit Kommission.", link: "#/bestellungen" },
        { icon: "check", titel: "Abnahme und Rechnung", text: "Bei der Montage unterschreibt der Kunde am Handy. Mängel werden Aufgaben mit Frist. Danach schlägt die Plattform die Schlussrechnung vor. Änderungen nach dem Auftrag werden Nachträge, nie stille Preisänderungen.", link: "#/projekte" },
        { icon: "search", titel: "Suche", text: "Oben links findest du alles: ein Name zeigt den ganzen Kundenordner, „Küche Meier“ nur diesen Auftrag.", link: "#/suche" },
      ];
      const werkstatt = [
        { icon: "home", titel: "Dein Tagesplan", text: "Die Startseite zeigt, was heute in Werkstatt und Montage dran ist: Möbel mit Maßen, Skizzen vom Aufmaß und ob die Ware da ist. Ohne Preise.", link: "#/start" },
        { icon: "clock", titel: "Zeit starten", text: "Beim Auftrag auf „Zeit starten“ tippen. Pause und Beenden mit einem Tipp, die Stunden landen von selbst im Projekt.", link: "#/start" },
        { icon: "camera", titel: "Aufmaß und Lieferschein", text: "Beim Kunden: im Projekt „Aufmaß“ auf „Zeichnen“. Wände werden gerade, Maße per Hand oder Laser, Fotos direkt bemaßen. Lieferschein: unten auf „Scannen“, fotografieren, fertig.", link: "#/posteingang" },
        { icon: "check", titel: "Abnahme", text: "Nach der Montage im Projekt „Abnahme“: Kunde unterschreibt am Handy, Mängel mit Foto erfassen. Sie erscheinen als Aufgaben mit Frist.", link: "#/projekte" },
        { icon: "calendar", titel: "Kalender", text: "Hier stehen deine Termine und alles, was das ganze Team betrifft.", link: "#/kalender" },
      ];
      const zeiten = [
        { icon: "home", titel: "Dein Tag", text: "Die Startseite zeigt deine Termine und die Aufträge, bei denen du heute und morgen eingeplant bist, mit Adresse, Hinweisen und Unterlagen.", link: "#/start" },
        { icon: "clock", titel: "Zeit und Feierabend", text: "„Zeit starten“ beim Auftrag, abends ein Tipp für den Feierabend. Dein Stundenkonto rechnet von selbst.", link: "#/stunden" },
        { icon: "sonne", titel: "Urlaub", text: "Urlaub beantragst du unter „Urlaub“: Zeitraum wählen, fertig. Du siehst deinen Rest und wer schon fehlt. Das Büro entscheidet.", link: "#/urlaub" },
      ];
      if (this.nurZeiten()) return zeiten;
      return this.werkstatt() ? werkstatt : buero;
    },
    tourStart() { this.tour = { schritt: 0 }; },
    tourEnde(link = "") {
      const b = this.ich();
      if (b) { this.geraet.tour = { ...(this.geraet.tour || {}), [b.id]: true }; this.geraetSpeichern(); }
      this.tour = null;
      if (link) location.hash = link;
    },
  };
}
