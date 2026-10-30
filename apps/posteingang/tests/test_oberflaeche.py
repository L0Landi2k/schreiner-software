"""Rechte, Seiten, Suche und Projektakte."""
from decimal import Decimal as D

import pytest

from apps.posteingang import abgleich, services
from apps.posteingang.models import EingangsMail, Kategorie, Lieferschein, LieferscheinPosition
from apps.posteingang.tests.hilfen import pdf_aus_text

pytestmark = pytest.mark.django_db

SEITEN = ["/posteingang/", "/posteingang/lieferscheine/", "/posteingang/altakten/", "/posteingang/einstellungen/"]


@pytest.fixture
def daten(lieferanten, bedarfe, mail_anlegen, postfach):
    services.standardregeln_anlegen()
    mail = mail_anlegen("sabine.huber@web.de", "Rückfrage Schrank", "Passt Weiß?", postfach=postfach, projekt=bedarfe["a"].projekt, kategorie=Kategorie.KUNDE_LAUFEND, status=EingangsMail.Status.SORTIERT)
    rechnung = mail_anlegen("buchhaltung@kloepfer-holz.de", "Rechnung 1", "", kategorie=Kategorie.EINGANGSRECHNUNG, lieferant=lieferanten["Klöpfer"], projekt=bedarfe["a"].projekt, status=EingangsMail.Status.SORTIERT)
    pruefen = mail_anlegen("x@y.de", "Unklar", "", kategorie=Kategorie.PRUEFEN, status=EingangsMail.Status.PRUEFEN, vorschlag=Kategorie.WARTUNG)
    dok, _ = services.dokument_speichern(pdf_aus_text("LS-1"), "ls.pdf", "application/pdf", "lieferschein")
    ls = Lieferschein.objects.create(lieferant=lieferanten["Klöpfer"], nummer="LS-1", dokument=dok, status=Lieferschein.Status.PRUEFEN)
    LieferscheinPosition.objects.create(lieferschein=ls, artikelnummer="EG-W980-19", bezeichnung="Spanplatte W980", menge=D("5"), einheit="Stk")
    abgleich.vorschlagen(ls)
    return {"mail": mail, "rechnung": rechnung, "pruefen": pruefen, "ls": ls}


def test_monteur_bekommt_403(client, monteur, daten):
    client.force_login(monteur)
    for url in SEITEN + [f"/posteingang/mail/{daten['mail'].pk}/", f"/posteingang/lieferscheine/{daten['ls'].pk}/"]:
        assert client.get(url).status_code == 403, url
    assert client.post(f"/posteingang/mail/{daten['mail'].pk}/kategorie/", {"kategorie": "werbung"}).status_code == 403


def test_werkstatt_sieht_aber_aendert_keine_mails_und_keine_preise(client, werkstatt, daten):
    client.force_login(werkstatt)
    assert client.get("/posteingang/").status_code == 200
    assert client.get(f"/posteingang/mail/{daten['rechnung'].pk}/").status_code == 403  # Einkaufspreise
    assert client.post(f"/posteingang/mail/{daten['pruefen'].pk}/kategorie/", {"kategorie": "wartung"}).status_code == 403
    assert client.get("/posteingang/einstellungen/").status_code == 403
    assert "Rechnung 1" not in client.get("/posteingang/?k=alle").content.decode()


def test_admin_sieht_alle_seiten(client, admin, daten):
    client.force_login(admin)
    for url in SEITEN + [
        f"/posteingang/mail/{daten['mail'].pk}/", f"/posteingang/mail/{daten['rechnung'].pk}/", f"/posteingang/lieferscheine/{daten['ls'].pk}/",
        "/posteingang/einstellungen/postfach/neu/", "/posteingang/?k=pruefen", "/posteingang/?q=Schrank",
    ]:
        antwort = client.get(url)
        assert antwort.status_code == 200, url
    assert "Unklar" in client.get("/posteingang/").content.decode()


def test_vorschlag_uebernehmen_per_htmx_lernt_regel(client, admin, daten):
    client.force_login(admin)
    antwort = client.post(f"/posteingang/mail/{daten['pruefen'].pk}/kategorie/", {"kategorie": "wartung", "lernen": "absender"}, HTTP_HX_REQUEST="true")
    assert antwort.status_code == 200 and "HX-Trigger" in antwort
    daten["pruefen"].refresh_from_db()
    assert daten["pruefen"].kategorie == Kategorie.WARTUNG
    from apps.posteingang.models import Sortierregel

    assert Sortierregel.objects.filter(absender="x@y.de", kategorie="wartung").exists()


def test_lieferschein_bestaetigen_ueber_oberflaeche(client, admin, daten, bedarfe):
    client.force_login(admin)
    antwort = client.post(f"/posteingang/lieferscheine/{daten['ls'].pk}/bestaetigen/")
    assert antwort.status_code in (200, 302)
    bedarfe["a"].refresh_from_db()
    assert bedarfe["a"].geliefert_menge == D("3")


def test_suche_findet_mail_und_lieferschein(daten):
    from apps.core.models import SuchEintrag

    eintrag = SuchEintrag.objects.get(typ="mail", objekt_id=daten["mail"].pk)
    assert eintrag.projekt_id == daten["mail"].projekt_id and eintrag.url.endswith(f"/mail/{daten['mail'].pk}/")
    assert SuchEintrag.objects.filter(typ="lieferschein", objekt_id=daten["ls"].pk).exists()


def test_akte_zeigt_mails_rechte_beachtet(admin, werkstatt, monteur, daten):
    from apps.projekte import akte

    projekt = daten["mail"].projekt
    titel = [e["titel"] for e in akte.eintraege(projekt, admin, "mail")]
    assert "Rückfrage Schrank" in titel and "Rechnung 1" in titel
    titel_werkstatt = [e["titel"] for e in akte.eintraege(projekt, werkstatt, "mail")]
    assert "Rückfrage Schrank" in titel_werkstatt and "Rechnung 1" not in titel_werkstatt
    assert akte.eintraege(projekt, monteur, "mail") == []


def test_dashboard_zaehler_importierbar(daten):
    from apps.posteingang.services import zu_pruefen_anzahl

    assert zu_pruefen_anzahl() == 2  # eine Mail + ein Lieferschein mit Vorschlag
