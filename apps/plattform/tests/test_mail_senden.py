"""Mails aus der Plattform senden (Textbausteine): SMTP über das Postfach des Betriebs, Entwurf per IMAP, Rechte."""
import base64
import json
from email import message_from_bytes, policy

import pytest

from apps.plattform import sicherheit, smtp
from apps.plattform.models import Datensatz, Postfach, Protokoll
from apps.plattform.tests.test_server import _login, _zugang, betrieb  # noqa: F401  (Fixture)


class FalscherSmtp:
    gesendet = []

    def __init__(self, server, port, timeout=30, context=None):
        self.ziel = (server, port)

    def starttls(self, context=None):
        self.tls = True

    def login(self, benutzer, passwort):
        if passwort != "geheim":
            raise smtp.smtplib.SMTPAuthenticationError(535, b"nein")

    def send_message(self, n):
        FalscherSmtp.gesendet.append((self.ziel, n))

    def quit(self):
        pass


class FalschesImap:
    abgelegt = []

    def list(self):
        return "OK", [b'(\\HasNoChildren) "/" "INBOX"', b'(\\HasNoChildren \\Sent) "/" "Gesendet"', b'(\\HasNoChildren \\Drafts) "/" "Entw&APw-rfe"']

    def append(self, ordner, flags, datum, roh):
        FalschesImap.abgelegt.append((ordner, flags, roh))
        return "OK", [b""]

    def create(self, ordner):
        return "OK", [b""]

    def logout(self):
        pass


@pytest.fixture
def post(monkeypatch):
    FalscherSmtp.gesendet, FalschesImap.abgelegt = [], []
    monkeypatch.setattr(smtp.smtplib, "SMTP_SSL", FalscherSmtp)
    monkeypatch.setattr(smtp.smtplib, "SMTP", FalscherSmtp)
    monkeypatch.setattr(smtp, "_verbinden", lambda p: FalschesImap())
    return FalscherSmtp, FalschesImap


def _postfach(b, **extra):
    werte = {"name": "GMX Büro", "server": "imap.gmx.net", "benutzername": "buero@gmx.de", "passwort_verschluesselt": sicherheit.verschluesseln("geheim"), "senden": True, "absender_name": "Schreinerei Test"}
    werte.update(extra)
    return Postfach.objects.create(betrieb=b, **werte)


def test_smtp_ziel_vom_anbieter_eingetragen_oder_abgeleitet():
    assert smtp.smtp_ziel(Postfach(server="imap.gmx.net")) == ("mail.gmx.net", 587)
    assert smtp.smtp_ziel(Postfach(server="imap.gmail.com")) == ("smtp.gmail.com", 465)
    assert smtp.smtp_ziel(Postfach(server="imap.firma.de")) == ("smtp.firma.de", 465)
    assert smtp.smtp_ziel(Postfach(server="imap.firma.de", smtp_server="mail.firma.de", smtp_port=587)) == ("mail.firma.de", 587)


def test_nachricht_mit_umlauten_anhang_und_antwortbezug():
    p = Postfach(server="imap.gmx.net", benutzername="buero@gmx.de", absender_name="Schreinerei Müller")
    n = smtp.nachricht_bauen(p, ["kunde@example.org"], "Ihr Angebot A-1: Küche", "Sehr geehrter Herr Müller,\n\nim Anhang …", [("Angebot_Größe.pdf", "application/pdf", b"%PDF-1.7 test")], "abc@x.de")
    m = message_from_bytes(n.as_bytes(), policy=policy.default)
    assert m["Subject"] == "Ihr Angebot A-1: Küche"
    assert "Schreinerei Müller" in str(m["From"]) and "buero@gmx.de" in str(m["From"])
    assert m["In-Reply-To"] == "<abc@x.de>"
    teile = list(m.iter_attachments())
    assert teile[0].get_filename() == "Angebot_Größe.pdf"
    assert teile[0].get_content() == b"%PDF-1.7 test"
    assert m.get_body(("plain",)).get_content().startswith("Sehr geehrter Herr Müller,")


@pytest.mark.parametrize("an,anhang,text", [
    ([], [], "gültige Empfänger"),
    (["kein-at"], [], "gültige Empfänger"),
    (["a@b.de"], [("virus.exe", "", b"MZ")], "Dateityp"),
    (["a@b.de"], [("gross.pdf", "application/pdf", b"x" * (20 * 1024 * 1024 + 1))], "20 MB"),
])
def test_nachricht_pruefungen(an, anhang, text):
    with pytest.raises(smtp.SendeFehler, match=text):
        smtp.nachricht_bauen(Postfach(server="imap.gmx.net", benutzername="a@gmx.de"), an, "x", "y", anhang)


def test_senden_ueber_api_legt_kopie_in_gesendet(betrieb, django_user_model, post):
    _postfach(betrieb)
    c, _ = _zugang(betrieb, django_user_model, "anna", person="b1")
    assert _login(c, "anna").status_code == 200
    assert c.get("/api/v1/mail/senden").json()["postfaecher"][0]["absender"] == "buero@gmx.de"
    pdf = base64.b64encode(b"%PDF-1.7").decode()
    r = c.post("/api/v1/mail/senden", json.dumps({"an": ["kunde@example.org"], "betreff": "Angebot", "text": "Hallo", "anhaenge": [{"name": "Angebot.pdf", "typ": "application/pdf", "inhalt": pdf}]}), content_type="application/json")
    assert r.status_code == 200, r.content
    assert "Gesendet" in r.json()["text"]
    (ziel, n), = FalscherSmtp.gesendet
    assert ziel == ("mail.gmx.net", 587)
    assert n["To"] == "kunde@example.org"
    ordner, flags, roh = FalschesImap.abgelegt[0]
    assert ordner == '"Gesendet"' and "Seen" in flags and b"Angebot.pdf" in roh
    assert Protokoll.objects.filter(aktion="mail").exists()


def test_entwurf_landet_in_entwuerfe_ohne_senden(betrieb, django_user_model, post):
    _postfach(betrieb)
    c, _ = _zugang(betrieb, django_user_model, "anna", person="b1")
    _login(c, "anna")
    r = c.post("/api/v1/mail/senden", json.dumps({"an": "kunde@example.org", "betreff": "AW: Anfrage", "text": "Danke", "entwurf": True, "inReplyTo": "<m1@kunde.de>"}), content_type="application/json")
    assert r.status_code == 200, r.content
    assert "Entwürfe" in r.json()["text"]
    assert FalscherSmtp.gesendet == []
    ordner, flags, roh = FalschesImap.abgelegt[0]
    assert ordner == '"Entw&APw-rfe"' and "Draft" in flags and b"In-Reply-To: <m1@kunde.de>" in roh


def test_werkstatt_darf_nicht_senden_und_ohne_postfach_klare_meldung(betrieb, django_user_model, post):
    c, _ = _zugang(betrieb, django_user_model, "tom", person="b3")
    _login(c, "tom")
    assert c.get("/api/v1/mail/senden").status_code == 403
    a, _ = _zugang(betrieb, django_user_model, "anna", person="b1")
    _login(a, "anna")
    r = a.post("/api/v1/mail/senden", json.dumps({"an": ["k@example.org"], "betreff": "x", "text": "y"}), content_type="application/json")
    assert r.status_code == 400 and r.json()["code"] == "kein_postfach"
    _postfach(betrieb, senden=False)
    assert a.get("/api/v1/mail/senden").json()["postfaecher"] == []


def test_falsches_passwort_ergibt_verstaendlichen_fehler(betrieb, django_user_model, post):
    _postfach(betrieb, passwort_verschluesselt=sicherheit.verschluesseln("falsch"))
    c, _ = _zugang(betrieb, django_user_model, "anna", person="b1")
    _login(c, "anna")
    r = c.post("/api/v1/mail/senden", json.dumps({"an": ["k@example.org"], "betreff": "x", "text": "y"}), content_type="application/json")
    assert r.status_code == 400 and "Anmeldung zum Senden abgelehnt" in r.json()["fehler"]


def test_postfach_senden_einstellbar(betrieb, django_user_model, post, monkeypatch):
    from apps.plattform import imap

    monkeypatch.setattr(imap, "verbindung_testen", lambda p: (True, "Verbunden."))
    c, _ = _zugang(betrieb, django_user_model, "chef", person="b1", verwalter=True)
    _login(c, "chef")
    r = c.post("/api/v1/verwaltung/postfaecher", json.dumps({"benutzername": "b@gmx.de", "server": "imap.gmx.net", "passwort": "geheim", "senden": True, "smtpPort": 587, "absenderName": "Schreinerei Test", "testen": True}), content_type="application/json")
    assert r.status_code == 200, r.content
    assert r.json()["postfach"]["senden"] is True
    assert "Senden über mail.gmx.net:587 möglich" in r.json()["test"]["text"]


def test_cc_falsche_postfach_id_und_fehler_beim_ablegen_nach_versand(betrieb, django_user_model, post, monkeypatch):
    _postfach(betrieb, absender_name="Esser,\nSchreinerei")
    c, _ = _zugang(betrieb, django_user_model, "anna", person="b1")
    _login(c, "anna")
    assert c.post("/api/v1/mail/senden", json.dumps({"postfach": "abc", "an": ["k@example.org"], "betreff": "x", "text": "y"}), content_type="application/json").status_code == 400

    def kaputt(*a, **k):
        raise RuntimeError("IMAP spinnt")

    monkeypatch.setattr(smtp, "ablegen", kaputt)
    r = c.post("/api/v1/mail/senden", json.dumps({"an": ["k@example.org"], "cc": "chef@example.org", "betreff": "x", "text": "y"}), content_type="application/json")
    assert r.status_code == 200, r.content
    assert "ließ sich nicht ablegen" in r.json()["text"]
    (_, n), = FalscherSmtp.gesendet
    assert n["Cc"] == "chef@example.org"
    assert "\n" not in str(n["From"])


def test_startwerte_nach_update_ueberschreiben_und_beleben_nichts(betrieb, django_user_model):
    from apps.plattform.tests.test_server import _schicken

    a, _ = _zugang(betrieb, django_user_model, "anna", person="b1")
    _login(a, "anna")
    std = {"id": "tb-angebot", "anlass": "angebot", "name": "Angebot senden", "betreff": "x", "text": "Standard"}
    _schicken(a, [{"l": "textbausteine", "s": "tb-angebot", "d": {**std, "text": "Von A angepasst"}, "b": 0, "z": 5000},
                  {"l": "textbausteine", "s": "tb-kurz", "d": {**std, "id": "tb-kurz"}, "b": 0, "z": 5000}])
    _schicken(a, [{"l": "textbausteine", "s": "tb-kurz", "d": None, "b": abgleich_version(betrieb, "tb-kurz"), "z": 6000}])
    b, _ = _zugang(betrieb, django_user_model, "bert", person="b1")
    _login(b, "bert")
    r = _schicken(b, [{"l": "textbausteine", "s": "tb-angebot", "d": std, "b": 0, "z": 1},
                      {"l": "textbausteine", "s": "tb-kurz", "d": {**std, "id": "tb-kurz"}, "b": 0, "z": 1},
                      {"l": "textbausteine", "s": "tb-neu", "d": {**std, "id": "tb-neu"}, "b": 0, "z": 1}])
    e = {x["s"]: x for x in r["ergebnisse"]}
    assert e["tb-angebot"]["d"]["text"] == "Von A angepasst"
    assert e["tb-kurz"]["status"] == "verworfen" and e["tb-kurz"]["d"] is None
    assert e["tb-neu"]["d"]["text"] == "Standard"


def abgleich_version(b, s):
    from apps.plattform.models import Datensatz

    return Datensatz.objects.get(betrieb=b, liste="textbausteine", schluessel=s).version


def test_echte_aeltere_aenderung_belebt_geloeschten_datensatz_wie_bisher(betrieb, django_user_model):
    from apps.plattform.tests.test_server import _schicken

    a, _ = _zugang(betrieb, django_user_model, "anna", person="b1")
    _login(a, "anna")
    _schicken(a, [{"l": "kunden", "s": "k9", "d": {"id": "k9", "name": "Alt"}, "b": 0, "z": 5000}])
    v = Datensatz.objects.get(betrieb=betrieb, liste="kunden", schluessel="k9").version
    _schicken(a, [{"l": "kunden", "s": "k9", "d": None, "b": v, "z": 9000}])
    r = _schicken(a, [{"l": "kunden", "s": "k9", "d": {"id": "k9", "name": "Offline geändert"}, "b": v, "z": 7000}])
    assert r["ergebnisse"][0]["status"] != "verworfen"
    assert r["ergebnisse"][0]["d"]["name"] == "Offline geändert"
