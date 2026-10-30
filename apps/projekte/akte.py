"""Projektakte: jede App liefert Einträge für die Zeitleiste eines Projekts.

Eine Quelle ist eine Funktion ``quelle(projekt, user) -> list[dict]``. Ein Eintrag:
    {
        "zeit": datetime | date,          # Sortierung (neueste zuerst)
        "typ": "beleg",                   # Filter-Schlüssel (siehe TYPEN)
        "icon": "file-text",              # Lucide-Name
        "farbe": "accent",                # accent | oak | info | ok | warn | bad | "" (Icon-Box)
        "titel": "Angebot AN-2026-0004",
        "text": "3.402,00 € netto",       # optional
        "url": "/belege/4/",              # optional
        "badge": ("ok", "Angenommen"),    # optional (klasse, text)
        "datei": Dokument | None,         # optional – zeigt Vorschau/Download
    }
Rechte prüft die Quelle selbst (z. B. Belege nur mit ``belege.sehen``).
"""
from datetime import date, datetime, time

from django.utils import timezone

_QUELLEN = []

TYPEN = [
    ("alle", "Alles"),
    ("beleg", "Belege"),
    ("kalkulation", "Kalkulation"),
    ("mail", "E-Mails"),
    ("lieferschein", "Lieferscheine"),
    ("datei", "Dateien & Fotos"),
    ("notiz", "Notizen"),
    ("zeit", "Stunden"),
    ("termin", "Termine"),
]


def registrieren(funktion):
    if funktion not in _QUELLEN:
        _QUELLEN.append(funktion)
    return funktion


def _als_datetime(wert):
    if isinstance(wert, datetime):
        return wert if timezone.is_aware(wert) else timezone.make_aware(wert)
    if isinstance(wert, date):
        return timezone.make_aware(datetime.combine(wert, time(12, 0)))
    return timezone.now()


def eintraege(projekt, user, typ=None):
    ergebnis = []
    for quelle in _QUELLEN:
        try:
            ergebnis.extend(quelle(projekt, user) or [])
        except Exception:  # eine kaputte Quelle darf die Akte nicht verhindern
            import logging

            logging.getLogger(__name__).exception("Akte-Quelle %s fehlgeschlagen", quelle)
    for e in ergebnis:
        e["zeit"] = _als_datetime(e.get("zeit"))
    if typ and typ != "alle":
        ergebnis = [e for e in ergebnis if e.get("typ") == typ]
    ergebnis.sort(key=lambda e: e["zeit"], reverse=True)
    return ergebnis
