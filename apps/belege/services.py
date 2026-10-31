"""Geschäftslogik der Belege.

Öffentliche Schnittstellen (werden von Kalkulation und Zeiterfassung genutzt):
    beleg_anlegen(projekt, typ, positionen, kalkulation=None, user=None, betreff=None)
    folgebeleg_erstellen(beleg, typ, user=None, abschlag_prozent=None)
    festschreiben(beleg, user)
    stornieren(beleg, user, grund)

GoBD: Nummern werden erst beim Festschreiben vergeben (lückenlos, in einer Transaktion
mit PDF-Erzeugung – schlägt etwas fehl, wird auch der Zähler zurückgerollt). Danach ist
der Beleg unveränderbar; Korrekturen nur per Storno und neuem Beleg.
"""
import logging
from datetime import timedelta
from decimal import Decimal, InvalidOperation

from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Case, F, Sum, When
from django.db.models.functions import Abs
from django.utils import timezone

from apps.core.audit import protokollieren
from apps.core.models import Firma, Nummernkreis

from .models import Beleg, BelegGesperrt, BelegPosition, Textbaustein, runden

logger = logging.getLogger(__name__)

D = Decimal
T = Beleg.Typ
S = Beleg.Status
ART = BelegPosition.Art


class BelegFehler(Exception):
    """Fachlicher Fehler mit verständlicher Meldung für die Oberfläche."""


EINLEITUNG_KATEGORIEN = {
    T.ANGEBOT: ["einleitung_angebot"],
    T.AUFTRAGSBESTAETIGUNG: ["einleitung_ab"],
    T.ABSCHLAGSRECHNUNG: ["einleitung_abschlag", "einleitung_rechnung"],
    T.RECHNUNG: ["einleitung_rechnung"],
    T.SCHLUSSRECHNUNG: ["einleitung_schluss", "einleitung_rechnung"],
    T.STORNO: ["einleitung_storno"],
    T.GUTSCHRIFT: ["einleitung_storno"],
}
SCHLUSS_KATEGORIEN = {
    T.ANGEBOT: ["schluss_angebot"],
    T.AUFTRAGSBESTAETIGUNG: ["schluss_ab"],
    T.ABSCHLAGSRECHNUNG: ["schluss_rechnung"],
    T.RECHNUNG: ["schluss_rechnung"],
    T.SCHLUSSRECHNUNG: ["schluss_rechnung"],
    T.STORNO: [],
    T.GUTSCHRIFT: [],
}
#: Platzhalter, die vom Datum bzw. Zahlungsziel abhängen – sie bleiben im Entwurf stehen
#: und werden erst beim Festschreiben (bzw. in der Vorschau) ersetzt.
DYNAMISCHE_PLATZHALTER = ("gueltig_bis", "faellig_am", "zahlungsziel")
PLATZHALTER = ("anrede", "projekt", "kommission", "gueltig_bis", "zahlungsziel", "faellig_am", "firma")


# ---------------------------------------------------------------------------
# Hilfen
# ---------------------------------------------------------------------------


def _benutzer(user):
    return user if user is not None and getattr(user, "is_authenticated", False) else None


def datum_de(wert):
    return wert.strftime("%d.%m.%Y") if wert else ""


def euro_text(wert):
    text = f"{D(wert):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{text} €"


def dezimal(wert, standard=D("0")):
    """Deutsche Eingaben wie "1.234,50" oder "12,5" robust in Decimal umwandeln."""
    if wert is None:
        return standard
    if isinstance(wert, Decimal):
        return wert
    if isinstance(wert, (int, float)):
        return D(str(wert))
    text = str(wert).strip().replace("€", "").replace("%", "").replace(" ", "").replace("−", "-")
    if not text:
        return standard
    if "," in text:
        text = text.replace(".", "").replace(",", ".")
    try:
        return D(text)
    except InvalidOperation:
        return standard


def mwst_satz():
    from apps.kalkulation.models import KalkulationsEinstellungen

    if Firma.aktuell().kleinunternehmer:
        return D("0")
    return KalkulationsEinstellungen.aktuell().mwst_prozent


def platzhalter_werte(beleg):
    projekt, kunde = beleg.projekt, beleg.kunde
    faellig = beleg.datum + timedelta(days=beleg.zahlungsziel_tage) if beleg.datum else None
    return {
        "anrede": kunde.briefanrede,
        "projekt": projekt.titel,
        "kommission": projekt.nummer,
        "firma": Firma.aktuell().name,
        "zahlungsziel": str(beleg.zahlungsziel_tage),
        "gueltig_bis": datum_de(beleg.gueltig_bis),
        "faellig_am": datum_de(faellig),
    }


def platzhalter_ersetzen(text, beleg, nur_statische=False):
    """Ersetzt {anrede}, {projekt} … – unbekannte geschweifte Klammern bleiben unverändert."""
    if not text:
        return ""
    werte = platzhalter_werte(beleg)
    for schluessel, wert in werte.items():
        if nur_statische and schluessel in DYNAMISCHE_PLATZHALTER:
            continue
        if wert:
            text = text.replace("{" + schluessel + "}", wert)
    return text


def standard_baustein(kategorien):
    for kategorie in kategorien:
        baustein = Textbaustein.objects.filter(kategorie=kategorie).order_by("-standard", "sortierung", "pk").first()
        if baustein:
            return baustein
    return None


def standard_texte(beleg):
    einleitung = standard_baustein(EINLEITUNG_KATEGORIEN.get(beleg.typ, []))
    schluss = standard_baustein(SCHLUSS_KATEGORIEN.get(beleg.typ, []))
    return (
        platzhalter_ersetzen(einleitung.text, beleg, nur_statische=True) if einleitung else "",
        platzhalter_ersetzen(schluss.text, beleg, nur_statische=True) if schluss else "",
    )


def summen_aktualisieren(beleg, speichern=True):
    if beleg.ist_festgeschrieben:
        return beleg
    beleg.summen_berechnen(mwst_prozent=mwst_satz())
    if speichern and beleg.pk:
        beleg.save(update_fields=["netto", "ust", "brutto", "bereits_berechnet", "geaendert"])
    return beleg


def positionen_nummerieren(beleg):
    """Pos.-Nummern 1, 2, 3 – mit Überschriften 1, 1.1, 1.2, 2, 2.1 …; Textzeilen ohne Nummer."""
    positionen = list(beleg.positionen.all())
    hat_titel = any(p.art == ART.TITEL for p in positionen)
    titel_nr = pos_nr = 0
    for index, p in enumerate(positionen, start=1):
        if p.art == ART.TITEL:
            titel_nr += 1
            pos_nr = 0
            nr = str(titel_nr)
        elif p.art == ART.TEXT:
            nr = ""
        else:
            pos_nr += 1
            nr = f"{titel_nr}.{pos_nr}" if hat_titel and titel_nr else str(pos_nr)
        sortierung = index * 10
        if p.pos_nr != nr or p.sortierung != sortierung:
            p.pos_nr, p.sortierung = nr, sortierung
            p.save(update_fields=["pos_nr", "sortierung", "gesamt"])
    return positionen


def position_anlegen(beleg, daten, sortierung=None):
    if beleg.ist_festgeschrieben:
        raise BelegGesperrt("Positionen festgeschriebener Belege sind gesperrt.")
    art = daten.get("art") or ART.LEISTUNG
    if sortierung is None:
        letzte = beleg.positionen.order_by("-sortierung").values_list("sortierung", flat=True).first() or 0
        sortierung = letzte + 10
    ust = daten.get("ust_prozent")
    position = BelegPosition(
        beleg=beleg,
        art=art,
        sortierung=sortierung,
        bezeichnung=(daten.get("bezeichnung") or "")[:300],
        langtext=daten.get("langtext") or "",
        menge=dezimal(daten.get("menge"), D("1")),
        einheit=(daten.get("einheit") or ("Stk" if art in (ART.LEISTUNG, ART.ARTIKEL) else ""))[:10],
        einzelpreis=runden(dezimal(daten.get("einzelpreis"))),
        rabatt_prozent=dezimal(daten.get("rabatt_prozent")),
        ust_prozent=dezimal(ust) if ust not in (None, "") else None,
        optional=bool(daten.get("optional")),
        kalk_position=daten.get("kalk_position"),
        quelle=(daten.get("quelle") or "")[:30],
    )
    position.save()
    return position


def _positionen_kopieren(quelle, ziel, nur_beauftragte=False, vorzeichen=1):
    for p in quelle.positionen.all():
        if nur_beauftragte and p.optional:
            continue
        BelegPosition(
            beleg=ziel,
            pos_nr=p.pos_nr,
            sortierung=p.sortierung,
            art=p.art,
            bezeichnung=p.bezeichnung,
            langtext=p.langtext,
            menge=p.menge * vorzeichen if p.art in (ART.LEISTUNG, ART.ARTIKEL) else p.menge,
            einheit=p.einheit,
            einzelpreis=p.einzelpreis,
            rabatt_prozent=p.rabatt_prozent,
            ust_prozent=p.ust_prozent,
            optional=False if nur_beauftragte else p.optional,
            kalk_position=p.kalk_position,
            quelle=p.quelle or f"beleg:{quelle.pk}",
        ).save()


def leere_titel_entfernen(beleg):
    """Überschriften ohne Positionen darunter (z. B. nur optionale) entfernen."""
    positionen = list(beleg.positionen.all())
    for i, p in enumerate(positionen):
        if p.art != ART.TITEL:
            continue
        folgende = []
        for q in positionen[i + 1:]:
            if q.art == ART.TITEL:
                break
            folgende.append(q)
        if not any(q.art in (ART.LEISTUNG, ART.ARTIKEL) for q in folgende):
            p.delete()


# ---------------------------------------------------------------------------
# Anlegen
# ---------------------------------------------------------------------------


def umsatz_rechnungen(qs):
    """Festgeschriebene Rechnungen, die zum Umsatz zählen: stornierte Rechnung und ihr Storno fallen beide weg."""
    return qs.filter(typ__in=Beleg.RECHNUNGSTYPEN, festgeschrieben__isnull=False).exclude(status=Beleg.Status.STORNIERT).exclude(typ=Beleg.Typ.STORNO)


def umsatz_netto():
    """Netto mit Vorzeichen: Gutschriften mindern den Umsatz, gleich wie sie gespeichert sind."""
    return Sum(Case(When(typ=Beleg.Typ.GUTSCHRIFT, then=-Abs(F("netto"))), default=F("netto")))


def _betreff_folgebeleg(vorgaenger, typ):
    """Betreff des Vorgängers mit dem neuen Belegtyp vorn: „Angebot Küche“ → „Rechnung Küche“."""
    betreff = vorgaenger.betreff or ""
    for name in sorted(T.labels, key=len, reverse=True):
        if betreff.startswith(name + " "):
            return f"{T(typ).label} {betreff[len(name) + 1:]}"
    return betreff


def _neuer_beleg(projekt, typ, user=None, kalkulation=None, betreff=None, vorgaenger=None):
    from apps.kalkulation.models import KalkulationsEinstellungen

    kunde = projekt.kunde
    heute = timezone.localdate()
    beleg = Beleg(
        typ=typ,
        projekt=projekt,
        kunde=kunde,
        kalkulation=kalkulation if kalkulation is not None else getattr(vorgaenger, "kalkulation", None),
        vorgaenger=vorgaenger,
        datum=heute,
        zahlungsziel_tage=kunde.zahlungsziel_tage or 14,
        empfaenger=list(vorgaenger.empfaenger) if vorgaenger and vorgaenger.empfaenger else list(kunde.adresszeilen),
        betreff=(betreff or (_betreff_folgebeleg(vorgaenger, typ) if vorgaenger else "") or projekt.titel)[:300],
        erstellt_von=_benutzer(user),
    )
    if typ == T.ANGEBOT:
        beleg.gueltig_bis = heute + timedelta(days=KalkulationsEinstellungen.aktuell().angebot_gueltig_tage)
    if beleg.ist_rechnung and typ != T.ABSCHLAGSRECHNUNG:
        beleg.leistung_von = getattr(vorgaenger, "leistung_von", None) or projekt.montage_von
        beleg.leistung_bis = getattr(vorgaenger, "leistung_bis", None) or projekt.montage_bis
        if beleg.leistung_von and not beleg.leistung_bis:
            beleg.leistung_bis = beleg.leistung_von
        if beleg.leistung_von == beleg.leistung_bis:
            beleg.leistung_von = None
    beleg.einleitung, beleg.schlusstext = standard_texte(beleg)
    return beleg


def beleg_anlegen(projekt, typ, positionen, kalkulation=None, user=None, betreff=None):
    """Legt einen Entwurf an (z. B. aus der Kalkulation oder aus Stundenzetteln)."""
    if typ not in T.values:
        raise BelegFehler(f"Unbekannter Belegtyp: {typ}")
    with transaction.atomic():
        beleg = _neuer_beleg(projekt, typ, user=user, kalkulation=kalkulation, betreff=betreff)
        beleg.save()
        for index, daten in enumerate(positionen or [], start=1):
            position_anlegen(beleg, daten, sortierung=index * 10)
        positionen_nummerieren(beleg)
        summen_aktualisieren(beleg)
        if typ == T.ANGEBOT and projekt.status == projekt.Status.ANFRAGE:
            projekt.status = projekt.Status.ANGEBOT
            projekt.save(update_fields=["status", "geaendert"])
        protokollieren(
            "angelegt", beleg,
            {"typ": typ, "positionen": len(positionen or []), "kalkulation": getattr(kalkulation, "nummer", None)},
            benutzer=_benutzer(user),
        )
    return beleg


def rechnung_vorhanden(projekt, ausser=None):
    """Jede Kommission hat genau eine (Schluss-)Rechnung – keine Sammelrechnungen, keine Doppelten."""
    qs = Beleg.objects.filter(projekt=projekt, typ__in=[T.RECHNUNG, T.SCHLUSSRECHNUNG]).exclude(status=S.STORNIERT)
    if ausser is not None:
        qs = qs.exclude(pk=ausser.pk)
    return qs.order_by("-angelegt").first()


def abschlaege_fuer(beleg):
    """Gestellte (festgeschriebene, nicht stornierte) Abschlagsrechnungen derselben Kommission."""
    qs = (
        Beleg.objects.filter(projekt=beleg.projekt, typ=T.ABSCHLAGSRECHNUNG, festgeschrieben__isnull=False)
        .exclude(status=S.STORNIERT)
        .exclude(pk=beleg.pk)
        .order_by("datum", "nummer")
    )
    bereits = Beleg.objects.filter(
        typ=T.SCHLUSSRECHNUNG, festgeschrieben__isnull=False, abgezogene_abschlaege__in=qs
    ).exclude(status=S.STORNIERT).exclude(pk=beleg.pk)
    return qs.exclude(abgezogen_in__in=bereits)


def abschlaege_uebernehmen(beleg):
    if beleg.ist_festgeschrieben or beleg.typ != T.SCHLUSSRECHNUNG:
        return
    abschlaege = list(abschlaege_fuer(beleg))
    beleg.abgezogene_abschlaege.set(abschlaege)
    beleg.bereits_berechnet = sum((a.netto for a in abschlaege), D("0"))
    summen_aktualisieren(beleg)


def folgebeleg_erstellen(beleg, typ, user=None, abschlag_prozent=None, betrag=None):
    """Angebot → Auftragsbestätigung → Abschlags-/Schlussrechnung bzw. Rechnung."""
    if typ not in T.values:
        raise BelegFehler(f"Unbekannter Belegtyp: {typ}")
    if not beleg.ist_festgeschrieben:
        raise BelegFehler(f"Bitte zuerst {beleg.get_typ_display()} festschreiben.")
    if beleg.status == S.STORNIERT:
        raise BelegFehler("Aus einem stornierten Beleg kann kein Folgebeleg erstellt werden.")

    erlaubt = {
        T.AUFTRAGSBESTAETIGUNG: [T.ANGEBOT],
        T.ABSCHLAGSRECHNUNG: [T.ANGEBOT, T.AUFTRAGSBESTAETIGUNG],
        T.RECHNUNG: [T.ANGEBOT, T.AUFTRAGSBESTAETIGUNG],
        T.SCHLUSSRECHNUNG: [T.ANGEBOT, T.AUFTRAGSBESTAETIGUNG],
        T.GUTSCHRIFT: [T.RECHNUNG, T.SCHLUSSRECHNUNG, T.ABSCHLAGSRECHNUNG],
    }
    if beleg.typ not in erlaubt.get(typ, []):
        raise BelegFehler(f"Aus {beleg.get_typ_display()} kann keine {T(typ).label} erstellt werden.")

    # Doppelklick-Schutz: vorhandenen Folgebeleg wiederverwenden
    if typ == T.AUFTRAGSBESTAETIGUNG:
        vorhanden = beleg.nachfolger.filter(typ=typ).exclude(status=S.STORNIERT).first()
        if vorhanden:
            return vorhanden
    if typ in (T.RECHNUNG, T.SCHLUSSRECHNUNG):
        vorhanden = rechnung_vorhanden(beleg.projekt)
        if vorhanden:
            if vorhanden.ist_entwurf:
                return vorhanden
            raise BelegFehler(
                f"Für diese Kommission gibt es bereits {vorhanden.anzeige_titel}. "
                "Jede Kommission wird mit genau einer Rechnung abgeschlossen – zum Ändern bitte stornieren."
            )
        # Gibt es gestellte Abschläge, wird automatisch eine Schlussrechnung daraus
        typ = T.SCHLUSSRECHNUNG if abschlaege_fuer(Beleg(projekt=beleg.projekt)).exists() else typ

    with transaction.atomic():
        neu = _neuer_beleg(beleg.projekt, typ, user=user, vorgaenger=beleg)
        neu.arbeitskosten_netto = beleg.arbeitskosten_netto if neu.ist_rechnung and typ != T.ABSCHLAGSRECHNUNG else None
        if typ == T.ABSCHLAGSRECHNUNG:
            basis = beleg.netto
            if betrag not in (None, ""):
                betrag = runden(dezimal(betrag))
                prozent = runden(betrag / basis * 100) if basis else D("0")
            else:
                prozent = dezimal(abschlag_prozent, D("30"))
                betrag = runden(basis * prozent / 100)
            if betrag <= 0:
                raise BelegFehler("Der Abschlag muss größer als 0 € sein.")
            neu.abschlag_prozent = prozent
        neu.save()

        if typ == T.AUFTRAGSBESTAETIGUNG:
            _positionen_kopieren(beleg, neu)
        elif typ in (T.RECHNUNG, T.SCHLUSSRECHNUNG):
            _positionen_kopieren(beleg, neu, nur_beauftragte=True)
            leere_titel_entfernen(neu)
        elif typ == T.ABSCHLAGSRECHNUNG:
            anzahl = Beleg.objects.filter(projekt=beleg.projekt, typ=T.ABSCHLAGSRECHNUNG).exclude(status=S.STORNIERT).count()
            prozent_text = f"{neu.abschlag_prozent:.2f}".rstrip("0").rstrip(".").replace(".", ",")
            position_anlegen(neu, {
                "bezeichnung": f"{anzahl}. Abschlag ({prozent_text} %)",
                "langtext": (
                    f"Gemäß {beleg.get_typ_display()} {beleg.nummer} vom {datum_de(beleg.datum)} "
                    f"über {euro_text(basis)} netto für „{beleg.projekt.titel}“."
                ),
                "menge": D("1"),
                "einheit": "psch",
                "einzelpreis": betrag,
                "quelle": f"abschlag:{beleg.pk}",
            })
        elif typ == T.GUTSCHRIFT:
            position_anlegen(neu, {
                "bezeichnung": f"Gutschrift zu {beleg.get_typ_display()} {beleg.nummer}",
                "langtext": "",
                "menge": D("1"),
                "einheit": "psch",
                "einzelpreis": D("0"),
            })
            neu.betreff = f"Gutschrift zu {beleg.get_typ_display()} {beleg.nummer} vom {datum_de(beleg.datum)}"
            neu.save(update_fields=["betreff"])

        positionen_nummerieren(neu)
        if typ == T.SCHLUSSRECHNUNG:
            abschlaege_uebernehmen(neu)
        summen_aktualisieren(neu)

        # Angebot gilt mit AB bzw. direkter Rechnung als angenommen
        angebot = beleg if beleg.typ == T.ANGEBOT else None
        if angebot and angebot.status == S.OFFEN and typ != T.GUTSCHRIFT:
            angebot_annehmen(angebot, user)
        protokollieren("folgebeleg", neu, {"aus": beleg.nummer, "typ": typ}, benutzer=_benutzer(user))
    return neu


def neue_version(beleg, user=None):
    """Festgeschriebenes Angebot überarbeiten: Kopie als neuer Entwurf, verknüpft mit dem Original."""
    if beleg.typ != T.ANGEBOT:
        raise BelegFehler("Neue Versionen gibt es nur für Angebote.")
    with transaction.atomic():
        neu = _neuer_beleg(beleg.projekt, T.ANGEBOT, user=user, vorgaenger=beleg if beleg.ist_festgeschrieben else None)
        neu.einleitung, neu.schlusstext = beleg.einleitung, beleg.schlusstext
        neu.arbeitskosten_netto = beleg.arbeitskosten_netto
        neu.save()
        _positionen_kopieren(beleg, neu)
        positionen_nummerieren(neu)
        summen_aktualisieren(neu)
        protokollieren("neue_version", neu, {"aus": beleg.nummer or beleg.pk}, benutzer=_benutzer(user))
    return neu


# ---------------------------------------------------------------------------
# Prüfen & Festschreiben
# ---------------------------------------------------------------------------


def pruefen(beleg):
    """Fehler, die das Festschreiben verhindern."""
    fehler = []
    positionen = list(beleg.positionen.all())
    berechnet = [p for p in positionen if p.art in (ART.LEISTUNG, ART.ARTIKEL) and not p.optional]
    if not berechnet:
        fehler.append("Es gibt keine Position mit Preis.")
    for p in positionen:
        if p.art != ART.TEXT and not p.bezeichnung.strip():
            fehler.append(f"Position {p.pos_nr or ''} hat keine Bezeichnung.".replace("  ", " "))
    if not [z for z in (beleg.empfaenger or []) if str(z).strip()]:
        fehler.append("Die Empfängeradresse fehlt.")
    if beleg.ist_rechnung:
        firma = Firma.aktuell()
        if not (firma.steuernummer or firma.ust_id):
            fehler.append("In den Firmendaten fehlt Steuernummer oder USt-IdNr. (§ 14 UStG).")
        if beleg.brutto == 0:
            fehler.append("Der Rechnungsbetrag ist 0 €.")
        if beleg.typ in (T.RECHNUNG, T.SCHLUSSRECHNUNG, T.ABSCHLAGSRECHNUNG) and beleg.brutto < 0:
            fehler.append("Eine Rechnung kann nicht negativ sein – dafür gibt es Gutschrift oder Storno.")
        if beleg.typ in (T.RECHNUNG, T.SCHLUSSRECHNUNG):
            andere = rechnung_vorhanden(beleg.projekt, ausser=beleg)
            if andere and andere.ist_festgeschrieben:
                fehler.append(f"Für diese Kommission gibt es bereits {andere.anzeige_titel}.")
        if beleg.kunde.leitweg_id:
            if not beleg.kunde.email:
                fehler.append("Für die XRechnung fehlt die E-Mail-Adresse des Kunden.")
            if not firma.email:
                fehler.append("Für die XRechnung fehlt die E-Mail-Adresse der Firma.")
    return fehler


PLATZHALTER_FIRMA = {"ust_id": "DE000000000", "steuernummer": "000/000/00000", "iban": "DE00000000000000000000"}


def firma_hat_platzhalter(firma=None):
    """True, solange in den Firmendaten noch Beispielwerte aus der Einrichtung stehen."""
    firma = firma or Firma.aktuell()
    return any(getattr(firma, feld) == wert for feld, wert in PLATZHALTER_FIRMA.items()) or "bitte eintragen" in (firma.handwerkskammer or "")


def hinweise(beleg):
    """Warnungen, die das Festschreiben nicht verhindern, aber vorher geprüft werden sollten."""
    tipps = []
    if firma_hat_platzhalter():
        tipps.append("Die Firmendaten enthalten noch Beispielwerte (Steuernummer, IBAN …) – bitte unter Einstellungen › Firma eintragen.")
    if beleg.ist_rechnung and not beleg.ist_festgeschrieben and beleg.typ != T.ABSCHLAGSRECHNUNG and not (beleg.leistung_von or beleg.leistung_bis):
        tipps.append("Kein Leistungsdatum angegeben – beim Festschreiben gilt das Rechnungsdatum als Leistungsdatum.")
    if beleg.ist_rechnung and beleg.kunde.typ == beleg.kunde.Typ.PRIVAT and not beleg.arbeitskosten_netto and beleg.typ != T.ABSCHLAGSRECHNUNG and not beleg.ist_gutschrift_art:
        tipps.append("Privatkunde: Arbeitskosten nach § 35a EStG eintragen, damit der Kunde sie steuerlich geltend machen kann.")
    for feld in ("einleitung", "schlusstext"):
        text = getattr(beleg, feld) or ""
        offen = [p for p in PLATZHALTER if "{" + p + "}" in text and p not in DYNAMISCHE_PLATZHALTER]
        if offen:
            tipps.append(f"Im Text ist noch ein Platzhalter ohne Wert: {{{offen[0]}}}.")
    return tipps


def _dokument(beleg, inhalt, dateiname, mime, user, titel):
    from apps.projekte.models import Dokument

    kategorie = {
        T.ANGEBOT: Dokument.Kategorie.ANGEBOT,
        T.AUFTRAGSBESTAETIGUNG: Dokument.Kategorie.AUFTRAGSBESTAETIGUNG,
    }.get(beleg.typ, Dokument.Kategorie.RECHNUNG)
    dok = Dokument(
        projekt=beleg.projekt,
        kunde=beleg.kunde,
        kategorie=kategorie,
        titel=titel,
        dateiname=dateiname,
        mime_typ=mime,
        datum=beleg.datum,
        quelle=Dokument.Quelle.SYSTEM,
        unveraenderbar=True,
        hochgeladen_von=_benutzer(user),
        metadaten={"beleg_id": beleg.pk, "nummer": beleg.nummer, "pruefsumme": beleg.pruefsumme},
    )
    dok.datei.save(dateiname, ContentFile(inhalt), save=False)
    dok.save()
    return dok


def festschreiben(beleg, user):
    """Nummer vergeben, Datum setzen, Prüfsumme, PDF (+ ZUGFeRD/XRechnung) archivieren, sperren."""
    from apps.kalkulation.models import KalkulationsEinstellungen

    from . import erechnung, pdf

    with transaction.atomic():
        beleg = Beleg.objects.select_for_update().select_related("kunde", "projekt").get(pk=beleg.pk)
        if beleg.ist_festgeschrieben:
            raise BelegGesperrt(f"{beleg.anzeige_titel} ist bereits festgeschrieben.")
        if beleg.typ == T.SCHLUSSRECHNUNG:
            abschlaege_uebernehmen(beleg)
        positionen_nummerieren(beleg)
        summen_aktualisieren(beleg)
        fehler = pruefen(beleg)
        if fehler:
            raise BelegFehler(" ".join(fehler))

        heute = timezone.localdate()
        if beleg.typ == T.ANGEBOT:
            laufzeit = (beleg.gueltig_bis - beleg.datum).days if beleg.gueltig_bis and beleg.datum else 0
            if laufzeit <= 0:
                laufzeit = KalkulationsEinstellungen.aktuell().angebot_gueltig_tage
            beleg.gueltig_bis = heute + timedelta(days=laufzeit)
        beleg.datum = heute
        if beleg.ist_rechnung and beleg.typ != T.ABSCHLAGSRECHNUNG and not (beleg.leistung_von or beleg.leistung_bis):
            beleg.leistung_bis = heute
        beleg.nummer = Nummernkreis.naechste(Beleg.NUMMERNKREIS[beleg.typ], datum=heute)
        beleg.einleitung = platzhalter_ersetzen(beleg.einleitung, beleg)
        beleg.schlusstext = platzhalter_ersetzen(beleg.schlusstext, beleg)
        beleg.summen_berechnen(mwst_prozent=mwst_satz())
        if beleg.ist_rechnung:
            beleg.e_rechnung_format = "xrechnung" if beleg.kunde.leitweg_id else "zugferd"
        beleg.status = S.ERLEDIGT if beleg.typ == T.STORNO else S.OFFEN
        beleg.festgeschrieben = timezone.now()
        beleg.festgeschrieben_von = _benutzer(user)
        beleg.pruefsumme = beleg.pruefsumme_berechnen()
        beleg.save()

        inhalt = pdf.pdf_erzeugen(beleg, entwurf=False)
        if beleg.ist_rechnung:
            inhalt = erechnung.pdf_mit_zugferd(inhalt, erechnung.zugferd_xml(beleg), beleg)
        beleg.pdf = _dokument(beleg, inhalt, f"{beleg.nummer}.pdf", "application/pdf", user, beleg.anzeige_titel)
        if beleg.e_rechnung_format == "xrechnung":
            beleg.xml = _dokument(
                beleg, erechnung.xrechnung_xml(beleg), f"{beleg.nummer}_XRechnung.xml", "application/xml", user,
                f"{beleg.anzeige_titel} (XRechnung)",
            )
        beleg.save(update_fields=["pdf", "xml"])

        # Folgen für die Kette und das Projekt
        projekt = beleg.projekt
        if beleg.typ == T.ANGEBOT and beleg.vorgaenger_id and beleg.vorgaenger.typ == T.ANGEBOT:
            alt = beleg.vorgaenger
            if alt.status == S.OFFEN:
                alt.status = S.ERLEDIGT
                alt.save(update_fields=["status"])
        if beleg.typ in (T.RECHNUNG, T.SCHLUSSRECHNUNG):
            for b in beleg.kette():
                if b.typ == T.AUFTRAGSBESTAETIGUNG and b.status == S.OFFEN:
                    b.status = S.ERLEDIGT
                    b.save(update_fields=["status"])
            if projekt.status in (projekt.Status.AUFTRAG, projekt.Status.FERTIGUNG, projekt.Status.MONTAGE):
                projekt.status = projekt.Status.ABRECHNUNG
                projekt.save(update_fields=["status", "geaendert"])
        protokollieren(
            "festgeschrieben", beleg,
            {"nummer": beleg.nummer, "brutto": str(beleg.brutto), "pruefsumme": beleg.pruefsumme, "format": beleg.e_rechnung_format},
            benutzer=_benutzer(user),
        )
    return beleg


def pruefsumme_ok(beleg):
    return bool(beleg.pruefsumme) and beleg.pruefsumme == beleg.pruefsumme_berechnen()


# ---------------------------------------------------------------------------
# Storno, Status, Zahlung
# ---------------------------------------------------------------------------


def stornieren(beleg, user, grund):
    """Rechnungen: Stornorechnung mit negativen Positionen, Original wird „storniert“.

    Angebote und Auftragsbestätigungen haben keine steuerliche Wirkung – sie werden nur als
    storniert markiert (Rückgabe ist dann der Beleg selbst).
    """
    grund = (grund or "").strip()
    if not grund:
        raise BelegFehler("Bitte einen Grund für das Storno angeben.")
    if not beleg.ist_festgeschrieben:
        raise BelegFehler("Entwürfe können einfach gelöscht werden.")
    if beleg.status == S.STORNIERT:
        raise BelegFehler(f"{beleg.anzeige_titel} ist bereits storniert.")
    if beleg.typ == T.STORNO:
        raise BelegFehler("Eine Stornorechnung kann nicht storniert werden.")

    if not beleg.ist_rechnung:
        beleg.status = S.STORNIERT
        beleg.storno_grund = grund[:300]
        beleg.save(update_fields=["status", "storno_grund"])
        protokollieren("storniert", beleg, {"grund": grund}, benutzer=_benutzer(user))
        return beleg

    if beleg.typ == T.ABSCHLAGSRECHNUNG:
        schluss = beleg.abgezogen_in.filter(festgeschrieben__isnull=False).exclude(status=S.STORNIERT).first()
        if schluss:
            raise BelegFehler(f"Dieser Abschlag ist in {schluss.anzeige_titel} verrechnet – bitte zuerst diese stornieren.")

    with transaction.atomic():
        storno = Beleg(
            typ=T.STORNO,
            projekt=beleg.projekt,
            kunde=beleg.kunde,
            vorgaenger=beleg,
            kalkulation=beleg.kalkulation,
            datum=timezone.localdate(),
            leistung_von=beleg.leistung_von,
            leistung_bis=beleg.leistung_bis,
            zahlungsziel_tage=0,
            empfaenger=list(beleg.empfaenger),
            betreff=f"Storno zu {beleg.get_typ_display()} {beleg.nummer} vom {datum_de(beleg.datum)}"[:300],
            bereits_berechnet=-beleg.bereits_berechnet,
            arbeitskosten_netto=-beleg.arbeitskosten_netto if beleg.arbeitskosten_netto else None,
            storno_grund=grund[:300],
            erstellt_von=_benutzer(user),
        )
        storno.einleitung, _ = standard_texte(storno)
        storno.schlusstext = f"Grund der Stornierung: {grund}"
        storno.save()
        _positionen_kopieren(beleg, storno, vorzeichen=-1)
        storno.abgezogene_abschlaege.set(beleg.abgezogene_abschlaege.all())
        summen_aktualisieren(storno)
        storno = festschreiben(storno, user)

        beleg.status = S.STORNIERT
        beleg.storno_grund = grund[:300]
        beleg.save(update_fields=["status", "storno_grund"])
        protokollieren("storniert", beleg, {"grund": grund, "storno": storno.nummer}, benutzer=_benutzer(user))
    return storno


def angebot_annehmen(beleg, user=None, datum=None):
    if beleg.typ != T.ANGEBOT or not beleg.ist_festgeschrieben:
        raise BelegFehler("Nur festgeschriebene Angebote können angenommen werden.")
    beleg.status = S.ANGENOMMEN
    beleg.angenommen_am = datum or timezone.localdate()
    beleg.save(update_fields=["status", "angenommen_am"])
    projekt = beleg.projekt
    if projekt.status in (projekt.Status.ANFRAGE, projekt.Status.ANGEBOT, projekt.Status.VERLOREN):
        projekt.status = projekt.Status.AUFTRAG
        projekt.save(update_fields=["status", "geaendert"])
    protokollieren("angenommen", beleg, {}, benutzer=_benutzer(user))
    return beleg


def angebot_ablehnen(beleg, user=None, grund=""):
    if beleg.typ != T.ANGEBOT or not beleg.ist_festgeschrieben:
        raise BelegFehler("Nur festgeschriebene Angebote können abgelehnt werden.")
    beleg.status = S.ABGELEHNT
    beleg.storno_grund = (grund or "")[:300]
    beleg.save(update_fields=["status", "storno_grund"])
    protokollieren("abgelehnt", beleg, {"grund": grund}, benutzer=_benutzer(user))
    return beleg


def status_zuruecksetzen(beleg, user=None):
    """Versehentlich gesetzten Status (bezahlt, angenommen, abgelehnt) zurücknehmen."""
    if not beleg.ist_festgeschrieben or beleg.status not in (S.BEZAHLT, S.ANGENOMMEN, S.ABGELEHNT, S.ERLEDIGT):
        raise BelegFehler("Der Status kann nicht zurückgesetzt werden.")
    if beleg.typ == T.STORNO:
        raise BelegFehler("Der Status einer Stornorechnung ist fest.")
    alt = beleg.status
    beleg.status = S.OFFEN
    beleg.bezahlt_am = None
    beleg.save(update_fields=["status", "bezahlt_am"])
    protokollieren("status_zurueck", beleg, {"vorher": alt}, benutzer=_benutzer(user))
    return beleg


def als_bezahlt_markieren(beleg, user=None, datum=None):
    if not beleg.ist_rechnung or not beleg.ist_festgeschrieben:
        raise BelegFehler("Nur festgeschriebene Rechnungen können als bezahlt markiert werden.")
    if beleg.status not in (S.OFFEN,):
        raise BelegFehler(f"{beleg.anzeige_titel} ist nicht offen.")
    beleg.status = S.BEZAHLT if beleg.brutto >= 0 else S.ERLEDIGT
    beleg.bezahlt_am = datum or timezone.localdate()
    beleg.save(update_fields=["status", "bezahlt_am"])
    protokollieren("bezahlt", beleg, {"am": str(beleg.bezahlt_am)}, benutzer=_benutzer(user))
    return beleg


def erinnerung_vermerken(beleg, user=None):
    beleg.nachgefasst_am = timezone.localdate()
    beleg.save(update_fields=["nachgefasst_am"])
    protokollieren("nachgefasst", beleg, {}, benutzer=_benutzer(user))
    return beleg


def entwurf_loeschen(beleg, user=None):
    if beleg.ist_festgeschrieben:
        raise BelegGesperrt("Festgeschriebene Belege können nur storniert werden.")
    if beleg.nachfolger.exists():
        raise BelegFehler("Der Entwurf hat Folgebelege und kann nicht gelöscht werden.")
    protokollieren("geloescht", beleg, {"typ": beleg.typ}, benutzer=_benutzer(user))
    beleg.delete()
