import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { standard } from "../js/standard.js";
import * as P from "../js/preise.js";

const datei = (n) => readFileSync(new URL("./daten/" + n, import.meta.url), "utf8");
const nah = (a, b, eps = 0.001) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test("Zahlen aus Lieferantendateien", () => {
  nah(P.zahlLesen("1.234,56"), 1234.56);
  nah(P.zahlLesen("1234.56"), 1234.56);
  nah(P.zahlLesen("12,5 €"), 12.5);
  nah(P.zahlLesen("1.234"), 1234);
  nah(P.zahlLesen("1,234.50"), 1234.5);
  assert.ok(Number.isNaN(P.zahlLesen("")));
  assert.ok(Number.isNaN(P.zahlLesen("abc")));
});

test("Einheiten aus Datanorm, BMEcat und Shops", () => {
  assert.equal(P.einheitNorm("M2"), "m²");
  assert.equal(P.einheitNorm("MTK"), "m²");
  assert.equal(P.einheitNorm("C62"), "Stk");
  assert.equal(P.einheitNorm("Stück"), "Stk");
  assert.equal(P.einheitNorm("MTR"), "lfm");
  assert.equal(P.einheitNorm("RO"), "Pak");
  assert.equal(P.einheitNorm("PL"), "Platte");
  assert.equal(P.einheitNorm("Fass"), "Fass");
});

test("Datanorm 4: A-, B- und P-Sätze, Cent-Preise, Preiseinheit, Löschung", () => {
  const d = P.datanormLesen(datei("datanorm4.001"));
  assert.equal(d.version, 4);
  assert.match(d.ersteller, /Musterholz/);
  const a = Object.fromEntries(d.artikel.map((x) => [x.artnr, x]));
  nah(a["100200"].preis, 9.9); // P-Satz überschreibt 9,50
  assert.equal(a["100200"].einheit, "m²");
  assert.equal(a["100200"].ean, "4007654321098");
  nah(a["100300"].preis, 47);
  assert.equal(a["100400"].preiseinheit, 100);
  assert.equal(a["100400"].preisart, "liste");
  nah(a["100400"].preis, 520);
  assert.deepEqual(d.geloescht, ["100900"]);
  assert.equal(d.fehler.length, 0);
});

test("Datanorm 5: Preis mit Komma, Preiseinheit als Zahl", () => {
  const d = P.datanormLesen(datei("datanorm5.txt"));
  assert.equal(d.version, 5);
  assert.equal(d.artikel.length, 2);
  nah(d.artikel[0].preis, 4.35);
  assert.equal(d.artikel[0].preiseinheit, 1);
  assert.equal(d.artikel[0].einheit, "Stk");
});

test("BMEcat 2005: Kundenpreis hat Vorrang vor Listenpreis, CDATA und Entities", () => {
  const d = P.bmecatLesen(datei("bmecat.xml"));
  assert.equal(d.version, "2005");
  assert.equal(d.ersteller, "Musterholz GmbH");
  const [mpx, tuer] = d.artikel;
  assert.equal(mpx.artnr, "MH-4410");
  nah(mpx.preis, 33.2);
  assert.equal(mpx.preisart, "netto");
  assert.equal(mpx.einheit, "m²");
  assert.equal(mpx.name, "Multiplex Birke 18 mm & BB/BB");
  assert.equal(mpx.ean, "4001234567890");
  assert.equal(tuer.name, "Innentür Weißlack 860 × 1985");
  nah(tuer.preis, 335);
  assert.equal(tuer.einheit, "Stk");
});

test("CSV: Spalten erkannt, Preiseinheit, Tausenderpunkt, gespeicherte Zuordnung", () => {
  const d = P.preislisteLesen({ text: datei("preisliste.csv"), dateiname: "preisliste.csv" });
  assert.equal(d.format, "csv");
  assert.deepEqual(d.fehler, []);
  assert.equal(d.spalten.artnr, "Art.-Nr.");
  assert.equal(d.spalten.preis, "Ihr Preis (netto)");
  assert.equal(d.spalten.preiseinheit, "Preis je");
  assert.equal(d.artikel[0].artnr, "W-0815");
  assert.equal(d.artikel[1].preiseinheit, 100);
  nah(d.artikel[2].preis, 1234);
  // Zuordnung von Hand: Hersteller nicht lesen, Preis aus anderer Spalte
  const z = P.csvPreiseLesen([["Nr", "Text", "Liste", "Netto"], ["1", "A", "10", "8"]], { artnr: "Nr", preis: "Netto", name: "Text" });
  nah(z.artikel[0].preis, 8);
  const ohne = P.csvPreiseLesen([["Text", "Preis"], ["A", "1"]]);
  assert.match(ohne.fehler[0], /Artikelnummer/);
});

test("Format erkennen", () => {
  assert.equal(P.formatErkennen(datei("datanorm4.001"), "DATANORM.001"), "datanorm");
  assert.equal(P.formatErkennen(datei("datanorm5.txt"), "x.txt"), "datanorm");
  assert.equal(P.formatErkennen(datei("bmecat.xml"), ""), "bmecat");
  assert.equal(P.formatErkennen('{"artikel":[]}'), "json");
  assert.equal(P.formatErkennen("Artikelnummer;Preis\n1;2"), "csv");
});

function testDb() {
  const db = standard();
  const m = (id) => db.materialien.find((x) => x.id === id);
  m("sp-weiss").artnr = "100200";
  Object.assign(m("kante-weiss"), { artnr: "100300", umrechnung: 100, liefereinheit: "Pak" });
  Object.assign(m("band"), { artnr: "100400", lieferant: "kloepfer" });
  m("mdf-roh").artnr = "100500";
  m("rueckwand").artnr = "100600";
  m("sp-eiche").artnr = "999999"; // nicht in der Liste
  m("mdf-lack").artnr = "100900"; // ausgelistet
  return { db, m };
}

test("Abgleich: Umrechnung Platte→m², Rolle→lfm, Listenpreis mit Rabatt, Preissprung zur Prüfung", () => {
  const { db } = testDb();
  const liste = P.datanormLesen(datei("datanorm4.001"));
  const ab = P.preisabgleich(db, "kloepfer", liste, { rabatt: 20 }, 15);
  const z = Object.fromEntries(ab.zeilen.map((x) => [x.materialId, x]));
  nah(z["sp-weiss"].neu, 9.9);
  assert.equal(z["sp-weiss"].status, "geaendert");
  nah(z["kante-weiss"].neu, 0.47);
  nah(z.band.neu, 4.16); // 520 € je 100 Stk, 20 % Rabatt
  nah(z["mdf-roh"].neu, 51.5 / (2.8 * 2.07));
  assert.equal(z.rueckwand.status, "pruefen");
  assert.match(z.rueckwand.grund, /15 %/);
  assert.equal(z["mdf-lack"].status, "geloescht");
  assert.ok(ab.fehlend.some((x) => x.id === "sp-eiche"));
  assert.ok(ab.ohneMaterial.some((a) => a.artnr === "100700"));
  // Rabattgruppe hat Vorrang vor dem allgemeinen Rabatt
  const ab2 = P.preisabgleich(db, "kloepfer", liste, { rabatt: 20, rabattgruppen: { BE: 30 } }, 15);
  nah(ab2.zeilen.find((x) => x.materialId === "band").neu, 3.64);
});

test("Abgleich: nie über den Namen, nur Material dieses Lieferanten, Einheit unklar → prüfen", () => {
  const db = standard();
  db.materialien.find((x) => x.id === "griff").artnr = "W-0815";
  db.materialien.find((x) => x.id === "kleiderstange").artnr = "W-0816"; // lfm vs. Stk
  db.materialien.find((x) => x.id === "sockelfuss").artnr = "W-0817";
  db.materialien.find((x) => x.id === "band").artnr = "W-0815"; // anderer Lieferant: bleibt unberührt
  const liste = P.preislisteLesen({ text: datei("preisliste.csv") });
  const ab = P.preisabgleich(db, "wuerth", liste, {}, 15);
  assert.equal(ab.zeilen.length, 3);
  const z = Object.fromEntries(ab.zeilen.map((x) => [x.materialId, x]));
  nah(z.griff.neu, 6.4);
  assert.equal(z.griff.status, "geaendert");
  assert.equal(z.kleiderstange.status, "pruefen");
  assert.match(z.kleiderstange.grund, /Einheit/);
  assert.equal(z.sockelfuss.status, "pruefen"); // 1.234 € statt 1,10 €
  assert.equal(ab.zeilen.some((x) => x.materialId === "band"), false);
});

test("Übernehmen: Preis, Stand, Quelle und Verlauf (gekürzt)", () => {
  const { db, m } = testDb();
  const ab = P.preisabgleich(db, "kloepfer", P.datanormLesen(datei("datanorm4.001")), { rabatt: 20 }, 15);
  const ok = ab.zeilen.filter((x) => x.status === "geaendert");
  const fertig = P.preiseUebernehmen(db, ok, { datum: "2026-12-10", quelle: "Datanorm Klöpfer", verlaufMax: 2 });
  assert.equal(fertig.length, ok.length);
  nah(m("sp-weiss").preis, 9.9);
  assert.equal(m("sp-weiss").preisStand, "2026-12-10");
  assert.deepEqual(m("sp-weiss").preisVerlauf, [{ datum: "", preis: 9.5, quelle: "" }]);
  P.preiseUebernehmen(db, [{ materialId: "sp-weiss", neu: 10.2 }], { datum: "2027-01-10", quelle: "x", verlaufMax: 2 });
  P.preiseUebernehmen(db, [{ materialId: "sp-weiss", neu: 10.5 }], { datum: "2027-02-10", quelle: "y", verlaufMax: 2 });
  assert.equal(m("sp-weiss").preisVerlauf.length, 2);
  assert.equal(m("sp-weiss").preisVerlauf[1].preis, 10.2);
  assert.equal(m("rueckwand").preis, 6.8); // Prüffall bleibt unverändert
  const prot = P.abrufProtokoll({ id: "a1", quelle: { id: "q1" }, lieferantId: "kloepfer", datum: "2026-12-10", abgleich: ab, uebernommen: fertig });
  assert.equal(prot.geaendert, fertig.length);
  assert.equal(prot.offen, 1);
  assert.equal(prot.ohneMaterial, 1);
});

test("Material aus Katalogartikel, Katalogsuche, Fälligkeit", () => {
  const liste = P.bmecatLesen(datei("bmecat.xml"));
  let n = 0;
  const mat = P.materialAusArtikel(liste.artikel[0], "roggemann", "Platte", () => "neu" + ++n);
  assert.equal(mat.einheit, "m²");
  nah(mat.preis, 33.2);
  assert.equal(mat.artnr, "MH-4410");
  assert.match(mat.name, /Musterwerk/);
  assert.equal(P.katalogSuchen(liste.artikel, "birke multiplex").length, 1);
  assert.equal(P.katalogSuchen(liste.artikel, "tür 860")[0].artnr, "MH-7000");
  assert.equal(P.preisquelleFaellig({ rhythmusTage: 7, letzterAbruf: "2026-12-01" }, "2026-12-08"), true);
  assert.equal(P.preisquelleFaellig({ rhythmusTage: 7, letzterAbruf: "2026-12-02" }, "2026-12-08"), false);
  assert.equal(P.preisquelleFaellig({ rhythmusTage: 0 }, "2026-12-08"), false);
  assert.equal(P.preisquelleFaellig({ rhythmusTage: 7, aktiv: false }, "2026-12-08"), false);
});

test("JSON-Eingang der Server-Schnittstelle", () => {
  const d = P.jsonPreiseLesen(JSON.stringify({ lieferant: "Musterholz", artikel: [{ artnr: "1", preis: "12,5", einheit: "M2" }, { preis: 3 }], geloescht: [9] }));
  assert.equal(d.artikel.length, 1);
  nah(d.artikel[0].preis, 12.5);
  assert.equal(d.artikel[0].einheit, "m²");
  assert.deepEqual(d.geloescht, ["9"]);
  assert.equal(P.jsonPreiseLesen("kaputt").fehler.length, 1);
});

// ---------- Gemeinsame Fälle mit apps/preisimport (Abnahme-Funde) ----------
const FAELLE = JSON.parse(datei("faelle.json"));

test("Gemeinsame Fälle: Zahlen", () => {
  for (const [ein, punkt, soll] of FAELLE.zahlen) {
    const ist = P.zahlLesen(ein, punkt);
    if (soll === null) assert.ok(Number.isNaN(ist), `${ein} → ${ist}`);
    else nah(ist, soll, 1e-9);
  }
});

for (const f of FAELLE.abgleich) {
  test("Gemeinsame Fälle: " + f.name, () => {
    const db = { materialien: structuredClone(f.materialien) };
    const liste = P.preislisteLesen({ text: f.text, format: f.format, quelle: f.quelle || {} });
    const ab = P.preisabgleich(db, "L", liste, f.quelle || {}, f.schwelle ?? 15);
    for (const [mid, [status, neu]] of Object.entries(f.erwartet)) {
      const z = ab.zeilen.find((x) => x.materialId === mid);
      assert.ok(z, `${mid} fehlt`);
      assert.equal(z.status, status, `${mid}: ${z.status} (${z.grund})`);
      if (neu === null) assert.equal(z.neu, null); else nah(z.neu, neu);
    }
  });
}

test("Excel-Zellen: Punkt ist Dezimalzeichen; CSV-Leser: Anführungszeichen nur am Feldanfang", () => {
  const d = P.csvPreiseLesen([["Artikelnummer", "Preis"], ["X", "0.125"]], {}, "netto", true);
  nah(d.artikel[0].preis, 0.125);
  assert.equal(d.artikel[0].pruefen, "");
  const z = P.csvPreiseLesen([["Nr", "Liste", "Ihr Preis"], ["1", "10", "8"]]);
  assert.equal(z.mehrerePreisspalten, true);
  assert.equal(z.spalten.preis, "Ihr Preis");
});

test("Signatur verlangt Bestätigung bei neuer Datei-Art; Rabattgruppen-Text; Werte mit 0", () => {
  const csv = P.preislisteLesen({ text: "Artikelnummer;Preis\n1;2" });
  assert.equal(P.quelleSignatur(csv), "csv:Artikelnummer|Preis|||");
  assert.equal(P.quelleSignatur(P.datanormLesen("A;N;1;00;x;;2;0;STK;100;;;")), "datanorm4?");
  assert.deepEqual(P.rabattgruppenLesen("BE=30; SP1 = 25,5 %\nkaputt"), { BE: 30, SP1: 25.5 });
  assert.equal(P.rabattgruppenText({ BE: 30 }), "BE=30");
  assert.equal(P.wert(0, 15), 0);
  assert.equal(P.wert("", 15), 15);
  const m = { preis: 5, preisVerlauf: [] };
  P.preisSetzen(m, 6, { datum: "2026-12-10", verlaufMax: 0 });
  assert.deepEqual(m.preisVerlauf, []);
});

test("Formaterkennung: CSV mit einzelner A;-Zeile bleibt CSV", () => {
  assert.equal(P.formatErkennen("Kürzel;Text;Preis;Einheit\nA;N;5;Stk\nB2;Text;6;Stk\nC3;Text;7;Stk"), "csv");
  assert.equal(P.formatErkennen("A;N;1;00;x;;2;0;STK;100;;;\nA;N;2;00;y;;2;0;STK;200;;;"), "datanorm");
});
