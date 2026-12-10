import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as R from "../js/rechnen.js";
import * as A from "../js/ablauf.js";

const nah = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const schrank = (db) => R.moebelZeilen(db, { typId: "einbauschrank", breite: 2000, hoehe: 2400, tiefe: 600, korpusMat: "sp-weiss", tueren: 4, fachboeden: 10, montage: true, planung: true });

test("Schnellpreis-Pauschale: 1 Fahrt, 1 Fahrzeug, 2 Personen aus den Kalkulationswerten", () => {
  const db = standard();
  assert.deepEqual(R.fahrtenSchnell(db), [{ art: "Montage", anzahl: 1, fahrzeuge: 1, personen: 2 }]);
  db.werte.fahrtPersonen = 3; db.werte.fahrtFahrzeuge = 2; db.regeln.fahrtenJeAuftrag = 2;
  assert.deepEqual(R.fahrtenSchnell(db), [{ art: "Montage", anzahl: 2, fahrzeuge: 2, personen: 3 }]);
});

test("Fahrtkosten: km × Satz je Fahrzeug, Fahrzeit und Rüstzeit × Personen × Montagesatz, darauf Gewinn", () => {
  const db = standard();
  const w = db.werte;
  const e = R.anfahrtRechnen(db, { km: 20, minuten: 25, quelle: "route", fahrten: R.fahrtenSchnell(db) });
  const min = 25 * (1 + w.fahrtVerkehr / 100); // Routenzeit plus Verkehrsaufschlag
  const km = 2 * 20; // hin und zurück, ein Fahrzeug
  const std = (2 * (2 * min + w.fahrtRuesten)) / 60; // zwei Personen
  nah(e.kmGesamt, km);
  nah(e.fahrtkosten, km * w.fahrtKmPreis);
  nah(e.stunden, std);
  nah(e.lohn, std * w.stundensatzMontage);
  nah(e.preis, (km * w.fahrtKmPreis + std * w.stundensatzMontage) * (1 + w.gewinn / 100));
  // zweites Fahrzeug verdoppelt alles
  const zwei = R.anfahrtRechnen(db, { km: 20, minuten: 25, quelle: "route", fahrten: [{ art: "Montage", anzahl: 1, fahrzeuge: 2, personen: 2 }] });
  nah(zwei.preis, e.preis * 2);
  // Gewinn im Stundensatz: Gewinn nur auf die km-Kosten
  w.gewinnImStundensatz = true;
  const g = R.anfahrtRechnen(db, { km: 20, minuten: 25, quelle: "route", fahrten: R.fahrtenSchnell(db) });
  nah(g.gewinn, g.fahrtkosten * w.gewinn / 100);
});

test("Ohne Fahrzeit: Durchschnitt; ohne Entfernung: Richtwert-km, markiert; ausgeschaltet: 0", () => {
  const db = standard();
  const hand = R.anfahrtRechnen(db, { km: 40, quelle: "hand", fahrten: R.fahrtenSchnell(db) });
  nah(hand.minuten, Math.round((40 / db.werte.fahrtSchnitt) * 60));
  assert.equal(hand.richtwert, false);
  const ohne = R.anfahrtRechnen(db, { adresse: "", km: "", fahrten: R.fahrtenSchnell(db) });
  assert.equal(ohne.richtwert, true);
  assert.equal(ohne.km, db.werte.fahrtStandardKm);
  assert.ok(ohne.preis > 0);
  assert.equal(R.anfahrtRechnen(db, { km: 30, aus: true, fahrten: R.fahrtenSchnell(db) }).preis, 0);
  assert.equal(R.anfahrtRechnen(db, undefined).preis, 0);
  // Handeingabe der Minuten bekommt keinen Verkehrsaufschlag
  assert.equal(R.anfahrtRechnen(db, { km: 30, minuten: 30, quelle: "hand", fahrten: R.fahrtenSchnell(db) }).minuten, 30);
});

test("Anfahrt fließt anteilig in die Positionen, nicht als eigene Position", () => {
  const db = standard();
  db.werte.rundung = 0;
  const pos = [{ id: "a", stueck: 1, zeilen: schrank(db) }, { id: "b", stueck: 2, zeilen: [{ typ: "leistung", ref: "montagestunde", menge: 3 }] }];
  const ohne = R.projektRechnen(db, { positionen: pos });
  const anfahrt = { km: 25, minuten: 30, quelle: "route", fahrten: R.fahrtenSchnell(db) };
  const mit = R.projektRechnen(db, { positionen: pos, anfahrt });
  assert.equal(mit.positionen.length, 2);
  nah(mit.summe - ohne.summe, mit.anfahrt.preis, 0.02);
  nah(mit.anfahrt.verteilt, mit.anfahrt.preis, 0.02);
  // Verteilung nach Wert: Anteil je Position entspricht ihrem Anteil an der Summe
  const anteilA = ohne.positionen[0].gesamt / ohne.summe;
  nah(mit.positionen[0].gesamt - ohne.positionen[0].gesamt, mit.anfahrt.preis * anteilA, 0.02);
  // Preis von Hand bekommt nichts ab
  const hand = R.projektRechnen(db, { positionen: [{ ...pos[0], preisManuell: 5000 }, pos[1]], anfahrt });
  assert.equal(hand.positionen[0].gesamt, 5000);
  nah(hand.anfahrt.verteilt, hand.anfahrt.preis, 0.02);
  // nur Preise von Hand: Anfahrt nicht verteilt, wird gemeldet
  const nurHand = R.projektRechnen(db, { positionen: [{ ...pos[0], preisManuell: 5000 }], anfahrt });
  assert.equal(nurHand.anfahrt.nichtVerteilt, true);
  assert.equal(nurHand.summe, 5000);
});

test("Rundung: Anfahrt wird mit dem Stückpreis gerundet", () => {
  const db = standard(); // rundet auf 5 €
  const p = R.projektRechnen(db, { positionen: [{ id: "a", stueck: 1, zeilen: schrank(db) }], anfahrt: { km: 13.7, minuten: 19, quelle: "route", fahrten: R.fahrtenSchnell(db) } });
  assert.equal(p.positionen[0].einzel % 5, 0);
});

test("Nach dem Auftrag bleibt die Anfahrt im beauftragten Preis fest; neue Positionen verschieben nichts", () => {
  const db = standard();
  const p = { id: "p", rabatt: 0, positionen: [{ id: "a", stueck: 1, zeilen: schrank(db) }, { id: "b", stueck: 1, zeilen: [{ typ: "leistung", ref: "montagestunde", menge: 4 }] }], anfahrt: { km: 25, minuten: 30, quelle: "route", fahrten: R.fahrtenSchnell(db) } };
  const vorher = R.projektRechnen(db, p);
  A.auftragFesthalten(db, p, "2026-12-10");
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
  // Anfahrt nachträglich ändern: Preise bleiben, kein Nachtrag
  p.anfahrt.fahrten.push({ art: "Nachbesserung", anzahl: 1, fahrzeuge: 1, personen: 1 });
  const danach = R.projektRechnen(db, p);
  assert.equal(danach.netto, vorher.netto);
  assert.equal(danach.anfahrt.festgeschrieben, true);
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
  // neue Position: nur sie ist neu, die alten Preise bleiben
  p.positionen.push({ id: "c", stueck: 1, zeilen: [{ typ: "leistung", ref: "montagestunde", menge: 1 }] });
  const pr = A.nachtragPruefen(db, p);
  assert.equal(pr.geaendert.length, 0);
  assert.equal(pr.neu.length, 1);
});

test("Älterer Auftrag ohne festgehaltene Umlage bleibt beim alten Preis", () => {
  const db = standard();
  const p = { id: "p", rabatt: 0, positionen: [{ id: "a", stueck: 1, zeilen: schrank(db) }] };
  A.auftragFesthalten(db, p, "2026-12-01");
  delete p.auftragStand.umlage;
  p.anfahrt = { km: 30, quelle: "hand", fahrten: R.fahrtenSchnell(db) };
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
});

test("Luftlinie, Umwegfaktor und Antworten der Dienste", () => {
  const db = standard();
  const haar = { lat: 48.1086, lon: 11.7296 }, marienplatz = { lat: 48.1374, lon: 11.5755 };
  const ll = R.luftlinieKm(haar, marienplatz);
  assert.ok(ll > 11 && ll < 12.5, `Luftlinie ${ll}`);
  nah(R.strasseAusLuftlinie(db, haar, marienplatz), Math.round(ll * db.werte.fahrtUmweg * 10) / 10, 0.051);
  // Photon (GeoJSON)
  const photon = { type: "FeatureCollection", features: [{ geometry: { type: "Point", coordinates: [11.5755, 48.1374] }, properties: { name: "Marienplatz", street: "Marienplatz", housenumber: "8", postcode: "80331", city: "München" } }] };
  assert.deepEqual(R.ortAuswerten(photon), { lat: 48.1374, lon: 11.5755, name: "Marienplatz 8, 80331 München" });
  // Nominatim
  assert.deepEqual(R.ortAuswerten([{ lat: "48.1", lon: "11.7", display_name: "Haar" }]), { lat: 48.1, lon: 11.7, name: "Haar" });
  assert.equal(R.ortAuswerten({ features: [] }), null);
  assert.equal(R.ortAuswerten([]), null);
  // OSRM
  assert.deepEqual(R.routeAuswerten({ code: "Ok", routes: [{ distance: 15432.1, duration: 1260 }] }), { km: 15.4, minuten: 21 });
  assert.equal(R.routeAuswerten({ code: "NoRoute", routes: [] }), null);
});

test("Nachkalkulation zählt Fahrzeit zur Montage", async () => {
  const { nachkalkulation } = await import("../js/planung.js");
  const db = standard();
  const p = { id: "p", positionen: [], anfahrt: { km: 20, minuten: 20, quelle: "hand", fahrten: R.fahrtenSchnell(db) } };
  const n = nachkalkulation(db, p);
  const e = R.anfahrtRechnen(db, p.anfahrt);
  nah(n.zeilen.find((z) => z.gruppe === "Montage").soll, Math.round(e.stunden * 100) / 100);
  nah(n.fremd, e.fahrtkosten);
});
