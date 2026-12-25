import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { standard } from "../js/standard.js";
import * as R from "../js/rechnen.js";
import * as A from "../js/ablauf.js";
import { csvLesen, xlsxLesen } from "../js/tabelle.js";

let n = 0;
const nid = () => "x" + ++n;
function projekt(db, status = "Anfrage", extra = {}) {
  const b = db.bausteine.find((x) => x.id === "b-einbau-1m");
  const p = { id: nid(), nr: "2026-001", titel: "Schrank", status, positionen: [A.positionAusBaustein(db, b, nid)], aufmass: [], ...extra };
  db.projekte.push(p);
  return p;
}

test("Bausteine: jeder Standard-Baustein ergibt eine Position mit Preis", () => {
  const db = standard();
  for (const b of db.bausteine) {
    const pos = A.positionAusBaustein(db, b, nid);
    assert.ok(pos.zeilen.length > 0, b.name + " hat Zeilen");
    assert.ok(R.positionRechnen(db, pos).gesamt > 0, b.name + " hat einen Preis");
    for (const z of pos.zeilen) assert.ok(z.typ === "frei" || (z.typ === "material" ? R.findeMaterial(db, z.ref) : R.findeLeistung(db, z.ref)), b.name + ": " + z.ref + " existiert");
  }
  // Rundreise: Position → Baustein → Position behält den Preis
  const pos = A.positionAusBaustein(db, db.bausteine[0], nid);
  pos.zeilen[0].menge += 1;
  const b2 = A.bausteinAusPosition(pos, "Eigene", nid);
  const pos2 = A.positionAusBaustein(db, b2, nid);
  assert.equal(R.positionRechnen(db, pos2).gesamt, R.positionRechnen(db, pos).gesamt);
  assert.notEqual(pos2.zeilen[0].id, pos.zeilen[0].id);
});

test("Angebot: gesendet, Wiedervorlage fällig, nachgefasst, beauftragt", () => {
  const db = standard();
  const p = projekt(db, "Angebot", { angebotNr: "AN-2026-0001" });
  assert.equal(A.angebotsStand(db, p, "2026-12-01").stand, "entwurf");
  A.angebotGesendet(db, p, "2026-12-01");
  assert.equal(p.angebotInfo.wiedervorlage, "2026-12-08");
  assert.equal(A.angebotsStand(db, p, "2026-12-05").stand, "gesendet");
  const f = A.angebotsStand(db, p, "2026-12-10");
  assert.equal(f.stand, "faellig");
  assert.match(f.text, /2 Tagen/);
  A.nachgefasst(db, p, "2026-12-10");
  assert.equal(p.angebotInfo.wiedervorlage, "2026-12-24");
  assert.equal(A.angebotsStand(db, p, "2026-12-11").stand, "gesendet");
  p.status = "Auftrag";
  assert.equal(A.angebotsStand(db, p, "2026-12-11").stand, "angenommen");
});

test("Nächster Schritt folgt dem Ablauf vom Aufmaß bis zum Abschluss", () => {
  const db = standard();
  const k = { heute: "2026-12-09", bestellungen: [], rechnungen: [], aufgaben: [] };
  const p = { id: "p", nr: "1", titel: "T", status: "Anfrage", positionen: [], aufmass: [] };
  assert.equal(A.naechsterSchritt(db, p, k).text, "Aufmaß erfassen");
  assert.equal(A.naechsterSchritt(db, p, k).aktion, "aufmassNeu");
  p.aufmass.push({ id: "a" });
  assert.equal(A.naechsterSchritt(db, p, k).aktion, "aufmassKalk");
  p.positionen.push(A.positionAusBaustein(db, db.bausteine[5], nid));
  assert.equal(A.naechsterSchritt(db, p, k).aktion, "angebotSenden");
  A.angebotGesendet(db, p, "2026-12-01");
  assert.equal(A.naechsterSchritt(db, p, k).aktion, "nachfassen");
  p.status = "Auftrag";
  assert.equal(A.naechsterSchritt(db, p, { ...k, zuBestellen: 3 }).aktion, "bestellen");
  assert.equal(A.naechsterSchritt(db, p, { ...k, bestellungen: [{ art: "Bestellung", status: "offen", nr: "BE-1" }] }).aktion, "bestellungSenden");
  db.werte.abschlagAb = 0;
  assert.equal(A.naechsterSchritt(db, p, k).tab, "rechnung");
  assert.equal(A.naechsterSchritt(db, p, { ...k, rechnungen: [{ art: "Abschlagsrechnung" }] }).status, "Fertigung");
  // Lagerware wird vor der Fertigung für den Auftrag ausgebucht (ein Tipp), erst danach geht es weiter
  assert.equal(A.naechsterSchritt(db, p, { ...k, rechnungen: [{ art: "Abschlagsrechnung" }], imLager: 2 }).aktion, "entnehmen");
  p.status = "Fertigung";
  assert.equal(A.naechsterSchritt(db, p, { ...k, lieferQuote: { da: 1, gesamt: 3 } }).text, "Ware fehlt noch");
  assert.equal(A.naechsterSchritt(db, p, k).aktion, "termin");
  p.montageTermin = "2026-12-20";
  assert.equal(A.naechsterSchritt(db, p, k).status, "Montage");
  p.status = "Montage";
  assert.equal(A.naechsterSchritt(db, p, k).tab, "abnahme");
  p.abnahme = { unterschrieben: true };
  assert.equal(A.naechsterSchritt(db, p, { ...k, aufgaben: [{ erledigt: false }] }).text, "Mängel beheben");
  assert.equal(A.naechsterSchritt(db, p, k).text, "Rechnung stellen");
  assert.equal(A.naechsterSchritt(db, p, { ...k, rechnungen: [{ art: "Abschlagsrechnung" }] }).text, "Schlussrechnung stellen");
  assert.equal(A.naechsterSchritt(db, p, { ...k, rechnungen: [{ art: "Schlussrechnung" }] }).status, "Abgeschlossen");
  // ohne Abschläge heißt die Rechnung über alles schlicht „Rechnung“: Auch sie schließt den Auftrag ab
  assert.equal(A.naechsterSchritt(db, p, { ...k, rechnungen: [{ art: "Rechnung" }] }).status, "Abgeschlossen");
});

test("Nachtrag: Änderungen nach dem Auftrag werden eigene Positionen statt stiller Preisänderung", () => {
  const db = standard();
  const p = projekt(db, "Auftrag");
  const vorher = R.projektRechnen(db, p).netto;
  A.auftragFesthalten(db, p, "2026-12-01");
  assert.equal(A.nachtragPruefen(db, p).differenz, 0);
  p.positionen[0].zeilen.find((z) => z.typ === "leistung").menge += 2; // mehr Arbeit
  p.positionen.push(A.positionAusBaustein(db, db.bausteine.find((b) => b.id === "b-tuer-weiss"), nid)); // neue Tür
  const pr = A.nachtragPruefen(db, p);
  assert.equal(pr.geaendert.length, 1);
  assert.equal(pr.neu.length, 1);
  assert.ok(pr.differenz > 0);
  const nachher = R.projektRechnen(db, p).netto;
  assert.equal(A.nachtragAusweisen(db, p, "2026-12-05", nid), 2);
  assert.equal(A.nachtragPruefen(db, p).differenz, 0);
  assert.equal(R.projektRechnen(db, p).netto, nachher); // Summe bleibt, aber getrennt ausgewiesen
  assert.equal(R.projektRechnen(db, p).positionen[0].gesamt, vorher); // ursprüngliche Position im Projekt unverändert
  assert.equal(p.positionen.filter((x) => x.nachtrag).length, 2);
});

test("Bestellvorschlag: Aufträge abzüglich Lager und schon Bestelltem, je Lieferant", () => {
  const db = standard();
  for (const m of db.materialien) { m.bestand = 0; m.mindest = 0; }
  const p1 = projekt(db, "Auftrag"), p2 = projekt(db, "Fertigung");
  projekt(db, "Angebot"); // zählt nicht
  const v = A.bestellvorschlag(db);
  const alle = v.flatMap((g) => g.zeilen);
  const platte = alle.find((z) => z.material.id === "sp-weiss");
  assert.ok(platte.platten >= 1);
  assert.deepEqual(platte.projekte.map((x) => x.id), [p1.id, p2.id]);
  assert.ok(v.every((g) => g.zeilen.every((z) => (z.material.lieferant || "") === g.lieferantId)));
  // Lagerbestand deckt die Bänder → keine Bänder im Vorschlag
  db.materialien.find((m) => m.id === "band").bestand = 1000;
  assert.ok(!A.bestellvorschlag(db).flatMap((g) => g.zeilen).some((z) => z.material.id === "band"));
  // p1 hat bestellt → nur noch Bedarf von p2
  const bedarf1 = A.offenerBedarf(db, p1);
  db.bestellungen.push({ id: "b", projektId: p1.id, art: "Bestellung", status: "bestellt", zeilen: bedarf1.map((x) => ({ materialId: x.material.id, menge: x.menge })) });
  assert.equal(A.offenerBedarf(db, p1).length, 0);
  const neu = A.bestellvorschlag(db).flatMap((g) => g.zeilen).find((z) => z.material.id === "sp-weiss");
  assert.deepEqual(neu.projekte.map((x) => x.id), [p2.id]);
  // Mindestbestand ohne Auftrag
  db.projekte = [];
  const m = db.materialien.find((x) => x.id === "bodentraeger"); m.mindest = 100; m.bestand = 20;
  const z = A.bestellvorschlag(db).flatMap((g) => g.zeilen).find((x) => x.material.id === "bodentraeger");
  assert.equal(z.menge, 180);
  assert.equal(z.grund, "Mindestbestand");
});

test("Skizze: Striche werden zu einem SVG-Pfad", () => {
  assert.equal(A.pfad([[1, 2, 3, 4, 5, 6], [7, 8]]), "M1 2L3 4L5 6M7 8l0.1 0.1");
  assert.equal(A.pfad([]), "");
});

test("Import: Kunden aus Tabellen mit üblichen Überschriften, Dubletten übersprungen", () => {
  const zeilen = csvLesen("Kd-Nr.;Anrede;Vorname;Nachname;Straße;PLZ;Ort;Telefon;E-Mail\n4711;Hr.;Hans;Meier;Hauptstr. 1;85540;Haar;089 1;h@m.de\n4712;Frau;Eva;Huber;;85540;Haar;;\n4711;Herr;Hans;Meier;Hauptstr. 1;85540;Haar;;\n");
  const r = A.kundenAusTabelle(zeilen, [{ name: "Eva Huber", plz: "85540" }]);
  assert.equal(r.kunden.length, 1);
  assert.equal(r.doppelt, 2);
  assert.deepEqual({ ...r.kunden[0] }, { altNr: "4711", anrede: "Herr", name: "Hans Meier", firma: "", strasse: "Hauptstr. 1", plz: "85540", ort: "Haar", telefon: "089 1", email: "h@m.de", notiz: "" });
  assert.ok(A.kundenAusTabelle([["Spalte A", "Spalte B"], ["x", "y"]]).fehler);
});

/** Minimale .xlsx-Datei bauen (ZIP mit deflate), wie Excel sie schreibt. */
function zip(dateien) {
  const teile = [], verz = [];
  let pos = 0;
  for (const [name, text] of Object.entries(dateien)) {
    const roh = Buffer.from(text), daten = deflateRawSync(roh), nb = Buffer.from(name);
    const lokal = Buffer.alloc(30); lokal.writeUInt32LE(0x04034b50, 0); lokal.writeUInt16LE(8, 8); lokal.writeUInt32LE(daten.length, 18); lokal.writeUInt32LE(roh.length, 22); lokal.writeUInt16LE(nb.length, 26);
    const z = Buffer.alloc(46); z.writeUInt32LE(0x02014b50, 0); z.writeUInt16LE(8, 10); z.writeUInt32LE(daten.length, 20); z.writeUInt32LE(roh.length, 24); z.writeUInt16LE(nb.length, 28); z.writeUInt32LE(pos, 42);
    teile.push(lokal, nb, daten); verz.push(z, nb);
    pos += 30 + nb.length + daten.length;
  }
  const v = Buffer.concat(verz), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(dateien).length, 8); e.writeUInt16LE(Object.keys(dateien).length, 10); e.writeUInt32LE(v.length, 12); e.writeUInt32LE(pos, 16);
  return new Uint8Array(Buffer.concat([...teile, v, e]));
}

test("Excel: erstes Blatt mit geteilten Texten, Zahlen und Lücken", async () => {
  const datei = zip({
    "xl/sharedStrings.xml": `<sst><si><t>Name</t></si><si><t>Ort</t></si><si><t>Müller &amp; Söhne</t></si><si><r><t>Ha</t></r><r><t>ar</t></r></si></sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>42.5</v></c><c r="C2" t="s"><v>3</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Inline</t></is></c></row></sheetData></worksheet>`,
  });
  assert.deepEqual(await xlsxLesen(datei), [["Name", "", "Ort"], ["Müller & Söhne", "42.5", "Haar"], ["Inline"]]);
});

test("Nachtrag: Rundung beim Stückpreis löst keinen Dauer-Nachtrag aus, die Summe bleibt richtig", () => {
  const db = standard();
  const p = { id: nid(), nr: "2026-009", titel: "Regal", status: "Auftrag", positionen: [{ id: "r1", titel: "Regal", stueck: 1, preisManuell: 100, eingabe: null, zeilen: [] }] };
  A.auftragFesthalten(db, p, "2026-12-01");
  p.positionen[0].stueck = 3; // 100 € lassen sich nicht glatt durch 3 teilen
  assert.equal(A.nachtragPruefen(db, p).differenz, 200);
  assert.equal(A.nachtragAusweisen(db, p, "2026-12-05", nid), 1);
  assert.equal(R.projektRechnen(db, p).netto, 300);
  const danach = A.nachtragPruefen(db, p);
  assert.equal(danach.offen, 0); // nicht erneut als geändert gemeldet
  assert.equal(A.nachtragAusweisen(db, p, "2026-12-06", nid), 0);
  assert.equal(p.positionen.length, 2);
});

test("Nachtrag: entfallene Position wird als Minderung ausgewiesen, nicht still abgezogen", () => {
  const db = standard();
  const p = projekt(db, "Auftrag");
  p.positionen.push({ id: "t1", titel: "Fensterbank", stueck: 1, preisManuell: 250, eingabe: null, zeilen: [] });
  A.auftragFesthalten(db, p, "2026-12-01");
  const beauftragt = R.projektRechnen(db, p).netto;
  p.positionen = p.positionen.filter((x) => x.id !== "t1");
  const pr = A.nachtragPruefen(db, p);
  assert.equal(pr.entfallen.length, 1);
  assert.equal(pr.entfallen[0].titel, "Fensterbank");
  assert.equal(pr.differenz, -250);
  assert.equal(pr.offen, 1);
  assert.equal(A.nachtragAusweisen(db, p, "2026-12-05", nid), 1);
  const minderung = p.positionen.at(-1);
  assert.equal(minderung.preisManuell, -250);
  assert.ok(minderung.nachtrag);
  assert.equal(p.positionen.at(-2).id, "t1"); // beauftragte Position steht wieder da
  assert.equal(R.projektRechnen(db, p).netto, Math.round((beauftragt - 250) * 100) / 100);
  assert.equal(R.projektRechnen(db, { ...p, positionen: p.positionen.filter((x) => !x.nachtrag) }).netto, beauftragt);
  assert.equal(A.nachtragPruefen(db, p).offen, 0);
  // gleicht sich eine Mehrung mit einer Minderung aus, bleibt die Abweichung trotzdem sichtbar
  const q = { id: nid(), nr: "2026-010", titel: "Tausch", status: "Auftrag", positionen: [{ id: "a", titel: "A", stueck: 1, preisManuell: 100, eingabe: null, zeilen: [] }, { id: "b", titel: "B", stueck: 1, preisManuell: 100, eingabe: null, zeilen: [] }] };
  A.auftragFesthalten(db, q, "2026-12-01");
  q.positionen[0].preisManuell = 150; q.positionen[1].preisManuell = 50;
  assert.equal(A.nachtragPruefen(db, q).differenz, 0);
  assert.equal(A.nachtragPruefen(db, q).offen, 2);
});

test("Bestellvorschlag: gelieferte Ware eines laufenden Auftrags wird nicht für andere Aufträge verplant", () => {
  const db = standard();
  for (const m of db.materialien) { m.bestand = 0; m.mindest = 0; }
  const p1 = projekt(db, "Fertigung");
  // p1 hat alles bestellt und geliefert bekommen: die Ware liegt im Lagerbestand
  const zeilen = A.offenerBedarf(db, p1).map((x) => ({ materialId: x.material.id, menge: x.menge, geliefert: x.menge }));
  db.bestellungen.push({ id: "b1", projektId: p1.id, art: "Bestellung", status: "geliefert", zeilen });
  for (const z of zeilen) db.materialien.find((m) => m.id === z.materialId).bestand = z.menge;
  assert.equal(A.bestellvorschlag(db).length, 0);
  const p2 = projekt(db, "Auftrag"); // gleicher Schrank noch einmal
  const v = A.bestellvorschlag(db).flatMap((g) => g.zeilen);
  assert.ok(v.length > 0);
  assert.ok(v.every((z) => z.projekte.every((x) => x.id === p2.id)));
  assert.ok(v.some((z) => z.material.id === "sp-weiss"));
  // nach der Entnahme für p1 ist nichts mehr reserviert (und der Bestand ausgebucht)
  assert.ok(A.reservierterBestand(db).get("sp-weiss") > 0);
  p1.entnommen = true;
  for (const z of zeilen) db.materialien.find((m) => m.id === z.materialId).bestand = 0;
  assert.equal(A.reservierterBestand(db).size, 0);
});

test("Nächster Schritt: verweigerte Abnahme führt nicht zur Schlussrechnung", () => {
  const db = standard();
  const p = projekt(db, "Montage", { abnahme: { unterschrieben: true, ergebnis: "nein" } });
  const s = A.naechsterSchritt(db, p, { heute: "2026-12-09", rechnungen: [], aufgaben: [{ erledigt: false }] });
  assert.equal(s.text, "Abnahme wiederholen");
  assert.equal(s.tab, "abnahme");
  p.abnahme = { unterschrieben: true, ergebnis: "ohne" };
  assert.equal(A.naechsterSchritt(db, p, { heute: "2026-12-09", rechnungen: [], aufgaben: [] }).text, "Rechnung stellen");
});

test("Import: Kundennummer wird nicht als Name gelesen, PLZ behält die führende Null", () => {
  assert.deepEqual(A.spaltenErkennen(["Kundennr", "Firma", "Straße", "PLZ", "Ort"]), { firma: 1, strasse: 2, plz: 3, ort: 4, nr: 0 });
  const r = A.kundenAusTabelle([["Kundennr", "Firma", "PLZ", "Ort", "Telefonnummer"], ["17", "Holzbau Nord", "1067", "Dresden", "0351 1"]]);
  assert.equal(r.kunden[0].name, "");
  assert.equal(r.kunden[0].firma, "Holzbau Nord");
  assert.equal(r.kunden[0].altNr, "17");
  assert.equal(r.kunden[0].plz, "01067");
  assert.equal(r.kunden[0].telefon, "0351 1");
});

test("Shop: Artikel-Link aus der Vorlage, sonst Startseite; Schnellerfassung mit Platten als Stück", () => {
  const l = { shopUrl: "https://shop.example/", shopArtikel: "https://shop.example/search/?text={suche}" };
  assert.equal(A.shopLink(l, { artnr: "12 34", name: "Platte" }), "https://shop.example/search/?text=12%2034");
  assert.equal(A.shopLink(l, { artnr: "", name: "Egger W1000" }), "https://shop.example/search/?text=Egger%20W1000");
  assert.equal(A.shopLink({ ...l, shopArtikel: "https://shop.example/p/{artnr}" }, { artnr: "", name: "X" }), "https://shop.example/");
  assert.equal(A.shopLink({ shopUrl: "" }, { artnr: "1" }), "");
  const zeilen = [{ material: { artnr: "A1" }, menge: 11.59, platten: 2 }, { material: { artnr: "B2" }, menge: 2.5, platten: null }, { material: { artnr: "" }, menge: 1 }];
  assert.equal(A.schnellerfassung(zeilen), "A1\t2\nB2\t2,5");
});
