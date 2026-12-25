// Zahlungen, offene Posten, Mahnwesen, Ausgangsbuch (zahlungen.js) samt Abgleich zweier Geräte und DATEV-Debitoren.
import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as Z from "../js/zahlungen.js";
import * as B from "../js/belege.js";
import * as DV from "../js/datev.js";
import { teamStand, stempeln, zusammenfuehren, uebernehmen, eintraegeVereinen } from "../js/abgleich.js";
import { faelle, grundlage, KUNDE } from "./erechnung_faelle.mjs";

const kopie = (x) => JSON.parse(JSON.stringify(x));
const HEUTE = "2026-12-25";
/** Rechnung über 1.190 € brutto, fällig am 15.12.2026. */
const rechnung = (mehr = {}) => ({ id: "r1", nr: "RE-2026-0001", art: "Rechnung", datum: "2026-12-01", faelligAm: "2026-12-15", projektId: "p1", projektNr: "2026-001", betreff: "Schrank", kunde: { id: "k1", nr: "10001", name: "Karin Huber", firma: "" }, positionen: [{ titel: "Schrank", menge: 1, einzel: 1000, gesamt: 1000 }], netto: 1000, restNetto: 1000, mwstSatz: 19, mwst: 190, brutto: 1190, bezahltAm: "", ...mehr });
const zahlung = (id, betrag, datum = "2026-12-10", art = "Überweisung") => Z.zahlungBauen({ id, datum, betrag, art, wer: "Büro", zeit: datum + "T10:00:00.000Z" });
const regeln = () => standard().regeln;

test("Startwerte: Zahlungsarten, Mahnstufen und E-Rechnung stehen in den Regeln und sind pflegbar", () => {
  const r = regeln();
  assert.deepEqual(r.zahlung.arten, ["Überweisung", "Bar", "Karte", "Skonto", "Sonstiges"]);
  assert.equal(r.mahnung.stufen.length, 3);
  assert.ok(r.mahnung.stufen.every((s) => s.id && s.name && s.text && s.baustein));
  assert.deepEqual(Object.keys(r.erechnung).sort(), ["geschaeft", "privat"]);
  r.zahlung.arten = ["PayPal", " ", "Bar"];
  assert.deepEqual(Z.zahlungsarten(r), ["PayPal", "Bar"]);
});

test("Offener Betrag = Brutto − Zahlungen; ausgeglichen setzt „bezahlt am“ auf die letzte Zahlung", () => {
  const rg = regeln(), r = rechnung();
  let s = Z.rechnungStand(r, rg, HEUTE);
  assert.deepEqual([s.offen, s.status, s.tageUeber, s.ausgeglichen, s.teil], [1190, "überfällig", 10, false, false]);
  assert.equal(Z.rechnungStand(r, rg, "2026-12-15").status, "offen", "am Fälligkeitstag noch nicht überfällig");
  Z.zahlungBuchen(r, zahlung("z1", 500), rg);
  s = Z.rechnungStand(r, rg, HEUTE);
  assert.deepEqual([s.offen, s.gezahlt, s.teil, r.bezahltAm], [690, 500, true, ""]);
  Z.zahlungBuchen(r, zahlung("z2", 690, "2026-12-20"), rg);
  s = Z.rechnungStand(r, rg, HEUTE);
  assert.deepEqual([s.offen, s.ausgeglichen, s.status, s.bezahltAm, r.bezahltAm, s.tageUeber], [0, true, "bezahlt", "2026-12-20", "2026-12-20", 0]);
  assert.equal(r.brutto, 1190, "die Rechnung selbst bleibt unverändert");
});

test("Toleranz: ein Cent-Rest gilt als bezahlt, mehr nicht", () => {
  const rg = regeln(), r = rechnung();
  Z.zahlungBuchen(r, zahlung("z1", 1189.98), rg);
  assert.ok(Z.rechnungStand(r, rg, HEUTE).ausgeglichen && r.bezahltAm === "2026-12-10");
  const r2 = rechnung();
  Z.zahlungBuchen(r2, zahlung("z1", 1189.9), rg);
  assert.deepEqual([Z.rechnungStand(r2, rg, HEUTE).ausgeglichen, Z.rechnungStand(r2, rg, HEUTE).offen, r2.bezahltAm], [false, 0.1, ""]);
  rg.zahlung.toleranz = 0;
  assert.equal(Z.rechnungStand(r, rg, HEUTE).ausgeglichen, false, "Toleranz ist pflegbar");
});

test("Eingaben: Betrag, Datum vor der Rechnung, Zukunft, zu viel, schon bezahlt, storniert", () => {
  const rg = regeln(), r = rechnung();
  const f = (z, x = r) => Z.zahlungFehler(x, z, rg, HEUTE);
  assert.match(f(zahlung("a", 0)), /Betrag über 0/);
  assert.match(f(zahlung("a", -5)), /Betrag über 0/);
  assert.match(f(zahlung("a", 100, "2026-11-30")), /vor dem Rechnungsdatum \(01\.12\.2026\)/);
  assert.match(f(zahlung("a", 100, "2026-12-26")), /Zukunft/);
  assert.match(f(zahlung("a", 1190.5)), /höher als der offene Betrag/);
  assert.equal(f(zahlung("a", 1190)), "");
  assert.match(f(zahlung("a", 10), rechnung({ storniert: true })), /stornierte/);
  assert.match(f(zahlung("a", 10), rechnung({ bezahltAm: "2026-12-05" })), /schon ausgeglichen/);
});

test("Alte Rechnungen mit „bezahlt am“ ohne Zahlungsliste gelten als voll bezahlt und lassen sich zurücknehmen", () => {
  const rg = regeln(), r = rechnung({ bezahltAm: "2026-12-05" });
  const s = Z.rechnungStand(r, rg, HEUTE);
  assert.deepEqual([Z.altBezahlt(r), s.ausgeglichen, s.offen, s.bezahltAm, s.status, s.gezahlt], [true, true, 0, "2026-12-05", "bezahlt", 1190]);
  assert.equal(Z.offenePosten({ rechnungen: [r], kunden: [], regeln: rg }, HEUTE).length, 0);
  assert.equal(Z.bezahltNachziehen({ rechnungen: [r], regeln: rg }), 0, "ohne Zahlungsliste wird nichts angefasst");
  Z.altZuruecknehmen(r, { wer: "Büro", zeit: "2026-12-25T08:00:00.000Z" });
  assert.deepEqual([Z.altBezahlt(r), Z.rechnungStand(r, rg, HEUTE).offen, r.bezahltAm, Z.zahlungenVon(r).length], [false, 1190, "", 0]);
});

test("Löschen hinterlässt einen Vermerk und öffnet die Rechnung wieder", () => {
  const rg = regeln(), r = rechnung();
  Z.zahlungBuchen(r, zahlung("z1", 1190), rg);
  assert.equal(r.bezahltAm, "2026-12-10");
  Z.zahlungLoeschen(r, "z1", { wer: "Büro", zeit: "2026-12-11T09:00:00.000Z" }, rg);
  assert.deepEqual(r.zahlungen, [{ id: "z1", geloescht: "2026-12-11T09:00:00.000Z", geloeschtVon: "Büro" }]);
  assert.deepEqual([r.bezahltAm, Z.zahlungenVon(r).length, Z.rechnungStand(r, rg, HEUTE).offen], ["", 0, 1190]);
});

test("Storno und stornierte Rechnung sind kein offener Posten; Zahlung auf stornierte Rechnung wird als Guthaben gezeigt", () => {
  const rg = regeln();
  const st = rechnung({ storniert: true });
  Z.zahlungBuchen(st, zahlung("z1", 300), rg);
  const s = Z.rechnungStand(st, rg, HEUTE);
  assert.deepEqual([s.zaehlt, s.offen, s.status, s.guthaben], [false, 0, "storniert", 300]);
  const storno = rechnung({ id: "r2", nr: "RE-2026-0002", art: "Stornorechnung", stornoVon: "RE-2026-0001", brutto: -1190, netto: -1000, restNetto: -1000, mwst: -190 });
  assert.deepEqual([Z.rechnungStand(storno, rg, HEUTE).status, Z.rechnungStand(storno, rg, HEUTE).offen], ["Storno", 0]);
  assert.equal(Z.offenePosten({ rechnungen: [st, storno], kunden: [], regeln: rg }, HEUTE).length, 0);
  const neu = B.stornoBauen(grundlage(), { ...faelle().normal.r, zahlungen: [zahlung("z", 5)], mahnungen: [{ id: "m" }], mahnsperre: { grund: "x" }, skonto: { prozent: 2, tage: 10 } }, { id: "s1", nr: "RE-2026-0099", heute: HEUTE });
  assert.ok(!("zahlungen" in neu) && !("mahnungen" in neu) && !("mahnsperre" in neu) && !("skonto" in neu), "das Storno erbt keine Zahlungen und Mahnungen");
});

test("Schlussrechnung: offen ist der Rest nach den Abschlägen, wie auf der Rechnung", () => {
  const rg = regeln(), r = faelle().schluss.r;
  assert.equal(Z.rechnungStand(r, rg, HEUTE).offen, 2147.36);
  assert.equal(r.brutto, 2147.36);
});

test("Skonto: steht fest auf neuen Rechnungen; Rest lässt sich in der Frist als Skonto ausbuchen", () => {
  const db = grundlage();
  assert.equal(faelle().normal.r.skonto, undefined, "Startwert 0 % = kein Skonto");
  db.regeln.zahlung.skontoProzent = 2; db.regeln.zahlung.skontoTage = 10;
  const r = B.rechnungBauen(db, { id: "r1", nr: "RE-2026-0001", art: "Rechnung", projekt: { id: "p1", nr: "2026-001", titel: "Schrank" }, kunde: KUNDE, heute: "2026-12-01", leistungsdatum: "2026-12-01", daten: { netto: 1000, positionen: [{ titel: "Schrank", beschreibung: "", menge: 1, einzel: 1000, gesamt: 1000 }], abzuege: [] } });
  assert.deepEqual(r.skonto, { prozent: 2, tage: 10 });
  assert.match(B.rechnungSicht(db, r).skonto, /Bei Zahlung bis zum 11\.12\.2026 gewähren wir 2 % Skonto \(23,80\s€\)\./);
  db.regeln.zahlung.skontoProzent = 5;
  assert.equal(Z.skontoMoeglich(r, db.regeln, HEUTE), null, "ohne Zahlung kein Skonto");
  Z.zahlungBuchen(r, zahlung("z1", 1166.2, "2026-12-09"), db.regeln);
  const sk = Z.skontoMoeglich(r, db.regeln, HEUTE);
  assert.deepEqual(sk, { betrag: 23.8, prozent: 2, bis: "2026-12-11" }, "es gilt das Skonto der Rechnung, nicht die geänderte Regel");
  Z.zahlungBuchen(r, zahlung("z2", sk.betrag, HEUTE, Z.SKONTO), db.regeln);
  const s = Z.rechnungStand(r, db.regeln, HEUTE);
  assert.deepEqual([s.ausgeglichen, s.gezahlt, s.skonto, s.offen], [true, 1166.2, 23.8, 0]);
  // zu spät gezahlt oder Rest größer als das Skonto: kein Angebot
  const spaet = { ...kopie(r), zahlungen: [zahlung("z1", 1166.2, "2026-12-12")], bezahltAm: "" };
  assert.equal(Z.skontoMoeglich(spaet, db.regeln, HEUTE), null);
  const zuWenig = { ...kopie(r), zahlungen: [zahlung("z1", 1000, "2026-12-09")], bezahltAm: "" };
  assert.equal(Z.skontoMoeglich(zuWenig, db.regeln, HEUTE), null);
});

test("Mahnvorschlag: erste Stufe nach Fälligkeit, weitere nach Ablauf der gesetzten Frist; nie nach der letzten", () => {
  const rg = regeln(), r = rechnung(), st = rg.mahnung.stufen;
  const ab1 = Z.tagPlus(r.faelligAm, st[0].nachTagen);
  assert.equal(Z.mahnVorschlag(r, rg, ab1).faellig, false, "am Stichtag selbst noch nicht");
  let v = Z.mahnVorschlag(r, rg, Z.tagPlus(ab1, 1));
  assert.deepEqual([v.stufe, v.name, v.faellig, v.frist, v.gebuehr, v.baustein], [1, st[0].name, true, Z.tagPlus(ab1, 1 + st[0].fristTage), st[0].gebuehr, st[0].baustein]);
  const m1 = Z.mahnungBauen(r, rg, { id: "m1", heute: "2026-12-25", wer: "Büro" });
  assert.deepEqual([m1.stufe, m1.offen, m1.gebuehr, m1.frist, m1.verzug], [1, 1190, 0, Z.tagPlus("2026-12-25", st[0].fristTage), ""]);
  assert.ok(m1.text.includes("RE-2026-0001") && m1.text.includes("01.12.2026") && m1.text.includes("15.12.2026") && /1\.190,00\s€/.test(m1.text) && !/\{\w+\}/.test(m1.text));
  assert.equal(Z.mahnungVermerken(r, m1), true);
  assert.equal(Z.mahnungVermerken(r, { ...m1, id: "m1b" }), false, "dieselbe Stufe nicht zweimal");
  v = Z.mahnVorschlag(r, rg, m1.frist);
  assert.deepEqual([v.stufe, v.faellig], [2, false]);
  const ab2 = Z.tagPlus(m1.frist, st[1].nachTagen + 1);
  assert.equal(Z.mahnVorschlag(r, rg, ab2).faellig, true);
  const m2 = Z.mahnungBauen(r, rg, { id: "m2", heute: ab2, gebuehr: 7.5 });
  assert.deepEqual([m2.stufe, m2.gebuehr, m2.offen, !!m2.verzug], [2, 7.5, 1197.5, true]);
  Z.mahnungVermerken(r, m2);
  const s = Z.rechnungStand(r, rg, ab2);
  assert.deepEqual([s.gebuehren, s.forderung, s.offen, s.mahnstufe, s.letzteMahnung.name], [7.5, 1197.5, 1197.5, 2, st[1].name]);
  const m3 = Z.mahnungBauen(r, rg, { id: "m3", heute: Z.tagPlus(m2.frist, 30) });
  Z.mahnungVermerken(r, m3);
  assert.equal(m3.offen, Math.round((1197.5 + st[2].gebuehr) * 100) / 100, "Mahngebühren summieren sich");
  assert.equal(Z.mahnVorschlag(r, rg, "2027-06-01"), null, "nach der letzten Stufe kein Vorschlag mehr");
  const sicht = Z.mahnSicht(r, m3);
  assert.equal(sicht.zeilen.length, 3 - (st[2].gebuehr ? 0 : 1));
  assert.equal(sicht.offen, m3.offen);
  // bezahlt: kein Vorschlag
  Z.zahlungBuchen(r, zahlung("z1", m3.offen, "2026-12-30"), rg);
  assert.ok(Z.rechnungStand(r, rg, "2027-01-02").ausgeglichen);
});

test("Mahnschreiben rechnet Teilzahlungen ab", () => {
  const rg = regeln(), r = rechnung();
  Z.zahlungBuchen(r, zahlung("z1", 400), rg);
  const m = Z.mahnungBauen(r, rg, { id: "m1", heute: HEUTE });
  const sicht = Z.mahnSicht(r, m);
  assert.deepEqual(sicht.zeilen.map((z) => z.betrag), [1190, -400]);
  assert.deepEqual([sicht.offen, m.offen, sicht.titel], [790, 790, "Zahlungserinnerung zu Rechnung RE-2026-0001"]);
});

test("Mahnsperre an der Rechnung (mit Grund) und am Kunden: kein Vorschlag", () => {
  const rg = regeln();
  const r = rechnung({ mahnsperre: { grund: "Reklamation offen" } });
  assert.deepEqual([Z.mahnVorschlag(r, rg, HEUTE).faellig, Z.mahnVorschlag(r, rg, HEUTE).gesperrt], [false, "Reklamation offen"]);
  assert.equal(Z.mahnVorschlag(rechnung({ mahnsperre: { grund: "" } }), rg, HEUTE).gesperrt, "Mahnsperre");
  const v = Z.mahnVorschlag(rechnung(), rg, HEUTE, { id: "k1", mahnsperre: "zahlt immer spät" });
  assert.deepEqual([v.faellig, v.gesperrt], [false, "Kunde: zahlt immer spät"]);
  const db = { rechnungen: [r], kunden: [], regeln: rg };
  assert.equal(Z.opSummen(Z.offenePosten(db, HEUTE)).mahnen, 0);
  assert.equal(Z.offenePosten(db, HEUTE)[0].sperre, "Reklamation offen");
});

test("Offene Posten: Filter, Sortierung, Summen, CSV", () => {
  const rg = regeln();
  const a = rechnung(), b = rechnung({ id: "r2", nr: "RE-2026-0002", datum: "2026-12-20", faelligAm: "2027-01-03", brutto: 5000, kunde: { id: "k2", name: "", firma: "Alpha GmbH" } });
  const c = rechnung({ id: "r3", nr: "RE-2026-0003", datum: "2026-12-11", faelligAm: "2026-12-25", brutto: 250.5 }), d = rechnung({ id: "r4", nr: "RE-2026-0004", bezahltAm: "2026-12-02" });
  Z.mahnungVermerken(a, { id: "m1", stufe: 1, name: "Zahlungserinnerung", datum: "2026-12-23", frist: "2026-12-30", gebuehr: 0 });
  const db = { rechnungen: [a, b, c, d, rechnung({ id: "r5", nr: "RE-2026-0005", storniert: true })], kunden: [], regeln: rg };
  const nr = (o) => Z.offenePosten(db, HEUTE, o).map((x) => x.nr.slice(-1)).join("");
  assert.equal(nr({}), "132", "nach Fälligkeit");
  assert.equal(nr({ sort: "offen" }), "213");
  assert.equal(nr({ sort: "kunde" }), "213");
  assert.equal(nr({ sort: "nr" }), "123");
  assert.equal(nr({ filter: "faellig" }), "13");
  assert.equal(nr({ filter: "ueberfaellig" }), "1");
  assert.equal(nr({ filter: "gemahnt" }), "1");
  const s = Z.opSummen(Z.offenePosten(db, HEUTE));
  assert.deepEqual(s, { anzahl: 3, offen: 6440.5, anzahlUeber: 1, ueberfaellig: 1190, mahnen: 0 });
  const zeilen = Z.opCsv(Z.offenePosten(db, HEUTE), HEUTE).trim().split("\r\n").map((z) => z.split(";"));
  assert.equal(zeilen.length, 6);
  assert.deepEqual(zeilen[1].slice(0, 3), ["RE-2026-0001", "Rechnung", "Karin Huber"]);
  assert.ok(zeilen[1].includes("1190,00") && zeilen[1].includes("10") && zeilen[1].includes("Zahlungserinnerung"));
  assert.ok(zeilen[4][0].startsWith("Summe") && zeilen[4].includes("6440,50"));
});

test("Rechnungsausgangsbuch: nach Nummer, Zeitraum, Summen (Storno hebt sich auf), CSV", () => {
  const rg = regeln();
  const a = rechnung({ storniert: true }), st = rechnung({ id: "r2", nr: "RE-2026-0002", art: "Stornorechnung", stornoVon: "RE-2026-0001", datum: "2026-12-03", brutto: -1190, netto: -1000, restNetto: -1000, mwst: -190 });
  const b = rechnung({ id: "r10", nr: "RE-2026-0010", datum: "2027-01-05", faelligAm: "2027-01-19" }), c = rechnung({ id: "r3", nr: "RE-2026-0003", datum: "2026-11-30", bezahltAm: "2026-12-04" });
  const db = { rechnungen: [b, st, c, a], kunden: [], regeln: rg };
  const alles = Z.ausgangsbuch(db, {}, "2027-01-10");
  assert.deepEqual(alles.zeilen.map((z) => z.nr.slice(-2)), ["01", "02", "03", "10"]);
  assert.deepEqual(alles.summen, { anzahl: 4, netto: 2000, ust: 380, brutto: 2380, offen: 1190 });
  assert.deepEqual(alles.zeilen.map((z) => [z.bezahltAm, z.offen]), [["", 0], ["", 0], ["2026-12-04", 0], ["", 1190]]);
  assert.deepEqual(Z.zeitraumVon("2026-12"), { von: "2026-12-01", bis: "2026-12-31" });
  assert.deepEqual(Z.zeitraumVon("2026-Q4"), { von: "2026-10-01", bis: "2026-12-31" });
  assert.deepEqual(Z.zeitraumVon("2028-02"), { von: "2028-02-01", bis: "2028-02-29" });
  assert.deepEqual(Z.zeitraumVon("2026"), { von: "2026-01-01", bis: "2026-12-31" });
  assert.deepEqual(Z.zeitraumVon("alle"), { von: "", bis: "" });
  assert.equal(Z.ausgangsbuch(db, Z.zeitraumVon("2026-12"), HEUTE).summen.brutto, 0);
  assert.deepEqual(Z.ausgangsbuch(db, Z.zeitraumVon("2026-Q4"), HEUTE).zeilen.length, 3);
  const csv = Z.ausgangsbuchCsv(alles).trim().split("\r\n").map((z) => z.split(";"));
  assert.equal(csv.length, 6);
  assert.ok(csv[2].includes("-1190,00") && csv[2].some((x) => /Storno zu RE-2026-0001/.test(x)));
  assert.deepEqual([csv[5][0], csv[5][5], csv[5][8]], ["Summe", "2000,00", "2380,00"]);
});

test("CSV: Semikolon und Anführungszeichen im Text werden maskiert", () => {
  assert.equal(Z.csvText([["a;b", 'sagt "ja"', 1.5, ""]]), '"a;b";"sagt ""ja""";1,50;\r\n');
});

// ---------- Abgleich zweier Geräte ----------
function geraet(db) {
  const g = { db, basis: null };
  g.sync = (datei, jetzt) => {
    const lokal = stempeln(g.basis, teamStand(g.db), jetzt);
    const ziel = datei.inhalt ? zusammenfuehren(lokal, kopie(datei.inhalt), g.basis) : lokal;
    uebernehmen(g.db, ziel); datei.inhalt = kopie(ziel); g.basis = kopie(ziel);
  };
  return g;
}
const re = (g) => g.db.rechnungen.find((r) => r.id === "r1");

test("Abgleich: zwei Geräte buchen je eine Teilzahlung – beide bleiben, „bezahlt am“ folgt daraus", () => {
  const start = standard(); start.rechnungen = [rechnung()];
  const datei = {}, a = geraet(start), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  assert.equal(re(b).nr, "RE-2026-0001");
  Z.zahlungBuchen(re(a), zahlung("za", 500, "2026-12-10"), a.db.regeln);
  Z.zahlungBuchen(re(b), zahlung("zb", 690, "2026-12-12"), b.db.regeln);
  assert.equal(re(a).bezahltAm, ""); assert.equal(re(b).bezahltAm, "");
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220);
  for (const g of [a, b]) {
    assert.deepEqual(Z.zahlungenVon(re(g)).map((z) => z.id), ["za", "zb"]);
    assert.equal(re(g).bezahltAm, "2026-12-12", "beide zusammen gleichen aus");
    assert.equal(re(g).brutto, 1190);
  }
});

test("Abgleich: gelöschte Zahlung kommt nicht zurück; Mahnung und Mahnsperre gehen mit", () => {
  const start = standard(); start.rechnungen = [rechnung()];
  Z.zahlungBuchen(start.rechnungen[0], zahlung("z1", 1190), start.regeln);
  const datei = {}, a = geraet(start), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  assert.equal(re(b).bezahltAm, "2026-12-10");
  Z.zahlungLoeschen(re(a), "z1", { wer: "A", zeit: "2026-12-11T00:00:00.000Z" }, a.db.regeln);
  Z.mahnungVermerken(re(b), { id: "m1", stufe: 1, name: "Zahlungserinnerung", datum: "2026-12-24", frist: "2026-12-31", gebuehr: 0 });
  b.sync(datei, 200); a.sync(datei, 210); b.sync(datei, 220);
  for (const g of [a, b]) {
    assert.equal(Z.zahlungenVon(re(g)).length, 0, "Löschvermerk gewinnt gegen den alten Eintrag");
    assert.equal(re(g).bezahltAm, "");
    assert.equal(Z.mahnungenVon(re(g)).length, 1);
  }
});

test("eintraegeVereinen: Vereinigung nach id, vorhandener Eintrag bleibt, Löschvermerk gewinnt", () => {
  const a = [{ id: "1", betrag: 5 }, { id: "2", betrag: 7 }], b = [{ id: "2", geloescht: "t" }, { id: "3", betrag: 9 }, { id: "1", betrag: 99 }];
  assert.deepEqual(eintraegeVereinen(a, b).sort((x, y) => x.id.localeCompare(y.id)), [{ id: "1", betrag: 5 }, { id: "2", geloescht: "t" }, { id: "3", betrag: 9 }]);
  assert.deepEqual(eintraegeVereinen(undefined, [{ id: "x" }]), [{ id: "x" }]);
  assert.deepEqual(eintraegeVereinen([{ id: "x" }], null), [{ id: "x" }]);
});

// ---------- Textbausteine, DATEV ----------
test("Mahn-Bausteine: je Stufe einer, Platzhalter für Rechnungsnummer, offenen Betrag und neue Frist", () => {
  const db = grundlage();
  for (const st of db.regeln.mahnung.stufen) {
    const b = db.textbausteine.find((x) => x.id === st.baustein);
    assert.ok(b && b.anlass === "mahnung", st.name);
    assert.ok(["{rechnung}", "{offen}", "{frist}"].every((p) => (b.betreff + b.text).includes(p)), st.name);
    assert.ok(!/\bdu\b|\bdein/i.test(b.text), "Kundentexte siezen");
  }
});

test("DATEV: Debitor aus eigener Nummer, Kundennummer oder Sammeldebitor; fehlende Nummern vergeben", () => {
  const db = grundlage();
  db.kunden = [{ id: "k1", nr: "K-7", name: "Huber" }, { id: "k2", nr: "10005", name: "Im Bereich" }, { id: "k3", nr: "12", name: "Maier" }];
  db.rechnungen = [rechnung({ kunde: { id: "k1", nr: "K-7", name: "Huber" } }), rechnung({ id: "r2", nr: "RE-2026-0002", kunde: { id: "k2", nr: "10005", name: "Im Bereich" } }), rechnung({ id: "r3", nr: "RE-2026-0003", kunde: { id: "k3", nr: "12", name: "Maier" } })];
  assert.equal(db.datev.sammeldebitor, "", "Auslieferung: kein Sammeldebitor");
  assert.deepEqual(DV.debitorFehlt(db).map((x) => x.id), ["k1", "k3"]);
  assert.equal(DV.debitorVon(db, db.rechnungen[1].kunde), "10005");
  // Weg 1: Sammeldebitor
  db.datev.sammeldebitor = "69999";
  assert.equal(DV.debitorVon(db, db.rechnungen[0].kunde), "69999");
  assert.equal(DV.debitorFehlt(db).length, 0);
  assert.equal(DV.debitorEigen(db, db.rechnungen[0].kunde), false);
  // Weg 2: eigene Nummern aus dem Nummernkreis, belegte werden übersprungen
  db.datev.debitorStart = 10005;
  assert.equal(DV.debitorVorschlag(db), "10006");
  assert.equal(DV.debitorenVergeben(db), 2);
  assert.deepEqual(db.kunden.map((k) => k.debitor), ["10006", undefined, "10007"]);
  assert.equal(DV.debitorVon(db, db.rechnungen[0].kunde), "10006", "gilt auch für schon gestellte Rechnungen");
  assert.equal(DV.debitorenVergeben(db), 0);
  db.kunden[0].debitor = "10999";
  assert.equal(DV.debitorVon(db, db.rechnungen[0].kunde), "10999", "am Kunden änderbar");
});
