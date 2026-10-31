import pytest
from django.core.management import call_command

pytestmark = pytest.mark.django_db


def test_frische_installation_mit_demo(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    from apps.belege.models import Beleg
    from apps.kalender.models import Termin
    from apps.kunden.models import Kunde
    from apps.zeiterfassung.models import Zeiteintrag

    call_command("plattform_einrichten", "--demo")
    assert Kunde.objects.filter(importiert_aus="Demo").count() == 6
    assert Termin.objects.count() >= 4
    assert Zeiteintrag.objects.count() >= 4
    angebot = Beleg.objects.get(typ="angebot")
    assert angebot.nummer and angebot.netto > 0
    # zweiter Lauf legt nichts doppelt an
    call_command("plattform_einrichten", "--demo")
    assert Kunde.objects.filter(importiert_aus="Demo").count() == 6
    assert Beleg.objects.filter(typ="angebot").count() == 1


def test_erste_schritte_fuehren_durch_die_einrichtung(admin_client, benutzer, kunde):
    seite = admin_client.get("/start/").content.decode()
    assert "Erste Schritte" in seite
    assert "Kunden übernehmen" in seite and "Firmendaten eintragen" in seite
    # Kunde ist schon da → Schritt erledigt
    assert "1 von 6 erledigt" in seite
    # Monteure und Werkstatt sehen die Karte nicht
    monteur = benutzer("monteur")
    admin_client.force_login(monteur)
    assert "Erste Schritte" not in admin_client.get("/start/").content.decode()
