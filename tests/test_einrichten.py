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
