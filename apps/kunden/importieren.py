"""Kundenimport aus Excel oder CSV (z. B. alte Kundenliste, Outlook-Kontakte).

Spalten werden über ihre Überschrift erkannt (deutsch und englisch, auch der Outlook-Export),
jede Zeile wird vor dem Anlegen gegen den Bestand und die schon importierten Zeilen auf
Dubletten geprüft.
"""
import csv
import io
import re
import unicodedata

from django.db import transaction

from . import dubletten
from .models import Kunde, normalisiere_telefon, normalisiere_text

MAX_ZEILEN = 5000

FELDER = [
    ("", "– nicht übernehmen –"),
    ("anrede", "Anrede"),
    ("titel", "Titel"),
    ("vorname", "Vorname"),
    ("nachname", "Nachname"),
    ("name", "Name (Vor- und Nachname)"),
    ("firma", "Firma"),
    ("zusatz", "Adresszusatz"),
    ("strasse", "Straße und Hausnummer"),
    ("hausnummer", "Hausnummer (getrennt)"),
    ("plz", "PLZ"),
    ("ort", "Ort"),
    ("plz_ort", "PLZ und Ort"),
    ("telefon", "Telefon"),
    ("mobil", "Mobil"),
    ("email", "E-Mail"),
    ("website", "Website"),
    ("ust_id", "USt-IdNr."),
    ("notizen", "Notiz"),
    ("quelle", "Wie gefunden"),
    ("alte_nummer", "Alte Kundennummer (in Notiz)"),
]
FELD_NAMEN = dict(FELDER)

# Überschrift (normalisiert) → Feld. Die erste passende Spalte gewinnt, deshalb stehen
# geschäftliche Outlook-Spalten vor den privaten.
ALIASE = {
    "anrede": ["anrede", "title", "salutation"],
    "titel": ["titel", "akademischer titel"],
    "vorname": ["vorname", "first name", "given name"],
    "nachname": ["nachname", "last name", "surname", "family name", "zuname"],
    "name": ["name", "kunde", "kundenname", "full name", "anzeigename", "display name"],
    "firma": ["firma", "company", "unternehmen", "firmenname", "organisation", "organization"],
    "zusatz": ["adresszusatz", "zusatz", "c o"],
    "strasse": ["strasse", "strasse und hausnummer", "adresse", "anschrift", "strasse geschaftlich", "business street", "strasse privat", "home street", "street"],
    "hausnummer": ["hausnummer", "hausnr", "haus nr", "hnr"],
    "plz": ["plz", "postleitzahl", "postleitzahl geschaftlich", "business postal code", "postleitzahl privat", "home postal code", "zip", "postal code"],
    "ort": ["ort", "stadt", "wohnort", "ort geschaftlich", "business city", "ort privat", "home city", "city"],
    "plz_ort": ["plz ort", "plz und ort"],
    "telefon": ["telefon", "tel", "telefonnummer", "telefon geschaftlich", "business phone", "telefon privat", "home phone", "phone", "festnetz"],
    "mobil": ["mobil", "handy", "mobiltelefon", "mobile phone", "mobilnummer", "mobile"],
    "email": ["e mail", "email", "e mail adresse", "e mail address", "mail", "e mail 1"],
    "website": ["website", "webseite", "homepage", "web page", "internet"],
    "ust_id": ["ust id", "ust idnr", "umsatzsteuer id", "vat id"],
    "notizen": ["notiz", "notizen", "bemerkung", "bemerkungen", "notes", "kommentar", "info"],
    "quelle": ["quelle", "wie gefunden", "herkunft"],
    "alte_nummer": ["kd nr", "kdnr", "kundennummer", "kunden nr", "kundennr", "kunden nummer", "customer id"],
}
FIRMEN_MERKMALE = re.compile(r"\b(gmbh|ag|kg|ohg|gbr|e\.?\s?k\.?|ug|mbh|e\.?\s?v\.?|praxis|hausverwaltung|immobilien|verwaltung)\b", re.I)


class ImportFehler(Exception):
    pass


def _kopf_norm(wert):
    wert = unicodedata.normalize("NFKD", str(wert or ""))
    wert = "".join(z for z in wert if not unicodedata.combining(z)).lower().replace("ß", "ss")
    return " ".join(re.sub(r"[^a-z0-9]", " ", wert).split())


def datei_lesen(datei):
    """Liefert (ueberschriften, zeilen) aus einer hochgeladenen CSV- oder Excel-Datei."""
    name = (getattr(datei, "name", "") or "").lower()
    inhalt = datei.read()
    if name.endswith((".xlsx", ".xlsm")):
        zeilen = _excel(inhalt)
    elif name.endswith((".csv", ".txt")):
        zeilen = _csv(inhalt)
    else:
        raise ImportFehler("Bitte eine Excel-Datei (.xlsx) oder CSV-Datei hochladen.")
    zeilen = [[("" if z is None else str(z)).strip() for z in zeile] for zeile in zeilen]
    zeilen = [z for z in zeilen if any(z)]
    if len(zeilen) < 2:
        raise ImportFehler("Die Datei enthält keine Datenzeilen.")
    if len(zeilen) - 1 > MAX_ZEILEN:
        raise ImportFehler(f"Bitte höchstens {MAX_ZEILEN} Kunden auf einmal importieren.")
    kopf, daten = zeilen[0], zeilen[1:]
    breite = len(kopf)
    daten = [(z + [""] * breite)[:breite] for z in daten]
    return kopf, daten


def _excel(inhalt):
    from openpyxl import load_workbook

    try:
        mappe = load_workbook(io.BytesIO(inhalt), read_only=True, data_only=True)
    except Exception as fehler:  # beschädigte Datei
        raise ImportFehler("Die Excel-Datei konnte nicht gelesen werden.") from fehler
    blatt = mappe.worksheets[0]
    zeilen = []
    for zeile in blatt.iter_rows(values_only=True):
        zeilen.append([_zelle(z) for z in zeile])
        if len(zeilen) > MAX_ZEILEN + 1:
            break
    return zeilen


def _zelle(wert):
    if isinstance(wert, float) and wert.is_integer():
        return str(int(wert))  # PLZ und Telefonnummern ohne ",0"
    return wert


def _csv(inhalt):
    for kodierung in ("utf-8-sig", "cp1252"):
        try:
            text = inhalt.decode(kodierung)
            break
        except UnicodeDecodeError:
            continue
    probe = text[:5000]
    try:
        dialekt = csv.Sniffer().sniff(probe, delimiters=";,\t")
    except csv.Error:
        dialekt = csv.excel
        dialekt.delimiter = ";" if probe.count(";") >= probe.count(",") else ","
    return list(csv.reader(io.StringIO(text), dialekt))


def zuordnung_vorschlagen(kopf):
    """Index → Feld anhand der Überschriften; jedes Feld höchstens einmal."""
    vergeben, zuordnung = set(), {}
    normiert = [_kopf_norm(k) for k in kopf]
    for feld, aliase in ALIASE.items():
        for alias in aliase:
            for i, k in enumerate(normiert):
                if i not in zuordnung and k == alias and feld not in vergeben:
                    zuordnung[i] = feld
                    vergeben.add(feld)
    return zuordnung


def zeile_zu_kunde(zeile, zuordnung):
    """Rohzeile → Felder für Kunde."""
    werte = {}
    for i, feld in zuordnung.items():
        if feld and i < len(zeile) and zeile[i] and not werte.get(feld):
            werte[feld] = zeile[i]
    if werte.get("hausnummer"):
        nummer = werte.pop("hausnummer")
        werte["strasse"] = f"{werte.get('strasse', '')} {nummer}".strip()
    if werte.get("plz_ort"):
        treffer = re.match(r"^\s*(\d{4,5})\s+(.+)$", werte.pop("plz_ort"))
        if treffer:
            werte.setdefault("plz", treffer.group(1))
            werte.setdefault("ort", treffer.group(2))
    if werte.get("name"):
        name = werte.pop("name")
        if FIRMEN_MERKMALE.search(name) and not werte.get("firma"):
            werte["firma"] = name
        elif not werte.get("nachname"):
            if "," in name:
                nach, _, vor = name.partition(",")
            else:
                vor, _, nach = name.rpartition(" ")
            werte["nachname"] = nach.strip()
            werte.setdefault("vorname", vor.strip())
    if werte.get("alte_nummer"):
        nummer = werte.pop("alte_nummer")
        werte["notizen"] = f"Alte Kundennummer: {nummer}" + (f"\n{werte['notizen']}" if werte.get("notizen") else "")
    anrede = werte.get("anrede", "").strip().rstrip(".").lower()
    werte["anrede"] = {"herr": "Herr", "hr": "Herr", "mr": "Herr", "frau": "Frau", "fr": "Frau", "mrs": "Frau", "ms": "Frau", "familie": "Familie", "fam": "Familie", "firma": "Firma"}.get(anrede, "")
    if werte.get("email") and "@" not in werte["email"]:
        werte.pop("email")
    if werte.get("plz"):
        werte["plz"] = re.sub(r"\D", "", werte["plz"])[:5].zfill(5) if re.sub(r"\D", "", werte["plz"]) else ""
    if werte.get("firma"):
        werte["typ"] = Kunde.Typ.GEWERBE
        if not werte.get("anrede") and not werte.get("nachname"):
            werte["anrede"] = "Firma"
    gekuerzt = {}
    for feld, wert in werte.items():
        if feld == "typ":
            gekuerzt[feld] = wert
            continue
        laenge = Kunde._meta.get_field(feld).max_length
        gekuerzt[feld] = wert[:laenge] if laenge else wert
    return gekuerzt


def _schluessel(w):
    tel = normalisiere_telefon(w.get("telefon") or w.get("mobil") or "")
    return {
        k for k in [
            ("mail", (w.get("email") or "").lower()) if w.get("email") else None,
            ("tel", tel) if len(tel) >= 7 else None,
            ("name_adr", normalisiere_text(f"{w.get('firma', '')} {w.get('vorname', '')} {w.get('nachname', '')}"), normalisiere_text(f"{w.get('strasse', '')} {w.get('plz', '')}")) if w.get("strasse") else None,
        ] if k
    }


def pruefen(kopf, daten, zuordnung):
    """Vorschau: je Zeile Felder, Status (neu, dublette, doppelt, leer) und ggf. Treffer."""
    ergebnis, gesehen = [], set()
    for nr, zeile in enumerate(daten, start=2):
        w = zeile_zu_kunde(zeile, zuordnung)
        eintrag = {"nr": nr, "werte": w, "status": "neu", "treffer": None}
        if not (w.get("nachname") or w.get("firma")):
            eintrag["status"] = "leer"
        else:
            schluessel = _schluessel(w)
            if schluessel & gesehen:
                eintrag["status"] = "doppelt"
            else:
                treffer = dubletten.finden(w.get("vorname", ""), w.get("nachname", ""), w.get("firma", ""), w.get("email", ""), w.get("telefon") or w.get("mobil", ""), w.get("strasse", ""), w.get("plz", ""), limit=1)
                if treffer and treffer[0]["punkte"] >= dubletten.SICHER:
                    eintrag["status"] = "dublette"
                    eintrag["treffer"] = treffer[0]
            gesehen |= schluessel
        ergebnis.append(eintrag)
    return ergebnis


@transaction.atomic
def ausfuehren(kopf, daten, zuordnung, herkunft, benutzer, dubletten_anlegen=False):
    """Legt die neuen Kunden an. Liefert Zähler je Status."""
    zaehler = {"angelegt": 0, "dublette": 0, "doppelt": 0, "leer": 0}
    for eintrag in pruefen(kopf, daten, zuordnung):
        status = eintrag["status"]
        if status == "leer" or status == "doppelt" or (status == "dublette" and not dubletten_anlegen):
            zaehler[status] += 1
            continue
        Kunde.objects.create(importiert_aus=herkunft[:100], angelegt_von=benutzer, **eintrag["werte"])
        zaehler["angelegt"] += 1
    return zaehler
