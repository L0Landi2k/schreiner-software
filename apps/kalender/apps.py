from django.apps import AppConfig


def akte_termine(projekt, user):
    """Termine des Projekts in der Projektakte (Typ „termin“)."""
    from django.urls import reverse
    from django.utils import timezone

    from apps.core.rechte import hat_recht

    from .models import Termin

    if not (hat_recht(user, "kalender.sehen") or hat_recht(user, "projekte.sehen")):
        return []
    eintraege = []
    jetzt = timezone.now()
    for t in Termin.objects.filter(projekt=projekt).prefetch_related("teilnehmer"):
        namen = ", ".join(u.anzeigename for u in t.teilnehmer.all())
        von = timezone.localtime(t.beginn)
        text = f"{von:%d.%m.%Y} · {t.dauer_text}"
        if namen:
            text += f" · {namen}"
        eintrag = {
            "zeit": t.beginn,
            "typ": "termin",
            "icon": "calendar-days",
            "farbe": "info",
            "titel": f"{t.get_art_display()}: {t.titel}",
            "text": text,
            "url": reverse("kalender:start") + f"?ansicht=woche&datum={von.date().isoformat()}",
        }
        if t.ende >= jetzt:
            eintrag["badge"] = ("info", "geplant")
        eintraege.append(eintrag)
    return eintraege


class KalenderConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.kalender"
    verbose_name = "Teamkalender"

    def ready(self):
        from apps.projekte import akte

        akte.registrieren(akte_termine)
