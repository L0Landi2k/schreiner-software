"""Oberfläche der Belege: Liste, Editor/Detail, Aktionen, Textbausteine, DATEV."""
import json
from datetime import date, timedelta

from django.contrib import messages
from django.core.exceptions import PermissionDenied
from django.core.paginator import Paginator
from django.db.models import Case, F, Q, Sum, When
from django.db.models.functions import Abs
from django.http import FileResponse, Http404, HttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.template.loader import render_to_string
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_POST

from apps.core.models import AuditLog, Firma
from apps.core.rechte import hat_recht, pruefe, recht_erforderlich

from . import datev, ki_texte, services
from .erechnung import steuergruppen
from .templatetags.beleg_ui import geld
from .models import Beleg, BelegGesperrt, BelegPosition, DatevExport, Textbaustein
from .services import BelegFehler, dezimal

T = Beleg.Typ
S = Beleg.Status
ART = BelegPosition.Art

TYP_FILTER = [
    ("", "Alle"),
    ("angebot", "Angebote"),
    ("auftragsbestaetigung", "Aufträge"),
    ("rechnungen", "Rechnungen"),
]
STATUS_FILTER = [
    ("", "Alle Status"),
    ("entwurf", "Entwurf"),
    ("offen", "Offen"),
    ("ueberfaellig", "Überfällig"),
    ("angenommen", "Angenommen"),
    ("bezahlt", "Bezahlt"),
    ("abgelehnt", "Abgelehnt"),
    ("storniert", "Storniert"),
    ("erledigt", "Erledigt"),
]
ZEITRAUM_FILTER = [
    ("", "Gesamter Zeitraum"),
    ("monat", "Dieser Monat"),
    ("vormonat", "Letzter Monat"),
    ("quartal", "Dieses Quartal"),
    ("jahr", "Dieses Jahr"),
    ("vorjahr", "Letztes Jahr"),
    ("eigener", "Eigener Zeitraum"),
]
TYP_ICON = {
    T.ANGEBOT: ("file-text", "oak"),
    T.AUFTRAGSBESTAETIGUNG: ("file-check", "accent"),
    T.ABSCHLAGSRECHNUNG: ("receipt", "info"),
    T.RECHNUNG: ("receipt", "info"),
    T.SCHLUSSRECHNUNG: ("receipt", "info"),
    T.STORNO: ("undo-2", "bad"),
    T.GUTSCHRIFT: ("undo-2", "warn"),
}


def _ist_htmx(request):
    return request.headers.get("HX-Request") == "true"


def _datum(text):
    try:
        return date.fromisoformat(text) if text else None
    except ValueError:
        return None


def _zeitraum(schluessel, von=None, bis=None, heute=None):
    heute = heute or timezone.localdate()
    if schluessel == "monat":
        return heute.replace(day=1), heute
    if schluessel == "vormonat":
        return datev.zeitraum_vormonat(heute)
    if schluessel == "quartal":
        start_monat = (heute.month - 1) // 3 * 3 + 1
        return heute.replace(month=start_monat, day=1), heute
    if schluessel == "jahr":
        return heute.replace(month=1, day=1), heute
    if schluessel == "vorjahr":
        return date(heute.year - 1, 1, 1), date(heute.year - 1, 12, 31)
    if schluessel == "eigener":
        return _datum(von), _datum(bis)
    return None, None


GUTSCHRIFT_TYPEN = [T.STORNO, T.GUTSCHRIFT]
FORDERUNG_TYPEN = [t for t in Beleg.RECHNUNGSTYPEN if t not in GUTSCHRIFT_TYPEN]


def vorzeichen_summe(qs, feld="brutto"):
    """Summe mit Vorzeichen: Storno und Gutschrift mindern immer (unabhängig davon, wie sie erfasst sind)."""
    wert = Case(When(typ__in=GUTSCHRIFT_TYPEN, then=-Abs(F(feld))), default=F(feld))
    return qs.aggregate(s=Sum(wert))["s"] or 0


def ueberfaellig_filter(qs, heute=None):
    heute = heute or timezone.localdate()
    return qs.filter(typ__in=FORDERUNG_TYPEN, status=S.OFFEN, brutto__gt=0).extra(
        where=["belege_beleg.datum + belege_beleg.zahlungsziel_tage < %s"], params=[heute]
    )


# ---------------------------------------------------------------------------
# Liste
# ---------------------------------------------------------------------------


@recht_erforderlich("belege.sehen")
def liste(request):
    heute = timezone.localdate()
    typ = request.GET.get("typ", "")
    status = request.GET.get("status", "")
    zeitraum = request.GET.get("zeitraum", "")
    q = request.GET.get("q", "").strip()
    von, bis = _zeitraum(zeitraum, request.GET.get("von"), request.GET.get("bis"), heute)

    qs = Beleg.objects.select_related("kunde", "projekt")
    if typ == "rechnungen":
        qs = qs.filter(typ__in=Beleg.RECHNUNGSTYPEN)
    elif typ in T.values:
        qs = qs.filter(typ=typ)
    if status == "entwurf":
        qs = qs.filter(festgeschrieben__isnull=True)
    elif status == "ueberfaellig":
        qs = ueberfaellig_filter(qs, heute)
    elif status in S.values:
        qs = qs.filter(status=status)
    if von:
        qs = qs.filter(datum__gte=von)
    if bis:
        qs = qs.filter(datum__lte=bis)
    if q:
        bedingung = Q()
        for wort in q.split():
            bedingung &= (
                Q(nummer__icontains=wort) | Q(betreff__icontains=wort) | Q(kunde__firma__icontains=wort)
                | Q(kunde__nachname__icontains=wort) | Q(kunde__vorname__icontains=wort) | Q(projekt__titel__icontains=wort)
                | Q(projekt__nummer__icontains=wort) | Q(positionen__bezeichnung__icontains=wort)
            )
        qs = qs.filter(bedingung).distinct()
    qs = qs.order_by("-datum", "-angelegt")

    seite = Paginator(qs, 40).get_page(request.GET.get("seite"))
    for b in seite:
        b.icon, b.icon_farbe = TYP_ICON.get(b.typ, ("file-text", ""))

    alle = Beleg.objects.all()
    offene_angebote = alle.filter(typ=T.ANGEBOT, status=S.OFFEN)
    offene_rechnungen = alle.filter(typ__in=Beleg.RECHNUNGSTYPEN, status=S.OFFEN)
    ueberfaellig = ueberfaellig_filter(alle, heute)
    kennzahlen = {
        "angebote_summe": offene_angebote.aggregate(s=Sum("netto"))["s"] or 0,
        "angebote_anzahl": offene_angebote.count(),
        # Offene Forderungen brutto: Rechnungen abzüglich offener Gutschriften/Stornos
        "rechnungen_summe": vorzeichen_summe(offene_rechnungen),
        "rechnungen_anzahl": offene_rechnungen.filter(typ__in=FORDERUNG_TYPEN).count(),
        "gutschriften_anzahl": offene_rechnungen.filter(typ__in=GUTSCHRIFT_TYPEN).count(),
        "ueberfaellig_summe": ueberfaellig.aggregate(s=Sum("brutto"))["s"] or 0,
        "ueberfaellig_anzahl": ueberfaellig.count(),
        "entwuerfe": alle.filter(festgeschrieben__isnull=True).count(),
    }
    parameter = request.GET.copy()
    parameter.pop("seite", None)
    ctx = {
        "seite": seite,
        "typ": typ,
        "status": status,
        "zeitraum": zeitraum,
        "von": von,
        "bis": bis,
        "q": q,
        "typ_filter": TYP_FILTER,
        "status_filter": STATUS_FILTER,
        "zeitraum_filter": ZEITRAUM_FILTER,
        "k": kennzahlen,
        "parameter": parameter.urlencode(),
        "gefiltert": bool(typ or status or zeitraum or q),
        "summe_auswahl": {"n": vorzeichen_summe(qs, "netto"), "b": vorzeichen_summe(qs, "brutto")} if (typ or status or zeitraum or q) else None,
    }
    vorlage = "belege/partials/_liste.html" if _ist_htmx(request) and request.GET.get("teil") else "belege/liste.html"
    return render(request, vorlage, ctx)


# ---------------------------------------------------------------------------
# Neu
# ---------------------------------------------------------------------------


NEU_TYPEN = [
    (T.ANGEBOT, "Angebot", "file-text", "Preisangebot an den Kunden"),
    (T.AUFTRAGSBESTAETIGUNG, "Auftragsbestätigung", "file-check", "Ohne vorheriges Angebot"),
    (T.RECHNUNG, "Rechnung", "receipt", "z. B. kleine Reparatur, Lieferung"),
    (T.ABSCHLAGSRECHNUNG, "Abschlagsrechnung", "badge-euro", "Anzahlung vor Fertigstellung"),
]


def _auftragsbasis(projekt):
    """Festgeschriebene Auftragsbestätigung (sonst angenommenes Angebot) der Kommission."""
    basis = Beleg.objects.filter(projekt=projekt, festgeschrieben__isnull=False).exclude(status__in=[S.STORNIERT, S.ABGELEHNT])
    return (
        basis.filter(typ=T.AUFTRAGSBESTAETIGUNG).order_by("-datum", "-pk").first()
        or basis.filter(typ=T.ANGEBOT, status=S.ANGENOMMEN).order_by("-datum", "-pk").first()
    )


def _entwurf_zum_projekt(request, projekt, typ):
    """Legt den Entwurf an – oder führt zum sinnvolleren Weg (vorhandene Rechnung, Rechnung aus dem Auftrag)."""
    if typ in (T.RECHNUNG, T.ABSCHLAGSRECHNUNG):
        vorhanden = services.rechnung_vorhanden(projekt)
        if vorhanden:
            messages.info(request, f"Für diese Kommission gibt es bereits {vorhanden.anzeige_titel}.")
            return redirect(vorhanden)
        basis = _auftragsbasis(projekt)
        if basis and typ == T.RECHNUNG:
            try:
                beleg = services.folgebeleg_erstellen(basis, T.RECHNUNG, user=request.user)
            except BelegFehler as fehler:
                messages.error(request, str(fehler))
                return redirect(basis)
            messages.success(request, f"{beleg.get_typ_display()} aus {basis.anzeige_titel} erstellt – alle beauftragten Positionen sind übernommen.")
            return redirect(beleg)
        if basis and typ == T.ABSCHLAGSRECHNUNG:
            return redirect(f"{basis.get_absolute_url()}?dialog=abschlag")
    # Doppelklick / Neu laden: leeren Entwurf von eben wiederverwenden
    leer = (
        Beleg.objects.filter(projekt=projekt, typ=typ, festgeschrieben__isnull=True, positionen__isnull=True,
                             erstellt_von=request.user, angelegt__gte=timezone.now() - timedelta(minutes=10))
        .order_by("-angelegt").first()
    )
    if leer:
        return redirect(leer)
    beleg = services.beleg_anlegen(projekt, typ, [], user=request.user)
    messages.success(request, f"{beleg.get_typ_display()} für {projekt.titel} angelegt.")
    return redirect(beleg)


@recht_erforderlich("belege.bearbeiten")
def neu(request):
    """/belege/neu/?projekt=<pk>&typ=angebot|abschlagsrechnung|rechnung legt direkt einen Entwurf an (Projekt-Tab)."""
    from apps.projekte.models import Projekt

    erlaubte = [t[0] for t in NEU_TYPEN]
    if request.method == "POST":
        projekt = get_object_or_404(Projekt, pk=request.POST.get("projekt") or 0)
        typ = request.POST.get("typ", T.ANGEBOT)
        if typ not in erlaubte:
            raise Http404
        return _entwurf_zum_projekt(request, projekt, typ)

    projekt_id, typ = request.GET.get("projekt", ""), request.GET.get("typ", "")
    projekt = Projekt.objects.select_related("kunde").filter(pk=projekt_id).first() if projekt_id.isdigit() else None
    if projekt and typ in erlaubte:
        return _entwurf_zum_projekt(request, projekt, typ)
    projekte = Projekt.objects.select_related("kunde").order_by("-geaendert")[:300]
    return render(request, "belege/neu.html", {
        "projekte": projekte, "projekt": projekt, "typen": NEU_TYPEN, "typ": typ if typ in erlaubte else T.ANGEBOT,
    })


# ---------------------------------------------------------------------------
# Detail / Editor
# ---------------------------------------------------------------------------


def _beleg(pk, sperren=False):
    qs = Beleg.objects.select_related("kunde", "projekt", "vorgaenger", "pdf", "xml", "erstellt_von", "festgeschrieben_von")
    return get_object_or_404(qs, pk=pk)


def _editierbar(beleg, user):
    return beleg.ist_entwurf and hat_recht(user, "belege.bearbeiten")


def _bausteine(beleg):
    """Textbausteine für die Auswahlmenüs im Editor – mit ersetzten Platzhaltern."""
    gruppen = {}
    for feld, kategorien in (("einleitung", services.EINLEITUNG_KATEGORIEN), ("schlusstext", services.SCHLUSS_KATEGORIEN)):
        katen = list(kategorien.get(beleg.typ, [])) + ["hinweis"]
        eintraege = []
        for b in Textbaustein.objects.filter(kategorie__in=katen).order_by("kategorie", "-standard", "sortierung"):
            eintraege.append({
                "id": b.pk, "titel": b.titel, "hinweis": b.kategorie == "hinweis",
                "text": services.platzhalter_ersetzen(b.text, beleg, nur_statische=True),
            })
        gruppen[feld] = eintraege
    gruppen["position"] = [
        {"id": b.pk, "titel": b.titel, "text": b.text}
        for b in Textbaustein.objects.filter(kategorie=Textbaustein.Kategorie.POSITION).order_by("sortierung")
    ]
    return gruppen


def naechster_schritt(beleg, user):
    """Die eine große Aktion in der Aktionsspalte."""
    if beleg.ist_entwurf:
        if hat_recht(user, "belege.finalisieren"):
            return {"aktion": "festschreiben", "titel": "Festschreiben & PDF", "icon": "lock",
                    "text": "Vergibt die Nummer, erzeugt das PDF" + (" mit E-Rechnung" if beleg.ist_rechnung else "") + " und legt es in der Projektakte ab."}
        return None
    if beleg.status == S.STORNIERT or beleg.typ == T.STORNO:
        return None
    if beleg.typ == T.ANGEBOT and beleg.status == S.OFFEN:
        return {"aktion": "folgebeleg", "typ": T.AUFTRAGSBESTAETIGUNG, "titel": "Auftragsbestätigung erstellen", "icon": "file-check",
                "text": "Kunde hat zugesagt: Angebot wird als angenommen markiert, alle Positionen werden übernommen."}
    if beleg.typ == T.ANGEBOT and beleg.status == S.ANGENOMMEN:
        ab = beleg.nachfolger.filter(typ=T.AUFTRAGSBESTAETIGUNG).exclude(status=S.STORNIERT).first()
        if ab:
            return {"aktion": "link", "url": ab.get_absolute_url(), "titel": "Zur Auftragsbestätigung", "icon": "arrow-right", "text": ""}
        return {"aktion": "folgebeleg", "typ": T.AUFTRAGSBESTAETIGUNG, "titel": "Auftragsbestätigung erstellen", "icon": "file-check", "text": ""}
    if beleg.typ == T.AUFTRAGSBESTAETIGUNG and beleg.status in (S.OFFEN, S.ANGENOMMEN):
        rechnung = services.rechnung_vorhanden(beleg.projekt)
        if rechnung:
            return {"aktion": "link", "url": rechnung.get_absolute_url(), "titel": f"Zur {rechnung.get_typ_display()}", "icon": "arrow-right", "text": ""}
        hat_abschlaege = services.abschlaege_fuer(Beleg(projekt=beleg.projekt)).exists()
        return {"aktion": "folgebeleg", "typ": T.SCHLUSSRECHNUNG if hat_abschlaege else T.RECHNUNG,
                "titel": "Schlussrechnung erstellen" if hat_abschlaege else "Rechnung erstellen", "icon": "receipt",
                "text": "Übernimmt alle beauftragten Positionen" + (" und zieht die gestellten Abschläge ab." if hat_abschlaege else ".")}
    if beleg.ist_rechnung and beleg.status == S.OFFEN:
        if beleg.brutto < 0:
            return {"aktion": "bezahlt", "titel": "Als erstattet markieren", "icon": "circle-check", "text": "Betrag wurde erstattet oder verrechnet."}
        return {"aktion": "bezahlt", "titel": "Als bezahlt markieren", "icon": "circle-check",
                "text": "Zahlungseingang erfassen." + (f" Seit {beleg.ueberfaellig_tage} Tagen überfällig." if beleg.ist_ueberfaellig else "")}
    return None


def _kontext(request, beleg):
    editierbar = _editierbar(beleg, request.user)
    positionen = list(beleg.positionen.all())
    kette = beleg.kette()
    protokoll = AuditLog.objects.filter(objekt_typ="belege.beleg", objekt_id=str(beleg.pk)).select_related("benutzer")[:12]
    optional_summe = sum((p.gesamt for p in positionen if p.optional and p.art in (ART.LEISTUNG, ART.ARTIKEL)), 0)
    fehler = services.pruefen(beleg) if beleg.ist_entwurf else []
    ctx = {
        "beleg": beleg,
        "editierbar": editierbar,
        "positionen": positionen,
        "kette": kette,
        "protokoll": protokoll,
        "optional_summe": optional_summe,
        "fehler": fehler,
        "hinweise": services.hinweise(beleg) if beleg.ist_entwurf else [],
        "schritt": naechster_schritt(beleg, request.user),
        "firma": Firma.aktuell(),
        "darf_finalisieren": hat_recht(request.user, "belege.finalisieren"),
        "darf_bearbeiten": hat_recht(request.user, "belege.bearbeiten"),
        "darf_ki": hat_recht(request.user, "ki.nutzen"),
        "icon": TYP_ICON.get(beleg.typ, ("file-text", ""))[0],
        "steuergruppen": steuergruppen(beleg)[0],
        "pruefsumme_ok": services.pruefsumme_ok(beleg) if beleg.ist_festgeschrieben else None,
        "abschlaege": list(beleg.abgezogene_abschlaege.order_by("datum")) if beleg.typ in (T.SCHLUSSRECHNUNG, T.STORNO) else [],
        "kann_abschlag": beleg.typ in (T.ANGEBOT, T.AUFTRAGSBESTAETIGUNG) and beleg.ist_festgeschrieben
        and beleg.status not in (S.STORNIERT, S.ABGELEHNT) and not services.rechnung_vorhanden(beleg.projekt),
        "privat": beleg.kunde.typ == beleg.kunde.Typ.PRIVAT,
        "platzhalter": services.PLATZHALTER,
        "leistungen_netto": beleg.netto + beleg.bereits_berechnet,
        "kette_hat_rechnung": any(k.ist_rechnung and k.status != S.STORNIERT for k in kette),
        "kunde_adresse_json": json.dumps("\n".join(beleg.kunde.adresszeilen)),
    }
    if editierbar:
        ctx["bausteine"] = _bausteine(beleg)
    return ctx


@recht_erforderlich("belege.sehen")
def detail(request, pk):
    beleg = _beleg(pk)
    ctx = _kontext(request, beleg)
    dialog = request.GET.get("dialog")
    erlaubt = {"abschlag": ctx["kann_abschlag"], "festschreiben": bool(ctx["schritt"]) and not ctx["fehler"]}
    ctx["start_dialog"] = json.dumps(dialog if erlaubt.get(dialog) else None)
    return render(request, "belege/detail.html", ctx)


def _antwort_teile(request, beleg, *, positionen=False, zeile=None, gespeichert=True):
    """HTMX-Antwort: Positionsliste und/oder Summen (out-of-band) neu zeichnen."""
    beleg.refresh_from_db()
    ctx = _kontext(request, beleg)
    teile = []
    if positionen:
        teile.append(render_to_string("belege/partials/_positionen.html", ctx, request))
    if zeile is not None:
        teile.append(f'<span id="pos-{zeile.pk}-gesamt" hx-swap-oob="true" class="pos-gesamt{" optional" if zeile.optional else ""}">'
                     + render_to_string("belege/partials/_pos_gesamt.html", {"p": zeile}, request) + "</span>")
    teile.append(render_to_string("belege/partials/_summen.html", {**ctx, "oob": True}, request))
    teile.append(render_to_string("belege/partials/_pruefung.html", {**ctx, "oob": True}, request))
    teile.append(f'<div id="mobil-summe" hx-swap-oob="true" class="strong">{geld(beleg.brutto)}</div>')
    if ctx["schritt"]:
        knopf = render_to_string("belege/partials/_schritt_knopf.html", ctx, request)
        teile.append(f'<div id="schritt-box" hx-swap-oob="true">{knopf}</div><div id="mobil-schritt" hx-swap-oob="true">{knopf}</div>')
    if gespeichert:
        teile.append(f'<span id="speicherstatus" hx-swap-oob="true" class="speicherstatus ok">Gespeichert {timezone.localtime():%H:%M}</span>')
    return HttpResponse("".join(teile))


def _entwurf_oder_403(request, beleg):
    pruefe(request.user, "belege.bearbeiten")
    if beleg.ist_festgeschrieben:
        raise PermissionDenied("Festgeschriebene Belege sind gesperrt.")


@require_POST
@recht_erforderlich("belege.bearbeiten")
def kopf_speichern(request, pk):
    beleg = _beleg(pk)
    _entwurf_oder_403(request, beleg)
    geaendert = []
    for feld in ("betreff", "einleitung", "schlusstext", "interne_notiz"):
        if feld in request.POST:
            setattr(beleg, feld, request.POST[feld].strip() if feld == "betreff" else request.POST[feld])
            geaendert.append(feld)
    if "empfaenger" in request.POST:
        beleg.empfaenger = [z.strip() for z in request.POST["empfaenger"].splitlines() if z.strip()]
        geaendert.append("empfaenger")
    for feld in ("leistung_von", "leistung_bis", "gueltig_bis"):
        if feld in request.POST:
            setattr(beleg, feld, _datum(request.POST[feld]))
            geaendert.append(feld)
    if "zahlungsziel_tage" in request.POST:
        try:
            beleg.zahlungsziel_tage = max(0, min(365, int(request.POST["zahlungsziel_tage"] or 0)))
            geaendert.append("zahlungsziel_tage")
        except ValueError:
            pass
    if "arbeitskosten_netto" in request.POST:
        wert = request.POST["arbeitskosten_netto"].strip()
        beleg.arbeitskosten_netto = dezimal(wert) if wert else None
        geaendert.append("arbeitskosten_netto")
    if geaendert:
        beleg.save(update_fields=[*geaendert, "geaendert"])
    return _antwort_teile(request, beleg)


@require_POST
@recht_erforderlich("belege.bearbeiten")
def position_neu(request, pk):
    beleg = _beleg(pk)
    _entwurf_oder_403(request, beleg)
    art = request.POST.get("art", ART.LEISTUNG)
    if art not in ART.values:
        art = ART.LEISTUNG
    nach = request.POST.get("nach")
    daten = {"art": art, "menge": "1", "einheit": "Stk" if art in (ART.LEISTUNG, ART.ARTIKEL) else ""}
    if request.POST.get("baustein"):
        b = Textbaustein.objects.filter(pk=request.POST["baustein"]).first()
        if b:
            daten.update({"bezeichnung": b.titel, "langtext": services.platzhalter_ersetzen(b.text, beleg, nur_statische=True)})
    sortierung = None
    if nach:
        vorher = beleg.positionen.filter(pk=nach).first()
        if vorher:
            beleg.positionen.filter(sortierung__gt=vorher.sortierung).update(sortierung=F("sortierung") + 10)
            sortierung = vorher.sortierung + 5
    neu_pos = services.position_anlegen(beleg, daten, sortierung=sortierung)
    services.positionen_nummerieren(beleg)
    services.summen_aktualisieren(beleg)
    antwort = _antwort_teile(request, beleg, positionen=True)
    antwort["HX-Trigger-After-Settle"] = json.dumps({"positionFokus": f"pos-{neu_pos.pk}"})
    return antwort


def _position(pk):
    return get_object_or_404(BelegPosition.objects.select_related("beleg__kunde", "beleg__projekt"), pk=pk)


@require_POST
@recht_erforderlich("belege.bearbeiten")
def position_speichern(request, pk):
    p = _position(pk)
    beleg = p.beleg
    _entwurf_oder_403(request, beleg)
    struktur = False
    if "bezeichnung" in request.POST:
        p.bezeichnung = request.POST["bezeichnung"].strip()[:300]
    if "langtext" in request.POST:
        p.langtext = request.POST["langtext"].strip()
    if "menge" in request.POST:
        p.menge = dezimal(request.POST["menge"], p.menge)
    if "einheit" in request.POST:
        p.einheit = request.POST["einheit"].strip()[:10]
    if "einzelpreis" in request.POST:
        p.einzelpreis = services.runden(dezimal(request.POST["einzelpreis"], p.einzelpreis))
    if "rabatt_prozent" in request.POST:
        p.rabatt_prozent = dezimal(request.POST["rabatt_prozent"])
    if "optional" in request.POST:
        p.optional = request.POST["optional"] in ("1", "true", "on")
        struktur = True
    if "art" in request.POST and request.POST["art"] in ART.values:
        p.art = request.POST["art"]
        struktur = True
    p.save()
    if struktur:
        services.positionen_nummerieren(beleg)
    services.summen_aktualisieren(beleg)
    return _antwort_teile(request, beleg, positionen=struktur, zeile=None if struktur else p)


@require_POST
@recht_erforderlich("belege.bearbeiten")
def position_aktion(request, pk, aktion):
    p = _position(pk)
    beleg = p.beleg
    _entwurf_oder_403(request, beleg)
    positionen = list(beleg.positionen.all())
    index = next(i for i, x in enumerate(positionen) if x.pk == p.pk)
    if aktion == "loeschen":
        p.delete()
    elif aktion == "hoch" and index > 0:
        positionen[index - 1], positionen[index] = positionen[index], positionen[index - 1]
        _sortierung_setzen(positionen)
    elif aktion == "runter" and index < len(positionen) - 1:
        positionen[index + 1], positionen[index] = positionen[index], positionen[index + 1]
        _sortierung_setzen(positionen)
    elif aktion == "duplizieren":
        kopie = BelegPosition.objects.get(pk=p.pk)
        kopie.pk = None
        kopie.sortierung = p.sortierung + 5
        beleg.positionen.filter(sortierung__gt=p.sortierung).update(sortierung=F("sortierung") + 10)
        kopie.save()
    elif aktion == "optional":
        p.optional = not p.optional
        p.save()
    else:
        raise Http404
    services.positionen_nummerieren(beleg)
    services.summen_aktualisieren(beleg)
    return _antwort_teile(request, beleg, positionen=True)


def _sortierung_setzen(positionen):
    for i, p in enumerate(positionen, start=1):
        if p.sortierung != i * 10:
            p.sortierung = i * 10
            p.save(update_fields=["sortierung", "gesamt"])


@require_POST
@recht_erforderlich("belege.bearbeiten")
def positionen_sortieren(request, pk):
    beleg = _beleg(pk)
    _entwurf_oder_403(request, beleg)
    ids = [int(i) for i in request.POST.getlist("id") if i.isdigit()]
    vorhanden = {p.pk: p for p in beleg.positionen.all()}
    reihenfolge = [vorhanden[i] for i in ids if i in vorhanden]
    reihenfolge += [p for pk_, p in vorhanden.items() if pk_ not in ids]
    _sortierung_setzen(reihenfolge)
    services.positionen_nummerieren(beleg)
    return _antwort_teile(request, beleg, positionen=True)


# ---------------------------------------------------------------------------
# KI
# ---------------------------------------------------------------------------


@require_POST
@recht_erforderlich("belege.bearbeiten")
def position_ki(request, pk):
    p = _position(pk)
    _entwurf_oder_403(request, p.beleg)
    kp = p.kalk_position
    material = oberflaeche = masse = ""
    details = {}
    if kp is not None:
        material = str(kp.material or "") if kp.material_id else ""
        oberflaeche = str(kp.oberflaeche or "") if kp.oberflaeche_id else ""
        masse = kp.masse_text
        details["montage"] = bool(getattr(kp.kalkulation, "mit_montage", False))
    stichworte = request.POST.get("stichworte") or (kp.stichworte if kp else "") or p.langtext
    darf_ki = hat_recht(request.user, "ki.nutzen")
    if darf_ki:
        text, mit_ki = ki_texte.positionstext_mit_quelle(p.bezeichnung, stichworte, masse, material, oberflaeche, details, benutzer=request.user)
    else:
        text, mit_ki = ki_texte.positionstext_fallback(p.bezeichnung, stichworte, masse, material, oberflaeche, details), False
    return render(request, "belege/partials/_ki_vorschlag.html", {
        "text": text, "mit_ki": mit_ki, "ziel": f"pos-{p.pk}-langtext", "vorschlag_id": f"pos-{p.pk}-ki",
    })


@require_POST
@recht_erforderlich("belege.bearbeiten")
def text_ki(request, pk, feld):
    beleg = _beleg(pk)
    _entwurf_oder_403(request, beleg)
    if feld not in ("einleitung", "schlusstext"):
        raise Http404
    if hat_recht(request.user, "ki.nutzen"):
        funktion = ki_texte.einleitung_mit_quelle if feld == "einleitung" else ki_texte.schlusstext_mit_quelle
        text, mit_ki = funktion(beleg, benutzer=request.user)
    else:
        text, mit_ki = services.standard_texte(beleg)[0 if feld == "einleitung" else 1], False
    return render(request, "belege/partials/_ki_vorschlag.html", {
        "text": text, "mit_ki": mit_ki, "ziel": f"feld-{feld}", "vorschlag_id": f"{feld}-ki",
    })


# ---------------------------------------------------------------------------
# Aktionen
# ---------------------------------------------------------------------------


def _fehler_umleiten(request, beleg, fehler):
    messages.error(request, str(fehler))
    return redirect(beleg)


@require_POST
@recht_erforderlich("belege.finalisieren")
def festschreiben(request, pk):
    beleg = _beleg(pk)
    try:
        beleg = services.festschreiben(beleg, request.user)
    except (BelegFehler, BelegGesperrt) as fehler:
        return _fehler_umleiten(request, beleg, fehler)
    messages.success(request, f"{beleg.anzeige_titel} festgeschrieben – PDF liegt in der Projektakte.")
    return redirect(beleg)


@require_POST
@recht_erforderlich("belege.bearbeiten")
def folgebeleg(request, pk, typ):
    beleg = _beleg(pk)
    try:
        neu_beleg = services.folgebeleg_erstellen(
            beleg, typ, user=request.user,
            abschlag_prozent=request.POST.get("abschlag_prozent") or None,
            betrag=request.POST.get("betrag") or None,
        )
    except BelegFehler as fehler:
        return _fehler_umleiten(request, beleg, fehler)
    messages.success(request, f"{neu_beleg.get_typ_display()} als Entwurf angelegt.")
    return redirect(neu_beleg)


@require_POST
@recht_erforderlich("belege.finalisieren")
def stornieren(request, pk):
    beleg = _beleg(pk)
    try:
        ergebnis = services.stornieren(beleg, request.user, request.POST.get("grund", ""))
    except (BelegFehler, BelegGesperrt) as fehler:
        return _fehler_umleiten(request, beleg, fehler)
    if ergebnis.pk != beleg.pk:
        messages.success(request, f"{beleg.anzeige_titel} storniert – {ergebnis.anzeige_titel} erstellt.")
        return redirect(ergebnis)
    messages.success(request, f"{beleg.anzeige_titel} storniert.")
    return redirect(beleg)


@require_POST
@recht_erforderlich("belege.bearbeiten")
def status_aendern(request, pk, aktion):
    beleg = _beleg(pk)
    try:
        if aktion == "bezahlt":
            services.als_bezahlt_markieren(beleg, request.user, _datum(request.POST.get("datum")) or timezone.localdate())
            messages.success(request, f"{beleg.anzeige_titel} als bezahlt markiert.")
        elif aktion == "angenommen":
            services.angebot_annehmen(beleg, request.user)
            messages.success(request, "Angebot als angenommen markiert.")
        elif aktion == "abgelehnt":
            services.angebot_ablehnen(beleg, request.user, request.POST.get("grund", ""))
            messages.success(request, "Angebot als abgelehnt markiert.")
        elif aktion == "zuruecksetzen":
            services.status_zuruecksetzen(beleg, request.user)
            messages.success(request, "Status zurückgesetzt.")
        elif aktion == "nachgefasst":
            services.erinnerung_vermerken(beleg, request.user)
            if _ist_htmx(request):
                antwort = HttpResponse(status=204)
                antwort["HX-Refresh"] = "true"
                return antwort
            messages.success(request, "Erinnerung vermerkt.")
        else:
            raise Http404
    except BelegFehler as fehler:
        return _fehler_umleiten(request, beleg, fehler)
    return redirect(beleg)


@recht_erforderlich("belege.bearbeiten")
def erinnerung(request, pk):
    beleg = _beleg(pk)
    if beleg.typ != T.ANGEBOT or not beleg.ist_festgeschrieben:
        raise Http404
    if hat_recht(request.user, "ki.nutzen"):
        text, mit_ki = ki_texte.erinnerung_mit_quelle(beleg, benutzer=request.user)
    else:
        from .models import Textbaustein as TB

        b = TB.objects.filter(kategorie=TB.Kategorie.ERINNERUNG).order_by("-standard").first()
        text, mit_ki = services.platzhalter_ersetzen(b.text if b else "", beleg), False
    betreff = f"Ihr Angebot {beleg.nummer} – {beleg.projekt.titel}"
    return render(request, "belege/partials/_erinnerung.html", {"beleg": beleg, "text": text, "mit_ki": mit_ki, "betreff": betreff})


@require_POST
@recht_erforderlich("belege.bearbeiten")
def neue_version(request, pk):
    beleg = _beleg(pk)
    try:
        neu_beleg = services.neue_version(beleg, request.user)
    except BelegFehler as fehler:
        return _fehler_umleiten(request, beleg, fehler)
    messages.success(request, "Neue Angebotsversion als Entwurf angelegt.")
    return redirect(neu_beleg)


@require_POST
@recht_erforderlich("belege.bearbeiten")
def loeschen(request, pk):
    beleg = _beleg(pk)
    projekt = beleg.projekt
    try:
        services.entwurf_loeschen(beleg, request.user)
    except (BelegFehler, BelegGesperrt) as fehler:
        return _fehler_umleiten(request, beleg, fehler)
    messages.success(request, "Entwurf gelöscht.")
    weiter = request.POST.get("weiter")
    if weiter == "projekt":
        return redirect(projekt)
    return redirect("belege:liste")


# ---------------------------------------------------------------------------
# Dateien
# ---------------------------------------------------------------------------


@recht_erforderlich("belege.sehen")
def vorschau(request, pk):
    from . import pdf

    beleg = _beleg(pk)
    if beleg.ist_festgeschrieben and beleg.pdf:
        return datei(request, pk, "pdf")
    inhalt = pdf.pdf_erzeugen(beleg, entwurf=True)
    antwort = HttpResponse(inhalt, content_type="application/pdf")
    antwort["Content-Disposition"] = f'inline; filename="Entwurf_{beleg.get_typ_display()}_{beleg.projekt.nummer}.pdf"'
    return antwort


@recht_erforderlich("belege.sehen")
def datei(request, pk, art):
    beleg = _beleg(pk)
    herunterladen = bool(request.GET.get("download"))
    if art == "pdf" and beleg.pdf:
        dok = beleg.pdf
        antwort = FileResponse(dok.datei.open("rb"), content_type="application/pdf", as_attachment=herunterladen, filename=dok.dateiname)
        return antwort
    if art == "xml":
        if beleg.xml:
            return FileResponse(beleg.xml.datei.open("rb"), content_type="application/xml", as_attachment=True, filename=beleg.xml.dateiname)
        if beleg.pdf and beleg.e_rechnung_format == "zugferd":
            from .erechnung import xml_aus_pdf

            with beleg.pdf.datei.open("rb") as f:
                _, xml = xml_aus_pdf(f.read())
            if xml:
                antwort = HttpResponse(xml, content_type="application/xml")
                antwort["Content-Disposition"] = f'attachment; filename="{beleg.nummer}_factur-x.xml"'
                return antwort
    raise Http404


# ---------------------------------------------------------------------------
# Textbausteine
# ---------------------------------------------------------------------------


@recht_erforderlich("belege.sehen")
def textbausteine(request):
    darf = hat_recht(request.user, "einstellungen.bearbeiten")
    kategorie = request.GET.get("kategorie", "")
    gruppen = []
    for schluessel, titel in Textbaustein.Kategorie.choices:
        if kategorie and schluessel != kategorie:
            continue
        eintraege = list(Textbaustein.objects.filter(kategorie=schluessel).order_by("-standard", "sortierung", "titel"))
        if eintraege or kategorie:
            gruppen.append({"schluessel": schluessel, "titel": titel, "eintraege": eintraege})
    return render(request, "belege/textbausteine.html", {
        "gruppen": gruppen, "darf": darf, "kategorien": Textbaustein.Kategorie.choices, "kategorie": kategorie,
        "platzhalter": services.PLATZHALTER,
    })


@recht_erforderlich("einstellungen.bearbeiten")
def textbaustein_bearbeiten(request, pk=None):
    baustein = get_object_or_404(Textbaustein, pk=pk) if pk else Textbaustein(kategorie=request.GET.get("kategorie") or "einleitung_angebot")
    fehler = {}
    if request.method == "POST":
        baustein.kategorie = request.POST.get("kategorie", baustein.kategorie)
        baustein.titel = request.POST.get("titel", "").strip()[:150]
        baustein.text = request.POST.get("text", "").strip()
        baustein.standard = bool(request.POST.get("standard"))
        try:
            baustein.sortierung = int(request.POST.get("sortierung") or 100)
        except ValueError:
            baustein.sortierung = 100
        if baustein.kategorie not in Textbaustein.Kategorie.values:
            fehler["kategorie"] = "Bitte eine Kategorie wählen."
        if not baustein.titel:
            fehler["titel"] = "Bitte einen Titel angeben."
        if not baustein.text:
            fehler["text"] = "Der Text darf nicht leer sein."
        if not fehler:
            neu_angelegt = baustein.pk is None
            baustein.save()
            if baustein.standard:
                Textbaustein.objects.filter(kategorie=baustein.kategorie, standard=True).exclude(pk=baustein.pk).update(standard=False)
            from apps.core.audit import protokollieren

            protokollieren("angelegt" if neu_angelegt else "geaendert", baustein, {"kategorie": baustein.kategorie}, benutzer=request.user)
            messages.success(request, f"Textbaustein „{baustein.titel}“ gespeichert.")
            return redirect(f"{reverse('belege:textbausteine')}#tb-{baustein.pk}")
    return render(request, "belege/textbaustein_form.html", {
        "baustein": baustein, "fehler": fehler, "kategorien": Textbaustein.Kategorie.choices, "platzhalter": services.PLATZHALTER,
    })


@require_POST
@recht_erforderlich("einstellungen.bearbeiten")
def textbaustein_loeschen(request, pk):
    baustein = get_object_or_404(Textbaustein, pk=pk)
    titel = baustein.titel
    baustein.delete()
    messages.success(request, f"Textbaustein „{titel}“ gelöscht.")
    return redirect("belege:textbausteine")


@require_POST
@recht_erforderlich("einstellungen.bearbeiten")
def textbaustein_ki(request):
    from apps.core.ki import KINichtVerfuegbar

    text = request.POST.get("text", "")
    if not hat_recht(request.user, "ki.nutzen"):
        return render(request, "belege/partials/_ki_vorschlag.html", {"fehler": "Für KI-Texte fehlt die Berechtigung.", "vorschlag_id": "tb-ki"})
    try:
        neu_text = ki_texte.umformulieren(text, request.POST.get("hinweis", ""), benutzer=request.user)
    except KINichtVerfuegbar as fehler:
        return render(request, "belege/partials/_ki_vorschlag.html", {"fehler": ki_texte.ki_text_meldung(fehler), "vorschlag_id": "tb-ki"})
    return render(request, "belege/partials/_ki_vorschlag.html", {
        "text": neu_text, "mit_ki": True, "ziel": "feld-text", "vorschlag_id": "tb-ki",
        "fehlend": ki_texte.fehlende_platzhalter(text, neu_text),
    })


# ---------------------------------------------------------------------------
# DATEV
# ---------------------------------------------------------------------------


@recht_erforderlich("belege.finalisieren")
def datev_seite(request):
    firma = Firma.aktuell()
    standard_von, standard_bis = datev.zeitraum_vormonat()
    von = _datum(request.GET.get("von")) or standard_von
    bis = _datum(request.GET.get("bis")) or standard_bis
    auch = bool(request.GET.get("auch_exportierte"))
    if request.method == "POST":
        von = _datum(request.POST.get("von")) or standard_von
        bis = _datum(request.POST.get("bis")) or standard_bis
        auch = bool(request.POST.get("auch_exportierte"))
        try:
            export = datev.export_erstellen(von, bis, request.user, auch_exportierte=auch)
        except ValueError as fehler:
            messages.error(request, str(fehler))
            return redirect(f"{reverse('belege:datev')}?von={von}&bis={bis}")
        messages.success(request, f"DATEV-Export mit {export.anzahl} Belegen erstellt.")
        return redirect(f"{reverse('belege:datev')}?neu={export.pk}")
    belege = list(datev.belege_fuer(von, bis, auch))
    buchungen = [
        {"beleg": z["_beleg"], "brutto": z["_brutto"], "text": z["Buchungstext"], "sh": z["Soll/Haben-Kennzeichen"],
         "konto": z["Konto"], "gegenkonto": z["Gegenkonto (ohne BU-Schlüssel)"], "satz": z["Steuersatz"]}
        for z in datev.buchungen(belege, firma)
    ]
    return render(request, "belege/datev.html", {
        "firma": firma, "von": von, "bis": bis, "auch": auch, "belege": belege, "buchungen": buchungen,
        "summe": sum((b.brutto for b in belege), 0),
        "exporte": DatevExport.objects.select_related("erstellt_von")[:20],
        "neu": request.GET.get("neu"),
        "hinweise": datev.hinweise(firma),
        "zeitraeume": _datev_zeitraeume(),
    })


def _datev_zeitraeume():
    heute = timezone.localdate()
    vm_von, vm_bis = datev.zeitraum_vormonat(heute)
    quartal_start = heute.replace(month=(heute.month - 1) // 3 * 3 + 1, day=1)
    vq_bis = quartal_start - timedelta(days=1)
    vq_von = vq_bis.replace(month=(vq_bis.month - 1) // 3 * 3 + 1, day=1)
    return [
        ("Letzter Monat", vm_von, vm_bis),
        ("Dieser Monat", heute.replace(day=1), heute),
        ("Letztes Quartal", vq_von, vq_bis),
        ("Dieses Jahr", heute.replace(month=1, day=1), heute),
    ]


@recht_erforderlich("belege.finalisieren")
def datev_datei(request, pk, art):
    export = get_object_or_404(DatevExport, pk=pk)
    datei_feld = export.csv if art == "csv" else export.zip if art == "zip" else None
    if not datei_feld:
        raise Http404
    name = datei_feld.name.rsplit("/", 1)[-1]
    typ = "text/csv; charset=windows-1252" if art == "csv" else "application/zip"
    return FileResponse(datei_feld.open("rb"), content_type=typ, as_attachment=True, filename=name)
