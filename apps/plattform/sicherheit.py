"""Zweiter Faktor (TOTP, RFC 6238), Verschlüsselung von Zugangsdaten, Schlüssel für Lieferanten. Nur Standardbibliothek
und ``cryptography``."""
import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings

SCHRITT = 30


def totp_geheimnis():
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _code(geheimnis, zaehler):
    key = base64.b32decode(geheimnis + "=" * (-len(geheimnis) % 8))
    h = hmac.new(key, struct.pack(">Q", zaehler), hashlib.sha1).digest()
    o = h[-1] & 0x0F
    return str((struct.unpack(">I", h[o:o + 4])[0] & 0x7FFFFFFF) % 1_000_000).zfill(6)


def totp_jetzt(geheimnis, zeit=None):
    return _code(geheimnis, int((zeit or time.time()) // SCHRITT))


def totp_pruefen(geheimnis, code, zuletzt=0, zeit=None):
    """Liefert den verwendeten Zeitschritt (zum Speichern gegen Wiederverwendung) oder 0."""
    code = "".join(ch for ch in str(code or "") if ch.isdigit())
    if len(code) != 6 or not geheimnis:
        return 0
    jetzt = int((zeit or time.time()) // SCHRITT)
    for z in (jetzt - 1, jetzt, jetzt + 1):
        if z > zuletzt and hmac.compare_digest(_code(geheimnis, z), code):
            return z
    return 0


def totp_uri(geheimnis, konto, aussteller="Schreiner-Plattform"):
    return f"otpauth://totp/{quote(aussteller)}:{quote(konto)}?secret={geheimnis}&issuer={quote(aussteller)}&digits=6&period=30"


def _fernet():
    schluessel = getattr(settings, "PLATTFORM_SCHLUESSEL", "") or settings.SECRET_KEY
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(("zugang:" + schluessel).encode()).digest()))


def verschluesseln(text):
    return _fernet().encrypt(text.encode()).decode() if text else ""


def entschluesseln(text):
    if not text:
        return ""
    try:
        return _fernet().decrypt(text.encode()).decode()
    except InvalidToken:
        return ""


def neuer_schluessel(praefix="sp"):
    roh = f"{praefix}_{secrets.token_urlsafe(32)}"
    return roh, schluessel_hash(roh)


def schluessel_hash(roh):
    return hashlib.sha256(roh.encode()).hexdigest()


STARTPASSWORT_TAGE = 7
_ZEICHEN = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # ohne 0/O, 1/I: am Telefon gut durchzugeben


def startpasswort():
    """Holzwort + 9 Zeichen aus 32 (= 45 Bit), z. B. „Eiche-7KQ-M9T-X4P“. Gilt STARTPASSWORT_TAGE Tage."""
    woerter = ["Hobel", "Leim", "Eiche", "Buche", "Kante", "Zarge", "Dübel", "Fuge", "Lack", "Platte", "Säge", "Zwinge"]
    z = "".join(secrets.choice(_ZEICHEN) for _ in range(9))
    return f"{secrets.choice(woerter)}-{z[:3]}-{z[3:6]}-{z[6:]}"
