"""Kleine Helfer für Templates: Icons, Geldbeträge, Rechte."""
from decimal import Decimal, InvalidOperation

from django import forms, template
from django.utils.html import format_html
from django.utils.safestring import mark_safe

register = template.Library()


@register.simple_tag
def icon(name, klasse="", groesse=18):
    """``{% icon "name" %}``, ``{% icon "name" 14 %}``, ``{% icon "name" "faint" %}`` oder ``{% icon "name" 14 "faint" %}``."""
    if isinstance(klasse, int) or (isinstance(klasse, str) and klasse.isdigit()):
        klasse, groesse = (groesse if isinstance(groesse, str) else ""), int(klasse)
    return format_html(
        '<svg class="icon {}" width="{}" height="{}" aria-hidden="true"><use href="#i-{}"></use></svg>',
        klasse, groesse, groesse, name,
    )


def _dezimal(wert):
    if wert in (None, ""):
        return None
    try:
        return Decimal(str(wert))
    except (InvalidOperation, ValueError):
        return None


def zahl_de(wert, stellen=2):
    d = _dezimal(wert)
    if d is None:
        return ""
    text = f"{d:,.{stellen}f}"
    return text.replace(",", "X").replace(".", ",").replace("X", ".")


@register.filter
def euro(wert, stellen=2):
    text = zahl_de(wert, int(stellen))
    return mark_safe(f"{text}&nbsp;€") if text else "–"


@register.filter
def euro_rund(wert):
    return euro(wert, 0)


@register.filter
def zahl(wert, stellen=2):
    d = _dezimal(wert)
    if d is None:
        return ""
    stellen = int(stellen)
    text = zahl_de(d, stellen)
    if stellen and "," in text:
        text = text.rstrip("0").rstrip(",")
    return text


@register.filter
def prozent(wert):
    t = zahl(wert, 2)
    return f"{t} %" if t else ""


@register.filter
def darf(user, recht):
    from apps.core.rechte import hat_recht

    return hat_recht(user, recht)


@register.filter
def get(mapping, schluessel):
    if mapping is None:
        return None
    try:
        return mapping.get(schluessel)
    except AttributeError:
        return None


@register.filter
def dateigroesse(byte):
    try:
        byte = int(byte)
    except (TypeError, ValueError):
        return ""
    for einheit in ["B", "KB", "MB", "GB"]:
        if byte < 1024:
            return f"{byte:.0f} {einheit}" if einheit == "B" else f"{byte:.1f} {einheit}".replace(".", ",")
        byte /= 1024
    return f"{byte:.1f} TB"


STATUS_FARBEN = {
    "ok": {"auftrag", "fertigung", "montage", "angenommen", "bezahlt", "geliefert", "freigegeben", "vorraetig", "zugeordnet", "erledigt", "sortiert", "aktiv"},
    "info": {"angebot", "offen", "bestellt", "bestaetigt", "teilgeliefert", "abrechnung", "lager", "vorgeschlagen"},
    "oak": {"anfrage", "neu", "entwurf", "pruefen"},
    "bad": {"verloren", "abgelehnt", "storniert", "fehler"},
    "plain": {"abgeschlossen", "archiv", "wartet"},
}


def status_klasse(wert):
    for klasse, werte in STATUS_FARBEN.items():
        if wert in werte:
            return klasse
    return ""


@register.inclusion_tag("partials/status_badge.html")
def status_badge(objekt, feld="status"):
    wert = getattr(objekt, feld)
    text = getattr(objekt, f"get_{feld}_display")()
    return {"klasse": status_klasse(wert), "text": text}


@register.inclusion_tag("partials/feld.html")
def feld(bound_field, breite="", **attrs):
    """Formularfeld im Designsystem: {% feld form.name "span-6" %}"""
    widget = bound_field.field.widget
    for k, v in attrs.items():
        widget.attrs[k.replace("_", "-")] = v
    typ = getattr(widget, "input_type", "")
    mehrfach = isinstance(widget, forms.CheckboxSelectMultiple)
    return {"f": bound_field, "breite": breite, "ist_check": typ == "checkbox" and not mehrfach, "ist_auswahl": mehrfach}


@register.inclusion_tag("partials/formular_felder.html")
def formular_felder(form, breiten=None, nur=None):
    """Sichtbare Felder eines Formulars im 12er-Raster rendern.

    ``nur`` (kommagetrennt) rendert nur diese Felder in dieser Reihenfolge – versteckte Felder
    und Formularfehler werden dann nicht mit ausgegeben (das übernimmt das Template).
    """
    breiten = breiten or {}
    if isinstance(breiten, str):
        breiten = dict(teil.split(":") for teil in breiten.split(",") if ":" in teil)
    felder = []
    if nur:
        namen = [n.strip() for n in nur.split(",") if n.strip() in form.fields]
        sichtbar = [form[n] for n in namen if not form[n].is_hidden]
    else:
        sichtbar = form.visible_fields()
    for bf in sichtbar:
        typ = getattr(bf.field.widget, "input_type", "")
        mehrfach = isinstance(bf.field.widget, forms.CheckboxSelectMultiple)
        felder.append({"f": bf, "breite": breiten.get(bf.name, "span-6" if typ != "textarea" else ""), "ist_check": typ == "checkbox" and not mehrfach, "ist_auswahl": mehrfach})
    return {"form": form, "felder": felder, "teilweise": bool(nur)}


@register.filter(name="json")
def als_json(wert):
    """JSON für Alpine-Attribute (x-data="…"); wird vom Autoescape korrekt maskiert."""
    import json as _json

    return _json.dumps(wert if wert is not None else None, default=str, ensure_ascii=False)
