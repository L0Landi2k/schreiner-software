from datetime import date, timedelta

from django.contrib import messages
from django.core.exceptions import PermissionDenied
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_POST

from apps.core.rechte import hat_recht, recht_erforderlich
from apps.projekte.models import Projekt

from . import services
from .forms import TerminForm
from .models import KalenderAbo, Termin


def _datum(wert, standard=None):
    try:
        return date.fromisoformat(wert) if wert else (standard or timezone.localdate())
    except ValueError:
        return standard or timezone.localdate()


def _zurueck(request):
    ziel = request.POST.get("next") or request.GET.get("next")
    if ziel and url_has_allowed_host_and_scheme(ziel, allowed_hosts={request.get_host()}):
        return ziel
    return reverse("kalender:start")


@recht_erforderlich("kalender.sehen")
def start(request):
    ansicht = request.GET.get("ansicht", "woche")
    tag = _datum(request.GET.get("datum"))
    heute = timezone.localdate()
    nur_monteure = request.GET.get("nur") == "monteure"
    ctx = {
        "titel": "Teamkalender",
        "ansicht": ansicht,
        "tag": tag,
        "heute": heute,
        "nur_monteure": nur_monteure,
        "darf_bearbeiten": hat_recht(request.user, "kalender.bearbeiten"),
        "neu_oeffnen": request.GET.get("neu") == "1" and hat_recht(request.user, "kalender.bearbeiten"),
        "arten": Termin.Art.choices,
    }
    if ansicht == "monat":
        m = services.monatsansicht(tag.year, tag.month)
        ctx.update({"m": m, "vorige": m["vorher"], "naechste": m["nachher"], "zeitraum_text": _monat_de(m["erster"])})
    elif ansicht == "liste":
        meine = request.GET.get("nur") == "meine"
        ctx.update({
            "agenda": services.agenda(tag, tage=28, benutzer=request.user if meine else None),
            "vorige": tag - timedelta(days=28),
            "naechste": tag + timedelta(days=28),
            "zeitraum_text": f"ab {tag:%d.%m.%Y}",
            "nur_meine": meine,
        })
    else:
        ansicht = "woche"
        montag = tag - timedelta(days=tag.weekday())
        plan = services.wochenplan(montag, nur_monteure=nur_monteure)
        ctx.update({
            "ansicht": ansicht,
            "plan": plan,
            "montag": montag,
            "vorige": montag - timedelta(days=7),
            "naechste": montag + timedelta(days=7),
            "zeitraum_text": f"KW {montag.isocalendar()[1]} · {montag:%d.%m.} – {montag + timedelta(days=6):%d.%m.%Y}",
            "ist_aktuell": montag <= heute <= montag + timedelta(days=6),
        })
    return render(request, "kalender/start.html", ctx)


MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]


def _monat_de(d):
    return f"{MONATE[d.month - 1]} {d.year}"


def _konflikte(form, termin=None):
    if not form.is_valid():
        return []
    d = form.cleaned_data
    ids = [u.pk for u in d.get("teilnehmer") or []]
    return services.ueberschneidungen(d.get("beginn"), d.get("ende"), ids, ausser_pk=termin.pk if termin else None, art=d.get("art"))


def _dialog(request, termin=None):
    if not hat_recht(request.user, "kalender.bearbeiten"):
        if termin:
            return render(request, "kalender/_termin_ansicht.html", {"t": termin})
        raise PermissionDenied
    konflikte = []
    if request.method == "POST":
        form = TerminForm(request.POST, termin=termin)
        if form.is_valid():
            konflikte = _konflikte(form, termin)
            if not konflikte or request.POST.get("trotzdem"):
                t = form.speichern(request.user)
                if konflikte:
                    messages.warning(request, f"„{t.titel}“ gespeichert – trotz {len(konflikte)} Überschneidung{'en' if len(konflikte) != 1 else ''}.")
                else:
                    messages.success(request, f"Termin „{t.titel}“ gespeichert.")
                return _fertig(request)
    else:
        initial = None
        if not termin:
            tag = _datum(request.GET.get("datum"))
            initial = {"datum_von": tag, "datum_bis": tag, "zeit_von": "07:30", "zeit_bis": "16:00", "art": request.GET.get("art") or Termin.Art.MONTAGE}
            if request.GET.get("benutzer"):
                initial["teilnehmer"] = [request.GET["benutzer"]]
            if request.GET.get("projekt"):
                p = Projekt.objects.filter(pk=request.GET["projekt"]).first()
                if p:
                    initial.update({"projekt": p.pk, "titel": f"{Termin.Art(initial['art']).label}: {p.titel}", "ort": p.objekt_adresse})
        form = TerminForm(initial=initial, termin=termin) if initial is not None else TerminForm(termin=termin)
    pid = form["projekt"].value()
    projekt = Projekt.objects.select_related("kunde").filter(pk=pid).first() if pid else None
    gewaehlt = [str(x) for x in (form["teilnehmer"].value() or [])]
    ctx = {
        "form": form,
        "termin": termin,
        "konflikte": konflikte,
        "projekt_wahl": projekt,
        "gewaehlt": gewaehlt,
        "benutzer": form.fields["teilnehmer"].queryset,
        "next": request.GET.get("next") or request.POST.get("next") or "",
    }
    return render(request, "kalender/_termin_dialog.html", ctx)


def _fertig(request):
    if request.headers.get("HX-Request"):
        antwort = HttpResponse("")
        antwort["HX-Refresh"] = "true"
        return antwort
    return redirect(_zurueck(request))


@recht_erforderlich("kalender.sehen")
def termin_neu(request):
    return _dialog(request)


@recht_erforderlich("kalender.sehen")
def termin_bearbeiten(request, pk):
    termin = get_object_or_404(Termin.objects.select_related("projekt").prefetch_related("teilnehmer"), pk=pk)
    return _dialog(request, termin)


@require_POST
@recht_erforderlich("kalender.bearbeiten")
def termin_loeschen(request, pk):
    termin = get_object_or_404(Termin, pk=pk)
    titel = termin.titel
    termin.delete()
    messages.success(request, f"Termin „{titel}“ gelöscht.")
    return _fertig(request)


@require_POST
@recht_erforderlich("kalender.sehen")
def pruefen(request):
    """Live-Prüfung im Dialog: zeigt Überschneidungen, während man plant."""
    termin = None
    if request.POST.get("termin_id"):
        termin = Termin.objects.filter(pk=request.POST["termin_id"]).first()
    form = TerminForm(request.POST, termin=termin)
    konflikte = _konflikte(form, termin)
    return render(request, "kalender/_konflikte.html", {"konflikte": konflikte, "live": True})


@recht_erforderlich("kalender.sehen")
def abo(request):
    abo_obj = KalenderAbo.fuer(request.user)
    if request.method == "POST":
        abo_obj.neu_erzeugen()
        messages.success(request, "Neuer Abo-Link erzeugt. Der alte Link funktioniert nicht mehr.")
        return redirect("kalender:abo")
    url = request.build_absolute_uri(reverse("kalender:abo_feed", args=[abo_obj.token]))
    ctx = {
        "titel": "Kalender abonnieren",
        "abo": abo_obj,
        "url": url,
        "url_alle": url + "?umfang=alle",
        "webcal": url.replace("https://", "webcal://").replace("http://", "webcal://"),
    }
    return render(request, "kalender/abo.html", ctx)


def abo_feed(request, token):
    """ICS-Feed ohne Anmeldung – geschützt durch das geheime Token im Link."""
    abo_obj = KalenderAbo.objects.select_related("benutzer").filter(token=token).first()
    if not abo_obj or not abo_obj.benutzer.is_active or not hat_recht(abo_obj.benutzer, "kalender.sehen"):
        raise Http404
    umfang = "alle" if request.GET.get("umfang") == "alle" else "meine"
    termine = services.feed_termine(abo_obj.benutzer, umfang)
    KalenderAbo.objects.filter(pk=abo_obj.pk).update(zuletzt_abgerufen=timezone.now())
    text = services.ics_feed(abo_obj.benutzer, termine, host=request.get_host().split(":")[0], basis_url=request.build_absolute_uri("/").rstrip("/"))
    antwort = HttpResponse(text, content_type="text/calendar; charset=utf-8")
    antwort["Content-Disposition"] = 'inline; filename="teamkalender.ics"'
    antwort["Cache-Control"] = "no-cache"
    return antwort
