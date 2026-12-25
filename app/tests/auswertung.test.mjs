// Auswertung: Kennzahlen eines Zeitraums an einem festen Datenstand.
import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as AW from "../js/auswertung.js";

/** Fester Stand: drei Kunden, fünf Projekte, Rechnungen mit Abschlag, Storno und Zahlungen, Zeiten, Feierabende. */
function stand() {
  const db = standard();
  db.kunden = [{ id: "k1", nr: "1", name: "Erika Beispiel" }, { id: "k2", nr: "2", name: "Hausverwaltung Muster", zusammengefuehrt: ["k-alt"] }, { id: "k3", nr: "3", name: "Praxis Probe" }];
  db.benutzer = [{ id: "b1", name: "Anna" }, { id: "b2", name: "Ben" }];
  const fest = (netto) => ({ id: "x" + netto, titel: "Leistung", stueck: 1, preisManuell: netto, eingabe: null, zeilen: [] });
  db.projekte = [
    // abgeschlossen im Dezember, Angebot im November gesendet und beauftragt
    { id: "p1", nr: "2026-001", titel: "Einbauschrank", kundeId: "k1", status: "Abgeschlossen", erstellt: "2026-11-02", positionen: [fest(4000)], anfahrt: { aus: true }, angebotInfo: { gesendet: "2026-11-05", ergebnis: "angenommen", angenommen: "2026-11-12" }, angebotFassungen: [{ gesendet: "2026-11-05", netto: 4000 }], auftragStand: { datum: "2026-11-12", netto: 4000 },
      nachkalkulation: { datum: "2026-12-18T10:00:00.000Z", netto: 4000, geplant: 900, ergebnis: 700, stundenSoll: 30, stundenIst: 34, materialSoll: 1200, materialIst: 1250 } },
    // läuft: Auftrag im Dezember, Abschlag gestellt
    { id: "p2", nr: "2026-002", titel: "Küche", kundeId: "k2", status: "Fertigung", erstellt: "2026-11-20", positionen: [fest(10000)], anfahrt: { aus: true }, angebotInfo: { gesendet: "2026-12-01", ergebnis: "angenommen", angenommen: "2026-12-03" }, angebotFassungen: [{ gesendet: "2026-12-01", netto: 10000 }], auftragStand: { datum: "2026-12-03", netto: 10000 } },
    // Angebot im Dezember gesendet, offen
    { id: "p3", nr: "2026-003", titel: "Garderobe", kundeId: "k3", status: "Angebot", erstellt: "2026-12-02", positionen: [fest(2000)], anfahrt: { aus: true }, angebotInfo: { gesendet: "2026-12-04" }, angebotFassungen: [{ gesendet: "2026-12-04", netto: 2000 }] },
    // Angebot im Dezember gesendet, abgelehnt
    { id: "p4", nr: "2026-004", titel: "Regal", kundeId: "k3", status: "Angebot", erstellt: "2026-12-02", positionen: [fest(3000)], anfahrt: { aus: true }, angebotInfo: { gesendet: "2026-12-05", ergebnis: "abgelehnt" }, angebotFassungen: [{ gesendet: "2026-12-05", netto: 3000 }] },
    // Kleinauftrag ohne Angebot: erledigt und berechnet im Dezember, noch nicht abgeschlossen
    { id: "p5", nr: "2026-005", titel: "Tür richten", art: "klein", kundeId: "k1", status: "Erledigt", erstellt: "2026-12-08", positionen: [fest(150)], anfahrt: { aus: true }, angebotInfo: { ergebnis: "angenommen", angenommen: "2026-12-08" }, auftragStand: { datum: "2026-12-08", netto: 150 } },
  ];
  const re = (id, nr, art, projektId, datum, netto, extra = {}) => ({ id, nr, art, projektId, datum, netto, restNetto: netto, mwstSatz: 19, mwst: Math.round(netto * 19) / 100, brutto: Math.round(netto * 119) / 100, faelligAm: extra.faelligAm || "2099-01-01", storniert: false, bezahltAm: "", kunde: { id: projektId === "p2" ? "k-alt" : "k1" }, ...extra });
  db.rechnungen = [
    re("r1", "RE-1", "Abschlagsrechnung", "p1", "2026-11-13", 1200, { zahlungen: [{ id: "z1", datum: "2026-11-20", betrag: 1428 }] }),
    re("r2", "RE-2", "Schlussrechnung", "p1", "2026-12-15", 4000, { restNetto: 2800, mwst: 532, brutto: 3332, abzuege: [{ nr: "RE-1", netto: 1200 }], zahlungen: [{ id: "z2", datum: "2026-12-20", betrag: 3232.04 }, { id: "z3", datum: "2026-12-20", betrag: 99.96, art: "Skonto" }] }),
    re("r3", "RE-3", "Abschlagsrechnung", "p2", "2026-12-04", 3000, { faelligAm: "2026-12-18" }),
    re("r4", "RE-4", "Rechnung", "p5", "2026-12-10", 150, { storniert: true }),
    re("r5", "RE-5", "Stornorechnung", "p5", "2026-12-11", -150, { stornoVon: "RE-4" }),
    re("r6", "RE-6", "Rechnung", "p5", "2026-12-11", 180, { zahlungen: [{ id: "z4", datum: "2026-12-12", betrag: 100 }] }),
  ];
  db.zeiten = [
    { id: "t1", projektId: "p1", datum: "2026-12-01", person: "Anna", stunden: 6 }, { id: "t2", projektId: "p2", datum: "2026-12-02", person: "Anna", stunden: 2 },
    { id: "t3", projektId: "p5", datum: "2026-12-10", benutzerId: "b2", stunden: 1.5 }, { id: "t4", projektId: "p1", datum: "2026-11-20", person: "Anna", stunden: 8 }, { id: "t5", projektId: "", datum: "2026-12-03", person: "Anna", stunden: 3 },
  ];
  db.feierabende = [
    { id: "b1-2026-12-01", benutzerId: "b1", datum: "2026-12-01", beginn: "07:00", ende: "16:00", pause: 60, soll: 8 }, { id: "b1-2026-12-02", benutzerId: "b1", datum: "2026-12-02", beginn: "07:00", ende: "15:30", pause: 30, soll: 8 },
    { id: "b1-2026-12-03", benutzerId: "b1", datum: "2026-12-03", art: "urlaub", soll: 8 }, { id: "b2-2026-12-10", benutzerId: "b2", datum: "2026-12-10", beginn: "08:00", ende: "12:00", pause: 0, soll: 8 },
  ];
  return db;
}
const heute = "2026-12-22";

test("Zeitraum: Monat, Quartal, Jahr, frei; Auswahl relativ zu heute", () => {
  assert.deepEqual(AW.zeitraum("2026-12"), { von: "2026-12-01", bis: "2026-12-31" });
  assert.deepEqual(AW.zeitraum("2028-02"), { von: "2028-02-01", bis: "2028-02-29" });
  assert.deepEqual(AW.zeitraum("2026-Q4"), { von: "2026-10-01", bis: "2026-12-31" });
  assert.deepEqual(AW.zeitraum("2026"), { von: "2026-01-01", bis: "2026-12-31" });
  assert.deepEqual(AW.zeitraum({ von: "2026-03-05", bis: "" }), { von: "2026-03-05", bis: "" });
  assert.deepEqual(AW.zeitraumWahl("2027-01-15").map((w) => w.id), ["2027-01", "2026-12", "2027-Q1", "2026-Q4", "2027", "2026"]);
});

test("Dezember: Umsatz, Zahlungseingang, offene Posten, Auftragseingang und -bestand", () => {
  const a = AW.auswertung(stand(), AW.zeitraum("2026-12"), heute);
  // Umsatz netto: Schlussrechnung nur mit dem Rest (2800) + Abschlag 3000 + 150 − 150 (Storno) + 180
  assert.deepEqual([a.umsatz, a.rechnungen], [5980, 5]);
  // Zahlungseingang: nur Geld im Dezember, Skonto ist kein Eingang
  assert.equal(a.zahlungseingang, 3332.04);
  // offen (Stichtag): RE-3 ganz (3570), RE-6 Rest (214,20 − 100); überfällig ist nur RE-3
  assert.deepEqual([a.offen, a.ueberfaellig], [3684.2, 3570]);
  assert.deepEqual(a.auftragseingang, { anzahl: 2, wert: 10150 });
  // Bestand: laufende Aufträge abzüglich schon Berechnetem: Küche 10000 − 3000, Kleinauftrag 150 − 180 → 0
  assert.deepEqual(a.auftragsbestand, { anzahl: 2, wert: 7000 });
  assert.deepEqual(a.monate, [{ id: "2026-12", name: "2026-12", betrag: 5980, anzahl: 5 }]);
});

test("Dezember: Angebotsquote nach Anzahl und Wert, Ergebnis, Durchlaufzeit", () => {
  const a = AW.auswertung(stand(), AW.zeitraum("2026-12"), heute);
  assert.deepEqual(a.angebote, { gesendet: 3, wert: 15000, beauftragt: 1, beauftragtWert: 10000, abgelehnt: 1, quote: 33, quoteWert: 67 });
  assert.deepEqual([a.ergebnis.anzahl, a.ergebnis.netto, a.ergebnis.ergebnis, a.ergebnis.geplant, a.ergebnis.quote, a.ergebnis.stundenIst], [1, 4000, 700, 900, 17.5, 34]);
  assert.deepEqual(a.ergebnis.projekte.map((p) => [p.nr, p.kunde]), [["2026-001", "Erika Beispiel"]]);
  // Anfrage → Rechnung: Schrank 02.11. → 15.12. = 43 Tage, Tür 08.12. → 11.12. = 3 Tage (die stornierte Rechnung zählt nicht)
  assert.deepEqual([a.durchlauf.anzahl, a.durchlauf.schnitt, a.durchlauf.projekte.map((p) => p.tage)], [2, 23, [43, 3]]);
});

test("Dezember: Stunden je Person gegen Anwesenheit, Kunden, Projektarten", () => {
  const a = AW.auswertung(stand(), AW.zeitraum("2026-12"), heute);
  // Anna: 8 Std. auf Projekten (die 3 Std. ohne Projekt zählen nicht), anwesend 8 + 8 (Urlaub ist keine Anwesenheit)
  assert.deepEqual(a.stunden, [{ name: "Anna", produktiv: 8, anwesend: 16, quote: 50 }, { name: "Ben", produktiv: 1.5, anwesend: 4, quote: 38 }]);
  // Kunde aus dem Projekt; die alte ID eines zusammengeführten Kunden findet den heutigen
  assert.deepEqual(a.kunden.map((k) => [k.name, k.betrag, k.anzahl]), [["Hausverwaltung Muster", 3000, 1], ["Erika Beispiel", 2980, 4]]);
  assert.deepEqual(a.arten.map((k) => [k.name, k.betrag]), [["Auftrag", 5800], ["Kleinauftrag / Reparatur", 180]]);
});

test("Jahr und leerer Zeitraum; Storno in einem anderen Monat zieht dort ab", () => {
  const db = stand();
  const jahr = AW.auswertung(db, AW.zeitraum("2026"), heute);
  assert.equal(jahr.umsatz, 7180);
  assert.equal(jahr.zahlungseingang, 4760.04);
  assert.deepEqual(jahr.monate.map((m) => [m.id, m.betrag]), [["2026-11", 1200], ["2026-12", 5980]]);
  assert.deepEqual([jahr.angebote.gesendet, jahr.angebote.beauftragt, jahr.angebote.quote], [4, 2, 50]);
  db.rechnungen.find((r) => r.id === "r5").datum = "2027-01-04";
  assert.equal(AW.auswertung(db, AW.zeitraum("2026-12"), heute).umsatz, 6130);
  assert.equal(AW.auswertung(db, AW.zeitraum("2027-01"), "2027-01-31").umsatz, -150);
  const leer = AW.auswertung(standard(), AW.zeitraum("2026-12"), heute);
  assert.deepEqual([leer.umsatz, leer.rechnungen, leer.angebote.quote, leer.durchlauf.schnitt, leer.stunden, leer.kunden], [0, 0, null, null, [], []]);
});

test("Balken und CSV: jeder Monat des Zeitraums, deutsche Zahlen, keine fremden Zeichen im SVG", () => {
  const a = AW.auswertung(stand(), AW.zeitraum("2026-Q4"), heute), reihe = AW.monatsReihe(a);
  assert.deepEqual(reihe.map((m) => [m.id, m.betrag]), [["2026-10", 0], ["2026-11", 1200], ["2026-12", 5980]]);
  const svg = AW.monatsBalkenSvg(reihe, (n) => n + " €");
  assert.equal((svg.match(/<rect /g) || []).length, 3);
  assert.match(svg, /^<svg class="ausw-svg"/);
  assert.ok(!/<script|on\w+=/.test(svg));
  assert.equal(AW.monatsBalkenSvg([], String), "");
  const csv = AW.auswertungCsv(a);
  assert.match(csv, /Umsatz netto;7180,00;6/);
  assert.match(csv, /Hausverwaltung Muster;3000,00;1/);
  assert.match(csv, /2026-001 Einbauschrank;Erika Beispiel;4000,00/);
});
