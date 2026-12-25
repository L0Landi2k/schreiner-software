"""Projektarten, Kleinauftrag, Wartung (app/js/arten.js): was Rollen ohne Preise sehen und schreiben.

Wartungsverträge tragen die Pauschale und gehören dem Büro; „Erledigt melden“ darf die Werkstatt; Festpreis,
Auswahl beim Auftrag und der eingefrorene Nachlass bleiben für sie verborgen und beim Zurückschreiben erhalten.
"""
import json

import pytest

from apps.plattform import rechte
from apps.plattform.mischen import LISTEN

WERK = rechte.Sicht(False, False, False, "b3", "Tom Werk")
BUERO = rechte.Sicht(False, True, True, "b1", "Anna Büro")
VERTRAG = {"id": "w1", "kundeId": "k1", "objekt": "Haustür", "intervallMonate": 12, "preis": 123.45, "letzte": "2026-01-10"}


def _p(**x):
    return {"id": "p1", "titel": "Tür richten", "art": "klein", "status": "Auftrag", "kundeId": "k1", "rabatt": 7,
            "positionen": [{"id": "x1", "titel": "Tür richten", "stueck": 1, "preisManuell": 95.5, "zeilen": []},
                           {"id": "x2", "art": "abschnitt", "titel": "Flur"},
                           {"id": "x3", "titel": "Griff", "stueck": 1, "wahl": "optional", "preisManuell": 33.3, "zeilen": []}],
            "auftragStand": {"datum": "2026-12-01", "netto": 95.5, "rabatt": 7}, **x}


def test_wartungen_sind_eine_liste_und_fuer_die_werkstatt_nicht_sichtbar():
    assert "wartungen" in LISTEN
    assert rechte.lesbar(WERK, "wartungen", "w1", VERTRAG) is None
    assert rechte.lesbar(BUERO, "wartungen", "w1", VERTRAG) == VERTRAG
    assert "preis" in rechte.PREIS_PFADE["wartungen"]
    with pytest.raises(rechte.Abgelehnt):  # schreiben kann sie ihn auch nicht
        rechte.schreiben(WERK, "wartungen", "w1", VERTRAG, {**VERTRAG, "preis": 1})


def test_werkstatt_sieht_art_und_gliederung_aber_keinen_festpreis():
    sicht = rechte.lesbar(WERK, "projekte", "p1", _p())
    text = json.dumps(sicht)
    assert sicht["art"] == "klein"
    assert [x.get("wahl") or x.get("art") or "" for x in sicht["positionen"]] == ["", "abschnitt", "optional"]
    assert "95.5" not in text and "33.3" not in text and "auftragStand" not in sicht and "rabatt" not in sicht


def test_werkstatt_meldet_erledigt_und_preise_bleiben_am_server():
    alt = _p()
    gesehen = rechte.lesbar(WERK, "projekte", "p1", alt)
    erledigt = {"datum": "2026-12-12", "wer": "Tom Werk", "notiz": "Band nachgestellt", "foto": "foto:f1", "unterschrift": None}
    aus = rechte.schreiben(WERK, "projekte", "p1", alt, {**gesehen, "status": "Erledigt", "erledigt": erledigt, "art": "auftrag"})
    assert aus["status"] == "Erledigt" and aus["erledigt"] == erledigt
    assert aus["art"] == "klein"  # die Projektart ändert das Büro
    assert aus["positionen"] == alt["positionen"] and aus["auftragStand"] == alt["auftragStand"] and aus["rabatt"] == 7


def test_projektarten_aendert_nur_der_verwalter():
    arten = [{"id": "auftrag", "name": "Auftrag"}]
    assert any("regeln.projektarten".startswith(p) for p in rechte.NUR_VERWALTER_EINSTELLUNG)
    assert rechte.lesbar(WERK, rechte.EINSTELLUNG, "regeln.projektarten", {"id": "regeln.projektarten", "wert": arten}) is not None
