// ZIP-Archive lesen (Zentralverzeichnis, „stored“ und „deflate“ über DecompressionStream). Läuft im Browser und in
// Node 22. Schutz gegen ZIP-Bomben: Grenzen für Anzahl, Größe je Eintrag, Gesamtgröße und Packungsverhältnis.
// Verschlüsselte Einträge werden erkannt und als solche gemeldet (nicht entpackt).

const STANDARD = { maxEintraege: 200, maxGesamt: 100 * 1024 * 1024, maxEintrag: 50 * 1024 * 1024, maxVerhaeltnis: 1000 };
// CP437 (alte ZIP-Dateinamen ohne UTF-8-Kennzeichen), Zeichen 128..255
const CP437 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";
const cp437 = (b) => { let s = ""; for (const x of b) s += x < 128 ? String.fromCharCode(x) : CP437[x - 128]; return s; };

let CRC_TAB = null;
export function crc32(bytes) {
  if (!CRC_TAB) { CRC_TAB = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC_TAB[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TAB[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Deflate-Daten entpacken, höchstens `max` Bytes (sonst Fehler „zu groß“). */
export async function entpacken(daten, max) {
  if (typeof DecompressionStream === "undefined") throw new Error("Entpacken wird von diesem Browser nicht unterstützt");
  const strom = new Blob([daten]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const leser = strom.getReader();
  const teile = [];
  let n = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    n += value.length;
    if (n > max) { try { await leser.cancel(); } catch { /* egal */ } throw Object.assign(new Error("Entpackt zu groß"), { zuGross: true }); }
    teile.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const t of teile) { out.set(t, o); o += t.length; }
  return out;
}

export const istZip = (b) => b && b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && ((b[2] === 3 && b[3] === 4) || (b[2] === 5 && b[3] === 6) || (b[2] === 7 && b[3] === 8));

/**
 * ZIP lesen. Ergebnis: { eintraege: [{ name, bytes, groesse, verschluesselt?, fehler? }], fehler: [] }.
 * Ein Eintrag mit `fehler` oder `verschluesselt` hat keine Bytes (null). Verzeichnisse werden ausgelassen.
 */
export async function zipLesen(bytes, opt = {}) {
  const o = { ...STANDARD, ...opt };
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const fehler = [], eintraege = [];
  // Ende des Zentralverzeichnisses suchen (höchstens 64 KB Kommentar)
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return { eintraege, fehler: ["Kein gültiges ZIP (Verzeichnis fehlt)"] };
  let anzahl = dv.getUint16(eocd + 10, true), cdGroesse = dv.getUint32(eocd + 12, true), cdStart = dv.getUint32(eocd + 16, true);
  if (anzahl === 0xffff || cdStart === 0xffffffff) return { eintraege, fehler: ["ZIP64-Archive werden nicht unterstützt"] };
  if (cdStart + cdGroesse > b.length) return { eintraege, fehler: ["ZIP beschädigt (Verzeichnis außerhalb der Datei)"] };
  if (anzahl > o.maxEintraege) { fehler.push(`ZIP enthält ${anzahl} Einträge, gelesen werden höchstens ${o.maxEintraege}`); anzahl = o.maxEintraege; }
  let p = cdStart, gesamt = 0;
  for (let i = 0; i < anzahl; i++) {
    if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) { fehler.push("ZIP-Verzeichnis beschädigt"); break; }
    const flags = dv.getUint16(p + 8, true), methode = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true);
    const gepackt = dv.getUint32(p + 20, true), groesse = dv.getUint32(p + 24, true);
    const nLen = dv.getUint16(p + 28, true), xLen = dv.getUint16(p + 30, true), kLen = dv.getUint16(p + 32, true);
    const lokal = dv.getUint32(p + 42, true);
    const nameBytes = b.subarray(p + 46, p + 46 + nLen);
    let name = flags & 0x800 ? new TextDecoder().decode(nameBytes) : cp437(nameBytes);
    // Unicode-Pfad (0x7075) überschreibt den alten Namen
    for (let x = p + 46 + nLen; x + 4 <= p + 46 + nLen + xLen;) {
      const id = dv.getUint16(x, true), len = dv.getUint16(x + 2, true);
      if (id === 0x7075 && len > 5) name = new TextDecoder().decode(b.subarray(x + 9, x + 4 + len));
      x += 4 + len;
    }
    p += 46 + nLen + xLen + kLen;
    if (name.endsWith("/")) continue;
    const e = { name, bytes: null, groesse };
    eintraege.push(e);
    if (flags & 1) { e.verschluesselt = true; e.fehler = "verschlüsselt (Passwort nötig)"; continue; }
    if (groesse > o.maxEintrag) { e.fehler = "zu groß"; e.zuGross = true; continue; }
    if (gesamt + groesse > o.maxGesamt) { e.fehler = "ZIP insgesamt zu groß"; e.zuGross = true; continue; }
    if (gepackt > 0 && groesse / gepackt > o.maxVerhaeltnis && groesse > 1024 * 1024) { e.fehler = "verdächtig stark gepackt (ZIP-Bombe?)"; e.zuGross = true; continue; }
    if (lokal + 30 > b.length || dv.getUint32(lokal, true) !== 0x04034b50) { e.fehler = "Eintrag beschädigt"; continue; }
    const start = lokal + 30 + dv.getUint16(lokal + 26, true) + dv.getUint16(lokal + 28, true);
    if (start + gepackt > b.length) { e.fehler = "Eintrag abgeschnitten"; continue; }
    const daten = b.subarray(start, start + gepackt);
    try {
      if (methode === 0) e.bytes = daten.slice();
      else if (methode === 8) e.bytes = await entpacken(daten, Math.min(o.maxEintrag, o.maxGesamt - gesamt, groesse + 1024));
      else { e.fehler = `Packverfahren ${methode} nicht unterstützt`; continue; }
    } catch (x) { e.fehler = x.zuGross ? "entpackt größer als angegeben (ZIP-Bombe?)" : "Eintrag nicht entpackbar"; if (x.zuGross) e.zuGross = true; e.bytes = null; continue; }
    if (e.bytes.length !== groesse) { e.fehler = "Größe stimmt nicht"; e.bytes = null; continue; }
    if (crc32(e.bytes) !== crc) { e.fehler = "Prüfsumme falsch (beschädigt)"; e.bytes = null; continue; }
    gesamt += groesse;
  }
  return { eintraege, fehler };
}
