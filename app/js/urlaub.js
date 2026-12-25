// Urlaubskonto und Abwesenheiten. Reine Funktionen, ohne Oberfläche.
//
// Daten: db.abwesenheiten (ein Datensatz je Antrag/Krankmeldung, Status beantragt → genehmigt/abgelehnt/storniert),
// Regeln in db.regeln.urlaub (Anspruch, Verfall des Übertrags, Arten, Mindestbesetzung), je Person in db.benutzer:
// `urlaub = { anspruch, jahre: { "2027": { anspruch, uebertrag, verfall } } }`, dazu `arbeitstage` (Teilzeit) und
// `eintritt`/`austritt`.
// Urlaubstage zählen nur Arbeitstage der Person (Regelarbeitszeit, Feiertage und Betriebsurlaub nicht; ein kurzer
// Freitag ist ein ganzer Tag). Beim Genehmigen wird festgehalten, welche Tage zählen (`tageListe` mit dem Soll des
// Tages, `tage`) und wie die Art wirkt (`urlaub`, `stunden`, `krank`, `artName`): Spätere Änderungen an Regeln oder
// Arten schreiben Genehmigtes nicht um. Das Stundenkonto (stunden.js) liest nur diese festgehaltenen Tage.
import { urlaubStandard } from "./standard.js";
import * as S from "./stunden.js";

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const zahl = (x) => { const n = typeof x === "number" ? x : parseFloat(String(x ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const gesetzt = (x) => x !== undefined && x !== null && x !== "";

/** Regeln mit Startwerten aufgefüllt (fehlende Felder nach einem Update). */
export function regeln(db) {
  const s = urlaubStandard(), u = db?.regeln?.urlaub || {};
  return { ...s, ...u, arten: Array.isArray(u.arten) && u.arten.length ? u.arten : s.arten };
}
export const artVon = (db, id) => regeln(db).arten.find((a) => a.id === id) || null;
export const krankArt = (db) => regeln(db).arten.find((a) => a.krank) || null;
/** Arten, die jede Person beantragen kann. */
export const antragArten = (db) => regeln(db).arten.filter((a) => a.antrag !== false && !a.krank);
/** Bezeichnung der Art eines Datensatzes (festgehaltener Name, sonst aus den Regeln). */
export const artName = (db, a) => a?.artName || artVon(db, a?.art)?.name || a?.art || "";
const zaehltUrlaub = (db, a) => (a.status === "genehmigt" && a.urlaub !== undefined ? !!a.urlaub : !!artVon(db, a.art)?.urlaub);
export const jahrVon = (datum) => String(datum || "").slice(0, 4);

// ---------- Tage zählen ----------
/**
 * Tage einer Abwesenheit, die zählen: Arbeitstage der Person von `von` bis `bis`, ohne Feiertage, Betriebsurlaub und
 * Zeiten vor dem Eintritt oder nach dem Austritt. `halb` gilt nur für einen einzelnen Tag (0,5).
 * Liefert [{ datum, soll, t }] (soll = Sollstunden des Tages, bei halbem Tag die Hälfte; t = 1 oder 0,5).
 */
export function zaehltage(db, benutzer, von, bis, halb = false) {
  if (!von || !bis || bis < von) return [];
  const R = S.regeln(db), out = [], einzeln = von === bis && !!halb;
  for (let d = von, n = 0; d <= bis && n < 800; d = S.plusTage(d, 1), n++) {
    if (!S.arbeitstag(R, benutzer, d) || !S.imBetrieb(benutzer, d)) continue;
    if (S.feiertage(Number(d.slice(0, 4)), R.feiertage, R.feiertageAus || []).has(d)) continue;
    if ((R.freieTage || []).some((t) => t.datum && t.datum <= d && (t.bis && t.bis > t.datum ? t.bis : t.datum) >= d)) continue;
    const soll = S.sollTag(R, d).stunden;
    out.push({ datum: d, soll: einzeln ? r2(soll / 2) : soll, t: einzeln ? 0.5 : 1 });
  }
  return out;
}
export const tageSumme = (liste) => r2((liste || []).reduce((s, t) => s + (zahl(t.t) || 1), 0));
/** Tage eines Datensatzes: bei genehmigten die festgehaltenen, sonst nach heutigen Regeln gerechnet. */
export function tageVon(db, a) {
  if (a.status === "genehmigt" && Array.isArray(a.tageListe)) return a.tageListe;
  const b = (db.benutzer || []).find((x) => x.id === a.benutzerId);
  return b ? zaehltage(db, b, a.von, a.bis, a.halb) : [];
}
export const tageZahl = (db, a) => (a.status === "genehmigt" && gesetzt(a.tage) ? zahl(a.tage) : tageSumme(tageVon(db, a)));
/** „3 Tage“ / „1 Tag“ / „½ Tag“ / „2,5 Tage“ */
export function tageText(n) {
  const x = r2(n);
  if (x === 0.5) return "½ Tag";
  return x.toLocaleString("de-DE") + (x === 1 ? " Tag" : " Tage");
}

// ---------- Antrag ----------
const aktiv = (a) => a.status === "beantragt" || a.status === "genehmigt";
const ueberlappt = (a, von, bis) => a.von <= bis && a.bis >= von;
/** Neuer Datensatz (Antrag). `status` „beantragt“; das Büro kann direkt genehmigen (siehe genehmigen). */
export function antragNeu({ id, benutzer, von, bis = "", halb = false, art, notiz = "", zeit, wer = "" }) {
  return { id, benutzerId: benutzer.id, person: benutzer.name, von, bis: bis && bis > von ? bis : von, halb: !!halb && (!bis || bis <= von), art, status: "beantragt", notiz, zeit, eingetragenVon: wer && wer !== benutzer.name ? wer : "" };
}
/** Fehlertext oder "" für einen Antrag (vor dem Speichern und vor dem Genehmigen). */
export function antragFehler(db, a) {
  if (!a.von) return "Bitte den ersten Tag wählen.";
  if (a.bis && a.bis < a.von) return "Der letzte Tag liegt vor dem ersten.";
  if (!artVon(db, a.art)) return "Bitte die Art wählen.";
  const b = (db.benutzer || []).find((x) => x.id === a.benutzerId);
  if (!b) return "Die Person gibt es nicht mehr.";
  if (!zaehltage(db, b, a.von, a.bis || a.von, a.halb).length) return "In diesem Zeitraum liegt kein Arbeitstag (Wochenende, Feiertag oder Betriebsurlaub).";
  const doppelt = (db.abwesenheiten || []).find((x) => x.id !== a.id && x.benutzerId === a.benutzerId && aktiv(x) && ueberlappt(x, a.von, a.bis || a.von));
  if (doppelt) return `Vom ${de(doppelt.von)}${doppelt.bis > doppelt.von ? " bis " + de(doppelt.bis) : ""} ist schon etwas ${doppelt.status === "genehmigt" ? "genehmigt" : "beantragt"}.`;
  return "";
}
const de = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
export const datumText = de;
export function zeitraumText(a) { return a.bis && a.bis > a.von ? `${de(a.von).slice(0, 6)} bis ${de(a.bis)}` : de(a.von); }

/** Erster vom Büro bestätigter Monat (JJJJ-MM) im Zeitraum, sonst "": dort ist das Stundenkonto festgeschrieben. */
export function gesperrterMonat(db, benutzerId, von, bis) {
  for (let m = S.monatVon(von), n = 0; m <= S.monatVon(bis || von) && n < 60; n++) {
    if (S.abschluss(db, benutzerId, m)) return m;
    const [j, mo] = m.split("-").map(Number);
    m = mo === 12 ? `${j + 1}-01` : `${j}-${String(mo + 1).padStart(2, "0")}`;
  }
  return "";
}
const monatName = (m) => new Date(m + "-15T12:00").toLocaleDateString("de-DE", { month: "long", year: "numeric" });
export const sperrText = (m) => `Der ${monatName(m)} ist im Stundenkonto schon bestätigt. Erst die Bestätigung aufheben (Stundenkonto der Person), dann geht es.`;

/**
 * Genehmigen: hält die zählenden Tage und die Wirkung der Art fest. Liefert { fehler } oder { a } (neuer Datensatz).
 * `wer` = Name der entscheidenden Person, `zeit` = ISO-Zeit.
 */
export function genehmigen(db, a, { wer = "", zeit }) {
  const fehler = antragFehler(db, a);
  if (fehler) return { fehler };
  const gesperrt = gesperrterMonat(db, a.benutzerId, a.von, a.bis);
  if (gesperrt) return { fehler: sperrText(gesperrt) };
  const b = db.benutzer.find((x) => x.id === a.benutzerId), art = artVon(db, a.art);
  const tageListe = zaehltage(db, b, a.von, a.bis, a.halb);
  const neu = { ...a, status: "genehmigt", tageListe, tage: tageSumme(tageListe), artName: art.name, urlaub: !!art.urlaub, stunden: art.stunden || "soll", krank: !!art.krank, entschiedenVon: wer, entschieden: zeit };
  delete neu.grund;
  return { a: neu };
}
export function ablehnen(a, { wer = "", zeit, grund = "" }) {
  return { ...a, status: "abgelehnt", grund, entschiedenVon: wer, entschieden: zeit };
}
/** Darf die Person selbst zurücknehmen? Antrag immer, Genehmigtes nur, solange es ganz in der Zukunft liegt. */
export const selbstZuruecknehmbar = (a, heute) => a.status === "beantragt" || (a.status === "genehmigt" && a.von > heute);
/**
 * Zurücknehmen. Büro (`buero`): storniert. Die Person selbst: ein Antrag wird storniert, Genehmigtes in der Zukunft
 * wird wieder zum Antrag (dann ändern oder ganz zurückziehen). Liefert { fehler } oder { a }.
 */
export function zuruecknehmen(db, a, { buero = false, heute, wer = "", zeit }) {
  if (a.status === "genehmigt") {
    const gesperrt = gesperrterMonat(db, a.benutzerId, a.von, a.bis);
    if (gesperrt) return { fehler: sperrText(gesperrt) };
  }
  if (!buero && !selbstZuruecknehmbar(a, heute)) return { fehler: "Das kann nur noch das Büro zurücknehmen." };
  const { tageListe, tage, artName: _n, urlaub, stunden, krank, entschiedenVon, entschieden, grund, ...rest } = a;
  if (!buero && a.status === "genehmigt") return { a: { ...rest, status: "beantragt", zeit } };
  return { a: { ...rest, ...(a.status === "genehmigt" ? { tage } : {}), status: "storniert", entschiedenVon: wer, entschieden: zeit } };
}

// ---------- Urlaubskonto ----------
/** Anspruch, Übertrag und Verfall einer Person für ein Jahr (eigener Wert des Jahres, der Person, sonst Regel). */
export function anspruch(db, benutzer, jahr) {
  const R = regeln(db), u = benutzer?.urlaub || {}, j = u.jahre?.[jahr] || {};
  const tage = gesetzt(j.anspruch) ? zahl(j.anspruch) : gesetzt(u.anspruch) ? zahl(u.anspruch) : zahl(R.anspruch);
  const verfall = gesetzt(j.verfall) ? j.verfall : R.verfall ? `${jahr}-${R.verfall}` : "";
  return { anspruch: tage, uebertrag: zahl(j.uebertrag), verfall };
}
/**
 * Urlaubskonto einer Person für ein Jahr. genommen = genehmigte Urlaubstage bis heute (dazu alte Tage „Urlaub“ aus dem
 * Feierabend-Eintrag, sofern sie nicht schon in einer Abwesenheit stecken), geplant = genehmigt und noch vor uns,
 * beantragt = noch nicht entschieden. Der Übertrag wird zuerst verbraucht; was am Verfallstag davon übrig ist, verfällt.
 */
export function konto(db, benutzer, jahr, heute) {
  jahr = String(jahr);
  const A = anspruch(db, benutzer, jahr);
  let genommen = 0, geplant = 0, beantragt = 0, bisVerfall = 0;
  const belegt = new Set();
  for (const a of db.abwesenheiten || []) {
    if (a.benutzerId !== benutzer.id || !aktiv(a) || !zaehltUrlaub(db, a)) continue;
    for (const t of tageVon(db, a)) {
      if (jahrVon(t.datum) !== jahr) continue;
      const n = zahl(t.t) || 1;
      if (a.status === "beantragt") { beantragt += n; continue; }
      belegt.add(t.datum);
      if (t.datum <= heute) genommen += n; else geplant += n;
      if (A.verfall && t.datum <= A.verfall) bisVerfall += n;
    }
  }
  let alt = 0;
  for (const e of db.feierabende || []) {
    if (e.benutzerId !== benutzer.id || e.art !== "urlaub" || jahrVon(e.datum) !== jahr || belegt.has(e.datum)) continue;
    belegt.add(e.datum); alt++;
    if (A.verfall && e.datum <= A.verfall) bisVerfall++;
  }
  genommen += alt;
  // Der Übertrag verfällt erst nach dem Verfallstag; bis dahin genommene und fest geplante Tage zehren ihn zuerst auf
  const verfallen = A.verfall && heute > A.verfall ? Math.max(0, A.uebertrag - bisVerfall) : 0;
  const verfaelltNoch = A.verfall && heute <= A.verfall ? Math.max(0, A.uebertrag - bisVerfall) : 0;
  const rest = A.anspruch + A.uebertrag - verfallen - genommen - geplant;
  return {
    jahr, anspruch: A.anspruch, uebertrag: A.uebertrag, verfall: A.verfall, verfallen: r2(verfallen), verfaelltNoch: r2(verfaelltNoch),
    genommen: r2(genommen), geplant: r2(geplant), beantragt: r2(beantragt), alt, rest: r2(rest), restFrei: r2(rest - beantragt),
  };
}
/** Vorschlag für den Übertrag ins Folgejahr: der Rest des Jahres (nie negativ). */
export const restFuerUebertrag = (db, benutzer, jahr, heute) => Math.max(0, konto(db, benutzer, jahr, heute).rest);

// ---------- Wer fehlt wann ----------
/** Personen, die im Betrieb mitgezählt werden (mit Namen, am Tag angestellt). */
const personen = (db) => (db.benutzer || []).filter((b) => b.name && String(b.name).trim());
/**
 * Was ein Betrachter von einer Abwesenheit sieht: die Person selbst und das Büro (`alles`) die Art, alle anderen nur
 * „abwesend“ (auch bei Krank), und nur Genehmigtes. Liefert null, wenn nichts zu sehen ist.
 */
export function sicht(db, a, { ichId = "", alles = false } = {}) {
  if (!aktiv(a)) return null;
  const eigen = !!ichId && a.benutzerId === ichId;
  if (!alles && !eigen && a.status !== "genehmigt") return null;
  return { id: a.id, benutzerId: a.benutzerId, von: a.von, bis: a.bis, halb: !!a.halb, status: a.status, text: alles || eigen ? artName(db, a) : "abwesend", krank: (alles || eigen) && !!(a.krank ?? artVon(db, a.art)?.krank) };
}
/** Abwesenheit einer Person an einem Tag (zählender Tag) aus Sicht des Betrachters, sonst null. */
export function abwesendAm(db, benutzer, datum, wer = {}) {
  for (const a of db.abwesenheiten || []) {
    if (a.benutzerId !== benutzer.id || !aktiv(a) || a.von > datum || a.bis < datum) continue;
    const s = sicht(db, a, wer);
    if (s && tageVon(db, a).some((t) => t.datum === datum)) return s;
  }
  return null;
}
/** Namen der Kollegen, die im Zeitraum (genehmigt) fehlen: nur Namen, keine Gründe. */
export function werFehlt(db, von, bis, ausserId = "") {
  const namen = [];
  for (const b of personen(db)) {
    if (b.id === ausserId) continue;
    if ((db.abwesenheiten || []).some((a) => a.benutzerId === b.id && a.status === "genehmigt" && ueberlappt(a, von, bis || von) && tageVon(db, a).some((t) => t.datum >= von && t.datum <= (bis || von)))) namen.push(b.name);
  }
  return namen;
}
/** Warum ein Tag für alle frei ist (Feiertag, Betriebsurlaub) oder "". */
export function betriebFrei(db, datum) {
  const R = S.regeln(db);
  const ft = S.feiertage(Number(datum.slice(0, 4)), R.feiertage, R.feiertageAus || []).get(datum);
  if (ft) return ft;
  const frei = (R.freieTage || []).find((t) => t.datum && t.datum <= datum && (t.bis && t.bis > t.datum ? t.bis : t.datum) >= datum);
  return frei ? frei.name || "Betrieb geschlossen" : "";
}
/** Anwesende an einem Arbeitstag, wenn zusätzlich `dazu` (benutzerId) fehlt. Zählt nur, wer an dem Tag arbeitet. */
export function besetzung(db, datum, dazu = "") {
  const R = S.regeln(db);
  let soll = 0, da = 0;
  for (const b of personen(db)) {
    if (!S.arbeitstag(R, b, datum) || !S.imBetrieb(b, datum)) continue;
    soll++;
    const fehlt = b.id === dazu || (db.abwesenheiten || []).some((a) => a.benutzerId === b.id && a.status === "genehmigt" && a.von <= datum && a.bis >= datum && !a.halb && tageVon(db, a).some((t) => t.datum === datum));
    if (!fehlt) da++;
  }
  return { soll, da };
}
/** Tage im Zeitraum, an denen die Mindestbesetzung unterschritten wäre, wenn `benutzerId` fehlt (leer = Regel aus). */
export function unterbesetzt(db, von, bis, benutzerId = "") {
  const min = zahl(regeln(db).mindestbesetzung);
  if (min <= 0) return [];
  const R = S.regeln(db), out = [];
  for (let d = von, n = 0; d <= (bis || von) && n < 400; d = S.plusTage(d, 1), n++) {
    if (!S.sollTag(R, d).an || betriebFrei(db, d)) continue;
    const x = besetzung(db, d, benutzerId);
    if (x.da < min) out.push({ datum: d, da: x.da, min });
  }
  return out;
}
/**
 * Team-Urlaubsplan eines Monats: Zeilen = Personen, Spalten = Tage. Zelle: frei (kein Arbeitstag der Person),
 * feiertag (Name), a (Abwesenheit aus Sicht des Betrachters). `unter` = Tage unter der Mindestbesetzung.
 */
export function plan(db, monat, wer = {}) {
  const R = S.regeln(db), [j, m] = monat.split("-").map(Number), anzahl = new Date(j, m, 0).getDate();
  const tage = Array.from({ length: anzahl }, (_, i) => { const datum = `${monat}-${String(i + 1).padStart(2, "0")}`; return { datum, tag: i + 1, wt: S.wochentag(datum), frei: betriebFrei(db, datum), arbeit: S.sollTag(R, datum).an }; });
  const zeilen = personen(db).filter((b) => tage.some((t) => S.imBetrieb(b, t.datum))).map((b) => ({
    benutzer: b,
    zellen: tage.map((t) => ({ datum: t.datum, frei: !S.arbeitstag(R, b, t.datum) || !S.imBetrieb(b, t.datum), feiertag: t.frei, a: t.frei ? null : abwesendAm(db, b, t.datum, wer) })),
  }));
  const min = zahl(regeln(db).mindestbesetzung);
  const unter = min > 0 ? tage.filter((t) => t.arbeit && !t.frei && besetzung(db, t.datum).da < min).map((t) => t.datum) : [];
  return { monat, tage, zeilen, unter };
}

// ---------- Listen für die Oberfläche ----------
const nachDatum = (a, b) => a.von.localeCompare(b.von) || String(a.zeit || "").localeCompare(String(b.zeit || ""));
/** Offene Anträge und Krankmeldungen fürs Büro (ältester Beginn zuerst). */
export const offeneAntraege = (db) => (db.abwesenheiten || []).filter((a) => a.status === "beantragt").sort(nachDatum);
/**
 * Was die Person auf „Heute“ zu ihren Anträgen sieht: offene, kommende genehmigte und kürzlich entschiedene
 * (abgelehnt/storniert bleiben `tage` Tage nach der Entscheidung stehen).
 */
export function meineAktuellen(db, benutzerId, heute, tage = 14) {
  const grenze = S.plusTage(heute, -tage);
  return (db.abwesenheiten || []).filter((a) => a.benutzerId === benutzerId && (
    a.status === "beantragt" || (a.status === "genehmigt" && a.bis >= heute) ||
    ((a.status === "abgelehnt" || a.status === "storniert") && String(a.entschieden || "").slice(0, 10) >= grenze && a.bis >= grenze)
  )).sort(nachDatum);
}
/** Alle Abwesenheiten einer Person in einem Jahr (neueste zuerst), für die Kontoseite. */
export const imJahr = (db, benutzerId, jahr) => (db.abwesenheiten || []).filter((a) => a.benutzerId === benutzerId && (jahrVon(a.von) === String(jahr) || jahrVon(a.bis) === String(jahr))).sort((a, b) => nachDatum(b, a));
export const STATUS_TEXT = { beantragt: "beantragt", genehmigt: "genehmigt", abgelehnt: "abgelehnt", storniert: "zurückgenommen" };
