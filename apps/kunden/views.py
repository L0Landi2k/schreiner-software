from django.contrib import messages
from django.core.paginator import Paginator
from django.db.models import Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_POST

from apps.core.audit import protokollieren
from apps.core.rechte import hat_recht, recht_erforderlich

from . import dubletten
from .forms import AdresseForm, AnsprechpartnerForm, KundeForm
from .models import Adresse, Ansprechpartner, Kunde
from .services import kunden_kennzahlen, liste_annotiert, umsatz_je_kunde, zusammenfuehren


@recht_erforderlich("kunden.sehen")
def liste(request):
    qs = Kunde.objects.filter(zusammengefuehrt_in__isnull=True)
    q = request.GET.get("q", "").strip()
    typ = request.GET.get("typ", "")
    bewertung = request.GET.get("bewertung", "")
    inaktiv = request.GET.get("inaktiv")
    if not inaktiv:
        qs = qs.filter(aktiv=True)
    if q:
        from apps.core.suche import normalisieren

        teile = normalisieren(q).split()
        for t in teile:
            qs = qs.filter(
                Q(name_norm__contains=t.replace(" ", "")) | Q(kundennummer__icontains=t) | Q(ort__icontains=t)
                | Q(strasse__icontains=t) | Q(email_norm__contains=t) | Q(telefon_norm__contains=t) | Q(mobil_norm__contains=t)
                | Q(schlagworte__name__icontains=t)
            ).distinct()
    if typ:
        qs = qs.filter(typ=typ)
    if bewertung:
        qs = qs.filter(bewertung=bewertung)
    sortierung = request.GET.get("sort", "name")
    reihenfolge = {"name": ["nachname", "firma", "vorname"], "neu": ["-angelegt"], "nummer": ["kundennummer"], "ort": ["ort", "nachname"]}
    qs = liste_annotiert(qs).order_by(*reihenfolge.get(sortierung, ["nachname"]))
    seite = Paginator(qs, 50).get_page(request.GET.get("seite"))
    umsatz = umsatz_je_kunde() if hat_recht(request.user, "kunden.auswertung") else {}
    ctx = {
        "seite": seite, "q": q, "typ": typ, "bewertung": bewertung, "sort": sortierung, "umsatz": umsatz,
        "typen": Kunde.Typ.choices, "bewertungen": Kunde.Bewertung.choices, "anzahl": qs.count(),
    }
    if request.headers.get("HX-Request") and request.GET.get("teil"):
        return render(request, "kunden/_liste_tabelle.html", ctx)
    return render(request, "kunden/liste.html", ctx)


@recht_erforderlich("kunden.sehen")
def detail(request, pk):
    kunde = get_object_or_404(Kunde.objects.prefetch_related("ansprechpartner", "adressen", "schlagworte"), pk=pk)
    if kunde.zusammengefuehrt_in_id:
        messages.info(request, f"Dieser Kunde wurde mit {kunde.zusammengefuehrt_in} zusammengeführt.")
        return redirect(kunde.zusammengefuehrt_in)
    from apps.projekte.zugriff import sichtbare_projekte

    projekte = sichtbare_projekte(request.user, kunde.projekte.select_related("verantwortlich")).order_by("-angelegt")
    ctx = {
        "kunde": kunde,
        "projekte": projekte,
        "dokumente": kunde.dokumente.filter(projekt__isnull=True)[:30],
        "notizen": kunde.notizen_eintraege.select_related("autor")[:20],
        "moegliche_dubletten": [t for t in dubletten.finden(kunde.vorname, kunde.nachname, kunde.firma, kunde.email, kunde.telefon, kunde.strasse, kunde.plz, ausser=kunde.pk) if t["punkte"] >= dubletten.SICHER],
    }
    if hat_recht(request.user, "kunden.auswertung"):
        ctx["kennzahlen"] = kunden_kennzahlen(kunde)
    return render(request, "kunden/detail.html", ctx)


@recht_erforderlich("kunden.bearbeiten")
def bearbeiten(request, pk=None):
    kunde = get_object_or_404(Kunde, pk=pk) if pk else None
    form = KundeForm(request.POST or None, instance=kunde)
    treffer = []
    if request.method == "POST" and form.is_valid():
        d = form.cleaned_data
        if not kunde and not request.POST.get("trotzdem"):
            treffer = [t for t in dubletten.finden(d.get("vorname"), d.get("nachname"), d.get("firma"), d.get("email"), d.get("telefon") or d.get("mobil"), d.get("strasse"), d.get("plz")) if t["punkte"] >= 40]
        if not treffer:
            neu = form.instance.pk is None
            if neu:
                form.instance.angelegt_von = request.user
            obj = form.save()
            protokollieren("angelegt" if neu else "geaendert", obj)
            messages.success(request, f"Kunde {obj} {'angelegt' if neu else 'gespeichert'}.")
            ziel = request.GET.get("weiter")
            if ziel == "projekt":
                return redirect(f"/projekte/neu/?kunde={obj.pk}")
            return redirect(obj)
    return render(request, "kunden/formular.html", {"form": form, "kunde": kunde, "treffer": treffer})


@recht_erforderlich("kunden.bearbeiten")
def dubletten_pruefen(request):
    """HTMX: Live-Hinweis während der Eingabe im Kundenformular."""
    g = request.GET
    ausser = g.get("ausser") or None
    treffer = dubletten.finden(g.get("vorname", ""), g.get("nachname", ""), g.get("firma", ""), g.get("email", ""), g.get("telefon", "") or g.get("mobil", ""), g.get("strasse", ""), g.get("plz", ""), ausser=ausser)
    treffer = [t for t in treffer if t["punkte"] >= 40]
    return render(request, "kunden/_dubletten.html", {"treffer": treffer})


@recht_erforderlich("kunden.sehen")
def auswahl(request):
    """HTMX/JSON: Kunden für Auswahlfelder suchen."""
    q = request.GET.get("q", "").strip()
    qs = Kunde.objects.filter(aktiv=True, zusammengefuehrt_in__isnull=True)
    if q:
        from apps.core.suche import normalisieren

        for t in normalisieren(q).split():
            qs = qs.filter(Q(name_norm__contains=t) | Q(kundennummer__icontains=t) | Q(ort__icontains=t) | Q(email_norm__contains=t) | Q(telefon_norm__contains=t))
    return render(request, "kunden/_auswahl.html", {"kunden": qs.order_by("nachname", "firma")[:12], "q": q})


@recht_erforderlich("kunden.bearbeiten")
def zusammenfuehren_view(request, pk):
    haupt = get_object_or_404(Kunde, pk=pk)
    if request.method == "POST":
        dublette = get_object_or_404(Kunde, pk=request.POST.get("dublette"))
        zaehler = zusammenfuehren(haupt, dublette, user=request.user)
        messages.success(request, f"{dublette.kundennummer} wurde in {haupt} übernommen ({zaehler['projekte']} Projekte, {zaehler['dokumente']} Dateien).")
        return redirect(haupt)
    kandidaten = dubletten.finden(haupt.vorname, haupt.nachname, haupt.firma, haupt.email, haupt.telefon, haupt.strasse, haupt.plz, ausser=haupt.pk, limit=10)
    andere = request.GET.get("andere")
    if andere:
        andere = andere.strip()
        k = Kunde.objects.filter(kundennummer=andere).exclude(pk=haupt.pk).first() or (Kunde.objects.filter(pk=int(andere)).exclude(pk=haupt.pk).first() if andere.isdigit() else None)
        if not k:
            messages.error(request, f"Kein Kunde mit der Nummer {andere} gefunden.")
        if k and k.pk != haupt.pk:
            kandidaten = [{"kunde": k, "punkte": 0, "gruende": ["manuell gewählt"]}] + kandidaten
    return render(request, "kunden/zusammenfuehren.html", {"kunde": haupt, "kandidaten": kandidaten})


@recht_erforderlich("kunden.bearbeiten")
def ansprechpartner(request, pk, ap_pk=None):
    kunde = get_object_or_404(Kunde, pk=pk)
    obj = get_object_or_404(Ansprechpartner, pk=ap_pk, kunde=kunde) if ap_pk else Ansprechpartner(kunde=kunde)
    if request.method == "POST" and request.POST.get("loeschen") and obj.pk:
        obj.delete()
        return redirect(kunde)
    form = AnsprechpartnerForm(request.POST or None, instance=obj)
    if request.method == "POST" and form.is_valid():
        form.save()
        return redirect(kunde)
    return render(request, "kunden/klein_formular.html", {"form": form, "kunde": kunde, "titel": "Ansprechpartner", "obj": obj})


@recht_erforderlich("kunden.bearbeiten")
def adresse(request, pk, adr_pk=None):
    kunde = get_object_or_404(Kunde, pk=pk)
    obj = get_object_or_404(Adresse, pk=adr_pk, kunde=kunde) if adr_pk else Adresse(kunde=kunde)
    if request.method == "POST" and request.POST.get("loeschen") and obj.pk:
        obj.delete()
        return redirect(kunde)
    form = AdresseForm(request.POST or None, instance=obj)
    if request.method == "POST" and form.is_valid():
        form.save()
        return redirect(kunde)
    return render(request, "kunden/klein_formular.html", {"form": form, "kunde": kunde, "titel": "Adresse", "obj": obj})


@require_POST
@recht_erforderlich("kunden.bearbeiten")
def notiz(request, pk):
    from apps.projekte.models import Notiz

    kunde = get_object_or_404(Kunde, pk=pk)
    text = request.POST.get("text", "").strip()
    if text:
        Notiz.objects.create(kunde=kunde, text=text, autor=request.user, wichtig=bool(request.POST.get("wichtig")))
    return redirect(f"{kunde.get_absolute_url()}#notizen")


@recht_erforderlich("kunden.auswertung")
def auswertung(request):
    from apps.belege.models import Beleg

    jahr = request.GET.get("jahr", "")
    jahr = int(jahr) if jahr.isdigit() and 2000 <= int(jahr) <= 2100 else timezone.localdate().year
    umsatz = umsatz_je_kunde(jahr)
    kunden = {k.pk: k for k in Kunde.objects.filter(pk__in=umsatz.keys())}
    rangliste = sorted(((kunden[k], v) for k, v in umsatz.items() if k in kunden), key=lambda x: -x[1])
    gesamt = sum(umsatz.values()) if umsatz else 0
    offene_angebote = Beleg.objects.filter(typ=Beleg.Typ.ANGEBOT, status=Beleg.Status.OFFEN).select_related("kunde", "projekt").order_by("datum")
    schwierig = Kunde.objects.filter(bewertung=Kunde.Bewertung.SCHWIERIG, aktiv=True)
    jahre = sorted({d.year for d in Beleg.objects.filter(typ__in=Beleg.RECHNUNGSTYPEN).dates("datum", "year")} | {timezone.localdate().year}, reverse=True)
    return render(
        request,
        "kunden/auswertung.html",
        {"jahr": jahr, "jahre": jahre, "rangliste": rangliste[:25], "gesamt": gesamt, "offene_angebote": offene_angebote, "schwierig": schwierig, "anzahl_kunden": len(rangliste)},
    )


@recht_erforderlich("kunden.sehen")
def export_csv(request):
    import csv

    if not hat_recht(request.user, "kunden.bearbeiten"):
        return HttpResponse(status=403)
    antwort = HttpResponse(content_type="text/csv; charset=utf-8")
    antwort["Content-Disposition"] = f'attachment; filename="kunden_{timezone.localdate():%Y%m%d}.csv"'
    antwort.write("﻿")
    w = csv.writer(antwort, delimiter=";")
    w.writerow(["Kundennummer", "Typ", "Anrede", "Vorname", "Nachname", "Firma", "Straße", "PLZ", "Ort", "Telefon", "Mobil", "E-Mail", "Bewertung"])
    for k in Kunde.objects.filter(zusammengefuehrt_in__isnull=True).order_by("kundennummer"):
        w.writerow([k.kundennummer, k.get_typ_display(), k.anrede, k.vorname, k.nachname, k.firma, k.strasse, k.plz, k.ort, k.telefon, k.mobil, k.email, k.get_bewertung_display()])
    return antwort


IMPORT_SITZUNG = "kunden_import"


@recht_erforderlich("kunden.bearbeiten")
def importieren(request):
    """Kunden aus Excel/CSV übernehmen: hochladen → Spalten zuordnen → prüfen → anlegen."""
    from . import importieren as imp

    daten = request.session.get(IMPORT_SITZUNG)
    if request.method == "POST" and request.FILES.get("datei"):
        datei = request.FILES["datei"]
        try:
            kopf, zeilen = imp.datei_lesen(datei)
        except imp.ImportFehler as fehler:
            messages.error(request, str(fehler))
            return redirect("kunden:import")
        request.session[IMPORT_SITZUNG] = {"kopf": kopf, "zeilen": zeilen, "dateiname": datei.name, "zuordnung": {str(i): f for i, f in imp.zuordnung_vorschlagen(kopf).items()}}
        return redirect("kunden:import")
    if request.GET.get("neu") or (request.method == "POST" and request.POST.get("aktion") == "abbrechen"):
        request.session.pop(IMPORT_SITZUNG, None)
        return redirect("kunden:import")
    if not daten:
        if request.method == "POST":
            messages.error(request, "Bitte zuerst eine Excel- oder CSV-Datei wählen.")
        return render(request, "kunden/import.html", {"schritt": "hochladen"})

    kopf, zeilen = daten["kopf"], daten["zeilen"]
    if request.method == "POST":
        zuordnung = {str(i): request.POST.get(f"spalte_{i}", "") for i in range(len(kopf))}
        daten["zuordnung"] = zuordnung
        request.session[IMPORT_SITZUNG] = daten
    zuordnung = {int(i): f for i, f in daten["zuordnung"].items() if f in imp.FELD_NAMEN and f}
    herkunft = request.POST.get("herkunft") or f"Import {daten['dateiname']} ({timezone.localdate():%d.%m.%Y})"

    if request.method == "POST" and request.POST.get("aktion") == "importieren":
        if not ({"nachname", "firma", "name"} & set(zuordnung.values())):
            messages.error(request, "Bitte mindestens eine Spalte als Nachname, Name oder Firma zuordnen.")
        else:
            zaehler = imp.ausfuehren(kopf, zeilen, zuordnung, herkunft, request.user, dubletten_anlegen=bool(request.POST.get("dubletten_anlegen")))
            request.session.pop(IMPORT_SITZUNG, None)
            protokollieren("import", request.user, {"art": "kunden", "datei": daten["dateiname"], **zaehler})
            teile = [f"{zaehler['angelegt']} Kunden angelegt"]
            if zaehler["dublette"]:
                teile.append(f"{zaehler['dublette']} schon vorhandene übersprungen")
            if zaehler["doppelt"]:
                teile.append(f"{zaehler['doppelt']} doppelte Zeilen übersprungen")
            if zaehler["leer"]:
                teile.append(f"{zaehler['leer']} Zeilen ohne Namen übersprungen")
            messages.success(request, ", ".join(teile) + ".")
            return redirect(f"{reverse('kunden:liste')}?sort=neu")

    vorschau = imp.pruefen(kopf, zeilen, zuordnung)
    anzahl = {s: sum(1 for v in vorschau if v["status"] == s) for s in ("neu", "dublette", "doppelt", "leer")}
    spalten = [{"index": i, "kopf": k, "feld": zuordnung.get(i, ""), "beispiele": [z[i] for z in zeilen[:3] if z[i]][:2]} for i, k in enumerate(kopf)]
    belegt = {f for v in vorschau[:100] for f in v["werte"]}
    felder_sichtbar = [f for f, _ in imp.FELDER if f in belegt and f not in ("anrede", "titel", "notizen", "quelle")]
    return render(request, "kunden/import.html", {
        "schritt": "pruefen", "dateiname": daten["dateiname"], "spalten": spalten, "felder": imp.FELDER,
        "vorschau": vorschau[:100], "gesamt": len(vorschau), "anzahl": anzahl, "herkunft": herkunft,
        "felder_sichtbar": [(f, imp.FELD_NAMEN[f]) for f in felder_sichtbar][:9],
    })
