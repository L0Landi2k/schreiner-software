"""Altakten-Import: gescannte Papierakten → geprüfte Kunden mit Scan in der Kundenakte.

Grundsatz: Es wird **nie** automatisch ein Kunde angelegt. Die KI liest nur aus,
die Dublettenprüfung schlägt vor, ein Mensch bestätigt jede Seite.
"""
import logging
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from . import belege
from .models import AltaktenImport, AltaktenSeite

logger = logging.getLogger(__name__)
D = Decimal

BELEGARTEN = [
    ("angebot", "Angebot"), ("auftragsbestaetigung", "Auftragsbestätigung"), ("rechnung", "Rechnung"),
    ("lieferschein", "Lieferschein"), ("aufmass", "Aufmaß / Skizze"), ("brief", "Brief / Schriftverkehr"),
    ("vertrag", "Vertrag"), ("notiz", "Notiz"), ("sonstiges", "Sonstiges"),
]
BELEGART_TEXT = dict(BELEGARTEN)

ALTAKTE_SCHEMA = belege._objekt({
    "anrede": {"type": "string", "enum": ["Herr", "Frau", "Familie", "Firma", ""]},
    "vorname": belege._str("Vorname des Kunden"),
    "nachname": belege._str("Nachname des Kunden"),
    "firma": belege._str("Firma des Kunden, leer bei Privatkunden"),
    "strasse": belege._str("Straße und Hausnummer des Kunden"),
    "plz": belege._str("Postleitzahl"),
    "ort": belege._str("Ort"),
    "telefon": belege._str("Festnetznummer des Kunden"),
    "mobil": belege._str("Handynummer des Kunden"),
    "email": belege._str("E-Mail-Adresse des Kunden"),
    "belegart": {"type": "string", "enum": [b[0] for b in BELEGARTEN]},
    "datum": belege._str("Belegdatum JJJJ-MM-TT, leer wenn unbekannt"),
    "betrag": belege._str("Gesamtbetrag brutto als Zahl mit Punkt, leer wenn keiner"),
    "projekt": belege._str("Kurz, was gebaut/geliefert wurde (z. B. Einbauschrank Flur), leer wenn unklar"),
    "notiz": belege._str("Handschriftliche Vermerke oder Besonderheiten, kurz"),
    "sicherheit": {"type": "number", "description": "Wie sicher sind Name und Adresse, 0 bis 1"},
})


def _system():
    from apps.core.models import Firma

    firma = Firma.aktuell()
    return (
        f"Du liest gescannte Papierakten der Schreinerei „{firma.name}“ ({firma.strasse}, {firma.plz} {firma.ort}) aus. "
        "Gesucht sind die Daten des KUNDEN – also des Empfängers bzw. Adressaten (Anschriftfeld) oder Auftraggebers –, "
        "niemals die Daten der Schreinerei aus Briefkopf oder Fußzeile. Handschrift sorgfältig lesen. "
        "Übernimm nur, was eindeutig lesbar ist; lieber ein Feld leer lassen als raten. "
        "Telefonnummern so wie geschrieben übernehmen."
    )


def import_anlegen(name, benutzer=None):
    name = (name or "").strip() or f"Import vom {timezone.localdate():%d.%m.%Y}"
    return AltaktenImport.objects.create(name=name[:200], angelegt_von=benutzer)


def seiten_anlegen(import_lauf, dateien, benutzer=None):
    """Hochgeladene Scans → Seiten in der Warteschlange. Gleiche Dateien (sha256) werden übersprungen."""
    from .services import dokument_speichern

    ergebnis = {"neu": 0, "doppelt": 0}
    for datei in dateien:
        inhalt = datei.read()
        mime = getattr(datei, "content_type", "") or "application/octet-stream"
        dok, neu = dokument_speichern(inhalt, datei.name, mime, "altakte", titel=f"Altakte {datei.name}", quelle="scan", benutzer=benutzer)
        if not neu and AltaktenSeite.objects.filter(dokument=dok).exists():
            ergebnis["doppelt"] += 1
            continue
        AltaktenSeite.objects.create(import_lauf=import_lauf, dokument=dok)
        ergebnis["neu"] += 1
    return ergebnis


def dubletten_suchen(daten, ausser=None):
    from apps.kunden.dubletten import finden

    treffer = finden(
        vorname=daten.get("vorname", ""), nachname=daten.get("nachname", ""), firma=daten.get("firma", ""),
        email=daten.get("email", ""), telefon=daten.get("telefon", "") or daten.get("mobil", ""),
        strasse=daten.get("strasse", ""), plz=daten.get("plz", ""), ausser=ausser,
    )
    if daten.get("mobil") and daten.get("telefon"):
        weitere = finden(telefon=daten["mobil"], ausser=ausser)
        bekannt = {t["kunde"].pk for t in treffer}
        treffer += [t for t in weitere if t["kunde"].pk not in bekannt]
        treffer.sort(key=lambda t: -t["punkte"])
    return treffer


def dubletten_als_json(treffer):
    return [
        {"kunde_id": t["kunde"].pk, "name": str(t["kunde"]), "nummer": t["kunde"].kundennummer, "adresse": t["kunde"].adresse_einzeilig, "punkte": t["punkte"], "gruende": t["gruende"]}
        for t in treffer
    ]


def seite_auslesen(seite):
    from apps.core import ki

    from .models import Einstellungen

    dok = seite.dokument
    daten, hinweis = {}, ""
    if Einstellungen.aktuell().ki_belege:
        try:
            with dok.datei.open("rb") as f:
                inhalt = f.read()
            bild, mime = belege.bild_fuer_ki(inhalt, dok.mime_typ or "application/octet-stream")
            antwort, kosten = belege.ki_aufrufen(
                "posteingang.altakte", _system(), [ki.datei_block(bild, mime), {"type": "text", "text": "Lies die Kundendaten und Belegangaben aus."}], ALTAKTE_SCHEMA,
            )
            seite.kosten_eur = (seite.kosten_eur or D("0")) + kosten
            seite.konfidenz = max(min(belege.dezimal(antwort.pop("sicherheit", 0), D("0")) or D("0"), D("1")), D("0")).quantize(D("0.01"))
            daten = {k: (str(v).strip() if v is not None else "") for k, v in antwort.items()}
        except ki.KINichtVerfuegbar as fehler:
            from apps.belege.ki_texte import fachliche_meldung

            hinweis = fachliche_meldung(fehler, "bitte Daten von Hand erfassen")
        except ValueError:
            hinweis = "Dieser Dateityp kann nicht ausgelesen werden – bitte Daten von Hand erfassen."
    else:
        hinweis = "Automatisches Auslesen ist ausgeschaltet – bitte Daten von Hand erfassen."
    seite.daten = daten
    seite.dubletten = dubletten_als_json(dubletten_suchen(daten)) if daten else []
    seite.hinweis = hinweis[:500]
    seite.status = AltaktenSeite.Status.PRUEFEN
    seite.save()
    return seite


def _bereinigen(daten):
    sauber = {f: (daten.get(f) or "").strip() for f in AltaktenSeite.FELDER}
    sauber["email"] = sauber["email"].lower()
    return sauber


@transaction.atomic
def uebernehmen(seite, daten, kunde=None, benutzer=None, ergaenzen=True):
    """Kunde anlegen (``kunde=None``) oder bestehendem zuordnen; Scan in die Kundenakte legen."""
    from apps.core.audit import protokollieren

    from .services import kunde_anlegen

    seite = AltaktenSeite.objects.select_for_update().get(pk=seite.pk)
    if seite.status == AltaktenSeite.Status.UEBERNOMMEN:
        raise ValueError("Diese Seite wurde bereits übernommen.")
    daten = _bereinigen(daten)
    neu = kunde is None
    if neu:
        kunde = kunde_anlegen(daten, benutzer, quelle="Altakte", importiert_aus=f"Papierakte · {seite.import_lauf.name}")
    elif ergaenzen:
        geaendert = []
        for feld in ("telefon", "mobil", "email"):
            if daten.get(feld) and not getattr(kunde, feld):
                setattr(kunde, feld, daten[feld])
                geaendert.append(feld)
        if daten.get("strasse") and not (kunde.strasse or kunde.plz or kunde.ort):
            kunde.strasse, kunde.plz, kunde.ort = daten["strasse"], daten.get("plz", ""), daten.get("ort", "")
            geaendert += ["strasse", "plz", "ort"]
        if geaendert:
            kunde.save()
            protokollieren("kunde_ergaenzt", kunde, {"felder": geaendert, "quelle": "altakte", "seite": seite.pk}, benutzer=benutzer)
    dok = seite.dokument
    dok.kunde = kunde
    dok.kategorie = "altakte"
    belegart = BELEGART_TEXT.get(daten.get("belegart"), "Altakte")
    beleg_datum = belege.datum(daten.get("datum"))
    dok.titel = " · ".join(t for t in [f"Altakte: {belegart}", daten.get("projekt", ""), f"{beleg_datum:%d.%m.%Y}" if beleg_datum else ""] if t)[:300]
    if beleg_datum:
        dok.datum = beleg_datum
    dok.metadaten = {**(dok.metadaten or {}), "altakte": daten, "import": seite.import_lauf.name}
    if daten.get("notiz"):
        dok.notiz = daten["notiz"][:500]
    dok.save()
    seite.daten = daten
    seite.kunde = kunde
    seite.neu_angelegt = neu
    seite.status = AltaktenSeite.Status.UEBERNOMMEN
    seite.bearbeitet_von = benutzer
    seite.bearbeitet_am = timezone.now()
    seite.save()
    protokollieren("altakte_uebernommen", seite, {"kunde": kunde.pk, "neu": neu}, benutzer=benutzer)
    return kunde


def verwerfen(seite, benutzer=None, wiederherstellen=False):
    if seite.status == AltaktenSeite.Status.UEBERNOMMEN:
        raise ValueError("Bereits übernommen – bitte in der Kundenakte korrigieren.")
    seite.status = AltaktenSeite.Status.PRUEFEN if wiederherstellen else AltaktenSeite.Status.VERWORFEN
    seite.bearbeitet_von = benutzer
    seite.bearbeitet_am = timezone.now()
    seite.save(update_fields=["status", "bearbeitet_von", "bearbeitet_am"])
