"""Kunden-Updates zum Baufortschritt: Werkstatt schlägt vor, nur das Büro gibt frei (app/js/kundeninfo.js)."""
import pytest

from apps.plattform import rechte
from apps.plattform.mischen import LISTEN

WERK = rechte.Sicht(False, False, False, "b3", "Tom Werk")
BUERO = rechte.Sicht(False, True, True, "b2", "Eva Büro")


def _u(**x):
    return {"id": "u1", "projektId": "p1", "etappe": "zuschnitt", "text": "…", "fotos": ["foto:a"], "status": "vorschlag", **x}


def test_liste_wird_abgeglichen_und_ist_fuer_werkstatt_sichtbar():
    assert "kundenupdates" in LISTEN
    assert rechte.lesbar(WERK, "kundenupdates", "u1", _u()) == _u()


def test_werkstatt_legt_vorschlag_an_server_setzt_person():
    neu = rechte.schreiben(WERK, "kundenupdates", "u1", None, _u(benutzerId="b9", von="Jemand"))
    assert neu["benutzerId"] == "b3" and neu["von"] == "Tom Werk" and neu["status"] == "vorschlag"


def test_werkstatt_darf_nicht_senden_und_nichts_freigegebenes_aendern():
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "kundenupdates", "u1", None, _u(status="gesendet"))
    eigen = _u(benutzerId="b3")
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "kundenupdates", "u1", eigen, {**eigen, "status": "gesendet"})
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "kundenupdates", "u1", _u(benutzerId="b3", status="gesendet"), None)
    with pytest.raises(rechte.Abgelehnt):  # fremder Vorschlag
        rechte.schreiben(WERK, "kundenupdates", "u1", _u(benutzerId="b4"), _u(benutzerId="b4", text="anders"))


def test_werkstatt_aendert_und_zieht_eigenen_vorschlag_zurueck():
    eigen = _u(benutzerId="b3")
    assert rechte.schreiben(WERK, "kundenupdates", "u1", eigen, {**eigen, "text": "neu"})["text"] == "neu"
    assert rechte.schreiben(WERK, "kundenupdates", "u1", eigen, None) is None


def test_buero_gibt_frei():
    alt = _u(benutzerId="b3")
    neu = {**alt, "status": "gesendet", "gesendet": {"am": "2027-01-11T10:00:00Z", "wie": "per Outlook"}}
    assert rechte.schreiben(BUERO, "kundenupdates", "u1", alt, neu) == neu


# ---------- Projektseite für Kunden ----------
import base64  # noqa: E402
import json  # noqa: E402

from django.test import Client  # noqa: E402

from apps.plattform import abgleich  # noqa: E402
from apps.plattform.models import Betrieb, Datei, Mitglied  # noqa: E402

TOKEN = "0123456789abcdef0123456789abcdef"
JPEG = b"\xff\xd8\xff\xe0" + b"0" * 200


@pytest.fixture
def stand(db, django_user_model):
    b = Betrieb.objects.create(name="Schreinerei Test", kurz="test", zwei_faktor_pflicht=False)
    abgleich.system_schreiben(b, [
        ("projekte", "p1", {"id": "p1", "titel": "Einbauschrank Flur", "kundeId": "k1", "kundenInfo": {"token": TOKEN}, "positionen": [{"gesamt": 4000}]}),
        ("projekte", "p2", {"id": "p2", "titel": "Anderes Projekt", "kundenInfo": {"token": "f" * 32}}),
        ("kunden", "k1", {"id": "k1", "name": "Anna Huber", "strasse": "Geheimweg 1"}),
        ("kundenupdates", "u1", {"id": "u1", "projektId": "p1", "etappe": "zuschnitt", "text": "Die Teile werden zugeschnitten.", "fotos": ["foto:a"], "status": "gesendet", "gesendet": {"am": "2027-01-11T10:00:00Z"}}),
        ("kundenupdates", "u2", {"id": "u2", "projektId": "p1", "etappe": "oberflaeche", "text": "Noch nicht freigegeben", "fotos": ["foto:b"], "status": "vorschlag"}),
        ("kundenupdates", "u3", {"id": "u3", "projektId": "p2", "etappe": "fertig", "text": "Fremdes Projekt", "status": "gesendet"}),
        ("_einstellung", "firma.name", {"w": "Schreinerei Anton Muster GmbH"}),
    ], "Test")
    u = django_user_model.objects.create_user(username="eva", password="Pw-lang-genug-123")
    Mitglied.objects.create(benutzer=u, betrieb=b, person_id="b1", verwalter=True)
    c = Client()
    assert c.post("/api/v1/anmelden", json.dumps({"benutzername": "eva", "passwort": "Pw-lang-genug-123"}), content_type="application/json").status_code == 200
    return b, c


def test_kundenseite_zeigt_nur_gesendete_updates_des_projekts(stand, settings):
    settings.ALT_OBERFLAECHE = False  # auch im Internet-Betrieb erreichbar
    r = Client().get(f"/fortschritt/{TOKEN}")
    assert r.status_code == 200
    html = r.content.decode()
    assert "Einbauschrank Flur" in html and "Schreinerei Anton Muster GmbH" in html
    assert "Die Teile werden zugeschnitten." in html and "Zuschnitt" in html
    assert "Noch nicht freigegeben" not in html and "Fremdes Projekt" not in html
    assert "Geheimweg" not in html and "4000" not in html and "Anna Huber" not in html
    assert r["X-Robots-Tag"].startswith("noindex") and "default-src 'none'" in r["Content-Security-Policy"]


def test_kundenseite_falsche_oder_abgeschaltete_kennung(stand):
    b, _ = stand
    assert Client().get("/fortschritt/" + "0" * 32).status_code == 404
    assert Client().get("/fortschritt/kurz").status_code == 404
    abgleich.system_schreiben(b, [("projekte", "p1", {"id": "p1", "titel": "X", "kundenInfo": {"token": TOKEN, "an": False}})], "Test")
    assert Client().get(f"/fortschritt/{TOKEN}").status_code == 404


def test_foto_hochladen_und_zeigen(stand):
    b, c = stand
    sicht = c.get("/api/v1/ich").json()["sicht"]
    hoch = lambda uid, inhalt=JPEG, nr=0: c.post("/api/v1/kundenseite/foto", json.dumps({"updateId": uid, "nr": nr, "inhalt": base64.b64encode(inhalt).decode()}), content_type="application/json", HTTP_X_SICHT=sicht)
    assert hoch("u1").status_code == 200
    assert hoch("u1").status_code == 200 and Datei.objects.filter(name="kundenupdate:u1:0").count() == 1  # gleiche Datei nur einmal
    assert hoch("u1", b"<svg onload=alert(1)>").status_code == 400
    assert hoch("unbekannt").status_code == 409
    assert hoch("u2").status_code == 200  # Vorschlag: Datei liegt da, wird aber nicht gezeigt
    html = Client().get(f"/fortschritt/{TOKEN}").content.decode()
    assert f'src="{TOKEN}/foto/u1/0"' in html
    r = Client().get(f"/fortschritt/{TOKEN}/foto/u1/0")
    assert r.status_code == 200 and r["Content-Type"] == "image/jpeg" and b"".join(r.streaming_content) == JPEG
    assert Client().get(f"/fortschritt/{TOKEN}/foto/u2/0").status_code == 404  # nicht freigegeben
    assert Client().get(f"/fortschritt/{'f' * 32}/foto/u1/0").status_code == 404  # fremdes Projekt


def test_foto_hochladen_nur_buero(stand, django_user_model):
    b, _ = stand
    abgleich.system_schreiben(b, [("benutzer", "b3", {"id": "b3", "name": "Tom Werk", "rolle": "werkstatt"}),
                                  ("rollen", "werkstatt", {"id": "werkstatt", "preise": False})], "Test")
    u = django_user_model.objects.create_user(username="tom", password="Pw-lang-genug-123")
    Mitglied.objects.create(benutzer=u, betrieb=b, person_id="b3")
    c = Client()
    c.post("/api/v1/anmelden", json.dumps({"benutzername": "tom", "passwort": "Pw-lang-genug-123"}), content_type="application/json")
    sicht = c.get("/api/v1/ich").json()["sicht"]
    r = c.post("/api/v1/kundenseite/foto", json.dumps({"updateId": "u1", "nr": 0, "inhalt": base64.b64encode(JPEG).decode()}), content_type="application/json", HTTP_X_SICHT=sicht)
    assert r.status_code == 403
