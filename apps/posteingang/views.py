"""Oberfläche des Posteingangs: Mails, Lieferscheine, Altakten-Import, Einstellungen."""
import json
import mimetypes
from datetime import timedelta
from decimal import Decimal, InvalidOperation
from functools import wraps

from django import forms
from django.contrib import messages
from django.core.exceptions import PermissionDenied
from django.core.paginator import Paginator
from django.db.models import Count, Prefetch, Q, Sum
from django.http import FileResponse, Http404, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.clickjacking import xframe_options_sameorigin
from django.views.decorators.http import require_POST

from apps.core.rechte import hat_recht, pruefe, recht_erforderlich

from . import abgleich, altakten, graph, services
from .models import (
    KATEGORIE_INFO,
    STANDARD_ORDNER,
    VERTRAULICHE_KATEGORIEN,
    AltaktenImport,
    AltaktenSeite,
    Einstellungen,
    EingangsMail,
    Kategorie,
    Lieferschein,
    LieferscheinPosition,
    LieferscheinZuordnung,
    Postfach,
    Sortierregel,
)

D = Decimal


# ---------------------------------------------------------------------------
# Hilfen
# ---------------------------------------------------------------------------


def _darf_lieferscheine(user):
    """Wareneingang buchen: Büro (Posteingang) oder Werkstatt (Bestellungen/Lager)."""
    return hat_recht(user, "posteingang.bearbeiten") or hat_recht(user, "bestellung.bearbeiten")


def _lieferschein_recht(view):
    """View-Decorator für das Bearbeiten von Lieferscheinen (Rechte wie ``_darf_lieferscheine``)."""

    @wraps(view)
    def wrapper(request, *args, **kwargs):
        if not _darf_lieferscheine(request.user):
            raise PermissionDenied("Fehlendes Recht: posteingang.bearbeiten oder bestellung.bearbeiten")
        return view(request, *args, **kwargs)

    return wrapper


def _pk(wert):
    """Ganzzahlige ID aus einem Formularwert oder ``None`` (statt 500 bei Unsinn)."""
    wert = (wert or "").strip()
    return int(wert) if wert.isdigit() else None


def _mails_fuer(user):
    qs = EingangsMail.objects.all()
    if not hat_recht(user, "preise.einkauf"):
        qs = qs.exclude(kategorie__in=VERTRAULICHE_KATEGORIEN)
    return qs


def _mail_holen(request, pk):
    mail = get_object_or_404(EingangsMail.objects.select_related("postfach", "projekt__kunde", "kunde", "lieferant", "bestellung"), pk=pk)
    if mail.kategorie in VERTRAULICHE_KATEGORIEN and not hat_recht(request.user, "preise.einkauf"):
        raise PermissionDenied("Fehlendes Recht: preise.einkauf")
    return mail


# Weiche Trennstellen für lange Kategorienamen in schmalen Spalten
UMBRUCH = {
    Kategorie.KUNDENANFRAGE: "Kunden\u00adanfragen",
    Kategorie.AUFTRAGSBESTAETIGUNG: "Auftrags\u00adbestätigungen",
    Kategorie.LIEFERANTENANGEBOT: "Lieferanten\u00adangebote",
    Kategorie.EINGANGSRECHNUNG: "Eingangs\u00adrechnungen",
}


def _kategorien_fuer(user):
    erlaubt = []
    for k in Kategorie:
        if k in VERTRAULICHE_KATEGORIEN and not hat_recht(user, "preise.einkauf"):
            continue
        text, icon, farbe = KATEGORIE_INFO[k]
        erlaubt.append({"wert": k.value, "titel": k.label, "umbruch": UMBRUCH.get(k, k.label), "icon": icon, "farbe": farbe, "beschreibung": text})
    return erlaubt


def _nav_zaehler():
    return {
        "mails": EingangsMail.objects.filter(status__in=[EingangsMail.Status.PRUEFEN, EingangsMail.Status.NEU], richtung="eingang").count(),
        "lieferscheine": Lieferschein.objects.filter(status__in=[Lieferschein.Status.PRUEFEN, Lieferschein.Status.VORGESCHLAGEN, Lieferschein.Status.WARTET]).count(),
        "altakten": AltaktenSeite.objects.filter(status__in=[AltaktenSeite.Status.PRUEFEN, AltaktenSeite.Status.WARTET]).count(),
    }


def _ctx(request, bereich, **extra):
    ctx = {"bereich": bereich, "zaehler": _nav_zaehler(), "darf_bearbeiten": hat_recht(request.user, "posteingang.bearbeiten"), "darf_lieferscheine": _darf_lieferscheine(request.user)}
    ctx.update(extra)
    return ctx


def _hx(request):
    return bool(request.headers.get("HX-Request"))


def _upload_antwort(request, ziel):
    """Uploads per XHR (mit Fortschritt) bekommen JSON, damit die Meldung erst auf der Zielseite erscheint."""
    url = ziel if ziel.startswith("/") else reverse(ziel)
    if request.headers.get("X-Requested-With") == "XMLHttpRequest":
        return JsonResponse({"weiter": url})
    return redirect(url)


def _zurueck(request, standard):
    ziel = request.POST.get("weiter") or request.GET.get("weiter")
    if ziel and ziel.startswith("/") and not ziel.startswith("//"):
        return redirect(ziel)
    return redirect(standard)


def _vorauswahl(treffer, auswahl=""):
    """Welcher Kunde ist im Dubletten-Panel vorausgewählt? Sichere Dublette → dieser, sonst „neu“."""
    ids = {str(t["kunde"].pk) for t in treffer}
    if auswahl and (auswahl == "neu" or auswahl in ids):
        return auswahl
    if any(t["punkte"] >= 70 for t in treffer):
        return str(treffer[0]["kunde"].pk)
    return "neu"


def _dezimal(wert, standard=None):
    try:
        text = str(wert or "").strip().replace(".", "").replace(",", ".") if "," in str(wert or "") else str(wert or "").strip()
        return D(text) if text else standard
    except InvalidOperation:
        return standard


# ---------------------------------------------------------------------------
# Mails
# ---------------------------------------------------------------------------


@recht_erforderlich("posteingang.sehen")
def start(request):
    user = request.user
    alle = _mails_fuer(user).filter(richtung=EingangsMail.Richtung.EINGANG)
    kategorie = request.GET.get("k", "")
    erlaubte = {k["wert"] for k in _kategorien_fuer(user)}
    if kategorie and kategorie not in erlaubte:
        kategorie = ""
    begriff = request.GET.get("q", "").strip()
    seit = timezone.now() - timedelta(days=30)

    zu_erledigen = list(
        alle.filter(status__in=[EingangsMail.Status.PRUEFEN, EingangsMail.Status.NEU]).select_related("projekt", "kunde", "lieferant").order_by("status", "-empfangen")[:30]
    )
    ueberfaellig = list(services.ueberfaellige_anfragen()[:10]) if hat_recht(user, "preise.einkauf") else []

    zaehler_qs = _mails_fuer(user).filter(empfangen__gte=seit).values("kategorie").annotate(n=Count("pk"))
    zaehler = {z["kategorie"]: z["n"] for z in zaehler_qs}
    offen_qs = alle.filter(status__in=[EingangsMail.Status.PRUEFEN, EingangsMail.Status.NEU]).values("kategorie").annotate(n=Count("pk"))
    offen = {z["kategorie"]: z["n"] for z in offen_qs}
    kategorien = [dict(k, anzahl=zaehler.get(k["wert"], 0), offen=offen.get(k["wert"], 0)) for k in _kategorien_fuer(user) if k["wert"] != Kategorie.PRUEFEN]

    liste = _mails_fuer(user).select_related("projekt", "kunde", "lieferant").prefetch_related("anhaenge")
    if kategorie:
        liste = liste.filter(kategorie=kategorie)
    else:
        liste = liste.exclude(kategorie=Kategorie.WERBUNG).filter(richtung=EingangsMail.Richtung.EINGANG)
    if begriff:
        liste = liste.filter(Q(betreff__icontains=begriff) | Q(absender__icontains=begriff) | Q(absender_name__icontains=begriff) | Q(text__icontains=begriff))
    seite = Paginator(liste.order_by("-empfangen"), 40).get_page(request.GET.get("seite"))

    letzter = Postfach.objects.filter(aktiv=True).order_by("-letzter_abruf").first()
    ctx = _ctx(
        request, "mails", zu_erledigen=zu_erledigen, ueberfaellig=ueberfaellig, kategorien=kategorien, kategorie=kategorie,
        kategorie_titel=dict(Kategorie.choices).get(kategorie, "Alle Mails"), seite=seite, begriff=begriff,
        verbunden=graph.konfiguriert(), postfaecher=Postfach.objects.filter(aktiv=True).count(), letzter=letzter,
        gesamt_30=sum(zaehler.values()), werbung_30=zaehler.get(Kategorie.WERBUNG, 0), heute=timezone.localdate(),
        kategorie_liste=_kategorien_fuer(user),
    )
    if _hx(request) and request.GET.get("teil") == "liste":
        return render(request, "posteingang/_mail_liste.html", ctx)
    return render(request, "posteingang/start.html", ctx)


@recht_erforderlich("posteingang.sehen")
def mail(request, pk):
    m = _mail_holen(request, pk)
    anhaenge = list(m.anhaenge.all())
    anfrage = None
    dubletten = []
    if m.kategorie in (Kategorie.KUNDENANFRAGE, Kategorie.WARTUNG, Kategorie.PRUEFEN, Kategorie.KUNDE_LAUFEND) and not m.projekt_id:
        anfrage = dict(m.daten.get("anfrage") or {})
        if not anfrage and m.kategorie != Kategorie.KUNDE_LAUFEND:
            services._anfrage_vorbereiten(m)
            anfrage = dict(m.daten.get("anfrage") or {})
        if anfrage:
            dubletten = altakten.dubletten_suchen(anfrage)
    from apps.projekte.models import Projekt

    ctx = _ctx(
        request, "mails", m=m, anhaenge=anhaenge, kategorien=_kategorien_fuer(request.user), anfrage=anfrage, dubletten=dubletten,
        lieferscheine=list(m.lieferscheine.select_related("lieferant").prefetch_related("positionen")),
        projekt_arten=Projekt.Art.choices, kunde_projekte=list(m.kunde.projekte.filter(status__in=Projekt.OFFENE_STATUS)[:6]) if m.kunde_id and not m.projekt_id else [],
        domain_lernbar=bool(m.domain and m.domain not in services.FREEMAIL),
        vorschlag_titel=dict(Kategorie.choices).get(m.vorschlag, ""),
        anfrage_kontakt_felder=[("Vorname", "vorname", "span-5"), ("Nachname", "nachname", "span-5"), ("Firma", "firma", "span-6"), ("E-Mail", "email", "span-6"), ("Straße und Hausnummer", "strasse", "span-6"), ("PLZ", "plz", "span-2"), ("Ort", "ort", "span-4"), ("Telefon", "telefon", "span-6")],
        sicher=any(d["punkte"] >= 70 for d in dubletten), vorauswahl=_vorauswahl(dubletten),
    )
    return render(request, "posteingang/mail.html", ctx)


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def mail_kategorie(request, pk):
    m = _mail_holen(request, pk)
    kategorie = request.POST.get("kategorie", "")
    if kategorie not in Kategorie.values:
        messages.error(request, "Unbekannte Kategorie.")
        return redirect(m)
    if kategorie in VERTRAULICHE_KATEGORIEN:
        pruefe(request.user, "preise.einkauf")
    ergebnis = services.kategorie_setzen(m, kategorie, request.user, lernen=request.POST.get("lernen", ""))
    text = f"Als „{dict(Kategorie.choices)[kategorie]}“ eingeordnet."
    if ergebnis["regel"]:
        text += f" Gemerkt: {ergebnis['regel'].bedingung_text}."
    if ergebnis["weitere"]:
        text += f" {ergebnis['weitere']} weitere Mail{'s' if ergebnis['weitere'] != 1 else ''} gleich mit."
    if _hx(request):
        antwort = HttpResponse("")
        antwort["HX-Trigger"] = json.dumps({"toast": text + (f" {ergebnis['meldung']}" if ergebnis["meldung"] else "")})
        return antwort
    if ergebnis["meldung"]:
        messages.info(request, ergebnis["meldung"])
    messages.success(request, text)
    return _zurueck(request, m)


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def mail_zuordnen(request, pk):
    from apps.kunden.models import Kunde
    from apps.projekte.models import Projekt

    from apps.projekte.zugriff import projekt_oder_404

    m = _mail_holen(request, pk)
    projekt_pk, kunde_pk = _pk(request.POST.get("projekt")), _pk(request.POST.get("kunde"))
    if projekt_pk:
        projekt = projekt_oder_404(request.user, projekt_pk, Projekt.objects.select_related("kunde"))
        services.zuordnen(m, projekt=projekt, benutzer=request.user)
        messages.success(request, f"Beim Projekt {projekt.nummer} abgelegt.")
    elif kunde_pk:
        kunde = get_object_or_404(Kunde, pk=kunde_pk)
        services.zuordnen(m, kunde=kunde, benutzer=request.user)
        messages.success(request, f"Dem Kunden {kunde} zugeordnet.")
    else:
        messages.error(request, "Bitte ein Projekt oder einen Kunden auswählen.")
    return _zurueck(request, m)


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def mail_vorschlag(request, pk):
    """KI-Vorschlag bestätigen („Übernehmen“) oder verwerfen."""
    m = _mail_holen(request, pk)
    art = request.POST.get("art", "")
    if art == "ab":
        pruefe(request.user, "bestellung.bearbeiten")
    try:
        meldung = services.vorschlag_uebernehmen(m, art, benutzer=request.user, verwerfen=request.POST.get("aktion") == "verwerfen")
    except services.VorschlagFehler as fehler:
        messages.error(request, str(fehler))
    else:
        messages.success(request, meldung)
    return redirect(m)


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def mail_loesen(request, pk):
    m = _mail_holen(request, pk)
    services.zuordnung_loesen(m, request.user)
    messages.success(request, "Zuordnung gelöst.")
    return redirect(m)


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def mail_erledigt(request, pk):
    m = _mail_holen(request, pk)
    erledigt = request.POST.get("wieder") != "1"
    services.erledigen(m, request.user, erledigt=erledigt)
    if _hx(request):
        antwort = HttpResponse("")
        antwort["HX-Trigger"] = json.dumps({"toast": "Als erledigt markiert."})
        return antwort
    messages.success(request, "Als erledigt markiert." if erledigt else "Wieder geöffnet.")
    return _zurueck(request, m)


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def mail_neu_einordnen(request, pk):
    m = _mail_holen(request, pk)
    services.neu_einordnen(m)
    messages.success(request, f"Neu eingeordnet: {m.get_kategorie_display()} ({m.konfidenz_prozent} %).")
    return redirect(m)


@require_POST
@recht_erforderlich("posteingang.bearbeiten", "kunden.sehen", "projekte.bearbeiten")
def mail_anfrage(request, pk):
    from apps.kunden.models import Kunde

    m = _mail_holen(request, pk)
    if m.projekt_id:
        messages.error(request, "Diese Mail ist bereits einem Projekt zugeordnet.")
        return redirect(m)
    daten = {f: request.POST.get(f, "").strip() for f in services.KUNDEN_FELDER + ["titel", "art", "beschreibung", "auftragsnummer"]}
    kunde = None
    auswahl = request.POST.get("kunde_auswahl", "neu")
    if auswahl != "neu":
        if not _pk(auswahl):
            raise Http404
        kunde = get_object_or_404(Kunde, pk=_pk(auswahl))
    else:
        pruefe(request.user, "kunden.bearbeiten")
        if any(t["punkte"] >= 70 for t in altakten.dubletten_suchen(daten)) and request.POST.get("dublette_bestaetigt") != "1":
            messages.error(request, "Es gibt einen sehr ähnlichen Kunden. Bitte bestehenden Kunden wählen oder „trotzdem neu anlegen“ bestätigen.")
            m.daten = {**m.daten, "anfrage": daten}
            m.save(update_fields=["daten"])
            return redirect(f"{m.get_absolute_url()}#anfrage")
    try:
        projekt = services.anfrage_anlegen(m, daten, kunde=kunde, benutzer=request.user)
    except ValueError as fehler:
        messages.error(request, str(fehler))
        m.daten = {**m.daten, "anfrage": daten}
        m.save(update_fields=["daten"])
        return redirect(f"{m.get_absolute_url()}#anfrage")
    messages.success(request, f"{'Kunde und ' if kunde is None else ''}Projekt {projekt.nummer} „{projekt.titel}“ angelegt.")
    return redirect(m)


@recht_erforderlich("posteingang.bearbeiten")
def zuordnung_suche(request):
    """HTMX: Projekte und Kunden für die Zuordnung einer Mail oder Lieferschein-Position."""
    from apps.kunden.models import Kunde
    from apps.projekte.models import Projekt

    q = request.GET.get("q", "").strip()
    ziel = request.GET.get("ziel", "")
    projekte, kunden = [], []
    if len(q) >= 2:
        filter_p = Q(nummer__icontains=q) | Q(titel__icontains=q) | Q(kunde__nachname__icontains=q) | Q(kunde__firma__icontains=q) | Q(objekt_ort__icontains=q) | Q(objekt_strasse__icontains=q)
        projekte = list(Projekt.objects.filter(filter_p).select_related("kunde").order_by("-geaendert")[:8])
        if ziel.startswith("mail:"):
            kunden = list(Kunde.objects.filter(Q(nachname__icontains=q) | Q(firma__icontains=q) | Q(vorname__icontains=q) | Q(email__icontains=q) | Q(kundennummer__icontains=q), zusammengefuehrt_in__isnull=True)[:5])
    return render(request, "posteingang/_zuordnung_treffer.html", {"projekte": projekte, "kunden": kunden, "ziel": ziel, "q": q})


@recht_erforderlich("posteingang.sehen", "kunden.sehen")
def dubletten(request):
    """HTMX: Dublettenhinweis für ein Formular (Anfrage oder Altakte)."""
    daten = {f: request.GET.get(f, "") for f in ["vorname", "nachname", "firma", "email", "telefon", "mobil", "strasse", "plz"]}
    treffer = altakten.dubletten_suchen(daten)
    return render(request, "posteingang/_dubletten.html", {"dubletten": treffer, "vorauswahl": _vorauswahl(treffer, request.GET.get("kunde_auswahl", "")), "sicher": any(t["punkte"] >= 70 for t in treffer), "mit_ergaenzen": request.GET.get("modus") == "altakte"})


@xframe_options_sameorigin
@recht_erforderlich("posteingang.sehen")
def datei(request, pk):
    """Vorschau eines Posteingangs-Dokuments (darf im eigenen iframe angezeigt werden)."""
    from apps.core.views import VERTRAULICHE_KATEGORIEN as BELEG_VERTRAULICH
    from apps.projekte.models import Dokument

    dok = get_object_or_404(Dokument, pk=pk)
    verknuepft = (
        dok.eingangsmails.exists()
        or Lieferschein.objects.filter(dokument=dok).exists()
        or AltaktenSeite.objects.filter(dokument=dok).exists()
    )
    if not verknuepft:
        raise Http404
    if dok.kategorie in BELEG_VERTRAULICH and not (hat_recht(request.user, "belege.sehen") or hat_recht(request.user, "preise.einkauf")):
        raise PermissionDenied
    if dok.kategorie == "altakte":
        pruefe(request.user, "kunden.sehen")
    try:
        datei = dok.datei.open("rb")
    except FileNotFoundError as fehler:
        raise Http404 from fehler
    typ = dok.mime_typ or mimetypes.guess_type(dok.dateiname)[0] or "application/octet-stream"
    antwort = FileResponse(datei, content_type=typ)
    art = "attachment" if request.GET.get("download") else "inline"
    antwort["Content-Disposition"] = f'{art}; filename="{(dok.dateiname or "datei").replace(chr(34), "")}"'
    antwort["X-Content-Type-Options"] = "nosniff"
    antwort["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'self'"
    return antwort


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def abrufen_jetzt(request, pk=None):
    if not graph.konfiguriert():
        messages.error(request, "Microsoft 365 ist noch nicht verbunden – siehe Einstellungen.")
        return _zurueck(request, "posteingang:start")
    if pk:
        ergebnisse = [services.abrufen(get_object_or_404(Postfach, pk=pk))]
    else:
        ergebnisse = services.alle_abrufen()
    if not ergebnisse:
        messages.error(request, "Es ist noch kein Postfach eingerichtet.")
    for e in ergebnisse:
        (messages.error if e.fehler else messages.success)(request, e.text)
    return _zurueck(request, "posteingang:start")


# ---------------------------------------------------------------------------
# Lieferscheine
# ---------------------------------------------------------------------------


@recht_erforderlich("posteingang.sehen")
def lieferscheine(request):
    from apps.kalkulation.models import Lieferant

    qs = Lieferschein.objects.select_related("lieferant", "dokument").prefetch_related(
        Prefetch("positionen", queryset=LieferscheinPosition.objects.prefetch_related(Prefetch("zuordnungen", queryset=LieferscheinZuordnung.objects.select_related("projekt__kunde"))))
    )
    status = request.GET.get("status", "")
    if status == "offen":
        qs = qs.filter(status__in=[Lieferschein.Status.PRUEFEN, Lieferschein.Status.VORGESCHLAGEN, Lieferschein.Status.WARTET])
    elif status in Lieferschein.Status.values:
        qs = qs.filter(status=status)
    lieferant = request.GET.get("lieferant", "")
    if lieferant.isdigit():
        qs = qs.filter(lieferant_id=lieferant)
    q = request.GET.get("q", "").strip()
    if q:
        qs = qs.filter(
            Q(nummer__icontains=q) | Q(kommission__icontains=q) | Q(lieferant_text__icontains=q) | Q(bestellnummer__icontains=q)
            | Q(positionen__bezeichnung__icontains=q) | Q(positionen__artikelnummer__icontains=q) | Q(positionen__dekor__icontains=q)
            | Q(positionen__zuordnungen__projekt__nummer__icontains=q)
        ).distinct()
    seite = Paginator(qs.order_by("-monat", "-datum", "-angelegt"), 60).get_page(request.GET.get("seite"))
    monate = []
    for ls in seite:
        ls.projekt_liste = sorted({z.projekt for p in ls.positionen.all() for z in p.zuordnungen.all()}, key=lambda p: p.nummer)
        if not monate or monate[-1]["monat"] != ls.monat:
            monate.append({"monat": ls.monat, "eintraege": []})
        monate[-1]["eintraege"].append(ls)
    offen = Lieferschein.objects.filter(status__in=[Lieferschein.Status.PRUEFEN, Lieferschein.Status.VORGESCHLAGEN]).select_related("lieferant").order_by("-angelegt")[:12]
    ctx = _ctx(
        request, "lieferscheine", monate=monate, seite=seite, status=status, lieferant=lieferant, q=q, offen=offen,
        lieferanten=Lieferant.objects.filter(aktiv=True), wartet=Lieferschein.objects.filter(status=Lieferschein.Status.WARTET).count(),
        statusliste=[("", "Alle"), ("offen", "Zu prüfen"), ("zugeordnet", "Zugeordnet"), ("abgelegt", "Ohne Projekt")],
    )
    return render(request, "posteingang/lieferscheine.html", ctx)


@require_POST
@_lieferschein_recht
def lieferscheine_hochladen(request):
    dateien = request.FILES.getlist("dateien")
    erlaubt = [d for d in dateien if (d.content_type or "").startswith("image/") or d.content_type == "application/pdf" or d.name.lower().endswith(".pdf")]
    if not erlaubt:
        messages.error(request, "Bitte PDF- oder Bilddateien auswählen.")
        return _upload_antwort(request, "posteingang:lieferscheine")
    ergebnis = services.scans_anlegen(erlaubt, request.user)
    text = f"{len(ergebnis['neu'])} Lieferschein{'e' if len(ergebnis['neu']) != 1 else ''} hochgeladen – werden jetzt ausgelesen."
    if ergebnis["doppelt"]:
        text += f" {ergebnis['doppelt']} war{'en' if ergebnis['doppelt'] != 1 else ''} schon vorhanden."
    messages.success(request, text)
    if len(ergebnis["neu"]) == 1 and request.POST.get("einzeln"):
        return _upload_antwort(request, ergebnis["neu"][0].get_absolute_url())
    return _upload_antwort(request, "posteingang:lieferscheine")


def _lieferschein_ctx(request, ls):
    positionen = list(ls.positionen.prefetch_related(Prefetch("zuordnungen", queryset=LieferscheinZuordnung.objects.select_related("projekt__kunde", "materialbedarf"))))
    bedarfe = list(abgleich.offene_bedarfe(ls.lieferant)) if ls.status != Lieferschein.Status.ZUGEORDNET else []
    for p in positionen:
        p.status_anzeige = abgleich.position_status(p)
        vergeben = {z.materialbedarf_id for z in p.zuordnungen.all()}
        p.kandidaten = [k for k in abgleich.kandidaten(p, limit=6, bedarfe=bedarfe) if k[0].pk not in vergeben] if bedarfe else []
    vorgeschlagen = sum(1 for p in positionen for z in p.zuordnungen.all() if z.status == LieferscheinZuordnung.Status.VORGESCHLAGEN)
    return {
        "ls": ls, "positionen": positionen, "vorgeschlagen": vorgeschlagen,
        "vollstaendig": all(p.status_anzeige[0] == "ok" for p in positionen) if positionen else False,
        "bearbeitbar": _darf_lieferscheine(request.user) and ls.status != Lieferschein.Status.ZUGEORDNET,
        "darf_lieferscheine": _darf_lieferscheine(request.user),
    }


@recht_erforderlich("posteingang.sehen")
def lieferschein(request, pk):
    from apps.kalkulation.models import Lieferant

    ls = get_object_or_404(Lieferschein.objects.select_related("lieferant", "dokument", "mail", "bestellung", "bestaetigt_von"), pk=pk)
    ctx = _ctx(request, "lieferscheine", lieferanten=Lieferant.objects.filter(aktiv=True), **_lieferschein_ctx(request, ls))
    if _hx(request) and request.GET.get("teil") == "positionen":
        return render(request, "posteingang/_ls_positionen.html", ctx)
    return render(request, "posteingang/lieferschein.html", ctx)


def _ls_bearbeiten(request, pk):
    """Rechte prüft der Decorator ``@_lieferschein_recht`` der aufrufenden View."""
    return get_object_or_404(Lieferschein, pk=pk)


def _positionen_antwort(request, ls, meldung=""):
    ls.refresh_from_db()
    if _hx(request):
        antwort = render(request, "posteingang/_ls_positionen.html", _lieferschein_ctx(request, ls))
        if meldung:
            antwort["HX-Trigger"] = json.dumps({"toast": meldung})
        return antwort
    if meldung:
        messages.success(request, meldung)
    return redirect(ls)


@require_POST
@_lieferschein_recht
def lieferschein_kopf(request, pk):
    from apps.kalkulation.models import Lieferant

    from . import belege

    ls = _ls_bearbeiten(request, pk)
    lieferant_id = request.POST.get("lieferant", "")
    ls.lieferant = Lieferant.objects.filter(pk=lieferant_id).first() if lieferant_id.isdigit() else None
    ls.nummer = request.POST.get("nummer", "").strip()[:80]
    ls.datum = belege.datum(request.POST.get("datum")) or ls.datum
    if ls.datum:
        ls.monat = ls.datum.replace(day=1)
    ls.kommission = request.POST.get("kommission", "").strip()[:300]
    ls.bestellnummer = request.POST.get("bestellnummer", "").strip()[:100]
    ls.notiz = request.POST.get("notiz", "").strip()[:500]
    ls.bestellung = services.bestellung_im_text(ls.bestellnummer) or (ls.bestellung if ls.bestellnummer else None)
    ls.save()
    abgleich._suchindex(ls)
    messages.success(request, "Kopfdaten gespeichert.")
    return redirect(ls)


def _position_werte(request):
    menge = _dezimal(request.POST.get("menge"), D("0"))
    return {
        "artikelnummer": request.POST.get("artikelnummer", "").strip()[:80],
        "bezeichnung": request.POST.get("bezeichnung", "").strip()[:300],
        "dekor": request.POST.get("dekor", "").strip()[:120],
        "menge": menge,
        "einheit": abgleich.einheit_norm(request.POST.get("einheit", "Stk"))[:12],
        "kommission": request.POST.get("kommission", "").strip()[:200],
    }


@require_POST
@_lieferschein_recht
def position_neu(request, pk):
    ls = _ls_bearbeiten(request, pk)
    werte = _position_werte(request)
    if not werte["bezeichnung"] or werte["menge"] <= 0:
        return _positionen_antwort(request, ls, "Bitte Bezeichnung und Menge angeben.")
    pos = (ls.positionen.order_by("-pos").values_list("pos", flat=True).first() or 0) + 1
    LieferscheinPosition.objects.create(lieferschein=ls, pos=pos, **werte)
    if ls.status == Lieferschein.Status.WARTET:
        ls.status = Lieferschein.Status.PRUEFEN
        ls.save(update_fields=["status"])
    abgleich.vorschlagen(ls)
    if not ls.auslesung or ls.auslesung == "keine":
        ls.auslesung = "manuell"
        ls.save(update_fields=["auslesung"])
    return _positionen_antwort(request, ls, "Position hinzugefügt und abgeglichen.")


@require_POST
@_lieferschein_recht
def position_bearbeiten(request, pk):
    pos = get_object_or_404(LieferscheinPosition.objects.select_related("lieferschein"), pk=pk)
    ls = _ls_bearbeiten(request, pos.lieferschein_id)
    if ls.status == Lieferschein.Status.ZUGEORDNET:
        return _positionen_antwort(request, ls, "Bereits bestätigt – bitte erst zurücknehmen.")
    if request.POST.get("loeschen"):
        pos.delete()
        return _positionen_antwort(request, ls, "Position entfernt.")
    werte = _position_werte(request)
    if werte["bezeichnung"] and werte["menge"] > 0:
        for k, v in werte.items():
            setattr(pos, k, v)
        pos.save()
    return _positionen_antwort(request, ls, "Position gespeichert.")


@require_POST
@_lieferschein_recht
def position_zuordnen(request, pk):
    from apps.kalkulation.models import Materialbedarf

    pos = get_object_or_404(LieferscheinPosition.objects.select_related("lieferschein"), pk=pk)
    ls = _ls_bearbeiten(request, pos.lieferschein_id)
    if ls.status == Lieferschein.Status.ZUGEORDNET:
        return _positionen_antwort(request, ls, "Bereits bestätigt – bitte erst zurücknehmen.")
    from apps.projekte.zugriff import projekt_oder_404

    bedarf = None
    bedarf_pk, projekt_pk = _pk(request.POST.get("bedarf")), _pk(request.POST.get("projekt"))
    if bedarf_pk:
        bedarf = get_object_or_404(Materialbedarf.objects.select_related("projekt"), pk=bedarf_pk)
        projekt = projekt_oder_404(request.user, bedarf.projekt_id)
    elif projekt_pk:
        projekt = projekt_oder_404(request.user, projekt_pk)
    else:
        return _positionen_antwort(request, ls, "Bitte ein Projekt auswählen.")
    menge = _dezimal(request.POST.get("menge"))
    abgleich.zuordnung_hinzufuegen(pos, projekt, menge=menge, materialbedarf=bedarf)
    return _positionen_antwort(request, ls, f"{projekt.nummer} zugeordnet.")


@require_POST
@_lieferschein_recht
def zuordnung_aendern(request, pk):
    z = get_object_or_404(LieferscheinZuordnung.objects.select_related("position__lieferschein"), pk=pk)
    ls = _ls_bearbeiten(request, z.position.lieferschein_id)
    if z.status == LieferscheinZuordnung.Status.BESTAETIGT:
        return _positionen_antwort(request, ls, "Bereits bestätigt – bitte erst zurücknehmen.")
    if request.POST.get("entfernen"):
        z.delete()
        return _positionen_antwort(request, ls, "Zuordnung entfernt.")
    menge = _dezimal(request.POST.get("menge"))
    if menge is not None and menge > 0:
        z.menge = menge
        z.save(update_fields=["menge"])
    return _positionen_antwort(request, ls)


@require_POST
@_lieferschein_recht
def lieferschein_aktion(request, pk, aktion):
    ls = _ls_bearbeiten(request, pk)
    if aktion == "abgleichen":
        anzahl = abgleich.vorschlagen(ls)
        meldung = f"{anzahl} Vorschl{'äge' if anzahl != 1 else 'ag'} gefunden." if anzahl else "Kein passender offener Materialbedarf gefunden."
        return _positionen_antwort(request, ls, meldung)
    if aktion == "bestaetigen":
        if not ls.positionen.exists():
            messages.error(request, "Ohne Positionen kann nichts bestätigt werden. Bitte Positionen eintragen oder ohne Projekt ablegen.")
            return redirect(ls)
        anzahl = abgleich.bestaetigen(ls, request.user)
        ls.refresh_from_db()
        projekte = ", ".join(p.nummer for p in ls.projekte())
        messages.success(request, f"Bestätigt: {anzahl} Zuordnung{'en' if anzahl != 1 else ''}" + (f" – erscheint in der Akte von {projekte}." if projekte else "."))
        return redirect("posteingang:lieferscheine") if request.POST.get("weiter_liste") else redirect(ls)
    if aktion == "zuruecknehmen":
        abgleich.zuruecknehmen(ls, request.user)
        messages.success(request, "Bestätigung zurückgenommen – gelieferte Mengen wurden zurückgebucht.")
        return redirect(ls)
    if aktion == "ablegen":
        if ls.status == Lieferschein.Status.ZUGEORDNET:
            abgleich.zuruecknehmen(ls, request.user)
        LieferscheinZuordnung.objects.filter(position__lieferschein=ls).delete()
        ls.status = Lieferschein.Status.ABGELEGT
        ls.bestaetigt_von, ls.bestaetigt_am = request.user, timezone.now()
        ls.save(update_fields=["status", "bestaetigt_von", "bestaetigt_am"])
        messages.success(request, f"Ohne Projekt im {ls.monat:%m/%Y} abgelegt (z. B. Lagerware).")
        return redirect("posteingang:lieferscheine")
    if aktion == "auslesen":
        if ls.status == Lieferschein.Status.ZUGEORDNET:
            messages.error(request, "Bereits bestätigt – bitte erst zurücknehmen.")
            return redirect(ls)
        war_wartend = ls.status == Lieferschein.Status.WARTET
        LieferscheinZuordnung.objects.filter(position__lieferschein=ls).delete()
        services.lieferschein_auslesen(ls)
        messages.success(request, "Ausgelesen." if war_wartend else "Neu ausgelesen.")
        return redirect(ls)
    raise Http404


# ---------------------------------------------------------------------------
# Altakten
# ---------------------------------------------------------------------------


@recht_erforderlich("posteingang.sehen", "kunden.sehen")
def altakten_start(request):
    pruefen = AltaktenSeite.objects.filter(status=AltaktenSeite.Status.PRUEFEN).select_related("dokument", "import_lauf").order_by("pk")
    filter_ = request.GET.get("filter", "")
    alle_pruefen = list(pruefen)
    for s in alle_pruefen:
        s.dubletten_live = altakten.dubletten_als_json(altakten.dubletten_suchen(s.daten)) if s.daten else []
    if filter_ == "dubletten":
        alle_pruefen = [s for s in alle_pruefen if s.dubletten_live]
    elif filter_ == "neu":
        alle_pruefen = [s for s in alle_pruefen if not s.dubletten_live]
    importe = AltaktenImport.objects.annotate(
        gesamt=Count("seiten"), offen=Count("seiten", filter=Q(seiten__status__in=["wartet", "pruefen"])),
        uebernommen=Count("seiten", filter=Q(seiten__status="uebernommen")), verworfen=Count("seiten", filter=Q(seiten__status="verworfen")),
        neu_kunden=Count("seiten", filter=Q(seiten__neu_angelegt=True)),
    ).order_by("-angelegt")[:12]
    wartet = AltaktenSeite.objects.filter(status=AltaktenSeite.Status.WARTET).count()
    zuletzt = AltaktenSeite.objects.filter(status__in=["uebernommen", "verworfen"]).select_related("kunde", "dokument").order_by("-bearbeitet_am")[:8]
    ctx = _ctx(
        request, "altakten", seiten=alle_pruefen, importe=importe, wartet=wartet, filter=filter_, zuletzt=zuletzt,
        darf_import=hat_recht(request.user, "kunden.bearbeiten") and hat_recht(request.user, "posteingang.bearbeiten"),
        mit_dubletten=sum(1 for s in pruefen if s.dubletten), kosten=AltaktenSeite.objects.aggregate(s=Sum("kosten_eur"))["s"] or 0,
        ki_aktiv=Einstellungen.aktuell().ki_belege,
    )
    return render(request, "posteingang/altakten.html", ctx)


@require_POST
@recht_erforderlich("posteingang.bearbeiten", "kunden.bearbeiten")
def altakten_hochladen(request):
    dateien = [d for d in request.FILES.getlist("dateien") if (d.content_type or "").startswith("image/") or d.content_type == "application/pdf" or d.name.lower().endswith(".pdf")]
    if not dateien:
        messages.error(request, "Bitte PDF- oder Bilddateien auswählen.")
        return _upload_antwort(request, "posteingang:altakten")
    lauf_id = request.POST.get("import_id", "")
    lauf = AltaktenImport.objects.filter(pk=lauf_id).first() if lauf_id.isdigit() else None
    lauf = lauf or altakten.import_anlegen(request.POST.get("name"), request.user)
    ergebnis = altakten.seiten_anlegen(lauf, dateien, request.user)
    text = f"{ergebnis['neu']} Scan{'s' if ergebnis['neu'] != 1 else ''} in „{lauf.name}“ – werden jetzt ausgelesen."
    if ergebnis["doppelt"]:
        text += f" {ergebnis['doppelt']} Datei{'en' if ergebnis['doppelt'] != 1 else ''} gab es schon."
    messages.success(request, text)
    return _upload_antwort(request, "posteingang:altakten")


def _naechste_seite(nach_pk=None):
    qs = AltaktenSeite.objects.filter(status=AltaktenSeite.Status.PRUEFEN).order_by("pk")
    if nach_pk:
        nach = qs.filter(pk__gt=nach_pk).first()
        return nach or qs.exclude(pk=nach_pk).first()
    return qs.first()


@recht_erforderlich("posteingang.sehen", "kunden.sehen")
def altakte(request, pk):
    from apps.kunden.models import Kunde

    seite = get_object_or_404(AltaktenSeite.objects.select_related("dokument", "import_lauf", "kunde"), pk=pk)
    if request.method == "POST":
        pruefe(request.user, "posteingang.bearbeiten")
        pruefe(request.user, "kunden.bearbeiten")
        if request.POST.get("aktion") in ("verwerfen", "wiederherstellen"):
            try:
                altakten.verwerfen(seite, request.user, wiederherstellen=request.POST["aktion"] == "wiederherstellen")
            except ValueError as fehler:
                messages.error(request, str(fehler))
                return redirect(seite)
            if request.POST["aktion"] == "wiederherstellen":
                return redirect(seite)
            messages.success(request, "Seite verworfen.")
        else:
            daten = {f: request.POST.get(f, "") for f in AltaktenSeite.FELDER}
            auswahl = request.POST.get("kunde_auswahl", "neu")
            kunde = None if auswahl == "neu" else get_object_or_404(Kunde, pk=auswahl)
            if kunde is None and any(t["punkte"] >= 70 for t in altakten.dubletten_suchen(daten)) and request.POST.get("dublette_bestaetigt") != "1":
                seite.daten = daten
                seite.save(update_fields=["daten"])
                messages.error(request, "Sehr wahrscheinlich gibt es diesen Kunden schon. Bitte zuordnen oder „trotzdem neu anlegen“ bestätigen.")
                return redirect(seite)
            try:
                kunde = altakten.uebernehmen(seite, daten, kunde=kunde, benutzer=request.user, ergaenzen=request.POST.get("ergaenzen") == "1")
            except ValueError as fehler:
                seite.daten = daten
                seite.save(update_fields=["daten"])
                messages.error(request, str(fehler))
                return redirect(seite)
            messages.success(request, f"{'Neuer Kunde' if seite.neu_angelegt else 'Zugeordnet zu'} {kunde} ({kunde.kundennummer}) – Scan liegt in der Kundenakte.")
        naechste = _naechste_seite(seite.pk)
        return redirect(naechste) if naechste else redirect("posteingang:altakten")

    daten = {f: (seite.daten or {}).get(f, "") for f in AltaktenSeite.FELDER}
    treffer = altakten.dubletten_suchen(daten) if any(daten.values()) else []
    offen = AltaktenSeite.objects.filter(status=AltaktenSeite.Status.PRUEFEN)
    position = offen.filter(pk__lt=seite.pk).count() + 1
    ctx = _ctx(
        request, "altakten", seite=seite, daten=daten, dubletten=treffer, sicher=any(t["punkte"] >= 70 for t in treffer), vorauswahl=_vorauswahl(treffer),
        belegarten=altakten.BELEGARTEN, offen_anzahl=offen.count(), position=position, naechste=_naechste_seite(seite.pk),
        darf_import=hat_recht(request.user, "kunden.bearbeiten") and hat_recht(request.user, "posteingang.bearbeiten"),
        kontakt_felder=[("Vorname", "vorname", "span-4"), ("Nachname", "nachname", "span-5"), ("Firma", "firma", "span-12"), ("Straße und Hausnummer", "strasse", "span-12"), ("PLZ", "plz", "span-3"), ("Ort", "ort", "span-9"), ("Telefon", "telefon", "span-6"), ("Mobil", "mobil", "span-6"), ("E-Mail", "email", "span-12")],
    )
    return render(request, "posteingang/altakte.html", ctx)


# ---------------------------------------------------------------------------
# Verarbeitung (HTMX-Fortschritt)
# ---------------------------------------------------------------------------


@require_POST
@recht_erforderlich("posteingang.sehen")
def verarbeiten(request):
    art = request.POST.get("art") or None
    if art not in (None, "lieferschein", "altakte"):
        art = None
    if hat_recht(request.user, "posteingang.bearbeiten") or (art == "lieferschein" and _darf_lieferscheine(request.user)):
        services.naechste_verarbeiten(limit=1, art=art)
    if art == "altakte":
        rest = AltaktenSeite.objects.filter(status=AltaktenSeite.Status.WARTET).count()
    elif art == "lieferschein":
        rest = Lieferschein.objects.filter(status=Lieferschein.Status.WARTET).count()
    else:
        rest = services.ausstehend_anzahl()
    gesamt = max(int(request.POST.get("gesamt") or rest or 1), rest, 1)
    antwort = render(request, "posteingang/_fortschritt.html", {"rest": rest, "gesamt": gesamt, "art": art or "", "fertig": gesamt - rest, "prozent": int((gesamt - rest) / gesamt * 100)})
    if rest == 0:
        antwort["HX-Refresh"] = "true"
    return antwort


# ---------------------------------------------------------------------------
# Einstellungen
# ---------------------------------------------------------------------------


class EinstellungenForm(forms.ModelForm):
    class Meta:
        model = Einstellungen
        exclude = ["geaendert"]
        widgets = {"konfidenz_schwelle": forms.NumberInput(attrs={"step": "0.05", "min": "0.5", "max": "0.99"})}


class PostfachForm(forms.ModelForm):
    class Meta:
        model = Postfach
        fields = ["name", "adresse", "aktiv", "verschieben", "gesendete_pruefen", "abruf_ab"]
        widgets = {"abruf_ab": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d")}


class RegelForm(forms.ModelForm):
    class Meta:
        model = Sortierregel
        fields = ["absender", "domain", "betreff_muster", "kategorie"]

    def clean_domain(self):
        return self.cleaned_data["domain"].strip().lower().lstrip("@")

    def clean_absender(self):
        return self.cleaned_data["absender"].strip().lower()

    def clean(self):
        daten = super().clean()
        if not (daten.get("absender") or daten.get("domain") or daten.get("betreff_muster")):
            raise forms.ValidationError("Bitte mindestens eine Bedingung angeben.")
        return daten


@recht_erforderlich("posteingang.bearbeiten")
def einstellungen(request):
    from apps.core.ki import monatsverbrauch
    from apps.core.models import KIAufruf

    einst = Einstellungen.aktuell()
    darf_admin = hat_recht(request.user, "einstellungen.bearbeiten")
    form = EinstellungenForm(request.POST or None, instance=einst)
    if request.method == "POST":
        pruefe(request.user, "einstellungen.bearbeiten")
        if form.is_valid():
            form.save()
            messages.success(request, "Einstellungen gespeichert.")
            return redirect("posteingang:einstellungen")
    heute = timezone.localdate()
    ki_kosten = KIAufruf.objects.filter(zweck__startswith="posteingang", zeitpunkt__year=heute.year, zeitpunkt__month=heute.month).aggregate(s=Sum("kosten_eur"), n=Count("pk"))
    regeln = Sortierregel.objects.select_related("lieferant").order_by("quelle", "-treffer", "-angelegt")
    ctx = _ctx(
        request, "einstellungen", form=form, postfaecher=Postfach.objects.annotate(anzahl=Count("mails")), verbunden=graph.konfiguriert(),
        regeln=regeln, regel_form=RegelForm(), darf_admin=darf_admin, ki=monatsverbrauch(), ki_kosten=ki_kosten,
        kategorien=_kategorien_fuer(request.user), test=request.session.pop("posteingang_test", None),
    )
    return render(request, "posteingang/einstellungen.html", ctx)


@recht_erforderlich("einstellungen.bearbeiten")
def postfach_bearbeiten(request, pk=None):
    postfach = get_object_or_404(Postfach, pk=pk) if pk else None
    form = PostfachForm(request.POST or None, instance=postfach)
    ordner = []
    for k in Kategorie:
        if k in STANDARD_ORDNER or k in (Kategorie.SONSTIGES,):
            name = postfach.ordnername(k) if postfach else STANDARD_ORDNER.get(k, "")
            ordner.append({"wert": k.value, "titel": k.label, "name": name, "standard": STANDARD_ORDNER.get(k, ""), "icon": KATEGORIE_INFO[k][1]})
    if request.method == "POST":
        if request.POST.get("loeschen") and postfach:
            postfach.aktiv = False
            postfach.save(update_fields=["aktiv"])
            messages.success(request, "Postfach pausiert. Bereits abgerufene Mails bleiben erhalten.")
            return redirect("posteingang:einstellungen")
        if form.is_valid():
            obj = form.save(commit=False)
            neue_ordner = {}
            for o in ordner:
                name = request.POST.get(f"ordner_{o['wert']}", "").strip()[:100]
                alt = (obj.ordner or {}).get(o["wert"]) or {}
                neue_ordner[o["wert"]] = {"name": name, "id": alt.get("id", "") if alt.get("name") == name else ""}
            obj.ordner = neue_ordner
            obj.save()
            messages.success(request, f"Postfach {obj.name} gespeichert.")
            return redirect("posteingang:einstellungen")
    return render(request, "posteingang/postfach.html", _ctx(request, "einstellungen", form=form, postfach=postfach, ordner=ordner))


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def postfach_testen(request, pk):
    postfach = get_object_or_404(Postfach, pk=pk)
    try:
        info = graph.GraphClient().postfach_pruefen(postfach.adresse)
        request.session["posteingang_test"] = {"ok": True, "postfach": postfach.name, "text": f"Verbindung steht: {info['gesamt']} Mails im Posteingang, {info['ungelesen']} ungelesen."}
    except graph.GraphFehler as fehler:
        request.session["posteingang_test"] = {"ok": False, "postfach": postfach.name, "text": str(fehler)}
    return redirect("posteingang:einstellungen")


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def regel_neu(request):
    form = RegelForm(request.POST)
    if form.is_valid():
        regel = form.save(commit=False)
        regel.quelle = Sortierregel.Quelle.MANUELL
        regel.angelegt_von = request.user
        regel.konfidenz = D("0.95")
        regel.save()
        messages.success(request, f"Regel angelegt: {regel}")
    else:
        messages.error(request, " ".join(e for fehler in form.errors.values() for e in fehler))
    return redirect(reverse("posteingang:einstellungen") + "#regeln")


@require_POST
@recht_erforderlich("posteingang.bearbeiten")
def regel_aendern(request, pk):
    regel = get_object_or_404(Sortierregel, pk=pk)
    if request.POST.get("loeschen"):
        if regel.quelle == Sortierregel.Quelle.FEST:
            regel.aktiv = False
            regel.save(update_fields=["aktiv"])
        else:
            regel.delete()
        meldung = "Regel entfernt."
    else:
        regel.aktiv = request.POST.get("aktiv") == "1"
        regel.save(update_fields=["aktiv"])
        meldung = "Regel aktiviert." if regel.aktiv else "Regel pausiert."
    if _hx(request):
        antwort = HttpResponse("" if request.POST.get("loeschen") else "ok")
        antwort["HX-Trigger"] = json.dumps({"toast": meldung})
        return antwort
    messages.success(request, meldung)
    return redirect(reverse("posteingang:einstellungen") + "#regeln")
