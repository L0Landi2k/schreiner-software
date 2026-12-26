import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as D from "../js/dokumente.js";
import { dokumenteMischen } from "../js/abgleich.js";
import { suchen } from "../js/erkennen.js";
import { mailVerarbeiten } from "../js/eingang.js";

const MB = 1024 * 1024;
const dok = (id, x = {}) => ({ id, name: id + ".pdf", art: "plan", typ: "application/pdf", groesse: 2 * MB, wer: "Anna", benutzerId: "b1", zeit: "2026-12-20T08:00:00Z", datei: "pdok:" + id, nurBuero: false, quelle: "upload", ...x });
const basis = () => {
  const db = standard();
  db.kunden = [{ id: "k1", nr: "1001", name: "Familie Berger", firma: "", ort: "Passau" }, { id: "k2", nr: "1002", name: "Herr Huber", firma: "", ort: "Linz" }];
  db.projekte = [
    { id: "p1", nr: "2026-001", titel: "Einbauschrank", kundeId: "k1", status: db.status[2], positionen: [], dokumente: [dok("plan"), dok("an", { art: "angebot", nurBuero: true, name: "Angebot AN-2026-001.pdf" }), dok("alt", { geloescht: "2026-12-21T09:00:00Z" })] },
    { id: "p2", nr: "2026-002", titel: "Küche", kundeId: "k2", status: db.status.at(-1), positionen: [] },
  ];
  return db;
};

test("Startwerte: Arten stehen in den Regeln, Angebot/Rechnung/Vertrag sind nur Büro", () => {
  const db = standard(), r = db.regeln.dokumente;
  assert.ok(r.maxMb > 0 && r.geraetMb > 0);
  assert.deepEqual(r.arten.filter((a) => a.nurBuero).map((a) => a.id), ["angebot", "rechnung", "vertrag"]);
  for (const id of ["plan", "foto-baustelle", "foto-fertig", "lieferschein", "sonstiges"]) assert.equal(D.nurBueroFuer(db.regeln, id), false, id);
  assert.equal(D.artName(db.regeln, "plan"), "Plan/Zeichnung");
  assert.equal(D.artName(db.regeln, "gibt-es-nicht"), "Sonstiges");
  // Werkstatt bekommt die „nur Büro“-Arten nicht zur Auswahl
  assert.ok(!D.artenWahl(db.regeln, false).some((a) => a.nurBuero));
  assert.ok(D.artenWahl(db.regeln, true).some((a) => a.id === "rechnung"));
});

test("Datei prüfen: PDF und Bilder, Größe aus den Regeln, Bilder ohne Grenze (werden verkleinert)", () => {
  const r = standard().regeln;
  assert.equal(D.dateiPruefen({ name: "Plan.pdf", type: "application/pdf", size: 3 * MB }, r).ok, true);
  const zuGross = D.dateiPruefen({ name: "Plan.pdf", type: "application/pdf", size: 21 * MB }, r);
  assert.equal(zuGross.ok, false); assert.match(zuGross.grund, /zu groß \(21 MB, höchstens 20 MB\)/);
  assert.equal(D.dateiPruefen({ name: "IMG_1.jpg", type: "image/jpeg", size: 30 * MB }, r).bild, true);
  assert.equal(D.dateiPruefen({ name: "IMG_2.HEIC", type: "", size: MB }, r).ok, true); // Handy ohne Typ: Endung zählt
  assert.match(D.dateiPruefen({ name: "liste.xlsx", type: "application/vnd.ms-excel", size: 100 }, r).grund, /weder PDF noch Bild/);
  assert.match(D.dateiPruefen({ name: "leer.pdf", type: "application/pdf", size: 0 }, r).grund, /leer/);
  r.dokumente.maxMb = 5;
  assert.equal(D.dateiPruefen({ name: "Plan.pdf", type: "application/pdf", size: 6 * MB }, r).ok, false);
});

test("Neues Dokument: Art-Vorschlag nach Typ, „nur Büro“ folgt der Art, Name bekommt eine Endung", () => {
  const r = standard().regeln;
  assert.equal(D.artVorschlag(r, { name: "x.pdf", type: "application/pdf" }), "plan");
  assert.equal(D.artVorschlag(r, { name: "x.jpg", type: "image/jpeg" }), "foto-baustelle");
  // Belege am Namen erkennen, nie als frei sichtbarer „Plan“
  assert.equal(D.artVorschlag(r, { name: "Angebot_AN-2026-0049_unterschrieben.pdf", type: "application/pdf" }), "angebot");
  assert.equal(D.artVorschlag(r, { name: "RE-2026-0012 Rechnung.pdf", type: "application/pdf" }), "rechnung");
  assert.equal(D.artVorschlag(r, { name: "AB 24-1187.pdf", type: "application/pdf" }), "vertrag");
  assert.equal(D.artVorschlag(r, { name: "Grundriss Küche Stand 12.pdf", type: "application/pdf" }), "plan");
  assert.equal(D.artVorschlag(r, { name: "Abholung.pdf", type: "application/pdf" }), "plan");
  const d = D.dokumentNeu(r, { id: "d1", name: "image", typ: "image/jpeg", groesse: 1000, datei: "pdok:d1", wer: "Tom", benutzerId: "b3", zeit: "2026-12-25T08:00:00Z" });
  assert.deepEqual({ name: d.name, art: d.art, nurBuero: d.nurBuero, quelle: d.quelle }, { name: "image.jpg", art: "foto-baustelle", nurBuero: false, quelle: "upload" });
  assert.equal(D.dokumentNeu(r, { id: "d2", name: "RE.pdf", typ: "application/pdf", art: "rechnung", datei: "pdok:d2" }).nurBuero, true);
  // ausdrücklich gesetzt (Werkstatt legt nie etwas Verborgenes an)
  assert.equal(D.dokumentNeu(r, { id: "d3", name: "x.pdf", typ: "application/pdf", art: "plan", datei: "pdok:d3", nurBuero: false }).nurBuero, false);
  assert.equal(D.artSetzen(r, { art: "plan", nurBuero: false }, "angebot").nurBuero, true);
  assert.equal(D.groesseText(1.5 * MB), "1,5 MB"); assert.equal(D.groesseText(2048), "2 KB"); assert.equal(D.groesseText(0), "");
});

test("Sicht: Werkstatt sieht keine „nur Büro“-Dokumente, niemand sieht gelöschte; ändern darf Büro oder wer hochgeladen hat", () => {
  const p = basis().projekte[0];
  assert.deepEqual(D.sichtbareDokumente(p, { buero: true }).map((d) => d.id).sort(), ["an", "plan"]);
  assert.deepEqual(D.sichtbareDokumente(p, { buero: false }).map((d) => d.id), ["plan"]);
  assert.deepEqual(D.sichtbareDokumente(p, { buero: true, art: "angebot" }).map((d) => d.id), ["an"]);
  assert.deepEqual(D.sichtbareDokumente({}, {}), []);
  const eigen = dok("f", { benutzerId: "b3" });
  assert.equal(D.darfAendern(eigen, { buero: false, benutzerId: "b3" }), true);
  assert.equal(D.darfAendern(eigen, { buero: false, benutzerId: "b4" }), false);
  assert.equal(D.darfAendern(eigen, { buero: true, benutzerId: "b1" }), true);
  const v = D.loeschvermerk(eigen, { wer: "Tom", zeit: "2026-12-25T09:00:00Z" });
  assert.equal(v.geloescht, "2026-12-25T09:00:00Z"); assert.equal(v.datei, undefined); assert.equal(v.id, "f");
});

test("Gesendeter Beleg: Rechnung und Angebotsfassung je einmal, Abnahme für alle, Entwurf gar nicht", () => {
  const p = { id: "p1", nr: "2026-001", abnahme: { unterschrieben: true, datum: "2026-12-24" }, dokumente: [] };
  const re = D.belegAblage({ art: "rechnung", projekt: p, rechnung: { id: "r1", nr: "RE-2026-007" }, titel: "Rechnung RE-2026-007" });
  assert.deepEqual(re, { id: "v-rechnung-RE-2026-007", art: "rechnung", bezug: "rechnung:RE-2026-007", nurBuero: true, name: "Rechnung RE-2026-007.pdf" });
  // Angebot: ohne Fassung (Entwurf, nur heruntergeladen) nichts; mit Fassung genau ein Eintrag je Fassung
  const info = { art: "angebot", projekt: p, stand: { art: "Angebot", nr: "AN-2026-001", brutto: 1190 }, titel: "Angebot AN-2026-001" };
  assert.equal(D.belegAblage(info), null);
  const a1 = D.belegAblage(info, { fassungId: "f1" }), a1b = D.belegAblage({ ...info, fassungId: "f1" }), a2 = D.belegAblage(info, { fassungId: "f2" });
  assert.equal(a1.id, a1b.id); assert.notEqual(a1.id, a2.id); assert.equal(a1.nurBuero, true); assert.equal(a1.art, "angebot");
  assert.equal(D.belegLiegtAb(p, a1), false);
  p.dokumente.push({ id: a1.id, bezug: a1.bezug, geloescht: "x" });
  assert.equal(D.belegLiegtAb(p, a1), true); // auch gelöscht: nicht von selbst wieder anlegen
  assert.equal(D.belegLiegtAb(p, a2), false);
  const nt = D.belegAblage({ art: "angebot", projekt: p, stand: { art: "Nachtragsangebot", nr: "AN-2026-001-N", datum: "2026-12-20", brutto: 238 }, titel: "Nachtragsangebot AN-2026-001-N" });
  assert.equal(nt.art, "angebot"); assert.match(nt.bezug, /^nachtrag:AN-2026-001-N:2026-12-20:23800$/);
  const ab = D.belegAblage({ art: "abnahme", projekt: p, titel: "Abnahmeprotokoll 2026-001" });
  assert.equal(ab.nurBuero, false); assert.equal(ab.art, "abnahme");
  assert.equal(D.belegAblage({ art: "abnahme", projekt: { id: "p1", abnahme: { unterschrieben: false } }, titel: "x" }), null);
  assert.equal(D.belegAblage({ art: "bestellung", titel: "Bestellung" }), null);
});

test("Fotos aus dem Projekt: Aufmaß, Hinweise, Abnahme, Aufgaben und Kunden-Updates als Verweise, jedes einmal", () => {
  const db = basis(), p = db.projekte[0];
  p.aufmass = [{ id: "a1", raum: "Flur", datum: "2026-12-01", fotos: ["foto:a", "foto:b"] }];
  p.hinweise = [{ id: "h1", text: "x", wer: "Anna", zeit: "2026-12-10T08:00:00Z", foto: "foto:c" }, { id: "h2", text: "ohne", foto: "" }];
  p.abnahme = { datum: "2026-12-20", fotos: ["foto:d", "foto:a"] };
  db.aufgaben = [{ id: "m1", projektId: "p1", foto: "foto:e", erstellt: "2026-12-21" }, { id: "m2", projektId: "p2", foto: "foto:fremd" }];
  db.kundenupdates = [{ id: "u1", projektId: "p1", status: "gesendet", von: "Tom", fotos: ["foto:f"] }, { id: "u2", projektId: "p1", status: "verworfen", fotos: ["foto:weg"] }];
  const f = D.fotoSammlung(db, p);
  assert.deepEqual(f.map((x) => x.ref).sort(), ["foto:a", "foto:b", "foto:c", "foto:d", "foto:e", "foto:f"]);
  assert.equal(f.find((x) => x.ref === "foto:a").woher, "Aufmaß Flur");
  assert.equal(f.find((x) => x.ref === "foto:e").woher, "Mangel");
  assert.equal(f.find((x) => x.ref === "foto:f").woher, "Kunden-Update von Tom");
  assert.deepEqual(D.fotoSammlung(db, null), []);
});

test("Mails in der Akte: dem Projekt zugeordnet oder nur dem Kunden; Werbung nicht; von Hand zuordnen und aufheben", () => {
  const db = basis();
  db.post = [
    { id: "m1", datum: "2026-12-20T10:00:00Z", von: "berger@example.org", vonName: "Familie Berger", betreff: "Maße", kundeId: "k1", projektId: "p1", klasse: "kunde", anhaenge: [{ id: "a1", name: "Skizze.pdf" }, { id: "a2", name: "logo.png", inline: true }] },
    { id: "m2", datum: "2026-12-22T10:00:00Z", von: "berger@example.org", betreff: "Frage", kundeId: "k1", projektId: "", klasse: "kunde", anhaenge: [] },
    { id: "m3", datum: "2026-12-23T10:00:00Z", von: "berger@example.org", betreff: "Küche", kundeId: "k1", projektId: "px", klasse: "kunde" },
    { id: "m4", datum: "2026-12-24T10:00:00Z", von: "x@example.org", betreff: "Rabatt!", kundeId: "k1", projektId: "p1", klasse: "werbung" },
    { id: "m5", datum: "2026-12-24T11:00:00Z", von: "huber@example.org", betreff: "Anfrage", kundeId: "", projektId: "", klasse: "kundenanfrage", anhaenge: [] },
  ];
  const l = D.mailsFuer(db, db.projekte[0]);
  assert.deepEqual(l.map((m) => m.id), ["m2", "m1"]); // neueste zuerst, anderes Projekt und Werbung nicht
  assert.deepEqual([l[0].nurKunde, l[1].nurKunde, l[1].anhaenge, l[1].von], [true, false, 1, "Familie Berger"]);
  // Auswahl: Suche über Kunde/Titel/Nummer, Projekte des Kunden der Mail zuerst
  assert.deepEqual(D.projektWahl(db, "", "k2").map((x) => x.id), ["p2", "p1"]);
  assert.deepEqual(D.projektWahl(db, "berger schrank").map((x) => x.id), ["p1"]);
  assert.deepEqual(D.projektWahl(db, "2026-002").map((x) => x.id), ["p2"]);
  // Zuordnen: Projekt und dessen Kunde, Vermerk im Nachweis
  const m5 = db.post[4];
  D.mailZuordnen(m5, db.projekte[1], { wer: "Anna", zeit: "2026-12-25T08:00:00Z" });
  assert.deepEqual([m5.projektId, m5.kundeId, m5.zuordnungHand], ["p2", "k2", true]);
  assert.deepEqual(D.mailsFuer(db, db.projekte[1]).map((m) => m.id), ["m5"]);
  D.mailZuordnen(m5, null, { wer: "Anna", zeit: "2026-12-25T08:05:00Z" });
  assert.equal(m5.projektId, ""); assert.equal(m5.nachweis.length, 2); assert.match(m5.nachweis[1].was, /aufgehoben/);
  // Anhang ablegen: Art aus der Klasse der Mail
  assert.equal(D.anhangArt(db.regeln, { klasse: "eingangsrechnung" }, { name: "RE.pdf" }), "rechnung");
  assert.equal(D.anhangArt(db.regeln, { klasse: "kunde" }, { name: "Skizze.pdf" }), "plan");
  assert.equal(D.anhangArt(db.regeln, { klasse: "kunde" }, { name: "IMG.jpg", typ: "image/jpeg" }), "foto-baustelle");
});

test("Von Hand zugeordnete Mail: erneutes Einlesen überschreibt Kunde und Projekt nicht", () => {
  const db = basis();
  const m = { id: "m9", quelle: "Datei", von: "irgendwer@example.org", vonName: "", betreff: "Kommission 2026-001", datum: "2026-12-24T10:00:00Z", anhaenge: [], stand: "neu", kundeId: "k2", projektId: "p2", zuordnungHand: true };
  const lesen = (mail) => mailVerarbeiten(db, mail, { text: "Guten Tag, eine kurze Frage.", anhaenge: [], dokumente: [], fehler: [] }, { zeit: "2026-12-25T08:00:00Z", wer: "Test", heute: "2026-12-25", kiVerfuegbar: false }).mail;
  const mit = lesen(m);
  assert.deepEqual([mit.kundeId, mit.projektId], ["k2", "p2"]);
  assert.equal(lesen({ ...m, id: "m10", zuordnungHand: false }).projektId, "p1"); // ohne den Vermerk gilt die Erkennung (Nummer im Betreff)
});

test("Suche findet Dokumente nach Namen; „nur Büro“ nicht in der Werkstatt-Ansicht, gelöschte nie", () => {
  const db = basis();
  db.projekte[0].dokumente.push(dok("g", { name: "Grundriss Dachgeschoss.pdf" }));
  const treffer = (q, opt) => suchen(db, q, opt).flatMap((g) => g.treffer).filter((t) => t.typ === "Dokument");
  assert.deepEqual(treffer("grundriss").map((t) => [t.titel, t.link]), [["Grundriss Dachgeschoss.pdf", "#/projekt/p1/dokumente"]]);
  assert.deepEqual(treffer("angebot").map((t) => t.id), ["an"]);
  assert.equal(treffer("angebot", { buero: false }).length, 0);
  assert.equal(treffer("alt.pdf").length, 0);
});

test("dokumenteMischen: nie aus Fehlen löschen, Vermerk gewinnt, Felder je Eintrag", () => {
  const b = [dok("a"), dok("b")];
  // eine Seite kennt „b“ nicht (Werkstatt ohne „nur Büro“): bleibt
  assert.deepEqual(dokumenteMischen(b, [dok("a")], b, true).map((d) => d.id), ["a", "b"]);
  assert.deepEqual(dokumenteMischen(b, b, [dok("a")], true).map((d) => d.id), ["a", "b"]);
  assert.deepEqual(dokumenteMischen(undefined, undefined, [dok("x")], true).map((d) => d.id), ["x"]);
  const weg = { id: "a", name: "a.pdf", geloescht: "2026-12-25T09:00:00Z" };
  assert.deepEqual(dokumenteMischen(b, [weg, dok("b")], [dok("a", { name: "neu.pdf" }), dok("b")], false)[0], weg);
  assert.deepEqual(dokumenteMischen(b, [dok("a", { name: "neu.pdf" }), dok("b")], [weg, dok("b")], true)[0], weg);
  const m = dokumenteMischen(b, [dok("a", { name: "neu.pdf" }), dok("b")], [dok("a", { art: "sonstiges" }), dok("b")], true)[0];
  assert.deepEqual([m.name, m.art], ["neu.pdf", "sonstiges"]);
});
