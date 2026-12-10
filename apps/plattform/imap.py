"""E-Mail-Abruf per IMAP für alle Anbieter außer Microsoft 365 (Gmail privat mit App-Passwort, GMX, Web.de, Zoho,
IONOS, Strato, eigener Mailserver). Neue Mails werden Datensätze der Liste ``post``; PDF-Anhänge liegen als Datei am
Server. Vorsortieren und Lieferscheine lesen übernimmt die Web-App (dieselben Regeln wie bei Outlook).

Mails werden nur gelesen (BODY.PEEK), nie verschoben, gelöscht oder als gelesen markiert.
"""
import email
import email.policy
import hashlib
import imaplib
import logging
import os
import re
from datetime import timezone as tz
from email.utils import parseaddr, parsedate_to_datetime

from django.core.files.base import ContentFile
from django.utils import timezone
from django.utils.text import get_valid_filename

from . import abgleich, sicherheit
from .models import Datei

ERSTABRUF = 50  # beim ersten Abruf nur die letzten N Mails
JE_ABRUF = 100
MAX_ANHANG = 15_000_000
log = logging.getLogger("plattform.imap")
# Typ wird am Inhalt erkannt, nie aus der Angabe des Absenders übernommen
SIGNATUREN = [(b"%PDF-", "application/pdf", ".pdf"), (b"\x89PNG\r\n\x1a\n", "image/png", ".png"), (b"\xff\xd8\xff", "image/jpeg", ".jpg"),
              (b"GIF87a", "image/gif", ".gif"), (b"GIF89a", "image/gif", ".gif")]


def typ_erkennen(inhalt):
    for kopf, typ, endung in SIGNATUREN:
        if inhalt.startswith(kopf):
            return typ, endung
    if inhalt[:4] == b"RIFF" and inhalt[8:12] == b"WEBP":
        return "image/webp", ".webp"
    return None, None


def dateiname_saeubern(name, endung):
    name = os.path.basename(str(name or "").replace("\\", "/").replace("\x00", "")).strip() or "anhang"
    name = get_valid_filename(name)[:120] or "anhang"
    if not name.lower().endswith(endung):
        name += endung
    return name

BEKANNT = {
    "gmail.com": "imap.gmail.com", "googlemail.com": "imap.gmail.com", "gmx.de": "imap.gmx.net", "gmx.net": "imap.gmx.net",
    "web.de": "imap.web.de", "zoho.com": "imap.zoho.eu", "zohomail.eu": "imap.zoho.eu", "t-online.de": "secureimap.t-online.de",
    "ionos.de": "imap.ionos.de", "strato.de": "imap.strato.de", "outlook.com": "", "hotmail.com": "",
}


def server_vorschlag(adresse):
    return BEKANNT.get(adresse.rsplit("@", 1)[-1].lower(), "") if "@" in adresse else ""


def _verbinden(p):
    m = imaplib.IMAP4_SSL(p.server, p.port, timeout=30)
    m.login(p.benutzername, sicherheit.entschluesseln(p.passwort_verschluesselt))
    return m


def verbindung_testen(p):
    try:
        m = _verbinden(p)
        typ, d = m.select(p.ordner or "INBOX", readonly=True)
        m.logout()
        if typ != "OK":
            return False, f"Ordner {p.ordner} nicht gefunden."
        return True, f"Verbunden, {int(d[0])} Mails im Ordner {p.ordner}."
    except imaplib.IMAP4.error as e:
        t = str(e)
        hinweis = ""
        if "gmail" in p.server:
            hinweis = " Bei Gmail ein App-Passwort verwenden (Google-Konto › Sicherheit › Bestätigung in zwei Schritten › App-Passwörter)."
        elif "gmx" in p.server or "web.de" in p.server:
            hinweis = " Bei GMX/Web.de zuerst in den Einstellungen „POP3/IMAP-Abruf“ erlauben."
        elif "zoho" in p.server:
            hinweis = " Bei Zoho IMAP in den Einstellungen aktivieren und ein anwendungsspezifisches Passwort nutzen."
        return False, "Anmeldung abgelehnt." + hinweis + f" ({t[:120]})"
    except OSError as e:
        return False, f"Server nicht erreichbar: {e}"


def _text(nachricht):
    teil = nachricht.get_body(preferencelist=("plain", "html"))
    if not teil:
        return ""
    try:
        t = teil.get_content()
    except (LookupError, UnicodeDecodeError):
        t = teil.get_payload(decode=True).decode("latin-1", "replace")
    if teil.get_content_type() == "text/html":
        t = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", t, flags=re.S | re.I)
        t = re.sub(r"<br\s*/?>|</p>|</div>|</tr>", "\n", t, flags=re.I)
        t = re.sub(r"<[^>]+>", " ", t)
        t = re.sub(r"&nbsp;", " ", t)
    return re.sub(r"[ \t]+", " ", t).strip()


def mail_schluessel(postfach, uid, n):
    mid = str(n.get("Message-ID") or f"{postfach.pk}-{uid}")
    return "imap-" + hashlib.sha1(mid.encode("utf-8", "replace")).hexdigest()[:20]


def mail_zu_datensatz(betrieb, postfach, uid, roh, n=None):
    n = n or email.message_from_bytes(roh, policy=email.policy.default)
    name, adresse = parseaddr(str(n.get("From", "")))
    try:
        datum = parsedate_to_datetime(str(n.get("Date"))).astimezone(tz.utc).isoformat()
    except (TypeError, ValueError):
        datum = timezone.now().isoformat()
    text = _text(n)
    anhaenge = []
    for teil in n.iter_attachments():
        try:
            inhalt = teil.get_payload(decode=True) or b""
        except Exception:  # noqa: BLE001 - kaputter Anhang
            continue
        if not inhalt or len(inhalt) > MAX_ANHANG:
            continue
        typ, endung = typ_erkennen(inhalt)
        if not typ:
            continue  # nur PDF und Bilder; alles andere (HTML, SVG, Office) bleibt im Postfach
        dateiname = dateiname_saeubern(teil.get_filename(), endung)
        d = Datei(betrieb=betrieb, name=dateiname, typ=typ, groesse=len(inhalt))
        d.inhalt.save(dateiname, ContentFile(inhalt), save=False)
        d.save()
        anhaenge.append({"dateiId": d.pk, "name": dateiname, "typ": typ})
    schluessel = mail_schluessel(postfach, uid, n)
    return schluessel, {
        "id": schluessel, "von": adresse, "vonName": name, "betreff": str(n.get("Subject") or "(ohne Betreff)")[:300],
        "datum": datum, "vorschau": text[:180].replace("\x00", ""), "text": text[:20000].replace("\x00", ""), "anhang": bool(anhaenge) or any(True for _ in n.iter_attachments()),
        "anhaenge": anhaenge, "link": "", "lieferscheinId": "", "quelle": "IMAP", "postfach": postfach.name, "neu": True,
    }


def abrufen(postfach):
    """Neue Mails seit der letzten UID holen. Liefert die Zahl neuer Mails."""
    m = _verbinden(postfach)
    try:
        typ, d = m.select(postfach.ordner or "INBOX", readonly=True)
        if typ != "OK":
            raise imaplib.IMAP4.error(f"Ordner {postfach.ordner} nicht gefunden")
        validity = int((m.response("UIDVALIDITY")[1] or [b"0"])[0] or 0)
        if validity != postfach.uid_validity:
            postfach.uid_validity, postfach.letzte_uid = validity, 0
        typ, d = m.uid("search", None, f"UID {postfach.letzte_uid + 1}:*")
        uids = sorted(int(x) for x in (d[0] or b"").split() if int(x) > postfach.letzte_uid)
        if postfach.letzte_uid == 0:
            uids = uids[-ERSTABRUF:]
        uids = uids[:JE_ABRUF]
        neu = 0
        vorhanden = set(abgleich.liste_lesen(postfach.betrieb, "post"))
        for uid in uids:
            # Jede Mail für sich: eine kaputte Mail hält das Postfach nicht auf
            try:
                typ, teile = m.uid("fetch", str(uid), "(BODY.PEEK[])")
                roh = next((t[1] for t in teile if isinstance(t, tuple)), None)
                if roh:
                    n = email.message_from_bytes(roh, policy=email.policy.default)
                    if mail_schluessel(postfach, uid, n) not in vorhanden:
                        s, x = mail_zu_datensatz(postfach.betrieb, postfach, uid, roh, n)
                        abgleich.system_schreiben(postfach.betrieb, [("post", s, x)], "Mail-Abruf", geraet=f"IMAP {postfach.name}")
                        vorhanden.add(s)
                        neu += 1
            except Exception as e:  # noqa: BLE001
                log.warning("Postfach %s, Mail %s übersprungen: %s", postfach.name, uid, e)
            postfach.letzte_uid = uid
            postfach.save(update_fields=["letzte_uid", "uid_validity"])
    finally:
        try:
            m.logout()
        except Exception:  # noqa: BLE001
            pass
    postfach.zuletzt, postfach.fehler = timezone.now(), ""
    postfach.save()
    return neu
