"""Hinweise am Projekt („Aktueller Stand“), freie Aufgaben und Checklisten: Rechte am Server (app/js/hinweise.js)."""
import pytest

from apps.plattform import rechte
from apps.plattform.mischen import LISTEN, mischen_datensatz

WERK = rechte.Sicht(False, False, False, "b3", "Tom Werk")
BUERO = rechte.Sicht(False, True, True, "b2", "Eva Büro")
CHEF = rechte.Sicht(True, True, True, "b1", "Andreas")


def _h(id="h1", **x):
    return {"id": id, "text": "Fronten gelb statt grün", "wer": "Andreas", "benutzerId": "b1", "zeit": "2026-12-25T09:00:00Z",
            "wichtig": True, "gelesen": {}, **x}


def _p(**x):
    return {"id": "p1", "titel": "Schrank", "status": "Fertigung", "rabatt": 5, "kundeId": "k1",
            "positionen": [{"id": "x", "titel": "Schrank", "stueck": 1, "preisManuell": 1200}], **x}


# ---------- Hinweise ----------
def test_werkstatt_legt_hinweis_an_server_setzt_person():
    neu = _p(hinweise=[_h("h9", benutzerId="b1", wer="Andreas", gelesen={"b1": "x", "b3": "2026-12-25T10:00:00Z"})])
    aus = rechte.schreiben(WERK, "projekte", "p1", _p(), neu)
    assert [h["id"] for h in aus["hinweise"]] == ["h9"]
    assert aus["hinweise"][0]["benutzerId"] == "b3" and aus["hinweise"][0]["wer"] == "Tom Werk"
    assert aus["hinweise"][0]["gelesen"] == {"b3": "2026-12-25T10:00:00Z"}


def test_werkstatt_setzt_nur_das_eigene_gelesen_und_aendert_fremde_hinweise_nicht():
    alt = _p(hinweise=[_h(gelesen={"b2": "2026-12-25T09:30:00Z"})])
    neu = _p(hinweise=[_h(text="verfälscht", wichtig=False, aufgehoben={"zeit": "x", "wer": "Tom Werk"},
                          gelesen={"b3": "2026-12-25T10:00:00Z", "b4": "erfunden"})])
    h = rechte.schreiben(WERK, "projekte", "p1", alt, neu)["hinweise"][0]
    assert h["text"] == "Fronten gelb statt grün" and h["wichtig"] is True and "aufgehoben" not in h
    assert h["gelesen"] == {"b2": "2026-12-25T09:30:00Z", "b3": "2026-12-25T10:00:00Z"}


def test_werkstatt_kann_hinweise_nicht_loeschen_aber_eigene_aufheben():
    eigen = _h("h2", benutzerId="b3", wer="Tom Werk")
    alt = _p(hinweise=[_h(), eigen])
    aus = rechte.schreiben(WERK, "projekte", "p1", alt, _p(hinweise=[{**eigen, "aufgehoben": {"zeit": "z", "wer": "Tom Werk"}, "benutzerId": "b1"}]))
    assert [h["id"] for h in aus["hinweise"]] == ["h1", "h2"]
    assert aus["hinweise"][1]["aufgehoben"]["wer"] == "Tom Werk" and aus["hinweise"][1]["benutzerId"] == "b3"
    # Feld fehlt ganz (alter Programmstand am Gerät): nichts geht verloren
    assert rechte.schreiben(WERK, "projekte", "p1", alt, _p())["hinweise"] == alt["hinweise"]


def test_werkstatt_aendert_am_projekt_sonst_nichts_zusaetzlich():
    alt = _p()
    neu = _p(titel="Anders", rabatt=50, kundeId="k9", hinweise=[_h("h9")], geaendert={"zeit": "z", "wer": "Tom Werk"},
             checklisten={"cl-auftrag": "z"}, positionen=[])
    aus = rechte.schreiben(WERK, "projekte", "p1", alt, neu)
    assert aus["titel"] == "Schrank" and aus["rabatt"] == 5 and aus["kundeId"] == "k1" and aus["positionen"] == alt["positionen"]
    assert aus["geaendert"]["wer"] == "Tom Werk" and aus["checklisten"] == {"cl-auftrag": "z"} and len(aus["hinweise"]) == 1


def test_buero_aendert_hinweise_frei():
    alt = _p(hinweise=[_h()])
    neu = _p(hinweise=[_h(aufgehoben={"zeit": "z", "wer": "Eva Büro"})])
    assert rechte.schreiben(BUERO, "projekte", "p1", alt, neu) == neu


def test_gleichzeitig_gelesen_von_zwei_geraeten_bleibt_beides():
    basis = _p(hinweise=[_h()])
    a = _p(hinweise=[_h(gelesen={"b3": "t3"})])
    b = _p(hinweise=[_h(gelesen={"b4": "t4"}), _h("h2", text="zweiter")])
    m = mischen_datensatz(basis, a, b)
    assert m["hinweise"][0]["gelesen"] == {"b3": "t3", "b4": "t4"} and [h["id"] for h in m["hinweise"]] == ["h1", "h2"]


# ---------- Verlauf mit Beträgen ----------
VERLAUF = [
    {"zeit": "2026-12-25T10:00:00Z", "text": "Schrank: Preis je Stück 100,00 € → 120,00 €", "wer": "Eva Büro", "art": "aenderung", "nurBuero": True},
    {"zeit": "2026-12-24T10:00:00Z", "text": "Angebot AN-1 über 1.200,00 € gesendet", "wer": "Eva Büro"},
    {"zeit": "2026-12-23T10:00:00Z", "text": "Status: Auftrag", "wer": "Eva Büro"},
]


def test_werkstatt_bekommt_keine_verlaufseintraege_mit_betraegen():
    d = rechte.lesbar(WERK, "projekte", "p1", _p(verlauf=VERLAUF))
    assert [v["text"] for v in d["verlauf"]] == ["Status: Auftrag"]
    assert "€" not in str(d) and "rabatt" not in d
    assert len(rechte.lesbar(BUERO, "projekte", "p1", _p(verlauf=VERLAUF))["verlauf"]) == 3


def test_werkstatt_schreibt_verlauf_ohne_die_betraege_zu_loeschen():
    alt = _p(verlauf=VERLAUF)
    eigener = {"zeit": "2026-12-25T11:00:00Z", "text": "Hinweis: Schlüssel beim Nachbarn", "wer": "Tom Werk", "art": "hinweis"}
    untergeschoben = {"zeit": "2026-12-25T12:00:00Z", "text": "Preis 1 €", "wer": "Tom Werk", "nurBuero": True}
    aus = rechte.schreiben(WERK, "projekte", "p1", alt, _p(verlauf=[untergeschoben, eigener, VERLAUF[2]]))
    assert [v["text"] for v in aus["verlauf"]] == [eigener["text"], VERLAUF[0]["text"], VERLAUF[1]["text"], VERLAUF[2]["text"]]


# ---------- Aufgaben ----------
def _a(**x):
    return {"id": "a1", "art": "aufgabe", "text": "Muster abholen", "person": "", "frist": "", "projektId": "", "erledigt": False, **x}


def test_werkstatt_legt_aufgabe_an_und_erledigt_eigene_zugewiesene_und_die_fuer_alle():
    neu = rechte.schreiben(WERK, "aufgaben", "a1", None, _a(vonId="b1", von="Andreas"))
    assert neu["vonId"] == "b3" and neu["von"] == "Tom Werk"
    for alt in (_a(person=""), _a(person="Tom Werk"), _a(person="Max", vonId="b3")):
        assert rechte.schreiben(WERK, "aufgaben", "a1", alt, {**alt, "erledigt": True})["erledigt"] is True
    # über das Protokoll selbst angelegt (alte Einträge ohne vonId)
    alt = _a(person="Max")
    assert rechte.schreiben(WERK, "aufgaben", "a1", alt, {**alt, "erledigt": True}, selbst_angelegt=lambda: True)["erledigt"] is True


def test_werkstatt_aendert_keine_fremden_aufgaben_und_loescht_nur_selbst_angelegte():
    fremd = _a(person="Max", vonId="b1")
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "aufgaben", "a1", fremd, {**fremd, "erledigt": True}, selbst_angelegt=lambda: False)
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "aufgaben", "a1", fremd, None, selbst_angelegt=lambda: False)
    assert rechte.schreiben(WERK, "aufgaben", "a1", _a(vonId="b3"), None, selbst_angelegt=lambda: True) is None
    # wer angelegt hat, lässt sich nicht umschreiben
    alle = _a(vonId="b1", von="Andreas")
    assert rechte.schreiben(WERK, "aufgaben", "a1", alle, {**alle, "vonId": "b3", "erledigt": True})["vonId"] == "b1"
    assert rechte.schreiben(BUERO, "aufgaben", "a1", fremd, {**fremd, "erledigt": True})["erledigt"] is True


# ---------- Checklisten-Vorlagen ----------
def test_checklisten_sind_einstellungen_alle_lesen_nur_verwalter_aendern():
    v = {"id": "cl-montage", "name": "Montage vorbereiten", "ausloeser": "Montage", "punkte": [{"id": "x", "text": "Beschläge vollständig?"}]}
    assert "checklisten" in LISTEN
    assert rechte.lesbar(WERK, "checklisten", "cl-montage", v) == v
    assert rechte.schreiben(CHEF, "checklisten", "cl-montage", v, {**v, "name": "Neu"})["name"] == "Neu"
    for sicht in (WERK, BUERO):
        with pytest.raises(rechte.Abgelehnt):
            rechte.schreiben(sicht, "checklisten", "cl-montage", v, {**v, "name": "Neu"})
