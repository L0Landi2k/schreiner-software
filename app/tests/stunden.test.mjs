import test from "node:test";
import assert from "node:assert/strict";
import { standard, demoBenutzer } from "../js/standard.js";
import * as S from "../js/stunden.js";

const db0 = () => { const db = standard(); db.benutzer = demoBenutzer(); db.feierabende = []; db.stundenabschluesse = []; db.termine = []; return db; };
const werker = (db) => db.benutzer.find((b) => b.id === "b3");
const tag = (db, b, datum, x = {}) => { const e = { ...S.vorschlag(db, b, datum), ...x }; db.feierabende.push(e); return e; };

test("Regelarbeitszeit: Mo–Do 8,5 Std., Fr 6 Std., zusammen 40 Std.", () => {
  const R = S.regeln(db0());
  assert.equal(S.sollTag(R, "2026-12-14").stunden, 8.5); // Montag
  assert.equal(S.sollTag(R, "2026-12-18").stunden, 6); // Freitag
  assert.equal(S.sollTag(R, "2026-12-19").an, false); // Samstag
  assert.equal(S.wochenSoll(R), 40);
});

test("Feierabend 17:00 statt 16:15 = +0,75 Std.; Mittag ausgelassen +0,5; früher heim mit Mittag ausgelassen = 0", () => {
  const db = db0(), b = werker(db), R = S.regeln(db);
  const e = S.vorschlag(db, b, "2026-12-14");
  assert.equal(S.tagRechnen(e).diff, 0); // pünktlich
  assert.equal(S.tagRechnen({ ...e, ende: "17:00" }).diff, 0.75);
  const ohneMittag = { ...e, mittagAusgelassen: true };
  assert.equal(S.tagRechnen({ ...ohneMittag, pause: S.pauseVon(R, ohneMittag) }).diff, 0.5);
  const frueher = { ...e, ende: "15:45", mittagAusgelassen: true };
  assert.equal(S.tagRechnen({ ...frueher, pause: S.pauseVon(R, frueher) }).diff, 0);
  // Freitag: Regelpause 15 Min. enthält keinen Mittag → Schalter wirkungslos
  const fr = S.vorschlag(db, b, "2026-12-18");
  assert.equal(S.mittagMoeglich(R, fr), false);
  assert.equal(S.pauseVon(R, { ...fr, mittagAusgelassen: true }), 15);
  // Früher gegangen = Minusstunden
  assert.equal(S.tagRechnen({ ...fr, ende: "12:15" }).diff, -1);
  // Urlaub/Krank zählen wie Soll, Überstunden abbauen zieht das Soll ab, Korrektur zählt direkt
  assert.equal(S.tagRechnen({ ...e, art: "urlaub" }).diff, 0);
  assert.equal(S.tagRechnen({ ...e, art: "abbau" }).diff, -8.5);
  assert.equal(S.tagRechnen({ art: "korrektur", stunden: -10 }).diff, -10);
});

test("Spätere Änderung der Regelarbeitszeit schreibt alte Tage nicht um", () => {
  const db = db0(), b = werker(db);
  tag(db, b, "2026-12-14", { ende: "17:00" });
  db.regeln.arbeitszeit = S.regeln(db);
  db.regeln.arbeitszeit.tage[0] = { an: true, beginn: "07:00", ende: "15:00", pause: 30 };
  assert.equal(S.saldo(db, b), 0.75);
});

test("Kommission: letzte Stempelung des Tages, sonst Werkstatt", () => {
  const db = db0(), b = werker(db);
  assert.equal(S.vorschlag(db, b, "2026-12-14").projektId, "");
  db.zeiten = [
    { id: "1", benutzerId: b.id, person: b.name, datum: "2026-12-14", projektId: "p1", bis: "2026-12-14T10:00:00Z" },
    { id: "2", benutzerId: b.id, person: b.name, datum: "2026-12-14", projektId: "p2", bis: "2026-12-14T14:00:00Z" },
    { id: "3", benutzerId: "b4", person: "x", datum: "2026-12-14", projektId: "p9", bis: "2026-12-14T15:00:00Z" },
  ];
  assert.equal(S.vorschlag(db, b, "2026-12-14").projektId, "p2");
  db.uhren = [{ id: "u", benutzerId: b.id, projektId: "p3", start: "2026-12-14T14:30:00Z" }];
  assert.equal(S.vorschlag(db, b, "2026-12-14").projektId, "p3"); // laufende Uhr zuerst
});

test("Feiertage Bayern, Betriebsurlaub und Urlaub im Kalender zählen nicht als fehlend", () => {
  assert.equal(S.ostern(2026), "2026-04-05");
  assert.equal(S.ostern(2027), "2027-03-28");
  const ft = S.feiertage(2026, "BY");
  assert.equal(ft.get("2026-06-04"), "Fronleichnam");
  assert.equal(ft.get("2026-11-01"), "Allerheiligen");
  assert.equal(ft.size, 13);
  assert.equal(S.feiertage(2026, "DE").size, 9);
  assert.equal(S.feiertage(2026, "BY", ["Mariä Himmelfahrt"]).has("2026-08-15"), false);
  const db = db0(), b = werker(db), R = S.regeln(db);
  assert.equal(S.freiGrund(db, R, b, "2026-12-25"), "1. Weihnachtstag");
  db.regeln.arbeitszeit = { ...R, freieTage: [{ id: "f", datum: "2026-12-28", bis: "2026-12-31", name: "Betriebsurlaub" }] };
  db.termine = [{ id: "t", datum: "2026-12-22", art: "Urlaub", person: b.name }];
  const R2 = S.regeln(db);
  assert.equal(S.freiGrund(db, R2, b, "2026-12-30"), "Betriebsurlaub");
  assert.equal(S.freiGrund(db, R2, b, "2026-12-22"), "Urlaub");
  assert.equal(S.freiGrund(db, R2, db.benutzer[4], "2026-12-22"), null); // Urlaub gilt nur für die Person
  assert.deepEqual(S.fehlendeTage(db, b, "2026-12-21", "2027-01-04"), ["2026-12-21", "2026-12-23", "2026-12-24", "2027-01-04"]);
});

test("Erinnerung: offene Tage erst ab Kontobeginn und höchstens nachtragTage zurück", () => {
  const db = db0(), b = werker(db);
  assert.deepEqual(S.offeneTage(db, b, "2026-12-16"), []); // noch nie eingetragen → keine Flut
  tag(db, b, "2026-12-10");
  assert.deepEqual(S.offeneTage(db, b, "2026-12-16"), ["2026-12-11", "2026-12-14", "2026-12-15"]);
  b.kontoAb = "2026-11-02";
  assert.equal(S.offeneTage(db, b, "2026-12-16")[0], "2026-12-02"); // 14 Tage zurück
  b.ueberstunden = false;
  assert.deepEqual(S.offeneTage(db, b, "2026-12-16"), []);
});

test("Monat, Saldo mit Übertrag, Bestätigung sperrt, Büro-Übersicht und CSV", () => {
  const db = db0(), b = werker(db);
  b.kontoStart = 4;
  b.kontoAb = "2026-11-30";
  tag(db, b, "2026-11-30", { ende: "17:15" }); // +1
  tag(db, b, "2026-12-01", { ende: "17:00" }); // +0,75
  tag(db, b, "2026-12-02", { art: "krank" });
  tag(db, b, "2026-12-04", { ende: "12:15" }); // Fr −1
  db.feierabende.push({ id: "k1", benutzerId: b.id, person: b.name, datum: "2026-12-05", art: "korrektur", stunden: -2, notiz: "ausgezahlt" });
  const m = S.monat(db, b, "2026-12", "2026-12-08");
  assert.equal(m.vorher, 5);
  assert.equal(m.summe, -2.25);
  assert.equal(m.nachher, 2.75);
  assert.deepEqual(m.tage.filter((t) => t.fehlt).map((t) => t.datum), ["2026-12-07", "2026-12-03"]);
  assert.equal(S.saldo(db, b), 2.75);
  assert.equal(S.selbstAenderbar(db, b.id, "2026-12-01", "2026-12-08"), true);
  db.stundenabschluesse.push(S.abschlussBauen(db, b, "2026-11", "2026-12-08", "Karl Lindner", "2026-12-08T09:00:00Z"));
  assert.equal(db.stundenabschluesse[0].saldo, 5);
  assert.equal(S.gesperrt(db, b.id, "2026-11-30"), true);
  assert.equal(S.selbstAenderbar(db, b.id, "2026-11-30", "2026-12-08"), false);
  assert.equal(S.selbstAenderbar(db, b.id, "2026-12-09", "2026-12-08"), false); // Zukunft
  const team = S.teamMonat(db, "2026-12", "2026-12-08");
  assert.equal(team.find((x) => x.benutzer.id === b.id).saldo, 2.75);
  const csv = S.monatCsv(db, "2026-12", "2026-12-08");
  assert.match(csv, /Felix Wagner;2026-12-01;Gearbeitet;07:00;17:00;45;9,25;8,50;0,75;Werkstatt;/);
  assert.match(csv, /Felix Wagner;2026-12-03;fehlt/);
  assert.match(csv, /Summe Monat;;;;;;-2,25/);
});

test("Anzeige: Vorzeichen und Dauer", () => {
  assert.equal(S.stdText(0.75), "+0,75");
  assert.equal(S.stdText(-1.5), "−1,50");
  assert.equal(S.stdText(2), "+2");
  assert.equal(S.stdText(0), "0");
  assert.equal(S.dauerText(0.75), "45 Min.");
  assert.equal(S.dauerText(1.25), "1 Std. 15 Min.");
  assert.equal(S.dauerText(2), "2 Std.");
});

test("Pausen zählen nur, soweit die Person da war", () => {
  const db = db0(), b = werker(db), R = S.regeln(db);
  const rechne = (x) => { const e = { ...S.vorschlag(db, b, x.datum || "2026-12-14"), ...x }; return S.tagRechnen({ ...e, pause: S.pauseVon(R, e) }); };
  assert.equal(rechne({ ende: "11:00" }).ist, 3.75); // vor dem Mittag gegangen: nur Frühstück
  assert.equal(rechne({ beginn: "10:00" }).ist, 5.75); // nach dem Frühstück gekommen: nur Mittag
  assert.equal(rechne({ ende: "12:15" }).ist, 4.75); // 15 Min. vom Mittag
  assert.equal(S.mittagMoeglich(R, S.vorschlag(db, b, "2026-12-14")), true);
  assert.equal(S.mittagMoeglich(R, { ...S.vorschlag(db, b, "2026-12-14"), ende: "11:00" }), false);
});

test("Arbeit an freien Tagen zählt voll, ohne Vorbelegung des Feierabends", () => {
  const db = db0(), b = werker(db), R = S.regeln(db);
  const sa = S.vorschlag(db, b, "2026-12-19");
  assert.equal(sa.soll, 0);
  assert.equal(sa.ende, "");
  const e = { ...sa, beginn: "08:00", ende: "12:00" };
  assert.equal(S.tagRechnen({ ...e, pause: S.pauseVon(R, e) }).diff, 3.75);
  const ft = S.vorschlag(db, b, "2026-12-25");
  assert.equal(ft.soll, 0);
  const f = { ...ft, ende: "16:15" };
  assert.equal(S.tagRechnen({ ...f, pause: S.pauseVon(R, f) }).diff, 9); // 25.12.2026 ist ein Freitag: nur Frühstückspause
});
