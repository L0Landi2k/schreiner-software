// Oberfläche für den Ablauf eines Auftrags: Startseite „Heute“, nächster Schritt, Angebot senden und
// nachfassen, Nachträge, Bauteil-Bibliothek, Bestellvorschlag, Aufmaß mit Fotos und Skizze,
// Abnahmeprotokoll mit Unterschrift, Mängel als Aufgaben, Tagesplan, Excel-Import und Demo-Betrieb.
// Nur Methoden (keine Getter). Rechenlogik in ablauf.js.
import * as R from "./rechnen.js";
import * as A from "./ablauf.js";
import * as AR from "./arten.js";
import * as S from "./stunden.js";
import { demoBenutzer } from "./standard.js";
import { tabelleLesen } from "./tabelle.js";
import { blattVon, blattLeer } from "./blatt.js";
import { doppelteNummern } from "./abgleich.js";
import * as L from "./lager.js";

const heute = () => A.isoTag(new Date());
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const FOTOS_MAX = 20; // Fotos liegen im Gerätespeicher und in OneDrive, nicht in der Teamdatei

/** Zeichenfläche für Skizze und Unterschrift (Striche als Zahlenlisten, angezeigt als SVG-Pfad). */
export function zeichnen(hole, breite = 1000, hoehe = 600) {
  return {
    breite, hoehe, aktiv: null,
    daten() { return hole() || { striche: [] }; },
    d() { return A.pfad(this.daten().striche); },
    punkt(ev) {
      const r = this.$refs.flaeche.getBoundingClientRect();
      return [Math.round(((ev.clientX - r.left) / r.width) * this.breite), Math.round(((ev.clientY - r.top) / r.height) * this.hoehe)];
    },
    runter(ev) { ev.preventDefault(); this.$refs.flaeche.setPointerCapture?.(ev.pointerId); this.daten().striche.push(this.punkt(ev)); this.aktiv = this.daten().striche.length - 1; },
    zug(ev) { if (this.aktiv === null) return; ev.preventDefault(); const s = this.daten().striche[this.aktiv]; const [x, y] = this.punkt(ev); if (Math.abs(x - s.at(-2)) + Math.abs(y - s.at(-1)) >= 3) s.push(x, y); },
    hoch() { this.aktiv = null; },
    zurueck() { this.daten().striche.pop(); },
    leeren() { this.daten().striche.splice(0); },
    leer() { return !this.daten().striche.length; },
  };
}

export function vorgang() {
  return {
    heuteAnsicht: "",
    abnahmeEntwurf: {},
    bausteinWahl: { suche: "", gruppe: "" },
    importStand: null,

    heuteIso() { return heute(); },

    // ---------- Nächster Schritt ----------
    /** Materialien dieses Auftrags, die weder bestellt noch am Lager sind (dieselbe Rechnung wie die Tabelle im Reiter Material). */
    zuBestellen(p) { return this.lieferstand(p).filter((x) => x.status === "offen").length; },
    /** Materialien, die im Lager liegen und für den Auftrag noch nicht ausgebucht sind. */
    imLagerFuer(p) { return this.bedarf(p).filter((b) => Math.min(b.ausLager, b.bestand) > 0 && b.entnommen < b.bedarf - 0.005).length; },
    aufgabenVon(p) { return this.db.aufgaben.filter((a) => a.projektId === p.id); },
    ablaufKontext(p) {
      return { heute: heute(), bestellungen: this.projektBestellungen(p), rechnungen: this.rechnungenVon(p).filter((r) => !r.storniert && r.art !== "Stornorechnung"), lieferQuote: A.phase(this.db, p) === "fertigung" ? this.lieferQuote(p) : null, aufgaben: this.maengelVon(p), zuBestellen: A.phase(this.db, p) === "auftrag" ? this.zuBestellen(p) : 0, imLager: A.phase(this.db, p) === "auftrag" ? this.imLagerFuer(p) : 0 };
    },
    schritt(p) { return A.naechsterSchritt(this.db, p, this.ablaufKontext(p)); },
    /** Schritte, die Preise oder Büroarbeit betreffen, sieht die Werkstatt nicht. */
    schrittFuerMich(p) {
      const s = this.schritt(p);
      if (!this.werkstatt()) return s;
      return ["aufmass", "abnahme", "material"].includes(s.tab) && !["bestellen", "bestellungSenden", "entnehmen"].includes(s.aktion) ? s : null;
    },
    schrittAusfuehren(p, s = this.schritt(p)) {
      switch (s.aktion) {
        case "aufmassKalk": return this.aufmassKalkulieren(p, p.aufmass[0]);
        case "angebotSenden": return this.angebotSendenDialog(p);
        case "nachfassen": return this.nachfassenDialog(p);
        case "beauftragt": return this.nachfassenDialog(p);
        case "bestellen": this.bestellungenAusBedarf(p); return this.gehe("projekt", p.id, "material");
        case "entnehmen": this.entnehmen(p, true); return this.gehe("projekt", p.id, "material");
        case "aufmassNeu": this.gehe("projekt", p.id, "aufmass"); return this.aufmassNeu(p);
        case "bestellungSenden": { const b = this.projektBestellungen(p).find((x) => x.art === "Bestellung" && x.status === "offen"); return b ? this.bestOeffnen(b) : null; }
        case "erledigt": return this.kaErledigtDialog(p);
        case "rechnungKurz": return this.kaRechnungDialog(p);
        case "status": return this.statusSetzen(p, s.status) ? this.melde(`${p.titel}: ${s.status}`) : null;
        case "termin": this.terminNeu(p); Object.assign(this.dialog.daten, { art: "Montage", titel: "Montage: " + p.titel, projektId: p.id }); this.dialog.montage = true; return;
        default: return this.gehe("projekt", p.id, s.tab);
      }
    },
    /** Führt der Knopf nur in den Reiter, der schon offen ist, braucht es ihn nicht. */
    schrittKnopfZeigen(s) { return !(s.aktion === "tab" && this.seite === "projekt" && this.tab === s.tab); },
    schrittKnopf(s) {
      if (s.aktion === "tab") return ({ aufmass: "Aufmaß erfassen", abnahme: "Zur Abnahme", rechnung: "Rechnung stellen", material: "Zum Material", angebot: "Zum Angebot", nachkalkulation: "Ansehen" })[s.tab] || "Öffnen";
      return ({ aufmassKalk: "Kalkulieren", angebotSenden: "Angebot senden", nachfassen: "Nachfassen", beauftragt: "Antwort eintragen", bestellen: "Bestellungen anlegen", entnehmen: "Aus dem Lager ausbuchen", aufmassNeu: "Aufmaß erfassen", bestellungSenden: "Bestellung öffnen", termin: "Termin eintragen", status: AR.statusKey(this.db, s.status) === "abgeschlossen" ? "Abschließen" : "Weiter: " + s.status, erledigt: "Erledigt melden", rechnungKurz: "Rechnung vorbereiten" })[s.aktion] || "Öffnen";
    },

    // ---------- Heute ----------
    laufendeProjekte() { return this.db.projekte.filter((p) => !AR.istAbgeschlossen(this.db, p)); },
    heuteListe() {
      const liste = [];
      // eine Lager-Zuteilung für alle Aufträge der Liste (R.mitZuteilung), nicht je Auftrag eine neue
      R.mitZuteilung(this.db, () => {
        for (const p of this.laufendeProjekte()) {
          const s = this.schritt(p);
          if (s.dringend && !s.ruht) liste.push({ p, s, rang: { nachfassen: 0, angebotSenden: 1, bestellen: 2, bestellungSenden: 2, termin: 3 }[s.aktion] ?? 4 });
        }
      });
      return liste.sort((a, b) => a.rang - b.rang || a.p.nr.localeCompare(b.p.nr));
    },
    wartenListe() { return R.mitZuteilung(this.db, () => this.laufendeProjekte().map((p) => ({ p, s: this.schritt(p) })).filter((x) => x.s.wartet)); },
    termineHeute() { const h = heute(); return this.termineSichtbar().filter((t) => t.datum <= h && (t.bis || t.datum) >= h); },
    termineMorgen() { const m = A.plusTage(heute(), 1); return this.termineSichtbar().filter((t) => t.datum <= m && (t.bis || t.datum) >= m); },
    /** Offene Aufgaben, wie die Karte „Aufgaben“ sie dieser Person zeigt (eigene und die für alle; Büro auf Wunsch alle). */
    offeneAufgaben() { return this.aufgabenKarte().offen; },
    ueberfaellige() { return this.werkstatt() ? [] : this.db.rechnungen.filter((r) => this.rechnungStatus(r) === "überfällig"); },
    heuteZahl() { return this.heuteListe().length + this.offeneAufgaben().length + this.hinweiseOffen().length + this.ueberfaellige().length + (this.kuFaellig?.().length || 0) + (this.uaOffene?.().length || 0); },
    zeigeTagesplan() { return this.werkstatt() || this.heuteAnsicht === "werkstatt"; },

    // ---------- Tagesplan Werkstatt und Montage (ohne Preise) ----------
    tagesplanProjekte() {
      const h = heute(), ich = this.ich()?.name;
      const meineTermine = new Set(this.termineSichtbar().filter((t) => t.projektId && t.datum <= A.plusTage(h, 1) && (t.bis || t.datum) >= h && (!t.person || t.person === ich)).map((t) => t.projektId));
      // Kleinaufträge und Wartungen stehen ab dem Auftrag im Tagesplan: Dort meldet die Werkstatt sie erledigt
      return this.db.projekte.filter((p) => { const ph = A.phase(this.db, p); return ph === "fertigung" || ph === "montage" || meineTermine.has(p.id) || (ph === "auftrag" && (p.montageTermin || AR.istKurz(this.db, p))); })
        .map((p) => ({ p, montage: A.phase(this.db, p) === "montage" || (p.montageTermin && p.montageTermin <= A.plusTage(h, 1)), termin: meineTermine.has(p.id) }))
        .sort((a, b) => Number(b.termin) - Number(a.termin) || Number(b.montage) - Number(a.montage) || (a.p.montageTermin || "9").localeCompare(b.p.montageTermin || "9"));
    },
    /** Am Handy stehen nur die Aufträge mit eigenem Termin heute/morgen (und der mit laufender Zeit) offen da, ohne
     *  Termin die ersten drei; der Rest liegt unter „Weitere laufende Aufträge“. Am PC alles. */
    tagesplanSichtbar(x) {
      if (this.tpWeitere || innerWidth >= 860) return true;
      return this.tagesplanHaupt().has(x.p.id);
    },
    tagesplanHaupt() {
      const liste = this.tagesplanProjekte();
      const haupt = liste.filter((x) => x.termin || (x.montage && x.p.montageTermin === heute()) || this.meineUhr()?.projektId === x.p.id);
      return new Set((haupt.length ? haupt : liste.slice(0, 3)).map((x) => x.p.id));
    },
    tagesplanWeitereZahl() { return innerWidth >= 860 ? 0 : this.tagesplanProjekte().length - this.tagesplanHaupt().size; },
    masse(pos) {
      const e = pos.eingabe;
      if (!e || !R.zahl(e.breite)) return "";
      return [e.breite, e.hoehe, e.tiefe].filter((x) => R.zahl(x) > 0).map((x) => this.fmt(x)).join(" × ") + " mm";
    },
    posDetails(pos) {
      const e = pos.eingabe;
      if (!e) return "";
      const teile = [];
      if (R.zahl(e.tueren)) teile.push(e.tueren + " Türen");
      if (R.zahl(e.schubkaesten)) teile.push(e.schubkaesten + " Schubkästen");
      if (R.zahl(e.fachboeden)) teile.push(e.fachboeden + " Fachböden");
      const k = this.material(e.korpusMat), f = this.material(e.frontMat), o = this.leistung(e.oberflaeche);
      if (k) teile.push("Korpus " + k.name);
      if (f) teile.push("Front " + f.name);
      if (o) teile.push(o.name);
      if (e.grifflos) teile.push("grifflos");
      return teile.join(" · ");
    },

    // ---------- Angebot senden, nachfassen, Ergebnis ----------
    angebotStand(p) { return A.angebotsStand(this.db, p, heute()); },
    async angebotSendenDialog(p) { p = await this.angebotBereit(p); if (p) this.dialog = { art: "angebotSenden", projekt: p }; },
    /** Nach einer Änderung noch einmal senden: neues Datum, die frühere Fassung bleibt in der Liste. */
    angebotNeueFassung(p) { p.angebotDatum = heute(); return this.angebotSendenDialog(p); },
    /**
     * Angebot als gesendet vermerken und seinen Stand festhalten (p.angebotFassungen): Positionen, Preise, Texte,
     * Firma. `stand` = was beim Erzeugen des PDFs in der Druckansicht stand (sonst der Stand von jetzt).
     */
    angebotAlsGesendet(p, wie = "", stand = null) {
      A.angebotGesendet(this.db, p, heute());
      if (A.phase(this.db, p) === "anfrage") this.statusSetzen(p, AR.statusName(this.db, "angebot"));
      const f = { ...(stand && stand.art === "Angebot" && stand.nr === p.angebotNr ? JSON.parse(JSON.stringify(stand)) : this.angebotJetzt(p)), id: id(), gesendet: heute(), wie: wie || "" };
      (p.angebotFassungen ||= []).push(f);
      const n = p.angebotFassungen.length;
      this.verlauf(p, `Angebot ${p.angebotNr}${n > 1 ? ` (${n}. Fassung)` : ""} über ${this.euro(f.brutto)} gesendet, Wiedervorlage ${this.datum(p.angebotInfo.wiedervorlage)}`);
      this.dialog = null;
      this.melde(`Gesendet. Wiedervorlage am ${this.datum(p.angebotInfo.wiedervorlage)}.`);
    },
    nachfassenDialog(p) { this.dialog = { art: "nachfassen", projekt: p, grund: "" }; },
    nachfassMail(p) { this.kundeMailen({ projekt: p, anlass: "nachfassen" }); },
    nachgefasstVermerken(p, wie) {
      A.nachgefasst(this.db, p, heute());
      this.verlauf(p, `Nachgefasst ${wie}, nächste Wiedervorlage ${this.datum(p.angebotInfo.wiedervorlage)}`);
      this.melde(`Vermerkt. Nächste Wiedervorlage am ${this.datum(p.angebotInfo.wiedervorlage)}.`);
      this.dialog = null;
    },
    /** Kunde hat beauftragt. `bestaetigen`: gleich danach die fertige Auftragsbestätigung als Mail öffnen. */
    auftragErteilt(p, bestaetigen = false, gewaehlt = false) {
      // Alternativ- und Bedarfspositionen: erst wählen, was beauftragt ist (agWahlBestaetigen ruft wieder hierher)
      if (!gewaehlt && !p.auftragStand && this.agWahlOffen(p).length) return this.agWahlDialog(p, AR.statusName(this.db, "auftrag"), { auftrag: true, bestaetigen });
      p.angebotInfo = { ...(p.angebotInfo || {}), ergebnis: "angenommen", angenommen: heute() };
      if (!AR.abPhase(this.db, p, "auftrag")) this.statusSetzen(p, AR.statusName(this.db, "auftrag"), { bestaetigt: gewaehlt });
      this.dialog = null;
      this.melde("Auftrag erteilt. Der nächste Schritt steht oben im Projekt.");
      this.gehe("projekt", p.id, "material");
      if (bestaetigen) setTimeout(() => this.kundeMailen({ projekt: p, anlass: "auftrag" }), 120); // nach dem Seitenwechsel, der offene Fenster schließt
    },
    angebotAbgelehnt(p, grund) {
      p.angebotInfo = { ...(p.angebotInfo || {}), ergebnis: "abgelehnt", grund: grund || "" };
      this.verlauf(p, "Angebot abgelehnt" + (grund ? ": " + grund : ""));
      this.dialog = null;
    },
    angebotWiederOeffnen(p) { p.angebotInfo = { ...(p.angebotInfo || {}), ergebnis: "" }; this.verlauf(p, "Angebot wieder offen"); },

    // ---------- Nachträge ----------
    nachtrag(p) { return A.nachtragPruefen(this.db, p); },
    nachtragAusweisen(p) {
      const n = A.nachtragAusweisen(this.db, p, heute(), id);
      if (!n) return;
      this.verlauf(p, `${n} Nachtrags-Position${n === 1 ? "" : "en"} angelegt`);
      this.melde("Als Nachtrag ausgewiesen. Das Nachtragsangebot findest du unter Angebot.");
    },
    /** Vor der Schlussrechnung: offene Abweichungen als Nachtrag ausweisen oder nicht berechnen, dann weiter zur Rechnung. */
    abweichungKlaeren(p, wie) {
      if (wie === "nachtrag") this.nachtragAusweisen(p);
      else { const n = A.nachtragVerwerfen(this.db, p, heute()); if (n) this.verlauf(p, `${n} Änderung${n === 1 ? "" : "en"} seit dem Auftrag nicht berechnet`); }
      this.dialog = null;
      this.$nextTick(() => this.schlussErstellen(p));
    },
    hatNachtrag(p) { return (p.positionen || []).some((x) => x.nachtrag); },
    /** Neue Position anhängen; nach Auftragserteilung automatisch als Nachtrag. */
    posHinzu(p, pos) { if (p.auftragStand) pos.nachtrag = heute(); p.positionen.push(pos); return pos; },
    nachtragZeigen(p) { this.druck = { art: "angebot", id: p.id, nachtrag: true }; },
    // ---------- Doppelt vergebene Belegnummern (zwei Geräte ohne Verbindung) ----------
    nummernDoppelt() { return this.werkstatt() ? [] : doppelteNummern(this.db); },
    doppeltText(d) {
      const wer = d.eintraege.map((e) => e.kunde).join(", ");
      return d.art === "rechnung" ? `Rechnungsnummer ${d.nr} ist doppelt vergeben (${wer}). Eine der beiden stornieren und neu stellen.` : `Angebotsnummer ${d.nr} ist doppelt vergeben (${wer}). Eines der beiden Angebote braucht eine neue Nummer.`;
    },
    /** Dem später angelegten der beiden Angebote eine neue Nummer geben; gesendete Fassungen behalten die alte. */
    async angebotNeuNummerieren(d) {
      const pid = d.eintraege.at(-1)?.projektId;
      if (!pid || !(await this.nummerVorbereiten("angebot"))) return;
      const p = this.db.projekte.find((x) => x.id === pid);
      if (!p) return;
      const alt = p.angebotNr;
      p.angebotNr = this.nummer("angebot");
      this.verlauf(p, `Angebotsnummer ${alt} war doppelt vergeben: neue Nummer ${p.angebotNr}. Bitte dem Kunden eine neue Fassung senden.`);
      this.melde(`„${p.titel}“ hat jetzt die Angebotsnummer ${p.angebotNr}.`);
      this.gehe("projekt", p.id, "angebot");
    },

    // ---------- Bauteil-Bibliothek ----------
    bausteinGruppen() { return [...new Set(this.db.bausteine.map((b) => b.gruppe || "Eigene"))]; },
    bausteineGefiltert() {
      const q = this.bausteinWahl.suche.trim().toLowerCase();
      return this.db.bausteine.filter((b) => (!this.bausteinWahl.gruppe || b.gruppe === this.bausteinWahl.gruppe) && (!q || (b.name + " " + b.beschreibung + " " + b.gruppe).toLowerCase().includes(q)));
    },
    bausteinPreis(b) { return R.positionRechnen(this.db, A.positionAusBaustein(this.db, b, id)).gesamt; },
    bibliothekOeffnen(p) { this.bausteinWahl = { suche: "", gruppe: "" }; this.dialog = { art: "bausteine", projekt: p, anzahl: {} }; },
    bausteinEinfuegen(p, b, stueck = 1) {
      const pos = this.posHinzu(p, A.positionAusBaustein(this.db, b, id));
      pos.stueck = R.stueckZahl(stueck);
      this.agBausteinGenutzt(b);
      this.melde(`„${b.name}“ eingefügt${pos.nachtrag ? " (als Nachtrag)" : ""}.`);
    },
    alsBaustein(pos) {
      const gruppe = prompt("In welche Gruppe der Bibliothek? (z. B. Küche, Schränke, Türen)", "Eigene");
      if (gruppe === null) return;
      this.db.bausteine.push(A.bausteinAusPosition(pos, gruppe.trim() || "Eigene", id));
      this.melde(`„${pos.titel}“ liegt jetzt in der Bibliothek.`);
    },
    bausteinLoeschen(b) { if (confirm(`Baustein „${b.name}“ aus der Bibliothek löschen?`)) this.db.bausteine = this.db.bausteine.filter((x) => x.id !== b.id); },

    // ---------- Bestellvorschlag über alle Aufträge ----------
    bestellVorschlag() { return A.bestellvorschlag(this.db); },
    vorschlagText(g) {
      const f = this.db.firma, l = this.lieferant(g.lieferantId);
      const zeilen = g.zeilen.map((z, i) => {
        const m = z.material;
        const menge = z.platten ? `${z.platten} ${z.platten === 1 ? "Platte" : "Platten"} ${m.formatL} × ${m.formatB} mm` : `${this.fmt(z.menge)} ${m.einheit}`;
        const kom = z.projekte.length ? `  – Kommission ${z.projekte.map((x) => x.nr).join(", ")}` : "";
        return `${i + 1}. ${menge}  ${m.name}${m.artnr ? "  (Art.-Nr. " + m.artnr + ")" : ""}${kom}`;
      });
      return [this.db.texte.bestellung, "", ...zeilen, "", l?.kundennr ? `Unsere Kundennummer: ${l.kundennr}` : null, "Bitte bestätigen Sie uns kurz den Liefertermin.", "", this.db.texte.gruss, this.ich()?.name || null, f.name, `${f.strasse}, ${f.plz} ${f.ort}`, f.telefon ? `Tel. ${f.telefon}` : null].filter((x) => x !== null).join("\n");
    },
    /**
     * Vorschlag eines Lieferanten bestellen: je Kommission eine Bestellung (für Lieferstand und Zuordnung).
     * weg: "mail" (Mail öffnen, bestellt), "shop" (im Online-Shop bestellt), false (nur anlegen, offen).
     */
    vorschlagBestellen(g, weg = "mail") {
      const mail = weg === "mail" || weg === true, bestellt = mail || weg === "shop";
      const text = this.vorschlagText(g);
      const jeProjekt = new Map();
      for (const z of g.zeilen) {
        let rest = z.menge;
        for (const x of z.projekte) {
          const teil = Math.min(rest, x.menge);
          if (teil <= 0) continue;
          rest = Math.round((rest - teil) * 100) / 100;
          if (!jeProjekt.has(x.id)) jeProjekt.set(x.id, []);
          jeProjekt.get(x.id).push(this.bestellZeile(z.material, Math.round(teil * 100) / 100));
        }
        if (rest > 0.001) { if (!jeProjekt.has("")) jeProjekt.set("", []); jeProjekt.get("").push(this.bestellZeile(z.material, rest, z.projekte.length ? null : z.platten)); }
      }
      const nrn = [];
      for (const [pid, zeilen] of jeProjekt) {
        const b = this.bestellungAnlegen(g.lieferantId, zeilen, "Bestellung", this.db.projekte.find((p) => p.id === pid) || null);
        if (bestellt) b.status = "bestellt";
        b.notiz = (weg === "shop" ? "Im Online-Shop bestellt bei " : "Sammelbestellung ") + this.lieferantName(g.lieferantId) + " am " + this.datum(heute());
        nrn.push(b.nr);
      }
      if (mail) {
        const l = this.lieferant(g.lieferantId);
        location.href = `mailto:${encodeURIComponent(l?.email || "")}?subject=${encodeURIComponent("Bestellung " + nrn[0] + (nrn.length > 1 ? " ff." : ""))}&body=${encodeURIComponent(text)}`;
      }
      this.melde(`${nrn.length} Bestellung${nrn.length === 1 ? "" : "en"} angelegt${bestellt ? " und als bestellt vermerkt" : ""}.`);
    },

    // ---------- Online-Shop ----------
    shopLinkVon(lieferantId, m) { return A.shopLink(this.lieferant(lieferantId), m); },
    shopMenge(z) { return A.shopMenge(z); },
    /** Shop im selben Fenster je Lieferant öffnen, damit die Anmeldung und der Warenkorb erhalten bleiben. */
    shopOeffnen(lieferantId, url) { if (url) window.open(url, "shop-" + (lieferantId || "x")); },
    shopDialog(g) { this.dialog = { art: "shop", gruppe: g, drin: {} }; },
    async shopKopieren(text, was = "Artikelnummer") {
      try { await navigator.clipboard.writeText(String(text)); this.melde(was + " kopiert."); } catch { this.melde("Kopieren nicht möglich."); }
    },
    shopSchnellerfassung(g) { return A.schnellerfassung(g.zeilen); },
    shopFertig(g) { this.vorschlagBestellen(g, "shop"); this.dialog = null; },
    async vorschlagKopieren(g) {
      try { await navigator.clipboard.writeText(this.vorschlagText(g)); this.melde("Bestelltext kopiert."); } catch { this.melde("Kopieren nicht möglich."); }
    },

    // ---------- Aufmaß ----------
    aufmassNeu(p) {
      this.messZiel = "";
      this.dialog = { art: "aufmass", projekt: p, neu: true, daten: { id: id(), raum: "", typId: "", breite: "", hoehe: "", tiefe: "", notiz: "", fotos: [], blatt: { v: 1, elemente: [] }, datum: heute(), person: this.ich()?.name || "" } };
    },
    aufmassBearbeiten(p, a, zeichnen = false) { a.fotos ||= []; this.messZiel = ""; this.dialog = { art: "aufmass", projekt: p, neu: false, daten: a }; if (zeichnen) this.$nextTick(() => this.awOeffnen()); },
    aufmassSpeichern() {
      const d = this.dialog, p = d.projekt;
      if (!d.daten.raum.trim() && !R.zahl(d.daten.breite) && !d.daten.fotos.length && blattLeer(blattVon(d.daten))) return this.melde("Bitte mindestens eine Bezeichnung, ein Maß, ein Foto oder eine Zeichnung erfassen.");
      if (d.neu) {
        (p.aufmass ||= []).push(d.daten);
        this.verlauf(p, `Aufmaß „${d.daten.raum || "ohne Bezeichnung"}“ erfasst${p.auftragStand ? " (nach Auftrag: Änderungen werden Nachtrag)" : ""}`);
      }
      this.awSchliessen();
      this.messZiel = "";
      this.dialog = null;
    },
    /** Dialog schließen; ein neues Aufmaß mit Inhalt wird nicht stillschweigend verworfen. */
    aufmassAbbrechen() {
      const d = this.dialog;
      if (d?.neu && (d.daten.raum.trim() || Number(d.daten.breite) > 0 || d.daten.fotos.length || !blattLeer(blattVon(d.daten))) && !confirm("Neues Aufmaß nicht gespeichert. Verwerfen?")) return;
      this.awSchliessen();
      this.messZiel = "";
      this.dialog = null;
    },
    aufmassLoeschen(p, a) { if (confirm("Dieses Aufmaß löschen?")) { p.aufmass = p.aufmass.filter((x) => x.id !== a.id); this.dialog = null; } },
    async fotoHinzu(ev, liste) {
      const dateien = [...ev.target.files];
      ev.target.value = "";
      for (const f of dateien) {
        if (liste.length >= FOTOS_MAX) { this.melde(`Höchstens ${FOTOS_MAX} Fotos je Aufmaß oder Abnahme.`); break; }
        try { liste.push(await this.fotoAblegen(f)); } catch { this.melde("Foto konnte nicht gelesen werden."); }
      }
    },
    skizzePfad(s) { return A.pfad(s?.striche); }, // Unterschriften der Abnahme
    fotoZeigen(src) { this.dialog = { ...(this.dialog || {}), foto: src }; },
    aufmassKalkulieren(p, a) {
      if (this.werkstatt()) return this.gehe("projekt", p.id, "aufmass");
      this.spNeu();
      const typ = this.db.moebeltypen.find((t) => t.id === a?.typId) || this.db.moebeltypen.find((t) => (a?.raum || "").toLowerCase().includes(t.name.toLowerCase()));
      if (typ) this.spTyp(typ.id);
      if (a) {
        for (const f of ["breite", "hoehe", "tiefe"]) if (R.zahl(a[f]) > 0) this.sp[f] = R.zahl(a[f]);
        // „Einbauschrank Flur“ bleibt so; nur wenn der Raum das Möbel nicht nennt, steht er in Klammern dahinter
        this.sp.titel = !a.raum ? "" : !typ || a.raum.toLowerCase().includes(typ.name.toLowerCase()) ? a.raum : `${typ.name} (${a.raum})`;
        this.spAuto();
      }
      this.spZiel = p.id;
      this.spAnfahrtVon(p);
      this.gehe("schnellpreis");
    },

    // ---------- Abnahme ----------
    /**
     * Abnahme eines Auftrags. Solange nichts eingetragen ist, bleibt sie ein Entwurf außerhalb des Projekts:
     * Bloßes Ansehen darf den Auftrag nicht als geändert stempeln (sonst überschreibt der Teamabgleich
     * neuere Änderungen der Kollegen). `abnahmeHalten` legt sie beim ersten Eintrag im Projekt ab.
     */
    abnahmeVon(p) {
      if (p.abnahme) return p.abnahme;
      if (!this.abnahmeEntwurf[p.id]) this.abnahmeEntwurf[p.id] = { datum: heute(), ort: this.baustelleHat(p) ? this.baustelleText(p) : "", anwesend: this.kundeName(p.kundeId) !== "Kein Kunde" ? this.kundeName(p.kundeId) : "", fuerUns: this.ich()?.name || "", ergebnis: this.maengelVon(p).length ? "mit" : "ohne", bemerkung: "", fotos: [], kunde: { striche: [] }, firma: { striche: [] }, unterschrieben: false };
      return this.abnahmeEntwurf[p.id];
    },
    abnahmeHalten(p) {
      if (p.abnahme) return p.abnahme;
      p.abnahme = this.abnahmeVon(p);
      delete this.abnahmeEntwurf[p.id];
      return p.abnahme;
    },
    /** Unterschriebenes Protokoll wieder öffnen: Die Unterschriften gelten nur für den unterschriebenen Stand. */
    abnahmeOeffnen(p) {
      const ab = this.abnahmeVon(p);
      if (!confirm("Protokoll wieder öffnen? Die Unterschriften werden entfernt und müssen neu geleistet werden.")) return;
      ab.unterschrieben = false;
      ab.kunde.striche = []; ab.firma.striche = [];
      this.verlauf(p, "Abnahmeprotokoll wieder geöffnet");
    },
    mangelNeu(p) { this.dialog = { art: "mangel", projekt: p, daten: { id: id(), projektId: p.id, art: "mangel", text: "", person: "", frist: A.plusTage(heute(), 14), foto: "", erledigt: false, erstellt: heute(), von: this.ich()?.name || "", vonId: this.ich()?.id || "" } }; },
    async mangelFoto(ev) {
      const f = ev.target.files[0];
      ev.target.value = "";
      if (!f) return;
      try { this.dialog.daten.foto = await this.fotoAblegen(f); } catch { this.melde("Foto konnte nicht gelesen werden."); }
    },
    mangelSpeichern() {
      const d = this.dialog;
      if (!d.daten.text.trim()) return this.melde("Bitte den Mangel kurz beschreiben.");
      this.db.aufgaben.push(d.daten);
      this.verlauf(d.projekt, "Mangel erfasst: " + d.daten.text);
      const ab = this.abnahmeVon(d.projekt);
      if (ab.ergebnis === "ohne") { this.abnahmeHalten(d.projekt); ab.ergebnis = "mit"; }
      this.dialog = null;
    },
    aufgabeErledigt(a) {
      if (!this.aufgabeDarf(a)) return this.melde("Diese Aufgabe gehört " + (a.person || "jemand anderem") + ".");
      a.erledigt = !a.erledigt;
      a.erledigtAm = a.erledigt ? heute() : "";
      a.erledigtVon = a.erledigt ? this.ich()?.name || "" : "";
      const p = this.db.projekte.find((x) => x.id === a.projektId);
      if (p) this.verlauf(p, (a.erledigt ? "Erledigt: " : "Wieder offen: ") + a.text);
    },
    abnahmeFertig(p) {
      const ab = this.abnahmeHalten(p);
      // eine verweigerte Abnahme unterschreibt der Kunde in der Regel nicht
      if (ab.ergebnis !== "nein" && !ab.kunde.striche.length) return this.melde("Bitte zuerst vom Kunden unterschreiben lassen.");
      if (ab.ergebnis === "ohne" && this.maengelVon(p).some((a) => !a.erledigt)) ab.ergebnis = "mit";
      if (ab.ergebnis === "mit" && !this.maengelVon(p).length) return this.melde("Bitte die Mängel erfassen oder „ohne Mängel“ wählen.");
      ab.unterschrieben = true;
      ab.zeit = new Date().toISOString();
      this.verlauf(p, "Abnahme " + ({ ohne: "ohne Mängel", mit: "mit Mängeln", nein: "verweigert" })[ab.ergebnis]);
      this.melde(ab.ergebnis === "nein" ? "Verweigerung festgehalten. Mängel beheben, dann das Protokoll wieder öffnen und erneut abnehmen." : "Abnahme gespeichert. Das Protokoll kannst du jetzt drucken oder als PDF senden.");
    },
    abnahmeDruck(p) { this.druck = { art: "abnahme", id: p.id }; },
    druckAbnahme() { return this.druck?.art === "abnahme" ? this.db.projekte.find((p) => p.id === this.druck.id) : null; },
    aufgabenProjekt(a) { return this.db.projekte.find((p) => p.id === a.projektId) || null; },

    // ---------- Import aus Excel oder CSV ----------
    async kundenImport(ev) {
      const datei = ev.target.files[0];
      ev.target.value = "";
      if (!datei) return;
      try {
        const zeilen = await tabelleLesen(datei);
        const r = A.kundenAusTabelle(zeilen, this.db.kunden);
        if (r.fehler) return this.melde(r.fehler);
        this.importStand = { datei: datei.name, ...r };
        this.dialog = { art: "import" };
      } catch (e) { this.melde("Datei nicht lesbar: " + String(e.message || e).slice(0, 80)); }
    },
    kundenImportAnwenden() {
      const r = this.importStand;
      for (const k of r.kunden) {
        const { altNr, ...rest } = k;
        this.db.kunden.push({ id: id(), nr: this.nummer("kunde"), ...rest, notiz: [rest.notiz, altNr ? "Alte Kundennr. " + altNr : ""].filter(Boolean).join(" · ") });
      }
      this.melde(`${r.kunden.length} Kunden übernommen.`);
      this.importStand = null;
      this.dialog = null;
    },
    async materialImport(ev) {
      const datei = ev.target.files[0];
      ev.target.value = "";
      if (!datei) return;
      try { this.materialZeilenLesen(await tabelleLesen(datei)); } catch (e) { this.melde("Datei nicht lesbar: " + String(e.message || e).slice(0, 80)); }
    },

    // ---------- Demo-Betrieb ----------
    istDemo() { return !!this.db.meta.demo; },
    demoOeffnen() { window.open(location.pathname + "?profil=demo&demo=1#/start", "_blank", "noopener"); },
    async demoZuruecksetzen() {
      if (!confirm("Demo-Daten auf den Anfang zurücksetzen?")) return;
      await this.gsLeeren();
      location.reload();
    },
    /** Demo: Stundenkonten der letzten Wochen, Vormonat vom Büro bestätigt, gestern fehlt beim Demo-Benutzer. */
    demoStunden() {
      const h = heute(), R = S.regeln(this.db), ab = S.plusTage(S.monatVon(S.plusTage(h, -28)) + "-01", 0);
      const projekte = this.db.projekte.map((p) => p.id);
      const muster = [0, 0, 45, 0, 30, 0, 75, 0, -30, 60, 0, 15, 0, 90, 0, 30]; // Minuten über Feierabend
      this.db.feierabende = []; this.db.stundenabschluesse = [];
      let letzter = S.plusTage(h, -1);
      while (S.freiGrund(this.db, R, this.ich(), letzter)) letzter = S.plusTage(letzter, -1);
      this.db.benutzer.forEach((b, bi) => {
        if (!b.name) return;
        b.kontoAb = ab; b.kontoStart = [6, 12.5, 3.25, 8, 0][bi] ?? 0;
        let n = bi * 3;
        for (let d = ab; d < h; d = S.plusTage(d, 1)) {
          if (S.freiGrund(this.db, R, b, d)) continue;
          if (d === letzter && b.id === this.geraet.benutzerId) continue; // Erinnerung zeigen
          if (bi === 3 && d >= S.plusTage(h, -4)) continue; // eine Person hat ein paar Tage vergessen
          const e = S.vorschlag(this.db, b, d), x = muster[n++ % muster.length], soll = S.sollTag(R, d);
          if (n % 23 === 0) { this.db.feierabende.push({ ...e, art: "krank", von: b.name, erfasst: d + "T16:30:00.000Z" }); continue; }
          const mittag = S.mittagMoeglich(R, e) && x === 30 && n % 2 === 0;
          e.ende = S.uhrzeit(S.minuten(soll.ende) + (mittag ? 0 : x));
          e.mittagAusgelassen = mittag; e.pause = S.pauseVon(R, e);
          e.projektId = bi > 1 && projekte.length ? projekte[n % projekte.length] : "";
          if (x >= 60) e.notiz = ["Montage beim Kunden länger", "Lieferung abgewartet", "Endmontage fertig gemacht"][n % 3];
          this.db.feierabende.push({ ...e, von: b.name, erfasst: d + "T16:30:00.000Z" });
        }
      });
      const vormonat = S.monatVon(S.plusTage(S.monatVon(h) + "-01", -1));
      const werker = this.db.benutzer[2];
      if (werker) this.db.feierabende.push({ id: "k-demo", benutzerId: werker.id, person: werker.name, datum: vormonat + "-28", art: "korrektur", stunden: -10, notiz: "10 Std. mit dem Lohn ausgezahlt", von: this.db.benutzer[0]?.name || "Büro", erfasst: vormonat + "-28T10:00:00.000Z" });
      for (const b of this.db.benutzer.filter((x) => x.name)) this.db.stundenabschluesse.push(S.abschlussBauen(this.db, b, vormonat, h, this.db.benutzer[0]?.name || "Büro", h + "T07:30:00.000Z"));
    },
    demoLaden() {
      // Erfundenes Team (im echten Betrieb legt es der Assistent an), dazu ein Azubi mit der Rolle „nur Zeiten“
      if (!this.db.benutzer.some((b) => b.name)) this.db.benutzer = [...demoBenutzer(), { id: "b6", name: "Emil Sommer", rolle: "zeiten", wochenstunden: 40 }];
      this.beispielLaden();
      const h = heute(), [p1, p2, p3] = this.db.projekte.slice().reverse(); // Einbauschrank (Auftrag), Theke (Angebot), Tisch (Anfrage)
      // Angebot vor 10 Tagen gesendet → nachfassen fällig
      p2.angebotDatum = A.plusTage(h, -10);
      p2.angebotInfo = { gesendet: A.plusTage(h, -10), wiedervorlage: A.plusTage(h, -3) };
      // Anfrage mit Aufmaß, noch nicht kalkuliert
      const k3 = this.db.kunden[0];
      const p4 = this.projektAnlegen("Garderobe Diele");
      p4.kundeId = k3.id;
      p4.aufmass = [{ id: id(), raum: "Garderobe Diele", typId: "garderobe", breite: 1600, hoehe: 2400, tiefe: 400, notiz: "Nische zwischen Tür und Wand, Steckdose links bei 300 mm. Sockelleiste 60 mm.", fotos: [], blatt: { v: 1, elemente: [{ id: "dw1", art: "wand", p: [120, 480, 120, 120], f: "#1b1c1a", d: 4, mm: 2400 }, { id: "dw2", art: "wand", p: [120, 120, 880, 120], f: "#1b1c1a", d: 4, mm: 1600 }, { id: "dw3", art: "wand", p: [880, 120, 880, 480], f: "#1b1c1a", d: 4, mm: 2400 }, { id: "dm1", art: "mass", p: [120, 540, 880, 540], f: "#c62828", d: 2, mm: 1600 }, { id: "ds1", art: "strich", p: [150, 420, 190, 420, 190, 460, 150, 460, 150, 420], f: "#1565c0", d: 3 }, { id: "dt1", art: "text", x: 200, y: 450, t: "Steckdose bei 300", f: "#1565c0", g: 22 }, { id: "dt2", art: "text", x: 420, y: 330, t: "Nische", f: "#1b1c1a", g: 30 }] }, datum: h, person: this.ich()?.name || "" }];
      // Küche in Fertigung, Montage nächste Woche
      const k2 = this.db.kunden[1];
      const p5 = this.projektAnlegen("Teeküche Praxis");
      p5.kundeId = k2.id;
      for (const bid of ["b-us-auszug", "b-us-auszug", "b-us-tuer", "b-haenge", "b-haenge", "b-verpacken"]) { const b = this.db.bausteine.find((x) => x.id === bid); if (b) this.posHinzu(p5, A.positionAusBaustein(this.db, b, id)); }
      p5.anfahrt = { ...this.anfahrtNeu(this.kundeAdresse(p5)), km: 9.8, minuten: "", quelle: "hand", ziel: "", stand: h };
      this.angebotErstellen(p5); p5.angebotInfo = { gesendet: A.plusTage(h, -30), ergebnis: "angenommen" };
      this.statusSetzen(p5, AR.statusName(this.db, "auftrag"));
      for (const g of A.bestellvorschlag(this.db).filter((g) => g.zeilen.some((z) => z.projekte.some((x) => x.id === p5.id)))) {
        const gg = { ...g, zeilen: g.zeilen.filter((z) => z.projekte.some((x) => x.id === p5.id)).map((z) => ({ ...z, projekte: z.projekte.filter((x) => x.id === p5.id) })) };
        this.vorschlagBestellen(gg, false);
      }
      this.db.bestellungen = this.db.bestellungen.filter((b) => b.projektId); // Lager-Nachbestellung bleibt im Vorschlag
      this.projektBestellungen(p5).forEach((b, i) => { b.status = i === 0 ? "geliefert" : "bestellt"; if (i === 0) b.zeilen.forEach((z) => (z.geliefert = z.menge)); });
      this.statusSetzen(p5, AR.statusName(this.db, "fertigung"));
      p5.montageTermin = A.plusTage(h, 6);
      // Einbauschrank: Ware komplett geliefert, Montage heute, Abnahme offen, ein Mangel
      for (const g of A.bestellvorschlag(this.db)) {
        const zeilen = g.zeilen.filter((z) => z.projekte.some((x) => x.id === p1.id)).map((z) => this.bestellZeile(z.material, z.projekte.find((x) => x.id === p1.id).menge));
        if (zeilen.length) { const b = this.bestellungAnlegen(g.lieferantId, zeilen, "Bestellung", p1); b.status = "geliefert"; b.zeilen.forEach((z) => (z.geliefert = z.menge)); }
      }
      p1.montageTermin = h;
      this.statusSetzen(p1, AR.statusName(this.db, "montage"));
      this.db.aufgaben.push({ id: id(), projektId: p1.id, art: "Mangel", text: "Tür rechts oben nachstellen, Spaltmaß ungleich", person: this.db.benutzer[2]?.name || "", frist: A.plusTage(h, 2), foto: "", erledigt: false, erstellt: h });
      this.db.termine.push({ id: id(), datum: h, zeit: "08:00", titel: "Aufmaß Familie Beispiel", art: "Aufmaß", person: this.ich()?.name || "", bis: "", stunden: "", projektId: p4.id, notiz: "" });
      this.db.termine.push({ id: id(), datum: A.plusTage(h, 1), zeit: "", titel: "Fertigung Teeküche", art: "Fertigung", person: this.db.benutzer[3]?.name || "", bis: A.plusTage(h, 3), stunden: "", projektId: p5.id, notiz: "" });
      for (const m of this.db.materialien) if (m.lager) { m.bestand = m.einheit === "m²" ? 12 : 40; m.mindest = m.einheit === "m²" ? 6 : 20; }
      this.db.materialien.find((m) => m.id === "band").bestand = 8;
      // Dazu liegt im Lager, was die laufenden Aufträge für sich festhalten (reserviert, bis es entnommen wird):
      // bei Lagerware ihr ganzer offener Bedarf, sonst die schon gelieferte Bestellung.
      const grund = new Map(this.db.materialien.map((m) => [m.id, R.zahl(m.bestand)]));
      for (const m of this.db.materialien) m.bestand = 1e9;
      const voll = R.lagerZuteilung(this.db);
      for (const m of this.db.materialien) {
        let fest = 0;
        for (const zeilen of voll.je.values()) { const z = zeilen.get(m.id); if (z) fest += z.eigenLager + (m.lager ? z.lager : 0); }
        m.bestand = Math.round((grund.get(m.id) + fest) * 100) / 100;
      }
      // Beispiel fürs Lagerbuch und die Inventur: eine abgeschlossene Inventur mit zwei Differenzen
      const band = this.db.materialien.find((m) => m.id === "band"), kante = this.db.materialien.find((m) => m.id === "kante-weiss");
      if (band && kante) {
        const inv = L.inventurNeu({ id: id(), zeit: A.plusTage(h, -20) + "T07:30:00.000Z", wer: this.db.benutzer[0]?.name || "" });
        band.bestand += 2; kante.bestand -= 5;
        L.inventurZaehlen(inv, band, band.bestand - 2, { wer: this.db.benutzer[2]?.name || "", zeit: A.plusTage(h, -20) + "T08:10:00.000Z" });
        L.inventurZaehlen(inv, kante, kante.bestand + 5, { wer: this.db.benutzer[2]?.name || "", zeit: A.plusTage(h, -20) + "T08:20:00.000Z" });
        L.inventurAbschliessen(this.db, inv, { wer: this.db.benutzer[0]?.name || "", zeit: A.plusTage(h, -20) + "T09:00:00.000Z" });
        this.db.inventuren.push(inv);
      }
      // Kleinauftrag: gestern erledigt gemeldet, die Rechnung nach Aufwand steht als nächster Schritt bereit
      const p6 = this.projektAnlegen("Schranktür richten");
      p6.kundeId = k3.id; p6.art = "klein"; p6.erstellt = A.plusTage(h, -2);
      p6.anfahrt = { ...this.anfahrtNeu(this.kundeAdresse(p6)), km: 6.5, minuten: "", quelle: "hand", ziel: "", stand: h };
      p6.angebotInfo = { ergebnis: "angenommen", angenommen: A.plusTage(h, -2) };
      const monteur = this.db.benutzer[2];
      this.db.zeiten.push({ id: id(), projektId: p6.id, datum: A.plusTage(h, -1), person: monteur?.name || "", benutzerId: monteur?.id || "", stunden: 1.25, taetigkeit: "Arbeit", gruppe: "Montage" });
      p6.erledigt = { datum: A.plusTage(h, -1), wer: monteur?.name || "", notiz: "Bänder nachgestellt, Schließblech versetzt.", foto: "", unterschrift: null };
      p6.status = AR.statusName(this.db, "erledigt");
      // Wartungsvertrag: nächste Wartung in knapp drei Wochen, steht auf „Heute“ als Vorschlag
      this.db.wartungen.push({ id: "w" + id(), kundeId: k2.id, objekt: "Eingangstür und Fenster Praxis", intervallMonate: "", preis: 180, beginn: A.plusTage(h, -700), letzte: A.plusTage(h, -345), naechste: A.plusTage(h, 20), notiz: "Beschläge ölen, Dichtungen prüfen", aktiv: true });
      this.demoStunden();
      this.db.meta.demo = true;
      this.db.meta.eingerichtet = true;
      this.db.firma.name = "Schreinerei Muster (Demo)";
      this.db.firma.zusatz = "Demo-Betrieb mit erfundenen Daten";
      this.db.firma.logoUrl = "";
      // Erfundene Bankverbindung und Steuernummer, damit im Demo-Betrieb Rechnungen gestellt werden können
      for (const f of ["strasse", "telefon", "fax", "email", "web", "ustid", "register", "inhaber", "kammer", "steuernr", "bank", "iban", "bic"]) this.db.firma[f] = { strasse: "Werkstattweg 1", telefon: "089 000000", email: "demo@example.org", steuernr: "000/000/00000 (Demo)", bank: "Musterbank (Demo)", iban: "DE00 0000 0000 0000 0000 00" }[f] || "";
      // Gesendete Angebote der Demo mit festgehaltener Fassung (erst hier: mit den Firmendaten der Demo)
      for (const p of [p2, p5]) p.angebotFassungen = [{ ...this.angebotJetzt(p), id: id(), gesendet: p.angebotInfo.gesendet, wie: "" }];
      this.melde("Demo-Betrieb geladen.");
    },
  };
}
