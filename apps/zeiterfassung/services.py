"""Fachlogik der Zeiterfassung: Stoppuhr, Wochen, Soll/Ist, Rundung und Stundenrechnung."""
import importlib
from collections import OrderedDict
from datetime import date, datetime, timedelta
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

from .models import Materialbeleg, Wartungsvertrag, Zeiteintrag

D = Decimal
NULL = D("0")
CENT = D("0.01")


class AbrechnungsFehler(Exception):
    """Verständliche Meldung, wenn eine Stundenrechnung nicht erstellt werden kann."""


# ---------------------------------------------------------------------------
# Stoppuhr
# ---------------------------------------------------------------------------


def laufende_uhr(user):
    return Zeiteintrag.objects.filter(mitarbeiter=user, laeuft=True).select_related("projekt", "projekt__kunde").first()


def _auf_minute(zeitpunkt):
    return timezone.localtime(zeitpunkt).replace(second=0, microsecond=0)


def stoppuhr_starten(user, projekt=None, bereich=Zeiteintrag.Bereich.WERKSTATT, taetigkeit="", zeitpunkt=None, mobil=False):
    """Startet die Stoppuhr. Läuft schon eine, wird sie vorher gestoppt (eine Uhr je Person).

    Gibt (neuer_eintrag, gestoppter_eintrag_oder_None) zurück.
    """
    zeitpunkt = zeitpunkt or timezone.now()
    with transaction.atomic():
        gestoppt = None
        alte = list(Zeiteintrag.objects.select_for_update().filter(mitarbeiter=user, laeuft=True))
        for alt in alte:
            gestoppt = _stoppen(alt, zeitpunkt)
        start = _auf_minute(zeitpunkt)
        eintrag = Zeiteintrag.objects.create(
            mitarbeiter=user,
            projekt=projekt,
            datum=start.date(),
            beginn=start.time(),
            bereich=bereich or Zeiteintrag.Bereich.WERKSTATT,
            taetigkeit=taetigkeit or "",
            laeuft=True,
            gestartet=zeitpunkt,
            erfasst_mobil=mobil,
        )
    return eintrag, gestoppt


def _stoppen(eintrag, zeitpunkt):
    ende = _auf_minute(zeitpunkt)
    start = timezone.localtime(eintrag.gestartet) if eintrag.gestartet else None
    if start and ende < start.replace(second=0, microsecond=0):
        ende = start.replace(second=0, microsecond=0)
    eintrag.ende = ende.time()
    eintrag.laeuft = False
    eintrag.save()
    return eintrag


def stoppuhr_stoppen(user, zeitpunkt=None, taetigkeit=None, pause_minuten=None):
    """Stoppt die laufende Uhr des Benutzers. Gibt den Eintrag zurück oder None."""
    zeitpunkt = zeitpunkt or timezone.now()
    with transaction.atomic():
        eintrag = Zeiteintrag.objects.select_for_update().filter(mitarbeiter=user, laeuft=True).first()
        if not eintrag:
            return None
        if taetigkeit:
            eintrag.taetigkeit = taetigkeit
        if pause_minuten is not None:
            eintrag.pause_minuten = max(int(pause_minuten), 0)
        return _stoppen(eintrag, zeitpunkt)


def lange_laufzeit(eintrag):
    """True, wenn eine Stoppuhr ungewöhnlich lange lief (vermutlich vergessen)."""
    if not eintrag.gestartet:
        return False
    return timezone.now() - eintrag.gestartet > timedelta(hours=12)


# ---------------------------------------------------------------------------
# Woche / Arbeitszeit
# ---------------------------------------------------------------------------


def wochenanfang(tag):
    return tag - timedelta(days=tag.weekday())


def woche_aus_parameter(wert):
    try:
        tag = date.fromisoformat(wert) if wert else timezone.localdate()
    except ValueError:
        tag = timezone.localdate()
    return wochenanfang(tag)


def arbzg_hinweis(minuten_arbeit, minuten_pause):
    """Hinweis nach § 4 ArbZG: >6 h mind. 30 min, >9 h mind. 45 min Pause."""
    if minuten_arbeit > 9 * 60 and minuten_pause < 45:
        return "Bei über 9 Stunden sind 45 Minuten Pause vorgeschrieben."
    if minuten_arbeit > 6 * 60 and minuten_pause < 30:
        return "Bei über 6 Stunden sind 30 Minuten Pause vorgeschrieben."
    if minuten_arbeit > 10 * 60:
        return "Mehr als 10 Stunden Arbeitszeit an einem Tag."
    return ""


def woche(user, montag):
    """Tage einer Woche mit Einträgen und Summen für einen Mitarbeiter."""
    sonntag = montag + timedelta(days=6)
    eintraege = list(
        Zeiteintrag.objects.filter(mitarbeiter=user, datum__range=(montag, sonntag))
        .select_related("projekt", "projekt__kunde")
        .order_by("datum", "beginn", "angelegt")
    )
    tage = []
    heute = timezone.localdate()
    for i in range(7):
        tag = montag + timedelta(days=i)
        liste = [e for e in eintraege if e.datum == tag]
        summe = sum((e.stunden for e in liste if not e.laeuft), NULL)
        pausen = sum(e.pause_minuten for e in liste)
        hinweis = arbzg_hinweis(int(summe * 60), pausen) if liste else ""
        beginne = [e.beginn for e in liste if e.beginn]
        enden = [e.ende for e in liste if e.ende]
        tage.append({
            "datum": tag,
            "eintraege": liste,
            "summe": summe,
            "pause": pausen,
            "hinweis": hinweis,
            "von": min(beginne) if beginne else None,
            "bis": max(enden) if enden else None,
            "heute": tag == heute,
            "wochenende": tag.weekday() >= 5,
        })
    gesamt = sum((t["summe"] for t in tage), NULL)
    je_bereich = OrderedDict()
    for e in eintraege:
        if e.laeuft:
            continue
        je_bereich[e.get_bereich_display()] = je_bereich.get(e.get_bereich_display(), NULL) + e.stunden
    return {"tage": tage, "gesamt": gesamt, "je_bereich": je_bereich, "montag": montag, "sonntag": sonntag}


def ueberschneidung(eintrag):
    """Findet einen anderen Eintrag desselben Mitarbeiters am selben Tag, der sich zeitlich überschneidet."""
    if not (eintrag.beginn and eintrag.ende and eintrag.mitarbeiter_id):
        return None
    start = eintrag.beginn.hour * 60 + eintrag.beginn.minute
    ende = start + (eintrag.brutto_minuten() or 0)
    andere = Zeiteintrag.objects.filter(mitarbeiter_id=eintrag.mitarbeiter_id, datum=eintrag.datum, beginn__isnull=False)
    if eintrag.pk:
        andere = andere.exclude(pk=eintrag.pk)
    for a in andere:
        a_start = a.beginn.hour * 60 + a.beginn.minute
        if a.laeuft or not a.ende:
            a_ende = 24 * 60
        else:
            a_ende = a_start + (a.brutto_minuten() or 0)
        if start < a_ende and a_start < ende:
            return a
    return None


# ---------------------------------------------------------------------------
# Soll / Ist
# ---------------------------------------------------------------------------


def _dezimal(wert):
    if wert in (None, ""):
        return None
    try:
        return D(str(wert))
    except Exception:
        return None


def soll_ist(projekt):
    """Ist-Stunden aus den Zeiteinträgen gegen Soll aus der neuesten Kalkulation.

    Liefert dict mit ``zeilen`` (Werkstatt, Montage inkl. Fahrt, Sonstiges), ``ist``, ``soll`` (oder None),
    ``hat_soll`` und ``prozent`` (Verbrauch in % vom Soll).
    """
    werte = {
        z["bereich"]: z["s"] or NULL
        for z in Zeiteintrag.objects.filter(projekt=projekt, laeuft=False).values("bereich").annotate(s=Sum("stunden"))
    }
    ist_werkstatt = werte.get("werkstatt", NULL)
    ist_montage = werte.get("montage", NULL) + werte.get("fahrt", NULL)
    ist_sonst = werte.get("buero", NULL) + werte.get("wartung", NULL)

    soll_werkstatt = soll_montage = None
    kalkulation = None
    try:
        kalkulation = projekt.kalkulationen.order_by("-angelegt").first()
    except Exception:
        kalkulation = None
    if kalkulation and isinstance(kalkulation.ergebnis, dict):
        summen = kalkulation.ergebnis.get("summen", {}) or {}
        if isinstance(summen, dict):
            soll_werkstatt = _dezimal(summen.get("stunden_werkstatt"))
            soll_montage = _dezimal(summen.get("stunden_montage"))

    def zeile(titel, ist, soll):
        prozent = None
        if soll:
            prozent = int((ist / soll * 100).quantize(D("1"), rounding=ROUND_HALF_UP))
        return {
            "titel": titel,
            "ist": ist,
            "soll": soll,
            "rest": (soll - ist) if soll is not None else None,
            "prozent": prozent,
            "ueber": soll is not None and ist > soll,
        }

    zeilen = [zeile("Werkstatt", ist_werkstatt, soll_werkstatt), zeile("Montage inkl. Fahrt", ist_montage, soll_montage)]
    if ist_sonst:
        zeilen.append(zeile("Büro / Wartung", ist_sonst, None))
    ist = ist_werkstatt + ist_montage + ist_sonst
    hat_soll = soll_werkstatt is not None or soll_montage is not None
    soll = (soll_werkstatt or NULL) + (soll_montage or NULL) if hat_soll else None
    gesamt = zeile("Gesamt", ist, soll)
    return {
        "zeilen": zeilen,
        "gesamt": gesamt,
        "ist": ist,
        "soll": soll,
        "hat_soll": hat_soll,
        "prozent": gesamt["prozent"],
        "kalkulation": kalkulation if hat_soll else None,
    }


# ---------------------------------------------------------------------------
# Wartung / Stundenrechnung
# ---------------------------------------------------------------------------


def runden_takt(stunden, takt_minuten):
    """Rundet Stunden auf den angefangenen Takt auf (z. B. 15 Minuten: 0:20 h → 0,5 h)."""
    stunden = D(stunden or 0)
    minuten = int((stunden * 60).quantize(D("1"), rounding=ROUND_HALF_UP))
    if minuten <= 0:
        return NULL.quantize(CENT)
    takt = int(takt_minuten or 0)
    if takt > 1:
        minuten = int((D(minuten) / D(takt)).to_integral_value(rounding=ROUND_CEILING)) * takt
    return (D(minuten) / D(60)).quantize(CENT, rounding=ROUND_HALF_UP)


def satz_und_takt(projekt):
    vertrag = projekt.wartungsvertrag
    if vertrag:
        return vertrag.stundensatz, vertrag.takt_minuten, vertrag.anfahrt_pauschale, vertrag.material_zuschlag_prozent
    try:
        from apps.kalkulation.models import KalkulationsEinstellungen

        satz = KalkulationsEinstellungen.aktuell().stundensatz_montage
    except Exception:
        satz = D("80.00")
    return satz, 15, NULL, NULL


def offene_zeiten(projekt):
    return (
        Zeiteintrag.objects.filter(projekt=projekt, abgerechnet_in__isnull=True, laeuft=False, abrechenbar=True)
        .select_related("mitarbeiter")
        .order_by("datum", "beginn")
    )


def offene_materialbelege(projekt):
    return Materialbeleg.objects.filter(projekt=projekt, abgerechnet_in__isnull=True, weiterberechnen=True).select_related("foto").order_by("datum", "pk")


def material_preis(beleg, zuschlag_vertrag):
    zuschlag = beleg.zuschlag_prozent if beleg.zuschlag_prozent is not None else (zuschlag_vertrag or NULL)
    netto = D(beleg.betrag_netto or 0)
    return (netto * (D(100) + zuschlag) / D(100)).quantize(CENT, rounding=ROUND_HALF_UP), zuschlag


def standard_anfahrten(zeiten):
    """Eine Anfahrt je Einsatztag (mindestens eine, wenn überhaupt gearbeitet wurde)."""
    tage = {z.datum for z in zeiten}
    return len(tage) if tage else 0


def stundenrechnung_vorschau(projekt, zeit_ids=None, anfahrten=None, material_ids=None):
    """Baut die Positionen der Stundenrechnung. ``zeit_ids``/``material_ids`` = Auswahl (None = alle offenen)."""
    satz, takt, pauschale, zuschlag_vertrag = satz_und_takt(projekt)
    zeiten = list(offene_zeiten(projekt))
    materialien = list(offene_materialbelege(projekt))
    if zeit_ids is not None:
        zeit_ids = {int(i) for i in zeit_ids}
        zeiten = [z for z in zeiten if z.pk in zeit_ids]
    if material_ids is not None:
        material_ids = {int(i) for i in material_ids}
        materialien = [m for m in materialien if m.pk in material_ids]

    positionen = []
    zeilen_zeit = []
    for z in zeiten:
        gerundet = runden_takt(z.stunden, takt)
        zeitraum = f"{z.beginn:%H:%M}–{z.ende:%H:%M} Uhr" if z.beginn and z.ende else f"{_de(z.stunden)} h"
        teile = [f"{z.datum:%d.%m.%Y}, {zeitraum}"]
        if z.pause_minuten:
            teile.append(f"Pause {z.pause_minuten} min")
        if z.taetigkeit:
            teile.append(z.taetigkeit)
        if takt and takt > 1 and gerundet != z.stunden:
            teile.append(f"erfasst {_de(z.stunden)} h, abgerechnet im {takt}-Minuten-Takt")
        positionen.append({
            "bezeichnung": f"Arbeitszeit {z.get_bereich_display()} – {z.mitarbeiter.anzeigename}",
            "langtext": " · ".join(teile),
            "menge": gerundet,
            "einheit": "Std.",
            "einzelpreis": D(satz).quantize(CENT),
            "art": "leistung",
            "quelle": f"zeiteintrag:{z.pk}",
        })
        zeilen_zeit.append({"eintrag": z, "gerundet": gerundet, "betrag": (gerundet * D(satz)).quantize(CENT)})

    if anfahrten is None:
        anfahrten = standard_anfahrten(zeiten)
    anfahrten = max(int(anfahrten or 0), 0)
    if pauschale and anfahrten:
        positionen.append({
            "bezeichnung": "Anfahrtspauschale",
            "langtext": f"{anfahrten} Anfahrt{'en' if anfahrten != 1 else ''} zum Objekt {projekt.objekt_adresse}".strip(),
            "menge": D(anfahrten),
            "einheit": "pausch.",
            "einzelpreis": D(pauschale).quantize(CENT),
            "art": "leistung",
            "quelle": f"anfahrt:{projekt.pk}",
        })

    zeilen_material = []
    for m in materialien:
        preis, zuschlag = material_preis(m, zuschlag_vertrag)
        langtext = ", ".join(t for t in [m.haendler, f"Beleg vom {m.datum:%d.%m.%Y}"] if t)
        positionen.append({
            "bezeichnung": f"Material: {m.beschreibung}",
            "langtext": langtext,
            "menge": D("1"),
            "einheit": "pausch.",
            "einzelpreis": preis,
            "art": "artikel",
            "quelle": f"materialbeleg:{m.pk}",
        })
        zeilen_material.append({"beleg": m, "preis": preis, "zuschlag": zuschlag})

    summe = sum((p["menge"] * p["einzelpreis"] for p in positionen), NULL).quantize(CENT)
    return {
        "positionen": positionen,
        "zeiten": zeilen_zeit,
        "materialien": zeilen_material,
        "anfahrten": anfahrten,
        "pauschale": pauschale,
        "satz": satz,
        "takt": takt,
        "summe_netto": summe,
        "stunden_erfasst": sum((z["eintrag"].stunden for z in zeilen_zeit), NULL),
        "stunden_gerundet": sum((z["gerundet"] for z in zeilen_zeit), NULL),
        "fehlende_betraege": [m for m in materialien if not m.betrag_netto],
    }


def betreff_fuer(projekt):
    teile = ["Stundenrechnung Wartung / Reparatur"]
    if projekt.externe_referenz:
        teile.append(f"Ihre Auftragsnr. {projekt.externe_referenz}")
    teile.append(projekt.objekt_adresse)
    return " · ".join(t for t in teile if t)


class RechnungBereitsGestellt(AbrechnungsFehler):
    """Der Einsatz ist schon mit einer festgeschriebenen Rechnung abgeschlossen."""

    def __init__(self, rechnung):
        self.rechnung = rechnung
        super().__init__(
            f"Für diesen Einsatz ist bereits Rechnung {rechnung.nummer} gestellt. "
            "Für weitere Arbeiten bitte einen neuen Wartungsauftrag anlegen."
        )


def vorhandene_rechnung(projekt):
    """Die (eine) Rechnung der Kommission – Entwurf oder festgeschrieben, ohne stornierte."""
    try:
        from apps.belege.services import rechnung_vorhanden
    except ImportError:
        return None
    return rechnung_vorhanden(projekt)


def stundenrechnung_erstellen(projekt, user, zeit_ids=None, anfahrten=None, material_ids=None, betreff=None):
    """Rechnet offene Stunden und Material des Einsatzes ab.

    Jede Kommission hat genau eine Rechnung (siehe ``apps.belege.services.rechnung_vorhanden``):
    Gibt es schon einen Rechnungsentwurf, werden die neuen Positionen dort angehängt; ist die
    Rechnung bereits festgeschrieben, kommt ``RechnungBereitsGestellt`` – weitere Arbeiten laufen
    dann über einen neuen Wartungsauftrag.

    Bereits abgerechnete Einträge werden nie erneut berechnet (Sperre + Filter ``abgerechnet_in``).
    """
    try:
        beleg_services = importlib.import_module("apps.belege.services")
    except (ImportError, AttributeError):
        raise AbrechnungsFehler(
            "Das Rechnungsmodul ist noch nicht verfügbar. Die Stunden bleiben offen und können später abgerechnet werden."
        )

    with transaction.atomic():
        # Einträge sperren, damit zwei gleichzeitige Klicks nicht doppelt abrechnen
        list(Zeiteintrag.objects.select_for_update().filter(projekt=projekt, abgerechnet_in__isnull=True).values_list("pk", flat=True))
        list(Materialbeleg.objects.select_for_update().filter(projekt=projekt, abgerechnet_in__isnull=True).values_list("pk", flat=True))
        vorhanden = beleg_services.rechnung_vorhanden(projekt)
        if vorhanden is not None and vorhanden.ist_festgeschrieben:
            raise RechnungBereitsGestellt(vorhanden)
        vorschau = stundenrechnung_vorschau(projekt, zeit_ids=zeit_ids, anfahrten=anfahrten, material_ids=material_ids)
        if not vorschau["zeiten"] and not vorschau["materialien"]:
            raise AbrechnungsFehler("Für diesen Auftrag gibt es keine offenen Stunden oder Materialbelege.")
        if vorschau["fehlende_betraege"]:
            raise AbrechnungsFehler("Bitte bei allen Materialbelegen den Netto-Betrag eintragen oder sie abwählen.")
        if vorhanden is not None:
            # Entwurf sperren und Positionen anhängen statt einer zweiten Rechnung
            beleg = beleg_services.Beleg.objects.select_for_update().get(pk=vorhanden.pk)
            if beleg.ist_festgeschrieben:
                raise RechnungBereitsGestellt(beleg)
            for daten in vorschau["positionen"]:
                beleg_services.position_anlegen(beleg, daten)
            beleg_services.positionen_nummerieren(beleg)
            beleg_services.summen_aktualisieren(beleg)
            beleg_services.protokollieren(
                "positionen_angehaengt", beleg,
                {"quelle": "stundenrechnung", "positionen": len(vorschau["positionen"])},
                benutzer=user if getattr(user, "pk", None) else None,
            )
        else:
            try:
                beleg = beleg_services.beleg_anlegen(projekt, "rechnung", vorschau["positionen"], user=user, betreff=betreff or betreff_fuer(projekt))
            except AttributeError:
                raise AbrechnungsFehler("Das Rechnungsmodul ist noch nicht vollständig – bitte später erneut versuchen.")
        beleg.angehaengt = vorhanden is not None
        Zeiteintrag.objects.filter(pk__in=[z["eintrag"].pk for z in vorschau["zeiten"]], abgerechnet_in__isnull=True).update(abgerechnet_in=beleg)
        Materialbeleg.objects.filter(pk__in=[m["beleg"].pk for m in vorschau["materialien"]], abgerechnet_in__isnull=True).update(abgerechnet_in=beleg)
        from apps.projekte.models import Projekt

        if projekt.status in (Projekt.Status.ANFRAGE, Projekt.Status.ANGEBOT, Projekt.Status.AUFTRAG, Projekt.Status.FERTIGUNG, Projekt.Status.MONTAGE):
            Projekt.objects.filter(pk=projekt.pk).update(status=Projekt.Status.ABRECHNUNG)
    return beleg


def wartungsauftrag_anlegen(vertrag, daten, user):
    """Legt für einen Einsatz eine eigene Kommission (Projekt) an. ``daten`` aus dem Formular."""
    from apps.projekte.models import Projekt

    with transaction.atomic():
        projekt = Projekt(
            kunde=vertrag.kunde,
            titel=daten.get("titel") or f"Wartung {daten.get('objekt_strasse', '')}".strip(),
            art=Projekt.Art.WARTUNG,
            status=Projekt.Status.AUFTRAG,
            beschreibung=daten.get("beschreibung", ""),
            objekt_bezeichnung=daten.get("objekt_bezeichnung", ""),
            objekt_strasse=daten.get("objekt_strasse", ""),
            objekt_plz=daten.get("objekt_plz", ""),
            objekt_ort=daten.get("objekt_ort", ""),
            objekt_hinweis=daten.get("objekt_hinweis", ""),
            externe_referenz=daten.get("externe_referenz", ""),
            wartungsvertrag=vertrag,
            abrechnung_nach_stunden=True,
            verantwortlich=user if getattr(user, "pk", None) else None,
            angelegt_von=user if getattr(user, "pk", None) else None,
            wunschtermin=daten.get("termin_datum"),
        )
        projekt.save()
        monteure = list(daten.get("monteure") or [])
        if monteure:
            projekt.monteure.set(monteure)
        termin = None
        if daten.get("termin_datum"):
            from apps.kalender.models import Termin

            tag = daten["termin_datum"]
            von = daten.get("termin_von")
            bis = daten.get("termin_bis")
            tz = timezone.get_current_timezone()
            if von:
                beginn = timezone.make_aware(datetime.combine(tag, von), tz)
                ende = timezone.make_aware(datetime.combine(tag, bis), tz) if bis and bis > von else beginn + timedelta(hours=2)
                ganz = False
            else:
                beginn = timezone.make_aware(datetime.combine(tag, datetime.min.time()), tz)
                ende = beginn + timedelta(hours=23, minutes=59)
                ganz = True
            termin = Termin.objects.create(
                titel=f"Wartung: {projekt.titel}",
                art=Termin.Art.WARTUNG,
                beginn=beginn,
                ende=ende,
                ganztaegig=ganz,
                projekt=projekt,
                ort=projekt.objekt_adresse,
                notiz=daten.get("beschreibung", "")[:2000],
                erstellt_von=user if getattr(user, "pk", None) else None,
            )
            if monteure:
                termin.teilnehmer.set(monteure)
            Projekt.objects.filter(pk=projekt.pk).update(montage_von=tag, montage_bis=tag)
    return projekt, termin


def wartung_liste(qs):
    """Annotiert Wartungsaufträge mit offenen/abgerechneten Stunden und Material."""
    return qs.annotate(
        stunden_offen=Sum("zeiteintraege__stunden", filter=Q(zeiteintraege__abgerechnet_in__isnull=True, zeiteintraege__laeuft=False), distinct=False),
    )


def _de(wert):
    text = f"{D(wert):.2f}".replace(".", ",")
    if "," in text:
        text = text.rstrip("0").rstrip(",")
    return text


__all__ = [
    "AbrechnungsFehler",
    "RechnungBereitsGestellt",
    "Wartungsvertrag",
    "laufende_uhr",
    "stoppuhr_starten",
    "stoppuhr_stoppen",
    "woche",
    "soll_ist",
    "runden_takt",
    "stundenrechnung_vorschau",
    "stundenrechnung_erstellen",
    "vorhandene_rechnung",
    "wartungsauftrag_anlegen",
]
