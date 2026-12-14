import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../js/skizze.js";

/** Zittriger Freihand-Strich durch die Eckpunkte (je Kante viele Punkte mit Abweichung). */
function freihand(ecken, zittern = 6, schritte = 20) {
  const out = [];
  let k = 0;
  for (let i = 0; i + 1 < ecken.length; i++) {
    const [a, b] = [ecken[i], ecken[i + 1]];
    for (let s = 0; s < schritte; s++) {
      const t = s / schritte, z = ((k++ * 7919) % 13) / 13 - 0.5;
      out.push(Math.round(a[0] + (b[0] - a[0]) * t + z * zittern), Math.round(a[1] + (b[1] - a[1]) * t - z * zittern));
    }
  }
  out.push(...ecken.at(-1));
  return out;
}
const waagrecht = (l) => l[1] === l[3];
const senkrecht = (l) => l[0] === l[2];

test("Rechteck freihand wird zu vier rechtwinkligen, geschlossenen Wänden", () => {
  const r = S.begradigen(freihand([[100, 100], [806, 108], [800, 452], [96, 446], [104, 112]]));
  assert.equal(r.length, 4);
  for (const l of r) assert.ok(waagrecht(l) || senkrecht(l), "achsparallel: " + l);
  assert.deepEqual(r[0].slice(0, 2), r[3].slice(2), "Raum ist geschlossen");
  for (let i = 1; i < 4; i++) assert.deepEqual(r[i].slice(0, 2), r[i - 1].slice(2), "Ecken hängen zusammen");
});

test("L-förmiger Raum bleibt L-förmig mit sechs Wänden", () => {
  const r = S.begradigen(freihand([[100, 100], [600, 104], [596, 300], [900, 306], [905, 500], [102, 496], [100, 104]]));
  assert.equal(r.length, 6);
  for (const l of r) assert.ok(waagrecht(l) || senkrecht(l));
  assert.deepEqual(r[0].slice(0, 2), r[5].slice(2));
});

test("leicht schräge Linie wird gerade, deutlich schräge bleibt schräg, 45° rastet ein", () => {
  const fast = S.begradigen([100, 300, 400, 320, 700, 340]); // ca. 3,8°
  assert.equal(fast.length, 1); assert.ok(waagrecht(fast[0]));
  const schraeg = S.begradigen([100, 500, 400, 350, 700, 200]); // ca. 26,6°
  assert.equal(schraeg.length, 1); assert.equal(S.linienWinkel({ p: schraeg[0] }), 153);
  const diag = S.begradigen([100, 100, 250, 260, 400, 410]); // ca. 47°
  assert.equal(S.linienWinkel({ p: diag[0] }), 45);
});

test("Dachschräge: Wand, Schräge, Wand – die Schräge bleibt, die Wände werden gerade", () => {
  const r = S.begradigen(freihand([[100, 500], [104, 250], [500, 80], [900, 84]], 4));
  assert.equal(r.length, 3);
  assert.ok(senkrecht(r[0])); assert.ok(waagrecht(r[2]));
  const w = S.linienWinkel({ p: r[1] });
  assert.ok(w > 140 && w < 170, "Schräge bleibt schräg: " + w);
});

test("Tipp ist kein Strich; Anfang rastet an vorhandener Ecke ein", () => {
  assert.equal(S.begradigen([500, 300, 503, 302]), null);
  assert.equal(S.begradigen([500, 300]), null);
  const r = S.begradigen([212, 108, 500, 110, 800, 112], { endpunkte: [[200, 100]] });
  assert.deepEqual(r[0].slice(0, 2), [200, 100]);
  assert.ok(waagrecht(r[0]));
  // Ende rastet ein, Wand bleibt senkrecht
  const e = S.begradigen([500, 100, 505, 300, 508, 488], { endpunkte: [[500, 500]] });
  assert.deepEqual(e.at(-1).slice(2), [500, 500]);
});

test("Maßtext und Winkel", () => {
  assert.equal(S.massText(4200), "4.200");
  assert.equal(S.massText(""), "");
  assert.equal(S.hatMass({ mm: "" }), false);
  assert.equal(S.hatMass({ mm: 12 }), true);
  assert.equal(S.linienWinkel({ p: [0, 0, 100, 0] }), 0);
  assert.equal(S.linienWinkel({ p: [0, 0, 0, 100] }), 90);
});

test("Rechteck, mitten in einer Wand begonnen, ergibt trotzdem vier Wände", () => {
  const r = S.begradigen(freihand([[450, 102], [800, 106], [804, 450], [100, 446], [98, 100], [440, 104]]));
  assert.equal(r.length, 4);
  for (const l of r) assert.ok(waagrecht(l) || senkrecht(l));
  assert.deepEqual(r[0].slice(0, 2), r[3].slice(2));
});

// ---------- nachträglich bearbeiten, Formen ----------
import { formErkennen, ausrichten, punktZiehen, zeichnetNach, kette, kreisDurch, begradigen } from "../js/skizze.js";

const zitter = (i, a) => ((i * 7919) % 13) / 13 * a - a / 2;
function kreisStrich(cx, cy, rx, ry, anteil = 0.97, n = 48) {
  const p = [];
  for (let i = 0; i <= n; i++) { const t = (i / n) * 2 * Math.PI * anteil; p.push(cx + rx * Math.cos(t) + zitter(i, 6), cy + ry * Math.sin(t) + zitter(i + 3, 6)); }
  return p;
}
function eckenStrich(ecken, n = 12) {
  const p = [];
  for (let i = 0; i + 1 < ecken.length; i++) for (let k = 0; k < n; k++) p.push(ecken[i][0] + (ecken[i + 1][0] - ecken[i][0]) * k / n + zitter(k, 6), ecken[i][1] + (ecken[i + 1][1] - ecken[i][1]) * k / n + zitter(k + 1, 6));
  p.push(...ecken.at(-1));
  return p;
}

test("Formen: Kreis, Ellipse und Bogen werden erkannt, Rechteck/Dreieck/Linie nicht", () => {
  const k = formErkennen(kreisStrich(300, 200, 100, 100));
  assert.equal(k.art, "kreis"); assert.equal(k.rx, k.ry); assert.ok(Math.abs(k.rx - 100) < 8);
  const e = formErkennen(kreisStrich(0, 0, 200, 80));
  assert.equal(e.art, "kreis"); assert.ok(e.rx > 180 && e.ry < 95 && e.w === 0, JSON.stringify(e));
  const b = []; for (let i = 0; i <= 30; i++) { const t = Math.PI * i / 30; b.push(100 * Math.cos(t) + zitter(i, 6), -100 * Math.sin(t) + zitter(i + 2, 6)); }
  const bo = formErkennen(b);
  assert.equal(bo.art, "bogen"); assert.equal(bo.p.length, 6);
  const m = kreisDurch([bo.p[0], bo.p[1]], [bo.p[2], bo.p[3]], [bo.p[4], bo.p[5]]);
  assert.ok(Math.abs(m.r - 100) < 10);
  assert.equal(formErkennen(eckenStrich([[0, 0], [200, 0], [200, 200], [0, 200], [0, 4]])), null);
  assert.equal(formErkennen(eckenStrich([[0, 0], [300, 0], [300, 80], [0, 80], [0, 4]])), null);
  assert.equal(formErkennen(eckenStrich([[0, 0], [200, 0], [100, 170], [3, 3]])), null);
  assert.equal(formErkennen(eckenStrich([[0, 0], [300, 10]])), null);
  assert.equal(formErkennen(eckenStrich([[0, 0], [200, 0], [200, 150]])), null);
});

test("Begradigen: Ende rastet an einer Ecke ein, ohne den rechten Winkel zu verlieren", () => {
  // Wand von (0,0) nach rechts, Ende zielt knapp neben die Ecke (400, 10): Wand bleibt waagrecht, wird parallel verschoben
  const r = begradigen([0, 0, 200, 3, 398, 2], { endpunkte: [[400, 12]] });
  assert.equal(r.length, 1);
  assert.equal(r[0][1], r[0][3]);
  assert.deepEqual([r[0][2], r[0][3]], [400, 12]);
  // Anfang hängt schon an einer Ecke: Winkel geht vor, Ende bleibt knapp neben der anderen Ecke
  const r2 = begradigen([0, 0, 200, 3, 398, 2], { endpunkte: [[0, 0], [400, 12]] });
  assert.equal(r2[0][1], r2[0][3]);
  // Zwei Wände: die letzte Ecke rutscht, damit das Ende die vorhandene Ecke trifft und beide Winkel bleiben
  const r3 = begradigen([0, 0, 100, 0, 200, 1, 202, 100, 201, 200], { endpunkte: [[208, 200]] });
  assert.equal(r3.length, 2);
  assert.equal(r3[0][1], r3[0][3]); assert.equal(r3[1][0], r3[1][2]);
  assert.deepEqual([r3[1][2], r3[1][3]], [208, 200]);
});

test("Nachträglich: ausrichten, Endpunkt ziehen, Nachziehen erkennen, Ketten", () => {
  const q = ausrichten([[0, 0], [300, 12], [290, 210], [-8, 200], [0, 0]], true);
  for (let i = 0; i + 1 < q.length; i++) assert.ok(q[i][0] === q[i + 1][0] || q[i][1] === q[i + 1][1], JSON.stringify(q));
  assert.deepEqual(q[0], q.at(-1));
  // Diagonale bleibt mit eigener Fangfunktion
  const d = ausrichten([[0, 0], [100, 104]], false, (g) => Math.round(g / 45) * 45);
  assert.equal(d[1][0], d[1][1]);
  assert.deepEqual(punktZiehen([0, 0], [200, 9]), [200, 0]);
  assert.deepEqual(punktZiehen([0, 0], [200, 9], { winkelToleranz: 0 }), [200, 9]);
  assert.deepEqual(punktZiehen([0, 0], [205, 30], { endpunkte: [[200, 40]] }), [200, 40]);
  assert.ok(zeichnetNach([5, 8, 410, 6], [0, 0, 400, 0], 24));
  assert.ok(!zeichnetNach([0, 0, 0, 300], [0, 0, 400, 0], 24));
  assert.ok(!zeichnetNach([0, 120, 400, 120], [0, 0, 400, 0], 24));
  assert.ok(!zeichnetNach([380, 0, 700, 0], [0, 0, 400, 0], 24));
  assert.ok(!zeichnetNach([200, 2, 350, 1], [0, 0, 600, 0], 36), "kurzer Strich (Fenster) auf langer Wand");
  assert.ok(!zeichnetNach([0, 65, 600, 64], [0, 0, 600, 0], 36), "parallele Linie im Raum");
  assert.ok(zeichnetNach([-20, 20, 640, 14], [0, 0, 600, 0], 36), "Nachziehen etwas länger");
  const w = [
    { id: "a", p: [0, 0, 100, 0] }, { id: "b", p: [100, 0, 100, 100] }, { id: "c", p: [0, 100, 100, 100] }, { id: "d", p: [0, 100, 0, 0] },
    { id: "x", p: [500, 0, 600, 0] },
  ];
  const k = kette(w, "b");
  assert.equal(k.ids.length, 4); assert.ok(k.geschlossen);
  assert.deepEqual(kette(w, "x").ids, ["x"]);
  const offen = kette(w.filter((x) => x.id !== "d"), "b");
  assert.deepEqual(offen.ids, ["a", "b", "c"]); assert.ok(!offen.geschlossen);
});
