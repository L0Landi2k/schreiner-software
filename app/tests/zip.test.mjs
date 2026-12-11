import test from "node:test";
import assert from "node:assert/strict";
import { zipLesen, istZip } from "../js/zip.js";
import { zipBauen } from "./hilfe/zip.mjs";

test("ZIP: gespeichert und gepackt, Verzeichnisse ausgelassen, UTF-8- und CP437-Namen", async () => {
  const z = zipBauen([
    { name: "Rechnungen/", daten: "" },
    { name: "Rechnungen/RE-1.pdf", daten: "%PDF-1.4 eins" },
    { name: "Lieferschein Größe.txt", daten: "x".repeat(5000), packen: true },
    { name: "M\x84rz.txt", daten: "alt", utf8: false },
  ]);
  assert.ok(istZip(z));
  const r = await zipLesen(z);
  assert.deepEqual(r.fehler, []);
  assert.deepEqual(r.eintraege.map((e) => e.name), ["Rechnungen/RE-1.pdf", "Lieferschein Größe.txt", "März.txt"]);
  assert.equal(new TextDecoder().decode(r.eintraege[0].bytes), "%PDF-1.4 eins");
  assert.equal(r.eintraege[1].bytes.length, 5000);
});

test("ZIP: verschlüsselte Einträge werden erkannt und nicht entpackt", async () => {
  const r = await zipLesen(zipBauen([{ name: "Rechnung.pdf", daten: "geheim", verschluesselt: true }, { name: "frei.txt", daten: "ok" }]));
  assert.equal(r.eintraege[0].verschluesselt, true);
  assert.equal(r.eintraege[0].bytes, null);
  assert.ok(r.eintraege[0].fehler);
  assert.equal(new TextDecoder().decode(r.eintraege[1].bytes), "ok");
});

test("ZIP-Bombe: Größe gelogen, Packungsverhältnis, Anzahl und Gesamtgröße begrenzt", async () => {
  const gross = new Uint8Array(3 * 1024 * 1024); // 3 MB Nullen packen sich auf wenige KB
  let r = await zipLesen(zipBauen([{ name: "bombe.bin", daten: gross, packen: true }]));
  assert.ok(r.eintraege[0].zuGross, "Verhältnis");
  r = await zipLesen(zipBauen([{ name: "luege.bin", daten: gross, packen: true, groesseLuege: 100 }]));
  assert.equal(r.eintraege[0].bytes, null);
  assert.ok(/größer|Größe/.test(r.eintraege[0].fehler));
  r = await zipLesen(zipBauen([{ name: "a.txt", daten: "123456" }, { name: "b.txt", daten: "123456" }]), { maxGesamt: 8 });
  assert.ok(r.eintraege[0].bytes && r.eintraege[1].zuGross);
  r = await zipLesen(zipBauen(Array.from({ length: 5 }, (_, i) => ({ name: i + ".txt", daten: "x" }))), { maxEintraege: 3 });
  assert.equal(r.eintraege.length, 3);
  assert.ok(r.fehler[0].includes("5 Einträge"));
});

test("ZIP: beschädigt (Prüfsumme, abgeschnitten, kein ZIP) – Fehler statt Absturz", async () => {
  let r = await zipLesen(zipBauen([{ name: "a.txt", daten: "abc", crcFalsch: true }]));
  assert.ok(/Prüfsumme/.test(r.eintraege[0].fehler));
  const z = zipBauen([{ name: "a.txt", daten: "abc".repeat(100) }]);
  r = await zipLesen(z.subarray(0, 60));
  assert.ok(r.fehler.length);
  r = await zipLesen(new TextEncoder().encode("kein zip"));
  assert.ok(r.fehler[0].includes("Kein gültiges ZIP"));
});
