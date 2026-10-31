"""E-Rechnung: ZUGFeRD 2 / Factur-X (Profil EN 16931) und XRechnung 3.0 (CII).

Beide Formate entstehen aus demselben CII-Dokument (drafthorse). Unterschiede:
- XRechnung: eigene Spezifikationskennung, BuyerReference = Leitweg-ID, Kontaktangaben
  und elektronische Adressen von Verkäufer und Käufer sind Pflicht.
- ZUGFeRD: das XML wird als ``factur-x.xml`` in ein PDF/A-3b eingebettet.

Storno und Gutschrift werden als Gutschrift (Typ 381) mit positiven Beträgen übertragen,
wie es EN 16931 vorsieht; im PDF stehen sie wie üblich negativ.
"""
from decimal import ROUND_HALF_UP, Decimal

from apps.core.models import Firma

from .models import Beleg, BelegPosition

D = Decimal
CENT = D("0.01")
T = Beleg.Typ

GUIDELINE_EN16931 = "urn:cen.eu:en16931:2017"
GUIDELINE_XRECHNUNG = "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0"
PROZESS_PEPPOL = "urn:fdc:peppol.eu:2017:poacc:billing:01.0"

TYPECODES = {
    T.ABSCHLAGSRECHNUNG: "326",  # Teilrechnung (in XRechnung zulässig)
    T.RECHNUNG: "380",
    T.SCHLUSSRECHNUNG: "380",
    T.STORNO: "381",
    T.GUTSCHRIFT: "381",
}

#: Einheiten nach UN/ECE Recommendation 20
EINHEITEN = {
    "stk": "H87", "stück": "H87", "st": "H87", "st.": "H87",
    "m": "MTR", "lfm": "MTR", "lfdm": "MTR", "m²": "MTK", "m2": "MTK", "qm": "MTK", "m³": "MTQ", "m3": "MTQ",
    "h": "HUR", "std": "HUR", "std.": "HUR", "stunde": "HUR", "stunden": "HUR",
    "psch": "LS", "pausch": "LS", "pauschal": "LS", "pausch.": "LS", "psch.": "LS",
    "kg": "KGM", "t": "TNE", "l": "LTR", "tag": "DAY", "tage": "DAY", "km": "KMT",
    "satz": "SET", "set": "SET", "paar": "PR", "pkt": "C62", "pck": "PK",
}


class ERechnungFehler(Exception):
    pass


def einheit_code(einheit):
    return EINHEITEN.get((einheit or "").strip().lower(), "C62")


def _betrag(wert):
    return D(wert).quantize(CENT, rounding=ROUND_HALF_UP)


def _ohne_exponent(wert, stellen):
    """Dezimalwert mit 2 bis ``stellen`` Nachkommastellen, nie in Exponentschreibweise (xs:decimal)."""
    wert = D(wert).quantize(D(1).scaleb(-stellen), rounding=ROUND_HALF_UP)
    while wert.as_tuple().exponent < -2 and wert == wert.quantize(D(1).scaleb(wert.as_tuple().exponent + 1)):
        wert = wert.quantize(D(1).scaleb(wert.as_tuple().exponent + 1))
    return wert


def _preis(wert):
    # normalize() würde 180 als 1.8E+2 schreiben – das lehnt das XSD ab
    return _ohne_exponent(wert, 4) if wert else D("0.00")


def steuergruppen(beleg, mwst_prozent=None):
    """[(satz, basis, steuer)] – gleiche Rechenweise wie ``Beleg.summen_berechnen``."""
    from .models import runden
    from .services import mwst_satz

    if mwst_prozent is None:
        mwst_prozent = mwst_satz()
    gruppen = {}
    for p in beleg.positionen.all():
        if p.art not in (BelegPosition.Art.LEISTUNG, BelegPosition.Art.ARTIKEL) or p.optional:
            continue
        satz = p.ust_prozent if p.ust_prozent is not None else mwst_prozent
        gruppen[satz] = gruppen.get(satz, D("0")) + p.gesamt
    abzug_satz = None
    if beleg.bereits_berechnet and gruppen:
        abzug_satz = max(gruppen, key=lambda s: abs(gruppen[s]))
        gruppen[abzug_satz] -= beleg.bereits_berechnet
    return [(satz, runden(basis), runden(basis * satz / 100)) for satz, basis in sorted(gruppen.items())], abzug_satz


def _dokument(beleg, xrechnung=False):
    from drafthorse.models.accounting import ApplicableTradeTax, CategoryTradeTax, TradeAllowanceCharge
    from drafthorse.models.document import Document
    from drafthorse.models.note import IncludedNote
    from drafthorse.models.party import TaxRegistration
    from drafthorse.models.payment import PaymentMeans, PaymentTerms
    from drafthorse.models.tradelines import LineItem

    if not beleg.ist_rechnung:
        raise ERechnungFehler("E-Rechnungen gibt es nur für Rechnungen.")
    if not beleg.nummer:
        raise ERechnungFehler("Die E-Rechnung wird erst beim Festschreiben erzeugt.")

    firma = Firma.aktuell()
    kunde = beleg.kunde
    projekt = beleg.projekt
    vz = D("-1") if beleg.ist_gutschrift_art else D("1")
    klein = firma.kleinunternehmer
    kategorie = "E" if klein else "S"

    doc = Document()
    doc.context.guideline_parameter.id = GUIDELINE_XRECHNUNG if xrechnung else GUIDELINE_EN16931
    if xrechnung:
        doc.context.business_parameter.id = PROZESS_PEPPOL
    doc.header.id = beleg.nummer
    doc.header.type_code = TYPECODES.get(beleg.typ, "380")
    doc.header.issue_date_time = beleg.datum

    notizen = [beleg.betreff]
    if beleg.typ == T.ABSCHLAGSRECHNUNG:
        notizen.append("Abschlagsrechnung für noch zu erbringende Leistungen.")
    if beleg.arbeitskosten_netto:
        notizen.append(f"Enthaltene Arbeits- und Fahrtkosten nach § 35a EStG: {abs(beleg.arbeitskosten_netto):.2f} EUR netto.")
    if klein:
        notizen.append("Kein Ausweis der Umsatzsteuer, da Kleinunternehmer gemäß § 19 UStG.")
    for text in [n for n in notizen if n]:
        doc.header.notes.add(IncludedNote(content=text))
    rechtliches = " · ".join(t for t in [firma.name, firma.inhaber and f"Inhaber: {firma.inhaber}", firma.handelsregister, firma.handwerkskammer] if t)
    if rechtliches:
        doc.header.notes.add(IncludedNote(content=rechtliches, subject_code="REG"))

    # Verkäufer
    seller = doc.trade.agreement.seller
    seller.name = firma.name
    seller.address.postcode = firma.plz
    seller.address.line_one = firma.strasse
    seller.address.city_name = firma.ort
    seller.address.country_id = firma.land or "DE"
    if firma.email:
        seller.electronic_address.uri_ID = ("EM", firma.email)
    ansprechpartner = beleg.festgeschrieben_von or beleg.erstellt_von
    seller.contact.person_name = (ansprechpartner.anzeigename if ansprechpartner else "") or firma.inhaber or firma.name
    if firma.telefon:
        seller.contact.telephone.number = firma.telefon
    if firma.email:
        seller.contact.email.address = firma.email
    if firma.ust_id:
        seller.tax_registrations.add(TaxRegistration(id=("VA", firma.ust_id)))
    if firma.steuernummer:
        seller.tax_registrations.add(TaxRegistration(id=("FC", firma.steuernummer)))

    # Käufer
    buyer = doc.trade.agreement.buyer
    buyer.id = kunde.kundennummer
    kaeufer_name = kunde.firma if kunde.ist_firma else (beleg.empfaenger[0] if beleg.empfaenger else kunde.anzeigename)
    buyer.name = kaeufer_name
    buyer.address.postcode = kunde.plz
    buyer.address.line_one = kunde.strasse
    if kunde.zusatz:
        buyer.address.line_two = kunde.zusatz
    buyer.address.city_name = kunde.ort
    buyer.address.country_id = kunde.land or "DE"
    if kunde.email:
        buyer.electronic_address.uri_ID = ("EM", kunde.email)
    if kunde.ist_firma and kunde.personenname:
        buyer.contact.person_name = kunde.personenname
    if kunde.ust_id:
        buyer.tax_registrations.add(TaxRegistration(id=("VA", kunde.ust_id)))

    agreement = doc.trade.agreement
    if xrechnung:
        agreement.buyer_reference = kunde.leitweg_id
    elif projekt.externe_referenz:
        agreement.buyer_reference = projekt.externe_referenz
    if projekt.externe_referenz:
        agreement.buyer_order.issuer_assigned_id = projekt.externe_referenz
    ab = next((b for b in beleg.kette() if b.typ == T.AUFTRAGSBESTAETIGUNG and b.nummer), None)
    if ab:
        agreement.seller_order.issuer_assigned_id = ab.nummer
    agreement.procuring_project_type.id = projekt.nummer
    agreement.procuring_project_type.name = projekt.titel[:200]

    # Lieferung / Leistung
    if projekt.objekt_strasse and projekt.objekt_ort:
        ship = doc.trade.delivery.ship_to
        ship.name = projekt.objekt_bezeichnung or kaeufer_name
        ship.address.line_one = projekt.objekt_strasse
        ship.address.postcode = projekt.objekt_plz
        ship.address.city_name = projekt.objekt_ort
        ship.address.country_id = kunde.land or "DE"
    if beleg.leistung_bis and not beleg.leistung_von:
        doc.trade.delivery.event.occurrence = beleg.leistung_bis

    # Positionen
    linien_summe = D("0")
    for index, p in enumerate(beleg.positionen.all(), start=1):
        if p.art not in (BelegPosition.Art.LEISTUNG, BelegPosition.Art.ARTIKEL) or p.optional:
            continue
        nettopreis = p.einzelpreis * (1 - p.rabatt_prozent / 100)
        preis_vz = D("-1") if nettopreis < 0 else D("1")
        satz = p.ust_prozent if p.ust_prozent is not None else (D("0") if klein else None)
        li = LineItem()
        li.document.line_id = p.pos_nr or str(index)
        li.product.name = (p.bezeichnung or "Position")[:300]
        if p.langtext:
            li.product.description = p.langtext
        li.agreement.net.amount = _preis(abs(nettopreis))
        li.delivery.billed_quantity = (_ohne_exponent(p.menge * vz * preis_vz, 4), einheit_code(p.einheit))
        li.settlement.trade_tax.type_code = "VAT"
        li.settlement.trade_tax.category_code = kategorie
        li.settlement.trade_tax.rate_applicable_percent = satz if satz is not None else _standard_satz()
        betrag = _betrag(p.gesamt * vz)
        li.settlement.monetary_summation.total_amount = betrag
        linien_summe += betrag
        doc.trade.items.add(li)

    settlement = doc.trade.settlement
    settlement.currency_code = "EUR"
    settlement.payment_reference = beleg.nummer
    if beleg.leistung_von and beleg.leistung_bis:
        settlement.period.start = beleg.leistung_von
        settlement.period.end = beleg.leistung_bis

    if firma.iban:
        pm = PaymentMeans()
        pm.type_code = "58"  # SEPA-Überweisung
        pm.payee_account.iban = firma.iban.replace(" ", "")
        pm.payee_account.account_name = firma.name
        if firma.bic:
            pm.payee_institution.bic = firma.bic.replace(" ", "")
        settlement.payment_means.add(pm)
    else:
        pm = PaymentMeans()
        pm.type_code = "1"
        settlement.payment_means.add(pm)

    gruppen, abzug_satz = steuergruppen(beleg, mwst_prozent=D("0") if klein else None)
    for satz, basis, steuer in gruppen:
        tax = ApplicableTradeTax()
        tax.calculated_amount = _betrag(steuer * vz)
        tax.type_code = "VAT"
        if klein:
            tax.exemption_reason = "Kleinunternehmer gemäß § 19 UStG"
        tax.basis_amount = _betrag(basis * vz)
        tax.category_code = kategorie
        tax.rate_applicable_percent = satz
        settlement.trade_tax.add(tax)

    abzug = _betrag(beleg.bereits_berechnet * vz)
    if abzug:
        nummern = ", ".join(a.nummer for a in beleg.abgezogene_abschlaege.order_by("datum", "nummer") if a.nummer)
        ac = TradeAllowanceCharge()
        ac.indicator = False
        ac.actual_amount = abzug
        ac.reason = f"Abzüglich Abschlagsrechnung(en) {nummern}".strip()[:200]
        ct = CategoryTradeTax()
        ct.type_code = "VAT"
        ct.category_code = kategorie
        ct.rate_applicable_percent = abzug_satz
        ac.trade_tax.add(ct)
        settlement.allowance_charge.add(ac)

    terms = PaymentTerms()
    if beleg.ist_gutschrift_art:
        terms.description = "Der Betrag wird erstattet bzw. verrechnet."
    else:
        faellig = beleg.faellig_am
        terms.description = f"Zahlbar ohne Abzug bis {faellig:%d.%m.%Y}." if faellig else "Zahlbar sofort ohne Abzug."
        if faellig:
            terms.due = faellig
    settlement.terms.add(terms)

    if beleg.ist_gutschrift_art and beleg.vorgaenger_id and beleg.vorgaenger.nummer:
        settlement.invoice_referenced_document.issuer_assigned_id = beleg.vorgaenger.nummer
        settlement.invoice_referenced_document.issue_date_time = beleg.vorgaenger.datum

    summe = settlement.monetary_summation
    summe.line_total = _betrag(linien_summe)
    summe.charge_total = D("0.00")
    summe.allowance_total = abzug
    summe.tax_basis_total = _betrag(beleg.netto * vz)
    summe.tax_total = (_betrag(beleg.ust * vz), "EUR")
    summe.grand_total = _betrag(beleg.brutto * vz)
    summe.prepaid_total = D("0.00")
    summe.due_amount = _betrag(beleg.brutto * vz)
    return doc


def _standard_satz():
    from .services import mwst_satz

    return mwst_satz()


def zugferd_xml(beleg):
    """ZUGFeRD 2 / Factur-X EN 16931 – gegen die XSD validiert (drafthorse)."""
    return _dokument(beleg).serialize(schema="FACTUR-X_EN16931")


def xrechnung_xml(beleg):
    """XRechnung 3.0 in CII-Syntax (BuyerReference = Leitweg-ID)."""
    if not beleg.kunde.leitweg_id:
        raise ERechnungFehler("Für eine XRechnung braucht der Kunde eine Leitweg-ID.")
    return _dokument(beleg, xrechnung=True).serialize(schema="FACTUR-X_EN16931")


def xml_pruefen(xml):
    """Wirft eine Exception, wenn das XML nicht der Factur-X-EN16931-XSD entspricht."""
    from facturx import xml_check_xsd

    return xml_check_xsd(xml, flavor="factur-x", level="en16931")


def pdf_mit_zugferd(pdf_bytes, xml, beleg):
    """Bettet das XML als factur-x.xml in das (PDF/A-3b-)PDF ein."""
    from facturx import generate_from_binary

    firma = Firma.aktuell()
    return generate_from_binary(
        pdf_bytes,
        xml,
        flavor="factur-x",
        level="en16931",
        check_xsd=True,
        pdf_metadata={
            "author": firma.name,
            "keywords": "Factur-X, ZUGFeRD, E-Rechnung",
            "title": f"{firma.name}: {beleg.anzeige_titel}",
            "subject": f"{beleg.anzeige_titel} vom {beleg.datum:%d.%m.%Y} – {beleg.projekt.titel}",
        },
        lang="de-DE",
    )


def xml_aus_pdf(pdf_bytes):
    from facturx import get_xml_from_pdf

    return get_xml_from_pdf(pdf_bytes, check_xsd=True)
