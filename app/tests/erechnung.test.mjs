import test from "node:test";
import assert from "node:assert/strict";
import { erechnungLesen, xmlLesen, istErechnung, alle } from "../js/erechnung.js";
import { ciiXml, ublXml } from "./hilfe/erechnung.mjs";

test("XML-Leser: Präfixe, Attribute, CDATA, Kommentare, Entitäten, tolerant bei Fehlern", () => {
  const w = xmlLesen(`<?xml version="1.0"?><!-- k --><a:x xmlns:a="u"><a:y n='1'>A &amp; B</a:y><z><![CDATA[<roh>]]></z><leer/><kaputt></x>`);
  assert.equal(w.name, "x");
  assert.equal(alle(w, "y")[0].text, "A & B");
  assert.equal(alle(w, "y")[0].attr.n, "1");
  assert.equal(alle(w, "z")[0].text, "<roh>");
  assert.throws(() => xmlLesen("kein xml"));
});

test("CII (XRechnung): alle Felder inkl. Leistungszeitraum, Steueraufschlüsselung, IBAN, Fälligkeit, USt-Id", () => {
  const xml = ciiXml({ nummer: "R-2026-0815", datum: "20261203", von: "20261101", bis: "20261130", faellig: "20261217", steuer: [{ satz: 19, netto: 1000, ust: 190 }, { satz: 7, netto: 100, ust: 7 }] });
  assert.ok(istErechnung(xml));
  const r = erechnungLesen(xml);
  assert.equal(r.format, "xrechnung-cii");
  assert.equal(r.art, "Rechnung");
  assert.equal(r.nummer, "R-2026-0815");
  assert.equal(r.datum, "2026-12-03");
  assert.deepEqual([r.netto, r.ust, r.brutto], [1100, 197, 1297]);
  assert.deepEqual(r.steuer.map((s) => [s.satz, s.netto, s.ust]), [[19, 1000, 190], [7, 100, 7]]);
  assert.deepEqual([r.leistungVon, r.leistungBis], ["2026-11-01", "2026-11-30"]);
  assert.equal(r.faelligAm, "2026-12-17");
  assert.equal(r.iban, "DE02120300000000202051");
  assert.equal(r.ustId, "DE811234567"); // Steuernummer (FC) wird nicht als USt-Id genommen
  assert.equal(r.verkaeufer, "Seefelder GmbH & Co. KG");
  assert.equal(r.bestellNr, "BE-2026-0042");
  assert.equal(r.kundennr, "K-77");
  assert.equal(r.zahlung, "offen");
  assert.deepEqual(r.fehler, []);
});

test("CII: ZUGFeRD-Profil, Gutschrift (381), Abschlag (875), Lastschrift (59), Lieferdatum, XRechnung-Skonto", () => {
  let r = erechnungLesen(ciiXml({ guideline: "urn:cen.eu:en16931:2017", typ: 381 }));
  assert.equal(r.format, "zugferd");
  assert.equal(r.art, "Gutschrift");
  assert.equal(r.zahlung, "keine");
  r = erechnungLesen(ciiXml({ typ: 875 }));
  assert.equal(r.art, "Abschlagsrechnung");
  r = erechnungLesen(ciiXml({ lastschrift: true, lieferdatum: "20261120", skonto: "#SKONTO#TAGE=10#PROZENT=2.00#" }));
  assert.equal(r.lastschrift, true);
  assert.equal(r.zahlung, "keine");
  assert.equal(r.lieferdatum, "2026-11-20");
  assert.deepEqual(r.skonto, { prozent: 2, bis: "2026-12-13" });
  r = erechnungLesen(ciiXml({ waehrung: "CHF" }));
  assert.ok(r.fehler.some((f) => f.includes("CHF")));
});

test("UBL: Invoice und CreditNote, InvoicePeriod, DueDate, Skonto aus PaymentTerms", () => {
  let r = erechnungLesen(ublXml({ von: "2026-11-01", bis: "2026-11-30" }));
  assert.equal(r.format, "xrechnung-ubl");
  assert.deepEqual([r.art, r.nummer, r.datum, r.faelligAm], ["Rechnung", "UBL-4711", "2026-12-04", "2026-12-18"]);
  assert.deepEqual([r.netto, r.ust, r.brutto], [200, 38, 238]);
  assert.deepEqual([r.leistungVon, r.leistungBis], ["2026-11-01", "2026-11-30"]);
  assert.equal(r.verkaeufer, "Adolf Würth GmbH & Co. KG");
  assert.equal(r.ustId, "DE146320000");
  assert.deepEqual(r.skonto, { prozent: 3, bis: "2026-12-12" });
  r = erechnungLesen(ublXml({ gutschrift: true }));
  assert.equal(r.art, "Gutschrift");
  assert.equal(r.zahlung, "keine");
});

test("Keine E-Rechnung: anderes XML und Unsinn liefern null", () => {
  assert.equal(erechnungLesen("<bmecat><x/></bmecat>"), null);
  assert.equal(erechnungLesen("Hallo"), null);
  assert.equal(istErechnung("<root/>"), false);
});
