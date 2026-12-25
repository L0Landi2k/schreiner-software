// Angebot komfortabler: Projekt kopieren, Positionen übernehmen, sortieren und gliedern, Alternativ- und
// Bedarfspositionen, Favoriten. Reine Funktionen ohne Oberfläche (Tests in app/tests/angebot.test.mjs);
// die Oberfläche liegt in angebotseite.js, gerechnet wird in rechnen.js (projektRechnen: `alle`, `abschnitte`).
import { istAbschnitt, zaehlt } from "./rechnen.js";

const kopie = (x) => JSON.parse(JSON.stringify(x));
const sauber = (v) => (v === undefined || v === null ? "" : String(v).trim());

// ---------- Kopieren ----------
/**
 * Positionen kopieren (neue IDs für Positionen und Zeilen). Was zu einem Auftrag gehört, bleibt zurück:
 * Nachtragsvermerk, anerkannter Stand (`lautAuftrag`), reine Nachtrags-Differenzen und entfallene Positionen.
 * Verweise „Alternative zu“ zeigen auf die Kopie; fehlt das Ziel, wird die Alternative zur Bedarfsposition.
 */
export function positionenKopie(positionen, neueId) {
  const ids = new Map(), aus = [];
  for (const p of positionen || []) {
    if (p.wahl === "entfallen") continue;
    if (p.nachtrag && !(p.zeilen || []).length) continue; // Differenz- und Minderungszeilen eines Auftrags
    const k = kopie(p);
    delete k.nachtrag; delete k.lautAuftrag; delete k.ersetztDurch;
    k.id = neueId();
    ids.set(p.id, k.id);
    for (const z of k.zeilen || []) z.id = neueId();
    aus.push(k);
  }
  for (const k of aus) {
    if (!k.alternativZu) continue;
    if (ids.has(k.alternativZu)) k.alternativZu = ids.get(k.alternativZu);
    else { delete k.alternativZu; if (k.wahl === "alternativ") k.wahl = "optional"; }
  }
  return aus;
}
/**
 * Ein Projekt als neues Projekt kopieren: Positionen, Gliederung, Nachlass, Betreff, Angebotstexte, Projektart,
 * Schlagworte, auf Wunsch die Aufmaße. Nicht kopiert werden Belege, Fassungen, Auftrag, Zeiten, Entnahmen, Hinweise,
 * Dokumente, Abnahme und Verlauf. Die Preise rechnet das neue Projekt mit den heutigen Werten.
 * k: { id, nr, heute, status, titel, kundeId, aufmass (ja/nein), neueId, wer }
 */
export function projektKopie(p, k) {
  const gleicherKunde = (k.kundeId ?? p.kundeId) === p.kundeId;
  const neu = {
    id: k.id, nr: k.nr, titel: sauber(k.titel) || sauber(p.titel) + " (Kopie)", kundeId: k.kundeId ?? p.kundeId ?? "", status: k.status, erstellt: k.heute,
    rabatt: p.rabatt || 0, positionen: positionenKopie(p.positionen, k.neueId), notizen: "", montageTermin: "", angebotNr: "", angebotDatum: "", betreff: sauber(p.betreff),
    entnommen: false, tags: [...(p.tags || [])],
    // Die Anfahrt hängt an der Adresse: nur beim selben Kunden übernehmen (sonst setzt sie die Oberfläche neu)
    anfahrt: gleicherKunde && p.anfahrt ? kopie(p.anfahrt) : null,
    verlauf: [{ zeit: k.zeit || "", text: `Kopiert aus Projekt ${p.nr}${p.titel ? " „" + p.titel + "“" : ""}`, wer: k.wer || "" }],
    kopieVon: p.id,
  };
  if (p.art) neu.art = p.art;
  if (p.angebotTexte) neu.angebotTexte = kopie(p.angebotTexte);
  if (gleicherKunde && p.baustelle) neu.baustelle = kopie(p.baustelle);
  if (k.aufmass && (p.aufmass || []).length) neu.aufmass = p.aufmass.map((a) => ({ ...kopie(a), id: k.neueId() }));
  return neu;
}
/** Einzelne Positionen eines anderen Projekts übernehmen: Kopien der gewählten IDs in der Reihenfolge der Quelle. */
export function positionenUebernehmen(quelle, ids, neueId) {
  const wahl = new Set(ids || []);
  return positionenKopie((quelle?.positionen || []).filter((p) => wahl.has(p.id) && !istAbschnitt(p)), neueId);
}

// ---------- Sortieren und gliedern ----------
/** Position oder Abschnitt um eine Stelle nach oben (-1) oder unten (+1) schieben. Liefert eine neue Liste. */
export function verschieben(positionen, id, richtung) {
  const l = [...(positionen || [])], i = l.findIndex((p) => p.id === id), j = i + (richtung < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= l.length) return l;
  [l[i], l[j]] = [l[j], l[i]];
  return l;
}
/** Position oder Abschnitt an die Stelle von `zielId` ziehen (davor; `danach` = dahinter). Liefert eine neue Liste. */
export function einsortieren(positionen, id, zielId, danach = false) {
  const l = [...(positionen || [])], i = l.findIndex((p) => p.id === id);
  if (i < 0 || id === zielId) return l;
  const [x] = l.splice(i, 1);
  const j = l.findIndex((p) => p.id === zielId);
  if (j < 0) { l.splice(i, 0, x); return l; }
  l.splice(j + (danach ? 1 : 0), 0, x);
  return l;
}
// `zeilen` bleibt leer: So kommt jede Stelle, die über die Zeilen aller Positionen geht, ohne Sonderfall aus.
export const neuerAbschnitt = (id, titel = "") => ({ id, art: "abschnitt", titel, zeilen: [] });
export const hatAbschnitte = (p) => (p?.positionen || []).some(istAbschnitt);

// ---------- Alternativ- und Bedarfspositionen ----------
export const WAHL_TEXT = { alternativ: "Alternativ", optional: "Optional", entfallen: "Entfällt" };
/** Positionen, über die beim Auftrag noch entschieden wird (Alternativen und Bedarfspositionen). */
export const wahlOffen = (p) => (p?.positionen || []).filter((x) => x.wahl === "alternativ" || x.wahl === "optional");
/** Mögliche Grundpositionen für „Alternative zu“: alles, was zählt (ohne die Position selbst). */
export const wahlZiele = (p, pos) => (p?.positionen || []).filter((x) => zaehlt(x) && x.id !== pos?.id);
/** Kennzeichnung setzen: "" (normale Position), "optional" oder "alternativ" (mit Grundposition `zuId`). Verändert pos. */
export function wahlSetzen(pos, wahl, zuId = "") {
  if (wahl === "alternativ" && zuId) { pos.wahl = "alternativ"; pos.alternativZu = zuId; }
  else if (wahl === "optional" || wahl === "alternativ") { pos.wahl = "optional"; delete pos.alternativZu; }
  else { delete pos.wahl; delete pos.alternativZu; }
  return pos;
}
/**
 * Beim Auftrag: Die gewählten Alternativen und Bedarfspositionen werden normale Positionen. Eine gewählte Alternative
 * ersetzt ihre Grundposition (die bleibt als „entfallen“ dokumentiert, zählt aber nirgends mehr). Nicht Gewähltes
 * bleibt gekennzeichnet stehen, außerhalb jeder Rechnung. Wählt jemand zwei Alternativen zur selben Position, gilt
 * die erste. Verändert p, liefert { gewaehlt: [Titel], entfallen: [Titel] }.
 */
export function wahlAnwenden(p, ids) {
  const wahl = new Set(ids || []), ersetzt = new Set(), aus = { gewaehlt: [], entfallen: [] };
  for (const pos of p.positionen || []) {
    if (!wahl.has(pos.id) || (pos.wahl !== "alternativ" && pos.wahl !== "optional")) continue;
    if (pos.wahl === "alternativ" && pos.alternativZu) {
      if (ersetzt.has(pos.alternativZu)) continue;
      const grund = p.positionen.find((x) => x.id === pos.alternativZu);
      if (grund && zaehlt(grund)) { grund.wahl = "entfallen"; grund.ersetztDurch = pos.id; ersetzt.add(grund.id); aus.entfallen.push(grund.titel || ""); }
    }
    delete pos.wahl;
    pos.gewaehlt = true; // im Angebot stand sie als Alternative/Option
    aus.gewaehlt.push(pos.titel || "");
  }
  return aus;
}

// ---------- Druck: Zeilen eines Belegs ----------
/** Hinweis unter einer Position, die nicht in der Summe steht. */
export function wahlHinweis(x) {
  if (x.kenn === "alternativ") return `Alternativ${x.zuNr ? " zu Pos. " + x.zuNr : ""} – nicht in der Summe enthalten`;
  if (x.kenn === "optional") return "Optional – nicht in der Summe enthalten";
  if (x.kenn === "entfallen") return "Entfällt – nicht in der Summe enthalten";
  return "";
}
/**
 * Zeilen der Positionstabelle eines Belegs (Angebot oder Rechnung) für Druckansicht und PDF:
 * { typ: "abschnitt", nr, titel } · { typ: "position", nr, titel, beschreibung, menge, einzel, gesamt, kenn, hinweis }
 * · { typ: "zwischensumme", titel, betrag }. Belege von vor der Gliederung (ohne `nr`) werden 1, 2, 3 … gezählt.
 */
export function belegZeilen(beleg) {
  const abschnitte = new Map((beleg?.abschnitte || []).map((a) => [a.nr, a]));
  const zeilen = [];
  let offen = null;
  const schliessen = () => { if (offen) zeilen.push({ typ: "zwischensumme", titel: "Zwischensumme " + (offen.titel || "Abschnitt " + offen.nr), betrag: offen.summe }); offen = null; };
  (beleg?.positionen || []).forEach((p, i) => {
    const a = p.abschnitt ? abschnitte.get(p.abschnitt) : null;
    if ((a || null) !== offen) { schliessen(); if (a) { offen = a; zeilen.push({ typ: "abschnitt", nr: a.nr, titel: a.titel || "" }); } }
    zeilen.push({ typ: "position", nr: p.nr || String(i + 1), titel: p.titel, beschreibung: p.beschreibung, menge: p.menge, einzel: p.einzel, gesamt: p.gesamt, einheit: p.einheit || "", kenn: p.kenn || "", hinweis: wahlHinweis(p) });
  });
  schliessen();
  return zeilen;
}
/** Positionen eines gerechneten Projekts für den Beleg (Angebot: alle mit Kennzeichnung; Rechnung: nur was zählt). */
export function belegPositionen(e, { nurZaehlend = false } = {}) {
  let abschnitt = "";
  const positionen = [], mitNr = (e.abschnitte || []).length > 0 || (e.alle || []).some((z) => z.kenn);
  for (const z of e.alle || []) {
    if (z.typ === "abschnitt") { abschnitt = z.nr; continue; }
    if (nurZaehlend && z.kenn) continue;
    const x = { titel: sauber(z.position.titel), beschreibung: sauber(z.position.beschreibung), menge: z.menge, einzel: z.einzel, gesamt: z.gesamt };
    if (mitNr) x.nr = z.nr;
    if (abschnitt) x.abschnitt = abschnitt;
    if (z.kenn) { x.kenn = z.kenn; if (z.zuNr) x.zuNr = z.zuNr; }
    positionen.push(x);
  }
  // Abschnitte ohne eine Position im Beleg fallen weg
  const genutzt = new Set(positionen.map((x) => x.abschnitt).filter(Boolean));
  const abschnitte = (e.abschnitte || []).filter((a) => genutzt.has(a.nr)).map((a) => ({ nr: a.nr, titel: sauber(a.titel), summe: a.summe }));
  return { positionen, abschnitte };
}

// ---------- Bibliothek: Favoriten und zuletzt verwendet ----------
/**
 * Bausteine für die Auswahl: Favoriten (Stern, `baustein.favorit`) zuerst, dann die zuletzt verwendeten dieses
 * Geräts (`zuletzt` = IDs, neueste zuerst), dann der Rest in der gepflegten Reihenfolge. Je Eintrag { b, favorit, zuletzt }.
 */
export function bausteineSortiert(bausteine, zuletzt = []) {
  const rang = new Map((zuletzt || []).map((id, i) => [id, i]));
  return (bausteine || []).map((b, i) => ({ b, i, favorit: !!b.favorit, zuletzt: rang.has(b.id) }))
    .sort((x, y) => Number(y.favorit) - Number(x.favorit) || Number(y.zuletzt) - Number(x.zuletzt) || (x.zuletzt && y.zuletzt ? rang.get(x.b.id) - rang.get(y.b.id) : 0) || x.i - y.i)
    .map(({ b, favorit, zuletzt: z }) => ({ b, favorit, zuletzt: z }));
}
/** Liste „zuletzt verwendet“ fortschreiben (neueste zuerst, ohne Doppelte, höchstens `max`). */
export function zuletztMerken(liste, id, max = 8) {
  return [id, ...(liste || []).filter((x) => x !== id)].slice(0, max);
}
