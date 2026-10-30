from django.apps import AppConfig


def _stunden_text(wert):
    text = f"{wert:.2f}".replace(".", ",")
    return text.rstrip("0").rstrip(",") if "," in text else text


def akte_zeiten(projekt, user):
    """Gebuchte Stunden je Tag – alle nur mit ``stunden.alle``, sonst nur die eigenen."""
    from django.urls import reverse

    from apps.core.rechte import hat_recht

    from .models import Zeiteintrag

    if hat_recht(user, "stunden.alle"):
        qs = Zeiteintrag.objects.filter(projekt=projekt)
        url = reverse("zeiterfassung:projekt", args=[projekt.pk])
        eigene = False
    elif hat_recht(user, "stunden.eigene"):
        qs = Zeiteintrag.objects.filter(projekt=projekt, mitarbeiter=user)
        url = None
        eigene = True
    else:
        return []
    tage = {}
    for e in qs.filter(laeuft=False).select_related("mitarbeiter").order_by("datum"):
        tag = tage.setdefault(e.datum, {"summe": 0, "personen": {}, "bereiche": set()})
        tag["summe"] += e.stunden
        tag["personen"][e.mitarbeiter.anzeigename] = tag["personen"].get(e.mitarbeiter.anzeigename, 0) + e.stunden
        tag["bereiche"].add(e.get_bereich_display())
    eintraege = []
    for datum, d in tage.items():
        if eigene:
            text = ", ".join(sorted(d["bereiche"]))
        else:
            text = " · ".join(f"{name} {_stunden_text(h)} h" for name, h in d["personen"].items())
        eintraege.append({
            "zeit": datum,
            "typ": "zeit",
            "icon": "clock",
            "farbe": "accent",
            "titel": f"{_stunden_text(d['summe'])} h gebucht" + (" (eigene)" if eigene else ""),
            "text": text,
            "url": url or reverse("zeiterfassung:start") + f"?woche={datum.isoformat()}",
        })
    return eintraege


def akte_material(projekt, user):
    from django.urls import reverse

    from apps.core.rechte import hat_recht

    from .models import Materialbeleg

    if not hat_recht(user, "projekte.sehen"):
        return []
    mit_preis = hat_recht(user, "stunden.abrechnen")
    eintraege = []
    for m in Materialbeleg.objects.filter(projekt=projekt).select_related("foto", "mitarbeiter"):
        teile = [t for t in [m.haendler, str(m.mitarbeiter) if m.mitarbeiter else ""] if t]
        if mit_preis and m.betrag_netto:
            teile.append(f"{m.betrag_netto:.2f} € netto".replace(".", ","))
        eintrag = {
            "zeit": m.angelegt or m.datum,
            "typ": "datei",
            "icon": "receipt",
            "farbe": "oak",
            "titel": f"Materialbeleg: {m.beschreibung}",
            "text": " · ".join(teile),
            "datei": m.foto,
        }
        if mit_preis:
            eintrag["url"] = reverse("zeiterfassung:material_bearbeiten", args=[m.pk]) if not m.abgerechnet_in_id else reverse("zeiterfassung:projekt", args=[projekt.pk])
            if m.abgerechnet_in_id:
                eintrag["badge"] = ("ok", "abgerechnet")
            elif not m.betrag_netto:
                eintrag["badge"] = ("warn", "Betrag fehlt")
        eintraege.append(eintrag)
    return eintraege


class ZeiterfassungConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.zeiterfassung"
    verbose_name = "Zeiterfassung und Wartung"

    def ready(self):
        from apps.projekte import akte

        akte.registrieren(akte_zeiten)
        akte.registrieren(akte_material)
