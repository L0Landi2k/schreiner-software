"""Formatierung für Belege: Geldbeträge mit echtem Minuszeichen, Mengen ohne Nullen."""
from decimal import Decimal, InvalidOperation

from django import template
from django.utils.safestring import mark_safe

register = template.Library()


def _d(wert):
    if wert in (None, ""):
        return None
    try:
        return Decimal(str(wert))
    except (InvalidOperation, ValueError):
        return None


def _de(d, stellen=2):
    text = f"{abs(d):,.{stellen}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return ("−" if d < 0 else "") + text


@register.filter
def geld(wert, ohne_waehrung=False):
    d = _d(wert)
    if d is None:
        return ""
    text = _de(d)
    return mark_safe(text if ohne_waehrung else f"{text}&nbsp;€")


@register.filter
def betrag(wert):
    """Zahl mit zwei Nachkommastellen ohne Währung – für Eingabefelder."""
    d = _d(wert)
    if d is None:
        return ""
    return _de(d).replace("−", "-")


@register.filter
def menge(wert):
    d = _d(wert)
    if d is None:
        return ""
    if d == d.to_integral():
        return _de(d, 0).replace("−", "-")
    text = _de(d, 3).rstrip("0").rstrip(",")
    return text.replace("−", "-")


@register.filter
def prozent_kurz(wert):
    d = _d(wert)
    if d is None:
        return ""
    text = f"{d:.2f}".rstrip("0").rstrip(".").replace(".", ",")
    return f"{text} %"


@register.filter
def zeilen(liste):
    return "\n".join(str(z) for z in (liste or []))


@register.filter
def iban(wert):
    roh = "".join(str(wert or "").split()).upper()
    return " ".join(roh[i:i + 4] for i in range(0, len(roh), 4))


@register.filter
def negativ(wert):
    d = _d(wert)
    return -d if d is not None else None


AKTIONEN = {
    "angelegt": "Angelegt", "folgebeleg": "Aus Vorgänger erstellt", "festgeschrieben": "Festgeschrieben",
    "storniert": "Storniert", "bezahlt": "Als bezahlt markiert", "angenommen": "Angenommen", "abgelehnt": "Abgelehnt",
    "nachgefasst": "Erinnerung geschrieben", "status_zurueck": "Status zurückgesetzt", "neue_version": "Neue Version",
    "geaendert": "Geändert", "datev_export": "DATEV-Export", "geloescht": "Gelöscht",
}


@register.filter
def aktion_text(wert):
    return AKTIONEN.get(wert, str(wert or "").replace("_", " ").capitalize())
