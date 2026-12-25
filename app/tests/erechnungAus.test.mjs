// E-Rechnung im Ausgang: CII-XML aus dem Rechnungs-Snapshot, Pflichtfelder, Rundlauf mit dem Leser des Posteingangs,
// XML im PDF. Die Prüfung gegen das Schema (XSD) läuft in pytest: apps/plattform/tests/test_erechnung.py.
import test from "node:test";
import assert from "node:assert/strict";
import { faelle, grundlage, KUNDE, BEHOERDE } from "./erechnung_faelle.mjs";
import { ciiXml, erechnungPruefen, erechnungFormat, erechnungSummen, erechnungDateiname, leitwegOk, KENNUNG } from "../js/erechnungAus.js";
import { erechnungLesen, istErechnung } from "../js/erechnung.js";
import { pdfMitAnhang, pdfAnhangLesen } from "../js/pdfAnhang.js";

const F = faelle();
const xml = (name) => ciiXml(F[name].r, F[name].opt);
const wert = (x, marke) => (x.match(new RegExp(`<ram:${marke}[^>]*>([^<]*)</ram:${marke}>`)) || [])[1];
const alle = (x, marke) => [...x.matchAll(new RegExp(`<ram:${marke}[^>]*>([^<]*)</ram:${marke}>`, "g"))].map((m) => m[1]);

test("Alle Fälle bestehen die eigene Pflichtfeld-Prüfung und lassen sich mit dem Posteingang zurücklesen", () => {
  for (const [name, { r, opt }] of Object.entries(F)) {
    assert.deepEqual(erechnungPruefen(r, opt).fehler, [], name);
    const x = ciiXml(r, opt);
    assert.ok(istErechnung(x), name);
    const l = erechnungLesen(x), s = erechnungSummen(r);
    assert.deepEqual(l.fehler, [], name);
    assert.equal(l.nummer, r.nr, name);
    assert.equal(l.format, opt.format === "xrechnung" ? "xrechnung-cii" : "zugferd", name);
    assert.deepEqual([l.netto, l.ust, l.brutto], [s.netto, s.ust, s.brutto], name);
    assert.equal(l.verkaeufer, "Muster Schreinerei GmbH", name);
    assert.ok(!/undefined|null|NaN/.test(x), name);
  }
});

test("Normale Rechnung: Kennung EN 16931, Typ 380, Beträge mit zwei Stellen, Sonderzeichen maskiert", () => {
  const x = xml("normal"), r = F.normal.r;
  assert.ok(x.startsWith("<?xml"));
  assert.ok(x.includes(`<ram:ID>${KENNUNG.zugferd}</ram:ID>`));
  assert.equal(wert(x, "TypeCode"), "380");
  assert.equal(wert(x, "GrandTotalAmount"), "4140.01");
  assert.equal(wert(x, "DuePayableAmount"), "4140.01");
  assert.equal(wert(x, "TaxBasisTotalAmount"), "3479.00");
  assert.equal(wert(x, "IBANID"), "DE02120300000000202051");
  assert.ok(x.includes("Beispiel &amp; Söhne &lt;Bau&gt; GmbH"), "& und < im Namen sind maskiert");
  assert.ok(x.includes("<udt:DateTimeString format=\"102\">20261201</udt:DateTimeString>"));
  assert.equal(r.brutto, 4140.01);
});

test("Abschlagsrechnung: Typ 326", () => {
  const x = xml("abschlag");
  assert.equal(wert(x, "TypeCode"), "326");
  assert.equal(wert(x, "GrandTotalAmount"), "1190.00");
});

test("Schlussrechnung: Positionen voll, Abschläge als Abzug auf Belegebene mit Bezug auf die Abschlagsrechnungen", () => {
  const x = xml("schluss");
  assert.equal(wert(x, "LineTotalAmount") !== undefined, true);
  const summe = x.slice(x.indexOf("SpecifiedTradeSettlementHeaderMonetarySummation"));
  assert.equal(wert(summe, "LineTotalAmount"), "3305.05");
  assert.equal(wert(summe, "AllowanceTotalAmount"), "1500.55");
  assert.equal(wert(summe, "TaxBasisTotalAmount"), "1804.50");
  assert.equal(wert(summe, "GrandTotalAmount"), "2147.36");
  assert.equal(wert(summe, "DuePayableAmount"), "2147.36");
  assert.equal((x.match(/<ram:SpecifiedTradeAllowanceCharge>/g) || []).length, 2);
  assert.ok(x.includes("RE-2026-0002") && x.includes("RE-2026-0003"), "Bezug auf beide Abschlagsrechnungen");
  assert.equal(F.schluss.r.brutto, 2147.36, "wie auf der gedruckten Rechnung");
});

test("Storno: Typ 381 mit positiven Beträgen und Bezug auf die stornierte Rechnung", () => {
  const x = xml("storno"), r = F.storno.r;
  assert.ok(r.brutto < 0, "in der App ist das Storno negativ");
  assert.equal(wert(x, "TypeCode"), "381");
  assert.equal(wert(x, "GrandTotalAmount"), "4140.01");
  assert.ok(!/>-\d/.test(x.slice(x.indexOf("ApplicableHeaderTradeSettlement"))), "keine negativen Summen");
  assert.ok(x.includes("<ram:IssuerAssignedID>RE-2026-0001</ram:IssuerAssignedID>"));
  assert.deepEqual(erechnungPruefen({ ...r, stornoVon: "" }, F.storno.opt).fehler, ["Nummer der stornierten Rechnung"]);
});

test("Kleinbeträge: Steuer wird je Steuersatz aus der Summe gerundet, nicht je Position", () => {
  const x = xml("klein");
  assert.equal(wert(x.slice(x.indexOf("<ram:ApplicableHeaderTradeSettlement>")), "CalculatedAmount"), "0.07");
  assert.equal(wert(x, "GrandTotalAmount"), "0.46");
  assert.deepEqual(alle(x, "BilledQuantity").map(Number), [3, 1, 0.5]);
});

test("Zwei Steuersätze: je Satz eine Zeile in der Steueraufstellung", () => {
  const x = xml("zweiSaetze"), kopf = x.slice(x.indexOf("<ram:ApplicableHeaderTradeSettlement>"));
  assert.deepEqual(erechnungSummen(F.zweiSaetze.r).steuer, [{ satz: 19, netto: 2999, ust: 569.81 }, { satz: 7, netto: 40, ust: 2.8 }]);
  assert.deepEqual(alle(kopf, "CalculatedAmount"), ["569.81", "2.80"]);
  assert.equal(wert(kopf, "TaxTotalAmount"), "572.61");
});

test("XRechnung: eigene Kennung, Leitweg-ID als Käuferreferenz, Kontakt des Verkäufers", () => {
  const x = xml("xrechnung");
  assert.ok(x.includes(KENNUNG.xrechnung));
  assert.equal(wert(x, "BuyerReference"), "991-01234-44");
  assert.ok(x.includes("<ram:EmailURIUniversalCommunication>") && x.includes("<ram:TelephoneUniversalCommunication>"));
  const ohne = erechnungPruefen({ ...F.xrechnung.r, kunde: { ...BEHOERDE, leitwegId: "" } }, { format: "xrechnung", kunde: { ...BEHOERDE, leitwegId: "" } });
  assert.ok(ohne.fehler.length === 1 && /Leitweg-ID/.test(ohne.fehler[0]));
  assert.ok(leitwegOk("991-01234-44") && leitwegOk("04011000-1234512345-06") && !leitwegOk("abc") && !leitwegOk(""));
});

test("Pflichtfelder werden verständlich gemeldet", () => {
  const r = F.normal.r;
  const f = (aend, opt = F.normal.opt) => erechnungPruefen({ ...r, ...aend }, opt).fehler.join(" | ");
  assert.match(f({ firma: { ...r.firma, iban: "" } }), /IBAN der Firma/);
  assert.match(f({ firma: { ...r.firma, ustid: "", steuernr: "" } }), /USt-IdNr\. oder Steuernummer/);
  assert.match(f({ firma: undefined }), /Firmendaten an der Rechnung/);
  assert.match(f({ kunde: { ...KUNDE, plz: "" } }, { format: "zugferd", kunde: null }), /PLZ und Ort des Kunden/);
  assert.match(f({ positionen: [] }), /mindestens eine Position/);
  assert.match(f({ mwstSatz: 0, mwst: 0, brutto: r.netto }), /Steuersatz über 0 %/);
  assert.match(f({ brutto: r.brutto + 1 }), /stimmige Summen/);
  assert.equal(erechnungPruefen(null).fehler[0], "Keine Rechnung");
});

test("Format je Kunde: eigene Wahl, sonst Standard für Geschäfts- und Privatkunden", () => {
  const regeln = grundlage().regeln;
  assert.equal(erechnungFormat(regeln, KUNDE), regeln.erechnung.geschaeft);
  assert.equal(erechnungFormat(regeln, { ...KUNDE, firma: "" }), regeln.erechnung.privat);
  assert.equal(erechnungFormat(regeln, { ...KUNDE, erechnung: "xrechnung" }), "xrechnung");
  assert.equal(erechnungFormat(regeln, { ...KUNDE, erechnung: "aus" }), "aus");
  assert.equal(erechnungFormat({}, KUNDE), "aus", "ohne Regeln nur PDF");
  assert.equal(erechnungDateiname(F.normal.r, "zugferd"), "RE-2026-0001_e-rechnung.xml");
  assert.equal(erechnungDateiname({ nr: "RE 1/2" }, "xrechnung"), "RE-1-2_xrechnung.xml");
});

test("XML im PDF: angehängt, wieder lesbar, das ursprüngliche PDF bleibt vorn unverändert", () => {
  // kleinstes gültiges PDF (eine leere Seite), wie es jsPDF im Aufbau liefert: Katalog, Seitenbaum, xref, trailer
  const teile = ["%PDF-1.4\n"]; const versatz = [];
  const obj = (t) => { versatz.push(teile.join("").length); teile.push(`${versatz.length} 0 obj\n${t}\nendobj\n`); };
  obj("<< /Type /Catalog /Pages 2 0 R >>"); obj("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"); obj("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>");
  const xref = teile.join("").length;
  teile.push(`xref\n0 4\n0000000000 65535 f \n${versatz.map((v) => String(v).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const pdf = new TextEncoder().encode(teile.join(""));
  const x = xml("normal");
  const mit = pdfMitAnhang(pdf, { name: "factur-x.xml", text: x, beschreibung: "E-Rechnung" }, { titel: "Rechnung RE-2026-0001", ersteller: "Test" });
  assert.deepEqual([...mit.subarray(0, pdf.length)], [...pdf], "nur angehängt (inkrementelle Sicherung)");
  assert.equal(pdfAnhangLesen(mit).text, x, "Umlaute und Sonderzeichen kommen unverändert zurück");
  const t = new TextDecoder("latin1").decode(mit);
  assert.ok(/\/AFRelationship \/Alternative/.test(t) && /\/EmbeddedFiles/.test(t) && /\/Prev \d+/.test(t));
  assert.ok(!/pdfaid:part/.test(t), "gibt sich nicht als PDF/A aus");
  assert.throws(() => pdfMitAnhang(mit, { name: "factur-x.xml", text: x }), /schon eine eingebettete Datei/);
  assert.equal(pdfAnhangLesen(pdf), null);
});
