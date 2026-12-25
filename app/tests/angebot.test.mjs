// Angebot komfortabler: kopieren, gliedern, sortieren, Alternativ- und Bedarfspositionen, Nachlass eingefroren.
import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as R from "../js/rechnen.js";
import * as A from "../js/ablauf.js";
import * as B from "../js/belege.js";
import * as G from "../js/angebot.js";
import * as P from "../js/planung.js";
import { ciiXml, erechnungPruefen } from "../js/erechnungAus.js";

let n = 0;
const nid = () => "g" + ++n;
const f = { euro: R.euro, fmt: R.fmt };
const kunde = { id: "k1", nr: "10001", anrede: "Frau", name: "Erika Beispiel", firma: "", strasse: "Weg 1", plz: "85540", ort: "Haar", email: "e@example.org" };
const pos = (db, bid) => A.positionAusBaustein(db, db.bausteine.find((x) => x.id === bid) || db.bausteine[0], nid);
/** Projekt mit drei Positionen (zwei verschiedene Bausteine + ein Festpreis) und Anfahrt. */
function projekt(db, extra = {}) {
  const p = { id: nid(), nr: "2026-001", titel: "Küche und Flur", status: "Angebot", kundeId: "k1", rabatt: 0, angebotNr: "AN-2026-0001", angebotDatum: "2026-12-01",
    positionen: [pos(db, "b-einbau-1m"), pos(db, db.bausteine[5].id), { id: nid(), titel: "Sockelblende", beschreibung: "", stueck: 1, preisManuell: 180, eingabe: null, zeilen: [] }],
    anfahrt: { km: 12, minuten: 20, quelle: "hand", fahrten: [] }, aufmass: [], ...extra };
  db.projekte.push(p);
  if (!db.kunden.some((k) => k.id === "k1")) db.kunden.push(kunde);
  return p;
}
const preise = (e) => Object.fromEntries(e.positionen.map((x) => [x.position.id, [x.einzel, x.gesamt]]));

test("Kopie: Positionen mit neuen IDs, nichts vom Auftrag, Preise rechnen heutig", () => {
  const db = standard(), p = projekt(db, { rabatt: 5, betreff: "Einbauten", angebotTexte: { einleitung: "Hallo" }, tags: ["Küche"], aufmass: [{ id: "a1", titel: "Flur" }] });
  A.auftragFesthalten(db, p, "2026-12-01");
  Object.assign(p, { angebotFassungen: [{ nr: "AN-1" }], entnahme: { m1: 2 }, hinweise: [{ id: "h" }], dokumente: [{ id: "d" }], abnahme: { unterschrieben: true }, montageTermin: "2026-12-20", checklisten: ["c"], angebotInfo: { gesendet: "2026-12-01" } });
  p.positionen.push({ id: "nt", titel: "Mehrpreis", nachtrag: "2026-12-05", stueck: 1, preisManuell: 50, zeilen: [] });
  const quelle = JSON.parse(JSON.stringify(p));
  quelle.positionen[0].lautAuftrag = { stueck: 1 };
  const k = G.projektKopie(quelle, { id: "neu", nr: "2026-002", heute: "2026-12-25", status: "Anfrage", titel: "", kundeId: "k1", aufmass: false, neueId: nid, wer: "Büro" });
  assert.equal(k.titel, "Küche und Flur (Kopie)");
  assert.equal(k.positionen.length, 3, "reine Nachtrags-Differenz bleibt zurück");
  assert.ok(k.positionen.every((x, i) => x.id !== p.positionen[i].id && !x.lautAuftrag && !x.nachtrag));
  assert.ok(k.positionen[0].zeilen.every((z, i) => z.id !== p.positionen[0].zeilen[i].id));
  for (const feld of ["auftragStand", "angebotFassungen", "entnahme", "hinweise", "dokumente", "abnahme", "checklisten", "angebotInfo", "aufmass"]) assert.equal(k[feld], undefined, feld + " wird nicht kopiert");
  assert.deepEqual([k.angebotNr, k.montageTermin, k.rabatt, k.betreff, k.kopieVon, k.status], ["", "", 5, "Einbauten", p.id, "Anfrage"]);
  assert.deepEqual(k.angebotTexte, { einleitung: "Hallo" });
  // heutige Werte: Der Auftrag bleibt beim alten Preis, die Kopie rechnet neu
  werteHoch(db);
  assert.ok(R.projektRechnen(db, k).netto > R.projektRechnen(db, p).netto - 50, "die Kopie rechnet mit den heutigen Werten");
  assert.ok(!R.projektRechnen(db, k).positionen.some((x) => x.fest));
  // mit Aufmaß und anderem Kunden: Aufmaße mit neuer ID, Anfahrt/Baustelle nicht vom alten Kunden
  p.baustelle = { strasse: "Am Bau 1", plz: "80000", ort: "München" };
  const k2 = G.projektKopie(p, { id: "neu2", nr: "2026-003", heute: "2026-12-25", status: "Anfrage", titel: "Nochmal", kundeId: "k2", aufmass: true, neueId: nid });
  assert.equal(k2.aufmass.length, 1);
  assert.notEqual(k2.aufmass[0].id, "a1");
  assert.equal(k2.anfahrt, null);
  assert.equal(k2.baustelle, undefined);
});

test("Positionen übernehmen: nur die angekreuzten, Alternative ohne Grundposition wird Bedarfsposition", () => {
  const db = standard(), q = projekt(db);
  q.positionen.push({ ...pos(db, "b-einbau-1m"), wahl: "alternativ", alternativZu: q.positionen[0].id }, G.neuerAbschnitt("ab1", "Flur"));
  const alt = q.positionen[3];
  let neu = G.positionenUebernehmen(q, [q.positionen[0].id, alt.id, "ab1"], nid);
  assert.equal(neu.length, 2, "Abschnitte werden nicht übernommen");
  assert.equal(neu[1].alternativZu, neu[0].id, "Verweis zeigt auf die Kopie");
  neu = G.positionenUebernehmen(q, [alt.id], nid);
  assert.deepEqual([neu[0].wahl, neu[0].alternativZu], ["optional", undefined]);
});

test("Gliederung: Abschnitte mit Zwischensumme und Nummern 1.1, 1.2; ohne Abschnitt 1, 2, 3", () => {
  const db = standard(), p = projekt(db);
  let e = R.projektRechnen(db, p);
  assert.deepEqual(e.positionen.map((x) => x.nr), ["1", "2", "3"]);
  assert.deepEqual(e.abschnitte, []);
  const summe = e.zwischensumme ?? e.positionen.reduce((s, x) => s + x.gesamt, 0);
  p.positionen = [G.neuerAbschnitt("a1", "Küche"), p.positionen[0], p.positionen[1], G.neuerAbschnitt("a2", "Flur"), p.positionen[2]];
  e = R.projektRechnen(db, p);
  assert.deepEqual(e.alle.map((z) => z.typ === "abschnitt" ? "A" + z.nr : z.nr), ["A1", "1.1", "1.2", "A2", "2.1"]);
  assert.deepEqual(e.abschnitte.map((a) => [a.nr, a.titel]), [["1", "Küche"], ["2", "Flur"]]);
  assert.equal(Math.round(e.abschnitte.reduce((s, a) => s + a.summe, 0) * 100), Math.round(e.positionen.reduce((s, x) => s + x.gesamt, 0) * 100));
  assert.equal(Math.round(e.positionen.reduce((s, x) => s + x.gesamt, 0) * 100), Math.round(summe * 100), "Gliedern ändert die Summe nicht");
  // Druckzeilen: Abschnitt, Positionen, Zwischensumme
  const fa = B.angebotFassung(db, p, kunde, { heute: "2026-12-25" });
  assert.deepEqual(G.belegZeilen(fa).map((z) => z.typ), ["abschnitt", "position", "position", "zwischensumme", "abschnitt", "position", "zwischensumme"]);
  assert.equal(G.belegZeilen(fa)[3].betrag, e.abschnitte[0].summe);
  assert.match(G.belegZeilen(fa)[3].titel, /Zwischensumme Küche/);
  // Belege von vor der Gliederung: 1, 2, 3 ohne Abschnittszeilen
  assert.deepEqual(G.belegZeilen({ positionen: [{ titel: "a", menge: 1, einzel: 1, gesamt: 1 }, { titel: "b", menge: 1, einzel: 1, gesamt: 1 }] }).map((z) => [z.typ, z.nr]), [["position", "1"], ["position", "2"]]);
});

test("Sortieren und Gliedern: beauftragte Preise, Prüfwert, Nachtrag und Fassung bleiben unberührt", () => {
  const db = standard(), p = projekt(db, { rabatt: 3 });
  const fassung = B.angebotFassung(db, p, kunde, { heute: "2026-12-01" });
  A.auftragFesthalten(db, p, "2026-12-01");
  const vorher = R.projektRechnen(db, p), pruef = p.positionen.map((x) => R.positionPruef(x));
  const ids = p.positionen.map((x) => x.id);
  // hoch/runter, ziehen, Abschnitte einziehen
  p.positionen = G.verschieben(p.positionen, ids[2], -1);
  p.positionen = G.einsortieren(p.positionen, ids[0], ids[1], true);
  p.positionen = [G.neuerAbschnitt("a1", "Teil A"), ...p.positionen.slice(0, 2), G.neuerAbschnitt("a2", "Teil B"), ...p.positionen.slice(2)];
  assert.deepEqual(p.positionen.filter((x) => !R.istAbschnitt(x)).map((x) => x.id), [ids[2], ids[1], ids[0]]);
  // Fassung: gleiche Positionen in anderer Reihenfolge sind keine Abweichung
  assert.equal(B.angebotAbweichung(fassung, B.angebotFassung(db, { ...p, auftragStand: undefined }, kunde, { heute: "2026-12-02" })).abweichend, false);
  werteHoch(db);
  const e = R.projektRechnen(db, p);
  assert.ok(R.projektRechnen(db, { ...p, auftragStand: undefined }).netto > vorher.netto, "ohne Auftrag wäre es jetzt teurer");
  assert.deepEqual(preise(e), preise(vorher), "Preise je Position wie beauftragt");
  assert.equal(e.netto, vorher.netto);
  assert.ok(e.positionen.every((x) => x.fest));
  assert.deepEqual(ids.map((id) => R.positionPruef(p.positionen.find((x) => x.id === id))), pruef);
  assert.deepEqual(A.nachtragPruefen(db, p), { geaendert: [], neu: [], entfallen: [], differenz: 0, offen: 0 });
});
function werteHoch(db) { db.werte.stundensatz += 9; db.werte.stundensatzMontage += 9; for (const m of db.materialien) m.preis = Math.round(m.preis * 120) / 100; }

test("verschieben/einsortieren: Ränder und unbekannte IDs lassen die Liste, wie sie ist", () => {
  const l = [{ id: "a" }, { id: "b" }, { id: "c" }], ids = (x) => x.map((y) => y.id).join("");
  assert.equal(ids(G.verschieben(l, "a", -1)), "abc");
  assert.equal(ids(G.verschieben(l, "c", 1)), "abc");
  assert.equal(ids(G.verschieben(l, "b", 1)), "acb");
  assert.equal(ids(G.einsortieren(l, "c", "a")), "cab");
  assert.equal(ids(G.einsortieren(l, "a", "c", true)), "bca");
  assert.equal(ids(G.einsortieren(l, "a", "zz")), "abc");
  assert.equal(ids(l), "abc", "die Ausgangsliste bleibt");
});

test("Alternative/Option: mit Preis ausgewiesen, aber nicht in Summe, Umlage, Stunden und Materialbedarf", () => {
  const db = standard(), p = projekt(db);
  const ohne = R.projektRechnen(db, p), bedarfOhne = [...R.bedarfMengen(db, p).entries()].map(([k, v]) => [k, v.menge ?? v]);
  const alt = { ...pos(db, db.bausteine[7].id), wahl: "alternativ", alternativZu: p.positionen[0].id }, opt = { ...pos(db, db.bausteine[5].id), wahl: "optional" };
  p.positionen.splice(1, 0, alt); p.positionen.push(opt);
  const e = R.projektRechnen(db, p);
  for (const feld of ["netto", "stunden", "material", "lohn", "rabatt"]) assert.equal(e[feld], ohne[feld], feld + " unverändert");
  assert.deepEqual(preise(e), preise(ohne), "die Anfahrt verteilt sich nur auf das, was zählt");
  assert.equal(e.positionen.length, 3);
  const za = e.alle.find((z) => z.position?.id === alt.id), zo = e.alle.find((z) => z.position?.id === opt.id);
  assert.ok(za.gesamt > 0 && zo.gesamt > 0, "Preis steht da");
  assert.deepEqual([za.kenn, za.zuNr, zo.kenn], ["alternativ", "1", "optional"]);
  assert.ok(e.alle.every((z) => z.nr), "jede Zeile hat eine Nummer");
  assert.deepEqual([...R.bedarfMengen(db, p).entries()].map(([k, v]) => [k, v.menge ?? v]), bedarfOhne);
  // Reservierung im Lager und Bestellvorschlag sehen sie nicht
  p.status = "Auftrag";
  const z1 = R.materialBedarf(db, p).map((b) => [b.id ?? b.material?.id, b.menge]);
  p.positionen = p.positionen.filter((x) => !x.wahl);
  assert.deepEqual(R.materialBedarf(db, p).map((b) => [b.id ?? b.material?.id, b.menge]), z1);
  p.positionen.push(alt, opt);
  // Nachkalkulation: Soll ohne Alternativen
  const nk = P.nachkalkulation(db, p);
  p.positionen = p.positionen.filter((x) => !x.wahl);
  assert.deepEqual(P.nachkalkulation(db, p), nk);
});

test("Angebots-Fassung und Druck: Alternative steht gekennzeichnet da, Summen ohne sie", () => {
  const db = standard(), p = projekt(db);
  const ohne = B.angebotFassung(db, p, kunde, { heute: "2026-12-01" });
  p.positionen.push({ ...pos(db, db.bausteine[7].id), wahl: "alternativ", alternativZu: p.positionen[1].id }, { ...pos(db, db.bausteine[5].id), wahl: "optional" });
  const fa = B.angebotFassung(db, p, kunde, { heute: "2026-12-01" });
  assert.equal(fa.positionen.length, 5);
  assert.deepEqual([fa.netto, fa.brutto], [ohne.netto, ohne.brutto]);
  assert.deepEqual(fa.positionen.slice(3).map((x) => [x.kenn, x.zuNr]), [["alternativ", "2"], ["optional", undefined]]);
  const z = G.belegZeilen(fa);
  assert.match(z[3].hinweis, /Alternativ zu Pos\. 2 – nicht in der Summe/);
  assert.match(z[4].hinweis, /Optional – nicht in der Summe/);
  assert.ok(z[3].gesamt > 0);
  assert.equal(B.angebotAbweichung(ohne, fa).abweichend, true, "eine neue Alternative ist eine neue Fassung wert");
});

test("Auftrag mit Auswahl: gewählte Alternative ersetzt die Grundposition, Option kommt dazu, Rest bleibt draußen", () => {
  const db = standard(), p = projekt(db);
  const alt = { ...pos(db, db.bausteine[7].id), wahl: "alternativ", alternativZu: p.positionen[0].id }, alt2 = { ...pos(db, db.bausteine[8].id), wahl: "alternativ", alternativZu: p.positionen[0].id };
  const opt = { ...pos(db, db.bausteine[5].id), wahl: "optional" }, opt2 = { ...pos(db, db.bausteine[6].id), wahl: "optional" };
  p.positionen.push(alt, alt2, opt, opt2);
  const grund = p.positionen[0];
  assert.equal(G.wahlOffen(p).length, 4);
  const r = G.wahlAnwenden(p, [alt.id, alt2.id, opt.id]);
  assert.deepEqual([r.gewaehlt.length, r.entfallen.length], [2, 1], "zwei Alternativen zur selben Position: die erste gilt");
  assert.deepEqual([grund.wahl, grund.ersetztDurch, alt.wahl, alt.gewaehlt, alt2.wahl, opt.wahl, opt2.wahl], ["entfallen", alt.id, undefined, true, "alternativ", undefined, "optional"]);
  p.status = "Auftrag";
  A.auftragFesthalten(db, p, "2026-12-02");
  const e = R.projektRechnen(db, p);
  assert.deepEqual(e.positionen.map((x) => x.position.id), [p.positionen[1].id, p.positionen[2].id, alt.id, opt.id]);
  assert.ok(e.positionen.every((x) => x.fest), "die Auswahl ist beauftragt und eingefroren");
  assert.deepEqual(A.nachtragPruefen(db, p), { geaendert: [], neu: [], entfallen: [], differenz: 0, offen: 0 }, "entfallene Grundposition ist kein Nachtrag");
  // Rechnung: nur was zählt, fortlaufend, Summe = Auftrag
  const s = B.schlussDaten(p, e, [], f);
  assert.equal(s.daten.positionen.length, 4);
  assert.ok(s.daten.positionen.every((x) => !x.kenn));
  assert.equal(Math.round(s.daten.positionen.reduce((t, x) => t + x.gesamt, 0) * 100), Math.round(e.netto * 100));
  const re = B.rechnungBauen(db, { id: "r1", nr: "RE-2026-0001", art: s.art, projekt: p, kunde, heute: "2026-12-20", daten: s.daten });
  assert.equal(re.netto, e.netto);
  // E-Rechnung: genau diese Positionen, Summen stimmen
  db.firma.iban = "DE02120300000000202051"; db.firma.steuernummer = "143/123/12345";
  const re2 = B.rechnungBauen(db, { id: "r1", nr: "RE-2026-0001", art: s.art, projekt: p, kunde, heute: "2026-12-20", daten: s.daten });
  const xml = ciiXml(re2, { format: "zugferd" });
  assert.equal((xml.match(/<ram:IncludedSupplyChainTradeLineItem>/g) || []).length, 4);
  assert.ok(!xml.includes(grund.titel) || p.positionen.some((x) => x !== grund && x.titel === grund.titel));
  assert.deepEqual(erechnungPruefen(re2).fehler ?? [], []);
});

test("Nachlass: nach dem Auftrag eingefroren; alte Aufträge ohne das Feld rechnen wie bisher", () => {
  const db = standard(), p = projekt(db, { rabatt: 10 });
  A.auftragFesthalten(db, p, "2026-12-01");
  assert.equal(p.auftragStand.rabatt, 10);
  const vorher = R.projektRechnen(db, p);
  p.rabatt = 0;
  let e = R.projektRechnen(db, p);
  assert.deepEqual([e.netto, e.rabatt, e.rabattProzent, e.rabattFest], [vorher.netto, vorher.rabatt, 10, true]);
  assert.match(B.schlussDaten(p, e, [], f).daten.positionen.at(-1).titel, /Nachlass 10 %/);
  // alter Auftrag (vor dieser Stufe festgehalten): das Feld fehlt, es gilt weiter p.rabatt
  delete p.auftragStand.rabatt;
  e = R.projektRechnen(db, p);
  assert.deepEqual([e.rabatt, e.rabattProzent, e.rabattFest], [0, 0, false]);
  p.rabatt = 10;
  assert.equal(R.projektRechnen(db, p).netto, vorher.netto);
  // ohne Auftrag ist der Nachlass frei
  const q = projekt(db, { rabatt: 4 });
  assert.equal(R.projektRechnen(db, q).rabattFest, false);
});

test("Bibliothek: Favoriten zuerst, dann zuletzt verwendet, sonst gepflegte Reihenfolge", () => {
  const l = [{ id: "a" }, { id: "b" }, { id: "c", favorit: true }, { id: "d" }, { id: "e" }];
  assert.deepEqual(G.bausteineSortiert(l, ["e", "b"]).map((x) => x.b.id + (x.favorit ? "*" : x.zuletzt ? "'" : "")), ["c*", "e'", "b'", "a", "d"]);
  assert.deepEqual(G.zuletztMerken(["a", "b", "c"], "b", 3), ["b", "a", "c"]);
  assert.deepEqual(G.zuletztMerken(["a", "b", "c"], "x", 3), ["x", "a", "b"]);
});

test("Standard: Textbausteine für Vor- und Nachtext, am Projekt gewählt stehen sie in der Fassung", () => {
  const db = standard(), p = projekt(db);
  assert.ok(db.texte.angebotBausteine.some((b) => b.art === "vor") && db.texte.angebotBausteine.some((b) => b.art === "nach"));
  const normal = B.angebotFassung(db, p, kunde, { heute: "2026-12-01" });
  p.angebotTexte = { einleitung: "Eigener Vortext.", schluss: "Eigener Nachtext." };
  const fa = B.angebotFassung(db, p, kunde, { heute: "2026-12-01" });
  assert.equal(JSON.stringify(fa).includes("Eigener Vortext."), true);
  assert.equal(JSON.stringify(fa).includes("Eigener Nachtext."), true);
  assert.equal(JSON.stringify(normal).includes("Eigener Vortext."), false);
});
