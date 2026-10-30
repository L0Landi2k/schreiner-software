"""Akte-Einträge, die die Projekte-App selbst liefert."""
from django.urls import reverse

from apps.core.models import AuditLog
from apps.core.rechte import hat_recht
from apps.core.views import VERTRAULICHE_KATEGORIEN as VERTRAULICH

from .akte import registrieren
from .models import Dokument, Projekt

KATEGORIE_ICON = {
    "foto": ("image", "info"), "skizze": ("pen-tool", "oak"), "aufmass": ("ruler", "oak"), "plan": ("drafting-compass", "oak"),
    "lieferschein": ("truck", ""), "eingangsrechnung": ("receipt", "warn"), "lieferantenangebot": ("file-text", ""), "email": ("mail", "info"),
    "angebot": ("file-text", "accent"), "rechnung": ("receipt", "accent"), "auftragsbestaetigung": ("file-check", "accent"), "materialbeleg": ("receipt", ""),
}


@registrieren
def notizen(projekt, user):
    return [
        {
            "zeit": n.angelegt, "typ": "notiz", "icon": "sticky-note", "farbe": "warn" if n.wichtig else "",
            "titel": f"Notiz von {n.autor.anzeigename if n.autor else 'unbekannt'}" + (" (mobil)" if n.quelle == "mobil" else ""),
            "text": n.text, "badge": ("warn", "Wichtig") if n.wichtig else None,
        }
        for n in projekt.notizen.select_related("autor")[:200]
    ]


@registrieren
def dateien(projekt, user):
    darf_vertraulich = hat_recht(user, "belege.sehen")
    eintraege = []
    # Mails und Belege der Plattform liefern ihre eigenen Akte-Quellen
    qs = projekt.dokumente.exclude(quelle=Dokument.Quelle.SYSTEM).exclude(kategorie=Dokument.Kategorie.EMAIL).select_related("hochgeladen_von")
    for d in qs[:300]:
        if d.kategorie in VERTRAULICH and not darf_vertraulich:
            continue
        icon, farbe = KATEGORIE_ICON.get(d.kategorie, ("paperclip", ""))
        typ = "lieferschein" if d.kategorie == "lieferschein" else "datei"
        wer = d.hochgeladen_von.anzeigename if d.hochgeladen_von else d.get_quelle_display()
        eintraege.append({
            "zeit": d.angelegt, "typ": typ, "icon": icon, "farbe": farbe, "titel": d.titel,
            "text": f"{d.get_kategorie_display()} · {wer}" + (f" · {d.notiz}" if d.notiz else ""),
            "url": reverse("projekte:dokument", args=[d.pk]), "datei": d,
        })
    return eintraege


@registrieren
def statuswechsel(projekt, user):
    eintraege = []
    for log in AuditLog.objects.filter(objekt_typ="projekte.projekt", objekt_id=str(projekt.pk)).select_related("benutzer")[:100]:
        if log.aktion == "angelegt":
            eintraege.append({"zeit": log.zeitpunkt, "typ": "notiz", "icon": "folder-plus", "farbe": "accent", "titel": "Projekt angelegt",
                              "text": f"von {log.benutzer.anzeigename}" if log.benutzer else ""})
        elif log.aktion == "status":
            nach = log.details.get("nach", "")
            try:
                label = Projekt.Status(nach).label
            except ValueError:
                label = nach
            text = f"von {log.benutzer.anzeigename}" if log.benutzer else ""
            if log.details.get("grund"):
                text += f" · Grund: {log.details['grund']}"
            eintraege.append({"zeit": log.zeitpunkt, "typ": "notiz", "icon": "flag", "farbe": "bad" if nach == "verloren" else "ok",
                              "titel": f"Status: {label}", "text": text})
    return eintraege
