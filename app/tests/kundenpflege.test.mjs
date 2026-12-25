// Kunden pflegen: Dubletten erkennen, zusammenführen (Rechnungen bleiben), Baustellenadresse.
import test from "node:test";
import assert from "node:assert/strict";
import * as K from "../js/kundenpflege.js";
import { anfahrtRechnen } from "../js/rechnen.js";

const kunden = () => [
  { id: "k1", nr: "10001", name: "Maria Huber", firma: "", strasse: "Weg 1", plz: "85540", ort: "Haar", telefon: "089 123456-7", email: "maria@example.org" },
  { id: "k2", nr: "10002", name: "Schmidt Hausverwaltung GmbH", firma: "", plz: "80331", ort: "München", telefon: "", email: "info@example.com" },
  { id: "k3", nr: "10003", name: "Josef Huber", firma: "", plz: "85540", ort: "Haar", telefon: "", email: "" },
];

test("Dubletten: ähnlicher Name und dazu gleiche PLZ, Telefon oder Mail", () => {
  const l = kunden();
  assert.deepEqual(K.dubletten(l, { name: "Huber, Maria", plz: "85540" }).map((x) => [x.kunde.id, x.gruende]), [["k1", ["PLZ"]]]);
  assert.deepEqual(K.dubletten(l, { name: "Fam. Huber", plz: "85540" }).map((x) => x.kunde.id).sort(), ["k1", "k3"], "nur der Nachname: beide Huber im Ort");
  assert.deepEqual(K.dubletten(l, { name: "M. Huber", telefon: "+49 89 1234567", email: "MARIA@example.org" })[0].gruende, ["Telefon", "E-Mail"]);
  assert.deepEqual(K.dubletten(l, { name: "Maria Hubert", plz: "85540" }).map((x) => x.kunde.id), ["k1"], "ein Tippfehler");
  assert.deepEqual(K.dubletten(l, { name: "Hausverwaltung Schmidt", email: "info@example.com" }).map((x) => x.kunde.id), ["k2"], "Rechtsform und Reihenfolge egal");
  // kein Treffer: Name allein, Kontakt allein, anderer Vorname, leer, der Kunde selbst
  assert.deepEqual(K.dubletten(l, { name: "Maria Huber" }), []);
  assert.deepEqual(K.dubletten(l, { name: "Petra Lang", email: "maria@example.org", plz: "85540" }), []);
  assert.deepEqual(K.dubletten(l, { name: "Anna Huber", plz: "80331" }), []);
  assert.deepEqual(K.dubletten(l, { name: "", plz: "85540" }), []);
  assert.deepEqual(K.dubletten(l, l[0]), []);
  assert.deepEqual(K.dubletten(l, { name: "Maria Huber", plz: "85540" }, "k1"), []);
  assert.equal(K.telefonKern("0049 (89) 12 34-5"), K.telefonKern("089/12345"));
});

test("Zusammenführen: Projekte, Mails, Verträge wandern; Rechnungs-Snapshots bleiben unverändert und auffindbar", () => {
  const l = kunden();
  l.push({ id: "k4", nr: "10004", name: "Maria Huber", firma: "", plz: "85540", ort: "Haar", telefon: "0171 5550100", email: "", notiz: "ruft abends an", leitwegId: "" });
  l[0].telefon = "";
  const db = { kunden: l, projekte: [{ id: "p1", kundeId: "k4" }, { id: "p2", kundeId: "k1" }, { id: "p3", kundeId: "k2" }], post: [{ id: "m1", kundeId: "k4" }], wartungen: [{ id: "w1", kundeId: "k4" }],
    rechnungen: [{ id: "r1", nr: "RE-1", projektId: "p1", kunde: { id: "k4", name: "Maria Huber", strasse: "Alte Str. 5" } }] };
  const snapshot = JSON.stringify(db.rechnungen);
  const n = K.zusammenfuehren(db, "k1", "k4");
  assert.deepEqual(n, { projekte: 1, mails: 1, wartungen: 1, rechnungen: 1 });
  assert.deepEqual(db.kunden.map((k) => k.id), ["k1", "k2", "k3"]);
  assert.deepEqual([db.projekte[0].kundeId, db.post[0].kundeId, db.wartungen[0].kundeId, db.projekte[2].kundeId], ["k1", "k1", "k1", "k2"]);
  const k = db.kunden[0];
  assert.deepEqual([k.telefon, k.email, k.strasse], ["0171 5550100", "maria@example.org", "Weg 1"], "leere Felder gefüllt, vorhandene bleiben");
  assert.match(k.notiz, /ruft abends an · Zusammengeführt mit Kundennr\. 10004/);
  assert.equal(JSON.stringify(db.rechnungen), snapshot, "Rechnung trägt weiter den Kunden von damals");
  assert.deepEqual(k.zusammengefuehrt, ["k4"]);
  assert.equal(K.istKunde(k, "k4") && K.istKunde(k, "k1") && !K.istKunde(k, "k2") && !K.istKunde(k, ""), true);
  // Kette: k1 geht später in k3 auf, die alte ID k4 kommt mit
  K.zusammenfuehren(db, "k3", "k1");
  assert.deepEqual(db.kunden.find((x) => x.id === "k3").zusammengefuehrt.sort(), ["k1", "k4"]);
  assert.equal(K.zusammenfuehren(db, "k3", "k3"), null);
  assert.equal(K.zusammenfuehren(db, "k3", "weg"), null);
});

test("Baustelle: Einsatzort ist die Baustelle, sonst der Kunde; die Kundenadresse bleibt, wie sie ist", () => {
  const k = kunden()[0], p = { id: "p", kundeId: "k1" };
  assert.equal(K.hatBaustelle(p), false);
  assert.equal(K.einsatzAdresse(p, k), "Weg 1, 85540 Haar");
  p.baustelle = { strasse: "Am Neubau 3", plz: "81667", ort: "München", zusatz: "2. OG, Schlüssel beim Hausmeister" };
  assert.equal(K.hatBaustelle(p), true);
  assert.equal(K.einsatzAdresse(p, k), "Am Neubau 3, 81667 München");
  assert.equal(K.einsatzText(p, k), "2. OG, Schlüssel beim Hausmeister, Am Neubau 3, 81667 München");
  assert.equal(K.hatBaustelle({ baustelle: { strasse: " ", plz: "", ort: "", zusatz: "nur Zusatz" } }), false);
  assert.equal(k.strasse, "Weg 1");
  assert.equal(typeof anfahrtRechnen, "function");
});
