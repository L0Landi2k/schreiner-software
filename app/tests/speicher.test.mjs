// Gerätespeicher: reine Hilfen (Einsetzen eines Stands, Reserve vom Schließen).
import test from "node:test";
import assert from "node:assert/strict";
import { einsetzen, restBauen, restLesen, datenbankName } from "../js/speicher.js";
import { mischen } from "../js/abgleich.js";

test("einsetzen: Unverändertes bleibt dasselbe Objekt, Geändertes und Neues kommt an, Entferntes geht", () => {
  const k1 = { id: "k1", name: "Alt" }, k2 = { id: "k2", name: "Bleibt" };
  const werte = { stundensatz: 60 };
  const db = { kunden: [k1, k2], werte, status: ["Anfrage"], weg: 1 };
  const geaendert = einsetzen(db, { kunden: [{ id: "k1", name: "Neu" }, { id: "k2", name: "Bleibt" }, { id: "k3", name: "Dazu" }], werte: { stundensatz: 60 }, status: ["Anfrage", "Auftrag"] });
  assert.equal(geaendert, true);
  assert.equal(db.kunden[0].name, "Neu");
  assert.equal(db.kunden[1], k2, "unveränderter Eintrag bleibt dasselbe Objekt");
  assert.equal(db.kunden[2].id, "k3");
  assert.equal(db.werte, werte, "unverändertes Objekt bleibt dasselbe");
  assert.deepEqual(db.status, ["Anfrage", "Auftrag"]);
  assert.equal("weg" in db, false);
  assert.equal(einsetzen(db, JSON.parse(JSON.stringify(db))), false, "gleicher Inhalt: keine Änderung");
});

test("zwei Fenster: ungespeicherte Eingaben und der Stand des anderen Fensters werden zusammengeführt", () => {
  const basis = { kunden: [{ id: "k1", name: "A", ort: "X" }, { id: "k2", name: "B" }], nummern: { kunde: 2 }, meta: { a: 1 } };
  const hier = JSON.parse(JSON.stringify(basis)), dort = JSON.parse(JSON.stringify(basis));
  hier.kunden[0].ort = "Hier"; hier.kunden.push({ id: "k3", name: "neu hier" });
  dort.kunden[0].name = "Dort"; dort.kunden = dort.kunden.filter((k) => k.id !== "k2"); dort.kunden.push({ id: "k4", name: "neu dort" });
  const ziel = mischen(basis, hier, dort, true);
  assert.deepEqual(ziel.kunden.find((k) => k.id === "k1"), { id: "k1", name: "Dort", ort: "Hier" });
  assert.equal(ziel.kunden.some((k) => k.id === "k2"), false, "dort gelöscht, hier unverändert: bleibt gelöscht");
  assert.deepEqual(ziel.kunden.map((k) => k.id).sort(), ["k1", "k3", "k4"]);
});

test("Reserve vom Schließen: Zeit und Text, auch wenn der Text Trennzeichen enthält", () => {
  const r = restLesen(restBauen(1700000000000, '{"a":"x|y"}'));
  assert.deepEqual(r, { zeit: 1700000000000, text: '{"a":"x|y"}' });
  assert.equal(restLesen(null), null);
  assert.equal(restLesen("kaputt"), null);
  assert.equal(restLesen("abc|{}"), null);
});

test("eigene Datenbank je Profil", () => {
  assert.equal(datenbankName(""), "schreiner-stand");
  assert.equal(datenbankName("demo"), "schreiner-stand-demo");
});
