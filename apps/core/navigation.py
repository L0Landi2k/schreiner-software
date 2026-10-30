"""Hauptnavigation – jeder Eintrag erscheint nur mit dem passenden Recht."""
from django.urls import NoReverseMatch, reverse

from .rechte import hat_recht

EINTRAEGE = [
    # (Titel, URL-Name, Icon, Recht, Pfad-Präfix)
    ("Übersicht", "core:start", "layout-dashboard", None, "/start"),
    ("Projekte", "projekte:liste", "folder-kanban", "projekte.sehen", "/projekte"),
    ("Kunden", "kunden:liste", "users", "kunden.sehen", "/kunden"),
    ("Kalkulation", "kalkulation:liste", "calculator", "kalkulation.sehen", "/kalkulation"),
    ("Belege", "belege:liste", "file-text", "belege.sehen", "/belege"),
    ("Bestellungen", "kalkulation:bestellungen", "shopping-cart", "bestellung.sehen", "/kalkulation/bestellungen"),
    ("Posteingang", "posteingang:start", "inbox", "posteingang.sehen", "/posteingang"),
    ("Zeiten", "zeiterfassung:start", "clock", "stunden.eigene", "/zeiten"),
    ("Kalender", "kalender:start", "calendar-days", "kalender.sehen", "/kalender"),
]

VERWALTUNG = [
    ("Stammdaten", "kalkulation:stammdaten", "layers", "stammdaten.pflegen", "/kalkulation/stammdaten"),
    ("Einstellungen", "core:einstellungen", "settings", "einstellungen.bearbeiten", "/einstellungen"),
]


def _bauen(eintraege, request):
    ergebnis = []
    pfad = request.path
    for titel, url_name, icon, recht, praefix in eintraege:
        if recht and not hat_recht(request.user, recht):
            continue
        try:
            url = reverse(url_name)
        except NoReverseMatch:
            continue
        ergebnis.append({"titel": titel, "url": url, "icon": icon, "aktiv": pfad.startswith(praefix)})
    # Längster Treffer gewinnt (Bestellungen vor Kalkulation)
    aktive = [e for e in ergebnis if e["aktiv"]]
    if len(aktive) > 1:
        bester = max(aktive, key=lambda e: len(e["url"]))
        for e in aktive:
            e["aktiv"] = e is bester
    return ergebnis


def navigation_fuer(request):
    haupt = _bauen(EINTRAEGE, request)
    verwaltung = _bauen(VERWALTUNG, request)
    if any(e["aktiv"] for e in verwaltung):
        for e in haupt:
            if e["url"].startswith("/kalkulation") and request.path.startswith("/kalkulation/stammdaten"):
                e["aktiv"] = False
    return {"haupt": haupt, "verwaltung": verwaltung}
