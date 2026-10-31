import csv
from datetime import date, timedelta
from decimal import Decimal

from django.contrib import messages
from django.core.exceptions import PermissionDenied
from django.db.models import Count, Max, Q, Sum
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_POST

from apps.core.models import Benutzer
from apps.core.rechte import hat_recht, recht_erforderlich
from apps.projekte.models import Dokument, Projekt

from . import services
from .forms import MaterialbelegForm, MaterialbelegOhnePreisForm, StoppuhrForm, WartungsauftragForm, WartungsvertragForm, ZeiteintragForm
from .models import Materialbeleg, Wartungsvertrag, Zeiteintrag

D = Decimal


# ---------------------------------------------------------------------------
# Hilfen
# ---------------------------------------------------------------------------


def _ist_htmx(request):
    return bool(request.headers.get("HX-Request"))


def _neu_laden(request, ziel=None):
    """Nach erfolgreichem Speichern: HTMX lädt die Seite neu, sonst Weiterleitung."""
    if _ist_htmx(request):
        antwort = HttpResponse("")
        if ziel:
            antwort["HX-Redirect"] = ziel
        else:
            antwort["HX-Refresh"] = "true"
        return antwort
    return redirect(ziel or reverse("zeiterfassung:start"))


def _weiter(request, standard):
    ziel = request.POST.get("next") or request.GET.get("next")
    if ziel and url_has_allowed_host_and_scheme(ziel, allowed_hosts={request.get_host()}):
        return ziel
    return standard


def _reiter(request, aktiv):
    user = request.user
    reiter = [("woche", "Meine Woche", reverse("zeiterfassung:start"), "clock")]
    if hat_recht(user, "stunden.alle"):
        reiter.append(("team", "Team", reverse("zeiterfassung:team"), "users"))
        reiter.append(("projekte", "Soll / Ist", reverse("zeiterfassung:projekte"), "chart-column"))
    if hat_recht(user, "stunden.abrechnen"):
        reiter.append(("wartung", "Wartung", reverse("zeiterfassung:wartung"), "wrench"))
    return [{"key": k, "titel": t, "url": u, "icon": i, "aktiv": k == aktiv} for k, t, u, i in reiter]


def _darf_eintrag(user, eintrag):
    if eintrag.mitarbeiter_id == user.pk:
        return hat_recht(user, "stunden.eigene")
    return hat_recht(user, "stunden.alle")


def stunden_text(wert):
    text = f"{D(wert or 0):.2f}".replace(".", ",")
    return text.rstrip("0").rstrip(",") if "," in text else text


def _projekt_label(p):
    return f"{p.nummer} · {p.titel}"


def projekt_json(p):
    return {
        "id": p.pk,
        "nummer": p.nummer,
        "titel": p.titel,
        "label": _projekt_label(p),
        "kunde": str(p.kunde),
        "adresse": p.objekt_adresse,
        "art": p.get_art_display(),
        "status": p.get_status_display(),
    }


def projekte_fuer_auswahl(user, begriff="", limit=12):
    from apps.projekte.zugriff import sichtbare_projekte

    qs = sichtbare_projekte(user, Projekt.objects.select_related("kunde"))
    if begriff:
        for wort in begriff.split():
            qs = qs.filter(
                Q(nummer__icontains=wort)
                | Q(titel__icontains=wort)
                | Q(kunde__nachname__icontains=wort)
                | Q(kunde__vorname__icontains=wort)
                | Q(kunde__firma__icontains=wort)
                | Q(objekt_strasse__icontains=wort)
                | Q(objekt_ort__icontains=wort)
                | Q(objekt_bezeichnung__icontains=wort)
                | Q(externe_referenz__icontains=wort)
            )
        qs = qs.order_by("-geaendert")
        offene = [p for p in qs.filter(status__in=Projekt.OFFENE_STATUS)[:limit]]
        if len(offene) < limit:
            rest = qs.exclude(status__in=Projekt.OFFENE_STATUS)[: limit - len(offene)]
            offene.extend(rest)
        return offene
    # Ohne Suchbegriff: zuletzt selbst gebuchte und zugewiesene offene Projekte
    zuletzt_ids = list(
        Zeiteintrag.objects.filter(mitarbeiter=user, projekt__isnull=False, projekt__status__in=Projekt.OFFENE_STATUS)
        .values("projekt").annotate(z=Max("angelegt")).order_by("-z").values_list("projekt", flat=True)[:6]
    )
    ergebnis = list(Projekt.objects.select_related("kunde").filter(pk__in=zuletzt_ids))
    ergebnis.sort(key=lambda p: zuletzt_ids.index(p.pk))
    zugewiesen = (
        Projekt.objects.select_related("kunde")
        .filter(Q(monteure=user) | Q(verantwortlich=user), status__in=Projekt.LAUFENDE_STATUS)
        .exclude(pk__in=zuletzt_ids).distinct().order_by("-geaendert")[:6]
    )
    ergebnis.extend(zugewiesen)
    if len(ergebnis) < limit:
        weitere = (
            Projekt.objects.select_related("kunde").filter(status__in=Projekt.LAUFENDE_STATUS)
            .exclude(pk__in=[p.pk for p in ergebnis]).order_by("-geaendert")[: limit - len(ergebnis)]
        )
        ergebnis.extend(weitere)
    return ergebnis[:limit]


def projekt_suche(request):
    if not (hat_recht(request.user, "projekte.sehen") or hat_recht(request.user, "stunden.eigene")):
        raise PermissionDenied
    begriff = request.GET.get("q", "").strip()
    projekte = projekte_fuer_auswahl(request.user, begriff)
    return JsonResponse({"ergebnisse": [projekt_json(p) for p in projekte], "begriff": begriff})


# ---------------------------------------------------------------------------
# Meine Woche
# ---------------------------------------------------------------------------


def _projekt_aus_parameter(wert):
    try:
        return Projekt.objects.select_related("kunde").filter(pk=int(wert)).first()
    except (TypeError, ValueError):
        return None


@recht_erforderlich("stunden.eigene")
def start(request):
    # Aus der Projektakte: ?abrechnen=<pk> öffnet die Abrechnung, ?projekt=<pk> wählt das Projekt vor
    if request.GET.get("abrechnen"):
        ziel = _projekt_aus_parameter(request.GET.get("abrechnen"))
        if ziel and hat_recht(request.user, "stunden.abrechnen"):
            return redirect("zeiterfassung:abrechnen", pk=ziel.pk)
        if ziel and hat_recht(request.user, "stunden.alle"):
            return redirect("zeiterfassung:projekt", pk=ziel.pk)
        messages.error(request, "Für die Abrechnung fehlt die Berechtigung." if ziel else "Projekt nicht gefunden.")
    vorwahl = _projekt_aus_parameter(request.GET.get("projekt")) if request.GET.get("projekt") else None
    montag = services.woche_aus_parameter(request.GET.get("woche"))
    daten = services.woche(request.user, montag)
    uhr = services.laufende_uhr(request.user)
    heute = timezone.localdate()
    max_tag = max([t["summe"] for t in daten["tage"]] + [D("8")])
    for t in daten["tage"]:
        t["balken"] = int(t["summe"] / max_tag * 100) if max_tag else 0
    ctx = {
        "titel": "Meine Woche",
        "reiter": _reiter(request, "woche"),
        "w": daten,
        "uhr": uhr,
        "uhr_lang": uhr and services.lange_laufzeit(uhr),
        "kw": montag.isocalendar()[1],
        "vorige": montag - timedelta(days=7),
        "naechste": montag + timedelta(days=7),
        "ist_aktuelle_woche": services.wochenanfang(heute) == montag,
        "heute": heute,
        "bereiche": Zeiteintrag.Bereich.choices,
        "monatssumme": Zeiteintrag.objects.filter(mitarbeiter=request.user, datum__year=heute.year, datum__month=heute.month, laeuft=False).aggregate(s=Sum("stunden"))["s"] or D("0"),
        "vorwahl": vorwahl,
        "vorwahl_stunden": (
            Zeiteintrag.objects.filter(projekt=vorwahl, mitarbeiter=request.user, laeuft=False).aggregate(s=Sum("stunden"))["s"] or D("0")
        ) if vorwahl else None,
        "neu_url": reverse("zeiterfassung:neu") + (f"?projekt={vorwahl.pk}" if vorwahl else ""),
    }
    return render(request, "zeiterfassung/start.html", ctx)


def _eintrag_formular(request, eintrag=None):
    user = request.user
    darf_alle = hat_recht(user, "stunden.alle")
    darf_abrechnen = hat_recht(user, "stunden.abrechnen")
    gesperrt = bool(eintrag and eintrag.ist_abgerechnet)
    if request.method == "POST" and not gesperrt:
        form = ZeiteintragForm(request.POST, instance=eintrag, user=user, darf_alle=darf_alle, darf_abrechnen=darf_abrechnen)
        if form.is_valid():
            neu = form.save()
            messages.success(request, f"{stunden_text(neu.stunden)} h gebucht." if not eintrag else "Eintrag gespeichert.")
            return _neu_laden(request, _weiter(request, None))
    else:
        initial = {}
        if not eintrag:
            initial["datum"] = request.GET.get("datum") or timezone.localdate().isoformat()
            if request.GET.get("projekt"):
                initial["projekt"] = request.GET.get("projekt")
            letzter = Zeiteintrag.objects.filter(mitarbeiter=user, laeuft=False).order_by("-angelegt").first()
            initial["bereich"] = letzter.bereich if letzter else Zeiteintrag.Bereich.WERKSTATT
            # Vorschlag: Beginn = Ende des letzten Eintrags am Tag
            try:
                tag = date.fromisoformat(initial["datum"])
            except ValueError:
                tag = timezone.localdate()
                initial["datum"] = tag.isoformat()
            am_tag = Zeiteintrag.objects.filter(mitarbeiter=user, datum=tag, ende__isnull=False).order_by("-ende").first()
            if am_tag:
                initial["beginn"] = am_tag.ende.strftime("%H:%M")
            if darf_alle:
                initial["mitarbeiter"] = request.GET.get("mitarbeiter") or user.pk
        form = ZeiteintragForm(instance=eintrag, initial=initial, user=user, darf_alle=darf_alle, darf_abrechnen=darf_abrechnen)

    projekt = None
    pid = form["projekt"].value()
    if pid:
        projekt = Projekt.objects.select_related("kunde").filter(pk=pid).first()
    ctx = {
        "form": form,
        "eintrag": eintrag,
        "gesperrt": gesperrt,
        "projekt_wahl": projekt,
        "next": _weiter(request, ""),
        "titel": "Eintrag bearbeiten" if eintrag else "Zeit buchen",
        "reiter": _reiter(request, "woche"),
    }
    vorlage = "zeiterfassung/_eintrag_dialog.html" if _ist_htmx(request) else "zeiterfassung/eintrag_form.html"
    return render(request, vorlage, ctx)


@recht_erforderlich("stunden.eigene")
def neu(request):
    return _eintrag_formular(request)


@recht_erforderlich("stunden.eigene")
def bearbeiten(request, pk):
    eintrag = get_object_or_404(Zeiteintrag.objects.select_related("projekt", "mitarbeiter"), pk=pk)
    if not _darf_eintrag(request.user, eintrag):
        raise PermissionDenied
    return _eintrag_formular(request, eintrag)


@require_POST
@recht_erforderlich("stunden.eigene")
def loeschen(request, pk):
    eintrag = get_object_or_404(Zeiteintrag, pk=pk)
    if not _darf_eintrag(request.user, eintrag):
        raise PermissionDenied
    if eintrag.ist_abgerechnet:
        messages.error(request, "Abgerechnete Stunden können nicht gelöscht werden.")
    else:
        eintrag.delete()
        messages.success(request, "Eintrag gelöscht.")
    return _neu_laden(request, _weiter(request, None))


@require_POST
@recht_erforderlich("stunden.eigene")
def stoppuhr_start(request):
    form = StoppuhrForm(request.POST)
    form.is_valid()
    daten = form.cleaned_data if form.is_valid() else {}
    eintrag, gestoppt = services.stoppuhr_starten(
        request.user, projekt=daten.get("projekt"), bereich=daten.get("bereich") or Zeiteintrag.Bereich.WERKSTATT, taetigkeit=daten.get("taetigkeit", "")
    )
    if gestoppt:
        messages.success(request, f"Vorherige Uhr gestoppt ({stunden_text(gestoppt.stunden)} h). Neue Stoppuhr läuft.")
    else:
        messages.success(request, "Stoppuhr läuft.")
    return _neu_laden(request, _weiter(request, None))


@require_POST
@recht_erforderlich("stunden.eigene")
def stoppuhr_stopp(request):
    pause = request.POST.get("pause_minuten")
    try:
        pause = int(pause) if pause not in (None, "") else None
    except ValueError:
        pause = None
    eintrag = services.stoppuhr_stoppen(request.user, taetigkeit=request.POST.get("taetigkeit", "").strip() or None, pause_minuten=pause)
    if eintrag:
        text = f"Gestoppt: {stunden_text(eintrag.stunden)} h"
        if eintrag.projekt_id:
            text += f" auf {eintrag.projekt.nummer}"
        messages.success(request, text + ".")
    else:
        messages.error(request, "Es läuft keine Stoppuhr.")
    return _neu_laden(request, _weiter(request, None))


# ---------------------------------------------------------------------------
# Team
# ---------------------------------------------------------------------------


def _team_filter(request):
    heute = timezone.localdate()
    zeitraum = request.GET.get("zeitraum", "woche")
    bezug = request.GET.get("datum")
    try:
        bezug = date.fromisoformat(bezug) if bezug else heute
    except ValueError:
        bezug = heute
    if zeitraum == "monat":
        von = bezug.replace(day=1)
        bis = (von + timedelta(days=32)).replace(day=1) - timedelta(days=1)
        vorige = (von - timedelta(days=1)).replace(day=1)
        naechste = bis + timedelta(days=1)
    elif zeitraum == "frei":
        try:
            von = date.fromisoformat(request.GET.get("von", ""))
        except ValueError:
            von = services.wochenanfang(heute)
        try:
            bis = date.fromisoformat(request.GET.get("bis", ""))
        except ValueError:
            bis = von + timedelta(days=6)
        if bis < von:
            von, bis = bis, von
        vorige = naechste = None
    else:
        zeitraum = "woche"
        von = services.wochenanfang(bezug)
        bis = von + timedelta(days=6)
        vorige = von - timedelta(days=7)
        naechste = von + timedelta(days=7)
    qs = Zeiteintrag.objects.filter(datum__range=(von, bis)).select_related("mitarbeiter", "projekt", "projekt__kunde", "abgerechnet_in")
    mitarbeiter = request.GET.get("mitarbeiter")
    if mitarbeiter:
        qs = qs.filter(mitarbeiter_id=mitarbeiter)
    projekt = request.GET.get("projekt")
    if projekt:
        qs = qs.filter(projekt_id=projekt)
    bereich = request.GET.get("bereich")
    if bereich:
        qs = qs.filter(bereich=bereich)
    return {
        "qs": qs.order_by("datum", "mitarbeiter__first_name", "beginn"),
        "zeitraum": zeitraum,
        "von": von,
        "bis": bis,
        "vorige": vorige,
        "naechste": naechste,
        "f_mitarbeiter": mitarbeiter or "",
        "f_projekt": projekt or "",
        "f_bereich": bereich or "",
    }


@recht_erforderlich("stunden.alle")
def team(request):
    f = _team_filter(request)
    eintraege = list(f["qs"])
    tage = []
    tag = f["von"]
    while tag <= f["bis"] and len(tage) < 31:
        tage.append(tag)
        tag += timedelta(days=1)
    personen = {}
    for e in eintraege:
        p = personen.setdefault(e.mitarbeiter_id, {"benutzer": e.mitarbeiter, "summe": D("0"), "tage": {}, "laeuft": False})
        if e.laeuft:
            p["laeuft"] = True
            continue
        p["summe"] += e.stunden
        p["tage"][e.datum] = p["tage"].get(e.datum, D("0")) + e.stunden
    for p in personen.values():
        p["zellen"] = [p["tage"].get(t) for t in tage]
        p["anzahl_tage"] = len(p["tage"])
    zeilen = sorted(personen.values(), key=lambda p: p["benutzer"].anzeigename)
    projekt_wahl = Projekt.objects.select_related("kunde").filter(pk=f["f_projekt"]).first() if f["f_projekt"] else None
    query = request.GET.copy()
    ctx = {
        "titel": "Stunden Team",
        "reiter": _reiter(request, "team"),
        "f": f,
        "eintraege": eintraege,
        "tage": tage,
        "zeilen": zeilen,
        "gesamt": sum((p["summe"] for p in zeilen), D("0")),
        "matrix": f["zeitraum"] == "woche" or len(tage) <= 7,
        "mitarbeiter": Benutzer.objects.filter(is_active=True),
        "bereiche": Zeiteintrag.Bereich.choices,
        "projekt_wahl": projekt_wahl,
        "laufend": Zeiteintrag.objects.filter(laeuft=True).select_related("mitarbeiter", "projekt"),
        "csv_query": query.urlencode(),
        "heute": timezone.localdate(),
    }
    return render(request, "zeiterfassung/team.html", ctx)


@recht_erforderlich("stunden.alle")
def team_csv(request):
    f = _team_filter(request)
    antwort = HttpResponse(content_type="text/csv; charset=utf-8")
    antwort["Content-Disposition"] = f'attachment; filename="stunden_{f["von"]:%Y%m%d}-{f["bis"]:%Y%m%d}.csv"'
    antwort.write("﻿")
    w = csv.writer(antwort, delimiter=";")
    w.writerow(["Datum", "Mitarbeiter", "Beginn", "Ende", "Pause (min)", "Stunden", "Bereich", "Projekt", "Kunde", "Tätigkeit", "Abgerechnet"])
    for e in f["qs"]:
        if e.laeuft:
            continue
        w.writerow([
            e.datum.strftime("%d.%m.%Y"),
            e.mitarbeiter.anzeigename,
            e.beginn.strftime("%H:%M") if e.beginn else "",
            e.ende.strftime("%H:%M") if e.ende else "",
            e.pause_minuten,
            f"{e.stunden:.2f}".replace(".", ","),
            e.get_bereich_display(),
            e.projekt.nummer if e.projekt else "",
            str(e.projekt.kunde) if e.projekt else "",
            e.taetigkeit,
            "ja" if e.abgerechnet_in_id else "",
        ])
    return antwort


# ---------------------------------------------------------------------------
# Soll / Ist je Projekt
# ---------------------------------------------------------------------------


@recht_erforderlich("stunden.alle")
def projekte(request):
    filter_status = request.GET.get("status", "offen")
    qs = Projekt.objects.select_related("kunde").annotate(ist=Sum("zeiteintraege__stunden", filter=Q(zeiteintraege__laeuft=False)))
    if filter_status == "offen":
        qs = qs.filter(status__in=Projekt.OFFENE_STATUS)
    qs = qs.filter(Q(ist__gt=0) | Q(kalkulationen__isnull=False)).distinct().order_by("-geaendert")[:80]
    zeilen = []
    for p in qs:
        si = services.soll_ist(p)
        zeilen.append({"projekt": p, "si": si})
    zeilen.sort(key=lambda z: (-(z["si"]["prozent"] or 0) if z["si"]["hat_soll"] else 1, z["projekt"].nummer))
    ctx = {"titel": "Soll / Ist", "reiter": _reiter(request, "projekte"), "zeilen": zeilen, "filter_status": filter_status}
    return render(request, "zeiterfassung/projekte.html", ctx)


@recht_erforderlich("stunden.alle")
def projekt(request, pk):
    from apps.projekte.zugriff import projekt_oder_404

    p = projekt_oder_404(request.user, pk, Projekt.objects.select_related("kunde", "wartungsvertrag"))
    si = services.soll_ist(p)
    eintraege = list(p.zeiteintraege.select_related("mitarbeiter", "abgerechnet_in").order_by("-datum", "-beginn"))
    je_person = {}
    for e in eintraege:
        if e.laeuft:
            continue
        je_person.setdefault(e.mitarbeiter, D("0"))
        je_person[e.mitarbeiter] += e.stunden
    ctx = {
        "titel": f"Stunden {p.nummer}",
        "reiter": _reiter(request, "projekte"),
        "p": p,
        "si": si,
        "eintraege": eintraege,
        "je_person": sorted(je_person.items(), key=lambda x: -x[1]),
        "materialbelege": p.materialbelege.select_related("foto", "mitarbeiter") if hat_recht(request.user, "stunden.abrechnen") else None,
        "offen_stunden": sum((e.stunden for e in eintraege if not e.abgerechnet_in_id and not e.laeuft), D("0")),
    }
    return render(request, "zeiterfassung/projekt.html", ctx)


# ---------------------------------------------------------------------------
# Wartung
# ---------------------------------------------------------------------------


@recht_erforderlich("stunden.abrechnen")
def wartung(request):
    ansicht = request.GET.get("ansicht", "offen")
    qs = Projekt.objects.filter(art=Projekt.Art.WARTUNG).select_related("kunde", "wartungsvertrag")
    vertrag_id = request.GET.get("vertrag")
    if vertrag_id:
        qs = qs.filter(wartungsvertrag_id=vertrag_id)
    if ansicht == "abgerechnet":
        qs = qs.exclude(status__in=[Projekt.Status.ANFRAGE, Projekt.Status.ANGEBOT, Projekt.Status.AUFTRAG, Projekt.Status.FERTIGUNG, Projekt.Status.MONTAGE])
    else:
        ansicht = "offen"
        qs = qs.filter(status__in=[Projekt.Status.ANFRAGE, Projekt.Status.ANGEBOT, Projekt.Status.AUFTRAG, Projekt.Status.FERTIGUNG, Projekt.Status.MONTAGE])
    qs = qs.annotate(
        stunden_offen=Sum("zeiteintraege__stunden", filter=Q(zeiteintraege__abgerechnet_in__isnull=True, zeiteintraege__laeuft=False)),
        stunden_gesamt=Sum("zeiteintraege__stunden", filter=Q(zeiteintraege__laeuft=False)),
    ).order_by("-angelegt")
    projekte_liste = list(qs[:200])
    ids = [p.pk for p in projekte_liste]
    material = {
        z["projekt"]: z
        for z in Materialbeleg.objects.filter(projekt_id__in=ids, abgerechnet_in__isnull=True).values("projekt").annotate(n=Count("pk"), s=Sum("betrag_netto"))
    }
    from apps.kalender.models import Termin

    naechste = {}
    for t in Termin.objects.filter(projekt_id__in=ids, ende__gte=timezone.now()).order_by("beginn"):
        naechste.setdefault(t.projekt_id, t)
    for p in projekte_liste:
        p.material_offen = material.get(p.pk, {}).get("n", 0)
        p.naechster_termin = naechste.get(p.pk)
        p.bereit = bool(p.stunden_offen) or bool(p.material_offen)
    vertraege = Wartungsvertrag.objects.filter(aktiv=True).select_related("kunde")
    offen_summe = sum((p.stunden_offen or D("0") for p in projekte_liste), D("0")) if ansicht == "offen" else None
    ctx = {
        "titel": "Wartung",
        "reiter": _reiter(request, "wartung"),
        "projekte": projekte_liste,
        "ansicht": ansicht,
        "vertraege": vertraege,
        "vertrag_id": vertrag_id or "",
        "offen_summe": offen_summe,
        "bereit_anzahl": sum(1 for p in projekte_liste if p.bereit),
    }
    return render(request, "zeiterfassung/wartung.html", ctx)


@recht_erforderlich("projekte.bearbeiten")
def wartung_neu(request):
    if not Wartungsvertrag.objects.filter(aktiv=True).exists():
        if hat_recht(request.user, "stunden.abrechnen"):
            messages.info(request, "Bitte zuerst einen Wartungsvertrag anlegen.")
            return redirect("zeiterfassung:vertrag_neu")
        messages.error(request, "Es ist noch kein Wartungsvertrag angelegt.")
        return redirect("zeiterfassung:start")
    warnungen = []
    if request.method == "POST":
        form = WartungsauftragForm(request.POST)
        if form.is_valid():
            projekt, termin = services.wartungsauftrag_anlegen(form.cleaned_data["vertrag"], form.cleaned_data, request.user)
            if termin:
                try:
                    from apps.kalender.services import ueberschneidungen

                    konflikte = ueberschneidungen(termin.beginn, termin.ende, [u.pk for u in termin.teilnehmer.all()], ausser_pk=termin.pk)
                    for k in konflikte:
                        messages.warning(request, f"Achtung: {k['benutzer'].anzeigename} hat zur gleichen Zeit „{k['termin'].titel}“.")
                except Exception:
                    pass
            messages.success(request, f"Wartungsauftrag {projekt.nummer} angelegt.")
            return redirect(reverse("zeiterfassung:wartung") + f"?neu={projekt.pk}")
    else:
        initial = {}
        if request.GET.get("vertrag"):
            initial["vertrag"] = request.GET.get("vertrag")
        vorlage = _projekt_aus_parameter(request.GET.get("von"))
        if vorlage is not None and vorlage.wartungsvertrag_id:
            # „Neuer Wartungsauftrag für diesen Vertrag“: Objekt vom bisherigen Einsatz übernehmen
            initial.setdefault("vertrag", vorlage.wartungsvertrag_id)
            for feld in ("objekt_bezeichnung", "objekt_strasse", "objekt_plz", "objekt_ort", "objekt_hinweis"):
                initial[feld] = getattr(vorlage, feld, "") or ""
        form = WartungsauftragForm(initial=initial or None)
    ctx = {"titel": "Neuer Wartungsauftrag", "reiter": _reiter(request, "wartung"), "form": form, "warnungen": warnungen,
           "monteure_gewaehlt": [str(x) for x in (form["monteure"].value() or [])],
           "vertraege": Wartungsvertrag.objects.filter(aktiv=True).select_related("kunde")}
    return render(request, "zeiterfassung/wartung_neu.html", ctx)


@recht_erforderlich("stunden.abrechnen")
def abrechnen(request, pk):
    from apps.projekte.zugriff import projekt_oder_404

    projekt_obj = projekt_oder_404(request.user, pk, Projekt.objects.select_related("kunde", "wartungsvertrag"))
    if not (projekt_obj.abrechnung_nach_stunden or projekt_obj.wartungsvertrag_id):
        messages.error(request, "Dieses Projekt wird nicht nach Stunden abgerechnet.")
        return redirect("zeiterfassung:projekt", pk=pk)
    fehler = None
    zeit_ids = material_ids = anfahrten = None
    if request.method == "POST":
        zeit_ids = request.POST.getlist("zeit")
        material_ids = request.POST.getlist("material")
        try:
            anfahrten = int(request.POST.get("anfahrten") or 0)
        except ValueError:
            anfahrten = 0
        # Beträge der Materialbelege direkt hier ergänzen
        for m in services.offene_materialbelege(projekt_obj):
            wert = request.POST.get(f"betrag_{m.pk}")
            if wert is None:
                continue
            try:
                betrag = D(wert.replace(".", "").replace(",", ".")) if "," in wert else D(wert or "0")
            except Exception:
                continue
            if betrag != m.betrag_netto:
                m.betrag_netto = betrag.quantize(D("0.01"))
                m.save(update_fields=["betrag_netto"])
        if request.POST.get("aktion") == "erstellen":
            try:
                beleg = services.stundenrechnung_erstellen(
                    projekt_obj, request.user, zeit_ids=zeit_ids, anfahrten=anfahrten, material_ids=material_ids,
                    betreff=request.POST.get("betreff", "").strip() or None,
                )
            except services.AbrechnungsFehler as e:
                fehler = str(e)
            else:
                if getattr(beleg, "angehaengt", False):
                    messages.success(request, f"Die Positionen wurden an den Rechnungsentwurf für {projekt_obj.nummer} angehängt.")
                else:
                    messages.success(request, f"Stundenrechnung für {projekt_obj.nummer} erstellt.")
                return redirect(beleg.get_absolute_url())
    vorschau = services.stundenrechnung_vorschau(projekt_obj, zeit_ids=zeit_ids, anfahrten=anfahrten, material_ids=material_ids)
    alle_zeiten = list(services.offene_zeiten(projekt_obj))
    alle_material = list(services.offene_materialbelege(projekt_obj))
    gewaehlt_z = {z["eintrag"].pk for z in vorschau["zeiten"]}
    gewaehlt_m = {m["beleg"].pk for m in vorschau["materialien"]}
    satz, takt, pauschale, zuschlag = services.satz_und_takt(projekt_obj)
    rechnung = services.vorhandene_rechnung(projekt_obj)
    if rechnung is not None and rechnung.ist_festgeschrieben and not fehler:
        fehler = str(services.RechnungBereitsGestellt(rechnung))
    zeilen_z = [{"e": z, "an": z.pk in gewaehlt_z, "gerundet": services.runden_takt(z.stunden, takt)} for z in alle_zeiten]
    zeilen_m = []
    for m in alle_material:
        preis, z = services.material_preis(m, zuschlag)
        zeilen_m.append({"m": m, "an": m.pk in gewaehlt_m, "preis": preis, "zuschlag": z})
    ctx = {
        "titel": f"Abrechnen {projekt_obj.nummer}",
        "reiter": _reiter(request, "wartung"),
        "p": projekt_obj,
        "v": vorschau,
        "zeilen_z": zeilen_z,
        "zeilen_m": zeilen_m,
        "fehler": fehler,
        "betreff": request.POST.get("betreff") or services.betreff_fuer(projekt_obj),
        "abgerechnet": Zeiteintrag.objects.filter(projekt=projekt_obj, abgerechnet_in__isnull=False).select_related("abgerechnet_in").order_by("-datum"),
        "rechnung": rechnung,
        "rechnung_gestellt": rechnung is not None and rechnung.ist_festgeschrieben,
        "darf_wartungsauftrag": hat_recht(request.user, "projekte.bearbeiten"),
    }
    return render(request, "zeiterfassung/abrechnen.html", ctx)


@recht_erforderlich("stunden.abrechnen")
def vertraege(request):
    liste = Wartungsvertrag.objects.select_related("kunde").annotate(
        auftraege_offen=Count("auftraege", filter=Q(auftraege__status__in=Projekt.LAUFENDE_STATUS + [Projekt.Status.ANFRAGE]), distinct=True),
        auftraege_gesamt=Count("auftraege", distinct=True),
    )
    return render(request, "zeiterfassung/vertraege.html", {"titel": "Wartungsverträge", "reiter": _reiter(request, "wartung"), "vertraege": liste})


@recht_erforderlich("stunden.abrechnen")
def vertrag_bearbeiten(request, pk=None):
    vertrag = get_object_or_404(Wartungsvertrag, pk=pk) if pk else None
    if request.method == "POST":
        form = WartungsvertragForm(request.POST, instance=vertrag)
        if form.is_valid():
            v = form.save()
            messages.success(request, f"Vertrag „{v.bezeichnung}“ gespeichert.")
            return redirect("zeiterfassung:vertraege")
    else:
        form = WartungsvertragForm(instance=vertrag)
    ctx = {"titel": vertrag.bezeichnung if vertrag else "Neuer Wartungsvertrag", "reiter": _reiter(request, "wartung"), "form": form, "vertrag": vertrag}
    return render(request, "zeiterfassung/vertrag_form.html", ctx)


# ---------------------------------------------------------------------------
# Materialbelege
# ---------------------------------------------------------------------------


def bon_speichern(projekt_obj, user, datei, beschreibung, haendler="", datum=None, betrag_netto=None, betrag_brutto=None, zuschlag=None, weiterberechnen=True, quelle="upload"):
    """Legt Dokument (Kategorie Materialbeleg) und Materialbeleg am Auftrag an."""
    dok = None
    datum = datum or timezone.localdate()
    if datei:
        dok = Dokument(
            projekt=projekt_obj,
            kategorie=Dokument.Kategorie.MATERIALBELEG,
            titel=f"Bon: {beschreibung}"[:300],
            datei=datei,
            quelle=quelle,
            datum=datum,
            hochgeladen_von=user,
            mime_typ=getattr(datei, "content_type", "") or "",
        )
        dok.save()
    beleg = Materialbeleg.objects.create(
        projekt=projekt_obj,
        mitarbeiter=user,
        datum=datum,
        haendler=haendler or "",
        beschreibung=beschreibung or "Material",
        betrag_netto=betrag_netto or D("0"),
        betrag_brutto=betrag_brutto or D("0"),
        zuschlag_prozent=zuschlag,
        weiterberechnen=weiterberechnen,
        foto=dok,
    )
    return beleg


@recht_erforderlich("dateien.hochladen", "projekte.sehen")
def material_neu(request, projekt_pk):
    from apps.projekte.zugriff import projekt_oder_404

    projekt_obj = projekt_oder_404(request.user, projekt_pk)
    mit_preis = hat_recht(request.user, "stunden.abrechnen")
    formular = MaterialbelegForm if mit_preis else MaterialbelegOhnePreisForm
    if request.method == "POST":
        form = formular(request.POST, request.FILES)
        if form.is_valid():
            d = form.cleaned_data
            bon_speichern(
                projekt_obj, request.user, request.FILES.get("foto_datei"), d["beschreibung"], d.get("haendler", ""), d.get("datum"),
                d.get("betrag_netto"), d.get("betrag_brutto"), d.get("zuschlag_prozent"), d.get("weiterberechnen", True),
            )
            messages.success(request, "Materialbeleg gespeichert.")
            return _neu_laden(request, _weiter(request, reverse("zeiterfassung:projekt", args=[projekt_obj.pk]) if hat_recht(request.user, "stunden.alle") else reverse("zeiterfassung:start")))
    else:
        form = formular(initial={"datum": timezone.localdate()})
    ctx = {"titel": "Materialbeleg", "reiter": _reiter(request, "wartung"), "form": form, "p": projekt_obj, "mit_preis": mit_preis, "next": _weiter(request, "")}
    return render(request, "zeiterfassung/material_form.html", ctx)


@recht_erforderlich("stunden.abrechnen")
def material_bearbeiten(request, pk):
    beleg = get_object_or_404(Materialbeleg.objects.select_related("projekt", "foto"), pk=pk)
    if beleg.abgerechnet_in_id:
        messages.error(request, "Dieser Beleg ist bereits abgerechnet.")
        return redirect("zeiterfassung:projekt", pk=beleg.projekt_id)
    if request.method == "POST":
        if request.POST.get("aktion") == "loeschen":
            beleg.delete()
            messages.success(request, "Materialbeleg gelöscht.")
            return redirect(_weiter(request, reverse("zeiterfassung:projekt", args=[beleg.projekt_id])))
        form = MaterialbelegForm(request.POST, request.FILES, instance=beleg)
        if form.is_valid():
            form.save()
            messages.success(request, "Materialbeleg gespeichert.")
            return redirect(_weiter(request, reverse("zeiterfassung:projekt", args=[beleg.projekt_id])))
    else:
        form = MaterialbelegForm(instance=beleg)
    form.fields.pop("foto_datei", None)
    ctx = {"titel": "Materialbeleg", "reiter": _reiter(request, "wartung"), "form": form, "p": beleg.projekt, "beleg": beleg, "mit_preis": True, "next": _weiter(request, "")}
    return render(request, "zeiterfassung/material_form.html", ctx)
