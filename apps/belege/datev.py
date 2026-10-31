"""DATEV-Export: Buchungsstapel im DATEV-Format (EXTF, Version 700, Kategorie 21).

Je Rechnung (und je Steuersatz) entsteht eine Zeile: Debitor an Erlöskonto, Umsatz brutto,
BU-Schlüssel leer (Erlöskonten 8400/8300 bzw. 4400/4300 sind Automatikkonten).
Storno und Gutschrift werden mit Haben-Kennzeichen gebucht.

Wichtig: Berater-/Mandantennummer, Kontenrahmen, Erlöskonten und Debitorenbereich müssen
mit dem Steuerberater abgestimmt werden (Einstellungen › Firma).
"""
import io
import re
import zipfile
from datetime import timedelta
from decimal import Decimal

from django.core.files.base import ContentFile
from django.db import transaction
from django.utils import timezone

from apps.core.models import Firma, Nummernkreis

from .models import Beleg, DatevExport

D = Decimal

SPALTEN = [
    "Umsatz (ohne Soll/Haben-Kz)", "Soll/Haben-Kennzeichen", "WKZ Umsatz", "Kurs", "Basis-Umsatz", "WKZ Basis-Umsatz",
    "Konto", "Gegenkonto (ohne BU-Schlüssel)", "BU-Schlüssel", "Belegdatum", "Belegfeld 1", "Belegfeld 2", "Skonto",
    "Buchungstext", "Postensperre", "Diverse Adressnummer", "Geschäftspartnerbank", "Sachverhalt", "Zinssperre",
    "Beleglink",
    *[f"Beleginfo - {teil} {n}" for n in range(1, 9) for teil in ("Art", "Inhalt")],
    "KOST1 - Kostenstelle", "KOST2 - Kostenstelle", "Kost-Menge", "EU-Land u. UStID (Bestimmung)",
    "EU-Steuersatz (Bestimmung)", "Abw. Versteuerungsart", "Sachverhalt L+L", "Funktionsergänzung L+L",
    "BU 49 Hauptfunktionstyp", "BU 49 Hauptfunktionsnummer", "BU 49 Funktionsergänzung",
    *[f"Zusatzinformation - {teil} {n}" for n in range(1, 21) for teil in ("Art", "Inhalt")],
    "Stück", "Gewicht", "Zahlweise", "Forderungsart", "Veranlagungsjahr", "Zugeordnete Fälligkeit", "Skontotyp",
    "Auftragsnummer", "Buchungstyp", "USt-Schlüssel (Anzahlungen)", "EU-Land (Anzahlungen)",
    "Sachverhalt L+L (Anzahlungen)", "EU-Steuersatz (Anzahlungen)", "Erlöskonto (Anzahlungen)", "Herkunft-Kz",
    "Buchungs GUID", "KOST-Datum", "SEPA-Mandatsreferenz", "Skontosperre", "Gesellschaftername", "Beteiligtennummer",
    "Identifikationsnummer", "Zeichnernummer", "Postensperre bis", "Bezeichnung SoBil-Sachverhalt",
    "Kennzeichen SoBil-Buchung", "Festschreibung", "Leistungsdatum", "Datum Zuord. Steuerperiode", "Fälligkeit",
    "Generalumkehr (GU)", "Steuersatz", "Land", "Abrechnungsreferenz", "BVV-Position", "EU-Land u. UStID (Ursprung)",
    "EU-Steuersatz (Ursprung)", "Abw. Skontokonto",
]
assert len(SPALTEN) == 125

#: Textfelder werden in Anführungszeichen gesetzt
TEXTSPALTEN = {
    "Soll/Haben-Kennzeichen", "WKZ Umsatz", "WKZ Basis-Umsatz", "BU-Schlüssel", "Belegfeld 1", "Belegfeld 2",
    "Buchungstext", "Beleglink", "Beleginfo - Art 1", "Beleginfo - Inhalt 1", "Beleginfo - Art 2", "Beleginfo - Inhalt 2",
    "KOST1 - Kostenstelle", "KOST2 - Kostenstelle", "EU-Land u. UStID (Bestimmung)", "Auftragsnummer", "Land",
}


def _text(wert):
    return '"' + str(wert or "").replace('"', "'") + '"'


def _betrag(wert):
    return f"{abs(D(wert)):.2f}".replace(".", ",")


def _belegfeld(wert):
    """Belegfeld 1: max. 36 Zeichen, erlaubt sind a–z, A–Z, 0–9, $ & % * + - /."""
    return re.sub(r"[^A-Za-z0-9$&%*+\-/]", "", wert or "")[:36]


def debitor(kunde, firma=None):
    """Personenkonto: Debitor-Startwert + laufende Kundennummer (Kunde 10001 → 10001 bei Start 10000)."""
    firma = firma or Firma.aktuell()
    ziffern = re.sub(r"\D", "", kunde.kundennummer or "")
    kreis = Nummernkreis.objects.filter(schluessel="kunde").first()
    start = kreis.startwert if kreis else Nummernkreis.STANDARD["kunde"]["startwert"]
    if ziffern:
        laufend = int(ziffern) - (start - 1) if int(ziffern) >= start else int(ziffern)
    else:
        laufend = kunde.pk
    return firma.datev_debitor_start + max(laufend, 1)


def erloeskonto(satz, firma):
    satz = D(satz)
    if satz == D("7"):
        return firma.datev_erloeskonto_7
    return firma.datev_erloeskonto_19


def belege_fuer(von, bis, auch_exportierte=False):
    qs = (
        Beleg.objects.filter(typ__in=Beleg.RECHNUNGSTYPEN, festgeschrieben__isnull=False, datum__gte=von, datum__lte=bis)
        .select_related("kunde", "projekt", "pdf", "xml")
        .order_by("datum", "nummer")
    )
    if not auch_exportierte:
        qs = qs.filter(datev_exportiert__isnull=True)
    return qs


def buchungen(belege, firma=None):
    """Liste von dicts (Spaltenname → Wert) – eine Buchung je Beleg und Steuersatz."""
    from .erechnung import steuergruppen
    from .services import mwst_satz

    firma = firma or Firma.aktuell()
    satz_standard = D("0") if firma.kleinunternehmer else mwst_satz()
    zeilen = []
    for beleg in belege:
        gruppen, _ = steuergruppen(beleg, mwst_prozent=satz_standard)
        if not gruppen:
            gruppen = [(satz_standard, beleg.netto, beleg.ust)]
        for satz, basis, steuer in gruppen:
            brutto = basis + steuer
            if brutto == 0:
                continue
            kunde = beleg.kunde
            text = f"{kunde.sortiername or kunde.anzeigename} {beleg.projekt.nummer}"
            if beleg.typ == Beleg.Typ.STORNO:
                text = f"Storno {text}"
            elif beleg.typ == Beleg.Typ.ABSCHLAGSRECHNUNG:
                text = f"Abschlag {text}"
            zeilen.append({
                "Umsatz (ohne Soll/Haben-Kz)": _betrag(brutto),
                "Soll/Haben-Kennzeichen": "S" if brutto > 0 else "H",
                "WKZ Umsatz": "EUR",
                "Konto": str(debitor(kunde, firma)),
                "Gegenkonto (ohne BU-Schlüssel)": erloeskonto(satz, firma),
                "BU-Schlüssel": "",
                "Belegdatum": beleg.datum.strftime("%d%m"),
                "Belegfeld 1": _belegfeld(beleg.nummer),
                "Belegfeld 2": "",
                "Buchungstext": text[:60],
                "Beleginfo - Art 1": "Kommission",
                "Beleginfo - Inhalt 1": f"{beleg.projekt.nummer} {beleg.projekt.titel}"[:210],
                "Leistungsdatum": (beleg.leistung_bis or beleg.leistung_von or beleg.datum).strftime("%d%m%Y"),
                "Fälligkeit": beleg.faellig_am.strftime("%d%m%Y") if beleg.faellig_am and brutto > 0 else "",
                "Steuersatz": "" if firma.kleinunternehmer else f"{satz:.2f}".replace(".", ","),
                "_beleg": beleg,
                "_brutto": brutto,
            })
    return zeilen


def kopfzeile(von, bis, firma, user=None, erzeugt=None):
    erzeugt = erzeugt or timezone.localtime()
    kuerzel = (getattr(user, "initialen", "") or "")[:2]
    sachkontenlaenge = max(4, len(firma.datev_erloeskonto_19 or "8400"))
    felder = [
        _text("EXTF"), "700", "21", _text("Buchungsstapel"), "13",
        erzeugt.strftime("%Y%m%d%H%M%S") + f"{erzeugt.microsecond // 1000:03d}",
        "", _text("RE"), _text(getattr(user, "anzeigename", "") if user else ""), _text(""),
        firma.datev_beraternummer or "", firma.datev_mandantennummer or "",
        f"{von.year}0101", str(sachkontenlaenge), von.strftime("%Y%m%d"), bis.strftime("%Y%m%d"),
        _text(f"Ausgangsrechnungen {von:%d.%m.%Y}–{bis:%d.%m.%Y}"[:30]), _text(kuerzel),
        # Buchungstyp 1 = Finanzbuchführung, Rechnungslegungszweck 0, Festschreibung 1: die Belege
        # sind bei uns festgeschrieben (GoBD) und sollen auch in DATEV festgeschrieben übernommen werden.
        "1", "0", "1", _text("EUR"), "", _text(""), "", "", _text(firma.datev_kontenrahmen.replace("SKR", "")),
        "", "", _text(""), _text(""),
    ]
    return ";".join(felder)


def csv_erzeugen(belege, von, bis, firma=None, user=None):
    firma = firma or Firma.aktuell()
    zeilen = [kopfzeile(von, bis, firma, user), ";".join(SPALTEN)]
    for b in buchungen(belege, firma):
        werte = []
        for spalte in SPALTEN:
            wert = b.get(spalte, "")
            werte.append(_text(wert) if spalte in TEXTSPALTEN else str(wert))
        zeilen.append(";".join(werte))
    return ("\r\n".join(zeilen) + "\r\n").encode("cp1252", errors="replace")


def hinweise(firma=None):
    """Was vor dem Export geprüft bzw. mit dem Steuerberater abgestimmt werden muss."""
    firma = firma or Firma.aktuell()
    tipps = []
    if not firma.datev_beraternummer or not firma.datev_mandantennummer:
        tipps.append("Berater- und Mandantennummer fehlen noch (vom Steuerberater erfragen).")
    if firma.kleinunternehmer:
        tipps.append("Kleinunternehmer: Erlöskonto ohne Umsatzsteuer mit dem Steuerberater festlegen.")
    return tipps


def export_erstellen(von, bis, user=None, auch_exportierte=False):
    firma = Firma.aktuell()
    belege = list(belege_fuer(von, bis, auch_exportierte))
    if not belege:
        raise ValueError("Im gewählten Zeitraum gibt es keine Rechnungen für den Export.")
    jetzt = timezone.now()
    csv = csv_erzeugen(belege, von, bis, firma, user)
    name = f"EXTF_Buchungsstapel_{von:%Y%m%d}-{bis:%Y%m%d}"

    puffer = io.BytesIO()
    with zipfile.ZipFile(puffer, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(f"{name}.csv", csv)
        for b in belege:
            for dok in (b.pdf, b.xml):
                if dok and dok.datei:
                    try:
                        with dok.datei.open("rb") as f:
                            zf.writestr(f"Belege/{dok.dateiname or b.nummer}", f.read())
                    except FileNotFoundError:
                        continue
        zf.writestr("LIESMICH.txt", (
            f"DATEV-Export {firma.name}\r\nZeitraum: {von:%d.%m.%Y} bis {bis:%d.%m.%Y}\r\n"
            f"Belege: {len(belege)}\r\nErstellt: {timezone.localtime(jetzt):%d.%m.%Y %H:%M}\r\n\r\n"
            "Import in DATEV: Rechnungswesen > Stapelverarbeitung > Importieren > ASCII-Daten (DATEV-Format).\r\n"
            "Kontenzuordnung bitte mit dem Steuerberater abstimmen.\r\n"
        ).encode("cp1252", errors="replace"))

    with transaction.atomic():
        export = DatevExport(
            von=von, bis=bis, erstellt=jetzt, erstellt_von=user if getattr(user, "is_authenticated", False) else None,
            anzahl=len(belege), summe_brutto=sum((b.brutto for b in belege), D("0")), hinweise=hinweise(firma),
        )
        export.csv.save(f"{name}.csv", ContentFile(csv), save=False)
        export.zip.save(f"{name}.zip", ContentFile(puffer.getvalue()), save=False)
        export.save()
        export.belege.set(belege)
        Beleg.objects.filter(pk__in=[b.pk for b in belege]).update(datev_exportiert=jetzt)
        from apps.core.audit import protokollieren

        protokollieren("datev_export", export, {"anzahl": len(belege), "von": str(von), "bis": str(bis)}, benutzer=export.erstellt_von)
    return export


def zeitraum_vormonat(heute=None):
    heute = heute or timezone.localdate()
    erster = heute.replace(day=1)
    ende = erster - timedelta(days=1)
    return ende.replace(day=1), ende
