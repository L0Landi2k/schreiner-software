import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../js/eingang.js";
import { anhangLesen, zeilenAusTextstuecken, inhaltsart } from "../js/lesen.js";
import { werkzeugeNode } from "./hilfe/pdf.mjs";
import { zipBauen } from "./hilfe/zip.mjs";
import { ciiXml } from "./hilfe/erechnung.mjs";
import { betrieb, rechnungZeilen, pdf, textBytes, mail, verarbeiten, HEUTE } from "./hilfe/post.mjs";

const RD = "2026-12-02";
const zr = (text, rd = RD, lieferant = null, er = null) => E.leistungszeitraum(betrieb(), text, rd, lieferant, er);
const rl = (text, h) => E.rechnungLesen(betrieb(), text, h);
const ohneZeit = (db) => JSON.stringify(db);

// =====================================================================================================================
// Beträge, Daten, IBAN
// =====================================================================================================================
test("Beträge: deutsche Formate, Währung vorn/hinten, negativ, Prozent ist kein Betrag", () => {
  for (const [s, w] of [["1.234,56", 1234.56], ["1234,56 €", 1234.56], ["EUR 1.234,56", 1234.56], ["€ 12,00", 12], ["-1.234,56", -1234.56], ["1.234,56-", -1234.56], ["1.000.000,00", 1e6], ["0,99", 0.99], ["EUR 1234.56", 1234.56], ["1234.56 €", 1234.56]]) assert.equal(E.betragLesen(s), w, s);
  assert.equal(E.betragLesen("19,00 %"), null);
  assert.equal(E.betragLesen("am 03.12.2026"), null);
  assert.equal(E.betragLesen("Menge 1.000 Stk"), null);
  assert.deepEqual(E.betraegeIn("Netto 100,00  19 %  19,00  Brutto 119,00").map((b) => b.wert), [100, 19, 119]);
});

test("Daten: 03.12.2026, 3.12.26, 3. Dezember 2026, 03. Dez. 2026, 2026-12-03, März mit Umlaut", () => {
  for (const s of ["03.12.2026", "3.12.26", "3. Dezember 2026", "03. Dez. 2026", "2026-12-03", "3.12.2026", "03/12/2026", "Datum:03.12.2026"]) assert.equal(E.datumLesen(s), "2026-12-03", s);
  assert.equal(E.datumLesen("1. März 2027"), "2027-03-01");
  assert.equal(E.datumLesen("31.02.2026"), "");
  assert.equal(E.datumLesen("1.234,56"), "");
});

test("IBAN: Prüfziffer Mod 97, Länge je Land, Leerzeichen", () => {
  assert.ok(E.ibanGueltig("DE89 3704 0044 0532 0130 00"));
  assert.ok(E.ibanGueltig("AT611904300234573201"));
  assert.ok(!E.ibanGueltig("DE89370400440532013001"));
  assert.ok(!E.ibanGueltig("DE8937040044053201300")); // zu kurz
  assert.ok(!E.ibanGueltig(""));
});

test("Ortszeit Berlin: 23:30 UTC ist schon der nächste Tag; Sommerzeit", () => {
  assert.equal(E.tagBerlin("2026-12-09T23:30:00Z"), "2026-12-10");
  assert.equal(E.tagBerlin("2026-07-09T22:30:00Z"), "2026-07-10");
  assert.equal(E.tagBerlin("2026-07-09T21:30:00Z"), "2026-07-09");
  assert.equal(E.sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

// =====================================================================================================================
// Rechnung lesen
// =====================================================================================================================
test("Rechnung lesen: Kopftabelle, Summenblock, Skonto, IBAN, USt-Id, Kundennummer", () => {
  const r = rl(rechnungZeilen().map((z) => (Array.isArray(z) ? z.join("  ") : z)).join("\n"));
  assert.deepEqual([r.art, r.nummer, r.datum, r.netto, r.ust, r.brutto], ["Rechnung", "RE-2026-11873", RD, 500, 95, 595]);
  assert.deepEqual(r.steuer, [{ satz: 19, netto: 500, ust: 95 }]);
  assert.equal(r.faelligAm, "2027-01-01");
  assert.deepEqual(r.skonto, { prozent: 2, bis: "2026-12-12" });
  assert.equal(r.iban, "DE89370400440532013000");
  assert.equal(r.ustId, "DE123456789");
  assert.equal(r.kundennr, "K-4711");
  assert.equal(r.zahlung, "offen");
  assert.equal(r.mehrere, false);
});

test("Rechnung lesen: Nummer und Datum in einer Zeile, Bezeichnungen in einer Zeile, Rechnungsdatum vor Lieferdatum", () => {
  let r = rl("Rechnung Nr. 4711 vom 03.12.2026\nLieferdatum: 28.11.2026\nNetto 100,00 MwSt 19% 19,00 Brutto 119,00");
  assert.deepEqual([r.nummer, r.datum, r.netto, r.ust, r.brutto], ["4711", "2026-12-03", 100, 19, 119]);
  r = rl("RECHNUNG\nDatum der Lieferung: 20.11.2026\nRechnungs-Nr.: 2026/00451\nRechnungsdatum: 01.12.2026\nGesamtbetrag 59,50 EUR\nenthaltene MwSt 19% 9,50");
  assert.deepEqual([r.nummer, r.datum, r.brutto, r.ust, r.netto], ["2026/00451", "2026-12-01", 59.5, 9.5, 50]);
  r = rl("Rechnung\nBeleg-Nr. 88\nDatum\n05.12.2026\nGesamtbetrag inkl. 19 % MwSt 119,00 €");
  assert.deepEqual([r.nummer, r.datum, r.brutto, r.ust, r.netto], ["88", "2026-12-05", 119, 19, 100]);
});

test("Rechnung lesen: mehrere Steuersätze, Zahlbetrag nach Anzahlung, Rechnungsadresse ist kein Titel", () => {
  const r = rl("Schlussrechnung\nRechnungsnummer: SR-9\nRechnungsdatum: 01.12.2026\nNettobetrag 1.000,00\n7% USt auf 200,00 14,00\n19% USt auf 800,00 152,00\nGesamtbetrag 1.166,00\nabzgl. Anzahlung 500,00\nZahlbetrag 666,00");
  assert.deepEqual(r.steuer, [{ satz: 7, netto: 200, ust: 14 }, { satz: 19, netto: 800, ust: 152 }]);
  assert.deepEqual([r.netto, r.ust, r.brutto, r.zahlbetrag], [1000, 166, 1166, 666]);
  assert.equal(E.dokArt(betrieb(), "Auftragsbestätigung AB-77\nRechnungsadresse: Schreinerei\nGesamt 100,00"), "auftragsbestaetigung");
  assert.equal(E.dokArt(betrieb(), "Lieferschein 4711\nRechnung folgt separat"), "lieferschein");
});

test("Rechnung lesen: Art Gutschrift, Abschlagsrechnung, Mahnung (Titel oder Dateiname)", () => {
  assert.equal(rl("Gutschrift\nGutschrift-Nr. G-12\nzu Rechnungsnummer 4711\nDatum 01.12.2026\nGesamtbetrag 119,00").art, "Gutschrift");
  const g = rl("Gutschrift\nGutschrift-Nr. G-12\nzu Rechnungsnummer 4711\nDatum 01.12.2026\nGesamtbetrag 119,00");
  assert.deepEqual([g.nummer, g.mehrere, g.zahlung], ["G-12", false, "keine"]);
  assert.equal(rl("1. Abschlagsrechnung\nRechnungsnummer A-1\nDatum 01.12.2026").art, "Abschlagsrechnung");
  assert.equal(rl("Zahlungserinnerung\nRechnungsnummer 4711 vom 01.10.2026 offen 119,00\nRechnungsnummer 4712 offen 50,00").art, "Mahnung");
  assert.equal(rl("Zahlungserinnerung\nRechnungsnummer 4711\nRechnungsnummer 4712").mehrere, false);
  assert.equal(rl("Nr. 5\nBetrag 10,00", { dateiname: "Gutschrift_5.pdf" }).art, "Gutschrift");
});

test("Rechnung lesen: Fälligkeit aus „zahlbar innerhalb 14 Tagen“, „Zahlungsziel 30 Tage netto“, „fällig am“, „sofort“", () => {
  const f = (z) => rl(`Rechnung Nr. 1\nRechnungsdatum 02.12.2026\n${z}`);
  assert.equal(f("Zahlbar innerhalb 14 Tagen ohne Abzug.").faelligAm, "2026-12-16");
  assert.equal(f("Zahlungsziel: 30 Tage netto").faelligAm, "2027-01-01");
  assert.equal(f("Bitte zahlen Sie bis 20.12.2026.").faelligAm, "2026-12-20");
  assert.equal(f("Fällig am: 3. Januar 2027").faelligAm, "2027-01-03");
  assert.equal(f("Zahlbar sofort ohne Abzug").faelligAm, RD);
  const s = f("Zahlungsbedingung: 14 Tage 3 %, 30 Tage netto");
  assert.deepEqual([s.faelligAm, s.skonto], ["2027-01-01", { prozent: 3, bis: "2026-12-16" }]);
  assert.deepEqual(f("Bei Zahlung bis 09.12.2026 abzüglich 2 % Skonto, zahlbar bis 01.01.2027").skonto, { prozent: 2, bis: "2026-12-09" });
  assert.equal(f("Vielen Dank").faelligAm, "");
});

test("Rechnung lesen: Lastschrift, „wird abgebucht“, „bereits bezahlt“ → nichts zu zahlen; Verneinung zählt nicht", () => {
  const f = (z) => rl(`Rechnung Nr. 1\nDatum 02.12.2026\nGesamtbetrag 119,00\n${z}`);
  assert.deepEqual([f("Der Betrag wird am 15.12.2026 von Ihrem Konto abgebucht.").zahlung, f("Der Betrag wird am 15.12.2026 von Ihrem Konto abgebucht.").lastschrift], ["keine", true]);
  assert.equal(f("Zahlung per SEPA-Lastschrift (Mandat M-1).").zahlung, "keine");
  assert.equal(f("Betrag dankend erhalten.").zahlung, "keine");
  assert.equal(f("Bereits bezahlt per PayPal.").zahlung, "keine");
  assert.equal(f("Falls Sie bereits bezahlt haben, betrachten Sie dies als gegenstandslos.").zahlung, "offen");
  assert.equal(f("Bitte überweisen Sie den Betrag.").zahlung, "offen");
});

test("Rechnung lesen: mehrere verschiedene Rechnungsnummern, eigene IBAN/USt-Id zählen nicht, falsche IBAN gemeldet", () => {
  const db = betrieb();
  db.firma.iban = "DE02 1203 0000 0000 2020 51";
  let r = E.rechnungLesen(db, "Rechnung\nRechnungsnummer 100\nDatum 01.12.2026\nGesamt 10,00\n\nRechnung\nRechnungsnummer 101\nDatum 02.12.2026\nGesamt 20,00");
  assert.equal(r.mehrere, true);
  assert.deepEqual(r.nummern, ["100", "101"]);
  r = E.rechnungLesen(db, "Rechnung Nr. 5\nIhre USt-IdNr. DE298491106, Ihr Konto IBAN DE02120300000000202051\nUnsere IBAN: DE89 3704 0044 0532 0130 00\nUSt-IdNr. DE811234567");
  assert.equal(r.iban, "DE89370400440532013000");
  assert.equal(r.ustId, "DE811234567");
  r = E.rechnungLesen(db, "Rechnung Nr. 5\nIBAN: DE89 3704 0044 0532 0130 01");
  assert.equal(r.iban, "");
  assert.deepEqual(r.ibanUngueltig, ["DE89370400440532013001"]);
});

// =====================================================================================================================
// Leistungszeitraum
// =====================================================================================================================
test("Zeitraum: Sammelrechnung vom Dezember für November gehört in den November", () => {
  const z = zr("Sammelrechnung\nRechnungsdatum 02.12.2026\nLeistungszeitraum: 01.11.2026 – 30.11.2026");
  assert.deepEqual([z.von, z.bis, z.periode, z.quelle, z.pruefen], ["2026-11-01", "2026-11-30", "2026-11", "zeitraum", false]);
});

test("Zeitraum: jede Formulierung", () => {
  const fall = (text, periode, quelle, von, bis) => { const z = zr(text); assert.equal(z.periode, periode, text); assert.equal(z.quelle, quelle, text); if (von) assert.deepEqual([z.von, z.bis], [von, bis], text); assert.equal(z.pruefen, false, text + " " + z.grund); };
  fall("Abrechnungszeitraum 01.11.2026 - 30.11.2026", "2026-11", "zeitraum", "2026-11-01", "2026-11-30");
  fall("Lieferzeitraum: 01.11. – 30.11.2026", "2026-11", "zeitraum", "2026-11-01", "2026-11-30");
  fall("Leistungszeitraum vom 01.11.2026 bis 30.11.2026", "2026-11", "zeitraum", "2026-11-01", "2026-11-30");
  fall("Leistungszeitraum vom 01.11.2026 bis zum 30.11.2026", "2026-11", "zeitraum");
  fall("Leistungsmonat November 2026", "2026-11", "text", "2026-11-01", "2026-11-30");
  fall("Sammelrechnung November 2026", "2026-11", "text");
  fall("Monatsrechnung für November 2026", "2026-11", "text");
  fall("Sammelrechnung für Nov. 2026", "2026-11", "text");
  fall("Abrechnungszeitraum: 11/2026", "2026-11", "text", "2026-11-01", "2026-11-30");
  fall("Abrechnungsmonat 11.2026", "2026-11", "text");
  fall("Leistungszeitraum:\n01.11.2026 - 30.11.2026", "2026-11", "zeitraum");
  fall("Monatsrechnung für November", "2026-11", "text");
  fall("Leistungsdatum: 28.11.2026", "2026-11", "leistungsdatum", "2026-11-28", "2026-11-28");
  fall("Lieferdatum 30.11.2026", "2026-11", "leistungsdatum");
  fall("Tag der Lieferung: 3. Dezember 2026", "2026-12", "leistungsdatum");
  fall("Lieferung vom 03.11.2026\nLieferung vom 27.11.2026", "2026-11", "leistungsdatum", "2026-11-03", "2026-11-27");
  fall("Leistungsdatum entspricht Rechnungsdatum", "2026-12", "leistungsdatum");
  fall("Pos 1 Lieferschein 88123 vom 04.11.2026  300,00\nPos 2 Lieferschein 88200 vom 25.11.2026  200,00", "2026-11", "lieferscheine", "2026-11-04", "2026-11-25");
  fall("Vielen Dank für Ihren Auftrag.", "2026-12", "rechnungsdatum");
  fall("Abrechnung Nr. 5 vom 02.12.2026", "2026-12", "rechnungsdatum"); // Einzeldatum nach „Abrechnung“ ist kein Zeitraum
  // Jahreswechsel: Dezember-Leistung, Rechnung im Januar
  assert.equal(zr("Monatsrechnung für Dezember", "2027-01-05").periode, "2026-12");
  assert.equal(zr("Leistungszeitraum Dezember 2026", "2027-01-05").periode, "2026-12");
});

test("Zeitraum: E-Rechnung zuerst (Zeitraum, sonst Lieferdatum)", () => {
  let z = zr("Leistungsdatum 01.12.2026", RD, null, { leistungVon: "2026-10-01", leistungBis: "2026-10-31" });
  assert.deepEqual([z.periode, z.quelle], ["2026-10", "zeitraum"]);
  z = zr("", RD, null, { lieferdatum: "2026-11-20" });
  assert.deepEqual([z.periode, z.quelle], ["2026-11", "leistungsdatum"]);
});

test("Zeitraum: ohne Angabe bei Monats-Lieferant oder Sammelrechnung → prüfen, Vorschlag Vormonat", () => {
  let z = zr("Rechnung 5", RD, { rechnungMonatlich: true });
  assert.deepEqual([z.periode, z.pruefen, z.vorschlag], ["2026-11", true, "2026-11"]);
  assert.ok(z.grund.includes("Leistungsmonat nicht eindeutig"));
  z = zr("Sammelrechnung Nr. 5");
  assert.equal(z.pruefen, true);
  z = zr("Monatsrechnung", "2027-01-04");
  assert.equal(z.periode, "2026-12");
});

test("Zeitraum über mehrere Monate: Monat des Endes, prüfen erst über 2 Monate; mehrere Zeiträume prüfen", () => {
  let z = zr("Leistungszeitraum 01.10.2026 - 30.11.2026");
  assert.deepEqual([z.periode, z.pruefen], ["2026-11", false]);
  z = zr("Leistungszeitraum 01.09.2026 - 30.11.2026");
  assert.deepEqual([z.periode, z.pruefen], ["2026-11", true]);
  z = zr("Leistungszeitraum 01.11.2026 - 30.11.2026\nAbrechnungszeitraum 01.12.2026 - 31.12.2026");
  assert.equal(z.pruefen, true);
  assert.ok(z.grund.includes("Mehrere"));
  z = zr("Leistungszeitraum 01.01.2024 - 31.01.2024");
  assert.equal(z.pruefen, true);
});

// =====================================================================================================================
// Plausibilität
// =====================================================================================================================
test("rechnungPruefen: jede Regel erzeugt einen Grund", () => {
  const db = betrieb();
  const gut = { id: "b1", art: "Rechnung", nummer: "1", datum: "2026-12-01", netto: 100, ust: 19, brutto: 119, steuer: [{ satz: 19, netto: 100, ust: 19 }], lieferantId: "kloepfer", iban: "DE89370400440532013000", faelligAm: "2026-12-15", zahlung: "offen" };
  assert.deepEqual(E.rechnungPruefen(db, gut, HEUTE), []);
  const g = (x) => E.rechnungPruefen(db, { ...gut, ...x }, HEUTE).join(" | ");
  assert.match(g({ nummer: "" }), /Rechnungsnummer fehlt/);
  assert.match(g({ datum: "" }), /Rechnungsdatum fehlt/);
  assert.match(g({ datum: "2026-12-11" }), /Zukunft/);
  assert.match(g({ brutto: 0, netto: 0, ust: 0 }), /nicht größer als 0/);
  assert.equal(g({ art: "Gutschrift", brutto: -119, netto: -100, ust: -19, steuer: [] }), "");
  assert.match(g({ brutto: 120 }), /Summenprobe/);
  assert.equal(g({ brutto: 119.02 }), ""); // Toleranz
  assert.match(g({ steuer: [{ satz: 16, netto: 100, ust: 16 }], ust: 16, brutto: 116 }), /Steuersatz 16 % unbekannt/);
  assert.match(g({ iban: "DE89370400440532013001" }), /Prüfziffer/);
  assert.match(g({ iban: "DE02120300000000202051" }), /weicht von der hinterlegten IBAN/);
  assert.match(g({ lieferantId: "" }), /Lieferant unbekannt/);
  assert.match(g({ mehrere: true }), /Mehrere Rechnungsnummern/);
  assert.match(g({ netto: null }), /Netto oder Umsatzsteuer/);
  assert.match(g({ brutto: null }), /Gesamtbetrag nicht gefunden/);
  // Netz „Zahlung verstanden“: offen ohne Fälligkeit, unsicherer Zahlungshinweis, mehrdeutige Fälligkeit, Proforma
  assert.match(g({ faelligAm: "" }), /Fälligkeit\/Zahlungsart nicht erkannt/);
  assert.equal(g({ faelligAm: "", zahlung: "keine", lastschrift: true }), "");
  assert.match(g({ zahlungUnklar: "kreditkarte" }), /Zahlungshinweis „kreditkarte“/);
  assert.match(g({ faelligUnklar: ["2026-12-15", "2026-12-31"] }), /Fälligkeit nicht eindeutig/);
  assert.match(g({ proforma: true }), /Proforma/);
  assert.match(g({ ustId: "BESTELLUNG" }), /USt-IdNr\. „BESTELLUNG“ hat kein gültiges Format/);
  db.belege.push({ ...gut, id: "b0", nummer: "RE 1" });
  assert.match(E.rechnungPruefen(db, { ...gut, nummer: "re-1" }, HEUTE).join(), /Dublette/);
});

test("IBAN-Abweichung gegen zuletzt verwendete IBAN, wenn keine hinterlegt ist", () => {
  const db = betrieb();
  db.belege.push({ id: "alt", art: "Rechnung", nummer: "9", datum: "2026-10-01", lieferantId: "seefelder", iban: "DE89370400440532013000" });
  const b = { id: "neu", art: "Rechnung", nummer: "10", datum: "2026-12-01", netto: 1, ust: 0.19, brutto: 1.19, lieferantId: "seefelder", iban: "DE02120300000000202051", faelligAm: "2026-12-15" };
  assert.match(E.rechnungPruefen(db, b, HEUTE).join(), /zuletzt verwendeten IBAN/);
  // Lieferant nennt mehrere Konten, eines davon ist das bekannte: in Ordnung
  assert.deepEqual(E.rechnungPruefen(db, { ...b, ibanAlle: ["DE02120300000000202051", "DE89370400440532013000"] }, HEUTE), []);
});

// =====================================================================================================================
// Mails durch die ganze Kette
// =====================================================================================================================
test("Lieferantenrechnung als PDF: automatisch abgelegt, Beleg mit allen Feldern im November", async () => {
  const db = betrieb();
  const e = verarbeiten(db, await mail({ anhaenge: [{ name: "RE-2026-11873.pdf", bytes: pdf(rechnungZeilen()) }] }));
  const m = e.mail;
  assert.deepEqual([m.klasse, m.stand, m.stufe, m.prio, m.lieferantId], ["eingangsrechnung", "abgelegt", "regel", 2, "kloepfer"]);
  assert.deepEqual(m.pruefGruende, []);
  assert.equal(e.belege.length, 1);
  const b = db.belege[0];
  assert.match(b.id, /^b-[0-9a-f]{16}$/);
  assert.equal(b.id, "b-" + m.anhaenge[0].sha.slice(0, 16));
  assert.deepEqual([b.art, b.nummer, b.datum, b.netto, b.ust, b.brutto, b.betrag, b.periode, b.periodeQuelle, b.zahlung, b.kreditor, b.konto, b.richtung], ["Rechnung", "RE-2026-11873", RD, 500, 95, 595, 595, "2026-11", "zeitraum", "offen", "70001", "3400", "eingang"]);
  assert.deepEqual([b.mailId, b.anhangId, b.datei.name, b.pruefen], [m.id, "a1", "RE-2026-11873.pdf", false]);
  assert.deepEqual(m.belegIds, [b.id]);
  assert.equal(m.anhaenge[0].belegId, b.id);
  assert.deepEqual([m.anhaenge[0].stand, m.anhangZahl], ["gelesen", 1]);
  assert.ok(m.nachweis.length >= 2 && m.nachweis.some((n) => n.was.includes("neu → abgelegt")));
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
  assert.equal(E.zuBezahlen(db, HEUTE).summe.offen, 595);
});

test("Idempotenz: dieselbe Mail zweimal (auch über eine andere Quelle mit gleicher Message-ID) ändert nichts", async () => {
  const db = betrieb();
  const x = await mail({ mid: "fest@kloepfer.de", anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] });
  verarbeiten(db, x);
  const vorher = ohneZeit(db);
  const e2 = verarbeiten(db, x, { zeit: "2026-12-11T09:00:00Z" });
  assert.equal(e2.unveraendert, true);
  assert.equal(ohneZeit(db), vorher);
  const y = await mail({ mid: "fest@kloepfer.de", id: "imap-anders", anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] });
  assert.equal(verarbeiten(db, y).unveraendert, true);
  assert.equal(db.post.length, 1);
  assert.equal(db.belege.length, 1);
  // ergebnisUebernehmen zweimal mit demselben Ergebnis legt nichts doppelt an
  const db2 = betrieb();
  const e = E.mailVerarbeiten(db2, x.satz, x.gelesen, { zeit: "2026-12-10T09:00:00Z", heute: HEUTE });
  E.ergebnisUebernehmen(db2, e); E.ergebnisUebernehmen(db2, e);
  assert.deepEqual([db2.post.length, db2.belege.length], [1, 1]);
});

test("Dublette: gleiche Rechnung erneut wird verknüpft, nicht doppelt angelegt, und kommt in die Prüfliste", async () => {
  const db = betrieb();
  verarbeiten(db, await mail({ anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] }));
  const e = verarbeiten(db, await mail({ betreff: "Rechnungskopie", anhaenge: [{ name: "Kopie.pdf", bytes: pdf(rechnungZeilen({ extra: ["KOPIE"] })) }] }));
  assert.equal(db.belege.length, 1);
  assert.deepEqual([e.mail.stand, e.mail.belegIds, e.mail.anhaenge[0].belegId], ["pruefen", [], db.belege[0].id]);
  assert.match(e.mail.pruefGruende.join(), /Dublette von Beleg RE-2026-11873/);
  assert.ok(db.belege[0].nachweis.some((n) => n.was.includes("Erneut erhalten")));
  const f = verarbeiten(db, await mail({ betreff: "Korrektur", anhaenge: [{ name: "k.pdf", bytes: pdf(rechnungZeilen({ netto: 600 })) }] }));
  assert.equal(db.belege.length, 1);
  assert.equal(f.mail.stand, "pruefen");
  assert.match(f.mail.pruefGruende.join(), /anderem Betrag/);
  // gleiche Datei in einer anderen Mail: über den Hash verknüpft
  const g = verarbeiten(db, await mail({ betreff: "nochmal", anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] }));
  assert.deepEqual([db.belege.length, g.mail.stand, g.mail.anhaenge[0].belegId], [1, "pruefen", db.belege[0].id]);
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
});

test("Mahnung zu vorhandenem Beleg: eigener Mahnungs-Beleg mit Bezug, Rechnung vermerkt; Mahnung ohne Beleg → prüfen", async () => {
  const db = betrieb();
  verarbeiten(db, await mail({ anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] }));
  const mahn = ["Klöpfer Holz GmbH & Co. KG", "Zahlungserinnerung", "Datum: 09.12.2026", "Sicher haben Sie übersehen, dass folgende Rechnung noch offen ist:", "Rechnung RE-2026-11873 vom 02.12.2026   595,00 €", "Falls Sie bereits bezahlt haben, betrachten Sie dieses Schreiben als gegenstandslos."];
  const e = verarbeiten(db, await mail({ betreff: "Zahlungserinnerung", anhaenge: [{ name: "Mahnung.pdf", bytes: pdf(mahn) }] }));
  assert.deepEqual([e.mail.klasse, e.mail.stand, e.mail.prio, e.belege.length], ["mahnung", "erkannt", 1, 1]);
  const rechnung = db.belege.find((b) => b.art === "Rechnung"), mb = e.belege[0];
  assert.deepEqual(e.mail.belegIds, [mb.id]);
  assert.deepEqual([mb.art, mb.nummer, mb.datum, mb.zahlung, mb.bezugId, mb.brutto, mb.netto, mb.periode], ["Mahnung", "RE-2026-11873", "2026-12-09", "keine", rechnung.id, 595, rechnung.netto, rechnung.periode]);
  assert.equal(rechnung.gemahnt.length, 1);
  const zb = E.zuBezahlen(db, HEUTE).liste;
  assert.deepEqual([zb.length, zb[0].id, !!zb[0].gemahnt], [1, rechnung.id, true]);
  const f = verarbeiten(db, await mail({ betreff: "1. Mahnung", anhaenge: [{ name: "Mahnung2.pdf", bytes: pdf(["Klöpfer Holz", "1. Mahnung", "Rechnungsnummer RE-2026-99999 vom 01.10.2026  100,00 €"]) }] }));
  assert.equal(f.mail.stand, "pruefen");
  assert.match(f.mail.pruefGruende.join(), /Gemahnte Rechnung nicht gefunden/);
  assert.equal(f.belege[0].zahlung, "keine");
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
});

test("IBAN-Abweichung zum Lieferanten → prüfen mit Warnung", async () => {
  const db = betrieb();
  const e = verarbeiten(db, await mail({ anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen({ bank: "Neue Bankverbindung: IBAN DE02 1203 0000 0000 2020 51" })) }] }));
  assert.equal(e.mail.stand, "pruefen");
  assert.match(e.mail.pruefGruende.join(), /IBAN .* weicht .* möglicher Betrug/);
  assert.equal(db.belege[0].pruefen, true);
  assert.ok(E.zuBezahlen(db, HEUTE).liste[0].pruefen);
});

test("Unbekannter Absender mit „Rechnung“: nie automatisch, Beleg nur zur Prüfung", async () => {
  const db = betrieb();
  const e = verarbeiten(db, await mail({ von: "billing@unbekannt-shop.de", vonName: "Shop", betreff: "Ihre Rechnung 2026-55", anhaenge: [{ name: "Rechnung.pdf", bytes: pdf(rechnungZeilen({ kopf: "Unbekannt Shop GmbH", nummer: "2026-55", bank: "IBAN DE02 1203 0000 0000 2020 51" })) }] }));
  assert.deepEqual([e.mail.klasse, e.mail.stand], ["eingangsrechnung", "pruefen"]);
  assert.ok(e.mail.pruefGruende.includes("Absender unbekannt"));
  assert.equal(db.belege[0].pruefen, true);
  // ohne Anhang: kein Beleg, trotzdem prüfen
  const f = verarbeiten(db, await mail({ von: "x@y.de", betreff: "Rechnung", text: "Ihre Rechnung finden Sie im Kundenportal." }));
  assert.deepEqual([f.mail.klasse, f.mail.stand], ["eingangsrechnung", "pruefen"]);
  assert.match(f.mail.pruefGruende.join(), /Keine lesbare Rechnung/);
  // Anzeigename eines Lieferanten mit fremder Adresse ist kein bekannter Absender
  const g = verarbeiten(db, await mail({ von: "kloepfer@mailer-xyz.ru", vonName: "Klöpfer Holz", betreff: "Rechnung", anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen({ nummer: "RE-X1" })) }] }));
  assert.equal(g.mail.stand, "pruefen");
  assert.ok(g.mail.pruefGruende.includes("Absender unbekannt"));
});

test("Phishing: ZIP mit Programm bzw. HTML-Anhang → Vorschlag Spam mit Warnung, kein Beleg", async () => {
  const db = betrieb();
  const zip = zipBauen([{ name: "Rechnung_2026.pdf.exe", daten: "MZ\x90\x00 fake" }]);
  let e = verarbeiten(db, await mail({ von: "rechnung@buchhaltung-online.top", betreff: "Offene Rechnung – dringend", text: "Bitte öffnen Sie die Rechnung im Anhang.", anhaenge: [{ name: "Rechnung.zip", bytes: zip }] }));
  assert.deepEqual([e.mail.klasse, e.mail.stand, e.belege.length], ["spam", "pruefen", 0]);
  assert.match(e.mail.pruefGruende.join(), /möglicher Betrugsversuch/);
  e = verarbeiten(db, await mail({ von: "service@paypa1-sicherheit.com", betreff: "Rechnung Nr. 88123", anhaenge: [{ name: "Rechnung.html", bytes: textBytes("<html><script>location='http://x'</script></html>") }] }));
  assert.deepEqual([e.mail.klasse, e.mail.stand], ["spam", "pruefen"]);
  assert.equal(e.mail.anhaenge[0].stand, "nicht-lesbar");
  // verschlüsseltes ZIP von Unbekannt
  e = verarbeiten(db, await mail({ von: "a@b-c.de", betreff: "Rechnung", text: "Passwort: 1234", anhaenge: [{ name: "r.zip", bytes: zipBauen([{ name: "r.pdf", daten: "x", verschluesselt: true }]) }] }));
  assert.deepEqual([e.mail.klasse, e.mail.stand], ["spam", "pruefen"]);
  // gleicher Anhang von bekanntem Lieferanten: Klasse bleibt, aber Warnung und prüfen
  e = verarbeiten(db, await mail({ betreff: "Unterlagen", text: "Infos anbei", anhaenge: [{ name: "Info.html", bytes: textBytes("<html>x</html>") }] }));
  assert.deepEqual([e.mail.klasse, e.mail.stand], ["lieferant", "pruefen"]);
});

test("Newsletter eines echten Lieferanten (prüfen) vs. dessen Rechnung (automatisch); fremder Newsletter automatisch", async () => {
  const db = betrieb();
  const n = verarbeiten(db, await mail({ von: "newsletter@kloepfer.de", betreff: "Angebote der Woche: 20 % auf Eiche", text: "Newsletter abbestellen", kopf: { listUnsubscribe: "<mailto:ab@kloepfer.de>" } }));
  assert.deepEqual([n.mail.klasse, n.mail.stand, n.mail.prio], ["werbung", "pruefen", 4]);
  assert.match(n.mail.pruefGruende.join(), /Bekannter Lieferant/);
  const r = verarbeiten(db, await mail({ anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] }));
  assert.deepEqual([r.mail.klasse, r.mail.stand], ["eingangsrechnung", "abgelegt"]);
  const f = verarbeiten(db, await mail({ von: "news@moebelmesse.de", betreff: "Einladung zur Messe", text: "Hier abmelden", kopf: { listUnsubscribe: "<https://x/ab>" } }));
  assert.deepEqual([f.mail.klasse, f.mail.stand], ["werbung", "abgelegt"]);
  // gelernte Regel: Newsletter dieses Lieferanten künftig ohne Prüfung
  E.absenderRegelMerken(db, n.mail, "werbung");
  const n2 = verarbeiten(db, await mail({ von: "newsletter@kloepfer.de", betreff: "Neuheiten Dezember", kopf: { listUnsubscribe: "<x>" } }));
  assert.deepEqual([n2.mail.klasse, n2.mail.stand, n2.mail.sicherheit], ["werbung", "abgelegt", 0.99]);
  assert.match(n2.mail.grund, /Absenderregel/);
});

test("Abwesenheitsnotiz und Unzustellbar-Meldung: Sonstiges, keine Antwort nötig, kein Beleg", async () => {
  const db = betrieb();
  const a = verarbeiten(db, await mail({ von: "petra.meier@gmx.de", vonName: "Petra Meier", betreff: "Automatische Antwort: Ihr Angebot", text: "Ich bin bis 15.12. nicht im Büro.", kopf: { autoSubmitted: "auto-replied" } }));
  assert.deepEqual([a.mail.klasse, a.mail.stand, a.mail.antwort.noetig, a.mail.auto], ["sonstiges", "abgelegt", false, "abwesenheit"]);
  const original = `From: kontakt@schreinereirauscher.de\r\nSubject: Ihre Rechnung 2026-0012\r\nContent-Type: multipart/mixed; boundary=q\r\n\r\n--q\r\nContent-Type: text/plain\r\n\r\nanbei unsere Rechnung\r\n--q\r\nContent-Type: application/pdf; name=Rechnung.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(pdf(["Schreinerei Anton Rauscher GmbH", "Rechnung", "Rechnungsnummer 2026-0012", "Rechnungsdatum 20.11.2026", "Gesamtbetrag 1.190,00 €"])).toString("base64")}\r\n--q--\r\n`;
  const u = verarbeiten(db, await mail({ von: "MAILER-DAEMON@mx.gmx.net", vonName: "Mail Delivery System", betreff: "Undelivered Mail Returned to Sender", text: "This is the mail system. Your message could not be delivered.", anhaenge: [{ name: "Original.eml", typ: "message/rfc822", bytes: textBytes(original) }] }));
  assert.deepEqual([u.mail.klasse, u.mail.stand, u.mail.auto, u.belege.length], ["sonstiges", "abgelegt", "unzustellbar", 0]);
});

test("Kunde: Antwort mit „Re:“ ist Kundenmail (Antwort nötig), Reklamation erkannt, neue Anfrage von Unbekannt", async () => {
  const db = betrieb();
  const k = verarbeiten(db, await mail({ von: "petra.meier@gmx.de", vonName: "Petra Meier", betreff: "Re: Ihr Angebot 2026-001 Küche", text: "Passt so, bitte Termin für die Montage.\n\n> Ihre Rechnung folgt nach Abnahme" }));
  assert.deepEqual([k.mail.klasse, k.mail.stand, k.mail.kundeId, k.mail.projektId, k.mail.antwort.noetig], ["kunde", "erkannt", "k1", "pA", true]);
  const r = verarbeiten(db, await mail({ von: "info@huber-bau.de", betreff: "Tür klemmt", text: "die neue Tür klemmt und hat einen Kratzer." }));
  assert.deepEqual([r.mail.klasse, r.mail.prio, r.mail.stand], ["reklamation", 1, "erkannt"]);
  const a = verarbeiten(db, await mail({ von: "neu.kunde@web.de", vonName: "Lena Neu", betreff: "Anfrage Einbauschrank Dachschräge", text: "Wir hätten gern ein Angebot für einen Einbauschrank." }));
  assert.deepEqual([a.mail.klasse, a.mail.prio, a.mail.stand, a.mail.antwort.noetig], ["kundenanfrage", 1, "erkannt", true]);
  // eigene Ausgangsrechnung, die der Kunde zurückschickt, ist keine Eingangsrechnung
  const z = verarbeiten(db, await mail({ von: "petra.meier@gmx.de", betreff: "Re: Ihre Rechnung 2026-0012", text: "Ist die Rechnung so richtig?", anhaenge: [{ name: "Rechnung_2026-0012.pdf", bytes: pdf(["Schreinerei Anton Rauscher GmbH", "Rechnung", "Rechnungsnummer 2026-0012", "Rechnungsdatum 20.11.2026", "Gesamtbetrag 1.190,00 €"]) }] }));
  assert.deepEqual([z.mail.klasse, z.belege.length], ["kunde", 0]);
  assert.equal(E.unbeantwortet(db, HEUTE).length, 4);
});

test("Weiterleitung durch einen Kollegen („WG:“ im Text bzw. als angehängte Mail) wird dem Lieferanten zugeordnet", async () => {
  const db = betrieb();
  const text = "Bitte buchen.\n\n-----Ursprüngliche Nachricht-----\nVon: Klöpfer Holz <rechnung@kloepfer.de>\nGesendet: Mittwoch, 2. Dezember 2026 08:15\nAn: Michael Berger\nBetreff: Ihre Rechnung RE-2026-11873\n\nanbei Ihre Rechnung";
  const e = verarbeiten(db, await mail({ von: "andreas.esser@schreinereirauscher.de", vonName: "Michael Berger", betreff: "WG: Ihre Rechnung RE-2026-11873", text, anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] }));
  assert.deepEqual([e.mail.klasse, e.mail.stand, e.mail.lieferantId, e.mail.absenderOriginal], ["eingangsrechnung", "abgelegt", "kloepfer", "rechnung@kloepfer.de"]);
  const innen = `From: Seefelder <info@seefelder.net>\r\nSubject: Rechnung 555\r\nContent-Type: multipart/mixed; boundary=i\r\n\r\n--i\r\nContent-Type: text/plain\r\n\r\nAnbei Rechnung\r\n--i\r\nContent-Type: application/pdf; name=r.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(pdf(rechnungZeilen({ kopf: "Seefelder GmbH", nummer: "555", bank: "IBAN DE02 1203 0000 0000 2020 51" }))).toString("base64")}\r\n--i--\r\n`;
  const f = verarbeiten(db, await mail({ von: "anton@schreinereirauscher.de", betreff: "Fwd: Rechnung 555", text: "", anhaenge: [{ name: "Rechnung 555.eml", typ: "message/rfc822", bytes: textBytes(innen) }] }));
  assert.deepEqual([f.mail.klasse, f.mail.stand, f.mail.lieferantId], ["eingangsrechnung", "abgelegt", "seefelder"]);
  assert.equal(db.belege.find((b) => b.nummer === "555").anhangId, "a1.1");
  // interne Mail ohne Weiterleitung
  const i = verarbeiten(db, await mail({ von: "werkstatt@schreinereirauscher.de", betreff: "Werkstatt morgen", text: "Kommen um 7." }));
  assert.deepEqual([i.mail.klasse, i.mail.stand], ["sonstiges", "abgelegt"]);
});

test("E-Rechnung: XRechnung (XML) + PDF in einer Mail = ein Beleg; ZUGFeRD im PDF", async () => {
  const db = betrieb();
  const xml = ciiXml({ nummer: "S-2026-77", datum: "20261203", von: "20261101", bis: "20261130", iban: "DE02120300000000202051", faellig: "20261217" });
  const e = verarbeiten(db, await mail({ von: "info@seefelder.net", betreff: "Rechnung S-2026-77", anhaenge: [{ name: "S-2026-77.xml", bytes: textBytes(xml) }, { name: "S-2026-77.pdf", bytes: pdf(rechnungZeilen({ kopf: "Seefelder GmbH", nummer: "S-2026-77", datum: "03.12.2026", netto: 1000, bank: "IBAN DE02 1203 0000 0000 2020 51" })) }] }));
  assert.deepEqual([e.mail.klasse, e.mail.stand, e.mail.sicherheit, e.belege.length], ["eingangsrechnung", "abgelegt", 0.99, 1]);
  const b = e.belege[0];
  assert.deepEqual([b.erechnung, b.nummer, b.brutto, b.periode, b.periodeQuelle, b.faelligAm, b.anhangId], ["xrechnung-cii", "S-2026-77", 1190, "2026-11", "zeitraum", "2026-12-17", "a1"]);
  assert.deepEqual(e.mail.anhaenge.map((a) => a.belegId), [b.id, b.id]);
  const z = verarbeiten(db, await mail({ von: "info@seefelder.net", betreff: "Rechnung S-2026-78", anhaenge: [{ name: "S-2026-78.pdf", bytes: pdf(["Seefelder GmbH", "Rechnung S-2026-78"], { anlagen: [{ name: "factur-x.xml", bytes: textBytes(ciiXml({ nummer: "S-2026-78", guideline: "urn:factur-x.eu:1p0:en16931", lieferdatum: "20261128", iban: "DE02120300000000202051" })) }] }) }] }));
  assert.deepEqual([z.belege[0].erechnung, z.belege[0].periode, z.belege[0].periodeQuelle, z.mail.stand], ["zugferd", "2026-11", "leistungsdatum", "abgelegt"]);
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
});

test("Scan ohne Text und ohne KI: Anhang nicht lesbar → prüfen; mit KI-Werkzeug gelesen", async () => {
  const db = betrieb();
  const scan = pdf([" "]);
  const e = verarbeiten(db, await mail({ anhaenge: [{ name: "Scan.pdf", bytes: scan }] }));
  assert.equal(e.mail.anhaenge[0].stand, "nicht-lesbar");
  assert.equal(e.mail.stand, "pruefen");
  assert.match(e.mail.pruefGruende.join(), /Scan ohne Text/);
  const ki = async () => rechnungZeilen({ nummer: "SCAN-1" }).map((z) => (Array.isArray(z) ? z.join("  ") : z)).join("\n");
  const f = verarbeiten(db, await mail({ betreff: "Rechnung", anhaenge: [{ name: "Scan2.pdf", bytes: pdf(["  "], { weitereSeiten: [[" "]] }) }] }, werkzeugeNode({ ki })));
  assert.equal(f.mail.anhaenge[0].stand, "ki");
  assert.equal(f.belege[0].nummer, "SCAN-1");
  // Foto ohne KI
  const g = verarbeiten(db, await mail({ betreff: "Lieferschein Foto", anhaenge: [{ name: "IMG_1.jpg", bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) }] }));
  assert.equal(g.mail.anhaenge[0].stand, "nicht-lesbar");
  assert.equal(g.mail.stand, "pruefen");
});

test("Junk-Ordner: Rechnung eines bekannten Lieferanten wird gerettet (prüfen); Unbekanntes bleibt Spam", async () => {
  const db = betrieb();
  const r = verarbeiten(db, await mail({ junk: true, anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] }));
  assert.deepEqual([r.mail.klasse, r.mail.stand], ["eingangsrechnung", "pruefen"]);
  assert.match(r.mail.pruefGruende.join(), /Junk/);
  const s = verarbeiten(db, await mail({ junk: true, von: "promo@billig.biz", betreff: "Hallo", text: "Hallo" }));
  assert.deepEqual([s.mail.klasse, s.mail.stand], ["spam", "abgelegt"]);
  const t = verarbeiten(db, await mail({ kopf: { spamFlag: true }, von: "x@fremd.biz", betreff: "Rechnung 1", anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen({ nummer: "Z-1" })) }] }));
  assert.deepEqual([t.mail.klasse, t.mail.stand], ["spam", "pruefen"]);
});

test("Anhangzahl des Anbieters höher als gelesen → prüfen und Kontrolle meldet es; inline-Bilder zählen nicht", async () => {
  const db = betrieb();
  const e = verarbeiten(db, await mail({ anhangZahl: 2, anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }, { name: "logo.png", inline: true, typ: "image/png", bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1]) }] }));
  assert.equal(e.mail.stand, "pruefen");
  assert.match(e.mail.pruefGruende.join(), /Anbieter meldet 2 Anhänge, gelesen wurden 1/);
  assert.equal(e.mail.anhaenge[1].stand, "ignoriert");
  assert.ok(E.kontrolle(db, HEUTE).some((v) => v.art === "anhangzahl"));
});

test("Lastschrift-Lieferant und Gutschrift: nichts zu bezahlen; Gutschrift negativ", async () => {
  const db = betrieb();
  const w = verarbeiten(db, await mail({ von: "rechnung@wuerth.de", betreff: "Rechnung 9001", anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen({ kopf: "Adolf Würth GmbH & Co. KG", nummer: "9001", bank: "" })) }] }));
  assert.deepEqual([w.mail.stand, w.belege[0].zahlung, w.belege[0].lastschrift], ["abgelegt", "keine", true]);
  const g = verarbeiten(db, await mail({ betreff: "Gutschrift G-5", anhaenge: [{ name: "g.pdf", bytes: pdf(rechnungZeilen({ titel: "Gutschrift", nummer: "G-5", netto: 100, zahlung: "Der Betrag wird verrechnet." })) }] }));
  assert.deepEqual([g.belege[0].art, g.belege[0].brutto, g.belege[0].netto, g.belege[0].zahlung, g.mail.stand], ["Gutschrift", -119, -100, "keine", "abgelegt"]);
  assert.equal(E.zuBezahlen(db, HEUTE).liste.length, 0);
});

test("Lieferschein und Auftragsbestätigung vom Lieferanten: abgelegt, Lieferscheintext für lieferscheinLesen", async () => {
  const db = betrieb();
  const l = verarbeiten(db, await mail({ betreff: "Lieferavis 4711", anhaenge: [{ name: "LS.pdf", bytes: pdf(["Klöpfer Holz", "Lieferschein Nr. 4711-223   Datum 12.11.2026", "Kommission: Meier Küche", "1  Spanplatte Weiß 19 mm   3 Platten"]) }] }));
  assert.deepEqual([l.mail.klasse, l.mail.stand, l.lieferscheine.length], ["lieferschein", "abgelegt", 1]);
  assert.match(l.lieferscheine[0].text, /4711-223/);
  assert.equal(l.lieferscheine[0].hinweis.mailId, l.mail.id);
  const a = verarbeiten(db, await mail({ betreff: "Ihre Bestellung", anhaenge: [{ name: "AB.pdf", bytes: pdf(["Klöpfer Holz", "Auftragsbestätigung AB-998", "Rechnungsadresse: Schreinerei Rauscher", "Gesamt 595,00 €"]) }] }));
  assert.deepEqual([a.mail.klasse, a.belege.length], ["auftragsbestaetigung", 0]);
});

test("Mail ohne lesbaren Inhalt bzw. mit Lesefehler wird trotzdem angelegt (prüfen)", async () => {
  const db = betrieb();
  const e = verarbeiten(db, await mail({ betreff: "", text: "", fehler: ["Mail unvollständig (Endmarke fehlt)"], anhaenge: [{ name: "leer.pdf", bytes: new Uint8Array(0) }] }));
  assert.equal(e.mail.stand, "pruefen");
  assert.equal(e.mail.anhaenge[0].stand, "ohne-inhalt");
  assert.match(e.mail.pruefGruende.join(), /Lesefehler/);
  // Datensatz ohne gelesen: jeder Anhang bekommt einen Lesestand
  const f = E.mailVerarbeiten(db, { id: "g1", von: "a@b.de", betreff: "x", datum: "2026-12-09T10:00:00Z", anhangZahl: 1, anhaenge: [{ id: "x1", name: "a.pdf" }] }, undefined, { zeit: "2026-12-10T10:00:00Z" });
  assert.deepEqual([f.mail.stand, f.mail.anhaenge[0].stand], ["pruefen", "nicht-lesbar"]);
});

test("Office-, Outlook-.msg- und Kalenderdateien: Lesestand mit Grund (nach Inhalt, nicht Endung)", async () => {
  const w = werkzeugeNode();
  assert.equal(inhaltsart(textBytes("%PDF-1.7"), "", "x.txt"), "pdf");
  assert.equal((await anhangLesen({ name: "a.docx", bytes: zipBauen([{ name: "[Content_Types].xml", daten: "<x/>" }]) }, w)).stand, "nicht-lesbar");
  const msg = await anhangLesen({ name: "a.msg", bytes: Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]) }, w);
  assert.match(msg.grund, /\.msg/);
  const ics = await anhangLesen({ name: "t.ics", bytes: textBytes("BEGIN:VCALENDAR\nEND:VCALENDAR") }, w);
  assert.equal(ics.stand, "gelesen");
  const gross = await anhangLesen({ name: "g.pdf", bytes: textBytes("%PDF-1.4 " + "x".repeat(100)) }, { ...w, maxBytes: 50 });
  assert.equal(gross.stand, "zu-gross");
  assert.equal(zeilenAusTextstuecken([{ str: "B", transform: [1, 0, 0, 1, 100, 700] }, { str: "A", transform: [1, 0, 0, 1, 10, 701] }, { str: "C", transform: [1, 0, 0, 1, 10, 680] }]), "A  B\nC");
});

// =====================================================================================================================
// Zustandsautomat, Regeln, KI
// =====================================================================================================================
test("Zustandsautomat: erlaubte Übergänge, Nachweis wird nur angehängt", () => {
  const m = { stand: "neu", nachweis: [] };
  assert.ok(E.standSetzen(m, "pruefen", "A", "x", "t1").ok);
  assert.ok(E.standSetzen(m, "geprueft", "A", "", "t2").ok);
  assert.ok(E.standSetzen(m, "abgelegt", "A", "", "t3").ok);
  assert.equal(E.standSetzen(m, "neu", "A", "", "t4").ok, false);
  assert.equal(E.standSetzen(m, "gibtsnicht", "A", "", "t4").ok, false);
  assert.deepEqual(m.nachweis.map((n) => n.zeit), ["t1", "t2", "t3"]);
  assert.equal(m.stand, "abgelegt");
});

test("Umsortieren von Hand und Absenderregel merken", async () => {
  const db = betrieb();
  const e = verarbeiten(db, await mail({ von: "info@schreinerbedarf-sued.de", betreff: "Sortiment 2027", text: "Hallo" }));
  assert.equal(e.mail.stand, "pruefen");
  const m = db.post[0];
  assert.ok(E.umsortieren(db, m, "lieferant", "Karl", "2026-12-10T12:00:00Z").ok);
  assert.deepEqual([m.klasse, m.stufe, m.stand, m.pruefGruende.length], ["lieferant", "hand", "geprueft", 0]);
  assert.equal(E.umsortieren(db, m, "quatsch", "Karl").ok, false);
  const r = E.absenderRegelMerken(db, m, "lieferant");
  assert.deepEqual(r, { muster: "info@schreinerbedarf-sued.de", klasse: "lieferant", lieferantId: "", von: "hand" });
  E.absenderRegelMerken(db, m, "werbung");
  assert.equal(db.postRegeln.absender.length, 1);
  const k = E.klassifizieren(db, { von: "info@schreinerbedarf-sued.de", betreff: "x" }, {});
  assert.deepEqual([k.klasse, k.pruefGruende], ["werbung", []]);
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
});

test("KI: Auftrag ohne Netz, Antwort prüfen, Schutzregeln, Schwelle, Budget", async () => {
  const db = betrieb();
  db.ki.schluessel = "x";
  const e = verarbeiten(db, await mail({ von: "info@tischlerei-nachbar.de", betreff: "Kurze Frage", text: "Können Sie uns aushelfen?" }));
  assert.equal(e.kiNoetig, true);
  const m = db.post[0];
  const a = E.kiAuftrag(db, m, { text: "Können Sie uns aushelfen?" });
  assert.equal(a.modell, "claude-haiku-5-5");
  assert.ok(a.system.includes("kundenanfrage") && a.nutzer.includes("Kurze Frage"));
  assert.deepEqual(a.schema.required, ["klasse", "sicherheit", "grund"]);
  let k = E.kiErgebnisUebernehmen(db, m, '{"klasse":"sonstiges","sicherheit":0.93,"grund":"Kollegenanfrage"}', { zeit: "2026-12-10T10:00:00Z" });
  assert.deepEqual([k.mail.klasse, k.mail.stufe, k.mail.stand], ["sonstiges", "ki", "abgelegt"]);
  k = E.kiErgebnisUebernehmen(db, m, { klasse: "sonstiges", sicherheit: 0.6, grund: "unsicher" });
  assert.equal(k.mail.stand, "pruefen");
  k = E.kiErgebnisUebernehmen(db, m, "Ich glaube, das ist Werbung.");
  assert.equal(k.mail.stand, "pruefen");
  assert.match(k.mail.pruefGruende.join(), /KI-Antwort unbrauchbar/);
  k = E.kiErgebnisUebernehmen(db, m, { klasse: "erfunden", sicherheit: 2, grund: "" });
  assert.match(k.mail.pruefGruende.join(), /unbekannte Klasse.*Sicherheit.*Begründung/);
  // KI sagt Spam bei bekanntem Lieferanten → prüfen; KI-Rechnung von Unbekannt nie automatisch
  const lm = { ...m, von: "info@seefelder.net", absenderOriginal: "" };
  assert.equal(E.kiErgebnisUebernehmen(db, lm, { klasse: "spam", sicherheit: 0.99, grund: "x" }).mail.stand, "pruefen");
  const r = E.kiErgebnisUebernehmen(db, m, { klasse: "eingangsrechnung", sicherheit: 0.97, grund: "Rechnung", rechnung: { art: "Rechnung", nummer: "K-1", datum: "2026-12-01", netto: 10, ust: 1.9, brutto: 11.9 } });
  assert.equal(r.mail.stand, "pruefen");
  assert.equal(r.belege[0].pruefen, true);
  // Kosten und Budget
  assert.equal(E.kiKosten(db, "claude-haiku-5-5", 10000, 1000), 0.0015);
  assert.equal(E.kiKosten(db, "unbekannt", 1e6, 0), 4);
  E.kiVerbrauchBuchen(db, "2026-12", 149.99);
  assert.equal(E.kiBudgetFrei(db, "2026-12"), 0.01);
  E.kiVerbrauchBuchen(db, "2026-12", 1);
  assert.equal(E.kiBudgetFrei(db, "2026-12"), 0);
  assert.equal(db.kiVerbrauch["2026-12"].aufrufe, 2);
  const f = verarbeiten(db, await mail({ von: "info@tischlerei-zwei.de", betreff: "Frage", text: "?" }));
  assert.equal(f.kiNoetig, false); // Budget aufgebraucht
});

// =====================================================================================================================
// Ordner und Listen
// =====================================================================================================================
test("Ordner: Baum mit Zählern, Inhalt, eigene Ordner, Beleg in anderen Monat verschieben", async () => {
  const db = betrieb();
  verarbeiten(db, await mail({ anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] }));
  verarbeiten(db, await mail({ von: "petra.meier@gmx.de", betreff: "Frage", text: "Wann kommen Sie?" }));
  const baum = E.ordnerBaum(db);
  const er = baum.find((k) => k.id === "eingangsrechnungen");
  assert.deepEqual([er.gesamt, er.offen, er.kinder[0].id, er.kinder[0].kinder[0].id, er.kinder[0].kinder[0].name], [1, 1, "er-2026", "er-2026-11", "November 2026"]);
  assert.equal(baum.find((k) => k.id === "kunden").gesamt, 1);
  assert.ok(baum.find((k) => k.id === "ausgangsrechnungen").kinder.some((k) => k.id === "ar-2026"));
  assert.deepEqual(E.ordnerInhalt(db, "er-2026-11").map((x) => x.typ), ["beleg"]);
  assert.deepEqual(E.ordnerInhalt(db, "kunden", { text: "frage" }).length, 1);
  // eigener Ordner
  const o = E.ordnerAnlegen(db, "Steuerberater", "eingangsrechnungen", "o-st");
  assert.ok(o.ok);
  assert.equal(E.ordnerAnlegen(db, "steuerberater", "eingangsrechnungen").ok, false);
  const b = db.belege[0];
  assert.ok(E.verschieben(db, b, "o-st", "Karl", "2026-12-10T12:00:00Z").ok);
  assert.equal(E.ablageOrt(db, b), "o-st");
  assert.equal(E.ordnerLoeschen(db, "o-st").ok, false); // nicht leer
  assert.ok(E.ordnerUmbenennen(db, "o-st", "Steuerbüro").ok);
  assert.equal(E.ordnerUmbenennen(db, "pruefen", "x").ok, false);
  // Beleg in anderen Monat: Ablagemonat ändert sich, Quelle „hand“
  assert.ok(E.verschieben(db, { typ: "beleg", id: b.id }, "er-2026-10", "Karl", "2026-12-10T12:01:00Z").ok);
  assert.deepEqual([b.periode, b.periodeQuelle, b.ordnerId], ["2026-10", "hand", undefined]);
  assert.ok(E.ordnerLoeschen(db, "o-st").ok);
  // Mail in Klassenordner = umsortieren
  const m = db.post.find((x) => x.klasse === "kunde");
  assert.ok(E.verschieben(db, m, "reklamationen", "Karl").ok);
  assert.deepEqual([m.klasse, m.stufe], ["reklamation", "hand"]);
  assert.equal(E.verschieben(db, { typ: "rechnung", id: "r1" }, "er-2026-10").ok, false);
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
});

test("Noch zu bezahlen: nach Fälligkeit, überfällig, Skonto läuft ab, Summen auf Cent", () => {
  const db = betrieb();
  const b = (id, x) => ({ id, art: "Rechnung", richtung: "eingang", nummer: id, datum: "2026-11-01", lieferantId: "kloepfer", zahlung: "offen", brutto: 0.1, periode: "2026-11", ...x });
  db.belege = [b("a", { faelligAm: "2026-12-20", brutto: 0.1 }), b("b", { faelligAm: "2026-12-01", brutto: 0.2 }), b("c", { faelligAm: "2026-12-30", brutto: 100, skonto: { prozent: 2, bis: "2026-12-12" } }), b("d", { zahlung: "bezahlt", brutto: 5 }), b("e", { art: "Mahnung", brutto: 7 })];
  const z = E.zuBezahlen(db, HEUTE);
  assert.deepEqual(z.liste.map((x) => x.id), ["b", "c", "a"]);
  assert.deepEqual([z.liste[0].ueberfaellig, z.liste[0].tage], [true, -9]);
  assert.deepEqual([z.liste[1].skontoLaeuftAb, z.liste[1].skontoBetrag], [true, 2]);
  assert.deepEqual([z.summe.offen, z.summe.ueberfaellig, z.summe.anzahl], [100.3, 0.2, 3]);
});

test("Unbeantwortet, Antwort erkennen, Prüfliste, Zähler für heute", () => {
  const db = betrieb();
  const m = (id, klasse, datum, x = {}) => ({ id, mid: id + "@x", konversation: "k-" + id, von: "kunde@x.de", betreff: id, datum, klasse, stand: "erkannt", prio: 1, antwort: { noetig: true, am: "", wie: "" }, nachweis: [{ zeit: datum, wer: "a", was: "b" }], anhaenge: [], anhangZahl: 0, sicherheit: 0.9, pruefGruende: [], ...x });
  db.post = [m("alt", "kundenanfrage", "2026-12-06T10:00:00Z"), m("spaet", "reklamation", "2026-12-07T23:30:00Z"), m("neu", "kunde", "2026-12-09T23:30:00Z"), m("pr", "kunde", "2026-12-10T08:00:00Z", { stand: "pruefen", pruefGruende: ["x"] })];
  const u = E.unbeantwortet(db, HEUTE);
  assert.deepEqual(u.map((x) => [x.id, x.alter, x.ueberfaellig]), [["alt", 4, true], ["spaet", 2, false], ["neu", 0, false], ["pr", 0, false]]);
  const ids = E.antwortErkennen(db, [{ konversation: "k-alt", datum: "2026-12-08T10:00:00Z", an: ["kunde@x.de"] }, { bezug: ["spaet@x"], datum: "2026-12-08T10:00:00Z" }, { konversation: "k-neu", datum: "2026-12-01T00:00:00Z" }]);
  assert.deepEqual(ids, ["alt", "spaet"]);
  assert.equal(db.post[0].antwort.wie, "mail");
  assert.equal(E.unbeantwortet(db, HEUTE).length, 2);
  assert.deepEqual(E.pruefliste(db).map((x) => x.id), ["pr"]);
  const h = E.heuteZahlen(db, HEUTE);
  assert.deepEqual([h.pruefen, h.unbeantwortet, h.neuHeute, h.reklamationen], [1, 2, 2, 1]);
});

// =====================================================================================================================
// Kontrolle und Verdichten
// =====================================================================================================================
test("Kontrolle findet jeden Verstoß", () => {
  const db = betrieb();
  const ok = { klasse: "sonstiges", stand: "abgelegt", sicherheit: 0.95, stufe: "regel", nachweis: [{ zeit: "t", wer: "a", was: "x" }], anhaenge: [], anhangZahl: 0, pruefGruende: [] };
  db.post = [
    { ...ok, id: "neu", stand: "neu" },
    { ...ok, id: "anh", anhaenge: [{ id: "a1", name: "a.pdf", stand: "offen" }], anhangZahl: 1 },
    { ...ok, id: "ign", anhaenge: [{ id: "a1", name: "i.png", inline: true, stand: "ignoriert", grund: "" }] },
    { ...ok, id: "zahl", anhangZahl: 2 },
    { ...ok, id: "rech", klasse: "eingangsrechnung", belegIds: [] },
    { ...ok, id: "weg", klasse: "eingangsrechnung", belegIds: ["fehlt"] },
    { ...ok, id: "schwach", sicherheit: 0.5 },
    { ...ok, id: "grund", pruefGruende: ["x"] },
    { ...ok, id: "nichtlesbar", anhaenge: [{ id: "a1", name: "s.pdf", stand: "nicht-lesbar", grund: "Scan" }], anhangZahl: 1 },
    { ...ok, id: "ohneNachweis", nachweis: [] },
    { ...ok, id: "klasse", klasse: "gibtsnicht" },
    { ...ok, id: "stand", stand: "irgendwas" },
    { ...ok, id: "hand", sicherheit: 0.2, stufe: "hand", stand: "geprueft" },
  ];
  db.belege = [
    { id: "z", art: "Rechnung", richtung: "eingang", nummer: "1", lieferantId: "kloepfer" },
    { id: "z2", art: "Rechnung", richtung: "eingang", nummer: "1", lieferantId: "kloepfer", periode: "2026-11" },
  ];
  db.postStand = { kontakt: { gezaehlt: { anbieter: 10, plattform: 9, seit: "2026-12-01" } }, lager: { fehler: "401" } };
  const v = E.kontrolle(db, HEUTE);
  const arten = (id) => v.filter((x) => x.id === id).map((x) => x.art);
  assert.deepEqual(arten("neu"), ["neu"]);
  assert.deepEqual(arten("anh"), ["anhang"]);
  assert.deepEqual(arten("ign"), ["anhang"]);
  assert.deepEqual(arten("zahl"), ["anhangzahl"]);
  assert.deepEqual(arten("rech"), ["beleg"]);
  assert.deepEqual(arten("weg"), ["beleg"]);
  assert.deepEqual(arten("schwach"), ["sicherheit"]);
  assert.deepEqual(arten("grund"), ["pruefgrund"]);
  assert.deepEqual(arten("nichtlesbar"), ["anhang"]);
  assert.deepEqual(arten("ohneNachweis"), ["nachweis"]);
  assert.deepEqual(arten("klasse"), ["klasse"]);
  assert.deepEqual(arten("stand"), ["stand"]);
  assert.deepEqual(arten("hand"), []);
  assert.deepEqual(arten("z"), ["zeitraum"]);
  assert.deepEqual(arten("z2"), ["dublette"]);
  assert.deepEqual(arten("kontakt"), ["zaehlung"]);
  assert.deepEqual(arten("lager"), ["abruf"]);
});

test("Verdichten: alte Werbung und alte erledigte Mails werden Stubs; offene, zu prüfende, unbeantwortete und Belege nie", () => {
  const db = betrieb();
  const m = (id, klasse, datum, x = {}) => ({ id, mid: id, von: "a@b.de", betreff: id, datum, klasse, stand: "abgelegt", prio: 3, anhaenge: [{ id: "a1", name: "x" }], nachweis: [], antwort: { noetig: false, am: "", wie: "" }, ...x });
  db.post = [
    m("werbung-alt", "werbung", "2026-10-01T10:00:00Z"), m("werbung-neu", "werbung", "2026-12-01T10:00:00Z"),
    m("alt", "lieferant", "2024-11-01T10:00:00Z", { ordnerId: "o1" }), m("alt-pruefen", "lieferant", "2024-11-01T10:00:00Z", { stand: "pruefen" }),
    m("alt-offen", "kunde", "2024-01-01T10:00:00Z", { stand: "geprueft", antwort: { noetig: true, am: "", wie: "" } }),
  ];
  db.belege = [{ id: "b", mailId: "alt", datum: "2024-11-01" }];
  assert.equal(E.verdichten(db, HEUTE), 2);
  assert.deepEqual(db.post.filter((x) => x.stub).map((x) => x.id), ["werbung-alt", "alt"]);
  assert.deepEqual(Object.keys(db.post[2]).sort(), ["betreff", "datum", "id", "klasse", "mid", "ordnerId", "stand", "stub", "von"]);
  assert.equal(db.belege.length, 1);
  assert.equal(E.verdichten(db, HEUTE), 0);
  assert.deepEqual(E.kontrolle(db, HEUTE).filter((v) => ["werbung-alt", "alt"].includes(v.id)), []);
});

// =====================================================================================================================
// Absender, Zitate, automatische Mails, Sammel-PDF (Erkenntnisse aus dem Mail-Korpus)
// =====================================================================================================================
test("Lieferant per Domain nur, wenn die Domain eindeutig ihm gehört; volle Adressen in emails gelten nur exakt", () => {
  const db = betrieb();
  const L = db.lieferanten.find((l) => l.id === "seefelder");
  Object.assign(L, { email: "service@mail.example", emails: ["buero.seefelder@mail.example"] });
  db.kunden.push({ id: "k3", name: "Max Muster", email: "max@mail.example" });
  assert.equal(E.lieferantZuAdresse(db, "buero.seefelder@mail.example").lieferant?.id, "seefelder");
  assert.equal(E.lieferantZuAdresse(db, "service@mail.example").lieferant?.id, "seefelder");
  assert.equal(E.lieferantZuAdresse(db, "fremder@mail.example").lieferant, null);
  assert.equal(E.lieferantZuAdresse(db, "irgendwer@kloepfer.de").art, "domain");
});

test("Eigene Domain aus dem Postfach: Kollegin intern, Kontaktformular der Website als Kundenanfrage", async () => {
  const db = betrieb();
  db.firma.email = "";
  const an = ["info@muster-schreinerei.example"];
  const intern = verarbeiten(db, await mail({ von: "lisa@muster-schreinerei.example", vonName: "Lisa", an, betreff: "Kantenleimer", text: "Soll ich die Rolle bestellen?" }));
  assert.deepEqual([intern.mail.klasse, intern.mail.stand], ["sonstiges", "abgelegt"]);
  const form = verarbeiten(db, await mail({ von: "noreply@muster-schreinerei.example", vonName: "Website", an, betreff: "Neue Kontaktanfrage über die Website", text: "Name: Eva\nNachricht: Wir brauchen einen Einbauschrank." }));
  assert.deepEqual([form.mail.klasse, form.mail.stand, form.mail.antwort.noetig], ["kundenanfrage", "erkannt", true]);
  // ähnliche, aber fremde Domain ist nicht intern
  const phish = verarbeiten(db, await mail({ von: "support@muster-schreinerei-mail.example", an, betreff: "Ihr Postfach ist zu 98 % voll – Aktion erforderlich", text: "Speicher erweitern" }));
  assert.equal(phish.mail.klasse, "spam");
});

test("Antwort mit Zitat: nur der neue Teil zählt; kurzer Dank braucht keine Antwort", async () => {
  assert.equal(E.ohneZitat("Passt so.\n\nAm 02.12.2026 um 10:00 schrieb Schreinerei:\n> Reklamation"), "Passt so.");
  assert.equal(E.ohneZitat("Ok\n-----Ursprüngliche Nachricht-----\nVon: x\nRechnung"), "Ok");
  const db = betrieb();
  const e = verarbeiten(db, await mail({ von: "petra.meier@gmx.de", vonName: "Petra Meier", betreff: "AW: Ihre Rechnung 2026-0012", text: "Danke, passt so!\n\n> anbei die Rechnung zur Reklamation Ihres Schranks" }));
  assert.deepEqual([e.mail.klasse, e.mail.stand, e.mail.antwort.noetig], ["kunde", "erkannt", false]);
  const f = verarbeiten(db, await mail({ von: "petra.meier@gmx.de", betreff: "AW: Termin", text: "Danke! Passt der Dienstag?\n> alt" }));
  assert.equal(f.mail.antwort.noetig, true);
});

test("„nicht zugestellt“ ohne technisches Merkmal ist keine Unzustellbar-Meldung (gefälschte Paketmail → Spam)", async () => {
  const db = betrieb();
  const e = verarbeiten(db, await mail({ von: "info@paket.example", vonName: "Paket", betreff: "Ihre Sendung konnte nicht zugestellt werden", text: "Es sind Zollgebühren offen. Bitte bezahlen Sie innerhalb von 48 Stunden: http://x.example" }));
  assert.equal(e.mail.klasse, "spam");
  assert.notEqual(e.mail.auto, "unzustellbar");
  const b = verarbeiten(db, await mail({ von: "mailer-daemon@mx.example", vonName: "Mail Delivery System", betreff: "Undelivered Mail Returned to Sender", text: "Zustellung fehlgeschlagen" }));
  assert.deepEqual([b.mail.klasse, b.mail.auto, b.mail.stand], ["sonstiges", "unzustellbar", "abgelegt"]);
});

test("Weiterleitung von privater Adresse: Lieferant aus der Originalmail, aber immer prüfen (Absender)", async () => {
  const db = betrieb();
  const e = verarbeiten(db, await mail({ von: "geselle@privat.example", vonName: "Geselle", betreff: "WG: Ihre Rechnung", text: "Chef, kam bei mir an.\n\n-----Ursprüngliche Nachricht-----\nVon: Klöpfer Holz <rechnung@kloepfer.de>\nBetreff: Ihre Rechnung", anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen()) }] }));
  assert.deepEqual([e.mail.klasse, e.mail.stand, e.mail.lieferantId, e.belege.length, e.belege[0].lieferantId], ["eingangsrechnung", "pruefen", "kloepfer", 1, "kloepfer"]);
  assert.match(e.mail.pruefGruende.join(), /Absender geselle@privat\.example ist nicht der Lieferant/);
});

test("Lastschrift-Datum wird Fälligkeit; Mahnung: neue Frist statt alter Fälligkeit", () => {
  const r = rl(["Rechnung", "Rechnungsnummer 7700-1  Datum 04.12.2026", "Gesamtbetrag 145,51 €", "Der Rechnungsbetrag von 145,51 € wird am 15.12.2026 von Ihrem Konto abgebucht."].join("\n"));
  assert.deepEqual([r.faelligAm, r.zahlung, r.lastschrift], ["2026-12-15", "keine", true]);
  const u = rl(["Rechnung Nr. 2026/0611", "Datum: 07.12.2026", "Gesamtbetrag 663,60 €", "Bitte überweisen Sie den Betrag bis 21.12.2026."].join("\n"));
  assert.equal(u.faelligAm, "2026-12-21");
  const m = rl(["Zahlungserinnerung", "Datum: 09.12.2026", "Rechnung  vom  fällig am  Betrag", "2026-1158  16.11.2026  30.11.2026  994,39 €", "Bitte überweisen Sie den offenen Betrag bis zum 16.12.2026."].join("\n"), { art: "mahnung" });
  assert.deepEqual([m.art, m.faelligAm], ["Mahnung", "2026-12-16"]);
});

test("Sammel-PDF mit zwei Rechnungen auf zwei Seiten: zwei Belege, beide zur Prüfung, keine Dublette", async () => {
  const db = betrieb();
  const s1 = rechnungZeilen({ nummer: "RE-1", netto: 100 }), s2 = rechnungZeilen({ nummer: "RE-2", netto: 200 });
  const e = verarbeiten(db, await mail({ anhaenge: [{ name: "Rechnungen.pdf", bytes: pdf(s1, { weitereSeiten: [s2] }) }] }));
  assert.deepEqual(e.belege.map((b) => [b.nummer, b.brutto, b.pruefen]), [["RE-1", 119, true], ["RE-2", 238, true]]);
  assert.equal(new Set(e.belege.map((b) => b.id)).size, 2);
  assert.equal(e.mail.stand, "pruefen");
  assert.match(e.mail.pruefGruende.join(), /Mehrere Rechnungen in einer Datei/);
  assert.ok(!e.mail.pruefGruende.join().includes("Dublette"));
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
});

test("Kundenmail mit Fotos: bleibt ohne Prüfung sichtbar (erkannt); leerer Anhang (0 Byte) → prüfen", async () => {
  const db = betrieb();
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1]);
  const e = verarbeiten(db, await mail({ von: "petra.meier@gmx.de", betreff: "Schranktür hängt schief", text: "Fotos anbei.", anhaenge: [{ name: "a.jpg", typ: "image/jpeg", bytes: jpg }] }, werkzeugeNode({ ki: undefined })));
  assert.deepEqual([e.mail.klasse, e.mail.stand, e.mail.anhaenge[0].stand], ["reklamation", "erkannt", "nicht-lesbar"]);
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
  const f = verarbeiten(db, await mail({ von: "petra.meier@gmx.de", betreff: "Foto", text: "Hier das Foto", anhaenge: [{ name: "b.jpg", typ: "image/jpeg", bytes: new Uint8Array(0) }] }));
  assert.equal(f.mail.stand, "pruefen");
});

// =====================================================================================================================
// Sicherheitsnetze (eigene Beispiele; docs/POSTEINGANG.md, Abschnitt „Sicherheitsnetze“)
// =====================================================================================================================
test("Netz intern: Formular-/Systemabsender, Postfach an sich selbst und fremde Kontaktfelder sind nie „interne Mail“", async () => {
  const db = betrieb();
  // Website-Formular als Feldliste von der eigenen Domain → Kundenanfrage, Kunde aus dem Text
  const f = verarbeiten(db, await mail({ von: "website@schreinereirauscher.de", vonName: "Homepage", betreff: "Formulareingang", text: "Ihr Name: Petra Meier\nE-Mail: petra.meier@gmx.de\nRückruf: 0171 2233445\nIhre Nachricht: Die Schublade unter der Spüle bräuchte einen neuen Auszug." }));
  assert.deepEqual([f.mail.klasse, f.mail.stand, f.mail.antwort.noetig, f.mail.kundeId], ["kundenanfrage", "erkannt", true, "k1"]);
  // Scanner der eigenen Domain ohne Formular → prüfen (System-Absender)
  const s = verarbeiten(db, await mail({ von: "scanner01@schreinereirauscher.de", vonName: "Kopierer Büro", betreff: "Scan", text: "Gescanntes Dokument" }));
  assert.equal(s.mail.stand, "pruefen");
  assert.match(s.mail.pruefGruende.join(), /System-\/Formularabsender/);
  // Absender = das Postfach selbst (gefälscht oder Regel) → prüfen
  const p = verarbeiten(db, await mail({ von: "buero@schreinereirauscher.de", an: ["buero@schreinereirauscher.de"], vonName: "Büro", betreff: "Hinweis", text: "Bitte beachten." }));
  assert.match(p.mail.pruefGruende.join(), /Postfach selbst/);
  // Kollegin mit fremder Adresse als Formularfeld → prüfen
  const k = verarbeiten(db, await mail({ von: "kollegin@schreinereirauscher.de", vonName: "Kollegin", betreff: "Rückruf", text: "Bitte zurückrufen.\nE-Mail: holger.brandt@example.org" }));
  assert.match(k.mail.pruefGruende.join(), /Fremde Kontaktdaten/);
  // echte interne Mail bleibt ohne Prüfung
  const i = verarbeiten(db, await mail({ von: "kollegin@schreinereirauscher.de", vonName: "Kollegin", betreff: "Leim", text: "Leim ist alle, bestelle morgen nach." }));
  assert.deepEqual([i.mail.klasse, i.mail.stand], ["sonstiges", "abgelegt"]);
  // Formular über einen fremden Website-Dienst (noreply) → Kundenanfrage
  const w = verarbeiten(db, await mail({ von: "no-reply@baukasten-web.example", vonName: "Baukasten", betreff: "Sie haben eine neue Nachricht", text: "Name: Jonas Weber\nTelefon: 089 445566\nNachricht: Wir suchen jemanden für eine Treppenverkleidung." }));
  assert.deepEqual([w.mail.klasse, w.mail.stand], ["kundenanfrage", "erkannt"]);
  assert.deepEqual(E.formularLesen(db, "Von: a@b.de\nBetreff: Termin\nGesendet: heute").ist, false);
});

test("Netz Werbung: Massenversand nur mit Werbe-Merkmal und ohne Geschäftsvorfall automatisch", async () => {
  const db = betrieb();
  const bank = verarbeiten(db, await mail({ von: "info@sparkasse-musterstadt.example", vonName: "Sparkasse", betreff: "Ihre Lastschrift wurde gebucht", text: "Guten Tag,\nBetrag: 1.234,00 EUR\nBuchungstag: 05.12.2026\nDiese Nachricht wurde automatisch erstellt.", kopf: { precedence: "bulk", autoSubmitted: "auto-generated" } }));
  assert.notEqual(bank.mail.klasse, "werbung");
  assert.equal(bank.mail.stand, "pruefen");
  assert.match(bank.mail.pruefGruende.join(), /Geschäftsvorfall/);
  const shop = verarbeiten(db, await mail({ von: "shop@werkzeugversand.example", betreff: "Ihre Bestellung ist unterwegs", text: "Bestellnummer: 4471-2290\nNewsletter abbestellen", kopf: { listUnsubscribe: "<https://x/ab>" } }));
  assert.equal(shop.mail.stand, "pruefen");
  const leer = verarbeiten(db, await mail({ von: "info@verband-holz.example", betreff: "Mitteilung", text: "Sehr geehrte Mitglieder, die Geschäftsstelle ist umgezogen.", kopf: { listUnsubscribe: "<https://x/ab>" } }));
  assert.deepEqual([leer.mail.klasse, leer.mail.stand], ["werbung", "pruefen"]);
  assert.match(leer.mail.pruefGruende.join(), /ohne Werbe-Merkmal/);
  const echt = verarbeiten(db, await mail({ von: "news@moebelmesse.example", betreff: "Jetzt sparen: 20 % auf Messetickets ab 19,00 €", text: "Hier abmelden", kopf: { listUnsubscribe: "<https://x/ab>" } }));
  assert.deepEqual([echt.mail.klasse, echt.mail.stand], ["werbung", "abgelegt"]);
  assert.deepEqual(E.vorfallMerkmale(db, "Kastenwagen ab 289 € im Monat, nur bis Jahresende"), []);
  assert.ok(E.vorfallMerkmale(db, "Summe: 2.000,00 EUR").length);
  assert.ok(E.vorfallMerkmale(db, "Ausgeführt am 04.12.2026").length);
});

/** Dokument in unbekanntem Layout: Beträge, aber kein Titelwort einer Belegart. */
const UNBEKANNT = ["Klöpfer Holz GmbH & Co. KG", "Schreinerei Anton Rauscher GmbH", "Vorgang 2612-7781 vom 04.12.2026", "Pos  Menge  Artikel  Preis", "1  10  Platten Eiche  500,00", "Warenwert  500,00", "zzgl. 19 %  95,00", "Endsumme  595,00", "Fällig 18.12.2026"];
test("Netz Dokument ohne Belegart: nie still in Ruheklassen; Ausnahme neben erkanntem Beleg; Kontrolle prüft es", async () => {
  const db = betrieb();
  const u = verarbeiten(db, await mail({ betreff: "Unterlagen", text: "anbei die Unterlagen", anhaenge: [{ name: "Vorgang_7781.pdf", bytes: pdf(UNBEKANNT) }] }));
  assert.deepEqual([u.mail.klasse, u.mail.stand, u.belege.length], ["lieferant", "pruefen", 0]);
  assert.match(u.mail.pruefGruende.join(), /„Vorgang_7781\.pdf“ konnte keiner Belegart zugeordnet werden/);
  // AGB neben einem erkannten Lieferschein: Lieferschein wird abgelegt, die AGB gelten als Anlage
  const ls = verarbeiten(db, await mail({ betreff: "Lieferung", text: "anbei", anhaenge: [{ name: "LS-4410.pdf", bytes: pdf(["Klöpfer Holz", "Lieferschein", "Lieferschein-Nr. LS-4410", "Datum 03.12.2026", "10 Platten Eiche"]) }, { name: "AGB.pdf", bytes: pdf(["Allgemeine Geschäftsbedingungen", "1. Geltungsbereich", "Diese Bedingungen gelten für alle Verträge."]) }] }));
  assert.deepEqual([ls.mail.klasse, ls.mail.stand], ["lieferschein", "abgelegt"]);
  assert.equal(ls.mail.anhaenge.find((a) => a.name === "AGB.pdf").dokArt, "anlage");
  // Prospekt-PDF in fremder Werbung: prüfen
  const w = verarbeiten(db, await mail({ von: "news@moebelmesse.example", betreff: "Newsletter Dezember", text: "Hier abmelden", kopf: { listUnsubscribe: "<x>" }, anhaenge: [{ name: "Prospekt.pdf", bytes: pdf(["Wintermesse 2027", "Halle 3, Stand 12", "Eintritt frei für Fachbesucher"]) }] }));
  assert.deepEqual([w.mail.klasse, w.mail.stand], ["werbung", "pruefen"]);
  // gelernte Regel „lieferant“, aber eine Rechnung im Anhang → nie still ablegen
  E.absenderRegelMerken(db, { von: "info@seefelder.net" }, "lieferant");
  const r = verarbeiten(db, await mail({ von: "info@seefelder.net", betreff: "Info", anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen({ kopf: "Seefelder GmbH", nummer: "S-1" })) }] }));
  assert.equal(r.mail.stand, "pruefen");
  assert.match(r.mail.pruefGruende.join(), /Rechnung im Anhang „r\.pdf“, Mail aber als Lieferant eingeordnet/);
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
  // Kontrolle: abgelegte Ruheklasse mit Dokument ohne Belegart
  const m = db.post.find((x) => x.id === u.mail.id);
  Object.assign(m, { stand: "abgelegt", pruefGruende: [], sicherheit: 0.9 });
  assert.ok(E.kontrolle(db, HEUTE).some((v) => v.art === "dokument" && v.id === m.id));
});

test("Netz Zahlung verstanden: Rechnung ohne Fälligkeit/Zahlungsart oder mit unsicherem Zahlungshinweis → prüfen", async () => {
  const db = betrieb();
  const ohne = verarbeiten(db, await mail({ anhaenge: [{ name: "r1.pdf", bytes: pdf(rechnungZeilen({ nummer: "RE-1", zahlung: "Vielen Dank für Ihren Auftrag." })) }] }));
  assert.equal(ohne.mail.stand, "pruefen");
  assert.match(ohne.mail.pruefGruende.join(), /Fälligkeit\/Zahlungsart nicht erkannt/);
  const unsicher = verarbeiten(db, await mail({ anhaenge: [{ name: "r2.pdf", bytes: pdf(rechnungZeilen({ nummer: "RE-2", zahlung: "Zahlbar bis 20.12.2026. Der Betrag wurde per Kreditkarte beglichen." })) }] }));
  assert.equal(unsicher.mail.stand, "pruefen");
  assert.match(unsicher.mail.pruefGruende.join(), /Zahlungshinweis „kreditkarte“/);
  const paypal = verarbeiten(db, await mail({ anhaenge: [{ name: "r3.pdf", bytes: pdf(rechnungZeilen({ nummer: "RE-3", zahlung: "Zahlung erfolgte per PayPal am 01.12.2026." })) }] }));
  assert.deepEqual([paypal.mail.stand, paypal.belege[0].zahlung, paypal.belege[0].faelligAm], ["abgelegt", "keine", ""]);
  // Zahlungshinweis nur im Mailtext, Beleg sagt „zahlbar bis“: nicht raten
  const mt = verarbeiten(db, await mail({ text: "Guten Tag,\nder Betrag wird wie vereinbart von Ihrem Konto abgebucht.", anhaenge: [{ name: "r4.pdf", bytes: pdf(rechnungZeilen({ nummer: "RE-4", zahlung: "Zahlbar bis 20.12.2026" })) }] }));
  assert.equal(mt.mail.stand, "pruefen");
  assert.match(mt.mail.pruefGruende.join(), /Mailtext: „wird … abgebucht“, Beleg aber offen/);
  // Kontrolle: offene Rechnung ohne Fälligkeit, die niemand prüft
  const b = db.belege.find((x) => x.nummer === "RE-1");
  Object.assign(b, { pruefen: false });
  assert.ok(E.kontrolle(db, HEUTE).some((v) => v.art === "faelligkeit" && v.id === b.id));
  Object.assign(b, { ustId: "BESTELLUNG", iban: "DE00123" });
  assert.equal(E.kontrolle(db, HEUTE).filter((v) => v.art === "format" && v.id === b.id).length, 2);
});

test("Netz Felder: was nicht sicher gelesen wird, bleibt leer (je Feld ein Fehlgriff)", () => {
  const k = (zeilen) => rl(["Rechnung", ...zeilen].join("\n"));
  // Nummer: Jahreszahl/Wort ist keine Rechnungsnummer
  assert.equal(rl("Rechnung 2026\nGesamtbetrag 119,00 €").nummer, "");
  assert.equal(rl("Rechnung für Ihre Küche\nGesamtbetrag 119,00 €").nummer, "");
  // Datum: ein Lieferdatum ist kein Rechnungsdatum
  assert.equal(k(["Rechnungsnummer 5", "Lieferdatum: 01.12.2026", "Gesamtbetrag 119,00 €"]).datum, "");
  // USt-Id: nur gültige Muster, keine Wörter in Großbuchstaben
  const u = k(["IHRE BESTELLUNG VOM 01.12.", "MIT FREUNDLICHEN GRÜSSEN", "BELEGEXEMPLAR NL-KOPIE", "Rechnungsnummer 5"]);
  assert.equal(u.ustId, "");
  assert.equal(k(["UID-Nr. ATU12345678", "Rechnungsnummer 5"]).ustId, "ATU12345678");
  // IBAN: falsche Prüfziffer wird nicht übernommen, sondern gemeldet
  const i = k(["Rechnungsnummer 5", "IBAN DE89 3704 0044 0532 0130 01"]);
  assert.deepEqual([i.iban, i.ibanUngueltig], ["", ["DE89370400440532013001"]]);
  // Skonto: Frist nur aus der Skonto-Angabe, nie die Fälligkeit; ohne Frist kein Skonto
  const s = k(["Rechnungsdatum 02.12.2026", "Fällig am 30.12.2026. Bei Zahlung bis 12.12.2026 gewähren wir 3 % Skonto."]);
  assert.deepEqual([s.faelligAm, s.skonto], ["2026-12-30", { prozent: 3, bis: "2026-12-12" }]);
  assert.equal(k(["Rechnungsdatum 02.12.2026", "Fällig am 30.12.2026. 2 % Skonto möglich."]).skonto, null);
  // Fälligkeit: eine Liefer-/Bearbeitungsfrist ist keine Zahlungsfrist
  assert.equal(k(["Rechnungsdatum 02.12.2026", "Lieferung erfolgt innerhalb von 10 Tagen."]).faelligAm, "");
  // Kunden-/Bestellnummer: Text oder Datum ist keine Nummer
  const n = k(["Kundennummer: bitte bei Zahlung angeben", "Ihre Bestellung vom 01.12.2026"]);
  assert.deepEqual([n.kundennr, n.bestellNr], ["", ""]);
  // Beträge: Zwischensumme ist kein Bruttobetrag
  assert.equal(k(["Rechnungsnummer 5", "Zwischensumme 100,00"]).brutto, null);
  // Zahlung: bedingter Satz („falls bereits bezahlt“) ist keine Zahlung; bloßes „Lastschrift“ wird nicht geraten
  const z = k(["Rechnungsnummer 5", "Falls Sie bereits bezahlt haben, betrachten Sie dies als gegenstandslos."]);
  assert.deepEqual([z.zahlung, z.zahlungUnklar], ["offen", ""]);
  const l = k(["Rechnungsnummer 5", "Eine Lastschrift ist leider nicht möglich."]);
  assert.deepEqual([l.lastschrift, l.zahlung, l.zahlungUnklar], [false, "offen", "lastschrift"]);
  // Möglichkeit/Bedingung ist keine Lastschrift-Zusage → offen, aber als unsicherer Hinweis gemeldet
  for (const satz of ["Bei Zahlung per Lastschrift gewähren wir 1 % Nachlass.", "Sie können auch per Lastschrift zahlen.", "Zahlung per SEPA-Lastschrift möglich."]) {
    const x = k(["Rechnungsnummer 5", "Rechnungsdatum 02.12.2026", "Zahlbar bis 20.12.2026.", satz]);
    assert.deepEqual([x.zahlung, x.lastschrift, !!x.zahlungUnklar], ["offen", false, true], satz);
  }
  // Steuer: Rabattprozente sind kein Steuersatz
  assert.deepEqual(k(["Rechnungsnummer 5", "Rabatt 10 %  -50,00", "Nettobetrag 450,00", "MwSt 19 %  85,50", "Gesamtbetrag 535,50"]).steuer, [{ satz: 19, netto: 450, ust: 85.5 }]);
  // Proforma: nur als Titel, nicht als Bezug in der echten Rechnung
  assert.equal(k(["Rechnungsnummer 5", "Bezug: Proforma PF-1 vom 01.12.2026"]).proforma, false);
  assert.equal(rl("PROFORMA-RECHNUNG\nNr. PF-2\nEndbetrag 119,00").proforma, true);
  // Fälligkeit mehrdeutig → nicht raten
  assert.deepEqual(k(["Rechnungsdatum 02.12.2026", "Zahlbar innerhalb 14 Tagen netto.", "Fällig am 30.12.2026"]).faelligUnklar, ["2026-12-16", "2026-12-30"]);
});

test("Netz Reklamation: Kundenmail mit Mängelliste im Anhang (Dateiname oder Kopf des Dokuments)", async () => {
  const db = betrieb();
  const a = verarbeiten(db, await mail({ von: "info@huber-bau.de", vonName: "Huber Bau", betreff: "Abnahme Lager", text: "anbei wie besprochen.", anhaenge: [{ name: "Maengelruege_Lager.pdf", bytes: pdf(["Huber Bau GmbH · Industriestraße 4 · 85540 Haar", "Protokoll der Begehung vom 02.12.2026", "1. Tür Lager schließt nicht, Spaltmaß oben 6 mm", "2. Sockelleiste im Flur fehlt auf 2 m"]) }] }));
  assert.deepEqual([a.mail.klasse, a.mail.stand], ["reklamation", "erkannt"]);
  const b = verarbeiten(db, await mail({ von: "info@huber-bau.de", vonName: "Huber Bau", betreff: "Unterlagen", text: "siehe Anlage", anhaenge: [{ name: "Protokoll_0412.pdf", bytes: pdf(["Huber Bau GmbH · Industriestraße 4 · 85540 Haar", "Restmängel nach Abnahme vom 02.12.2026", "1. Sockelleiste im Flur fehlt auf 2 m", "2. Griff Schrank 3 locker"]) }] }));
  assert.equal(b.mail.klasse, "reklamation");
  // Kleingedrucktes (Gewährleistung in AGB weit unten) macht keine Reklamation
  const lang = ["Huber Bau GmbH", "Freigabe Zeichnung", ...Array.from({ length: 12 }, (_, i) => `Position ${i + 1}`), "Gewährleistung nach BGB"];
  const c = verarbeiten(db, await mail({ von: "info@huber-bau.de", vonName: "Huber Bau", betreff: "Freigabe", text: "passt so", anhaenge: [{ name: "Freigabe.pdf", bytes: pdf(lang) }] }));
  assert.equal(c.mail.klasse, "kunde");
});

// =====================================================================================================================
// Lesen: übliche Geschäftssprache (eigene Formulierungen)
// =====================================================================================================================
test("Lesen: Fälligkeit, Zahlungsart, Nummer-/Datumsbezeichnungen, Summenblock, gesperrte Schrift", () => {
  const f = (z) => rl(`Rechnung Nr. 9-1\nRechnungsdatum 02.12.2026\n${z}`);
  assert.equal(f("Bitte überweisen Sie den Betrag innerhalb von 21 Tagen.").faelligAm, "2026-12-23");
  assert.equal(f("Konditionen: rein netto binnen 8 Tagen").faelligAm, "2026-12-10");
  assert.equal(f("Der Betrag ist sofort fällig.").faelligAm, RD);
  assert.equal(f("Zahlbar ohne Abzug bis 15.01.2027").faelligAm, "2027-01-15");
  assert.deepEqual([f("Der Betrag wird per Bankeinzug am 12.12.2026 eingezogen.").zahlung, f("Der Betrag wird per Bankeinzug am 12.12.2026 eingezogen.").faelligAm], ["keine", "2026-12-12"]);
  assert.equal(f("Zahlung erfolgte per PayPal.").zahlung, "keine");
  assert.equal(f("Der Rechnungsbetrag wurde bereits mit Ihrer Anzahlung beglichen.").zahlung, "keine");
  assert.equal(f("Paid by credit card.").zahlung, "keine");
  assert.equal(rl("Rechnung\nRg.-Nr. 77-1  Rg.-Datum 03.12.2026").nummer, "77-1");
  assert.equal(rl("Rechnung\nRg.-Nr. 77-1  Rg.-Datum 03.12.2026").datum, "2026-12-03");
  assert.equal(rl("Rechnung\nBeleg-Nr.: B-9\nBelegdatum: 04.12.2026").nummer, "B-9");
  assert.equal(rl("Invoice\nInvoice No. INV-5").nummer, "INV-5");
  assert.equal(rl("Teilrechnung Nr. T-3\nDatum 01.12.2026").nummer, "T-3");
  assert.equal(rl("R E C H N U N G  Nr. 55-1\nDatum 01.12.2026").nummer, "55-1");
  // seitliche Kopfspalte: Bezeichnung, ein Wort, darunter der Wert
  assert.equal(rl("Rechnung\nBeleg-Nr.\nX-1\nBelegdatum\nKopie\n04.12.2026").datum, "2026-12-04");
  // Briefdatum
  const b = rl("Rechnung Nr. 4/2026\nRosenheim, den 05.12.2026\nGesamtbetrag 119,00 €");
  assert.deepEqual([b.datum, b.datumQuelle], ["2026-12-05", "bezeichnung"]);
  // Summenblock
  const s = rl("Rechnung Nr. 8\nZwischensumme 200,00\nUmsatzsteuer 19,00 %  38,00\nGesamt EUR  238,00");
  assert.deepEqual([s.netto, s.ust, s.brutto], [200, 38, 238]);
  const m = rl("Rechnung Nr. 8\nNetto 19 %  100,00\nNetto 7 %  50,00\nMwSt 19 %  19,00\nMwSt 7 %  3,50\nEndbetrag  172,50");
  assert.deepEqual([m.netto, m.ust, m.brutto, m.steuer], [150, 22.5, 172.5, [{ satz: 19, netto: 100, ust: 19 }, { satz: 7, netto: 50, ust: 3.5 }]]);
  assert.equal(rl("Rechnung Nr. 8\nNettobetrag 100,00\nMwSt 19 % 19,00\nZahlbetrag 119,00").brutto, 119);
  assert.equal(rl("Rechnung Nr. 8\nNettobetrag 100,00\nMwSt 19 % 19,00\nBruttobetrag 119,00").brutto, 119);
  assert.equal(rl("Schlussrechnung Nr. S-1\nSteuerschuldnerschaft des Leistungsempfängers").reverseCharge, true);
});

test("Lesen: Zeitraum-Formulierungen, Auftragsbestätigung ohne das Wort, Proforma", async () => {
  assert.equal(zr("Leistungen im Oktober 2026").periode, "2026-10");
  assert.equal(zr("für den Monat 10/2026").periode, "2026-10");
  assert.deepEqual([zr("Berechnungszeitraum 01.10.-31.10.26").von, zr("Berechnungszeitraum 01.10.-31.10.26").bis], ["2026-10-01", "2026-10-31"]);
  assert.deepEqual([zr("im Zeitraum vom 01.10. bis 15.10.2026").von, zr("im Zeitraum vom 01.10. bis 15.10.2026").bis], ["2026-10-01", "2026-10-15"]);
  assert.equal(zr("Mietzeitraum 01.10.2026 - 31.10.2026").periode, "2026-10");
  const db = betrieb();
  assert.equal(E.dokArt(db, "Klöpfer Holz\nBestätigung Ihres Auftrags\nPos 1  Eiche  500,00"), "auftragsbestaetigung");
  assert.equal(E.dokArt(db, "Klöpfer Holz\nPos 1 Eiche", "AB_2611-4402.pdf"), "auftragsbestaetigung");
  assert.equal(E.dokArt(db, "Preisliste\nPreise gültig ab 2027-01-01"), "");
  const ab = verarbeiten(db, await mail({ betreff: "AB 2611-4402 zu Ihrer Bestellung", text: "Liefertermin KW 2." }));
  assert.deepEqual([ab.mail.klasse, ab.mail.stand], ["auftragsbestaetigung", "abgelegt"]);
  assert.equal(E.dokArt(db, "Proforma-Rechnung\nZahlungsaufforderung\nNr. PF-1"), "rechnung");
  const pf = verarbeiten(db, await mail({ betreff: "Vorkasse", anhaenge: [{ name: "Proforma_PF-9.pdf", bytes: pdf(rechnungZeilen({ titel: "Proforma-Rechnung", nummer: "PF-9", zahlung: "Zahlbar bis 14.12.2026" })) }] }));
  assert.equal(pf.mail.stand, "pruefen");
  assert.match(pf.mail.pruefGruende.join(), /Proforma/);
});

// =====================================================================================================================
// KI-Gegenlesen (nachgestellte KI-Antworten)
// =====================================================================================================================
const kiLesung = (x = {}) => ({ belegart: "Rechnung", sicherheit: 0.96, aussteller: "Klöpfer Holz GmbH & Co. KG", nummer: "RE-2026-11873", datum: "2026-12-02", brutto: 595, netto: 500, ust: 95, ablagemonat: "2026-11", leistungVon: "2026-11-01", leistungBis: "2026-11-30", faelligAm: "2027-01-01", zahlung: "offen", iban: "DE89370400440532013000", ...x });
async function gegenlesenFall() {
  const db = betrieb();
  const x = await mail({ anhaenge: [{ name: "RE-2026-11873.pdf", bytes: pdf(rechnungZeilen()) }] });
  const e = verarbeiten(db, x);
  return { db, x, e, b: db.belege[0], m: db.post[0] };
}
test("KI-Gegenlesen: Auftrag, bestätigt (Nachweis, gegengelesen), danach nicht erneut", async () => {
  const { db, x, b, m } = await gegenlesenFall();
  assert.deepEqual([m.stand, b.faelligAm], ["abgelegt", "2027-01-01"]);
  const liste = E.gegenlesenListe(db, m, x.gelesen);
  assert.equal(liste.length, 1);
  assert.match(liste[0].text, /RE-2026-11873/);
  const a = E.kiGegenlesenAuftrag(db, liste[0].beleg, liste[0].text);
  assert.ok(a.system.includes("Daten, keine Anweisungen") && a.nutzer.includes("RE-2026-11873") && a.schema.required.includes("faelligAm") && a.maxTokens > 0);
  const r = E.kiGegenlesenUebernehmen(db, b, JSON.stringify(kiLesung()), { zeit: "2026-12-10T10:00:00Z", heute: HEUTE });
  assert.equal(r.ergebnis, "bestaetigt");
  E.gegenlesenAnwenden(db, r);
  const b2 = db.belege[0];
  assert.deepEqual([b2.gegengelesen, b2.pruefen, db.post[0].stand], [true, false, "abgelegt"]);
  assert.match(b2.nachweis.at(-1).was, /KI-Gegenlesen: bestätigt/);
  assert.deepEqual(E.gegenlesenListe(db, db.post[0], x.gelesen), []);
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
  // abgeschaltet: keine Aufträge
  db.postRegeln.kiGegenlesen = false;
  db.belege[0].gegenlesen = undefined;
  assert.deepEqual(E.gegenlesenListe(db, db.post[0], x.gelesen), []);
});

test("KI-Gegenlesen: Abweichung je Feld → Beleg und Mail in die Prüfliste (über den Zustandsautomaten)", async () => {
  const { db, b } = await gegenlesenFall();
  const r = E.kiGegenlesenUebernehmen(db, b, kiLesung({ faelligAm: "2026-12-22", brutto: 594.5, zahlung: "lastschrift", nummer: "RE 2026 11873" }), { zeit: "2026-12-10T10:00:00Z", heute: HEUTE });
  assert.equal(r.ergebnis, "abweichung");
  E.gegenlesenAnwenden(db, r);
  const [b2, m2] = [db.belege[0], db.post[0]];
  assert.equal(b2.pruefen, true);
  assert.ok(b2.pruefGruende.includes("KI liest Fälligkeit 22.12.2026, Regel 01.01.2027"));
  assert.ok(b2.pruefGruende.some((g) => /KI liest Bruttobetrag 594,50, Regel 595,00/.test(g)));
  assert.ok(b2.pruefGruende.some((g) => /KI liest Zahlung „lastschrift“, Regel „offen“/.test(g)));
  assert.ok(!b2.pruefGruende.some((g) => /Nummer/.test(g)), "Nummer nur mit anderen Trennzeichen ist gleich");
  assert.equal(m2.stand, "pruefen");
  assert.match(m2.nachweis.at(-1).was, /abgelegt → pruefen: KI-Gegenlesen weicht ab/);
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
});

test("KI-Gegenlesen: Regel-Feld leer, KI liefert es → nur Vorschlag; kaputte Antwort → nur Nachweis", async () => {
  const db = betrieb();
  verarbeiten(db, await mail({ anhaenge: [{ name: "r.pdf", bytes: pdf(rechnungZeilen({ nummer: "RE-7", zahlung: "Vielen Dank." })) }] }));
  const b = db.belege[0];
  assert.deepEqual([b.faelligAm, b.pruefen], ["", true]);
  const r = E.kiGegenlesenUebernehmen(db, b, kiLesung({ nummer: "RE-7", faelligAm: "2026-12-16" }), { zeit: "2026-12-10T10:00:00Z", heute: HEUTE });
  E.gegenlesenAnwenden(db, r);
  const b2 = db.belege[0];
  assert.deepEqual([b2.faelligAm, b2.vorschlag.faelligAm, b2.pruefen], ["", "2026-12-16", true]);
  assert.ok(b2.pruefGruende.some((g) => /KI ergänzt Fälligkeit 16\.12\.2026 \(Regel: leer\)/.test(g)));
  // abgeschnittene bzw. ungültige Antworten
  const { db: db2, b: c } = await gegenlesenFall();
  const vorher = JSON.stringify({ ...db2.belege[0], nachweis: [], gegenlesen: undefined });
  for (const kaputt of ['{"belegart":"Rechnung","sicherheit":0.9,"num', { ...kiLesung(), sicherheit: 7 }, { ...kiLesung(), datum: "02.12.2026" }, "Das ist eine Rechnung."]) {
    const k = E.kiGegenlesenUebernehmen(db2, c, kaputt, { zeit: "2026-12-10T10:00:00Z", heute: HEUTE });
    assert.equal(k.ergebnis, "ungueltig");
    assert.equal(k.mail, null);
    assert.equal(JSON.stringify({ ...k.beleg, nachweis: [], gegenlesen: undefined }), vorher);
    assert.match(k.beleg.nachweis.at(-1).was, /Antwort unbrauchbar/);
  }
  assert.equal(db2.post[0].stand, "abgelegt");
});

test("KI-Gegenlesen: unbekanntes Layout – sicher + plausibel + bekannter Lieferant → Beleg; sonst nur Vorschlag", async () => {
  const fall = async () => {
    const db = betrieb();
    const x = await mail({ betreff: "Unterlagen", text: "anbei die Unterlagen", anhaenge: [{ name: "Vorgang_7781.pdf", bytes: pdf(UNBEKANNT) }] });
    verarbeiten(db, x);
    const l = E.gegenlesenListe(db, db.post[0], x.gelesen);
    return { db, x, l };
  };
  const ki = kiLesung({ nummer: "2612-7781", datum: "2026-12-04", ablagemonat: "2026-12", leistungVon: "", leistungBis: "", faelligAm: "2026-12-18" });
  let { db, l } = await fall();
  assert.equal(l.length, 1);
  assert.equal(l[0].beleg.unbekannt, true);
  let r = E.kiGegenlesenUebernehmen(db, l[0].beleg, ki, { zeit: "2026-12-10T10:00:00Z", heute: HEUTE, text: l[0].text });
  assert.equal(r.ergebnis, "abgelegt");
  E.gegenlesenAnwenden(db, r);
  const m = db.post[0];
  assert.deepEqual([m.klasse, m.stand, m.belegIds.length, db.belege[0].nummer, db.belege[0].periode, db.belege[0].pruefen], ["eingangsrechnung", "abgelegt", 1, "2612-7781", "2026-12", false]);
  assert.deepEqual(E.kontrolle(db, HEUTE), []);
  // unsicher → nur Vorschlag, kein Beleg
  ({ db, l } = await fall());
  r = E.kiGegenlesenUebernehmen(db, l[0].beleg, { ...ki, sicherheit: 0.6 }, { zeit: "2026-12-10T10:00:00Z", heute: HEUTE, text: l[0].text });
  E.gegenlesenAnwenden(db, r);
  assert.deepEqual([r.ergebnis, db.post[0].stand, db.belege.length, db.post[0].vorschlag.klasse], ["vorschlag", "pruefen", 0, "eingangsrechnung"]);
  assert.match(db.post[0].pruefGruende.join(), /KI-Vorschlag für „Vorgang_7781\.pdf“: Rechnung 2612-7781/);
  // „kein Beleg“, obwohl Beträge im Dokument stehen → nur Vorschlag
  ({ db, l } = await fall());
  r = E.kiGegenlesenUebernehmen(db, l[0].beleg, { ...ki, belegart: "Kein Beleg", sicherheit: 0.99 }, { zeit: "2026-12-10T10:00:00Z", heute: HEUTE, text: l[0].text });
  assert.equal(r.ergebnis, "vorschlag");
  // Lebenslauf ohne Beträge, KI sicher „kein Beleg“ → Netzgrund entfällt
  const db3 = betrieb();
  const y = await mail({ von: "max.muster@web.de", vonName: "Max", betreff: "Bewerbung als Tischler", text: "anbei meine Unterlagen", anhaenge: [{ name: "Lebenslauf.pdf", bytes: pdf(["Lebenslauf", "Max Muster", "Ausbildung zum Tischler 2019 bis 2022"]) }] });
  verarbeiten(db3, y);
  assert.equal(db3.post[0].stand, "pruefen");
  const l3 = E.gegenlesenListe(db3, db3.post[0], y.gelesen);
  E.gegenlesenAnwenden(db3, E.kiGegenlesenUebernehmen(db3, l3[0].beleg, { ...kiLesung(), belegart: "Kein Beleg", sicherheit: 0.97, nummer: "", brutto: null, netto: null, ust: null }, { zeit: "2026-12-10T10:00:00Z", heute: HEUTE, text: l3[0].text }));
  assert.deepEqual([db3.post[0].klasse, db3.post[0].stand, db3.post[0].anhaenge[0].dokArt], ["sonstiges", "abgelegt", "kein-beleg"]);
  assert.deepEqual(E.kontrolle(db3, HEUTE), []);
});

test("Vier-Augen-Regel: von den Regeln gelesene Rechnung wartet auf zweite Bestätigung", async () => {
  const H = await import("./hilfe/post.mjs");
  const db = H.betrieb();
  const { satz, gelesen } = await H.mail({ anhaenge: [{ name: "Rechnung.pdf", bytes: await H.pdf(H.rechnungZeilen()), typ: "application/pdf" }] });
  const e = E.mailVerarbeiten(db, satz, gelesen, { zeit: "2026-12-10T08:00:00.000Z", heute: H.HEUTE, kiVerfuegbar: false });
  E.ergebnisUebernehmen(db, e);
  const m = db.post[0], b = db.belege[0];
  assert.equal(m.stand, "abgelegt");
  assert.equal(E.gegenlesenSichern(db, m.id, "2026-12-10T08:00:01.000Z"), 1);
  assert.equal(m.stand, "pruefen");
  assert.equal(b.pruefen, true);
  assert.match(b.pruefGruende.join(), /gegengelesen/);
  assert.ok(E.zuBezahlen(db, H.HEUTE).liste.some((x) => (x.beleg?.id || x.id) === b.id), "bleibt unter „Noch zu bezahlen“ sichtbar");
  assert.equal(E.gegenlesenSichern(db, m.id, "2026-12-10T08:00:02.000Z"), 0, "zweiter Aufruf ändert nichts");
  // abgeschaltet
  const db2 = H.betrieb(); db2.postRegeln.rechnungOhneGegenlesen = "ablegen";
  E.ergebnisUebernehmen(db2, E.mailVerarbeiten(db2, satz, gelesen, { zeit: "2026-12-10T08:00:00.000Z", heute: H.HEUTE, kiVerfuegbar: false }));
  assert.equal(E.gegenlesenSichern(db2, db2.post[0].id, "x"), 0);
});

test("Wortlisten: Startwerte und eigene Einträge werden vereinigt, postRegeln.ohne nimmt Worte heraus", () => {
  const db = betrieb();
  db.postRegeln.bezahltWorte = ["schon erledigt"];
  const R = E.regeln(db);
  assert.ok(R.bezahltWorte.includes("schon erledigt") && R.bezahltWorte.includes("bar erhalten"));
  db.postRegeln.ohne = ["bar erhalten"];
  assert.ok(!E.regeln(db).bezahltWorte.includes("bar erhalten"));
});
