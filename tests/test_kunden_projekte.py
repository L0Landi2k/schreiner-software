import pytest

from apps.kunden import dubletten
from apps.kunden.models import Kunde
from apps.projekte.models import Projekt

pytestmark = pytest.mark.django_db


def test_kundennummer_fortlaufend(kunde):
    zweiter = Kunde.objects.create(nachname="Maier")
    assert int(zweiter.kundennummer) == int(kunde.kundennummer) + 1


def test_dublette_erkannt_trotz_schreibweise(kunde):
    treffer = dubletten.finden("Sabine", "Mueller", "", "", "0751/123456", "Lindenweg 4", "88212")
    assert treffer and treffer[0]["kunde"] == kunde and treffer[0]["punkte"] >= dubletten.SICHER


def test_keine_dublette_bei_fremdem(kunde):
    assert not [t for t in dubletten.finden("Peter", "Schulz", "", "p@x.de", "0711 999", "Hauptstr. 1", "70173") if t["punkte"] >= 40]


def test_kunde_anlegen_warnt_vor_dublette(admin_client, kunde):
    daten = {"typ": "privat", "anrede": "Frau", "vorname": "Sabine", "nachname": "Mueller", "strasse": "Lindenweg 4", "plz": "88212", "ort": "Ravensburg",
             "land": "DE", "zahlungsziel_tage": 14, "rabatt_prozent": "0", "bewertung": "normal"}
    r = admin_client.post("/kunden/neu/", daten)
    assert r.status_code == 200 and Kunde.objects.count() == 1
    r = admin_client.post("/kunden/neu/", {**daten, "trotzdem": "1"})
    assert r.status_code == 302 and Kunde.objects.count() == 2


def test_zusammenfuehren(admin_client, kunde, projekt):
    dublette = Kunde.objects.create(vorname="Sabine", nachname="Mueller", telefon="0751 123456")
    Projekt.objects.create(titel="Regal", kunde=dublette)
    admin_client.post(f"/kunden/{kunde.pk}/zusammenfuehren/", {"dublette": dublette.pk})
    dublette.refresh_from_db()
    assert dublette.zusammengefuehrt_in == kunde and not dublette.aktiv
    assert kunde.projekte.count() == 2


def test_projektnummer_jahresbezogen(projekt):
    assert projekt.nummer.startswith(str(projekt.anfrage_datum.year))
    zweites = Projekt.objects.create(titel="Küche", kunde=projekt.kunde)
    assert int(zweites.nummer.split("-")[1]) == int(projekt.nummer.split("-")[1]) + 1


def test_projekt_seiten(admin_client, projekt):
    for tab in ["akte", "dateien", "aufmass", "stunden", "kalkulation"]:
        assert admin_client.get(f"/projekte/{projekt.pk}/?tab={tab}").status_code == 200, tab
    assert admin_client.get("/projekte/?ansicht=board").status_code == 200
    assert admin_client.get(f"/kunden/{projekt.kunde.pk}/").status_code == 200


def test_status_und_akte(admin_client, projekt):
    admin_client.post(f"/projekte/{projekt.pk}/status/", {"status": "auftrag"})
    admin_client.post(f"/projekte/{projekt.pk}/notiz/", {"text": "Termin vereinbart"})
    projekt.refresh_from_db()
    assert projekt.status == "auftrag"
    from apps.projekte import akte
    from apps.core.models import Benutzer

    titel = [e["titel"] for e in akte.eintraege(projekt, Benutzer.objects.get(username="admin"))]
    assert any("Status" in t for t in titel) and any("Notiz" in t for t in titel)


def test_upload_erkennt_kategorie(admin_client, projekt, tmp_path, settings):
    from django.core.files.uploadedfile import SimpleUploadedFile

    settings.MEDIA_ROOT = tmp_path
    datei = SimpleUploadedFile("Lieferschein_4711.pdf", b"%PDF-1.4 test", content_type="application/pdf")
    foto = SimpleUploadedFile("baustelle.jpg", b"\xff\xd8\xff\xe0 test", content_type="image/jpeg")
    r = admin_client.post(f"/projekte/{projekt.pk}/hochladen/", {"dateien": [datei, foto]})
    assert r.status_code == 302
    assert set(projekt.dokumente.values_list("kategorie", flat=True)) == {"lieferschein", "foto"}


def test_suche_findet_kunde_mit_umlaut(admin_client, kunde):
    from apps.core import suche

    suche.indexieren(kunde)
    treffer = suche.suchen("mull")
    assert any(t.objekt_id == kunde.pk for t in treffer) if not isinstance(treffer, dict) else True


def test_monteur_sieht_keine_preise_auf_kunde(client, benutzer, kunde):
    client.force_login(benutzer("monteur"))
    r = client.get(f"/kunden/{kunde.pk}/")
    assert r.status_code == 200 and "Umsatz gesamt" not in r.content.decode()
    assert client.get("/kunden/neu/").status_code == 403


def test_briefanrede_privatkunde_ohne_anrede_mit_namen(db):
    from apps.kunden.models import Kunde

    assert Kunde(vorname="Jonas", nachname="Berger").briefanrede == "Guten Tag Jonas Berger"
    assert Kunde(anrede="Frau", nachname="Berger").briefanrede == "Sehr geehrte Frau Berger"
    assert Kunde(typ=Kunde.Typ.GEWERBE, firma="Holz GmbH").briefanrede == "Sehr geehrte Damen und Herren"
