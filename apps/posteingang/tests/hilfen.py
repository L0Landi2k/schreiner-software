"""Hilfen für Tests und Demodaten: Beispiel-PDFs, ZUGFeRD-Rechnung, Graph-Attrappe."""
import io
from decimal import Decimal

D = Decimal

CII = """<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>{nummer}</ram:ID>
    <ram:TypeCode>380</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">20261028</udt:DateTimeString></ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>1</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct><ram:SellerAssignedID>EG-W980-19</ram:SellerAssignedID><ram:Name>Egger W980 ST2 Platinweiß 19 mm 2800x2070</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>98.40</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="H87">5</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>492.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:BuyerReference>2026-014</ram:BuyerReference>
      <ram:SellerTradeParty><ram:Name>Klöpfer Holz GmbH</ram:Name>
        <ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE123456789</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>Schreinerei Muster</ram:Name></ram:BuyerTradeParty>
      <ram:BuyerOrderReferencedDocument><ram:IssuerAssignedID>{bestellung}</ram:IssuerAssignedID></ram:BuyerOrderReferencedDocument>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>
      <ram:DespatchAdviceReferencedDocument><ram:IssuerAssignedID>LS-778812</ram:IssuerAssignedID></ram:DespatchAdviceReferencedDocument>
    </ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime><udt:DateTimeString format="102">20261111</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>492.00</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>492.00</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="EUR">93.48</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>585.48</ram:GrandTotalAmount>
        <ram:DuePayableAmount>585.48</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
"""


def pdf_aus_text(text):
    """Kleines PDF mit Textschicht (WeasyPrint)."""
    from html import escape

    from weasyprint import HTML

    html = "<html><body style='font-family:sans-serif;font-size:11pt'>" + "".join(
        f"<p style='margin:0 0 4pt'>{escape(z)}</p>" for z in text.splitlines()
    ) + "</body></html>"
    return HTML(string=html).write_pdf()


def bild_jpeg(text="Scan"):
    from PIL import Image, ImageDraw

    bild = Image.new("RGB", (620, 877), "white")
    zeichnen = ImageDraw.Draw(bild)
    for i, zeile in enumerate(text.splitlines() or [text]):
        zeichnen.text((40, 40 + i * 22), zeile, fill="black")
    puffer = io.BytesIO()
    bild.save(puffer, "JPEG", quality=80)
    return puffer.getvalue()


def cii_xml(nummer="RE-2026-55120", bestellung="BE-2026-0007"):
    return CII.format(nummer=nummer, bestellung=bestellung).encode()


def zugferd_pdf(nummer="RE-2026-55120", bestellung="BE-2026-0007"):
    import facturx

    basis = pdf_aus_text(f"Rechnung {nummer}\nKlöpfer Holz GmbH\nNetto 492,00 €\nBrutto 585,48 €")
    return facturx.generate_from_binary(basis, cii_xml(nummer, bestellung), check_xsd=False)


class GraphAttrappe:
    """Verhält sich wie ``graph.GraphClient`` – ohne Netz. Nachrichten als Graph-JSON."""

    def __init__(self, nachrichten=None, gesendet=None, anhaenge=None):
        self.nachrichten = list(nachrichten or [])
        self.gesendet = list(gesendet or [])
        self.anhang_daten = dict(anhaenge or {})  # {nachricht_id: [(name, mime, bytes)]}
        self.ordner = []
        self.verschoben = []

    def postfach_pruefen(self, adresse):
        return {"id": "inbox", "name": "Posteingang", "gesamt": len(self.nachrichten), "ungelesen": 0}

    def delta(self, adresse, ordner="inbox", delta_link=None, seit=None, max_seiten=20):
        if ordner == "sentitems":
            return list(self.gesendet), "delta-gesendet-1"
        return list(self.nachrichten), "delta-inbox-1"

    def nachricht(self, adresse, nachricht_id):
        for n in self.nachrichten + self.gesendet:
            if n["id"] == nachricht_id:
                return n
        return {}

    def anhaenge(self, adresse, nachricht_id):
        return [
            {"id": f"{nachricht_id}-a{i}", "name": name, "contentType": mime, "size": len(daten), "isInline": False}
            for i, (name, mime, daten) in enumerate(self.anhang_daten.get(nachricht_id, []))
        ]

    def anhang_inhalt(self, adresse, nachricht_id, anhang_id):
        index = int(anhang_id.rsplit("-a", 1)[1])
        return self.anhang_daten[nachricht_id][index][2]

    def ordner_liste(self, adresse, eltern="inbox"):
        return list(self.ordner)

    def ordner_finden_oder_anlegen(self, adresse, name, eltern="inbox", vorhandene=None):
        for o in self.ordner:
            if o["displayName"].lower() == name.lower():
                return o["id"]
        neu = {"id": f"ordner-{len(self.ordner) + 1}", "displayName": name}
        self.ordner.append(neu)
        return neu["id"]

    def verschieben(self, adresse, nachricht_id, ziel_ordner_id):
        self.verschoben.append((nachricht_id, ziel_ordner_id))
        return nachricht_id

    def weiterleiten(self, adresse, nachricht_id, an, kommentar=""):
        pass


def graph_nachricht(nid, absender, betreff, text, name="", zeit="2026-10-29T08:15:00Z", anhaenge=False, kopf=None, an="info@schreinerei-muster.de", conversation=""):
    return {
        "id": nid,
        "internetMessageId": f"<{nid}@test>",
        "conversationId": conversation or f"conv-{nid}",
        "subject": betreff,
        "from": {"emailAddress": {"name": name, "address": absender}},
        "toRecipients": [{"emailAddress": {"name": "", "address": an}}],
        "receivedDateTime": zeit,
        "sentDateTime": zeit,
        "hasAttachments": anhaenge,
        "bodyPreview": text[:200],
        "body": {"contentType": "text", "content": text},
        "internetMessageHeaders": [{"name": k, "value": v} for k, v in (kopf or {}).items()],
    }
