"""Teamkalender: Überschneidungen, Wochenplan, Monatsansicht und ICS-Feed."""
from datetime import date, datetime, time, timedelta

from django.db.models import Q
from django.utils import timezone

from apps.core.models import Benutzer

from .models import Termin

ARBEITSTAG_MINUTEN = 8 * 60


def tz():
    return timezone.get_current_timezone()


def lokal(d, t=time(0, 0)):
    return timezone.make_aware(datetime.combine(d, t), tz())


def tagesgrenzen(tag):
    return lokal(tag), lokal(tag + timedelta(days=1))


def ueberschneidungen(beginn, ende, teilnehmer_ids, ausser_pk=None, art=None):
    """Blockierende Termine, die sich mit [beginn, ende) für einen der Teilnehmer überschneiden.

    Nur Arten aus ``Termin.BLOCKIERENDE_ARTEN`` zählen (Lieferung und Intern blockieren niemanden).
    Ist der neue Termin selbst nicht blockierend (``art``), zählt nur Urlaub/Abwesenheit – wer
    abwesend ist, kann auch an einem internen Termin nicht teilnehmen.

    Liefert eine Liste von dicts ``{"benutzer", "termin"}`` (je Teilnehmer und Termin ein Eintrag).
    """
    ids = {int(i) for i in teilnehmer_ids if str(i).strip()}
    if not ids or not beginn or not ende:
        return []
    arten = Termin.BLOCKIERENDE_ARTEN if (not art or art in Termin.BLOCKIERENDE_ARTEN) else (Termin.Art.ABWESEND,)
    qs = (
        Termin.objects.filter(beginn__lt=ende, ende__gt=beginn, teilnehmer__in=ids, art__in=arten)
        .distinct()
        .prefetch_related("teilnehmer")
        .select_related("projekt")
        .order_by("beginn")
    )
    if ausser_pk:
        qs = qs.exclude(pk=ausser_pk)
    ergebnis = []
    for t in qs:
        for u in t.teilnehmer.all():
            if u.pk in ids:
                ergebnis.append({"benutzer": u, "termin": t})
    ergebnis.sort(key=lambda k: (k["benutzer"].anzeigename, k["termin"].beginn))
    return ergebnis


def termine_zeitraum(von, bis, benutzer=None):
    """Termine, die den Zeitraum [von, bis] (Tage) berühren."""
    start, _ = tagesgrenzen(von)
    _, ende = tagesgrenzen(bis)
    qs = Termin.objects.filter(beginn__lt=ende, ende__gt=start).prefetch_related("teilnehmer").select_related("projekt", "projekt__kunde").order_by("beginn")
    if benutzer is not None:
        qs = qs.filter(teilnehmer=benutzer)
    return list(qs)


def _minuten_am_tag(termin, tag):
    start, ende = tagesgrenzen(tag)
    if termin.ganztaegig:
        return ARBEITSTAG_MINUTEN
    von = max(termin.beginn, start)
    bis = min(termin.ende, ende)
    return max(int((bis - von).total_seconds() // 60), 0)


def _beruehrt(termin, tag):
    start, ende = tagesgrenzen(tag)
    return termin.beginn < ende and termin.ende > start


def _block(termin, tag, benutzer=None):
    start, ende = tagesgrenzen(tag)
    b = timezone.localtime(termin.beginn)
    e = timezone.localtime(termin.ende)
    if termin.ganztaegig:
        zeit = "ganztägig"
    elif termin.beginn >= start and termin.ende <= ende:
        zeit = f"{b:%H:%M}–{e:%H:%M}"
    elif termin.beginn < start and termin.ende > ende:
        zeit = "ganzer Tag"
    elif termin.beginn < start:
        zeit = f"bis {e:%H:%M}"
    else:
        zeit = f"ab {b:%H:%M}"
    farbe = benutzer.farbe if benutzer else None
    if not farbe:
        erste = next(iter(termin.teilnehmer.all()), None)
        farbe = erste.farbe if erste else "#8a8f86"
    return {"termin": termin, "zeit": zeit, "farbe": farbe, "fortsetzung": termin.beginn < start, "weiter": termin.ende > ende}


def _hat_konflikt(liste):
    zeitlich = sorted(liste, key=lambda t: t.beginn)
    for i, a in enumerate(zeitlich):
        for b in zeitlich[i + 1:]:
            if b.beginn < a.ende and a.beginn < b.ende:
                return True
    return False


def wochenplan(montag, tage=7, nur_monteure=False):
    """Ressourcenplan: Zeilen = Mitarbeiter, Spalten = Tage."""
    tage_liste = [montag + timedelta(days=i) for i in range(tage)]
    termine = termine_zeitraum(tage_liste[0], tage_liste[-1])
    benutzer = Benutzer.objects.filter(is_active=True).order_by("-ist_monteur", "first_name", "last_name", "username")
    if nur_monteure:
        benutzer = benutzer.filter(ist_monteur=True)
    zeilen = []
    for u in benutzer:
        eigene = [t for t in termine if any(x.pk == u.pk for x in t.teilnehmer.all())]
        zellen = []
        for tag in tage_liste:
            am_tag = [t for t in eigene if _beruehrt(t, tag)]
            minuten = min(sum(_minuten_am_tag(t, tag) for t in am_tag if t.blockiert), 24 * 60)
            abwesend = any(t.art == Termin.Art.ABWESEND for t in am_tag)
            zellen.append({
                "tag": tag,
                "bloecke": [_block(t, tag, u) for t in am_tag],
                "minuten": minuten,
                "auslastung": min(int(minuten / ARBEITSTAG_MINUTEN * 100), 100),
                "ausgebucht": abwesend or minuten >= ARBEITSTAG_MINUTEN,
                "abwesend": abwesend,
                "konflikt": _hat_konflikt([t for t in am_tag if t.blockiert and (not t.ganztaegig or t.art == Termin.Art.ABWESEND)]) if len(am_tag) > 1 else False,
            })
        zeilen.append({"benutzer": u, "zellen": zellen, "anzahl": len(eigene)})
    ohne = [t for t in termine if not t.teilnehmer.all()]
    ohne_zeile = None
    if ohne:
        ohne_zeile = {"zellen": [{"tag": tag, "bloecke": [_block(t, tag) for t in ohne if _beruehrt(t, tag)]} for tag in tage_liste]}
    return {"tage": tage_liste, "zeilen": zeilen, "ohne": ohne_zeile, "anzahl": len(termine)}


def monatsansicht(jahr, monat):
    erster = date(jahr, monat, 1)
    start = erster - timedelta(days=erster.weekday())
    naechster = (erster + timedelta(days=32)).replace(day=1)
    letzter = naechster - timedelta(days=1)
    ende = letzter + timedelta(days=6 - letzter.weekday())
    termine = termine_zeitraum(start, ende)
    heute = timezone.localdate()
    wochen = []
    tag = start
    while tag <= ende:
        woche = []
        for _ in range(7):
            am_tag = [_block(t, tag) for t in termine if _beruehrt(t, tag)]
            woche.append({"tag": tag, "bloecke": am_tag, "im_monat": tag.month == monat, "heute": tag == heute})
            tag += timedelta(days=1)
        wochen.append(woche)
    return {"wochen": wochen, "erster": erster, "vorher": (erster - timedelta(days=1)).replace(day=1), "nachher": naechster}


def agenda(von, tage=21, benutzer=None):
    termine = termine_zeitraum(von, von + timedelta(days=tage - 1), benutzer=benutzer)
    gruppen = []
    for i in range(tage):
        tag = von + timedelta(days=i)
        am_tag = [_block(t, tag) for t in termine if _beruehrt(t, tag)]
        if am_tag:
            gruppen.append({"tag": tag, "bloecke": am_tag})
    return gruppen


# ---------------------------------------------------------------------------
# ICS
# ---------------------------------------------------------------------------


def _ics_text(wert):
    wert = str(wert or "")
    return wert.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n")


def _falten(zeile):
    """RFC 5545: Zeilen nach 75 Oktetten umbrechen (Fortsetzung mit Leerzeichen)."""
    daten = zeile.encode("utf-8")
    if len(daten) <= 75:
        return zeile
    teile = []
    aktuell = b""
    for zeichen in zeile:
        z = zeichen.encode("utf-8")
        grenze = 75 if not teile else 74
        if len(aktuell) + len(z) > grenze:
            teile.append(aktuell.decode("utf-8"))
            aktuell = b""
        aktuell += z
    teile.append(aktuell.decode("utf-8"))
    return "\r\n ".join(teile)


def ics_feed(benutzer, termine, host="schreiner-plattform", basis_url=""):
    from datetime import timezone as dt_timezone

    def utc(dt):
        return dt.astimezone(dt_timezone.utc).strftime("%Y%m%dT%H%M%SZ")

    jetzt = utc(timezone.now())
    zeilen = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Schreiner-Plattform//Teamkalender//DE",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{_ics_text('Schreinerei – ' + benutzer.anzeigename)}",
        "X-WR-TIMEZONE:Europe/Berlin",
        "REFRESH-INTERVAL;VALUE=DURATION:PT30M",
        "X-PUBLISHED-TTL:PT30M",
    ]
    for t in termine:
        zeilen.append("BEGIN:VEVENT")
        zeilen.append(f"UID:termin-{t.pk}@{host}")
        zeilen.append(f"DTSTAMP:{jetzt}")
        if t.ganztaegig:
            von = timezone.localtime(t.beginn).date()
            bis = timezone.localtime(t.ende).date() + timedelta(days=1)
            zeilen.append(f"DTSTART;VALUE=DATE:{von:%Y%m%d}")
            zeilen.append(f"DTEND;VALUE=DATE:{bis:%Y%m%d}")
        else:
            zeilen.append(f"DTSTART:{utc(t.beginn)}")
            zeilen.append(f"DTEND:{utc(t.ende)}")
        titel = t.titel
        if t.projekt_id:
            titel = f"{t.titel} ({t.projekt.nummer})"
        zeilen.append(f"SUMMARY:{_ics_text(titel)}")
        if t.ort:
            zeilen.append(f"LOCATION:{_ics_text(t.ort)}")
        beschreibung = [t.get_art_display()]
        namen = ", ".join(u.anzeigename for u in t.teilnehmer.all())
        if namen:
            beschreibung.append(f"Teilnehmer: {namen}")
        if t.projekt_id:
            beschreibung.append(f"Projekt: {t.projekt.nummer} {t.projekt.titel}")
        if t.notiz:
            beschreibung.append(t.notiz)
        zeilen.append(f"DESCRIPTION:{_ics_text(chr(10).join(beschreibung))}")
        zeilen.append(f"CATEGORIES:{_ics_text(t.get_art_display())}")
        if t.blockiert:
            zeilen.append("TRANSP:OPAQUE")
        else:
            zeilen.append("TRANSP:TRANSPARENT")
        if basis_url and t.projekt_id:
            zeilen.append(f"URL:{basis_url}{t.projekt.get_absolute_url()}")
        if t.angelegt:
            zeilen.append(f"CREATED:{utc(t.angelegt)}")
        zeilen.append("END:VEVENT")
    zeilen.append("END:VCALENDAR")
    return "\r\n".join(_falten(z) for z in zeilen) + "\r\n"


def feed_termine(benutzer, umfang="meine"):
    heute = timezone.localdate()
    von, _ = tagesgrenzen(heute - timedelta(days=60))
    _, bis = tagesgrenzen(heute + timedelta(days=400))
    qs = Termin.objects.filter(ende__gt=von, beginn__lt=bis).select_related("projekt").prefetch_related("teilnehmer").order_by("beginn")
    if umfang != "alle":
        qs = qs.filter(Q(teilnehmer=benutzer) | Q(erstellt_von=benutzer, teilnehmer__isnull=True)).distinct()
    return list(qs)
