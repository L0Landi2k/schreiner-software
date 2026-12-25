// Belege festschreiben: Auftrag eingefroren, Nachtrag, Angebots-Fassung, Rechnungen, Firmendaten, Eingabegrenzen.
import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as R from "../js/rechnen.js";
import * as A from "../js/ablauf.js";
import * as B from "../js/belege.js";

let n = 0;
const nid = () => "b" + ++n;
const f = { euro: R.euro, fmt: R.fmt };
const kunde = { id: "k1", nr: "10001", anrede: "Frau", name: "Karin Huber", firma: "", strasse: "Weg 1", plz: "85540", ort: "Haar", email: "k@example.org" };
/** Projekt mit zwei Positionen (Einbauschrank × 2, Tür × 1) und An- und Abfahrt. */
function auftrag(db, stueck = 2) {
  const p = { id: nid(), nr: "2026-001", titel: "Schrank", status: "Angebot", kundeId: "k1", rabatt: 0, angebotNr: "AN-2026-0001", angebotDatum: "2026-12-01", positionen: [A.positionAusBaustein(db, db.bausteine.find((x) => x.id === "b-einbau-1m"), nid), A.positionAusBaustein(db, db.bausteine.find((x) => x.id === "b-tuer-weiss"), nid)], anfahrt: { km: 20, minuten: 25, quelle: "hand", fahrten: R.fahrtenSchnell(db) } };
  p.positionen[0].stueck = stueck;
  db.projekte.push(p);
  return p;
}
const werteAendern = (db) => { db.werte.stundensatz = 88; db.werte.stundensatzMontage = 88; for (const m of db.materialien) m.preis = Math.round(m.preis * 120) / 100; };

test("Auftrag: Stundensatz und Materialpreise ändern den beauftragten Preis nicht mehr", () => {
  const db = standard(), p = auftrag(db);
  const vorher = R.projektRechnen(db, p);
  A.auftragFesthalten(db, p, "2026-12-01");
  werteAendern(db);
  const e = R.projektRechnen(db, p);
  assert.equal(e.netto, vorher.netto);
  assert.deepEqual(e.positionen.map((x) => [x.einzel, x.gesamt, x.menge]), vorher.positionen.map((x) => [x.einzel, x.gesamt, x.stueck]));
  assert.ok(e.positionen.every((x) => x.fest && x.heuteGesamt > x.gesamt), "mit heutigen Werten wäre es mehr, das wird nur angezeigt");
  assert.ok(e.lohn > vorher.lohn, "Kosten rechnen mit dem heutigen Stand (Nachkalkulation)");
  assert.deepEqual(A.nachtragPruefen(db, p), { geaendert: [], neu: [], entfallen: [], differenz: 0, offen: 0 });
  // ohne Auftrag rechnet dasselbe Projekt neu
  delete p.auftragStand;
  assert.ok(R.projektRechnen(db, p).netto > vorher.netto);
});

test("Auftrag: Änderung an der Position selbst gilt weiter als Nachtrag", () => {
  const db = standard(), p = auftrag(db);
  A.auftragFesthalten(db, p, "2026-12-01");
  const alt = R.projektRechnen(db, p).positionen[0].gesamt;
  p.positionen[0].zeilen.find((z) => z.typ === "leistung").menge += 2;
  const pr = A.nachtragPruefen(db, p);
  assert.equal(pr.geaendert.length, 1);
  assert.ok(pr.differenz > 0);
  assert.equal(pr.geaendert[0].alt, alt);
  // Texte und Maße sind keine Preisänderung
  const q = auftrag(standard());
  const db2 = standard(); db2.projekte.push(q);
  A.auftragFesthalten(db2, q, "2026-12-01");
  q.positionen[0].titel = "Anderer Titel"; q.positionen[0].beschreibung = "neu";
  assert.equal(A.nachtragPruefen(db2, q).offen, 0);
});

test("Nachtrag bei mehr Stück: Ursprungsposition bleibt, Nachtrag ist die Mehrmenge zum beauftragten Stückpreis", () => {
  const db = standard(), p = auftrag(db);
  p.anfahrt.aus = true; // wie im Prüfbericht: ohne Anfahrt, 2 × Einzelpreis
  A.auftragFesthalten(db, p, "2026-12-01");
  const x0 = R.projektRechnen(db, p).positionen[0], einzel = x0.einzel, nettoAlt = R.projektRechnen(db, p).netto;
  werteAendern(db); // darf den Nachtrag nicht verteuern
  p.positionen[0].stueck = 3;
  const pr = A.nachtragPruefen(db, p);
  assert.equal(pr.differenz, einzel);
  assert.equal(A.nachtragAusweisen(db, p, "2026-12-10", nid), 1);
  const e = R.projektRechnen(db, p);
  const [ursprung, nachtrag] = e.positionen;
  assert.deepEqual([ursprung.menge, ursprung.einzel, ursprung.gesamt], [2, einzel, 2 * einzel]);
  assert.deepEqual([nachtrag.menge, nachtrag.einzel, nachtrag.gesamt], [1, einzel, einzel]);
  assert.equal(nachtrag.position.nachtrag, "2026-12-10");
  assert.match(nachtrag.position.beschreibung, /1 Stück zusätzlich gegenüber dem Auftrag vom 01\.12\.2026/);
  assert.equal(e.netto, nettoAlt + einzel);
  assert.equal(ursprung.stueck, 3, "Material und Zeit rechnen mit drei Stück");
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
  // Schlussrechnung zeigt 2 × Einzelpreis und den Nachtrag 1 × Einzelpreis
  const s = B.schlussDaten(p, e, [], f);
  assert.deepEqual(s.daten.positionen.slice(0, 2).map((x) => [x.menge, x.einzel, x.gesamt]), [[2, einzel, 2 * einzel], [1, einzel, einzel]]);
  // noch ein Stück mehr: nur der Unterschied zum geklärten Stand wird gemeldet
  p.positionen[0].stueck = 4;
  assert.equal(A.nachtragPruefen(db, p).differenz, einzel);
  A.nachtragAusweisen(db, p, "2026-12-11", nid);
  assert.equal(R.projektRechnen(db, p).netto, nettoAlt + 2 * einzel);
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
});

test("Weniger Stück: Minderung als eigene Position, Ursprungsposition wie beauftragt", () => {
  const db = standard(), p = auftrag(db, 3);
  p.anfahrt.aus = true;
  A.auftragFesthalten(db, p, "2026-12-01");
  const einzel = R.projektRechnen(db, p).positionen[0].einzel, netto = R.projektRechnen(db, p).netto;
  p.positionen[0].stueck = 2;
  A.nachtragAusweisen(db, p, "2026-12-10", nid);
  const e = R.projektRechnen(db, p);
  assert.deepEqual([e.positionen[0].menge, e.positionen[0].gesamt], [3, 3 * einzel]);
  assert.deepEqual([e.positionen[1].menge, e.positionen[1].einzel], [1, -einzel]);
  assert.match(e.positionen[1].position.titel, /^Minderung zu/);
  assert.equal(e.netto, netto - einzel);
});

test("Geänderte Zeilen: Differenz als Nachtrag; spätere Preisänderungen verschieben nichts mehr", () => {
  const db = standard(), p = auftrag(db);
  A.auftragFesthalten(db, p, "2026-12-01");
  const alt = R.projektRechnen(db, p).positionen[0];
  p.positionen[0].zeilen.find((z) => z.typ === "leistung").menge += 2;
  const diff = A.nachtragPruefen(db, p).differenz;
  A.nachtragAusweisen(db, p, "2026-12-10", nid);
  werteAendern(db);
  const e = R.projektRechnen(db, p);
  assert.deepEqual([e.positionen[0].menge, e.positionen[0].einzel, e.positionen[0].gesamt], [alt.stueck, alt.einzel, alt.gesamt]);
  assert.equal(e.positionen[1].gesamt, diff);
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
});

test("Abweichung nicht berechnen: Preis bleibt wie beauftragt, Material rechnet mit dem neuen Stand", () => {
  const db = standard(), p = auftrag(db);
  A.auftragFesthalten(db, p, "2026-12-01");
  const netto = R.projektRechnen(db, p).netto;
  p.positionen[0].stueck = 3;
  const weg = p.positionen.pop(); // Tür gelöscht
  assert.equal(A.nachtragPruefen(db, p).offen, 2);
  assert.equal(A.nachtragVerwerfen(db, p, "2026-12-10"), 2);
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
  assert.equal(R.projektRechnen(db, p).netto, netto);
  assert.equal(p.positionen.filter((x) => x.nachtrag).length, 0);
  assert.equal(p.positionen.at(-1).id, weg.id);
});

test("Gelöschte Position als Nachtrag: kommt mit Menge und Einzelpreis des Auftrags zurück, darunter die Minderung", () => {
  const db = standard(), p = auftrag(db);
  A.auftragFesthalten(db, p, "2026-12-01");
  const alt = R.projektRechnen(db, p), a0 = alt.positionen[0];
  p.positionen.shift();
  A.nachtragAusweisen(db, p, "2026-12-10", nid);
  const e = R.projektRechnen(db, p);
  const zurueck = e.positionen.find((x) => x.position.id === a0.position.id);
  assert.deepEqual([zurueck.menge, zurueck.einzel, zurueck.gesamt], [a0.stueck, a0.einzel, a0.gesamt]);
  assert.equal(e.netto, R.projektRechnen(db, { ...p, positionen: p.positionen.filter((x) => x.id !== a0.position.id && !x.nachtrag), auftragStand: p.auftragStand }).netto);
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
});

test("Anfahrt vervielfacht sich nach dem Auftrag nicht mit der Stückzahl", () => {
  const db = standard(), p = auftrag(db, 1);
  p.positionen.pop();
  A.auftragFesthalten(db, p, "2026-12-01");
  const a = R.projektRechnen(db, p);
  const fahrt = a.anfahrt.verteilt;
  assert.ok(fahrt > 0);
  p.positionen[0].stueck = 4;
  assert.equal(R.projektRechnen(db, p).anfahrt.verteilt, fahrt, "nur Stückzahl geändert");
  p.positionen[0].zeilen[0].menge += 1; // auch der Inhalt geändert: heutige Werte, Anfahrt bleibt ein Betrag
  const e = R.projektRechnen(db, p);
  assert.ok(Math.abs(e.anfahrt.verteilt - fahrt) <= 4 * R.zahl(db.werte.rundung), `Anfahrt ${e.anfahrt.verteilt} statt ${fahrt}`);
  assert.ok(e.anfahrt.verteilt < 2 * fahrt);
});

test("Anfahrt: „verteilt“ ist, was nach der Preisrundung wirklich im Netto steckt", () => {
  for (const rundung of [10, 5, 1, 0]) {
    const db = standard(); db.werte.rundung = rundung;
    const p = auftrag(db);
    const mit = R.projektRechnen(db, p);
    const ohne = R.projektRechnen(db, { ...p, anfahrt: { ...p.anfahrt, aus: true } });
    assert.equal(mit.anfahrt.verteilt, Math.round((mit.netto - ohne.netto) * 100) / 100, "Rundung " + rundung);
  }
});

test("Aufträge von vor dem Einfrieren (ohne fest) rechnen wie bisher", () => {
  const db = standard(), p = auftrag(db);
  A.auftragFesthalten(db, p, "2026-12-01");
  delete p.auftragStand.fest;
  const vorher = R.projektRechnen(db, p).netto;
  werteAendern(db);
  const e = R.projektRechnen(db, p);
  assert.ok(e.netto > vorher && e.positionen.every((x) => !x.fest));
  // Ausweisen über den Preis von Hand wie früher
  A.nachtragAusweisen(db, p, "2026-12-10", nid);
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
  assert.equal(R.projektRechnen(db, p).netto, e.netto);
});

test("Eingaben: freie Zeile mit Menge 0, negative Werte, Preis von Hand, Stückzahl, Rundung", () => {
  const db = standard();
  assert.equal(R.zeileRechnen(db, { typ: "frei", menge: 0, stunden: 2, betrag: 10 }).summe, 0);
  assert.equal(R.zeileRechnen(db, { typ: "frei", stunden: 2 }).lohn, 2 * db.werte.stundensatz, "ohne Menge gilt 1");
  assert.equal(R.zeileRechnen(db, { typ: "frei", menge: "", stunden: 2 }).lohn, 2 * db.werte.stundensatz);
  assert.equal(R.zeileRechnen(db, { typ: "frei", menge: -3, stunden: 2 }).summe, 0);
  assert.equal(R.zeileRechnen(db, { typ: "frei", menge: 1, stunden: -2 }).summe, 0);
  assert.equal(R.zeileRechnen(db, { typ: "material", ref: db.materialien[0].id, menge: -5 }).summe, 0);
  const hand = R.positionRechnen(db, { stueck: 3, preisManuell: 33.333, zeilen: [] });
  assert.deepEqual([hand.einzel, hand.gesamt], [33.33, 99.99]);
  assert.deepEqual([0.5, 1, "2,5", 2.4, 0, -3, "", "x"].map(R.stueckZahl), [1, 1, 3, 2, 1, 1, 1, 1]);
  assert.equal(R.positionRechnen(db, { stueck: 2.5, preisManuell: 10, zeilen: [] }).stueck, 3);
  for (const [schritt, betrag, soll] of [[0.05, 12.33, 12.35], [0.1, 12.31, 12.4], [0.05, 0.07, 0.1], [5, 1001, 1005], [0, 12.345, 12.35]]) {
    db.werte.rundung = schritt;
    assert.equal(R.runden(db, betrag), soll);
  }
});

test("Angebots-Fassung: hält Positionen, Summen, Texte und Firma fest; Abweichung wird erkannt", () => {
  const db = standard(), p = auftrag(db);
  p.rabatt = 5;
  const fassung = JSON.parse(JSON.stringify(B.angebotFassung(db, p, kunde, { heute: "2026-12-02", id: "f1", wie: "per E-Mail" })));
  const e = R.projektRechnen(db, p);
  assert.deepEqual([fassung.netto, fassung.mwst, fassung.brutto, fassung.rabatt, fassung.rabattProzent], [e.netto, e.mwst, e.brutto, e.rabatt, 5]);
  assert.deepEqual(fassung.positionen[0], { titel: p.positionen[0].titel, beschreibung: p.positionen[0].beschreibung, menge: 2, einzel: e.positionen[0].einzel, gesamt: e.positionen[0].gesamt });
  assert.deepEqual([fassung.art, fassung.nr, fassung.datum, fassung.gueltigBis, fassung.gesendet, fassung.id], ["Angebot", "AN-2026-0001", "2026-12-01", "2026-12-31", "2026-12-02", "f1"]);
  assert.equal(fassung.firma.name, db.firma.name);
  assert.equal(fassung.texte.anrede, "Sehr geehrte Frau Huber,");
  assert.ok(!Object.values(fassung.texte).join(" ").includes("{"), "Platzhalter sind gefüllt");
  assert.equal(B.angebotAbweichung(fassung, B.angebotFassung(db, p, kunde, {})).abweichend, false);
  werteAendern(db); db.firma.name = "Andere GmbH"; db.texte.angebotSchluss = "Neu";
  const jetzt = B.angebotFassung(db, p, kunde, {});
  const ab = B.angebotAbweichung(fassung, jetzt);
  assert.ok(ab.abweichend && ab.betrag > 0 && ab.betrag === Math.round((jetzt.brutto - fassung.brutto) * 100) / 100);
  assert.equal(fassung.firma.name, standard().firma.name, "die Fassung selbst bleibt");
  p.angebotFassungen = [fassung];
  assert.equal(B.letzteFassung(p).id, "f1");
  assert.equal(B.letzteFassung({}), null);
});

test("Nachtragsangebot: nur die Nachtrags-Positionen und genau eine Einleitung mit Bezug auf den Auftrag", () => {
  const db = standard(), p = auftrag(db);
  A.auftragFesthalten(db, p, "2026-12-01");
  p.positionen[0].stueck = 3;
  A.nachtragAusweisen(db, p, "2026-12-10", nid);
  const a = B.angebotFassung(db, p, kunde, { nachtrag: true });
  assert.deepEqual([a.art, a.nr, a.positionen.length], ["Nachtragsangebot", "AN-2026-0001-N", 1]);
  assert.equal(a.texte.einleitung, "zu unserem Auftrag vom 01.12.2026 bieten wir Ihnen folgende zusätzliche bzw. geänderte Leistungen an:");
  assert.ok(!a.texte.einleitung.includes("Anfrage"));
});

test("Firmendaten: Pflichtangaben, Zeilen ohne leere Trenner, Logo als Verweis", () => {
  const db = standard();
  assert.deepEqual(B.firmaFehlt(db.firma), ["Bankverbindung (IBAN)"]);
  assert.deepEqual(B.firmaFehlt({ name: "X", strasse: "a", plz: "1", ort: "b", iban: "DE1" }), ["Steuernummer oder USt-IdNr."]);
  assert.deepEqual(B.firmaFehlt({ ...db.firma, iban: "DE12" }), []);
  assert.deepEqual(B.firmaFehlt(undefined).length, 4);
  const z = B.firmaZeilen({ name: "Muster GmbH", strasse: "Weg 1", plz: "85540", ort: "Haar", telefon: undefined, email: null, bank: "", iban: undefined });
  const alles = JSON.stringify(z);
  assert.ok(!/undefined|null|IBAN|Tel\.|Fax| · "|" · /.test(alles), alles);
  assert.equal(z.absender, "Muster GmbH · Weg 1 · 85540 Haar");
  assert.deepEqual(z.fuss, [["Weg 1", "85540 Haar"], [], []]);
  assert.equal(B.firmaZeilen({ ...db.firma, iban: "DE12", bank: "Bank", bic: "" }).fuss[2].at(-1), "Bank · IBAN DE12");
  const leer = B.firmaZeilen({});
  assert.deepEqual([leer.name, leer.kopf, leer.absender, leer.fuss], ["", [], "", [[], [], []]]);
  // Logo: Adresse direkt, hochgeladenes Logo über seine Kennung
  assert.deepEqual(B.firmaStand(db.firma).logo, { art: "url", url: db.firma.logoUrl });
  const mitLogo = { ...db.firma, logo: "data:image/png;base64,AAAA" };
  const stand = B.firmaStand(mitLogo);
  assert.equal(stand.logo.art, "upload");
  assert.ok(JSON.stringify(stand).length < 1200, "das Bild selbst liegt nicht am Beleg");
  assert.equal(B.logoZuStand(stand, mitLogo), mitLogo.logo);
  assert.equal(B.logoZuStand(stand, { ...mitLogo, logo: "data:image/png;base64,BBBB" }), "", "anderes Logo: lieber keins als ein falsches");
  assert.equal(B.textFuellen("bis {faellig} in {zahlungsziel} Tagen", {}), "bis  in  Tagen");
});

test("Rechnung: Rechenweg, Firma, Texte und Zahlungsziel stehen fest an der Rechnung", () => {
  const db = standard(); db.firma.iban = "DE12 3456"; db.firma.bank = "Testbank";
  const p = auftrag(db);
  const e = R.projektRechnen(db, p);
  const a = B.abschlagDaten(p, e.netto, 40, [], f);
  assert.equal(a.betrag, Math.round(e.netto * 40) / 100);
  const r1 = B.rechnungBauen(db, { id: "r1", nr: "RE-2026-0001", art: "Abschlagsrechnung", projekt: p, kunde, heute: "2026-12-05", leistungsdatum: "2026-12-05", daten: a.daten });
  assert.deepEqual([r1.netto, r1.restNetto, r1.mwst, r1.brutto], [a.betrag, a.betrag, Math.round(a.betrag * 19) / 100, Math.round((a.betrag + Math.round(a.betrag * 19) / 100) * 100) / 100]);
  assert.deepEqual([r1.datum, r1.faelligAm, r1.leistungsdatum, r1.zahlungszielTage, r1.projektNr, r1.angebotNr, r1.bezahltAm, r1.storniert], ["2026-12-05", "2026-12-19", "", 14, "2026-001", "AN-2026-0001", "", false]);
  assert.match(r1.positionen[0].titel, /^1\. Abschlag \(40 %\) auf den Auftrag „Schrank“$/);
  assert.equal(B.rechnungSicht(db, r1).abschlagHinweis, "Abschlag auf noch zu erbringende Leistung.");
  assert.match(r1.texte.hinweis, /bis zum 19\.12\.2026 ohne Abzug/);
  assert.equal(r1.firma.iban, "DE12 3456");
  // zu viel Abschlag, falscher Prozentsatz
  assert.match(B.abschlagDaten(p, e.netto, 70, [r1], f).fehler, /mehr berechnet als die Auftragssumme/);
  assert.match(B.abschlagDaten(p, e.netto, 0, [], f).fehler, /Prozentsatz/);
  assert.match(B.abschlagDaten(p, 0, 40, [], f).fehler, /Prozentsatz/);
  // Schlussrechnung zieht den Abschlag ab
  p.rabatt = 10;
  const e2 = R.projektRechnen(db, p);
  const s = B.schlussDaten(p, e2, [r1], f);
  assert.equal(s.art, "Schlussrechnung");
  assert.equal(B.schlussDaten(p, e2, [], f).art, "Rechnung");
  const r2 = B.rechnungBauen(db, { id: "r2", nr: "RE-2026-0002", art: s.art, projekt: p, kunde, heute: "2026-12-20", leistungsdatum: "2026-12-18", daten: s.daten });
  assert.equal(r2.positionen.at(-1).titel, "Nachlass 10 %");
  assert.equal(Math.round(r2.positionen.reduce((x, y) => x + y.gesamt, 0) * 100) / 100, e2.netto);
  assert.deepEqual([r2.netto, r2.restNetto, r2.leistungsdatum], [e2.netto, Math.round((e2.netto - r1.netto) * 100) / 100, "2026-12-18"]);
  assert.deepEqual(r2.abzuege, [{ nr: "RE-2026-0001", datum: "2026-12-05", netto: r1.netto }]);
  assert.match(B.schlussDaten(p, { ...e2, netto: r1.netto - 1 }, [r1], f).fehler, /Abschläge sind höher/);
  // Nachdruck: Firma, Texte und Zahlungsziel ändern sich, die Rechnung nicht
  const vorher = JSON.stringify(B.rechnungSicht(db, r2));
  Object.assign(db.firma, { name: "Andere GmbH", iban: "DE99", strasse: "Neu 1" }); db.texte.rechnungSchluss = "Anders"; db.werte.zahlungszielTage = 30;
  assert.equal(JSON.stringify(B.rechnungSicht(db, r2)), vorher);
  assert.equal(B.rechnungSicht(db, r2).firma.iban, "DE12 3456");
  // alte Rechnung ohne festgehaltene Firma: aktueller Stand wie bisher; alter Abschlag mit Leistungsdatum zeigt es weiter
  const alt = { ...r1, leistungsdatum: "2026-12-05" }; delete alt.firma; delete alt.texte;
  const sicht = B.rechnungSicht(db, alt);
  assert.deepEqual([sicht.firma.name, sicht.texte.schluss, sicht.leistungsdatum, sicht.abschlagHinweis], ["Andere GmbH", "Anders", "2026-12-05", ""]);
  // Storno: Vorzeichen gedreht, eigene Nummer, Firma vom Tag des Stornos
  const st = B.stornoBauen(db, { ...r2, versendet: "2026-12-20" }, { id: "r3", nr: "RE-2026-0003", heute: "2026-12-22" });
  assert.deepEqual([st.art, st.nr, st.stornoVon, st.netto, st.brutto, st.restNetto, st.datum, st.storniert, st.versendet], ["Stornorechnung", "RE-2026-0003", "RE-2026-0002", -r2.netto, -r2.brutto, -r2.restNetto, "2026-12-22", false, undefined]);
  assert.equal(st.abzuege[0].netto, -r1.netto);
  assert.ok(st.positionen.every((x, i) => x.gesamt === -r2.positionen[i].gesamt));
  assert.equal(st.firma.name, "Andere GmbH");
  assert.equal(B.rechnungSicht(db, st).texte.einleitung, B.STORNO_EINLEITUNG);
  assert.equal(r2.positionen[0].gesamt > 0, true, "die Rechnung selbst bleibt unberührt");
});

test("Termin und Zahlung: Bis vor Datum, Bezahlt vor Rechnungsdatum", () => {
  assert.equal(B.terminFehler({ titel: "Montage", datum: "2026-12-10", bis: "2026-12-12" }), "");
  assert.equal(B.terminFehler({ titel: "Montage", datum: "2026-12-10", bis: "" }), "");
  assert.match(B.terminFehler({ titel: "Montage", datum: "2026-12-10", bis: "2026-12-09" }), /vor dem Datum/);
  assert.match(B.terminFehler({ titel: " ", datum: "2026-12-10" }), /Titel und Datum/);
  assert.equal(B.bezahltFehler({ datum: "2026-12-10" }, "2026-12-10"), "");
  assert.equal(B.bezahltFehler({ datum: "2026-12-10" }, ""), "");
  assert.match(B.bezahltFehler({ datum: "2026-12-10" }, "2026-12-09"), /vor dem Rechnungsdatum \(10\.12\.2026\)/);
});
