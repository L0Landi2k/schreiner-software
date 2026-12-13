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
