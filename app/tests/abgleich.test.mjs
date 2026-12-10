import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import { teamStand, stempeln, zusammenfuehren, uebernehmen, kanon, mischen } from "../js/abgleich.js";

const kopie = (x) => JSON.parse(JSON.stringify(x));
const neu = () => { const d = standard(); d.kunden = [{ id: "k1", name: "Anna" }, { id: "k2", name: "Bernd" }]; d.projekte = [{ id: "p1", titel: "Schrank", positionen: [] }]; return d; };
/** Ein Gerät: Datenbank + Stand des letzten Abgleichs. `sync` arbeitet wie die App. */
function geraet(db) {
  const g = { db, basis: null };
  g.sync = (datei, jetzt) => {
    const lokal = stempeln(g.basis, teamStand(g.db), jetzt);
    const ziel = datei.inhalt ? zusammenfuehren(lokal, kopie(datei.inhalt), g.basis) : lokal;
    uebernehmen(g.db, ziel);
    datei.inhalt = kopie(ziel);
    g.basis = kopie(ziel);
  };
  return g;
}
const namen = (g) => g.db.kunden.map((k) => k.name).sort();

test("Teamstand enthält weder KI-Schlüssel noch Geräte-Angaben", () => {
  const d = standard(); d.ki.schluessel = "sk-geheim";
  const t = JSON.stringify(teamStand(d));
  assert.ok(!t.includes("sk-geheim") && !t.includes('"meta"') && !t.includes('"ki"'));
});

test("Zwei Geräte: Änderungen an verschiedenen Datensätzen bleiben beide erhalten", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  assert.deepEqual(namen(b), ["Anna", "Bernd"]);
  a.db.kunden[0].name = "Anna Neu"; a.db.kunden.unshift({ id: "k3", name: "Clara" });
  b.db.kunden[1].name = "Bernd Neu"; b.db.projekte.unshift({ id: "p2", titel: "Küche", positionen: [] });
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220);
  assert.deepEqual(namen(a), ["Anna Neu", "Bernd Neu", "Clara"]);
  assert.deepEqual(namen(b), namen(a));
  assert.deepEqual(a.db.projekte.map((p) => p.id).sort(), ["p1", "p2"]);
});

test("Derselbe Datensatz auf beiden Geräten geändert: die spätere Änderung gilt", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.kunden[0].name = "Anna früh"; a.sync(datei, 200);
  b.db.kunden.find((k) => k.id === "k1").name = "Anna spät"; b.sync(datei, 300); a.sync(datei, 310);
  assert.equal(a.db.kunden.find((k) => k.id === "k1").name, "Anna spät");
});

test("Löschen wird übertragen; spätere Änderung auf dem anderen Gerät rettet den Datensatz", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.kunden = a.db.kunden.filter((k) => k.id !== "k1"); a.sync(datei, 200); b.sync(datei, 210);
  assert.deepEqual(namen(b), ["Bernd"]);
  a.db.kunden = []; a.sync(datei, 300);
  b.db.kunden[0].name = "Bernd lebt"; b.sync(datei, 400); a.sync(datei, 410);
  assert.deepEqual(namen(a), ["Bernd lebt"]);
});

test("Überschriebene, veraltete Teamdatei führt nicht zu Datenverlust", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  const alt = kopie(datei.inhalt); // B liest diesen Stand …
  a.db.projekte.unshift({ id: "p9", titel: "Neu von A", positionen: [] }); a.db.kunden[0].name = "Anna geändert"; a.db.werte.stundensatz = 88;
  a.sync(datei, 200);
  datei.inhalt = alt; // … und schreibt ihn später zurück (Wettlauf, z. B. durch OneDrive)
  a.sync(datei, 300); b.sync(datei, 310);
  for (const g of [a, b]) {
    assert.ok(g.db.projekte.some((p) => p.id === "p9"));
    assert.equal(g.db.kunden.find((k) => k.id === "k1").name, "Anna geändert");
    assert.equal(g.db.werte.stundensatz, 88);
  }
});

test("Einstellungen feldweise, Nummernkreise nie rückwärts", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.werte.stundensatz = 85; a.db.nummern.angebot = 4;
  b.db.werte.gewinn = 12; b.db.nummern.angebot = 7; b.db.personen.push("Neu");
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220);
  for (const g of [a, b]) {
    assert.equal(g.db.werte.stundensatz, 85); assert.equal(g.db.werte.gewinn, 12);
    assert.equal(g.db.nummern.angebot, 7); assert.ok(g.db.personen.includes("Neu"));
  }
});

test("Ohne Änderungen bleibt alles stabil und Objekte bleiben dieselben", () => {
  const datei = {}, a = geraet(neu());
  a.sync(datei, 100);
  const anna = a.db.kunden[0], vorher = kanon(datei.inhalt);
  a.sync(datei, 200); a.sync(datei, 300);
  assert.equal(kanon(datei.inhalt), vorher);
  assert.equal(a.db.kunden[0], anna);
});

test("Gleichzeitig im selben Projekt: Büro ändert Positionen, Handy erfasst Aufmaß – beides bleibt", () => {
  const datei = {}, buero = geraet(neu()), handy = geraet(standard());
  buero.db.projekte[0].positionen = [{ id: "a", titel: "Korpus", stueck: 1 }, { id: "b", titel: "Front", stueck: 2 }];
  buero.sync(datei, 100); handy.sync(datei, 110);
  buero.db.projekte[0].positionen[1].stueck = 3;
  buero.db.projekte[0].positionen.push({ id: "c", titel: "Sockel", stueck: 1 });
  buero.db.projekte[0].titel = "Schrank Diele";
  handy.db.projekte[0].aufmass = [{ id: "m1", raum: "Diele", breite: 1600, fotos: ["foto:1"] }];
  handy.db.projekte[0].positionen.splice(0, 1); // Handy löscht Korpus
  buero.sync(datei, 200); handy.sync(datei, 210); buero.sync(datei, 220);
  for (const g of [buero, handy]) {
    const p = g.db.projekte[0];
    assert.equal(p.titel, "Schrank Diele");
    assert.deepEqual(p.positionen.map((x) => x.id + x.stueck), ["b3", "c1"]);
    assert.equal(p.aufmass[0].raum, "Diele");
  }
});

test("Mischen: dasselbe Feld auf beiden Seiten – die neuere Seite gilt; Textlisten als Menge", () => {
  const b = { titel: "A", notiz: "x", fotos: ["1", "2"] };
  const l = { titel: "B", notiz: "x", fotos: ["1", "2", "3"] };
  const f = { titel: "C", notiz: "y", fotos: ["2", "4"] };
  assert.deepEqual(mischen(b, l, f, true), { titel: "B", notiz: "y", fotos: ["2", "3", "4"] });
  assert.equal(mischen(b, l, f, false).titel, "C");
  // Auf einer Seite gelöscht, auf der anderen geändert: bleibt erhalten
  const r = mischen([{ id: 1, t: "a" }], [{ id: 1, t: "geändert" }], [], true);
  assert.deepEqual(r, [{ id: 1, t: "geändert" }]);
});
