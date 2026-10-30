from django.apps import AppConfig


class PosteingangConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.posteingang"
    verbose_name = "Posteingang"

    def ready(self):
        from apps.core import suche
        from apps.projekte import akte

        from . import registrierung
        from .models import EingangsMail, Lieferschein

        suche.registrieren(EingangsMail, "mail", registrierung.mail_suchtreffer)
        suche.registrieren(Lieferschein, "lieferschein", registrierung.lieferschein_suchtreffer)
        akte.registrieren(registrierung.akte_eintraege)
