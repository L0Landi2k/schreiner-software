"""Posteingang am Server: IMAP-Abruf ohne Verlust, Anhänge, Junk/Gesendet, Zählprobe, Zusammenführen von Verläufen,
Rechte und KI über den Server. IMAP wird durch einen nachgestellten Server (``ImapAttrappe``) ersetzt; gegen einen
echten Anbieter ist das nicht geprüft."""
import hashlib
import imaplib
import io
import json
import re
import zipfile
from datetime import date, timedelta
from email.message import EmailMessage

import pytest
from django.utils import timezone

from apps.plattform import abgleich, imap, rechte, sicherheit
from apps.plattform.mischen import mischen_datensatz, zerlegen
from apps.plattform.models import Datei, Datensatz, Postfach, Protokoll
from apps.plattform.tests.test_server import _alles, _login, _schicken, _zugang, betrieb  # noqa: F401 - Fixture

HEUTE = timezone.localdate()


# ---------------------------------------------------------------- nachgestellter IMAP-Server

class Ordner:
    def __init__(self, name, kennzeichen=(), validity=1):
        self.name, self.kennzeichen, self.validity = name, list(kennzeichen), validity
        self.mails, self.naechste = {}, 1

    def dazu(self, roh, tag=None):
        uid = self.naechste
        self.naechste += 1
        self.mails[uid] = (roh, tag or HEUTE)
        return uid

    def neu_nummerieren(self, validity):
        """UIDVALIDITY-Wechsel (z. B. Postfach beim Anbieter umgezogen): neue UIDs für alle Mails."""
        alt = [self.mails[u] for u in sorted(self.mails)]
        self.validity, self.mails = validity, {}
        self.naechste = 1000
        for roh, tag in alt:
            self.dazu(roh, tag)


class Anbieter:
    """Zustand beim Mail-Anbieter, bleibt über Verbindungen erhalten."""

    def __init__(self, *ordner):
        self.ordner = {o.name: o for o in ordner}
        self.abbruch = set()          # {(ordner, uid)}: Verbindung bricht beim Abholen ab (einmal)
        self.nicht_lieferbar = set()  # {(ordner, uid)}: Server antwortet NO auf BODY[]
        self.verbindungen = 0
        self.abgeholt = []            # (ordner, uid, teil)

    def ordner_dazu(self, o):
        self.ordner[o.name] = o
        return o


class ImapAttrappe:
    def __init__(self, anbieter):
        self.a = anbieter
        self.a.verbindungen += 1
        self.gewaehlt = None
        self.antworten = {}

    def list(self):
        return "OK", [f'({" ".join(o.kennzeichen) or "\\HasNoChildren"}) "/" "{o.name}"'.encode() for o in self.a.ordner.values()]

    def select(self, name, readonly=False):
        assert readonly, "Ordner nur lesend öffnen"
        name = name[1:-1] if name.startswith('"') else name
        o = self.a.ordner.get(name)
        if not o:
            return "NO", [b"Mailbox does not exist"]
        self.gewaehlt = o
        self.antworten = {"UIDVALIDITY": [str(o.validity).encode()], "UIDNEXT": [str(o.naechste).encode()]}
        return "OK", [str(len(o.mails)).encode()]

    def response(self, code):
        return code, self.antworten.get(code, [None])

    def uid(self, befehl, *args):
        o = self.gewaehlt
        befehl = befehl.lower()
        if befehl == "search":
            kriterien = " ".join(a for a in args if a)
            uids = sorted(o.mails)
            m = re.search(r"UID (\d+):\*", kriterien)
            if m:
                ab = int(m.group(1))
                treffer = [u for u in uids if u >= ab]
                uids = treffer or uids[-1:]  # wie echte Server: n:* liefert mindestens die höchste UID
            m = re.search(r"SINCE (\d{2})-(\w{3})-(\d{4})", kriterien)
            if m:
                seit = date(int(m.group(3)), imap._MONATE.index(m.group(2)) + 1, int(m.group(1)))
                uids = [u for u in uids if o.mails[u][1] >= seit]
            return "OK", [" ".join(map(str, uids)).encode()]
        if befehl == "fetch":
            uid, teil = int(args[0]), args[1]
            self.a.abgeholt.append((o.name, uid, teil))
            if (o.name, uid) in self.a.abbruch:
                self.a.abbruch.discard((o.name, uid))
                raise imaplib.IMAP4.abort("socket error: EOF")
            if uid not in o.mails:
                return "OK", [None]
            roh = o.mails[uid][0]
            kopf = roh.split(b"\r\n\r\n", 1)[0] + b"\r\n\r\n" if b"\r\n\r\n" in roh else roh.split(b"\n\n", 1)[0] + b"\n\n"
            if "HEADER.FIELDS" in teil:
                namen = re.search(r"HEADER\.FIELDS \(([^)]*)\)", teil).group(1).lower().split()
                zeilen = re.split(rb"\r?\n(?![ \t])", kopf.strip())
                daten = b"\r\n".join(z for z in zeilen if z.split(b":", 1)[0].decode().lower() in namen) + b"\r\n\r\n"
            elif "HEADER" in teil:
                daten = kopf
            else:
                if (o.name, uid) in self.a.nicht_lieferbar:
                    return "NO", [b"Message unavailable"]
                daten = roh
            return "OK", [(f"1 (UID {uid} BODY[] {{{len(daten)}}}".encode(), daten), b")"]
        raise AssertionError(befehl)

    def logout(self):
        return "BYE", []


@pytest.fixture
def anbieter(monkeypatch, settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    a = Anbieter(Ordner("INBOX"))
    monkeypatch.setattr(imap, "_verbinden", lambda p: ImapAttrappe(a))
    return a


@pytest.fixture
def postfach(betrieb):  # noqa: F811
    return Postfach.objects.create(betrieb=betrieb, name="GMX", server="imap.gmx.net", benutzername="buero@gmx.de",
                                   passwort_verschluesselt=sicherheit.verschluesseln("x"))


def mail(nr, betreff=None, tag=None, mid=None, von="Lieferant <rechnung@kloepfer.example>", anhaenge=(), kopf=None, text=None):
    n = EmailMessage()
    n["From"] = von
    n["To"] = "Büro <buero@gmx.de>"
    n["Cc"] = "chef@schreinerei.example"
    n["Subject"] = betreff or f"Mail {nr}"
    tag = tag or HEUTE
    n["Date"] = f"{tag.day:02d} {imap._MONATE[tag.month - 1]} {tag.year} 08:00:00 +0100"
    n["Message-ID"] = mid or f"<m{nr}@kloepfer.example>"
    for k, v in (kopf or {}).items():
        n[k] = v
    n.set_content(text or f"Text der Mail {nr}")
    for inhalt, typ, name in anhaenge:
        haupt, unter = typ.split("/")
        n.add_attachment(inhalt, maintype=haupt, subtype=unter, filename=name)
    return n.as_bytes()


def posts(betrieb):  # noqa: F811
    """Mails aus dem IMAP-Abruf (ohne die Beispiel-Mail des Test-Datenstands)."""
    return {d.schluessel: d.daten for d in Datensatz.objects.filter(betrieb=betrieb, liste="post", geloescht=False, daten__quelle="IMAP")}


def einstellung(betrieb, schluessel, wert):  # noqa: F811
    abgleich.system_schreiben(betrieb, [("_einstellung", schluessel, {"w": wert})], "Test")


# ---------------------------------------------------------------- Abruf und Datensatz

def test_datensatz_nach_vertrag(betrieb, anbieter, postfach):  # noqa: F811
    inbox = anbieter.ordner["INBOX"]
    inbox.dazu(mail(1, kopf={"List-Unsubscribe": "<mailto:ab@x>", "Precedence": "bulk", "X-Spam-Flag": "YES"}))
    inbox.dazu(mail(2, mid="<m2@x>", kopf={"In-Reply-To": "<m1@kloepfer.example>", "References": "<start@x> <m1@kloepfer.example>",
                                           "Auto-Submitted": "auto-replied"}))
    assert imap.abrufen(postfach) == 2
    p = {d["mid"]: d for d in posts(betrieb).values()}
    a, b = p["<m1@kloepfer.example>"], p["<m2@x>"]
    assert a["quelle"] == "IMAP" and a["postfach"] == "GMX" and a["stand"] == "neu" and a["neu"] is True and a["junk"] is False
    assert a["von"] == "rechnung@kloepfer.example" and a["vonName"] == "Lieferant"
    assert a["an"] == ["buero@gmx.de", "chef@schreinerei.example"]
    assert a["kopf"] == {"liste": True, "auto": True, "spam": True} and a["konversation"] == "<m1@kloepfer.example>"
    assert b["kopf"] == {"liste": False, "auto": True, "spam": False} and b["konversation"] == "<start@x>"
    assert a["nachweis"][0]["wer"] == "Server" and "Abgerufen aus Postfach GMX" in a["nachweis"][0]["was"]
    assert a["text"].startswith("Text der Mail 1") and a["anhangZahl"] == 0 and a["pruefGruende"] == []
    assert all(t == "(BODY.PEEK[])" for _, _, t in anbieter.abgeholt), "nur lesen, nie als gelesen markieren"
    postfach.refresh_from_db()
    assert postfach.ordner_stand["INBOX"]["uid"] == 2 and postfach.fehler == ""


def test_text_bis_20000_zeichen(betrieb, anbieter, postfach):  # noqa: F811
    anbieter.ordner["INBOX"].dazu(mail(1, text="x" * 30000))
    imap.abrufen(postfach)
    d = next(iter(posts(betrieb).values()))
    assert len(d["text"]) == 20000 and len(d["vorschau"]) == 180


def test_kaputte_mail_wird_pruef_datensatz_und_nichts_fehlt(betrieb, anbieter, postfach, monkeypatch):  # noqa: F811
    inbox = anbieter.ordner["INBOX"]
    inbox.dazu(mail(1))
    inbox.dazu(mail(2, betreff="Rechnung KAPUTT 4711", von="Holz Meier <rechnung@meier.example>"))
    u3 = inbox.dazu(mail(3, betreff="Nicht lieferbar"))
    inbox.dazu(mail(4))
    anbieter.nicht_lieferbar.add(("INBOX", u3))
    echt = imap.mail_zu_datensatz

    def mit_fehler(betrieb, postfach, uid, roh, *a, **k):  # noqa: F811
        if b"KAPUTT" in roh:
            raise ValueError("Zeichensatz unbekannt")
        return echt(betrieb, postfach, uid, roh, *a, **k)

    monkeypatch.setattr(imap, "mail_zu_datensatz", mit_fehler)
    assert imap.abrufen(postfach) == 4
    p = {d["betreff"]: d for d in posts(betrieb).values()}
    assert len(p) == 4
    k = p["Rechnung KAPUTT 4711"]
    assert k["stand"] == "pruefen" and k["von"] == "rechnung@meier.example" and k["mid"] == "<m2@kloepfer.example>"
    assert k["pruefGruende"][0].startswith("Mail konnte nicht gelesen werden: ValueError: Zeichensatz unbekannt")
    assert k["datum"].startswith(HEUTE.isoformat()[:4]) and k["nachweis"] and k["imap"]["uid"] == 2
    n = p["Nicht lieferbar"]
    assert n["stand"] == "pruefen" and "FETCH NO" in n["pruefGruende"][0]
    assert ("INBOX", 2, "(BODY.PEEK[HEADER])") in anbieter.abgeholt  # zweiter Versuch nur mit Kopfzeilen
    postfach.refresh_from_db()
    assert postfach.ordner_stand["INBOX"]["uid"] == 4
    assert imap.abrufen(postfach) == 0  # nichts doppelt


def test_verbindungsabbruch_verliert_nichts_und_verdoppelt_nichts(betrieb, anbieter, postfach):  # noqa: F811
    inbox = anbieter.ordner["INBOX"]
    for i in range(1, 11):
        inbox.dazu(mail(i))
    anbieter.abbruch.add(("INBOX", 6))
    assert imap.abrufen(postfach) == 5
    postfach.refresh_from_db()
    assert postfach.ordner_stand["INBOX"]["uid"] == 5, "Marke bleibt vor der betroffenen Mail"
    assert "Verbindung abgebrochen" in postfach.fehler
    stand = abgleich.einstellung_lesen(betrieb, "postStand.GMX")
    assert "Verbindung abgebrochen" in stand["fehler"] and stand["marke"]["INBOX"] == 5
    assert imap.abrufen(postfach) == 5
    postfach.refresh_from_db()
    assert postfach.fehler == "" and len(posts(betrieb)) == 10
    assert abgleich.einstellung_lesen(betrieb, "postStand.GMX")["fehler"] == ""
    # Marke verloren (z. B. Datenbank aus Sicherung): alles nochmal gelesen, aber nichts doppelt angelegt
    postfach.ordner_stand = {}
    postfach.save()
    assert imap.abrufen(postfach) == 0 and len(posts(betrieb)) == 10


def test_abbruch_beim_zweiten_versuch_haelt_marke(betrieb, anbieter, postfach, monkeypatch):  # noqa: F811
    inbox = anbieter.ordner["INBOX"]
    inbox.dazu(mail(1))
    inbox.dazu(mail(2))
    anbieter.nicht_lieferbar.add(("INBOX", 1))
    echt = imap._hole

    def hole(m, uid, teil):
        if teil == "BODY.PEEK[HEADER]" and not getattr(hole, "einmal", False):
            hole.einmal = True
            raise OSError("Netz weg")
        return echt(m, uid, teil)

    monkeypatch.setattr(imap, "_hole", hole)
    assert imap.abrufen(postfach) == 0
    postfach.refresh_from_db()
    assert postfach.ordner_stand["INBOX"]["uid"] == 0 and posts(betrieb) == {}
    assert imap.abrufen(postfach) == 2


# ---------------------------------------------------------------- Anhänge

def _zip(eintraege, verschluesselt=False):
    puffer = io.BytesIO()
    with zipfile.ZipFile(puffer, "w") as z:
        for name, inhalt in eintraege.items():
            z.writestr(name, inhalt)
    roh = bytearray(puffer.getvalue())
    if verschluesselt:  # Bit 0 „verschlüsselt“ in lokalem und zentralem Kopf setzen (zipfile schreibt es nicht)
        for kennung, versatz in ((b"PK\x03\x04", 6), (b"PK\x01\x02", 8)):
            i = roh.find(kennung)
            while i >= 0:
                roh[i + versatz] |= 0x1
                i = roh.find(kennung, i + 4)
    return bytes(roh)


PDF = b"%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF"
XRECHNUNG = (b'<?xml version="1.0" encoding="UTF-8"?>\n<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:'
             b'standard:CrossIndustryInvoice:100"><rsm:ExchangedDocument/></rsm:CrossIndustryInvoice>')
EML = b"From: a@b.example\r\nSubject: Weitergeleitet\r\nDate: Thu, 10 Dec 2026 08:00:00 +0100\r\n\r\nHallo\r\n"
ARTEN = [
    # (Inhalt, angegebener Typ, Name) -> (erwarteter Typ oder None, Stand)
    (PDF, "application/pdf", "Rechnung.pdf", "application/pdf", "offen"),
    (b"\x89PNG\r\n\x1a\n" + b"\x00" * 20, "image/png", "scan.png", "image/png", "offen"),
    (b"\xff\xd8\xff\xe0" + b"\x00" * 20, "image/jpeg", "foto.jpeg", "image/jpeg", "offen"),
    (b"GIF89a" + b"\x00" * 10, "image/gif", "a.gif", "image/gif", "offen"),
    (b"RIFF\x10\x00\x00\x00WEBPVP8 " + b"\x00" * 8, "image/webp", "a.webp", "image/webp", "offen"),
    (b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00", "image/heic", "IMG_1.HEIC", "image/heic", "offen"),
    (b"II*\x00" + b"\x00" * 20, "image/tiff", "fax.tif", "image/tiff", "offen"),
    (XRECHNUNG, "application/xml", "xrechnung.xml", "application/xml", "offen"),
    (_zip({"a.pdf": PDF}), "application/zip", "belege.zip", "application/zip", "offen"),
    (_zip({"[Content_Types].xml": "<x/>", "word/document.xml": "<w/>"}), "application/octet-stream", "Angebot.docx",
     "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "offen"),
    (_zip({"[Content_Types].xml": "<x/>", "xl/workbook.xml": "<w/>"}), "application/octet-stream", "Liste.xlsx",
     "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "offen"),
    (_zip({"mimetype": "application/vnd.oasis.opendocument.text", "content.xml": "<x/>"}), "application/octet-stream",
     "Brief.odt", "application/vnd.oasis.opendocument.text", "offen"),
    (EML, "application/octet-stream", "weiter.eml", "message/rfc822", "offen"),
    (b"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n", "text/calendar", "termin.ics", "text/calendar", "offen"),
    (b"Artikel;Menge;Preis\nSP19;2;9,50\nSP20;1;10,00\n", "text/csv", "liste.csv", "text/csv", "offen"),
    (b"Nur ein Hinweis.\n", "text/plain", "info.txt", "text/plain", "offen"),
    (b"MZ\x90\x00\x03" + b"\x00" * 50, "application/pdf", "Rechnung.pdf", None, "ignoriert"),
    (b"<html><body><form action=x>Passwort</form></body></html>", "application/pdf", "Rechnung.pdf.html", None, "ignoriert"),
    (b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', "image/svg+xml", "logo.svg", None, "ignoriert"),
    (b"var x = new ActiveXObject('WScript.Shell');", "text/plain", "Rechnung.js", None, "ignoriert"),
    (_zip({"[Content_Types].xml": "<x/>", "word/document.xml": "<w/>", "word/vbaProject.bin": "x"}), "application/octet-stream",
     "Rechnung.docm", None, "ignoriert"),
    (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 30, "application/msword", "alt.doc", None, "ignoriert"),
    (bytes(range(256)) * 4, "application/octet-stream", "winmail.dat", None, "ignoriert"),
    (b"", "application/pdf", "leer.pdf", None, "ohne-inhalt"),
]


def test_alle_anhangsarten_registriert_und_nur_sichere_gespeichert(betrieb, anbieter, postfach, django_user_model):  # noqa: F811
    anbieter.ordner["INBOX"].dazu(mail(1, anhaenge=[(i, t, n) for i, t, n, _, _ in ARTEN]))
    imap.abrufen(postfach)
    d = next(iter(posts(betrieb).values()))
    assert d["anhangZahl"] == len(ARTEN) == len(d["anhaenge"]) and d["anhang"] is True
    for a, (inhalt, angabe, name, typ, stand) in zip(d["anhaenge"], ARTEN):
        assert a["stand"] == stand, (name, a)
        assert a["groesse"] == len(inhalt) and a["sha"] == hashlib.sha256(inhalt).hexdigest() and a["inline"] is False
        if typ:
            assert a["typ"] == typ and a["dateiId"], (name, a)
            datei = Datei.objects.get(pk=a["dateiId"])
            assert datei.typ == typ and datei.inhalt.read() == inhalt and datei.nur_preise
        else:
            assert "dateiId" not in a and a["grund"], (name, a)
    nach_name = {a["name"]: a for a in d["anhaenge"]}
    assert "ausführbare" in d["anhaenge"][16]["grund"] and "PDF" not in d["anhaenge"][16]["typ"]
    assert "HTML" in d["anhaenge"][17]["grund"] and "SVG" in nach_name["logo.svg"]["grund"]
    assert "Endung .js" in nach_name["Rechnung.js"]["grund"] and "Makros" in nach_name["Rechnung.docm"]["grund"]
    assert nach_name["leer.pdf"]["grund"] == "Anhang ist leer (0 Byte)"
    assert d["anhaenge"][8].get("verschluesselt") is None


def test_falsche_endung_zu_gross_inline_verschluesselt_und_angehaengte_mail(betrieb, anbieter, postfach):  # noqa: F811
    einstellung(betrieb, "postRegeln.anhangMaxMb", 0.001)  # Grenze aus den Einstellungen, nicht aus dem Code
    n = EmailMessage()
    n["From"], n["Subject"], n["Message-ID"] = "a@b.example", "Mehrteilig", "<mehr@x>"
    n.set_content("Text")
    n.add_alternative("<p>Text <img src='cid:logo@x'></p>", subtype="html")
    html = n.get_payload()[1]
    html.add_related(b"\x89PNG\r\n\x1a\n" + b"\x00" * 10, maintype="image", subtype="png", cid="<logo@x>", filename="logo.png")
    n.add_attachment(PDF, maintype="image", subtype="jpeg", filename="foto.jpg")  # PDF mit falscher Endung und Angabe
    n.add_attachment(PDF + b"0" * 2000, maintype="application", subtype="pdf", filename="gross.pdf")
    n.add_attachment(_zip({"geheim.pdf": PDF}, verschluesselt=True), maintype="application", subtype="zip", filename="geheim.zip")
    innen = EmailMessage()
    innen["From"], innen["Subject"] = "kunde@x.example", "Anfrage Küche"
    innen.set_content("Bitte Angebot")
    innen.add_attachment(PDF, maintype="application", subtype="pdf", filename="plan.pdf")
    n.add_attachment(innen)
    anbieter.ordner["INBOX"].dazu(n.as_bytes())
    imap.abrufen(postfach)
    d = next(iter(posts(betrieb).values()))
    a = {x["name"]: x for x in d["anhaenge"]}
    assert set(a) == {"logo.png", "foto.jpg.pdf", "gross.pdf", "geheim.zip", "Mail.eml"}, a.keys()
    assert a["logo.png"]["inline"] is True and a["logo.png"]["stand"] == "offen" and a["logo.png"]["dateiId"]
    assert d["anhangZahl"] == 4
    assert a["foto.jpg.pdf"]["typ"] == "application/pdf" and a["foto.jpg.pdf"]["angabe"] == "image/jpeg"
    assert a["gross.pdf"]["stand"] == "zu-gross" and "dateiId" not in a["gross.pdf"] and a["gross.pdf"]["groesse"] > 2000
    assert a["geheim.zip"]["verschluesselt"] is True and a["geheim.zip"]["typ"] == "application/zip"
    eml = Datei.objects.get(pk=a["Mail.eml"]["dateiId"])
    eml_roh = eml.inhalt.read()
    assert eml.typ == "message/rfc822" and b"Subject: Anfrage" in eml_roh and b"JVBERi0" in eml_roh  # als Ganzes, mit PDF darin


def test_gleiche_datei_nur_einmal_gespeichert(betrieb, anbieter, postfach):  # noqa: F811
    for i in (1, 2):
        anbieter.ordner["INBOX"].dazu(mail(i, anhaenge=[(PDF, "application/pdf", f"r{i}.pdf")]))
    imap.abrufen(postfach)
    assert Datei.objects.filter(betrieb=betrieb).count() == 1


def test_auslieferung_sicher(betrieb, anbieter, postfach, django_user_model):  # noqa: F811
    anbieter.ordner["INBOX"].dazu(mail(1, anhaenge=[(PDF, "application/pdf", "r.pdf"), (XRECHNUNG, "application/xml", "x.xml"),
                                                    (_zip({"a.txt": "a"}), "application/zip", "a.zip"),
                                                    (ARTEN[9][0], "application/octet-stream", "a.docx")]))
    imap.abrufen(postfach)
    ids = {a["name"]: a["dateiId"] for a in next(iter(posts(betrieb).values()))["anhaenge"]}
    c, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(c, "anna")
    r = c.get(f"/api/v1/dateien/{ids['r.pdf']}")
    assert r["Content-Type"] == "application/pdf" and r["X-Content-Type-Options"] == "nosniff" and "sandbox" in r["Content-Security-Policy"]
    for name in ("x.xml", "a.zip", "a.docx"):
        r = c.get(f"/api/v1/dateien/{ids[name]}")
        assert r.status_code == 200 and r["Content-Type"] == "application/octet-stream", name
        assert r["Content-Disposition"].startswith("attachment") and r["X-Content-Type-Options"] == "nosniff"
    w, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(w, "tom")
    assert w.get(f"/api/v1/dateien/{ids['x.xml']}").status_code == 404
    from apps.plattform.models import Betrieb

    fremd = Betrieb.objects.create(name="Fremd", kurz="fremd", zwei_faktor_pflicht=False)
    f, _ = _zugang(fremd, django_user_model, "fremd", "", verwalter=True)
    _login(f, "fremd")
    assert f.get(f"/api/v1/dateien/{ids['r.pdf']}").status_code == 404


# ---------------------------------------------------------------- Ordner: Junk, Gesendet

def test_junk_ordner_wird_gelesen_und_markiert(betrieb, anbieter, postfach):  # noqa: F811
    spam = anbieter.ordner_dazu(Ordner("[Gmail]/Spam", ["\\HasNoChildren", "\\Junk"], validity=7))
    anbieter.ordner["INBOX"].dazu(mail(1))
    spam.dazu(mail(2, betreff="Rechnung 2026-11"))
    spam.dazu(mail(1))  # dieselbe Mail auch im Spam: nur einmal
    assert imap.abrufen(postfach) == 2
    p = {d["betreff"]: d for d in posts(betrieb).values()}
    assert p["Rechnung 2026-11"]["junk"] is True and p["Mail 1"]["junk"] is False
    assert "Ordner [Gmail]/Spam" in p["Rechnung 2026-11"]["nachweis"][0]["was"]
    postfach.refresh_from_db()
    assert postfach.ordner_stand["[Gmail]/Spam"] == {**postfach.ordner_stand["[Gmail]/Spam"], "art": "junk", "uid": 2, "validity": 7}


def test_junk_ordner_ohne_kennzeichen_ueber_bekannten_namen(betrieb, anbieter, postfach):  # noqa: F811
    spam = anbieter.ordner_dazu(Ordner("Spamverdacht"))  # GMX meldet kein \Junk
    spam.dazu(mail(5))
    imap.abrufen(postfach)
    assert next(iter(posts(betrieb).values()))["junk"] is True
    assert imap.sonderordner([("Unerw&APw-nscht", set()), ("Gesendet", set())]) == {"junk": "Unerw&APw-nscht", "gesendet": "Gesendet"}
    assert imap.sonderordner([("INBOX.Sent", set()), ("INBOX.Junk", set())]) == {"junk": "INBOX.Junk", "gesendet": "INBOX.Sent"}


def test_gesendet_setzt_antwort_mit_nachweis(betrieb, anbieter, postfach):  # noqa: F811
    gesendet = anbieter.ordner_dazu(Ordner("Gesendete Objekte", ["\\Sent"]))
    anbieter.ordner["INBOX"].dazu(mail(1, betreff="Anfrage Küche", mid="<anfrage@kunde.example>", von="kunde@kunde.example"))
    anbieter.ordner["INBOX"].dazu(mail(2, betreff="Newsletter"))
    imap.abrufen(postfach)
    s = next(k for k, d in posts(betrieb).items() if d["betreff"] == "Anfrage Küche")
    d = posts(betrieb)[s]
    abgleich.system_schreiben(betrieb, [("post", s, {**d, "klasse": "kundenanfrage", "antwort": {"noetig": True, "am": "", "wie": ""}})], "Web-App")
    antwort = EmailMessage()
    antwort["From"], antwort["To"], antwort["Subject"] = "buero@gmx.de", "kunde@kunde.example", "AW: Anfrage Küche"
    antwort["Date"], antwort["Message-ID"] = "Fri, 11 Dec 2026 09:30:00 +0100", "<antwort@gmx.de>"
    antwort["In-Reply-To"], antwort["References"] = "<anfrage@kunde.example>", "<anfrage@kunde.example>"
    antwort.set_content("Gern, Angebot folgt.")
    gesendet.dazu(antwort.as_bytes())
    gesendet.dazu(mail(9, mid="<ohne-bezug@gmx.de>"))
    imap.abrufen(postfach)
    d = posts(betrieb)[s]
    assert d["antwort"] == {"noetig": True, "am": "2026-12-11T08:30:00+00:00", "wie": "mail"}
    assert d["klasse"] == "kundenanfrage" and "Beantwortet per Mail am 2026-12-11" in d["nachweis"][-1]["was"]
    assert len(d["nachweis"]) == 2 and len(posts(betrieb)) == 2  # gesendete Mails werden keine Datensätze
    assert all("HEADER.FIELDS" in t for o, _, t in anbieter.abgeholt if o == "Gesendete Objekte")
    assert Protokoll.objects.filter(liste="post", schluessel=s, text__contains="antwort").exists()


# ---------------------------------------------------------------- Erstabruf, UIDVALIDITY, Zählprobe

def test_erstabruf_seit_n_tagen_in_mehreren_abrufen(betrieb, anbieter, postfach):  # noqa: F811
    einstellung(betrieb, "postRegeln.erstabrufTage", 10)
    inbox = anbieter.ordner["INBOX"]
    for i in range(30):
        inbox.dazu(mail(1000 + i, tag=HEUTE - timedelta(days=40)), tag=HEUTE - timedelta(days=40))
    for i in range(150):
        tag = HEUTE - timedelta(days=i % 10)
        inbox.dazu(mail(i, tag=tag), tag=tag)
    assert imap.abrufen(postfach) == 100
    postfach.refresh_from_db()
    assert postfach.seit == HEUTE - timedelta(days=10) and postfach.gezaehlt["rueckstand"] == 50
    assert imap.abrufen(postfach) == 50 and imap.abrufen(postfach) == 0
    assert len(posts(betrieb)) == 150  # ältere als 10 Tage nicht, alle neueren vollständig
    postfach.refresh_from_db()
    assert postfach.ordner_stand["INBOX"]["erst"] is False
    inbox.dazu(mail(9999))
    assert imap.abrufen(postfach) == 1


def test_erstabruf_ohne_neue_mails_holt_keine_alten(betrieb, anbieter, postfach):  # noqa: F811
    for i in range(5):
        anbieter.ordner["INBOX"].dazu(mail(i, tag=HEUTE - timedelta(days=90)), tag=HEUTE - timedelta(days=90))
    assert imap.abrufen(postfach) == 0 and imap.abrufen(postfach) == 0
    anbieter.ordner["INBOX"].dazu(mail(50))
    assert imap.abrufen(postfach) == 1


def test_uidvalidity_wechsel_nichts_doppelt_nichts_ausgelassen(betrieb, anbieter, postfach):  # noqa: F811
    inbox = anbieter.ordner["INBOX"]
    for i in range(20):
        inbox.dazu(mail(i))
    ohne_mid = mail(77).replace(b"Message-ID: <m77@kloepfer.example>\n", b"")
    inbox.dazu(ohne_mid)
    assert imap.abrufen(postfach) == 21
    inbox.neu_nummerieren(validity=2)
    inbox.dazu(mail(500))
    assert imap.abrufen(postfach) == 1
    assert len(posts(betrieb)) == 22
    postfach.refresh_from_db()
    assert postfach.ordner_stand["INBOX"]["validity"] == 2 and postfach.ordner_stand["INBOX"]["uid"] == 1021


def test_zaehlprobe_am_postfach_und_als_einstellung(betrieb, anbieter, postfach, django_user_model):  # noqa: F811
    for i in range(7):
        anbieter.ordner["INBOX"].dazu(mail(i))
    imap.abrufen(postfach)
    postfach.refresh_from_db()
    seit = (HEUTE - timedelta(days=imap.STANDARD_ERSTABRUF_TAGE)).isoformat()
    assert postfach.gezaehlt == {"anbieter": 7, "plattform": 7, "seit": seit, "rueckstand": 0}
    stand = abgleich.einstellung_lesen(betrieb, "postStand.GMX")
    assert stand["gezaehlt"]["anbieter"] == stand["gezaehlt"]["plattform"] == 7 and stand["marke"] == {"INBOX": 7}
    assert stand["zuletzt"] and stand["fehler"] == ""
    # Gerät darf den Abrufstand nicht schreiben, Werkstatt sieht ihn nicht
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(a, "anna")
    d, _ = _alles(a)
    e = d[("_einstellung", "postStand.GMX")]
    erg = _schicken(a, [{"l": "_einstellung", "s": "postStand.GMX", "d": {"w": {**e["d"]["w"], "fehler": "x"}}, "b": e["v"]}])["ergebnisse"][0]
    assert erg["status"] == "abgelehnt"
    w, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(w, "tom")
    assert ("_einstellung", "postStand.GMX") not in _alles(w)[0]
    # Ohne Änderung kein neuer Stand bei jedem Lauf (Versionen/Protokoll schonen)
    v = Datensatz.objects.get(betrieb=betrieb, liste="_einstellung", schluessel="postStand.GMX").version
    imap.abrufen(postfach)
    assert Datensatz.objects.get(betrieb=betrieb, liste="_einstellung", schluessel="postStand.GMX").version == v


def test_alte_marke_wird_uebernommen(betrieb):  # noqa: F811
    from importlib import import_module

    from django.apps import apps as django_apps

    p = Postfach.objects.create(betrieb=betrieb, name="Alt", server="x", benutzername="x", letzte_uid=42, uid_validity=9)
    import_module("apps.plattform.migrations.0004_postfach_ordner_stand").marke_uebernehmen(django_apps, None)
    p.refresh_from_db()
    assert p.ordner_stand == {"INBOX": {"art": "eingang", "validity": 9, "uid": 42, "erst": False}}


# ---------------------------------------------------------------- Zusammenführen: nachweis und datev

def test_mischen_vereinigt_nachweis_und_datev():
    basis = {"stand": "neu", "nachweis": [{"zeit": "1", "wer": "Server", "was": "abgerufen"}], "datev": []}
    a = {"stand": "erkannt", "nachweis": [*basis["nachweis"], {"zeit": "3", "wer": "Anna", "was": "erkannt"}], "datev": [{"stapel": "S1", "am": "5"}]}
    b = {"stand": "geprueft", "nachweis": [*basis["nachweis"], {"zeit": "2", "wer": "Chef", "was": "geprüft"}], "datev": [{"stapel": "S0", "am": "4"}]}
    m = mischen_datensatz(basis, a, b)
    assert [x["was"] for x in m["nachweis"]] == ["abgerufen", "geprüft", "erkannt"]
    assert [x["stapel"] for x in m["datev"]] == ["S0", "S1"] and m["stand"] == "erkannt"
    m2 = mischen_datensatz(None, b, a, False)  # ohne Basis, andere Reihenfolge: gleiches Ergebnis für die Verläufe
    assert m2["nachweis"] == m["nachweis"] and m2["datev"] == m["datev"]


def test_server_laesst_nachweis_nie_schrumpfen(betrieb, django_user_model):  # noqa: F811
    n1 = {"zeit": "2026-12-10T08:00:00Z", "wer": "Server", "was": "abgerufen"}
    n2 = {"zeit": "2026-12-10T09:00:00Z", "wer": "Anna", "was": "geprüft"}
    abgleich.system_schreiben(betrieb, [("post", "m9", {"id": "m9", "stand": "neu", "nachweis": [n1]}),
                                        ("belege", "b9", {"id": "b9", "betrag": 5, "datev": [{"stapel": "S1", "am": "2026-12-01"}], "nachweis": [n1]})], "t")
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    c, _ = _zugang(betrieb, django_user_model, "chef", "", verwalter=True)
    _login(a, "anna")
    _login(c, "chef")
    d, _ = _alles(a)
    m, v = d[("post", "m9")]["d"], d[("post", "m9")]["v"]
    # Gerät A (Basis aktuell) schickt den Datensatz ohne den ersten Nachweis
    e = _schicken(a, [{"l": "post", "s": "m9", "d": {**m, "stand": "geprueft", "nachweis": [n2]}, "b": v}])["ergebnisse"][0]
    assert e["d"]["nachweis"] == [n1, n2] and e["d"]["stand"] == "geprueft"
    # Gerät B (alte Basis) ergänzt gleichzeitig einen eigenen Eintrag
    n3 = {"zeit": "2026-12-10T08:30:00Z", "wer": "Chef", "was": "Notiz"}
    e = _schicken(c, [{"l": "post", "s": "m9", "d": {**m, "nachweis": [n1, n3]}, "b": v}])["ergebnisse"][0]
    assert e["d"]["nachweis"] == [n1, n3, n2]
    b = d[("belege", "b9")]
    e = _schicken(a, [{"l": "belege", "s": "b9", "d": {**b["d"], "datev": [{"stapel": "S2", "am": "2026-12-09"}]}, "b": b["v"]}])["ergebnisse"][0]
    assert [x["stapel"] for x in e["d"]["datev"]] == ["S1", "S2"]
    # Verdichten (stub) darf den Nachweis ablegen, löschen nicht
    v = Datensatz.objects.get(betrieb=betrieb, liste="post", schluessel="m9").version
    e = _schicken(a, [{"l": "post", "s": "m9", "d": {"id": "m9", "stub": True, "stand": "abgelegt"}, "b": v}])["ergebnisse"][0]
    assert e["status"] == "ok" and e["d"] == {"id": "m9", "stub": True, "stand": "abgelegt"}


# ---------------------------------------------------------------- Rechte

def test_post_wird_nie_von_geraeten_geloescht(betrieb, django_user_model):  # noqa: F811
    for name, person, verwalter in (("anna", "b1", False), ("chef", "", True)):
        c, _ = _zugang(betrieb, django_user_model, name, person, verwalter=verwalter)
        _login(c, name)
        v = Datensatz.objects.get(betrieb=betrieb, liste="post", schluessel="m1").version
        e = _schicken(c, [{"l": "post", "s": "m1", "d": None, "b": v}])["ergebnisse"][0]
        assert e["status"] == "abgelehnt" and "verdichtet" in e["grund"], name
    assert Datensatz.objects.get(betrieb=betrieb, liste="post", schluessel="m1").geloescht is False


def test_werkstatt_ohne_belege_post_klassen_und_posteinstellungen(betrieb, django_user_model):  # noqa: F811
    abgleich.system_schreiben(betrieb, [
        ("belege", "be1", {"id": "be1", "betrag": 100, "absender": "Klöpfer"}),
        ("ordner", "o1", {"id": "o1", "name": "Steuer", "elternId": "eingangsrechnungen"}),
        ("_einstellung", "postRegeln.schwelleAuto", {"w": 0.9}), ("_einstellung", "datev.berater", {"w": "1234"}),
        ("_einstellung", "kiVerbrauch.2026-12", {"w": {"eur": 3, "aufrufe": 9}}), ("_einstellung", "ki.budgetMonat", {"w": 150}),
    ], "t")
    w, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(w, "tom")
    d, _ = _alles(w)
    assert not any(l in ("belege", "post", "ordner") for l, _ in d)
    assert not any(s.startswith(("postRegeln.", "datev.", "kiVerbrauch.", "ki.")) for l, s in d if l == "_einstellung")
    for l, s, x in (("_einstellung", "postRegeln.schwelleAuto", {"w": 0}), ("belege", "be1", {"id": "be1", "betrag": 1})):
        assert _schicken(w, [{"l": l, "s": s, "d": x, "b": 0}])["ergebnisse"][0]["status"] == "abgelehnt", s
    # Beleg abgeben (z. B. Quittung) geht, danach gehört er dem Büro
    e = _schicken(w, [{"l": "belege", "s": "be2", "d": {"id": "be2", "art": "Quittung", "betrag": 12}, "b": 0}])["ergebnisse"][0]
    assert e["status"] == "ok" and e["d"] is None
    assert Datensatz.objects.get(betrieb=betrieb, liste="belege", schluessel="be2").daten["betrag"] == 12
    # Zweite Sperre: auch wenn post einmal sichtbar würde, nie Rechnungen, Mahnungen, Zahlungen, Lieferantenangebote
    ohne = rechte.Sicht(False, False, False, "b3", "Tom Werk")
    for klasse in rechte.POST_KLASSEN_NUR_PREISE:
        assert rechte.lesbar(ohne, "post", "m", {"id": "m", "klasse": klasse}) is None


def test_posteinstellungen_schreiben_je_rolle(betrieb, django_user_model):  # noqa: F811
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    c, _ = _zugang(betrieb, django_user_model, "chef", "", verwalter=True)
    _login(a, "anna")
    _login(c, "chef")
    ok = lambda cl, s, w: _schicken(cl, [{"l": "_einstellung", "s": s, "d": {"w": w}, "b": abgleich._aktuelle_version(betrieb, "_einstellung", s)}])["ergebnisse"][0]["status"]  # noqa: E731
    assert ok(a, "postRegeln.schwelleAuto", 0.85) == "ok"
    assert ok(a, "datev.berater", "4711") == "abgelehnt" and ok(c, "datev.berater", "4711") == "ok"
    assert ok(a, "ki.budgetMonat", 9999) == "abgelehnt" and ok(c, "ki.budgetMonat", 200) == "ok"
    assert ok(c, "ki.schluessel", "sk-ant-geheim") == "abgelehnt" and ok(a, "ki.schluessel", "sk-ant-geheim") == "abgelehnt"
    assert not Datensatz.objects.filter(schluessel="ki.schluessel").exists()
    assert _schicken(a, [{"l": "ordner", "s": "o1", "d": {"id": "o1", "name": "Steuer", "elternId": "er-2026"}, "b": 0}])["ergebnisse"][0]["status"] == "ok"
    # KI-Verbrauch sinkt nie, auch wenn ein Gerät einen alten Stand schickt
    abgleich.ki_buchen(betrieb, "2026-12", 2.5)
    v = abgleich._aktuelle_version(betrieb, "_einstellung", "kiVerbrauch.2026-12")
    e = _schicken(a, [{"l": "_einstellung", "s": "kiVerbrauch.2026-12", "d": {"w": {"eur": 0.5, "aufrufe": 3}}, "b": v}])["ergebnisse"][0]
    assert e["d"] == {"w": {"eur": 2.5, "aufrufe": 3}}


def test_zerlegen_ki_ohne_schluessel_und_neue_listen():
    t = zerlegen({"ki": {"schluessel": "sk-ant-geheim", "modell": "claude-sonnet-5-5", "budgetMonat": 150},
                  "postRegeln": {"anhangMaxMb": 25}, "kiVerbrauch": {"2026-12": {"eur": 1, "aufrufe": 2}},
                  "ordner": [{"id": "o1", "name": "Steuer", "elternId": "pruefen"}], "meta": {"x": 1}})
    assert ("_einstellung", "ki.modell") in t and ("_einstellung", "ki.schluessel") not in t
    assert t[("_einstellung", "postRegeln.anhangMaxMb")] == {"w": 25} and ("ordner", "o1") in t
    assert t[("_einstellung", "kiVerbrauch.2026-12")] == {"w": {"eur": 1, "aufrufe": 2}}
    assert "sk-ant" not in json.dumps(list(t.values())) and not any(s.startswith("meta") for _, s in t)


# ---------------------------------------------------------------- KI über den Server

class _Antwort:
    def __init__(self, status, daten):
        self.status_code, self._daten = status, daten
        self.content = json.dumps(daten).encode()
        self.headers = {"content-type": "application/json"}

    def json(self):
        return self._daten


@pytest.fixture
def ki_bereit(betrieb, settings, monkeypatch):  # noqa: F811
    settings.ANTHROPIC_API_KEY = "sk-ant-test-nur-in-env"
    abgleich.system_schreiben(betrieb, [
        ("_einstellung", "ki.modell", {"w": "claude-sonnet-5-5"}), ("_einstellung", "ki.modellPost", {"w": "claude-haiku-5-5"}),
        ("_einstellung", "ki.budgetMonat", {"w": 10}),
        ("_einstellung", "ki.preise", {"w": {"claude-haiku-5-5": {"ein": 1, "aus": 5}, "claude-sonnet-5-5": {"ein": 2, "aus": 10}}}),
    ], "t")
    aufrufe = []

    def post(url, data=None, headers=None, timeout=None):
        aufrufe.append({"url": url, "body": json.loads(data), "headers": headers})
        return _Antwort(200, {"id": "msg_1", "type": "message", "model": "claude-haiku-5-5", "stop_reason": "end_turn",
                              "content": [{"type": "text", "text": '{"klasse":"eingangsrechnung"}'}],
                              "usage": {"input_tokens": 1_000_000, "output_tokens": 100_000, "cache_read_input_tokens": 1_000_000,
                                        "cache_creation_input_tokens": 0}})

    import requests

    monkeypatch.setattr(requests, "post", post)
    return aufrufe


def _ki(c, daten):
    return c.post("/api/v1/ki", json.dumps(daten), content_type="application/json")


ANFRAGE = {"model": "claude-haiku-5-5", "max_tokens": 50_000, "messages": [{"role": "user", "content": "Ordne ein: Rechnung 4711"}]}


def test_ki_leitet_weiter_bucht_und_antwortet_eins_zu_eins(betrieb, django_user_model, ki_bereit):  # noqa: F811
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(a, "anna")
    g = a.get("/api/v1/ki").json()
    assert g["bereit"] is True and g["budgetMonat"] == 10 and g["verbrauch"] == {"eur": 0.0, "aufrufe": 0}
    r = _ki(a, ANFRAGE)
    assert r.status_code == 200 and r.json()["content"][0]["text"] == '{"klasse":"eingangsrechnung"}' and r.json()["usage"]
    gesendet = ki_bereit[0]
    assert gesendet["url"] == "https://api.anthropic.com/v1/messages" and gesendet["headers"]["x-api-key"] == "sk-ant-test-nur-in-env"
    assert gesendet["headers"]["anthropic-version"] == "2023-06-01" and gesendet["body"]["max_tokens"] == 8000
    # 1 Mio. Eingabe × 1 € + 1 Mio. Cache-Lesen × 0,1 × 1 € + 0,1 Mio. Ausgabe × 5 € = 1,60 €
    monat = timezone.localdate().strftime("%Y-%m")
    assert abgleich.einstellung_lesen(betrieb, f"kiVerbrauch.{monat}") == {"eur": 1.6, "aufrufe": 1}
    assert a.get("/api/v1/ki").json()["verbrauch"] == {"eur": 1.6, "aufrufe": 1}
    assert not Datensatz.objects.filter(daten__icontains="sk-ant-test").exists()
    assert not Protokoll.objects.filter(text__icontains="sk-ant-test").exists()


def test_ki_budget_modell_felder_rechte(betrieb, django_user_model, ki_bereit, settings):  # noqa: F811
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(a, "anna")
    r = _ki(a, {**ANFRAGE, "model": "claude-fable-5-1"})
    assert r.status_code == 400 and r.json()["code"] == "modell"
    r = _ki(a, {**ANFRAGE, "stream": True, "mcp_servers": []})
    assert r.status_code == 400 and "stream" in r.json()["fehler"]
    monat = timezone.localdate().strftime("%Y-%m")
    abgleich.system_schreiben(betrieb, [("_einstellung", f"kiVerbrauch.{monat}", {"w": {"eur": 10.0, "aufrufe": 40}})], "t")
    r = _ki(a, ANFRAGE)
    assert r.status_code == 402 and "ausgeschöpft" in r.json()["fehler"] and r.json()["code"] == "budget"
    assert a.get("/api/v1/ki").json()["bereit"] is False
    assert ki_bereit == []  # vor dem Aufruf abgelehnt, nichts verbraucht
    w, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(w, "tom")
    # Werkstatt darf Fotos lesen lassen (Scannen), sieht aber weder Verbrauch noch Modelle; das Budget gilt auch für sie
    assert _ki(w, ANFRAGE).status_code == 402 and w.get("/api/v1/ki").json()["bereit"] is False and set(w.get("/api/v1/ki").json()) == {"bereit", "modell"}
    from django.test import Client

    assert Client().post("/api/v1/ki", json.dumps(ANFRAGE), content_type="application/json").status_code == 401


def test_ki_ohne_schluessel(betrieb, django_user_model, ki_bereit, settings):  # noqa: F811
    settings.ANTHROPIC_API_KEY = ""
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(a, "anna")
    g = a.get("/api/v1/ki").json()
    assert g["bereit"] is False and g["schluessel"] is False
    r = _ki(a, ANFRAGE)
    assert r.status_code == 503 and r.json()["code"] == "kein_schluessel" and ki_bereit == []


def test_ki_fehler_der_api_wird_durchgereicht_ohne_buchung(betrieb, django_user_model, ki_bereit, monkeypatch):  # noqa: F811
    import requests

    monkeypatch.setattr(requests, "post", lambda *a, **k: _Antwort(529, {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}))
    a, _ = _zugang(betrieb, django_user_model, "anna", "b1")
    _login(a, "anna")
    r = _ki(a, ANFRAGE)
    assert r.status_code == 529 and r.json()["error"]["type"] == "overloaded_error"
    assert a.get("/api/v1/ki").json()["verbrauch"]["aufrufe"] == 0

    def kaputt(*a, **k):
        raise requests.ConnectionError("weg")

    monkeypatch.setattr(requests, "post", kaputt)
    assert _ki(a, ANFRAGE).status_code == 502
