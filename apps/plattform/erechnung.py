"""E-Rechnung im Ausgang am Server: CII-XML der Web-App prüfen und als ZUGFeRD/Factur-X in ein PDF einbetten.

Die XML erzeugt die Web-App aus dem festgeschriebenen Rechnungs-Snapshot (``app/js/erechnungAus.js``). Der Server
- prüft sie gegen das Schema „Factur-X EN 16931“ (liegt dem Paket ``factur-x`` bei) und rechnet die wichtigsten
  Summenregeln der EN 16931 nach (``regeln_pruefen``),
- bettet sie mit ``factur-x`` als ``factur-x.xml`` ein (XMP-Metadaten mit PDF/A-3-Kennung, zugehörige Datei) und
- ergänzt ein sRGB-Ausgabeprofil (OutputIntent), das jsPDF nicht schreibt.

GRENZE: Das Ergebnis trägt die PDF/A-3-Kennung, ist aber mit keinem PDF/A-Prüfer (veraPDF) und die XML mit keinem
offiziellen Validator (KoSIT, Schematron) geprüft. Siehe ``docs/E-RECHNUNG.md``.
"""
import io
from decimal import Decimal

NS = {
    "rsm": "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
    "ram": "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
    "udt": "urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100",
}
CENT = Decimal("0.01")


class ERechnungFehler(Exception):
    pass


def xml_pruefen(xml):
    """Schema „Factur-X EN 16931“. Wirft ``ERechnungFehler`` mit der Meldung des Schemas."""
    from facturx import xml_check_xsd

    try:
        xml_check_xsd(xml, flavor="factur-x", level="en16931")
    except Exception as e:  # noqa: BLE001 – die Bibliothek wirft eigene und lxml-Ausnahmen
        raise ERechnungFehler(f"Die E-Rechnung entspricht nicht dem Schema EN 16931: {e}"[:400]) from e


def regeln_pruefen(xml):
    """Summenregeln der EN 16931 nachrechnen (eigene Umsetzung, kein Schematron): BR-CO-10 (Summe der Positionen),
    BR-CO-11/-13 (Abzüge, Steuerbasis), BR-CO-14/-15 (Steuer, Brutto), BR-CO-16 (Zahlbetrag), BR-S-08/-09 (Basis und
    Steuer je Satz), BR-27 (kein negativer Preis). Liefert die Liste der Verstöße (leer = in Ordnung)."""
    from lxml import etree

    w = etree.fromstring(xml if isinstance(xml, bytes) else xml.encode("utf-8"))

    def zahl(knoten, pfad):
        t = knoten.findtext(pfad, namespaces=NS)
        return Decimal(t.strip()) if t and t.strip() else Decimal("0")

    st = w.find("rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement", NS)
    su = st.find("ram:SpecifiedTradeSettlementHeaderMonetarySummation", NS)
    aus, je_satz = [], {}
    linien = Decimal("0")
    for z in w.findall("rsm:SupplyChainTradeTransaction/ram:IncludedSupplyChainTradeLineItem", NS):
        betrag = zahl(z, "ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:LineTotalAmount")
        preis = zahl(z, "ram:SpecifiedLineTradeAgreement/ram:NetPriceProductTradePrice/ram:ChargeAmount")
        menge = zahl(z, "ram:SpecifiedLineTradeDelivery/ram:BilledQuantity")
        satz = zahl(z, "ram:SpecifiedLineTradeSettlement/ram:ApplicableTradeTax/ram:RateApplicablePercent")
        if preis < 0:
            aus.append("BR-27: negativer Preis")
        if abs((preis * menge).quantize(CENT) - betrag) > Decimal("0.02"):
            aus.append(f"Position: Menge × Preis ≠ Betrag ({menge} × {preis} ≠ {betrag})")
        linien += betrag
        je_satz[satz] = je_satz.get(satz, Decimal("0")) + betrag
    abzug = Decimal("0")
    for a in st.findall("ram:SpecifiedTradeAllowanceCharge", NS):
        betrag, satz = zahl(a, "ram:ActualAmount"), zahl(a, "ram:CategoryTradeTax/ram:RateApplicablePercent")
        if (a.findtext("ram:ChargeIndicator/udt:Indicator", namespaces=NS) or "").strip() != "false":
            aus.append("Zuschläge auf Belegebene werden nicht erwartet")
        abzug += betrag
        je_satz[satz] = je_satz.get(satz, Decimal("0")) - betrag
    if zahl(su, "ram:LineTotalAmount") != linien:
        aus.append("BR-CO-10: Summe der Positionen")
    if zahl(su, "ram:AllowanceTotalAmount") != abzug:
        aus.append("BR-CO-11: Summe der Abzüge")
    basis = zahl(su, "ram:TaxBasisTotalAmount")
    if basis != linien - abzug + zahl(su, "ram:ChargeTotalAmount"):
        aus.append("BR-CO-13: Steuerbasis")
    steuer = Decimal("0")
    gruppen = st.findall("ram:ApplicableTradeTax", NS)
    if {zahl(g, "ram:RateApplicablePercent") for g in gruppen} != set(je_satz):
        aus.append("BR-S-01: Steuersätze der Positionen und der Aufstellung")
    for g in gruppen:
        satz, b, s = zahl(g, "ram:RateApplicablePercent"), zahl(g, "ram:BasisAmount"), zahl(g, "ram:CalculatedAmount")
        if b != je_satz.get(satz):
            aus.append(f"BR-S-08: Steuerbasis {satz} %")
        if abs((b * satz / 100).quantize(CENT, rounding="ROUND_HALF_UP") - s) > CENT:
            aus.append(f"BR-S-09: Steuer {satz} %")
        steuer += s
    if zahl(su, "ram:TaxTotalAmount") != steuer:
        aus.append("BR-CO-14: Steuersumme")
    brutto = zahl(su, "ram:GrandTotalAmount")
    if brutto != basis + steuer:
        aus.append("BR-CO-15: Brutto")
    if zahl(su, "ram:DuePayableAmount") != brutto - zahl(su, "ram:TotalPrepaidAmount"):
        aus.append("BR-CO-16: Zahlbetrag")
    return aus


def _srgb_profil():
    """sRGB-Farbprofil (ICC) aus Pillow, oder None, wenn Pillow ohne LittleCMS gebaut ist."""
    try:
        from PIL import ImageCms

        return ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    except Exception:  # noqa: BLE001
        return None


def _ausgabeprofil(pdf):
    """PDF/A verlangt ein Ausgabeprofil; jsPDF schreibt keins. Ohne Pillow/LittleCMS bleibt das PDF, wie es ist."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import ArrayObject, DictionaryObject, NameObject, NumberObject, StreamObject, TextStringObject

    profil = _srgb_profil()
    if not profil:
        return pdf
    leser = PdfReader(io.BytesIO(pdf))
    if "/OutputIntents" in leser.trailer["/Root"]:
        return pdf
    schreiber = PdfWriter(clone_from=leser)
    icc = StreamObject()
    icc._data = profil
    icc[NameObject("/N")] = NumberObject(3)
    absicht = DictionaryObject({
        NameObject("/Type"): NameObject("/OutputIntent"), NameObject("/S"): NameObject("/GTS_PDFA1"),
        NameObject("/OutputConditionIdentifier"): TextStringObject("sRGB IEC61966-2.1"), NameObject("/Info"): TextStringObject("sRGB IEC61966-2.1"),
        NameObject("/DestOutputProfile"): schreiber._add_object(icc),
    })
    schreiber._root_object[NameObject("/OutputIntents")] = ArrayObject([schreiber._add_object(absicht)])
    aus = io.BytesIO()
    schreiber.write(aus)
    return aus.getvalue()


def pdf_mit_xml(pdf, xml, titel="", autor=""):
    """PDF (aus der Web-App) und CII-XML → ZUGFeRD/Factur-X-PDF. Wirft ``ERechnungFehler``."""
    from facturx import generate_from_binary, get_xml_from_pdf

    daten = xml if isinstance(xml, bytes) else xml.encode("utf-8")
    xml_pruefen(daten)
    verstoesse = regeln_pruefen(daten)
    if verstoesse:
        raise ERechnungFehler("Die Summen der E-Rechnung stimmen nicht: " + "; ".join(verstoesse)[:300])
    angaben = {"author": autor or "Schreiner-Plattform", "keywords": "Factur-X, ZUGFeRD, E-Rechnung", "title": titel or "Rechnung", "subject": titel or "Rechnung"}
    try:
        try:
            aus = generate_from_binary(pdf, daten, flavor="factur-x", level="en16931", check_xsd=False, pdf_metadata=angaben, lang="de-DE")
        except TypeError:  # ältere factur-x-Fassung ohne Sprachangabe
            aus = generate_from_binary(pdf, daten, flavor="factur-x", level="en16931", check_xsd=False, pdf_metadata=angaben)
    except Exception as e:  # noqa: BLE001
        raise ERechnungFehler(f"Das PDF ließ sich nicht verarbeiten: {e}"[:300]) from e
    try:
        mit_profil = _ausgabeprofil(aus)
        get_xml_from_pdf(mit_profil, check_xsd=False)  # Gegenprobe: die XML ist nach dem Umschreiben noch lesbar
        aus = mit_profil
    except Exception:  # noqa: BLE001 – dann ohne Ausgabeprofil, die XML ist eingebettet
        pass
    return aus
