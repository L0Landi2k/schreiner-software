"""Server-Betrieb mit Mitarbeitern: Betriebstermine, Löschrechte der Werkstatt, Ablage für Fotos und Belegdateien,
Sperren eines Zugangs, ungültige Eingaben, alte Oberfläche."""
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from django.test import Client

from apps.plattform import abgleich, views
from apps.plattform.models import Betrieb, Datei, Mitglied

from .test_server import PW, _alles, _login, _schicken, _zugang, betrieb  # noqa: F401  (betrieb ist eine Fixture)

JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" + b"\x00" * 64 + b"\xff\xd9"
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


@pytest.fixture
def ablage(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    return tmp_path


def _an(b, django_user_model, name, person="", verwalter=False):
    c, m = _zugang(b, django_user_model, name, person, verwalter)
    assert _login(c, name).status_code == 200
    return c, m


# ---------- Termine ohne Person sind Betriebstermine ----------

def test_termin_ohne_person_sieht_auch_die_werkstatt(betrieb, django_user_model):
    abgleich.system_schreiben(betrieb, [
        ("termine", "t3", {"id": "t3", "datum": "2026-12-24", "titel": "Betriebsurlaub", "person": ""}),
        ("termine", "t4", {"id": "t4", "datum": "2026-12-18", "titel": "Weihnachtsfeier"}),
    ], "Test")
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    d, stand = _alles(tom)
    assert ("termine", "t3") in d and ("termine", "t4") in d and ("termine", "t1") in d
    assert ("termine", "t2") not in d  # Termin des Kollegen bleibt verborgen
    # Ändern und Löschen bleibt Rollen mit „alle Termine“ vorbehalten
    e = _schicken(tom, [{"l": "termine", "s": "t3", "d": {"id": "t3", "datum": "2026-12-24", "titel": "Frei!", "person": ""}, "b": d[("termine", "t3")]["v"]},
                        {"l": "termine", "s": "t4", "d": None, "b": d[("termine", "t4")]["v"]}])["ergebnisse"]
    assert [x["status"] for x in e] == ["abgelehnt", "abgelehnt"]
    assert e[0]["d"]["titel"] == "Betriebsurlaub"
    # Bekommt der Termin eine andere Person, verschwindet er beim Kollegen
    abgleich.system_schreiben(betrieb, [("termine", "t4", {"id": "t4", "datum": "2026-12-18", "titel": "Weihnachtsfeier", "person": "Udo Werk"})], "Test")
    neu, _ = _alles(tom, stand)
    assert neu[("termine", "t4")]["d"] is None


# ---------- Werkstatt: löschen und fremde Stundenkonten ----------

def test_werkstatt_loescht_nur_eigene_aufgaben_und_keine_lieferscheine(betrieb, django_user_model):
    abgleich.system_schreiben(betrieb, [
        ("aufgaben", "a1", {"id": "a1", "text": "Mangel vom Büro", "erledigt": False}),
        ("lieferscheine", "l1", {"id": "l1", "nummer": "LS-1", "status": "offen", "zeilen": []}),
    ], "Test")
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    udo, _ = _an(betrieb, django_user_model, "udo", "b4")
    e = _schicken(tom, [{"l": "aufgaben", "s": "a2", "d": {"id": "a2", "text": "Tür nachstellen", "erledigt": False}, "b": 0},
                        {"l": "lieferscheine", "s": "l2", "d": {"id": "l2", "nummer": "LS-2", "status": "offen", "zeilen": []}, "b": 0}])["ergebnisse"]
    assert [x["status"] for x in e] == ["ok", "ok"]
    v_a2, v_l2 = e[0]["v"], e[1]["v"]
    d, _ = _alles(tom)
    # fremde Aufgabe: abhaken ja, löschen nein
    e = _schicken(tom, [{"l": "aufgaben", "s": "a1", "d": {"id": "a1", "text": "Mangel vom Büro", "erledigt": True}, "b": d[("aufgaben", "a1")]["v"]}])["ergebnisse"]
    assert e[0]["status"] == "ok"
    e = _schicken(tom, [{"l": "aufgaben", "s": "a1", "d": None, "b": e[0]["v"]}])["ergebnisse"]
    assert e[0]["status"] == "abgelehnt" and e[0]["d"]["erledigt"] is True
    # Aufgabe des Kollegen
    e = _schicken(udo, [{"l": "aufgaben", "s": "a2", "d": None, "b": v_a2}])["ergebnisse"]
    assert e[0]["status"] == "abgelehnt"
    # eigene Aufgabe
    e = _schicken(tom, [{"l": "aufgaben", "s": "a2", "d": None, "b": v_a2}])["ergebnisse"]
    assert e[0]["status"] == "ok" and e[0]["d"] is None
    # Lieferscheine: auch den selbst angelegten nicht
    e = _schicken(tom, [{"l": "lieferscheine", "s": "l1", "d": None, "b": d[("lieferscheine", "l1")]["v"]},
                        {"l": "lieferscheine", "s": "l2", "d": None, "b": v_l2}])["ergebnisse"]
    assert [x["status"] for x in e] == ["abgelehnt", "abgelehnt"]
    # das Büro darf beides
    anna, _ = _an(betrieb, django_user_model, "anna", "b1")
    d, _ = _alles(anna)
    e = _schicken(anna, [{"l": "aufgaben", "s": "a1", "d": None, "b": d[("aufgaben", "a1")]["v"]},
                         {"l": "lieferscheine", "s": "l1", "d": None, "b": d[("lieferscheine", "l1")]["v"]}])["ergebnisse"]
    assert [x["status"] for x in e] == ["ok", "ok"]


def test_werkstatt_sieht_keine_fremden_kontostaende(betrieb, django_user_model):
    abgleich.system_schreiben(betrieb, [
        ("benutzer", "b3", {"id": "b3", "name": "Tom Werk", "rolle": "werkstatt", "wochenstunden": 40, "kontoStart": 6, "kontoAb": "2026-11-01"}),
        ("benutzer", "b4", {"id": "b4", "name": "Udo Werk", "rolle": "werkstatt", "wochenstunden": 20, "kontoStart": -12.5, "kontoAb": "2026-11-01"}),
        ("rollen", "monteur", {"id": "monteur", "name": "Montage", "preise": False, "kalender": "alle"}),
        ("benutzer", "b5", {"id": "b5", "name": "Max Montage", "rolle": "monteur", "wochenstunden": 38, "kontoStart": 1}),
    ], "Test")
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    d, _ = _alles(tom)
    assert d[("benutzer", "b3")]["d"]["kontoStart"] == 6 and d[("benutzer", "b3")]["d"]["wochenstunden"] == 40
    fremd = d[("benutzer", "b4")]["d"]
    assert fremd["name"] == "Udo Werk" and fremd["rolle"] == "werkstatt"
    assert not {"kontoStart", "kontoAb", "wochenstunden"} & set(fremd)
    # Mit „alle Termine“ rechnet der Wochenplan die Auslastung: Wochenstunden ja, Kontostand nein
    max_, _ = _an(betrieb, django_user_model, "max", "b5")
    d, _ = _alles(max_)
    assert d[("benutzer", "b4")]["d"]["wochenstunden"] == 20 and "kontoStart" not in d[("benutzer", "b4")]["d"]
    assert d[("benutzer", "b5")]["d"]["kontoStart"] == 1
    # Büro sieht alles
    anna, _ = _an(betrieb, django_user_model, "anna", "b1")
    d, _ = _alles(anna)
    assert d[("benutzer", "b4")]["d"]["kontoStart"] == -12.5


# ---------- Ablage: Fotos und Belegdateien ----------

def test_foto_hochladen_und_auf_anderem_geraet_lesen(betrieb, django_user_model, ablage):
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    udo, _ = _an(betrieb, django_user_model, "udo", "b4")
    assert udo.get("/api/v1/ablage/foto/mjx3k2abc123").status_code == 404
    r = tom.put("/api/v1/ablage/foto/mjx3k2abc123", JPEG, content_type="image/jpeg")
    assert r.status_code == 200 and r.json() == {"ok": True, "vorhanden": False}
    r = udo.get("/api/v1/ablage/foto/mjx3k2abc123")
    assert r.status_code == 200 and b"".join(r.streaming_content) == JPEG
    assert r["Content-Type"] == "image/jpeg" and r["X-Content-Type-Options"] == "nosniff" and "sandbox" in r["Content-Security-Policy"]
    assert r["Cache-Control"] == "no-store"
    # was da ist, bleibt: ein zweites Hochladen unter derselben Kennung ändert nichts
    r = udo.put("/api/v1/ablage/foto/mjx3k2abc123", JPEG + b"anders", content_type="image/jpeg")
    assert r.json() == {"ok": True, "vorhanden": True}
    assert b"".join(tom.get("/api/v1/ablage/foto/mjx3k2abc123").streaming_content) == JPEG
    d = Datei.objects.get(betrieb=betrieb, kennung="foto:mjx3k2abc123")
    assert d.nur_preise is False and d.sha == hashlib.sha256(JPEG).hexdigest() and d.groesse == len(JPEG)
    assert Path(d.inhalt.path).is_relative_to(ablage)  # liegt unter MEDIA_ROOT (in der Sicherung)


def test_ablage_nur_im_eigenen_betrieb_und_nur_angemeldet(betrieb, django_user_model, ablage):
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    assert tom.put("/api/v1/ablage/foto/geheimfoto1", JPEG, content_type="image/jpeg").status_code == 200
    fremd = Betrieb.objects.create(name="Andere Schreinerei", kurz="andere", zwei_faktor_pflicht=False)
    eva, _ = _an(fremd, django_user_model, "eva", "", verwalter=True)
    assert eva.get("/api/v1/ablage/foto/geheimfoto1").status_code == 404
    # dieselbe Kennung im anderen Betrieb ist ein eigenes Foto
    assert eva.put("/api/v1/ablage/foto/geheimfoto1", JPEG + b"x", content_type="image/jpeg").json()["vorhanden"] is False
    assert b"".join(tom.get("/api/v1/ablage/foto/geheimfoto1").streaming_content) == JPEG
    offen = Client()
    assert offen.get("/api/v1/ablage/foto/geheimfoto1").status_code == 401
    assert offen.put("/api/v1/ablage/foto/neuesfoto12", JPEG, content_type="image/jpeg").status_code == 401
    # Schreiben nur mit CSRF-Kopfzeile, wie überall
    streng = Client(enforce_csrf_checks=True)
    assert _login(streng, "tom").status_code == 403
    streng.get("/api/v1/ich")
    kopf = {"HTTP_X_CSRFTOKEN": streng.cookies["csrftoken"].value}
    assert streng.post("/api/v1/anmelden", json.dumps({"benutzername": "tom", "passwort": PW}), content_type="application/json", **kopf).status_code == 200
    assert streng.put("/api/v1/ablage/foto/csrfprobe123", JPEG, content_type="image/jpeg").status_code == 403
    kopf = {"HTTP_X_CSRFTOKEN": streng.cookies["csrftoken"].value}
    assert streng.put("/api/v1/ablage/foto/csrfprobe123", JPEG, content_type="image/jpeg", **kopf).status_code == 200


def test_belegdatei_abgeben_darf_jeder_lesen_nur_mit_preisrecht(betrieb, django_user_model, ablage):
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    anna, _ = _an(betrieb, django_user_model, "anna", "b1")
    kennung = "d" + hashlib.sha256(PDF).hexdigest()[:40]
    assert tom.put(f"/api/v1/ablage/dok/{kennung}", PDF, content_type="application/pdf").status_code == 200
    assert tom.get(f"/api/v1/ablage/dok/{kennung}").status_code == 404  # wie Mail-Anhänge: nur mit Preisrecht
    r = anna.get(f"/api/v1/ablage/dok/{kennung}")
    assert r.status_code == 200 and b"".join(r.streaming_content) == PDF and r["Content-Type"] == "application/pdf"
    assert Datei.objects.get(betrieb=betrieb, kennung=f"dok:{kennung}").nur_preise is True
    # Kennung muss zum Inhalt passen (gleicher Inhalt = gleiche Kennung auf jedem Gerät)
    r = anna.put("/api/v1/ablage/dok/d" + "0" * 40, PDF, content_type="application/pdf")
    assert r.status_code == 400 and "Kennung" in r.json()["fehler"]


def test_ablage_grenzen_typ_und_groesse(betrieb, django_user_model, ablage, monkeypatch):
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    for inhalt in (b"<html><script>alert(1)</script></html>", b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"MZ\x90\x00" + b"\x00" * 60, PDF):
        r = tom.put("/api/v1/ablage/foto/keinfoto1234", inhalt, content_type="image/jpeg")  # Angabe des Geräts zählt nicht
        assert r.status_code == 415 and "Dateityp" in r.json()["fehler"]
    kennung = "d" + hashlib.sha256(b"PK\x03\x04zip").hexdigest()[:40]
    assert tom.put(f"/api/v1/ablage/dok/{kennung}", b"PK\x03\x04zip", content_type="application/pdf").status_code == 415
    assert tom.put("/api/v1/ablage/foto/leeresfoto12", b"", content_type="image/jpeg").status_code == 400
    monkeypatch.setitem(views.ABLAGE["foto"], "max", 50)
    r = tom.put("/api/v1/ablage/foto/zugrossesfoto", JPEG, content_type="image/jpeg")
    assert r.status_code == 413 and "zu groß" in r.json()["fehler"]
    for pfad in ("/api/v1/ablage/video/abcdef123", "/api/v1/ablage/foto/ab", "/api/v1/ablage/foto/..%2F..%2Fetc", "/api/v1/ablage/foto/" + "a" * 65):
        assert tom.put(pfad, JPEG, content_type="image/jpeg").status_code == 404
    assert not Datei.objects.filter(betrieb=betrieb).exclude(kennung="").exists()
    assert tom.post("/api/v1/ablage/foto/abcdef123", JPEG, content_type="image/jpeg").status_code == 405


# ---------- Sperren ----------

def test_gesperrter_zugang_wird_nur_der_alten_sitzung_gemeldet(betrieb, django_user_model):
    chef, _ = _an(betrieb, django_user_model, "chef", "b1", verwalter=True)
    tom, m = _an(betrieb, django_user_model, "tom", "b3")
    assert tom.get("/api/v1/stand").status_code == 200
    # Alle Geräte abmelden ist keine Sperre: das Gerät behält seine Daten und fragt nur nach der Anmeldung
    assert chef.post(f"/api/v1/verwaltung/mitglieder/{m.pk}", json.dumps({"abmelden": True}), content_type="application/json").status_code == 200
    r = tom.get("/api/v1/stand")
    assert r.status_code == 401 and r.json()["code"] == "anmelden"
    assert "gesperrt" not in tom.get("/api/v1/ich").json()
    assert _login(tom, "tom").status_code == 200
    # Sperren
    assert chef.post(f"/api/v1/verwaltung/mitglieder/{m.pk}", json.dumps({"aktiv": False}), content_type="application/json").status_code == 200
    r = tom.get("/api/v1/stand")
    assert r.status_code == 401 and r.json()["code"] == "gesperrt"
    r = tom.get("/api/v1/ich")
    assert r.status_code == 401 and r.json()["gesperrt"] is True and r.json()["angemeldet"] is False
    r = tom.put("/api/v1/ablage/foto/abcdef123456", JPEG, content_type="image/jpeg")
    assert r.status_code == 401 and r.json()["code"] == "gesperrt"
    # Wer keine Sitzung dieses Zugangs hat, erfährt nichts – auch nicht mit dem richtigen Passwort
    fremd = Client()
    assert "gesperrt" not in fremd.get("/api/v1/ich").json()
    r = _login(fremd, "tom")
    assert r.status_code == 401 and r.json()["fehler"] == _login(Client(), "gibtesnicht").json()["fehler"]
    assert "gesperrt" not in fremd.get("/api/v1/ich").json() and fremd.get("/api/v1/stand").json()["code"] == "anmelden"
    # Nach dem Abmelden (macht das Gerät nach dem Leeren) ist die Sitzung weg
    assert tom.post("/api/v1/abmelden").status_code == 200
    assert "gesperrt" not in tom.get("/api/v1/ich").json()


def test_entfernter_zugang_wird_als_gesperrt_gemeldet(betrieb, django_user_model):
    tom, m = _an(betrieb, django_user_model, "tom", "b3")
    m.benutzer.delete()
    assert tom.get("/api/v1/ich").json().get("gesperrt") is True
    assert tom.get("/api/v1/stand").json()["code"] == "gesperrt"


# ---------- Ungültige Eingaben: 400 statt 500 ----------

def test_ungueltige_eingaben_werden_mit_400_abgewiesen(betrieb, django_user_model):
    chef, _ = _an(betrieb, django_user_model, "chef", "b1", verwalter=True)
    chef.raise_request_exception = False
    sicht = chef.get("/api/v1/ich").json()["sicht"]

    def stand(inhalt):
        return chef.post("/api/v1/stand", json.dumps(inhalt), content_type="application/json", HTTP_X_SICHT=sicht)

    vorher = Betrieb.objects.get(pk=betrieb.pk).stand
    for inhalt in ({"aenderungen": ["x"]}, {"aenderungen": [None]}, {"aenderungen": [[1, 2]]},
                   {"aenderungen": [{"l": "aufgaben", "s": "a1", "d": {"id": "a1"}, "b": "abc"}]},
                   {"aenderungen": [{"l": "aufgaben", "s": "a1", "d": {"id": "a1"}, "b": 0, "z": "gestern"}]},
                   {"aenderungen": [{"l": "aufgaben", "s": "a1", "d": {"id": "a1"}, "b": {"x": 1}}]},
                   {"aenderungen": "x"}, ["x"], "x"):
        r = stand(inhalt)
        assert r.status_code == 400 and "Ungültige Änderungen" in r.json()["fehler"], inhalt
    assert Betrieb.objects.get(pk=betrieb.pk).stand == vorher  # nichts halb übernommen
    r = stand({"aenderungen": [{"l": "aufgaben", "s": "a1", "d": {"id": "a1"}, "b": "0", "z": 1.0}]})
    assert r.status_code == 200 and r.json()["ergebnisse"][0]["status"] == "ok"

    r = chef.get("/api/v1/verwaltung/protokoll?vor=abc")
    assert r.status_code == 400 and "Zahl" in r.json()["fehler"]
    assert chef.get("/api/v1/verwaltung/protokoll?vor=5").status_code == 200

    pf = {"name": "Büro", "server": "imap.example.org", "benutzername": "buero@example.org"}
    for port in ("abc", -1, 70000, [993], True):
        r = chef.post("/api/v1/verwaltung/postfaecher", json.dumps({**pf, "port": port}), content_type="application/json")
        assert r.status_code == 400 and "Port" in r.json()["fehler"], port
    r = chef.post("/api/v1/verwaltung/postfaecher", json.dumps({**pf, "smtpPort": "abc"}), content_type="application/json")
    assert r.status_code == 400 and "SMTP-Port" in r.json()["fehler"]
    assert chef.post("/api/v1/verwaltung/postfaecher", json.dumps({"id": "abc", "name": "x"}), content_type="application/json").status_code == 404
    r = chef.post("/api/v1/verwaltung/postfaecher", json.dumps({**pf, "port": "993", "smtpPort": ""}), content_type="application/json")
    assert r.status_code == 200 and r.json()["postfaecher"][0]["port"] == 993

    r = chef.post("/api/v1/verwaltung/mitglieder", json.dumps({"benutzername": "a" * 200}), content_type="application/json")
    assert r.status_code == 400 and "zu lang" in r.json()["fehler"]
    r = chef.post("/api/v1/verwaltung/mitglieder", json.dumps({"benutzername": "neu", "personId": "p" * 61}), content_type="application/json")
    assert r.status_code == 400
    r = chef.post("/api/v1/verwaltung/mitglieder", json.dumps({"benutzername": "neu", "email": "a" * 250 + "@example.org"}), content_type="application/json")
    assert r.status_code == 400
    assert not Mitglied.objects.filter(benutzer__username="neu").exists()
    ich = Mitglied.objects.get(benutzer__username="chef")
    assert chef.post(f"/api/v1/verwaltung/mitglieder/{ich.pk}", json.dumps({"personId": "p" * 61}), content_type="application/json").status_code == 400
    assert chef.post("/api/v1/verwaltung/lieferanten", json.dumps({"sperren": "abc"}), content_type="application/json").status_code == 400
    assert chef.post("/api/v1/verwaltung/lieferanten", json.dumps({"zugang": "abc"}), content_type="application/json").status_code == 400

    # Anmeldung mit überlangem Namen: normale Absage, kein Serverfehler
    c = Client(raise_request_exception=False)
    r = c.post("/api/v1/anmelden", json.dumps({"benutzername": "a" * 200, "passwort": "x"}), content_type="application/json")
    assert r.status_code == 401
    assert c.post("/api/v1/anmelden", "[1]", content_type="application/json").status_code == 401


# ---------- Alte Oberfläche ----------

def test_alte_oberflaeche_ist_ohne_ausdrueckliche_einstellung_aus():
    """Auch ohne DOMAIN (Server nur im Büronetz): /login/ nimmt Zugänge ohne zweiten Faktor und ohne Sperre an."""
    wurzel = Path(__file__).resolve().parents[3]

    def wert(**zusatz):
        env = {k: v for k, v in os.environ.items() if k not in ("ALT_OBERFLAECHE", "DOMAIN")}
        out = subprocess.run([sys.executable, "-c", "import config.settings as s; print(s.ALT_OBERFLAECHE)"],
                             cwd=wurzel, env={**env, **zusatz}, capture_output=True, text=True, timeout=60, check=True)
        return out.stdout.strip()

    if (wurzel / ".env").exists():
        pytest.skip(".env im Arbeitsverzeichnis überlagert die Probe")
    assert wert() == "False" and wert(DOMAIN="plattform.example.org") == "False"
    assert wert(ALT_OBERFLAECHE="1") == "True" and wert(ALT_OBERFLAECHE="1", DOMAIN="plattform.example.org") == "True"


def test_alte_anmeldeseite_ist_aus_und_die_web_app_schnittstelle_bleibt(betrieb, django_user_model, settings, client):
    settings.ALT_OBERFLAECHE = False
    _zugang(betrieb, django_user_model, "tom", "b3")
    assert client.post("/login/", {"username": "tom", "password": PW}).status_code == 404
    assert client.get("/start/").status_code == 404 and client.get("/system/login/").status_code == 404
    assert client.get("/gesund").status_code in (200, 301)
    assert _login(client, "tom").status_code == 200
