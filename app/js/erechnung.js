// E-Rechnungen lesen: XRechnung/ZUGFeRD/Factur-X als CII (CrossIndustryInvoice) und UBL (Invoice/CreditNote).
// Reine Funktionen ohne DOMParser (läuft in Node). Kleiner, toleranter XML-Leser: Namensraum-Präfixe werden abgelegt,
// gesucht wird über lokale Namen.

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const ent = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (x, e) => (e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? x));
const lokal = (n) => n.slice(n.indexOf(":") + 1);

/** XML → Baum { name (lokal), qname, attr{}, kinder[], text }. Wirft bei völlig unlesbarem Inhalt. */
export function xmlLesen(xml) {
  const s = String(xml).replace(/^﻿/, "");
  const wurzel = { name: "#wurzel", qname: "", attr: {}, kinder: [], text: "" };
  const stapel = [wurzel];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>|<\/\s*([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(s))) {
    const oben = stapel[stapel.length - 1];
    if (m[1] !== undefined) oben.text += m[1];
    else if (m[2]) {
      // schließen: bis zum passenden Element (tolerant bei Fehlern)
      const n = lokal(m[2]);
      for (let i = stapel.length - 1; i > 0; i--) if (stapel[i].name === n) { stapel.length = i; break; }
    } else if (m[3]) {
      const attr = {};
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attr[lokal(a[1])] = ent(a[2] ?? a[3]);
      const k = { name: lokal(m[3]), qname: m[3], attr, kinder: [], text: "" };
      oben.kinder.push(k);
      if (!m[5]) stapel.push(k);
    } else if (m[6] !== undefined) oben.text += ent(m[6]);
  }
  const wurzelElement = wurzel.kinder[0];
  if (!wurzelElement) throw new Error("Kein XML");
  return wurzelElement;
}
/** Pfad aus lokalen Namen, „/“-getrennt; liefert alle Treffer. „*“ = beliebiges Element. */
export function alle(knoten, pfad) {
  if (!knoten) return [];
  let menge = [knoten];
  for (const teil of pfad.split("/").filter(Boolean)) menge = menge.flatMap((k) => k.kinder.filter((x) => teil === "*" || x.name === teil));
  return menge;
}
export const eins = (k, pfad) => alle(k, pfad)[0] || null;
const txt = (k, pfad) => { const x = pfad ? eins(k, pfad) : k; return x ? x.text.trim() : ""; };
/** Tiefensuche nach lokalem Namen. */
function finde(k, name) { if (!k) return null; for (const x of k.kinder) { if (x.name === name) return x; const t = finde(x, name); if (t) return t; } return null; }
const num = (s) => { const t = String(s ?? "").trim(); if (!t) return null; const n = Number(t.replace(/\s/g, "")); return Number.isFinite(n) ? n : null; };
/** CII-Datum (Format 102 = JJJJMMTT) bzw. ISO → JJJJ-MM-TT */
function datum(s) {
  const t = String(s || "").trim();
  let m = t.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}
const ARTEN = { 381: "Gutschrift", 261: "Gutschrift", 262: "Gutschrift", 396: "Gutschrift", 532: "Gutschrift", 326: "Abschlagsrechnung", 875: "Abschlagsrechnung", 876: "Abschlagsrechnung", 386: "Abschlagsrechnung" };
const LASTSCHRIFT = new Set(["49", "59"]);

/** Kurzprüfung: sieht der Text wie eine E-Rechnung aus? */
export const istErechnung = (text) => /<(?:[\w-]+:)?(CrossIndustryInvoice|Invoice|CreditNote)[\s>]/.test(String(text).slice(0, 4000)) && /(CrossIndustryInvoice|urn:oasis:names:specification:ubl:schema:xsd:(Invoice|CreditNote))/.test(String(text).slice(0, 4000));

function skontoAusText(t, datumRe) {
  // XRechnung: #SKONTO#TAGE=14#PROZENT=2.00#BASISBETRAG=...#
  const m = String(t || "").match(/#SKONTO#TAGE=(\d+)#PROZENT=([\d.]+)#/i);
  if (!m) return null;
  return { prozent: Number(m[2]), tage: Number(m[1]), bis: datumRe ? plusTage(datumRe, Number(m[1])) : "" };
}
export function plusTage(iso, n) { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

function cii(w, fehler) {
  const doc = eins(w, "ExchangedDocument"), tx = eins(w, "SupplyChainTradeTransaction");
  const ag = eins(tx, "ApplicableHeaderTradeAgreement"), del = eins(tx, "ApplicableHeaderTradeDelivery"), st = eins(tx, "ApplicableHeaderTradeSettlement");
  const guideline = txt(w, "ExchangedDocumentContext/GuidelineSpecifiedDocumentContextParameter/ID");
  const typcode = txt(doc, "TypeCode");
  const r = {
    format: /xrechnung/i.test(guideline) ? "xrechnung-cii" : "zugferd", profil: guideline, typcode,
    art: ARTEN[typcode] || "Rechnung", nummer: txt(doc, "ID"), datum: datum(txt(doc, "IssueDateTime/DateTimeString")),
    waehrung: txt(st, "InvoiceCurrencyCode") || "EUR",
  };
  const seller = eins(ag, "SellerTradeParty");
  r.verkaeufer = txt(seller, "Name");
  r.ustId = alle(seller, "SpecifiedTaxRegistration").map((x) => eins(x, "ID")).filter((x) => x && (!x.attr.schemeID || x.attr.schemeID === "VA")).map((x) => x.text.trim().replace(/\s/g, ""))[0] || "";
  r.verkaeuferEmail = txt(seller, "URIUniversalCommunication/URIID") || txt(seller, "DefinedTradeContact/EmailURIUniversalCommunication/URIID");
  r.kaeufer = txt(ag, "BuyerTradeParty/Name");
  r.kundennr = txt(ag, "BuyerTradeParty/ID");
  r.bestellNr = txt(ag, "BuyerOrderReferencedDocument/IssuerAssignedID") || txt(ag, "BuyerReference");
  r.lieferdatum = datum(txt(del, "ActualDeliverySupplyChainEvent/OccurrenceDateTime/DateTimeString"));
  const per = eins(st, "BillingSpecifiedPeriod");
  r.leistungVon = datum(txt(per, "StartDateTime/DateTimeString"));
  r.leistungBis = datum(txt(per, "EndDateTime/DateTimeString"));
  const mittel = alle(st, "SpecifiedTradeSettlementPaymentMeans");
  r.ibanAlle = mittel.map((m) => txt(m, "PayeePartyCreditorFinancialAccount/IBANID").replace(/\s/g, "").toUpperCase()).filter(Boolean);
  r.iban = r.ibanAlle[0] || "";
  r.lastschrift = mittel.some((m) => LASTSCHRIFT.has(txt(m, "TypeCode"))) || !!txt(st, "SpecifiedTradePaymentTerms/DirectDebitMandateID");
  r.steuer = alle(st, "ApplicableTradeTax").map((t) => ({ satz: num(txt(t, "RateApplicablePercent")) ?? 0, netto: num(txt(t, "BasisAmount")) ?? 0, ust: num(txt(t, "CalculatedAmount")) ?? 0, kategorie: txt(t, "CategoryCode") }));
  const sum = eins(st, "SpecifiedTradeSettlementHeaderMonetarySummation");
  const betrag = (name) => { const xs = alle(sum, name); const x = xs.find((k) => !k.attr.currencyID || k.attr.currencyID === r.waehrung) || xs[0]; return x ? num(x.text) : null; };
  r.netto = betrag("TaxBasisTotalAmount");
  r.ust = betrag("TaxTotalAmount");
  r.brutto = betrag("GrandTotalAmount");
  r.zahlbetrag = betrag("DuePayableAmount");
  r.vorausbezahlt = betrag("TotalPrepaidAmount");
  const terms = alle(st, "SpecifiedTradePaymentTerms");
  r.faelligAm = terms.map((t) => datum(txt(t, "DueDateDateTime/DateTimeString"))).find(Boolean) || "";
  r.zahlungText = terms.map((t) => txt(t, "Description")).filter(Boolean).join("\n");
  let sk = skontoAusText(r.zahlungText, r.datum);
  const disc = terms.map((t) => eins(t, "ApplicableTradePaymentDiscountTerms")).find(Boolean);
  if (!sk && disc) {
    const tage = num(txt(disc, "BasisPeriodMeasure")), prozent = num(txt(disc, "CalculationPercent"));
    const bis = datum(txt(disc, "BasisDateTime/DateTimeString"));
    if (prozent) sk = { prozent, tage: tage ?? null, bis: tage != null && r.datum ? plusTage(r.datum, tage) : bis };
  }
  r.skonto = sk ? { prozent: sk.prozent, bis: sk.bis } : null;
  if (!r.nummer) fehler.push("Rechnungsnummer fehlt in der E-Rechnung");
  return r;
}

function ubl(w, fehler) {
  const credit = w.name === "CreditNote";
  const typcode = txt(w, credit ? "CreditNoteTypeCode" : "InvoiceTypeCode");
  const r = {
    format: "xrechnung-ubl", profil: txt(w, "CustomizationID"), typcode,
    art: credit ? "Gutschrift" : ARTEN[typcode] || "Rechnung", nummer: txt(w, "ID"), datum: datum(txt(w, "IssueDate")),
    waehrung: txt(w, "DocumentCurrencyCode") || "EUR",
  };
  const party = eins(w, "AccountingSupplierParty/Party");
  r.verkaeufer = txt(party, "PartyLegalEntity/RegistrationName") || txt(party, "PartyName/Name");
  r.ustId = alle(party, "PartyTaxScheme").filter((x) => !txt(x, "TaxScheme/ID") || txt(x, "TaxScheme/ID") === "VAT").map((x) => txt(x, "CompanyID").replace(/\s/g, ""))[0] || "";
  r.verkaeuferEmail = txt(party, "EndpointID") || txt(party, "Contact/ElectronicMail");
  r.kaeufer = txt(w, "AccountingCustomerParty/Party/PartyLegalEntity/RegistrationName") || txt(w, "AccountingCustomerParty/Party/PartyName/Name");
  r.kundennr = txt(w, "AccountingCustomerParty/Party/PartyIdentification/ID");
  r.bestellNr = txt(w, "OrderReference/ID") || txt(w, "BuyerReference");
  r.lieferdatum = datum(txt(w, "Delivery/ActualDeliveryDate"));
  r.leistungVon = datum(txt(w, "InvoicePeriod/StartDate"));
  r.leistungBis = datum(txt(w, "InvoicePeriod/EndDate"));
  const mittel = alle(w, "PaymentMeans");
  r.ibanAlle = mittel.map((m) => txt(m, "PayeeFinancialAccount/ID").replace(/\s/g, "").toUpperCase()).filter(Boolean);
  r.iban = r.ibanAlle[0] || "";
  r.lastschrift = mittel.some((m) => LASTSCHRIFT.has(txt(m, "PaymentMeansCode")) || !!eins(m, "PaymentMandate"));
  const tt = alle(w, "TaxTotal").find((t) => !eins(t, "TaxAmount")?.attr.currencyID || eins(t, "TaxAmount").attr.currencyID === r.waehrung) || eins(w, "TaxTotal");
  r.steuer = alle(tt, "TaxSubtotal").map((t) => ({ satz: num(txt(t, "TaxCategory/Percent")) ?? 0, netto: num(txt(t, "TaxableAmount")) ?? 0, ust: num(txt(t, "TaxAmount")) ?? 0, kategorie: txt(t, "TaxCategory/ID") }));
  const sum = eins(w, "LegalMonetaryTotal");
  r.netto = num(txt(sum, "TaxExclusiveAmount"));
  r.ust = num(txt(tt, "TaxAmount"));
  r.brutto = num(txt(sum, "TaxInclusiveAmount"));
  r.zahlbetrag = num(txt(sum, "PayableAmount"));
  r.vorausbezahlt = num(txt(sum, "PrepaidAmount"));
  r.faelligAm = datum(txt(w, "DueDate")) || mittel.map((m) => datum(txt(m, "PaymentDueDate"))).find(Boolean) || "";
  r.zahlungText = alle(w, "PaymentTerms").map((t) => txt(t, "Note")).filter(Boolean).join("\n");
  const sk = skontoAusText(r.zahlungText, r.datum);
  r.skonto = sk ? { prozent: sk.prozent, bis: sk.bis } : null;
  if (!r.nummer) fehler.push("Rechnungsnummer fehlt in der E-Rechnung");
  return r;
}

/**
 * E-Rechnung lesen. Ergebnis: Rechnungsfelder wie `rechnungLesen` (art, nummer, datum, netto, ust, brutto, steuer[],
 * faelligAm, skonto, iban, ustId, kundennr, bestellNr, lastschrift) plus format, verkaeufer, leistungVon/-Bis,
 * lieferdatum, fehler[]. `null`, wenn es keine E-Rechnung ist.
 */
export function erechnungLesen(xml) {
  let w;
  try { w = xmlLesen(xml); } catch { return null; }
  const fehler = [];
  let r;
  if (w.name === "CrossIndustryInvoice") r = cii(w, fehler);
  else if (w.name === "Invoice" || w.name === "CreditNote") r = ubl(w, fehler);
  else {
    // eingebettet (z. B. in einer Hülle): erste Rechnung im Baum suchen
    const x = finde(w, "CrossIndustryInvoice") || finde(w, "Invoice") || finde(w, "CreditNote");
    if (!x) return null;
    r = x.name === "CrossIndustryInvoice" ? cii(x, fehler) : ubl(x, fehler);
  }
  for (const k of ["netto", "ust", "brutto", "zahlbetrag", "vorausbezahlt"]) if (typeof r[k] === "number") r[k] = r2(r[k]);
  if (r.ust == null && r.steuer.length) r.ust = r2(r.steuer.reduce((a, t) => a + t.ust, 0));
  if (r.waehrung && r.waehrung !== "EUR") fehler.push(`Währung ${r.waehrung}`);
  r.fehler = fehler;
  r.zahlung = r.art === "Gutschrift" ? "keine" : r.lastschrift ? "keine" : "offen";
  return r;
}
