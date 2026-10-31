import mimetypes
import re
from collections import OrderedDict
from decimal import Decimal

from django.contrib import messages
from django.core.paginator import Paginator
from django.db.models import Count, Q, Sum
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_POST

from apps.core.audit import protokollieren
from apps.core.rechte import hat_recht, recht_erforderlich
from apps.kunden.models import Kunde

from . import akte as akte_modul
from .forms import AufmassForm, DokumentForm, ProjektForm, UploadForm
from .models import Aufmass, Dokument, Notiz, Projekt
from .zugriff import darf_projekt_sehen, projekt_oder_404, sichtbare_projekte

TABS = [
    ("akte", "Akte", "history", None),
    ("kalkulation", "Kalkulation", "calculator", "kalkulation.sehen"),
    ("belege", "Angebote & Rechnungen", "file-text", "belege.sehen"),
    ("material", "Material", "package", "bestellung.sehen"),
    ("dateien", "Dateien & Fotos", "images", None),
    ("aufmass", "Aufmaß", "ruler", None),
    ("stunden", "Stunden", "clock", None),
]

BOARD_SPALTEN = ["anfrage", "angebot", "auftrag", "fertigung", "montage", "abrechnung"]


def _projekte_fuer(user):
    return sichtbare_projekte(user, Projekt.objects.select_related("kunde", "verantwortlich"))


@recht_erforderlich("projekte.sehen")
def liste(request):
    qs = _projekte_fuer(request.user)
    g = request.GET
    q = g.get("q", "").strip()
    status = g.get("status", "offen" if g.get("ansicht") != "board" else "")
    art = g.get("art", "")
    wer = g.get("wer", "")
    ansicht = g.get("ansicht", "liste")
    if q:
        from apps.core.suche import normalisieren

        for t in normalisieren(q).split():
            qs = qs.filter(
                Q(titel__icontains=t) | Q(nummer__icontains=t) | Q(kunde__name_norm__contains=t) | Q(objekt_strasse__icontains=t)
                | Q(objekt_ort__icontains=t) | Q(beschreibung__icontains=t) | Q(externe_referenz__icontains=t) | Q(schlagworte__name__icontains=t)
            ).distinct()
    if status == "offen":
        qs = qs.filter(status__in=Projekt.OFFENE_STATUS)
    elif status == "laufend":
        qs = qs.filter(status__in=Projekt.LAUFENDE_STATUS)
    elif status:
        qs = qs.filter(status=status)
    if art:
        qs = qs.filter(art=art)
    if wer == "ich":
        qs = qs.filter(Q(verantwortlich=request.user) | Q(monteure=request.user)).distinct()
    qs = qs.order_by("-angelegt")
    zaehler = dict(_projekte_fuer(request.user).values_list("status").annotate(n=Count("id")))
    ctx = {
        "q": q, "status": status, "art": art, "wer": wer, "ansicht": ansicht,
        "status_auswahl": Projekt.Status.choices, "arten": Projekt.Art.choices, "zaehler": zaehler,
        "anzahl_offen": sum(v for k, v in zaehler.items() if k in Projekt.OFFENE_STATUS),
    }
    if ansicht == "board":
        spalten = OrderedDict((s, []) for s in BOARD_SPALTEN)
        for p in qs.filter(status__in=BOARD_SPALTEN).prefetch_related("monteure")[:400]:
            spalten[p.status].append(p)
        ctx["spalten"] = [(s, Projekt.Status(s).label, spalten[s]) for s in BOARD_SPALTEN]
    else:
        ctx["seite"] = Paginator(qs.prefetch_related("monteure"), 40).get_page(g.get("seite"))
        ctx["anzahl"] = qs.count()
    if request.headers.get("HX-Request") and g.get("teil"):
        return render(request, "projekte/_liste_inhalt.html", ctx)
    return render(request, "projekte/liste.html", ctx)


_darf_projekt_sehen = darf_projekt_sehen


@recht_erforderlich("projekte.sehen")
def detail(request, pk):
    projekt = get_object_or_404(Projekt.objects.select_related("kunde", "verantwortlich", "wartungsvertrag").prefetch_related("monteure", "schlagworte"), pk=pk)
    if not _darf_projekt_sehen(request.user, projekt):
        raise Http404
    tabs = [(k, n, i) for k, n, i, r in TABS if r is None or hat_recht(request.user, r)]
    tab = request.GET.get("tab", "akte")
    if tab not in [t[0] for t in tabs]:
        tab = "akte"
    ctx = {"projekt": projekt, "tabs": tabs, "tab": tab, "pipeline": _pipeline(projekt)}
    ctx.update(_tab_daten(request, projekt, tab))
    ctx["kopfzahlen"] = _kopfzahlen(request.user, projekt)
    if request.headers.get("HX-Request") and request.GET.get("teil") == "tab":
        return render(request, f"projekte/tabs/{tab}.html", ctx)
    return render(request, "projekte/detail.html", ctx)


def _pipeline(projekt):
    schritte = ["anfrage", "angebot", "auftrag", "fertigung", "montage", "abrechnung", "abgeschlossen"]
    if projekt.status == "verloren":
        return {"verloren": True, "schritte": [(s, Projekt.Status(s).label, "") for s in schritte]}
    idx = schritte.index(projekt.status) if projekt.status in schritte else 0
    return {"verloren": False, "schritte": [(s, Projekt.Status(s).label, "done" if i < idx else ("current" if i == idx else "")) for i, s in enumerate(schritte)]}


def _kopfzahlen(user, projekt):
    z = {}
    if hat_recht(user, "belege.sehen"):
        from apps.belege.models import Beleg

        belege = Beleg.objects.filter(projekt=projekt).exclude(status=Beleg.Status.STORNIERT)
        angebot = belege.filter(typ=Beleg.Typ.ANGEBOT).order_by("-status", "-datum").first()
        z["angebot"] = angebot
        from apps.belege.services import umsatz_netto, umsatz_rechnungen

        z["berechnet"] = umsatz_rechnungen(belege).aggregate(s=umsatz_netto())["s"] or Decimal("0")
    if hat_recht(user, "stunden.alle"):
        z["stunden"] = projekt.zeiteintraege.aggregate(s=Sum("stunden"))["s"] or Decimal("0")
    if hat_recht(user, "kalkulation.sehen"):
        kalk = projekt.kalkulationen.order_by("-geaendert").first()
        z["kalkulation"] = kalk
        if kalk and kalk.ergebnis:
            s = kalk.ergebnis.get("summen", {})
            z["stunden_kalkuliert"] = Decimal(str(s.get("stunden_werkstatt", 0) or 0)) + Decimal(str(s.get("stunden_montage", 0) or 0))
    return z


def _tab_daten(request, projekt, tab):
    user = request.user
    if tab == "akte":
        typ = request.GET.get("typ", "alle")
        return {"eintraege": akte_modul.eintraege(projekt, user, None if typ == "alle" else typ), "akte_typen": akte_modul.TYPEN, "akte_typ": typ,
                "wichtige_notizen": projekt.notizen.filter(wichtig=True)[:3]}
    if tab == "kalkulation":
        return {"kalkulationen": projekt.kalkulationen.order_by("-geaendert")}
    if tab == "belege":
        from apps.belege.models import Beleg

        return {"belege": Beleg.objects.filter(projekt=projekt).order_by("-datum", "-pk")}
    if tab == "dateien":
        kat = request.GET.get("kategorie", "")
        dokumente = projekt.dokumente.all()
        if not hat_recht(user, "belege.sehen"):
            from apps.core.views import VERTRAULICHE_KATEGORIEN

            dokumente = dokumente.exclude(kategorie__in=VERTRAULICHE_KATEGORIEN)
        kategorien = dokumente.values_list("kategorie").annotate(n=Count("id")).order_by()
        if kat:
            dokumente = dokumente.filter(kategorie=kat)
        return {"dokumente": dokumente.select_related("hochgeladen_von"), "kategorie": kat, "upload_form": UploadForm(),
                "kategorien": [(k, Dokument.Kategorie(k).label, n) for k, n in kategorien]}
    if tab == "aufmass":
        return {"aufmasse": projekt.aufmasse.select_related("erstellt_von", "skizze")}
    if tab == "stunden":
        qs = projekt.zeiteintraege.select_related("mitarbeiter").order_by("-datum", "-beginn")
        alle = hat_recht(user, "stunden.alle")
        if not alle:
            qs = qs.filter(mitarbeiter=user)
        summe = qs.aggregate(s=Sum("stunden"))["s"] or Decimal("0")
        je_person = qs.values("mitarbeiter__first_name", "mitarbeiter__username", "bereich").annotate(s=Sum("stunden")).order_by("-s")
        return {"zeiten": qs[:200], "stunden_summe": summe, "je_person": je_person, "alle_stunden": alle,
                "materialbelege": projekt.materialbelege.all() if alle else []}
    return {}


@recht_erforderlich("projekte.sehen")
def akte(request, pk):
    projekt = projekt_oder_404(request.user, pk)
    ctx = {"projekt": projekt}
    ctx.update(_tab_daten(request, projekt, "akte"))
    return render(request, "projekte/_akte_liste.html", ctx)


@recht_erforderlich("projekte.bearbeiten")
def bearbeiten(request, pk=None):
    projekt = get_object_or_404(Projekt, pk=pk) if pk else None
    initial = {}
    kunde = None
    if not projekt and request.GET.get("kunde"):
        kunde = Kunde.objects.filter(pk=request.GET["kunde"]).first() if request.GET["kunde"].isdigit() else None
        if kunde:
            initial["kunde"] = kunde.pk
    if not projekt:
        initial["verantwortlich"] = request.user.pk
    form = ProjektForm(request.POST or None, instance=projekt, initial=initial)
    if request.method == "POST" and form.is_valid():
        neu = form.instance.pk is None
        if neu:
            form.instance.angelegt_von = request.user
        alter_status = projekt.status if projekt else None
        obj = form.save()
        if neu:
            protokollieren("angelegt", obj)
            messages.success(request, f"Projekt {obj.nummer} angelegt. Ab jetzt landet alles in dieser Akte.")
        else:
            if alter_status != obj.status:
                protokollieren("status", obj, {"von": alter_status, "nach": obj.status})
            messages.success(request, "Projekt gespeichert.")
        return redirect(obj)
    if form.data.get("kunde"):
        kunde = Kunde.objects.filter(pk=form.data.get("kunde")).first()
    elif projekt:
        kunde = projekt.kunde
    kunde_json = None
    if kunde:
        import json

        kunde_json = json.dumps({"name": kunde.anzeigename, "info": f"{kunde.kundennummer} · {kunde.adresse_einzeilig}",
                                 "adresse": {"strasse": kunde.strasse, "plz": kunde.plz, "ort": kunde.ort}})
    return render(request, "projekte/formular.html", {"form": form, "projekt": projekt, "kunde": kunde, "kunde_json": kunde_json})


@require_POST
@recht_erforderlich("projekte.bearbeiten")
def status_setzen(request, pk):
    projekt = projekt_oder_404(request.user, pk)
    neu = request.POST.get("status")
    if neu not in Projekt.Status.values:
        return HttpResponse(status=400)
    alt = projekt.status
    if alt != neu:
        projekt.status = neu
        if neu == "verloren":
            projekt.verloren_grund = request.POST.get("grund", "")[:300]
        projekt.save()
        protokollieren("status", projekt, {"von": alt, "nach": neu, "grund": projekt.verloren_grund if neu == "verloren" else ""})
        if neu == "verloren":
            # offene Angebote mit ablehnen
            from apps.belege.models import Beleg

            Beleg.objects.filter(projekt=projekt, typ=Beleg.Typ.ANGEBOT, status=Beleg.Status.OFFEN).update(status=Beleg.Status.ABGELEHNT)
    if request.headers.get("HX-Request"):
        if request.POST.get("quelle") == "board":
            antwort = HttpResponse(status=204)
            antwort["HX-Trigger"] = '{"toast": "' + f"{projekt.nummer} → {projekt.get_status_display()}" + '"}'
            return antwort
        antwort = HttpResponse(status=204)
        antwort["HX-Refresh"] = "true"
        return antwort
    messages.success(request, f"Status: {projekt.get_status_display()}")
    return redirect(projekt)


@require_POST
@recht_erforderlich("projekte.sehen")
def notiz(request, pk):
    projekt = projekt_oder_404(request.user, pk)
    text = request.POST.get("text", "").strip()
    if text:
        Notiz.objects.create(projekt=projekt, kunde=projekt.kunde, text=text, autor=request.user, wichtig=bool(request.POST.get("wichtig")))
    if request.headers.get("HX-Request"):
        ctx = {"projekt": projekt}
        ctx.update(_tab_daten(request, projekt, "akte"))
        return render(request, "projekte/_akte_liste.html", ctx)
    return redirect(f"{projekt.get_absolute_url()}?tab=akte")


def kategorie_erkennen(dateiname, mime):
    n = (dateiname or "").lower()
    regeln = [
        ("aufma", Dokument.Kategorie.AUFMASS), ("skizze", Dokument.Kategorie.SKIZZE), ("lieferschein", Dokument.Kategorie.LIEFERSCHEIN),
        ("rechnung", Dokument.Kategorie.EINGANGSRECHNUNG), ("angebot", Dokument.Kategorie.LIEFERANTENANGEBOT), ("bestell", Dokument.Kategorie.BESTELLUNG),
        ("plan", Dokument.Kategorie.PLAN), ("zeichnung", Dokument.Kategorie.PLAN), ("vertrag", Dokument.Kategorie.VERTRAG), ("bon", Dokument.Kategorie.MATERIALBELEG),
    ]
    for stichwort, kat in regeln:
        if stichwort in n:
            return kat
    if (mime or "").startswith("image/") or n.endswith((".heic", ".heif")):
        return Dokument.Kategorie.FOTO
    if n.endswith((".dwg", ".dxf", ".skp", ".3dm", ".step", ".stp")):
        return Dokument.Kategorie.PLAN
    if n.endswith((".eml", ".msg")):
        return Dokument.Kategorie.EMAIL
    return Dokument.Kategorie.SONSTIGES


@require_POST
@recht_erforderlich("dateien.hochladen")
def hochladen(request, pk):
    projekt = projekt_oder_404(request.user, pk)
    form = UploadForm(request.POST, request.FILES)
    anzahl = 0
    if form.is_valid():
        for datei in form.cleaned_data["dateien"]:
            mime = getattr(datei, "content_type", "") or mimetypes.guess_type(datei.name)[0] or ""
            kategorie = form.cleaned_data.get("kategorie") or kategorie_erkennen(datei.name, mime)
            titel = datei.name.rsplit(".", 1)[0].replace("_", " ")[:300]
            Dokument.objects.create(
                projekt=projekt, kunde=projekt.kunde, kategorie=kategorie, titel=titel, datei=datei, dateiname=datei.name,
                mime_typ=mime, notiz=form.cleaned_data.get("notiz", ""), hochgeladen_von=request.user,
                quelle=Dokument.Quelle.MOBIL if request.POST.get("mobil") else Dokument.Quelle.UPLOAD,
            )
            anzahl += 1
    if anzahl:
        messages.success(request, f"{anzahl} Datei{'en' if anzahl != 1 else ''} abgelegt.")
    elif form.errors.get("dateien"):
        messages.error(request, " ".join(form.errors["dateien"]))
    else:
        messages.error(request, "Keine Datei erhalten.")
    ziel = request.POST.get("weiter") or ""
    if not url_has_allowed_host_and_scheme(ziel, allowed_hosts={request.get_host()}):
        ziel = f"{projekt.get_absolute_url()}?tab=dateien"
    if request.headers.get("HX-Request"):
        antwort = HttpResponse(status=204)
        antwort["HX-Redirect"] = ziel
        return antwort
    return redirect(ziel)


@recht_erforderlich("projekte.sehen")
def dokument(request, pk):
    dok = get_object_or_404(Dokument.objects.select_related("projekt", "kunde", "hochgeladen_von"), pk=pk)
    from apps.core.views import VERTRAULICHE_KATEGORIEN

    if dok.kategorie in VERTRAULICHE_KATEGORIEN and not hat_recht(request.user, "belege.sehen"):
        raise Http404
    if dok.projekt_id and not darf_projekt_sehen(request.user, dok.projekt):
        raise Http404
    darf_bearbeiten = hat_recht(request.user, "projekte.bearbeiten")
    form = DokumentForm(request.POST or None, instance=dok) if darf_bearbeiten else None
    if request.method == "POST" and darf_bearbeiten:
        if request.POST.get("loeschen"):
            if dok.unveraenderbar:
                messages.error(request, "Archivierte Belege können nicht gelöscht werden (GoBD).")
                return redirect("projekte:dokument", pk=dok.pk)
            ziel = f"{dok.projekt.get_absolute_url()}?tab=dateien" if dok.projekt else dok.kunde.get_absolute_url()
            protokollieren("geloescht", dok, {"datei": dok.dateiname})
            datei = dok.datei
            dok.delete()
            if datei and not Dokument.objects.filter(datei=datei.name).exists():
                datei.delete(save=False)
            messages.success(request, "Datei gelöscht.")
            return redirect(ziel)
        if form.is_valid():
            if dok.unveraenderbar and form.has_changed() and set(form.changed_data) - {"notiz", "titel", "kategorie", "projekt"}:
                messages.error(request, "Archivierte Belege sind unveränderbar.")
            else:
                form.save()
                messages.success(request, "Gespeichert.")
            return redirect("projekte:dokument", pk=dok.pk)
    return render(request, "projekte/dokument.html", {"dok": dok, "form": form})


@recht_erforderlich("projekte.sehen")
def aufmass(request, pk, aufmass_pk=None):
    projekt = projekt_oder_404(request.user, pk)
    obj = get_object_or_404(Aufmass, pk=aufmass_pk, projekt=projekt) if aufmass_pk else Aufmass(projekt=projekt, erstellt_von=request.user)
    form = AufmassForm(request.POST or None, instance=obj)
    if request.method == "POST":
        if request.POST.get("loeschen") and obj.pk:
            obj.delete()
            return redirect(f"{projekt.get_absolute_url()}?tab=aufmass")
        if form.is_valid():
            import json

            try:
                masse = json.loads(request.POST.get("masse_json") or "[]")
            except ValueError:
                masse = []
            sauber, ungueltig = [], []
            for nr, z in enumerate(masse, start=1):
                if not isinstance(z, dict) or not (z.get("bezeichnung") or z.get("breite") or z.get("hoehe")):
                    continue
                zeile = {k: str(z.get(k, "")).strip()[:200] for k in ("bezeichnung", "breite", "hoehe", "tiefe", "anzahl", "notiz")}
                for k in ("breite", "hoehe", "tiefe", "anzahl"):
                    # „1.250“ und „1250,5“ verstehen, Text ablehnen
                    wert = zeile[k].replace(" ", "").replace("mm", "")
                    if wert and not re.fullmatch(r"\d{1,3}(\.\d{3})+(,\d+)?|\d+([.,]\d+)?", wert):
                        ungueltig.append(f"Zeile {nr} ({zeile['bezeichnung'] or k})")
                        break
                    if wert and re.fullmatch(r"\d{1,3}(\.\d{3})+(,\d+)?", wert):
                        wert = wert.replace(".", "")
                    zeile[k] = wert.replace(",", ".") if wert else ""
                sauber.append(zeile)
            if ungueltig:
                messages.error(request, "Maße bitte als Zahl in mm eingeben: " + ", ".join(ungueltig) + ".")
                return render(request, "projekte/aufmass.html", {"projekt": projekt, "form": form, "obj": obj, "masse_entwurf": masse})
            a = form.save(commit=False)
            a.masse = sauber
            a.save()
            if request.FILES.get("skizze"):
                datei = request.FILES["skizze"]
                a.skizze = Dokument.objects.create(projekt=projekt, kunde=projekt.kunde, kategorie=Dokument.Kategorie.SKIZZE, titel=f"Skizze {a.titel}",
                                                   datei=datei, dateiname=datei.name, hochgeladen_von=request.user)
                a.save(update_fields=["skizze"])
            messages.success(request, "Aufmaß gespeichert.")
            return redirect(f"{projekt.get_absolute_url()}?tab=aufmass")
    return render(request, "projekte/aufmass.html", {"projekt": projekt, "form": form, "obj": obj})
