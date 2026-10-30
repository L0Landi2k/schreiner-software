"""PDF-Erzeugung im Firmenlayout (DIN 5008, Form B) mit WeasyPrint.

Entwürfe tragen das Wasserzeichen „ENTWURF“ und werden nicht gespeichert. Festgeschriebene
Rechnungen entstehen als PDF/A-3b, damit das ZUGFeRD-XML eingebettet werden kann.
"""
from decimal import Decimal
from pathlib import Path

from django.conf import settings
from django.contrib.staticfiles import finders
from django.template.loader import render_to_string

from apps.core.models import Firma

from .models import Beleg, BelegPosition

D = Decimal
T = Beleg.Typ
ART = BelegPosition.Art

DOKUMENTTITEL = {
    T.ANGEBOT: "Angebot",
    T.AUFTRAGSBESTAETIGUNG: "Auftragsbestätigung",
    T.ABSCHLAGSRECHNUNG: "Abschlagsrechnung",
    T.RECHNUNG: "Rechnung",
    T.SCHLUSSRECHNUNG: "Schlussrechnung",
    T.STORNO: "Stornorechnung",
    T.GUTSCHRIFT: "Gutschrift",
}


def _datei_uri(pfad):
    return Path(pfad).resolve().as_uri() if pfad else ""


def schrift_uris():
    return {
        "latin": _datei_uri(finders.find("vendor/fonts/inter-latin-wght-normal.woff2")),
        "latin_ext": _datei_uri(finders.find("vendor/fonts/inter-latin-ext-wght-normal.woff2")),
    }


def _logo_uri(firma):
    if not firma.logo:
        return ""
    try:
        pfad = Path(firma.logo.path)
    except (ValueError, NotImplementedError):
        return ""
    return pfad.as_uri() if pfad.exists() else ""


def zeilen_aufbauen(positionen):
    """Positionen plus Zwischensummen je Überschrift."""
    zeilen = []
    hat_titel = any(p.art == ART.TITEL for p in positionen)
    aktueller_titel, titel_summe, titel_hat_preise = None, D("0"), False

    def abschluss():
        if hat_titel and aktueller_titel is not None and titel_hat_preise:
            zeilen.append({"art": "zwischensumme", "titel": aktueller_titel, "summe": titel_summe})

    for p in positionen:
        if p.art == ART.TITEL:
            abschluss()
            aktueller_titel, titel_summe, titel_hat_preise = p, D("0"), False
            zeilen.append({"art": "titel", "p": p})
        elif p.art == ART.TEXT:
            zeilen.append({"art": "text", "p": p})
        else:
            if not p.optional:
                titel_summe += p.gesamt
                titel_hat_preise = True
            zeilen.append({"art": "position", "p": p})
    abschluss()
    return zeilen


def kontext(beleg, entwurf=None):
    from .erechnung import steuergruppen
    from .services import mwst_satz, platzhalter_ersetzen

    if entwurf is None:
        entwurf = not beleg.ist_festgeschrieben
    firma = Firma.aktuell()
    kunde, projekt = beleg.kunde, beleg.projekt
    positionen = list(beleg.positionen.all())
    gruppen, _ = steuergruppen(beleg, mwst_prozent=D("0") if firma.kleinunternehmer else mwst_satz())
    optional_summe = sum((p.gesamt for p in positionen if p.optional and p.art in (ART.LEISTUNG, ART.ARTIKEL)), D("0"))
    abschlaege = []
    for a in beleg.abgezogene_abschlaege.order_by("datum", "nummer") if beleg.pk else []:
        abschlaege.append({"beleg": a, "netto": a.netto, "ust": a.ust, "brutto": a.brutto})

    ansprechpartner = beleg.erstellt_von or beleg.festgeschrieben_von
    kette = beleg.kette() if beleg.pk else [beleg]
    angebot = next((b for b in kette if b.typ == T.ANGEBOT and b.nummer and b.pk != beleg.pk), None)
    ab = next((b for b in kette if b.typ == T.AUFTRAGSBESTAETIGUNG and b.nummer and b.pk != beleg.pk), None)

    info = []
    nummer = beleg.nummer or "Entwurf"
    nummer_label = {
        T.ANGEBOT: "Angebot Nr.",
        T.AUFTRAGSBESTAETIGUNG: "Auftrag Nr.",
    }.get(beleg.typ, "Rechnung Nr." if beleg.typ != T.GUTSCHRIFT else "Gutschrift Nr.")
    info.append((nummer_label, nummer))
    info.append(("Datum", beleg.datum.strftime("%d.%m.%Y") if beleg.datum else ""))
    info.append(("Kunden-Nr.", kunde.kundennummer))
    info.append(("Kommission", projekt.nummer))
    if beleg.typ == T.ANGEBOT and beleg.gueltig_bis:
        info.append(("Gültig bis", beleg.gueltig_bis.strftime("%d.%m.%Y")))
    if beleg.ist_rechnung and beleg.typ not in (T.ABSCHLAGSRECHNUNG,):
        if beleg.leistung_von and beleg.leistung_bis:
            info.append(("Leistungszeitraum", f"{beleg.leistung_von:%d.%m.%Y} – {beleg.leistung_bis:%d.%m.%Y}"))
        elif beleg.leistung_bis or beleg.leistung_von:
            info.append(("Leistungsdatum", (beleg.leistung_bis or beleg.leistung_von).strftime("%d.%m.%Y")))
        elif entwurf:
            info.append(("Leistungsdatum", "= Rechnungsdatum"))
    if beleg.typ == T.AUFTRAGSBESTAETIGUNG and angebot:
        info.append(("Ihr Angebot", angebot.nummer))
    if beleg.ist_rechnung and ab:
        info.append(("Auftrag", ab.nummer))
    if beleg.ist_gutschrift_art and beleg.vorgaenger and beleg.vorgaenger.nummer:
        info.append(("Zu Rechnung", f"{beleg.vorgaenger.nummer} vom {beleg.vorgaenger.datum:%d.%m.%Y}"))
    if projekt.externe_referenz:
        info.append(("Ihre Bestellung", projekt.externe_referenz))
    if beleg.ist_rechnung and kunde.ust_id:
        info.append(("Ihre USt-IdNr.", kunde.ust_id))
    if beleg.ist_rechnung and kunde.leitweg_id:
        info.append(("Leitweg-ID", kunde.leitweg_id))

    def text(feld):
        wert = getattr(beleg, feld) or ""
        return platzhalter_ersetzen(wert, beleg) if entwurf else wert

    privat = kunde.typ == kunde.Typ.PRIVAT
    gesamt_leistung = beleg.netto + beleg.bereits_berechnet
    arbeitskosten_ust = None
    if beleg.arbeitskosten_netto:
        satz = D("0") if firma.kleinunternehmer else mwst_satz()
        from .models import runden

        arbeitskosten_ust = runden(beleg.arbeitskosten_netto * satz / 100)

    return {
        "beleg": beleg,
        "firma": firma,
        "kunde": kunde,
        "projekt": projekt,
        "entwurf": entwurf,
        "titel": DOKUMENTTITEL.get(beleg.typ, beleg.get_typ_display()),
        "nummer": nummer,
        "info": info,
        "zeilen": zeilen_aufbauen(positionen),
        "hat_optionale": any(p.optional for p in positionen),
        "optional_summe": optional_summe,
        "steuergruppen": gruppen,
        "gesamt_leistung": gesamt_leistung,
        "abschlaege": abschlaege,
        "einleitung": text("einleitung"),
        "schlusstext": text("schlusstext"),
        "ansprechpartner": ansprechpartner,
        "ansprechpartner_telefon": (getattr(ansprechpartner, "telefon", "") or firma.telefon),
        "ansprechpartner_email": (getattr(ansprechpartner, "email", "") or firma.email),
        "logo": _logo_uri(firma),
        "akzent": firma.akzentfarbe or "#2F4A3F",
        "schrift": schrift_uris(),
        "privat": privat,
        "aufbewahrungshinweis": beleg.ist_rechnung and privat and not beleg.ist_gutschrift_art,
        "arbeitskosten_ust": arbeitskosten_ust,
        "e_rechnung": beleg.ist_rechnung and not entwurf,
        "faellig_am": beleg.faellig_am,
    }


def html_rendern(beleg, entwurf=None):
    return render_to_string("belege/pdf/beleg.html", kontext(beleg, entwurf))


def pdf_erzeugen(beleg, entwurf=None):
    from weasyprint import HTML

    if entwurf is None:
        entwurf = not beleg.ist_festgeschrieben
    html = html_rendern(beleg, entwurf)
    optionen = {}
    if not entwurf and beleg.ist_rechnung:
        optionen["pdf_variant"] = "pdf/a-3b"
    return HTML(string=html, base_url=str(settings.BASE_DIR)).write_pdf(**optionen)
