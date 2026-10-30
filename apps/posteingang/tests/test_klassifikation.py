"""Regeln, Kontext und KI-Klassifikation (KI gemockt)."""
from decimal import Decimal as D
from unittest import mock

import pytest

from apps.core.ki import KINichtVerfuegbar
from apps.posteingang import services
from apps.posteingang.models import EingangsMail, Kategorie, Sortierregel

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def regeln():
    services.standardregeln_anlegen()


def test_stichwort_und_lieferant_sortieren_sicher(lieferanten, mail_anlegen):
    mail = mail_anlegen("versand@kloepfer-holz.de", "Lieferschein 778812 zu Ihrer Bestellung")
    erg = services.klassifizieren(mail)
    assert erg.kategorie == Kategorie.LIEFERSCHEIN
    assert erg.konfidenz >= D("0.90")
    assert "Lieferant Klöpfer" in erg.begruendung


def test_rechnung_von_kunde_wird_nicht_als_eingangsrechnung_sortiert(kunden, mail_anlegen):
    # Ein Kunde schreibt „Rechnung“ – das ist keine Lieferantenrechnung
    mail = mail_anlegen("t.maier@gmx.de", "Frage zur Rechnung")
    erg = services.klassifizieren(mail)
    assert erg.kategorie != Kategorie.EINGANGSRECHNUNG


def test_newsletter_kopfzeile_ist_werbung(mail_anlegen):
    mail = mail_anlegen("news@holzhandel.de", "Neuigkeiten im Herbst", kopfzeilen={"list-unsubscribe": "<mailto:a@b>"})
    erg = services.klassifizieren(mail)
    assert erg.kategorie == Kategorie.WERBUNG


def test_ohne_ki_und_ohne_regel_pruefen(mail_anlegen):
    mail = mail_anlegen("unbekannt@firma-xy.de", "Kurze Frage", "Hallo, wie geht es?")
    erg = services.klassifizieren(mail)
    assert erg.kategorie == Kategorie.PRUEFEN


def test_projektnummer_im_betreff_ordnet_projekt_zu(projekte, mail_anlegen):
    p = projekte["a"]
    mail = mail_anlegen("architekt@planer.de", f"Pläne zu {p.nummer}", "anbei")
    k = services.kontext_erkennen(mail)
    erg = services.klassifizieren(mail, k)
    services.ergebnis_anwenden(mail, erg, k)
    assert mail.projekt == p
    assert mail.kategorie == Kategorie.KUNDE_LAUFEND


def test_kunde_per_email_erkannt(projekte, mail_anlegen):
    mail = mail_anlegen("Sabine.Huber@web.de", "Termin", "Passt Dienstag?")
    k = services.kontext_erkennen(mail)
    assert k.kunde.nachname == "Huber"
    assert k.projekt == projekte["a"]


def test_gelernte_absenderregel_schlaegt_stichwort(admin, mail_anlegen):
    mail = mail_anlegen("info@hersteller.de", "Newsletter Oktober")
    assert services.klassifizieren(mail).kategorie == Kategorie.WERBUNG
    ergebnis = services.kategorie_setzen(mail, Kategorie.LIEFERANTENANGEBOT, admin, lernen="absender")
    regel = ergebnis["regel"]
    assert regel.quelle == Sortierregel.Quelle.GELERNT and regel.absender == "info@hersteller.de"
    zweite = mail_anlegen("info@hersteller.de", "Newsletter November")
    erg = services.klassifizieren(zweite)
    assert erg.kategorie == Kategorie.LIEFERANTENANGEBOT
    assert erg.regel == regel


def test_umsortieren_nimmt_gleichartige_pruefen_mails_mit(admin, mail_anlegen):
    a = mail_anlegen("buero@kanzlei.de", "Unterlagen", status=EingangsMail.Status.PRUEFEN, kategorie=Kategorie.PRUEFEN)
    b = mail_anlegen("buero@kanzlei.de", "Noch was", status=EingangsMail.Status.PRUEFEN, kategorie=Kategorie.PRUEFEN)
    ergebnis = services.kategorie_setzen(a, Kategorie.SONSTIGES, admin, lernen="domain")
    assert ergebnis["regel"].domain == "kanzlei.de"
    assert ergebnis["weitere"] == 1
    b.refresh_from_db()
    assert b.kategorie == Kategorie.SONSTIGES


def test_freemail_domain_wird_nicht_als_domain_gelernt(admin, mail_anlegen):
    mail = mail_anlegen("max@gmail.com", "Hallo")
    regel = services.regel_lernen(mail, Kategorie.KUNDENANFRAGE, "domain", admin)
    assert regel.domain == "" and regel.absender == "max@gmail.com"


def _ki_antwort(kategorie, sicherheit, **anfrage):
    return {"kategorie": kategorie, "sicherheit": sicherheit, "begruendung": "Test", "projektnummer": "", "anfrage": anfrage}


def test_ki_klassifiziert_unklare_mail(mail_anlegen):
    mail = mail_anlegen("julia@t-online.de", "Einbauschrank Dachschräge", "Können Sie uns einen Schrank bauen?")
    antwort = _ki_antwort("kundenanfrage", 0.93, vorname="Julia", nachname="Schneider", telefon="07661 4455")
    with mock.patch("apps.core.ki.anfragen", return_value=antwort) as ki:
        erg = services.klassifizieren(mail)
    assert erg.kategorie == Kategorie.KUNDENANFRAGE
    assert erg.quelle == EingangsMail.Quelle.KI
    assert erg.daten["anfrage"]["nachname"] == "Schneider"
    aufruf = ki.call_args
    assert aufruf.kwargs["aufwand"] == "low"
    assert aufruf.kwargs["schema"]["properties"]["kategorie"]["enum"]


def test_ki_unsicher_landet_in_pruefen_mit_vorschlag(mail_anlegen):
    mail = mail_anlegen("x@firma.de", "Hallo", "unklar")
    with mock.patch("apps.core.ki.anfragen", return_value=_ki_antwort("wartung", 0.5)):
        erg = services.klassifizieren(mail)
    assert erg.kategorie == Kategorie.PRUEFEN
    assert erg.vorschlag == "wartung"


def test_ki_wird_bei_sicherer_regel_nicht_gefragt(lieferanten, mail_anlegen):
    mail = mail_anlegen("verkauf@seefelder.de", "Auftragsbestätigung 4711")
    with mock.patch("apps.core.ki.anfragen") as ki:
        erg = services.klassifizieren(mail)
    ki.assert_not_called()
    assert erg.kategorie == Kategorie.AUFTRAGSBESTAETIGUNG


def test_ki_nicht_verfuegbar_faellt_auf_regel_zurueck(mail_anlegen):
    mail = mail_anlegen("x@firma.de", "Reparatur Tür", "klemmt")
    with mock.patch("apps.core.ki.anfragen", side_effect=KINichtVerfuegbar("Budget")):
        erg = services.klassifizieren(mail)
    assert erg.kategorie == Kategorie.PRUEFEN
    assert erg.vorschlag == Kategorie.WARTUNG


def test_zu_pruefen_anzahl(mail_anlegen):
    mail_anlegen("a@b.de", "1", status=EingangsMail.Status.PRUEFEN)
    mail_anlegen("a@b.de", "2", status=EingangsMail.Status.SORTIERT)
    assert services.zu_pruefen_anzahl() == 1
