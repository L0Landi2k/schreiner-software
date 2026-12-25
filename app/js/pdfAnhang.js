// Datei in ein fertiges PDF einbetten (hier: die E-Rechnung „factur-x.xml“ in die Sichtkopie aus pdf.js).
// Reine Funktion auf Bytes, ohne Bibliothek: Das PDF wird nicht umgeschrieben, sondern um einen Nachtrag ergänzt
// („incremental update“, ISO 32000-1 Abschnitt 7.5.6): eingebettete Datei, Dateibeschreibung, XMP-Metadaten und ein
// neuer Katalog mit /Names › /EmbeddedFiles und /AF (zugehörige Datei, Beziehung „Alternative“ wie bei Factur-X).
//
// GRENZE: Das Ergebnis ist KEIN geprüftes PDF/A-3. jsPDF schreibt kein Ausgabeprofil (OutputIntent) und die Datei
// ist mit keinem PDF/A-Prüfer (veraPDF) validiert; darum steht in den Metadaten auch keine PDF/A-Kennung.
// Programme, die Factur-X/ZUGFeRD lesen, finden die XML über den Dateinamen; als rechtlich maßgebliche E-Rechnung
// verschickt die App ohne Server zusätzlich die XML als eigene Datei. Echtes PDF/A-3 erzeugt der Server
// (api/v1/erechnung/pdf mit der Bibliothek factur-x).

const lat = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return s; };
const ascii = (t) => { const b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i) & 0xff; return b; };
const utf8 = (t) => new TextEncoder().encode(t);
const pdfText = (t) => "(" + String(t).replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1") + ")";
const xml = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pdfDatum = (d) => `D:${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}${String(d.getUTCHours()).padStart(2, "0")}${String(d.getUTCMinutes()).padStart(2, "0")}${String(d.getUTCSeconds()).padStart(2, "0")}Z`;

function xmp({ titel, ersteller, dateiname, stufe, zeit }) {
  const iso = zeit.toISOString().replace(/\.\d+Z$/, "Z");
  return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xml(titel)}</rdf:li></rdf:Alt></dc:title>
<xmp:CreatorTool>${xml(ersteller)}</xmp:CreatorTool><xmp:CreateDate>${iso}</xmp:CreateDate><xmp:ModifyDate>${iso}</xmp:ModifyDate>
<pdf:Producer>${xml(ersteller)}</pdf:Producer>
<fx:DocumentType>INVOICE</fx:DocumentType><fx:DocumentFileName>${xml(dateiname)}</fx:DocumentFileName><fx:Version>1.0</fx:Version><fx:ConformanceLevel>${xml(stufe)}</fx:ConformanceLevel>
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

/** Liest Katalog und Kennzahlen aus dem Ende des PDFs. Wirft bei einem Aufbau, den diese Funktion nicht kennt. */
function lage(t) {
  const sx = t.lastIndexOf("startxref");
  const start = sx >= 0 ? /startxref\s+(\d+)/.exec(t.slice(sx)) : null;
  const tr = t.lastIndexOf("trailer");
  if (!start || tr < 0) throw new Error("PDF ohne klassische Querverweistabelle");
  const trailer = t.slice(tr, sx);
  const groesse = /\/Size\s+(\d+)/.exec(trailer), wurzel = /\/Root\s+(\d+)\s+(\d+)\s+R/.exec(trailer);
  if (!groesse || !wurzel) throw new Error("PDF-Trailer nicht lesbar");
  const info = /\/Info\s+(\d+\s+\d+\s+R)/.exec(trailer), kennung = /\/ID\s*(\[[^\]]*\])/.exec(trailer);
  const re = new RegExp(`(?:^|[\\r\\n])${wurzel[1]}\\s+${wurzel[2]}\\s+obj\\b`, "g");
  let m, pos = -1;
  while ((m = re.exec(t))) pos = m.index + (m[0].length - m[0].trimStart().length);
  const ende = pos >= 0 ? t.indexOf("endobj", pos) : -1;
  if (ende < 0) throw new Error("PDF-Katalog nicht gefunden");
  const objekt = t.slice(pos, ende), auf = objekt.indexOf("<<"), zu = objekt.lastIndexOf(">>");
  if (auf < 0 || zu < auf) throw new Error("PDF-Katalog nicht lesbar");
  return { start: Number(start[1]), groesse: Number(groesse[1]), wurzelNr: Number(wurzel[1]), wurzelGen: Number(wurzel[2]), info: info?.[1] || "", kennung: kennung?.[1] || "", katalog: objekt.slice(auf + 2, zu) };
}

/**
 * Hängt eine Datei an ein PDF an. datei: { name, bytes (Uint8Array) | text, mime, beschreibung, beziehung }.
 * opt: { titel, ersteller, stufe (Factur-X-Stufe für die Metadaten, z. B. "EN 16931"), zeit }.
 * Liefert die neuen PDF-Bytes (Uint8Array).
 */
export function pdfMitAnhang(pdf, datei, opt = {}) {
  const alt = pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf);
  const t = lat(alt), l = lage(t);
  if (/\/EmbeddedFiles\b/.test(l.katalog)) throw new Error("Das PDF enthält schon eine eingebettete Datei");
  const zeit = opt.zeit instanceof Date ? opt.zeit : new Date();
  const inhalt = datei.bytes instanceof Uint8Array ? datei.bytes : utf8(String(datei.text ?? ""));
  const name = String(datei.name || "factur-x.xml");
  const mime = String(datei.mime || "text/xml").replace(/\//g, "#2F");
  const nDatei = l.groesse, nSpez = l.groesse + 1, nMeta = l.groesse + 2;
  const meta = utf8(xmp({ titel: opt.titel || name, ersteller: opt.ersteller || "Schreiner-Plattform", dateiname: name, stufe: opt.stufe || "EN 16931", zeit }));
  const katalog = l.katalog.replace(/\/Metadata\s+\d+\s+\d+\s+R/, "").replace(/\s+$/, "");

  const teile = [], versatz = new Map();
  let laenge = alt.length;
  const dazu = (x) => { const b = typeof x === "string" ? ascii(x) : x; teile.push(b); laenge += b.length; };
  const objekt = (nr, gen, kopf, strom) => {
    versatz.set(nr, [laenge, gen]);
    dazu(`${nr} ${gen} obj\n${kopf}\n`);
    if (strom) { dazu("stream\n"); dazu(strom); dazu("\nendstream\n"); }
    dazu("endobj\n");
  };
  if (alt[alt.length - 1] !== 0x0a) dazu("\n");
  objekt(nDatei, 0, `<< /Type /EmbeddedFile /Subtype /${mime} /Params << /ModDate (${pdfDatum(zeit)}) /Size ${inhalt.length} >> /Length ${inhalt.length} >>`, inhalt);
  objekt(nSpez, 0, `<< /Type /Filespec /F ${pdfText(name)} /UF ${pdfText(name)} /Desc ${pdfText(datei.beschreibung || "E-Rechnung")} /AFRelationship /${datei.beziehung || "Alternative"} /EF << /F ${nDatei} 0 R /UF ${nDatei} 0 R >> >>`);
  objekt(nMeta, 0, `<< /Type /Metadata /Subtype /XML /Length ${meta.length} >>`, meta);
  objekt(l.wurzelNr, l.wurzelGen, `<<${katalog}\n/Names << /EmbeddedFiles << /Names [${pdfText(name)} ${nSpez} 0 R] >> >>\n/AF [${nSpez} 0 R]\n/Metadata ${nMeta} 0 R\n>>`);

  const xref = laenge;
  const zeile = ([pos, gen]) => `${String(pos).padStart(10, "0")} ${String(gen).padStart(5, "0")} n \n`;
  dazu(`xref\n0 1\n0000000000 65535 f \n${l.wurzelNr} 1\n${zeile(versatz.get(l.wurzelNr))}${nDatei} 3\n${zeile(versatz.get(nDatei))}${zeile(versatz.get(nSpez))}${zeile(versatz.get(nMeta))}`);
  dazu(`trailer\n<< /Size ${l.groesse + 3} /Root ${l.wurzelNr} ${l.wurzelGen} R${l.info ? " /Info " + l.info : ""}${l.kennung ? " /ID " + l.kennung : ""} /Prev ${l.start} >>\nstartxref\n${xref}\n%%EOF\n`);

  const aus = new Uint8Array(laenge);
  aus.set(alt, 0);
  let p = alt.length;
  for (const b of teile) { aus.set(b, p); p += b.length; }
  return aus;
}

/** Eingebettete Datei wieder herauslesen (für Tests und zur Kontrolle): { name, text } oder null. */
export function pdfAnhangLesen(pdf, name = "factur-x.xml") {
  const alt = pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf), t = lat(alt);
  const spez = new RegExp(`/Type /Filespec /F \\(${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)[^]*?/EF << /F (\\d+) 0 R`).exec(t);
  if (!spez) return null;
  const kopf = new RegExp(`(?:^|\\n)${spez[1]} 0 obj\\n<<[^\\n]*?/Length (\\d+) >>\\nstream\\n`).exec(t);
  if (!kopf) return null;
  const von = kopf.index + kopf[0].length;
  return { name, text: new TextDecoder().decode(alt.subarray(von, von + Number(kopf[1]))) };
}
