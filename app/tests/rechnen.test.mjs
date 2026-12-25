import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as R from "../js/rechnen.js";

const nah = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test("Leistungspreis folgt Stundensatz, Material und Verschleiß", () => {
  const db = standard();
  const l = R.findeLeistung(db, "klar1"); // 12 min, 1,50 € Material, 0,80 € Schleifmittel
  nah(R.leistungsPreis(db, l).preis, (12 / 60) * 80 + 2.3 * 1.15);
  l.minuten = 35;
  l.verschleiss = 2;
  nah(R.leistungsPreis(db, l).preis, (35 / 60) * 80 + 3.5 * 1.15);
  db.werte.stundensatz = 90;
  nah(R.leistungsPreis(db, l).preis, (35 / 60) * 90 + 3.5 * 1.15);
});

test("Montage rechnet mit dem Montagesatz, Fremdleistung mit Fremdzuschlag", () => {
  const db = standard();
  db.werte.stundensatzMontage = 70;
  nah(R.leistungsPreis(db, R.findeLeistung(db, "montagestunde")).preis, 70);
  nah(R.leistungsPreis(db, R.findeLeistung(db, "lack-fremd")).preis, 45 * 1.12);
});

test("Materialpreis: Einkauf + Verschnitt + Materialzuschlag", () => {
  const db = standard();
  nah(R.materialPreis(db, R.findeMaterial(db, "sp-weiss")), 9.5 * 1.3 * 1.15);
});

test("Position: Kleinmaterial, Gewinn, Rundung, Stückzahl, Handpreis", () => {
  const db = standard();
  const pos = { stueck: 2, zeilen: [{ typ: "material", ref: "sp-weiss", menge: 10 }, { typ: "leistung", ref: "regie", menge: 5 }] };
  const p = R.positionRechnen(db, pos);
  const mat = 10 * 9.5 * 1.3 * 1.15;
  nah(p.material, mat * 1.03);
  nah(p.lohn, 400);
  nah(p.selbstkosten, mat * 1.03 + 400);
  assert.equal(p.einzel % 5, 0);
  assert.ok(p.einzel >= p.selbstkosten * 1.1 && p.einzel < p.selbstkosten * 1.1 + 5);
  assert.equal(p.gesamt, p.einzel * 2);
  db.werte.gewinnImStundensatz = true;
  const q = R.positionRechnen(db, pos);
  assert.ok(q.gewinn < p.gewinn);
  nah(q.gewinn, mat * 1.03 * 0.1);
  assert.equal(R.positionRechnen(db, { ...pos, preisManuell: 999 }).gesamt, 1998);
});

test("Fehlende Verweise brechen nichts", () => {
  const db = standard();
  const p = R.positionRechnen(db, { zeilen: [{ typ: "material", ref: "gibt-es-nicht", menge: 3 }, { typ: "leistung", ref: "x", menge: 1 }, { typ: "frei", name: "Glaser", stunden: 2, betrag: 100, menge: 1 }] });
  nah(p.lohn, 160);
  nah(p.material, 115);
  assert.equal(p.zeilen[0].fehlt, true);
});

test("Bänderregel und Vorschlag aus Maßen", () => {
  const db = standard();
  assert.equal(R.baenderJeTuer(db, 800), 2);
  assert.equal(R.baenderJeTuer(db, 2400), 5);
  const typ = db.moebeltypen.find((t) => t.id === "einbauschrank");
  assert.deepEqual(R.vorschlag(db, typ, 3000, 2500), { korpusse: 3, tueren: 5, fachboeden: 15 });
});

test("Einbauschrank 3,0 × 2,5 m landet im marktüblichen Bereich", () => {
  const db = standard();
  const eingabe = { typId: "einbauschrank", breite: 3000, hoehe: 2500, tiefe: 600, korpusMat: "sp-weiss", frontMat: "", oberflaeche: "", tueren: 5, schubkaesten: 0, fachboeden: 15, grifflos: false, montage: true, planung: true };
  const zeilen = R.moebelZeilen(db, eingabe);
  const p = R.positionRechnen(db, { stueck: 1, zeilen });
  // Richtwert Schreiner: 1.000–3.000 € je laufendem Meter
  assert.ok(p.einzel > 3000 && p.einzel < 9000, `Preis ${p.einzel}`);
  const band = zeilen.find((z) => z.ref === "band");
  assert.equal(band.menge, 25);
  assert.ok(!zeilen.some((z) => z.ref === "anfahrt"), "Fahrt steckt nicht mehr in den Zeilen, sondern in der An- und Abfahrt");
  // lackierte MDF-Fronten machen es teurer
  const lack = R.positionRechnen(db, { zeilen: R.moebelZeilen(db, { ...eingabe, frontMat: "mdf-lack", oberflaeche: "farbe3" }) });
  assert.ok(lack.einzel > p.einzel + 800);
});

test("Tisch und Innentür nutzen ihre Vorlagen", () => {
  const db = standard();
  const tisch = R.moebelZeilen(db, { typId: "tisch", breite: 2200, tiefe: 950, korpusMat: "eiche-40", oberflaeche: "oel2", planung: false, montage: false });
  nah(tisch.find((z) => z.ref === "eiche-40").menge, 2.09);
  nah(tisch.find((z) => z.ref === "oel2").menge, 4.18);
  const tuer = R.moebelZeilen(db, { typId: "innentuer", planung: false, montage: false });
  assert.equal(tuer.length, 3);
});

test("Projekt: Rabatt, Mehrwertsteuer, Stunden", () => {
  const db = standard();
  const projekt = { rabatt: 5, positionen: [{ stueck: 1, preisManuell: 1000, zeilen: [{ typ: "leistung", ref: "regie", menge: 4 }] }, { stueck: 2, preisManuell: 500, zeilen: [] }] };
  const p = R.projektRechnen(db, projekt);
  assert.equal(p.summe, 2000);
  assert.equal(p.rabatt, 100);
  assert.equal(p.netto, 1900);
  assert.equal(p.mwst, 361);
  assert.equal(p.brutto, 2261);
  assert.equal(p.stunden, 4);
});

test("Materialbedarf: ganze Platten, Lagerbestand wird abgezogen", () => {
  const db = standard();
  const projekt = { positionen: [{ stueck: 2, zeilen: [{ typ: "material", ref: "sp-weiss", menge: 6 }, { typ: "material", ref: "band", menge: 5 }] }] };
  let b = R.materialBedarf(db, projekt);
  const sp = b.find((x) => x.material.id === "sp-weiss");
  nah(sp.bedarf, 15.6); // 12 m² + 30 %
  assert.equal(sp.platten, 3); // 5,796 m² je Platte
  assert.equal(b.find((x) => x.material.id === "band").bestellen, 10);
  R.findeMaterial(db, "sp-weiss").bestand = 6;
  R.findeMaterial(db, "band").bestand = 20;
  b = R.materialBedarf(db, projekt);
  assert.equal(b.find((x) => x.material.id === "sp-weiss").platten, 2);
  assert.equal(b.find((x) => x.material.id === "band").bestellen, 0);
});

test("Materialbedarf: aus dem Lager Entnommenes wird nicht noch einmal bestellt", () => {
  const db = standard();
  const projekt = { positionen: [{ stueck: 1, zeilen: [{ typ: "material", ref: "sp-weiss", menge: 6 }, { typ: "material", ref: "band", menge: 5 }] }] };
  const sp = R.findeMaterial(db, "sp-weiss"), band = R.findeMaterial(db, "band");
  sp.bestand = 20; band.bestand = 3;
  let b = R.materialBedarf(db, projekt);
  assert.equal(b.find((x) => x.material.id === "sp-weiss").bestellen, 0);
  assert.equal(b.find((x) => x.material.id === "band").bestellen, 2);
  // Entnahme wie in der Oberfläche: Bestand sinkt, die Mengen stehen am Auftrag
  projekt.entnahme = Object.fromEntries(b.map((x) => [x.material.id, x.ausLager]));
  projekt.entnommen = true;
  for (const x of b) x.material.bestand -= x.ausLager;
  sp.bestand = 0; // jemand anderes hat den Rest verbraucht: Der Auftrag hat seine Platten trotzdem
  b = R.materialBedarf(db, projekt);
  const s2 = b.find((x) => x.material.id === "sp-weiss"), b2 = b.find((x) => x.material.id === "band");
  assert.equal(s2.bestellen, 0);
  assert.equal(s2.ausLager, 0);
  nah(s2.entnommen, s2.bedarf);
  assert.equal(b2.entnommen, 3);
  assert.equal(b2.bestellen, 2); // nur der Rest fehlt
  // ältere Aufträge ohne Mengen: alles gilt als entnommen
  assert.equal(R.materialBedarf(db, { ...projekt, entnahme: undefined }).every((x) => x.bestellen === 0), true);
  assert.equal(R.entnommenMenge({ entnommen: false, entnahme: { band: 3 } }, "band", 5), 0);
});

test("Standardwerte verweisen nur auf vorhandene Einträge", () => {
  const db = standard();
  const mat = new Set(db.materialien.map((m) => m.id));
  const lst = new Set(db.leistungen.map((l) => l.id));
  const lief = new Set(db.lieferanten.map((l) => l.id));
  for (const m of db.materialien) assert.ok(!m.lieferant || lief.has(m.lieferant), m.name);
  for (const [k, v] of Object.entries(db.regeln)) {
    if (k.startsWith("leistung")) assert.ok(lst.has(v), k);
    else if (typeof v === "string") assert.ok(mat.has(v), k);
  }
  for (const t of db.moebeltypen) for (const v of t.vorlage || []) assert.ok((v.typ === "material" ? mat : lst).has(v.ref), `${t.name}: ${v.ref}`);
  assert.equal(new Set(db.materialien.map((m) => m.id)).size, db.materialien.length);
});

test("zahl liest deutsche Schreibweise mit Tausenderpunkt, Währung und Leerzeichen", async () => {
  const { zahl } = await import("../js/rechnen.js");
  assert.equal(zahl("1.234,56"), 1234.56);
  assert.equal(zahl("12 €"), 12);
  assert.equal(zahl("12,5"), 12.5);
  assert.equal(zahl("1.5"), 1.5);
  assert.equal(zahl("abc"), 0);
});
