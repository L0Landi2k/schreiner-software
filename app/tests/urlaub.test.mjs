import test from "node:test";
import assert from "node:assert/strict";
import { standard, demoBenutzer } from "../js/standard.js";
import * as U from "../js/urlaub.js";
import * as S from "../js/stunden.js";
import * as P from "../js/planung.js";

const db0 = () => { const db = standard(); db.benutzer = demoBenutzer(); db.termine = []; return db; };
const werker = (db) => db.benutzer.find((b) => b.id === "b3");
const ZEIT = "2026-12-01T08:00:00.000Z";
/** Antrag anlegen und (wahlweise) genehmigen. */
function abw(db, b, von, bis, extra = {}, genehmigt = true) {
  let a = U.antragNeu({ id: "a" + (db.abwesenheiten.length + 1), benutzer: b, von, bis, art: "urlaub", zeit: ZEIT, ...extra });
  if (genehmigt) { const r = U.genehmigen(db, a, { wer: "Karl Lindner", zeit: ZEIT }); assert.equal(r.fehler, undefined, r.fehler); a = r.a; }
  db.abwesenheiten.push(a);
  return a;
}

test("Urlaubstage: nur Arbeitstage, Feiertage und Wochenenden nicht, kurzer Freitag = 1 Tag, über den Jahreswechsel", () => {
  const db = db0(), b = werker(db);
  // Mo 21.12.2026 bis Fr 08.01.2027: 25.12. (Fr), 01.01. (Fr) und 06.01. (Mi, Bayern) sind Feiertage
  const tage = U.zaehltage(db, b, "2026-12-21", "2027-01-08");
  assert.equal(U.tageSumme(tage), 12);
  assert.equal(tage.filter((t) => t.datum.startsWith("2026")).length, 8);
  assert.equal(tage.filter((t) => t.datum.startsWith("2027")).length, 4);
  assert.ok(!tage.some((t) => ["2026-12-25", "2026-12-26", "2027-01-01", "2027-01-06"].includes(t.datum)));
  // Freitag mit 6 Std. Soll zählt als ganzer Tag
  assert.deepEqual(U.zaehltage(db, b, "2026-12-18", "2026-12-18"), [{ datum: "2026-12-18", soll: 6, t: 1 }]);
  // Woche mit Feiertag mittendrin: Mo 04.01. bis Fr 08.01.2027 = 4 Tage
  assert.equal(U.tageSumme(U.zaehltage(db, b, "2027-01-04", "2027-01-08")), 4);
  // Wochenende allein zählt nichts
  assert.deepEqual(U.zaehltage(db, b, "2026-12-19", "2026-12-20"), []);
  // ohne Bayern-Feiertage zählt der 06.01. mit
  db.regeln.arbeitszeit.feiertage = "DE";
  assert.equal(U.tageSumme(U.zaehltage(db, b, "2027-01-04", "2027-01-08")), 5);
});

test("Halber Tag, Teilzeit-Arbeitstage, Betriebsurlaub, Eintritt", () => {
  const db = db0(), b = werker(db);
  assert.deepEqual(U.zaehltage(db, b, "2026-12-14", "2026-12-14", true), [{ datum: "2026-12-14", soll: 4.25, t: 0.5 }]);
  assert.equal(U.tageSumme(U.zaehltage(db, b, "2026-12-14", "2026-12-15", true)), 2); // halb gilt nur für einen einzelnen Tag
  assert.equal(U.tageText(0.5), "½ Tag"); assert.equal(U.tageText(1), "1 Tag"); assert.equal(U.tageText(2.5), "2,5 Tage");
  // Teilzeit: nur Montag bis Mittwoch
  b.arbeitstage = [0, 1, 2];
  assert.deepEqual(U.zaehltage(db, b, "2026-12-14", "2026-12-18").map((t) => t.datum), ["2026-12-14", "2026-12-15", "2026-12-16"]);
  delete b.arbeitstage;
  // Betriebsurlaub kostet keinen Urlaubstag (die Tage sind für alle frei)
  db.regeln.arbeitszeit.freieTage = [{ id: "f", datum: "2026-12-28", bis: "2026-12-31", name: "Betriebsurlaub" }];
  assert.equal(U.tageSumme(U.zaehltage(db, b, "2026-12-21", "2027-01-08")), 8);
  // vor dem Eintritt zählt nichts
  b.eintritt = "2026-12-16";
  assert.deepEqual(U.zaehltage(db, b, "2026-12-14", "2026-12-18").map((t) => t.datum), ["2026-12-16", "2026-12-17", "2026-12-18"]);
});

test("Urlaubskonto: Anspruch aus den Regeln oder je Person, genommen, geplant, beantragt, Rest; Jahreswechsel getrennt", () => {
  const db = db0(), b = werker(db);
  assert.equal(U.konto(db, b, 2026, "2026-12-10").anspruch, db.regeln.urlaub.anspruch);
  b.urlaub = { anspruch: 28, jahre: { 2027: { anspruch: 26 } } };
  abw(db, b, "2026-12-07", "2026-12-08"); // 2 Tage, schon vorbei
  abw(db, b, "2026-12-21", "2027-01-08"); // 8 Tage 2026, 4 Tage 2027
  abw(db, b, "2027-02-01", "2027-02-01", { halb: true }, false); // beantragt, ½ Tag
  abw(db, b, "2026-12-14", "2026-12-14", { art: "abbau" }); // zählt nicht aufs Urlaubskonto
  abw(db, b, "2026-12-15", "2026-12-15", { art: "krank" });
  const k26 = U.konto(db, b, 2026, "2026-12-10");
  assert.deepEqual([k26.anspruch, k26.genommen, k26.geplant, k26.beantragt, k26.rest], [28, 2, 8, 0, 18]);
  const k27 = U.konto(db, b, 2027, "2026-12-10");
  assert.deepEqual([k27.anspruch, k27.genommen, k27.geplant, k27.beantragt, k27.rest, k27.restFrei], [26, 0, 4, 0.5, 22, 21.5]);
  // am 05.01.2027 ist ein Teil des Urlaubs genommen
  const spaeter = U.konto(db, b, 2027, "2027-01-05");
  assert.deepEqual([spaeter.genommen, spaeter.geplant], [2, 2]);
  // abgelehnt und zurückgenommen zählen nicht
  db.abwesenheiten.push(U.ablehnen(U.antragNeu({ id: "x", benutzer: b, von: "2027-03-01", bis: "2027-03-05", art: "urlaub", zeit: ZEIT }), { wer: "Karl", zeit: ZEIT, grund: "Montage" }));
  assert.equal(U.konto(db, b, 2027, "2026-12-10").beantragt, 0.5);
});

test("Übertrag aus dem Vorjahr verfällt nach dem Verfallstag, soweit er nicht genommen oder fest geplant ist", () => {
  const db = db0(), b = werker(db);
  b.urlaub = { anspruch: 30, jahre: { 2027: { uebertrag: 5 } } };
  abw(db, b, "2027-02-01", "2027-02-02"); // 2 Tage vor dem Verfall
  abw(db, b, "2027-06-07", "2027-06-11"); // 5 Tage danach
  const vorher = U.konto(db, b, 2027, "2027-03-01");
  assert.equal(vorher.verfall, "2027-03-31");
  assert.deepEqual([vorher.uebertrag, vorher.verfallen, vorher.verfaelltNoch, vorher.rest], [5, 0, 3, 28]);
  const danach = U.konto(db, b, 2027, "2027-04-01");
  assert.deepEqual([danach.verfallen, danach.rest], [3, 25]);
  // eigener Verfallstag für das Jahr, oder kein Verfall
  b.urlaub.jahre[2027].verfall = "2027-06-30";
  assert.equal(U.konto(db, b, 2027, "2027-07-01").verfallen, 0);
  db.regeln.urlaub.verfall = ""; delete b.urlaub.jahre[2027].verfall;
  assert.equal(U.konto(db, b, 2027, "2027-12-31").verfallen, 0);
  assert.equal(U.restFuerUebertrag(db, b, 2027, "2027-12-31"), 28);
});

test("Alte Einträge „Urlaub“ am Feierabend zählen im Urlaubskonto mit, aber nicht doppelt", () => {
  const db = db0(), b = werker(db);
  db.feierabende.push({ ...S.vorschlag(db, b, "2026-11-02"), art: "urlaub" }, { ...S.vorschlag(db, b, "2026-11-03"), art: "urlaub" }, { ...S.vorschlag(db, b, "2026-11-04"), art: "krank" });
  assert.equal(U.konto(db, b, 2026, "2026-12-10").genommen, 2);
  abw(db, b, "2026-11-03", "2026-11-05"); // überdeckt den 03.11.
  const k = U.konto(db, b, 2026, "2026-12-10");
  assert.deepEqual([k.genommen, k.alt], [4, 1]); // 02.11. (alt) + 03.–05.11.
});

test("Genehmigen hält Tage und Wirkung fest; spätere Regeländerung schreibt nichts um", () => {
  const db = db0(), b = werker(db);
  const a = abw(db, b, "2027-01-04", "2027-01-08");
  assert.equal(a.tage, 4);
  assert.deepEqual([a.status, a.urlaub, a.stunden, a.krank, a.artName, a.entschiedenVon], ["genehmigt", true, "soll", false, "Urlaub", "Karl Lindner"]);
  db.regeln.arbeitszeit.feiertage = "DE"; // 06.01. wäre jetzt ein Arbeitstag
  db.regeln.urlaub.arten.find((x) => x.id === "urlaub").urlaub = false;
  assert.equal(U.tageZahl(db, a), 4);
  assert.equal(U.konto(db, b, 2027, "2027-01-01").geplant, 4);
  // ein neuer Antrag rechnet mit den neuen Regeln
  assert.equal(U.tageZahl(db, U.antragNeu({ id: "n", benutzer: b, von: "2027-01-04", bis: "2027-01-08", art: "abbau", zeit: ZEIT })), 5);
});

test("Antrag prüfen: Zeitraum, Art, kein Arbeitstag, Überschneidung mit eigenem Antrag", () => {
  const db = db0(), b = werker(db);
  const neu = (von, bis, x = {}) => U.antragNeu({ id: "n", benutzer: b, von, bis, art: "urlaub", zeit: ZEIT, ...x });
  assert.equal(U.antragFehler(db, neu("2026-12-14", "2026-12-15")), "");
  assert.match(U.antragFehler(db, { ...neu("2026-12-14", ""), bis: "2026-12-11" }), /vor dem ersten/);
  assert.match(U.antragFehler(db, neu("2026-12-19", "2026-12-20")), /kein Arbeitstag/);
  assert.match(U.antragFehler(db, neu("2026-12-14", "", { art: "gibtsnicht" })), /Art/);
  abw(db, b, "2026-12-14", "2026-12-16");
  assert.match(U.antragFehler(db, neu("2026-12-16", "2026-12-18")), /schon etwas genehmigt/);
  assert.equal(U.antragFehler(db, neu("2026-12-17", "2026-12-18")), "");
  // die Arten für den Antrag: ohne Krank
  assert.deepEqual(U.antragArten(db).map((x) => x.id), ["urlaub", "abbau", "unbezahlt", "sonstiges"]);
  assert.equal(U.krankArt(db).id, "krank");
});

test("Zurücknehmen: Person nur Antrag oder Zukunft (wird wieder Antrag), Büro storniert; bestätigter Monat bleibt gesperrt", () => {
  const db = db0(), b = werker(db);
  const zukunft = abw(db, b, "2027-02-01", "2027-02-05"), laeuft = abw(db, b, "2026-12-09", "2026-12-11");
  const r1 = U.zuruecknehmen(db, zukunft, { heute: "2026-12-10", zeit: ZEIT });
  assert.equal(r1.a.status, "beantragt");
  assert.ok(!("tageListe" in r1.a) && !("entschiedenVon" in r1.a));
  assert.equal(U.zuruecknehmen(db, r1.a, { heute: "2026-12-10", zeit: ZEIT }).a.status, "storniert");
  assert.match(U.zuruecknehmen(db, laeuft, { heute: "2026-12-10", zeit: ZEIT }).fehler, /Büro/);
  const r2 = U.zuruecknehmen(db, laeuft, { buero: true, heute: "2026-12-10", wer: "Karl", zeit: ZEIT });
  assert.deepEqual([r2.a.status, r2.a.entschiedenVon, r2.a.tageListe], ["storniert", "Karl", undefined]);
  // Monat bestätigt: weder genehmigen noch zurücknehmen
  db.stundenabschluesse.push({ id: S.abschlussId(b.id, "2026-11"), benutzerId: b.id, monat: "2026-11" });
  assert.equal(U.gesperrterMonat(db, b.id, "2026-10-30", "2026-12-02"), "2026-11");
  const nach = U.antragNeu({ id: "k", benutzer: b, von: "2026-11-26", bis: "2026-11-27", art: "krank", zeit: ZEIT });
  assert.match(U.genehmigen(db, nach, { wer: "Karl", zeit: ZEIT }).fehler, /November 2026 ist im Stundenkonto schon bestätigt/);
  db.stundenabschluesse = [];
  const ok = U.genehmigen(db, nach, { wer: "Karl", zeit: ZEIT });
  db.abwesenheiten.push(ok.a);
  db.stundenabschluesse.push({ id: S.abschlussId(b.id, "2026-11"), benutzerId: b.id, monat: "2026-11" });
  assert.match(U.zuruecknehmen(db, ok.a, { buero: true, heute: "2026-12-10", zeit: ZEIT }).fehler, /bestätigt/);
});

test("Wer sieht was: Kollegen nur „abwesend“ und nur Genehmigtes, Krank nie als krank; Büro und die Person die Art", () => {
  const db = db0(), b = werker(db), kollege = db.benutzer[3];
  const krank = abw(db, b, "2026-12-14", "2026-12-15", { art: "krank" });
  const offen = abw(db, b, "2027-02-01", "2027-02-05", {}, false);
  assert.deepEqual(U.sicht(db, krank, { ichId: kollege.id }), { id: krank.id, benutzerId: b.id, von: "2026-12-14", bis: "2026-12-15", halb: false, status: "genehmigt", text: "abwesend", krank: false });
  assert.equal(U.sicht(db, offen, { ichId: kollege.id }), null);
  assert.equal(U.sicht(db, krank, { ichId: b.id }).text, "Krank");
  assert.equal(U.sicht(db, offen, { ichId: b.id }).status, "beantragt");
  assert.deepEqual([U.sicht(db, krank, { alles: true }).text, U.sicht(db, krank, { alles: true }).krank], ["Krank", true]);
  assert.equal(U.abwesendAm(db, b, "2026-12-14", { ichId: kollege.id }).text, "abwesend");
  assert.equal(U.abwesendAm(db, b, "2026-12-16", { alles: true }), null);
  // beim Antrag: wer fehlt im Zeitraum (nur Namen, ohne die Person selbst, nur genehmigt)
  assert.deepEqual(U.werFehlt(db, "2026-12-15", "2026-12-18", kollege.id), [b.name]);
  assert.deepEqual(U.werFehlt(db, "2026-12-15", "2026-12-18", b.id), []);
  assert.deepEqual(U.werFehlt(db, "2027-02-01", "2027-02-05", kollege.id), []);
});

test("Team-Urlaubsplan und Mindestbesetzung", () => {
  const db = db0(), b = werker(db), kollege = db.benutzer[3];
  abw(db, b, "2026-12-21", "2027-01-08");
  abw(db, kollege, "2026-12-23", "2026-12-23", { art: "krank" });
  const p = U.plan(db, "2026-12", { ichId: kollege.id });
  assert.equal(p.tage.length, 31);
  assert.equal(p.tage[24].frei, "1. Weihnachtstag");
  const z = p.zeilen.find((x) => x.benutzer.id === b.id);
  assert.equal(z.zellen[20].a.text, "abwesend"); // 21.12.
  assert.equal(z.zellen[24].a, null); // Feiertag: keine Abwesenheit, der Tag ist für alle frei
  assert.equal(z.zellen[25].frei, true); // Samstag
  assert.equal(p.zeilen.find((x) => x.benutzer.id === kollege.id).zellen[22].a.text, "Krank"); // eigene Zeile: mit Art
  assert.deepEqual(p.unter, []); // Regel aus
  db.regeln.urlaub.mindestbesetzung = 4;
  assert.deepEqual(U.plan(db, "2026-12", {}).unter, ["2026-12-23"]); // 5 Personen, 2 fehlen
  assert.deepEqual(U.besetzung(db, "2026-12-22"), { soll: 5, da: 4 });
  assert.deepEqual(U.unterbesetzt(db, "2026-12-21", "2026-12-24", db.benutzer[4].id).map((x) => x.datum), ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
  assert.deepEqual(U.unterbesetzt(db, "2026-12-14", "2026-12-18", db.benutzer[4].id), []);
});

test("Listen: offene Anträge fürs Büro, eigene aktuelle für „Heute“", () => {
  const db = db0(), b = werker(db);
  const a1 = abw(db, b, "2027-03-01", "2027-03-05", {}, false), a2 = abw(db, db.benutzer[3], "2027-02-01", "2027-02-02", {}, false);
  abw(db, b, "2026-12-21", "2026-12-23");
  db.abwesenheiten.push({ ...U.ablehnen(U.antragNeu({ id: "alt", benutzer: b, von: "2026-10-05", bis: "2026-10-06", art: "urlaub", zeit: ZEIT }), { wer: "Karl", zeit: "2026-09-20T08:00:00Z" }) });
  db.abwesenheiten.push({ ...U.ablehnen(U.antragNeu({ id: "neu", benutzer: b, von: "2027-01-11", bis: "2027-01-12", art: "urlaub", zeit: ZEIT }), { wer: "Karl", zeit: "2026-12-09T08:00:00Z", grund: "Montage Praxis" }) });
  assert.deepEqual(U.offeneAntraege(db).map((a) => a.id), [a2.id, a1.id]);
  assert.deepEqual(U.meineAktuellen(db, b.id, "2026-12-10").map((a) => a.id), ["a3", "neu", a1.id]);
  assert.equal(U.imJahr(db, b.id, 2027).length, 2);
});

// ---------- Zusammenspiel mit dem Stundenkonto ----------
test("Stundenkonto: genehmigter Urlaub/Krank zählt wie der Tagestyp, keine Frage, kein fehlender Tag; Abbau erst am Tag selbst", () => {
  const db = db0(), b = werker(db), R = S.regeln(db);
  b.kontoAb = "2026-12-07"; b.kontoStart = 10;
  for (const d of ["2026-12-07", "2026-12-08"]) db.feierabende.push(S.vorschlag(db, b, d));
  abw(db, b, "2026-12-09", "2026-12-10"); // Urlaub Mi, Do
  abw(db, b, "2026-12-11", "2026-12-11", { art: "krank" }); // Fr
  abw(db, b, "2026-12-14", "2026-12-14", { art: "abbau" }); // Mo: −8,5
  abw(db, b, "2026-12-15", "2026-12-15", { art: "unbezahlt" });
  assert.equal(S.freiGrund(db, R, b, "2026-12-09"), "Urlaub");
  assert.equal(S.freiGrund(db, R, db.benutzer[3], "2026-12-09"), null);
  assert.deepEqual(S.fehlendeTage(db, b, "2026-12-07", "2026-12-15"), []);
  assert.deepEqual(S.offeneTage(db, b, "2026-12-16"), []);
  assert.equal(S.saldo(db, b, undefined, "2026-12-11"), 10); // Urlaub und Krank: Soll erfüllt
  assert.equal(S.saldo(db, b, undefined, "2026-12-13"), 10); // der Abbau-Tag ist noch nicht da
  assert.equal(S.saldo(db, b, undefined, "2026-12-14"), 1.5);
  assert.equal(S.saldo(db, b, undefined, "2026-12-16"), 1.5); // unbezahlt: weder Plus noch Minus
  const m = S.monat(db, b, "2026-12", "2026-12-16");
  assert.equal(m.fehlt, 0);
  assert.deepEqual([m.urlaubstage, m.kranktage, m.summe], [2, 1, -8.5]);
  const mi = m.tage.find((t) => t.datum === "2026-12-09");
  assert.deepEqual([mi.eintrag.virtuell, mi.eintrag.art, mi.eintrag.name, mi.diff, mi.soll], [true, "urlaub", "Urlaub", 0, 8.5]);
  assert.equal(m.tage.find((t) => t.datum === "2026-12-15").eintrag.art, "unbezahlt");
  // Lohn-Tabelle: Tage stehen drin, dazu Urlaubs- und Kranktage des Monats
  const csv = S.monatCsv(db, "2026-12", "2026-12-16");
  assert.match(csv, /Felix Wagner;2026-12-09;Urlaub;;;;8,50;8,50;0,00;;;1\r\n/);
  assert.match(csv, /Felix Wagner;2026-12-14;Überstunden abbauen;;;;0,00;8,50;-8,50;;;\r\n/);
  assert.match(csv, /Felix Wagner;;Urlaubstage;;;;;;;;;2\r\n/);
  assert.match(csv, /Felix Wagner;;Kranktage;;;;;;;;;1\r\n/);
  // ein echter Eintrag am selben Tag geht vor (z. B. doch gearbeitet)
  db.feierabende.push({ ...S.vorschlag(db, db.benutzer[3], "2026-12-09"), benutzerId: b.id, id: S.eintragId(b.id, "2026-12-09"), art: "arbeit", beginn: "07:00", ende: "11:00", pause: 15, soll: 0 });
  assert.equal(S.monat(db, b, "2026-12", "2026-12-16").tage.filter((t) => t.datum === "2026-12-09").length, 1);
  assert.equal(S.saldo(db, b, undefined, "2026-12-16"), 5.25);
});

test("Stundenkonto: halber Urlaubstag halbiert das Soll, der Feierabend wird weiter erfragt", () => {
  const db = db0(), b = werker(db), R = S.regeln(db);
  b.kontoAb = "2026-12-14";
  abw(db, b, "2026-12-14", "2026-12-14", { halb: true });
  assert.equal(S.freiGrund(db, R, b, "2026-12-14"), null);
  const v = S.vorschlag(db, b, "2026-12-14");
  assert.deepEqual([v.soll, v.ende], [4.25, "11:15"]);
  assert.deepEqual(S.fehlendeTage(db, b, "2026-12-14", "2026-12-14"), ["2026-12-14"]);
  db.feierabende.push({ ...v, ende: "11:30", pause: S.pauseVon(R, { ...v, ende: "11:30" }) });
  const m = S.monat(db, b, "2026-12", "2026-12-15");
  assert.deepEqual([m.summe, m.urlaubstage], [0, 0.5]);
  assert.equal(U.konto(db, b, 2026, "2026-12-15").genommen, 0.5);
  // halber Tag Überstunden abbauen: Soll bleibt, das Minus kommt aus der kürzeren Anwesenheit
  abw(db, b, "2026-12-15", "2026-12-15", { halb: true, art: "abbau" });
  assert.equal(S.vorschlag(db, b, "2026-12-15").soll, 8.5);
});

test("Fehlende Tage: nichts vor dem Eintritt und nach dem Austritt, Teilzeit, Korrektur ersetzt keinen Feierabend", () => {
  const db = db0(), b = werker(db);
  b.kontoAb = "2026-12-01"; b.eintritt = "2026-12-09";
  assert.equal(S.kontoAb(db, b), "2026-12-09");
  assert.deepEqual(S.offeneTage(db, b, "2026-12-12"), ["2026-12-09", "2026-12-10", "2026-12-11"]);
  assert.deepEqual(S.monat(db, b, "2026-12", "2026-12-12").tage.filter((t) => t.fehlt).map((t) => t.datum), ["2026-12-11", "2026-12-10", "2026-12-09"]);
  b.austritt = "2026-12-10";
  assert.deepEqual(S.offeneTage(db, b, "2026-12-16"), ["2026-12-09", "2026-12-10"]);
  assert.equal(S.monat(db, b, "2026-12", "2026-12-16").fehlt, 2);
  delete b.austritt; delete b.eintritt;
  // Teilzeit Mo–Mi: Donnerstag und Freitag fehlen nicht
  b.arbeitstage = [0, 1, 2]; b.kontoAb = "2026-12-07";
  assert.deepEqual(S.offeneTage(db, b, "2026-12-12"), ["2026-12-07", "2026-12-08", "2026-12-09"]);
  delete b.arbeitstage;
  // Korrektur (Auszahlung) an einem Arbeitstag: der Feierabend dieses Tages fehlt weiter, in Liste und Monat gleich
  db.feierabende.push({ id: "k1", benutzerId: b.id, person: b.name, datum: "2026-12-08", art: "korrektur", stunden: -2 });
  assert.ok(S.offeneTage(db, b, "2026-12-12").includes("2026-12-08"));
  assert.ok(S.monat(db, b, "2026-12", "2026-12-12").tage.some((t) => t.fehlt && t.datum === "2026-12-08"));
  // Ohne eingetragenen Kontobeginn läuft das Konto ab dem ersten Tag, auch wenn der aus einer Abwesenheit kommt? Nein: erst ab dem ersten Feierabend
  const neu = db.benutzer[4];
  abw(db, neu, "2026-12-07", "2026-12-08");
  assert.equal(S.kontoAb(db, neu), "");
  assert.deepEqual(S.offeneTage(db, neu, "2026-12-12"), []);
});

// ---------- Planung ----------
test("Wochenplan: Abwesenheit und Feiertag stehen in der Zelle, die Kapazität sinkt anteilig", () => {
  const db = db0(), b = werker(db), chef = db.benutzer[0], kollege = db.benutzer[3];
  abw(db, b, "2026-12-21", "2026-12-22"); // Mo, Di
  abw(db, b, "2026-12-23", "2026-12-23", {}, false); // Mi beantragt: mindert nichts
  abw(db, kollege, "2026-12-21", "2026-12-21", { art: "krank" });
  const plan = P.wochenplan(db, [], "2026-12-21", chef);
  assert.deepEqual(plan.feiertage, ["", "", "", "", "1. Weihnachtstag"]);
  const z = plan.zeilen.find((x) => x.benutzer?.id === b.id);
  assert.deepEqual(z.zellen.map((c) => c.abwesend?.status || ""), ["genehmigt", "genehmigt", "beantragt", "", ""]);
  assert.equal(z.zellen[0].abwesend.text, "Urlaub");
  assert.equal(z.zellen[4].feiertag, "1. Weihnachtstag");
  // 40 Std. − Mo 8,5 − Di 8,5 − Feiertag Fr 6 = 17
  assert.deepEqual([z.kapazitaetVoll, z.kapazitaet], [40, 17]);
  assert.equal(plan.zeilen.find((x) => x.benutzer?.id === chef.id).kapazitaet, 34);
  // Werkstatt sieht nur die eigene Zeile, dort die eigene Art
  const eigen = P.wochenplan(db, [], "2026-12-21", kollege);
  assert.deepEqual(eigen.zeilen.map((x) => x.name), ["Ganzes Team", kollege.name]);
  assert.equal(eigen.zeilen[1].zellen[0].abwesend.text, "Krank");
  // Rolle mit „alle Termine“, aber ohne „Urlaub genehmigen“: sieht nur „abwesend“
  db.rollen.find((r) => r.id === "meister").urlaubGenehmigen = false;
  const meister = P.wochenplan(db, [], "2026-12-21", db.benutzer[1]);
  assert.equal(meister.zeilen.find((x) => x.benutzer?.id === kollege.id).zellen[0].abwesend.text, "abwesend");
  assert.equal(meister.zeilen.find((x) => x.benutzer?.id === b.id).zellen[2].abwesend, null); // fremder Antrag bleibt verborgen
  // Teilzeit 20 Std. an Mo–Mi, Mo Urlaub: ein Drittel der Sollstunden der Woche fehlt
  kollege.arbeitstage = [0, 1, 2]; kollege.wochenstunden = 20;
  assert.equal(P.wochenplan(db, [], "2026-12-21", chef).zeilen.find((x) => x.benutzer?.id === kollege.id).kapazitaet, 15.75);
  // Termin für eine abwesende Person: Namen für die Warnung
  assert.deepEqual(P.terminTrifftAbwesenheit(db, { datum: "2026-12-22", bis: "2026-12-23" }, [b.name, chef.name]), [b.name]);
  assert.deepEqual(P.terminTrifftAbwesenheit(db, { datum: "2026-12-23" }, [b.name]), []); // nur beantragt
});

test("Rollen-Kennzeichen: Status nur vorwärts ohne „löschen“, eigene Projekte für „nur Zeiten“", () => {
  const db = db0(), rolle = (id) => db.rollen.find((r) => r.id === id);
  assert.equal(P.darfLoeschen(rolle("leitung")), true);
  assert.equal(P.darfLoeschen(rolle("werkstatt")), false);
  assert.equal(P.darfLoeschen(null), false);
  const [anfrage, angebot, auftrag, fertigung, montage, fertig] = db.status;
  assert.equal(P.statusErlaubt(db, rolle("werkstatt"), auftrag, fertigung), true);
  assert.equal(P.statusErlaubt(db, rolle("werkstatt"), fertigung, montage), true);
  assert.equal(P.statusErlaubt(db, rolle("werkstatt"), montage, fertigung), false); // zurück
  assert.equal(P.statusErlaubt(db, rolle("werkstatt"), anfrage, angebot), false); // vor dem Auftrag: Büro
  assert.equal(P.statusErlaubt(db, rolle("werkstatt"), angebot, auftrag), false);
  assert.equal(P.statusErlaubt(db, rolle("werkstatt"), montage, fertig), false); // Abschluss: Büro
  assert.equal(P.statusErlaubt(db, rolle("leitung"), montage, anfrage), true);
  assert.equal(P.statusErlaubt(db, rolle("werkstatt"), montage, montage), true);
  rolle("werkstatt").loeschen = true; // pflegbar
  assert.equal(P.statusErlaubt(db, rolle("werkstatt"), montage, anfrage), true);
  // nur Zeiten
  assert.equal(rolle("zeiten").nurZeiten, true);
  const azubi = { id: "b9", name: "Emil Sommer", rolle: "zeiten" };
  db.benutzer.push(azubi);
  db.termine = [
    { id: "t1", datum: "2026-12-14", bis: "2026-12-16", person: azubi.name, projektId: "p1" },
    { id: "t2", datum: "2026-12-16", person: azubi.name, projektId: "p2" }, // morgen
    { id: "t3", datum: "2026-12-17", person: azubi.name, projektId: "p3" }, // übermorgen
    { id: "t4", datum: "2026-12-15", person: "Felix Wagner", projektId: "p4" }, // fremd
    { id: "t5", datum: "2026-12-15", person: "", projektId: "p5" }, // ganzes Team
  ];
  db.uhren = [{ id: "u", benutzerId: azubi.id, projektId: "p6" }];
  assert.deepEqual([...P.eigeneProjektIds(db, azubi, "2026-12-15")].sort(), ["p1", "p2", "p6"]);
});
