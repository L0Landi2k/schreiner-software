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
