// Oberfläche zu Zahlungen, offenen Posten, Mahnwesen, Rechnungsausgangsbuch und E-Rechnung im Ausgang.
// Nur Methoden (keine Getter). Rechenlogik in zahlungen.js und erechnungAus.js; die Rechnung selbst bleibt unverändert,
// hier wachsen nur `zahlungen`, `mahnungen` und `mahnsperre`.
import * as Z from "./zahlungen.js";
import * as ER from "./erechnungAus.js";
import * as DV from "./datev.js";
import * as B from "./belege.js";
import { pdfMitAnhang } from "./pdfAnhang.js";

const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const jetztIso = () => new Date().toISOString();
const utf8Blob = (text, typ) => new Blob([text], { type: typ });

export function zahlungsseite() {
  return {
    zl: { ansicht: "alle", filter: "alle", sort: "faellig", zeit: String(new Date().getFullYear()) },

    // ---------- Stand ----------
    zlStand(r) { return Z.rechnungStand(r, this.db.regeln, heute(), this.kunde(r?.kunde?.id)); },
    zlZahlungen(r) { return Z.zahlungenVon(r); },
    zlMahnungen(r) { return Z.mahnungenVon(r); },
    zlArten() { return Z.zahlungsarten(this.db.regeln); },
    zlAlt(r) { return Z.altBezahlt(r); },
    zlVorschlag(r) { return Z.mahnVorschlag(r, this.db.regeln, heute(), this.kunde(r?.kunde?.id)); },
    /** Unterzeile in Listen: „offen 1.200,00 € von 2.380,00 €“, Mahnstufe, Sperre. */
    zlUnter(r) {
      const s = this.zlStand(r), t = [];
      if (!s.zaehlt || s.ausgeglichen) return "";
      if (s.teil || s.gebuehren) t.push(`offen ${this.euro(s.offen)}`);
      if (s.tageUeber) t.push(`${s.tageUeber} ${s.tageUeber === 1 ? "Tag" : "Tage"} überfällig`);
      if (s.letzteMahnung) t.push(`${s.letzteMahnung.name} am ${this.datum(s.letzteMahnung.datum)}`);
      return t.join(" · ");
    },

    // ---------- Zahlungen ----------
    /** Zahlung buchen (Rechnung per ID frisch geholt). Liefert true, wenn gebucht. */
    zlBuchen(rechnungId, { betrag, datum, art, notiz = "" }) {
      const r = this.db.rechnungen.find((x) => x.id === rechnungId);
      if (!r) return false;
      const z = Z.zahlungBauen({ id: id(), datum, betrag, art: art || this.zlArten()[0], notiz, wer: this.ich()?.name || "", zeit: jetztIso() });
      const fehler = Z.zahlungFehler(r, z, this.db.regeln, heute());
      if (fehler) { this.melde(fehler); return false; }
      Z.zahlungBuchen(r, z, this.db.regeln);
      const s = this.zlStand(r), p = this.db.projekte.find((x) => x.id === r.projektId);
      const was = z.art === Z.SKONTO ? `Skonto ${this.euro(z.betrag)} zu ${r.nr} ausgebucht` : `Zahlung ${this.euro(z.betrag)} zu ${r.nr} gebucht (${z.art})`;
      if (p) this.verlauf(p, was + (s.ausgeglichen ? ", Rechnung ausgeglichen" : `, offen ${this.euro(s.offen)}`), { art: "beleg", nurBuero: true });
      this.melde(s.ausgeglichen ? `${r.nr} ist bezahlt.` : `Gebucht. Offen bleiben ${this.euro(s.offen)}.`);
      return true;
    },
    /** Ein Tipp: der ganze offene Betrag, heute. */
    zlHeuteBezahlt(r) { return this.zlBuchen(r.id, { betrag: this.zlStand(r).offen, datum: heute() }); },
    /** „Bezahlt am“ im Rechnungsfenster: der ganze offene Betrag an einem anderen Tag. */
    bezahltSetzen(r, am) {
      if (!am) return false;
      return this.zlBuchen(r.id, { betrag: this.zlStand(r).offen, datum: am });
    },
    /** Rechnungsfenster mit aufgeklapptem Feld für eine Teilzahlung. */
    zlTeil(r) {
      this.dialog = { art: "rechnung", daten: r, teil: { betrag: this.zlStand(r).offen, datum: heute(), zahlart: this.zlArten()[0] || "", notiz: "" } };
    },
    zlTeilAuf() { const d = this.dialog; d.teil = d.teil ? null : { betrag: this.zlStand(d.daten).offen, datum: heute(), zahlart: this.zlArten()[0] || "", notiz: "" }; },
    zlTeilBuchen() {
      const d = this.dialog, t = d?.teil;
      if (!t) return;
      if (this.zlBuchen(d.daten.id, { betrag: t.betrag, datum: t.datum, art: t.zahlart, notiz: t.notiz })) this.dialog = { art: "rechnung", daten: this.db.rechnungen.find((x) => x.id === d.daten.id) };
    },
    zlSkonto(r) { return Z.skontoMoeglich(r, this.db.regeln, heute()); },
    zlSkontoBuchen(r) {
      const sk = this.zlSkonto(r);
      if (sk) this.zlBuchen(r.id, { betrag: sk.betrag, datum: heute(), art: Z.SKONTO, notiz: `${String(sk.prozent).replace(".", ",")} % Skonto` });
    },
    zlLoeschen(r, z) {
      if (!confirm(`Zahlung über ${this.euro(z.betrag)} vom ${this.datum(z.datum)} löschen?\n\nDie Rechnung ${r.nr} ist danach wieder um diesen Betrag offen.`)) return;
      r = this.db.rechnungen.find((x) => x.id === r.id);
      if (!r) return;
      Z.zahlungLoeschen(r, z.id, { wer: this.ich()?.name || "", zeit: jetztIso() }, this.db.regeln);
      const p = this.db.projekte.find((x) => x.id === r.projektId);
      if (p) this.verlauf(p, `Zahlung ${this.euro(z.betrag)} zu ${r.nr} gelöscht, offen ${this.euro(this.zlStand(r).offen)}`, { art: "beleg", nurBuero: true });
      this.melde("Zahlung gelöscht.");
    },
    /** Rechnung von früher („bezahlt am“ ohne einzelne Zahlungen) wieder öffnen. */
    zlAltZurueck(r) {
      if (!confirm(`Rechnung ${r.nr} wieder als offen führen?`)) return;
      r = this.db.rechnungen.find((x) => x.id === r.id);
      if (!r) return;
      Z.altZuruecknehmen(r, { wer: this.ich()?.name || "", zeit: jetztIso() });
      const p = this.db.projekte.find((x) => x.id === r.projektId);
      if (p) this.verlauf(p, `Zahlung zu ${r.nr} zurückgenommen, offen ${this.euro(r.brutto)}`, { art: "beleg", nurBuero: true });
    },

    // ---------- Offene Posten, Ausgangsbuch ----------
    zlPosten() { return Z.offenePosten(this.db, heute(), { filter: this.zl.filter, sort: this.zl.sort }); },
    zlSummen() { return Z.opSummen(Z.offenePosten(this.db, heute())); },
    zlFilterWahl() { const alle = Z.offenePosten(this.db, heute()); return Z.OP_FILTER.map(([f, name]) => ({ id: f, name, zahl: f === "alle" ? alle.length : Z.offenePosten(this.db, heute(), { filter: f }).length })); },
    /** Zeile auf „Heute“: „3 Rechnungen überfällig“ mit Betrag, oder null. */
    zlHeute() {
      if (this.werkstatt()) return null;
      const s = this.zlSummen();
      return s.anzahlUeber ? { text: `${s.anzahlUeber} ${s.anzahlUeber === 1 ? "Rechnung" : "Rechnungen"} überfällig`, betrag: s.ueberfaellig, mahnen: s.mahnen } : null;
    },
    /** Überfällige Rechnungen für „Heute“ (höchstens fünf; der Rest steht in den offenen Posten). */
    zlHeuteListe() { return this.werkstatt() ? [] : Z.offenePosten(this.db, heute(), { filter: "ueberfaellig" }).slice(0, 5); },
    zlZuPosten(filter = "ueberfaellig") { this.zl.filter = filter; this.gehe("rechnungen", "offen"); },
    zlZeitWahl() {
      const jahre = [...new Set([String(new Date().getFullYear()), ...this.db.rechnungen.map((r) => String(r.datum || "").slice(0, 4))].filter(Boolean))].sort().reverse();
      const aus = [{ id: "alle", name: "Alles" }];
      for (const j of jahre) {
        aus.push({ id: j, name: "Jahr " + j });
        for (let q = 4; q >= 1; q--) aus.push({ id: `${j}-Q${q}`, name: `${q}. Quartal ${j}` });
        for (let m = 12; m >= 1; m--) aus.push({ id: `${j}-${String(m).padStart(2, "0")}`, name: new Date(Number(j), m - 1, 1).toLocaleDateString("de-DE", { month: "long", year: "numeric" }) });
      }
      return aus;
    },
    zlBuch() { return Z.ausgangsbuch(this.db, Z.zeitraumVon(this.zl.zeit), heute()); },
    zlCsv(was) {
      const text = was === "buch" ? Z.ausgangsbuchCsv(this.zlBuch()) : Z.opCsv(this.zlPosten(), heute());
      const name = was === "buch" ? `Rechnungsausgangsbuch_${this.zl.zeit === "alle" ? "alles" : this.zl.zeit}.csv` : `Offene_Posten_${heute()}.csv`;
      this.dateiLaden(utf8Blob("\ufeff" + text, "text/csv;charset=utf-8"), name);
    },

    // ---------- Mahnwesen ----------
    zlSperre(r) { return this.zlStand(r).sperre; },
    zlSperreSetzen(r, an, grund = "") {
      r = this.db.rechnungen.find((x) => x.id === r.id);
      if (!r) return;
      r.mahnsperre = an ? { grund: String(grund || "").trim(), wer: this.ich()?.name || "", zeit: jetztIso() } : null;
    },
    /** „Mahnen“: Mahnschreiben der nächsten Stufe als Entwurf in der Druckansicht. Gesendet und vermerkt wird erst dort. */
    zlMahnen(r) {
      const v = this.zlVorschlag(r);
      if (!v) return this.melde(this.zlStand(r).ausgeglichen ? "Diese Rechnung ist ausgeglichen." : "Die letzte Mahnstufe ist erreicht. Weitere Schritte (Inkasso, Anwalt) bitte von Hand.");
      if (v.gesperrt) return this.melde(`Nicht mahnen: ${v.gesperrt}`);
      if (!this.zlStand(r).tageUeber) return this.melde("Diese Rechnung ist noch nicht überfällig.");
      this.dialog = null;
      this.druck = { art: "mahnung", id: r.id, frist: v.frist, gebuehr: v.gebuehr };
    },
    /** Schon verschicktes Mahnschreiben noch einmal ansehen. */
    zlMahnungZeigen(r, m) { this.dialog = null; this.druck = { art: "mahnung", id: r.id, mahnungId: m.id }; },
    /** Was die Druckansicht „Mahnschreiben“ zeigt: { r, m, sicht, entwurf } oder null. Liest nur die festgeschriebene Rechnung. */
    druckMahnung() {
      const d = this.druck;
      if (d?.art !== "mahnung") return null;
      const r = this.db.rechnungen.find((x) => x.id === d.id);
      if (!r) return null;
      const m = d.mahnungId ? Z.mahnungenVon(r).find((x) => x.id === d.mahnungId) : Z.mahnungBauen(r, this.db.regeln, { id: "entwurf", heute: heute(), frist: d.frist, gebuehr: d.gebuehr, wer: this.ich()?.name || "" }, null);
      return m ? { r, m, sicht: Z.mahnSicht(r, m), entwurf: !d.mahnungId, gruss: B.rechnungSicht(this.db, r).texte.gruss } : null;
    },
    /** Angaben für den Mail-Dialog (Baustein je Stufe, Platzhalter für offenen Betrag und neue Frist). */
    zlMahnInfo() {
      const x = this.druckMahnung();
      if (!x) return null;
      const { r, m, sicht } = x, p = this.db.projekte.find((y) => y.id === r.projektId) || null, k = r.kunde || this.kunde(p?.kundeId);
      return { art: "mahnung", anlass: "mahnung", bausteinId: m.baustein || "", rechnung: r, projekt: p, kunde: k, titel: `${m.name} ${r.nr}`, an: k?.email || this.kunde(k?.id)?.email || "", betrag: sicht.offen, mahnung: JSON.parse(JSON.stringify(m)),
        extra: { offen: this.euro(sicht.offen), frist: this.datum(m.frist), mahnstufe: m.name, mahngebuehr: m.gebuehr ? this.euro(m.gebuehr) : "" } };
    },
    /** Nach dem Senden (oder „per Post verschickt“): Mahnung an der Rechnung vermerken, PDF am Projekt ablegen. */
    zlMahnungVermerken(info, blob, wie) {
      const r = this.db.rechnungen.find((x) => x.id === info.rechnung?.id), m0 = info.mahnung;
      if (!r || !m0) return false;
      if (m0.id !== "entwurf") { const p = this.db.projekte.find((x) => x.id === r.projektId); if (p) this.verlauf(p, `${m0.name} zu ${r.nr} erneut gesendet ${wie}`, { art: "beleg", nurBuero: true }); this.druck = null; return true; }
      const m = { ...m0, id: id(), wer: this.ich()?.name || "", zeit: jetztIso(), wie };
      if (!Z.mahnungVermerken(r, m)) { this.melde("Diese Mahnstufe ist für die Rechnung schon vermerkt."); return false; }
      const p = this.db.projekte.find((x) => x.id === r.projektId);
      if (p) this.verlauf(p, `${m.name} zu ${r.nr} verschickt ${wie}: offen ${this.euro(m.offen)}${m.gebuehr ? ", darin Mahngebühr " + this.euro(m.gebuehr) : ""}, neue Frist ${this.datum(m.frist)}`, { art: "beleg", nurBuero: true });
      if (blob) this.dokBelegAblegen?.({ ...info, projekt: p, mahnung: m }, blob);
      this.druck = null;
      this.melde(`${m.name} vermerkt. Neue Frist: ${this.datum(m.frist)}.`);
      return true;
    },
    /** Entwurf ohne E-Mail verschickt (Brief): PDF erzeugen, ablegen, vermerken. */
    async zlMahnungPost() {
      if (this.pdfLaeuft || !this.druckMahnung()?.entwurf) return;
      if (!confirm("Mahnschreiben als verschickt vermerken?\n\nDie Mahnstufe steht danach an der Rechnung, das Schreiben liegt als PDF am Projekt.")) return;
      this.pdfLaeuft = true;
      try {
        const info = this.zlMahnInfo();
        const { blob } = await this.pdfAusDruck();
        this.zlMahnungVermerken(info, blob, "per Post");
      } catch (e) { this.melde("PDF konnte nicht erzeugt werden: " + (e.message || e)); }
      finally { this.pdfLaeuft = false; }
    },
    zlStufeNeu() {
      const l = this.db.regeln.mahnung.stufen;
      l.push({ id: "s" + id(), name: `${l.length}. Mahnung`, nachTagen: l.at(-1)?.nachTagen ?? 0, fristTage: l.at(-1)?.fristTage ?? 0, gebuehr: l.at(-1)?.gebuehr ?? 0, baustein: l.at(-1)?.baustein || "", text: l.at(-1)?.text || "" });
    },
    zlStufeWeg(i) {
      const l = this.db.regeln.mahnung.stufen;
      if (l.length <= 1) return this.melde("Mindestens eine Stufe bleibt.");
      if (confirm(`Stufe „${l[i].name}“ entfernen? Schon verschickte Mahnungen bleiben an den Rechnungen stehen.`)) l.splice(i, 1);
    },
    zlBausteineMahnung() { return this.db.textbausteine.filter((b) => b.anlass === "mahnung"); },

    // ---------- E-Rechnung ----------
    erFormate() { return ER.FORMATE; },
    erFormat(r) { return ER.erechnungFormat(this.db.regeln, this.kunde(r?.kunde?.id) || r?.kunde); },
    erFormatName(f) { return ER.FORMATE.find((x) => x[0] === f)?.[1] || ""; },
    erOpt(r, format) { return { format, kunde: this.kunde(r.kunde?.id), ursprung: r.stornoVon ? this.db.rechnungen.find((x) => x.nr === r.stornoVon && x.id !== r.id) || null : null }; },
    /** XML einer Rechnung: { xml, fehler, hinweise, name }. Ohne festes Format gilt das des Kunden, sonst EN 16931. */
    erBauen(r, format = "") {
      const f = format || (this.erFormat(r) === "xrechnung" ? "xrechnung" : "zugferd"), opt = this.erOpt(r, f);
      const p = ER.erechnungPruefen(r, opt);
      return { format: f, ...p, xml: p.fehler.length ? "" : ER.ciiXml(r, opt), name: ER.erechnungDateiname(r, f) };
    },
    erFehlt(fehler) { this.dialog = { art: "hinweis", titel: "E-Rechnung nicht möglich", text: `Für die E-Rechnung fehlt noch: ${fehler.join("; ")}.` }; },
    /** Knopf „E-Rechnung (XML)“. */
    erHerunterladen(r, format = "") {
      const e = this.erBauen(r, format);
      if (e.fehler.length) return this.erFehlt(e.fehler);
      this.dateiLaden(utf8Blob(e.xml, "application/xml"), e.name);
      this.melde(e.hinweise[0] || `E-Rechnung ${e.format === "xrechnung" ? "(XRechnung)" : "(EN 16931)"} gespeichert.`);
    },
    /**
     * Anhänge für den Versand einer Rechnung im Format des Kunden. Liefert die Liste oder null (abgebrochen).
     * ZUGFeRD im Server-Betrieb: der Server bettet die XML als PDF/A-3 ein (eine Datei). Sonst: PDF mit eingebetteter
     * XML als Sichtkopie (kein geprüftes PDF/A-3) und die XML zusätzlich als eigene Datei – sie ist die Rechnung.
     */
    async erAnhaenge(r, blob, name) {
      const nurPdf = [{ name, blob, beleg: true }];
      const format = this.erFormat(r);
      if (format === "aus") return nurPdf;
      const e = this.erBauen(r, format);
      if (e.fehler.length) return confirm(`Dieser Kunde bekommt Rechnungen als E-Rechnung (${this.erFormatName(format)}). Dafür fehlt noch:\n\n• ${e.fehler.join("\n• ")}\n\nNur das PDF senden?`) ? nurPdf : null;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const titel = `${r.art} ${r.nr}`;
      if (format === "zugferd" && this.srv?.aktiv) {
        try {
          const pdf = await this.serverErechnungPdf(bytes, e.xml, titel);
          return [{ name, blob: new Blob([pdf], { type: "application/pdf" }), beleg: true, hinweis: "ZUGFeRD: PDF mit eingebetteter E-Rechnung" }];
        } catch (f) { console.warn("E-Rechnung am Server", f); }
      }
      const sicht = this.erEinbetten(r, bytes, e.xml) || blob;
      return [{ name, blob: sicht, beleg: true, hinweis: "Sichtkopie" }, { name: e.name, blob: utf8Blob(e.xml, "application/xml"), fest: true, hinweis: "E-Rechnung (maßgeblich)" }];
    },

    /** XML in die Sichtkopie einbetten (kein geprüftes PDF/A-3, siehe pdfAnhang.js). Liefert den Blob oder null. */
    erEinbetten(r, bytes, xml) {
      try { return new Blob([pdfMitAnhang(bytes, { name: "factur-x.xml", text: xml, beschreibung: "E-Rechnung " + r.nr }, { titel: `${r.art} ${r.nr}`, ersteller: "Schreiner-Plattform" })], { type: "application/pdf" }); }
      catch (f) { console.warn("XML einbetten", f); return null; }
    },
    /** PDF einer Rechnung für Download und Ablage: mit eingebetteter XML, wenn der Kunde E-Rechnungen bekommt und nichts fehlt. */
    async erPdf(r, blob) {
      if (this.erFormat(r) === "aus") return blob;
      const e = this.erBauen(r);
      if (e.fehler.length) return blob;
      return this.erEinbetten(r, new Uint8Array(await blob.arrayBuffer()), e.xml) || blob;
    },

    // ---------- DATEV: Debitoren ----------
    zlDebitorFehlt() { return DV.debitorFehlt(this.db); },
    zlDebitorVorschlag() { return DV.debitorVorschlag(this.db); },
    zlDebitorenVergeben() {
      const n = DV.debitorenVergeben(this.db);
      this.melde(n ? `${n} ${n === 1 ? "Kunde hat" : "Kunden haben"} jetzt eine Debitorennummer. Sie steht am Kunden und ist dort änderbar.` : "Keine Nummer vergeben: Der Nummernkreis ist voll oder passt nicht zur Kontenlänge (Einstellungen › DATEV).");
      this.datevVorschau?.();
    },
  };
}
