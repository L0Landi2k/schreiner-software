import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../js/laser.js";

// Rahmen aus den offenen Protokoll-Beschreibungen (Quellen in laser.js)
const AD50C_8 = "C0 55 10 06 00 08 00 E8 D9 83 40 00 00 00 00 00 00 00 00 76"; // 4,1203 m
const AD50C_9 = "C0 55 10 06 00 09 00 EF A7 7E 40 00 00 00 00 00 00 00 00 78"; // 3,9790 m
const NEIGUNG = "C0 55 10 21 00 18 00 CD CC B3 42 00 00 00 00 00 00 00 00 22"; // 89,9°
const GLM100C = "C0 55 10 0A 08 6A 00 DC D7 C1 3F 4E D1 C1 3F C6 DC C1 3F 3C"; // 1,514 m

test("CRC-8 der Bosch-Rahmen stimmt mit allen Beispielen überein", () => {
  for (const f of [AD50C_8, AD50C_9, NEIGUNG, GLM100C, "C0 55 02 01 00 1A", "C0 40 00 EE"]) {
    const b = L.bytesAus(f);
    assert.equal(L.crc8(b.slice(0, -1)), b.at(-1), f);
  }
  assert.equal(L.hex(L.BOSCH_AUTOSYNC), "C0 55 02 01 00 1A");
  assert.equal(L.hex(L.BOSCH_MESSEN), "C0 40 00 EE");
});

test("Bosch: Entfernung, Neigung und ältere GLM 100 C", () => {
  const a = L.boschLesen(L.bytesAus(AD50C_8));
  assert.equal(a.art, "entfernung"); assert.equal(L.millimeter(a.meter), 4120); assert.equal(a.zaehler, 8); assert.equal(a.sicher, true);
  assert.equal(L.millimeter(L.boschLesen(L.bytesAus(AD50C_9)).meter), 3979);
  const n = L.boschLesen(L.bytesAus(NEIGUNG));
  assert.equal(n.art, "neigung"); assert.ok(Math.abs(n.grad - 89.9) < 0.01);
  const g = L.boschLesen(L.bytesAus(GLM100C));
  assert.equal(g.art, "entfernung"); assert.equal(L.millimeter(g.meter), 1514); assert.equal(g.sicher, false);
});

test("Bosch: falsche Prüfsumme, Statuspakete und kurze Rahmen werden ignoriert", () => {
  const kaputt = L.bytesAus(AD50C_8); kaputt[8] ^= 1;
  assert.equal(L.boschLesen(kaputt), null);
  assert.equal(L.boschLesen(L.bytesAus("01 00 00 00 00 00 00 00 00 00 00 00 00 80 00 00 00")), null);
  assert.equal(L.boschLesen(L.bytesAus("C0 55 02 01 00 1A")), null);
});

test("Bosch: geteilte und zusammengefasste Benachrichtigungen werden zu ganzen Rahmen", () => {
  const a = L.bytesAus(AD50C_8), b = L.bytesAus(AD50C_9);
  let z = L.boschZerlegen(null, a.slice(0, 7));
  assert.equal(z.rahmen.length, 0); assert.equal(z.rest.length, 7);
  z = L.boschZerlegen(z.rest, Uint8Array.from([...a.slice(7), ...b]));
  assert.equal(z.rahmen.length, 2); assert.equal(z.rest.length, 0);
  assert.equal(L.millimeter(L.boschLesen(z.rahmen[1]).meter), 3979);
  // Statuspaket ohne C0 davor und Müll dazwischen
  z = L.boschZerlegen(null, Uint8Array.from([0x00, 0x10, 0x02, 0x00, 0x07, ...a, 0xc0, 0x01]));
  assert.equal(z.rahmen.length, 1); assert.deepEqual([...z.rest], [0xc0, 0x01]);
});

test("Leica: Float32 in Metern", () => {
  assert.equal(L.millimeter(L.leicaLesen(L.bytesAus("33 33 13 40")).meter), 2300);
  assert.equal(L.leicaLesen(L.bytesAus("00 00 00 00")), null);
  assert.equal(L.leicaLesen(L.bytesAus("33 33")), null);
});

test("Geräteart nach Dienst und Bluetooth-Hinweise", () => {
  assert.equal(L.geraetArt(["02A6C0D0-0451-4000-B000-FB3210111989"]), "bosch");
  assert.equal(L.geraetArt(["0000fde8-0000-1000-8000-00805f9b34fb"]), "bosch");
  assert.equal(L.geraetArt([L.DIENSTE.leica]), "leica");
  assert.equal(L.geraetArt(["0000180a-0000-1000-8000-00805f9b34fb"]), "");
  assert.equal(L.bluetoothStand({ bluetooth: {}, userAgent: "Chrome" }, true).geht, true);
  const ios = L.bluetoothStand({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" }, true);
  assert.equal(ios.geht, false); assert.match(ios.hinweis, /Bluefy/);
  assert.match(L.bluetoothStand({ userAgent: "Firefox/130" }, true).hinweis, /Chrome oder Edge/);
});
