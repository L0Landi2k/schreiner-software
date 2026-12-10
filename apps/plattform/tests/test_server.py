"""Tests für den Server-Betrieb der Web-App: Anmeldung, Rechte, Abgleich, Mandantentrennung, Preise, Mail."""
import json
from email.message import EmailMessage

import pytest
from django.test import Client

from apps.plattform import abgleich, sicherheit
from apps.plattform.mischen import mischen_datensatz, zerlegen
from apps.plattform.models import Betrieb, Datensatz, Mitglied, Postfach, Protokoll

PW = "sehr-geheimes-passwort-1"


def _stand():
    return {
        "version": 1,
        "firma": {"name": "Schreinerei Test"},
        "werte": {"stundensatz": 80, "mwst": 19, "zeitRundung": 5},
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
    r = c.post("/api/v1/stand", json.dumps({"aenderungen": aenderungen}), content_type="application/json")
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
    assert [v["text"] for v in m["verlauf"]] == ["a", "Gerät", "Büro"]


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


def test_werkstatt_bucht_nur_eigene_zeiten(betrieb, django_user_model):
    c, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(c, "tom")
    e = _schicken(c, [{"l": "zeiten", "s": "z9", "d": {"id": "z9", "person": "Udo Werk", "stunden": 8}, "b": 0}])["ergebnisse"][0]
    assert e["d"]["person"] == "Tom Werk" and e["d"]["benutzerId"] == "b3"
    e = _schicken(c, [{"l": "zeiten", "s": "z1", "d": None, "b": 0}])["ergebnisse"][0]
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
    # Automatisch nur, wenn die Datei-Art der Quelle einmal von einem Menschen bestätigt wurde (lesen.quelle_signatur).
    abgleich.system_schreiben(betrieb, [("preisquellen", "pq-kloepfer", {"id": "pq-kloepfer", "lieferantId": "kloepfer", "geprueft": "json"})], "t")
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
