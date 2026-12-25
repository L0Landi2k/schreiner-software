import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as K from "../js/kundeninfo.js";
import * as TB from "../js/textbausteine.js";

const JETZT = "2027-01-11T09:00:00.000Z"; // Montag
const HEUTE = "2027-01-11";
function db0() {
  const db = standard();
  db.kunden = [{ id: "k1", anrede: "Frau", name: "Anna Huber", email: "huber@example.org" }];
  db.projekte = [{ id: "p1", nr: "K-2027-001", titel: "Einbauschrank Flur", kundeId: "k1", status: "Auftrag", verlauf: [], positionen: [] }];
  db.termine = [];
  db.kundenupdates = [];
  return db;
}
const status = (db, p, s, zeit = JETZT) => { p.status = s; p.verlauf.unshift({ zeit, text: `Status: ${s}` }); };

test("Startwerte: fünf Etappen, „Fertigung beginnt“ ohne Foto, „Fertig“ fragt den Termin an", () => {
  const e = K.einstellung(standard());
  assert.equal(e.etappen.length, 5);
  assert.equal(e.etappen[0].foto, false);
  assert.equal(e.etappen.at(-1).fertig, true);
  assert.equal(e.etappen.find((x) => x.id === "start").bei, "fertigung");
  assert.equal(e.etappen.find((x) => x.id === "fertig").bei, "montage");
});

test("Schalter am Projekt hat Vorrang vor der Betriebsregel; ausgeschaltete Funktion gilt für alle", () => {
  const db = db0(), p = db.projekte[0];
  assert.equal(K.projektAn(db, p), true);
  p.kundenInfo = { an: false };
  assert.equal(K.projektAn(db, p), false);
  db.regeln.kundenUpdates.standardAn = false;
  p.kundenInfo = {};
  assert.equal(K.projektAn(db, p), false);
  p.kundenInfo = { an: true };
  assert.equal(K.projektAn(db, p), true);
  db.regeln.kundenUpdates.aktiv = false;
  assert.equal(K.projektAn(db, p), false);
  assert.deepEqual(K.faellig(db, JETZT), []);
});

test("Nächste Etappe für den Foto-Knopf: hinter der zuletzt gemeldeten, ohne „Fertigung beginnt“", () => {
  const db = db0(), p = db.projekte[0];
  assert.equal(K.naechsteEtappe(db, p).id, "zuschnitt");
  db.kundenupdates.push(K.meldungNeu({ id: "u1", projektId: "p1", etappeId: "zuschnitt", jetzt: JETZT, status: "gesendet" }));
  assert.equal(K.naechsteEtappe(db, p).id, "zusammenbau");
  db.kundenupdates.push(K.meldungNeu({ id: "u2", projektId: "p1", etappeId: "oberflaeche", jetzt: JETZT, status: "verworfen" }));
  assert.equal(K.naechsteEtappe(db, p).id, "fertig");
  db.kundenupdates.push(K.meldungNeu({ id: "u3", projektId: "p1", etappeId: "fertig", jetzt: JETZT, status: "gesendet" }));
  assert.equal(K.naechsteEtappe(db, p).id, "fertig", "nach Fertig bleibt Fertig (z. B. zweites Foto)");
});

test("Heute: Vorschlag aus der Werkstatt erscheint, gesendete und verworfene nicht", () => {
  const db = db0();
  db.kundenupdates.push(K.meldungNeu({ id: "u1", projektId: "p1", etappeId: "zuschnitt", fotos: ["foto:a"], von: "Max", jetzt: JETZT }));
  db.kundenupdates.push(K.meldungNeu({ id: "u2", projektId: "p1", etappeId: "zusammenbau", jetzt: JETZT, status: "gesendet" }));
  db.kundenupdates.push(K.meldungNeu({ id: "u3", projektId: "weg", etappeId: "zuschnitt", jetzt: JETZT })); // Projekt gelöscht
  const f = K.faellig(db, JETZT);
  assert.deepEqual(f.map((x) => [x.art, x.u?.id]), [["vorschlag", "u1"]]);
  // Kunde will keine Updates (mehr): wartendes Foto wird nicht angeboten
  db.projekte[0].kundenInfo = { an: false };
  assert.deepEqual(K.faellig(db, JETZT), []);
});

test("Heute: Status „Fertigung“ schlägt „Fertigung beginnt“ vor, „Montage“ die Fertig-Meldung, aber nur frisch", () => {
  const db = db0(), p = db.projekte[0];
  status(db, p, "Fertigung");
  assert.deepEqual(K.faellig(db, JETZT).map((x) => x.etappe.id), ["start"]);
  // schon gemeldet (oder bewusst übersprungen): kein Vorschlag mehr
  db.kundenupdates.push(K.meldungNeu({ id: "u1", projektId: "p1", etappeId: "start", jetzt: JETZT, status: "verworfen" }));
  assert.deepEqual(K.faellig(db, JETZT), []);
  status(db, p, "Montage");
  assert.deepEqual(K.faellig(db, JETZT).map((x) => x.etappe.id), ["fertig"]);
  // Status vor über 14 Tagen erreicht (z. B. vor dem Update): nichts nachträglich vorschlagen
  const db2 = db0(), p2 = db2.projekte[0];
  status(db2, p2, "Montage", "2026-12-01T08:00:00.000Z");
  assert.deepEqual(K.faellig(db2, JETZT), []);
  // Fertigung und Montage am selben Tag: nur die Fertig-Meldung
  const db3 = db0(), p3 = db3.projekte[0];
  status(db3, p3, "Fertigung"); status(db3, p3, "Montage");
  assert.deepEqual(K.faellig(db3, JETZT).map((x) => x.etappe.id), ["fertig"]);
  // abgeschlossen, ohne Kunde oder ausgeschaltet: nichts
  status(db3, p3, "Abgeschlossen");
  assert.deepEqual(K.faellig(db3, JETZT), []);
  const db4 = db0(), p4 = db4.projekte[0];
  status(db4, p4, "Montage"); p4.kundeId = "";
  assert.deepEqual(K.faellig(db4, JETZT), []);
  p4.kundeId = "k1"; p4.kundenInfo = { an: false };
  assert.deepEqual(K.faellig(db4, JETZT), []);
});

test("Fertig-Meldung schon gesendet: späterer Statuswechsel schlägt nichts Früheres vor", () => {
  const db = db0(), p = db.projekte[0];
  db.kundenupdates.push(K.meldungNeu({ id: "u1", projektId: "p1", etappeId: "fertig", jetzt: JETZT, status: "gesendet" }));
  status(db, p, "Fertigung"); status(db, p, "Montage");
  assert.deepEqual(K.faellig(db, JETZT), []);
});

test("Terminvorschläge: Werktage nach Vorlauf, ohne Wochenende, Feiertage und Tage mit Montage", () => {
  const db = db0();
  // Montag 11.01.2027 + 5 Werktage = Montag 18.01.; Vorschläge ab Dienstag 19.01.
  assert.deepEqual(K.terminVorschlaege(db, HEUTE), ["2027-01-19", "2027-01-20", "2027-01-21"]);
  db.termine.push({ id: "t1", datum: "2027-01-20", bis: "2027-01-21", art: "Montage", projektId: "x" });
  db.termine.push({ id: "t2", datum: "2027-01-22", art: "Aufmaß" }); // kein Montagetermin: bleibt frei
  assert.deepEqual(K.terminVorschlaege(db, HEUTE), ["2027-01-19", "2027-01-22", "2027-01-25"]);
  // Feiertag: Heilige Drei Könige (Mi 06.01.2027)
  assert.deepEqual(K.terminVorschlaege(db, "2026-12-30", { vorlauf: 1, anzahl: 3 }), ["2027-01-04", "2027-01-05", "2027-01-07"]);
  db.regeln.kundenUpdates.terminAnzahl = 0; // bewusst keine Vorschläge
  assert.deepEqual(K.terminVorschlaege(db, HEUTE), []);
});

test("Termintext: vereinbarte Montage nennen, sonst freie Tage zur Auswahl", () => {
  const db = db0(), p = db.projekte[0];
  const frei = K.terminText(db, p, HEUTE);
  assert.match(frei, /Passt Ihnen einer dieser Tage\?/);
  assert.match(frei, /– Dienstag, 19\. Januar/);
  db.termine.push({ id: "t1", projektId: "p1", datum: "2027-01-27", zeit: "08:00", art: "Montage" });
  assert.equal(K.terminText(db, p, HEUTE), "Wie vereinbart kommen wir am Mittwoch, 27. Januar um 08:00 Uhr zur Montage zu Ihnen.");
  db.termine = [];
  p.montageTermin = "2027-02-02";
  assert.match(K.terminText(db, p, HEUTE), /am Dienstag, 2\. Februar zur Montage/);
  assert.match(K.terminText(db, { id: "x" }, HEUTE, []), /Wann passt es Ihnen\?/);
});

test("Mail: Baustein „Baufortschritt“ mit Text der Etappe, Notiz und Link; leere Zeilen fallen weg", () => {
  const db = db0(), p = db.projekte[0], k = db.kunden[0];
  const u = { etappe: "zuschnitt", text: K.meldungText(db, "zuschnitt", "Die Eiche ist schön gemasert.") };
  const b = db.textbausteine.find((x) => x.id === "tb-fortschritt");
  const ohne = TB.bausteinFuellen(b, { db, kunde: k, projekt: p, heute: HEUTE, extra: K.mailWerte(db, p, u, HEUTE) });
  assert.equal(ohne.betreff, "Neues aus der Werkstatt: Einbauschrank Flur");
  assert.match(ohne.text, /^Sehr geehrte Frau Huber,\n\nein kurzer Blick in unsere Werkstatt: Die Teile für „Einbauschrank Flur“ werden gerade zugeschnitten\.\n\nDie Eiche ist schön gemasert\.\n/);
  assert.doesNotMatch(ohne.text, /\{|Alle Bilder/);
  assert.deepEqual(ohne.fehlt, []);
  const mit = TB.bausteinFuellen(b, { db, kunde: k, projekt: p, heute: HEUTE, extra: K.mailWerte(db, p, u, HEUTE, { link: "https://plattform.example/fortschritt/abc" }) });
  assert.match(mit.text, /Alle Bilder zu Ihrem Auftrag finden Sie jederzeit hier:\nhttps:\/\/plattform\.example\/fortschritt\/abc/);
});

test("Mail: Fertig-Meldung fragt den Montagetermin an", () => {
  const db = db0(), p = db.projekte[0], k = db.kunden[0];
  const b = TB.bausteinFuer(db.textbausteine, "fertig");
  assert.equal(b.id, "tb-fertig");
  const m = TB.bausteinFuellen(b, { db, kunde: k, projekt: p, heute: HEUTE, extra: K.mailWerte(db, p, { etappe: "fertig" }, HEUTE) });
  assert.equal(m.betreff, "Fertig: Einbauschrank Flur");
  assert.match(m.text, /ist in unserer Werkstatt fertig geworden\.\n\nJetzt fehlt nur noch der Montagetermin\./);
  assert.match(m.text, /– Mittwoch, 20\. Januar/);
});

test("Bausteine bei bestehenden Nutzern einmal nachreichen; gelöschte kommen nicht wieder", () => {
  const d = { meta: {}, textbausteine: TB.textbausteineStandard().filter((b) => !b.id.startsWith("tb-f")) };
  TB.textbausteineNachreichen(d);
  assert.ok(d.textbausteine.some((b) => b.id === "tb-fortschritt") && d.textbausteine.some((b) => b.id === "tb-fertig"));
  assert.equal(d.meta.kuBausteine, true);
  d.textbausteine = d.textbausteine.filter((b) => b.id !== "tb-fertig");
  TB.textbausteineNachreichen(d);
  assert.ok(!d.textbausteine.some((b) => b.id === "tb-fertig"));
  // nachgereichte Startwerte gelten im Abgleich als Saat, nicht als Änderung
  assert.equal(TB.istStandardSaat("textbausteine", "tb-fortschritt", d.textbausteine.find((b) => b.id === "tb-fortschritt")), true);
  assert.equal(TB.istStandardSaat("regeln", "kundenUpdates", K.kundenUpdatesStandard()), true);
});

test("Hilfen: Dateiname, Link, Kennung", () => {
  const db = db0();
  assert.equal(K.fotoName(db, "zusammenbau", 0), "Verleimen-und-Zusammenbau-1.jpg");
  assert.equal(K.kundenseiteLink("https://x.de/", "ab c"), "https://x.de/fortschritt/ab%20c");
  assert.equal(K.kundenseiteLink("", "t"), "");
  const t = K.neuesToken();
  assert.match(t, /^[0-9a-f]{32}$/);
  assert.notEqual(t, K.neuesToken());
  assert.equal(K.datumLang("2027-01-19"), "Dienstag, 19. Januar");
  const m = K.meldungNeu({ id: "u", projektId: "p", etappeId: "zuschnitt", etappeName: "Zuschnitt", notiz: " Eiche ", jetzt: JETZT });
  assert.equal(m.etappeName, "Zuschnitt");
  assert.equal(m.notiz, "Eiche");
});
