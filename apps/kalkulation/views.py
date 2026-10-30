from decimal import Decimal

from django.contrib import messages
from django.db import transaction
from django.db.models import Count, Q
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_POST

from apps.core.audit import protokollieren
from apps.core.rechte import hat_recht, recht_erforderlich
from apps.projekte.models import Projekt

from . import engine
from .forms import STAMMDATEN, BauteilFormSet, KalkulationForm, LieferantenpreisFormSet, MaterialForm, PositionKopfForm, SchnellForm, stamm_form
from .models import (
    Bestellung, Kalkulation, KalkPosition, KalkulationsEinstellungen, Lieferant, Material, Materialart, Materialbedarf, Moebeltyp, Restplatte,
)

D = Decimal


def _materialarten_mit_material():
    arten = list(Materialart.objects.filter(in_schnellkalkulation=True))
    materialien = Material.objects.filter(aktiv=True, materialart__in=arten).order_by("bezeichnung")
    je_art = {a.pk: [] for a in arten}
    for m in materialien:
        je_art[m.materialart_id].append(m)
    return [(a, je_art[a.pk]) for a in arten]


# ---------------------------------------------------------------------------
# Liste
# ---------------------------------------------------------------------------


@recht_erforderlich("kalkulation.sehen")
def liste(request):
    qs = Kalkulation.objects.select_related("projekt__kunde").annotate(anzahl=Count("positionen"))
    q = request.GET.get("q", "").strip()
    if q:
        qs = qs.filter(Q(titel__icontains=q) | Q(nummer__icontains=q) | Q(projekt__titel__icontains=q) | Q(projekt__nummer__icontains=q) | Q(projekt__kunde__name_norm__icontains=q.lower()))
    return render(request, "kalkulation/liste.html", {"kalkulationen": qs.order_by("-geaendert")[:200], "q": q})


# ---------------------------------------------------------------------------
# Schnellkalkulation
# ---------------------------------------------------------------------------


def _vorschau_kalkulation(request, basis=None):
    k = Kalkulation(
        exakte_plattenkosten=bool(request.POST.get("exakte_plattenkosten")) if basis is None else basis.exakte_plattenkosten,
        mit_montage=(request.POST.get("mit_montage", "on") == "on") if basis is None else basis.mit_montage,
        anzahl_fahrten=basis.anzahl_fahrten if basis else 1,
        planung_stunden=basis.planung_stunden if basis else None,
        parameter=basis.parameter if basis else KalkulationsEinstellungen.aktuell().als_dict(),
    )
    return k


@recht_erforderlich("kalkulation.bearbeiten")
def schnell(request, pos_pk=None):
    pos = get_object_or_404(KalkPosition.objects.select_related("kalkulation__projekt"), pk=pos_pk) if pos_pk else None
    kalkulation = pos.kalkulation if pos else None
    if not kalkulation and request.GET.get("kalkulation"):
        kalkulation = get_object_or_404(Kalkulation, pk=request.GET["kalkulation"])
    projekt = kalkulation.projekt if kalkulation else None
    if not projekt and (request.GET.get("projekt") or request.POST.get("projekt")):
        projekt = Projekt.objects.filter(pk=request.GET.get("projekt") or request.POST.get("projekt")).first()
    einst = KalkulationsEinstellungen.aktuell()
    initial = {}
    if not pos:
        initial = {"material": einst.standard_korpusmaterial_id, "mit_kanten": True}
        if projekt:
            art_typ = {"einbau": "Einbauschrank", "kueche": "Küchenunterschrank"}.get(projekt.art)
            mt = Moebeltyp.objects.filter(name=art_typ).first() if art_typ else None
            if mt:
                initial["moebeltyp"] = mt.pk
                initial["tiefe_mm"] = mt.standard_tiefe_mm
            initial["bezeichnung"] = projekt.titel
    form = SchnellForm(request.POST or None, instance=pos, initial=initial)
    if request.method == "POST" and form.is_valid():
        if not projekt:
            messages.error(request, "Zum Speichern bitte ein Projekt wählen – oder eine neue Anfrage anlegen.")
        else:
            with transaction.atomic():
                if not kalkulation:
                    kalkulation = Kalkulation.objects.create(projekt=projekt, titel=projekt.titel, erstellt_von=request.user)
                    protokollieren("angelegt", kalkulation)
                obj = form.save(commit=False)
                obj.kalkulation = kalkulation
                if not obj.pk:
                    obj.sortierung = (kalkulation.positionen.count() + 1) * 10
                obj.save()
                engine.speichern(kalkulation)
            messages.success(request, f"„{obj.bezeichnung}“ {'gespeichert' if pos else 'übernommen'}: {obj.kalkulation.netto} € netto gesamt.")
            if request.POST.get("weiter") == "neu":
                return redirect(f"{reverse('kalkulation:schnell')}?kalkulation={kalkulation.pk}")
            return redirect(kalkulation)
    offene = Projekt.objects.filter(status__in=["anfrage", "angebot", "auftrag"]).select_related("kunde").order_by("-angelegt")[:50] if not projekt else []
    arten = _materialarten_mit_material()
    aktive_art = ""
    mat_id = form["material"].value()
    if mat_id:
        aktive_art = str(Material.objects.filter(pk=mat_id).values_list("materialart_id", flat=True).first() or "")
    if not aktive_art and arten:
        aktive_art = str(arten[0][0].pk)
    return render(request, "kalkulation/schnell.html", {
        "aktive_art": aktive_art,
        "form": form, "pos": pos, "kalkulation": kalkulation, "projekt": projekt, "offene_projekte": offene,
        "materialarten": arten, "moebeltypen": Moebeltyp.objects.filter(aktiv=True),
    })


@require_POST
@recht_erforderlich("kalkulation.sehen")
def vorschau(request):
    """HTMX: Preis live berechnen, ohne zu speichern."""
    basis = None
    if request.POST.get("kalkulation"):
        basis = Kalkulation.objects.filter(pk=request.POST["kalkulation"]).first()
    form = SchnellForm(request.POST)
    form.is_valid()  # Werte übernehmen, Fehler ignorieren – Vorschau soll auch halbfertig rechnen
    pos = KalkPosition(**{k: v for k, v in form.cleaned_data.items() if k in {f.name for f in KalkPosition._meta.fields}})
    if not pos.menge:
        pos.menge = D("1")
    if pos.zuschlag_prozent is None:
        pos.zuschlag_prozent = D("0")
    ergebnis = None
    if pos.breite_mm and pos.hoehe_mm:
        k = _vorschau_kalkulation(request, basis)
        # Auftragskosten nur, wenn es die erste Position ist (sonst sind sie schon verteilt)
        weitere = basis is not None and basis.positionen.exclude(pk=request.POST.get("pos") or 0).exists()
        ergebnis = engine.berechnen(k, positionen=[pos], ohne_auftragskosten=weitere)
    return render(request, "kalkulation/_vorschau.html", {"e": ergebnis, "zeile": ergebnis["positionen"][0] if ergebnis else None, "pos": pos,
                                                          "darf_einkauf": hat_recht(request.user, "preise.einkauf")})


@recht_erforderlich("kalkulation.bearbeiten")
def neu(request):
    """Neue (Detail-)Kalkulation für ein Projekt."""
    projekt = get_object_or_404(Projekt, pk=request.GET.get("projekt"))
    with transaction.atomic():
        k = Kalkulation.objects.create(projekt=projekt, titel=projekt.titel, erstellt_von=request.user)
        if request.GET.get("art") == "detail":
            pos = KalkPosition.objects.create(kalkulation=k, bezeichnung=projekt.titel, ist_detail=True, sortierung=10)
            return redirect("kalkulation:bauteile", pos_pk=pos.pk)
    return redirect(f"{reverse('kalkulation:schnell')}?kalkulation={k.pk}")


# ---------------------------------------------------------------------------
# Kalkulation
# ---------------------------------------------------------------------------


def _kalkulation(pk):
    return get_object_or_404(Kalkulation.objects.select_related("projekt__kunde"), pk=pk)


@recht_erforderlich("kalkulation.sehen")
def detail(request, pk):
    k = _kalkulation(pk)
    if not k.ergebnis or request.GET.get("neu_rechnen"):
        engine.speichern(k)
    form = KalkulationForm(instance=k)
    positionen = list(k.positionen.select_related("moebeltyp", "material", "front_material", "oberflaeche").prefetch_related("bauteile"))
    zeilen = {z.get("id"): z for z in k.ergebnis.get("positionen", [])}
    for p in positionen:
        p.zeile = zeilen.get(p.pk, {})
    from apps.belege.models import Beleg

    angebote = Beleg.objects.filter(kalkulation=k).order_by("-pk")
    aktuell = KalkulationsEinstellungen.aktuell().als_dict()
    saetze_alt = {k_: v for k_, v in aktuell.items() if str(k.parameter.get(k_)) != str(v)}
    return render(request, "kalkulation/detail.html", {
        "k": k, "e": k.ergebnis, "s": k.ergebnis.get("summen", {}), "positionen": positionen, "form": form, "angebote": angebote,
        "saetze_alt": saetze_alt, "darf_einkauf": hat_recht(request.user, "preise.einkauf"),
        "auftragszeilen": [z for z in k.ergebnis.get("positionen", []) if z.get("auftragskosten")],
        "restplatten": _passende_reste(k),
    })


def _passende_reste(k):
    ids = [m["material_id"] for m in k.ergebnis.get("material", []) if m.get("platten")]
    if not ids:
        return []
    mats = Material.objects.filter(pk__in=ids)
    dekore = {m.dekornummer for m in mats if m.dekornummer}
    return list(Restplatte.objects.filter(verbraucht=False).filter(Q(material__in=mats) | Q(dekornummer__in=dekore)).exclude(reserviert_fuer__isnull=False).select_related("material")[:10])


@require_POST
@recht_erforderlich("kalkulation.bearbeiten")
def einstellungen(request, pk):
    k = _kalkulation(pk)
    form = KalkulationForm(request.POST, instance=k)
    if form.is_valid():
        form.save()
        if request.POST.get("saetze_aktualisieren"):
            k.parameter = KalkulationsEinstellungen.aktuell().als_dict()
            k.save(update_fields=["parameter"])
            messages.success(request, "Aktuelle Sätze übernommen.")
        engine.speichern(k)
    return redirect(k)


@require_POST
@recht_erforderlich("kalkulation.bearbeiten")
def position_aktion(request, pos_pk):
    pos = get_object_or_404(KalkPosition.objects.select_related("kalkulation"), pk=pos_pk)
    k = pos.kalkulation
    aktion = request.POST.get("aktion")
    if aktion == "loeschen":
        pos.delete()
        messages.success(request, "Position gelöscht.")
    elif aktion == "kopieren":
        bauteile = list(pos.bauteile.all())
        pos.pk = None
        pos.bezeichnung = f"{pos.bezeichnung} (Kopie)"
        pos.sortierung += 1
        pos.save()
        for b in bauteile:
            b.pk = None
            b.position = pos
            b.save()
    elif aktion == "detail":
        engine.in_detail_uebernehmen(pos)
        engine.speichern(k)
        messages.success(request, "In die Detailkalkulation übernommen – jetzt jedes Bauteil anpassen.")
        return redirect("kalkulation:bauteile", pos_pk=pos.pk)
    elif aktion in ("hoch", "runter"):
        liste_ = list(k.positionen.order_by("sortierung", "pk"))
        i = liste_.index(pos)
        j = i - 1 if aktion == "hoch" else i + 1
        if 0 <= j < len(liste_):
            liste_[i], liste_[j] = liste_[j], liste_[i]
            for n, p in enumerate(liste_, start=1):
                KalkPosition.objects.filter(pk=p.pk).update(sortierung=n * 10)
    elif aktion == "neue_detail":
        pass
    engine.speichern(k)
    return redirect(k)


@recht_erforderlich("kalkulation.bearbeiten")
def detail_position_neu(request, pk):
    k = _kalkulation(pk)
    pos = KalkPosition.objects.create(kalkulation=k, bezeichnung="Neue Position", ist_detail=True, sortierung=(k.positionen.count() + 1) * 10)
    return redirect("kalkulation:bauteile", pos_pk=pos.pk)


@recht_erforderlich("kalkulation.bearbeiten")
def bauteile(request, pos_pk):
    pos = get_object_or_404(KalkPosition.objects.select_related("kalkulation__projekt"), pk=pos_pk)
    k = pos.kalkulation
    kopf = PositionKopfForm(request.POST or None, instance=pos, prefix="kopf")
    formset = BauteilFormSet(request.POST or None, instance=pos, prefix="teile")
    if request.method == "POST":
        if kopf.is_valid() and formset.is_valid():
            with transaction.atomic():
                kopf.save()
                for i, f in enumerate(formset.forms):
                    if f.cleaned_data and not f.cleaned_data.get("DELETE"):
                        f.instance.sortierung = (i + 1) * 10
                formset.save()
                if not pos.ist_detail:
                    pos.ist_detail = True
                    pos.save(update_fields=["ist_detail"])
                engine.speichern(k)
            messages.success(request, "Bauteile gespeichert und neu gerechnet.")
            if request.POST.get("fertig"):
                return redirect(k)
            return redirect("kalkulation:bauteile", pos_pk=pos.pk)
        messages.error(request, "Bitte die markierten Felder prüfen.")
    zeile = next((z for z in k.ergebnis.get("positionen", []) if z.get("id") == pos.pk), None)
    return render(request, "kalkulation/bauteile.html", {"pos": pos, "k": k, "kopf": kopf, "formset": formset, "zeile": zeile,
                                                         "darf_einkauf": hat_recht(request.user, "preise.einkauf")})


# ---------------------------------------------------------------------------
# Angebot und Material
# ---------------------------------------------------------------------------


@require_POST
@recht_erforderlich("belege.bearbeiten")
def angebot_erstellen(request, pk):
    from apps.belege import services as beleg_services

    from .ki_texte import texte_fuer

    k = _kalkulation(pk)
    engine.speichern(k)
    positionen = list(k.positionen.select_related("moebeltyp", "material", "front_material", "oberflaeche"))
    if not positionen:
        messages.error(request, "Die Kalkulation hat noch keine Positionen.")
        return redirect(k)
    mit_ki = request.POST.get("ki") == "1"
    if mit_ki:
        texte, ki_benutzt = texte_fuer(k, positionen, benutzer=request.user)
    else:
        from .ki_texte import vorlage_text

        zeilen = {z.get("id"): z for z in k.ergebnis.get("positionen", [])}
        texte, ki_benutzt = {p.pk: (p.bezeichnung, p.langtext or vorlage_text(p, zeilen.get(p.pk))[1]) for p in positionen}, False
    zeilen = {z.get("id"): z for z in k.ergebnis.get("positionen", [])}
    daten = []
    for p in positionen:
        kurz, lang = texte[p.pk]
        if p.langtext and not mit_ki:
            lang = p.langtext
        daten.append({
            "bezeichnung": kurz, "langtext": lang, "menge": p.menge, "einheit": "Stk", "einzelpreis": D(zeilen.get(p.pk, {}).get("ep", "0")),
            "optional": p.optional, "kalk_position": p, "quelle": "kalkulation",
        })
        if mit_ki and ki_benutzt and not p.langtext:
            KalkPosition.objects.filter(pk=p.pk).update(langtext=lang)
    for z in k.ergebnis.get("positionen", []):
        if z.get("auftragskosten"):
            daten.append({"bezeichnung": z["bezeichnung"], "menge": D("1"), "einheit": "psch", "einzelpreis": D(z["ep"]), "quelle": "kalkulation"})
    beleg = beleg_services.beleg_anlegen(k.projekt, "angebot", daten, kalkulation=k, user=request.user, betreff=f"Angebot {k.projekt.titel}")
    k.status = Kalkulation.Status.FREIGEGEBEN
    k.save(update_fields=["status"])
    messages.success(request, "Angebot erstellt" + (" – Texte von der KI formuliert, bitte kurz prüfen." if ki_benutzt else "."))
    return redirect(beleg)


@require_POST
@recht_erforderlich("bestellung.bearbeiten")
def material_uebernehmen(request, pk):
    k = _kalkulation(pk)
    engine.speichern(k)
    with transaction.atomic():
        geloescht, _ = Materialbedarf.objects.filter(kalkulation=k, status=Materialbedarf.Status.OFFEN, bestellung__isnull=True).delete()
        vorhanden = set(Materialbedarf.objects.filter(kalkulation=k).values_list("material_id", flat=True))
        neu = 0
        materialien = {m.pk: m for m in Material.objects.filter(pk__in=[z["material_id"] for z in k.ergebnis.get("material", [])]).prefetch_related("lieferantenpreise__lieferant")}
        for i, z in enumerate(k.ergebnis.get("material", [])):
            m = materialien.get(z["material_id"])
            if not m or m.pk in vorhanden:
                continue
            bester = m.bester_preis()
            menge = D(z["menge"])
            if m.einheit in ("Stk", "Set", "Paar"):
                menge = menge.to_integral_value(rounding="ROUND_CEILING")
            Materialbedarf.objects.create(
                projekt=k.projekt, kalkulation=k, material=m, gruppe=z["gruppe"], bezeichnung=m.bezeichnung, dekor=m.dekor,
                artikelnummer=bester.artikelnummer if bester else "", lieferant=bester.lieferant if bester else None, menge=menge,
                einheit=z["einheit"], plattenanzahl=z.get("platten"), ek_preis=m.ek_preis, sortierung=i,
                status=Materialbedarf.Status.VORRAETIG if (m.lagerartikel and z["gruppe"] in ("beschlag", "kleinmaterial")) else Materialbedarf.Status.OFFEN,
            )
            neu += 1
        if not Materialbedarf.objects.filter(kalkulation=k, ist_kleinmaterial=True).exists():
            Materialbedarf.objects.create(projekt=k.projekt, kalkulation=k, gruppe="kleinmaterial", bezeichnung="Kleinmaterial (Schrauben, Leim, Dübel) prüfen",
                                          menge=D("1"), einheit="psch", ist_kleinmaterial=True, sortierung=999)
    messages.success(request, f"Materialliste erstellt: {neu} Positionen. Vorrätiges abhaken, Rest gesammelt bestellen.")
    return redirect(f"{k.projekt.get_absolute_url()}?tab=material")


def _material_kontext(projekt, user):
    bedarf = list(projekt.materialbedarf.select_related("lieferant", "material", "bestellung"))
    gruppen = {}
    for b in bedarf:
        gruppen.setdefault(b.get_status_display() if b.status != "offen" else "Zu bestellen", []).append(b)
    return {
        "projekt": projekt, "bedarf": bedarf, "lieferanten": Lieferant.objects.filter(aktiv=True),
        "offen": [b for b in bedarf if b.status == "offen"], "darf_einkauf": hat_recht(user, "preise.einkauf"),
        "darf_bestellen": hat_recht(user, "bestellung.bearbeiten"), "kalkulationen": projekt.kalkulationen.all() if hat_recht(user, "kalkulation.sehen") else [],
        "summe": sum((b.ek_summe for b in bedarf if not b.ist_kleinmaterial), D("0")),
    }


@recht_erforderlich("bestellung.sehen")
def projekt_material(request, projekt_pk):
    projekt = get_object_or_404(Projekt, pk=projekt_pk)
    if request.method == "POST":
        if not hat_recht(request.user, "bestellung.bearbeiten"):
            raise Http404
        b = get_object_or_404(Materialbedarf, pk=request.POST.get("bedarf"), projekt=projekt)
        if request.POST.get("status") in Materialbedarf.Status.values:
            b.status = request.POST["status"]
        if request.POST.get("lieferant"):
            b.lieferant = Lieferant.objects.filter(pk=request.POST["lieferant"]).first()
        if "menge" in request.POST:
            b.menge = engine.d(request.POST["menge"], b.menge)
        b.save()
    return render(request, "kalkulation/_projekt_material.html", _material_kontext(projekt, request.user))


@recht_erforderlich("bestellung.sehen")
def bestellungen(request):
    offen = Materialbedarf.objects.filter(status=Materialbedarf.Status.OFFEN, ist_kleinmaterial=False).select_related("lieferant", "projekt", "material")
    je_lieferant = {}
    for b in offen:
        je_lieferant.setdefault(b.lieferant, []).append(b)
    gruppen = sorted(je_lieferant.items(), key=lambda x: (x[0] is None, str(x[0] or "")))
    laufend = Bestellung.objects.exclude(status__in=["geliefert", "storniert"]).select_related("lieferant", "projekt").annotate(n=Count("positionen"))
    erledigt = Bestellung.objects.filter(status__in=["geliefert", "storniert"]).select_related("lieferant", "projekt")[:30]
    return render(request, "kalkulation/bestellungen.html", {"gruppen": gruppen, "laufend": laufend, "erledigt": erledigt,
                                                             "darf_einkauf": hat_recht(request.user, "preise.einkauf"), "lieferanten": Lieferant.objects.filter(aktiv=True)})


@require_POST
@recht_erforderlich("bestellung.bearbeiten")
def bestellung_anlegen(request):
    ids = request.POST.getlist("bedarf")
    bedarf = list(Materialbedarf.objects.filter(pk__in=ids, status=Materialbedarf.Status.OFFEN).select_related("lieferant", "projekt"))
    if not bedarf:
        messages.error(request, "Bitte Positionen auswählen.")
        return redirect("kalkulation:bestellungen")
    lieferant = Lieferant.objects.filter(pk=request.POST.get("lieferant")).first() or bedarf[0].lieferant
    if not lieferant:
        messages.error(request, "Bitte einen Lieferanten wählen.")
        return redirect("kalkulation:bestellungen")
    projekte = {b.projekt_id for b in bedarf}
    with transaction.atomic():
        best = Bestellung.objects.create(lieferant=lieferant, projekt=bedarf[0].projekt if len(projekte) == 1 else None, erstellt_von=request.user)
        Materialbedarf.objects.filter(pk__in=[b.pk for b in bedarf]).update(bestellung=best, lieferant=lieferant)
    messages.success(request, f"Bestellung {best.nummer} bei {lieferant} vorbereitet.")
    return redirect("kalkulation:bestellung", pk=best.pk)


@recht_erforderlich("bestellung.sehen")
def bestellung(request, pk):
    best = get_object_or_404(Bestellung.objects.select_related("lieferant", "projekt"), pk=pk)
    if request.method == "POST" and hat_recht(request.user, "bestellung.bearbeiten"):
        aktion = request.POST.get("aktion")
        heute = timezone.localdate()
        if aktion == "bestellt":
            best.status = Bestellung.Status.BESTELLT
            best.bestellt_am = heute
            best.positionen.update(status=Materialbedarf.Status.BESTELLT)
        elif aktion == "geliefert":
            best.status = Bestellung.Status.GELIEFERT
            for b in best.positionen.all():
                b.status = Materialbedarf.Status.GELIEFERT
                b.geliefert_menge = b.menge
                b.save(update_fields=["status", "geliefert_menge"])
        elif aktion == "storniert":
            best.status = Bestellung.Status.STORNIERT
            best.positionen.update(status=Materialbedarf.Status.OFFEN, bestellung=None)
        elif aktion == "speichern":
            best.liefertermin = request.POST.get("liefertermin") or None
            best.lieferadresse = request.POST.get("lieferadresse", best.lieferadresse)[:300]
            best.notiz = request.POST.get("notiz", "")
        best.save()
        protokollieren(aktion or "geaendert", best)
        return redirect("kalkulation:bestellung", pk=best.pk)
    from apps.core.models import Firma

    positionen = list(best.positionen.select_related("projekt", "material"))
    text = _bestelltext(best, positionen, Firma.aktuell())
    return render(request, "kalkulation/bestellung.html", {"b": best, "positionen": positionen, "text": text, "darf_einkauf": hat_recht(request.user, "preise.einkauf")})


def _bestelltext(best, positionen, firma):
    zeilen = [f"Guten Tag,", "", f"wir bestellen{f' (Kundennr. {best.lieferant.kundennummer})' if best.lieferant.kundennummer else ''}:", ""]
    for b in positionen:
        art = f" – Art.-Nr. {b.artikelnummer}" if b.artikelnummer else ""
        kommission = f" – Kommission {b.projekt.nummer}" if b.projekt_id else ""
        zeilen.append(f"• {b.bestellmenge_text} {b.bezeichnung}{art}{kommission}")
    zeilen += ["", f"Lieferung an: {best.lieferadresse or 'Werkstatt'}"]
    if best.liefertermin:
        zeilen.append(f"Gewünschter Liefertermin: {best.liefertermin:%d.%m.%Y}")
    zeilen += ["", f"Bitte bestätigen Sie die Bestellung {best.nummer}.", "", "Vielen Dank und freundliche Grüße", firma.name]
    return "\n".join(zeilen)


# ---------------------------------------------------------------------------
# Stammdaten
# ---------------------------------------------------------------------------


@recht_erforderlich("kalkulation.sehen")
def stammdaten(request):
    zahlen = {s: m.objects.count() for s, (m, *_rest) in STAMMDATEN.items()}
    einst = KalkulationsEinstellungen.aktuell()
    veraltet = Material.objects.filter(aktiv=True, preis_stand__lt=timezone.localdate() - timezone.timedelta(days=einst.preise_veraltet_tage)).count()
    return render(request, "kalkulation/stammdaten/uebersicht.html", {
        "bereiche": [(s, t, i, zahlen[s], h) for s, (m, t, i, f, sp, h) in STAMMDATEN.items()], "materialien": Material.objects.count(),
        "veraltet": veraltet, "einst": einst,
    })


@recht_erforderlich("kalkulation.sehen")
def materialien(request):
    if not hat_recht(request.user, "preise.einkauf"):
        raise Http404
    qs = Material.objects.select_related("materialart").prefetch_related("lieferantenpreise__lieferant")
    q = request.GET.get("q", "").strip()
    art = request.GET.get("art", "")
    if q:
        for t in q.split():
            qs = qs.filter(Q(bezeichnung__icontains=t) | Q(dekor__icontains=t) | Q(dekornummer__icontains=t) | Q(hersteller__icontains=t) | Q(lieferantenpreise__artikelnummer__icontains=t)).distinct()
    if art:
        qs = qs.filter(materialart_id=art)
    einst = KalkulationsEinstellungen.aktuell()
    grenze = timezone.localdate() - timezone.timedelta(days=einst.preise_veraltet_tage)
    ctx = {"materialien": qs[:500], "q": q, "art": art, "arten": Materialart.objects.all(), "grenze": grenze}
    if request.headers.get("HX-Request") and request.GET.get("teil"):
        return render(request, "kalkulation/stammdaten/_materialien_tabelle.html", ctx)
    return render(request, "kalkulation/stammdaten/materialien.html", ctx)


@recht_erforderlich("stammdaten.pflegen")
def material_bearbeiten(request, pk=None):
    obj = get_object_or_404(Material, pk=pk) if pk else Material(materialart=Materialart.objects.filter(pk=request.GET.get("art")).first() or Materialart.objects.first())
    form = MaterialForm(request.POST or None, instance=obj)
    formset = LieferantenpreisFormSet(request.POST or None, instance=obj, prefix="preise")
    if request.method == "POST":
        if request.POST.get("loeschen") and obj.pk:
            obj.aktiv = False
            obj.save(update_fields=["aktiv"])
            messages.success(request, "Material deaktiviert (bleibt in alten Kalkulationen erhalten).")
            return redirect("kalkulation:materialien")
        if form.is_valid() and formset.is_valid():
            if form.has_changed() and "preis" in form.changed_data:
                form.instance.preis_stand = timezone.localdate()
            m = form.save()
            formset.instance = m
            formset.save()
            messages.success(request, f"{m} gespeichert.")
            return redirect("kalkulation:materialien")
    return render(request, "kalkulation/stammdaten/material.html", {"form": form, "formset": formset, "obj": obj})


@recht_erforderlich("kalkulation.sehen")
def stamm_liste(request, bereich):
    if bereich not in STAMMDATEN:
        raise Http404
    modell, titel, icon, felder, spalten, hilfe = STAMMDATEN[bereich]
    objekte = modell.objects.all()
    if bereich == "beschlagregeln":
        objekte = objekte.select_related("material")
    return render(request, "kalkulation/stammdaten/liste.html", {
        "bereich": bereich, "titel": titel, "icon": icon, "spalten": spalten, "hilfe": hilfe,
        "zeilen": [(o, [getattr(o, s)() if callable(getattr(o, s)) else getattr(o, s) for s, _ in spalten]) for o in objekte],
    })


@recht_erforderlich("stammdaten.pflegen")
def stamm_bearbeiten(request, bereich, pk=None):
    if bereich not in STAMMDATEN:
        raise Http404
    modell, titel, icon, felder, spalten, hilfe = STAMMDATEN[bereich]
    obj = get_object_or_404(modell, pk=pk) if pk else modell()
    form = stamm_form(modell, felder)(request.POST or None, instance=obj)
    if request.method == "POST":
        if request.POST.get("loeschen") and obj.pk:
            try:
                obj.delete()
                messages.success(request, "Gelöscht.")
            except Exception:
                if hasattr(obj, "aktiv"):
                    obj.aktiv = False
                    obj.save()
                    messages.info(request, "Wird noch verwendet – deshalb deaktiviert statt gelöscht.")
                else:
                    messages.error(request, "Wird noch verwendet und kann nicht gelöscht werden.")
            return redirect("kalkulation:stamm_liste", bereich=bereich)
        if form.is_valid():
            form.save()
            messages.success(request, "Gespeichert.")
            return redirect("kalkulation:stamm_liste", bereich=bereich)
    return render(request, "kalkulation/stammdaten/formular.html", {"form": form, "obj": obj, "bereich": bereich, "titel": titel, "hilfe": hilfe})
