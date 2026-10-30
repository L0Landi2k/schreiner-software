from django.apps import AppConfig


def _suchtreffer(beleg):
    from apps.belege.templatetags.beleg_ui import geld

    positionen = " ".join(f"{p.bezeichnung} {p.langtext}" for p in beleg.positionen.all())
    kunde, projekt = beleg.kunde, beleg.projekt
    return {
        "titel": beleg.anzeige_titel,
        "untertitel": f"{kunde.anzeigename} · {projekt.titel} · {geld(beleg.brutto)}".replace("&nbsp;", " "),
        "url": beleg.get_absolute_url(),
        "text": " ".join(t for t in [
            beleg.nummer, kunde.anzeigename, kunde.firma, kunde.nachname, kunde.kundennummer, projekt.nummer,
            projekt.titel, beleg.betreff, beleg.get_status_display(), positionen,
        ] if t),
        "kunde_id": beleg.kunde_id,
        "projekt_id": beleg.projekt_id,
        "datum": beleg.datum,
    }


def _akte(projekt, user):
    from apps.core.rechte import hat_recht
    from apps.core.templatetags.ui import status_klasse

    from .models import Beleg

    if not hat_recht(user, "belege.sehen"):
        return []
    eintraege = []
    for b in projekt.belege.select_related("pdf").all():
        betrag = b.brutto if b.ist_rechnung else b.netto
        zusatz = "brutto" if b.ist_rechnung else "netto"
        farbe = {"angebot": "oak", "auftragsbestaetigung": "accent"}.get(b.typ, "info")
        if b.status == Beleg.Status.STORNIERT or b.typ == Beleg.Typ.STORNO:
            farbe = "bad"
        badge = (status_klasse(b.status), b.get_status_display())
        if b.ist_ueberfaellig:
            badge = ("bad", "Überfällig")
        from apps.belege.templatetags.beleg_ui import geld

        eintraege.append({
            "zeit": b.festgeschrieben or b.angelegt,
            "typ": "beleg",
            "icon": "receipt" if b.ist_rechnung else "file-text",
            "farbe": farbe,
            "titel": b.anzeige_titel,
            "text": f"{geld(b.netto if not b.ist_rechnung else betrag)} {zusatz}".replace("&nbsp;", " ") + (f" · {b.betreff}" if b.betreff else ""),
            "url": b.get_absolute_url(),
            "badge": badge,
            "datei": b.pdf,
        })
    return eintraege


class BelegeConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.belege"
    verbose_name = "Belege"

    def ready(self):
        from apps.core import suche
        from apps.projekte import akte

        from .models import Beleg

        suche.registrieren(Beleg, "beleg", _suchtreffer)
        akte.registrieren(_akte)
