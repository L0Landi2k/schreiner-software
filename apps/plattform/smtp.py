"""Mails aus der Plattform senden: über das IMAP-Postfach des Betriebs (gleiche Zugangsdaten, SMTP).

Die Web-App baut Betreff und Text aus den Textbausteinen; hier wird nur verschickt und abgelegt:
- ``senden``: SMTP (465 mit TLS oder 587 mit STARTTLS), danach Kopie in „Gesendet“ (außer Gmail, das legt selbst ab).
- ``entwurf``: nur in den Ordner „Entwürfe“ legen (IMAP APPEND mit \\Draft), dort im Mail-Programm fertig machen.
Passwörter bleiben verschlüsselt am Server (``sicherheit``); nichts davon geht an Geräte.
"""
import imaplib
import mimetypes
import re
import smtplib
import ssl
import time
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid

from . import sicherheit
from .imap import _mutf7, _q, _verbinden, ordner_liste, sonderordner

# IMAP-Server → (SMTP-Server, Port) der bekannten Anbieter
SMTP_BEKANNT = {
    "imap.gmail.com": ("smtp.gmail.com", 465),
    "imap.gmx.net": ("mail.gmx.net", 587),
    "imap.web.de": ("smtp.web.de", 587),
    "imap.zoho.eu": ("smtp.zoho.eu", 465),
    "imap.zoho.com": ("smtp.zoho.com", 465),
    "secureimap.t-online.de": ("securesmtp.t-online.de", 465),
    "imap.ionos.de": ("smtp.ionos.de", 465),
    "imap.strato.de": ("smtp.strato.de", 465),
    "outlook.office365.com": ("smtp.office365.com", 587),
}
ENTWURF_NAMEN = {"drafts", "entwürfe", "entwurf", "[gmail]/drafts", "[gmail]/entwürfe"}
GRENZE_BYTES = 20 * 1024 * 1024  # die meisten Anbieter nehmen bis 20–25 MB an
# Was angehängt werden darf (Belege, Fotos, Office, Zeichnungen); ausführbare Dateien nie
ERLAUBT = re.compile(r"\.(pdf|png|jpe?g|gif|webp|heic|txt|csv|xml|ics|zip|docx?|xlsx?|pptx?|odt|ods|dxf|dwg|eml)$", re.I)
ADRESSE = re.compile(r"^[^\s@<>()\",;]+@[^\s@<>()\",;]+\.[a-z]{2,}$", re.I)


class SendeFehler(Exception):
    pass


def smtp_ziel(p):
    """(Server, Port) zum Senden: eingetragen, sonst vom Anbieter, sonst imap. → smtp. mit 465."""
    if p.smtp_server:
        return p.smtp_server, p.smtp_port or 465
    if p.server in SMTP_BEKANNT:
        return SMTP_BEKANNT[p.server]
    return re.sub(r"^(secure)?imap\.", r"\1smtp.", p.server), p.smtp_port or 465


def absender(p):
    adr = (p.absender or p.benutzername).strip()
    name = re.sub(r"[\r\n]+", " ", p.absender_name or "").strip()
    return formataddr((name, adr)) if name else adr


def nachricht_bauen(p, an, betreff, text, anhaenge=(), in_reply_to="", cc=()):
    """EmailMessage aus geprüften Angaben. anhaenge: [(name, typ, bytes)]."""
    an = [a.strip() for a in an if a and a.strip()]
    cc = [a.strip() for a in cc if a and a.strip()]
    if not an or any(not ADRESSE.match(a) for a in an + cc):
        raise SendeFehler("Bitte gültige Empfänger-Adressen angeben.")
    if len(an) + len(cc) > 20:
        raise SendeFehler("Höchstens 20 Empfänger auf einmal.")
    gesamt = sum(len(b) for _, _, b in anhaenge)
    if gesamt > GRENZE_BYTES:
        raise SendeFehler("Die Anhänge sind zusammen größer als 20 MB.")
    m = EmailMessage()
    m["From"] = absender(p)
    m["To"] = ", ".join(an)
    if cc:
        m["Cc"] = ", ".join(cc)
    m["Subject"] = re.sub(r"[\r\n]+", " ", betreff or "")[:300]
    m["Date"] = formatdate(localtime=True)
    domain = (p.absender or p.benutzername).rsplit("@", 1)[-1] or None
    m["Message-ID"] = make_msgid(domain=domain)
    if in_reply_to:
        mid = in_reply_to.strip().strip("<>")
        if re.match(r"^[^\s<>]+$", mid):
            m["In-Reply-To"] = f"<{mid}>"
            m["References"] = f"<{mid}>"
    m.set_content(text or "", subtype="plain", charset="utf-8")
    for name, typ, inhalt in anhaenge:
        name = re.sub(r'[\r\n"\\/]+', "_", name or "Anhang")[:150]
        if not ERLAUBT.search(name):
            raise SendeFehler(f"Dieser Dateityp wird nicht verschickt: {name}")
        typ = typ if typ and re.match(r"^[\w.+-]+/[\w.+-]+$", typ) else (mimetypes.guess_type(name)[0] or "application/octet-stream")
        haupt, unter = typ.split("/", 1)
        m.add_attachment(inhalt, maintype=haupt, subtype=unter, filename=name)
    return m


def _smtp(p):
    server, port = smtp_ziel(p)
    kontext = ssl.create_default_context()
    if port == 465:
        s = smtplib.SMTP_SSL(server, port, timeout=30, context=kontext)
    else:
        s = smtplib.SMTP(server, port, timeout=30)
        s.starttls(context=kontext)
    s.login(p.benutzername, sicherheit.entschluesseln(p.passwort_verschluesselt))
    return s


def _ordner(liste, art):
    if art == "gesendet":
        return sonderordner(liste).get("gesendet")
    treffer = next((n for n, f in liste if "\\drafts" in f), None)
    if treffer:
        return treffer
    for n, f in liste:
        if "\\noselect" in f:
            continue
        klar = _mutf7(n).lower()
        if klar in ENTWURF_NAMEN or re.split(r"[/.]", klar)[-1] in ENTWURF_NAMEN:
            return n
    return None


def ablegen(p, nachricht, art):
    """Mail per IMAP in „Gesendet“ oder „Entwürfe“ legen. Liefert den Ordnernamen oder None."""
    m = _verbinden(p)
    try:
        ordner = _ordner(ordner_liste(m), art)
        if not ordner:
            if art == "entwurf":
                ordner = "Drafts"
                m.create(_q(ordner))
            else:
                return None
        flags = "(\\Draft \\Seen)" if art == "entwurf" else "(\\Seen)"
        typ, _ = m.append(_q(ordner), flags, imaplib.Time2Internaldate(time.time()), nachricht.as_bytes())
        return _mutf7(ordner) if typ == "OK" else None
    finally:
        try:
            m.logout()
        except Exception:  # noqa: BLE001
            pass


def senden(p, nachricht):
    """Verschicken und (außer bei Gmail) in „Gesendet“ ablegen. Liefert einen Satz für die Oberfläche."""
    try:
        s = _smtp(p)
        try:
            abgelehnt = s.send_message(nachricht) or {}
        finally:
            try:
                s.quit()
            except Exception:  # noqa: BLE001
                pass
    except smtplib.SMTPAuthenticationError as e:
        raise SendeFehler("Der Mail-Server hat die Anmeldung zum Senden abgelehnt. Passwort bzw. App-Passwort prüfen.") from e
    except smtplib.SMTPRecipientsRefused as e:
        raise SendeFehler("Der Mail-Server nimmt diese Empfänger nicht an: " + ", ".join(e.recipients)) from e
    except (smtplib.SMTPException, OSError) as e:
        server, port = smtp_ziel(p)
        raise SendeFehler(f"Senden über {server}:{port} fehlgeschlagen: {str(e)[:160]}") from e
    zusatz = f" Nicht angenommen wurden: {', '.join(abgelehnt)}." if abgelehnt else ""
    if "gmail" in p.server:
        return "Gesendet. Gmail legt die Mail selbst unter „Gesendet“ ab." + zusatz
    # Ab hier ist die Mail raus: jeder Fehler beim Ablegen darf nicht als „Senden fehlgeschlagen“ ankommen
    try:
        ordner = ablegen(p, nachricht, "gesendet")
    except Exception:  # noqa: BLE001
        ordner = None
    return (f"Gesendet. Eine Kopie liegt im Postfach unter „{ordner}“." if ordner else "Gesendet. Eine Kopie im Ordner „Gesendet“ ließ sich nicht ablegen.") + zusatz


def entwurf(p, nachricht):
    try:
        ordner = ablegen(p, nachricht, "entwurf")
    except (imaplib.IMAP4.error, OSError) as e:
        raise SendeFehler(f"Entwurf ließ sich nicht im Postfach ablegen: {str(e)[:160]}") from e
    if not ordner:
        raise SendeFehler("Entwurf ließ sich nicht im Postfach ablegen.")
    return f"Der Entwurf liegt im Postfach {p.name} unter „{ordner}“. Dort ansehen und senden."


def smtp_test(p):
    """Nur anmelden, nichts senden. (ok, Satz)."""
    server, port = smtp_ziel(p)
    try:
        s = _smtp(p)
        s.quit()
        return True, f"Senden über {server}:{port} möglich."
    except smtplib.SMTPAuthenticationError:
        return False, f"Senden über {server}:{port}: Anmeldung abgelehnt (bei GMX/Web.de SMTP in den Einstellungen erlauben)."
    except (smtplib.SMTPException, OSError) as e:
        return False, f"Senden über {server}:{port} nicht möglich: {str(e)[:120]}. SMTP-Server und Port von Hand eintragen."
