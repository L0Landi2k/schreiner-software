"""Projektmappe (app/js/dokumente.js): Dokumente am Projekt und ihre Dateien am Server.

Geprüft wird, dass Rollen ohne Preise „nur Büro“-Dokumente weder im Datenstand noch als Datei bekommen (auch nicht über
eine geratene Kennung), dass sie selbst hochladen können und dass beim Zurückschreiben nichts Verborgenes verloren geht.
"""
import json
import subprocess
from pathlib import Path

import pytest

from apps.plattform import abgleich, rechte
from apps.plattform.mischen import dokumente_mischen, mischen_datensatz
from apps.plattform.models import Datensatz

from .test_betrieb import JPEG, PDF, _an, ablage  # noqa: F401  (ablage ist eine Fixture)
from .test_server import _alles, _schicken, betrieb  # noqa: F401

WERK = rechte.Sicht(False, False, False, "b3", "Tom Werk")
BUERO = rechte.Sicht(False, True, True, "b1", "Anna Büro")
WURZEL = Path(__file__).resolve().parents[3]


def _d(id, **x):
    return {"id": id, "name": f"{id}.pdf", "art": "plan", "typ": "application/pdf", "groesse": 1000, "wer": "Anna Büro",
            "benutzerId": "b1", "zeit": "2026-12-25T08:00:00Z", "datei": f"pdok:{id}datei", "nurBuero": False,
            "quelle": "upload", **x}


def _p(**x):
    return {"id": "p1", "titel": "Schrank", "status": "Fertigung", "kundeId": "k1", "positionen": [], **x}


PLAN = _d("plan")
ANGEBOT = _d("angebot", art="angebot", nurBuero=True, name="Angebot AN-2026-001.pdf", quelle="versand", bezug="angebot:f1")


# ---------- Filterung und Zurückschreiben (rechte.py) ----------

def test_werkstatt_bekommt_keine_nur_buero_dokumente():
    p = _p(dokumente=[PLAN, ANGEBOT, {"id": "unklar", "name": "ohne Kennzeichen.pdf", "datei": "pdok:unklar1"}])
    sicht = rechte.lesbar(WERK, "projekte", "p1", p)
    assert [d["id"] for d in sicht["dokumente"]] == ["plan"]  # ohne ausdrückliches nurBuero: false bleibt es beim Büro
    assert "AN-2026-001" not in json.dumps(sicht)
    assert rechte.lesbar(BUERO, "projekte", "p1", p)["dokumente"] == p["dokumente"]


def test_werkstatt_schreibt_zurueck_und_nur_buero_bleibt_am_server():
    alt = _p(dokumente=[PLAN, ANGEBOT])
    gesehen = rechte.lesbar(WERK, "projekte", "p1", alt)
    foto = _d("foto", name="Baustelle.jpg", typ="image/jpeg", art="foto-baustelle", benutzerId="b1", wer="Anna Büro", nurBuero=True)
    aus = rechte.schreiben(WERK, "projekte", "p1", alt, {**gesehen, "dokumente": [*gesehen["dokumente"], foto], "notizen": "neu"})
    assert [d["id"] for d in aus["dokumente"]] == ["plan", "angebot", "foto"]
    assert aus["dokumente"][1] == ANGEBOT
    neu = aus["dokumente"][2]
    assert neu["benutzerId"] == "b3" and neu["wer"] == "Tom Werk" and neu["nurBuero"] is False  # nie fremder Name, nie verborgen
    # Feld fehlt ganz (alter Programmstand am Gerät) oder Liste leer: nichts geht verloren
    assert rechte.schreiben(WERK, "projekte", "p1", alt, _p())["dokumente"] == alt["dokumente"]
    assert rechte.schreiben(WERK, "projekte", "p1", alt, _p(dokumente=[]))["dokumente"] == alt["dokumente"]


def test_werkstatt_aendert_und_loescht_nur_eigene_dokumente():
    eigen = _d("eigen", benutzerId="b3", wer="Tom Werk", name="Foto.jpg")
    alt = _p(dokumente=[PLAN, ANGEBOT, eigen])
    weg = {"id": "eigen", "name": "Foto.jpg", "geloescht": "2026-12-25T10:00:00Z", "geloeschtVon": "jemand anderes"}
    neu = _p(dokumente=[
        {**PLAN, "name": "verfälscht.pdf", "nurBuero": True, "geloescht": "x"},      # fremdes: bleibt
        {**ANGEBOT, "nurBuero": False, "datei": "pdok:untergeschoben"},               # verborgenes mit geratener id: bleibt
        weg,
    ])
    aus = {d["id"]: d for d in rechte.schreiben(WERK, "projekte", "p1", alt, neu)["dokumente"]}
    assert aus["plan"] == PLAN and aus["angebot"] == ANGEBOT
    assert aus["eigen"]["geloescht"] == "2026-12-25T10:00:00Z" and aus["eigen"]["geloeschtVon"] == "Tom Werk" and "datei" not in aus["eigen"]
    # umbenennen und Art ändern am eigenen; „nur Büro“ kann die Werkstatt nicht setzen
    aus = rechte.schreiben(WERK, "projekte", "p1", alt, _p(dokumente=[{**eigen, "name": "Küche.jpg", "art": "foto-fertig", "nurBuero": True, "datei": "pdok:anders"}]))
    e = next(d for d in aus["dokumente"] if d["id"] == "eigen")
    assert e["name"] == "Küche.jpg" and e["art"] == "foto-fertig" and e["nurBuero"] is False and e["datei"] == eigen["datei"]
    # Ein Löschvermerk für etwas Unbekanntes legt nichts an
    aus = rechte.schreiben(WERK, "projekte", "p1", alt, _p(dokumente=[{"id": "neu", "geloescht": "x"}]))
    assert [d["id"] for d in aus["dokumente"]] == ["plan", "angebot", "eigen"]


def test_dokumente_mischen_nie_aus_fehlen_loeschen():
    b = [PLAN, ANGEBOT]
    assert [d["id"] for d in dokumente_mischen(b, [PLAN], b)] == ["plan", "angebot"]
    assert [d["id"] for d in dokumente_mischen(b, b, [ANGEBOT])] == ["plan", "angebot"]
    weg = {"id": "plan", "name": "plan.pdf", "geloescht": "2026-12-25T10:00:00Z"}
    assert dokumente_mischen(b, [weg, ANGEBOT], [{**PLAN, "name": "neu.pdf"}, ANGEBOT])[0] == weg
    assert dokumente_mischen(b, [{**PLAN, "name": "neu.pdf"}, ANGEBOT], [weg, ANGEBOT])[0] == weg
    # zwei Geräte laden gleichzeitig hoch: im Datensatz bleiben beide; Felder je Eintrag
    basis, server, geraet = _p(dokumente=[PLAN]), _p(dokumente=[{**PLAN, "art": "sonstiges"}, _d("a")]), _p(dokumente=[{**PLAN, "name": "neu.pdf"}, _d("b")])
    m = mischen_datensatz(basis, geraet, server)["dokumente"]
    assert sorted(d["id"] for d in m) == ["a", "b", "plan"]
    assert m[0]["name"] == "neu.pdf" and m[0]["art"] == "sonstiges"


def test_mischen_wie_in_der_web_app():
    """Dieselben Fälle durch dokumenteMischen in app/js/abgleich.js: beide Fassungen müssen gleich entscheiden."""
    weg = {"id": "plan", "name": "plan.pdf", "geloescht": "2026-12-25T10:00:00Z"}
    faelle = [
        ([PLAN, ANGEBOT], [PLAN], [PLAN, ANGEBOT]),
        ([PLAN, ANGEBOT], [weg, ANGEBOT], [{**PLAN, "name": "neu.pdf"}, ANGEBOT]),
        ([PLAN], [{**PLAN, "name": "neu.pdf"}, _d("b")], [{**PLAN, "art": "sonstiges"}, _d("a")]),
        (None, None, [PLAN]),
    ]
    skript = ("import { dokumenteMischen } from './app/js/abgleich.js'; const f = JSON.parse(process.argv[1]);"
              "console.log(JSON.stringify(f.map(([b, l, s]) => dokumenteMischen(b ?? undefined, l ?? undefined, s ?? undefined, true))))")
    try:
        out = subprocess.run(["node", "--input-type=module", "-e", skript, json.dumps(faelle)], cwd=WURZEL, capture_output=True, text=True, timeout=60, check=True).stdout
    except (OSError, subprocess.SubprocessError) as e:
        pytest.skip(f"Node nicht verfügbar: {e}")
    assert json.loads(out) == [dokumente_mischen(b, l, s, True) for b, l, s in faelle]


# ---------- Über die Schnittstelle: Datenstand und Dateien ----------

def _projekt_mit(betrieb, *dok):  # noqa: F811
    alt = Datensatz.objects.get(betrieb=betrieb, liste="projekte", schluessel="p1").daten
    abgleich.system_schreiben(betrieb, [("projekte", "p1", {**alt, "dokumente": list(dok)})], "Test")


def test_dateien_werkstatt_liest_freie_dokumente_aber_keine_nur_buero(betrieb, django_user_model, ablage):  # noqa: F811
    anna, _ = _an(betrieb, django_user_model, "anna", "b1")
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    assert anna.put("/api/v1/ablage/pdok/planxyz12345", PDF, content_type="application/pdf").status_code == 200
    assert anna.put("/api/v1/ablage/pdok/angebotxyz123", PDF + b"\n%preise", content_type="application/pdf").status_code == 200
    # Datei liegt am Server, aber kein Projekt führt sie: ohne Preisrecht nicht lesbar (geratene Kennung)
    assert tom.get("/api/v1/ablage/pdok/planxyz12345").status_code == 404
    assert anna.get("/api/v1/ablage/pdok/planxyz12345").status_code == 200
    _projekt_mit(betrieb, _d("plan", datei="pdok:planxyz12345"), _d("angebot", datei="pdok:angebotxyz123", art="angebot", nurBuero=True))
    r = tom.get("/api/v1/ablage/pdok/planxyz12345")
    assert r.status_code == 200 and b"".join(r.streaming_content) == PDF and r["Content-Type"] == "application/pdf"
    assert tom.get("/api/v1/ablage/pdok/angebotxyz123").status_code == 404
    assert anna.get("/api/v1/ablage/pdok/angebotxyz123").status_code == 200
    # Im Datenstand der Werkstatt fehlt das Angebot, beim Büro nicht
    d, _stand = _alles(tom)
    assert [x["id"] for x in d[("projekte", "p1")]["d"]["dokumente"]] == ["plan"]
    d_buero, _stand = _alles(anna)
    assert [x["id"] for x in d_buero[("projekte", "p1")]["d"]["dokumente"]] == ["plan", "angebot"]
    # Das Büro stellt den Plan auf „nur Büro“: sofort nicht mehr lesbar; gelöschte ebenso
    _projekt_mit(betrieb, _d("plan", datei="pdok:planxyz12345", nurBuero=True))
    assert tom.get("/api/v1/ablage/pdok/planxyz12345").status_code == 404
    _projekt_mit(betrieb, {"id": "plan", "name": "plan.pdf", "nurBuero": False, "geloescht": "2026-12-25T10:00:00Z"})
    assert tom.get("/api/v1/ablage/pdok/planxyz12345").status_code == 404


def test_werkstatt_kann_verborgene_datei_nicht_ueber_eigenen_eintrag_freischalten(betrieb, django_user_model, ablage):  # noqa: F811
    anna, _ = _an(betrieb, django_user_model, "anna", "b1")
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    assert anna.put("/api/v1/ablage/pdok/geheim1234567", PDF, content_type="application/pdf").status_code == 200
    _projekt_mit(betrieb, _d("angebot", datei="pdok:geheim1234567", art="angebot", nurBuero=True))
    d, _stand = _alles(tom)
    p = d[("projekte", "p1")]
    assert p["d"].get("dokumente") == []
    # Tom legt einen eigenen, freien Eintrag an, der auf die verborgene Datei zeigt
    e = _schicken(tom, [{"l": "projekte", "s": "p1", "b": p["v"], "z": 5, "d": {**p["d"], "dokumente": [_d("trick", datei="pdok:geheim1234567")]}}])["ergebnisse"][0]
    assert e["status"] == "ok"
    gespeichert = Datensatz.objects.get(betrieb=betrieb, liste="projekte", schluessel="p1").daten["dokumente"]
    assert [x["id"] for x in gespeichert] == ["angebot", "trick"] and gespeichert[0]["nurBuero"] is True
    assert tom.get("/api/v1/ablage/pdok/geheim1234567").status_code == 404  # ein „nur Büro“-Eintrag sperrt die Datei


def test_werkstatt_laedt_hoch_und_alle_sehen_es(betrieb, django_user_model, ablage):  # noqa: F811
    anna, _ = _an(betrieb, django_user_model, "anna", "b1")
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    udo, _ = _an(betrieb, django_user_model, "udo", "b4")
    assert tom.put("/api/v1/ablage/pdok/baustelle12345", JPEG, content_type="image/jpeg").json() == {"ok": True, "vorhanden": False}
    d, _stand = _alles(tom)
    p = d[("projekte", "p1")]
    foto = _d("foto", datei="pdok:baustelle12345", name="Baustelle.jpg", typ="image/jpeg", art="foto-baustelle", benutzerId="b3", wer="Tom Werk")
    assert _schicken(tom, [{"l": "projekte", "s": "p1", "b": p["v"], "z": 5, "d": {**p["d"], "dokumente": [foto]}}])["ergebnisse"][0]["status"] == "ok"
    for c in (udo, anna):
        r = c.get("/api/v1/ablage/pdok/baustelle12345")
        assert r.status_code == 200 and b"".join(r.streaming_content) == JPEG
    # was schon da ist, überschreibt niemand
    assert udo.put("/api/v1/ablage/pdok/baustelle12345", JPEG + b"x", content_type="image/jpeg").json()["vorhanden"] is True


def test_buero_ohne_den_eintrag_loescht_ihn_nicht(betrieb, django_user_model):
    """Ein Gerät mit Preisrecht, dem ein Dokument fehlt (älterer Stand), schreibt das Projekt: der Eintrag bleibt."""
    anna, _ = _an(betrieb, django_user_model, "anna", "b1")
    _projekt_mit(betrieb, _d("plan"), _d("foto"))
    d, _stand = _alles(anna)
    p = d[("projekte", "p1")]
    neu = {**p["d"], "notizen": "geändert", "dokumente": [{**p["d"]["dokumente"][0], "name": "Grundriss.pdf"}]}
    assert _schicken(anna, [{"l": "projekte", "s": "p1", "b": p["v"], "z": 5, "d": neu}])["ergebnisse"][0]["status"] == "ok"
    gespeichert = Datensatz.objects.get(betrieb=betrieb, liste="projekte", schluessel="p1").daten
    assert [(x["id"], x["name"]) for x in gespeichert["dokumente"]] == [("plan", "Grundriss.pdf"), ("foto", "foto.pdf")]
    assert gespeichert["notizen"] == "geändert"


def test_groesse_aus_den_regeln_und_typen(betrieb, django_user_model, ablage):  # noqa: F811
    tom, _ = _an(betrieb, django_user_model, "tom", "b3")
    assert tom.put("/api/v1/ablage/pdok/keindokument1", b"PK\x03\x04zip", content_type="application/pdf").status_code == 415
    abgleich.system_schreiben(betrieb, [("_einstellung", "regeln.dokumente", {"w": {"maxMb": 1, "arten": []}})], "Test")
    r = tom.put("/api/v1/ablage/pdok/zugross123456", PDF + b"%" * (1024 * 1024), content_type="application/pdf")
    assert r.status_code == 413 and "höchstens 1 MB" in r.json()["fehler"]
    assert tom.put("/api/v1/ablage/pdok/passt12345678", PDF, content_type="application/pdf").status_code == 200
