// Kleinauftrag: eine Zeile bei der Anfrage, Rechnung nach Aufwand (Ist-Zeit, entnommenes Material, Anfahrt) oder Festpreis.
import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as R from "../js/rechnen.js";
import * as B from "../js/belege.js";
import * as KA from "../js/kleinauftrag.js";
import { ciiXml } from "../js/erechnungAus.js";
import { nachkalkulation } from "../js/planung.js";

let n = 0;
const nid = () => "k" + ++n;
const r2 = (x) => Math.round(x * 100) / 100;
const projekt = (db, extra = {}) => { const p = { id: nid(), nr: "2026-010", titel: "Schranktür richten", art: "klein", status: "Erledigt", kundeId: "k1", positionen: [], aufmass: [], anfahrt: { aus: true }, ...extra }; db.projekte.push(p); return p; };

test("Anfrage: Festpreis, Schätzung oder nichts (dann nach Aufwand)", () => {
  assert.equal(KA.kleinPosition({ titel: "T", stunden: "", material: "", festpreis: "" }, nid), null);
  const fest = KA.kleinPosition({ titel: "Tür richten", festpreis: "95,50" }, nid);
  assert.deepEqual([fest.titel, fest.preisManuell, fest.zeilen.length], ["Tür richten", 95.5, 0]);
  const db = standard(), grob = KA.kleinPosition({ titel: "T", stunden: "1,5", material: "20" }, nid);
  assert.equal(grob.preisManuell, null);
  const e = R.positionRechnen(db, grob);
  assert.equal(e.stundenGesamt ?? e.stunden, 1.5);
  assert.ok(e.gesamt > 20);
  assert.equal(KA.hatFestpreis({ positionen: [fest] }), true);
  assert.equal(KA.hatFestpreis({ positionen: [grob] }), false);
  assert.equal(KA.hatFestpreis({ positionen: [] }), false);
  assert.equal(KA.hatFestpreis({ positionen: [fest, { ...grob, wahl: "optional" }] }), true, "nicht beauftragte Optionen zählen nicht");
});

test("Rechnung nach Aufwand: Ist-Zeit × Stundensatz (aufgerundet), entnommenes Material mit Aufschlag, Anfahrt", () => {
  const db = standard(), w = db.werte, m = db.materialien[0];
  const p = projekt(db, { entnahme: { [m.id]: 2, "gibt-es-nicht": 1 }, anfahrt: { km: 10, minuten: 15, quelle: "hand", fahrten: [{ art: "Montage", anzahl: 1, fahrzeuge: 1, personen: 1 }] } });
  db.zeiten.push({ id: "z1", projektId: p.id, datum: "2026-12-10", person: "A", stunden: 0.8, gruppe: "Montage" }, { id: "z2", projektId: p.id, datum: "2026-12-10", person: "A", stunden: 0.3, gruppe: "Werkstatt" }, { id: "z3", projektId: "anderes", stunden: 5 });
  const v = KA.rechnungVorschlag(db, p), raster = db.regeln.kleinauftrag.rundungMinuten / 60;
  assert.equal(v.art, "aufwand");
  const zeit = v.zeilen.filter((z) => z.einheit === "Std.");
  const gleich = w.stundensatz === w.stundensatzMontage;
  assert.equal(zeit.length, gleich ? 1 : 2);
  assert.equal(r2(zeit.reduce((s, z) => s + z.menge, 0)), gleich ? Math.ceil(1.1 / raster - 1e-9) * raster : Math.ceil(0.3 / raster - 1e-9) * raster + Math.ceil(0.8 / raster - 1e-9) * raster);
  assert.ok(zeit.every((z) => z.einzel === w.stundensatz || z.einzel === w.stundensatzMontage));
  const mat = v.zeilen.find((z) => z.titel === m.name);
  assert.deepEqual([mat.menge, mat.einzel, mat.einheit], [2, r2(m.preis * (1 + w.materialzuschlag / 100)), m.einheit]);
  const fahrt = v.zeilen.find((z) => z.titel === "An- und Abfahrt");
  assert.equal(fahrt.gesamt, R.anfahrtRechnen(db, p.anfahrt).preis);
  assert.equal(v.zeilen.length, zeit.length + 2, "unbekanntes Material und fremde Zeiten fallen weg");
  assert.equal(v.netto, r2(v.zeilen.reduce((s, z) => s + z.gesamt, 0)));
  assert.ok(v.zeilen.every((z) => !z.geschaetzt));
  // ohne Raster wird genau gerechnet
  db.regeln.kleinauftrag.rundungMinuten = 0;
  assert.equal(r2(KA.rechnungVorschlag(db, p).zeilen.filter((z) => z.einheit === "Std.").reduce((s, z) => s + z.menge, 0)), 1.1);
});

test("Rechnung nach Aufwand ohne Buchungen: die Schätzung aus der Anfrage steht da, gekennzeichnet", () => {
  const db = standard(), p = projekt(db);
  p.positionen.push(KA.kleinPosition({ titel: "T", stunden: 2, material: 30 }, nid));
  const v = KA.rechnungVorschlag(db, p);
  assert.deepEqual(v.zeilen.map((z) => [z.titel, !!z.geschaetzt]), [["Arbeitszeit", true], ["Material", true]]);
  assert.equal(v.zeilen[0].menge, 2);
  assert.deepEqual(KA.rechnungVorschlag(db, projekt(db)).zeilen, [], "nichts gebucht, nichts geschätzt: leer (das Fenster bittet um eine Zeile)");
});

test("Festpreis: die Position wie vereinbart, Zeit und Material ändern nichts; Rechnung und E-Rechnung daraus", () => {
  const db = standard(), p = projekt(db);
  p.positionen.push(KA.kleinPosition({ titel: "Wartung Haustür", festpreis: 120 }, nid));
  db.zeiten.push({ id: "z1", projektId: p.id, stunden: 3, gruppe: "Montage" });
  p.entnahme = { [db.materialien[0].id]: 4 };
  const v = KA.rechnungVorschlag(db, p);
  assert.deepEqual([v.art, v.netto, v.zeilen.length, v.zeilen[0].gesamt], ["festpreis", 120, 1, 120]);
  // Fenster → Daten: Summen neu, leere Zeilen weg, ohne Zeile ein Fehler
  const d = KA.rechnungDaten([...v.zeilen, { titel: "", menge: 1, einzel: 5 }, { titel: "Kleinmaterial", menge: "2", einzel: "3,50", einheit: "" }]);
  assert.deepEqual([d.daten.netto, d.daten.positionen.length], [127, 2]);
  assert.ok(KA.rechnungDaten([{ titel: "", menge: 0 }]).fehler);
  // Rechnung festschreiben, Stunden als Einheit in der E-Rechnung
  db.firma.iban = "DE02120300000000202051"; db.firma.steuernummer = "143/123/12345";
  const daten = KA.rechnungDaten([{ titel: "Arbeitszeit", menge: 1.25, einheit: "Std.", einzel: 60 }, { titel: "Scharnier", menge: 2, einheit: "Stk", einzel: 4 }]).daten;
  const r = B.rechnungBauen(db, { id: "r1", nr: "RE-2026-0009", art: "Rechnung", projekt: p, kunde: { id: "k1", name: "Erika Beispiel", strasse: "Weg 1", plz: "85540", ort: "Haar" }, heute: "2026-12-12", leistungsdatum: "2026-12-10", daten });
  assert.deepEqual([r.netto, r.restNetto, r.leistungsdatum, r.positionen[0].einheit], [83, 83, "2026-12-10", "Std."]);
  const xml = ciiXml(r, { format: "zugferd" });
  assert.match(xml, /unitCode="HUR"[^>]*>1\.25/);
  assert.match(xml, /unitCode="C62"[^>]*>2/);
});

test("Nachkalkulation: nach Aufwand abgerechnet zählt als Erlös, was berechnet wurde (Storno abgezogen)", () => {
  const db = standard(), p = projekt(db);
  db.zeiten.push({ id: "z1", projektId: p.id, datum: "2026-12-10", person: "A", stunden: 1, gruppe: "Montage" });
  assert.equal(nachkalkulation(db, p).netto, 0);
  db.rechnungen.push({ id: "r1", projektId: p.id, art: "Rechnung", netto: 150, restNetto: 150, storniert: true }, { id: "r2", projektId: p.id, art: "Stornorechnung", netto: -150, restNetto: -150 }, { id: "r3", projektId: p.id, art: "Rechnung", netto: 200, restNetto: 200 }, { id: "r4", projektId: "anderes", netto: 999, restNetto: 999 });
  const n = nachkalkulation(db, p);
  assert.equal(n.netto, 200);
  assert.ok(n.ergebnis < 200 && n.ergebnis > 0, "Erlös abzüglich der gebuchten Stunde");
  // mit kalkulierter Position bleibt es bei der Kalkulation (wie bisher)
  p.positionen.push(KA.kleinPosition({ titel: "T", festpreis: 120 }, nid));
  assert.equal(nachkalkulation(db, p).netto, 120);
});
