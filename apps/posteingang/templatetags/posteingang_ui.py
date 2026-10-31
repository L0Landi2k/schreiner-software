"""Kleine Anzeige-Filter für ausgelesene Belegdaten (JSON-Werte als Text)."""
from django import template

from .. import belege

register = template.Library()

# UN/ECE-Einheitencodes aus E-Rechnungen (Rec. 20) → übliche Schreibweise
EINHEITEN = {
    "H87": "Stk", "C62": "Stk", "XPP": "Stk", "EA": "Stk", "MTK": "m²", "MTR": "m", "LM": "lfm", "MTQ": "m³", "KGM": "kg",
    "LTR": "l", "HUR": "Std", "SET": "Set", "PR": "Paar", "PA": "Pak", "XPK": "Pak", "DAY": "Tag", "TNE": "t",
}


@register.filter
def iso_datum(wert):
    """'2026-10-28' → '28.10.2026'; Unlesbares bleibt, wie es ist."""
    d = belege.datum(wert) if wert else None
    return f"{d:%d.%m.%Y}" if d else (wert or "")


@register.filter
def einheit(wert):
    return EINHEITEN.get((wert or "").upper(), wert or "")


#: Ältere, technische Hinweistexte (vor der fachlichen Formulierung gespeichert)
_TECHNISCHE_HINWEISE = ("API-Schlüssel", "ANTHROPIC_API_KEY", "KI ist in den Einstellungen deaktiviert")


@register.filter
def fachlicher_hinweis(wert):
    """Zeigt gespeicherte Hinweise ohne technische Details (z. B. Namen von Umgebungsvariablen)."""
    text = wert or ""
    if any(t in text for t in _TECHNISCHE_HINWEISE):
        was = "Daten" if "Daten" in text else "Positionen"
        return f"Automatisches Auslesen ist nicht eingerichtet – bitte {was} von Hand erfassen."
    if text.startswith("Auslesen fehlgeschlagen:"):
        return "Automatisches Auslesen ist fehlgeschlagen – bitte von Hand erfassen."
    return text
