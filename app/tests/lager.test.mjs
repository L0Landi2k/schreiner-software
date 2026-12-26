import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as R from "../js/rechnen.js";
import * as A from "../js/ablauf.js";
import * as L from "../js/lager.js";
import { lieferscheinAbdruck, lieferscheinDoppelt, lieferstand } from "../js/erkennen.js";
import { abschlussOffen } from "../js/hinweise.js";

/** Lager mit einer Platte (10 Stück) und Schrauben; Aufträge brauchen je 6 Platten. */
function lager(bestand = 10) {
  const db = standard();
  for (const m of db.materialien) { m.bestand = 0; m.mindest = 0; }
  db.materialien.push({ id: "tp", name: "Testplatte", art: "Platte", einheit: "Stk", preis: 10, bestand, mindest: 0, lager: true, artnr: "TP-19", ean: "4003773031234", verschnitt: 0 });
  db.materialien.push({ id: "schr", name: "Schraube", art: "Beschlag", einheit: "Stk", preis: 0.5, bestand: 100, mindest: 0, lager: true, artnr: "SCHR 4x40", verschnitt: 0 });
  return db;
}
function auftrag(db, id, tag, menge = 6, status = "Auftrag") {
  const p = { id, nr: "2026-00" + (db.projekte.length + 1), titel: "Regal " + id, status, angebotInfo: { angenommen: tag }, positionen: [{ id: id + "-1", titel: "Regal", stueck: 1, eingabe: null, zeilen: [{ id: "z1", typ: "material", ref: "tp", menge }] }], aufmass: [] };
  db.projekte.push(p);
  return p;
}
const tp = (db) => db.materialien.find((m) => m.id === "tp");
const zeile = (db, p) => R.materialBedarf(db, p).find((b) => b.material.id === "tp");
const vorschlag = (db) => A.bestellvorschlag(db).flatMap((g) => g.zeilen).filter((z) => z.material.id === "tp");

test("Reservierung: zwei Aufträge teilen sich den Bestand, der ältere zuerst", () => {
  const db = lager(10);
  const a = auftrag(db, "a", "2026-12-01"), b = auftrag(db, "b", "2026-12-02");
  assert.equal(zeile(db, a).ausLager, 6);
  assert.equal(zeile(db, a).bestellen, 0);
  assert.equal(zeile(db, b).ausLager, 4); // nicht noch einmal die ganzen 10
  assert.equal(zeile(db, b).bestellen, 2);
  const lage = L.materialLage(db, tp(db));
  assert.equal(lage.bestand, 10);
  assert.equal(lage.reserviert, 10);
  assert.equal(lage.frei, 0);
  assert.deepEqual(lage.projekte.map((x) => [x.id, x.menge]), [["a", 6], ["b", 4]]);
  const v = vorschlag(db);
  assert.equal(v.length, 1);
  assert.equal(v[0].menge, 2);
  assert.deepEqual(v[0].projekte.map((x) => x.id), ["b"]);
  // Angebote und abgeschlossene Aufträge reservieren nichts
  auftrag(db, "c", "2026-11-01", 6, "Angebot");
  auftrag(db, "d", "2026-11-01", 6, "Abgeschlossen");
  assert.equal(L.materialLage(db, tp(db)).reserviert, 10);
  assert.equal(vorschlag(db)[0].menge, 2);
});

test("Reservierung: offene Bestellungen zählen mit, eigene zuerst, Lagerbestellung für alle", () => {
  const db = lager(10);
  const a = auftrag(db, "a", "2026-12-01"), b = auftrag(db, "b", "2026-12-02");
  // b hat seine fehlenden 2 bestellt: nichts mehr vorschlagen, Stand „bestellt“
  db.bestellungen.push({ id: "b1", projektId: "b", art: "Bestellung", status: "bestellt", zeilen: [{ id: "bz1", materialId: "tp", menge: 2, geliefert: 0 }] });
  assert.equal(vorschlag(db).length, 0);
  assert.equal(zeile(db, b).bestellen, 0);
  assert.equal(zeile(db, b).unterwegs, 2);
  assert.equal(L.materialLage(db, tp(db)).unterwegs, 2);
  assert.equal(lieferstand(db, b).find((z) => z.material.id === "tp").status, "bestellt");
  assert.equal(zeile(db, a).unterwegs, 0);
  // Lagerbestellung ohne Auftrag deckt den Fehlbedarf genauso
  db.bestellungen = [{ id: "b2", projektId: "", art: "Bestellung", status: "bestellt", zeilen: [{ id: "bz2", materialId: "tp", menge: 5, geliefert: 0 }] }];
  assert.equal(vorschlag(db).length, 0);
  assert.equal(L.materialLage(db, tp(db)).unterwegs, 5);
  // ein dritter Auftrag bekommt nur noch, was von der Lagerbestellung übrig ist
  const c = auftrag(db, "c", "2026-12-03");
  assert.equal(zeile(db, c).bestellen, 3);
  assert.equal(vorschlag(db)[0].menge, 3);
});

test("Mindestbestand: Nachbestellung rechnet mit frei verfügbar und unterwegs", () => {
  const db = lager(10);
  tp(db).mindest = 4;
  const faktor = db.werte.nachbestellFaktor;
  assert.equal(L.materialLage(db, tp(db)).knapp, false); // 10 frei
  auftrag(db, "a", "2026-12-01", 8);
  // Bestand 10 liegt über dem Mindestbestand, frei sind aber nur 2
  const lage = L.materialLage(db, tp(db));
  assert.equal(lage.frei, 2);
  assert.equal(lage.knapp, true);
  assert.equal(lage.nachbestellen.menge, 4 * faktor - 2);
  assert.equal(vorschlag(db)[0].grund, "Mindestbestand");
  // eine offene Lagerbestellung füllt auf: kein zweiter Vorschlag
  db.bestellungen.push({ id: "b1", projektId: "", art: "Bestellung", status: "bestellt", zeilen: [{ id: "bz", materialId: "tp", menge: 6, geliefert: 0 }] });
  assert.equal(L.materialLage(db, tp(db)).knapp, false);
  assert.equal(vorschlag(db).length, 0);
});

test("Entnahme: Teilmengen mehrfach, Zusatz-Material, Rückgabe, alles im Lagerbuch", () => {
  const db = lager(10);
  const a = auftrag(db, "a", "2026-12-01"), b = auftrag(db, "b", "2026-12-02");
  const wer = { wer: "Felix", benutzerId: "u1" };
  const e1 = L.entnahmeBuchen(db, a, tp(db), 2, { ...wer, zeit: "2026-12-10T08:00:00.000Z" });
  assert.equal(tp(db).bestand, 8);
  assert.deepEqual(a.entnahme, { tp: 2 });
  assert.equal(a.entnommen, true);
  assert.deepEqual([e1.art, e1.menge, e1.bestand, e1.wer, e1.projektId, e1.projektNr], ["entnahme", -2, 8, "Felix", "a", a.nr]);
  assert.ok(!("preis" in e1) && !("wert" in e1)); // keine Beträge im Lagerbuch
  // Rest bleibt für a reserviert, b bekommt nicht mehr
  let z = L.entnahmeZeilen(db, a)[0];
  assert.deepEqual([z.soll, z.entnommen, z.rest, z.bestand, z.bereit], [6, 2, 4, 8, 4]);
  assert.equal(zeile(db, b).ausLager, 4);
  assert.equal(zeile(db, a).bestellen, 0); // Entnommenes erscheint nie wieder als „noch nicht bestellt“
  L.entnahmeBuchen(db, a, tp(db), 4, { ...wer, zeit: "2026-12-10T09:00:00.000Z" });
  assert.equal(a.entnahme.tp, 6);
  assert.equal(L.entnahmeZeilen(db, a)[0].rest, 0);
  assert.equal(L.nichtEntnommen(db, a).length, 0);
  assert.equal(L.nichtEntnommen(db, b)[0].menge, 4);
  // Zusatz-Material außerhalb der Kalkulation
  const schr = db.materialien.find((m) => m.id === "schr");
  L.entnahmeBuchen(db, a, schr, 20, { ...wer, zeit: "2026-12-10T10:00:00.000Z" });
  z = L.entnahmeZeilen(db, a).find((x) => x.material.id === "schr");
  assert.deepEqual([z.zusatz, z.soll, z.entnommen], [true, 0, 20]);
  // Rückgabe mit Grund, höchstens das Entnommene
  const r = L.entnahmeBuchen(db, a, schr, -50, { ...wer, grund: "übrig", zeit: "2026-12-11T10:00:00.000Z" });
  assert.deepEqual([r.art, r.menge, r.bestand], ["rueckgabe", 20, 100]);
  assert.match(r.grund, /Rückgabe Projekt .*: übrig/);
  assert.equal(a.entnahme.schr, 0);
  assert.equal(L.entnahmeBuchen(db, a, schr, -1, wer), null);
  assert.equal(db.lagerbuch.length, 4);
  // Lagerbuch filtern
  assert.equal(L.bewegungen(db, { materialId: "tp" }).length, 2);
  assert.equal(L.bewegungen(db, { art: "rueckgabe" }).length, 1);
  assert.equal(L.bewegungen(db, { projektId: "a" }).length, 4);
  assert.equal(L.bewegungen(db, { projektId: "b" }).length, 0);
  assert.equal(L.bewegungen(db, { von: "2026-12-11" }).length, 1);
  assert.equal(L.bewegungen(db, { bis: "2026-12-09" }).length, 0);
  assert.ok(L.bewegungen(db)[0].datum > L.bewegungen(db)[3].datum);
});

test("Entnahme über den Bestand: Bestand bleibt bei 0, Vermerk „Bestand prüfen“, Korrektur nimmt ihn weg", () => {
  const db = lager(3);
  const a = auftrag(db, "a", "2026-12-01");
  const e = L.entnahmeBuchen(db, a, tp(db), 5, { wer: "Felix" });
  assert.equal(tp(db).bestand, 0);
  assert.equal(e.fehl, 2);
  assert.equal(e.bestand, 0);
  assert.match(tp(db).bestandPruefen.text, /2 Stk mehr gebucht/);
  assert.equal(a.entnahme.tp, 5);
  const k = L.lagerBuchen(db, tp(db), 4, { art: "korrektur", grund: "Korrektur: nachgezählt", wer: "Büro" });
  assert.equal(k.art, "korrektur");
  assert.equal(tp(db).bestand, 4);
  assert.equal(tp(db).bestandPruefen, "");
  assert.equal(L.lagerBuchen(db, tp(db), 0), null);
});

test("Alte Aufträge: „entnommen“ ohne Mengen gilt als alles entnommen und wird beim nächsten Buchen umgestellt", () => {
  const db = lager(10);
  const a = auftrag(db, "a", "2026-12-01");
  a.entnommen = true; // alter Stand ohne `entnahme`
  assert.equal(zeile(db, a).bestellen, 0);
  assert.equal(zeile(db, a).entnommen, 6);
  assert.equal(L.materialLage(db, tp(db)).reserviert, 0);
  assert.equal(L.entnahmeZeilen(db, a)[0].rest, 0);
  assert.equal(L.materialSollIst(db, a).zeilen[0].ist, 6);
  L.entnahmeBuchen(db, a, tp(db), -1, { grund: "übrig" });
  assert.equal(a.entnahme.tp, 5);
  assert.equal(tp(db).bestand, 11);
  // alte Lagerbuch-Einträge ohne Art und Projekt-ID werden am Text erkannt
  db.lagerbuch.push({ datum: "2026-11-01T08:00:00.000Z", materialId: "tp", menge: -6, grund: `Entnahme Projekt ${a.nr}`, wer: "" });
  const alt = L.bewegungen(db, { projektId: "a" }).at(-1);
  assert.deepEqual([alt.art, alt.projektId], ["entnahme", "a"]);
});

test("Scan: Etikett, EAN, Artikelnummer", () => {
  const db = lager();
  assert.equal(L.etikettCode(tp(db)), "M:tp");
  assert.equal(L.scanTreffer(db, "M:tp")[0].id, "tp");
  assert.equal(L.scanTreffer(db, "4003773031234")[0].id, "tp");
  assert.equal(L.scanTreffer(db, " tp19 ")[0].id, "tp");
  assert.equal(L.scanTreffer(db, "schr-4X40")[0].id, "schr");
  assert.equal(L.scanTreffer(db, "M:gibtsnicht").length, 0);
  assert.equal(L.scanTreffer(db, "").length, 0);
  db.materialien.push({ id: "tp2", name: "Platte anderer Händler", artnr: "TP 19", einheit: "Stk" });
  assert.equal(L.scanTreffer(db, "TP-19").length, 2);
});

test("Inventur: zählen, unterbrechen, Differenz als Änderung buchen, Entnahme nach dem Zählen bleibt richtig", () => {
  const db = lager(10);
  const inv = L.inventurNeu({ id: "i1", zeit: "2026-12-20T07:00:00.000Z", wer: "Büro" });
  db.inventuren.push(inv);
  assert.equal(L.laufendeInventur(db), inv);
  assert.deepEqual(L.inventurFortschritt(db, inv), { gezaehlt: 0, gesamt: L.inventurMaterial(db).length });
  L.inventurZaehlen(inv, tp(db), 8, { wer: "Felix", zeit: "2026-12-20T08:00:00.000Z" });
  assert.deepEqual(inv.gezaehlt.tp, { menge: 8, buch: 10, wer: "Felix", zeit: "2026-12-20T08:00:00.000Z" });
  const schr = db.materialien.find((m) => m.id === "schr");
  L.inventurZaehlen(inv, schr, 100, { wer: "Felix" });
  L.inventurZaehlen(inv, schr, "", {}); // Zeile wieder offen
  L.inventurZaehlen(inv, schr, 100, { wer: "Felix" });
  assert.equal(L.inventurFortschritt(db, inv).gezaehlt, 2);
  // nach dem Zählen wird noch entnommen
  const a = auftrag(db, "a", "2026-12-01");
  L.entnahmeBuchen(db, a, tp(db), 3, { wer: "Felix" });
  assert.equal(tp(db).bestand, 7);
  assert.equal(L.inventurZeilen(db, inv).find((z) => z.id === "tp").diff, -2);
  assert.deepEqual(L.inventurSumme(db, inv), { gezaehlt: 2, differenzen: 1, mehr: 0, weniger: -20, saldo: -20 });
  L.inventurAbschliessen(db, inv, { wer: "Büro", zeit: "2026-12-20T12:00:00.000Z" });
  assert.equal(tp(db).bestand, 5); // 8 gezählt − 3 danach entnommen
  assert.equal(inv.status, "abgeschlossen");
  assert.equal(L.laufendeInventur(db), null);
  const e = db.lagerbuch[0];
  assert.deepEqual([e.art, e.menge, e.bestand], ["inventur", -2, 5]);
  assert.match(e.grund, /^Inventur \d\d\.12\.2026$/);
  assert.equal(L.bewegungen(db, { art: "inventur" }).length, 1);
  assert.deepEqual(inv.ergebnis.find((z) => z.id === "tp"), { id: "tp", name: "Testplatte", art: "Platte", einheit: "Stk", buch: 10, menge: 8, diff: -2, preis: 10, wer: "Felix" });
  assert.equal(inv.offen, L.inventurMaterial(db).length - 2);
  // Protokoll: ohne Preise für die Werkstatt
  const ohne = L.inventurTabelle(db, inv), mit = L.inventurTabelle(db, inv, true);
  assert.ok(!ohne[0].some((k) => /preis|wert/i.test(k)));
  assert.deepEqual(mit.find((z) => z[0] === "Testplatte").slice(-2), ["10", "-20"]);
  // späterer Preis ändert das Protokoll nicht
  tp(db).preis = 99;
  assert.equal(L.inventurSumme(db, inv).saldo, -20);
});

test("Nachkalkulation: Ist aus den Entnahmen (mit Zusatz und Rückgabe), sonst aus der Lieferung", () => {
  const db = lager(10);
  const a = auftrag(db, "a", "2026-12-01");
  let s = L.materialSollIst(db, a);
  assert.deepEqual([s.sollWert, s.istWert, s.erfasst], [60, 0, false]);
  // geliefert auf den Auftrag zum Bestellpreis
  db.bestellungen.push({ id: "b1", projektId: "a", art: "Bestellung", status: "geliefert", zeilen: [{ id: "bz", materialId: "tp", menge: 6, geliefert: 6, preis: 11 }] });
  s = L.materialSollIst(db, a);
  assert.deepEqual([s.zeilen[0].quelle, s.istWert], ["lieferung", 66]);
  // tatsächlich entnommen: 7 Platten und 30 Schrauben, 10 zurück
  const schr = db.materialien.find((m) => m.id === "schr");
  L.entnahmeBuchen(db, a, tp(db), 7, {});
  L.entnahmeBuchen(db, a, schr, 30, {});
  L.entnahmeBuchen(db, a, schr, -10, { grund: "übrig" });
  s = L.materialSollIst(db, a);
  assert.deepEqual(s.zeilen.map((z) => [z.id, z.soll, z.ist, z.istWert, z.zusatz]), [["tp", 6, 7, 70, false], ["schr", 0, 20, 10, true]]);
  assert.deepEqual([s.sollWert, s.istWert, s.erfasst], [60, 80, true]);
});

test("Lieferschein ohne Nummer: gleicher Lieferant, Tag und Inhalt gilt als doppelt", () => {
  const db = lager();
  const l1 = { id: "l1", nummer: "", lieferantId: "wuerth", datum: "2026-12-10", status: "zugeordnet", zeilen: [{ materialId: "tp", menge: 4 }, { materialId: "schr", menge: 100 }] };
  db.lieferscheine = [l1];
  const l2 = { id: "l2", nummer: "", lieferantId: "wuerth", datum: "2026-12-10T09:30:00", status: "offen", zeilen: [{ materialId: "schr", menge: 100 }, { materialId: "tp", menge: 4.0 }] };
  assert.equal(lieferscheinAbdruck(l1), lieferscheinAbdruck(l2));
  assert.equal(lieferscheinDoppelt(db, l2), l1);
  assert.equal(lieferscheinDoppelt(db, l1), null); // sich selbst nicht
  assert.equal(lieferscheinDoppelt(db, { ...l2, datum: "2026-12-11" }), null);
  assert.equal(lieferscheinDoppelt(db, { ...l2, lieferantId: "haefele" }), null);
  assert.equal(lieferscheinDoppelt(db, { ...l2, zeilen: [{ materialId: "tp", menge: 5 }] }), null);
  assert.equal(lieferscheinDoppelt(db, { ...l2, zeilen: [] }), null); // ohne erkannte Zeilen kein Urteil
  // mit Nummern entscheidet die Nummer
  l1.nummer = "LS-1";
  assert.equal(lieferscheinDoppelt(db, { ...l2, nummer: "LS-2" }), null);
  assert.equal(lieferscheinDoppelt(db, { ...l2, nummer: "LS-1" }), l1);
  l1.status = "offen";
  assert.equal(lieferscheinDoppelt(db, { ...l2, nummer: "LS-1" }, { nurGebucht: true }), null);
});

test("Abschluss: Material, das noch im Lager für den Auftrag liegt, wird gemeldet", () => {
  const db = lager(10);
  const a = auftrag(db, "a", "2026-12-01", 6, "Montage");
  const offen = abschlussOffen({ lager: L.nichtEntnommen(db, a) });
  assert.match(offen.find((x) => x.art === "lager").text, /Testplatte/);
  L.entnahmeBuchen(db, a, tp(db), 6, {});
  assert.equal(L.nichtEntnommen(db, a).length, 0);
});

test("QR-Code: Fehlerkorrektur und Matrix stimmen mit bekannten Werten überein", () => {
  // Beispiel „HELLO WORLD“ 1-M aus der Literatur: Datenwörter → 10 Korrekturwörter
  assert.deepEqual([...L.qrKorrektur([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10)], [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  // „M:band“, Version 1-M, Byte-Modus: Matrix eines unabhängigen Encoders (python-qrcode 8, beste Maske)
  const soll = ["111111100100001111111", "100000100101101000001", "101110101011101011101", "101110101101001011101", "101110101011101011101", "100000101100101000001", "111111101010101111111", "000000001011100000000", "101111100100101111100", "001001001110100100011", "011011100011010010000", "101000011010000111110", "010110100001010010011", "000000001111111100100", "111111100100101100010", "100000101111111101101", "101110101010100000010", "101110101100100110100", "101110101111010001100", "100000100110000111100", "111111101101010010010"];
  const ist = L.qrMatrix("M:band").map((z) => z.map((c) => (c ? "1" : "0")).join(""));
  assert.deepEqual(ist, soll);
  // längere Kennung braucht eine größere Version; der Pfad zeichnet jedes dunkle Feld
  const gross = L.qrMatrix("M:mb3k2j9x1abcd-und-noch-etwas-länger");
  assert.ok(gross.length > 21 && gross.every((z) => z.length === gross.length));
  const pfad = L.qrPfad(L.qrMatrix("M:band"));
  assert.equal(typeof (pfad.d ?? pfad), "string");
  assert.throws(() => L.qrMatrix("x".repeat(500)));
});

// ---------- Abnahme: eine Zuteilung für viele Aufträge (R.mitZuteilung) ----------
test("mitZuteilung: gleiche Zahlen wie einzeln gerechnet, nur einmal gerechnet; Kopien rechnen für sich", () => {
  const db = lager(10);
  const a = auftrag(db, "a", "2026-12-01"), b = auftrag(db, "b", "2026-12-02"), c = auftrag(db, "c", "2026-12-03", 2, "Angebot");
  const einzeln = [a, b, c].map((p) => [R.materialBedarf(db, p), lieferstand(db, p)]);
  const zusammen = R.mitZuteilung(db, () => {
    assert.equal(R.lagerZuteilung(db, a), R.lagerZuteilung(db, b)); // dieselbe Zuteilung, nicht neu gerechnet
    const kopie = { ...a, positionen: JSON.parse(JSON.stringify(a.positionen)) }; kopie.positionen[0].zeilen[0].menge = 9;
    assert.notEqual(R.lagerZuteilung(db, kopie), R.lagerZuteilung(db, a)); // Entwurf zählt mit seinen eigenen Mengen
    assert.equal(R.materialBedarf(db, kopie).find((x) => x.material.id === "tp").bedarf, 9);
    return [a, b, c].map((p) => [R.materialBedarf(db, p), lieferstand(db, p)]);
  });
  assert.deepEqual(zusammen, einzeln);
  // danach wieder frisch: eine Buchung wirkt sofort
  L.entnahmeBuchen(db, a, tp(db), 6, { wer: "Test" });
  assert.equal(zeile(db, a).entnommen, 6);
  assert.throws(() => R.mitZuteilung(db, () => { throw new Error("x"); }));
  assert.notEqual(R.lagerZuteilung(db), R.lagerZuteilung(db)); // nach einem Fehler bleibt nichts hängen
});
