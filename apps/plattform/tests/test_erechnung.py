"""E-Rechnung im Ausgang: Die XML der Web-App (``app/js/erechnungAus.js``) gegen Schema und Bibliotheken prüfen.

Die Testfälle baut ``app/tests/erechnung_faelle.mjs`` mit denselben Funktionen wie die App (über Node). Geprüft wird:
Schema „Factur-X EN 16931“ (XSD aus dem Paket ``factur-x``), Einlesen mit ``drafthorse``, die Summenregeln der
EN 16931 (eigene Nachrechnung in ``apps/plattform/erechnung.py``) und das Einbetten ins PDF über die Schnittstelle.

Nicht geprüft: Schematron (EN 16931, XRechnung/KoSIT) und PDF/A-3 (veraPDF) – dafür gibt es hier kein Werkzeug.
"""
import base64
import io
import json
import shutil
import subprocess
from decimal import Decimal
from pathlib import Path

import pytest

from apps.plattform import erechnung

from .test_server import _login, _zugang, betrieb  # noqa: F401 – betrieb ist die Fixture

WURZEL = Path(__file__).resolve().parents[3]
NAMEN = ["normal", "abschlag", "schluss", "storno", "klein", "zweiSaetze", "xrechnung", "xrechnungSchluss"]


@pytest.fixture(scope="module")
def faelle():
    if not shutil.which("node"):
        pytest.skip("Node fehlt: die XML entsteht in der Web-App")
    aus = subprocess.run(["node", "app/tests/erechnung_faelle.mjs"], cwd=WURZEL, capture_output=True, text=True, timeout=60)
    assert aus.returncode == 0, aus.stderr
    d = json.loads(aus.stdout)
    assert sorted(d) == sorted(NAMEN)
    return d


def _pdf():
    """Kleines PDF ohne Ausgabeprofil, wie es die Web-App (jsPDF) liefert."""
    from pypdf import PdfWriter

    w = PdfWriter()
    w.add_blank_page(width=595, height=842)
    aus = io.BytesIO()
    w.write(aus)
    return aus.getvalue()


@pytest.mark.parametrize("name", NAMEN)
def test_xml_besteht_schema_und_summenregeln(faelle, name):
    f = faelle[name]
    assert f["fehler"] == [], f["fehler"]
    xml = f["xml"].encode("utf-8")
    erechnung.xml_pruefen(xml)  # XSD Factur-X EN 16931 (CII D16B); gilt auch für XRechnung in CII-Syntax
    assert erechnung.regeln_pruefen(xml) == []


@pytest.mark.parametrize("name", NAMEN)
def test_drafthorse_liest_die_rechnung(faelle, name):
    from drafthorse.models.document import Document

    f = faelle[name]
    doc = Document.parse(f["xml"].encode("utf-8"))
    assert str(doc.header.id) == f["nr"]
    assert str(doc.header.type_code) == f["typ"]
    summe = doc.trade.settlement.monetary_summation
    assert Decimal(str(summe.grand_total._amount)) == Decimal(str(f["brutto"]))
    assert Decimal(str(summe.tax_basis_total._amount)) == Decimal(str(f["netto"]))
    kennung = str(doc.context.guideline_parameter.id)
    assert kennung == ("urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0" if f["format"] == "xrechnung" else "urn:cen.eu:en16931:2017")


def test_schluss_und_storno_im_einzelnen(faelle):
    from lxml import etree

    ns = erechnung.NS

    def werte(name, pfad):
        return [x.text.strip() for x in etree.fromstring(faelle[name]["xml"].encode("utf-8")).findall(pfad, ns)]

    kopf = "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/"
    assert werte("schluss", kopf + "ram:SpecifiedTradeAllowanceCharge/ram:ActualAmount") == ["1000.00", "500.55"]
    assert werte("schluss", kopf + "ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:DuePayableAmount") == ["2147.36"]
    assert werte("schluss", kopf + "ram:InvoiceReferencedDocument/ram:IssuerAssignedID") == ["RE-2026-0002", "RE-2026-0003"]
    assert werte("storno", "rsm:ExchangedDocument/ram:TypeCode") == ["381"]
    assert werte("storno", kopf + "ram:InvoiceReferencedDocument/ram:IssuerAssignedID") == ["RE-2026-0001"]
    assert werte("storno", kopf + "ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:GrandTotalAmount") == ["4140.01"]
    assert werte("klein", kopf + "ram:ApplicableTradeTax/ram:CalculatedAmount") == ["0.07"]
    assert werte("zweiSaetze", kopf + "ram:ApplicableTradeTax/ram:RateApplicablePercent") == ["19.00", "7.00"]
    assert werte("xrechnung", "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeAgreement/ram:BuyerReference") == ["991-01234-44"]


def test_falsche_summen_und_kaputtes_schema_werden_erkannt(faelle):
    xml = faelle["normal"]["xml"]
    assert any("BR-CO-15" in x for x in erechnung.regeln_pruefen(xml.replace("<ram:GrandTotalAmount>4140.01", "<ram:GrandTotalAmount>4140.02")))
    assert any("BR-CO-10" in x for x in erechnung.regeln_pruefen(xml.replace("<ram:LineTotalAmount>3479.00", "<ram:LineTotalAmount>3480.00")))
    with pytest.raises(erechnung.ERechnungFehler):
        erechnung.xml_pruefen(xml.replace("<ram:TypeCode>380</ram:TypeCode>", ""))
    with pytest.raises(erechnung.ERechnungFehler):
        erechnung.pdf_mit_xml(_pdf(), "<nix/>")


def test_pdf_mit_eingebetteter_xml(faelle):
    from facturx import get_level, get_xml_from_pdf
    from lxml import etree
    from pypdf import PdfReader

    xml = faelle["schluss"]["xml"]
    aus = erechnung.pdf_mit_xml(_pdf(), xml, titel="Schlussrechnung RE-2026-0004", autor="Muster Schreinerei GmbH")
    name, inhalt = get_xml_from_pdf(aus, check_xsd=True)
    assert name == "factur-x.xml" and inhalt.decode("utf-8") == xml
    assert get_level(etree.fromstring(inhalt)) == "en16931"
    leser = PdfReader(io.BytesIO(aus))
    wurzel = leser.trailer["/Root"]
    assert len(leser.pages) == 1 and "/AF" in wurzel and "/Metadata" in wurzel
    meta = wurzel["/Metadata"].get_data().decode("utf-8")
    assert "<pdfaid:part>3</pdfaid:part>" in meta and "EN 16931" in meta and "factur-x.xml" in meta
    if erechnung._srgb_profil():
        assert wurzel["/OutputIntents"][0]["/S"] == "/GTS_PDFA1", "Ausgabeprofil sRGB ergänzt"


def test_schnittstelle_nur_buero_und_mit_pruefung(betrieb, django_user_model, faelle):  # noqa: F811
    from facturx import get_xml_from_pdf

    xml = faelle["normal"]["xml"]
    daten = {"pdf": base64.b64encode(_pdf()).decode(), "xml": xml, "titel": "Rechnung RE-2026-0001"}

    def senden(c, d):
        return c.post("/api/v1/erechnung/pdf", json.dumps(d), content_type="application/json")

    from django.test import Client

    assert senden(Client(), daten).status_code in (401, 403)
    w, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(w, "tom")
    assert senden(w, daten).status_code == 403, "Werkstatt erzeugt keine Rechnungen"
    c, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(c, "anna")
    r = senden(c, daten)
    assert r.status_code == 200, r.content
    pdf = base64.b64decode(r.json()["pdf"])
    assert pdf.startswith(b"%PDF-") and get_xml_from_pdf(pdf, check_xsd=True)[1].decode("utf-8") == xml
    # Fehler verständlich: falsche Summe, kein PDF, nichts geschickt
    r = senden(c, {**daten, "xml": xml.replace("<ram:DuePayableAmount>4140.01", "<ram:DuePayableAmount>1.00")})
    assert r.status_code == 400 and "BR-CO-16" in r.json()["fehler"]
    assert senden(c, {**daten, "pdf": base64.b64encode(b"kein pdf").decode()}).status_code == 415
    assert senden(c, {"xml": xml}).status_code == 400
    assert senden(c, {**daten, "pdf": "%%%"}).status_code == 400
