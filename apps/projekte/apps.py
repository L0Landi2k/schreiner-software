from django.apps import AppConfig


class ProjekteConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.projekte"

    def ready(self):
        from apps.core import suche

        from . import akte_quellen  # noqa: F401  (registriert Notizen, Dateien, Statuswechsel)
        from .models import Dokument, Projekt

        def projekt_index(p):
            return {
                "titel": f"{p.nummer} · {p.titel}",
                "untertitel": " · ".join(t for t in [p.kunde.anzeigename, p.get_status_display(), p.objekt_adresse] if t),
                "url": p.get_absolute_url(),
                "text": " ".join(str(t) for t in [p.beschreibung, p.objekt_bezeichnung, p.objekt_strasse, p.objekt_ort, p.externe_referenz, p.get_art_display()] if t),
                "kunde_id": p.kunde_id,
                "projekt_id": p.pk,
                "datum": p.anfrage_datum,
            }

        def dokument_index(d):
            return {
                "titel": d.titel,
                "untertitel": " · ".join(t for t in [d.get_kategorie_display(), d.projekt.nummer if d.projekt_id else "", d.kunde.anzeigename if d.kunde_id else ""] if t),
                "url": f"/projekte/dokument/{d.pk}/",
                "text": " ".join(t for t in [d.dateiname, d.notiz, (d.text_inhalt or "")[:20000]] if t),
                "kunde_id": d.kunde_id,
                "projekt_id": d.projekt_id,
                "datum": d.datum,
            }

        suche.registrieren(Projekt, "projekt", projekt_index)
        suche.registrieren(Dokument, "dokument", dokument_index)
