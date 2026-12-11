// Test-Hilfe: PDF-Text in Node über das mitgelieferte pdf.js (app/vendor/pdfjs) lesen und kleine PDFs erzeugen.
import { fileURLToPath } from "node:url";
import { zeilenAusTextstuecken } from "../../js/lesen.js";

const VENDOR = new URL("../../vendor/pdfjs/", import.meta.url);
let pdfjs = null;

/** pdf.js laden (Warnungen zu fehlendem Canvas beim Laden unterdrücken; für Text wird kein Canvas gebraucht). */
async function laden() {
  if (pdfjs) return pdfjs;
  const warn = console.warn, log = console.log;
  console.warn = () => {}; console.log = () => {};
  try { pdfjs = await import(new URL("pdf.min.mjs", VENDOR).href); }
  finally { console.warn = warn; console.log = log; }
  pdfjs.GlobalWorkerOptions.workerSrc = fileURLToPath(new URL("pdf.worker.min.mjs", VENDOR));
  return pdfjs;
}

/** Werkzeug für lesen.js: bytes → { text, anlagen: [{ name, bytes }] } */
export async function pdfLesen(bytes) {
  const p = await laden();
  const warn = console.warn, log = console.log;
  console.warn = () => {}; console.log = () => {};
  try {
    const doc = await p.getDocument({ data: bytes, verbosity: 0, isEvalSupported: false, useSystemFonts: false }).promise;
    const seiten = [];
    for (let s = 1; s <= doc.numPages; s++) seiten.push((await (await doc.getPage(s)).getTextContent()).items);
    const an = (await doc.getAttachments()) || {};
    const anlagen = Object.values(an).map((a) => ({ name: a.filename, bytes: a.content }));
    await doc.destroy();
    return { text: zeilenAusTextstuecken(seiten), anlagen };
  } finally { console.warn = warn; console.log = log; }
}

// ---------- kleine PDFs erzeugen ----------
const WIN = { "€": 0x80, "‚": 0x82, "„": 0x84, "…": 0x85, "–": 0x96, "—": 0x97, "“": 0x93, "”": 0x94, "‘": 0x91, "’": 0x92 };
function latin(s) {
  const out = [];
  for (const c of s) { const k = c.charCodeAt(0); out.push(WIN[c] ?? (k < 256 ? k : 0x3f)); }
  return out;
}
const esc = (bytes) => bytes.flatMap((b) => (b === 0x28 || b === 0x29 || b === 0x5c ? [0x5c, b] : [b]));
/**
 * PDF mit Text erzeugen. `zeilen` = erste Seite; Zeile = Text oder Array von Zellen (Zellen stehen mit Abstand
 * nebeneinander). opt.weitereSeiten: [[Zeilen …]], opt.anlagen: [{ name, bytes }] als eingebettete Dateien (ZUGFeRD).
 */
export function pdfErzeugen(zeilen, opt = {}) {
  const seiten = [zeilen, ...(opt.weitereSeiten || [])];
  const objekte = [];
  const neu = (teile) => { objekte.push(teile); return objekte.length; };
  const enc = (s) => [...new TextEncoder().encode(s)];
  const katalog = neu(null), pages = neu(null), font = neu(enc("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"));
  const kids = [];
  for (const seite of seiten) {
    let inhalt = [];
    let y = 800;
    for (const zeile of seite) {
      const zellen = Array.isArray(zeile) ? zeile : [zeile];
      zellen.forEach((z, i) => { if (!z) return; inhalt.push(...enc(`BT /F1 9 Tf ${50 + i * 120} ${y} Td (`), ...esc(latin(z)), ...enc(") Tj ET\n")); });
      y -= 14;
    }
    const strom = neu([...enc(`<< /Length ${inhalt.length} >>\nstream\n`), ...inhalt, ...enc("\nendstream")]);
    kids.push(neu(enc(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 595 842] /Contents ${strom} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`)));
  }
  objekte[pages - 1] = enc(`<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>`);
  let namen = "";
  if (opt.anlagen?.length) {
    const eintraege = opt.anlagen.map((a) => {
      const datei = neu([...enc(`<< /Type /EmbeddedFile /Subtype /text#2Fxml /Length ${a.bytes.length} >>\nstream\n`), ...a.bytes, ...enc("\nendstream")]);
      const spec = neu(enc(`<< /Type /Filespec /F (${a.name}) /UF (${a.name}) /AFRelationship /Alternative /EF << /F ${datei} 0 R /UF ${datei} 0 R >> >>`));
      return `(${a.name}) ${spec} 0 R`;
    });
    namen = ` /Names << /EmbeddedFiles << /Names [${eintraege.join(" ")}] >> >>`;
  }
  objekte[katalog - 1] = enc(`<< /Type /Catalog /Pages ${pages} 0 R${namen} >>`);
  const out = [...enc("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")];
  const xref = [];
  objekte.forEach((o, i) => { xref.push(out.length); out.push(...enc(`${i + 1} 0 obj\n`), ...o, ...enc("\nendobj\n")); });
  const start = out.length;
  out.push(...enc(`xref\n0 ${objekte.length + 1}\n0000000000 65535 f \n${xref.map((x) => String(x).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objekte.length + 1} /Root ${katalog} 0 R >>\nstartxref\n${start}\n%%EOF\n`));
  return Uint8Array.from(out);
}

/** Werkzeuge für lesen.js im Test (ohne KI). */
export const werkzeugeNode = (extra = {}) => ({ pdf: pdfLesen, maxBytes: 25 * 1024 * 1024, ...extra });
