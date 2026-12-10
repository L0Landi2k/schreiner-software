// Tabellen lesen: Excel (.xlsx) ohne Zusatzbibliothek und CSV (Semikolon oder Komma).
// Excel-Dateien sind ZIP-Archive mit XML; entpackt wird mit der eingebauten DecompressionStream.
// Reine Funktionen (Tests in app/tests/ablauf.test.mjs).

/** CSV-Text in Zeilen und Felder zerlegen; Trenner wird aus der ersten Zeile erkannt. */
export function csvLesen(text) {
  text = String(text).replace(/^﻿/, "");
  const erste = text.split("\n")[0];
  const trenner = (erste.match(/;/g) || []).length >= (erste.match(/,/g) || []).length ? ";" : ",";
  const zeilen = [];
  let zeile = [], feld = "", inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuote) { if (c === '"') { if (text[i + 1] === '"') { feld += '"'; i++; } else inQuote = false; } else feld += c; }
    else if (c === '"' && feld === "") inQuote = true; // nur am Feldanfang: 1/2" (Zoll) bleibt Text
    else if (c === trenner) { zeile.push(feld); feld = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; zeile.push(feld); feld = ""; if (zeile.some((f) => f !== "")) zeilen.push(zeile); zeile = []; }
    else feld += c;
  }
  zeile.push(feld);
  if (zeile.some((f) => f !== "")) zeilen.push(zeile);
  return zeilen;
}

/** Einträge eines ZIP-Archivs lesen (nur „stored“ und „deflate“). Gibt Map name → Uint8Array. */
async function zipLesen(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let ende = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) if (dv.getUint32(i, true) === 0x06054b50) { ende = i; break; }
  if (ende < 0) throw new Error("Keine Excel-Datei (ZIP-Verzeichnis fehlt).");
  const anzahl = dv.getUint16(ende + 10, true);
  let p = dv.getUint32(ende + 16, true);
  const dateien = new Map();
  for (let n = 0; n < anzahl; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const methode = dv.getUint16(p + 10, true), groesse = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), kommLen = dv.getUint16(p + 32, true);
    const lokal = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const start = lokal + 30 + dv.getUint16(lokal + 26, true) + dv.getUint16(lokal + 28, true);
    const roh = bytes.subarray(start, start + groesse);
    dateien.set(name, { methode, roh });
    p += 46 + nameLen + extraLen + kommLen;
  }
  return {
    async text(name) {
      const d = dateien.get(name);
      if (!d) return null;
      if (d.methode === 0) return new TextDecoder().decode(d.roh);
      const strom = new Blob([d.roh]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(strom).text();
    },
    namen: () => [...dateien.keys()],
  };
}

const xmlText = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");
const spalteNr = (ref) => { let n = 0; for (const c of ref.replace(/\d+/g, "")) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; };

/** Erstes Tabellenblatt einer .xlsx-Datei als Zeilen mit Texten. */
export async function xlsxLesen(bytes) {
  const zip = await zipLesen(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const geteilt = [];
  const sst = await zip.text("xl/sharedStrings.xml");
  if (sst) for (const si of sst.match(/<si>[\s\S]*?<\/si>/g) || []) geteilt.push(xmlText((si.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, "")).join("")));
  const blattName = zip.namen().filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0];
  const blatt = blattName ? await zip.text(blattName) : null;
  if (!blatt) throw new Error("Kein Tabellenblatt gefunden.");
  const zeilen = [];
  for (const row of blatt.match(/<row[\s\S]*?<\/row>/g) || []) {
    const zeile = [];
    for (const c of row.match(/<c [^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []) {
      const ref = (c.match(/ r="([A-Z]+\d+)"/) || [])[1];
      const typ = (c.match(/ t="(\w+)"/) || [])[1];
      const v = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      const inl = (c.match(/<is>[\s\S]*?<\/is>/) || [])[0];
      let wert = "";
      if (typ === "s" && v !== undefined) wert = geteilt[+v] ?? "";
      else if (typ === "inlineStr" && inl) wert = xmlText(inl.replace(/<[^>]+>/g, ""));
      else if (v !== undefined) wert = xmlText(v);
      const i = ref ? spalteNr(ref) : zeile.length;
      while (zeile.length < i) zeile.push("");
      zeile[i] = wert;
    }
    if (zeile.some((f) => String(f).trim() !== "")) zeilen.push(zeile);
  }
  return zeilen;
}

/** Datei (File) als Tabelle lesen, egal ob .xlsx oder .csv. */
export async function tabelleLesen(datei) {
  const bytes = new Uint8Array(await datei.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return xlsxLesen(bytes);
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.includes("�")) text = new TextDecoder("windows-1252").decode(bytes); // ältere Excel-CSV
  return csvLesen(text);
}
