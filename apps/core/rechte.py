"""Rollen und Rechte.

Jede Rolle bekommt eine Menge von Rechten. Die Vorgaben stehen hier im Code,
der Admin kann sie in der App (Einstellungen › Rollen & Rechte) pro Rolle ändern.
Geprüft wird ausschließlich über ``hat_recht`` bzw. ``recht_erforderlich``.
"""
from functools import wraps

from django.core.cache import cache
from django.core.exceptions import PermissionDenied


class Rolle:
    ADMIN = "admin"
    INHABER = "inhaber"
    MEISTER = "meister"
    WERKSTATT = "werkstatt"
    MONTEUR = "monteur"

    CHOICES = [
        (ADMIN, "Administrator"),
        (INHABER, "Inhaber"),
        (MEISTER, "Meister"),
        (WERKSTATT, "Werkstatt / Bestellung"),
        (MONTEUR, "Monteur"),
    ]


# (Schlüssel, Bereich, Beschreibung)
RECHTE = [
    ("kunden.sehen", "Kunden", "Kunden und Kontaktdaten ansehen"),
    ("kunden.bearbeiten", "Kunden", "Kunden anlegen, ändern, zusammenführen"),
    ("kunden.auswertung", "Kunden", "Umsätze und Kundenauswertungen sehen"),
    ("projekte.sehen", "Projekte", "Projekte und Projektakte ansehen"),
    ("projekte.bearbeiten", "Projekte", "Projekte anlegen und ändern"),
    ("projekte.alle", "Projekte", "Alle Projekte sehen (sonst nur laufende und eigene)"),
    ("dateien.hochladen", "Projekte", "Fotos, Skizzen, Dokumente ablegen"),
    ("kalkulation.sehen", "Kalkulation", "Kalkulationen und Verkaufspreise sehen"),
    ("kalkulation.bearbeiten", "Kalkulation", "Kalkulationen erstellen und ändern"),
    ("preise.einkauf", "Kalkulation", "Einkaufspreise und Lieferantenvergleich sehen"),
    ("stammdaten.pflegen", "Kalkulation", "Materialien, Lieferanten und Preise pflegen"),
    ("bestellung.sehen", "Bestellung", "Materiallisten und Bestellungen sehen"),
    ("bestellung.bearbeiten", "Bestellung", "Bestellungen auslösen, Lager pflegen"),
    ("belege.sehen", "Belege", "Angebote und Rechnungen sehen"),
    ("belege.bearbeiten", "Belege", "Angebote und Rechnungen schreiben"),
    ("belege.finalisieren", "Belege", "Belege festschreiben, stornieren, exportieren"),
    ("stunden.eigene", "Zeiten", "Eigene Stunden buchen"),
    ("stunden.alle", "Zeiten", "Stunden aller Mitarbeiter sehen und korrigieren"),
    ("stunden.abrechnen", "Zeiten", "Stunden und Wartung abrechnen"),
    ("posteingang.sehen", "Posteingang", "Posteingang und Lieferscheine sehen"),
    ("posteingang.bearbeiten", "Posteingang", "Mails und Belege zuordnen"),
    ("kalender.sehen", "Kalender", "Teamkalender sehen"),
    ("kalender.bearbeiten", "Kalender", "Termine planen"),
    ("ki.nutzen", "KI", "KI-Texte und Belegerkennung verwenden"),
    ("einstellungen.bearbeiten", "Verwaltung", "Zuschläge, Stundensätze, Vorlagen, Firmendaten ändern"),
    ("benutzer.verwalten", "Verwaltung", "Benutzer, Rollen und Rechte verwalten"),
]
RECHTE_SCHLUESSEL = {r[0] for r in RECHTE}

_ALLES = RECHTE_SCHLUESSEL
_BUERO = _ALLES - {"einstellungen.bearbeiten", "benutzer.verwalten"}

STANDARD_RECHTE = {
    Rolle.ADMIN: set(_ALLES),
    Rolle.INHABER: set(_BUERO),
    Rolle.MEISTER: set(_BUERO),
    Rolle.WERKSTATT: {
        "kunden.sehen",
        "projekte.sehen",
        "projekte.alle",
        "dateien.hochladen",
        "bestellung.sehen",
        "bestellung.bearbeiten",
        "stunden.eigene",
        "posteingang.sehen",
        "kalender.sehen",
    },
    Rolle.MONTEUR: {
        "kunden.sehen",
        "projekte.sehen",
        "dateien.hochladen",
        "stunden.eigene",
        "kalender.sehen",
    },
}

CACHE_KEY = "rollenrechte:v1"


def rechte_matrix():
    """Liefert {rolle: set(rechte)} aus DB-Überschreibungen plus Vorgaben."""
    matrix = cache.get(CACHE_KEY)
    if matrix is not None:
        return matrix
    from .models import RolleRecht

    matrix = {rolle: set(rechte) for rolle, rechte in STANDARD_RECHTE.items()}
    for eintrag in RolleRecht.objects.all():
        rechte = matrix.setdefault(eintrag.rolle, set())
        if eintrag.erlaubt:
            rechte.add(eintrag.recht)
        else:
            rechte.discard(eintrag.recht)
    # Der Admin behält immer die Verwaltungsrechte, damit man sich nicht aussperrt.
    matrix[Rolle.ADMIN] |= {"einstellungen.bearbeiten", "benutzer.verwalten"}
    cache.set(CACHE_KEY, matrix, 300)
    return matrix


def matrix_zuruecksetzen():
    cache.delete(CACHE_KEY)


def hat_recht(user, recht):
    if recht not in RECHTE_SCHLUESSEL:
        raise ValueError(f"Unbekanntes Recht: {recht}")
    if not getattr(user, "is_authenticated", False) or not user.is_active:
        return False
    if user.is_superuser:
        return True
    return recht in rechte_matrix().get(user.rolle, set())


def recht_erforderlich(*rechte):
    """View-Decorator: alle genannten Rechte sind nötig."""

    def decorator(view):
        @wraps(view)
        def wrapper(request, *args, **kwargs):
            for recht in rechte:
                if not hat_recht(request.user, recht):
                    raise PermissionDenied(f"Fehlendes Recht: {recht}")
            return view(request, *args, **kwargs)

        return wrapper

    return decorator


def pruefe(user, recht):
    if not hat_recht(user, recht):
        raise PermissionDenied(f"Fehlendes Recht: {recht}")
