// Kleinauftrag, Reparatur, Wartung: eine Zeile bei der Anfrage, Rechnung nach Aufwand oder zum Festpreis.
// Reine Funktionen ohne Oberfläche (Tests in app/tests/kleinauftrag.test.mjs); Oberfläche in artenseite.js.
import { zahl, projektRechnen, anfahrtRechnen, findeMaterial, zaehlPositionen } from "./rechnen.js";
import { belegPositionen } from "./angebot.js";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const pct = (v) => zahl(v) / 100;

/**
 * Die eine Position eines Kleinauftrags aus der Anfrage: Festpreis (Preis von Hand) oder grob geschätzt als freie
 * Zeile mit Stunden und Material (Einkauf). Ohne Angaben: null (dann wird nach Aufwand abgerechnet).
 * e: { titel, stunden, material, festpreis }
 */
export function kleinPosition(e, neueId) {
  const fest = String(e.festpreis ?? "").trim() !== "" ? r2(zahl(e.festpreis)) : null;
  const stunden = Math.max(0, zahl(e.stunden)), material = Math.max(0, zahl(e.material));
  if (fest === null && !stunden && !material) return null;
  const zeilen = stunden || material ? [{ id: neueId(), typ: "frei", name: "Arbeit und Material (geschätzt)", menge: 1, stunden, betrag: material }] : [];
  return { id: neueId(), titel: String(e.titel || "").trim() || "Leistung", beschreibung: "", stueck: 1, preisManuell: fest, eingabe: null, zeilen };
}
/** Ist für das Projekt ein Festpreis vereinbart? (jede zählende Position trägt einen Preis von Hand) */
export function hatFestpreis(p) {
  const l = zaehlPositionen(p);
  return l.length > 0 && l.every((x) => x.preisManuell !== null && x.preisManuell !== undefined && x.preisManuell !== "");
}
/** Stunden auf das Abrechnungsraster runden (db.regeln.kleinauftrag.rundungMinuten, immer auf; 0 = genau). */
export function stundenRunden(db, stunden) {
  const raster = zahl(db.regeln?.kleinauftrag?.rundungMinuten);
  if (raster <= 0) return r2(stunden);
  return r2((Math.ceil((stunden * 60) / raster - 1e-9) * raster) / 60);
}
/**
 * Vorschlag für die Rechnung eines Kleinauftrags. Festpreis: die Positionen wie vereinbart. Sonst nach Aufwand:
 * Ist-Zeit aus der Zeiterfassung × Stundensatz (Montage-Zeiten zum Montagesatz), entnommenes Material zum
 * Einkaufspreis mit Materialzuschlag, An- und Abfahrt als eigene Zeile. Liegt keine Zeit oder Entnahme vor, steht die
 * Schätzung aus der Anfrage da (`geschaetzt`), damit die Rechnung nie leer vorbelegt ist.
 * Liefert { art: "festpreis" | "aufwand", zeilen: [{ titel, beschreibung, menge, einheit, einzel, gesamt, geschaetzt }], netto }.
 */
export function rechnungVorschlag(db, p) {
  const e = projektRechnen(db, p);
  if (hatFestpreis(p)) {
    const zeilen = belegPositionen(e, { nurZaehlend: true }).positionen.map((x) => ({ ...x, einheit: "" }));
    if (e.rabatt > 0) zeilen.push({ titel: `Nachlass ${String(e.rabattProzent).replace(".", ",")} %`, beschreibung: "", menge: 1, einheit: "", einzel: -e.rabatt, gesamt: -e.rabatt });
    return { art: "festpreis", zeilen, netto: e.netto };
  }
  const w = db.werte, zeilen = [];
  const zeile = (titel, beschreibung, menge, einheit, einzel, extra = {}) => { menge = r2(menge); einzel = r2(einzel); if (menge > 0) zeilen.push({ titel, beschreibung, menge, einheit, einzel, gesamt: r2(menge * einzel), ...extra }); };
  // Arbeitszeit: Ist aus der Zeiterfassung, getrennt nach Satz
  let normal = 0, montage = 0;
  for (const t of db.zeiten || []) if (t.projektId === p.id) { if (t.gruppe === "Montage") montage += zahl(t.stunden); else normal += zahl(t.stunden); }
  const gleicherSatz = zahl(w.stundensatzMontage) === zahl(w.stundensatz);
  if (gleicherSatz) { normal += montage; montage = 0; }
  if (normal + montage > 0) {
    zeile("Arbeitszeit", "laut Zeiterfassung", stundenRunden(db, normal), "Std.", zahl(w.stundensatz));
    zeile("Arbeitszeit Montage", "laut Zeiterfassung", stundenRunden(db, montage), "Std.", zahl(w.stundensatzMontage));
  } else if (e.stunden > 0) zeile("Arbeitszeit", "", stundenRunden(db, e.stunden), "Std.", zahl(w.stundensatz), { geschaetzt: true });
  // Material: was für den Auftrag aus dem Lager entnommen wurde, zum Einkaufspreis mit Materialzuschlag
  let entnommen = 0;
  for (const [mid, menge] of Object.entries(p.entnahme || {})) {
    const m = findeMaterial(db, mid);
    if (!m || zahl(menge) <= 0) continue;
    entnommen++;
    zeile(m.name, "", zahl(menge), m.einheit || "", zahl(m.preis) * (1 + pct(w.materialzuschlag)));
  }
  if (!entnommen && e.material > 0) zeile("Material", "", 1, "", e.material, { geschaetzt: true });
  const fahrt = anfahrtRechnen(db, p.anfahrt);
  if (fahrt.aktiv && fahrt.preis > 0) zeile("An- und Abfahrt", "", 1, "", fahrt.preis);
  return { art: "aufwand", zeilen, netto: r2(zeilen.reduce((s, z) => s + z.gesamt, 0)) };
}
/** Aus den (im Fenster bearbeiteten) Zeilen die Daten der Rechnung: Summen neu gerechnet, leere Zeilen fallen weg. */
export function rechnungDaten(zeilen) {
  const positionen = [];
  for (const z of zeilen || []) {
    const menge = r2(zahl(z.menge)), einzel = r2(zahl(z.einzel));
    if (!String(z.titel || "").trim() || !menge) continue;
    const x = { titel: String(z.titel).trim(), beschreibung: String(z.beschreibung || "").trim(), menge, einzel, gesamt: r2(menge * einzel) };
    if (z.einheit) x.einheit = z.einheit;
    positionen.push(x);
  }
  const netto = r2(positionen.reduce((s, x) => s + x.gesamt, 0));
  if (!positionen.length || netto <= 0) return { fehler: "Die Rechnung braucht mindestens eine Zeile mit Betrag." };
  return { daten: { netto, positionen } };
}
