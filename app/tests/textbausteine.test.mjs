import test from "node:test";
import assert from "node:assert/strict";
import { textbausteineStandard, textbausteineErgaenzen, bausteinFuellen, bausteineFuer, anredeText, ersetzen, werteAus, emlBauen, kopfKodieren, antwortBetreff, adressenTeilen, naechsterTermin, ANLAESSE, SIGNATUR_STANDARD } from "../js/textbausteine.js";
import { mimeLesen, woerterDekodieren } from "../js/mime.js";

const db = () => ({
  firma: { name: "Schreinerei Muster GmbH", telefon: "089 123", email: "info@muster.de", web: "www.muster.de" },
  texte: { gruss: "Mit freundlichen Grüßen", signatur: SIGNATUR_STANDARD },
  termine: [
    { id: "t1", projektId: "p1", datum: "2026-12-01", zeit: "", art: "Aufmaß" },
    { id: "t2", projektId: "p1", datum: "2026-12-15", zeit: "08:00", art: "Montage" },
    { id: "t3", projektId: "p1", datum: "2026-12-20", zeit: "", art: "Lieferung" },
  ],
});
const kunde = { anrede: "Herr", name: "Thomas Müller", email: "t.mueller@example.org" };
const projekt = { id: "p1", nr: "K-2026-031", titel: "Einbauschrank Flur", betreff: "Einbauschrank im Flur", angebotNr: "A-2026-014", angebotDatum: "2026-12-03" };
const ich = { name: "Andreas Esser", gruss: "Liebe Grüße" };

test("Standard: jeder Anlass hat einen Baustein, alle mit Unterschrift, IDs eindeutig", () => {
  const l = textbausteineStandard();
  for (const a of ANLAESSE) assert.ok(l.some((b) => b.anlass === a.id), a.id);
  assert.equal(new Set(l.map((b) => b.id)).size, l.length);
  for (const b of l) assert.match(b.text, /\{unterschrift\}\s*$/, b.id);
  for (const b of l) assert.deepEqual(bausteinFuellen(b, { db: db(), kunde, projekt, benutzer: ich, heute: "2026-12-11" }).unbekannt, [], b.id);
});

test("Anrede aus dem Kundenstamm, eigene Briefanrede hat Vorrang", () => {
  assert.equal(anredeText({ anrede: "Herr", name: "Thomas Müller" }), "Sehr geehrter Herr Müller,");
  assert.equal(anredeText({ anrede: "Frau", name: "Dr. Anna Maria Schmidt" }), "Sehr geehrte Frau Schmidt,");
  assert.equal(anredeText({ anrede: "", name: "", firma: "Bau GmbH" }), "Sehr geehrte Damen und Herren,");
  assert.equal(anredeText({ anrede: "", name: "Kim Weber" }), "Guten Tag Kim Weber,");
  assert.equal(anredeText({ anrede: "Herr", name: "Thomas Müller", briefanrede: "Lieber Thomas," }), "Lieber Thomas,");
  assert.equal(anredeText(null), "Sehr geehrte Damen und Herren,");
});

test("Angebot senden: wie Andreas es schreibt, mit Name des Benutzers und eigener Grußformel", () => {
  const b = textbausteineStandard().find((x) => x.anlass === "angebot");
  const m = bausteinFuellen(b, { db: db(), kunde, projekt, benutzer: ich, beleg: "Angebot A-2026-014", heute: "2026-12-11" });
  assert.equal(m.betreff, "Ihr Angebot A-2026-014: Einbauschrank im Flur");
  assert.match(m.text, /^Sehr geehrter Herr Müller,\n\nvielen Dank für Ihre Anfrage\. Im Anhang finden Sie unser Angebot A-2026-014 für „Einbauschrank im Flur“/);
  assert.match(m.text, /jederzeit kontaktieren\.\n\nLiebe Grüße\n\nAndreas Esser\nSchreinerei Muster GmbH\nTel\. 089 123\nwww\.muster\.de\n$/);
  assert.deepEqual(m.fehlt, []);
});

test("Leere Platzhalter: Zeile „Tel.“ fällt weg, Lücken im Satz werden gemeldet", () => {
  const d = db(); d.firma.telefon = ""; d.firma.web = "";
  const w = werteAus({ db: d, kunde, benutzer: { name: "Anna" }, heute: "2026-12-11" });
  assert.equal(w.unterschrift, "Mit freundlichen Grüßen\n\nAnna\nSchreinerei Muster GmbH");
  const r = ersetzen("{anrede}\n\nIhr Termin am {termin} steht.\nTel. {telefon}\n{unbekannt}", w);
  assert.equal(r.text, "Sehr geehrter Herr Müller,\n\nIhr Termin am steht.\n{unbekannt}");
  assert.deepEqual(r.leer.sort(), ["telefon", "termin"]);
  assert.deepEqual(r.unbekannt, ["unbekannt"]);
  const f = bausteinFuellen({ betreff: "Termin {termin}", text: "{anrede} {termin}" }, { db: d, kunde, heute: "2026-12-11" });
  assert.deepEqual(f.fehlt, ["Termin"]);
  assert.equal(f.betreff, "Termin");
});

test("Termin, Rechnung, Kommission, Betrag", () => {
  assert.equal(naechsterTermin(db().termine, "p1", "2026-12-11").id, "t2");
  assert.equal(naechsterTermin(db().termine, "p1", "2027-01-01").id, "t3");
  const t = textbausteineStandard().find((x) => x.anlass === "termin");
  const m = bausteinFuellen(t, { db: db(), kunde, projekt, benutzer: ich, heute: "2026-12-11" });
  assert.equal(m.betreff, "Terminbestätigung: Montage am 15.12.2026, 08:00 Uhr");
  const r = { nr: "R-2026-007", art: "Schlussrechnung", brutto: 4760, faelligAm: "2026-12-25", betreff: "Einbauschrank im Flur", projektNr: "K-2026-031", kunde };
  const rb = textbausteineStandard().find((x) => x.anlass === "rechnung");
  const mr = bausteinFuellen(rb, { db: db(), rechnung: r, beleg: "Schlussrechnung R-2026-007", benutzer: ich, heute: "2026-12-11" });
  assert.equal(mr.betreff, "Schlussrechnung R-2026-007: Einbauschrank im Flur");
  assert.match(mr.text, /über 4\.760,00\s€ für „Einbauschrank im Flur“\. Bitte überweisen Sie den Betrag bis zum 25\.12\.2026\./);
  const a = bausteinFuellen(textbausteineStandard().find((x) => x.anlass === "auftrag"), { db: db(), kunde, projekt, heute: "2026-12-11" });
  assert.match(a.text, /Angebots A-2026-014 vom 03\.12\.2026\. Ihre Kommissionsnummer lautet K-2026-031\./);
});

test("Antwort: Betreff AW ohne Doppelung, Anrede aus Kunde", () => {
  assert.equal(antwortBetreff("Re: AW: Anfrage Küche"), "AW: Anfrage Küche");
  assert.equal(antwortBetreff("Anfrage"), "AW: Anfrage");
  const mail = { betreff: "Anfrage Einbauschrank", datum: "2026-12-10T09:00:00Z", von: "t.mueller@example.org", vonName: "Thomas Müller" };
  const b = textbausteineStandard().find((x) => x.anlass === "anfrage");
  const m = bausteinFuellen(b, { db: db(), kunde, mail, benutzer: ich, heute: "2026-12-11" });
  assert.equal(m.betreff, "AW: Anfrage Einbauschrank");
  assert.match(m.text, /^Sehr geehrter Herr Müller,/);
});

test("Reihenfolge je Anlass", () => {
  const l = textbausteineStandard();
  const r = bausteineFuer(l, "reklamation");
  assert.equal(r[0].anlass, "reklamation");
  assert.equal(r[1].anlass, "allgemein");
  assert.equal(r.length, l.length);
});

test("Umstellung: geänderte alte Mail-Texte bleiben, unveränderte bekommen den neuen Standard", () => {
  const d = { texte: { angebotMail: "{anrede}\n\nanbei erhalten Sie unser Angebot {angebot} für „{betreff}“.\n\nWenn Sie Fragen haben oder etwas anpassen möchten, rufen Sie uns gerne an.", rechnungMail: "{anrede}\n\nhier unsere Rechnung {beleg}." } };
  textbausteineErgaenzen(d);
  assert.equal(d.texte.signatur, SIGNATUR_STANDARD);
  assert.equal(d.textbausteine.find((b) => b.id === "tb-angebot").text, textbausteineStandard()[0].text);
  assert.equal(d.textbausteine.find((b) => b.id === "tb-rechnung").text, "{anrede}\n\nhier unsere Rechnung {beleg}.\n\n{unterschrift}");
  const vorher = d.textbausteine;
  textbausteineErgaenzen(d);
  assert.equal(d.textbausteine, vorher, "zweites Mal ändert nichts");
});

test("Adressen prüfen", () => {
  assert.deepEqual(adressenTeilen("a@b.de; <c@d.com>, x"), { gueltig: ["a@b.de", "c@d.com"], ungueltig: ["x"] });
});

test(".eml: Umlaute, Anhang, Antwortbezug, Entwurf – lesbar mit dem eigenen MIME-Leser", () => {
  const pdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 10, 0, 255, 128]);
  const eml = emlBauen({ von: "info@muster.de", vonName: "Schreinerei Müller", an: ["t.mueller@example.org"], betreff: "Ihr Angebot A-2026-014: Einbauschrank für Küche und Flur mit Glastüren – Überarbeitung", text: "Sehr geehrter Herr Müller,\n\nanbei.\n\nGrüße", anhaenge: [{ name: "Angebot_Größe.pdf", typ: "application/pdf", bytes: pdf }], inReplyTo: "abc@x.de", entwurf: true, datum: "2026-12-11T08:00:00Z" });
  assert.match(eml, /^X-Unsent: 1\r\n/);
  assert.ok(eml.split("\r\n").every((z) => z.length <= 998));
  const m = mimeLesen(eml);
  assert.equal(m.betreff, "Ihr Angebot A-2026-014: Einbauschrank für Küche und Flur mit Glastüren – Überarbeitung");
  assert.equal(m.vonName, "Schreinerei Müller");
  assert.deepEqual(m.an, ["t.mueller@example.org"]);
  assert.equal(m.text, "Sehr geehrter Herr Müller,\n\nanbei.\n\nGrüße");
  assert.equal(m.antwortAuf, "abc@x.de");
  assert.equal(m.anhaenge.length, 1);
  assert.equal(m.anhaenge[0].name, "Angebot_Größe.pdf");
  assert.deepEqual([...m.anhaenge[0].bytes], [...pdf]);
  const ohne = emlBauen({ an: ["a@b.de"], betreff: "Test", text: "x" });
  assert.doesNotMatch(ohne, /X-Unsent/);
  assert.equal(mimeLesen(ohne).text, "x");
  assert.equal(woerterDekodieren(kopfKodieren("Grüße äöü ".repeat(10))), "Grüße äöü ".repeat(10));
});
