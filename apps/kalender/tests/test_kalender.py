from datetime import timedelta

import pytest
from django.test import RequestFactory
from django.urls import reverse

from apps.kalender import services, views
from apps.kalender.models import KalenderAbo, Termin
from apps.projekte import akte
from apps.zeiterfassung.tests.hilfen import HEUTE, benutzer, lokal, projekt

pytestmark = pytest.mark.django_db


def termin(titel, beginn, ende, *teilnehmer, **kw):
    t = Termin.objects.create(titel=titel, beginn=beginn, ende=ende, **kw)
    t.teilnehmer.set(teilnehmer)
    return t


# ---------------------------------------------------------------------------
# Überschneidungen
# ---------------------------------------------------------------------------


def test_ueberschneidung_je_teilnehmer():
    anna, bernd, carl = benutzer("anna", "monteur"), benutzer("bernd", "monteur"), benutzer("carl", "monteur")
    t = termin("Montage Küche", lokal(HEUTE, 8), lokal(HEUTE, 16), anna, bernd)
    konflikte = services.ueberschneidungen(lokal(HEUTE, 15), lokal(HEUTE, 17), [anna.pk, carl.pk])
    assert [(k["benutzer"], k["termin"]) for k in konflikte] == [(anna, t)]
    # direkt anschließend ist keine Überschneidung
    assert services.ueberschneidungen(lokal(HEUTE, 16), lokal(HEUTE, 18), [anna.pk, bernd.pk]) == []
    # der Termin selbst zählt beim Bearbeiten nicht
    assert services.ueberschneidungen(lokal(HEUTE, 9), lokal(HEUTE, 10), [anna.pk], ausser_pk=t.pk) == []


def test_nur_blockierende_arten_sind_konflikte():
    anna = benutzer("anna", "monteur")
    termin("Teambesprechung", lokal(HEUTE, 8), lokal(HEUTE, 9), anna, art=Termin.Art.INTERN)
    termin("Plattenlieferung", lokal(HEUTE, 10), lokal(HEUTE, 11), anna, art=Termin.Art.LIEFERUNG)
    montage = termin("Montage Bad", lokal(HEUTE, 12), lokal(HEUTE, 14), anna, art=Termin.Art.MONTAGE)
    # Intern und Lieferung blockieren niemanden
    assert services.ueberschneidungen(lokal(HEUTE, 8), lokal(HEUTE, 11), [anna.pk]) == []
    assert [k["termin"] for k in services.ueberschneidungen(lokal(HEUTE, 8), lokal(HEUTE, 13), [anna.pk])] == [montage]
    # Ein neuer interner Termin kollidiert nicht mit einer Montage …
    assert services.ueberschneidungen(lokal(HEUTE, 12), lokal(HEUTE, 13), [anna.pk], art=Termin.Art.INTERN) == []
    # … wohl aber mit Urlaub
    morgen = HEUTE + timedelta(days=1)
    urlaub = termin("Urlaub", lokal(morgen, 0), lokal(morgen, 23, 59), anna, art=Termin.Art.ABWESEND, ganztaegig=True)
    assert [k["termin"] for k in services.ueberschneidungen(lokal(morgen, 9), lokal(morgen, 10), [anna.pk], art=Termin.Art.INTERN)] == [urlaub]
    assert [k["termin"] for k in services.ueberschneidungen(lokal(morgen, 9), lokal(morgen, 10), [anna.pk], art=Termin.Art.MONTAGE)] == [urlaub]
    # Wochenplan: interne Termine neben einer Montage sind kein Konflikt
    termin("Rückruf", lokal(HEUTE, 12, 30), lokal(HEUTE, 13), anna, art=Termin.Art.INTERN)
    plan = services.wochenplan(HEUTE - timedelta(days=HEUTE.weekday()))
    zelle = next(z for zeile in plan["zeilen"] if zeile["benutzer"] == anna for z in zeile["zellen"] if z["tag"] == HEUTE)
    assert zelle["konflikt"] is False


def test_dialog_warnt_und_speichert_trotzdem(client):
    chef, anna = benutzer("chef", "inhaber"), benutzer("anna", "monteur")
    termin("Montage Bad", lokal(HEUTE, 8), lokal(HEUTE, 12), anna)
    client.force_login(chef)
    daten = {"art": "montage", "titel": "Aufmaß Meier", "teilnehmer": [anna.pk], "datum_von": HEUTE.isoformat(), "zeit_von": "10:00", "zeit_bis": "11:00"}
    r = client.post(reverse("kalender:termin_neu"), daten, HTTP_HX_REQUEST="true")
    assert r.status_code == 200
    inhalt = r.content.decode()
    assert "Montage Bad" in inhalt and "Überschneid" in inhalt
    assert not Termin.objects.filter(titel="Aufmaß Meier").exists()
    r = client.post(reverse("kalender:termin_neu"), {**daten, "trotzdem": "1"}, HTTP_HX_REQUEST="true")
    assert r.status_code == 200 and r.headers.get("HX-Refresh") == "true"
    assert Termin.objects.filter(titel="Aufmaß Meier").exists()


def test_live_pruefung(client):
    chef, anna = benutzer("chef", "inhaber"), benutzer("anna", "monteur")
    termin("Montage Bad", lokal(HEUTE, 8), lokal(HEUTE, 12), anna)
    client.force_login(chef)
    r = client.post(reverse("kalender:pruefen"), {"art": "montage", "titel": "x", "teilnehmer": [anna.pk], "datum_von": HEUTE.isoformat(), "zeit_von": "11:00", "zeit_bis": "13:00"})
    assert "Montage Bad" in r.content.decode()


def test_ort_aus_projekt_und_ganztaegig(client):
    chef = benutzer("chef", "inhaber")
    p = projekt(objekt_strasse="Gartenstr. 7", objekt_plz="79098", objekt_ort="Freiburg")
    client.force_login(chef)
    client.post(reverse("kalender:termin_neu"), {"art": "montage", "titel": "Montage", "projekt": p.pk, "datum_von": HEUTE.isoformat(), "datum_bis": (HEUTE + timedelta(days=1)).isoformat(), "ganztaegig": "on"})
    t = Termin.objects.get(titel="Montage")
    assert "Gartenstr. 7" in t.ort and t.ganztaegig and t.projekt == p


# ---------------------------------------------------------------------------
# Ansichten und Rechte
# ---------------------------------------------------------------------------


def test_wochenplan_und_monat(client):
    chef, anna = benutzer("chef", "inhaber"), benutzer("anna", "monteur", farbe="#aa3300")
    termin("Montage Küche Berger", lokal(HEUTE, 8), lokal(HEUTE, 16), anna)
    client.force_login(chef)
    for ansicht in ("woche", "monat", "liste"):
        r = client.get(reverse("kalender:start") + f"?ansicht={ansicht}&datum={HEUTE.isoformat()}")
        assert r.status_code == 200
        assert "Montage Küche Berger" in r.content.decode(), ansicht
    assert "#aa3300" in client.get(reverse("kalender:start") + f"?ansicht=woche&datum={HEUTE.isoformat()}").content.decode()


def test_monteur_darf_sehen_aber_nicht_planen(client):
    anna = benutzer("anna", "monteur")
    t = termin("Montage", lokal(HEUTE, 8), lokal(HEUTE, 16), anna)
    client.force_login(anna)
    assert client.get(reverse("kalender:start")).status_code == 200
    assert client.get(reverse("kalender:termin_neu")).status_code == 403
    assert client.post(reverse("kalender:termin_loeschen", args=[t.pk])).status_code == 403
    r = client.get(reverse("kalender:termin_bearbeiten", args=[t.pk]))
    assert r.status_code == 200 and "<form" not in r.content.decode()


def test_termine_in_der_projektakte():
    anna = benutzer("anna", "monteur")
    p = projekt()
    termin("Montage Schrank", lokal(HEUTE, 8), lokal(HEUTE, 16), anna, projekt=p)
    eintraege = [e for e in akte.eintraege(p, anna) if e["typ"] == "termin"]
    assert len(eintraege) == 1 and "Montage Schrank" in eintraege[0]["titel"]


# ---------------------------------------------------------------------------
# ICS-Abo
# ---------------------------------------------------------------------------


def test_ics_feed_mit_token():
    anna, bernd = benutzer("anna", "monteur"), benutzer("bernd", "monteur")
    p = projekt()
    termin("Montage Küche, Berger; EG", lokal(HEUTE, 8), lokal(HEUTE, 16), anna, projekt=p, ort="Gartenstr. 7, Freiburg")
    termin("Urlaub Bernd", lokal(HEUTE, 0), lokal(HEUTE, 23, 59), bernd, ganztaegig=True)
    abo = KalenderAbo.fuer(anna)
    rf = RequestFactory()
    r = views.abo_feed(rf.get(f"/kalender/ics/{abo.token}.ics"), abo.token)
    assert r.status_code == 200 and r["Content-Type"].startswith("text/calendar")
    text = r.content.decode()
    assert text.startswith("BEGIN:VCALENDAR\r\n") and text.rstrip().endswith("END:VCALENDAR")
    assert "SUMMARY:Montage Küche\\, Berger\\; EG (" + p.nummer + ")" in text
    assert "DTSTART:" in text and "LOCATION:Gartenstr. 7\\, Freiburg" in text
    assert "Urlaub Bernd" not in text  # nur eigene Termine
    alle = views.abo_feed(rf.get(f"/kalender/ics/{abo.token}.ics?umfang=alle"), abo.token).content.decode()
    assert "Urlaub Bernd" in alle and "DTSTART;VALUE=DATE:" in alle
    assert all(len(z.encode()) <= 75 for z in alle.split("\r\n"))
    abo.refresh_from_db()
    assert abo.zuletzt_abgerufen


def test_ics_falsches_token_und_neu_erzeugen(client):
    from django.http import Http404

    anna = benutzer("anna", "monteur")
    abo = KalenderAbo.fuer(anna)
    alt = abo.token
    with pytest.raises(Http404):
        views.abo_feed(RequestFactory().get("/"), "falsch")
    client.force_login(anna)
    assert client.get(reverse("kalender:abo")).status_code == 200
    client.post(reverse("kalender:abo"))
    abo.refresh_from_db()
    assert abo.token != alt
    with pytest.raises(Http404):
        views.abo_feed(RequestFactory().get("/"), alt)
