"""Zahlungen und Mahnungen an festgeschriebenen Rechnungen: anhängen ja, alles andere nein."""
import pytest

from apps.plattform.mischen import eintraege_vereinen

from .test_server import _alles, _login, _schicken, _zugang, betrieb  # noqa: F401 – betrieb ist die Fixture


def _rechnung(c):
    d, _ = _alles(c)
    x = d[("rechnungen", "r1")]
    return dict(x["d"]), x["v"]


def _senden(c, daten, v):
    return _schicken(c, [{"l": "rechnungen", "s": "r1", "d": daten, "b": v}])["ergebnisse"][0]


Z1 = {"id": "z1", "datum": "2026-12-10", "betrag": 500, "art": "Überweisung", "notiz": "", "wer": "Anna Büro", "zeit": "2026-12-10T09:00:00Z"}
Z2 = {"id": "z2", "datum": "2026-12-12", "betrag": 690, "art": "Bar", "notiz": "", "wer": "Anna Büro", "zeit": "2026-12-12T09:00:00Z"}
M1 = {"id": "m1", "stufe": 1, "name": "Zahlungserinnerung", "datum": "2026-12-24", "frist": "2026-12-31", "gebuehr": 0, "wer": "Anna Büro"}


@pytest.fixture
def buero(betrieb, django_user_model):  # noqa: F811
    c, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(c, "anna")
    return c


def test_eintraege_vereinen_nach_id_und_loeschvermerk():
    a = [{"id": "1", "betrag": 5}, {"id": "2", "betrag": 7}]
    b = [{"id": "2", "geloescht": "t"}, {"id": "3", "betrag": 9}, {"id": "1", "betrag": 99}, "kaputt", {"ohne": "id"}]
    aus = {x["id"]: x for x in eintraege_vereinen(a, b)}
    assert aus == {"1": {"id": "1", "betrag": 5}, "2": {"id": "2", "geloescht": "t"}, "3": {"id": "3", "betrag": 9}}
    assert eintraege_vereinen(None, [{"id": "x"}]) == [{"id": "x"}]
    assert eintraege_vereinen([{"id": "x"}], None) == [{"id": "x"}]
    # ein Löschvermerk lässt sich nicht wieder überschreiben
    assert eintraege_vereinen([{"id": "2", "geloescht": "t"}], [{"id": "2", "betrag": 7}]) == [{"id": "2", "geloescht": "t"}]


def test_zahlung_anhaengen_geht_betrag_aendern_nicht(buero):
    r, v = _rechnung(buero)
    e = _senden(buero, {**r, "zahlungen": [Z1]}, v)
    assert e["status"] == "ok" and e["d"]["zahlungen"] == [Z1] and e["d"]["brutto"] == 1190
    # Rechnungsbetrag ändern: abgelehnt, auch zusammen mit einer Zahlung
    r, v = _rechnung(buero)
    for falsch in ({**r, "brutto": 1000}, {**r, "netto": 1, "zahlungen": [Z1, Z2]}, {**r, "nr": "RE-2026-0099"}, {**r, "positionen": [{"titel": "neu"}]}):
        e = _senden(buero, falsch, v)
        assert e["status"] == "abgelehnt" and "festgeschrieben" in e["grund"], e
    assert _rechnung(buero)[0]["zahlungen"] == [Z1]


def test_gebuchte_zahlung_ist_unveraenderbar_und_wird_nur_mit_vermerk_geloescht(buero):
    r, v = _rechnung(buero)
    e = _senden(buero, {**r, "zahlungen": [Z1]}, v)
    # nachträglich den Betrag der Zahlung ändern: der gebuchte Eintrag bleibt
    e = _senden(buero, {**e["d"], "zahlungen": [{**Z1, "betrag": 5}]}, e["v"])
    assert e["status"] == "ok" and e["d"]["zahlungen"] == [Z1]
    # Zahlung einfach weglassen: sie bleibt
    e = _senden(buero, {**e["d"], "zahlungen": []}, e["v"])
    assert e["d"]["zahlungen"] == [Z1]
    # Löschvermerk: gilt, und der alte Stand eines anderen Geräts holt die Zahlung nicht zurück
    weg = {"id": "z1", "geloescht": "2026-12-11T08:00:00Z", "geloeschtVon": "Anna Büro"}
    e = _senden(buero, {**e["d"], "zahlungen": [weg]}, e["v"])
    assert e["d"]["zahlungen"] == [weg]
    e = _senden(buero, {**e["d"], "zahlungen": [Z1]}, e["v"])
    assert e["d"]["zahlungen"] == [weg]


def test_zwei_geraete_buchen_je_eine_teilzahlung_beide_bleiben(betrieb, django_user_model, buero):  # noqa: F811
    c2, _ = _zugang(betrieb, django_user_model, "bea", "b1")
    _login(c2, "bea")
    r, v = _rechnung(buero)
    e1 = _senden(buero, {**r, "zahlungen": [Z1]}, v)
    # das zweite Gerät kennt Z1 noch nicht und schickt mit der alten Fassung nur seine eigene Zahlung
    e2 = _senden(c2, {**r, "zahlungen": [Z2], "bezahltAm": ""}, v)
    assert e1["status"] == "ok" and e2["status"] in ("ok", "gemischt"), e2
    assert sorted(z["id"] for z in _rechnung(buero)[0]["zahlungen"]) == ["z1", "z2"]


def test_mahnung_und_mahnsperre_anhaengen(buero):
    r, v = _rechnung(buero)
    e = _senden(buero, {**r, "mahnungen": [M1], "mahnsperre": {"grund": "Reklamation", "wer": "Anna Büro"}}, v)
    assert e["status"] == "ok" and e["d"]["mahnungen"] == [M1] and e["d"]["mahnsperre"]["grund"] == "Reklamation"
    e = _senden(buero, {**e["d"], "mahnungen": [{**M1, "gebuehr": 99}], "mahnsperre": None}, e["v"])
    assert e["d"]["mahnungen"] == [M1] and e["d"]["mahnsperre"] is None


def test_datev_exportvermerk_an_festgeschriebener_rechnung(buero):
    r, v = _rechnung(buero)
    e = _senden(buero, {**r, "datev": [{"am": "2026-12-20T10:00:00Z", "stapel": "A"}]}, v)
    assert e["status"] == "ok" and len(e["d"]["datev"]) == 1
    e = _senden(buero, {**e["d"], "datev": [{"am": "2026-12-21T10:00:00Z", "stapel": "B"}]}, e["v"])
    assert sorted(x["stapel"] for x in e["d"]["datev"]) == ["A", "B"], "Vermerke werden vereinigt, nicht ersetzt"


def test_werkstatt_sieht_weder_rechnungen_noch_zahlungsregeln_und_bucht_nichts(betrieb, django_user_model, buero):  # noqa: F811
    from apps.plattform import abgleich

    abgleich.system_schreiben(betrieb, [("_einstellung", "regeln.mahnung", {"stufen": [{"id": "s", "name": "Mahnung", "gebuehr": 5}]}), ("_einstellung", "regeln.zahlung", {"skontoProzent": 2})], "Test")
    c, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(c, "tom")
    d, _ = _alles(c)
    assert ("rechnungen", "r1") not in d
    assert not [k for k in d if k[0] == "_einstellung" and k[1].startswith(("regeln.mahnung", "regeln.zahlung", "regeln.erechnung"))]
    e = _schicken(c, [{"l": "rechnungen", "s": "r1", "d": {"id": "r1", "zahlungen": [Z1]}, "b": 0}])["ergebnisse"][0]
    assert e["status"] == "abgelehnt"
    assert "zahlungen" not in _rechnung(buero)[0]
