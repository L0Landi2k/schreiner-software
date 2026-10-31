"""Baustellen-Ansicht fürs Handy: Heute, Projekt vor Ort, Erfassen (auch offline) – ohne Preise."""
import hashlib
import logging
import os
import json
import re
from datetime import date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.contrib.staticfiles import finders
from django.core.exceptions import PermissionDenied
from django.db.models import Q, Sum
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import render
from django.templatetags.static import static
from django.urls import reverse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_POST

from apps.core.rechte import hat_recht
from apps.projekte.models import Aufmass, Dokument, Notiz, Projekt
from apps.projekte.zugriff import darf_projekt_sehen, projekt_oder_404, sichtbare_projekte
from apps.zeiterfassung import services as zeit_services
from apps.zeiterfassung.models import Zeiteintrag

from .sync import Ungueltig, annehmen

D = Decimal
BILD_KATEGORIEN = [Dokument.Kategorie.PLAN, Dokument.Kategorie.FOTO, Dokument.Kategorie.SKIZZE, Dokument.Kategorie.AUFMASS]
MAX_DATEI = 25 * 1024 * 1024
logger = logging.getLogger(__name__)
SESSION_ZULETZT = "mobil_zuletzt"


def _pruefen(request, *rechte):
    for r in rechte:
        if not hat_recht(request.user, r):
            raise PermissionDenied


def _api_recht(request, *rechte):
    for r in rechte:
        if not hat_recht(request.user, r):
            raise Ungueltig("Dafür fehlt die Berechtigung.", status=403)


def _projekt_api(request):
    pk = request.POST.get("projekt")
    if not pk:
        raise Ungueltig("Kein Projekt angegeben.")
    try:
        projekt = Projekt.objects.select_related("kunde").get(pk=int(pk))
    except (ValueError, Projekt.DoesNotExist):
        raise Ungueltig("Projekt nicht gefunden.", status=404)
    if not darf_projekt_sehen(request.user, projekt):
        raise Ungueltig("Projekt nicht gefunden.", status=404)
    return projekt


def _merken(request, projekt):
    liste = [pk for pk in request.session.get(SESSION_ZULETZT, []) if pk != projekt.pk]
    liste.insert(0, projekt.pk)
    request.session[SESSION_ZULETZT] = liste[:8]


def _meine_projekte(user):
    return (
        Projekt.objects.select_related("kunde")
        .filter(Q(monteure=user) | Q(verantwortlich=user), status__in=Projekt.OFFENE_STATUS)
        .distinct()
        .order_by("montage_von", "-geaendert")[:8]
    )


# ---------------------------------------------------------------------------
# Seiten
# ---------------------------------------------------------------------------


def start(request):
    _pruefen(request, "projekte.sehen")
    user = request.user
    heute = timezone.localdate()
    from apps.kalender.models import Termin

    start_dt = timezone.make_aware(datetime.combine(heute, time(0, 0)))
    termine = list(
        Termin.objects.filter(teilnehmer=user, beginn__lt=start_dt + timedelta(days=2), ende__gt=start_dt)
        .select_related("projekt", "projekt__kunde").order_by("beginn")
    )
    heute_termine = [t for t in termine if timezone.localtime(t.beginn).date() <= heute]
    morgen_termine = [t for t in termine if timezone.localtime(t.beginn).date() > heute]
    zuletzt_ids = request.session.get(SESSION_ZULETZT, [])
    zuletzt = {p.pk: p for p in sichtbare_projekte(user, Projekt.objects.select_related("kunde")).filter(pk__in=zuletzt_ids)}
    zuletzt = [zuletzt[pk] for pk in zuletzt_ids if pk in zuletzt][:5]
    meine = list(_meine_projekte(user))
    uhr = zeit_services.laufende_uhr(user) if hat_recht(user, "stunden.eigene") else None
    heute_h = Zeiteintrag.objects.filter(mitarbeiter=user, datum=heute, laeuft=False).aggregate(s=Sum("stunden"))["s"] or D("0")
    # Projekte für die Schnellwahl der Stoppuhr: heutige Termine, zuletzt, meine
    schnell = []
    for p in [t.projekt for t in heute_termine if t.projekt] + zuletzt + meine:
        if p and p not in schnell:
            schnell.append(p)
    offline_urls = []
    for p in schnell[:6]:
        offline_urls += [reverse("mobil:projekt", args=[p.pk]), reverse("mobil:skizze", args=[p.pk]), reverse("mobil:aufmass", args=[p.pk])]
    stunde = timezone.localtime().hour
    ctx = {
        "titel": "Baustelle",
        "heute": heute,
        "gruss": "Hallo" if stunde < 5 else "Guten Morgen" if stunde < 11 else "Guten Tag" if stunde < 18 else "Guten Abend",
        "heute_termine": heute_termine,
        "morgen_termine": morgen_termine,
        "zuletzt": zuletzt,
        "meine": [p for p in meine if p not in zuletzt][:6],
        "uhr": uhr,
        "uhr_json": _uhr_json(uhr),
        "heute_h": heute_h,
        "schnell": schnell[:6],
        "bereiche": Zeiteintrag.Bereich.choices,
        "offline_urls": offline_urls,
        "darf_zeit": hat_recht(user, "stunden.eigene"),
    }
    return render(request, "mobil/start.html", ctx)


def _uhr_json(uhr):
    if not uhr:
        return {"laeuft": False}
    return {
        "laeuft": True,
        "start": timezone.localtime(uhr.gestartet).isoformat() if uhr.gestartet else None,
        "projekt": uhr.projekt_id,
        "label": f"{uhr.projekt.nummer} · {uhr.projekt.titel}" if uhr.projekt else "Ohne Projekt",
        "bereich": uhr.get_bereich_display(),
    }


def suche(request):
    _pruefen(request, "projekte.sehen")
    from apps.zeiterfassung.views import projekte_fuer_auswahl

    begriff = request.GET.get("q", "").strip()
    projekte = projekte_fuer_auswahl(request.user, begriff, limit=15) if begriff else []
    return render(request, "mobil/_suche.html", {"projekte": projekte, "begriff": begriff})


def projekt(request, pk):
    _pruefen(request, "projekte.sehen")
    p = projekt_oder_404(request.user, pk, Projekt.objects.select_related("kunde", "verantwortlich"))
    _merken(request, p)
    user = request.user
    dokumente = list(p.dokumente.filter(kategorie__in=BILD_KATEGORIEN).order_by("-angelegt")[:30])
    bilder = [d for d in dokumente if d.ist_bild]
    plaene = [d for d in dokumente if not d.ist_bild]
    from apps.kalender.models import Termin

    termine = Termin.objects.filter(projekt=p, ende__gte=timezone.now()).prefetch_related("teilnehmer").order_by("beginn")[:5]
    uhr = zeit_services.laufende_uhr(user) if hat_recht(user, "stunden.eigene") else None
    meine_zeit = Zeiteintrag.objects.filter(projekt=p, mitarbeiter=user, laeuft=False)
    k = p.kunde
    telefone = [(t, nr) for t, nr in [("Mobil", k.mobil), ("Telefon", k.telefon)] if nr]
    for a in k.ansprechpartner.all()[:4]:
        if a.telefon:
            telefone.append((f"{a.name}{' · ' + a.funktion if a.funktion else ''}", a.telefon))
    ctx = {
        "titel": p.titel,
        "p": p,
        "k": k,
        "telefone": telefone,
        "bilder": bilder,
        "plaene": plaene,
        "medien_anzahl": len(dokumente),
        "notizen": p.notizen.select_related("autor")[:8],
        "aufmasse": p.aufmasse.all()[:6],
        "termine": termine,
        "uhr": uhr,
        "uhr_json": _uhr_json(uhr),
        "uhr_hier": bool(uhr and uhr.projekt_id == p.pk),
        "meine_stunden": meine_zeit.aggregate(s=Sum("stunden"))["s"] or D("0"),
        "meine_eintraege": meine_zeit.order_by("-datum", "-beginn")[:4],
        "bon_anzahl": p.materialbelege.count(),
        "darf_hochladen": hat_recht(user, "dateien.hochladen"),
        "darf_zeit": hat_recht(user, "stunden.eigene"),
        "bereiche": Zeiteintrag.Bereich.choices,
        "bereich_vorschlag": Zeiteintrag.Bereich.WARTUNG if p.art == Projekt.Art.WARTUNG else Zeiteintrag.Bereich.MONTAGE,
        "heute": timezone.localdate(),
        "maps_url": "https://maps.google.com/?q=" + _q(p.objekt_adresse),
    }
    return render(request, "mobil/projekt.html", ctx)


def _q(text):
    from urllib.parse import quote_plus

    return quote_plus(text or "")


def skizze(request, pk):
    _pruefen(request, "projekte.sehen", "dateien.hochladen")
    p = projekt_oder_404(request.user, pk)
    return render(request, "mobil/skizze.html", {"titel": "Skizze", "p": p})


def aufmass(request, pk):
    _pruefen(request, "projekte.sehen", "dateien.hochladen")
    p = projekt_oder_404(request.user, pk)
    return render(request, "mobil/aufmass.html", {"titel": "Aufmaß", "p": p, "heute": timezone.localdate()})


# ---------------------------------------------------------------------------
# Erfassen (JSON, idempotent über client_uuid)
# ---------------------------------------------------------------------------


#: Erlaubte Uploads von der Baustelle: Endung → Dateiart (muss zum Inhalt passen)
ERLAUBTE_ENDUNGEN = {
    ".jpg": "jpeg", ".jpeg": "jpeg", ".png": "png", ".webp": "webp",
    ".heic": "heif", ".heif": "heif", ".pdf": "pdf",
}
MIME_TYPEN = {"jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp", "heif": "image/heif", "pdf": "application/pdf"}
HEIF_MARKEN = {b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"hevm", b"hevs", b"mif1", b"msf1", b"heif"}
TYP_FEHLER = "Dieser Dateityp wird nicht angenommen. Bitte ein Foto (JPEG, PNG, HEIC, WebP) oder ein PDF hochladen."


def dateiart_aus_inhalt(kopf):
    """Erkennt die Dateiart an den ersten Bytes („Magic Bytes“), unabhängig von Name und Browser-Angabe."""
    if kopf.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if kopf.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if kopf[:4] == b"RIFF" and kopf[8:12] == b"WEBP":
        return "webp"
    if kopf[4:8] == b"ftyp" and kopf[8:12] in HEIF_MARKEN:
        return "heif"
    if kopf.startswith(b"%PDF-"):
        return "pdf"
    return None


def _datei(request, feld="datei"):
    datei = request.FILES.get(feld)
    if not datei:
        raise Ungueltig("Keine Datei empfangen.")
    if datei.size > MAX_DATEI:
        raise Ungueltig("Die Datei ist zu groß (max. 25 MB).")
    endung = os.path.splitext(datei.name or "")[1].lower()
    art_name = ERLAUBTE_ENDUNGEN.get(endung)
    datei.seek(0)
    kopf = datei.read(32)
    datei.seek(0)
    art_inhalt = dateiart_aus_inhalt(kopf)
    if art_name is None or art_inhalt is None or art_name != art_inhalt:
        logger.info("Mobil-Upload abgelehnt: name=%r, endung=%r, inhalt=%r", datei.name, endung, art_inhalt)
        raise Ungueltig(TYP_FEHLER, status=415)
    # Browser-Angabe nicht übernehmen, sondern den geprüften Typ speichern
    datei.content_type = MIME_TYPEN[art_inhalt]
    return datei


def _dokument(request, p, kategorie, titel, datei):
    dok = Dokument(
        projekt=p,
        kategorie=kategorie,
        titel=(titel or Dokument.Kategorie(kategorie).label)[:300],
        datei=datei,
        quelle=Dokument.Quelle.MOBIL,
        hochgeladen_von=request.user,
        mime_typ=getattr(datei, "content_type", "") or "",
        notiz=(request.POST.get("notiz") or "")[:500],
    )
    erfasst = _client_zeit(request)
    if erfasst:
        dok.datum = timezone.localtime(erfasst).date()
    dok.save()
    return dok


def _client_zeit(request):
    """Zeitpunkt, zu dem auf dem Handy erfasst wurde (für Offline-Einträge); nur plausible Werte."""
    wert = request.POST.get("erfasst_am")
    if not wert:
        return None
    dt = parse_datetime(wert)
    if not dt:
        return None
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt)
    jetzt = timezone.now()
    if dt > jetzt + timedelta(minutes=5) or dt < jetzt - timedelta(days=14):
        return None
    return min(dt, jetzt)


@require_POST
def api_foto(request):
    def erzeugen():
        _api_recht(request, "projekte.sehen", "dateien.hochladen")
        p = _projekt_api(request)
        datei = _datei(request)
        titel = request.POST.get("titel") or f"Foto {timezone.localtime(_client_zeit(request) or timezone.now()):%d.%m.%Y %H:%M}"
        kategorie = request.POST.get("kategorie") if request.POST.get("kategorie") in ("foto", "plan") else Dokument.Kategorie.FOTO
        dok = _dokument(request, p, kategorie, titel, datei)
        return dok, {"id": dok.pk, "text": "Foto gespeichert", "url": dok.datei.url}

    return annehmen(request, "foto", erzeugen)


@require_POST
def api_skizze(request):
    def erzeugen():
        _api_recht(request, "projekte.sehen", "dateien.hochladen")
        p = _projekt_api(request)
        datei = _datei(request)
        titel = request.POST.get("titel") or f"Skizze {timezone.localtime():%d.%m.%Y %H:%M}"
        dok = _dokument(request, p, Dokument.Kategorie.SKIZZE, titel, datei)
        return dok, {"id": dok.pk, "text": "Skizze gespeichert", "url": dok.datei.url}

    return annehmen(request, "skizze", erzeugen)


@require_POST
def api_notiz(request):
    def erzeugen():
        _api_recht(request, "projekte.sehen", "dateien.hochladen")
        p = _projekt_api(request)
        text = (request.POST.get("text") or "").strip()
        if not text:
            raise Ungueltig("Die Notiz ist leer.")
        notiz = Notiz.objects.create(
            projekt=p, kunde=p.kunde, text=text[:10000], wichtig=request.POST.get("wichtig") in ("1", "on", "true"),
            autor=request.user, quelle="mobil", angelegt=_client_zeit(request) or timezone.now(),
        )
        return notiz, {"id": notiz.pk, "text": "Notiz gespeichert"}

    return annehmen(request, "notiz", erzeugen)


def _zahl(wert):
    wert = (str(wert or "")).strip().replace(" ", "")
    if not wert:
        return None
    try:
        if "," in wert:
            wert = wert.replace(".", "").replace(",", ".")
        elif re.fullmatch(r"\d{1,3}(\.\d{3})+", wert):
            wert = wert.replace(".", "")  # „1.250“ = 1250 mm (Tausenderpunkt)
        return float(D(wert))
    except (InvalidOperation, ValueError):
        return None


@require_POST
def api_aufmass(request):
    def erzeugen():
        _api_recht(request, "projekte.sehen", "dateien.hochladen")
        p = _projekt_api(request)
        try:
            zeilen = json.loads(request.POST.get("masse") or "[]")
        except ValueError:
            raise Ungueltig("Die Maße konnten nicht gelesen werden.")
        masse = []
        for z in zeilen if isinstance(zeilen, list) else []:
            if not isinstance(z, dict):
                continue
            eintrag = {
                "bezeichnung": str(z.get("bezeichnung") or "").strip()[:200],
                "breite": _zahl(z.get("breite")),
                "hoehe": _zahl(z.get("hoehe")),
                "tiefe": _zahl(z.get("tiefe")),
                "anzahl": _zahl(z.get("anzahl")) or 1,
                "notiz": str(z.get("notiz") or "").strip()[:300],
            }
            if eintrag["bezeichnung"] or eintrag["breite"] or eintrag["hoehe"] or eintrag["tiefe"]:
                masse.append(eintrag)
        if not masse:
            raise Ungueltig("Bitte mindestens ein Maß eintragen.")
        a = Aufmass.objects.create(
            projekt=p,
            titel=(request.POST.get("titel") or "Aufmaß").strip()[:200],
            raum=(request.POST.get("raum") or "").strip()[:100],
            masse=masse,
            notizen=(request.POST.get("notizen") or "").strip(),
            erstellt_von=request.user,
            datum=timezone.localtime(_client_zeit(request) or timezone.now()).date(),
        )
        return a, {"id": a.pk, "text": f"Aufmaß mit {len(masse)} Position{'en' if len(masse) != 1 else ''} gespeichert"}

    return annehmen(request, "aufmass", erzeugen)


@require_POST
def api_bon(request):
    def erzeugen():
        _api_recht(request, "projekte.sehen", "dateien.hochladen")
        p = _projekt_api(request)
        datei = _datei(request)
        from apps.zeiterfassung.views import bon_speichern

        beschreibung = (request.POST.get("beschreibung") or "").strip() or "Material"
        erfasst = _client_zeit(request)
        beleg = bon_speichern(
            p, request.user, datei, beschreibung[:300], (request.POST.get("haendler") or "").strip()[:150],
            datum=timezone.localtime(erfasst).date() if erfasst else None, quelle=Dokument.Quelle.MOBIL,
        )
        return beleg, {"id": beleg.pk, "text": "Bon gespeichert – das Büro ergänzt den Betrag"}

    return annehmen(request, "bon", erzeugen)


def _uhrzeit(wert):
    try:
        h, m = (wert or "").split(":")[:2]
        return time(int(h), int(m))
    except (ValueError, TypeError):
        return None


@require_POST
def api_zeit(request):
    def erzeugen():
        _api_recht(request, "stunden.eigene")
        p = None
        if request.POST.get("projekt"):
            p = _projekt_api(request)
        try:
            tag = date.fromisoformat(request.POST.get("datum") or timezone.localdate().isoformat())
        except ValueError:
            raise Ungueltig("Ungültiges Datum.")
        beginn, ende = _uhrzeit(request.POST.get("beginn")), _uhrzeit(request.POST.get("ende"))
        if not beginn or not ende:
            raise Ungueltig("Bitte Beginn und Ende angeben.")
        try:
            pause = max(int(request.POST.get("pause_minuten") or 0), 0)
        except ValueError:
            pause = 0
        bereich = request.POST.get("bereich") if request.POST.get("bereich") in Zeiteintrag.Bereich.values else Zeiteintrag.Bereich.MONTAGE
        e = Zeiteintrag(
            mitarbeiter=request.user, projekt=p, datum=tag, beginn=beginn, ende=ende, pause_minuten=pause,
            bereich=bereich, taetigkeit=(request.POST.get("taetigkeit") or "").strip()[:300], erfasst_mobil=True,
        )
        if e.netto_minuten() <= 0:
            raise Ungueltig("Die Pause ist länger als die Arbeitszeit.")
        andere = zeit_services.ueberschneidung(e)
        if andere:
            raise Ungueltig(f"Überschneidet sich mit einem Eintrag ({andere.beginn:%H:%M}–{andere.ende:%H:%M}).") if andere.ende else Ungueltig("Überschneidet sich mit der laufenden Stoppuhr.")
        e.save()
        text = f"{zeit_services._de(e.stunden)} h gebucht"
        return e, {"id": e.pk, "text": text}

    return annehmen(request, "zeit", erzeugen)


@require_POST
def api_stoppuhr(request):
    def erzeugen():
        _api_recht(request, "stunden.eigene")
        aktion = request.POST.get("aktion")
        zeitpunkt = _client_zeit(request)
        if aktion == "start":
            p = _projekt_api(request) if request.POST.get("projekt") else None
            bereich = request.POST.get("bereich") if request.POST.get("bereich") in Zeiteintrag.Bereich.values else Zeiteintrag.Bereich.MONTAGE
            e, gestoppt = zeit_services.stoppuhr_starten(request.user, projekt=p, bereich=bereich, taetigkeit=(request.POST.get("taetigkeit") or "")[:300], zeitpunkt=zeitpunkt, mobil=True)
            text = "Stoppuhr läuft"
            if gestoppt:
                text = f"Vorherige Uhr gestoppt ({zeit_services._de(gestoppt.stunden)} h) – neue läuft"
            return e, {"id": e.pk, "text": text, "uhr": _uhr_json(e)}
        if aktion == "stopp":
            e = zeit_services.stoppuhr_stoppen(request.user, zeitpunkt=zeitpunkt, taetigkeit=(request.POST.get("taetigkeit") or "").strip() or None)
            if not e:
                return None, {"id": None, "text": "Es lief keine Stoppuhr", "uhr": {"laeuft": False}}
            return e, {"id": e.pk, "text": f"Gestoppt: {zeit_services._de(e.stunden)} h", "uhr": {"laeuft": False}}
        raise Ungueltig("Unbekannte Aktion.")

    return annehmen(request, "stoppuhr", erzeugen)


@require_GET
def api_status(request):
    """Aktueller Stand für die Startseite (Stoppuhr), z. B. nach dem Synchronisieren."""
    uhr = zeit_services.laufende_uhr(request.user) if hat_recht(request.user, "stunden.eigene") else None
    return JsonResponse({"uhr": _uhr_json(uhr), "zeit": timezone.now().isoformat()})


# ---------------------------------------------------------------------------
# PWA: Manifest, Service Worker, Offline-Seite (unter der Wurzel eingebunden)
# ---------------------------------------------------------------------------

SHELL_STATIC = [
    "css/app.css",
    "js/app.js",
    "vendor/htmx.min.js",
    "vendor/alpine.min.js",
    "vendor/fonts/inter-latin-wght-normal.woff2",
    "img/icon.svg",
    "img/icon-192.png",
    "zeiterfassung/zeiten.css",
    "zeiterfassung/zeiten.js",
    "mobil/mobil.css",
    "mobil/sync-kern.js",
    "mobil/baustelle.js",
    "mobil/skizze.js",
]


def _shell_urls():
    urls = []
    for pfad in SHELL_STATIC:
        try:
            urls.append(static(pfad))
        except ValueError:
            # Datei fehlt im Manifest (z. B. vor collectstatic) – überspringen
            continue
    return urls


def _version(urls):
    h = hashlib.sha256()
    h.update(b"v3")
    for u in urls:
        h.update(u.encode())
        if settings.DEBUG:
            pfad = finders.find(u.replace(settings.STATIC_URL, "", 1))
            if pfad:
                try:
                    with open(pfad, "rb") as f:
                        h.update(hashlib.sha256(f.read()).digest())
                except OSError:
                    pass
    return h.hexdigest()[:12]


def _medien_praefix():
    """Pfad-Präfix der hochgeladenen Dateien (MEDIA_URL, auch wenn als volle URL angegeben)."""
    from urllib.parse import urlsplit

    pfad = urlsplit(settings.MEDIA_URL or "/dateien/").path or "/dateien/"
    pfad = "/" + pfad.strip("/") + "/"
    return pfad


@never_cache
def service_worker(request):
    urls = _shell_urls()
    antwort = render(
        request,
        "mobil/sw.js",
        {
            "version": _version(urls),
            "shell_urls": json.dumps(urls + ["/offline/"]),
            "sync_kern": static("mobil/sync-kern.js"),
            "media_url": _medien_praefix(),
        },
        content_type="application/javascript; charset=utf-8",
    )
    antwort["Service-Worker-Allowed"] = "/"
    return antwort


def manifest(request):
    from apps.core.models import Firma

    name = Firma.aktuell().name
    daten = {
        "name": f"{name} · Baustelle",
        "short_name": "Baustelle",
        "description": "Projekte, Fotos, Skizzen, Aufmaß und Zeiten direkt von der Baustelle.",
        "lang": "de",
        "dir": "ltr",
        "start_url": reverse("mobil:start") + "?quelle=app",
        "scope": "/",
        "id": "/m/",
        "display": "standalone",
        "orientation": "portrait",
        "background_color": "#f5f3ee",
        "theme_color": "#2f4a3f",
        "icons": [
            {"src": static("img/icon-192.png"), "sizes": "192x192", "type": "image/png", "purpose": "any"},
            {"src": static("img/icon-512.png"), "sizes": "512x512", "type": "image/png", "purpose": "any"},
            {"src": static("img/icon-512.png"), "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
            {"src": static("img/icon.svg"), "sizes": "any", "type": "image/svg+xml"},
        ],
        "shortcuts": [
            {"name": "Heute", "url": reverse("mobil:start"), "icons": [{"src": static("img/icon-192.png"), "sizes": "192x192"}]},
            {"name": "Zeiten", "url": reverse("zeiterfassung:start"), "icons": [{"src": static("img/icon-192.png"), "sizes": "192x192"}]},
        ],
    }
    return HttpResponse(json.dumps(daten, ensure_ascii=False, indent=2), content_type="application/manifest+json; charset=utf-8")


def offline(request):
    from apps.core.models import Firma

    return render(request, "mobil/offline.html", {"firma_name": Firma.aktuell().name})


def nicht_gefunden(request):
    raise Http404
