"""Lager: gleichzeitige Buchungen zusammenführen, Inventur und Bestand mit Rechten (app/js/lager.js, abgleich.js)."""
import pytest

from apps.plattform import rechte
from apps.plattform.mischen import LISTEN, lager_mischen, mischen_datensatz

WERK = rechte.Sicht(False, False, False, "b3", "Tom Werk")
BUERO = rechte.Sicht(False, True, True, "b2", "Eva Büro")


def _m(bestand=10, **x):
    return {"id": "tp", "name": "Testplatte", "einheit": "Stk", "preis": 12.5, "bestand": bestand, "mindest": 0, **x}


def _p(**x):
    return {"id": "p1", "titel": "Regal", "status": "Fertigung", "positionen": [], **x}


def _zusammen(liste, b, l, f):
    return lager_mischen(liste, b, l, f, mischen_datensatz(b, l, f), "2026-12-25T10:00:00.000Z")


# ---------- gleichzeitig gebucht ----------
def test_zwei_handys_entnehmen_gleichzeitig_bestand_ist_die_summe_der_aenderungen():
    m = _zusammen("materialien", _m(10), _m(7), _m(8))
    assert m["bestand"] == 5 and not m.get("bestandPruefen")
    # nur eine Seite hat gebucht: deren Stand
    assert _zusammen("materialien", _m(10), _m(7), _m(10))["bestand"] == 7
    assert _zusammen("materialien", _m(10), _m(10), _m(12))["bestand"] == 12


def test_gleichzeitig_mehr_entnommen_als_da_ist_bleibt_bei_null_mit_vermerk():
    m = _zusammen("materialien", _m(10), _m(3), _m(4))
    assert m["bestand"] == 0
    assert "3 mehr entnommen" in m["bestandPruefen"]["text"]


def test_entnahme_am_projekt_ist_je_material_die_summe():
    basis = _p(entnommen=True, entnahme={"tp": 2})
    m = _zusammen("projekte", basis, _p(entnommen=True, entnahme={"tp": 5, "schr": 20}), _p(entnommen=True, entnahme={"tp": 3}))
    assert m["entnahme"] == {"tp": 6, "schr": 20} and m["entnommen"] is True
    # erste Entnahme überhaupt auf beiden Geräten
    m = _zusammen("projekte", _p(), _p(entnommen=True, entnahme={"tp": 3}), _p(entnommen=True, entnahme={"tp": 2}))
    assert m["entnahme"] == {"tp": 5} and m["entnommen"] is True
    # Rückgabe auf einem, Entnahme auf dem anderen Gerät
    m = _zusammen("projekte", basis, _p(entnommen=True, entnahme={"tp": 1}), _p(entnommen=True, entnahme={"tp": 4}))
    assert m["entnahme"] == {"tp": 3}


def test_alter_auftrag_ohne_mengen_wird_nicht_doppelt_gezaehlt():
    basis = _p(entnommen=True)
    m = _zusammen("projekte", basis, _p(entnommen=True, entnahme={"tp": 6, "schr": 4}), _p(entnommen=True, entnahme={"tp": 5}))
    assert m["entnahme"] == {"tp": 6, "schr": 4}


# ---------- Rechte ----------
def test_werkstatt_bucht_bestand_aber_aendert_keine_preise():
    aus = rechte.schreiben(WERK, "materialien", "tp", _m(10), {**_m(7, preis=1, name="Anders"), "bestandPruefen": {"text": "x"}})
    assert aus["bestand"] == 7 and aus["preis"] == 12.5 and aus["name"] == "Testplatte" and aus["bestandPruefen"] == {"text": "x"}
    sicht = rechte.lesbar(WERK, "materialien", "tp", _m(10))
    assert sicht["bestand"] == 10 and "preis" not in sicht


def test_werkstatt_entnimmt_und_gibt_zurueck():
    aus = rechte.schreiben(WERK, "projekte", "p1", _p(), _p(entnommen=True, entnahme={"tp": 3}))
    assert aus["entnommen"] is True and aus["entnahme"] == {"tp": 3}


def _inv(**x):
    return {"id": "i1", "start": "2026-12-20T07:00:00Z", "von": "Eva Büro", "status": "laeuft", "gezaehlt": {}, **x}


def test_inventur_ist_eine_abgleichs_liste_und_fuer_die_werkstatt_sichtbar_ohne_preise():
    assert "inventuren" in LISTEN and "inventuren" in rechte.SICHTBAR_OHNE_PREISE
    fertig = _inv(status="abgeschlossen", ergebnis=[{"id": "tp", "name": "Testplatte", "buch": 10, "menge": 8, "diff": -2, "preis": 12.5}])
    sicht = rechte.lesbar(WERK, "inventuren", "i1", fertig)
    assert sicht["ergebnis"][0]["diff"] == -2 and "preis" not in sicht["ergebnis"][0]
    assert rechte.lesbar(BUERO, "inventuren", "i1", fertig)["ergebnis"][0]["preis"] == 12.5


def test_werkstatt_zaehlt_unter_eigenem_namen_und_schliesst_nicht_ab():
    alt = _inv(gezaehlt={"schr": {"menge": 90, "buch": 100, "wer": "Eva Büro", "zeit": "t0"}})
    neu = _inv(status="abgeschlossen", ende="jetzt", ergebnis=[{"id": "tp", "preis": 1}],
               gezaehlt={"schr": {"menge": 90, "buch": 100, "wer": "Eva Büro", "zeit": "t0"},
                         "tp": {"menge": 8, "buch": 10, "wer": "Jemand anders", "zeit": "t1", "preis": 99}})
    aus = rechte.schreiben(WERK, "inventuren", "i1", alt, neu)
    assert aus["status"] == "laeuft" and "ergebnis" not in aus and "ende" not in aus
    assert aus["gezaehlt"]["schr"]["wer"] == "Eva Büro"
    assert aus["gezaehlt"]["tp"] == {"menge": 8, "buch": 10, "wer": "Tom Werk", "zeit": "t1"}


def test_werkstatt_startet_loescht_und_aendert_abgeschlossene_inventur_nicht():
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "inventuren", "i1", None, _inv())
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "inventuren", "i1", _inv(), None)
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "inventuren", "i1", _inv(status="abgeschlossen"), _inv(gezaehlt={"tp": {"menge": 1}}))
    # Büro darf alles
    fertig = _inv(status="abgeschlossen", ergebnis=[])
    assert rechte.schreiben(BUERO, "inventuren", "i1", _inv(), fertig) == fertig


def test_zwei_geraete_zaehlen_verschiedene_zeilen():
    a = _inv(gezaehlt={"tp": {"menge": 8, "buch": 10, "wer": "Tom Werk", "zeit": "t1"}})
    b = _inv(gezaehlt={"schr": {"menge": 90, "buch": 100, "wer": "Eva Büro", "zeit": "t2"}})
    assert set(mischen_datensatz(_inv(), a, b)["gezaehlt"]) == {"tp", "schr"}
