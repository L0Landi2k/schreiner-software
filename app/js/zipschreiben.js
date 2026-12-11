// Reiner ZIP-Schreiber ohne Abhängigkeiten: Einträge werden unkomprimiert („stored“) abgelegt,
// mit CRC-32, UTF-8-Namen (Flag Bit 11) und DOS-Zeitstempel. Reicht für Belegpakete (PDF/XML sind
// ohnehin komprimiert) und lässt sich von Windows, macOS, Pythons zipfile und DATEV-Werkzeugen lesen.
// Den ZIP-LESER gibt es getrennt in zip.js.

let TABELLE = null;
function crcTabelle() {
  if (TABELLE) return TABELLE;
  TABELLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    TABELLE[n] = c >>> 0;
  }
  return TABELLE;
}

/** CRC-32 (IEEE 802.3) eines Uint8Array. */
export function crc32(bytes) {
  const t = crcTabelle();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Datum → DOS-Zeit/-Datum (Ortszeit, 2-Sekunden-Raster, ab 1980). */
function dosZeit(zeit) {
  const d = zeit instanceof Date ? zeit : new Date(zeit ?? Date.now());
  const ok = !isNaN(d) && d.getFullYear() >= 1980;
  const x = ok ? d : new Date(1980, 0, 1);
  return {
    zeit: (x.getHours() << 11) | (x.getMinutes() << 5) | (x.getSeconds() >> 1),
    datum: ((x.getFullYear() - 1980) << 9) | ((x.getMonth() + 1) << 5) | x.getDate(),
  };
}

/**
 * ZIP-Datei schreiben.
 * @param {{ name: string, bytes: Uint8Array|string, zeit?: Date|string|number }[]} eintraege
 * @returns {Uint8Array}
 */
export function zipSchreiben(eintraege) {
  const enc = new TextEncoder();
  const namen = new Set();
  const teile = [], zentral = [];
  let versatz = 0;
  for (const e of eintraege) {
    const name = String(e.name || "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!name) throw new Error("ZIP-Eintrag ohne Namen");
    if (namen.has(name)) throw new Error(`ZIP-Eintrag doppelt: ${name}`);
    namen.add(name);
    const daten = typeof e.bytes === "string" ? enc.encode(e.bytes) : e.bytes instanceof Uint8Array ? e.bytes : new Uint8Array(e.bytes || 0);
    if (daten.length >= 0xffffffff || versatz >= 0xffffffff) throw new Error("ZIP zu groß (ZIP64 wird nicht unterstützt)");
    const nb = enc.encode(name);
    const crc = crc32(daten);
    const { zeit, datum } = dosZeit(e.zeit);
    const flag = 0x0800; // Bit 11: Name ist UTF-8

    const lokal = new Uint8Array(30 + nb.length);
    const lv = new DataView(lokal.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // benötigte Version 2.0
    lv.setUint16(6, flag, true);
    lv.setUint16(8, 0, true); // Methode 0 = stored
    lv.setUint16(10, zeit, true);
    lv.setUint16(12, datum, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, daten.length, true);
    lv.setUint32(22, daten.length, true);
    lv.setUint16(26, nb.length, true);
    lv.setUint16(28, 0, true);
    lokal.set(nb, 30);

    const z = new Uint8Array(46 + nb.length);
    const zv = new DataView(z.buffer);
    zv.setUint32(0, 0x02014b50, true);
    zv.setUint16(4, 20, true); // erstellt mit Version 2.0 (MS-DOS-Attribute)
    zv.setUint16(6, 20, true);
    zv.setUint16(8, flag, true);
    zv.setUint16(10, 0, true);
    zv.setUint16(12, zeit, true);
    zv.setUint16(14, datum, true);
    zv.setUint32(16, crc, true);
    zv.setUint32(20, daten.length, true);
    zv.setUint32(24, daten.length, true);
    zv.setUint16(28, nb.length, true);
    zv.setUint16(30, 0, true); // Extra
    zv.setUint16(32, 0, true); // Kommentar
    zv.setUint16(34, 0, true); // Datenträger
    zv.setUint16(36, 0, true); // interne Attribute
    zv.setUint32(38, 0, true); // externe Attribute
    zv.setUint32(42, versatz, true);
    z.set(nb, 46);

    teile.push(lokal, daten);
    zentral.push(z);
    versatz += lokal.length + daten.length;
  }
  if (eintraege.length > 0xffff) throw new Error("Zu viele ZIP-Einträge (ZIP64 wird nicht unterstützt)");
  const groesseZentral = zentral.reduce((s, z) => s + z.length, 0);
  const ende = new Uint8Array(22);
  const ev = new DataView(ende.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, eintraege.length, true);
  ev.setUint16(10, eintraege.length, true);
  ev.setUint32(12, groesseZentral, true);
  ev.setUint32(16, versatz, true);
  ev.setUint16(20, 0, true);

  const gesamt = new Uint8Array(versatz + groesseZentral + ende.length);
  let p = 0;
  for (const t of [...teile, ...zentral, ende]) { gesamt.set(t, p); p += t.length; }
  return gesamt;
}
