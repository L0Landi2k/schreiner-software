"""Anbindung an zentrale Suche und Projektakte."""
from django.urls import reverse

from apps.core.rechte import hat_recht

from .models import KATEGORIE_INFO, VERTRAULICHE_KATEGORIEN, EingangsMail, Kategorie, Lieferschein, LieferscheinZuordnung


def mail_suchtreffer(mail):
    if mail.kategorie == Kategorie.WERBUNG:
        return None  # Werbung hält den Suchindex nicht sauber
    return {
        "titel": mail.betreff or "(ohne Betreff)",
        "untertitel": f"{mail.absender_anzeige} · {mail.empfangen:%d.%m.%Y} · {mail.get_kategorie_display()}",
        "url": reverse("posteingang:mail", args=[mail.pk]),
        "text": f"{mail.absender} {mail.absender_name} {(mail.text or '')[:3000]}",
        "kunde_id": mail.kunde_id,
        "projekt_id": mail.projekt_id,
        "datum": mail.empfangen.date(),
    }


def lieferschein_suchtreffer(ls):
    positionen = list(ls.positionen.all()[:80])
    projekte = sorted({z.projekt_id for p in positionen for z in p.zuordnungen.all()})
    text = " ".join(f"{p.artikelnummer} {p.bezeichnung} {p.dekor} {p.kommission}" for p in positionen)
    return {
        "titel": f"Lieferschein {ls.nummer or 'ohne Nr.'} · {ls.lieferant_anzeige or 'Lieferant unbekannt'}",
        "untertitel": " · ".join(t for t in [f"{ls.datum:%d.%m.%Y}" if ls.datum else "", ls.kommission, ls.get_status_display()] if t),
        "url": reverse("posteingang:lieferschein", args=[ls.pk]),
        "text": f"{ls.nummer} {ls.lieferant_anzeige} {ls.kommission} {ls.bestellnummer} {text}",
        "projekt_id": projekte[0] if len(projekte) == 1 else None,
        "datum": ls.datum or ls.angelegt.date(),
    }


def akte_eintraege(projekt, user):
    """Zugeordnete Mails und Lieferscheine eines Projekts für die Zeitleiste der Projektakte."""
    if not hat_recht(user, "posteingang.sehen"):
        return []
    eintraege = []
    mails = EingangsMail.objects.filter(projekt=projekt).exclude(kategorie=Kategorie.WERBUNG).prefetch_related("anhaenge")
    if not hat_recht(user, "preise.einkauf"):
        mails = mails.exclude(kategorie__in=VERTRAULICHE_KATEGORIEN)
    for m in mails[:200]:
        _text, icon, farbe = KATEGORIE_INFO.get(m.kategorie, ("", "mail", ""))
        richtung = "An" if m.richtung == EingangsMail.Richtung.AUSGANG else "Von"
        anhaenge = len(m.anhaenge.all())
        eintraege.append({
            "zeit": m.empfangen,
            "typ": "mail",
            "icon": "mail" if m.kategorie in (Kategorie.KUNDE_LAUFEND, Kategorie.KUNDENANFRAGE) else icon,
            "farbe": farbe or "info",
            "titel": m.betreff or "(ohne Betreff)",
            "text": f"{richtung} {m.absender_anzeige}" + (f" · {anhaenge} Anhang" + ("e" if anhaenge != 1 else "") if anhaenge else ""),
            "url": reverse("posteingang:mail", args=[m.pk]),
            "badge": ("plain", m.get_kategorie_display()),
        })
    ids = LieferscheinZuordnung.objects.filter(projekt=projekt).values_list("position__lieferschein_id", flat=True)
    for ls in Lieferschein.objects.filter(pk__in=set(ids)).select_related("dokument", "lieferant").prefetch_related("positionen__zuordnungen"):
        eigene = [z for p in ls.positionen.all() for z in p.zuordnungen.all() if z.projekt_id == projekt.pk]
        bestaetigt = all(z.status == LieferscheinZuordnung.Status.BESTAETIGT for z in eigene)
        if not bestaetigt and not hat_recht(user, "posteingang.bearbeiten") and not hat_recht(user, "bestellung.bearbeiten"):
            continue
        eintraege.append({
            "zeit": ls.datum or ls.angelegt,
            "typ": "lieferschein",
            "icon": "truck",
            "farbe": "ok" if bestaetigt else "warn",
            "titel": f"Lieferschein {ls.nummer or ''} · {ls.lieferant_anzeige}".strip(),
            "text": f"{len(eigene)} Position{'en' if len(eigene) != 1 else ''} für dieses Projekt" + ("" if bestaetigt else " · Zuordnung noch nicht bestätigt"),
            "url": reverse("posteingang:lieferschein", args=[ls.pk]),
            "badge": ("ok", "Geliefert") if bestaetigt else ("warn", "Zu prüfen"),
            "datei": ls.dokument,
        })
    return eintraege
