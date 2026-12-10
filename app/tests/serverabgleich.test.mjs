import { test } from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import { zerlegen, neueBasis, aenderungenFinden, uebernehmenVomServer, lesen, k } from "../js/serverabgleich.js";

const db0 = () => { const d = standard(); d.projekte = [{ id: "p1", titel: "Küche", status: "Anfrage", verlauf: [] }]; d.lagerbuch = [{ datum: "2026-12-01", materialId: "sp-weiss", menge: 2 }]; d.pinHash = "x"; return d; };
/** Server im Kleinen: nimmt alles an, vergibt Versionen. */
function server(basis, db) {
  const a = aenderungenFinden(basis, db);
  let v = basis.stand;
  const erg = a.map((x) => ({ l: x.l, s: x.s, d: x.d, v: ++v, status: "ok" }));
  basis.stand = v;
  return { a, erg };
}

test("zerlegen entspricht dem Server: Einstellungen feldweise, Nummern, Lagerbuch, ohne PIN und KI", () => {
  const t = zerlegen(db0());
  assert.deepEqual(t.get(k("_einstellung", "werte.stundensatz")), { w: 80 });
  assert.ok(t.has(k("_lagerbuch", "2026-12-01|sp-weiss|2")));
  assert.ok(t.has(k("projekte", "p1")) && t.has(k("materialien", "sp-weiss")));
  assert.ok(![...t.keys()].some((x) => x.includes("pinHash") || x.startsWith("ki")));
});

test("erster Abgleich schickt alles, danach nur Geändertes und Gelöschtes", () => {
  const db = db0(), b = neueBasis("anna");
  const { a, erg } = server(b, db);
  assert.ok(a.length > 50);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  assert.equal(aenderungenFinden(b, db).length, 0);
  db.projekte[0].status = "Auftrag";
  db.kunden.push({ id: "k1", name: "Meier" });
  db.lagerbuch = []; // Lagerbuch wird nie durch Fehlen gelöscht (eigener Test unten)
  const n = aenderungenFinden(b, db);
  assert.deepEqual(n.map((x) => [x.l, x.s, x.d === null]).sort(), [["kunden", "k1", false], ["projekte", "p1", false]]);
  assert.ok(n.find((x) => x.l === "projekte").b > 0);
});

test("Server-Änderungen werden übernommen, lokale Eingaben aus der Wartezeit bleiben", () => {
  const db = db0(), b = neueBasis();
  const { a, erg } = server(b, db);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  const vom = { l: "projekte", s: "p1", v: 999, d: { id: "p1", titel: "Küche Meier", status: "Anfrage", verlauf: [] } };
  assert.equal(uebernehmenVomServer(b, db, [vom]), true);
  assert.equal(db.projekte[0].titel, "Küche Meier");
  db.projekte[0].titel = "Lokal getippt";
  uebernehmenVomServer(b, db, [{ ...vom, v: 1000, d: { ...vom.d, status: "Auftrag" } }]);
  assert.equal(db.projekte[0].titel, "Lokal getippt");
  const n = aenderungenFinden(b, db);
  assert.equal(n.length, 1);
  assert.equal(n[0].b, 1000);
  uebernehmenVomServer(b, db, [{ l: "kunden", s: "neu", v: 1001, d: { id: "neu", name: "Neu" } }, { l: "projekte", s: "p1", v: 1002, d: null }]);
  assert.equal(db.kunden[0].id, "neu");
});

test("Abgelehnte Änderung wird zurückgesetzt und nicht ständig wiederholt", () => {
  const db = db0(), b = neueBasis();
  const { a, erg } = server(b, db);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  db.projekte[0].titel = "Werkstatt ändert Titel";
  const [x] = aenderungenFinden(b, db);
  uebernehmenVomServer(b, db, [{ l: x.l, s: x.s, v: 5000, d: { ...x.d, titel: "Küche" }, status: "abgelehnt" }], new Map([[k(x.l, x.s), x.d]]));
  assert.equal(db.projekte[0].titel, "Küche");
  assert.equal(aenderungenFinden(b, db).length, 0);
  // verborgene Kalkulationswerte (Rolle ohne Preise): lokal bleiben, nicht erneut schicken
  const b2 = neueBasis(), db2 = db0();
  const alle = aenderungenFinden(b2, db2);
  const sw = alle.find((y) => y.s === "werte.stundensatz");
  uebernehmenVomServer(b2, db2, [{ l: sw.l, s: sw.s, v: 0, d: null, status: "abgelehnt" }], new Map([[k(sw.l, sw.s), sw.d]]));
  assert.deepEqual(lesen(db2, "_einstellung", "werte.stundensatz"), { w: 80 });
  assert.ok(!aenderungenFinden(b2, db2).some((y) => y.s === "werte.stundensatz"));
});

test("Liste mit kaputtem Eintrag (ohne id) löscht nichts am Server", () => {
  const db = db0(), b = neueBasis();
  const { a, erg } = server(b, db);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  db.projekte.push({ titel: "ohne id" });
  db.kunden = undefined;
  assert.deepEqual(aenderungenFinden(b, db).filter((x) => x.d === null), []);
});

test("Rechte-Filter: nicht erlaubte Datensätze werden gar nicht erst geschickt", () => {
  const db = db0(), b = neueBasis();
  const nur = aenderungenFinden(b, db, 1, (l) => l === "projekte");
  assert.deepEqual(nur.map((x) => x.l), ["projekte"]);
});

test("gekürztes Lagerbuch am Gerät löscht nichts am Server", () => {
  const db = db0(), b = neueBasis("anna");
  const { a, erg } = server(b, db);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  db.lagerbuch = [];
  assert.equal(aenderungenFinden(b, db).filter((x) => x.l === "_lagerbuch").length, 0);
});
