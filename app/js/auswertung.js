// Auswertung für das Büro: Kennzahlen eines Zeitraums, gerechnet nur aus dem vorhandenen Datenstand
// (Rechnungen, Zahlungen, Projekte, Zeiten, Stundenkonto). Es wird nichts gespeichert.
// Reine Funktionen ohne Oberfläche (Tests in app/tests/auswertung.test.mjs); Oberfläche in auswertungsseite.js.
import { zahl, projektRechnen } from "./rechnen.js";
import { rechnungStand, zahlungenVon, zeitraumVon, SKONTO, csvText } from "./zahlungen.js";
import { nachkalkulation } from "./planung.js";
import { tagRechnen } from "./stunden.js";
import * as AR from "./arten.js";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const tag = (v) => String(v || "").slice(0, 10);
const tageZwischen = (a, b) => Math.round((Date.parse(tag(b) + "T12:00:00Z") - Date.parse(tag(a) + "T12:00:00Z")) / 864e5);
const kundeName = (k) => (k ? k.name || k.firma || "" : "") || "Ohne Kunde";

/** Zeitraum aus der Auswahl: "2026-12" (Monat), "2026-Q4" (Quartal), "2026" (Jahr) oder frei { von, bis }. */
export function zeitraum(wahl) {
  if (wahl && typeof wahl === "object") return { von: tag(wahl.von), bis: tag(wahl.bis) };
  return zeitraumVon(wahl);
}
/** Auswahl-Werte um einen Tag herum: laufender Monat, laufendes Quartal, laufendes Jahr und jeweils der Vorgänger. */
export function zeitraumWahl(heute) {
  const j = +heute.slice(0, 4), m = +heute.slice(5, 7), q = Math.ceil(m / 3);
  const monat = (jj, mm) => (mm < 1 ? `${jj - 1}-12` : `${jj}-${String(mm).padStart(2, "0")}`);
  return [
    { id: monat(j, m), name: "Dieser Monat" }, { id: monat(j, m - 1), name: "Letzter Monat" },
    { id: `${j}-Q${q}`, name: "Dieses Quartal" }, { id: q > 1 ? `${j}-Q${q - 1}` : `${j - 1}-Q4`, name: "Letztes Quartal" },
    { id: String(j), name: "Dieses Jahr" }, { id: String(j - 1), name: "Letztes Jahr" },
  ];
}
const drin = (z, d) => !!d && (!z.von || tag(d) >= z.von) && (!z.bis || tag(d) <= z.bis);

/** Tag, an dem ein Projekt beauftragt wurde (Angebot angenommen, sonst der festgehaltene Auftrag), oder "". */
export const auftragTag = (p) => tag(p?.angebotInfo?.angenommen || p?.auftragStand?.datum);
/** Tag, an dem das Angebot zum ersten Mal gesendet wurde, oder "". */
export const angebotTag = (p) => tag(p?.angebotFassungen?.[0]?.gesendet || p?.angebotInfo?.gesendet);
/** Auftragswert netto: festgehalten beim Auftrag, sonst die laufende Kalkulation. */
const auftragWert = (db, p) => (p.auftragStand ? zahl(p.auftragStand.netto) : projektRechnen(db, p).netto);
/** Netto einer Rechnung, wie es als Umsatz zählt (Schlussrechnung ohne die schon berechneten Abschläge; Storno negativ). */
const umsatzVon = (r) => zahl(r.restNetto ?? r.netto);

/**
 * Alle Kennzahlen eines Zeitraums. z = { von, bis } (leer = offen), heute = Stichtag für offene Posten und Bestand.
 * Umsatz = Rechnungen netto nach Rechnungsdatum (Stornorechnungen ziehen ab). Zahlungseingang = Geldeingänge nach
 * Zahlungsdatum (brutto, ohne Skonto). Offene Posten und Auftragsbestand gelten zum Stichtag, nicht zum Zeitraum.
 */
export function auswertung(db, z, heute) {
  const projekte = new Map((db.projekte || []).map((p) => [p.id, p]));
  const kunden = new Map();
  for (const k of db.kunden || []) { kunden.set(k.id, k); for (const alt of k.zusammengefuehrt || []) kunden.set(alt, k); }
  const kundeVon = (r) => kunden.get(projekte.get(r.projektId)?.kundeId) || kunden.get(r.kunde?.id) || r.kunde || null;

  // ----- Umsatz, Zahlungseingang, offene Posten -----
  let umsatz = 0, eingang = 0, offen = 0, ueberfaellig = 0, rechnungen = 0;
  const jeMonat = new Map(), jeKunde = new Map(), jeArt = new Map();
  const plus = (map, k, name, betrag) => { const e = map.get(k) || map.set(k, { id: k, name, betrag: 0, anzahl: 0 }).get(k); e.betrag += betrag; e.anzahl++; };
  for (const r of db.rechnungen || []) {
    const s = rechnungStand(r, db.regeln, heute);
    offen += s.offen;
    if (s.status === "überfällig") ueberfaellig += s.offen;
    for (const zl of zahlungenVon(r)) if (zl.art !== SKONTO && drin(z, zl.datum)) eingang += zahl(zl.betrag);
    if (!(r.zahlungen || []).length && r.bezahltAm && !r.storniert && r.art !== "Stornorechnung" && drin(z, r.bezahltAm)) eingang += zahl(r.brutto); // Rechnungen von vor der Zahlungsliste
    if (!drin(z, r.datum)) continue;
    const netto = umsatzVon(r), p = projekte.get(r.projektId), k = kundeVon(r);
    umsatz += netto; rechnungen++;
    plus(jeMonat, tag(r.datum).slice(0, 7), tag(r.datum).slice(0, 7), netto);
    plus(jeKunde, k?.id || kundeName(k), kundeName(k), netto);
    const art = AR.artVon(db, p || {});
    plus(jeArt, art.id, art.name, netto);
  }
  const liste = (map) => [...map.values()].map((e) => ({ ...e, betrag: r2(e.betrag) }));

  // ----- Auftragseingang, Auftragsbestand, Angebotsquote, Durchlaufzeit -----
  const eingangAuftrag = { anzahl: 0, wert: 0 }, bestand = { anzahl: 0, wert: 0 }, angebote = { gesendet: 0, wert: 0, beauftragt: 0, beauftragtWert: 0, abgelehnt: 0 };
  const durchlauf = [];
  const berechnet = new Map(); // projektId → bisher berechnet (netto, Storno abgezogen)
  const schluss = new Map(); // projektId → Datum der ersten Rechnung über alles
  for (const r of db.rechnungen || []) {
    berechnet.set(r.projektId, (berechnet.get(r.projektId) || 0) + umsatzVon(r));
    if ((r.art === "Rechnung" || r.art === "Schlussrechnung") && !r.storniert && (!schluss.has(r.projektId) || r.datum < schluss.get(r.projektId))) schluss.set(r.projektId, r.datum);
  }
  for (const p of db.projekte || []) {
    const at = auftragTag(p), beauftragt = AR.abPhase(db, p, "auftrag");
    if (beauftragt && drin(z, at)) { eingangAuftrag.anzahl++; eingangAuftrag.wert += auftragWert(db, p); }
    if (AR.laeuft(db, p)) { bestand.anzahl++; bestand.wert += Math.max(0, auftragWert(db, p) - (berechnet.get(p.id) || 0)); }
    const gesendet = angebotTag(p);
    if (drin(z, gesendet)) {
      const wert = zahl(p.angebotFassungen?.[0]?.netto) || auftragWert(db, p);
      angebote.gesendet++; angebote.wert += wert;
      if (beauftragt || p.angebotInfo?.ergebnis === "angenommen") { angebote.beauftragt++; angebote.beauftragtWert += wert; }
      else if (p.angebotInfo?.ergebnis === "abgelehnt") angebote.abgelehnt++;
    }
    const fertig = schluss.get(p.id);
    if (fertig && drin(z, fertig) && p.erstellt) durchlauf.push({ id: p.id, nr: p.nr, titel: p.titel, art: AR.artVon(db, p).name, tage: Math.max(0, tageZwischen(p.erstellt, fertig)) });
  }

  // ----- Ergebnis aus der Nachkalkulation abgeschlossener Projekte -----
  const ergebnis = { anzahl: 0, netto: 0, geplant: 0, ergebnis: 0, stundenSoll: 0, stundenIst: 0, materialSoll: 0, materialIst: 0, projekte: [] };
  for (const p of db.projekte || []) {
    if (!AR.istAbgeschlossen(db, p)) continue;
    const n = p.nachkalkulation || null, am = tag(n?.datum) || schluss.get(p.id) || "";
    if (!drin(z, am)) continue;
    const x = n || nachkalkulation(db, p);
    ergebnis.anzahl++;
    for (const f of ["netto", "geplant", "ergebnis", "stundenSoll", "stundenIst", "materialSoll", "materialIst"]) ergebnis[f] += zahl(x[f]);
    ergebnis.projekte.push({ id: p.id, nr: p.nr, titel: p.titel, kunde: kundeName(kunden.get(p.kundeId)), netto: r2(zahl(x.netto)), geplant: r2(zahl(x.geplant)), ergebnis: r2(zahl(x.ergebnis)), stundenSoll: r2(zahl(x.stundenSoll)), stundenIst: r2(zahl(x.stundenIst)), materialSoll: r2(zahl(x.materialSoll)), materialIst: r2(zahl(x.materialIst)) });
  }
  for (const f of ["netto", "geplant", "ergebnis", "stundenSoll", "stundenIst", "materialSoll", "materialIst"]) ergebnis[f] = r2(ergebnis[f]);
  ergebnis.quote = ergebnis.netto > 0 ? r2((ergebnis.ergebnis / ergebnis.netto) * 100) : 0;

  // ----- Produktive Stunden je Person gegen Anwesenheit -----
  const personen = new Map();
  const person = (name) => personen.get(name) || personen.set(name, { name, produktiv: 0, anwesend: 0 }).get(name);
  const nameVon = new Map((db.benutzer || []).map((b) => [b.id, b.name]));
  for (const t of db.zeiten || []) if (t.projektId && drin(z, t.datum)) person(t.person || nameVon.get(t.benutzerId) || "Ohne Name").produktiv += zahl(t.stunden);
  for (const e of db.feierabende || []) {
    if (!drin(z, e.datum) || (e.art && e.art !== "arbeit")) continue;
    person(e.person || nameVon.get(e.benutzerId) || "Ohne Name").anwesend += tagRechnen(e).ist;
  }
  const stunden = [...personen.values()].filter((x) => x.name).map((x) => ({ name: x.name, produktiv: r2(x.produktiv), anwesend: r2(x.anwesend), quote: x.anwesend > 0 ? Math.round((x.produktiv / x.anwesend) * 100) : null }))
    .sort((a, b) => b.produktiv - a.produktiv || a.name.localeCompare(b.name, "de"));

  durchlauf.sort((a, b) => b.tage - a.tage);
  const tageSumme = durchlauf.reduce((s, d) => s + d.tage, 0);
  return {
    von: z.von || "", bis: z.bis || "", stichtag: heute,
    umsatz: r2(umsatz), rechnungen, zahlungseingang: r2(eingang), offen: r2(offen), ueberfaellig: r2(ueberfaellig),
    auftragseingang: { anzahl: eingangAuftrag.anzahl, wert: r2(eingangAuftrag.wert) },
    auftragsbestand: { anzahl: bestand.anzahl, wert: r2(bestand.wert) },
    angebote: { ...angebote, wert: r2(angebote.wert), beauftragtWert: r2(angebote.beauftragtWert), quote: angebote.gesendet ? Math.round((angebote.beauftragt / angebote.gesendet) * 100) : null, quoteWert: angebote.wert > 0 ? Math.round((angebote.beauftragtWert / angebote.wert) * 100) : null },
    ergebnis,
    stunden,
    monate: liste(jeMonat).sort((a, b) => a.id.localeCompare(b.id)),
    kunden: liste(jeKunde).sort((a, b) => b.betrag - a.betrag || a.name.localeCompare(b.name, "de")),
    arten: liste(jeArt).sort((a, b) => b.betrag - a.betrag),
    durchlauf: { anzahl: durchlauf.length, schnitt: durchlauf.length ? Math.round(tageSumme / durchlauf.length) : null, projekte: durchlauf },
  };
}

/** Alle Monate eines Zeitraums („2026-01“ …), auch die ohne Umsatz, damit die Reihe keine Lücken hat (höchstens 36). */
export function monatsReihe(a) {
  const je = new Map((a.monate || []).map((m) => [m.id, m.betrag]));
  const von = (a.von || a.monate?.[0]?.id || "").slice(0, 7), bis = (a.bis || a.monate?.at(-1)?.id || "").slice(0, 7);
  if (!von || !bis) return (a.monate || []).map((m) => ({ id: m.id, betrag: m.betrag }));
  const aus = [];
  let [j, m] = von.split("-").map(Number);
  for (let i = 0; i < 36; i++) {
    const id = `${j}-${String(m).padStart(2, "0")}`;
    if (id > bis) break;
    aus.push({ id, betrag: je.get(id) || 0 });
    if (++m > 12) { m = 1; j++; }
  }
  return aus;
}

/** Auswertung als CSV (Semikolon, Dezimalkomma): Kennzahlen, dann die Tabellen untereinander. */
export function auswertungCsv(a) {
  const z = [["Auswertung", `${a.von || "Anfang"} bis ${a.bis || "heute"}`, `Stichtag ${a.stichtag}`], []];
  z.push(["Kennzahl", "Wert", "Anzahl"]);
  z.push(["Umsatz netto", a.umsatz, String(a.rechnungen)], ["Zahlungseingang", a.zahlungseingang, ""], ["Offene Posten (Stichtag)", a.offen, ""], ["davon überfällig", a.ueberfaellig, ""]);
  z.push(["Auftragseingang netto", a.auftragseingang.wert, String(a.auftragseingang.anzahl)], ["Auftragsbestand netto (Stichtag)", a.auftragsbestand.wert, String(a.auftragsbestand.anzahl)]);
  z.push(["Angebote gesendet", a.angebote.wert, String(a.angebote.gesendet)], ["davon beauftragt", a.angebote.beauftragtWert, String(a.angebote.beauftragt)]);
  z.push(["Ergebnis abgeschlossener Projekte", a.ergebnis.ergebnis, String(a.ergebnis.anzahl)], ["Durchlaufzeit Anfrage bis Rechnung (Tage, Schnitt)", a.durchlauf.schnitt === null ? "" : String(a.durchlauf.schnitt), String(a.durchlauf.anzahl)]);
  z.push([], ["Umsatz je Monat", "Netto"], ...monatsReihe(a).map((m) => [m.id, m.betrag]));
  z.push([], ["Kunde", "Umsatz netto", "Rechnungen"], ...a.kunden.map((k) => [k.name, k.betrag, String(k.anzahl)]));
  z.push([], ["Projektart", "Umsatz netto", "Rechnungen"], ...a.arten.map((k) => [k.name, k.betrag, String(k.anzahl)]));
  z.push([], ["Person", "Produktive Stunden", "Anwesenheit", "Anteil %"], ...a.stunden.map((s) => [s.name, s.produktiv, s.anwesend, s.quote === null ? "" : String(s.quote)]));
  z.push([], ["Projekt", "Kunde", "Netto", "Ergebnis geplant", "Ergebnis", "Stunden Soll", "Stunden Ist", "Material Soll", "Material Ist"], ...a.ergebnis.projekte.map((p) => [`${p.nr} ${p.titel}`, p.kunde, p.netto, p.geplant, p.ergebnis, p.stundenSoll, p.stundenIst, p.materialSoll, p.materialIst]));
  z.push([], ["Projekt", "Art", "Tage Anfrage bis Rechnung"], ...a.durchlauf.projekte.map((p) => [`${p.nr} ${p.titel}`, p.art, String(p.tage)]));
  return csvText(z);
}

// ---------- Schaubild ----------
const MONATE = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const xml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/**
 * Umsatz je Monat als Balken (inline-SVG ohne Bibliothek). Farben kommen aus dem Designsystem über die Klassen
 * `ausw-balken`, `ausw-achse`, `ausw-text` (hell und dunkel). `euro` formatiert die Beträge für Beschriftung und Titel.
 */
export function monatsBalkenSvg(reihe, euro = (n) => String(n)) {
  const n = reihe.length;
  if (!n) return "";
  const B = 960, H = 240, links = 8, unten = 26, oben = 22, breite = (B - 2 * links) / n, balken = Math.min(46, breite * 0.62);
  const max = Math.max(1, ...reihe.map((m) => Math.abs(m.betrag)));
  const teile = [`<line class="ausw-achse" x1="${links}" y1="${H - unten}" x2="${B - links}" y2="${H - unten}"/>`];
  reihe.forEach((m, i) => {
    const h = Math.round(((H - unten - oben) * Math.abs(m.betrag)) / max), x = Math.round(links + i * breite + (breite - balken) / 2), y = H - unten - h;
    const [jahr, mon] = m.id.split("-");
    teile.push(`<g><title>${xml(MONATE[+mon - 1] + " " + jahr + ": " + euro(m.betrag))}</title><rect class="ausw-balken${m.betrag < 0 ? " minus" : ""}" x="${x}" y="${y}" width="${Math.round(balken)}" height="${Math.max(h, m.betrag ? 2 : 0)}" rx="4"/>`
      + (n <= 12 && m.betrag ? `<text class="ausw-text wert" x="${Math.round(x + balken / 2)}" y="${y - 6}" text-anchor="middle">${xml(kurz(m.betrag))}</text>` : "")
      + (n <= 14 || i % Math.ceil(n / 12) === 0 ? `<text class="ausw-text" x="${Math.round(x + balken / 2)}" y="${H - 8}" text-anchor="middle">${MONATE[+mon - 1]}${+mon === 1 || i === 0 ? " " + jahr.slice(2) : ""}</text>` : "") + "</g>");
  });
  return `<svg class="ausw-svg" viewBox="0 0 ${B} ${H}" role="img" aria-label="Umsatz je Monat">${teile.join("")}</svg>`;
}
/** Betrag kurz für die Beschriftung über dem Balken: 12.400 → „12,4 T“. */
function kurz(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(1).replace(".", ",") + " Mio";
  if (a >= 1000) return (n / 1000).toFixed(1).replace(".", ",").replace(",0", "") + " T";
  return String(Math.round(n));
}
