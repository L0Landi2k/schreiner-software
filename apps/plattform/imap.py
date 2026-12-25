"""E-Mail-Abruf per IMAP für alle Anbieter außer Microsoft 365 (Gmail privat mit App-Passwort, GMX, Web.de, Zoho,
IONOS, Strato, eigener Mailserver). Jede Mail wird ein Datensatz der Liste ``post`` (Datenvertrag in
docs/POSTEINGANG.md); Anhänge liegen als Datei am Server. Einordnen und Lesen übernimmt die Web-App.

Zusagen:
- Keine Mail geht verloren. Die UID-Marke je Ordner läuft nur über Mails, die als Datensatz existieren. Lässt sich
  eine Mail nicht lesen, entsteht trotzdem ein Datensatz mit ``stand: "pruefen"`` (Kopfzeilen, soweit lesbar).
  Bricht die Verbindung ab, bleibt die Marke vor der betroffenen Mail; der nächste Abruf setzt dort fort.
- Kein Anhang wird vergessen. Jeder Anhang steht mit Name, Typ, Größe, sha256 und Stand am Datensatz. Gespeichert wird
  nur, was am INHALT als PDF, Bild, XML, ZIP, Office, EML, ICS oder Text erkannt wird; alles andere (ausführbar, HTML,
  SVG, unbekannt) wird registriert, aber nicht übernommen.
- Erstabruf: alle Mails seit ``postRegeln.erstabrufTage`` Tagen (IMAP SINCE), in Paketen über mehrere Abrufe.
- Spam-/Junk-Ordner wird mitgelesen (``junk: true``), der Gesendet-Ordner nur mit Kopfzeilen für „beantwortet“.

Mails werden nur gelesen (BODY.PEEK, Ordner readonly), nie verschoben, gelöscht oder als gelesen markiert.
"""
import base64
import email
import email.policy
import hashlib
import imaplib
import io
import logging
import os
import re
import ssl
import zipfile
from datetime import datetime, timedelta
from datetime import timezone as tz
from email.utils import getaddresses, parseaddr, parsedate_to_datetime

from django.core.files.base import ContentFile
from django.db.models.fields.json import KT
from django.utils import timezone
from django.utils.text import get_valid_filename

from . import abgleich, sicherheit
from .mischen import EINSTELLUNG
from .models import Datei, Datensatz

JE_ABRUF = 100        # Mails je Ordner und Abruf; der Rest folgt beim nächsten Abruf (Marke)
KOPF_JE_ABRUF = 500   # gesendete Mails (nur Kopfzeilen) je Abruf
TEXT_MAX = 20_000
STANDARD_ANHANG_MAX_MB = 25
STANDARD_ERSTABRUF_TAGE = 30
POSTSTAND_MINDESTENS_MIN = 60  # postStand ohne Änderung höchstens so oft neu schreiben (Versionen/Protokoll schonen)
# Netz- und Verbindungsfehler: Abruf anhalten, Marke bleibt stehen. (socket.timeout, ssl.SSLError sind OSError)
NETZFEHLER = (OSError, EOFError, imaplib.IMAP4.abort)
log = logging.getLogger("plattform.imap")

# ---------------------------------------------------------------- Typ am Inhalt erkennen

OFFICE_OOXML = [
    ("word/", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx"),
    ("xl/", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx"),
    ("ppt/", "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".pptx"),
]
OFFICE_ODF = {
    "application/vnd.oasis.opendocument.text": ".odt",
    "application/vnd.oasis.opendocument.spreadsheet": ".ods",
    "application/vnd.oasis.opendocument.presentation": ".odp",
}
HEIC_MARKEN = {b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"mif1", b"msf1", b"heif"}
MACHO = {b"\xfe\xed\xfa\xce", b"\xfe\xed\xfa\xcf", b"\xce\xfa\xed\xfe", b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe"}
# Endungen, die nie übernommen werden, auch wenn der Inhalt wie Text aussieht (Skripte, Verknüpfungen, Abbilder)
GEFAEHRLICHE_ENDUNGEN = {
    ".exe", ".com", ".scr", ".pif", ".bat", ".cmd", ".js", ".jse", ".mjs", ".vbs", ".vbe", ".wsf", ".wsh", ".ps1",
    ".psm1", ".hta", ".lnk", ".msi", ".msp", ".jar", ".sh", ".apk", ".dll", ".cpl", ".reg", ".iso", ".img", ".vhd",
    ".vhdx", ".url", ".scf", ".inf", ".application", ".appref-ms", ".chm", ".py", ".pl", ".rb", ".php",
}
HTML_MUSTER = re.compile(r"<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<script[\s>]|<iframe[\s>]|<form[\s>]|<meta\s+http-equiv", re.I)
XML_WURZEL = re.compile(r"^(?:\s*(?:<\?.*?\?>|<!--.*?-->|<!DOCTYPE[^>\[]*(?:\[.*?\])?\s*>))*\s*<([A-Za-z_][\w:.\-]*)", re.S)
KOPFZEILE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]*:")
_MONATE = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _als_text(inhalt):
    """Inhalt als Text, wenn er nach Text aussieht (kein NUL, kaum Steuerzeichen), sonst None."""
    probe = inhalt[:65536]
    if b"\x00" in probe:
        return None
    try:
        text = probe.decode("utf-8")
    except UnicodeDecodeError as e:
        if len(inhalt) > len(probe) and e.start >= len(probe) - 3:
            text = probe[:e.start].decode("utf-8", "replace")  # nur am Ende der Probe abgeschnittenes Zeichen
        else:
            text = probe.decode("cp1252", "replace")
    steuer = sum(1 for ch in text if ord(ch) < 32 and ch not in "\t\r\n\f\x1b")
    return None if steuer > max(2, len(text) // 100) else text


def _ist_mail(text):
    kopf = re.split(r"\r?\n\r?\n", text[:65536], maxsplit=1)[0]
    namen = set()
    for zeile in kopf.splitlines():
        if not zeile.strip():
            break
        if zeile[:1] in " \t":
            continue
        if not KOPFZEILE.match(zeile):
            return False
        namen.add(zeile.split(":", 1)[0].lower())
    return "from" in namen and bool(namen & {"subject", "date", "received", "message-id"})


def _ist_csv(text):
    zeilen = [z for z in text[:20000].splitlines() if z.strip()][:20]
    if len(zeilen) < 2:
        return False
    for trenner in (";", "\t", ","):
        zahlen = {z.count(trenner) for z in zeilen}
        if len(zahlen) == 1 and min(zahlen) > 0:
            return True
    return False


def _zip_art(inhalt):
    """ZIP-Container: Office (docx/xlsx/pptx, odt/ods/odp) oder einfaches ZIP. Office mit Makros wird nicht übernommen."""
    extra = {}
    try:
        z = zipfile.ZipFile(io.BytesIO(inhalt))
        infos = z.infolist()
    except (zipfile.BadZipFile, ValueError, OSError):
        return "application/zip", ".zip", "", {"beschaedigt": True}
    namen = [i.filename for i in infos]
    if any(i.flag_bits & 0x1 for i in infos):
        extra["verschluesselt"] = True
    if "[Content_Types].xml" in namen:
        if any(n.lower().endswith("vbaproject.bin") for n in namen):
            return None, "", "Office-Datei mit Makros, nicht übernommen", extra
        for praefix, typ, endung in OFFICE_OOXML:
            if any(n.startswith(praefix) for n in namen):
                return typ, endung, "", extra
    if "mimetype" in namen and not extra.get("verschluesselt"):
        try:
            art = z.read("mimetype")[:100].decode("ascii", "replace").strip()
        except Exception:  # noqa: BLE001 - kaputter Eintrag: dann eben ZIP
            art = ""
        if art in OFFICE_ODF:
            return art, OFFICE_ODF[art], "", extra
    return "application/zip", ".zip", "", extra


def inhalt_erkennen(inhalt):
    """Typ am Inhalt erkennen, nie an Endung oder Angabe des Absenders.

    Liefert (typ, endung, grund, extra): ``typ`` None = nicht übernehmen, ``grund`` sagt warum."""
    k = inhalt[:16]
    if k.startswith(b"MZ") or k.startswith(b"\x7fELF") or k[:4] in MACHO or k.startswith(b"#!"):
        return None, "", "ausführbare Datei, nicht übernommen", {}
    # Container zuerst: ein ZIP mit unkomprimierter PDF darin enthält „%PDF-“ schon am Anfang
    if k[:4] in (b"PK\x03\x04", b"PK\x05\x06"):
        return _zip_art(inhalt)
    if b"%PDF-" in inhalt[:1024]:
        return "application/pdf", ".pdf", "", {}
    if k.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", ".png", "", {}
    if k.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", ".jpg", "", {}
    if k.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif", ".gif", "", {}
    if k[:4] == b"RIFF" and k[8:12] == b"WEBP":
        return "image/webp", ".webp", "", {}
    if k[:4] in (b"II*\x00", b"MM\x00*"):
        return "image/tiff", ".tif", "", {}
    if k[4:8] == b"ftyp" and k[8:12] in HEIC_MARKEN:
        return "image/heic", ".heic", "", {}
    if k.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        return None, "", "altes Office-/Windows-Format (z. B. .doc, .xls, .msi), nicht übernommen", {}
    if k.startswith((b"Rar!", b"7z\xbc\xaf\x27\x1c", b"\x1f\x8b")):
        return None, "", "Archivformat (RAR/7z/GZ), nicht übernommen", {}
    text = _als_text(inhalt)
    if text is None:
        return None, "", "unbekanntes Format, nicht übernommen", {}
    t = text.lstrip("﻿ \t\r\n")
    anfang = t[:4096]
    if anfang[:5].lower() == "{\\rtf":
        return None, "", "RTF-Dokument, nicht übernommen", {}
    if anfang.startswith("<"):
        m = XML_WURZEL.match(anfang)
        wurzel = m.group(1).split(":")[-1].lower() if m else ""
        if wurzel == "svg":
            return None, "", "SVG-Grafik (kann Skripte enthalten), nicht übernommen", {}
        if wurzel == "html" or HTML_MUSTER.search(anfang):
            return None, "", "HTML-Inhalt, nicht übernommen", {}
        if wurzel:
            return "application/xml", ".xml", "", {}
    if HTML_MUSTER.search(anfang):
        return None, "", "HTML-Inhalt, nicht übernommen", {}
    if anfang[:15].upper().startswith("BEGIN:VCALENDAR"):
        return "text/calendar", ".ics", "", {}
    if _ist_mail(t):
        return "message/rfc822", ".eml", "", {}
    if _ist_csv(t):
        return "text/csv", ".csv", "", {}
    return "text/plain", ".txt", "", {}


def typ_erkennen(inhalt):
    """Kurzform: (typ, endung) oder (None, None)."""
    typ, endung, _, _ = inhalt_erkennen(inhalt)
    return (typ, endung) if typ else (None, None)


def dateiname_saeubern(name, endung):
    name = os.path.basename(str(name or "").replace("\\", "/").replace("\x00", "")).strip() or "anhang"
    name = get_valid_filename(name)[:120] or "anhang"
    if endung and not name.lower().endswith(endung):
        name += endung
    return name


# ---------------------------------------------------------------- Postfach einrichten

BEKANNT = {
    "gmail.com": "imap.gmail.com", "googlemail.com": "imap.gmail.com", "gmx.de": "imap.gmx.net", "gmx.net": "imap.gmx.net",
    "web.de": "imap.web.de", "zoho.com": "imap.zoho.eu", "zohomail.eu": "imap.zoho.eu", "t-online.de": "secureimap.t-online.de",
    "ionos.de": "imap.ionos.de", "strato.de": "imap.strato.de", "outlook.com": "", "hotmail.com": "",
}
# Bekannte Ordnernamen, falls der Server keine SPECIAL-USE-Kennzeichen (\Junk, \Sent) meldet; klein geschrieben
JUNK_NAMEN = {"spam", "junk", "junk e-mail", "junk-e-mail", "junk email", "spamverdacht", "unerwünscht", "bulk mail", "[gmail]/spam"}
GESENDET_NAMEN = {"sent", "gesendet", "gesendete elemente", "gesendete objekte", "sent items", "sent messages", "sent mail",
                  "[gmail]/sent mail", "[gmail]/gesendet"}


def server_vorschlag(adresse):
    return BEKANNT.get(adresse.rsplit("@", 1)[-1].lower(), "") if "@" in adresse else ""


def _verbinden(p):
    m = imaplib.IMAP4_SSL(p.server, p.port, timeout=30, ssl_context=ssl.create_default_context())
    m.login(p.benutzername, sicherheit.entschluesseln(p.passwort_verschluesselt))
    return m


def _q(ordner):
    """Ordnername für IMAP in Anführungszeichen (Namen mit Leerzeichen, z. B. „Gesendete Objekte“)."""
    return '"' + str(ordner).replace("\\", "\\\\").replace('"', '\\"') + '"'


def verbindung_testen(p):
    try:
        m = _verbinden(p)
        typ, d = m.select(_q(p.ordner or "INBOX"), readonly=True)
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


def _mutf7(name):
    """Ordnernamen in modifiziertem UTF-7 (RFC 3501) lesbar machen, z. B. „Unerw&APw-nscht“ → „Unerwünscht“."""
    def teil(m):
        if not m.group(1):
            return "&"
        b = m.group(1).replace(",", "/")
        try:
            return base64.b64decode(b + "=" * (-len(b) % 4)).decode("utf-16-be")
        except Exception:  # noqa: BLE001
            return m.group(0)
    return re.sub(r"&([^-]*)-", teil, name)


def ordner_liste(m):
    """[(name wie vom Server, {kennzeichen klein})] aus IMAP LIST."""
    try:
        typ, daten = m.list()
    except imaplib.IMAP4.error:
        return []
    if typ != "OK":
        return []
    aus = []
    for z in daten or []:
        if isinstance(z, tuple):  # Name als Literal: (b'(...) "/" {5}', b'Spam ')
            z = re.sub(rb"\{\d+\}\s*$", b"", z[0]) + b'"' + z[1].strip() + b'"' if len(z) > 1 else z[0]
        if not isinstance(z, (bytes, bytearray)):
            continue
        t = bytes(z).decode("utf-8", "replace")
        mm = re.match(r'\((?P<f>[^)]*)\)\s+(?:"(?:[^"\\]|\\.)*"|NIL)\s+(?P<n>.+)$', t)
        if not mm:
            continue
        name = mm.group("n").strip()
        if len(name) >= 2 and name.startswith('"') and name.endswith('"'):
            name = name[1:-1].replace('\\"', '"').replace("\\\\", "\\")
        aus.append((name, {f.lower() for f in mm.group("f").split()}))
    return aus


def sonderordner(liste):
    """{"junk": name|None, "gesendet": name|None}: SPECIAL-USE zuerst, sonst bekannte Namen."""
    aus = {}
    for art, kennzeichen, namen in (("junk", "\\junk", JUNK_NAMEN), ("gesendet", "\\sent", GESENDET_NAMEN)):
        treffer = next((n for n, f in liste if kennzeichen in f), None)
        if not treffer:
            for n, f in liste:
                if "\\noselect" in f:
                    continue
                klar = _mutf7(n).lower()
                letzter = re.split(r"[/.]", klar)[-1]
                if klar in namen or letzter in namen:
                    treffer = n
                    break
        aus[art] = treffer
    return aus


# ---------------------------------------------------------------- Mail lesen

def _sicher(f, standard=""):
    try:
        return f()
    except Exception:  # noqa: BLE001 - kaputte Kopfzeile darf den Datensatz nicht verhindern
        return standard


def _kopf(n, name):
    return _sicher(lambda: str(n.get(name) or "")).replace("\x00", "")


def _ids(text):
    return re.findall(r"<[^<>\s]+>", text or "")


def _mid(n):
    roh = _kopf(n, "Message-ID").strip()
    ids = _ids(roh)
    return (ids[0] if ids else roh)[:300]


def _konversation(n, mid):
    refs = _ids(_kopf(n, "References"))
    if refs:
        return refs[0]
    irt = _ids(_kopf(n, "In-Reply-To"))
    return irt[0] if irt else mid


def _datum(n):
    try:
        return parsedate_to_datetime(_kopf(n, "Date")).astimezone(tz.utc).isoformat()
    except (TypeError, ValueError, IndexError, OverflowError):
        return timezone.now().isoformat()


def _kopf_merkmale(n):
    auto = _kopf(n, "Auto-Submitted").strip().lower()
    vorrang = _kopf(n, "Precedence").strip().lower()
    return {
        "liste": bool(_kopf(n, "List-Unsubscribe").strip()),
        "auto": (bool(auto) and auto != "no") or vorrang in ("bulk", "junk", "list"),
        "spam": _kopf(n, "X-Spam-Flag").strip().upper().startswith("YES") or _kopf(n, "X-Spam-Status").strip().lower().startswith("yes"),
    }


def _kopfdaten(n):
    """Felder aus den Kopfzeilen (auch für eine sonst unlesbare Mail)."""
    name, adresse = _sicher(lambda: parseaddr(_kopf(n, "From")), ("", ""))
    an = _sicher(lambda: [a.lower() for _, a in getaddresses([_kopf(n, "To"), _kopf(n, "Cc")]) if "@" in a], [])
    mid = _mid(n)
    return {
        "mid": mid, "konversation": _konversation(n, mid), "von": adresse.lower(), "vonName": name, "an": an[:100],
        "betreff": (_kopf(n, "Subject").strip() or "(ohne Betreff)")[:300], "datum": _datum(n), "kopf": _kopf_merkmale(n),
    }


def _text(nachricht):
    teil = nachricht.get_body(preferencelist=("plain", "html"))
    if not teil:
        return ""
    try:
        t = teil.get_content()
    except (LookupError, UnicodeDecodeError, AssertionError):
        t = (teil.get_payload(decode=True) or b"").decode("latin-1", "replace")
    if teil.get_content_type() == "text/html":
        t = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", t, flags=re.S | re.I)
        t = re.sub(r"<br\s*/?>|</p>|</div>|</tr>", "\n", t, flags=re.I)
        t = re.sub(r"<[^>]+>", " ", t)
        t = re.sub(r"&nbsp;", " ", t)
    return re.sub(r"[ \t]+", " ", t).strip()


def anhang_teile(n):
    """Alle Anhänge einer Mail, auch eingebettete Bilder und tief verschachtelte Teile, ohne die Textteile.
    Angehängte Mails (message/rfc822) als Ganzes, nicht ihre Teile. Liefert [(teil, in_related)]."""
    koerper = set()
    for art in (("plain",), ("html",)):
        b = _sicher(lambda art=art: n.get_body(preferencelist=art), None)
        if b is not None:
            koerper.add(id(b))
    aus = []

    def gehe(t, related=False):
        if t.get_content_type() == "message/rfc822" and t is not n:
            aus.append((t, related))
            return
        if t.get_content_maintype() == "multipart":
            for u in _sicher(lambda: list(t.iter_parts()), []):
                gehe(u, t.get_content_subtype() == "related")
            return
        if id(t) in koerper:
            return
        name = _sicher(lambda: t.get_filename(), None)
        if t.get_content_type() in ("text/plain", "text/html") and not name and t.get_content_disposition() != "attachment":
            return  # weitere Fassung des Mailtexts (multipart/alternative)
        aus.append((t, related))

    gehe(n)
    return aus


def _datei_speichern(betrieb, name, typ, inhalt, sha):
    d = Datei.objects.filter(betrieb=betrieb, sha=sha, groesse=len(inhalt)).first()
    if d:
        return d.pk
    d = Datei(betrieb=betrieb, name=name, typ=typ, groesse=len(inhalt), sha=sha)
    d.inhalt.save(name, ContentFile(inhalt), save=False)
    d.save()
    return d.pk


def anhang_lesen(betrieb, teil, nr, grenze_bytes, in_related=False):
    """Einen Anhang registrieren (und speichern, wenn erlaubt). Liefert den Eintrag für ``anhaenge[]``."""
    ct = _sicher(lambda: teil.get_content_type(), "application/octet-stream")
    roh_name = _sicher(lambda: teil.get_filename(), None) or ""
    cid = _kopf(teil, "Content-ID").strip()
    dispo = _sicher(lambda: teil.get_content_disposition(), None)
    e = {"id": f"a{nr}", "name": dateiname_saeubern(roh_name or ("Mail.eml" if ct == "message/rfc822" else "anhang"), ""),
         "typ": "", "angabe": ct[:100], "groesse": 0, "sha": "", "inline": bool(cid) and (dispo != "attachment" or in_related),
         "stand": "offen", "grund": ""}
    try:
        if ct == "message/rfc822":
            innen = teil.get_payload(0)
            inhalt = _sicher(lambda: innen.as_bytes(policy=email.policy.default.clone(linesep="\r\n")), None)
            if inhalt is None:
                inhalt = innen.as_string(policy=email.policy.compat32).encode("utf-8", "replace")
        else:
            inhalt = teil.get_payload(decode=True)
            if inhalt is None:
                inhalt = b""
            elif isinstance(inhalt, str):
                inhalt = inhalt.encode("utf-8", "replace")
    except Exception as fehler:  # noqa: BLE001
        e.update(stand="nicht-lesbar", grund=f"Anhang konnte nicht dekodiert werden: {type(fehler).__name__}")
        return e
    e["groesse"] = len(inhalt)
    e["sha"] = hashlib.sha256(inhalt).hexdigest()
    if not inhalt:
        e.update(stand="ohne-inhalt", grund="Anhang ist leer (0 Byte)")
        return e
    endung_angabe = os.path.splitext(roh_name.lower().strip())[1]
    if ct == "message/rfc822":
        typ, endung, grund, extra = "message/rfc822", ".eml", "", {}
    else:
        typ, endung, grund, extra = inhalt_erkennen(inhalt)
    if typ and endung_angabe in GEFAEHRLICHE_ENDUNGEN:
        typ, grund = None, f"ausführbare Datei/Skript (Endung {endung_angabe}), nicht übernommen"
    e.update(extra)
    if not typ:
        if endung_angabe and endung_angabe not in GEFAEHRLICHE_ENDUNGEN:
            grund += f" (Name endet auf {endung_angabe})"
        e.update(typ="application/octet-stream", stand="ignoriert", grund=grund)
        return e
    e["typ"] = typ
    e["name"] = dateiname_saeubern(roh_name or ("Mail" if typ == "message/rfc822" else "anhang"), endung)
    if len(inhalt) > grenze_bytes:
        e.update(stand="zu-gross", grund=f"Anhang mit {len(inhalt) / 1048576:.1f} MB ist größer als die Grenze von {grenze_bytes / 1048576:.0f} MB")
        return e
    e["dateiId"] = _datei_speichern(betrieb, e["name"], typ, inhalt, e["sha"])
    return e


def mail_schluessel(postfach, uid, n, roh=b""):
    """Stabile id: aus der Message-ID, ohne sie aus dem Inhalt (bleibt bei UIDVALIDITY-Wechsel gleich)."""
    mid = _mid(n) if n is not None else ""
    quelle = mid.encode("utf-8", "replace") if mid else b"roh:" + hashlib.sha256(roh or f"{postfach.pk}-{uid}".encode()).digest()
    return "imap-" + hashlib.sha1(quelle).hexdigest()[:20]


def _jetzt():
    return timezone.now().isoformat()


def _grenze(betrieb):
    try:
        mb = float(abgleich.einstellung_lesen(betrieb, "postRegeln.anhangMaxMb", STANDARD_ANHANG_MAX_MB))
    except (TypeError, ValueError):
        mb = STANDARD_ANHANG_MAX_MB
    return int(max(mb, 0.001) * 1048576)


def mail_zu_datensatz(betrieb, postfach, uid, roh, n=None, ordner="", junk=False, grenze_bytes=None, validity=0):
    """Rohe Mail → (schluessel, Datensatz ``post``). Anhänge werden registriert und, wenn erlaubt, gespeichert."""
    n = n or email.message_from_bytes(roh, policy=email.policy.default)
    ordner = ordner or postfach.ordner or "INBOX"
    grenze_bytes = grenze_bytes if grenze_bytes is not None else _grenze(betrieb)
    k = _kopfdaten(n)
    pruef = []
    try:
        text = _text(n)
    except Exception as fehler:  # noqa: BLE001
        text = ""
        pruef.append(f"Text der Mail nicht lesbar: {type(fehler).__name__}")
    anhaenge = []
    for nr, (teil, in_related) in enumerate(anhang_teile(n), 1):
        anhaenge.append(anhang_lesen(betrieb, teil, nr, grenze_bytes, in_related))
    schluessel = mail_schluessel(postfach, uid, n, roh)
    text = text.replace("\x00", "")
    zahl = sum(1 for a in anhaenge if not a["inline"])
    return schluessel, {
        "id": schluessel, "quelle": "IMAP", "postfach": postfach.name, **k, "junk": bool(junk),
        "vorschau": text[:180], "text": text[:TEXT_MAX], "link": "", "anhang": zahl > 0, "anhangZahl": zahl,
        "anhaenge": anhaenge, "pruefGruende": pruef, "stand": "pruefen" if pruef else "neu",
        "nachweis": [{"zeit": _jetzt(), "wer": "Server", "was": f"Abgerufen aus Postfach {postfach.name}, Ordner {ordner}"}],
        "lieferscheinId": "", "neu": True, "imap": {"ordner": ordner, "uid": uid, "validity": validity},
    }


def pruef_datensatz(postfach, uid, kopf_roh, fehler, ordner, junk, validity):
    """Datensatz für eine Mail, die sich nicht lesen ließ: so viel wie möglich aus den Kopfzeilen, Stand „pruefen“."""
    n = None
    if kopf_roh:
        n = _sicher(lambda: email.message_from_bytes(kopf_roh, policy=email.policy.compat32), None)
    k = _sicher(lambda: _kopfdaten(n), None) if n is not None else None
    k = k or {"mid": "", "konversation": "", "von": "", "vonName": "", "an": [], "betreff": "(Mail nicht lesbar)",
              "datum": _jetzt(), "kopf": {"liste": False, "auto": False, "spam": False}}
    if k["mid"]:
        schluessel = mail_schluessel(postfach, uid, n)
    else:
        schluessel = "imap-" + hashlib.sha1(f"{postfach.pk}|{ordner}|{validity}|{uid}".encode()).hexdigest()[:20]
    grund = f"Mail konnte nicht gelesen werden: {fehler}"[:300]
    return schluessel, {
        "id": schluessel, "quelle": "IMAP", "postfach": postfach.name, **k, "junk": bool(junk), "vorschau": "", "text": "",
        "link": "", "anhang": False, "anhangZahl": 0, "anhaenge": [], "pruefGruende": [grund], "stand": "pruefen",
        "nachweis": [{"zeit": _jetzt(), "wer": "Server", "was": f"Abgerufen aus Postfach {postfach.name}, Ordner {ordner}; {grund}"}],
        "lieferscheinId": "", "neu": True, "imap": {"ordner": ordner, "uid": uid, "validity": validity},
    }


# ---------------------------------------------------------------- Abruf

class _Lauf:
    """Zustand eines Abrufs: vorhandene Mails (id und Message-ID) und Anhang-Grenze."""

    def __init__(self, postfach):
        self.postfach = postfach
        self.betrieb = postfach.betrieb
        self.grenze = _grenze(self.betrieb)
        self.ids, self.mids = set(), {}
        for s, mid in Datensatz.objects.filter(betrieb=self.betrieb, liste="post", geloescht=False).values_list("schluessel", "daten__mid"):
            self.ids.add(s)
            if mid:
                self.mids[str(mid)] = s
        self.neu = 0
        self.beantwortet = 0

    def merken(self, schluessel, daten):
        self.ids.add(schluessel)
        if daten.get("mid"):
            self.mids[daten["mid"]] = schluessel


def imap_datum(d):
    return f"{d.day:02d}-{_MONATE[d.month - 1]}-{d.year}"


def _hole(m, uid, teil):
    """Ein Teil einer Mail per UID FETCH (nur lesen). Netzfehler werden durchgereicht."""
    typ, daten = m.uid("fetch", str(uid), f"({teil})")
    if typ != "OK":
        raise imaplib.IMAP4.error(f"FETCH {typ}: {daten!r}"[:200])
    for t in daten or []:
        if isinstance(t, tuple) and len(t) > 1 and isinstance(t[1], (bytes, bytearray)):
            return bytes(t[1])
    return None


def _validity(m):
    try:
        werte = m.response("UIDVALIDITY")[1] or []
        return int(werte[0] or 0) if werte and werte[0] is not None else 0
    except (ValueError, TypeError, IndexError):
        return 0


def _hoechste_uid(m):
    try:
        werte = m.response("UIDNEXT")[1] or []
        if werte and werte[0]:
            return int(werte[0]) - 1
    except (ValueError, TypeError, IndexError):
        pass
    typ, d = m.uid("search", None, "ALL")
    uids = [int(x) for x in (d[0] or b"").split()] if typ == "OK" and d else []
    return max(uids) if uids else 0


def _schreiben(lauf, schluessel, daten):
    erg = abgleich.system_schreiben(lauf.betrieb, [("post", schluessel, daten)], "Mail-Abruf", geraet=f"IMAP {lauf.postfach.name}")
    status = erg["ergebnisse"][0].get("status") if erg.get("ergebnisse") else "fehler"
    return status == "ok"


def _mail_holen(m, lauf, ordner, uid, junk, validity):
    """Eine Mail als Datensatz anlegen (oder als vorhanden erkennen). Wirft nur bei Netzfehlern oder wenn nicht
    einmal ein Prüf-Datensatz gespeichert werden kann; dann bleibt die Marke vor dieser Mail."""
    p = lauf.postfach
    fehler, roh = "", None
    try:
        roh = _hole(m, uid, "BODY.PEEK[]")
        if roh is None:
            fehler = "Server lieferte keinen Inhalt"
    except NETZFEHLER:
        raise
    except imaplib.IMAP4.error as e:
        fehler = str(e)[:200]
    if roh is not None:
        try:
            n = email.message_from_bytes(roh, policy=email.policy.default)
            s = mail_schluessel(p, uid, n, roh)
            mid = _mid(n)
            if s in lauf.ids or (mid and mid in lauf.mids):
                return
            s, x = mail_zu_datensatz(lauf.betrieb, p, uid, roh, n, ordner=ordner, junk=junk, grenze_bytes=lauf.grenze, validity=validity)
            if _schreiben(lauf, s, x):
                lauf.merken(s, x)
                lauf.neu += 1
                return
            fehler = "Datensatz konnte nicht gespeichert werden (zu groß oder ungültig)"
        except NETZFEHLER:
            raise
        except Exception as e:  # noqa: BLE001 - jede andere Ursache: Prüf-Datensatz statt Auslassung
            fehler = f"{type(e).__name__}: {e}"[:200]
            log.warning("Postfach %s, Ordner %s, Mail %s nicht lesbar: %s", p.name, ordner, uid, fehler)
    # Zweiter Versuch nur mit den Kopfzeilen
    kopf = None
    try:
        kopf = _hole(m, uid, "BODY.PEEK[HEADER]")
    except NETZFEHLER:
        raise
    except Exception:  # noqa: BLE001
        kopf = None
    s, x = pruef_datensatz(p, uid, kopf, fehler or "unbekannter Fehler", ordner, junk, validity)
    if s in lauf.ids or (x["mid"] and x["mid"] in lauf.mids):
        return
    if not _schreiben(lauf, s, x):
        raise RuntimeError(f"Prüf-Datensatz für Mail {uid} in {ordner} konnte nicht gespeichert werden")
    lauf.merken(s, x)
    lauf.neu += 1


def _stand_speichern(postfach, ordner, st):
    postfach.ordner_stand = {**(postfach.ordner_stand or {}), ordner: st}
    postfach.save(update_fields=["ordner_stand"])


def _ordner_beginnen(m, postfach, ordner, art):
    """Ordner wählen und Marke prüfen. Neuer Ordner oder UIDVALIDITY-Wechsel: Erstabruf seit postfach.seit
    (Dubletten verhindert die Message-ID). Liefert den Stand {art, validity, uid, erst, grenze}."""
    typ, _ = m.select(_q(ordner), readonly=True)
    if typ != "OK":
        raise imaplib.IMAP4.error(f"Ordner {ordner} nicht gefunden")
    validity = _validity(m)
    st = dict((postfach.ordner_stand or {}).get(ordner) or {})
    if not st or st.get("validity") != validity:
        if st:
            log.warning("Postfach %s, Ordner %s: UIDVALIDITY %s → %s, lese seit %s neu", postfach.name, ordner, st.get("validity"), validity, postfach.seit)
        st = {"art": art, "validity": validity, "uid": 0, "erst": True, "grenze": _hoechste_uid(m)}
        _stand_speichern(postfach, ordner, st)
    return st


def _suchen(m, postfach, st):
    kriterien = f"UID {int(st['uid']) + 1}:*"
    if st.get("erst"):
        kriterien += f" SINCE {imap_datum(postfach.seit)}"
    typ, d = m.uid("search", None, kriterien)
    if typ != "OK":
        raise imaplib.IMAP4.error(f"SEARCH {typ}")
    return sorted(u for u in (int(x) for x in (d[0] or b"").split()) if u > int(st["uid"]))


def _erst_beenden(postfach, ordner, st):
    """Alles seit dem Erstabruf-Datum ist da: ab jetzt nur noch neue UIDs (ältere Mails bleiben außen vor)."""
    st["erst"] = False
    st["uid"] = max(int(st["uid"]), int(st.get("grenze") or 0))
    _stand_speichern(postfach, ordner, st)


def ordner_abrufen(m, lauf, ordner, art):
    """Eingang oder Junk: neue Mails als Datensätze. Liefert die Zahl noch offener Mails (Rest für den nächsten Abruf)."""
    p = lauf.postfach
    st = _ordner_beginnen(m, p, ordner, art)
    uids = _suchen(m, p, st)
    paket = uids[:JE_ABRUF]
    for uid in paket:
        _mail_holen(m, lauf, ordner, uid, art == "junk", st["validity"])
        st["uid"] = uid  # erst jetzt: die Mail existiert als Datensatz
        _stand_speichern(p, ordner, st)
    rest = len(uids) - len(paket)
    if not rest and st.get("erst"):
        _erst_beenden(p, ordner, st)
    return rest


def _antwort_vermerken(lauf, mid, am, ordner):
    schluessel = lauf.mids.get(mid)
    obj = Datensatz.objects.filter(betrieb=lauf.betrieb, liste="post", schluessel=schluessel, geloescht=False).first() if schluessel else None
    if not obj or not isinstance(obj.daten, dict):
        return
    alt = obj.daten
    vorher = alt.get("antwort") if isinstance(alt.get("antwort"), dict) else {}
    if vorher.get("am"):
        return  # schon beantwortet (erste Antwort zählt)
    neu = {**alt, "antwort": {"noetig": bool(vorher.get("noetig", False)), "am": am, "wie": "mail"},
           "nachweis": [*(alt.get("nachweis") or []), {"zeit": _jetzt(), "wer": "Server", "was": f"Beantwortet per Mail am {am[:10]} (Ordner {ordner})"}]}
    abgleich.system_schreiben(lauf.betrieb, [("post", schluessel, neu, obj.version)], "Antwort erkannt", geraet=f"IMAP {lauf.postfach.name}")
    lauf.beantwortet += 1


def gesendet_abrufen(m, lauf, ordner):
    """Gesendet-Ordner nur mit Kopfzeilen: Antworten auf vorhandene Mails als ``antwort`` vermerken."""
    p = lauf.postfach
    st = _ordner_beginnen(m, p, ordner, "gesendet")
    uids = _suchen(m, p, st)
    paket = uids[:KOPF_JE_ABRUF]
    for uid in paket:
        try:
            kopf = _hole(m, uid, "BODY.PEEK[HEADER.FIELDS (MESSAGE-ID IN-REPLY-TO REFERENCES DATE)]")
        except NETZFEHLER:
            raise
        except Exception:  # noqa: BLE001 - eine unlesbare gesendete Mail ist kein Verlust
            kopf = None
        if kopf:
            n = _sicher(lambda: email.message_from_bytes(kopf, policy=email.policy.compat32), None)
            if n is not None:
                am = _datum(n)
                for ref in dict.fromkeys(_ids(_kopf(n, "In-Reply-To")) + _ids(_kopf(n, "References"))):
                    if ref in lauf.mids:
                        _antwort_vermerken(lauf, ref, am, ordner)
        st["uid"] = uid
        _stand_speichern(p, ordner, st)
    rest = len(uids) - len(paket)
    if not rest and st.get("erst"):
        _erst_beenden(p, ordner, st)
    return rest


def zaehlprobe(m, postfach):
    """Zahl der Mails im Hauptordner seit dem Erstabruf-Datum laut Anbieter (IMAP SEARCH SINCE) und laut Plattform
    (post-Datensätze dieses Postfachs ohne Junk mit Datum ab diesem Tag)."""
    ordner = postfach.ordner or "INBOX"
    typ, _ = m.select(_q(ordner), readonly=True)
    anbieter = None
    if typ == "OK":
        typ, d = m.uid("search", None, f"SINCE {imap_datum(postfach.seit)}")
        if typ == "OK":
            anbieter = len((d[0] or b"").split()) if d else 0
    plattform = (
        Datensatz.objects.filter(betrieb=postfach.betrieb, liste="post", geloescht=False, daten__postfach=postfach.name)
        .exclude(daten__junk=True).annotate(tag=KT("daten__datum")).filter(tag__gte=postfach.seit.isoformat()).count()
    )
    return {"anbieter": anbieter, "plattform": plattform, "seit": postfach.seit.isoformat()}


def _poststand_schreiben(postfach, rueckstand=0):
    stand = {
        "marke": {o: int((s or {}).get("uid") or 0) for o, s in (postfach.ordner_stand or {}).items()},
        "zuletzt": postfach.zuletzt.isoformat() if postfach.zuletzt else "",
        "fehler": postfach.fehler,
        "gezaehlt": postfach.gezaehlt or {},
        "rueckstand": rueckstand,
    }
    schluessel = f"postStand.{postfach.name}"
    alt = abgleich.einstellung_lesen(postfach.betrieb, schluessel)
    if isinstance(alt, dict):
        ohne_zeit = lambda x: {k: v for k, v in x.items() if k != "zuletzt"}  # noqa: E731
        try:
            frisch = timezone.now() - datetime.fromisoformat(alt.get("zuletzt") or "2000-01-01T00:00:00+00:00") < timedelta(minutes=POSTSTAND_MINDESTENS_MIN)
        except ValueError:
            frisch = False
        if ohne_zeit(alt) == ohne_zeit(stand) and frisch:
            return
    abgleich.system_schreiben(postfach.betrieb, [(EINSTELLUNG, schluessel, {"w": stand})], "Postfach-Stand", geraet=f"IMAP {postfach.name}")


def abrufen(postfach):
    """Neue Mails aller gelesenen Ordner holen. Liefert die Zahl neuer Datensätze.

    Netzfehler: Abruf endet, Fehler steht am Postfach und in ``postStand``, Marken bleiben vor der betroffenen Mail."""
    if not postfach.seit:
        try:
            tage = int(float(abgleich.einstellung_lesen(postfach.betrieb, "postRegeln.erstabrufTage", STANDARD_ERSTABRUF_TAGE)))
        except (TypeError, ValueError):
            tage = STANDARD_ERSTABRUF_TAGE
        postfach.seit = timezone.localdate() - timedelta(days=max(tage, 0))
        postfach.save(update_fields=["seit"])
    lauf = _Lauf(postfach)
    rest, fehler, unerwartet = 0, "", None
    m = None
    try:
        m = _verbinden(postfach)
        haupt = postfach.ordner or "INBOX"
        sonder = sonderordner(ordner_liste(m))
        rest = ordner_abrufen(m, lauf, haupt, "eingang")
        junk = sonder.get("junk")
        if junk and junk != haupt:
            try:
                rest += ordner_abrufen(m, lauf, junk, "junk")
            except imaplib.IMAP4.error as e:
                if isinstance(e, imaplib.IMAP4.abort):
                    raise
                log.warning("Postfach %s: Junk-Ordner %s nicht lesbar: %s", postfach.name, junk, e)
        gesendet = sonder.get("gesendet")
        if gesendet and not rest and gesendet != haupt:  # erst wenn alle Mails da sind, sonst fehlen Bezüge
            try:
                gesendet_abrufen(m, lauf, gesendet)
            except imaplib.IMAP4.error as e:
                if isinstance(e, imaplib.IMAP4.abort):
                    raise
                log.warning("Postfach %s: Gesendet-Ordner %s nicht lesbar: %s", postfach.name, gesendet, e)
        postfach.gezaehlt = {**zaehlprobe(m, postfach), "rueckstand": rest}
    except NETZFEHLER as e:
        fehler = f"Verbindung abgebrochen, nächster Abruf setzt fort: {type(e).__name__}: {e}"[:500]
        log.warning("Postfach %s: %s", postfach.name, fehler)
    except Exception as e:  # noqa: BLE001 - Fehler am Postfach festhalten, dann weitergeben
        fehler = f"{type(e).__name__}: {e}"[:500]
        unerwartet = e
    finally:
        if m is not None:
            try:
                m.logout()
            except Exception:  # noqa: BLE001
                pass
    postfach.refresh_from_db(fields=["ordner_stand"])
    postfach.fehler = fehler
    if not fehler:
        postfach.zuletzt = timezone.now()
    postfach.save(update_fields=["fehler", "zuletzt", "gezaehlt"])
    _poststand_schreiben(postfach, rest)
    if unerwartet is not None:
        raise unerwartet
    return lauf.neu
