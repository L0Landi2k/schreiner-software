from django.apps import AppConfig


class KundenConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.kunden"

    def ready(self):
        from apps.core import suche

        from .models import Kunde

        def kunde_index(k):
            if k.zusammengefuehrt_in_id:
                return None
            return {
                "titel": k.anzeigename,
                "untertitel": " · ".join(t for t in [k.kundennummer, k.adresse_einzeilig, k.telefon or k.mobil, k.email] if t),
                "url": k.get_absolute_url(),
                "text": " ".join(
                    str(t) for t in [k.firma, k.vorname, k.nachname, k.strasse, k.plz, k.ort, k.telefon, k.mobil, k.email, k.notizen, k.importiert_aus] if t
                ),
                "kunde_id": k.pk,
                "datum": k.angelegt.date() if k.angelegt else None,
            }

        suche.registrieren(Kunde, "kunde", kunde_index)
