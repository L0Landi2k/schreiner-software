import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as R from "../js/rechnen.js";
import * as E from "../js/erkennen.js";

function betrieb() {
  const db = standard();
  db.lieferanten[0].email = "bestellung@kloepfer.de";
  db.materialien.find((m) => m.id === "band").artnr = "71B3550";
  const kunde = (id, name, ort = "Haar") => ({ id, nr: id, anrede: "", name, firma: "", strasse: "", plz: "", ort, telefon: "", email: name.split(" ")[0].toLowerCase() + "@example.org", notiz: "" });
  db.kunden = [kunde("k1", "Petra Meier"), kunde("k2", "Hans Huber", "München"), kunde("k3", "Jörg Schäfer")];
  const projekt = (id, nr, titel, kundeId, status, erstellt, eingabe) => ({ id, nr, titel, kundeId, status, erstellt, rabatt: 0, notizen: "", montageTermin: "", tags: [], positionen: [{ id: "pos" + id, titel, stueck: 1, eingabe, zeilen: R.moebelZeilen(db, eingabe) }] });
  const schrank = { typId: "einbauschrank", breite: 2000, hoehe: 2400, tiefe: 600, korpusMat: "sp-weiss", frontMat: "", oberflaeche: "", tueren: 4, schubkaesten: 0, fachboeden: 8, montage: true, planung: true };
  db.projekte = [
    projekt("pA", "2026-001", "Küche", "k1", "Auftrag", "2026-03-01", { ...schrank, typId: "kueche", korpusMat: "sp-eiche" }),
    projekt("pB", "2026-002", "Einbauschrank Flur", "k2", "Auftrag", "2026-04-01", schrank),
    projekt("pC", "2025-014", "Garderobe", "k1", "Abgeschlossen", "2025-09-10", { ...schrank, typId: "garderobe" }),
    projekt("pD", "2026-003", "Badmöbel", "k3", "Anfrage", "2026-05-01", { ...schrank, typId: "bad", korpusMat: "sp-anthrazit" }),
  ];
  return db;
}
const LS = `Klöpfer Holz GmbH & Co. KG
Lieferschein Nr. 4711-223   Datum 12.06.2026
Kommission: Meier Küche
Pos  Artikel                                   Menge
1    Egger H1180 ST37 Eiche Halifax natur 19 mm 2800x2070    4 Platten
2    ABS Kante Eiche Halifax 23x1                  75 lfm
3    Spanplatte W1000 ST9 Weiss 19mm 2800 x 2070   3 Pl
Vielen Dank für Ihren Auftrag`;

test("Lieferschein: Lieferant, Nummer, Datum, Kommission und Artikel werden erkannt", () => {
  const db = betrieb();
  const g = E.lieferscheinLesen(db, LS);
  assert.equal(g.lieferantId, "kloepfer");
  assert.equal(g.nummer, "4711-223");
  assert.equal(g.datum, "2026-06-12");
  assert.deepEqual(g.projekte, ["pA"]);
  assert.deepEqual(g.zeilen.map((z) => z.materialId), ["sp-eiche", "kante-eiche", "sp-weiss"]);
  assert.ok(Math.abs(g.zeilen[0].menge - 4 * 5.796) < 0.01); // Platten → m²
  assert.equal(g.zeilen[1].menge, 75);
  assert.ok(g.zeilen.every((z) => z.sicher));
});

test("Zuordnung ohne Bestellung: Material landet beim Auftrag, der es kalkuliert hat", () => {
  const db = betrieb();
  const z = E.zuordnen(db, E.lieferscheinLesen(db, LS));
  assert.equal(z[0].projektId, "pA"); // Eiche Halifax nur in der Küche Meier
  assert.equal(z[1].projektId, "pA");
  assert.equal(z[2].projektId, "pB"); // weiße Spanplatte braucht nur der Schrank Huber (Garderobe ist abgeschlossen)
  assert.ok(z.every((x) => x.sicher));
});

test("Zuordnung mit Bestellung und Lieferstand im Projekt", () => {
  const db = betrieb();
  const pA = db.projekte[0];
  const bedarf = R.materialBedarf(db, pA).find((b) => b.material.id === "sp-eiche");
  db.bestellungen = [{ id: "b1", nr: "BE-2026-0001", art: "Bestellung", lieferantId: "kloepfer", projektId: "pA", datum: "2026-06-01", status: "bestellt", zeilen: [{ id: "z1", materialId: "sp-eiche", name: "x", menge: bedarf.bestellen, einheit: "m²", geliefert: 0 }] }];
  assert.equal(E.lieferstand(db, pA).find((x) => x.material.id === "sp-eiche").status, "bestellt");
  const z = E.zuordnen(db, E.lieferscheinLesen(db, "Lieferschein 99881\nIhre Bestellung BE-2026-0001\nEgger H1180 Eiche Halifax 19mm  2 Platten"));
  assert.equal(z[0].zeileId, "z1");
  db.bestellungen[0].zeilen[0].geliefert = z[0].menge;
  const st = E.lieferstand(db, pA).find((x) => x.material.id === "sp-eiche");
  assert.equal(st.status, bedarf.platten > 2 ? "teilweise" : "geliefert");
  db.bestellungen[0].zeilen[0].geliefert = bedarf.bestellen;
  assert.equal(E.lieferstand(db, pA).find((x) => x.material.id === "sp-eiche").status, "geliefert");
});

test("Lieferstand: aus dem Lager genommene Ware gilt als da und zählt nicht als fehlend", () => {
  const db = betrieb();
  const pA = db.projekte[0];
  for (const m of db.materialien) m.bestand = 1000;
  assert.ok(E.lieferstand(db, pA).every((x) => x.status === "vorrätig"));
  pA.entnahme = Object.fromEntries(R.materialBedarf(db, pA).map((b) => [b.material.id, b.ausLager]));
  pA.entnommen = true;
  for (const m of db.materialien) m.bestand = 0; // Lager danach leer
  assert.ok(E.lieferstand(db, pA).every((x) => x.status === "entnommen"));
  assert.deepEqual(E.lieferQuote(db, pA), { gesamt: 0, da: 0 });
});

test("Artikelnummer schlägt Text; Unbekanntes wird nicht geraten", () => {
  const db = betrieb();
  const g = E.lieferscheinLesen(db, "Seefelder Lieferschein LS-55012\n10 Stk  Art. 71B3550 Scharnier\n3 Stk Irgendwas völlig anderes\nBlum Legrabox pure M 500 mm   4 Set");
  assert.deepEqual(g.zeilen.map((z) => [z.materialId, z.menge]), [["band", 10], ["legrabox", 4]]);
  assert.equal(g.lieferantId, "seefelder");
  // Positionsnummer vor einem Wort mit M ist keine Menge in Metern
  const h = E.lieferscheinLesen(db, "4  Möbelgriff Edelstahl 160 mm   5 Stk\n2 Multiplex Birke 18 mm 1 Platte");
  assert.equal(h.zeilen[0].menge, 5);
  assert.ok(Math.abs(h.zeilen[1].menge - 3.125) < 0.01);
});

test("E-Mails werden vorsortiert", () => {
  const db = betrieb();
  assert.deepEqual(E.mailEinordnen(db, { von: "versand@kloepfer.de", vonName: "Klöpfer", betreff: "Ihr Lieferschein 4711" }), { art: "Lieferschein", lieferantId: "kloepfer", kundeId: "", projektId: "" });
  assert.equal(E.mailEinordnen(db, { von: "rechnung@wuerth.com", vonName: "Würth", betreff: "Rechnung 123" }).art, "Rechnung");
  const k = E.mailEinordnen(db, { von: "petra@example.org", vonName: "Petra Meier", betreff: "Frage zur Küche 2026-001" });
  assert.deepEqual([k.art, k.kundeId, k.projektId], ["Kunde", "k1", "pA"]);
  assert.equal(E.mailEinordnen(db, { von: "news@firma.de", vonName: "X", betreff: "Newsletter Juni" }).art, "Werbung");
});

test("Suche: Meier, Meier 2026, Küche Meier, Schreibweisen", () => {
  const db = betrieb();
  const ids = (q) => E.suchen(db, q).flatMap((g) => g.treffer.filter((t) => t.typ === "Projekt").map((t) => t.id)).sort();
  let g = E.suchen(db, "Meier");
  assert.equal(g[0].kunde.id, "k1");
  assert.equal(g[0].treffer[0].typ, "Kunde");
  assert.deepEqual(ids("Meier"), ["pA", "pC"]);
  assert.deepEqual(ids("Meier 2026"), ["pA"]);
  assert.deepEqual(ids("2025 meier"), ["pC"]);
  assert.deepEqual(ids("Küche Meier"), ["pA"]);
  assert.deepEqual(ids("kueche meyer"), ["pA"]); // Umlaut und Schreibweise egal
  assert.deepEqual(ids("Maier Garderobe"), ["pC"]);
  assert.deepEqual(ids("Schaefer"), ["pD"]);
  assert.deepEqual(ids("einbauschrank"), ["pB"]);
  assert.deepEqual(ids("schrank huber"), ["pB"]);
  assert.deepEqual(ids("Halifax"), []); // Material steht nicht im Projekttext …
  assert.ok(E.suchen(db, "Halifax").some((x) => x.treffer.some((t) => t.typ === "Material"))); // … wird aber als Material gefunden
  assert.deepEqual(E.suchen(db, "gibtesnicht"), []);
});

test("Tags und Verknüpfungen", () => {
  const db = betrieb();
  db.projekte[0].tags = ["Altbau"];
  assert.deepEqual(E.alleTags(db, db.projekte[0]), ["Altbau", "Küchenzeile", "2026"]);
  assert.deepEqual(E.suchen(db, "altbau")[0].treffer.map((t) => t.id), ["pA"]);
  const v = E.verknuepfungen(db, db.projekte[0]);
  assert.equal(v[0].typ, "Kunde");
  assert.ok(v.some((x) => x.typ === "Projekt" && x.titel === "Garderobe"));
});

test("Gescannter Beleg wird dem Projekt zugeordnet", () => {
  const db = betrieb();
  let z = E.belegZuordnen(db, { art: "Rechnung", absender: "Würth", kommission: "Meyer Küche", text: "Rechnung 4711" });
  assert.deepEqual([z.lieferantId, z.projektId, z.sicher], ["wuerth", "pA", true]);
  z = E.belegZuordnen(db, { art: "Quittung", absender: "Baumarkt", text: "Projekt 2026-002 Silikon" });
  assert.deepEqual([z.projektId, z.sicher], ["pB", true]);
  z = E.belegZuordnen(db, { art: "Quittung", absender: "Baumarkt", kunde: "Huber", text: "" });
  assert.deepEqual([z.projektId, z.sicher], ["pB", true]);
  z = E.belegZuordnen(db, { art: "Quittung", absender: "Baumarkt", text: "Schrauben" });
  assert.deepEqual([z.projektId, z.sicher], ["", false]);
});
