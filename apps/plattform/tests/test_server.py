"""Tests für den Server-Betrieb der Web-App: Anmeldung, Rechte, Abgleich, Mandantentrennung, Preise, Mail."""
import json
from email.message import EmailMessage

import pytest
from django.test import Client
from django.contrib.auth import get_user_model

from apps.plattform import abgleich, sicherheit
from apps.plattform.mischen import mischen_datensatz, zerlegen
from apps.plattform.models import Betrieb, Datensatz, Mitglied, Postfach, Protokoll

PW = "sehr-geheimes-passwort-1"


def _stand():
    return {
        "version": 1,
        "firma": {"name": "Schreinerei Test"},
        "werte": {"stundensatz": 80, "mwst": 19, "zeitRundung": 5, "fahrtKmPreis": 0.6},
        "texte": {"gruss": "Mit freundlichen Grüßen"},
        "nummern": {"rechnung": 3, "projekt": 10},
        "rollen": [
            {"id": "leitung", "name": "Büro", "preise": True, "kalender": "alle"},
            {"id": "werkstatt", "name": "Werkstatt", "preise": False, "kalender": "eigene"},
        ],
        "benutzer": [
            {"id": "b1", "name": "Anna Büro", "rolle": "leitung"},
            {"id": "b3", "name": "Tom Werk", "rolle": "werkstatt"},
            {"id": "b4", "name": "Udo Werk", "rolle": "werkstatt"},
        ],
        "materialien": [{"id": "sp", "name": "Spanplatte", "preis": 9.5, "einheit": "m²", "bestand": 4, "lieferant": "kloepfer", "artnr": "SP19"}],
        "leistungen": [{"id": "zuschnitt", "name": "Zuschnitt", "minuten": 10, "material": 1.5, "verschleiss": 0.2, "fremd": 0}],
        "projekte": [{
            "id": "p1", "nr": "2026-001", "titel": "Küche", "status": "Auftrag", "rabatt": 3, "notizen": "",
            "positionen": [{"id": "x1", "titel": "Schrank", "preisManuell": 1200, "zeilen": [{"typ": "frei", "betrag": 50, "text": "Kleinteile"}]}],
            "verlauf": [{"zeit": "2026-12-01T08:00:00Z", "text": "Projekt angelegt"}],
        }],
        "rechnungen": [{"id": "r1", "nr": "RE-2026-0003", "netto": 1000, "brutto": 1190, "bezahltAm": "", "storniert": False}],
        "termine": [
            {"id": "t1", "datum": "2026-12-11", "titel": "Montage", "person": "Tom Werk"},
            {"id": "t2", "datum": "2026-12-11", "titel": "Aufmaß", "person": "Udo Werk"},
        ],
        "zeiten": [{"id": "z1", "person": "Udo Werk", "benutzerId": "b4", "stunden": 3, "projektId": "p1"}],
        "post": [{"id": "m1", "betreff": "Rechnung Lieferant"}],
        "lagerbuch": [{"datum": "2026-12-01", "materialId": "sp", "menge": 2}],
        "pinHash": "geheim",
    }


@pytest.fixture
def betrieb(db, django_user_model):
    b = Betrieb.objects.create(name="Schreinerei Test", kurz="test", zwei_faktor_pflicht=False)
    abgleich.system_schreiben(b, [(l, s, d) for (l, s), d in zerlegen(_stand()).items()], "Test")
    b.refresh_from_db()
    return b


def _zugang(b, django_user_model, name, person="", verwalter=False, totp=False):
    u = django_user_model.objects.create_user(username=name, password=PW, first_name=name.title())
    m = Mitglied.objects.create(benutzer=u, betrieb=b, person_id=person, verwalter=verwalter)
    if totp:
        m.totp_geheimnis = sicherheit.totp_geheimnis()
        m.totp_aktiv = True
        m.save()
    c = Client(enforce_csrf_checks=False)
    return c, m


def _login(c, name, code=None):
    d = {"benutzername": name, "passwort": PW}
    if code:
        d["code"] = code
    return c.post("/api/v1/anmelden", json.dumps(d), content_type="application/json")


def _alles(c, seit=0):
    r = c.get(f"/api/v1/stand?seit={seit}")
    assert r.status_code == 200, r.content
    return {(x["l"], x["s"]): x for x in r.json()["datensaetze"]}, r.json()["stand"]


def _schicken(c, aenderungen):
    sicht = c.get("/api/v1/ich").json()["sicht"]
    r = c.post("/api/v1/stand", json.dumps({"aenderungen": aenderungen}), content_type="application/json", HTTP_X_SICHT=sicht)
    assert r.status_code == 200, r.content
    return r.json()


# ---------- Zerlegen und Zusammenführen ----------

def test_zerlegen_trennt_einstellungen_nummern_lagerbuch_und_laesst_geheimes_weg():
    t = zerlegen(_stand())
    assert t[("_einstellung", "werte.stundensatz")] == {"w": 80}
    assert t[("_nummer", "rechnung")] == {"w": 3}
    assert ("_lagerbuch", "2026-12-01|sp|2") in t
    assert ("projekte", "p1") in t
    assert not any("pinHash" in s for _, s in t)


def test_mischen_feldweise_und_verlauf_vereinigt():
    basis = {"titel": "A", "notizen": "", "verlauf": [{"zeit": "1", "text": "a"}]}
    server = {"titel": "A", "notizen": "Büro", "verlauf": [{"zeit": "1", "text": "a"}, {"zeit": "3", "text": "Büro"}]}
    neu = {"titel": "B", "notizen": "", "verlauf": [{"zeit": "1", "text": "a"}, {"zeit": "2", "text": "Gerät"}]}
    m = mischen_datensatz(basis, neu, server)
    assert m["titel"] == "B" and m["notizen"] == "Büro"
    assert [v["text"] for v in m["verlauf"]] == ["Büro", "Gerät", "a"]


# ---------- Anmeldung ----------

def test_ohne_anmeldung_kein_zugriff(betrieb):
    c = Client()
    assert c.get("/api/v1/stand").status_code == 401
    r = c.get("/api/v1/ich")
    assert r.status_code == 401 and r.json()["server"] is True


def test_anmeldung_sperre_nach_fehlversuchen(betrieb, django_user_model):
    c, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    for _ in range(5):
        assert c.post("/api/v1/anmelden", json.dumps({"benutzername": "anna", "passwort": "falsch"}), content_type="application/json").status_code == 401
    assert _login(c, "anna").status_code == 429


def test_zweiter_faktor_noetig_und_einmalig(betrieb, django_user_model):
    c, m = _zugang(betrieb, django_user_model, "anna", "b1", totp=True)
    assert _login(c, "anna").json() == {"zweiterFaktor": True}
    assert c.get("/api/v1/stand").status_code == 401
    code = sicherheit.totp_jetzt(m.totp_geheimnis)
    assert _login(c, "anna", code).status_code == 200
    assert c.get("/api/v1/stand").status_code == 200
    c2 = Client()
    assert _login(c2, "anna", code).status_code == 401  # derselbe Code kein zweites Mal


def test_zweiter_faktor_pflicht_fuer_rollen_mit_preisen(betrieb, django_user_model):
    betrieb.zwei_faktor_pflicht = True
    betrieb.save()
    c, m = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(c, "anna")
    r = c.get("/api/v1/stand")
    assert r.status_code == 403 and r.json()["code"] == "zweiter_faktor_einrichten"
    geheim = c.post("/api/v1/zweiter-faktor/start").json()["geheimnis"]
    assert c.post("/api/v1/zweiter-faktor/bestaetigen", json.dumps({"code": sicherheit.totp_jetzt(geheim)}), content_type="application/json").status_code == 200
    assert c.get("/api/v1/stand").status_code == 200
    # Werkstatt ohne Preise braucht ihn nicht
    w, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(w, "tom")
    assert w.get("/api/v1/stand").status_code == 200


def test_alle_geraete_abmelden(betrieb, django_user_model):
    c, m = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(c, "tom")
    m.sitzung_generation += 1
    m.save()
    assert c.get("/api/v1/stand").status_code == 401


# ---------- Rechte ----------

def test_werkstatt_sieht_keine_preise_und_keine_fremden_termine(betrieb, django_user_model):
    c, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(c, "tom")
    d, _ = _alles(c)
    assert ("rechnungen", "r1") not in d and ("post", "m1") not in d
    assert ("_einstellung", "werte.stundensatz") not in d and d[("_einstellung", "werte.mwst")]["d"] == {"w": 19}
    assert ("_einstellung", "werte.fahrtKmPreis") not in d
    assert "preis" not in d[("materialien", "sp")]["d"] and d[("materialien", "sp")]["d"]["bestand"] == 4
    assert set(d[("leistungen", "zuschnitt")]["d"]) == {"id", "name", "minuten"}
    p = d[("projekte", "p1")]["d"]
    assert "rabatt" not in p and "preisManuell" not in p["positionen"][0] and "betrag" not in p["positionen"][0]["zeilen"][0]
    assert ("termine", "t1") in d and ("termine", "t2") not in d
    assert ("zeiten", "z1") not in d
    alles = json.dumps(list(d.values()), ensure_ascii=False)
    assert "Spanplatte" in alles and "1200" not in alles


def test_werkstatt_schreibt_nur_erlaubte_felder_und_preise_bleiben(betrieb, django_user_model):
    c, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(c, "tom")
    d, _ = _alles(c)
    p = dict(d[("projekte", "p1")]["d"])
    v = d[("projekte", "p1")]["v"]
    p["status"] = "In Fertigung"
    p["titel"] = "Umbenannt"
    p["positionen"] = []
    e = _schicken(c, [{"l": "projekte", "s": "p1", "d": p, "b": v}])["ergebnisse"][0]
    assert e["status"] == "ok" and e["d"]["status"] == "In Fertigung" and e["d"]["titel"] == "Küche"
    gespeichert = Datensatz.objects.get(betrieb=betrieb, liste="projekte", schluessel="p1").daten
    assert gespeichert["positionen"][0]["preisManuell"] == 1200 and gespeichert["rabatt"] == 3
    m = dict(d[("materialien", "sp")]["d"])
    m["bestand"] = 2
    m["preis"] = 0.01
    _schicken(c, [{"l": "materialien", "s": "sp", "d": m, "b": d[("materialien", "sp")]["v"]}])
    gespeichert = Datensatz.objects.get(betrieb=betrieb, liste="materialien", schluessel="sp").daten
    assert gespeichert["bestand"] == 2 and gespeichert["preis"] == 9.5
    for liste, s, x in [("rechnungen", "r9", {"id": "r9", "nr": "X"}), ("benutzer", "b3", {"id": "b3", "name": "Tom", "rolle": "leitung"}),
                        ("_einstellung", "werte.mwst", {"w": 0}), ("projekte", "neu", {"id": "neu"})]:
        e = _schicken(c, [{"l": liste, "s": s, "d": x, "b": 0}])["ergebnisse"][0]
        assert e["status"] == "abgelehnt", (liste, e)
    assert Protokoll.objects.filter(aktion="abgelehnt").count() == 4
    for liste, s, x in [("_nummer", "rechnung", {"w": 99999}), ("_nummer", "rechnung", None), ("_lagerbuch", "2026-12-01|sp|2", None)]:
        assert _schicken(c, [{"l": liste, "s": s, "d": x, "b": d[(liste, s)]["v"]}])["ergebnisse"][0]["status"] == "abgelehnt", (liste, x)
    assert _schicken(c, [{"l": "_lagerbuch", "s": "neu1", "d": {"datum": "2026-12-10", "materialId": "sp", "menge": -1}, "b": 0}])["ergebnisse"][0]["status"] == "ok"


def test_werkstatt_bucht_nur_eigene_zeiten(betrieb, django_user_model):
    c, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(c, "tom")
    e = _schicken(c, [{"l": "zeiten", "s": "z9", "d": {"id": "z9", "person": "Udo Werk", "stunden": 8}, "b": 0}])["ergebnisse"][0]
    assert e["d"]["person"] == "Tom Werk" and e["d"]["benutzerId"] == "b3"
    v = Datensatz.objects.get(betrieb=betrieb, liste="zeiten", schluessel="z1").version
    e = _schicken(c, [{"l": "zeiten", "s": "z1", "d": None, "b": v}])["ergebnisse"][0]
    assert e["status"] == "abgelehnt"


def test_rechnungen_festgeschrieben_nur_bezahlt_und_storno(betrieb, django_user_model):
    c, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(c, "anna")
    d, _ = _alles(c)
    r = dict(d[("rechnungen", "r1")]["d"])
    v = d[("rechnungen", "r1")]["v"]
    e = _schicken(c, [{"l": "rechnungen", "s": "r1", "d": {**r, "netto": 1}, "b": v}])["ergebnisse"][0]
    assert e["status"] == "abgelehnt"
    e = _schicken(c, [{"l": "rechnungen", "s": "r1", "d": {**r, "bezahltAm": "2026-12-10", "storniert": True}, "b": v}])["ergebnisse"][0]
    assert e["status"] == "ok" and e["d"]["bezahltAm"] == "2026-12-10" and e["d"]["storniert"] is True
    assert _schicken(c, [{"l": "rechnungen", "s": "r1", "d": None, "b": e["v"]}])["ergebnisse"][0]["status"] == "abgelehnt"


def test_offline_doppelte_rechnungsnummer_wird_neu_vergeben(betrieb, django_user_model):
    c, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(c, "anna")
    e = _schicken(c, [{"l": "rechnungen", "s": "r2", "d": {"id": "r2", "nr": "RE-2026-0003", "netto": 5}, "b": 0}])["ergebnisse"][0]
    assert e["d"]["nr"] == "RE-2026-0004" and e["d"]["nrUrspruenglich"] == "RE-2026-0003"
    d, _ = _alles(c)
    assert d[("_nummer", "rechnung")]["d"]["w"] == 4


def test_gleichzeitige_aenderungen_werden_feldweise_zusammengefuehrt(betrieb, django_user_model):
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    v, _ = _zugang(betrieb, django_user_model, "chef", "", verwalter=True)
    _login(a, "anna")
    _login(v, "chef")
    d, _ = _alles(a)
    p, ver = d[("projekte", "p1")]["d"], d[("projekte", "p1")]["v"]
    _schicken(a, [{"l": "projekte", "s": "p1", "d": {**p, "notizen": "vom Büro"}, "b": ver}])
    e = _schicken(v, [{"l": "projekte", "s": "p1", "d": {**p, "titel": "Küche Meier"}, "b": ver}])["ergebnisse"][0]
    assert e["d"]["notizen"] == "vom Büro" and e["d"]["titel"] == "Küche Meier"


def test_nur_aenderungen_seit_stand_und_loeschen_wird_gemeldet(betrieb, django_user_model):
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(a, "anna")
    _, stand = _alles(a)
    _schicken(a, [{"l": "kunden", "s": "k1", "d": {"id": "k1", "name": "Meier"}, "b": 0}])
    d, stand2 = _alles(a, stand)
    assert list(d) == [("kunden", "k1")]
    _schicken(a, [{"l": "kunden", "s": "k1", "d": None, "b": d[("kunden", "k1")]["v"]}])
    d, _ = _alles(a, stand2)
    assert d[("kunden", "k1")]["d"] is None


def test_betriebe_sind_getrennt(betrieb, django_user_model):
    anderer = Betrieb.objects.create(name="Andere", kurz="andere", zwei_faktor_pflicht=False)
    c, _ = _zugang(anderer, django_user_model, "fremd", "", verwalter=True)
    _login(c, "fremd")
    d, stand = _alles(c)
    assert d == {} and stand == 0
    _schicken(c, [{"l": "kunden", "s": "k1", "d": {"id": "k1", "name": "Fremd"}, "b": 0}])
    assert not Datensatz.objects.filter(betrieb=betrieb, liste="kunden").exists()


# ---------- Verwaltung ----------

def test_verwaltung_nur_fuer_verwalter_und_startpasswort(betrieb, django_user_model):
    w, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(w, "tom")
    assert w.get("/api/v1/verwaltung/mitglieder").status_code == 403
    v, _ = _zugang(betrieb, django_user_model, "chef", "", verwalter=True)
    _login(v, "chef")
    r = v.post("/api/v1/verwaltung/mitglieder", json.dumps({"benutzername": "udo.werk", "personId": "b4", "name": "Udo Werk"}), content_type="application/json")
    start = r.json()["startpasswort"]
    neu = Client()
    neu.post("/api/v1/anmelden", json.dumps({"benutzername": "udo.werk", "passwort": start}), content_type="application/json")
    assert neu.get("/api/v1/stand").json()["code"] == "passwort_aendern"
    r = neu.post("/api/v1/passwort", json.dumps({"alt": start, "neu": "neues-eigenes-passwort-9"}), content_type="application/json")
    assert r.status_code == 200
    assert neu.get("/api/v1/stand").status_code == 200
    eintraege = v.get("/api/v1/verwaltung/protokoll").json()["eintraege"]
    assert any("udo.werk" in e["text"] for e in eintraege)


def test_einspielen_ueber_schnittstelle(db, django_user_model):
    b = Betrieb.objects.create(name="Neu", kurz="neu", zwei_faktor_pflicht=False)
    v, _ = _zugang(b, django_user_model, "chef", "", verwalter=True)
    _login(v, "chef")
    r = v.post("/api/v1/verwaltung/einspielen", json.dumps({"stand": _stand()}), content_type="application/json")
    assert r.status_code == 200 and r.json()["datensaetze"] > 10
    r = v.post("/api/v1/verwaltung/einspielen", json.dumps({"stand": _stand()}), content_type="application/json")
    assert r.status_code == 409


# ---------- Lieferanten ----------

def test_lieferant_spielt_preise_mit_schluessel_ein(betrieb, django_user_model):
    v, _ = _zugang(betrieb, django_user_model, "chef", "", verwalter=True)
    _login(v, "chef")
    roh = v.post("/api/v1/verwaltung/lieferanten", json.dumps({"lieferantId": "kloepfer"}), content_type="application/json").json()["schluessel"]
    # Die Schlüsselvergabe legt die Preisquelle an und gilt als Bestätigung für JSON (lesen.quelle_signatur)
    assert Datensatz.objects.get(betrieb=betrieb, liste="preisquellen", schluessel="pq-kloepfer").daten["geprueft"] == "json"
    body = json.dumps({"lieferant": "Klöpfer", "artikel": [{"artnr": "SP19", "name": "Spanplatte", "einheit": "m²", "preis": 10.2}]})
    lieferant = Client()
    assert lieferant.post("/api/v1/lieferanten/kloepfer/preise", body, content_type="application/json").status_code == 401
    assert lieferant.post("/api/v1/lieferanten/roggemann/preise", body, content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {roh}").status_code == 401
    r = lieferant.post("/api/v1/lieferanten/kloepfer/preise", body, content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {roh}")
    assert r.status_code == 200 and r.json()["geaendert"] == 1
    m = Datensatz.objects.get(betrieb=betrieb, liste="materialien", schluessel="sp").daten
    assert m["preis"] == 10.2 and m["preisVerlauf"][-1]["preis"] == 9.5
    assert Datensatz.objects.filter(betrieb=betrieb, liste="preisabrufe").count() == 1


def test_preisabruf_nach_zeitplan(betrieb):
    from apps.plattform import preise

    abgleich.system_schreiben(betrieb, [("preisquellen", "q1", {"id": "q1", "lieferantId": "kloepfer", "url": "https://x.example/preise.csv", "rhythmusTage": 7, "format": "csv", "geprueft": "csv:Artikelnummer|Preis|Einheit||"})], "t")
    erg = preise.faellige_abrufen(betrieb, holen=lambda url, zugang: "Artikelnummer;Bezeichnung;Einheit;Preis\nSP19;Spanplatte;m²;9,90\n".encode())
    assert erg[0][1] == "ok", erg
    assert Datensatz.objects.get(betrieb=betrieb, liste="materialien", schluessel="sp").daten["preis"] == 9.9
    assert Datensatz.objects.get(betrieb=betrieb, liste="preisquellen", schluessel="q1").daten["letzterAbruf"]
    assert preise.faellige_abrufen(betrieb, holen=lambda *a: b"") == []  # erst in 7 Tagen wieder


# ---------- Mail ----------

def test_mail_wird_post_datensatz_mit_anhang(betrieb, settings, tmp_path):
    from apps.plattform import imap

    settings.MEDIA_ROOT = tmp_path
    p = Postfach.objects.create(betrieb=betrieb, name="GMX", server="imap.gmx.net", benutzername="a@gmx.de", passwort_verschluesselt=sicherheit.verschluesseln("x"))
    n = EmailMessage()
    n["From"] = "Klöpfer <lieferschein@kloepfer.example>"
    n["Subject"] = "Lieferschein 4711"
    n["Date"] = "Thu, 10 Dec 2026 08:00:00 +0100"
    n["Message-ID"] = "<abc@x>"
    n.set_content("Anbei der Lieferschein zur Kommission 2026-001.")
    n.add_attachment(b"%PDF-1.4 test", maintype="application", subtype="pdf", filename="LS4711.pdf")
    s, d = imap.mail_zu_datensatz(betrieb, p, 7, n.as_bytes())
    assert d["von"] == "lieferschein@kloepfer.example" and d["betreff"] == "Lieferschein 4711" and d["neu"] is True
    assert d["anhaenge"][0]["name"] == "LS4711.pdf" and "Kommission 2026-001" in d["text"]
    assert sicherheit.entschluesseln(p.passwort_verschluesselt) == "x"


def test_anhaenge_nur_fuer_rollen_mit_preisen(betrieb, django_user_model, settings, tmp_path):
    from django.core.files.base import ContentFile

    from apps.plattform.models import Datei

    settings.MEDIA_ROOT = tmp_path
    d = Datei(betrieb=betrieb, name="a.pdf", typ="application/pdf")
    d.inhalt.save("a.pdf", ContentFile(b"%PDF"), save=True)
    w, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(w, "tom")
    assert w.get(f"/api/v1/dateien/{d.pk}").status_code == 404
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(a, "anna")
    assert a.get(f"/api/v1/dateien/{d.pk}").status_code == 200


def test_totp_rfc6238_vektor():
    import base64

    geheim = base64.b32encode(b"12345678901234567890").decode()
    assert sicherheit.totp_jetzt(geheim, 59) == "287082"
    assert sicherheit.totp_pruefen(geheim, "287082", 0, 59) == 1


def test_werkstatt_bucht_lieferung_an_bestellung(betrieb, django_user_model):
    abgleich.system_schreiben(betrieb, [("bestellungen", "be1", {"id": "be1", "status": "bestellt", "zeilen": [{"id": "z1", "materialId": "sp", "menge": 4, "preis": 9.5, "geliefert": 0}]})], "t")
    c, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(c, "tom")
    d, _ = _alles(c)
    b = d[("bestellungen", "be1")]["d"]
    assert "preis" not in b["zeilen"][0]
    b["zeilen"][0]["geliefert"] = 4
    b["zeilen"][0]["menge"] = 100
    b["status"] = "geliefert"
    e = _schicken(c, [{"l": "bestellungen", "s": "be1", "d": b, "b": d[("bestellungen", "be1")]["v"]}])["ergebnisse"][0]
    gespeichert = Datensatz.objects.get(betrieb=betrieb, liste="bestellungen", schluessel="be1").daten
    assert e["status"] == "ok" and gespeichert["status"] == "geliefert"
    assert gespeichert["zeilen"][0] == {"id": "z1", "materialId": "sp", "menge": 4, "preis": 9.5, "geliefert": 4}


def test_rechnung_als_versendet_markieren(betrieb, django_user_model):
    c, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(c, "anna")
    d, _ = _alles(c)
    r = d[("rechnungen", "r1")]
    assert _schicken(c, [{"l": "rechnungen", "s": "r1", "d": {**r["d"], "versendet": "2026-12-10"}, "b": r["v"]}])["ergebnisse"][0]["status"] == "ok"


def test_loeschen_mit_alter_basis_wird_verworfen(betrieb, django_user_model):
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(a, "anna")
    d, _ = _alles(a)
    p, v = d[("projekte", "p1")]["d"], d[("projekte", "p1")]["v"]
    _schicken(a, [{"l": "projekte", "s": "p1", "d": {**p, "notizen": "neu"}, "b": v}])
    e = _schicken(a, [{"l": "projekte", "s": "p1", "d": None, "b": v}])["ergebnisse"][0]
    assert e["status"] == "verworfen" and e["d"]["notizen"] == "neu"


def test_viele_loeschungen_auf_einmal_werden_gebremst(betrieb, django_user_model):
    abgleich.system_schreiben(betrieb, [("kunden", f"k{i}", {"id": f"k{i}"}) for i in range(60)], "t")
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(a, "anna")
    d, _ = _alles(a)
    erg = _schicken(a, [{"l": "kunden", "s": f"k{i}", "d": None, "b": d[("kunden", f"k{i}")]["v"]} for i in range(60)])["ergebnisse"]
    assert all(e["status"] == "verworfen" for e in erg)
    assert Datensatz.objects.filter(betrieb=betrieb, liste="kunden", geloescht=False).count() == 60


def test_rollenwechsel_erzwingt_neuladen(betrieb, django_user_model):
    c, m = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(c, "tom")
    alt = c.get("/api/v1/ich").json()["sicht"]
    abgleich.system_schreiben(betrieb, [("benutzer", "b3", {"id": "b3", "name": "Tom Werk", "rolle": "leitung"})], "t")
    r = c.post("/api/v1/stand", json.dumps({"aenderungen": []}), content_type="application/json", HTTP_X_SICHT=alt)
    assert r.status_code == 409 and r.json()["code"] == "sicht_geaendert" and r.json()["sicht"] != alt


def test_mail_anhang_typ_am_inhalt_erkannt(betrieb, settings, tmp_path):
    from apps.plattform import imap

    settings.MEDIA_ROOT = tmp_path
    p = Postfach.objects.create(betrieb=betrieb, name="X", server="x", benutzername="x")
    n = EmailMessage()
    n["From"] = "a@b.de"
    n["Subject"] = "Angriff"
    n.set_content("x")
    n.add_attachment(b"<html><script>alert(1)</script></html>", maintype="text", subtype="html", filename="Rechnung.pdf")
    n.add_attachment(b"<svg onload=alert(1)>", maintype="image", subtype="svg+xml", filename="bild.svg")
    n.add_attachment(b"%PDF-1.4 echt", maintype="application", subtype="octet-stream", filename="../../etc/LS.pdf")
    _, d = imap.mail_zu_datensatz(betrieb, p, 1, n.as_bytes())
    # Gespeichert wird nur die echte PDF; HTML und SVG sind registriert, aber nicht übernommen
    assert [(a["name"], a["typ"]) for a in d["anhaenge"] if a.get("dateiId")] == [("LS.pdf", "application/pdf")]
    ignoriert = {a["name"]: a for a in d["anhaenge"] if a["stand"] == "ignoriert"}
    assert set(ignoriert) == {"Rechnung.pdf", "bild.svg"} and "HTML" in ignoriert["Rechnung.pdf"]["grund"]
    assert "SVG" in ignoriert["bild.svg"]["grund"] and not any("dateiId" in a for a in ignoriert.values())


def test_alte_oberflaeche_im_internet_aus(betrieb, settings, client):
    settings.ALT_OBERFLAECHE = False
    assert client.get("/login/").status_code == 404
    assert client.get("/system/").status_code == 404
    assert client.get("/api/v1/ich").status_code == 401


def test_microsoft_nur_mit_festem_mandanten(monkeypatch):
    from apps.plattform import oidc

    monkeypatch.setenv("OIDC_MICROSOFT_CLIENT_ID", "x")
    monkeypatch.setenv("OIDC_MICROSOFT_CLIENT_SECRET", "y")
    monkeypatch.setenv("OIDC_MICROSOFT_TENANT", "organizations")
    assert oidc.anbieter_liste() == []
    monkeypatch.setenv("OIDC_MICROSOFT_TENANT", "11111111-2222-3333-4444-555555555555")
    assert oidc.anbieter_liste() == [{"id": "microsoft", "name": "Microsoft"}]


def test_unbestaetigte_preisdatei_wird_nicht_uebernommen(betrieb):
    from apps.plattform import preise

    erg = preise.preise_einspielen(betrieb, "kloepfer", "Artikelnummer;Bezeichnung;Einheit;Preis\nSP19;Spanplatte;m²;9,90\n".encode(), dateiname="p.csv")
    assert erg["geaendert"] == 0 and erg["offen"] == 1 and "bestätigen" in erg["hinweis"]
    assert Datensatz.objects.get(betrieb=betrieb, liste="materialien", schluessel="sp").daten["preis"] == 9.5


def test_loeschbremse_zaehlt_ueber_mehrere_anfragen(betrieb):
    from apps.plattform import abgleich

    admin = get_user_model().objects.create_user("bremse", password="x")
    alle = abgleich.rechte.Sicht(True, True, True, "", "")
    abgleich.system_schreiben(betrieb, [("kunden", f"k{i}", {"id": f"k{i}", "name": "X"}) for i in range(260)], "t")
    def loeschen(von, bis):
        teil = [{"l": "kunden", "s": f"k{i}", "d": None, "b": abgleich._aktuelle_version(betrieb, "kunden", f"k{i}"), "z": 1} for i in range(von, bis)]
        return [e["status"] for e in abgleich.aenderungen_einspielen(alle, betrieb.pk, admin, teil)["ergebnisse"]]
    assert set(loeschen(0, 150)) == {"ok"}
    assert set(loeschen(150, 260)) == {"verworfen"}  # 150 + 110 > 200 im Zeitfenster


def test_startpasswort_ist_stark_und_laeuft_ab(client, betrieb):
    from datetime import timedelta

    from django.utils import timezone

    from apps.plattform import sicherheit

    pw = sicherheit.startpasswort()
    assert len(pw.split("-")) == 4 and len(pw.replace("-", "")) >= 13
    u = get_user_model().objects.create_user("neu.person", password=pw)
    Mitglied.objects.create(benutzer=u, betrieb=betrieb, passwort_aendern=True, startpasswort_bis=timezone.now() - timedelta(minutes=1))
    r = client.post("/api/v1/anmelden", data=json.dumps({"benutzername": "neu.person", "passwort": pw}), content_type="application/json")
    assert r.status_code == 401 and "abgelaufen" in r.json()["fehler"]


def test_stundenkonto_eigenes_konto_buero_bestaetigt_und_sperrt(betrieb, django_user_model):
    """Überstundenkonto: Werkstatt trägt nur den eigenen Tag ein, sieht nur das eigene Konto, bucht keine Korrektur
    und bestätigt nichts; das Büro bestätigt den Monat, danach ist er für die Werkstatt gesperrt."""
    import datetime
    HEUTE = datetime.date.today().isoformat()
    MONAT = HEUTE[:7]
    tom, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    anna, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(tom, "tom")
    _login(anna, "anna")
    tag = {"id": f"b3-{HEUTE}", "benutzerId": "b3", "person": "Tom Werk", "datum": HEUTE, "art": "arbeit",
           "beginn": "07:00", "ende": "17:00", "pause": 45, "pauseRegel": 45, "soll": 8.5, "projektId": "p1"}
    e = _schicken(tom, [{"l": "feierabende", "s": tag["id"], "d": tag, "b": 0}])["ergebnisse"][0]
    assert e["status"] == "ok" and e["d"]["ende"] == "17:00"
    fremd = {**tag, "id": f"b4-{HEUTE}", "benutzerId": "b4", "person": "Udo Werk"}
    assert _schicken(tom, [{"l": "feierabende", "s": fremd["id"], "d": fremd, "b": 0}])["ergebnisse"][0]["status"] == "abgelehnt"
    korrektur = {"id": "k1", "benutzerId": "b3", "person": "Tom Werk", "datum": HEUTE, "art": "korrektur", "stunden": 20}
    assert _schicken(tom, [{"l": "feierabende", "s": "k1", "d": korrektur, "b": 0}])["ergebnisse"][0]["status"] == "abgelehnt"
    abschluss = {"id": f"b3-{MONAT}", "benutzerId": "b3", "person": "Tom Werk", "monat": MONAT, "summe": 0.75, "saldo": 0.75}
    assert _schicken(tom, [{"l": "stundenabschluesse", "s": f"b3-{MONAT}", "d": abschluss, "b": 0}])["ergebnisse"][0]["status"] == "abgelehnt"
    # Büro: Udos Tag eintragen, Korrektur buchen, Monat bestätigen
    assert _schicken(anna, [{"l": "feierabende", "s": fremd["id"], "d": fremd, "b": 0}])["ergebnisse"][0]["status"] == "ok"
    assert _schicken(anna, [{"l": "feierabende", "s": "k1", "d": korrektur, "b": 0}])["ergebnisse"][0]["status"] == "ok"
    assert _schicken(anna, [{"l": "stundenabschluesse", "s": f"b3-{MONAT}", "d": abschluss, "b": 0}])["ergebnisse"][0]["status"] == "ok"
    # Fremder Schlüssel und Zukunft werden abgelehnt
    zukunft = (datetime.date.today() + datetime.timedelta(days=5)).isoformat()
    assert _schicken(tom, [{"l": "feierabende", "s": f"b3-{zukunft}", "d": {**tag, "id": f"b3-{zukunft}", "datum": zukunft}, "b": 0}])["ergebnisse"][0]["status"] == "abgelehnt"
    assert _schicken(tom, [{"l": "feierabende", "s": f"b4-{HEUTE}x", "d": {**tag, "id": f"b4-{HEUTE}x"}, "b": 0}])["ergebnisse"][0]["status"] == "abgelehnt"
    # Werkstatt sieht nur das eigene Konto
    d, _ = _alles(tom)
    assert ("feierabende", f"b3-{HEUTE}") in d and ("feierabende", "k1") in d and ("stundenabschluesse", f"b3-{MONAT}") in d
    assert d.get(("feierabende", f"b4-{HEUTE}"), {}).get("d") is None
    da, _ = _alles(anna)
    assert da[("feierabende", f"b4-{HEUTE}")]["d"]["person"] == "Udo Werk"
    # Bestätigter Monat: Werkstatt kann den Tag nicht mehr ändern
    v = d[("feierabende", f"b3-{HEUTE}")]["v"]
    e = _schicken(tom, [{"l": "feierabende", "s": tag["id"], "d": {**tag, "ende": "19:00"}, "b": v}])["ergebnisse"][0]
    assert e["status"] == "abgelehnt" and "bestätigt" in e["grund"]
    assert Datensatz.objects.get(betrieb=betrieb, liste="feierabende", schluessel=tag["id"]).daten["ende"] == "17:00"


def test_zwei_handys_entnehmen_gleichzeitig_am_server(betrieb, django_user_model):
    """Bestand und Mengen am Auftrag sind die Summe beider Buchungen, beide Lagerbuch-Einträge bleiben (Lager, Stufe 5)."""
    t, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    u, _ = _zugang(betrieb, django_user_model, "udo", "b4")
    _login(t, "tom")
    _login(u, "udo")
    d, _ = _alles(t)
    m, mv = d[("materialien", "sp")]["d"], d[("materialien", "sp")]["v"]
    p, pv = d[("projekte", "p1")]["d"], d[("projekte", "p1")]["v"]
    assert "preis" not in m
    buch = lambda wer, menge: {"id": "lb-" + wer, "datum": "2026-12-10T08:00:00Z", "materialId": "sp", "menge": -menge, "art": "entnahme", "wer": wer, "projektId": "p1"}
    _schicken(t, [{"l": "materialien", "s": "sp", "d": {**m, "bestand": 3}, "b": mv},
                  {"l": "projekte", "s": "p1", "d": {**p, "entnommen": True, "entnahme": {"sp": 1}}, "b": pv},
                  {"l": "_lagerbuch", "s": "lb-tom", "d": buch("tom", 1), "b": 0}])
    e = _schicken(u, [{"l": "materialien", "s": "sp", "d": {**m, "bestand": 2}, "b": mv},
                      {"l": "projekte", "s": "p1", "d": {**p, "entnommen": True, "entnahme": {"sp": 2}}, "b": pv},
                      {"l": "_lagerbuch", "s": "lb-udo", "d": buch("udo", 2), "b": 0}])["ergebnisse"]
    assert e[0]["d"]["bestand"] == 1
    assert e[1]["d"]["entnahme"] == {"sp": 3} and e[1]["d"]["entnommen"] is True
    v, _ = _zugang(betrieb, django_user_model, "chef", "", verwalter=True)
    _login(v, "chef")
    alles, _ = _alles(v)
    assert alles[("materialien", "sp")]["d"]["bestand"] == 1 and alles[("materialien", "sp")]["d"]["preis"] == 9.5
    assert {k[1] for k in alles if k[0] == "_lagerbuch"} >= {"lb-tom", "lb-udo"}
