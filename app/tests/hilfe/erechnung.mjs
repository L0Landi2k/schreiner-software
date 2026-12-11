// Test-Hilfe: kleine, realistische E-Rechnungen (CII und UBL) erzeugen.
const ln = (b) => b.toFixed(2);

/** XRechnung/ZUGFeRD als CII. f: { nummer, datum (JJJJMMTT), typ, verkaeufer, ustId, iban, von, bis, lieferdatum, faellig, steuer[{satz,netto,ust}], skonto, lastschrift, guideline } */
export function ciiXml(f = {}) {
  const steuer = f.steuer || [{ satz: 19, netto: 1000, ust: 190 }];
  const netto = steuer.reduce((a, s) => a + s.netto, 0), ust = steuer.reduce((a, s) => a + s.ust, 0);
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${f.guideline ?? "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0"}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>${f.nummer ?? "R-2026-0815"}</ram:ID><ram:TypeCode>${f.typ ?? 380}</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">${f.datum ?? "20261203"}</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>1</ram:LineID></ram:AssociatedDocumentLineDocument></ram:IncludedSupplyChainTradeLineItem>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:BuyerReference>04011000-12345-34</ram:BuyerReference>
      <ram:SellerTradeParty><ram:Name>${f.verkaeufer ?? "Seefelder GmbH &amp; Co. KG"}</ram:Name><ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">143/123/45678</ram:ID></ram:SpecifiedTaxRegistration><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${f.ustId ?? "DE811234567"}</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:ID>K-77</ram:ID><ram:Name>Schreinerei Anton Rauscher GmbH</ram:Name></ram:BuyerTradeParty>
      <ram:BuyerOrderReferencedDocument><ram:IssuerAssignedID>BE-2026-0042</ram:IssuerAssignedID></ram:BuyerOrderReferencedDocument>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>${f.lieferdatum ? `<ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">${f.lieferdatum}</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>` : ""}</ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${f.waehrung ?? "EUR"}</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>${f.lastschrift ? 59 : 58}</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${f.iban ?? "DE02120300000000202051"}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount></ram:SpecifiedTradeSettlementPaymentMeans>
${steuer.map((s) => `      <ram:ApplicableTradeTax><ram:CalculatedAmount>${ln(s.ust)}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>${ln(s.netto)}</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${s.satz}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`).join("\n")}
      ${f.von ? `<ram:BillingSpecifiedPeriod><ram:StartDateTime><udt:DateTimeString format="102">${f.von}</udt:DateTimeString></ram:StartDateTime><ram:EndDateTime><udt:DateTimeString format="102">${f.bis}</udt:DateTimeString></ram:EndDateTime></ram:BillingSpecifiedPeriod>` : ""}
      <ram:SpecifiedTradePaymentTerms><ram:Description>${f.skonto ?? "Zahlbar innerhalb 30 Tagen netto"}</ram:Description>${f.faellig ? `<ram:DueDateDateTime><udt:DateTimeString format="102">${f.faellig}</udt:DateTimeString></ram:DueDateDateTime>` : ""}</ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${ln(netto)}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${ln(netto)}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="${f.waehrung ?? "EUR"}">${ln(ust)}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${ln(netto + ust)}</ram:GrandTotalAmount><ram:DuePayableAmount>${ln(netto + ust)}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;
}

/** XRechnung als UBL (Invoice oder CreditNote). */
export function ublXml(f = {}) {
  const credit = !!f.gutschrift, wurzel = credit ? "CreditNote" : "Invoice";
  const steuer = f.steuer || [{ satz: 19, netto: 200, ust: 38 }];
  const netto = steuer.reduce((a, s) => a + s.netto, 0), ust = steuer.reduce((a, s) => a + s.ust, 0);
  return `<?xml version="1.0" encoding="UTF-8"?>
<ubl:${wurzel} xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:${wurzel}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>
  <cbc:ID>${f.nummer ?? "UBL-4711"}</cbc:ID>
  <cbc:IssueDate>${f.datum ?? "2026-12-04"}</cbc:IssueDate>
  ${credit ? "<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>" : `<cbc:DueDate>${f.faellig ?? "2026-12-18"}</cbc:DueDate><cbc:InvoiceTypeCode>${f.typ ?? 380}</cbc:InvoiceTypeCode>`}
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  ${f.von ? `<cac:InvoicePeriod><cbc:StartDate>${f.von}</cbc:StartDate><cbc:EndDate>${f.bis}</cbc:EndDate></cac:InvoicePeriod>` : ""}
  <cac:OrderReference><cbc:ID>BE-7</cbc:ID></cac:OrderReference>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>Würth</cbc:Name></cac:PartyName><cac:PartyTaxScheme><cbc:CompanyID>DE146320000</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>Adolf Würth GmbH &amp; Co. KG</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Schreinerei Anton Rauscher GmbH</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
  ${f.lieferdatum ? `<cac:Delivery><cbc:ActualDeliveryDate>${f.lieferdatum}</cbc:ActualDeliveryDate></cac:Delivery>` : ""}
  <cac:PaymentMeans><cbc:PaymentMeansCode>${f.lastschrift ? 59 : 58}</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>${f.iban ?? "DE89370400440532013000"}</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>
  <cac:PaymentTerms><cbc:Note>${f.skonto ?? "#SKONTO#TAGE=8#PROZENT=3.00#"}</cbc:Note></cac:PaymentTerms>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">${ln(ust)}</cbc:TaxAmount>
${steuer.map((s) => `    <cac:TaxSubtotal><cbc:TaxableAmount currencyID="EUR">${ln(s.netto)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="EUR">${ln(s.ust)}</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>${s.satz}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`).join("\n")}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="EUR">${ln(netto)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="EUR">${ln(netto)}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">${ln(netto + ust)}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="EUR">${ln(netto + ust)}</cbc:PayableAmount></cac:LegalMonetaryTotal>
</ubl:${wurzel}>`;
}
