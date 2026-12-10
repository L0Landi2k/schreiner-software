// Preisdaten der Lieferanten: DATANORM 4/5, BMEcat 1.2/2005, CSV/Excel und JSON einlesen,
// mit den Materialien abgleichen (Lieferant + Artikelnummer) und Preise mit Verlauf übernehmen.
// Reine Funktionen ohne Oberfläche (Tests in app/tests/preise.test.mjs). Dieselben Regeln gibt es
// für den Server in apps/preisimport/lesen.py; gemeinsame Fälle für beide in app/tests/daten/faelle.json.
//
// Einheitliches Zwischenformat je Artikel:
//   { artnr, name, einheit, preis, preiseinheit, rabatt, ean, hersteller, herstellerArtnr, warengruppe, rabattgruppe, preisart, pruefen }
//   preis = Preis je „preiseinheit“ Stück der Einheit (z. B. 12,50 € je 100 Stk → preis 12.5, preiseinheit 100)
//   preisart = "netto" (Kundenpreis/Einkauf) oder "liste" (Listenpreis ohne USt, Rabatt wird abgezogen)
//   pruefen = Grund, warum dieser Artikel nie automatisch übernommen werden darf ("" = unauffällig)
//
// Grundsatz: Lieber einmal zu oft „prüfen“ als ein falscher Preis in der Kalkulation.

import { csvLesen } from "./tabelle.js";

// ---------- Zahlen und Einheiten ----------

/**
 * Zahl aus Lieferantendateien. Zahlen bleiben Zahlen. dezimalpunkt = true für Formate, in denen der Punkt
 * das Dezimalzeichen ist (BMEcat, JSON, Excel-Zellen): dort ist „0.125“ 0,125 und nie 125.
 * Im CSV-Text ist „1.234“ (genau drei Stellen nach einem Punkt) mehrdeutig, siehe zahlMehrdeutig.
 */
export function zahlLesen(s, dezimalpunkt = false) {
  if (typeof s === "number") return Number.isFinite(s) ? s : NaN;
  let t = String(s ?? "").trim().replace(/\s|€|EUR/gi, "");
  if (!t) return NaN;
  if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (t.includes(",")) { if ((t.match(/,/g) || []).length > 1) return NaN; t = t.replace(",", "."); }
  else if (!dezimalpunkt && /^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); // 1.234 = Tausender (nur CSV-Text)
  if (!/^-?\d+(\.\d+)?$/.test(t)) return NaN;
  return Number(t);
}
/** „2.450“ kann 2,45 oder 2450 sein: solche Werte aus CSV-Text nie ungeprüft übernehmen. */
export const zahlMehrdeutig = (s) => typeof s === "string" && /^\s*-?\d{1,3}\.\d{3}\s*$/.test(s);
const r4 = (n) => Math.round(n * 10000) / 10000;
const r2 = (n) => Math.round(n * 100) / 100;
/** Wert aus den Einstellungen: nur bei leer/ungültig der Standard (0 bleibt 0). */
export const wert = (v, standard) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? standard : Number(v));

const EINHEITEN = [
  ["m²", ["m2", "m²", "qm", "mtk", "quadratmeter"]],
  ["lfm", ["m", "lfm", "lfdm", "mtr", "meter", "lm", "lfd. m", "lfd.m"]],
  ["Stk", ["stk", "st", "stück", "stueck", "c62", "pce", "pc", "pcs", "ea", "h87"]],
  ["Platte", ["platte", "pl", "tafel", "tfl"]],
  ["m³", ["m3", "m³", "cbm", "mtq"]],
  ["kg", ["kg", "kgm"]],
  ["l", ["l", "ltr", "liter"]],
  ["Set", ["set", "satz", "sa", "garn", "garnitur"]],
  ["Paar", ["paar", "pr"]],
  ["Pak", ["pak", "pk", "pck", "paket", "karton", "ktn", "vpe", "rolle", "ro", "rol"]],
];
/** Einheit vereinheitlichen (Datanorm-, BMEcat- und Shop-Schreibweisen). Unbekanntes bleibt wie es ist. */
export function einheitNorm(e) {
  const t = String(e ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!t) return "";
  for (const [norm, namen] of EINHEITEN) if (namen.includes(t)) return norm;
  return String(e).trim();
}
const neuerArtikel = (x) => ({ artnr: "", name: "", einheit: "", preis: NaN, preiseinheit: 1, rabatt: 0, ean: "", hersteller: "", herstellerArtnr: "", warengruppe: "", rabattgruppe: "", preisart: "netto", pruefen: "", ...x });
const merke = (a, grund) => { if (grund && !a.pruefen) a.pruefen = grund; };

// ---------- Datanorm ----------
// Die DATANORM-Spezifikation ist nicht frei verfügbar. Die Feldpositionen unten folgen verbreiteten
// Dateien und sind je Preisquelle überschreibbar (quelle.layout). Deshalb muss der erste Import jeder
// Quelle von einem Menschen bestätigt werden (siehe quelleSignatur), bevor etwas automatisch läuft.
// Datanorm 4: Preise ohne Komma in Cent, Preiseinheit als Kennziffer (0 = je 1, 1 = je 10, 2 = je 100,
// 3 = je 1000). Datanorm 5: Preis mit Komma. Satzarten: V = Vorlauf, A = Artikel, B = Artikel Teil 2,
// P = Preisänderung (mehrere Artikel je Zeile), alle anderen werden übersprungen.

export const DATANORM_LAYOUT = {
  A: { verarbeitung: 1, artnr: 2, kurztext1: 4, kurztext2: 5, preiskennzeichen: 6, preiseinheit: 7, einheit: 8, preis: 9, rabattgruppe: 10, warengruppe: 11 },
  B: { verarbeitung: 1, artnr: 2, ean: 9 },
  P: { start: 2, block: 7, artnr: 0, preiskennzeichen: 1, preis: 2, rabattkennzeichen: 3, rabatt1: 4 },
};

function dnPreis(roh, version) {
  const t = String(roh ?? "").trim();
  if (!t) return NaN;
  if (version >= 5 || /[.,]/.test(t)) return zahlLesen(t, true);
  return /^\d+$/.test(t) ? Number(t) / 100 : NaN; // Datanorm 4: Cent ohne Trennzeichen
}
function dnPreiseinheit(roh, version) {
  const t = String(roh ?? "").trim();
  if (!t) return 1;
  if (!/^\d+$/.test(t)) return NaN;
  const n = Number(t);
  if (version < 5 && n <= 3) return 10 ** n;
  return n > 0 ? n : 1;
}
// Preiskennzeichen: 1 = Listenpreis (Rabatt abziehen), 2 = Nettopreis (Einkauf). Leer = netto.
const dnPreisart = (k) => (String(k ?? "").trim() === "1" ? "liste" : "netto");

/** Datanorm-Datei (Text, schon dekodiert) lesen. Ergebnis: { version, versionErkannt, ersteller, artikel, geloescht, fehler } */
export function datanormLesen(text, layout = DATANORM_LAYOUT, versionVorgabe = 0) {
  const L = { A: { ...DATANORM_LAYOUT.A, ...(layout?.A || {}) }, B: { ...DATANORM_LAYOUT.B, ...(layout?.B || {}) }, P: { ...DATANORM_LAYOUT.P, ...(layout?.P || {}) } };
  const zeilen = String(text).replace(/^﻿/, "").split("\n").map((z) => z.replace(/\r$/, ""));
  let version = 4, versionErkannt = false, ersteller = "";
  const vz = zeilen.find((z) => z.startsWith("V"));
  if (vz) {
    const f = vz.split(";");
    if (f.length > 3) { ersteller = (f[2] || "").trim(); if (f.some((x) => /^0?5\d?$|^5\.\d$/.test(x.trim()))) version = 5; versionErkannt = true; }
    else { ersteller = vz.slice(1).replace(/\s+/g, " ").trim().slice(0, 80); versionErkannt = / 04|04(EUR|DEM)\s*$/.test(vz); }
  }
  if (versionVorgabe) { version = Number(versionVorgabe); versionErkannt = true; }
  const art = new Map(), mitA = new Set(), geloescht = [], fehler = [];
  const hole = (nr) => { if (!art.has(nr)) art.set(nr, neuerArtikel({ artnr: nr })); return art.get(nr); };
  const feld = (f, i) => (i >= 0 && i < f.length ? f[i].trim() : "");
  zeilen.forEach((z, i) => {
    if (!z.trim() || z[0] === "V") return;
    const satz = z[0], f = z.split(";");
    if (satz === "A") {
      const nr = feld(f, L.A.artnr);
      if (!nr) return fehler.push(`Zeile ${i + 1}: A-Satz ohne Artikelnummer`);
      if (feld(f, L.A.verarbeitung).toUpperCase() === "L") { geloescht.push(nr); return; }
      const a = hole(nr);
      mitA.add(nr);
      a.name = [feld(f, L.A.kurztext1), feld(f, L.A.kurztext2)].filter(Boolean).join(" ");
      a.preis = dnPreis(feld(f, L.A.preis), version);
      a.preiseinheit = dnPreiseinheit(feld(f, L.A.preiseinheit), version);
      if (!Number.isFinite(a.preiseinheit)) { a.preiseinheit = 1; merke(a, "Preiseinheit unlesbar"); }
      a.einheit = einheitNorm(feld(f, L.A.einheit));
      a.preisart = dnPreisart(feld(f, L.A.preiskennzeichen));
      a.rabattgruppe = feld(f, L.A.rabattgruppe);
      a.warengruppe = feld(f, L.A.warengruppe);
    } else if (satz === "B") {
      const nr = feld(f, L.B.artnr);
      if (!nr) return;
      if (feld(f, L.B.verarbeitung).toUpperCase() === "L") { geloescht.push(nr); return; }
      const a = hole(nr);
      for (const k of ["ean", "hersteller", "herstellerArtnr"]) if (L.B[k] !== undefined && feld(f, L.B[k])) a[k] = feld(f, L.B[k]);
    } else if (satz === "P") {
      for (let s = L.P.start; s + L.P.preis < f.length; s += L.P.block) {
        const nr = feld(f, s + L.P.artnr);
        if (!nr) continue;
        const a = hole(nr);
        const p = dnPreis(feld(f, s + L.P.preis), version);
        if (Number.isFinite(p)) a.preis = p; else merke(a, "Preis im P-Satz unlesbar");
        a.preisart = dnPreisart(feld(f, s + L.P.preiskennzeichen));
        const kz = feld(f, s + L.P.rabattkennzeichen), rabRoh = feld(f, s + L.P.rabatt1);
        if (rabRoh) {
          const rab = version < 5 && /^\d+$/.test(rabRoh) ? Number(rabRoh) / 100 : zahlLesen(rabRoh, true); // Datanorm 4: hundertstel Prozent
          if (Number.isFinite(rab) && rab > 0) a.rabatt = rab; else if (!Number.isFinite(rab)) merke(a, "Rabatt unlesbar");
        }
        if (kz && kz !== "1" && rabRoh) merke(a, `Rabattkennzeichen ${kz} (kein Prozent-Rabatt)`);
      }
    }
  });
  const artikel = [...art.values()];
  for (const a of artikel) if (!mitA.has(a.artnr)) merke(a, "nur Preisänderung, Einheit/Preiseinheit nicht in der Datei");
  return { format: "datanorm", version, versionErkannt, ersteller, artikel, geloescht, fehler };
}

// ---------- BMEcat ----------
// BMEcat 1.2 (ARTICLE / SUPPLIER_AID) und 2005 (PRODUCT / SUPPLIER_PID), auch mit Namensraum-Präfix.
// Gelesen wird ohne DOM, damit es im Browser, in Node und (gleiche Regeln) in Python läuft.
// Vorrang: Kundenpreis (net_customer) vor Listenpreis (net_list); Brutto-/Richtpreise nur zur Prüfung.
const PREISARTEN = ["net_customer", "net_customer_exp", "net_list", "gros_list", "nrp"];

const xmlText = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&").trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i")); return m ? xmlText(m[1]) : ""; };

export function bmecatLesen(xml) {
  const text = String(xml).replace(/<(\/?)[A-Za-z_][\w.-]*:/g, "<$1"); // Namensraum-Präfixe weg
  const fehler = [];
  const bloecke = text.match(/<(ARTICLE|PRODUCT)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi) || [];
  if (!/<BMECAT/i.test(text)) fehler.push("Keine BMEcat-Datei (BMECAT-Element fehlt).");
  const artikel = [];
  for (const b of bloecke) {
    const artnr = tag(b, "SUPPLIER_PID") || tag(b, "SUPPLIER_AID");
    if (!artnr) continue;
    const preise = [...b.matchAll(/<(?:ARTICLE_|PRODUCT_)PRICE\s[^>]*price_type="([^"]+)"[^>]*>([\s\S]*?)<\/(?:ARTICLE_|PRODUCT_)PRICE>/gi)].map((m) => {
      const faktor = zahlLesen(tag(m[2], "PRICE_FACTOR"), true), ab = zahlLesen(tag(m[2], "LOWER_BOUND"), true);
      return { typ: m[1].toLowerCase(), betrag: zahlLesen(tag(m[2], "PRICE_AMOUNT"), true) * (Number.isFinite(faktor) ? faktor : 1), menge: zahlLesen(tag(m[2], "PRICE_QUANTITY"), true), ab: Number.isFinite(ab) ? ab : 1, waehrung: tag(m[2], "PRICE_CURRENCY").toUpperCase() };
    }).filter((x) => Number.isFinite(x.betrag));
    const rang = (x) => (PREISARTEN.includes(x.typ) ? PREISARTEN.indexOf(x.typ) : 98);
    preise.sort((x, y) => rang(x) - rang(y) || x.ab - y.ab); // beste Preisart, davon die kleinste Staffel
    const p = preise[0];
    const ean = tag(b, "EAN") || ((b.match(/<INTERNATIONAL_PID[^>]*type="(?:gtin|ean)"[^>]*>([^<]*)</i) || [])[1] || "").trim();
    const a = neuerArtikel({
      artnr, name: tag(b, "DESCRIPTION_SHORT"), einheit: einheitNorm(tag(b, "ORDER_UNIT")),
      preis: p ? p.betrag : NaN, preiseinheit: p && p.menge > 0 ? p.menge : 1,
      ean, hersteller: tag(b, "MANUFACTURER_NAME"), herstellerArtnr: tag(b, "MANUFACTURER_PID") || tag(b, "MANUFACTURER_AID"),
      warengruppe: tag(b, "CATALOG_GROUP_ID"), preisart: p && p.typ.startsWith("net_customer") ? "netto" : "liste",
    });
    if (p && !p.typ.startsWith("net")) merke(a, `Preisart ${p.typ} (Brutto- oder Richtpreis)`);
    if (p && p.waehrung && p.waehrung !== "EUR") merke(a, `Währung ${p.waehrung}`);
    if (p && preise.filter((x) => x.typ === p.typ).length > 1) merke(a, "Staffelpreise, kleinste Staffel genommen");
    artikel.push(a);
  }
  return { format: "bmecat", version: (text.match(/<BMECAT[^>]*version="([^"]+)"/i) || [])[1] || "", ersteller: tag(text, "SUPPLIER_NAME"), artikel, geloescht: [], fehler };
}

// ---------- CSV / Excel ----------
// Synonyme in Vorrang-Reihenfolge: die erste passende Überschrift gewinnt, nicht die linke Spalte.
export const PREIS_SPALTEN = {
  artnr: ["artikelnummer", "artikelnr", "art-nr", "artnr", "art nr", "artikel-nr", "artikel nr", "bestellnummer", "bestellnr", "sachnummer", "materialnummer", "sku", "supplier_pid", "supplier_aid", "nummer"],
  name: ["bezeichnung", "artikelbezeichnung", "kurztext", "beschreibung", "artikel", "text", "name", "produkt", "description_short"],
  preis: ["ihr preis", "kundenpreis", "nettopreis", "einkaufspreis", "ek-preis", "ek", "preis netto", "netto", "netto eur", "nettopreis eur", "preis", "price", "price_amount", "listenpreis", "bruttopreis"],
  einheit: ["mengeneinheit", "einheit", "me", "abrechnungseinheit", "bestelleinheit", "order_unit", "unit"],
  preiseinheit: ["preiseinheit", "pe", "preis je", "preis pro", "preisbasis", "price_quantity"],
  rabatt: ["rabatt", "rabatt %", "rabatt in %", "nachlass"],
  ean: ["ean", "gtin", "ean-code", "barcode"],
  hersteller: ["hersteller", "marke", "manufacturer_name"],
  herstellerArtnr: ["herstellernummer", "hersteller-artikelnummer", "hersteller artnr", "manufacturer_pid"],
  warengruppe: ["warengruppe", "produktgruppe", "kategorie", "gruppe"],
  abMenge: ["ab menge", "staffel", "ab", "mindestmenge", "lower_bound"],
};
const kopfNorm = (s) => String(s || "").toLowerCase().replace(/[.:]/g, "").replace(/[_()]/g, " ").replace(/\s+/g, " ").trim();
// Wortanfang zählt nur für eindeutige Wörter; „Preis…“ (Preisbasis, Preis je) nie als Preisspalte über den Wortanfang.
const NUR_GENAU = new Set(["preis", "ek", "ab", "pe", "me", "text", "name", "artikel", "gruppe", "nummer", "netto", "unit", "price"]);
const istPreisSpalte = (k) => /preis|netto|^ek\b|price|^liste|brutto/.test(k) && !/preis ?(je|pro|basis|einheit)|^pe$|price quantity|waehrung|währung/.test(k);

/** Spalten in Vorrang-Reihenfolge der Synonyme zuordnen: { feld: spaltenIndex }. */
export function preisSpaltenErkennen(kopf) {
  const k = kopf.map(kopfNorm), out = {}, belegt = new Set();
  for (const [feld, namen] of Object.entries(PREIS_SPALTEN)) {
    for (const roh of namen) {
      const n = kopfNorm(roh);
      let i = k.findIndex((x, j) => !belegt.has(j) && x === n);
      if (i < 0 && !NUR_GENAU.has(n) && n.length > 3) i = k.findIndex((x, j) => !belegt.has(j) && x.startsWith(n) && (feld !== "preis" || istPreisSpalte(x)));
      if (i >= 0) { out[feld] = i; belegt.add(i); break; }
    }
  }
  return out;
}

/**
 * Tabellenzeilen (erste Zeile = Überschriften) in Artikel umsetzen.
 * zuordnung = { feld: "Überschrift" } (optional), preisart = "netto" | "liste",
 * dezimalpunkt = true für Excel-Zellen (Zahlen stehen dort mit Punkt).
 */
export function csvPreiseLesen(zeilen, zuordnung = {}, preisart = "netto", dezimalpunkt = false) {
  const [kopf = [], ...rest] = zeilen;
  const spalten = preisSpaltenErkennen(kopf);
  for (const [feld, ueberschrift] of Object.entries(zuordnung || {})) {
    if (ueberschrift === "") { delete spalten[feld]; continue; }
    const i = kopf.findIndex((k) => kopfNorm(k) === kopfNorm(ueberschrift));
    if (i >= 0) { for (const [f2, j] of Object.entries(spalten)) if (j === i && f2 !== feld) delete spalten[f2]; spalten[feld] = i; }
  }
  const fehler = [];
  if (spalten.artnr === undefined) fehler.push("Keine Spalte für die Artikelnummer gefunden.");
  if (spalten.preis === undefined) fehler.push("Keine Spalte für den Preis gefunden.");
  const preisSpalten = kopf.map(kopfNorm).filter(istPreisSpalte);
  const hole = (r, f) => (spalten[f] === undefined ? "" : String(r[spalten[f]] ?? "").trim());
  const listenpreis = preisart === "liste" || (spalten.preis !== undefined && /liste|brutto/.test(kopfNorm(kopf[spalten.preis])));
  const artikel = fehler.length ? [] : rest.map((r) => {
    const peRoh = hole(r, "preiseinheit"), preisRoh = hole(r, "preis"), rabRoh = hole(r, "rabatt");
    const a = neuerArtikel({
      artnr: hole(r, "artnr"), name: hole(r, "name"), einheit: einheitNorm(hole(r, "einheit")),
      preis: zahlLesen(preisRoh, dezimalpunkt), ean: hole(r, "ean"), hersteller: hole(r, "hersteller"), herstellerArtnr: hole(r, "herstellerArtnr"),
      warengruppe: hole(r, "warengruppe"), preisart: listenpreis ? "liste" : "netto",
    });
    if (peRoh) {
      const m = peRoh.match(/^\s*(\d+(?:[.,]\d+)?)\s*[A-Za-zäöüÄÖÜ²³.]*\s*$/);
      const pe = m ? zahlLesen(m[1], dezimalpunkt) : NaN;
      if (pe > 0) a.preiseinheit = pe; else merke(a, `Preiseinheit „${peRoh}“ unlesbar`);
    }
    if (rabRoh) { const rab = zahlLesen(rabRoh.replace("%", ""), dezimalpunkt); if (Number.isFinite(rab)) a.rabatt = rab; else merke(a, "Rabatt unlesbar"); }
    if (!dezimalpunkt && zahlMehrdeutig(preisRoh)) merke(a, `Zahl „${preisRoh}“ mehrdeutig (Punkt als Tausender oder Komma?)`);
    if (hole(r, "abMenge") && zahlLesen(hole(r, "abMenge"), dezimalpunkt) > 1) merke(a, "Staffelpreis (ab Menge)");
    return a;
  }).filter((a) => a.artnr);
  const namen = {};
  for (const [feld, i] of Object.entries(spalten)) namen[feld] = kopf[i];
  return { format: "csv", version: "", ersteller: "", artikel, geloescht: [], fehler, spalten: namen, kopf, mehrerePreisspalten: preisSpalten.length > 1 };
}

// ---------- JSON (Eingang über die Server-Schnittstelle) ----------
/** { artikel: [ { artnr, preis, … } ] } oder direkt eine Liste. Feldnamen wie im Zwischenformat. */
export function jsonPreiseLesen(text) {
  const leer = (f) => ({ format: "json", version: "", ersteller: "", artikel: [], geloescht: [], fehler: [f] });
  let d;
  try { d = typeof text === "string" ? JSON.parse(text) : text; } catch { return leer("Kein gültiges JSON."); }
  const liste = Array.isArray(d) ? d : d && typeof d === "object" ? d.artikel : null;
  if (!Array.isArray(liste)) return leer("JSON ohne Liste „artikel“.");
  const s = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const artikel = [];
  for (const a of liste) {
    if (!a || typeof a !== "object" || Array.isArray(a)) continue;
    const pe = zahlLesen(a.preiseinheit, true), rab = zahlLesen(a.rabatt, true);
    const x = neuerArtikel({
      artnr: s(a.artnr ?? a.artikelnummer), name: s(a.name ?? a.bezeichnung), einheit: einheitNorm(a.einheit),
      preis: zahlLesen(a.preis, true), preiseinheit: pe > 0 ? pe : 1, rabatt: Number.isFinite(rab) ? rab : 0,
      ean: s(a.ean), hersteller: s(a.hersteller), herstellerArtnr: s(a.herstellerArtnr), warengruppe: s(a.warengruppe), rabattgruppe: s(a.rabattgruppe),
      preisart: a.preisart === "liste" ? "liste" : "netto",
    });
    if (a.preiseinheit !== undefined && a.preiseinheit !== null && a.preiseinheit !== "" && !(pe > 0)) merke(x, "Preiseinheit unlesbar");
    if (x.artnr) artikel.push(x);
  }
  const meta = Array.isArray(d) ? {} : d;
  return { format: "json", version: s(meta.version), ersteller: s(meta.lieferant), artikel, geloescht: Array.isArray(meta.geloescht) ? meta.geloescht.map(s) : [], fehler: [] };
}

/** Format am Inhalt erkennen: „bmecat“, „datanorm“, „json“ oder „csv“. */
export function formatErkennen(text, dateiname = "") {
  const t = String(text).replace(/^﻿/, "").trimStart();
  if (/\.xml$/i.test(dateiname) || t.startsWith("<")) return "bmecat";
  if (t.startsWith("{") || t.startsWith("[")) return "json";
  // DATANORM: Vorlaufsatz am Anfang, oder die ersten Zeilen sind fast alle A-/B-/P-Sätze
  const erste = t.split("\n").slice(0, 20).filter((z) => z.trim());
  const dn = erste.filter((z) => /^[ABPTV][;\s]/.test(z) && z.split(";").length >= 4).length;
  if (/^V[ ;]/.test(t) || (erste.length && dn / erste.length >= 0.8)) return "datanorm";
  return "csv";
}

// ---------- Umrechnen auf die Einheit des Materials ----------
/**
 * Nettopreis je Einheit des Materials. Rabatt gilt nur für Listenpreise: quelle.rabattgruppen { gruppe: % }
 * vor Artikel-Rabatt vor quelle.rabatt. Umrechnung: gleiche Einheit; Platte = Stück; Platte/Stück → m² über
 * das Plattenformat; sonst material.umrechnung (Material-Einheiten je Liefereinheit, z. B. 50 lfm je Rolle),
 * aber nur wenn die Liefereinheit (material.liefereinheit) mit der Einheit in der Datei übereinstimmt.
 * Ergebnis { preis, hinweis } oder { grund } wenn sich der Preis nicht sicher umrechnen lässt.
 */
export function nettoJeEinheit(a, material, quelle = {}) {
  if (!Number.isFinite(a.preis) || a.preis < 0) return { grund: "kein Preis" };
  let rabatt = 0;
  if (a.preisart === "liste") {
    const rg = quelle.rabattgruppen || {};
    rabatt = a.rabattgruppe && rg[a.rabattgruppe] !== undefined ? Number(rg[a.rabattgruppe]) : a.rabatt || Number(quelle.rabatt) || 0;
    if (!(rabatt > 0)) return { grund: "Listenpreis ohne hinterlegten Rabatt" };
  }
  const netto = (a.preis * (1 - rabatt / 100)) / (a.preiseinheit || 1);
  const me = material.einheit, um = Number(material.umrechnung) || 0, le = material.liefereinheit || "";
  const fl = (Number(material.formatL) * Number(material.formatB)) / 1e6;
  const ae = a.einheit;
  const rabHinweis = rabatt ? `abzüglich ${rabatt} %` : "";
  if (!ae) {
    if (um > 0 || (me === "m²" && fl > 0)) return { grund: "Einheit fehlt in der Datei" };
    return { preis: r4(netto), hinweis: rabHinweis };
  }
  if (um > 0 && ae !== me) {
    if (!le) return { grund: `Liefereinheit beim Material eintragen (Datei: ${ae})` };
    if (le !== ae) return { grund: `Einheit ${ae} statt ${le}` };
    return { preis: r4(netto / um), hinweis: `1 ${ae} = ${um} ${me}` };
  }
  if (ae === me || (ae === "Platte" && me === "Stk")) return { preis: r4(netto), hinweis: rabHinweis };
  if ((ae === "Platte" || ae === "Stk") && me === "m²" && fl > 0) return { preis: r4(netto / fl), hinweis: `Platte ${material.formatL} × ${material.formatB} mm` };
  return { grund: `Einheit ${ae} passt nicht zu ${me}` };
}

// ---------- Abgleich mit den Materialien ----------
const nrNorm = (s) => String(s ?? "").trim().toUpperCase().replace(/\s+/g, "");

/**
 * Preisliste mit den Materialien eines Lieferanten abgleichen. Zuordnung nur über die Artikelnummer
 * (material.artnr beim Lieferanten) oder die EAN, nie über den Namen.
 * Ergebnis: { zeilen: [ { materialId, name, artnr, alt, neu, prozent, status, grund } ], ohneMaterial: [Artikel], fehlend: [Material] }
 * status: "gleich" | "geaendert" (darf automatisch übernommen werden) | "pruefen" (nur durch einen Menschen) | "geloescht"
 */
export function preisabgleich(db, lieferantId, liste, quelle = {}, schwelleProzent = 15) {
  const mats = db.materialien.filter((m) => m.lieferant === lieferantId && (m.artnr || m.ean));
  const nachNr = new Map(), nachEan = new Map(), doppelt = new Set();
  const gleichwertig = (x, y) => x.preis === y.preis && x.einheit === y.einheit && x.preiseinheit === y.preiseinheit && x.preisart === y.preisart;
  for (const a of liste.artikel) {
    const k = nrNorm(a.artnr);
    if (nachNr.has(k) && !gleichwertig(nachNr.get(k), a)) doppelt.add(k);
    if (!nachNr.has(k)) nachNr.set(k, a);
    if (a.ean && !nachEan.has(nrNorm(a.ean))) nachEan.set(nrNorm(a.ean), a);
  }
  const geloescht = new Set((liste.geloescht || []).map(nrNorm));
  const zeilen = [], fehlend = [], benutzt = new Set();
  for (const m of mats) {
    const a = (m.artnr && nachNr.get(nrNorm(m.artnr))) || (m.ean && nachEan.get(nrNorm(m.ean)));
    const alt = Number(m.preis) || 0;
    const zeile = (x) => zeilen.push({ materialId: m.id, name: m.name, artnr: a?.artnr || m.artnr, alt, neu: null, prozent: 0, status: "pruefen", grund: "", ...x });
    if (!a) {
      if (m.artnr && geloescht.has(nrNorm(m.artnr))) zeile({ status: "geloescht", grund: "beim Lieferanten ausgelistet" });
      else fehlend.push(m);
      continue;
    }
    benutzt.add(a);
    const u = nettoJeEinheit(a, m, quelle);
    if (u.preis === undefined) { zeile({ grund: u.grund }); continue; }
    const neu = r4(u.preis);
    const prozent = alt > 0 ? r2(((neu - alt) / alt) * 100) : 0;
    if (Math.abs(neu - alt) < 0.00005) { zeile({ neu, status: "gleich", grund: u.hinweis }); continue; }
    let grund = "";
    if (doppelt.has(nrNorm(a.artnr))) grund = "mehrfach in der Datei mit verschiedenen Preisen";
    else if (a.pruefen) grund = a.pruefen;
    else if (neu <= 0) grund = "Preis 0";
    else if (alt <= 0) grund = "Erstpreis, bisher kein Preis";
    else if (Math.abs(prozent) > schwelleProzent) grund = `Preissprung über ${schwelleProzent} %`;
    zeile({ neu, prozent, status: grund ? "pruefen" : "geaendert", grund: grund || u.hinweis });
  }
  const ohneMaterial = liste.artikel.filter((a) => !benutzt.has(a));
  return { zeilen, ohneMaterial, fehlend, artikelAnzahl: liste.artikel.length };
}

/**
 * Preise übernehmen: für jede gewählte Zeile material.preis setzen, Preisstand und Quelle merken und den
 * alten Preis in den Verlauf schreiben (höchstens verlaufMax Einträge, 0 = kein Verlauf). Gibt die übernommenen Zeilen zurück.
 */
export function preiseUebernehmen(db, zeilen, { datum, quelle = "", verlaufMax = 12 } = {}) {
  const fertig = [];
  for (const z of zeilen) {
    if (z.neu === null || z.neu === undefined) continue;
    const m = db.materialien.find((x) => x.id === z.materialId);
    if (!m) continue;
    preisSetzen(m, z.neu, { datum, quelle, verlaufMax });
    if (z.artnr && !m.artnr) m.artnr = z.artnr;
    fertig.push(z);
  }
  return fertig;
}
/** Einen Preis setzen und den alten in den Verlauf schreiben (auch für Änderungen von Hand). */
export function preisSetzen(m, neu, { datum, quelle = "", verlaufMax = 12, alt }) {
  const vorher = alt !== undefined ? Number(alt) || 0 : Number(m.preis) || 0;
  const verlauf = Array.isArray(m.preisVerlauf) ? m.preisVerlauf : [];
  if (Math.abs(vorher - neu) >= 0.00005) verlauf.push({ datum: m.preisStand || "", preis: vorher, quelle: m.preisQuelle || "" });
  m.preisVerlauf = verlaufMax > 0 ? verlauf.slice(-verlaufMax) : [];
  m.preis = neu;
  m.preisStand = datum;
  m.preisQuelle = quelle;
}

/** Aus einem Katalogartikel ein neues Material machen (Art und Verschnitt wählt der Mensch). */
export function materialAusArtikel(a, lieferantId, art, neueId, quelle = {}) {
  const einheit = a.einheit === "Platte" || !a.einheit ? "Stk" : a.einheit;
  const m = { id: neueId(), name: [a.name || a.artnr, a.hersteller && !String(a.name).includes(a.hersteller) ? `(${a.hersteller})` : ""].filter(Boolean).join(" "), art: art || "Sonstiges", einheit, preis: 0, verschnitt: 0, lieferant: lieferantId, artnr: a.artnr, ean: a.ean || "", formatL: 0, formatB: 0, bestand: 0, mindest: 0, lager: false };
  const u = nettoJeEinheit(a, m, quelle);
  m.preis = u.preis ?? 0;
  return m;
}

/** Ist eine Preisquelle wieder dran? rhythmusTage 0 = nur von Hand. heute/letzterAbruf als JJJJ-MM-TT. */
export function preisquelleFaellig(q, heute) {
  const tage = Number(q?.rhythmusTage) || 0;
  if (!q || q.aktiv === false || tage <= 0) return false;
  if (!q.letzterAbruf) return true;
  const diff = (new Date(heute + "T12:00:00") - new Date(String(q.letzterAbruf).slice(0, 10) + "T12:00:00")) / 864e5;
  return diff >= tage;
}

/**
 * Kennung dafür, wie eine Datei gelesen wurde (Format, Version, Spalten). Weicht sie von der zuletzt
 * bestätigten ab (quelle.geprueft), muss ein Mensch den Import einmal bestätigen; der Server übernimmt dann nichts automatisch.
 */
export function quelleSignatur(liste) {
  if (liste.format === "datanorm") return `datanorm${liste.version}${liste.versionErkannt ? "" : "?"}`;
  if (liste.format === "csv") return "csv:" + ["artnr", "preis", "einheit", "preiseinheit", "rabatt"].map((f) => liste.spalten?.[f] || "").join("|");
  return liste.format;
}

/** Suche im eingelesenen Katalog (für „Als Material anlegen“): alle Wörter müssen vorkommen. */
export function katalogSuchen(artikel, begriff, max = 30) {
  const woerter = String(begriff || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!woerter.length) return artikel.slice(0, max);
  const out = [];
  for (const a of artikel) {
    const t = `${a.artnr} ${a.name} ${a.hersteller} ${a.herstellerArtnr} ${a.ean}`.toLowerCase();
    if (woerter.every((w) => t.includes(w))) { out.push(a); if (out.length >= max) break; }
  }
  return out;
}

/** Protokolleintrag für db.preisabrufe (klein halten: nur übernommene Zeilen, gekürzt). */
export function abrufProtokoll({ id, quelle, lieferantId, datum, person, datei, abgleich, uebernommen, max = 50 }) {
  const z = abgleich.zeilen;
  return {
    id, quelleId: quelle?.id || "", lieferantId, datum, person: person || "", datei: datei || "",
    artikel: abgleich.artikelAnzahl, zugeordnet: z.length, geaendert: uebernommen.length,
    gleich: z.filter((x) => x.status === "gleich").length,
    offen: z.filter((x) => x.status === "pruefen" && !uebernommen.includes(x)).length,
    ohneMaterial: abgleich.ohneMaterial.length,
    aenderungen: uebernommen.slice(0, max).map((x) => ({ materialId: x.materialId, name: x.name, alt: x.alt, neu: x.neu, prozent: x.prozent })),
  };
}

/** Eine eingelesene Datei/Antwort in Artikel umsetzen. zeilen nur für Excel; format "auto" erkennt am Inhalt. */
export function preislisteLesen({ text = "", zeilen = null, dateiname = "", format = "auto", quelle = {}, excel = false }) {
  const f = format && format !== "auto" ? format : zeilen ? "csv" : formatErkennen(text, dateiname);
  if (f === "datanorm") return datanormLesen(text, quelle.layout || DATANORM_LAYOUT, Number(quelle.datanormVersion) || 0);
  if (f === "bmecat") return bmecatLesen(text);
  if (f === "json") return jsonPreiseLesen(text);
  return csvPreiseLesen(zeilen || csvLesen(text), quelle.zuordnung || {}, quelle.preisart || "netto", excel);
}

/** Rabattgruppen als Text „BE=30; SP1=25“ lesen bzw. schreiben (Eingabefeld in den Einstellungen). */
export function rabattgruppenLesen(text) {
  const out = {};
  for (const teil of String(text || "").split(/[;\n]/)) {
    const m = teil.match(/^\s*([^=:\s]+)\s*[=:]\s*([\d.,]+)\s*%?\s*$/);
    if (m && Number.isFinite(zahlLesen(m[2], true))) out[m[1]] = zahlLesen(m[2], true);
  }
  return out;
}
export const rabattgruppenText = (rg) => Object.entries(rg || {}).map(([k, v]) => `${k}=${v}`).join("; ");
