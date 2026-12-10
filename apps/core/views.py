import mimetypes
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.contrib import messages
from django.contrib.auth import views as auth_views
from django.core.exceptions import PermissionDenied
from django.db.models import Count, Q, Sum
from django.http import FileResponse, Http404, HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_POST

from . import suche as suchmodul
from .rechte import hat_recht


class AnmeldenView(auth_views.LoginView):
    template_name = "core/login.html"
    redirect_authenticated_user = True


def abmelden(request):
    from django.contrib.auth import logout

    if request.method != "POST":
        # Abmelden nur per Formular, damit ein Link oder Vorabruf niemanden abmeldet
        return redirect("core:start" if request.user.is_authenticated else "core:login")
    logout(request)
    # Die Anmeldeseite leert damit die Offline-Kopien von Seiten und Fotos im Browser.
    return redirect(reverse("core:login") + "?abgemeldet=1")


def gesund(request):
    return HttpResponse("ok", content_type="text/plain")


def platzhalter(request, *args, **kwargs):
    return render(request, "core/platzhalter.html", {"titel": "In Arbeit"})


def start(request):
    """Startseite: was heute wichtig ist."""
    from apps.belege.models import Beleg
    from apps.kalender.models import Termin
    from apps.projekte.models import Projekt

    user = request.user
    heute = timezone.localdate()
    stunde = timezone.localtime().hour
    ctx = {"heute": heute, "gruss": "Guten Morgen" if stunde < 11 else "Guten Tag" if stunde < 18 else "Guten Abend"}

    if hat_recht(user, "projekte.sehen"):
        projekte = Projekt.objects.select_related("kunde")
        if user.rolle == "monteur" and not hat_recht(user, "stunden.alle"):
            projekte = projekte.filter(Q(monteure=user) | Q(verantwortlich=user)).distinct()
        ctx["anfragen"] = projekte.filter(status=Projekt.Status.ANFRAGE).order_by("-angelegt")[:6]
        ctx["anzahl_anfragen"] = projekte.filter(status=Projekt.Status.ANFRAGE).count()
        ctx["laufend"] = projekte.filter(status__in=Projekt.LAUFENDE_STATUS).order_by("montage_von", "-geaendert")[:8]
        ctx["anzahl_laufend"] = projekte.filter(status__in=Projekt.LAUFENDE_STATUS).count()
        ctx["zuletzt"] = projekte.order_by("-geaendert")[:5]

    if hat_recht(user, "belege.sehen"):
        offene_angebote = Beleg.objects.filter(typ=Beleg.Typ.ANGEBOT, status=Beleg.Status.OFFEN)
        ctx["angebote_summe"] = offene_angebote.aggregate(s=Sum("netto"))["s"] or 0
        ctx["anzahl_angebote"] = offene_angebote.count()
        ctx["nachfassen"] = (
            offene_angebote.filter(datum__lte=heute - timedelta(days=14))
            .filter(Q(nachgefasst_am__isnull=True) | Q(nachgefasst_am__lte=heute - timedelta(days=14)))
            .select_related("kunde", "projekt")
            .order_by("datum")[:6]
        )
        offene_rechnungen = Beleg.objects.filter(typ__in=Beleg.RECHNUNGSTYPEN, status=Beleg.Status.OFFEN)
        ctx["rechnungen_summe"] = offene_rechnungen.aggregate(s=Sum("brutto"))["s"] or 0
        ctx["anzahl_rechnungen"] = offene_rechnungen.count()
        ctx["ueberfaellig"] = [r for r in offene_rechnungen.select_related("kunde") if r.ist_ueberfaellig][:6]

    if hat_recht(user, "kalender.sehen"):
        termine = Termin.objects.filter(beginn__date__gte=heute, beginn__date__lte=heute + timedelta(days=7)).prefetch_related("teilnehmer").select_related("projekt")
        ctx["termine"] = termine[:8]
        ctx["meine_termine_heute"] = [t for t in termine if t.beginn.date() == heute and user in t.teilnehmer.all()]

    if hat_recht(user, "posteingang.sehen"):
        try:
            from apps.posteingang.services import zu_pruefen_anzahl

            ctx["posteingang_pruefen"] = zu_pruefen_anzahl()
        except Exception:  # Posteingang optional
            ctx["posteingang_pruefen"] = None

    if hat_recht(user, "stunden.eigene"):
        from apps.zeiterfassung.models import Zeiteintrag

        woche_start = heute - timedelta(days=heute.weekday())
        ctx["stunden_woche"] = Zeiteintrag.objects.filter(mitarbeiter=user, datum__gte=woche_start).aggregate(s=Sum("stunden"))["s"] or 0
        ctx["laufende_uhr"] = Zeiteintrag.objects.filter(mitarbeiter=user, laeuft=True).select_related("projekt").first()

    if hat_recht(user, "einstellungen.bearbeiten"):
        schritte = _erste_schritte()
        if not all(s["erledigt"] for s in schritte):
            ctx["erste_schritte"] = schritte
            ctx["schritte_erledigt"] = sum(s["erledigt"] for s in schritte)

    return render(request, "core/start.html", ctx)


def _erste_schritte():
    """Einrichtung nach dem ersten Start; die Karte verschwindet, sobald alles erledigt ist."""
    from apps.belege.services import firma_hat_platzhalter
    from apps.kalkulation.models import KalkulationsEinstellungen
    from apps.kunden.models import Kunde
    from apps.posteingang.models import Postfach

    from .models import Benutzer

    return [
        {"titel": "Firmendaten eintragen", "text": "Anschrift, Steuernummer, Bank und Logo für Angebote und Rechnungen",
         "url": reverse("core:einstellungen_firma"), "icon": "building-2", "erledigt": not firma_hat_platzhalter()},
        {"titel": "Kalkulationssätze prüfen", "text": "Stundensätze, Zuschläge, Wagnis und Gewinn",
         "url": reverse("core:einstellungen_kalkulation"), "icon": "calculator", "erledigt": bool(KalkulationsEinstellungen.aktuell().geaendert_von_id)},
        {"titel": "Mitarbeiter anlegen", "text": "Zugänge für Büro, Werkstatt und Monteure",
         "url": reverse("core:benutzer"), "icon": "user-plus", "erledigt": Benutzer.objects.filter(is_active=True).count() > 1},
        {"titel": "Kunden übernehmen", "text": "Alte Kundenliste aus Excel oder Outlook importieren",
         "url": reverse("kunden:import"), "icon": "file-spreadsheet", "erledigt": Kunde.objects.exists()},
        {"titel": "Postfach verbinden", "text": "Microsoft 365 für Posteingang, Lieferscheine und Rechnungen",
         "url": reverse("posteingang:einstellungen"), "icon": "mail", "erledigt": Postfach.objects.filter(aktiv=True).exists()},
        {"titel": "KI einschalten", "text": "Claude-API-Schlüssel in der Datei .env eintragen, Budget prüfen",
         "url": reverse("core:einstellungen_ki"), "icon": "sparkles", "erledigt": bool(settings.ANTHROPIC_API_KEY)},
    ]


def _treffer_filter(user):
    """Liefert eine Prüffunktion: Treffer nur zeigen, wenn der Benutzer das Projekt sehen darf.

    Ohne ``projekte.alle`` sind Kunden nur über ein sichtbares Projekt sichtbar, Dateien nur ohne
    vertrauliche Kategorie und nur im sichtbaren Projekt.
    """
    from apps.projekte.zugriff import alle_sichtbar, sichtbare_projekte

    if alle_sichtbar(user):
        return lambda t: True
    from apps.projekte.models import Dokument

    projekte = set(sichtbare_projekte(user).values_list("pk", flat=True))
    kunden = set(sichtbare_projekte(user).values_list("kunde_id", flat=True))
    vertraulich = set() if hat_recht(user, "belege.sehen") else set(
        Dokument.objects.filter(kategorie__in=VERTRAULICHE_KATEGORIEN).values_list("pk", flat=True)
    )

    def pruefen(t):
        if t.typ == "kunde":
            return t.objekt_id in kunden
        if t.typ == "projekt":
            return t.objekt_id in projekte
        if t.typ == "dokument" and t.objekt_id in vertraulich:
            return False
        return t.projekt_id is None or t.projekt_id in projekte

    return pruefen


def suche(request):
    begriff = request.GET.get("q", "").strip()
    treffer = suchmodul.suchen(begriff, limit=60) if begriff else []
    # Ohne Rechte keine Belege/Kalkulationen anzeigen
    sichtbar = _treffer_filter(request.user)
    erlaubt = []
    for t in treffer:
        if t.typ in ("beleg",) and not hat_recht(request.user, "belege.sehen"):
            continue
        if t.typ == "kalkulation" and not hat_recht(request.user, "kalkulation.sehen"):
            continue
        if t.typ in ("mail", "lieferschein") and not hat_recht(request.user, "posteingang.sehen"):
            continue
        if t.typ == "material" and not hat_recht(request.user, "stammdaten.pflegen"):
            continue
        if not sichtbar(t):
            continue
        erlaubt.append(t)
    gruppen = suchmodul.gruppiert(erlaubt)
    vorlage = "core/_suche_dropdown.html" if request.headers.get("HX-Request") and request.GET.get("dropdown") else "core/suche.html"
    return render(request, vorlage, {"begriff": begriff, "gruppen": gruppen, "anzahl": len(erlaubt)})


INLINE_TYPEN = {"application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "text/plain", "video/mp4", "video/quicktime"}

VERTRAULICHE_KATEGORIEN = {"angebot", "auftragsbestaetigung", "rechnung", "eingangsrechnung", "lieferantenangebot", "lieferanten_ab", "bestellung"}


def datei_ausliefern(request, pfad):
    """Dateien nur für angemeldete Benutzer mit passendem Recht ausliefern."""
    from apps.projekte.models import Dokument

    pfad = pfad.lstrip("/")
    ziel = (Path(settings.MEDIA_ROOT) / pfad).resolve()
    wurzel = Path(settings.MEDIA_ROOT).resolve()
    if ziel == wurzel / "plattform" or (wurzel / "plattform") in ziel.parents:
        raise Http404  # Dateien des Server-Betriebs nur über /api/v1/dateien/ (Rechte und Betrieb geprüft)
    if not str(ziel).startswith(str(Path(settings.MEDIA_ROOT).resolve())) or not ziel.exists():
        raise Http404
    dok = Dokument.objects.filter(datei=pfad).first()
    if dok:
        if dok.kategorie in VERTRAULICHE_KATEGORIEN and not hat_recht(request.user, "belege.sehen"):
            raise PermissionDenied
        if not (hat_recht(request.user, "projekte.sehen") or hat_recht(request.user, "posteingang.sehen")):
            raise PermissionDenied
    elif not pfad.startswith("firma/") and not hat_recht(request.user, "projekte.sehen"):
        raise PermissionDenied
    if dok and dok.projekt_id:
        from apps.projekte.zugriff import darf_projekt_sehen

        if not darf_projekt_sehen(request.user, dok.projekt):
            raise Http404
    typ = mimetypes.guess_type(str(ziel))[0] or "application/octet-stream"
    # Nur harmlose Formate im Browser anzeigen; HTML, SVG, Skripte usw. immer als Download,
    # damit hochgeladene Dateien keinen Code im Namen der Plattform ausführen können.
    inline = typ in INLINE_TYPEN and not request.GET.get("download")
    antwort = FileResponse(open(ziel, "rb"), content_type=typ if inline else "application/octet-stream", as_attachment=not inline, filename=ziel.name)
    antwort["X-Content-Type-Options"] = "nosniff"
    antwort["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; plugin-types application/pdf"
    return antwort


@require_POST
def suchindex_neu(request):
    if not hat_recht(request.user, "einstellungen.bearbeiten"):
        raise PermissionDenied
    anzahl = suchmodul.alles_neu_indexieren()
    messages.success(request, f"Suchindex neu aufgebaut: {anzahl} Einträge.")
    return redirect("core:einstellungen")


def schlagworte_json(request):
    from .models import Schlagwort

    q = request.GET.get("q", "")
    qs = Schlagwort.objects.filter(name__icontains=q).annotate(n=Count("kunde") + Count("projekt")).order_by("-n")[:15]
    return JsonResponse({"ergebnisse": [s.name for s in qs]})
