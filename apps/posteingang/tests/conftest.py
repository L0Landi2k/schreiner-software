from decimal import Decimal as D

import pytest
from django.core.cache import cache

from apps.posteingang.models import EingangsMail, Postfach
from apps.posteingang.tests.hilfen import GraphAttrappe


@pytest.fixture(autouse=True)
def _umgebung(settings, tmp_path):
    settings.MEDIA_ROOT = str(tmp_path / "media")
    settings.ANTHROPIC_API_KEY = ""
    settings.M365_TENANT_ID = settings.M365_CLIENT_ID = settings.M365_CLIENT_SECRET = ""
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def admin(db):
    from apps.core.models import Benutzer

    return Benutzer.objects.create_superuser("chef", "chef@example.com", "pw-chef-123", rolle="admin", first_name="Andrea", last_name="Chef")


@pytest.fixture
def monteur(db):
    from apps.core.models import Benutzer

    return Benutzer.objects.create_user("monti", "monti@example.com", "pw-monti-123", rolle="monteur")


@pytest.fixture
def werkstatt(db):
    from apps.core.models import Benutzer

    return Benutzer.objects.create_user("werk", "werk@example.com", "pw-werk-123", rolle="werkstatt")


@pytest.fixture
def lieferanten(db):
    from apps.kalkulation.models import Lieferant

    werte = {}
    for name, kurz, domain in [
        ("Klöpfer Holz GmbH", "Klöpfer", "kloepfer-holz.de"),
        ("Roggemann GmbH", "Roggemann", "roggemann.de"),
        ("Seefelder GmbH", "Seefelder", "seefelder.de"),
        ("Adolf Würth GmbH", "Würth", "wuerth.de"),
    ]:
        werte[kurz] = Lieferant.objects.create(name=name, kurzname=kurz, mail_domains=domain)
    return werte


@pytest.fixture
def kunden(db):
    from apps.kunden.models import Kunde

    huber = Kunde.objects.create(anrede="Frau", vorname="Sabine", nachname="Huber", strasse="Lindenstraße 12", plz="79098", ort="Freiburg", telefon="0761 123456", email="sabine.huber@web.de")
    maier = Kunde.objects.create(anrede="Herr", vorname="Thomas", nachname="Maier", strasse="Am Bach 3", plz="79100", ort="Freiburg", email="t.maier@gmx.de")
    return {"huber": huber, "maier": maier}


@pytest.fixture
def projekte(kunden):
    from apps.projekte.models import Projekt

    a = Projekt.objects.create(titel="Einbauschrank Flur", kunde=kunden["huber"], status="auftrag")
    b = Projekt.objects.create(titel="Küche Neubau", kunde=kunden["maier"], status="auftrag")
    return {"a": a, "b": b}


@pytest.fixture
def bedarfe(projekte, lieferanten):
    """Projekt A braucht 3, Projekt B 2 weiße Platten W980."""
    from apps.kalkulation.models import Materialbedarf

    kl = lieferanten["Klöpfer"]
    a = Materialbedarf.objects.create(projekt=projekte["a"], bezeichnung="Spanplatte melaminbeschichtet 19 mm", dekor="W980 Platinweiß", artikelnummer="EG-W980-19", lieferant=kl, menge=D("3"), einheit="Stk", status="bestellt")
    b = Materialbedarf.objects.create(projekt=projekte["b"], bezeichnung="Spanplatte melaminbeschichtet 19 mm", dekor="W980 Platinweiß", artikelnummer="EG-W980-19", lieferant=kl, menge=D("2"), einheit="Stk", status="offen")
    andere = Materialbedarf.objects.create(projekt=projekte["b"], bezeichnung="Eiche Leimholz 26 mm", dekor="Eiche", artikelnummer="LH-EI-26", menge=D("2.4"), einheit="m²", status="offen")
    return {"a": a, "b": b, "andere": andere}


@pytest.fixture
def postfach(db):
    return Postfach.objects.create(name="Info", adresse="info@schreinerei-muster.de")


@pytest.fixture
def graph():
    return GraphAttrappe()


@pytest.fixture
def mail_anlegen(db):
    zaehler = {"n": 0}

    def anlegen(absender="jemand@example.com", betreff="Hallo", text="", **kw):
        zaehler["n"] += 1
        return EingangsMail.objects.create(internet_message_id=f"<t{zaehler['n']}@test>", absender=absender, betreff=betreff, text=text, **kw)

    return anlegen
