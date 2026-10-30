"""Belege auslesen: E-Rechnungen exakt (ZUGFeRD/XRechnung), alles andere per KI.

- ``erechnung_lesen(bytes, mime)``: ZUGFeRD-/Factur-X-PDF mit eingebettetem XML oder reine
  XRechnung (CII oder UBL) – exakt, ohne KI.
- ``lieferschein_lesen`` / ``beleg_lesen``: KI liest Lieferscheine, Auftragsbestätigungen
  und Lieferantenangebote. Ohne KI bleibt das Ergebnis leer und ein Mensch trägt ein.
"""
import io
import logging
import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from django.db.models import Max

logger = logging.getLogger(__name__)

D = Decimal

# ---------------------------------------------------------------------------
# Hilfen
# ---------------------------------------------------------------------------


def dezimal(wert, standard=None):
    """'1.234,50' / '1234.5' / 5 → Decimal."""
    if wert is None or wert == "":
        return standard
    if isinstance(wert, (int, float, Decimal)):
        return D(str(wert))
    text = str(wert).strip().replace("€", "").replace(" ", "").replace(" ", "")
    if "," in text and "." in text:
        text = text.replace(".", "").replace(",", ".") if text.rfind(",") > text.rfind(".") else text.replace(",", "")
    elif "," in text:
        text = text.replace(",", ".")
    text = re.sub(r"[^0-9.\-]", "", text)
    try:
        return D(text) if text not in ("", "-", ".") else standard
    except InvalidOperation:
        return standard


def datum(wert):
    """'2026-10-30', '30.10.2026', '20261030', '30.10.26' → date oder None."""
    if not wert:
        return None
    if isinstance(wert, date):
        return wert
    text = str(wert).strip()
    for muster in ("%Y-%m-%d", "%d.%m.%Y", "%Y%m%d", "%d.%m.%y", "%d/%m/%Y"):
        try:
            return datetime.strptime(text[:10] if muster == "%Y-%m-%d" else text, muster).date()
        except ValueError:
            continue
    return None


def pdf_text(daten, max_seiten=10):
    """Textschicht eines PDFs (leer bei reinen Scans)."""
    try:
        from pypdf import PdfReader

        leser = PdfReader(io.BytesIO(daten))
        return "\n".join((seite.extract_text() or "") for seite in leser.pages[:max_seiten]).strip()
    except Exception:  # defekte PDFs nie zum Absturz führen lassen
        return ""


def bild_fuer_ki(daten, mime):
    """Große Fotos (Handy-Kamera) für die KI verkleinern: max. 2200 px, JPEG."""
    if not mime.startswith("image/"):
        return daten, mime
    try:
        from PIL import Image, ImageOps

        bild = Image.open(io.BytesIO(daten))
        bild = ImageOps.exif_transpose(bild)
        if max(bild.size) <= 2200 and len(daten) < 3_500_000 and mime in ("image/jpeg", "image/png"):
            return daten, mime
        bild.thumbnail((2200, 2200))
        if bild.mode not in ("RGB", "L"):
            bild = bild.convert("RGB")
        puffer = io.BytesIO()
        bild.save(puffer, "JPEG", quality=85, optimize=True)
        return puffer.getvalue(), "image/jpeg"
    except Exception:
        return daten, mime


def ki_kosten_seit(start_pk, zweck_praefix="posteingang"):
    from apps.core.models import KIAufruf

    qs = KIAufruf.objects.filter(pk__gt=start_pk or 0, zweck__startswith=zweck_praefix)
    return sum((a.kosten_eur for a in qs), D("0"))


def ki_letzter_pk():
    from apps.core.models import KIAufruf

    return KIAufruf.objects.aggregate(m=Max("pk"))["m"] or 0


def ki_aufrufen(zweck, system, inhalt, schema, modell_feld="modell_belege", aufwand="low", max_tokens=8000):
    """Ruft die KI und liefert ``(ergebnis, kosten)``. Wirft ``KINichtVerfuegbar``."""
    from apps.core import ki
    from apps.core.models import KIEinstellungen

    einst = KIEinstellungen.aktuell()
    start = ki_letzter_pk()
    ergebnis = ki.anfragen(zweck, system, inhalt, modell=getattr(einst, modell_feld), schema=schema, aufwand=aufwand, max_tokens=max_tokens)
    return ergebnis, ki_kosten_seit(start)


def _str(beschreibung):
    return {"type": "string", "description": beschreibung}


def _objekt(eigenschaften):
    return {"type": "object", "properties": eigenschaften, "required": list(eigenschaften), "additionalProperties": False}


# ---------------------------------------------------------------------------
# E-Rechnung (ZUGFeRD / Factur-X / XRechnung)
# ---------------------------------------------------------------------------


def _xml_parser():
    from lxml import etree

    return etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False, remove_comments=True)


def _t(knoten, pfad):
    if knoten is None:
        return ""
    gefunden = knoten.find(pfad)
    return (gefunden.text or "").strip() if gefunden is not None and gefunden.text else ""


def xml_aus_pdf(daten):
    """Eingebettetes Rechnungs-XML aus einem ZUGFeRD-/Factur-X-PDF oder None."""
    try:
        import facturx

        _name, xml = facturx.get_xml_from_pdf(daten, check_xsd=False)
        return xml or None
    except Exception:
        return None


def erechnung_lesen(daten, mime="application/pdf", dateiname=""):
    """Liest eine E-Rechnung exakt aus. Liefert dict oder None, wenn keine E-Rechnung."""
    xml = None
    if mime == "application/pdf" or dateiname.lower().endswith(".pdf"):
        xml = xml_aus_pdf(daten)
    elif mime in ("application/xml", "text/xml") or dateiname.lower().endswith(".xml"):
        xml = daten
    if not xml:
        return None
    try:
        from lxml import etree

        wurzel = etree.fromstring(xml, parser=_xml_parser())
    except Exception:
        return None
    name = etree.QName(wurzel).localname
    if name == "CrossIndustryInvoice":
        ergebnis = _cii_lesen(wurzel)
    elif name in ("Invoice", "CreditNote"):
        ergebnis = _ubl_lesen(wurzel)
    else:
        return None
    ergebnis["format"] = "ZUGFeRD/Factur-X" if mime == "application/pdf" or dateiname.lower().endswith(".pdf") else "XRechnung"
    return ergebnis


def _cii_lesen(w):
    doc = w.find("{*}ExchangedDocument")
    tx = w.find("{*}SupplyChainTradeTransaction")
    vereinbarung = tx.find("{*}ApplicableHeaderTradeAgreement") if tx is not None else None
    lieferung = tx.find("{*}ApplicableHeaderTradeDelivery") if tx is not None else None
    abrechnung = tx.find("{*}ApplicableHeaderTradeSettlement") if tx is not None else None
    summen = abrechnung.find("{*}SpecifiedTradeSettlementHeaderMonetarySummation") if abrechnung is not None else None
    verkaeufer = vereinbarung.find("{*}SellerTradeParty") if vereinbarung is not None else None
    positionen = []
    for zeile in (tx.findall("{*}IncludedSupplyChainTradeLineItem") if tx is not None else []):
        menge_knoten = zeile.find("{*}SpecifiedLineTradeDelivery/{*}BilledQuantity")
        positionen.append({
            "pos": _t(zeile, "{*}AssociatedDocumentLineDocument/{*}LineID"),
            "artikelnummer": _t(zeile, "{*}SpecifiedTradeProduct/{*}SellerAssignedID"),
            "bezeichnung": _t(zeile, "{*}SpecifiedTradeProduct/{*}Name"),
            "menge": str(dezimal(menge_knoten.text if menge_knoten is not None else "", D("0"))),
            "einheit": menge_knoten.get("unitCode", "") if menge_knoten is not None else "",
            "einzelpreis": str(dezimal(_t(zeile, "{*}SpecifiedLineTradeAgreement/{*}NetPriceProductTradePrice/{*}ChargeAmount"), D("0"))),
            "betrag": str(dezimal(_t(zeile, "{*}SpecifiedLineTradeSettlement/{*}SpecifiedTradeSettlementLineMonetarySummation/{*}LineTotalAmount"), D("0"))),
        })
    datum_text = _t(doc, "{*}IssueDateTime/{*}DateTimeString")
    faellig = _t(abrechnung, "{*}SpecifiedTradePaymentTerms/{*}DueDateDateTime/{*}DateTimeString")
    steuer = summen.find("{*}TaxTotalAmount") if summen is not None else None
    return {
        "art": "gutschrift" if _t(doc, "{*}TypeCode") == "381" else "rechnung",
        "nummer": _t(doc, "{*}ID"),
        "datum": (datum(datum_text) or "") and datum(datum_text).isoformat(),
        "faellig": (datum(faellig) or "") and datum(faellig).isoformat(),
        "lieferant": _t(verkaeufer, "{*}Name"),
        "ust_id": _t(verkaeufer, "{*}SpecifiedTaxRegistration/{*}ID"),
        "bestellnummer": _t(vereinbarung, "{*}BuyerOrderReferencedDocument/{*}IssuerAssignedID"),
        "kaeufer_referenz": _t(vereinbarung, "{*}BuyerReference"),
        "lieferschein": _t(lieferung, "{*}DespatchAdviceReferencedDocument/{*}IssuerAssignedID"),
        "waehrung": _t(abrechnung, "{*}InvoiceCurrencyCode") or "EUR",
        "netto": str(dezimal(_t(summen, "{*}TaxBasisTotalAmount"), D("0"))),
        "steuer": str(dezimal(steuer.text if steuer is not None else "", D("0"))),
        "brutto": str(dezimal(_t(summen, "{*}GrandTotalAmount"), D("0"))),
        "zahlbetrag": str(dezimal(_t(summen, "{*}DuePayableAmount"), D("0"))),
        "positionen": positionen,
    }


def _ubl_lesen(w):
    lieferant = w.find("{*}AccountingSupplierParty/{*}Party")
    name = _t(lieferant, "{*}PartyName/{*}Name") or _t(lieferant, "{*}PartyLegalEntity/{*}RegistrationName")
    summen = w.find("{*}LegalMonetaryTotal")
    positionen = []
    for zeile in w.findall("{*}InvoiceLine") + w.findall("{*}CreditNoteLine"):
        menge = zeile.find("{*}InvoicedQuantity")
        if menge is None:
            menge = zeile.find("{*}CreditedQuantity")
        positionen.append({
            "pos": _t(zeile, "{*}ID"),
            "artikelnummer": _t(zeile, "{*}Item/{*}SellersItemIdentification/{*}ID"),
            "bezeichnung": _t(zeile, "{*}Item/{*}Name"),
            "menge": str(dezimal(menge.text if menge is not None else "", D("0"))),
            "einheit": menge.get("unitCode", "") if menge is not None else "",
            "einzelpreis": str(dezimal(_t(zeile, "{*}Price/{*}PriceAmount"), D("0"))),
            "betrag": str(dezimal(_t(zeile, "{*}LineExtensionAmount"), D("0"))),
        })
    from lxml import etree

    return {
        "art": "gutschrift" if etree.QName(w).localname == "CreditNote" else "rechnung",
        "nummer": _t(w, "{*}ID"),
        "datum": _t(w, "{*}IssueDate"),
        "faellig": _t(w, "{*}DueDate"),
        "lieferant": name,
        "ust_id": _t(lieferant, "{*}PartyTaxScheme/{*}CompanyID"),
        "bestellnummer": _t(w, "{*}OrderReference/{*}ID"),
        "kaeufer_referenz": _t(w, "{*}BuyerReference"),
        "lieferschein": _t(w, "{*}DespatchDocumentReference/{*}ID"),
        "waehrung": _t(w, "{*}DocumentCurrencyCode") or "EUR",
        "netto": str(dezimal(_t(summen, "{*}TaxExclusiveAmount"), D("0"))),
        "steuer": str(dezimal(_t(w, "{*}TaxTotal/{*}TaxAmount"), D("0"))),
        "brutto": str(dezimal(_t(summen, "{*}TaxInclusiveAmount"), D("0"))),
        "zahlbetrag": str(dezimal(_t(summen, "{*}PayableAmount"), D("0"))),
        "positionen": positionen,
    }


# ---------------------------------------------------------------------------
# Lieferschein
# ---------------------------------------------------------------------------

LIEFERSCHEIN_SCHEMA = _objekt({
    "ist_lieferschein": {"type": "boolean", "description": "Ist das Dokument ein Lieferschein?"},
    "lieferant": _str("Name des liefernden Unternehmens (Absender des Lieferscheins)"),
    "nummer": _str("Lieferscheinnummer, leer wenn nicht erkennbar"),
    "datum": _str("Lieferdatum oder Belegdatum im Format JJJJ-MM-TT, leer wenn unbekannt"),
    "kommission": _str("Kommission, Bauvorhaben, Projekt- oder Kundenreferenz im Kopf, leer wenn keine"),
    "bestellnummer": _str("Unsere Bestellnummer bzw. Ihre Bestellung/Ihr Zeichen im Kopf, leer wenn keine"),
    "positionen": {
        "type": "array",
        "items": _objekt({
            "artikelnummer": _str("Artikelnummer des Lieferanten, leer wenn keine"),
            "bezeichnung": _str("Artikelbezeichnung inkl. Maße/Stärke"),
            "dekor": _str("Dekor, Farbe, Holzart oder Dekornummer (z. B. W1000 ST9, Eiche Halifax), leer wenn keins"),
            "menge": {"type": "number", "description": "Gelieferte Menge"},
            "einheit": _str("Einheit wie Stk, m², lfm, Paar, Pak, Set, kg"),
            "kommission": _str("Kommission/Auftrag dieser Position bei Sammellieferscheinen, sonst leer"),
            "bestellnummer": _str("Bestellnummer dieser Position bei Sammellieferscheinen, sonst leer"),
        }),
    },
    "sicherheit": {"type": "number", "description": "Wie sicher ist das Auslesen insgesamt, 0 bis 1"},
})

LIEFERSCHEIN_SYSTEM = (
    "Du liest Lieferscheine für eine Schreinerei (Innenausbau) aus. Lieferanten sind z. B. Plattenhändler, "
    "Holzhändler, Beschlaghändler und Türenhersteller. Übernimm Werte exakt so, wie sie auf dem Beleg stehen, "
    "erfinde nichts. Mengen als Zahl (Komma als Dezimaltrenner beachten). Sammellieferscheine enthalten mehrere "
    "Kommissionen oder Bestellungen – ordne jeder Position ihre Kommission bzw. Bestellnummer zu. "
    "Ignoriere Zwischensummen, Verpackung, Fracht und Pfand-Zeilen ohne Ware."
)


def lieferschein_lesen(daten, mime, kontext=""):
    """KI-Auslesung eines Lieferscheins. Liefert ``(dict, kosten)``; wirft ``KINichtVerfuegbar``."""
    from apps.core import ki

    daten, mime = bild_fuer_ki(daten, mime)
    inhalt = [ki.datei_block(daten, mime), {"type": "text", "text": f"Lies diesen Lieferschein aus.{(' Kontext: ' + kontext) if kontext else ''}"}]
    return ki_aufrufen("posteingang.lieferschein", LIEFERSCHEIN_SYSTEM, inhalt, LIEFERSCHEIN_SCHEMA)


# ---------------------------------------------------------------------------
# Auftragsbestätigung / Lieferantenangebot / Rechnung ohne XML
# ---------------------------------------------------------------------------

BELEG_SCHEMA = _objekt({
    "belegart": {"type": "string", "enum": ["auftragsbestaetigung", "angebot", "rechnung", "lieferschein", "sonstiges"]},
    "lieferant": _str("Name des ausstellenden Unternehmens"),
    "nummer": _str("Belegnummer (AB-, Angebots- oder Rechnungsnummer)"),
    "datum": _str("Belegdatum JJJJ-MM-TT, leer wenn unbekannt"),
    "bestellnummer": _str("Unsere Bestellnummer / Ihr Zeichen / Ihre Bestellung, leer wenn keine"),
    "kommission": _str("Kommission, Bauvorhaben oder Projektreferenz, leer wenn keine"),
    "liefertermin": _str("Bestätigter Liefertermin JJJJ-MM-TT (bei KW den Montag der Woche), leer wenn keiner"),
    "netto": _str("Nettobetrag gesamt als Zahl mit Punkt, leer wenn keiner"),
    "brutto": _str("Bruttobetrag gesamt als Zahl mit Punkt, leer wenn keiner"),
    "positionen": {
        "type": "array",
        "items": _objekt({
            "artikelnummer": _str("Artikelnummer, leer wenn keine"),
            "bezeichnung": _str("Bezeichnung"),
            "dekor": _str("Dekor/Farbe/Holzart, leer wenn keins"),
            "menge": {"type": "number"},
            "einheit": _str("Einheit"),
            "einzelpreis": _str("Netto-Einzelpreis je Einheit nach Rabatt als Zahl mit Punkt, leer wenn keiner"),
        }),
    },
})

BELEG_SYSTEM = (
    "Du liest Belege von Lieferanten einer Schreinerei aus (Auftragsbestätigungen, Angebote, Rechnungen). "
    "Übernimm Werte exakt, erfinde nichts. Beträge als Zahl mit Punkt als Dezimaltrenner. "
    "Liefertermine in Kalenderwochen (z. B. KW 46/2026) in das Datum des Montags umrechnen."
)


def beleg_lesen(daten, mime, belegart_hinweis=""):
    from apps.core import ki

    daten, mime = bild_fuer_ki(daten, mime)
    inhalt = [ki.datei_block(daten, mime), {"type": "text", "text": f"Lies diesen Beleg aus. Erwartet: {belegart_hinweis or 'unbekannt'}."}]
    return ki_aufrufen("posteingang.beleg", BELEG_SYSTEM, inhalt, BELEG_SCHEMA)


# ---------------------------------------------------------------------------
# Ohne KI: einfache Kopf-Erkennung aus der PDF-Textschicht
# ---------------------------------------------------------------------------

_NUMMER = re.compile(r"(?:Lieferschein|Liefersch\.|LS)[\s\-]*(?:Nr\.?|Nummer|No\.?)?[\s:.#]*([A-Z0-9][A-Z0-9\-/]{3,})", re.I)
_DATUM = re.compile(r"\b(\d{1,2}\.\d{1,2}\.(?:20)?\d{2})\b")
_KOMMISSION = re.compile(r"(?:Kommission|Komm\.|Bauvorhaben|BV|Ihr Zeichen|Projekt)[\s:.]+([^\n]{3,80})", re.I)
_BESTELLUNG = re.compile(r"\b(BE-\d{4}-\d{3,5})\b")


def kopf_aus_text(text):
    """Best effort ohne KI: Nummer, Datum, Kommission, Bestellnummer."""
    ergebnis = {}
    if m := _NUMMER.search(text or ""):
        ergebnis["nummer"] = m.group(1).strip()
    if m := _DATUM.search(text or ""):
        d = datum(m.group(1))
        if d:
            ergebnis["datum"] = d.isoformat()
    if m := _KOMMISSION.search(text or ""):
        ergebnis["kommission"] = m.group(1).strip()
    if m := _BESTELLUNG.search(text or ""):
        ergebnis["bestellnummer"] = m.group(1)
    return ergebnis
