"""KI-gelesene Inhalte ändern Geschäftsdaten nur nach Bestätigung (oder bei deterministischer Zuordnung)."""
from datetime import date
from unittest import mock

import pytest
from django.urls import reverse

from apps.posteingang import services
from apps.posteingang.models import EingangsMail, Kategorie

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def regeln():
    services.standardregeln_anlegen()


@pytest.fixture
def bestellung(lieferanten, projekte):
    from apps.kalkulation.models import Bestellung

    return Bestellung.objects.create(lieferant=lieferanten["Klöpfer"], projekt=projekte["a"], status=Bestellung.Status.BESTELLT)


def _ki_antwort(kategorie, sicherheit, projektnummer=""):
    return {"kategorie": kategorie, "sicherheit": sicherheit, "begruendung": "Test", "projektnummer": projektnummer, "anfrage": {}}


def _ab_mail(mail_anlegen, betreff, text=""):
    return mail_anlegen("auftrag@kloepfer-holz.de", betreff, text, kategorie=Kategorie.AUFTRAGSBESTAETIGUNG)


def _ab_lesen(mail, liefertermin="2026-11-20", **weitere):
    """Wie nach dem Abruf: Kontext übernehmen, dann die AB „per KI“ auslesen."""
    k = services.kontext_erkennen(mail)
    mail.lieferant = k.lieferant
    mail.bestellung = k.bestellung
    mail.save()
    with mock.patch.object(services, "_ki_beleg", return_value={"nummer": "AB-55", "liefertermin": liefertermin, **weitere}):
        services._ab_verarbeiten(mail)
    mail.refresh_from_db()
    return mail


def test_ki_projektnummer_nur_als_vorschlag(projekte, mail_anlegen, admin, client):
    p = projekte["a"]
    mail = mail_anlegen("unbekannt@example.net", "Frage zu unserem Schrank", "Kommission Nr. 1 aus diesem Jahr – passt der Termin?")
    with mock.patch("apps.core.ki.anfragen", return_value=_ki_antwort("kunde_laufend", 0.95, projektnummer=p.nummer)):
        erg = services.klassifizieren(mail)
    services.ergebnis_anwenden(mail, erg, services.kontext_erkennen(mail))
    mail.save()
    mail.refresh_from_db()
    assert mail.projekt_id is None
    assert mail.daten["projekt_vorschlag"]["id"] == p.pk
    # Mail-Detail zeigt den Vorschlag mit „Übernehmen“
    client.force_login(admin)
    seite = client.get(reverse("posteingang:mail", args=[mail.pk])).content.decode()
    assert "Vorschlag – bitte bestätigen" in seite and "Übernehmen" in seite
    r = client.post(reverse("posteingang:mail_vorschlag", args=[mail.pk]), {"art": "projekt", "aktion": "uebernehmen"})
    assert r.status_code == 302
    mail.refresh_from_db()
    assert mail.projekt == p and "projekt_vorschlag" not in mail.daten


def test_ki_projektnummer_mit_belegtem_absender_und_betreff_automatisch(projekte, kunden, mail_anlegen):
    p = projekte["a"]
    mail = mail_anlegen("sabine.huber@web.de", f"AW: Schrank {p.nummer}", "Danke!")
    k = services.kontext_erkennen(mail)
    erg = services.Ergebnis(Kategorie.KUNDE_LAUFEND, services.D("0.95"), "KI", quelle=EingangsMail.Quelle.KI, daten={"projektnummer": p.nummer})
    k.projekt = None  # nur die KI-Nummer zählt hier
    services.ergebnis_anwenden(mail, erg, k)
    assert mail.projekt == p and "projekt_vorschlag" not in mail.daten


def test_ab_ohne_belegte_zuordnung_aendert_bestellung_nicht(bestellung, mail_anlegen, admin, client):
    from apps.kalkulation.models import Bestellung

    # Bestellnummer nur im Text (bzw. von der KI gelesen), nicht im Betreff
    mail = _ab_lesen(_ab_mail(mail_anlegen, "Ihre Bestellung", f"Wir bestätigen {bestellung.nummer}."), bestellnummer=bestellung.nummer)
    bestellung.refresh_from_db()
    assert bestellung.status == Bestellung.Status.BESTELLT and bestellung.liefertermin is None
    vorschlag = mail.daten["ab"]["vorschlag"]
    assert vorschlag["bestellung_id"] == bestellung.pk and vorschlag["liefertermin"] == "2026-11-20"
    assert not mail.daten["ab"].get("uebernommen")
    client.force_login(admin)
    seite = client.get(reverse("posteingang:mail", args=[mail.pk])).content.decode()
    assert "Vorschlag – bitte prüfen" in seite
    r = client.post(reverse("posteingang:mail_vorschlag", args=[mail.pk]), {"art": "ab", "aktion": "uebernehmen"})
    assert r.status_code == 302
    bestellung.refresh_from_db()
    mail.refresh_from_db()
    assert bestellung.status == Bestellung.Status.BESTAETIGT and bestellung.liefertermin == date(2026, 11, 20)
    assert mail.bestellung == bestellung and mail.projekt == bestellung.projekt
    assert mail.daten["ab"]["uebernommen"] and "vorschlag" not in mail.daten["ab"]


def test_ab_vorschlag_verwerfen(bestellung, mail_anlegen, admin, client):
    mail = _ab_lesen(_ab_mail(mail_anlegen, "Auftragsbestätigung", "ohne Nummer"), bestellnummer=bestellung.nummer)
    assert "vorschlag" in mail.daten["ab"]
    client.force_login(admin)
    client.post(reverse("posteingang:mail_vorschlag", args=[mail.pk]), {"art": "ab", "aktion": "verwerfen"})
    mail.refresh_from_db()
    bestellung.refresh_from_db()
    assert "vorschlag" not in mail.daten["ab"] and bestellung.liefertermin is None


def test_ab_mit_lieferant_und_bestellnummer_im_betreff_automatisch(bestellung, mail_anlegen):
    from apps.kalkulation.models import Bestellung

    mail = _ab_lesen(_ab_mail(mail_anlegen, f"Auftragsbestätigung zu {bestellung.nummer}"))
    bestellung.refresh_from_db()
    assert bestellung.status == Bestellung.Status.BESTAETIGT and bestellung.liefertermin == date(2026, 11, 20)
    assert mail.daten["ab"]["uebernommen"] and mail.daten["ab"]["automatisch"]
    assert mail.bestellung == bestellung


def test_ab_fremder_absender_mit_bestellnummer_im_betreff_nur_vorschlag(bestellung, mail_anlegen):
    mail = mail_anlegen("info@irgendwer.example", f"AB {bestellung.nummer}", "", kategorie=Kategorie.AUFTRAGSBESTAETIGUNG)
    mail = _ab_lesen(mail)
    bestellung.refresh_from_db()
    assert bestellung.liefertermin is None and mail.daten["ab"]["vorschlag"]["bestellung_id"] == bestellung.pk


def test_vorschlag_uebernehmen_braucht_recht(bestellung, mail_anlegen, werkstatt, client):
    mail = _ab_lesen(_ab_mail(mail_anlegen, "Auftragsbestätigung", "ohne Nummer"), bestellnummer=bestellung.nummer)
    client.force_login(werkstatt)
    r = client.post(reverse("posteingang:mail_vorschlag", args=[mail.pk]), {"art": "ab", "aktion": "uebernehmen"})
    assert r.status_code in (302, 403)
    bestellung.refresh_from_db()
    assert bestellung.liefertermin is None


def test_ki_gelesene_rechnung_ordnet_nur_vorschlag_zu(projekte, lieferanten, mail_anlegen):
    p = projekte["a"]
    mail = mail_anlegen("buchhaltung@kloepfer-holz.de", "Rechnung 4711", "", kategorie=Kategorie.EINGANGSRECHNUNG, lieferant=lieferanten["Klöpfer"])
    with mock.patch.object(services, "_ki_beleg", return_value={"nummer": "4711", "kommission": p.nummer}):
        services._rechnung_verarbeiten(mail)
    mail.refresh_from_db()
    assert mail.projekt_id is None and mail.daten["projekt_vorschlag"]["id"] == p.pk
