// Überstundenkonto mit Feierabend-Knopf. Reine Funktionen, ohne Oberfläche.
//
// Grundidee: Niemand stempelt Pausen. Je Arbeitstag gibt es genau einen Eintrag „Bis wann warst du da?“
// (db.feierabende, id = benutzerId + Datum, damit zwei Geräte nie zwei Einträge für denselben Tag anlegen).
// Soll je Wochentag kommt aus db.regeln.arbeitszeit (Beginn, Ende, bezahlte Pausen sind dort schon abgezogen),
// Pausen sind feste Zeitfenster und zählen nur, soweit die Person da war; „Mittag ausgelassen“ schreibt die Mittagspause gut. Jeder Eintrag merkt sich sein Soll und seine Pause, damit eine
// spätere Änderung der Regelarbeitszeit die Vergangenheit nicht umschreibt.
// Das Büro bestätigt monatlich (db.stundenabschluesse, id = benutzerId + Monat); danach ist der Monat festgeschrieben.
// Projektzeiten (Stempeluhr, db.zeiten) bleiben davon getrennt und dienen nur der Nachkalkulation.

import { arbeitszeitStandard } from "./standard.js";
export { arbeitszeitStandard };

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const zahl = (x) => { const n = typeof x === "number" ? x : parseFloat(String(x ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const tagDatum = (datum) => new Date(datum + "T12:00");
export const plusTage = (datum, n) => { const d = tagDatum(datum); d.setDate(d.getDate() + n); return iso(d); };

export const ARTEN = [
  { id: "arbeit", name: "Gearbeitet" },
  { id: "urlaub", name: "Urlaub" },
  { id: "krank", name: "Krank" },
  { id: "abbau", name: "Überstunden abgebaut" },
];
export const artName = (id) => (id === "korrektur" ? "Korrektur" : id === "frei" ? "Frei" : id === "unbezahlt" ? "Unbezahlt frei" : ARTEN.find((a) => a.id === id)?.name || id);
/** Bezeichnung eines Eintrags: Tage aus einer genehmigten Abwesenheit tragen den Namen ihrer Art. */
export const eintragName = (e) => e?.name || artName(e?.art);

/** Regeln mit Startwerten aufgefüllt (fehlende Felder nach einem Update). */
export function regeln(db) {
  const s = arbeitszeitStandard(), a = db?.regeln?.arbeitszeit || {};
  const tage = s.tage.map((t, i) => ({ ...t, ...(Array.isArray(a.tage) ? a.tage[i] || {} : {}) }));
  return { ...s, ...a, tage, pausen: Array.isArray(a.pausen) ? a.pausen : s.pausen };
}

export function minuten(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
export function uhrzeit(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
export const wochentag = (datum) => (tagDatum(datum).getDay() + 6) % 7; // 0 = Montag
export const monatVon = (datum) => String(datum || "").slice(0, 7);
/** Lokales Datum eines Zeitpunkts (ISO-Zeit wie uhr.start ist UTC). */
export const lokalDatum = (zeit) => { const d = new Date(zeit); return isNaN(d) ? "" : iso(d); };

/** Pausen eines Wochentags, die zwischen Beginn und Ende liegen (nur der überlappende Teil), in Minuten. */
export function pausenMinuten(R, datum, beginn, ende, ohneMittag = false) {
  const b = minuten(beginn); let e = minuten(ende);
  if (b === null || e === null) return 0;
  if (e < b) e += 1440;
  const wt = wochentag(datum);
  let summe = 0;
  for (const p of R.pausen || []) {
    if (Array.isArray(p.tage) && !p.tage.includes(wt)) continue;
    if (ohneMittag && p.mittag) continue;
    const von = minuten(p.um);
    if (von === null) continue;
    summe += Math.max(0, Math.min(e, von + zahl(p.min)) - Math.max(b, von));
  }
  return summe;
}
/** Minuten der Mittagspause, die an diesem Tag zwischen Beginn und Ende liegen (0 = Schalter nicht anbieten). */
export const mittagMinuten = (R, e) => pausenMinuten(R, e.datum, e.beginn, e.ende) - pausenMinuten(R, e.datum, e.beginn, e.ende, true);
export const mittagMoeglich = (R, e) => mittagMinuten(R, e) > 0;
/** Pause eines Eintrags aus den Pausenfenstern und „Mittag ausgelassen“. */
export const pauseVon = (R, e) => pausenMinuten(R, e.datum, e.beginn, e.ende, !!e.mittagAusgelassen);

/** Soll eines Wochentags laut Regel: Stunden = Ende − Beginn − Pausen. */
export function sollTag(R, datum) {
  const t = R.tage[wochentag(datum)] || {};
  const b = minuten(t.beginn), e = minuten(t.ende);
  if (!t.an || b === null || e === null || e <= b) return { an: false, beginn: t.beginn || "", ende: t.ende || "", pause: 0, stunden: 0 };
  const pause = pausenMinuten(R, datum, t.beginn, t.ende);
  return { an: true, beginn: t.beginn, ende: t.ende, pause, stunden: r2((e - b - pause) / 60) };
}
/** Arbeitstag der Person: Arbeitstag laut Regel und, falls je Person eingetragen (Teilzeit), einer ihrer Wochentage. */
export const arbeitstag = (R, benutzer, datum) => sollTag(R, datum).an && (!Array.isArray(benutzer?.arbeitstage) || !benutzer.arbeitstage.length || benutzer.arbeitstage.includes(wochentag(datum)));
/** Liegt der Tag in der Zeit, in der die Person im Betrieb ist (Eintritt/Austritt, beide einschließlich)? */
export const imBetrieb = (benutzer, datum) => !(benutzer?.eintritt && datum < benutzer.eintritt) && !(benutzer?.austritt && datum > benutzer.austritt);
export const wochenSoll = (R) => r2(R.tage.reduce((s, _t, i) => s + sollTag(R, plusTage("2026-12-07", i)).stunden, 0)); // 07.12.2026 = Montag

// ---------- Feiertage ----------
/** Ostersonntag (gregorianisch, Algorithmus nach Gauß/Meeus). */
export function ostern(jahr) {
  const a = jahr % 19, b = Math.floor(jahr / 100), c = jahr % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31), tag = ((h + l - 7 * m + 114) % 31) + 1;
  return `${jahr}-${String(monat).padStart(2, "0")}-${String(tag).padStart(2, "0")}`;
}
/** Gesetzliche Feiertage eines Jahres als Map Datum → Name. BY = Bayern (Gemeinden mit überwiegend katholischer
 *  Bevölkerung, also mit Mariä Himmelfahrt; abwählbar), DE = nur die bundesweiten. */
export function feiertage(jahr, land = "BY", aus = []) {
  const out = new Map();
  if (!land) return out;
  const o = ostern(jahr), f = (d, name) => { if (!aus.includes(name)) out.set(d, name); };
  f(`${jahr}-01-01`, "Neujahr");
  if (land === "BY") f(`${jahr}-01-06`, "Heilige Drei Könige");
  f(plusTage(o, -2), "Karfreitag");
  f(plusTage(o, 1), "Ostermontag");
  f(`${jahr}-05-01`, "Tag der Arbeit");
  f(plusTage(o, 39), "Christi Himmelfahrt");
  f(plusTage(o, 50), "Pfingstmontag");
  if (land === "BY") f(plusTage(o, 60), "Fronleichnam");
  if (land === "BY") f(`${jahr}-08-15`, "Mariä Himmelfahrt");
  f(`${jahr}-10-03`, "Tag der Deutschen Einheit");
  if (land === "BY") f(`${jahr}-11-01`, "Allerheiligen");
  f(`${jahr}-12-25`, "1. Weihnachtstag");
  f(`${jahr}-12-26`, "2. Weihnachtstag");
  return out;
}
export const FEIERTAG_NAMEN = [...feiertage(2026, "BY").values()];

/**
 * Warum ein Tag für eine Person arbeitsfrei ist (Text) oder null: kein Arbeitstag laut Regel, Feiertag,
 * Betriebsurlaub/Brückentag, Urlaub oder Krank im Kalender.
 */
export function freiGrund(db, R, benutzer, datum) {
  if (!arbeitstag(R, benutzer, datum) || !imBetrieb(benutzer, datum)) return "kein Arbeitstag";
  const ft = feiertage(Number(datum.slice(0, 4)), R.feiertage, R.feiertageAus || []).get(datum);
  if (ft) return ft;
  const frei = (R.freieTage || []).find((t) => t.datum && t.datum <= datum && (t.bis && t.bis > t.datum ? t.bis : t.datum) >= datum);
  if (frei) return frei.name || "Betrieb geschlossen";
  if (benutzer?.name) {
    const arten = R.freiArten || [];
    const t = (db.termine || []).find((x) => x.person === benutzer.name && arten.includes(x.art) && x.datum <= datum && (x.bis && x.bis > x.datum ? x.bis : x.datum) >= datum);
    if (t) return t.art;
  }
  const abw = benutzer?.id ? abwesenheitAm(db, benutzer.id, datum) : null;
  if (abw && !abw.a.halb) return abw.a.artName || "Abwesend";
  return null;
}

// ---------- Genehmigte Abwesenheiten (db.abwesenheiten, siehe urlaub.js) ----------
/** Genehmigte Abwesenheit einer Person an einem Tag, der dabei zählt (Arbeitstag, kein Feiertag): { a, tag } oder null. */
export function abwesenheitAm(db, benutzerId, datum) {
  for (const a of db.abwesenheiten || []) {
    if (a.benutzerId !== benutzerId || a.status !== "genehmigt" || a.von > datum || a.bis < datum) continue;
    const tag = (a.tageListe || []).find((t) => t.datum === datum);
    if (tag) return { a, tag };
  }
  return null;
}
/** Art im Stundenkonto für einen Tag aus einer genehmigten Abwesenheit. */
const abwArt = (a) => (a.krank ? "krank" : a.stunden === "abbau" ? "abbau" : a.stunden === "ohne" ? "unbezahlt" : a.urlaub ? "urlaub" : "frei");
/**
 * Ganze Tage aus genehmigten Abwesenheiten als Einträge des Stundenkontos (nicht gespeichert, bis einschließlich
 * `bis`). Ein echter Eintrag am selben Tag geht vor. Halbe Tage ergeben keinen Eintrag: Die Person trägt ihren
 * Feierabend ein, das Soll des Tages ist dann halbiert (siehe vorschlag).
 */
export function abwesenheitEintraege(db, benutzerId, bis = "9999-12-31", echte = null) {
  const belegt = new Set((echte || (db.feierabende || []).filter((e) => e.benutzerId === benutzerId)).filter((e) => e.art !== "korrektur").map((e) => e.datum));
  const out = [];
  for (const a of db.abwesenheiten || []) {
    if (a.benutzerId !== benutzerId || a.status !== "genehmigt" || a.halb) continue;
    for (const t of a.tageListe || []) {
      if (t.datum > bis || belegt.has(t.datum)) continue;
      belegt.add(t.datum);
      out.push({ id: `abw-${a.id}-${t.datum}`, benutzerId, person: a.person || "", datum: t.datum, art: abwArt(a), name: a.artName || "", soll: zahl(t.soll), notiz: "", virtuell: true, abwesenheitId: a.id });
    }
  }
  return out;
}

// ---------- Ein Tag ----------
export const eintragId = (benutzerId, datum) => `${benutzerId}-${datum}`;
export const abschlussId = (benutzerId, monat) => `${benutzerId}-${monat}`;

/** Ist-Stunden und Abweichung eines Eintrags. Rechnet nur mit dem, was im Eintrag steht. */
export function tagRechnen(e) {
  const soll = r2(zahl(e.soll));
  if (e.art === "korrektur") return { ist: 0, soll: 0, diff: r2(zahl(e.stunden)) };
  if (e.art === "urlaub" || e.art === "krank" || e.art === "frei") return { ist: soll, soll, diff: 0 };
  if (e.art === "unbezahlt") return { ist: 0, soll: 0, diff: 0 };
  if (e.art === "abbau") return { ist: 0, soll, diff: r2(-soll) };
  const b = minuten(e.beginn), en = minuten(e.ende);
  if (b === null || en === null) return { ist: 0, soll, diff: 0 };
  const dauer = en >= b ? en - b : en + 1440 - b; // nach Mitternacht
  const ist = r2(Math.max(0, dauer - Math.max(0, zahl(e.pause))) / 60);
  return { ist, soll, diff: r2(ist - soll) };
}

/**
 * Vorschlag für einen neuen Tag: Regelzeiten, Kommission = Auftrag, auf den die Person an dem Tag zuletzt gestempelt
 * hat (laufende Uhr zuerst), sonst Werkstatt (leer). An freien Tagen (Feiertag, Wochenende, Betriebsurlaub) ist das
 * Soll 0 und der Feierabend nicht vorbelegt: dann zählt jede Stunde, die eingetragen wird.
 */
export function vorschlag(db, benutzer, datum) {
  const R = regeln(db), s = sollTag(R, datum), frei = !!freiGrund(db, R, benutzer, datum);
  const eigen = (z) => z.benutzerId ? z.benutzerId === benutzer.id : z.person === benutzer.name;
  const uhr = (db.uhren || []).find((u) => eigen(u) && lokalDatum(u.start) === datum);
  const zeiten = (db.zeiten || []).filter((z) => eigen(z) && z.datum === datum && z.projektId).sort((a, b) => String(b.bis || b.von || "").localeCompare(String(a.bis || a.von || "")));
  const projektId = uhr?.projektId || zeiten[0]?.projektId || "";
  const beginn = s.beginn || R.tage.find((t) => t.an && t.beginn)?.beginn || "07:00";
  // Halber Tag Urlaub o. Ä.: Soll halbiert, Feierabend entsprechend früher vorgeschlagen. „Überstunden abbauen“ lässt
  // das Soll stehen, das Minus ergibt sich aus der kürzeren Anwesenheit.
  const abw = abwesenheitAm(db, benutzer.id, datum), halb = !frei && !!abw?.a.halb && abw.a.stunden !== "abbau";
  const soll = frei ? 0 : halb ? r2(s.stunden / 2) : s.stunden;
  const ende = frei ? "" : halb ? uhrzeit(minuten(beginn) + Math.round((soll * 60) / (zahl(R.schritt) || 15)) * (zahl(R.schritt) || 15)) : s.ende;
  return {
    id: eintragId(benutzer.id, datum), benutzerId: benutzer.id, person: benutzer.name, datum, art: "arbeit",
    beginn, ende, pause: ende ? pausenMinuten(R, datum, beginn, ende) : 0, mittagAusgelassen: false,
    soll, projektId, notiz: "",
  };
}

// ---------- Konto ----------
const heuteLokal = () => lokalDatum(Date.now());
/** Einträge einer Person: gespeicherte Feierabende und, bis einschließlich `bis`, die Tage aus genehmigten Abwesenheiten. */
function eigeneEintraege(db, benutzerId, bis = "") {
  const echte = (db.feierabende || []).filter((e) => e.benutzerId === benutzerId);
  return bis ? [...echte, ...abwesenheitEintraege(db, benutzerId, bis, echte)] : echte;
}

/** Ab wann das Konto einer Person läuft: eingetragenes Startdatum, sonst ihr erster Eintrag. */
export function kontoAb(db, benutzer) {
  const spaeter = (d) => (d && benutzer.eintritt && benutzer.eintritt > d ? benutzer.eintritt : d); // nie vor dem Eintritt
  if (benutzer.kontoAb) return spaeter(benutzer.kontoAb);
  const tage = eigeneEintraege(db, benutzer.id).filter((e) => e.art !== "korrektur").map((e) => e.datum).sort();
  return spaeter(tage[0] || "");
}
export const nimmtTeil = (b) => !!b && b.ueberstunden !== false;

/** Arbeitstage ohne Eintrag von `von` bis `bis` (beide einschließlich), ohne freie Tage. */
export function fehlendeTage(db, benutzer, von, bis) {
  if (!von || !bis || von > bis) return [];
  // Korrekturen (Auszahlung, Übertrag) sind kein Tageseintrag: Ein Tag mit Korrektur, aber ohne Feierabend, fehlt weiter
  const R = regeln(db), da = new Set(eigeneEintraege(db, benutzer.id, bis).filter((e) => e.art !== "korrektur").map((e) => e.datum));
  const out = [];
  for (let d = von, n = 0; d <= bis && n < 400; d = plusTage(d, 1), n++) if (!da.has(d) && !freiGrund(db, R, benutzer, d)) out.push(d);
  return out;
}
/** Was die Person selbst noch nachtragen soll: Arbeitstage seit Kontobeginn, höchstens nachtragTage zurück, bis gestern. */
export function offeneTage(db, benutzer, heute) {
  const ab = kontoAb(db, benutzer);
  if (!ab || !nimmtTeil(benutzer)) return [];
  const R = regeln(db), grenze = plusTage(heute, -Math.max(1, zahl(R.nachtragTage)));
  return fehlendeTage(db, benutzer, ab > grenze ? ab : grenze, plusTage(heute, -1));
}

/** Saldo einer Person (Übertrag + alle Abweichungen), wahlweise nur bis einschließlich `bis`. */
export function saldo(db, benutzer, bis = "9999-12-31", heute = heuteLokal()) {
  let s = zahl(benutzer.kontoStart);
  // Tage aus Abwesenheiten zählen erst, wenn sie da sind (genehmigter Abbau nächste Woche mindert das Konto noch nicht)
  for (const e of eigeneEintraege(db, benutzer.id, bis < heute ? bis : heute)) if (e.datum <= bis) s += tagRechnen(e).diff;
  return r2(s);
}

export const abschluss = (db, benutzerId, monat) => (db.stundenabschluesse || []).find((a) => a.id === abschlussId(benutzerId, monat)) || null;
/** Bestätigte Monate sind festgeschrieben. */
export const gesperrt = (db, benutzerId, datum) => !!abschluss(db, benutzerId, monatVon(datum));
/** Darf die Person (ohne Büro-Recht) diesen Tag selbst eintragen oder ändern? */
export function selbstAenderbar(db, benutzerId, datum, heute) {
  const R = regeln(db);
  return datum <= heute && datum >= plusTage(heute, -Math.max(1, zahl(R.nachtragTage))) && !gesperrt(db, benutzerId, datum);
}

/** Monatsbild einer Person: Tage mit Eintrag oder Lücke, Summe des Monats, Saldo davor und danach. */
export function monat(db, benutzer, monatText, heute) {
  const R = regeln(db), erster = monatText + "-01";
  const letzter = iso(new Date(Number(monatText.slice(0, 4)), Number(monatText.slice(5, 7)), 0, 12)); // Tag 0 des Folgemonats
  const eintraege = eigeneEintraege(db, benutzer.id, heute).filter((e) => monatVon(e.datum) === monatText);
  const ab = kontoAb(db, benutzer);
  const tage = [];
  const ende = letzter < heute ? letzter : heute;
  for (let d = erster; d <= ende; d = plusTage(d, 1)) {
    const es = eintraege.filter((e) => e.datum === d && e.art !== "korrektur");
    const grund = freiGrund(db, R, benutzer, d);
    if (es.length) for (const e of es) tage.push({ datum: d, eintrag: e, ...tagRechnen(e), frei: grund });
    else if (!grund && ab && d >= ab && d < heute) tage.push({ datum: d, eintrag: null, fehlt: true, ist: 0, soll: sollTag(R, d).stunden, diff: 0 });
    else if (grund && grund !== "kein Arbeitstag" && ab && d >= ab) tage.push({ datum: d, eintrag: null, frei: grund, ist: 0, soll: 0, diff: 0 });
  }
  for (const e of eintraege.filter((x) => x.art === "korrektur")) tage.push({ datum: e.datum, eintrag: e, ...tagRechnen(e) });
  tage.sort((a, b) => b.datum.localeCompare(a.datum) || (a.eintrag?.art === "korrektur") - (b.eintrag?.art === "korrektur"));
  const summe = r2(eintraege.reduce((s, e) => s + tagRechnen(e).diff, 0));
  const vorher = saldo(db, benutzer, plusTage(erster, -1), heute);
  const zaehle = (art) => r2(eintraege.filter((e) => e.art === art).length + halbeTage(db, benutzer.id, monatText, heute, art) / 2);
  return {
    monat: monatText, tage, summe, vorher, nachher: r2(vorher + summe),
    fehlt: tage.filter((t) => t.fehlt).length,
    eingetragen: eintraege.filter((e) => e.art !== "korrektur").length,
    urlaubstage: zaehle("urlaub"), kranktage: zaehle("krank"),
    abschluss: abschluss(db, benutzer.id, monatText),
  };
}

/** Anzahl halber Tage einer Art (Urlaub, Krank) aus genehmigten Abwesenheiten in einem Monat, bis heute. */
function halbeTage(db, benutzerId, monatText, heute, art) {
  let n = 0;
  for (const a of db.abwesenheiten || []) if (a.benutzerId === benutzerId && a.status === "genehmigt" && a.halb && abwArt(a) === art) n += (a.tageListe || []).filter((t) => monatVon(t.datum) === monatText && t.datum <= heute).length;
  return n;
}

/** Übersicht fürs Büro: je Person mit Konto der Monat und der Gesamtsaldo. */
export function teamMonat(db, monatText, heute) {
  return (db.benutzer || []).filter((b) => b.name && nimmtTeil(b)).map((b) => ({ benutzer: b, ...monat(db, b, monatText, heute), saldo: saldo(db, b, undefined, heute) }));
}

/** Datensatz für die Bestätigung eines Monats (Büro). Hält Summe und Saldo zum Zeitpunkt fest. */
export function abschlussBauen(db, benutzer, monatText, heute, von, jetztIso) {
  const m = monat(db, benutzer, monatText, heute);
  return { id: abschlussId(benutzer.id, monatText), benutzerId: benutzer.id, person: benutzer.name, monat: monatText, summe: m.summe, saldo: m.nachher, fehlten: m.fehlt, am: jetztIso, von };
}

/** Stunden als Text mit Vorzeichen: +0,75 / −1,5 / 0 */
export function stdText(x, vorzeichen = true) {
  const n = r2(x);
  const t = Math.abs(n).toLocaleString("de-DE", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return (vorzeichen && n > 0 ? "+" : n < 0 ? "−" : "") + t;
}
/** Dauer als „45 Min.“ / „1 Std. 15 Min.“ */
export function dauerText(std) {
  const m = Math.round(Math.abs(std) * 60), h = Math.floor(m / 60), r = m % 60;
  return [h ? `${h} Std.` : "", r || !h ? `${r} Min.` : ""].filter(Boolean).join(" ");
}

/** CSV für die Lohnbuchhaltung (Semikolon, deutsches Zahlenformat). */
export function monatCsv(db, monatText, heute, projektName = () => "") {
  const z = (n) => r2(n).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const q = (s) => /[;"\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s ?? "");
  const zeilen = [["Person", "Datum", "Art", "Beginn", "Feierabend", "Pause Min.", "Ist Std.", "Soll Std.", "Über-/Minusstunden", "Kommission", "Notiz", "Tage"].join(";")];
  for (const p of teamMonat(db, monatText, heute)) {
    for (const t of p.tage.slice().reverse()) {
      const e = t.eintrag;
      if (!e && !t.fehlt) continue;
      zeilen.push([p.benutzer.name, t.datum, e ? eintragName(e) : "fehlt", e?.art === "arbeit" ? e.beginn : "", e?.art === "arbeit" ? e.ende : "", e?.art === "arbeit" ? zahl(e.pause) : "", z(t.ist), z(t.soll), z(t.diff), e ? (e.projektId ? projektName(e.projektId) : e.art === "arbeit" ? "Werkstatt" : "") : "", e?.notiz || "", e && ["urlaub", "krank"].includes(e.art) ? "1" : ""].map(q).join(";"));
    }
    zeilen.push([p.benutzer.name, "", "Summe Monat", "", "", "", "", "", z(p.summe), "", `Saldo Monatsende ${z(p.nachher)}`, ""].map(q).join(";"));
    // Urlaubs- und Kranktage des Monats für den Lohn (halbe Tage als 0,5)
    const tg = (n) => r2(n).toLocaleString("de-DE");
    if (p.urlaubstage) zeilen.push([p.benutzer.name, "", "Urlaubstage", "", "", "", "", "", "", "", "", tg(p.urlaubstage)].map(q).join(";"));
    if (p.kranktage) zeilen.push([p.benutzer.name, "", "Kranktage", "", "", "", "", "", "", "", "", tg(p.kranktage)].map(q).join(";"));
  }
  return "﻿" + zeilen.join("\r\n") + "\r\n";
}
