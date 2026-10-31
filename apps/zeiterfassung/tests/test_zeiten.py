from datetime import time, timedelta
from decimal import Decimal
from unittest import mock

import pytest
from django.urls import reverse
from django.utils import timezone

from apps.belege.models import Beleg
from apps.kalkulation.models import Kalkulation
from apps.projekte.models import Dokument, Projekt
from apps.zeiterfassung import services
from apps.zeiterfassung.models import Materialbeleg, Wartungsvertrag, Zeiteintrag

from .hilfen import HEUTE, benutzer, kunde, lokal, projekt

D = Decimal
pytestmark = pytest.mark.django_db


# ---------------------------------------------------------------------------
# Stundenberechnung
# ---------------------------------------------------------------------------


def test_stunden_mit_pause():
    u = benutzer("monteur", "monteur")
    e = Zeiteintrag.objects.create(mitarbeiter=u, datum=HEUTE, beginn=time(7, 0), ende=time(16, 15), pause_minuten=45)
    assert e.stunden == D("8.50")
    assert not e.ueber_mitternacht


def test_stunden_ueber_mitternacht():
    u = benutzer("monteur", "monteur")
    e = Zeiteintrag.objects.create(mitarbeiter=u, datum=HEUTE, beginn=time(22, 0), ende=time(2, 30), pause_minuten=30)
    assert e.ueber_mitternacht
    assert e.brutto_minuten() == 270
    assert e.stunden == D("4.00")


def test_stunden_nur_dauer_bleibt():
    u = benutzer("monteur", "monteur")
    e = Zeiteintrag.objects.create(mitarbeiter=u, datum=HEUTE, stunden=D("2.25"))
    assert e.stunden == D("2.25")
    assert e.netto_minuten() == 135


def test_pause_laenger_als_arbeitszeit_ergibt_null():
    u = benutzer("monteur", "monteur")
    e = Zeiteintrag(mitarbeiter=u, datum=HEUTE, beginn=time(8, 0), ende=time(8, 20), pause_minuten=30)
    assert e.netto_minuten() == 0


def test_arbzg_hinweis():
    assert services.arbzg_hinweis(7 * 60, 15)
    assert services.arbzg_hinweis(9 * 60 + 30, 30)
    assert services.arbzg_hinweis(8 * 60, 30) == ""


def test_ueberschneidung_erkannt():
    u = benutzer("monteur", "monteur")
    Zeiteintrag.objects.create(mitarbeiter=u, datum=HEUTE, beginn=time(8, 0), ende=time(12, 0))
    neu = Zeiteintrag(mitarbeiter=u, datum=HEUTE, beginn=time(11, 0), ende=time(13, 0))
    assert services.ueberschneidung(neu)
    frei = Zeiteintrag(mitarbeiter=u, datum=HEUTE, beginn=time(12, 0), ende=time(13, 0))
    assert not services.ueberschneidung(frei)


# ---------------------------------------------------------------------------
# Stoppuhr
# ---------------------------------------------------------------------------


def test_stoppuhr_eine_uhr_pro_person():
    u = benutzer("monteur", "monteur")
    p1, p2 = projekt(), projekt(titel="Küche")
    start = lokal(HEUTE, 7, 0)
    e1, gestoppt = services.stoppuhr_starten(u, projekt=p1, bereich="montage", zeitpunkt=start)
    assert e1.laeuft and gestoppt is None
    e2, gestoppt = services.stoppuhr_starten(u, projekt=p2, zeitpunkt=start + timedelta(hours=2, minutes=10))
    assert gestoppt.pk == e1.pk
    gestoppt.refresh_from_db()
    assert not gestoppt.laeuft and gestoppt.stunden == D("2.17")
    assert Zeiteintrag.objects.filter(mitarbeiter=u, laeuft=True).count() == 1
    fertig = services.stoppuhr_stoppen(u, zeitpunkt=start + timedelta(hours=3), pause_minuten=10)
    assert fertig.pk == e2.pk and fertig.stunden == D("0.67")
    assert services.laufende_uhr(u) is None
    assert services.stoppuhr_stoppen(u) is None


def test_stoppuhr_views(client):
    u = benutzer("monteur", "monteur")
    p = projekt()
    client.force_login(u)
    r = client.post(reverse("zeiterfassung:stoppuhr_start"), {"projekt": p.pk, "bereich": "montage"})
    assert r.status_code == 302
    assert services.laufende_uhr(u).projekt == p
    seite = client.get(reverse("zeiterfassung:start"))
    assert "Stoppen" in seite.content.decode()
    client.post(reverse("zeiterfassung:stoppuhr_stopp"), {"taetigkeit": "Montage"})
    assert services.laufende_uhr(u) is None


def test_start_mit_projekt_und_abrechnen_parameter(client):
    chef = benutzer("chef", "inhaber")
    p = projekt(abrechnung_nach_stunden=True)
    client.force_login(chef)
    r = client.get(reverse("zeiterfassung:start") + f"?projekt={p.pk}")
    assert r.status_code == 200 and p.nummer in r.content.decode()
    r = client.get(reverse("zeiterfassung:start") + f"?abrechnen={p.pk}")
    assert r.status_code == 302 and r.url == reverse("zeiterfassung:abrechnen", args=[p.pk])


# ---------------------------------------------------------------------------
# Soll / Ist
# ---------------------------------------------------------------------------


def test_soll_ist_mit_kalkulation():
    u = benutzer("monteur", "monteur")
    p = projekt()
    Kalkulation.objects.create(projekt=p, ergebnis={"summen": {"stunden_werkstatt": "10", "stunden_montage": "6"}})
    Zeiteintrag.objects.create(mitarbeiter=u, projekt=p, datum=HEUTE, beginn=time(7, 0), ende=time(12, 0), bereich="werkstatt")
    Zeiteintrag.objects.create(mitarbeiter=u, projekt=p, datum=HEUTE, stunden=D("1"), bereich="fahrt")
    si = services.soll_ist(p)
    assert si["hat_soll"]
    assert si["soll"] == D("16")
    assert si["ist"] == D("6.00")
    werkstatt, montage = si["zeilen"][:2]
    assert werkstatt["ist"] == D("5.00") and werkstatt["rest"] == D("5.00")
    assert montage["ist"] == D("1")


def test_soll_ist_ohne_kalkulation_nur_ist():
    u = benutzer("monteur", "monteur")
    p = projekt()
    Kalkulation.objects.create(projekt=p, ergebnis={})
    Zeiteintrag.objects.create(mitarbeiter=u, projekt=p, datum=HEUTE, stunden=D("3"), bereich="montage")
    si = services.soll_ist(p)
    assert not si["hat_soll"] and si["soll"] is None and si["ist"] == D("3")


# ---------------------------------------------------------------------------
# Rundung und Stundenrechnung
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "stunden,takt,erwartet",
    [("0.33", 15, "0.50"), ("1.00", 15, "1.00"), ("1.02", 15, "1.25"), ("0.10", 30, "0.50"), ("2.17", 0, "2.17"), ("0", 15, "0.00")],
)
def test_runden_takt(stunden, takt, erwartet):
    assert services.runden_takt(D(stunden), takt) == D(erwartet)


@pytest.fixture
def wartung():
    partner = kunde(firma="Hausverwaltung Sonnenhof GmbH", vorname="", nachname="", typ="firma")
    vertrag = Wartungsvertrag.objects.create(kunde=partner, bezeichnung="Rahmenvertrag Fenster", stundensatz=D("68.00"), anfahrt_pauschale=D("25.00"), material_zuschlag_prozent=D("10"), takt_minuten=15)
    monteur = benutzer("monteur", "monteur")
    chef = benutzer("chef", "inhaber")
    p, termin = services.wartungsauftrag_anlegen(
        vertrag,
        {"titel": "Fenster klemmt", "objekt_strasse": "Gartenstr. 7", "objekt_plz": "79098", "objekt_ort": "Freiburg", "externe_referenz": "HV-4711", "termin_datum": HEUTE, "termin_von": time(9, 0), "termin_bis": time(11, 0), "monteure": [monteur]},
        chef,
    )
    return {"vertrag": vertrag, "projekt": p, "termin": termin, "monteur": monteur, "chef": chef}


def test_wartungsauftrag_ist_eigene_kommission(wartung):
    p = wartung["projekt"]
    assert p.art == Projekt.Art.WARTUNG and p.abrechnung_nach_stunden and p.externe_referenz == "HV-4711"
    assert p.wartungsvertrag == wartung["vertrag"] and p.kunde == wartung["vertrag"].kunde
    assert wartung["termin"].projekt == p and list(wartung["termin"].teilnehmer.all()) == [wartung["monteur"]]


def _firma_fuer_rechnung():
    from apps.core.models import Firma

    f = Firma.aktuell()
    f.name, f.strasse, f.plz, f.ort = "Schreinerei Test", "Werkstr. 1", "79100", "Freiburg"
    f.steuernummer, f.ust_id, f.email = "06/123/45678", "DE123456789", "info@example.org"
    f.save()
    return f


def test_stundenrechnung_ohne_doppelabrechnung(settings, tmp_path, wartung):
    settings.MEDIA_ROOT = str(tmp_path / "media")
    p, m = wartung["projekt"], wartung["monteur"]
    z1 = Zeiteintrag.objects.create(mitarbeiter=m, projekt=p, datum=HEUTE, beginn=time(9, 0), ende=time(10, 20), bereich="wartung")
    z2 = Zeiteintrag.objects.create(mitarbeiter=m, projekt=p, datum=HEUTE + timedelta(days=1), beginn=time(8, 0), ende=time(9, 0), bereich="wartung")
    bon = Materialbeleg.objects.create(projekt=p, mitarbeiter=m, beschreibung="Fenstergriff", betrag_netto=D("20.00"))
    beleg = services.stundenrechnung_erstellen(p, wartung["chef"])
    assert beleg.typ == "rechnung" and beleg.ist_entwurf and not beleg.angehaengt
    pos = list(beleg.positionen.all())
    zeit = [x for x in pos if x.quelle.startswith("zeiteintrag:")]
    assert [x.menge for x in zeit] == [D("1.50"), D("1.00")]  # 1:20 h im 15-min-Takt → 1,5 h
    assert all(x.einzelpreis == D("68.00") for x in zeit)
    anfahrt = [x for x in pos if x.quelle.startswith("anfahrt:")][0]
    assert anfahrt.menge == D("2") and anfahrt.einzelpreis == D("25.00")
    material = [x for x in pos if x.quelle == f"materialbeleg:{bon.pk}"][0]
    assert material.einzelpreis == D("22.00")
    assert "HV-4711" in beleg.betreff
    for obj in (z1, z2, bon):
        obj.refresh_from_db()
        assert obj.abgerechnet_in_id == beleg.pk
    # zweiter Versuch: nichts mehr offen → nichts passiert
    with pytest.raises(services.AbrechnungsFehler):
        services.stundenrechnung_erstellen(p, wartung["chef"])
    assert Beleg.objects.filter(projekt=p).count() == 1


def test_weitere_stunden_landen_im_rechnungsentwurf(settings, tmp_path, wartung):
    """Eine Rechnung je Kommission: neue Stunden werden an den Entwurf angehängt, keine zweite Rechnung."""
    settings.MEDIA_ROOT = str(tmp_path / "media")
    p, m = wartung["projekt"], wartung["monteur"]
    z1 = Zeiteintrag.objects.create(mitarbeiter=m, projekt=p, datum=HEUTE, stunden=D("1"), bereich="wartung")
    beleg = services.stundenrechnung_erstellen(p, wartung["chef"], anfahrten=0)
    netto_vorher = beleg.netto
    z2 = Zeiteintrag.objects.create(mitarbeiter=m, projekt=p, datum=HEUTE + timedelta(days=1), stunden=D("2"), bereich="wartung")
    beleg2 = services.stundenrechnung_erstellen(p, wartung["chef"], anfahrten=0)
    assert beleg2.pk == beleg.pk and beleg2.angehaengt
    assert Beleg.objects.filter(projekt=p).count() == 1
    beleg.refresh_from_db()
    quellen = list(beleg.positionen.values_list("quelle", flat=True))
    assert quellen.count(f"zeiteintrag:{z1.pk}") == 1 and f"zeiteintrag:{z2.pk}" in quellen
    assert beleg.netto == netto_vorher + D("136.00")  # 2 h × 68 €
    assert list(beleg.positionen.values_list("pos_nr", flat=True)) == ["1", "2"]
    z2.refresh_from_db()
    assert z2.abgerechnet_in_id == beleg.pk
    # der Entwurf lässt sich festschreiben (keine Sackgasse mehr)
    from apps.belege import services as beleg_services

    _firma_fuer_rechnung()
    assert beleg_services.pruefen(beleg) == []


def test_nach_festgeschriebener_rechnung_verstaendliche_meldung(settings, tmp_path, client, wartung):
    settings.MEDIA_ROOT = str(tmp_path / "media")
    from apps.belege import services as beleg_services

    _firma_fuer_rechnung()
    p, m = wartung["projekt"], wartung["monteur"]
    Zeiteintrag.objects.create(mitarbeiter=m, projekt=p, datum=HEUTE, stunden=D("1"), bereich="wartung")
    rechnung = beleg_services.festschreiben(services.stundenrechnung_erstellen(p, wartung["chef"]), wartung["chef"])
    spaet = Zeiteintrag.objects.create(mitarbeiter=m, projekt=p, datum=HEUTE + timedelta(days=3), stunden=D("1"), bereich="wartung")
    with pytest.raises(services.RechnungBereitsGestellt, match=f"bereits Rechnung {rechnung.nummer} gestellt"):
        services.stundenrechnung_erstellen(p, wartung["chef"])
    spaet.refresh_from_db()
    assert spaet.abgerechnet_in_id is None
    assert Beleg.objects.filter(projekt=p).count() == 1
    # Abrechnungsseite: Meldung + Knopf für neuen Wartungsauftrag, kein „Rechnung erstellen“
    client.force_login(wartung["chef"])
    seite = client.get(reverse("zeiterfassung:abrechnen", args=[p.pk])).content.decode()
    assert f"bereits Rechnung {rechnung.nummer} gestellt" in seite
    assert "Neuer Wartungsauftrag für diesen Vertrag" in seite
    assert 'value="erstellen"' not in seite
    neu = client.get(reverse("zeiterfassung:wartung_neu") + f"?vertrag={wartung['vertrag'].pk}&von={p.pk}")
    assert neu.status_code == 200 and "Gartenstr. 7" in neu.content.decode()


def test_stundenrechnung_ohne_belegmodul_verstaendlich(wartung):
    p = wartung["projekt"]
    Zeiteintrag.objects.create(mitarbeiter=wartung["monteur"], projekt=p, datum=HEUTE, stunden=D("1"), bereich="wartung")
    with mock.patch.dict("sys.modules", {"apps.belege.services": None}):
        with pytest.raises(services.AbrechnungsFehler, match="Rechnungsmodul"):
            services.stundenrechnung_erstellen(p, wartung["chef"])
    assert not Zeiteintrag.objects.filter(abgerechnet_in__isnull=False).exists()


def test_stundenrechnung_view_leitet_auf_beleg(settings, tmp_path, client, wartung):
    settings.MEDIA_ROOT = str(tmp_path / "media")
    p = wartung["projekt"]
    z = Zeiteintrag.objects.create(mitarbeiter=wartung["monteur"], projekt=p, datum=HEUTE, stunden=D("2"), bereich="wartung")
    client.force_login(wartung["chef"])
    seite = client.get(reverse("zeiterfassung:abrechnen", args=[p.pk]))
    assert seite.status_code == 200
    r = client.post(reverse("zeiterfassung:abrechnen", args=[p.pk]), {"aktion": "erstellen", "zeit": [z.pk], "anfahrten": "1"})
    z.refresh_from_db()
    assert r.status_code == 302 and r.url == z.abgerechnet_in.get_absolute_url()


# ---------------------------------------------------------------------------
# Rechte
# ---------------------------------------------------------------------------


def test_werkstatt_sieht_keine_fremden_stunden(client):
    werkstatt = benutzer("werkstatt", "werkstatt")
    monteur = benutzer("monteur", "monteur")
    fremd = Zeiteintrag.objects.create(mitarbeiter=monteur, datum=HEUTE, stunden=D("3"), taetigkeit="Geheime Baustelle")
    client.force_login(werkstatt)
    assert client.get(reverse("zeiterfassung:start")).status_code == 200
    assert "Geheime Baustelle" not in client.get(reverse("zeiterfassung:start") + f"?woche={HEUTE}").content.decode()
    assert client.get(reverse("zeiterfassung:team")).status_code == 403
    assert client.get(reverse("zeiterfassung:team_csv")).status_code == 403
    assert client.get(reverse("zeiterfassung:bearbeiten", args=[fremd.pk])).status_code == 403
    assert client.post(reverse("zeiterfassung:loeschen", args=[fremd.pk])).status_code == 403
    assert Zeiteintrag.objects.filter(pk=fremd.pk).exists()


def test_monteur_sieht_keine_preise(client, wartung):
    monteur = wartung["monteur"]
    p = wartung["projekt"]
    Zeiteintrag.objects.create(mitarbeiter=monteur, projekt=p, datum=HEUTE, stunden=D("1"), bereich="wartung")
    client.force_login(monteur)
    for name, args in [("zeiterfassung:wartung", []), ("zeiterfassung:abrechnen", [p.pk]), ("zeiterfassung:vertraege", []), ("zeiterfassung:projekte", [])]:
        assert client.get(reverse(name, args=args)).status_code == 403, name
    inhalt = client.get(reverse("zeiterfassung:start") + f"?woche={HEUTE}").content.decode()
    assert "68,00" not in inhalt and "€" not in inhalt


def test_meister_sieht_team_und_soll_ist(client):
    meister = benutzer("meister", "meister")
    monteur = benutzer("monteur", "monteur")
    p = projekt()
    Zeiteintrag.objects.create(mitarbeiter=monteur, projekt=p, datum=timezone.localdate(), stunden=D("3"), taetigkeit="Korpus")
    client.force_login(meister)
    r = client.get(reverse("zeiterfassung:team"))
    assert r.status_code == 200 and "Korpus" in r.content.decode()
    assert client.get(reverse("zeiterfassung:projekt", args=[p.pk])).status_code == 200


def test_bon_upload_legt_materialbeleg_und_dokument_an(client, wartung):
    from django.core.files.uploadedfile import SimpleUploadedFile

    client.force_login(wartung["monteur"])
    p = wartung["projekt"]
    datei = SimpleUploadedFile("bon.jpg", b"\xff\xd8\xff\xe0" + b"0" * 100, content_type="image/jpeg")
    r = client.post(reverse("zeiterfassung:material_neu", args=[p.pk]), {"beschreibung": "Silikon", "haendler": "Baumarkt", "datum": HEUTE.isoformat(), "foto_datei": datei})
    assert r.status_code in (200, 302)
    beleg = Materialbeleg.objects.get(projekt=p)
    assert beleg.foto and beleg.foto.kategorie == Dokument.Kategorie.MATERIALBELEG and beleg.foto.projekt == p
