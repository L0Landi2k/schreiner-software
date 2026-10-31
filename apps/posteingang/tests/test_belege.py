"""Lieferschein-Abgleich (inkl. Aufteilung), E-Rechnung, Altakten-Übernahme."""
from decimal import Decimal as D
from unittest import mock

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse

from apps.posteingang import abgleich, altakten, belege, services
from apps.posteingang.models import AltaktenSeite, EingangsMail, Kategorie, Lieferschein, LieferscheinPosition, LieferscheinZuordnung
from apps.posteingang.tests.hilfen import GraphAttrappe, bild_jpeg, cii_xml, graph_nachricht, pdf_aus_text, zugferd_pdf

pytestmark = pytest.mark.django_db


def _lieferschein(lieferant, **kw):
    dok, _ = services.dokument_speichern(pdf_aus_text(f"Lieferschein {kw.get('nummer', 'LS-1')}"), "ls.pdf", "application/pdf", "lieferschein")
    return Lieferschein.objects.create(lieferant=lieferant, dokument=dok, status=Lieferschein.Status.PRUEFEN, **kw)


def test_sammellieferschein_5_platten_werden_3_und_2_aufgeteilt(lieferanten, bedarfe, admin):
    ls = _lieferschein(lieferanten["Klöpfer"], nummer="LS-778812")
    pos = LieferscheinPosition.objects.create(lieferschein=ls, artikelnummer="EG-W980-19", bezeichnung="Spanplatte W980 Platinweiß 19 mm", dekor="W980", menge=D("5"), einheit="Stk")
    assert abgleich.vorschlagen(ls) == 2
    ls.refresh_from_db()
    assert ls.status == Lieferschein.Status.VORGESCHLAGEN
    verteilung = {z.projekt_id: z.menge for z in pos.zuordnungen.all()}
    assert verteilung == {bedarfe["a"].projekt_id: D("3"), bedarfe["b"].projekt_id: D("2")}
    # Nichts ist gebucht, solange kein Mensch bestätigt
    bedarfe["a"].refresh_from_db()
    assert bedarfe["a"].geliefert_menge == 0

    assert abgleich.bestaetigen(ls, admin) == 2
    for schluessel in ("a", "b"):
        bedarfe[schluessel].refresh_from_db()
        assert bedarfe[schluessel].status == "geliefert"
    assert bedarfe["a"].geliefert_menge == D("3") and bedarfe["b"].geliefert_menge == D("2")
    ls.refresh_from_db()
    assert ls.status == Lieferschein.Status.ZUGEORDNET

    # Der Lieferschein erscheint in der Akte beider Projekte
    from apps.posteingang.registrierung import akte_eintraege

    for p in (bedarfe["a"].projekt, bedarfe["b"].projekt):
        eintraege = [e for e in akte_eintraege(p, admin) if e["typ"] == "lieferschein"]
        assert len(eintraege) == 1 and eintraege[0]["datei"] == ls.dokument

    # Zurücknehmen bucht wieder aus
    abgleich.zuruecknehmen(ls, admin)
    bedarfe["a"].refresh_from_db()
    assert bedarfe["a"].geliefert_menge == 0 and bedarfe["a"].status == "bestellt"


def test_kommission_bevorzugt_richtiges_projekt(lieferanten, bedarfe):
    nummer_b = bedarfe["b"].projekt.nummer
    ls = _lieferschein(lieferanten["Klöpfer"], kommission=f"Komm. {nummer_b}")
    pos = LieferscheinPosition.objects.create(lieferschein=ls, artikelnummer="EG-W980-19", bezeichnung="Spanplatte W980", menge=D("2"), einheit="Stk")
    abgleich.vorschlagen(ls)
    zuordnungen = list(pos.zuordnungen.all())
    assert len(zuordnungen) == 1 and zuordnungen[0].projekt_id == bedarfe["b"].projekt_id


def test_manuelle_aufteilung_und_unpassende_position(lieferanten, bedarfe):
    ls = _lieferschein(lieferanten["Klöpfer"])
    pos = LieferscheinPosition.objects.create(lieferschein=ls, artikelnummer="XYZ-1", bezeichnung="Schrauben 4x30", menge=D("10"), einheit="Stk")
    assert abgleich.vorschlagen(ls) == 0
    ls.refresh_from_db()
    assert ls.status == Lieferschein.Status.PRUEFEN and "Kein passender" in ls.hinweis
    z = abgleich.zuordnung_hinzufuegen(pos, bedarfe["a"].projekt, menge=D("4"))
    assert z.menge == D("4") and pos.rest == D("6")
    assert abgleich.position_status(pos)[0] == "info"


def test_zugferd_wird_exakt_gelesen():
    daten = belege.erechnung_lesen(zugferd_pdf(), "application/pdf", "RE.pdf")
    assert daten["format"] == "ZUGFeRD/Factur-X"
    assert daten["nummer"] == "RE-2026-55120"
    assert daten["lieferant"] == "Klöpfer Holz GmbH"
    assert daten["brutto"] == "585.48" and daten["netto"] == "492.00"
    assert daten["positionen"][0]["artikelnummer"] == "EG-W980-19"


def test_xrechnung_xml_und_normales_pdf():
    assert belege.erechnung_lesen(cii_xml(), "application/xml", "rechnung.xml")["format"] == "XRechnung"
    assert belege.erechnung_lesen(pdf_aus_text("Rechnung ohne XML"), "application/pdf", "r.pdf") is None


def test_eingangsrechnung_aus_mail_ohne_ki(postfach, lieferanten, projekte):
    services.standardregeln_anlegen()
    attrappe = GraphAttrappe(
        [graph_nachricht("r1", "buchhaltung@kloepfer-holz.de", "Rechnung RE-2026-55120", "Anbei Ihre Rechnung", anhaenge=True)],
        anhaenge={"r1": [("RE-2026-55120.pdf", "application/pdf", zugferd_pdf())]},
    )
    with mock.patch("apps.core.ki.anfragen") as ki:
        services.abrufen(postfach, attrappe)
    ki.assert_not_called()
    mail = EingangsMail.objects.get(graph_id="r1")
    assert mail.kategorie == Kategorie.EINGANGSRECHNUNG
    assert mail.daten["rechnung"]["brutto"] == "585.48"
    dok = mail.anhaenge.get()
    assert dok.kategorie == "eingangsrechnung" and dok.metadaten["erechnung"]["nummer"] == "RE-2026-55120"


def test_lieferschein_per_ki_ausgelesen(lieferanten, bedarfe):
    antwort = {
        "lieferant": "Klöpfer Holz GmbH", "nummer": "LS-9", "datum": "2026-10-28", "kommission": "", "bestellnummer": "",
        "positionen": [{"artikelnummer": "EG-W980-19", "bezeichnung": "Spanplatte W980", "dekor": "W980", "menge": 5, "einheit": "Stück", "kommission": "", "bestellnummer": ""}],
    }
    ergebnis = services.scans_anlegen([SimpleUploadedFile("scan.jpg", bild_jpeg("LS-9"), content_type="image/jpeg")])
    ls = ergebnis["neu"][0]
    assert ls.status == Lieferschein.Status.WARTET and ls.dokument.quelle == "scan"
    with mock.patch("apps.core.ki.anfragen", return_value=antwort):
        assert services.naechste_verarbeiten(limit=5, art="lieferschein") == 1
    ls.refresh_from_db()
    assert ls.nummer == "LS-9" and ls.lieferant == lieferanten["Klöpfer"] and ls.monat.month == 10
    assert ls.status == Lieferschein.Status.VORGESCHLAGEN
    assert LieferscheinZuordnung.objects.filter(position__lieferschein=ls).count() == 2
    # Derselbe Scan noch einmal → erkannt als Duplikat
    nochmal = services.scans_anlegen([SimpleUploadedFile("scan2.jpg", bild_jpeg("LS-9"), content_type="image/jpeg")])
    assert nochmal["doppelt"] == 1 and not nochmal["neu"]


def test_altakte_mit_dublette_wird_bestehendem_kunden_zugeordnet(kunden, admin):
    from apps.kunden.models import Kunde

    lauf = altakten.import_anlegen("Ordner 2016")
    altakten.seiten_anlegen(lauf, [SimpleUploadedFile("huber.jpg", bild_jpeg("Huber"), content_type="image/jpeg")], benutzer=admin)
    seite = AltaktenSeite.objects.get()
    ki_daten = {"anrede": "Frau", "vorname": "Sabine", "nachname": "Huber", "firma": "", "strasse": "Lindenstr. 12", "plz": "79098", "ort": "Freiburg",
                "telefon": "0761/123456", "mobil": "0171 5550101", "email": "", "belegart": "angebot", "datum": "2016-03-14", "betrag": "4380.00",
                "projekt": "Garderobe", "notiz": "", "sicherheit": 0.9}
    with mock.patch("apps.core.ki.anfragen", return_value=ki_daten):
        services.naechste_verarbeiten(limit=5, art="altakte")
    seite.refresh_from_db()
    assert seite.status == AltaktenSeite.Status.PRUEFEN
    assert seite.dubletten and seite.dubletten[0]["kunde_id"] == kunden["huber"].pk
    assert seite.dubletten[0]["punkte"] >= 70

    anzahl = Kunde.objects.count()
    kunde = altakten.uebernehmen(seite, seite.daten, kunde=kunden["huber"], benutzer=admin)
    assert Kunde.objects.count() == anzahl  # keine Dublette angelegt
    kunde.refresh_from_db()
    assert kunde.mobil == "0171 5550101"  # leeres Feld ergänzt
    assert kunde.telefon == "0761 123456"  # vorhandenes nicht überschrieben
    seite.refresh_from_db()
    dok = seite.dokument
    assert seite.status == AltaktenSeite.Status.UEBERNOMMEN and dok.kunde == kunde and dok.kategorie == "altakte"
    assert dok.datum.year == 2016
    with pytest.raises(ValueError):
        altakten.uebernehmen(seite, seite.daten, kunde=kunde)


def test_altakte_neuer_kunde_nur_mit_bestaetigung(client, kunden, admin):
    """Die Oberfläche legt bei wahrscheinlicher Dublette keinen Kunden ohne ausdrückliche Bestätigung an."""
    from apps.kunden.models import Kunde

    lauf = altakten.import_anlegen("Ordner 2016")
    altakten.seiten_anlegen(lauf, [SimpleUploadedFile("huber2.jpg", bild_jpeg("Huber 2"), content_type="image/jpeg")])
    seite = AltaktenSeite.objects.get()
    seite.status = AltaktenSeite.Status.PRUEFEN
    seite.save()
    client.force_login(admin)
    daten = {"vorname": "Sabine", "nachname": "Huber", "email": "sabine.huber@web.de", "kunde_auswahl": "neu"}
    anzahl = Kunde.objects.count()
    client.post(f"/posteingang/altakten/seite/{seite.pk}/", daten)
    assert Kunde.objects.count() == anzahl
    seite.refresh_from_db()
    assert seite.status == AltaktenSeite.Status.PRUEFEN
    client.post(f"/posteingang/altakten/seite/{seite.pk}/", {**daten, "dublette_bestaetigt": "1"})
    assert Kunde.objects.count() == anzahl + 1


def test_ohne_ki_schluessel_fachlicher_hinweis(lieferanten, admin, client):
    """Ohne API-Schlüssel: verständlicher Hinweis, keine technischen Details (Variablennamen) in der Oberfläche."""
    ergebnis = services.scans_anlegen([SimpleUploadedFile("scan.jpg", bild_jpeg("LS-10"), content_type="image/jpeg")])
    ls = ergebnis["neu"][0]
    services.naechste_verarbeiten(limit=5, art="lieferschein")
    ls.refresh_from_db()
    assert ls.hinweis == "Automatisches Auslesen ist nicht eingerichtet – bitte Positionen von Hand erfassen."
    # Alt-Daten mit technischem Text werden fachlich angezeigt
    Lieferschein.objects.filter(pk=ls.pk).update(hinweis="Kein API-Schlüssel hinterlegt (ANTHROPIC_API_KEY). Bitte Positionen von Hand eintragen.")
    client.force_login(admin)
    for url in (reverse("posteingang:lieferschein", args=[ls.pk]), reverse("posteingang:lieferscheine")):
        seite = client.get(url).content.decode()
        assert "ANTHROPIC_API_KEY" not in seite and "API-Schlüssel" not in seite
    assert "Automatisches Auslesen ist nicht eingerichtet" in client.get(reverse("posteingang:lieferschein", args=[ls.pk])).content.decode()
