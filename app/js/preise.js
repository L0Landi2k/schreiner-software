// Preisdaten der Lieferanten: Datanorm 4/5, BMEcat 1.2/2005, CSV/Excel und JSON einlesen,
// mit den Materialien abgleichen (Lieferant + Artikelnummer) und Preise mit Verlauf übernehmen.
// Reine Funktionen ohne Oberfläche (Tests in app/tests/preise.test.mjs). Dieselben Regeln gibt es
// für den Server in apps/preisimport/lesen.py (gleiche Testdateien unter app/tests/daten/).
//
// Einheitliches Zwischenformat je Artikel:
//   { artnr, name, einheit, preis, preiseinheit, rabatt, ean, hersteller, herstellerArtnr, warengruppe, rabattgruppe, preisart }
//   preis = Preis je „preiseinheit“ Stück der Einheit (z. B. 12,50 € je 100 Stk → preis 12.5, preiseinheit 100)
//   preisart = "netto" (Kundenpreis/Einkauf) oder "liste" (Listen-/Bruttopreis, Rabatt wird abgezogen)

import { spaltenErkennen } from "./ablauf.js";
import { csvLesen } from "./tabelle.js";

// ---------- Zahlen und Einheiten ----------

/** Zahl aus Lieferantendateien: „1.234,56“, „1234.56“, „12,5“, „ 7 “. Unlesbar → NaN. */
export function zahlLesen(s) {
  let t = String(s ?? "").trim().replace(/\s|€|EUR/gi, "");
  if (!t) return NaN;
  if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (t.includes(",")) t = t.replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); // 1.234 = Tausender
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
const r4 = (n) => Math.round(n * 10000) / 10000;
const r2 = (n) => Math.round(n * 100) / 100;

const EINHEITEN = [
  ["m²", ["m2", "m²", "qm", "mtk", "quadratmeter"]],
  ["lfm", ["m", "lfm", "lfdm", "mtr", "meter", "lm", "lfd. m", "lfd.m"]],
  ["Stk", ["stk", "st", "stück", "stueck", "c62", "pce", "pc", "pcs", "ea", "h87"]],
  ["Platte", ["platte", "pl", "tafel", "tfl", "bogen"]],
  ["m³", ["m3", "m³", "cbm", "mtq"]],
  ["kg", ["kg", "kgm"]],
  ["l", ["l", "ltr", "liter"]],
  ["Set", ["set", "satz", "sa", "garn", "garnitur"]],
  ["Paar", ["paar", "pr", "pa"]],
  ["Pak", ["pak", "pk", "pck", "paket", "karton", "ktn", "vpe", "rolle", "ro", "rol"]],
];
/** Einheit vereinheitlichen (Datanorm-, BMEcat- und Shop-Schreibweisen). Unbekanntes bleibt wie es ist. */
export function einheitNorm(e) {
  const t = String(e ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!t) return "";
  for (const [norm, namen] of EINHEITEN) if (namen.includes(t)) return norm;
  return String(e).trim();
}

// ---------- Datanorm ----------
// Datanorm 4: Felder durch „;“ getrennt, Preise ohne Komma in Cent, Preiseinheit als Kennziffer
// (0 = je 1, 1 = je 10, 2 = je 100, 3 = je 1000). Datanorm 5: Preis mit Komma, Preiseinheit als Zahl.
// Die Feldpositionen sind als LAYOUT hinterlegt und können je Preisquelle überschrieben werden
// (quelle.layout), falls ein Lieferant abweicht. Satzarten: V = Vorlauf, A = Artikel, B = Artikel Teil 2
// (Datanorm 4: EAN, Hersteller), P = Preisänderung (bis zu 3 Artikel je Zeile), alle anderen werden übersprungen.

export const DATANORM_LAYOUT = {
  A: { verarbeitung: 1, artnr: 2, kurztext1: 4, kurztext2: 5, preiskennzeichen: 6, preiseinheit: 7, einheit: 8, preis: 9, rabattgruppe: 10, warengruppe: 11 },
  B: { verarbeitung: 1, artnr: 2, ean: 9, hersteller: 12, herstellerArtnr: 13 },
  P: { start: 2, block: 7, artnr: 0, preiskennzeichen: 1, preis: 2, rabatt1: 4 },
};

function dnPreis(roh, version) {
  const t = String(roh ?? "").trim();
  if (!t) return NaN;
  if (version >= 5 || /[.,]/.test(t)) return zahlLesen(t);
  return Number(t) / 100; // Datanorm 4: Cent ohne Trennzeichen
}
function dnPreiseinheit(roh, version) {
  const n = Number(String(roh ?? "").trim() || 0);
  if (version < 5 && n >= 0 && n <= 3) return 10 ** n;
  return n > 0 ? n : 1;
}
// Preiskennzeichen: 1 = Listen-/Bruttopreis (Rabatt abziehen), 2 = Nettopreis (Einkauf). Leer = netto.
const dnPreisart = (k) => (String(k ?? "").trim() === "1" ? "liste" : "netto");

/** Datanorm-Datei (Text, schon dekodiert) lesen. Ergebnis: { version, ersteller, artikel, geloescht, fehler } */
export function datanormLesen(text, layout = DATANORM_LAYOUT, versionVorgabe = 0) {
  const L = { A: { ...DATANORM_LAYOUT.A, ...(layout.A || {}) }, B: { ...DATANORM_LAYOUT.B, ...(layout.B || {}) }, P: { ...DATANORM_LAYOUT.P, ...(layout.P || {}) } };
  const zeilen = String(text).replace(/^﻿/, "").split(/\r?\n/);
  let version = 4, ersteller = "";
  const art = new Map(), geloescht = [], fehler = [];
  const hole = (nr) => { if (!art.has(nr)) art.set(nr, { artnr: nr, name: "", einheit: "", preis: NaN, preiseinheit: 1, rabatt: 0, ean: "", hersteller: "", herstellerArtnr: "", warengruppe: "", rabattgruppe: "", preisart: "netto" }); return art.get(nr); };
  zeilen.forEach((z, i) => {
    if (!z.trim()) return;
    if (versionVorgabe) version = versionVorgabe;
    const satz = z[0];
    if (satz === "V") {
      // Vorlauf: Datanorm 4 mit festen Spalten, Datanorm 5 mit Semikolon; Version steht als „04“ / „050“ / „5.0“ darin
      const f = z.split(";");
      if (f.length > 3) { const v = f.find((x) => /^0?5\d?$|^5\.\d$/.test(x.trim())); if (v) version = 5; ersteller = (f[2] || "").trim(); }
      else ersteller = z.slice(1).replace(/\s+/g, " ").trim().slice(0, 80); // Datanorm 4: feste Spalten ohne Semikolon
      return;
    }
    const f = z.split(";");
    if (satz === "A") {
      const nr = (f[L.A.artnr] || "").trim();
      if (!nr) return fehler.push(`Zeile ${i + 1}: A-Satz ohne Artikelnummer`);
      if ((f[L.A.verarbeitung] || "").trim().toUpperCase() === "L") { geloescht.push(nr); return; }
      const a = hole(nr);
      a.name = [f[L.A.kurztext1], f[L.A.kurztext2]].map((x) => (x || "").trim()).filter(Boolean).join(" ");
      a.preis = dnPreis(f[L.A.preis], version);
      a.preiseinheit = dnPreiseinheit(f[L.A.preiseinheit], version);
      a.einheit = einheitNorm(f[L.A.einheit]);
      a.preisart = dnPreisart(f[L.A.preiskennzeichen]);
      a.rabattgruppe = (f[L.A.rabattgruppe] || "").trim();
      a.warengruppe = (f[L.A.warengruppe] || "").trim();
    } else if (satz === "B") {
      const nr = (f[L.B.artnr] || "").trim();
      if (!nr) return;
      if ((f[L.B.verarbeitung] || "").trim().toUpperCase() === "L") { geloescht.push(nr); return; }
      const a = hole(nr);
      for (const k of ["ean", "hersteller", "herstellerArtnr"]) if ((f[L.B[k]] || "").trim()) a[k] = f[L.B[k]].trim();
    } else if (satz === "P") {
      for (let s = L.P.start; s + L.P.preis < f.length; s += L.P.block) {
        const nr = (f[s + L.P.artnr] || "").trim();
        if (!nr) continue;
        const a = hole(nr);
        const p = dnPreis(f[s + L.P.preis], version);
        if (Number.isFinite(p)) a.preis = p;
        a.preisart = dnPreisart(f[s + L.P.preiskennzeichen]);
        const rab = Number(String(f[s + L.P.rabatt1] || "").trim());
        if (rab > 0) a.rabatt = version < 5 ? rab / 100 : rab; // Datanorm 4: Rabatt in hundertstel Prozent
      }
    }
  });
  return { format: "datanorm", version, ersteller, artikel: [...art.values()], geloescht, fehler };
}

// ---------- BMEcat ----------
// BMEcat 1.2 (ARTICLE / SUPPLIER_AID) und 2005 (PRODUCT / SUPPLIER_PID). Gelesen wird ohne DOM,
// damit es im Browser, in Node und (gleiche Regeln) in Python läuft.
const PREISARTEN = ["net_customer", "net_customer_exp", "net_list", "nrp", "gros_list"]; // Vorrang von links

const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i")); return m ? xmlText(m[1]) : ""; };
const xmlText = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&").trim();

export function bmecatLesen(xml) {
  const text = String(xml);
  const fehler = [];
  const bloecke = text.match(/<(ARTICLE|PRODUCT)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi) || [];
  if (!bloecke.length && !/<BMECAT/i.test(text)) fehler.push("Keine BMEcat-Datei (BMECAT-Element fehlt).");
  const artikel = [];
  for (const b of bloecke) {
    const artnr = tag(b, "SUPPLIER_PID") || tag(b, "SUPPLIER_AID");
    if (!artnr) continue;
    const preise = [...b.matchAll(/<(?:ARTICLE_|PRODUCT_)PRICE\s[^>]*price_type="([^"]+)"[^>]*>([\s\S]*?)<\/(?:ARTICLE_|PRODUCT_)PRICE>/gi)].map((m) => ({ typ: m[1].toLowerCase(), betrag: zahlLesen(tag(m[2], "PRICE_AMOUNT")), menge: zahlLesen(tag(m[2], "PRICE_QUANTITY")) }));
    preise.sort((x, y) => (PREISARTEN.indexOf(x.typ) + 99) % 99 - (PREISARTEN.indexOf(y.typ) + 99) % 99);
    const p = preise.find((x) => Number.isFinite(x.betrag));
    const ean = tag(b, "EAN") || ((b.match(/<INTERNATIONAL_PID[^>]*type="(?:gtin|ean)"[^>]*>([^<]*)</i) || [])[1] || "").trim();
    artikel.push({
      artnr, name: tag(b, "DESCRIPTION_SHORT"), einheit: einheitNorm(tag(b, "ORDER_UNIT")),
      preis: p ? p.betrag : NaN, preiseinheit: p && p.menge > 0 ? p.menge : 1, rabatt: 0,
      ean, hersteller: tag(b, "MANUFACTURER_NAME"), herstellerArtnr: tag(b, "MANUFACTURER_PID") || tag(b, "MANUFACTURER_AID"),
      warengruppe: tag(b, "CATALOG_GROUP_ID") || "", rabattgruppe: "", preisart: !p || p.typ.startsWith("net") ? "netto" : "liste",
    });
  }
  return { format: "bmecat", version: (text.match(/<BMECAT[^>]*version="([^"]+)"/i) || [])[1] || "", ersteller: tag(text, "SUPPLIER_NAME"), artikel, geloescht: [], fehler };
}

// ---------- CSV / Excel ----------
// Spalten werden an üblichen Überschriften erkannt; eine gespeicherte Zuordnung (Überschrift je Feld)
// hat Vorrang. So reicht beim ersten Mal ein Blick, danach läuft der Import ohne Nachfrage.
export const PREIS_SPALTEN = {
  artnr: ["artikelnummer", "artikelnr", "art-nr", "artnr", "art nr", "artikel-nr", "artikel nr", "bestellnummer", "bestellnr", "sachnummer", "materialnummer", "nummer", "sku", "supplier_pid", "supplier_aid"],
  name: ["bezeichnung", "artikelbezeichnung", "artikel", "beschreibung", "kurztext", "text", "name", "produkt", "description_short"],
  preis: ["ihr preis", "nettopreis", "netto", "einkaufspreis", "ek", "ek-preis", "kundenpreis", "preis netto", "preis", "price", "price_amount", "listenpreis", "bruttopreis"],
  einheit: ["einheit", "mengeneinheit", "me", "abrechnungseinheit", "bestelleinheit", "order_unit", "unit"],
  preiseinheit: ["preiseinheit", "pe", "preis je", "price_quantity", "preis pro"],
  rabatt: ["rabatt", "rabatt %", "rabatt in %", "nachlass"],
  ean: ["ean", "gtin", "ean-code", "barcode"],
  hersteller: ["hersteller", "marke", "manufacturer_name"],
  herstellerArtnr: ["herstellernummer", "hersteller-artikelnummer", "hersteller artnr", "manufacturer_pid"],
  warengruppe: ["warengruppe", "produktgruppe", "gruppe", "kategorie"],
};
const kopfNorm = (s) => String(s || "").toLowerCase().replace(/[.:_]/g, "").replace(/\s+/g, " ").trim();

/**
 * Tabellenzeilen (erste Zeile = Überschriften) in Artikel umsetzen.
 * zuordnung = { feld: "Überschrift" } aus einem früheren Import (optional), preisart = "netto" | "liste".
 */
export function csvPreiseLesen(zeilen, zuordnung = {}, preisart = "netto") {
  const [kopf = [], ...rest] = zeilen;
  const spalten = spaltenErkennen(kopf, PREIS_SPALTEN);
  for (const [feld, ueberschrift] of Object.entries(zuordnung || {})) {
    if (ueberschrift === "") { delete spalten[feld]; continue; }
    const i = kopf.findIndex((k) => kopfNorm(k) === kopfNorm(ueberschrift));
    if (i >= 0) spalten[feld] = i;
  }
  const fehler = [];
  if (spalten.artnr === undefined) fehler.push("Keine Spalte für die Artikelnummer gefunden.");
  if (spalten.preis === undefined) fehler.push("Keine Spalte für den Preis gefunden.");
  const hole = (r, f) => (spalten[f] === undefined ? "" : String(r[spalten[f]] ?? "").trim());
  const listenpreis = preisart === "liste" || (spalten.preis !== undefined && /liste|brutto/.test(kopfNorm(kopf[spalten.preis])));
  const artikel = fehler.length ? [] : rest.map((r) => {
    const pe = zahlLesen(hole(r, "preiseinheit"));
    return {
      artnr: hole(r, "artnr"), name: hole(r, "name"), einheit: einheitNorm(hole(r, "einheit")),
      preis: zahlLesen(hole(r, "preis")), preiseinheit: pe > 0 ? pe : 1, rabatt: zahlLesen(hole(r, "rabatt")) || 0,
      ean: hole(r, "ean"), hersteller: hole(r, "hersteller"), herstellerArtnr: hole(r, "herstellerArtnr"),
      warengruppe: hole(r, "warengruppe"), rabattgruppe: "", preisart: listenpreis ? "liste" : "netto",
    };
  }).filter((a) => a.artnr);
  const namen = {};
  for (const [feld, i] of Object.entries(spalten)) namen[feld] = kopf[i];
  return { format: "csv", version: "", ersteller: "", artikel, geloescht: [], fehler, spalten: namen, kopf };
}

// ---------- JSON (Eingang über die Server-Schnittstelle) ----------
/** { artikel: [ { artnr, preis, … } ] } oder direkt eine Liste. Feldnamen wie im Zwischenformat. */
export function jsonPreiseLesen(text) {
  let d;
  try { d = typeof text === "string" ? JSON.parse(text) : text; } catch { return { format: "json", artikel: [], geloescht: [], fehler: ["Kein gültiges JSON."] }; }
  const liste = Array.isArray(d) ? d : d?.artikel || [];
  const artikel = liste.map((a) => ({
    artnr: String(a.artnr ?? a.artikelnummer ?? "").trim(), name: String(a.name ?? a.bezeichnung ?? "").trim(), einheit: einheitNorm(a.einheit),
    preis: zahlLesen(a.preis), preiseinheit: zahlLesen(a.preiseinheit) > 0 ? zahlLesen(a.preiseinheit) : 1, rabatt: zahlLesen(a.rabatt) || 0,
    ean: String(a.ean ?? ""), hersteller: String(a.hersteller ?? ""), herstellerArtnr: String(a.herstellerArtnr ?? ""),
    warengruppe: String(a.warengruppe ?? ""), rabattgruppe: String(a.rabattgruppe ?? ""), preisart: a.preisart === "liste" ? "liste" : "netto",
  })).filter((a) => a.artnr);
  return { format: "json", version: String(d?.version ?? ""), ersteller: String(d?.lieferant ?? ""), artikel, geloescht: (d?.geloescht || []).map(String), fehler: [] };
}

/** Format am Inhalt erkennen: „bmecat“, „datanorm“, „json“ oder „csv“. */
export function formatErkennen(text, dateiname = "") {
  const t = String(text).replace(/^﻿/, "").trimStart();
  if (/\.(xml)$/i.test(dateiname) || t.startsWith("<")) return "bmecat";
  if (t.startsWith("{") || t.startsWith("[")) return "json";
  if (/^datpreis|^datanorm|\.(\d{3})$/i.test(dateiname) || /^V[ ;]/.test(t) || /^[ABP];[NALX]?;/m.test(t.slice(0, 2000))) return "datanorm";
  return "csv";
}

// ---------- Umrechnen auf die Einheit des Materials ----------
/**
 * Nettopreis je Einheit des Materials. quelle.rabatt (%) gilt für Listenpreise, quelle.rabattgruppen
 * { gruppe: % } hat Vorrang (Datanorm-Rabattgruppen). Umrechnung: gleiche Einheit; Platte/Stück → m²
 * über das Plattenformat; sonst material.umrechnung (Material-Einheiten je Lieferanten-Einheit, z. B. 50 lfm je Rolle).
 * Ergebnis { preis } oder { grund } wenn sich der Preis nicht sicher umrechnen lässt.
 */
export function nettoJeEinheit(a, material, quelle = {}) {
  if (!Number.isFinite(a.preis) || a.preis < 0) return { grund: "kein Preis" };
  let rabatt = a.rabatt || 0;
  if (a.preisart === "liste") {
    const rg = quelle.rabattgruppen || {};
    rabatt = a.rabattgruppe && rg[a.rabattgruppe] !== undefined ? Number(rg[a.rabattgruppe]) : rabatt || Number(quelle.rabatt) || 0;
  }
  const netto = (a.preis * (1 - rabatt / 100)) / (a.preiseinheit || 1);
  const ae = a.einheit || material.einheit, me = material.einheit;
  const fl = (Number(material.formatL) * Number(material.formatB)) / 1e6;
  if (ae === me) return { preis: r4(netto) };
  if (Number(material.umrechnung) > 0) return { preis: r4(netto / Number(material.umrechnung)), hinweis: `umgerechnet 1 ${ae} = ${material.umrechnung} ${me}` };
  if ((ae === "Platte" || ae === "Stk") && me === "m²" && fl > 0) return { preis: r4(netto / fl), hinweis: `Platte ${material.formatL} × ${material.formatB} mm` };
  if (ae === "Stk" && ["Set", "Paar"].includes(me)) return { preis: r4(netto), hinweis: `${ae} als ${me}` };
  return { grund: `Einheit ${ae} passt nicht zu ${me}` };
}

// ---------- Abgleich mit den Materialien ----------
const nrNorm = (s) => String(s ?? "").trim().toUpperCase().replace(/\s+/g, "");

/**
 * Preisliste mit den Materialien eines Lieferanten abgleichen. Zuordnung nur über die Artikelnummer
 * (material.artnr beim Lieferanten) oder die EAN, nie über den Namen.
 * Ergebnis: { zeilen: [ { materialId, name, artnr, alt, neu, prozent, status, grund } ], ohneMaterial: [Artikel], fehlend: [Material] }
 * status: "gleich" | "geaendert" (wird übernommen) | "pruefen" (Sprung über Schwelle oder Einheit unklar) | "geloescht"
 */
export function preisabgleich(db, lieferantId, liste, quelle = {}, schwelleProzent = 15) {
  const mats = db.materialien.filter((m) => m.lieferant === lieferantId && (m.artnr || m.ean));
  const nachNr = new Map(), nachEan = new Map();
  for (const a of liste.artikel) { nachNr.set(nrNorm(a.artnr), a); if (a.ean) nachEan.set(nrNorm(a.ean), a); }
  const geloescht = new Set((liste.geloescht || []).map(nrNorm));
  const zeilen = [], fehlend = [], benutzt = new Set();
  for (const m of mats) {
    const a = (m.artnr && nachNr.get(nrNorm(m.artnr))) || (m.ean && nachEan.get(nrNorm(m.ean)));
    const alt = Number(m.preis) || 0;
    if (!a) {
      if (m.artnr && geloescht.has(nrNorm(m.artnr))) zeilen.push({ materialId: m.id, name: m.name, artnr: m.artnr, alt, neu: null, prozent: 0, status: "geloescht", grund: "beim Lieferanten ausgelistet" });
      else fehlend.push(m);
      continue;
    }
    benutzt.add(a);
    const u = nettoJeEinheit(a, m, quelle);
    if (u.preis === undefined) { zeilen.push({ materialId: m.id, name: m.name, artnr: a.artnr, alt, neu: null, prozent: 0, status: "pruefen", grund: u.grund }); continue; }
    const neu = r4(u.preis);
    const prozent = alt > 0 ? r2(((neu - alt) / alt) * 100) : 0;
    let status = Math.abs(neu - alt) < 0.005 ? "gleich" : "geaendert", grund = u.hinweis || "";
    if (status === "geaendert" && alt > 0 && Math.abs(prozent) > schwelleProzent) { status = "pruefen"; grund = `Preissprung über ${schwelleProzent} %`; }
    if (status === "geaendert" && neu === 0) { status = "pruefen"; grund = "Preis 0"; }
    zeilen.push({ materialId: m.id, name: m.name, artnr: a.artnr, alt, neu, prozent, status, grund });
  }
  const ohneMaterial = liste.artikel.filter((a) => !benutzt.has(a));
  return { zeilen, ohneMaterial, fehlend, artikelAnzahl: liste.artikel.length };
}

/**
 * Preise übernehmen: für jede gewählte Zeile material.preis setzen, Preisstand und Quelle merken und den
 * alten Preis in den Verlauf schreiben (höchstens verlaufMax Einträge). Gibt die übernommenen Zeilen zurück.
 */
export function preiseUebernehmen(db, zeilen, { datum, quelle = "", verlaufMax = 12 } = {}) {
  const fertig = [];
  for (const z of zeilen) {
    if (z.neu === null || z.neu === undefined) continue;
    const m = db.materialien.find((x) => x.id === z.materialId);
    if (!m) continue;
    const verlauf = Array.isArray(m.preisVerlauf) ? m.preisVerlauf : [];
    if (Math.abs((Number(m.preis) || 0) - z.neu) >= 0.005) verlauf.push({ datum: m.preisStand || "", preis: Number(m.preis) || 0, quelle: m.preisQuelle || "" });
    m.preisVerlauf = verlauf.slice(-Math.max(0, verlaufMax));
    m.preis = z.neu;
    m.preisStand = datum;
    m.preisQuelle = quelle;
    if (z.artnr && !m.artnr) m.artnr = z.artnr;
    fertig.push(z);
  }
  return fertig;
}

/** Aus einem Katalogartikel ein neues Material machen (Art und Verschnitt wählt der Mensch). */
export function materialAusArtikel(a, lieferantId, art, neueId, quelle = {}) {
  const einheit = a.einheit === "Platte" ? "Stk" : a.einheit || "Stk";
  const m = { id: neueId(), name: [a.name, a.hersteller && !String(a.name).includes(a.hersteller) ? `(${a.hersteller})` : ""].filter(Boolean).join(" "), art: art || "Sonstiges", einheit, preis: 0, verschnitt: 0, lieferant: lieferantId, artnr: a.artnr, ean: a.ean || "", formatL: 0, formatB: 0, bestand: 0, mindest: 0, lager: false };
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

/** Protokolleintrag für db.preisabrufe (klein halten: nur geänderte Zeilen, gekürzt). */
export function abrufProtokoll({ id, quelle, lieferantId, datum, person, datei, abgleich, uebernommen, max = 200 }) {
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

/** Eine eingelesene Datei/Antwort in Artikel umsetzen, egal welches Format. zeilen nur für CSV/Excel nötig. */
export function preislisteLesen({ text = "", zeilen = null, dateiname = "", format = "auto", quelle = {} }) {
  const f = format && format !== "auto" ? format : zeilen ? "csv" : formatErkennen(text, dateiname);
  if (f === "datanorm") return datanormLesen(text, quelle.layout || DATANORM_LAYOUT, Number(quelle.datanormVersion) || 0);
  if (f === "bmecat") return bmecatLesen(text);
  if (f === "json") return jsonPreiseLesen(text);
  return csvPreiseLesen(zeilen || csvLesen(text), quelle.zuordnung || {}, quelle.preisart || "netto");
}
