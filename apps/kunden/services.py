from decimal import Decimal

from django.db import transaction
from django.db.models import Count, Max, Q, Sum

from apps.core.audit import protokollieren

from .models import Kunde


def umsatz_je_kunde(jahr=None):
    """Netto-Umsatz aus festgeschriebenen Rechnungen (ohne Stornos gegenrechnen)."""
    from apps.belege.models import Beleg

    qs = Beleg.objects.filter(typ__in=Beleg.RECHNUNGSTYPEN, festgeschrieben__isnull=False).exclude(status=Beleg.Status.STORNIERT)
    if jahr:
        qs = qs.filter(datum__year=jahr)
    return {z["kunde_id"]: z["s"] or Decimal("0") for z in qs.values("kunde_id").annotate(s=Sum("netto"))}


def kunden_kennzahlen(kunde):
    from apps.belege.models import Beleg

    rechnungen = Beleg.objects.filter(kunde=kunde, typ__in=Beleg.RECHNUNGSTYPEN, festgeschrieben__isnull=False).exclude(status=Beleg.Status.STORNIERT)
    je_jahr = list(rechnungen.values("datum__year").annotate(s=Sum("netto")).order_by("-datum__year"))
    angebote = Beleg.objects.filter(kunde=kunde, typ=Beleg.Typ.ANGEBOT)
    angenommen = angebote.filter(status=Beleg.Status.ANGENOMMEN).count()
    entschieden = angebote.filter(status__in=[Beleg.Status.ANGENOMMEN, Beleg.Status.ABGELEHNT]).count()
    return {
        "umsatz_gesamt": rechnungen.aggregate(s=Sum("netto"))["s"] or Decimal("0"),
        "umsatz_je_jahr": je_jahr,
        "offen_brutto": rechnungen.filter(status=Beleg.Status.OFFEN).aggregate(s=Sum("brutto"))["s"] or Decimal("0"),
        "offene_angebote": angebote.filter(status=Beleg.Status.OFFEN).order_by("-datum"),
        "quote": int(angenommen / entschieden * 100) if entschieden else None,
        "letzte_rechnung": rechnungen.aggregate(m=Max("datum"))["m"],
    }


@transaction.atomic
def zusammenfuehren(haupt: Kunde, dublette: Kunde, user=None):
    """Verschiebt alles von ``dublette`` auf ``haupt`` und deaktiviert die Dublette."""
    if haupt.pk == dublette.pk:
        raise ValueError("Ein Kunde kann nicht mit sich selbst zusammengeführt werden.")
    from apps.belege.models import Beleg
    from apps.projekte.models import Dokument, Notiz, Projekt

    zaehler = {
        "projekte": Projekt.objects.filter(kunde=dublette).update(kunde=haupt),
        "dokumente": Dokument.objects.filter(kunde=dublette).update(kunde=haupt),
        "notizen": Notiz.objects.filter(kunde=dublette).update(kunde=haupt),
        "ansprechpartner": dublette.ansprechpartner.update(kunde=haupt),
        "adressen": dublette.adressen.update(kunde=haupt),
    }
    # Belege behalten ihre Empfänger-Momentaufnahme, zeigen aber auf den Hauptkunden
    zaehler["belege"] = Beleg.objects.filter(kunde=dublette).update(kunde=haupt)
    try:
        from apps.zeiterfassung.models import Wartungsvertrag

        Wartungsvertrag.objects.filter(kunde=dublette).update(kunde=haupt)
    except Exception:
        pass
    # Leere Felder des Hauptkunden aus der Dublette ergänzen
    for feld in ["telefon", "mobil", "email", "website", "ust_id", "strasse", "plz", "ort", "firma", "vorname"]:
        if not getattr(haupt, feld) and getattr(dublette, feld):
            setattr(haupt, feld, getattr(dublette, feld))
    if dublette.notizen:
        haupt.notizen = (haupt.notizen + "\n\n" if haupt.notizen else "") + f"Aus {dublette.kundennummer}: {dublette.notizen}"
    haupt.schlagworte.add(*dublette.schlagworte.all())
    haupt.save()
    dublette.aktiv = False
    dublette.zusammengefuehrt_in = haupt
    dublette.save()
    protokollieren("zusammengefuehrt", haupt, {"dublette": dublette.kundennummer, **zaehler}, benutzer=user)
    # .update() löst keine Signale aus: Suchindex der umgehängten Objekte selbst erneuern
    from apps.core import suche

    for obj in list(Projekt.objects.filter(kunde=haupt)) + list(Dokument.objects.filter(kunde=haupt)) + list(Beleg.objects.filter(kunde=haupt)):
        suche.indexieren(obj)
    return zaehler


def liste_annotiert(qs):
    return qs.annotate(
        anzahl_projekte=Count("projekte", distinct=True),
        offene_projekte=Count("projekte", filter=Q(projekte__status__in=["anfrage", "angebot", "auftrag", "fertigung", "montage", "abrechnung"]), distinct=True),
        letztes_projekt=Max("projekte__angelegt"),
    )
