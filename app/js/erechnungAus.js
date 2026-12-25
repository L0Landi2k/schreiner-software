// E-Rechnung im Ausgang: CII-XML (UN/CEFACT Cross Industry Invoice D16B) aus dem festgeschriebenen Rechnungs-Snapshot.
// Zwei Kennungen: „zugferd“ = Profil EN 16931 von ZUGFeRD/Factur-X (für die Datei factur-x.xml im PDF und als
// eigenständige XML), „xrechnung“ = XRechnung in CII-Syntax (Leitweg-ID, Kontakt, elektronische Adressen Pflicht).
// Reine Funktionen ohne DOM (Tests: app/tests/erechnungAus.test.mjs, Schema-Prüfung: apps/plattform/tests/test_erechnung.py).
//
// Quellen (Stand geprüft am 25.12.2026 per Websuche; Fundstellen):
// - XRechnung 3.0.x ist die geltende Fassung (3.0.1 seit 01.02.2024, 3.0.2 veröffentlicht); XRechnung 4.0 liegt als
//   Vorabversion vom 15.09.2026 vor, 3.0 gilt mindestens bis 31.07.2027:
//   https://xrechnung.formality.de/media/301-xrechnung-2023-09-22_1_.pdf (Spezifikation 3.0.1: Typcodes BT-3
//   326/380/384/389/381/875/876/877, Skonto-Syntax „#SKONTO#TAGE=n#PROZENT=n#“ in BT-20, Leitweg-ID in BT-10),
//   https://www.fiscal-requirements.com/news/5998-germany-xrechnung-40-what-changes-in-the-new-e-invoice-specification
// - ZUGFeRD 2.5.2 / Factur-X 1.09.2 gilt seit 01.09.2026; ZUGFeRD 2.6 / Factur-X 1.10 (veröffentlicht 08.12.2026) ab
//   04.01.2027, weitgehend abwärtskompatibel: https://www.ferd-net.de/en/downloads/publications/details/zugferd-252-english,
//   https://www.fiscal-requirements.com/news/6353-france-and-germany-factur-x-110-and-zugferd-26-introduce-new-e-invoicing-features-from-january-2027
// - Abschlags-/Schlussrechnung (Typcodes, Bezug auf Vorrechnungen BG-3/BT-25): https://kostenlose-erechnung.de/ratgeber/abschlagsrechnung-xrechnung-typcodes/,
//   https://e-rechnung-bund.de/en/faq/can-a-construction-invoice-be-created-in-the-xrechnung-standard/
// - Geschäftsregeln (BR-DE-1 Zahlungsanweisung, BR-DE-15 Leitweg-ID, BR-DE-17 Typcodes, BR-DE-18 Skonto, BR-DE-21
//   Kennung): https://kostenlose-erechnung.de/ratgeber/xrechnung-validierungsfehler-verstehen/
// Die Elementfolge folgt dem Schema „Factur-X 1.09 EN 16931“ (liegt dem Python-Paket factur-x bei; dagegen prüft der
// pytest jede hier erzeugte Datei). Die Regeltexte BR-DE-2 bis BR-DE-9 (Kontakt, PLZ/Ort) und die Pflicht der
// elektronischen Adressen BT-34/BT-49 stammen aus der XRechnung-Spezifikation, deren Regelkapitel bei der Recherche
// nicht abrufbar war: Sie sind hier nach bestem Wissen umgesetzt und NICHT mit dem KoSIT-Validator geprüft.
//
// Abbildung:
// - Rechnung/Schlussrechnung = 380, Abschlagsrechnung = 326 (Teilrechnung), Stornorechnung = 381 (Gutschrift) mit
//   positiven Beträgen und Bezug auf die Ursprungsrechnung (BG-3).
// - Schlussrechnung: Positionen über die ganze Leistung; jede Abschlagsrechnung steht als Abzug auf Belegebene
//   (BG-20, Netto) und als Bezug (BG-3). So stimmen Netto, USt und Brutto mit dem gedruckten Beleg überein.
// - Mehrere Steuersätze: `position.mwstSatz` (fehlt er, gilt `rechnung.mwstSatz`). Die App selbst stellt Rechnungen
//   bisher nur mit einem Satz; 0 % (Kleinunternehmer, § 13b) wird noch nicht unterstützt und gemeldet.

const zahl = (x) => { const n = typeof x === "number" ? x : parseFloat(String(x ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const cent = (x) => { const n = zahl(x); return Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-7); };
const sauber = (v) => (v === undefined || v === null ? "" : String(v).trim());
const b2 = (c) => (c < 0 ? "-" : "") + Math.floor(Math.abs(c) / 100) + "." + String(Math.abs(c) % 100).padStart(2, "0");
const dez = (n, max = 4) => { let t = zahl(n).toFixed(max); t = t.replace(/0+$/, ""); const [g, k = ""] = t.split("."); return g + "." + k.padEnd(2, "0"); };
// eslint-disable-next-line no-control-regex
const esc = (t) => sauber(t).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const d102 = (iso) => sauber(iso).slice(0, 10).replace(/-/g, "");
const tagDeutsch = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join(".") : "");
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const KENNUNG = {
  zugferd: "urn:cen.eu:en16931:2017",
  xrechnung: "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0",
};
export const PROZESS = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";
export const TYPCODE = { Rechnung: "380", Schlussrechnung: "380", Abschlagsrechnung: "326", Stornorechnung: "381" };
export const FORMATE = [["aus", "nur PDF"], ["zugferd", "ZUGFeRD (PDF mit XML)"], ["xrechnung", "XRechnung (XML)"]];
/** Leitweg-ID: Grobadressat (2–12 Ziffern), optional Feinadressat, Prüfziffer (2 Ziffern). */
export const leitwegOk = (t) => /^\d{2,12}(-[A-Za-z0-9]{1,30})?-\d{2}$/.test(sauber(t));

/**
 * Welches Format ein Kunde bekommt: eigene Einstellung am Kunden (`erechnung`: aus/zugferd/xrechnung), sonst der
 * Standard aus den Regeln (Geschäftskunde = mit Firmenname, sonst privat).
 */
export function erechnungFormat(regeln, kunde) {
  const eigen = sauber(kunde?.erechnung);
  if (["aus", "zugferd", "xrechnung"].includes(eigen)) return eigen;
  const e = regeln?.erechnung || {};
  const f = sauber(kunde?.firma) ? e.geschaeft : e.privat;
  return ["zugferd", "xrechnung"].includes(f) ? f : "aus";
}

/** Käufer: Anschrift und Name aus der Rechnung (festgeschrieben); Leitweg-ID, Referenz, E-Mail auch vom heutigen Kunden. */
function kaeufer(r, aktuell) {
  const k = r.kunde || {}, a = aktuell || {};
  return { ...k, leitwegId: sauber(k.leitwegId) || sauber(a.leitwegId), referenz: sauber(k.referenz) || sauber(a.referenz), email: sauber(k.email) || sauber(a.email), ustid: sauber(k.ustid) || sauber(a.ustid), land: sauber(k.land) || sauber(a.land) || "DE" };
}
const land = (t) => (/^[A-Za-z]{2}$/.test(sauber(t)) ? sauber(t).toUpperCase() : "DE");

/** Positionen, Steuergruppen und Summen in Cent (Storno mit umgekehrtem Vorzeichen = positive Gutschrift). */
function rechnen(r) {
  const vz = r.art === "Stornorechnung" ? -1 : 1;
  const stdSatz = zahl(r.mwstSatz);
  const zeilen = (r.positionen || []).map((p, i) => {
    const gesamtC = cent(p.gesamt) * vz, satz = p.mwstSatz === undefined || p.mwstSatz === null || p.mwstSatz === "" ? stdSatz : zahl(p.mwstSatz);
    let menge = Math.abs(zahl(p.menge)) || 1, preis = Math.abs(zahl(p.einzel));
    // Preis darf nicht negativ sein (BR-27): das Vorzeichen trägt die Menge. Passt Menge × Preis nicht zum Betrag, gilt der Betrag.
    if (Math.abs(Math.round(menge * preis * 100) - Math.abs(gesamtC)) > 1) preis = Math.abs(gesamtC) / 100 / menge;
    if (gesamtC < 0) menge = -menge;
    return { nr: String(i + 1), titel: sauber(p.titel) || "Position " + (i + 1), text: sauber(p.beschreibung), menge, preis, gesamtC, satz, einheit: /^std/i.test(sauber(p.einheit)) ? "HUR" : "C62" }; // Stunden (Rechnung nach Aufwand) als HUR, sonst Stück
  });
  const abzuege = (r.abzuege || []).map((a) => ({ nr: sauber(a.nr), datum: sauber(a.datum), c: cent(a.netto) * vz, satz: stdSatz }));
  const gruppen = new Map();
  for (const z of zeilen) gruppen.set(z.satz, (gruppen.get(z.satz) || 0) + z.gesamtC);
  for (const a of abzuege) gruppen.set(a.satz, (gruppen.get(a.satz) || 0) - a.c);
  const saetze = [...gruppen.keys()].sort((a, b) => b - a);
  const linienC = zeilen.reduce((s, z) => s + z.gesamtC, 0), abzugC = abzuege.reduce((s, a) => s + a.c, 0);
  const steuer = saetze.map((satz) => ({ satz, basisC: gruppen.get(satz), ustC: Math.sign(gruppen.get(satz)) * Math.round(Math.abs(gruppen.get(satz)) * satz / 100 + 1e-7) }));
  // Ein Steuersatz: die Steuer steht auf dem Beleg und gilt (auf den Cent gleich gerechnet, siehe rechnungBauen)
  if (steuer.length === 1) steuer[0].ustC = cent(r.mwst) * vz;
  const basisC = linienC - abzugC, ustC = steuer.reduce((s, t) => s + t.ustC, 0);
  return { vz, zeilen, abzuege, steuer, linienC, abzugC, basisC, ustC, bruttoC: basisC + ustC };
}

/**
 * Pflichtangaben prüfen, bevor eine E-Rechnung entsteht. opt: { format: "zugferd" | "xrechnung", kunde (aktueller
 * Kundendatensatz), ursprung (Ursprungsrechnung eines Stornos) }. Liefert { fehler: [Text], hinweise: [Text] }.
 */
export function erechnungPruefen(r, opt = {}) {
  const fehler = [], hinweise = [], format = opt.format === "xrechnung" ? "xrechnung" : "zugferd";
  if (!r) return { fehler: ["Keine Rechnung"], hinweise };
  const f = r.firma || {}, k = kaeufer(r, opt.kunde);
  if (!sauber(r.nr)) fehler.push("Rechnungsnummer");
  if (!ISO.test(sauber(r.datum))) fehler.push("Rechnungsdatum");
  if (!r.firma) fehler.push("Firmendaten an der Rechnung (Rechnung von vor dem Festschreiben: bitte neu stellen oder nur als PDF senden)");
  else {
    if (!sauber(f.name)) fehler.push("Firmenname");
    if (!sauber(f.strasse)) fehler.push("Straße der Firma");
    if (!sauber(f.plz) || !sauber(f.ort)) fehler.push("PLZ und Ort der Firma");
    if (!sauber(f.ustid) && !sauber(f.steuernr)) fehler.push("USt-IdNr. oder Steuernummer der Firma");
    if (r.art !== "Stornorechnung" && !sauber(f.iban)) fehler.push("IBAN der Firma");
  }
  if (!r.kunde || !(sauber(k.firma) || sauber(k.name))) fehler.push("Name des Kunden");
  if (!sauber(k.plz) || !sauber(k.ort)) fehler.push("PLZ und Ort des Kunden");
  if (!(r.positionen || []).length) fehler.push("mindestens eine Position");
  const e = rechnen(r);
  if ([...e.steuer].some((t) => !(t.satz > 0))) fehler.push("Steuersatz über 0 % (Rechnungen ohne Umsatzsteuer, z. B. Kleinunternehmer oder § 13b, gehen noch nicht als E-Rechnung)");
  if (Math.abs(e.basisC - cent(r.restNetto ?? r.netto) * e.vz) > 0) fehler.push(`stimmige Summen (Positionen abzüglich Abschläge ergeben ${b2(e.basisC)} €, auf der Rechnung steht netto ${b2(cent(r.restNetto ?? r.netto) * e.vz)} €)`);
  else if (Math.abs(e.bruttoC - cent(r.brutto) * e.vz) > 0) fehler.push(`stimmige Summen (gerechnet brutto ${b2(e.bruttoC)} €, auf der Rechnung ${b2(cent(r.brutto) * e.vz)} €)`);
  if (format === "xrechnung") {
    if (!sauber(k.leitwegId)) fehler.push("Leitweg-ID des Kunden (Kunde öffnen, Feld „Leitweg-ID“; nennt die Behörde im Auftrag)");
    else if (!leitwegOk(k.leitwegId)) hinweise.push(`Die Leitweg-ID „${k.leitwegId}“ hat nicht die übliche Form (z. B. 991-01234-44).`);
    if (r.firma && !sauber(f.email)) fehler.push("E-Mail-Adresse der Firma");
    if (r.firma && sauber(f.telefon).replace(/\D/g, "").length < 3) fehler.push("Telefonnummer der Firma");
  } else if (sauber(k.leitwegId) && !leitwegOk(k.leitwegId)) hinweise.push(`Die Leitweg-ID „${k.leitwegId}“ hat nicht die übliche Form.`);
  if (r.art === "Stornorechnung" && !sauber(r.stornoVon)) fehler.push("Nummer der stornierten Rechnung");
  if (r.art === "Stornorechnung" && !opt.ursprung?.datum) hinweise.push("Die stornierte Rechnung wurde nicht gefunden; ihr Datum fehlt im Bezug.");
  return { fehler, hinweise };
}

const el = (name, inhalt, attr = "") => (inhalt === "" || inhalt === null || inhalt === undefined ? "" : `<${name}${attr}>${inhalt}</${name}>`);
const txt = (name, wert, attr = "") => (sauber(wert) ? `<${name}${attr}>${esc(wert)}</${name}>` : "");
const datum = (name, iso) => (ISO.test(sauber(iso).slice(0, 10)) ? `<${name}><udt:DateTimeString format="102">${d102(iso)}</udt:DateTimeString></${name}>` : "");
const notiz = (text, code = "") => (sauber(text) ? `<ram:IncludedNote><ram:Content>${esc(text)}</ram:Content>${code ? `<ram:SubjectCode>${code}</ram:SubjectCode>` : ""}</ram:IncludedNote>` : "");
const anschrift = (x) => `<ram:PostalTradeAddress>${txt("ram:PostcodeCode", x.plz)}${txt("ram:LineOne", x.strasse)}${txt("ram:CityName", x.ort)}<ram:CountryID>${land(x.land)}</ram:CountryID></ram:PostalTradeAddress>`;
const steuerZeile = (satz) => `<ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${dez(satz, 2)}</ram:RateApplicablePercent>`;

/**
 * CII-XML einer Rechnung. opt: { format: "zugferd" | "xrechnung", kunde (aktueller Kundendatensatz für Leitweg-ID
 * und E-Mail), ursprung (stornierte Rechnung: { nr, datum }), kontakt (Name der Ansprechperson) }.
 * Vorher `erechnungPruefen` aufrufen: Diese Funktion schreibt, was da ist, und prüft nicht.
 */
export function ciiXml(r, opt = {}) {
  const format = opt.format === "xrechnung" ? "xrechnung" : "zugferd";
  const f = r.firma || {}, k = kaeufer(r, opt.kunde), e = rechnen(r);
  const storno = r.art === "Stornorechnung", abschlag = r.art === "Abschlagsrechnung";
  const kontaktName = sauber(opt.kontakt) || sauber(f.inhaber).replace(/^[^:]*:\s*/, "") || sauber(f.name);
  const kaeuferName = sauber(k.firma) || [sauber(k.anrede), sauber(k.name)].filter(Boolean).join(" ");
  const kaeuferRef = format === "xrechnung" ? sauber(k.leitwegId) : sauber(k.leitwegId) || sauber(k.referenz);
  const kaeuferAdresse = sauber(k.email) ? txt("ram:URIID", k.email, ' schemeID="EM"') : format === "xrechnung" && sauber(k.leitwegId) ? txt("ram:URIID", k.leitwegId, ' schemeID="0204"') : "";

  const notizen = [notiz(r.betreff), abschlag && !sauber(r.leistungsdatum) ? notiz("Abschlag auf noch zu erbringende Leistung.") : "", storno ? notiz(`Storno der Rechnung ${sauber(r.stornoVon)}`) : "",
    notiz([sauber(f.name), sauber(f.inhaber), sauber(f.register), sauber(f.kammer)].filter(Boolean).join(" · "), "REG")].join("");

  const zeilen = e.zeilen.map((z) => `<ram:IncludedSupplyChainTradeLineItem>
<ram:AssociatedDocumentLineDocument><ram:LineID>${z.nr}</ram:LineID></ram:AssociatedDocumentLineDocument>
<ram:SpecifiedTradeProduct>${txt("ram:Name", z.titel.slice(0, 300))}${txt("ram:Description", z.text)}</ram:SpecifiedTradeProduct>
<ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${dez(z.preis)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${z.einheit}">${dez(z.menge)}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
<ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax>${steuerZeile(z.satz)}</ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${b2(z.gesamtC)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
</ram:IncludedSupplyChainTradeLineItem>`).join("\n");

  const verkaeufer = `<ram:SellerTradeParty>${txt("ram:Name", f.name)}
<ram:DefinedTradeContact>${txt("ram:PersonName", kontaktName)}${sauber(f.telefon) ? `<ram:TelephoneUniversalCommunication>${txt("ram:CompleteNumber", f.telefon)}</ram:TelephoneUniversalCommunication>` : ""}${sauber(f.email) ? `<ram:EmailURIUniversalCommunication>${txt("ram:URIID", f.email)}</ram:EmailURIUniversalCommunication>` : ""}</ram:DefinedTradeContact>
${anschrift(f)}${sauber(f.email) ? `<ram:URIUniversalCommunication>${txt("ram:URIID", f.email, ' schemeID="EM"')}</ram:URIUniversalCommunication>` : ""}${sauber(f.ustid) ? `<ram:SpecifiedTaxRegistration>${txt("ram:ID", sauber(f.ustid).replace(/\s/g, ""), ' schemeID="VA"')}</ram:SpecifiedTaxRegistration>` : ""}${sauber(f.steuernr) ? `<ram:SpecifiedTaxRegistration>${txt("ram:ID", f.steuernr, ' schemeID="FC"')}</ram:SpecifiedTaxRegistration>` : ""}</ram:SellerTradeParty>`;
  const kunde = `<ram:BuyerTradeParty>${txt("ram:ID", k.nr)}${txt("ram:Name", kaeuferName)}${sauber(k.firma) && sauber(k.name) ? `<ram:DefinedTradeContact>${txt("ram:PersonName", k.name)}</ram:DefinedTradeContact>` : ""}
${anschrift(k)}${kaeuferAdresse ? `<ram:URIUniversalCommunication>${kaeuferAdresse}</ram:URIUniversalCommunication>` : ""}${sauber(k.ustid) ? `<ram:SpecifiedTaxRegistration>${txt("ram:ID", sauber(k.ustid).replace(/\s/g, ""), ' schemeID="VA"')}</ram:SpecifiedTaxRegistration>` : ""}</ram:BuyerTradeParty>`;

  const zahlung = sauber(f.iban)
    ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount>${txt("ram:IBANID", sauber(f.iban).replace(/\s/g, "").toUpperCase())}${txt("ram:AccountName", f.name)}</ram:PayeePartyCreditorFinancialAccount>${sauber(f.bic) ? `<ram:PayeeSpecifiedCreditorFinancialInstitution>${txt("ram:BICID", sauber(f.bic).replace(/\s/g, ""))}</ram:PayeeSpecifiedCreditorFinancialInstitution>` : ""}</ram:SpecifiedTradeSettlementPaymentMeans>`
    : "<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>1</ram:TypeCode></ram:SpecifiedTradeSettlementPaymentMeans>";
  const steuern = e.steuer.map((t) => `<ram:ApplicableTradeTax><ram:CalculatedAmount>${b2(t.ustC)}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>${b2(t.basisC)}</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${dez(t.satz, 2)}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`).join("");
  const zeitraum = ISO.test(sauber(r.leistungVon)) && ISO.test(sauber(r.leistungBis)) ? `<ram:BillingSpecifiedPeriod>${datum("ram:StartDateTime", r.leistungVon)}${datum("ram:EndDateTime", r.leistungBis)}</ram:BillingSpecifiedPeriod>` : "";
  const abzuege = e.abzuege.map((a) => `<ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>${b2(a.c)}</ram:ActualAmount>${txt("ram:Reason", `Abschlagsrechnung ${a.nr}${a.datum ? " vom " + tagDeutsch(a.datum) : ""}`)}<ram:CategoryTradeTax>${steuerZeile(a.satz)}</ram:CategoryTradeTax></ram:SpecifiedTradeAllowanceCharge>`).join("");
  let bedingung;
  if (storno) bedingung = "Der Betrag wird erstattet bzw. verrechnet.";
  else {
    const sk = zahl(r.skonto?.prozent) > 0 ? `#SKONTO#TAGE=${Math.round(zahl(r.skonto.tage))}#PROZENT=${zahl(r.skonto.prozent).toFixed(2)}#\n` : "";
    bedingung = (format === "xrechnung" ? sk : "") + (r.faelligAm ? `Zahlbar bis ${tagDeutsch(r.faelligAm)}${sk ? "" : " ohne Abzug"}.` : "Zahlbar sofort ohne Abzug.") + (sk && format !== "xrechnung" ? ` Bei Zahlung innerhalb von ${Math.round(zahl(r.skonto.tage))} Tagen ${String(zahl(r.skonto.prozent)).replace(".", ",")} % Skonto.` : "");
  }
  const bedingungen = `<ram:SpecifiedTradePaymentTerms><ram:Description>${esc(bedingung)}</ram:Description>${storno ? "" : datum("ram:DueDateDateTime", r.faelligAm)}</ram:SpecifiedTradePaymentTerms>`;
  const bezug = (nr, tag) => (sauber(nr) ? `<ram:InvoiceReferencedDocument>${txt("ram:IssuerAssignedID", nr)}${ISO.test(sauber(tag)) ? `<ram:FormattedIssueDateTime><qdt:DateTimeString format="102">${d102(tag)}</qdt:DateTimeString></ram:FormattedIssueDateTime>` : ""}</ram:InvoiceReferencedDocument>` : "");
  const bezuege = storno ? bezug(r.stornoVon, opt.ursprung?.datum) : e.abzuege.map((a) => bezug(a.nr, a.datum)).join("");
  const lieferung = !abschlag && ISO.test(sauber(r.leistungsdatum)) && !zeitraum ? `<ram:ActualDeliverySupplyChainEvent>${datum("ram:OccurrenceDateTime", r.leistungsdatum)}</ram:ActualDeliverySupplyChainEvent>` : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100">
<rsm:ExchangedDocumentContext>${format === "xrechnung" ? `<ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>${PROZESS}</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>` : ""}<ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${KENNUNG[format]}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
<rsm:ExchangedDocument>${txt("ram:ID", r.nr)}<ram:TypeCode>${TYPCODE[r.art] || "380"}</ram:TypeCode>${datum("ram:IssueDateTime", r.datum)}${notizen}</rsm:ExchangedDocument>
<rsm:SupplyChainTradeTransaction>
${zeilen}
<ram:ApplicableHeaderTradeAgreement>${txt("ram:BuyerReference", kaeuferRef)}
${verkaeufer}
${kunde}${sauber(r.projektNr) ? `<ram:SpecifiedProcuringProject>${txt("ram:ID", r.projektNr)}${txt("ram:Name", sauber(r.betreff) || r.projektNr)}</ram:SpecifiedProcuringProject>` : ""}</ram:ApplicableHeaderTradeAgreement>
<ram:ApplicableHeaderTradeDelivery>${lieferung}</ram:ApplicableHeaderTradeDelivery>
<ram:ApplicableHeaderTradeSettlement>${txt("ram:PaymentReference", r.nr)}<ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
${zahlung}${steuern}${zeitraum}${abzuege}${bedingungen}
<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${b2(e.linienC)}</ram:LineTotalAmount><ram:ChargeTotalAmount>0.00</ram:ChargeTotalAmount><ram:AllowanceTotalAmount>${b2(e.abzugC)}</ram:AllowanceTotalAmount><ram:TaxBasisTotalAmount>${b2(e.basisC)}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">${b2(e.ustC)}</ram:TaxTotalAmount><ram:GrandTotalAmount>${b2(e.bruttoC)}</ram:GrandTotalAmount><ram:TotalPrepaidAmount>0.00</ram:TotalPrepaidAmount><ram:DuePayableAmount>${b2(e.bruttoC)}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>${bezuege}</ram:ApplicableHeaderTradeSettlement>
</rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
}

/** Dateiname der XML zu einer Rechnung (nur ASCII). */
export function erechnungDateiname(r, format = "zugferd") {
  const nr = sauber(r?.nr).replace(/[^A-Za-z0-9_-]+/g, "-") || "Rechnung";
  return `${nr}_${format === "xrechnung" ? "xrechnung" : "e-rechnung"}.xml`;
}
/** Summen, wie sie in der XML stehen (für Tests und die Anzeige): netto, ust, brutto, Steuergruppen. */
export function erechnungSummen(r) {
  const e = rechnen(r);
  return { netto: e.basisC / 100, ust: e.ustC / 100, brutto: e.bruttoC / 100, positionen: e.linienC / 100, abzuege: e.abzugC / 100, steuer: e.steuer.map((t) => ({ satz: t.satz, netto: t.basisC / 100, ust: t.ustC / 100 })) };
}
