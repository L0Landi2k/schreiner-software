import test from "node:test";
import assert from "node:assert/strict";
import { standard as standardLeer, demoBenutzer } from "../js/standard.js";
const standard = () => ({ ...standardLeer(), benutzer: demoBenutzer() });
import * as R from "../js/rechnen.js";
import * as P from "../js/planung.js";

test("Stempeluhr: Pausen zählen nicht, Rundung auf Schritte", () => {
  const start = "2026-12-09T07:00:00.000Z", t = (s) => new Date(s).getTime();
  assert.equal(P.dauerStunden({ start, pauseMs: 0, pauseSeit: null }, t("2026-12-09T09:30:00Z")), 2.5);
  assert.equal(P.dauerStunden({ start, pauseMs: 30 * 60000, pauseSeit: null }, t("2026-12-09T09:30:00Z")), 2);
  assert.equal(P.dauerStunden({ start, pauseMs: 0, pauseSeit: "2026-12-09T08:00:00Z" }, t("2026-12-09T12:00:00Z")), 1); // steht in der Pause
  assert.equal(P.rundeStunden(2.02, 5), 2); // 121 min → 120 min
  assert.equal(P.rundeStunden(2.06, 5), 2.08); // 124 min → 125 min
  assert.equal(P.rundeStunden(0.001, 15), 0.25);
  assert.equal(P.rundeStunden(1.234, 0), 1.23);
  assert.equal(P.uhr(1.5), "1:30:00");
});

test("Kalender: Sichtbarkeit je Rolle und Auslastung der Woche", () => {
  const db = standard();
  const [chef, , , werker] = db.benutzer;
  assert.equal(P.rolleVon(db, chef).kalender, "alle");
  assert.equal(P.rolleVon(db, werker).kalender, "eigene");
  const termine = [
    { id: "1", datum: "2026-12-07", bis: "2026-12-09", art: "Montage", person: werker.name, titel: "Montage Meier" },
    { id: "2", datum: "2026-12-08", art: "Aufmaß", person: chef.name, titel: "Aufmaß", stunden: 2 },
    { id: "3", datum: "2026-12-10", art: "Termin", person: "", titel: "Betriebsversammlung" },
    { id: "4", datum: "2026-12-15", art: "Urlaub", person: werker.name, titel: "Urlaub" },
  ];
  assert.deepEqual(P.sichtbareTermine(db, termine, chef).map((t) => t.id), ["1", "2", "3", "4"]);
  assert.deepEqual(P.sichtbareTermine(db, termine, werker).map((t) => t.id), ["1", "3", "4"]);
  assert.equal(P.montag("2026-12-09"), "2026-12-07");
  assert.equal(P.montag("2026-12-13"), "2026-12-07"); // Sonntag gehört zur Woche davor
  assert.equal(P.montag("2026-12-09", 1), "2026-12-14");
  const plan = P.wochenplan(db, termine, "2026-12-07", chef);
  assert.deepEqual(plan.tage, ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]);
  assert.equal(plan.zeilen.length, db.benutzer.length + 1);
  const w = plan.zeilen.find((z) => z.benutzer?.id === werker.id);
  const tag = db.terminarten.find((a) => a.name === "Montage").stunden;
  assert.equal(w.geplant, 3 * tag);
  assert.equal(w.prozent, Math.round((3 * tag / werker.wochenstunden) * 100));
  assert.equal(plan.zeilen.find((z) => z.benutzer?.id === chef.id).geplant, 2);
  assert.equal(plan.zeilen[0].zellen[3].termine.length, 1); // Teamtermin am Donnerstag
  const eigen = P.wochenplan(db, P.sichtbareTermine(db, termine, werker), "2026-12-07", werker);
  assert.deepEqual(eigen.zeilen.map((z) => z.name), ["Ganzes Team", werker.name]);
});

test("Nachkalkulation: Soll und Ist für Stunden, Material und Ergebnis", () => {
  const db = standard();
  const eingabe = { typId: "einbauschrank", breite: 2000, hoehe: 2400, tiefe: 600, korpusMat: "sp-weiss", frontMat: "", oberflaeche: "", tueren: 4, schubkaesten: 0, fachboeden: 8, montage: true, planung: true };
  const p = { id: "p1", nr: "2026-001", titel: "Schrank", rabatt: 0, positionen: [{ id: "a", stueck: 1, zeilen: R.moebelZeilen(db, eingabe) }] };
  let n = P.nachkalkulation(db, p);
  assert.ok(Math.abs(n.stundenSoll - R.projektRechnen(db, p).stunden) < 0.02);
  assert.equal(n.stundenIst, 0);
  assert.equal(n.materialErfasst, false);
  assert.ok(Math.abs(n.ergebnis - n.geplant - n.lohnSoll) < 0.02); // ohne Ist-Stunden fehlt nur der Lohn
  const werk = n.zeilen.find((z) => z.gruppe === "Werkstatt");
  db.zeiten = [
    { id: "1", projektId: "p1", stunden: werk.soll + 2, gruppe: "Werkstatt", person: "A" },
    { id: "2", projektId: "p1", stunden: 3, gruppe: "Montage", person: "B" },
    { id: "3", projektId: "p1", stunden: 1, gruppe: "", person: "B" },
    { id: "4", projektId: "anderes", stunden: 99, gruppe: "Werkstatt", person: "A" },
  ];
  db.belege = [{ id: "b", projektId: "p1", betrag: 40, zaehlt: true }, { id: "c", projektId: "p1", betrag: 500, zaehlt: false }];
  n = P.nachkalkulation(db, p);
  assert.equal(n.zeilen.find((z) => z.gruppe === "Werkstatt").diff, 2);
  assert.equal(n.zeilen.find((z) => z.gruppe === "Ohne Zuordnung").ist, 1);
  assert.equal(n.stundenIst, r(werk.soll + 6));
  assert.equal(n.lohnIst, r((werk.soll + 3) * db.werte.stundensatz + 3 * db.werte.stundensatzMontage));
  assert.equal(n.belege, 40);
  assert.ok(Math.abs(n.materialIst - n.materialSoll - 40) < 0.02);
  assert.ok(Math.abs(n.abweichung - (n.ergebnis - n.geplant)) < 0.02);
  assert.deepEqual(n.personen.map((x) => x.name), ["A", "B"]);
  // gelieferte Bestellung zählt als Ist-Material zum Einkaufspreis
  db.bestellungen = [{ id: "x", art: "Bestellung", projektId: "p1", zeilen: [{ id: "z", materialId: "sp-weiss", menge: 10, geliefert: 10, preis: 9.5 }] }];
  n = P.nachkalkulation(db, p);
  assert.equal(n.materialErfasst, true);
  // dazu Verbrauchsmaterial der Leistungen und freie Kostenzeilen wie kalkuliert (dafür gibt es keine Buchung)
  assert.ok(n.materialSonst > 0);
  assert.equal(n.materialIst, r(95 + 40 + n.materialSonst));
  // aus dem Lager entnommen (auch Zusatz-Material): zählt statt der Lieferung, zum Einkaufspreis
  p.entnommen = true; p.entnahme = { "sp-weiss": 6, band: 4 };
  n = P.nachkalkulation(db, p);
  const ek = (id) => db.materialien.find((m) => m.id === id).preis;
  assert.ok(Math.abs(n.materialIst - (6 * ek("sp-weiss") + 4 * ek("band") + 40 + n.materialSonst)) < 0.02);
  assert.equal(n.material.find((z) => z.id === "sp-weiss").ist, 6);
});
const r = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
