"""Testdaten für Zeiterfassung, Kalender und Mobil."""
from datetime import date, datetime, time
from decimal import Decimal

from django.utils import timezone

from apps.core.models import Benutzer
from apps.core.rechte import matrix_zuruecksetzen
from apps.kunden.models import Kunde
from apps.projekte.models import Projekt

D = Decimal


def benutzer(name, rolle, **kw):
    matrix_zuruecksetzen()
    return Benutzer.objects.create_user(username=name, password="geheim123", rolle=rolle, first_name=name.capitalize(), **kw)


def kunde(**kw):
    daten = dict(vorname="Erika", nachname="Muster", strasse="Lindenweg 4", plz="79100", ort="Freiburg", telefon="0761 12345")
    daten.update(kw)
    return Kunde.objects.create(**daten)


def projekt(k=None, **kw):
    daten = dict(titel="Einbauschrank Flur", kunde=k or kunde(), status=Projekt.Status.AUFTRAG)
    daten.update(kw)
    return Projekt.objects.create(**daten)


def lokal(tag, stunde, minute=0):
    return timezone.make_aware(datetime.combine(tag, time(stunde, minute)))


HEUTE = date(2026, 10, 28)
