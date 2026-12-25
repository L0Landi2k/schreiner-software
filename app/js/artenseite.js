// Oberfläche zu Projektarten (Phasen und Reiter je Art), Kleinauftrag/Reparatur (Erledigt-Meldung, Rechnung nach
// Aufwand), Wartungsverträgen und Kundenpflege (Dubletten, Zusammenführen, Baustellenadresse).
// Nur Methoden (keine Getter). Logik in arten.js, kleinauftrag.js und kundenpflege.js.
import * as R from "./rechnen.js";
import * as A from "./ablauf.js";
import * as AR from "./arten.js";
import * as KA from "./kleinauftrag.js";
import * as K from "./kundenpflege.js";

const heute = () => A.isoTag(new Date());
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function artenseite() {
  return {
    // ---------- Status über Schlüssel ----------
    statusNamen(p) { return AR.statusListe(this.db, p); },
    statusAlle() { return AR.alleStatus(this.db); },
    statusOffene() { return AR.alleStatus(this.db).filter((s) => AR.statusKey(this.db, s) !== "abgeschlossen"); },
    statusKlasse(s) { return "s-" + AR.statusStufe(this.db, s); },
    statusVor(a, b) { return AR.statusVor(this.db, a, b); },
    istFertig(p) { return AR.istAbgeschlossen(this.db, p); },
    phasenAlle() { return AR.PHASEN.map((k) => ({ id: k, name: AR.statusName(this.db, k) })); },

    // ---------- Projektarten ----------
    projektarten() { return AR.projektarten(this.db); },
    artVon(p) { return AR.artVon(this.db, p); },
    artKurz(p) { return AR.istKurz(this.db, p); },
    /** Art nur anzeigen, wenn sie etwas sagt (nicht beim vollen Ablauf). */
    artMarke(p) { const a = AR.artVon(this.db, p); return a.id === "auftrag" ? "" : a.name; },
    artSetzen(p, artId) {
      if (artId === (p.art || "auftrag")) return;
      if (artId === "auftrag") delete p.art; else p.art = artId;
      this.verlauf(p, `Projektart: ${AR.artVon(this.db, p).name}`);
    },
    /** Reiter des Projekts: [{ id, name, mehr }] – was die Art nicht braucht, liegt unter „Mehr“. Ohne Preisrecht ohne Preis-Reiter. */
    projektReiter(p) {
      const r = AR.reiterVon(this.db, p), w = this.werkstatt();
      const bau = (l, mehr) => l.filter((x) => !(w && AR.REITER_BUERO.includes(x))).map((x) => ({ id: x, name: AR.REITER_NAMEN[x], mehr }));
      return [...bau(r.haupt, false), ...bau(r.mehr, true)];
    },
    reiterHaupt(p) { return this.projektReiter(p).filter((t) => !t.mehr || t.id === this.tab); },
    reiterMehr(p) { return this.projektReiter(p).filter((t) => t.mehr && t.id !== this.tab); },
    // Einstellungen › Projektarten
    paNeu() { this.db.regeln.projektarten.push({ id: "pa" + id(), name: "Neue Art", phasen: ["anfrage", "auftrag", "erledigt", "abgeschlossen"], reiter: ["kalkulation", "material", "zeiten", "rechnung", "akte"], checklisten: [], intervallMonate: 0 }); },
    paFest(a) { return a.id === "auftrag"; },
    paBenutzt(a) { return this.db.projekte.filter((p) => (p.art || "auftrag") === a.id).length; },
    paWeg(a) {
      const n = this.paBenutzt(a);
      if (n) return this.melde(`${n} Projekt${n === 1 ? " hat" : "e haben"} diese Art. Sie kann nicht gelöscht werden.`);
      this.db.regeln.projektarten = this.db.regeln.projektarten.filter((x) => x.id !== a.id);
    },
    paPhasePflicht(key) { return ["anfrage", "auftrag", "abgeschlossen"].includes(key); },
    paHat(a, feld, key) { return feld === "phasen" ? AR.phasenDerArt(a).includes(key) : (a[feld] || []).includes(key); },
    paSchalten(a, feld, key, an) {
      const alle = feld === "phasen" ? AR.PHASEN : AR.REITER, l = new Set(feld === "phasen" ? AR.phasenDerArt(a) : a[feld] || []);
      if (an) l.add(key); else l.delete(key);
      a[feld] = alle.filter((k) => l.has(k));
    },
    paReiterAlle() { return AR.REITER.map((r) => ({ id: r, name: AR.REITER_NAMEN[r] })); },
    paChecklisteAn(a, v) { return !Array.isArray(a.checklisten) || a.checklisten.includes(v.id); },
    paChecklisteSchalten(a, v, an) {
      const l = new Set(Array.isArray(a.checklisten) ? a.checklisten : this.db.checklisten.map((x) => x.id));
      if (an) l.add(v.id); else l.delete(v.id);
      a.checklisten = [...l];
    },
    paStartwerte() {
      const da = new Set(this.db.regeln.projektarten.map((a) => a.id)), fehlt = AR.projektartenStandard().filter((a) => !da.has(a.id));
      if (!fehlt.length) return this.melde("Die Vorschläge sind alle noch da.");
      this.db.regeln.projektarten.push(...fehlt);
    },

    /** Etappe der Kunden-Updates: ab welcher Phase sie von selbst vorgeschlagen wird (alte Stände trugen die Stelle in der Statusliste). */
    kuEtappeBei(e) { return AR.phaseAusAlt(e.bei) || ""; },

    // ---------- Neue Anfrage: Kleinauftrag in einer Zeile ----------
    anfrageArt() { return AR.projektarten(this.db).find((a) => a.id === this.dialog?.artId) || AR.artVon(this.db, {}); },
    anfrageKurz() { return AR.artIstKurz(this.anfrageArt()); },
    /** Nach dem Anlegen: Art setzen, die eine Zeile als Position, auf Wunsch gleich als Auftrag. */
    anfrageKleinFertig(p, d) {
      const art = this.anfrageArt();
      if (art.id !== "auftrag") p.art = art.id;
      if (!AR.artIstKurz(art)) return false;
      const pos = KA.kleinPosition({ titel: p.titel, ...d.klein }, id);
      if (pos) p.positionen.push(pos);
      if (d.alsAuftrag) { p.angebotInfo = { ergebnis: "angenommen", angenommen: heute() }; this.statusSetzen(p, AR.statusName(this.db, "auftrag")); }
      return true;
    },

    // ---------- Erledigt melden (Werkstatt am Handy) ----------
    kaProjekt() { return this.db.projekte.find((x) => x.id === this.dialog?.projektId) || null; },
    kaErledigtDialog(p) { this.dialog = { art: "kaErledigt", projektId: p.id, stunden: "", gruppe: "Montage", notiz: "", foto: "", unterschrift: { striche: [] } }; },
    kaEntnahmeListe(p) { return Object.entries(p?.entnahme || {}).filter(([, n]) => R.zahl(n) > 0).map(([mid, n]) => ({ m: this.material(mid), menge: n })).filter((x) => x.m); },
    async kaFoto(ev) {
      const f = ev.target.files[0];
      ev.target.value = "";
      if (!f) return;
      try { this.dialog.foto = await this.fotoAblegen(f); } catch { this.melde("Foto konnte nicht gelesen werden."); }
    },
    kaErledigtSpeichern() {
      const d = this.dialog, p = this.kaProjekt();
      if (!p) return (this.dialog = null);
      const uhr = this.meineUhr();
      if (uhr?.projektId === p.id) this.uhrStop(uhr, true);
      const std = Math.max(0, R.zahl(d.stunden));
      if (std > 0) this.db.zeiten.unshift({ id: id(), projektId: p.id, datum: heute(), person: this.ich()?.name || "", benutzerId: this.ich()?.id || "", stunden: std, taetigkeit: "Arbeit", gruppe: d.gruppe || "" });
      p.erledigt = { datum: heute(), wer: this.ich()?.name || "", notiz: (d.notiz || "").trim(), foto: d.foto || "", unterschrift: d.unterschrift?.striche?.length ? d.unterschrift : null };
      if (d.foto) (p.fotos ||= []).push(d.foto);
      this.dialog = null;
      const ziel = AR.phasenVon(this.db, p).includes("erledigt") ? "erledigt" : AR.naechstePhase(this.db, p);
      if (ziel && this.statusSetzen(p, AR.statusName(this.db, ziel))) this.melde(this.werkstatt() ? "Erledigt gemeldet. Das Büro stellt die Rechnung." : "Erledigt. Die Rechnung steht als nächster Schritt bereit.");
    },

    // ---------- Rechnung nach Aufwand oder Festpreis ----------
    kaVorschlag(p) { return KA.rechnungVorschlag(this.db, p); },
    kaRechnungDialog(p) {
      if (this.werkstatt()) return this.melde("Die Rechnung stellt das Büro.");
      if (!p.kundeId) { this.melde("Bitte zuerst einen Kunden wählen."); return this.gehe("projekt", p.id, "akte"); }
      if (!this.rechnungMoeglich()) return;
      if (this.hatSchluss(p)) return this.gehe("projekt", p.id, "rechnung");
      const v = this.kaVorschlag(p);
      this.dialog = { art: "kaRechnung", projektId: p.id, weg: v.art, zeilen: v.zeilen.map((z) => ({ ...z })), leistungsdatum: p.erledigt?.datum || heute() };
    },
    kaRechnungZeileNeu() { this.dialog.zeilen.push({ titel: "", beschreibung: "", menge: 1, einheit: "", einzel: 0, gesamt: 0 }); },
    kaRechnungNetto() { return (this.dialog?.zeilen || []).reduce((s, z) => s + Math.round(R.zahl(z.menge) * R.zahl(z.einzel) * 100) / 100, 0); },
    async kaRechnungErstellen() {
      const d = this.dialog, pid = d.projektId;
      if (this.nrLaeuft) return;
      const r0 = KA.rechnungDaten(d.zeilen);
      if (r0.fehler) return this.melde(r0.fehler);
      if (!(await this.nummerVorbereiten("rechnung"))) return;
      const p = this.db.projekte.find((x) => x.id === pid);
      if (!p || this.hatSchluss(p)) return this.melde("Zu diesem Projekt wurde inzwischen auf einem anderen Gerät eine Rechnung gestellt.");
      this.neueRechnung.leistungsdatum = d.leistungsdatum || "";
      const r = this.rechnungAnlegen(p, "Rechnung", r0.daten);
      this.neueRechnung.leistungsdatum = "";
      const rid = r.id;
      this.dialog = null;
      await this.nummerMelden();
      this.druck = { art: "rechnung", id: rid };
    },

    // ---------- Wartungsverträge ----------
    wartungenVon(k) { return (this.db.wartungen || []).filter((w) => w.kundeId === k.id); },
    wartungNaechste(w) { return AR.wartungNaechste(this.db, w); },
    wartungIntervall(w) { return AR.wartungIntervall(this.db, w); },
    wartungNeu(k) { this.dialog = { art: "wartung", neu: true, daten: { id: "w" + id(), kundeId: k.id, objekt: "", intervallMonate: "", preis: "", beginn: heute(), letzte: "", naechste: "", notiz: "", aktiv: true } }; },
    wartungBearbeiten(w) { this.dialog = { art: "wartung", neu: false, daten: JSON.parse(JSON.stringify(Alpine.raw(w))) }; },
    wartungSpeichern() {
      const d = this.dialog.daten;
      if (!(d.objekt || "").trim()) return this.melde("Bitte eintragen, was gewartet wird, z. B. „Haustür und Fenster“.");
      d.objekt = d.objekt.trim();
      const i = this.db.wartungen.findIndex((w) => w.id === d.id);
      if (i >= 0) this.db.wartungen.splice(i, 1, d); else this.db.wartungen.push(d);
      this.dialog = null;
    },
    wartungWeg(w) { if (confirm(`Wartungsvertrag „${w.objekt}“ löschen?`)) { this.db.wartungen = this.db.wartungen.filter((x) => x.id !== w.id); this.dialog = null; } },
    /** Fällige Wartungen für „Heute“ (nur Büro: die Liste trägt Preise und kommt ohne Preisrecht gar nicht an). */
    wartungFaellig() { return this.werkstatt() ? [] : AR.wartungFaellig(this.db, heute()); },
    wartungText(x) { return `${x.ueberfaellig ? "überfällig seit" : "fällig am"} ${this.datum(x.am)}`; },
    /** Aus dem Vorschlag ein Projekt der Art „Wartung“ machen: Kunde, Titel, Pauschale als Festpreis, gleich als Auftrag. */
    wartungAnlegen(w) {
      const art = AR.projektarten(this.db).find((a) => a.id === (w.artId || "wartung")) || AR.projektarten(this.db).find((a) => AR.artIstKurz(a));
      const p = this.projektAnlegen("Wartung " + w.objekt);
      p.kundeId = w.kundeId; p.wartungId = w.id;
      if (art && art.id !== "auftrag") p.art = art.id;
      this.anfahrtVomKunden(p);
      if (R.zahl(w.preis) > 0) { p.positionen.push({ id: id(), titel: "Wartung " + w.objekt, beschreibung: w.notiz || "", stueck: 1, preisManuell: R.zahl(w.preis), eingabe: null, zeilen: [] }); if (p.anfahrt) p.anfahrt.aus = true; } // Pauschale: Anfahrt ist enthalten
      p.angebotInfo = { ergebnis: "angenommen", angenommen: heute() };
      this.statusSetzen(p, AR.statusName(this.db, "auftrag"));
      this.melde("Wartung angelegt. Termin einplanen, danach meldet die Werkstatt sie erledigt.");
      this.gehe("projekt", p.id);
    },
    /** Wartung abgeschlossen: Vertrag fortschreiben, der nächste Termin wird rechtzeitig auf „Heute“ vorgeschlagen. */
    wartungNachAbschluss(p) {
      const w = p.wartungId && (this.db.wartungen || []).find((x) => x.id === p.wartungId);
      if (!w) return;
      AR.wartungErledigt(this.db, w, p.erledigt?.datum || heute());
      if (w.naechste) this.verlauf(p, `Nächste Wartung „${w.objekt}“ am ${this.datum(w.naechste)}`);
    },

    // ---------- Kunden: Dubletten, zusammenführen ----------
    /** Wahrscheinliche Dubletten zum Kunden, der gerade angelegt wird (Fenster „Kunde“ und „Neue Anfrage“). */
    kdDubletten() {
      const d = this.dialog;
      if (d?.art === "kunde") return d.neu && !d.dubletteEgal ? K.dubletten(this.db.kunden, d.daten) : [];
      if (d?.art === "anfrage") return this.anfrageKunde() || d.dubletteEgal ? [] : K.dubletten(this.db.kunden, { name: d.kundeText, ...d.k });
      return [];
    },
    kdGrund(x) { return "gleiche " + x.gruende.join(", "); },
    /** Statt neu anzulegen den vorhandenen Kunden nehmen. */
    kdVerwenden(k) {
      const d = this.dialog;
      if (d.art === "anfrage") { d.kundeText = this.kundeEtikett(k); return; }
      if (d.fuerProjekt) { d.fuerProjekt.kundeId = k.id; this.anfahrtVomKunden(d.fuerProjekt); this.dialog = null; return; }
      this.dialog = null;
      this.gehe("kunde", k.id);
    },
    kdZusammenDialog(k) { this.dialog = { art: "kundenZusammen", bleibtId: k.id, wegId: "" }; },
    kdZusammenWahl() { const d = this.dialog; return this.db.kunden.filter((k) => k.id !== d?.bleibtId); },
    kdZusammenVorschlag() { const k = this.kunde(this.dialog?.bleibtId); return k ? K.dubletten(this.db.kunden, k, k.id) : []; },
    kdZusammenfuehren() {
      const d = this.dialog, weg = this.kunde(d.wegId), bleibt = this.kunde(d.bleibtId);
      if (!this.darfLoeschen()) return this.melde("Kunden führt das Büro zusammen.");
      if (!weg || !bleibt) return this.melde("Bitte den Kunden wählen, der aufgelöst wird.");
      if (!confirm(`„${weg.name || weg.firma}“ (Nr. ${weg.nr}) in „${bleibt.name || bleibt.firma}“ (Nr. ${bleibt.nr}) aufgehen lassen?\n\nProjekte, Mails und Wartungsverträge hängen danach an „${bleibt.name || bleibt.firma}“. Gestellte Rechnungen bleiben, wie sie sind.`)) return;
      const n = K.zusammenfuehren(this.db, d.bleibtId, d.wegId);
      this.dialog = null;
      if (n) this.melde(`Zusammengeführt: ${n.projekte} Projekt${n.projekte === 1 ? "" : "e"}, ${n.mails} Mail${n.mails === 1 ? "" : "s"}, ${n.rechnungen} Rechnung${n.rechnungen === 1 ? "" : "en"}.`);
    },
    kundeRechnungen(k) { return this.db.rechnungen.filter((r) => K.istKunde(k, r.kunde?.id) || this.db.projekte.some((p) => p.id === r.projektId && p.kundeId === k.id)); },

    // ---------- Baustellenadresse ----------
    baustelleHat(p) { return K.hatBaustelle(p); },
    baustelleText(p) { return K.einsatzText(p, this.kunde(p.kundeId)); },
    baustelleDialog(p) { this.dialog = { art: "baustelle", projektId: p.id, daten: { strasse: "", plz: "", ort: "", zusatz: "", ...(p.baustelle || {}) } }; },
    baustelleSpeichern() {
      const d = this.dialog, p = this.db.projekte.find((x) => x.id === d.projektId);
      if (!p) return (this.dialog = null);
      const b = Object.fromEntries(Object.entries(d.daten).map(([k, v]) => [k, String(v || "").trim()]));
      const vorher = this.kundeAdresse(p);
      if (b.strasse || b.plz || b.ort) p.baustelle = b; else delete p.baustelle;
      const jetzt = this.kundeAdresse(p);
      // Die Anfahrt folgt der Baustelle, solange der Auftrag nicht feststeht und niemand die Adresse selbst geändert hat
      if (p.anfahrt && !p.auftragStand && jetzt && jetzt !== vorher && (!p.anfahrt.adresse || p.anfahrt.adresse === vorher)) {
        Object.assign(p.anfahrt, { adresse: jetzt, km: "", minuten: "", quelle: "", ziel: "", stand: "" });
        if (this.db.regeln.entfernung?.aktiv && navigator.onLine !== false) this.entfernungBerechnen(p.anfahrt, true);
      }
      if (jetzt !== vorher) this.verlauf(p, p.baustelle ? `Baustelle: ${this.baustelleText(p)}` : "Baustelle wie Kundenadresse");
      this.dialog = null;
    },
  };
}
