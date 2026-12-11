// Test-Hilfe: kleine ZIP-Dateien bauen (auch kaputte, verschlüsselt markierte und ZIP-Bomben).
import { deflateRawSync } from "node:zlib";
import { crc32 } from "../../js/zip.js";

/** Kleines ZIP bauen. eintraege: [{ name, daten (String|Uint8Array), packen, verschluesselt, groesseLuege, crcFalsch, utf8 }] */
export function zipBauen(eintraege) {
  const teile = [], zentral = [];
  let ofs = 0;
  for (const e of eintraege) {
    const roh = typeof e.daten === "string" ? new TextEncoder().encode(e.daten) : e.daten;
    const daten = e.packen ? new Uint8Array(deflateRawSync(roh)) : roh;
    const name = e.utf8 === false ? Uint8Array.from(e.name, (c) => c.charCodeAt(0)) : new TextEncoder().encode(e.name);
    const flags = (e.verschluesselt ? 1 : 0) | (e.utf8 === false ? 0 : 0x800);
    const crc = e.crcFalsch ? 12345 : crc32(roh);
    const groesse = e.groesseLuege ?? roh.length;
    const lokal = new DataView(new ArrayBuffer(30));
    lokal.setUint32(0, 0x04034b50, true); lokal.setUint16(4, 20, true); lokal.setUint16(6, flags, true); lokal.setUint16(8, e.packen ? 8 : 0, true);
    lokal.setUint32(14, crc, true); lokal.setUint32(18, daten.length, true); lokal.setUint32(22, groesse, true); lokal.setUint16(26, name.length, true);
    teile.push(new Uint8Array(lokal.buffer), name, daten);
    const z = new DataView(new ArrayBuffer(46));
    z.setUint32(0, 0x02014b50, true); z.setUint16(4, 20, true); z.setUint16(6, 20, true); z.setUint16(8, flags, true); z.setUint16(10, e.packen ? 8 : 0, true);
    z.setUint32(16, crc, true); z.setUint32(20, daten.length, true); z.setUint32(24, groesse, true); z.setUint16(28, name.length, true); z.setUint32(42, ofs, true);
    zentral.push(new Uint8Array(z.buffer), name);
    ofs += 30 + name.length + daten.length;
  }
  const cdGroesse = zentral.reduce((a, t) => a + t.length, 0);
  const ende = new DataView(new ArrayBuffer(22));
  ende.setUint32(0, 0x06054b50, true); ende.setUint16(8, eintraege.length, true); ende.setUint16(10, eintraege.length, true); ende.setUint32(12, cdGroesse, true); ende.setUint32(16, ofs, true);
  const alle = [...teile, ...zentral, new Uint8Array(ende.buffer)];
  const out = new Uint8Array(alle.reduce((a, t) => a + t.length, 0));
  let o = 0;
  for (const t of alle) { out.set(t, o); o += t.length; }
  return out;
}
