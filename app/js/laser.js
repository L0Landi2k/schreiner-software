// Laser-Entfernungsmesser über Bluetooth (Web Bluetooth): Gerätekennungen und Decoder als reine Funktionen.
// Tests: app/tests/laser.test.mjs. Oberfläche und Verbindung: app/js/aufmass.js.
//
// Die Hersteller veröffentlichen ihre Protokolle nicht. Grundlage sind offen dokumentierte Nachbauten:
// - Bosch GLM/PLR „C“-Reihe: Rahmen C0 55 <Länge> <Nutzdaten> <CRC-8>, CRC-8 mit Polynom 0xA6, Startwert 0xAA,
//   über alle Bytes davor. „Autosync“ einschalten mit C0 55 02 01 00 1A, danach kommt jede Messung am Gerät als
//   C0 55 10 …, Wert als Float32 (Little Endian) in Metern ab Byte 7. Nutzdaten-Typ 0x0006 = Entfernung,
//   0x0021 = Neigung (Grad). Messung auslösen: C0 40 00 EE.
//   Quellen: github.com/vyhyb/bmeasurelog (docs/protocols/bosch-advanced-distance-50c.md, Beispielrahmen),
//   gist.github.com/ketan/054e9f4173aa53a04218fc545241f634 (GLM 50 CG), gist gmcmicken (GLM 50/100 C),
//   github.com/thankids-sudo/laserplan, Delphi-PRAXiS-Forum (ältere Geräte mit Dienst 00005301-…).
// - Leica DISTO (D1, D2, D110, D510, X3, X4 …): Dienst 3ab10100-…, Messwert auf 3ab10101-… als Float32 (LE) in Metern.
//   Quellen: B4X-Forum „BLE2 = Leica Disto and Bosch laser rangefinder“, github.com/egilchri/FlyingBlind.
// Gegen ein echtes Gerät ist das hier noch nicht geprüft; der Diagnose-Modus zeigt die rohen Daten zum Abgleich.

const uuid = (s) => s.toLowerCase();
const kurz = (n) => `0000${n.toString(16).padStart(4, "0")}-0000-1000-8000-00805f9b34fb`;

export const DIENSTE = {
  boschFde8: kurz(0xfde8), // Robert Bosch GmbH (z. B. AdvancedDistance 50C)
  boschNeu: uuid("02a6c0d0-0451-4000-b000-fb3210111989"), // GLM 50-27 CG, GLM 100-25 C u. a.
  boschMt: uuid("00005301-0000-0041-5253-534f46540000"), // ältere GLM 50 C / 100 C
  leica: uuid("3ab10100-f831-4395-b29d-570977d5bf94"),
};
export const LEICA_DISTANZ = uuid("3ab10101-f831-4395-b29d-570977d5bf94");

/** Was beim Koppeln angeboten wird: Dienste und übliche Namensanfänge. */
export const FILTER = [
  ...Object.values(DIENSTE).map((s) => ({ services: [s] })),
  ...["GLM", "PLR", "Bosch", "BOSCH", "AD ", "DISTO", "Disto", "Leica", "D1", "D2", "D110", "D510", "X3", "X4"].map((namePrefix) => ({ namePrefix })),
];

/** Hersteller anhand der gefundenen Dienste. */
export function geraetArt(dienste) {
  const d = (dienste || []).map(uuid);
  if (d.includes(DIENSTE.leica)) return "leica";
  if (d.includes(DIENSTE.boschNeu) || d.includes(DIENSTE.boschFde8) || d.includes(DIENSTE.boschMt)) return "bosch";
  return "";
}

/** CRC-8 der Bosch-Rahmen (Polynom 0xA6, Startwert 0xAA, ohne Spiegelung, ohne Schluss-XOR). */
export function crc8(bytes) {
  let c = 0xaa;
  for (const b of bytes) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0xa6) & 0xff : (c << 1) & 0xff;
  }
  return c;
}

/** Bosch-Rahmen mit Prüfsumme. */
export function boschRahmen(...bytes) { return Uint8Array.from([...bytes, crc8(bytes)]); }
export const BOSCH_AUTOSYNC = boschRahmen(0xc0, 0x55, 0x02, 0x01, 0x00); // C0 55 02 01 00 1A
export const BOSCH_MESSEN = boschRahmen(0xc0, 0x40, 0x00); // C0 40 00 EE

const float32 = (b, i) => new DataView(Uint8Array.from(b.slice(i, i + 4)).buffer).getFloat32(0, true);

/** Bytes als Hex-Text „C0 55 10 …“. */
export function hex(bytes) { return [...(bytes || [])].map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" "); }
/** Hex-Text zu Bytes (Leerzeichen/Doppelpunkte egal). */
export function bytesAus(text) { return Uint8Array.from((String(text).replace(/[^0-9a-f]/gi, "").match(/../g) || []).map((x) => parseInt(x, 16))); }

/**
 * Eingehende Bosch-Bytes in ganze Rahmen zerlegen (Benachrichtigungen können geteilt oder zusammengefasst kommen).
 * Ergebnis { rahmen: [Uint8Array], rest: Uint8Array }. Ungültige Bytes vor einem C0 werden verworfen.
 */
export function boschZerlegen(puffer, neu) {
  let b = Uint8Array.from([...(puffer || []), ...(neu || [])]);
  const rahmen = [];
  for (;;) {
    const s = b.indexOf(0xc0);
    if (s < 0) return { rahmen, rest: new Uint8Array() };
    if (s > 0) b = b.slice(s);
    if (b.length < 3) return { rahmen, rest: b };
    // Antworten auf Befehle haben eine andere Kopfform (C0 <Status> <Länge>); Messungen C0 55 <Länge>
    const len = b[2];
    if (b.length < len + 4) {
      if (len > 64) { b = b.slice(1); continue; } // offensichtlich kein Rahmen
      return { rahmen, rest: b.length > 256 ? b.slice(-68) : b };
    }
    const r = b.slice(0, len + 4);
    if (crc8(r.slice(0, -1)) === r.at(-1)) { rahmen.push(r); b = b.slice(len + 4); }
    else b = b.slice(1); // kein gültiger Rahmen an dieser Stelle, beim nächsten C0 weitersuchen
  }
}

/**
 * Einen Bosch-Rahmen lesen. Ergebnis:
 * { art: "entfernung", meter, typ, zaehler } | { art: "neigung", grad } | { art: "sonst", typ } | null (kein Messrahmen).
 */
export function boschLesen(r) {
  if (!r || r.length < 12 || r[0] !== 0xc0 || r[1] !== 0x55 || r[2] < 8) return null;
  if (crc8(r.slice(0, -1)) !== r.at(-1)) return null;
  const typ = r[3] | (r[4] << 8), zaehler = r[5] | (r[6] << 8), wert = float32(r, 7);
  if (!Number.isFinite(wert)) return { art: "sonst", typ };
  if ((typ & 0xff) === 0x21) return { art: "neigung", grad: wert, typ, zaehler };
  // 0x0006 = Entfernung (50C/50 CG); ältere GLM 100 C senden andere Typen (z. B. 0x080A) mit dem Wert an derselben Stelle
  if (wert > 0 && wert < 500) return { art: "entfernung", meter: wert, typ, zaehler, sicher: typ === 0x0006 };
  return { art: "sonst", typ };
}

/** Leica-Messwert (4 Bytes Float32 LE in Metern auf 3ab10101-…). */
export function leicaLesen(bytes) {
  if (!bytes || bytes.length < 4) return null;
  const m = float32(bytes, 0);
  return Number.isFinite(m) && m > 0 && m < 500 ? { art: "entfernung", meter: m, sicher: true } : null;
}

/** Meter → ganze Millimeter. */
export const millimeter = (m) => Math.round(Number(m) * 1000);

/** Kann dieser Browser Bluetooth? Ergebnis mit Hinweis für die Oberfläche. */
export function bluetoothStand(nav = globalThis.navigator, sicher = globalThis.isSecureContext) {
  const ua = String(nav?.userAgent || "");
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav?.maxTouchPoints > 1);
  if (nav?.bluetooth && sicher !== false) return { geht: true, hinweis: "" };
  if (ios) return { geht: false, ios: true, hinweis: "Safari auf iPhone und iPad kann kein Bluetooth im Browser. Öffne die Plattform im kostenlosen Browser „Bluefy“ (App Store), dann klappt der Laser." };
  if (sicher === false) return { geht: false, hinweis: "Bluetooth geht nur über eine sichere Verbindung (https)." };
  if (/Firefox/.test(ua)) return { geht: false, hinweis: "Firefox kann kein Bluetooth im Browser. Bitte Chrome oder Edge verwenden." };
  return { geht: false, hinweis: "Dieser Browser kann kein Bluetooth. Bitte Chrome oder Edge verwenden (Android, Windows, Mac)." };
}
