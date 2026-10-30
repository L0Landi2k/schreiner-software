import pytest


@pytest.fixture
def stammdaten(db):
    from apps.kalkulation import startdaten

    startdaten.einrichten(ausgabe=lambda *a: None)


@pytest.fixture
def benutzer(db):
    from apps.core.models import Benutzer

    def anlegen(rolle="admin", name=None):
        name = name or rolle
        u = Benutzer.objects.create_user(username=name, password="test-passwort-123", rolle=rolle, first_name=name.title())
        return u

    return anlegen


@pytest.fixture
def admin_client(client, benutzer):
    client.force_login(benutzer("admin"))
    return client


@pytest.fixture
def kunde(db):
    from apps.kunden.models import Kunde

    return Kunde.objects.create(anrede="Frau", vorname="Sabine", nachname="Müller", strasse="Lindenweg 4", plz="88212", ort="Ravensburg", telefon="0751 123456", email="s.mueller@example.de")


@pytest.fixture
def projekt(kunde):
    from apps.projekte.models import Projekt

    return Projekt.objects.create(titel="Einbauschrank Flur", kunde=kunde, art="einbau")
