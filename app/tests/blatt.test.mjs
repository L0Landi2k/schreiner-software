import test from "node:test";
import assert from "node:assert/strict";
import * as B from "../js/blatt.js";

const blatt = () => ({ v: 1, elemente: [
  { id: "f", art: "foto", x: 0, y: 0, b: 400, h: 300, foto: "foto:abc" },
  { id: "w1", art: "wand", p: [100, 100, 900, 100], f: "#1b1c1a", d: 4, mm: 4200 },
  { id: "w2", art: "wand", p: [900, 100, 900, 500], f: "#1b1c1a", d: 4, mm: null },
  { id: "m1", art: "mass", p: [50, 200, 350, 200], f: "#c62828", mm: "" },
  { id: "s", art: "strich", p: [500, 300, 520, 310, 540, 330], f: "#1565c0", d: 2 },
  { id: "t", art: "text", x: 600, y: 400, t: "Steckdose\nbei 300", f: "#1b1c1a", g: 20 },
  { id: "n", art: "notiz", x: 1000, y: 600, b: 300, h: 150, s: [[10, 10, 200, 200]], t: "" },
] });

test("alte Skizze wird gelesen, ohne das Aufmaß zu ändern", () => {
  const a = { skizze: { striche: [[120, 480, 120, 120, 880, 120], [5, 5]] } };
  const b = B.blattVon(a);
  assert.equal(b.elemente.length, 2);
  assert.equal(b.elemente[0].art, "strich");
  assert.equal(a.blatt, undefined);
  assert.equal(B.blattLeer(B.blattVon({})), true);
  const neu = { blatt: blatt() };
  assert.equal(B.blattVon(neu), neu.blatt);
});

test("Grenzen, Vorschau und Einpassen", () => {
  const g = B.grenzen(blatt());
  assert.ok(g.x1 <= 0 && g.y1 <= 0 && g.x2 >= 1300 && g.y2 >= 750);
  const [, , w, h] = B.vorschauBox(blatt()).split(" ").map(Number);
  assert.ok(Math.abs(w / h - 5 / 3) < 0.01);
  assert.equal(B.vorschauBox({ elemente: [] }), "0 0 1000 600");
  const a = B.einpassen(blatt(), 800, 600);
  assert.ok(a.z > 0.3 && a.z < 1);
  // Zoom um einen Punkt: der Blattpunkt unter dem Finger bleibt gleich
  const v = { x: 100, y: 50, z: 1 }, z = B.zoomUm(v, 200, 100, 2);
  assert.equal(z.z, 2); assert.equal(v.x + 200 / v.z, z.x + 200 / z.z); assert.equal(v.y + 100 / v.z, z.y + 100 / z.z);
});

test("Antippen trifft das oberste Element, Fotos nur auf Wunsch", () => {
  const b = blatt();
  assert.equal(B.elementBei(b, [500, 104], 10).id, "w1");
  assert.equal(B.elementBei(b, [520, 311], 6).id, "s");
  assert.equal(B.elementBei(b, [200, 202], 8).id, "m1", "Maßlinie liegt über dem Foto");
  assert.equal(B.elementBei(b, [20, 20], 8).id, "f");
  assert.equal(B.elementBei(b, [20, 20], 8, { mitFotos: false }), null);
  assert.equal(B.elementBei(b, [1100, 650], 8).id, "n");
  assert.equal(B.elementBei(b, [610, 395], 8).id, "t");
  assert.equal(B.elementBei(b, [500, 104], 10, { arten: ["mass"] }), null);
});

test("nächste offene Wand oder Maßlinie, Maßliste", () => {
  const b = blatt();
  assert.equal(B.naechstesOffen(b, "w1").id, "w2");
  assert.equal(B.naechstesOffen(b, "w2").id, "m1");
  assert.equal(B.naechstesOffen(b, "m1").id, "w2");
  assert.deepEqual(B.masseListe(b).map((m) => [m.name, m.mm]), [["Wand 1", 4200], ["Wand 2", null], ["Maß 1", null]]);
});

test("Verschieben gibt ein neues Element zurück", () => {
  const w = blatt().elemente[1];
  assert.deepEqual(B.verschoben(w, 10, -5).p, [110, 95, 910, 95]);
  assert.deepEqual(w.p, [100, 100, 900, 100]);
  const t = B.verschoben({ art: "text", x: 1, y: 2 }, 3, 4);
  assert.deepEqual([t.x, t.y], [4, 6]);
});

test("SVG: Fotos zuunterst, Maßschilder, Text maskiert, Ziel markiert", () => {
  const b = blatt();
  b.elemente.push({ id: "x", art: "text", x: 0, y: 0, t: '<script>"', f: "javascript:alert(1)" });
  const s = B.blattSvg(b, { fotoSrc: (r) => "blob:" + r, ziel: "w2", auswahl: "t" });
  assert.ok(s.indexOf("<image") < s.indexOf('data-id="w1"'));
  assert.match(s, /4\.200/);
  assert.match(s, /schild aktiv offen/);
  assert.match(s, /&lt;script&gt;&quot;/);
  assert.ok(!s.includes("javascript:"));
  assert.match(s, /href="blob:foto:abc"/);
  assert.match(s, /auswahl-rahmen/);
  assert.match(s, /<tspan[^>]*>bei 300<\/tspan>/);
  const d = B.blattSvgDatei(b, (r) => "data:image/jpeg;base64,AA");
  assert.match(d.svg, /^<svg xmlns/);
  assert.ok(d.b > 1300);
});

test("Text umbrechen", () => {
  assert.deepEqual(B.umbrechen("Wasser links bei 300 mm Abfluss mittig", 14), ["Wasser links", "bei 300 mm", "Abfluss mittig"]);
  assert.deepEqual(B.umbrechen("a\n\nb", 10), ["a", "", "b"]);
});
