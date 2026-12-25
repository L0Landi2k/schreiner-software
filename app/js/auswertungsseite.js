// Oberfläche der Auswertung (Seite #/auswertung, nur mit Preisrecht): Zeitraumwahl, Kacheln, Balken, Tabellen, CSV.
// Nur Methoden (keine Getter). Gerechnet wird in auswertung.js auf dem rohen Datenstand; nichts wird gespeichert.
import * as AW from "./auswertung.js";
import * as A from "./ablauf.js";

const heute = () => A.isoTag(new Date());
let merk = { schluessel: "", wert: null }; // eine Rechnung je Datenstand und Zeitraum, nicht je Bindung

export function auswertungsseite() {
  return {
    ausw: { wahl: "", von: "", bis: "" },

    auswWahl() { return AW.zeitraumWahl(heute()); },
    auswStart() { if (!this.ausw.wahl) this.ausw.wahl = String(new Date().getFullYear()); },
    auswZeitraum() { return this.ausw.wahl === "frei" ? AW.zeitraum({ von: this.ausw.von, bis: this.ausw.bis }) : AW.zeitraum(this.ausw.wahl || String(new Date().getFullYear())); },
    auswSetzen(wahl) { this.ausw.wahl = wahl; if (wahl === "frei" && !this.ausw.von) { const z = AW.zeitraum(String(new Date().getFullYear())); this.ausw.von = z.von; this.ausw.bis = heute(); } },
    /** Die Kennzahlen des gewählten Zeitraums (leer ohne Preisrecht). */
    auswDaten() {
      const z = this.auswZeitraum(), h = heute();
      const schluessel = [this.dbStand, z.von, z.bis, h, this.werkstatt()].join("|");
      if (merk.schluessel !== schluessel) merk = { schluessel, wert: AW.auswertung(this.werkstatt() ? { regeln: {}, werte: {}, status: this.db.status } : Alpine.raw(this.db), z, h) };
      return merk.wert;
    },
    auswZeitText() { const z = this.auswZeitraum(); return `${this.datum(z.von) || "Anfang"} bis ${this.datum(z.bis) || "heute"}`; },
    auswBalken() { return AW.monatsBalkenSvg(AW.monatsReihe(this.auswDaten()), (n) => this.euro0(n)); },
    /** Anteil am größten Wert einer Liste in Prozent (für die waagrechten Balken). */
    auswAnteil(liste, wert, feld = "betrag") { const max = Math.max(0, ...liste.map((x) => Math.abs(x[feld] || 0))); return max > 0 ? Math.round((Math.abs(wert) / max) * 100) : 0; },
    auswCsv() {
      const a = this.auswDaten(), blob = new Blob(["\ufeff" + AW.auswertungCsv(a)], { type: "text/csv;charset=utf-8" });
      const l = document.createElement("a");
      l.href = URL.createObjectURL(blob); l.download = `auswertung-${a.von || "anfang"}-${a.bis || heute()}.csv`;
      document.body.append(l); l.click(); l.remove();
      setTimeout(() => URL.revokeObjectURL(l.href), 2000);
    },
  };
}
