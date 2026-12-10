"""Gleiche Fälle wie app/tests/preise.test.mjs, gleiche Testdateien. Ohne Datenbank."""
import copy
import json
import math
import re
import subprocess
from pathlib import Path

import pytest

from apps.preisimport import lesen as P

DATEN = Path(__file__).resolve().parents[3] / "app" / "tests" / "daten"


def datei(name):
    return (DATEN / name).read_text(encoding="utf-8")


def materialien():
    """Startmaterialien der Web-App (app/js/standard.js) über Node, sonst eine kleine Auswahl."""
    try:
        out = subprocess.run(["node", "--input-type=module", "-e", "import { standard } from './app/js/standard.js'; console.log(JSON.stringify(standard().materialien))"],
                             cwd=DATEN.parents[2], capture_output=True, text=True, timeout=20, check=True).stdout
        return json.loads(out)
    except (OSError, subprocess.SubprocessError, ValueError):
        P_ = {"formatL": 2800, "formatB": 2070}
        return [
            {"id": "sp-weiss", "einheit": "m²", "preis": 9.5, "lieferant": "kloepfer", "artnr": "", **P_},
            {"id": "kante-weiss", "einheit": "lfm", "preis": 0.45, "lieferant": "kloepfer", "artnr": ""},
            {"id": "band", "einheit": "Stk", "preis": 4.2, "lieferant": "seefelder", "artnr": ""},
            {"id": "mdf-roh", "einheit": "m²", "preis": 8.9, "lieferant": "kloepfer", "artnr": "", **P_},
            {"id": "rueckwand", "einheit": "m²", "preis": 6.8, "lieferant": "kloepfer", "artnr": "", **P_},
            {"id": "sp-eiche", "einheit": "m²", "preis": 14.9, "lieferant": "kloepfer", "artnr": "", **P_},
            {"id": "mdf-lack", "einheit": "m²", "preis": 11.5, "lieferant": "kloepfer", "artnr": "", **P_},
        ]


def test_zahlen_und_einheiten():
    assert P.zahl_lesen("1.234,56") == pytest.approx(1234.56)
    assert P.zahl_lesen("1,234.50") == pytest.approx(1234.5)
    assert P.zahl_lesen("1.234") == 1234
    assert math.isnan(P.zahl_lesen("abc"))
    assert P.einheit_norm("MTK") == "m²"
    assert P.einheit_norm("RO") == "Pak"
    assert P.einheit_norm("C62") == "Stk"


def test_datanorm4():
    d = P.datanorm_lesen(datei("datanorm4.001"))
    a = {x["artnr"]: x for x in d["artikel"]}
    assert d["version"] == 4
    assert a["100200"]["preis"] == pytest.approx(9.9)
    assert a["100200"]["ean"] == "4007654321098" and a["100200"]["hersteller"] == ""
    assert a["100400"]["preiseinheit"] == 100 and a["100400"]["preisart"] == "liste"
    assert d["geloescht"] == ["100900"]


def test_datanorm5_bmecat_csv_json():
    d5 = P.datanorm_lesen(datei("datanorm5.txt"))
    assert d5["version"] == 5 and d5["artikel"][0]["preis"] == pytest.approx(4.35)
    b = P.bmecat_lesen(datei("bmecat.xml"))
    assert b["artikel"][0]["preis"] == pytest.approx(33.2)
    assert b["artikel"][0]["name"] == "Multiplex Birke 18 mm & BB/BB"
    assert b["artikel"][1]["name"] == "Innentür Weißlack 860 × 1985"
    c = P.preisliste_lesen(text=datei("preisliste.csv"), dateiname="preisliste.csv")
    assert c["spalten"]["preis"] == "Ihr Preis (netto)" and c["artikel"][1]["preiseinheit"] == 100
    assert c["artikel"][2]["preis"] == 1234
    j = P.json_preise_lesen(json.dumps({"artikel": [{"artnr": "1", "preis": "12,5", "einheit": "M2"}, {"preis": 3}]}))
    assert len(j["artikel"]) == 1 and j["artikel"][0]["einheit"] == "m²"
    assert P.format_erkennen(datei("datanorm4.001"), "DATANORM.001") == "datanorm"
    assert P.format_erkennen(datei("bmecat.xml")) == "bmecat"


def test_abgleich_und_uebernehmen():
    mats = materialien()
    m = {x["id"]: x for x in mats}
    m["sp-weiss"]["artnr"] = "100200"
    m["kante-weiss"].update(artnr="100300", umrechnung=100, liefereinheit="Pak")
    m["band"].update(artnr="100400", lieferant="kloepfer")
    m["mdf-roh"]["artnr"] = "100500"
    m["rueckwand"]["artnr"] = "100600"
    m["sp-eiche"]["artnr"] = "999999"
    m["mdf-lack"]["artnr"] = "100900"
    liste = P.datanorm_lesen(datei("datanorm4.001"))
    ab = P.preisabgleich(mats, "kloepfer", liste, {"rabatt": 20}, 15)
    z = {x["materialId"]: x for x in ab["zeilen"]}
    assert z["sp-weiss"]["neu"] == pytest.approx(9.9)
    assert z["kante-weiss"]["neu"] == pytest.approx(0.47)
    assert z["band"]["neu"] == pytest.approx(4.16)
    assert z["mdf-roh"]["neu"] == pytest.approx(51.5 / (2.8 * 2.07), abs=1e-3)
    assert z["rueckwand"]["status"] == "pruefen" and re.search("15 %", z["rueckwand"]["grund"])
    assert z["mdf-lack"]["status"] == "geloescht"
    assert any(x["artnr"] == "100700" for x in ab["ohneMaterial"])
    ab2 = P.preisabgleich(mats, "kloepfer", liste, {"rabatt": 20, "rabattgruppen": {"BE": 30}}, 15)
    assert next(x for x in ab2["zeilen"] if x["materialId"] == "band")["neu"] == pytest.approx(3.64)

    kopie = copy.deepcopy(mats)
    ohne, ab0 = P.automatisch_anwenden(kopie, "kloepfer", liste, {"rabatt": 20}, 15, datum="2026-12-10")
    assert ohne == [] and ab0["bestaetigt"] is False  # neue Datei-Art: erst ein Mensch
    q = {"rabatt": 20, "geprueft": P.quelle_signatur(liste)}
    fertig, _ = P.automatisch_anwenden(kopie, "kloepfer", liste, q, 15, datum="2026-12-10", herkunft="Datanorm", verlauf_max=2)
    k = {x["id"]: x for x in kopie}
    assert len(fertig) == 4
    assert k["sp-weiss"]["preis"] == pytest.approx(9.9) and k["sp-weiss"]["preisStand"] == "2026-12-10"
    assert k["sp-weiss"]["preisVerlauf"][-1]["preis"] == pytest.approx(9.5)
    assert k["rueckwand"]["preis"] == pytest.approx(6.8)


def test_faellig():
    assert P.preisquelle_faellig({"rhythmusTage": 7, "letzterAbruf": "2026-12-01"}, "2026-12-08")
    assert not P.preisquelle_faellig({"rhythmusTage": 7, "letzterAbruf": "2026-12-02"}, "2026-12-08")
    assert not P.preisquelle_faellig({"rhythmusTage": 0}, "2026-12-08")


FAELLE = json.loads(datei("faelle.json"))


@pytest.mark.parametrize("ein,punkt,soll", FAELLE["zahlen"])
def test_gemeinsame_zahlen(ein, punkt, soll):
    ist = P.zahl_lesen(ein, punkt)
    assert math.isnan(ist) if soll is None else ist == pytest.approx(soll, abs=1e-9)


@pytest.mark.parametrize("f", FAELLE["abgleich"], ids=[f["name"] for f in FAELLE["abgleich"]])
def test_gemeinsame_faelle(f):
    mats = copy.deepcopy(f["materialien"])
    liste = P.preisliste_lesen(text=f["text"], format=f["format"], quelle=f.get("quelle") or {})
    ab = P.preisabgleich(mats, "L", liste, f.get("quelle") or {}, f.get("schwelle", 15))
    for mid, (status, neu) in f["erwartet"].items():
        z = next(x for x in ab["zeilen"] if x["materialId"] == mid)
        assert z["status"] == status, (mid, z["grund"])
        assert z["neu"] is None if neu is None else z["neu"] == pytest.approx(neu, abs=1e-3)


def test_json_eingang_robust():
    for kaputt in ("[null]", '"x"', '{"artikel":[1]}', '{"artikel":null}', '{"artikel":[],"geloescht":5}', "{"):
        d = P.json_preise_lesen(kaputt)
        assert d["artikel"] == []
    assert P.json_preise_lesen('{"artikel":[{"artnr":null,"artikelnummer":"A","preis":1}]}')["artikel"][0]["artnr"] == "A"
