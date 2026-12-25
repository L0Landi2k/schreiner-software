// DATEV-Export der Web-App: reine Funktionen ohne Oberfläche und ohne Netz.
//
//  - buchungsstapel(): EXTF-Buchungsstapel (Formatkategorie 21, Formatversion 13) für Eingangs- oder
//    Ausgangsrechnungen eines Zeitraums, kodiert in Windows-1252.
//  - personenkonten(): Debitoren/Kreditoren-Stammdaten (Formatkategorie 16).
//  - belegpaket(): Belegdateien + document.xml (DATEV XML-Schnittstelle online) mit derselben GUID,
//    die im Buchungsstapel im Feld „Beleglink“ steht.
//  - exportMerken(): vermerkt den Export an Belegen/Rechnungen.
//
// Fachliche Werte (Konten, Steuerschlüssel, Nummernkreise) kommen ausschließlich aus db.datev
// (Startwerte datevStandard()); im Rechenweg steht kein Konto fest. Formatquellen: docs/DATEV.md.

// ---------------------------------------------------------------- Formatkonstanten

/** Spalten des Buchungsstapels, Formatversion 13 (125 Felder), in DATEV-Reihenfolge. */
export const SPALTEN_BUCHUNG = [
  "Umsatz (ohne Soll/Haben-Kz)", "Soll/Haben-Kennzeichen", "WKZ Umsatz", "Kurs", "Basis-Umsatz", "WKZ Basis-Umsatz",
  "Konto", "Gegenkonto (ohne BU-Schlüssel)", "BU-Schlüssel", "Belegdatum", "Belegfeld 1", "Belegfeld 2", "Skonto",
  "Buchungstext", "Postensperre", "Diverse Adressnummer", "Geschäftspartnerbank", "Sachverhalt", "Zinssperre",
  "Beleglink",
  ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [`Beleginfo - Art ${n}`, `Beleginfo - Inhalt ${n}`]),
  "KOST1 - Kostenstelle", "KOST2 - Kostenstelle", "Kost-Menge", "EU-Land u. UStID (Bestimmung)",
  "EU-Steuersatz (Bestimmung)", "Abw. Versteuerungsart", "Sachverhalt L+L", "Funktionsergänzung L+L",
  "BU 49 Hauptfunktionstyp", "BU 49 Hauptfunktionsnummer", "BU 49 Funktionsergänzung",
  ...Array.from({ length: 20 }, (_, i) => [`Zusatzinformation - Art ${i + 1}`, `Zusatzinformation - Inhalt ${i + 1}`]).flat(),
  "Stück", "Gewicht", "Zahlweise", "Forderungsart", "Veranlagungsjahr", "Zugeordnete Fälligkeit", "Skontotyp",
  "Auftragsnummer", "Buchungstyp", "USt-Schlüssel (Anzahlungen)", "EU-Land (Anzahlungen)",
  "Sachverhalt L+L (Anzahlungen)", "EU-Steuersatz (Anzahlungen)", "Erlöskonto (Anzahlungen)", "Herkunft-Kz",
  "Buchungs GUID", "KOST-Datum", "SEPA-Mandatsreferenz", "Skontosperre", "Gesellschaftername", "Beteiligtennummer",
  "Identifikationsnummer", "Zeichnernummer", "Postensperre bis", "Bezeichnung SoBil-Sachverhalt",
  "Kennzeichen SoBil-Buchung", "Festschreibung", "Leistungsdatum", "Datum Zuord. Steuerperiode", "Fälligkeit",
  "Generalumkehr (GU)", "Steuersatz", "Land", "Abrechnungsreferenz", "BVV-Position", "EU-Land u. UStID (Ursprung)",
  "EU-Steuersatz (Ursprung)", "Abw. Skontokonto",
];

/** Felder ohne Anführungszeichen (Zahl, Betrag, Konto, Datum); alle übrigen sind Textfelder. */
const ZAHLFELDER = new Set([
  "Umsatz (ohne Soll/Haben-Kz)", "Kurs", "Basis-Umsatz", "Konto", "Gegenkonto (ohne BU-Schlüssel)", "Belegdatum",
  "Skonto", "Postensperre", "Geschäftspartnerbank", "Sachverhalt", "Zinssperre", "Kost-Menge",
  "EU-Steuersatz (Bestimmung)", "Sachverhalt L+L", "Funktionsergänzung L+L", "BU 49 Hauptfunktionstyp",
  "BU 49 Hauptfunktionsnummer", "BU 49 Funktionsergänzung", "Stück", "Gewicht", "Zahlweise", "Veranlagungsjahr",
  "Zugeordnete Fälligkeit", "Skontotyp", "Sachverhalt L+L (Anzahlungen)", "EU-Steuersatz (Anzahlungen)",
  "Erlöskonto (Anzahlungen)", "KOST-Datum", "Skontosperre", "Beteiligtennummer", "Postensperre bis",
  "Kennzeichen SoBil-Buchung", "Festschreibung", "Leistungsdatum", "Datum Zuord. Steuerperiode", "Fälligkeit",
  "Generalumkehr (GU)", "Steuersatz", "BVV-Position", "EU-Steuersatz (Ursprung)", "Abw. Skontokonto",
]);

/**
 * Debitoren/Kreditoren, Formatversion 5: nur die ersten 20 Felder (in DATEV-Dok. 1003221 belegt).
 * Die Formatversion kennt deutlich mehr Felder (Bank, Mahnung, Zahlungsbedingungen …); ob DATEV
 * kürzere Sätze annimmt, ist nicht belegt – siehe docs/DATEV.md.
 */
export const SPALTEN_PERSONEN = [
  "Konto", "Name (Adressatentyp Unternehmen)", "Unternehmensgegenstand", "Name (Adressatentyp natürl. Person)",
  "Vorname (Adressatentyp natürl. Person)", "Name (Adressatentyp keine Angabe)", "Adressatentyp", "Kurzbezeichnung",
  "EU-Land", "EU-UStID", "Anrede", "Titel/Akad. Grad", "Adelstitel", "Namensvorsatz", "Adressart", "Straße",
  "Postfach", "Postleitzahl", "Ort", "Land",
];

export const FORMAT = {
  version: 700,
  buchungsstapel: { kategorie: 21, name: "Buchungsstapel", version: 13 },
  personen: { kategorie: 16, name: "Debitoren/Kreditoren", version: 5 },
};

const EINGANGSARTEN = ["Rechnung", "Gutschrift", "Abschlagsrechnung", "Schlussrechnung"];
const AUSGANGSARTEN = ["Rechnung", "Abschlagsrechnung", "Schlussrechnung", "Stornorechnung"];

// ---------------------------------------------------------------- Startwerte

/**
 * Startwerte für db.datev. Alles Platzhalter, in der App änderbar und mit dem Steuerberater
 * abzustimmen. Konten sind die üblichen SKR03-Standardkonten (bei SKR04 anpassen).
 */
export function datevStandard() {
  return {
    beraternummer: "", // 1001–9999999, vom Steuerberater
    mandantennummer: "", // 1–99999, vom Steuerberater
    kontenrahmen: "SKR03", // "SKR03" | "SKR04"
    wjBeginn: "01-01", // Wirtschaftsjahresbeginn MM-TT
    sachkontenlaenge: 4, // Personenkonten haben eine Stelle mehr
    aufwandskonto: "3400", // Standard-Aufwandskonto, wenn weder Beleg noch Lieferant eines nennen
    aufwandskonten: { "19": "3400", "7": "3300" }, // je Steuersatz (vor dem Standard-Aufwandskonto)
    erloeskonten: { "19": "8400", "7": "8300", "0": "" }, // je Steuersatz
    anzahlungskonten: {}, // je Steuersatz; leer = Abschlagsrechnungen auf Erlöskonto (Restbetrags-Verfahren)
    // Automatikkonten mit ihrem Steuersatz: dort kein BU-Schlüssel. Alle anderen Konten bekommen den BU-Schlüssel.
    automatikkonten: { "3400": 19, "3300": 7, "8400": 19, "8300": 7 },
    buVorsteuer: { "19": "9", "7": "8" }, // BU-Schlüssel Vorsteuer bei Konten ohne Automatik
    buUmsatzsteuer: { "19": "3", "7": "2" }, // BU-Schlüssel Umsatzsteuer bei Konten ohne Automatik
    debitorStart: 10000, // erster Debitor (Kundennummern ab hier werden direkt übernommen)
    sammeldebitor: "", // Kunden ohne eigene Debitorennummer laufen über dieses Konto (leer = jeder Kunde braucht eine Nummer)
    kreditorStart: 70000, // erster Kreditor
    festschreibung: false, // true: DATEV schreibt den Stapel beim Import fest
    diktatkuerzel: "", // 2 Zeichen
    herkunft: "SP", // Herkunftskennzeichen (2 Zeichen)
    exportiertVon: "Schreiner-Plattform",
    beleglink: true, // Beleglink BEDI "<GUID>" schreiben (nur sinnvoll, wenn das Belegpaket mit hochgeladen wird)
    leistungsdatum: true, // Leistungsdatum setzen, wenn Leistungsmonat ≠ Belegmonat
    faelligkeit: true, // Fälligkeit (Feld 117) mitgeben
    stornoGeneralumkehr: false, // Storno als Generalumkehr statt mit umgekehrtem Soll/Haben
    periodeAusserhalb: "fehler", // nach Periode: Rechnungsdatum außerhalb des Zeitraums → "fehler" | "periodenende"
  };
}

// ---------------------------------------------------------------- Hilfen

const zahl = (x) => { const n = typeof x === "number" ? x : parseFloat(String(x ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
/** In Cent rechnen, kaufmännisch gerundet. */
const cent = (x) => { const n = zahl(x); return Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-7); };
const r2 = (x) => cent(x) / 100;
const satzSchluessel = (s) => String(r2(s));
const betragText = (c) => { const a = Math.abs(c); return `${Math.floor(a / 100)},${String(a % 100).padStart(2, "0")}`; };
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const istDatum = (d) => ISO.test(String(d || ""));
const ttmm = (d) => `${d.slice(8, 10)}${d.slice(5, 7)}`;
const ttmmjjjj = (d) => `${d.slice(8, 10)}${d.slice(5, 7)}${d.slice(0, 4)}`;
const deDatum = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const monatsende = (jm) => { const [j, m] = jm.split("-").map(Number); return `${jm}-${String(new Date(Date.UTC(j, m, 0)).getUTCDate()).padStart(2, "0")}`; };
const zweistellig = (n) => String(n).padStart(2, "0");
const alsDate = (jetzt) => (jetzt instanceof Date ? jetzt : new Date(jetzt ?? Date.now()));
function zeitstempel(jetzt) { // JJJJMMTThhmmssttt (Ortszeit)
  const d = alsDate(jetzt);
  return `${d.getFullYear()}${zweistellig(d.getMonth() + 1)}${zweistellig(d.getDate())}${zweistellig(d.getHours())}${zweistellig(d.getMinutes())}${zweistellig(d.getSeconds())}${String(d.getMilliseconds()).padStart(3, "0")}`;
}
function isoZeit(jetzt) { // für document.xml, Ortszeit ohne Zone
  const d = alsDate(jetzt);
  return `${d.getFullYear()}-${zweistellig(d.getMonth() + 1)}-${zweistellig(d.getDate())}T${zweistellig(d.getHours())}:${zweistellig(d.getMinutes())}:${zweistellig(d.getSeconds())}`;
}
const einstellungen = (db) => ({ ...datevStandard(), ...(db.datev || {}) });

/** Wirtschaftsjahr (Beginn als ISO-Tag), in dem ein Datum liegt. */
export function wjBeginnVon(datum, wjBeginn = "01-01") {
  const mmtt = /^\d{2}-\d{2}$/.test(wjBeginn) ? wjBeginn : "01-01";
  const j = Number(datum.slice(0, 4));
  return datum.slice(5) >= mmtt ? `${j}-${mmtt}` : `${j - 1}-${mmtt}`;
}

/**
 * Teilt einen Zeitraum an den Grenzen des Wirtschaftsjahres (und auf Wunsch je Monat).
 * DATEV nimmt je Buchungsstapel nur ein Wirtschaftsjahr an.
 */
export function stapelZeitraeume(db, von, bis, { monatlich = false } = {}) {
  const e = einstellungen(db);
  const teile = [];
  let start = von;
  while (start <= bis) {
    const wj = wjBeginnVon(start, e.wjBeginn);
    const naechstesWj = `${Number(wj.slice(0, 4)) + 1}${wj.slice(4)}`;
    let ende = tagDavor(naechstesWj);
    if (monatlich) { const me = monatsende(start.slice(0, 7)); if (me < ende) ende = me; }
    if (ende > bis) ende = bis;
    teile.push({ von: start, bis: ende });
    start = tagDanach(ende);
  }
  return teile;
}
function tagDavor(d) { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); }
function tagDanach(d) { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); }

// ---------------------------------------------------------------- Windows-1252

const CP1252_HOCH = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
const ERSATZ = { "−": "-", "‐": "-", "‑": "-", " ": " ", " ": " ", " ": " ", "​": "", "′": "'", "″": "\"", "→": "->", "≤": "<=", "≥": ">=", "≈": "~", "Ł": "L", "ł": "l", "Đ": "D", "đ": "d", "ı": "i" };
function cp1252Code(cp) {
  if (cp < 0x80 || (cp >= 0xa0 && cp <= 0xff)) return cp;
  return CP1252_HOCH[cp] ?? -1;
}

/**
 * Text → Windows-1252. Nicht darstellbare Zeichen werden ersetzt (Akzent weg, sonst Ersatz oder „?“);
 * `ersetzt` nennt jedes betroffene Zeichen einmal.
 */
export function cp1252(text) {
  const aus = [], ersetzt = new Set();
  for (const z of String(text ?? "")) {
    const cp = z.codePointAt(0);
    const c = cp1252Code(cp);
    if (c >= 0) { aus.push(c); continue; }
    ersetzt.add(z);
    let ersatz = ERSATZ[z];
    if (ersatz === undefined) {
      const basis = z.normalize("NFD").replace(/[̀-ͯ]/g, "");
      ersatz = basis && [...basis].every((b) => cp1252Code(b.codePointAt(0)) >= 0) ? basis : "?";
    }
    for (const b of ersatz) aus.push(cp1252Code(b.codePointAt(0)));
  }
  return { bytes: Uint8Array.from(aus), ersetzt: [...ersetzt] };
}

/** Windows-1252 → Text (für Tests und Vorschau). */
export function cp1252Lesen(bytes) {
  const rueck = Object.fromEntries(Object.entries(CP1252_HOCH).map(([u, b]) => [b, Number(u)]));
  return String.fromCodePoint(...Array.from(bytes, (b) => rueck[b] ?? b));
}

// ---------------------------------------------------------------- GUID (UUID v5 aus der Beleg-id)

function sha1(bytes) {
  const ml = bytes.length * 8;
  const len = ((bytes.length + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(len);
  m.set(bytes); m[bytes.length] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(len - 4, ml >>> 0); dv.setUint32(len - 8, Math.floor(ml / 2 ** 32));
  let [a0, b0, c0, d0, e0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  const rotl = (x, n) => (x << n) | (x >>> (32 - n));
  for (let o = 0; o < len; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = [a0, b0, c0, d0, e0];
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = rotl(b, 30) >>> 0; b = a; a = t;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0; e0 = (e0 + e) >>> 0;
  }
  const h = new Uint8Array(20); const hv = new DataView(h.buffer);
  [a0, b0, c0, d0, e0].forEach((x, i) => hv.setUint32(i * 4, x));
  return h;
}
const NAMENSRAUM = "3b8c6f2e-5d1a-4c7e-9a40-6e2f1b7d8c55"; // fest, nie ändern: sonst neue GUIDs für alte Belege
/** Deterministische GUID (UUID Version 5, RFC 4122) zu einer Beleg- oder Rechnungs-id. */
export function belegGuid(id) {
  const ns = Uint8Array.from(NAMENSRAUM.replace(/-/g, "").match(/../g).map((h) => parseInt(h, 16)));
  const name = new TextEncoder().encode("beleg:" + String(id));
  const eingabe = new Uint8Array(ns.length + name.length); eingabe.set(ns); eingabe.set(name, ns.length);
  const h = sha1(eingabe).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
/** Inhalt des Felds „Beleglink“ (vor dem CSV-Quoting): BEDI "<GUID>". */
export const beleglink = (id) => `BEDI "${belegGuid(id)}"`;

// ---------------------------------------------------------------- Felder

/** Belegfeld 1: max. 36 Zeichen, nur a–z A–Z 0–9 $ & % * + - / (DATEV-Dok. 1003221). */
export function belegfeld(wert, max = 36) {
  return String(wert ?? "").replace(/[^A-Za-z0-9$&%*+\-/]/g, "").slice(0, max);
}
/** Textfeld: Zeilenumbrüche/Steuerzeichen raus, gekürzt. Quoting erst beim Schreiben. */
const textFeld = (s, max) => String(s ?? "").replace(/[\r\n\t\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const quote = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
const nurZiffern = (s) => /^\d+$/.test(String(s ?? ""));

function kontoPruefen(konto, e, art) {
  const k = String(konto ?? "").trim();
  const l = Number(e.sachkontenlaenge) || 4;
  if (!k) return `${art} fehlt`;
  if (!nurZiffern(k)) return `${art} ${k} ist keine Kontonummer`;
  if (art === "Sachkonto" || art === "Aufwandskonto" || art === "Erlöskonto" || art === "Anzahlungskonto") {
    if (k.length > l) return `${art} ${k} ist länger als die Sachkontenlänge ${l}`;
  } else if (k.length !== l + 1) return `${art} ${k} muss ${l + 1} Stellen haben (Sachkontenlänge ${l} + 1)`;
  return "";
}

/** Steuer zu einem Gegenkonto: Automatikkonto (kein BU) oder BU-Schlüssel aus der Tabelle. */
function steuerZuKonto(konto, satz, e, richtung) {
  const auto = e.automatikkonten?.[konto];
  if (auto !== undefined && auto !== null && auto !== "") {
    if (r2(auto) !== r2(satz)) return { fehler: `Konto ${konto} ist Automatikkonto für ${r2(auto)} %, die Zeile hat ${r2(satz)} %` };
    return { bu: "" };
  }
  if (r2(satz) === 0) return { bu: "" };
  const tab = richtung === "eingang" ? e.buVorsteuer : e.buUmsatzsteuer;
  const bu = tab?.[satzSchluessel(satz)];
  if (!bu) return { fehler: `Kein BU-Schlüssel für ${richtung === "eingang" ? "Vorsteuer" : "Umsatzsteuer"} ${r2(satz)} % hinterlegt (Konto ${konto} ist kein Automatikkonto)` };
  if (!/^\d{1,4}$/.test(String(bu))) return { fehler: `BU-Schlüssel „${bu}“ ungültig (1–4 Ziffern)` };
  return { bu: String(bu) };
}

const name = (x) => (x ? x.firma || x.name || "" : "");

/** Debitor eines Kunden: eigenes Feld `debitor`, sonst Kundennummer, wenn sie in den Debitorenbereich passt. */
export function debitorVon(db, kunde) {
  const e = einstellungen(db);
  if (!kunde) return "";
  const aktuell = (db.kunden || []).find((k) => k.id === kunde.id) || {};
  const l = (Number(e.sachkontenlaenge) || 4) + 1;
  const passt = (k) => { const t = String(k || "").trim(); return nurZiffern(t) && t.length === l && Number(t) >= Number(e.debitorStart) && Number(t) < Number(e.kreditorStart) ? t : ""; };
  // eigene Nummer, sonst Kundennummer im Debitorenbereich, sonst der Sammeldebitor aus den Einstellungen
  return passt(aktuell.debitor || kunde.debitor) || passt(kunde.nr) || passt(e.sammeldebitor);
}
/** Ob ein Kunde eine eigene Debitorennummer hat (ohne Sammeldebitor). */
export function debitorEigen(db, kunde) { return !!debitorVon({ ...db, datev: { ...(db.datev || {}), sammeldebitor: "" } }, kunde); }
/** Kunden mit Rechnungen, für die es weder eigene Nummer noch Sammeldebitor gibt: [{ id, name, nr }]. */
export function debitorFehlt(db) {
  const aus = new Map();
  for (const r of db.rechnungen || []) {
    if (!r.kunde || debitorVon(db, r.kunde)) continue;
    const k = (db.kunden || []).find((x) => x.id === r.kunde.id) || r.kunde;
    aus.set(k.id || r.id, { id: k.id || "", name: name(k), nr: String(k.nr || "") });
  }
  return [...aus.values()];
}
/** Nächste freie Debitorennummer aus dem Nummernkreis ab `debitorStart`. */
export function debitorVorschlag(db, belegt = null) {
  const e = einstellungen(db), l = (Number(e.sachkontenlaenge) || 4) + 1;
  const vergeben = belegt || new Set([...(db.kunden || []).flatMap((k) => [k.debitor, k.nr]), ...(db.rechnungen || []).map((r) => r.kunde?.debitor), e.sammeldebitor].map((x) => String(x || "").trim()).filter(nurZiffern));
  let n = Number(e.debitorStart) || 10000;
  while (vergeben.has(String(n))) n++;
  if (n >= Number(e.kreditorStart) || String(n).length !== l) return "";
  return String(n);
}
/**
 * Allen Kunden mit Rechnung, aber ohne Debitor eine Nummer aus dem Nummernkreis geben (`kunde.debitor`, am Kunden
 * änderbar). Rechnungen bleiben unberührt: Der Export liest die Nummer vom Kunden. Liefert die Anzahl. Verändert db.
 */
export function debitorenVergeben(db) {
  let n = 0;
  const ohne = { ...db, datev: { ...(db.datev || {}), sammeldebitor: "" } };
  for (const f of debitorFehlt(ohne)) {
    const k = (db.kunden || []).find((x) => x.id === f.id);
    if (!k) continue;
    const nr = debitorVorschlag(db);
    if (!nr) break;
    k.debitor = nr; n++;
  }
  return n;
}
/** Kreditor eines Belegs: am Beleg, sonst am Lieferanten. */
export function kreditorVon(db, beleg) {
  const l = (db.lieferanten || []).find((x) => x.id === beleg.lieferantId);
  return String(beleg.kreditor || l?.kreditor || "").trim();
}
/** Nächste freie Kreditorennummer (Vorschlag für neue Lieferanten). */
export function kreditorVorschlag(db) {
  const e = einstellungen(db);
  const vergeben = [...(db.lieferanten || []).map((l) => l.kreditor), ...(db.belege || []).map((b) => b.kreditor)].filter(nurZiffern).map(Number);
  return String(Math.max(Number(e.kreditorStart), ...vergeben.map((n) => n + 1)));
}

// ---------------------------------------------------------------- Kopfzeile

function kopfzeile(e, { kategorie, formatname, formatversion, von, bis, bezeichnung, wjBeginn }, jetzt) {
  const kr = String(e.kontenrahmen || "").replace(/\D/g, "").padStart(2, "0").slice(-2);
  return [
    quote("EXTF"), FORMAT.version, kategorie, quote(formatname), formatversion, zeitstempel(jetzt), "",
    quote(textFeld(e.herkunft, 2)), quote(textFeld(e.exportiertVon, 25)), quote(""),
    String(e.beraternummer || ""), String(e.mandantennummer || ""),
    wjBeginn ? wjBeginn.replace(/-/g, "") : "", Number(e.sachkontenlaenge) || 4,
    von ? von.replace(/-/g, "") : "", bis ? bis.replace(/-/g, "") : "",
    quote(textFeld(bezeichnung, 30)), quote(textFeld(e.diktatkuerzel, 2)),
    kategorie === 21 ? 1 : "", kategorie === 21 ? 0 : "", kategorie === 21 ? (e.festschreibung ? 1 : 0) : "",
    quote(kategorie === 21 ? "EUR" : ""), "", quote(""), "", "", quote(kr), "", "", quote(""), quote(""),
  ].join(";");
}

function stammPruefen(e) {
  const f = [];
  if (!/^\d+$/.test(String(e.beraternummer)) || Number(e.beraternummer) < 1001 || Number(e.beraternummer) > 9999999) f.push("Beraternummer fehlt oder ist ungültig (1001–9999999, vom Steuerberater)");
  if (!/^\d+$/.test(String(e.mandantennummer)) || Number(e.mandantennummer) < 1 || Number(e.mandantennummer) > 99999) f.push("Mandantennummer fehlt oder ist ungültig (1–99999, vom Steuerberater)");
  const l = Number(e.sachkontenlaenge);
  if (!(l >= 4 && l <= 8)) f.push("Sachkontenlänge muss zwischen 4 und 8 liegen");
  if (!["SKR03", "SKR04"].includes(e.kontenrahmen)) f.push("Kontenrahmen muss SKR03 oder SKR04 sein");
  return f;
}

// ---------------------------------------------------------------- Buchungszeilen

/**
 * Zeilen (ohne Belegdatum-Logik) einer Ausgangsrechnung. Liefert { zeilen[], fehler[] }.
 * Vorzeichen: positiver Umsatz = Debitor im Soll.
 */
function ausgangZeilen(db, r, e) {
  const fehler = [];
  const satz = zahl(r.mwstSatz);
  const debitor = debitorVon(db, r.kunde);
  if (!r.kunde) fehler.push("Rechnung ohne Kunde");
  else if (!debitor) fehler.push(`Kein Debitor für ${name(r.kunde) || "den Kunden"}: Die Kundennummer „${r.kunde.nr || ""}“ liegt nicht im Debitorenbereich ab ${e.debitorStart}. Lösung: Debitorennummern vergeben (Knopf im Export) oder einen Sammeldebitor eintragen (Einstellungen › DATEV)`);
  const erloes = String(e.erloeskonten?.[satzSchluessel(satz)] || "");
  const fk = kontoPruefen(erloes, e, "Erlöskonto");
  if (fk) fehler.push(`${fk} (Steuersatz ${r2(satz)} %)`);
  const zeilen = [];
  if (fehler.length) return { zeilen, fehler };

  const abzuege = r.abzuege || [];
  const restC = cent(r.restNetto ?? r.netto), mwstC = cent(r.mwst), bruttoC = cent(r.brutto);
  const nettoC = cent(r.netto), abzugC = abzuege.reduce((s, a) => s + cent(a.netto), 0);
  if (Math.abs(restC + mwstC - bruttoC) > 2) fehler.push(`Summenfehler: Netto ${betragText(restC)} + USt ${betragText(mwstC)} ≠ Brutto ${betragText(bruttoC)}`);
  if (r.art !== "Stornorechnung" && Math.abs(nettoC - abzugC - restC) > 2) fehler.push("Summenfehler: Netto abzüglich Abschläge ≠ Restbetrag");
  if (fehler.length) return { zeilen, fehler };

  const steuer = (konto) => steuerZuKonto(konto, satz, e, "ausgang");
  const anz = String(e.anzahlungskonten?.[satzSchluessel(satz)] || "");
  const zeile = (gegen, c, extra = {}) => {
    const s = steuer(gegen);
    if (s.fehler) { fehler.push(s.fehler); return; }
    zeilen.push({ konto: debitor, gegenkonto: gegen, bu: s.bu, c, satz, ...extra });
  };
  if (r.art === "Abschlagsrechnung") {
    if (anz) { const fa = kontoPruefen(anz, e, "Anzahlungskonto"); if (fa) fehler.push(fa); else zeile(anz, bruttoC); }
    else zeile(erloes, bruttoC);
  } else if (r.art === "Schlussrechnung" && anz && abzuege.length) {
    // Anzahlungsverfahren: Gesamtleistung auf Erlöse, Abschläge vom Anzahlungskonto gegen den Debitor auflösen.
    const fa = kontoPruefen(anz, e, "Anzahlungskonto");
    if (fa) { fehler.push(fa); return { zeilen, fehler }; }
    const abzBrutto = abzuege.map((a) => cent(a.netto) + Math.round(cent(a.netto) * satz / 100));
    zeile(erloes, bruttoC + abzBrutto.reduce((s, x) => s + x, 0));
    abzuege.forEach((a, i) => zeile(anz, -abzBrutto[i], { text: `Verrechnung Abschlag ${a.nr || ""}` }));
  } else {
    // Rechnung, Schlussrechnung im Restbetrags-Verfahren, Stornorechnung ohne Original
    zeile(erloes, bruttoC);
  }
  return { zeilen, fehler };
}

/** Zeilen einer Eingangsrechnung je Steuersatz. Positiver Umsatz = Kreditor im Haben. */
function eingangZeilen(db, b, e, warnungen) {
  const fehler = [];
  const lief = (db.lieferanten || []).find((x) => x.id === b.lieferantId);
  const kreditor = kreditorVon(db, b);
  const fkr = kontoPruefen(kreditor, e, "Kreditor");
  if (fkr) fehler.push(fkr);
  else if (Number(kreditor) < Number(e.kreditorStart)) fehler.push(`Kreditor ${kreditor} liegt unter dem Kreditorenbereich ab ${e.kreditorStart}`);

  const ab = (x) => (b.art === "Gutschrift" ? -Math.abs(cent(x)) : cent(x));
  let steuer = (b.steuer || []).map((s) => ({ satz: zahl(s.satz), netto: ab(s.netto), ust: ab(s.ust) }));
  const bruttoC = ab(b.brutto ?? b.betrag), nettoC = b.netto != null ? ab(b.netto) : null, ustC = b.ust != null ? ab(b.ust) : null;
  if (!steuer.length) {
    if (nettoC === null || ustC === null) fehler.push("Steueraufteilung fehlt (netto/ust bzw. steuer[])");
    else {
      const satz = nettoC ? Math.round(ustC / nettoC * 1000) / 10 : 0;
      const bekannt = [...Object.keys(e.buVorsteuer || {}), ...Object.values(e.automatikkonten || {}).map(String), "0"].map(Number);
      const treffer = bekannt.find((s) => Math.abs(Math.round(nettoC * s / 100) - ustC) <= 1);
      if (treffer === undefined) fehler.push(`Steuersatz nicht eindeutig (rechnerisch ${satz} %)`);
      else steuer = [{ satz: treffer, netto: nettoC, ust: ustC }];
    }
  }
  if (bruttoC === 0 && !fehler.length) fehler.push("Betrag 0");
  const summe = steuer.reduce((s, x) => s + x.netto + x.ust, 0);
  if (steuer.length) {
    const sn = steuer.reduce((s, x) => s + x.netto, 0), su = steuer.reduce((s, x) => s + x.ust, 0);
    if (nettoC !== null && Math.abs(sn - nettoC) > 2) fehler.push(`Summenfehler: Netto je Steuersatz ${betragText(sn)} ≠ Netto ${betragText(nettoC)}`);
    if (ustC !== null && Math.abs(su - ustC) > 2) fehler.push(`Summenfehler: USt je Steuersatz ${betragText(su)} ≠ USt ${betragText(ustC)}`);
    if (Math.abs(summe - bruttoC) > 2) fehler.push(`Summenfehler: Netto + USt ${betragText(summe)} ≠ Brutto ${betragText(bruttoC)}`);
    for (const s of steuer) {
      const soll = Math.round(s.netto * s.satz / 100);
      if (Math.abs(soll - s.ust) > 2 + Math.ceil(Math.abs(s.netto) / 100000)) fehler.push(`Summenfehler: USt ${betragText(s.ust)} passt nicht zu ${r2(s.satz)} % von ${betragText(s.netto)}`);
    }
  }
  const zeilen = [];
  if (fehler.length) return { zeilen, fehler };

  for (const s of steuer) {
    const c = s.netto + s.ust;
    if (!c) continue;
    const sk = satzSchluessel(s.satz);
    const konto = String(b.konto || lief?.aufwandskonto || e.aufwandskonten?.[sk] || e.aufwandskonto || "").trim();
    const fk = kontoPruefen(konto, e, "Aufwandskonto");
    if (fk) { fehler.push(fk); continue; }
    if (!b.konto && !lief?.aufwandskonto) warnungen.push(`${b.nummer || b.id}: Standard-Aufwandskonto ${konto} verwendet (${r2(s.satz)} %)`);
    const st = steuerZuKonto(konto, s.satz, e, "eingang");
    if (st.fehler) { fehler.push(st.fehler); continue; }
    zeilen.push({ konto: kreditor, gegenkonto: konto, bu: st.bu, c, satz: s.satz });
  }
  // Rundungsdifferenz ≤ 2 Cent zwischen Zeilensumme und Brutto: in der größten Zeile ausgleichen (mit Warnung),
  // damit der offene Posten beim Kreditor genau dem Rechnungsbetrag entspricht.
  const diff = bruttoC - zeilen.reduce((s, z) => s + z.c, 0);
  if (diff && zeilen.length && !fehler.length) {
    const z = zeilen.reduce((m, x) => (Math.abs(x.c) > Math.abs(m.c) ? x : m));
    z.c += diff;
    warnungen.push(`${b.nummer || b.id}: Rundungsdifferenz ${betragText(diff)} € in der Zeile ${r2(z.satz)} % ausgeglichen`);
  }
  return { zeilen, fehler };
}

// ---------------------------------------------------------------- Auswahl

function auswahl(db, { von, bis, art, nach = "belegdatum" }, e, warnungen) {
  const liste = [];
  if (art === "ausgang") {
    if (nach === "periode") warnungen.push("Ausgangsrechnungen werden immer nach Rechnungsdatum ausgewählt.");
    for (const r of db.rechnungen || []) {
      if (!AUSGANGSARTEN.includes(r.art)) continue;
      if (!istDatum(r.datum) || r.datum < von || r.datum > bis) continue;
      liste.push({ quelle: r, id: r.id, datum: r.datum, nummer: r.nr });
    }
  } else {
    for (const b of db.belege || []) {
      if (b.richtung && b.richtung !== "eingang") continue;
      if (!EINGANGSARTEN.includes(b.art)) continue;
      if (nach === "periode") {
        let p = /^\d{4}-\d{2}$/.test(b.periode || "") ? b.periode : "";
        if (!p && istDatum(b.datum)) { p = b.datum.slice(0, 7); warnungen.push(`${b.nummer || b.id}: ohne Periode, Monat des Rechnungsdatums verwendet`); }
        if (!p || p < von.slice(0, 7) || p > bis.slice(0, 7)) continue;
        liste.push({ quelle: b, id: b.id, datum: b.datum, nummer: b.nummer, periode: p });
      } else {
        if (!istDatum(b.datum) || b.datum < von || b.datum > bis) continue;
        liste.push({ quelle: b, id: b.id, datum: b.datum, nummer: b.nummer });
      }
    }
  }
  return liste.sort((a, b) => String(a.datum).localeCompare(String(b.datum)) || String(a.nummer).localeCompare(String(b.nummer)));
}

// ---------------------------------------------------------------- Buchungsstapel

/**
 * EXTF-Buchungsstapel.
 * @param db       Datenstand der App
 * @param opt      { von, bis (ISO-Tage), art: "eingang"|"ausgang", nach: "periode"|"belegdatum", beleglink? }
 * @param jetzt    Date|ISO-String (Erzeugungszeit, für reproduzierbare Dateien)
 * @returns { dateiname, text, bytes, zeilen, buchungen[], warnungen[], fehler[{ belegId, nummer, grund }], teile? }
 *   fehler mit belegId null betreffen den ganzen Stapel; dann sind text/bytes leer.
 */
export function buchungsstapel(db, opt = {}, jetzt = new Date()) {
  const e = einstellungen(db);
  const { von, bis, art = "eingang", nach = "belegdatum" } = opt;
  const mitLink = opt.beleglink ?? e.beleglink;
  const warnungen = [], fehler = [], buchungen = [];
  const leer = (extra = {}) => ({ dateiname: "", text: "", bytes: new Uint8Array(0), zeilen: 0, buchungen, warnungen, fehler, ...extra });

  if (!istDatum(von) || !istDatum(bis) || von > bis) { fehler.push({ belegId: null, grund: "Zeitraum ungültig (von/bis als JJJJ-MM-TT, von ≤ bis)" }); return leer(); }
  if (!["eingang", "ausgang"].includes(art)) { fehler.push({ belegId: null, grund: `Unbekannte Art „${art}“` }); return leer(); }
  const wj = wjBeginnVon(von, e.wjBeginn);
  if (wjBeginnVon(bis, e.wjBeginn) !== wj) {
    const teile = stapelZeitraeume(db, von, bis);
    fehler.push({ belegId: null, grund: `Der Zeitraum überschreitet das Wirtschaftsjahr (Beginn ${deDatum(wj)}). Bitte getrennt exportieren: ${teile.map((t) => `${deDatum(t.von)}–${deDatum(t.bis)}`).join(", ")}` });
    return leer({ teile });
  }
  for (const g of stammPruefen(e)) fehler.push({ belegId: null, grund: g });
  if (fehler.length) return leer();

  const felderListe = [];
  for (const eintrag of auswahl(db, { von, bis, art, nach }, e, warnungen)) {
    const q = eintrag.quelle;
    const nummer = eintrag.nummer;
    const grund = (g) => fehler.push({ belegId: q.id, nummer: nummer || "", grund: g });
    // Grundprüfungen: nie still exportieren
    if (art === "eingang" && q.pruefen) { grund(`Beleg ist zur Prüfung markiert${(q.pruefGruende || []).length ? ": " + q.pruefGruende.join("; ") : ""}`); continue; }
    if (!String(nummer || "").trim()) { grund("Belegnummer fehlt"); continue; }
    if (!istDatum(q.datum)) { grund("Belegdatum fehlt oder ungültig"); continue; }
    const bf1 = belegfeld(art === "ausgang" && q.art === "Stornorechnung" && q.stornoVon ? q.stornoVon : nummer);
    if (!bf1) { grund("Belegnummer enthält keine für DATEV zulässigen Zeichen"); continue; }
    if (bf1 !== String(nummer).slice(0, 36) && !(q.art === "Stornorechnung")) warnungen.push(`${nummer}: Belegfeld 1 auf „${bf1}“ gekürzt (zulässig: A–Z a–z 0–9 $ & % * + - /, max. 36)`);
    if ((q.datev || []).length) warnungen.push(`${nummer}: wurde bereits exportiert (${q.datev.map((d) => d.stapel).join(", ")})`);

    // Belegdatum (muss im Stapelzeitraum liegen; DATEV ergänzt das Jahr aus „Datum vom/bis“)
    let belegdatum = q.datum;
    if (belegdatum < von || belegdatum > bis) {
      if (e.periodeAusserhalb === "periodenende" && eintrag.periode) {
        const pe = monatsende(eintrag.periode), pa = `${eintrag.periode}-01`;
        belegdatum = belegdatum > bis ? (pe < bis ? pe : bis) : (pa > von ? pa : von);
        warnungen.push(`${nummer}: Rechnungsdatum ${deDatum(q.datum)} liegt außerhalb des Stapels, Belegdatum ${deDatum(belegdatum)} (Periode ${eintrag.periode}) gesetzt – Vorsteuer-Zeitpunkt mit dem Steuerberater klären`);
      } else { grund(`Rechnungsdatum ${deDatum(q.datum)} liegt außerhalb des Stapelzeitraums ${deDatum(von)}–${deDatum(bis)} (Periode ${eintrag.periode || "?"}); nach Belegdatum exportieren oder mit dem Steuerberater klären`); continue; }
    }

    // Zeilen bilden
    let erg, umkehr = false, original = null;
    if (art === "ausgang") {
      if (q.art === "Stornorechnung") {
        original = (db.rechnungen || []).find((x) => x.nr === q.stornoVon && x.art !== "Stornorechnung");
        if (original) { erg = ausgangZeilen(db, original, e); umkehr = true; }
        else { erg = ausgangZeilen(db, q, e); warnungen.push(`${nummer}: Originalrechnung ${q.stornoVon || "?"} nicht gefunden, Storno aus eigenen Beträgen`); }
        if (original && Math.abs(cent(original.brutto) + cent(q.brutto)) > 2) erg.fehler.push(`Storno-Betrag ${betragText(cent(q.brutto))} passt nicht zur Originalrechnung ${original.nr}`);
      } else erg = ausgangZeilen(db, q, e);
    } else erg = eingangZeilen(db, q, e, warnungen);
    if (erg.fehler.length) { grund(erg.fehler.join("; ")); continue; }
    if (!erg.zeilen.length) { grund("Keine Buchungszeile (Betrag 0)"); continue; }

    // Leistungsdatum
    let leistung = "";
    if (art === "ausgang") leistung = istDatum(q.leistungsdatum) ? q.leistungsdatum : "";
    else leistung = istDatum(q.leistungBis) ? q.leistungBis : istDatum(q.leistungVon) ? q.leistungVon : /^\d{4}-\d{2}$/.test(q.periode || "") && q.periode !== q.datum.slice(0, 7) ? monatsende(q.periode) : "";
    const leistungFeld = e.leistungsdatum && leistung && leistung.slice(0, 7) !== q.datum.slice(0, 7) ? ttmmjjjj(leistung) : "";

    const guid = belegGuid(q.id);
    const partner = art === "ausgang" ? name(q.kunde) : (q.absender || name((db.lieferanten || []).find((x) => x.id === q.lieferantId)));
    const basisText = art === "ausgang"
      ? `${q.art === "Stornorechnung" ? "Storno " + (q.stornoVon || "") + " " : q.art === "Abschlagsrechnung" ? "Abschlag " : ""}${partner} ${q.projektNr || ""}`
      : `${q.art === "Gutschrift" ? "Gutschrift " : ""}${partner} ${nummer}`;
    for (const z of erg.zeilen) {
      let c = z.c;
      let gu = "";
      if (umkehr) { if (e.stornoGeneralumkehr) gu = "1"; else c = -c; }
      // Debitor: positiv = Soll. Kreditor: positiv = Haben.
      const soll = art === "ausgang" ? c > 0 : c < 0;
      const f = {
        "Umsatz (ohne Soll/Haben-Kz)": betragText(c),
        "Soll/Haben-Kennzeichen": soll ? "S" : "H",
        "WKZ Umsatz": "EUR",
        "Konto": z.konto,
        "Gegenkonto (ohne BU-Schlüssel)": z.gegenkonto,
        "BU-Schlüssel": z.bu,
        "Belegdatum": ttmm(belegdatum),
        "Belegfeld 1": bf1,
        "Belegfeld 2": q.art === "Stornorechnung" ? belegfeld(nummer, 12) : "",
        "Buchungstext": textFeld(z.text ? `${z.text} ${partner}` : basisText, 60),
        "Beleglink": mitLink ? beleglink(q.id) : "",
        "Beleginfo - Art 1": art === "ausgang" ? (q.projektNr ? "Projekt" : "") : "Lieferant",
        "Beleginfo - Inhalt 1": textFeld(art === "ausgang" ? [q.projektNr, q.betreff].filter(Boolean).join(" ") : partner, 210),
        "Beleginfo - Art 2": belegdatum !== q.datum ? "Rechnungsdatum" : "",
        "Beleginfo - Inhalt 2": belegdatum !== q.datum ? deDatum(q.datum) : "",
        "Festschreibung": e.festschreibung ? "1" : "0",
        "Leistungsdatum": leistungFeld,
        "Fälligkeit": e.faelligkeit && c > 0 && istDatum(q.faelligAm) && !umkehr && q.art !== "Stornorechnung" && q.art !== "Gutschrift" ? ttmmjjjj(q.faelligAm) : "",
        "Generalumkehr (GU)": gu,
      };
      if (z.konto && Math.abs(c) >= 1e11) { grund("Betrag zu groß für DATEV"); break; }
      felderListe.push(f);
      buchungen.push({ belegId: q.id, nummer, art: q.art, konto: z.konto, gegenkonto: z.gegenkonto, bu: z.bu, sh: f["Soll/Haben-Kennzeichen"], umsatz: Math.abs(c) / 100, satz: z.satz, belegdatum, leistungsdatum: leistungFeld ? leistung : "", belegfeld1: bf1, text: f["Buchungstext"], guid, generalumkehr: gu === "1" });
    }
  }

  const kopf = kopfzeile(e, { kategorie: 21, formatname: FORMAT.buchungsstapel.name, formatversion: FORMAT.buchungsstapel.version, von, bis, wjBeginn: wj, bezeichnung: `${art === "ausgang" ? "Ausgangsrechnungen" : "Eingangsrechnungen"} ${von.slice(5, 7)}/${von.slice(0, 4)}${von.slice(0, 7) !== bis.slice(0, 7) ? "-" + bis.slice(5, 7) + "/" + bis.slice(0, 4) : ""}` }, jetzt);
  const zeilenText = felderListe.map((f) => SPALTEN_BUCHUNG.map((s) => {
    const v = f[s] ?? "";
    return ZAHLFELDER.has(s) ? String(v) : quote(v);
  }).join(";"));
  const text = [kopf, SPALTEN_BUCHUNG.join(";"), ...zeilenText].join("\r\n") + "\r\n";
  const { bytes, ersetzt } = cp1252(text);
  if (ersetzt.length) warnungen.push(`Nicht in Windows-1252 darstellbar, ersetzt: ${ersetzt.join(" ")}`);
  if (!felderListe.length) warnungen.push("Keine Buchungen im Zeitraum.");
  const dateiname = `EXTF_Buchungsstapel_${art === "ausgang" ? "Ausgang" : "Eingang"}_${von.replace(/-/g, "")}-${bis.replace(/-/g, "")}.csv`;
  return { dateiname, text, bytes, zeilen: felderListe.length, buchungen, warnungen, fehler };
}

// ---------------------------------------------------------------- Personenkonten

/**
 * Debitoren- bzw. Kreditoren-Stammdaten als EXTF Formatkategorie 16 (nur Felder 1–20, s. o.).
 * @param art "debitoren"|"kreditoren" (auch "ausgang"|"eingang")
 */
export function personenkonten(db, art = "debitoren", jetzt = new Date()) {
  const e = einstellungen(db);
  const deb = art === "debitoren" || art === "ausgang";
  const warnungen = [], fehler = [];
  for (const g of stammPruefen(e)) fehler.push({ id: null, grund: g });
  const saetze = [];
  const gesehen = new Set();
  const quelle = deb ? db.kunden || [] : db.lieferanten || [];
  for (const x of quelle) {
    const konto = deb ? debitorVon(db, x) : String(x.kreditor || "").trim();
    if (!konto) { if (deb) fehler.push({ id: x.id, grund: `${name(x) || x.id}: kein Debitor (Kundennummer „${x.nr || ""}“)` }); continue; } // Lieferanten ohne Kreditor: nicht gebucht, kein Fehler
    const fk = kontoPruefen(konto, e, deb ? "Debitor" : "Kreditor");
    if (fk) { fehler.push({ id: x.id, grund: `${name(x)}: ${fk}` }); continue; }
    if (gesehen.has(konto)) { fehler.push({ id: x.id, grund: `${name(x)}: Konto ${konto} doppelt vergeben` }); continue; }
    gesehen.add(konto);
    const firma = String(x.firma || (deb ? "" : x.name) || "").trim();
    const teile = String(deb ? x.name || "" : "").trim().split(/\s+/).filter(Boolean);
    const f = {
      "Konto": konto,
      "Name (Adressatentyp Unternehmen)": firma ? textFeld(firma, 50) : "",
      "Name (Adressatentyp natürl. Person)": !firma && teile.length ? textFeld(teile.at(-1), 30) : "",
      "Vorname (Adressatentyp natürl. Person)": !firma && teile.length > 1 ? textFeld(teile.slice(0, -1).join(" "), 30) : "",
      "Adressatentyp": firma ? "2" : teile.length ? "1" : "",
      "Kurzbezeichnung": textFeld(firma || x.name || "", 15),
      "EU-UStID": textFeld(x.ustId || x.ustid || "", 13),
      "Anrede": textFeld(firma ? "Firma" : x.anrede || "", 30),
      "Adressart": x.strasse || x.ort ? "STR" : "",
      "Straße": textFeld(x.strasse || "", 36),
      "Postleitzahl": textFeld(x.plz || "", 10),
      "Ort": textFeld(x.ort || "", 30),
      "Land": textFeld(x.land || "", 2),
    };
    saetze.push(f);
  }
  if (fehler.some((f) => f.id === null)) return { dateiname: "", text: "", bytes: new Uint8Array(0), zeilen: 0, warnungen, fehler };
  const kopf = kopfzeile(e, { kategorie: 16, formatname: FORMAT.personen.name, formatversion: FORMAT.personen.version, von: "", bis: "", wjBeginn: wjBeginnVon(alsDate(jetzt).toISOString().slice(0, 10), e.wjBeginn), bezeichnung: deb ? "Debitoren" : "Kreditoren" }, jetzt);
  const zeilen = saetze.map((f) => SPALTEN_PERSONEN.map((s) => (s === "Konto" ? f[s] : quote(f[s] ?? ""))).join(";"));
  const text = [kopf, SPALTEN_PERSONEN.join(";"), ...zeilen].join("\r\n") + "\r\n";
  const { bytes, ersetzt } = cp1252(text);
  if (ersetzt.length) warnungen.push(`Nicht in Windows-1252 darstellbar, ersetzt: ${ersetzt.join(" ")}`);
  return { dateiname: `EXTF_${deb ? "Debitoren" : "Kreditoren"}.csv`, text, bytes, zeilen: saetze.length, warnungen, fehler };
}

// ---------------------------------------------------------------- Belegpaket

const xml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
function endung(q, bytes) {
  const n = String(q.datei?.name || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  if (n) return n[1];
  const t = String(q.datei?.typ || "");
  if (/pdf/.test(t)) return "pdf";
  if (/xml/.test(t)) return "xml";
  if (/png/.test(t)) return "png";
  if (/jpe?g/.test(t)) return "jpg";
  if (/tiff?/.test(t)) return "tif";
  if (bytes?.[0] === 0x25 && bytes[1] === 0x50) return "pdf"; // %P
  if (bytes?.[0] === 0x3c) return "xml";
  return "pdf";
}

/**
 * Belegdateien und document.xml für die DATEV XML-Schnittstelle online (Belegtransfer nach
 * DATEV Unternehmen online). Gleiche Auswahl wie buchungsstapel(); nur Belege, die dort eine Zeile
 * bekommen, damit jede GUID zu einem Beleglink passt.
 * @param dateien Map belegId → Uint8Array (oder Objekt)
 * @returns { eintraege: [{ name, belegId, guid, bytes? }], documentXml, fehlend[{ belegId, nummer }], fehler[] }
 */
export function belegpaket(db, opt = {}, dateien = new Map(), jetzt = new Date()) {
  const art = opt.art || "eingang";
  const stapel = buchungsstapel(db, { ...opt, beleglink: true }, jetzt);
  const holen = (id) => (dateien instanceof Map ? dateien.get(id) : dateien?.[id]);
  const quelle = art === "ausgang" ? db.rechnungen || [] : db.belege || [];
  const ids = [...new Set(stapel.buchungen.map((b) => b.belegId))];
  const eintraege = [], fehlend = [], namen = new Set();
  const dokumente = [];
  for (const id of ids) {
    const q = quelle.find((x) => x.id === id);
    const nummer = art === "ausgang" ? q.nr : q.nummer;
    const guid = belegGuid(id);
    const bytes = holen(id);
    const nr = String(nummer || "").replace(/[^A-Za-z0-9-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "ohne";
    let dateiname = `${art === "ausgang" ? "AR" : "ER"}_${q.datum}_${nr}_${guid.slice(0, 8)}.${endung(q, bytes)}`;
    for (let i = 2; namen.has(dateiname.toLowerCase()); i++) dateiname = dateiname.replace(/(_\d+)?(\.[a-z0-9]+)$/, `_${i}$2`);
    namen.add(dateiname.toLowerCase());
    if (!(bytes instanceof Uint8Array) || !bytes.length) { fehlend.push({ belegId: id, nummer: nummer || "" }); eintraege.push({ name: dateiname, belegId: id, guid }); continue; }
    eintraege.push({ name: dateiname, belegId: id, guid, bytes });
    const partner = art === "ausgang" ? name(q.kunde) : q.absender || "";
    dokumente.push(`    <document guid="${guid}" type="${art === "ausgang" ? 2 : 1}">\n      <keywords>${xml(`${partner} Nr. ${nummer} vom ${deDatum(q.datum)}`.trim())}</keywords>\n      <extension xsi:type="File" name="${xml(dateiname)}"/>\n    </document>`);
  }
  const documentXml = `<?xml version="1.0" encoding="utf-8"?>
<archive xmlns="http://xml.datev.de/bedi/tps/document/v06.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://xml.datev.de/bedi/tps/document/v06.0 Document_v060.xsd" version="6.0" generatingSystem="${xml(einstellungen(db).exportiertVon || "Schreiner-Plattform")}">
  <header>
    <date>${isoZeit(jetzt)}</date>
    <description>${xml(`${art === "ausgang" ? "Ausgangsrechnungen" : "Eingangsrechnungen"} ${deDatum(opt.von || "0000-00-00")}-${deDatum(opt.bis || "0000-00-00")}`)}</description>
  </header>
  <content>
${dokumente.join("\n")}
  </content>
</archive>
`;
  return { eintraege, documentXml, fehlend, fehler: stapel.fehler, warnungen: stapel.warnungen };
}

// ---------------------------------------------------------------- Export vermerken

/**
 * Vermerkt den Export an allen Belegen/Rechnungen mit Buchungen im Stapel (`datev[]: { stapel, am }`).
 * Nur Vermerk: an festgeschriebenen Rechnungen ändert sich sonst nichts.
 * @returns Anzahl vermerkter Belege
 */
export function exportMerken(db, stapel, jetzt = new Date()) {
  const am = alsDate(jetzt).toISOString();
  const ids = new Set((stapel?.buchungen || []).map((b) => b.belegId));
  let n = 0;
  for (const x of [...(db.belege || []), ...(db.rechnungen || [])]) {
    if (!ids.has(x.id)) continue;
    x.datev = [...(x.datev || []), { stapel: stapel.dateiname, am }];
    n++;
  }
  return n;
}
