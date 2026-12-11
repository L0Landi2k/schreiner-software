#!/usr/bin/env python3
"""Erzeugt den Testkorpus für den automatisierten Posteingang (Abnahmeprüfung).

Aufruf:  python3 app/tests/daten/post/erzeugen.py

Schreibt:
  korpus/NNN-kurzname.eml   100 Mails an info@schreinerei-muster.example (Nov./Dez. 2026)
  erwartet.json             Stammdaten und erwartete Ergebnisse je Mail (Format siehe docs/POSTEINGANG.md)

Alles ist deterministisch (feste Daten, feste Message-IDs/Boundaries, Zufall nur mit festem Seed,
PDFs mit reportlab invariant=1, ZIPs mit festen Zeitstempeln). Ein erneuter Lauf liefert bytegleiche Dateien,
solange dieselben Bibliotheksversionen und die Schrift DejaVuSans vorhanden sind (nur für Bild-Scans/Fotos).

Alle Personen, Firmen, Adressen, IBANs und Domains sind erfunden (Domains enden auf .example). Echte Namen
stehen nur für die vier Lieferanten aus app/js/standard.js (Klöpfer Holz, Roggemann, Seefelder, Würth), ebenfalls
mit erfundenen Adressen, Domains und Bankverbindungen.

Am Ende prüft das Skript den Korpus selbst (Einlesen mit email, Anhangzahl, PDF-Text mit pypdf, Beträge/Nummern
in den Dokumenten, JSON gegen Dateiliste). Mit --nur-pruefen wird nichts geschrieben, nur geprüft.
"""
import base64
import binascii
import hashlib
import io
import json
import os
import random
import struct
import sys
import zipfile
import zlib
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal as D
from urllib.parse import quote

from PIL import Image, ImageDraw, ImageFilter, ImageFont
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfgen import canvas

HIER = os.path.dirname(os.path.abspath(__file__))
KORPUS = os.path.join(HIER, "korpus")
ERWARTET = os.path.join(HIER, "erwartet.json")
HEUTE = "2026-12-10"
CET = timezone(timedelta(hours=1))
CRLF = b"\r\n"

# ---------------------------------------------------------------------------------------------------------------
# Stammdaten
# ---------------------------------------------------------------------------------------------------------------


def iban(blz, konto):
    """Deutsche IBAN mit gültiger Prüfziffer (Konten erfunden)."""
    bban = blz + konto.zfill(10)
    pruef = 98 - int(bban + "131400") % 97
    return f"DE{pruef:02d}{bban}"


def iban_lesbar(i):
    return " ".join(i[k:k + 4] for k in range(0, len(i), 4))


WIR = {
    "name": "Schreinerei Muster GmbH",
    "strasse": "Werkstattweg 7",
    "plz": "85540",
    "ort": "Haar",
    "email": "info@schreinerei-muster.example",
    "domain": "schreinerei-muster.example",
    "iban": iban("70169999", "4471882"),
    "ustid": "DE999000123",
}
AN = ("Schreinerei Muster GmbH", WIR["email"])


def lieferant(id, name, email, emails, blz, konto, kreditor, konto_aufwand, zahlart, monatlich, sortiment,
              strasse, plz, ort, tel, ustid, bic, bank):
    return {
        "id": id, "name": name, "email": email, "emails": emails, "iban": iban(blz, konto), "kreditor": kreditor,
        "aufwandskonto": konto_aufwand, "zahlart": zahlart, "rechnungMonatlich": monatlich, "sortiment": sortiment,
        # nur für die Dokumente, nicht in erwartet.json
        "_strasse": strasse, "_plz": plz, "_ort": ort, "_tel": tel, "_ustid": ustid, "_bic": bic, "_bank": bank,
    }


LIEF = {l["id"]: l for l in [
    lieferant("kloepfer", "Klöpfer Holz", "rechnung@kloepfer-holz.example",
              ["kloepfer-holz.example"], "70020270", "1503388471", "70001", "3400", "ueberweisung", False,
              "Platten, Massivholz, Kanten", "Am Holzplatz 3", "85609", "Aschheim", "089 9900 410",
              "DE811000101", "HYVEDEMMXXX", "Musterbank Süd"),
    lieferant("roggemann", "Roggemann", "rechnung@roggemann.example",
              ["roggemann.example"], "28050100", "0071122334", "70002", "3400", "ueberweisung", False,
              "Türen, Platten, Massivholz", "Industriering 40", "26871", "Papenburg-Ost", "04961 5550 0",
              "DE811000202", "SLZODE22XXX", "Sparkasse Nordland"),
    lieferant("seefelder", "Seefelder", "buchhaltung@seefelder.example",
              ["seefelder.example"], "70051805", "0012004455", "70003", "3400", "ueberweisung", False,
              "Beschläge, Blum", "Beschlägeweg 2", "82229", "Seefeld-Hechendorf", "08152 5550 0",
              "DE811000303", "BYLADEM1STA", "Kreissparkasse Seenland"),
    lieferant("wuerth", "Würth", "rechnungen@wuerth.example",
              ["wuerth.example", "eshop.wuerth.example"], "62030050", "0005588123", "70004", "3400",
              "ueberweisung", False, "Kleinmaterial, Befestigung", "Schraubenallee 1", "74650", "Künzelsau-Nord",
              "07940 5550 0", "DE811000404", "SOLADES1KUN", "Sparkasse Hohenlohe-Muster"),
    lieferant("schaerfdienst", "Schärfdienst Huber", "buero@schaerfdienst-huber.example",
              ["schaerfdienst-huber.example"], "70163370", "0000881043", "70005", "4805", "ueberweisung", True,
              "Werkzeugschärfen, Sägeblätter, Fräser", "Industriestraße 14", "85622", "Feldkirchen-West",
              "089 9031 4471", "DE811000505", "GENODEF1FKS", "Raiffeisenbank Musterland"),
    lieferant("lackwerk", "Lackwerk Bergmann GmbH", "rechnung@lackwerk-bergmann.example",
              ["lackwerk-bergmann.example"], "72050000", "0044105522", "70006", "3400", "ueberweisung", True,
              "Lacke, Öle, Beizen", "Farbenstraße 9", "86167", "Augsburg-Lechhausen", "0821 5550 77",
              "DE811000606", "BYLADEM1AUG", "Stadtsparkasse Musterburg"),
    lieferant("kreuzer", "Kreuzer Entsorgung GmbH", "abrechnung@kreuzer-entsorgung.example",
              ["kreuzer-entsorgung.example"], "70250150", "0430066190", "70007", "4969", "ueberweisung", False,
              "Container, Altholz, Späne", "Recyclinghof 1", "85551", "Kirchheim-Heimstetten", "089 5550 3311",
              "DE811000707", "BYLADEM1KMS", "Kreissparkasse Musterkreis"),
    lieferant("lindner", "Spedition Lindner GmbH", "dispo@lindner-logistik.example",
              ["lindner-logistik.example", "buchhaltung@lindner-logistik.example"], "70090500", "0002417750",
              "70008", "3800", "ueberweisung", False, "Transporte, Baustellenlieferung", "Logistikpark 5",
              "85599", "Parsdorf-Süd", "089 5550 8800", "DE811000808", "GENODEF1S04", "Volksbank Musterland"),
    lieferant("telenetz", "TeleNetz AG", "rechnung@telenetz.example",
              ["telenetz.example"], "30070010", "0211554400", "70009", "4920", "lastschrift", False,
              "Telefon, Internet, Mobilfunk", "Postfach 10 20 30", "40001", "Düsseldorf-Muster", "0800 5550 100",
              "DE811000909", "DEUTDEDDXXX", "Musterbank AG"),
    lieferant("energie", "Energie Isartal GmbH", "kundenservice@energie-isartal.example",
              ["energie-isartal.example"], "70050000", "0003311900", "70010", "4240", "lastschrift", False,
              "Strom", "Kraftwerkstraße 1", "82049", "Pullach-Isartal", "089 5550 4000", "DE811001010",
              "BYLADEMMXXX", "Landesbank Muster"),
    lieferant("wagner", "Steuerkanzlei Wagner & Partner mbB", "kanzlei@stb-wagner.example",
              ["stb-wagner.example"], "70150000", "1000442211", "70011", "4955", "ueberweisung", False,
              "Steuerberatung, Lohnbuchhaltung", "Kanzleiplatz 4", "85540", "Haar", "089 5550 2020",
              "DE811001111", "SSKMDEMMXXX", "Stadtsparkasse Haar-Muster"),
    lieferant("versicherung", "Allgemeine Handwerker-Versicherung AG", "service@ahv-versicherung.example",
              ["ahv-versicherung.example"], "70020270", "6600112200", "70012", "4360", "lastschrift", False,
              "Betriebshaftpflicht, Inhalt, Kfz", "Versicherungsallee 1", "80333", "München-Muster",
              "089 5550 6000", "DE811001212", "HYVEDEMMXXX", "Musterbank Süd"),
    lieferant("leasing", "Maschinenleasing Süd GmbH", "vertrag@ml-sued.example",
              ["ml-sued.example"], "60050101", "7405500815", "70013", "4810", "lastschrift", False,
              "Maschinenleasing (Formatkreissäge, CNC)", "Leasingstraße 8", "70173", "Stuttgart-Muster",
              "0711 5550 815", "DE811001313", "SOLADEST600", "Landesbank Musterland"),
    lieferant("fenzl", "Glaserei Fenzl", "info@glaserei-fenzl.example",
              ["glaserei-fenzl.example"], "70169464", "0000330771", "70014", "3100", "ueberweisung", False,
              "Glas, Spiegel, Ganzglas (Subunternehmer)", "Glaserweg 11", "85540", "Haar", "089 5550 7714",
              "DE811001414", "GENODEF1M07", "Raiffeisenbank Haar-Muster"),
    lieferant("gruber", "Metzgerei und Partyservice Gruber", "partyservice@metzgerei-gruber.example",
              ["metzgerei-gruber.example"], "70169464", "0000552310", "70015", "4650", "ueberweisung", False,
              "Bewirtung, Partyservice", "Marktplatz 2", "85540", "Haar", "089 5550 1188", "DE811001515",
              "GENODEF1M07", "Raiffeisenbank Haar-Muster"),
    lieferant("pichler", "Hausmeisterservice Pichler", "pichler.service@mail.example",
              ["pichler.service@mail.example"], "70150000", "0028871100", "70016", "4250", "ueberweisung", False,
              "Winterdienst, Außenanlagen", "Am Anger 3", "85540", "Haar", "0171 5550 331", "DE811001616",
              "SSKMDEMMXXX", "Stadtsparkasse Haar-Muster"),
]}

KUNDEN = [
    {"id": "k1", "nr": "10001", "name": "Thomas Meier", "firma": "", "email": "thomas.meier@mail.example",
     "strasse": "Birkenweg 12", "plz": "85540", "ort": "Haar", "telefon": "089 5550 1201"},
    {"id": "k2", "nr": "10002", "name": "Sabine Meyer", "firma": "", "email": "s.meyer@post.example",
     "strasse": "Lerchenstraße 4", "plz": "85591", "ort": "Vaterstetten", "telefon": "08106 5550 44"},
    {"id": "k3", "nr": "10003", "name": "Klaus Maier", "firma": "", "email": "klaus.maier@web.example",
     "strasse": "Leibstraße 30", "plz": "85540", "ort": "Haar", "telefon": "089 5550 3003"},
    {"id": "k4", "nr": "10004", "name": "Dr. Petra Lehner", "firma": "Zahnarztpraxis Dr. Lehner",
     "email": "praxis@zahnarzt-lehner.example", "strasse": "Bahnhofstraße 21", "plz": "85540", "ort": "Haar",
     "telefon": "089 5550 2121"},
    {"id": "k5", "nr": "10005", "name": "Johanna Stein", "firma": "Hofmann + Stein Architekten PartG mbB",
     "email": "buero@hofmann-stein.example", "strasse": "Isartorplatz 8", "plz": "80331", "ort": "München",
     "telefon": "089 5550 8080"},
    {"id": "k6", "nr": "10006", "name": "Wolfgang Brandl", "firma": "Hausverwaltung Brandl GmbH",
     "email": "verwaltung@hv-brandl.example", "strasse": "Rathausplatz 2", "plz": "85521", "ort": "Ottobrunn",
     "telefon": "089 5550 6262"},
    {"id": "k7", "nr": "10007", "name": "Julia Berger", "firma": "", "email": "julia.berger@mail.example",
     "strasse": "Rosenheimer Landstraße 77", "plz": "85521", "ort": "Ottobrunn", "telefon": "0176 5550 7007"},
    {"id": "k8", "nr": "10008", "name": "Lena Rosenthal", "firma": "Café Rosenthal",
     "email": "info@cafe-rosenthal.example", "strasse": "Kirchplatz 1", "plz": "85540", "ort": "Haar",
     "telefon": "089 5550 8181"},
    {"id": "k9", "nr": "10009", "name": "Stefan Wimmer", "firma": "", "email": "stefan.wimmer@web.example",
     "strasse": "Gartenstraße 9", "plz": "85630", "ort": "Grasbrunn", "telefon": "0151 5550 9090"},
    {"id": "k10", "nr": "10010", "name": "Dr. Florian Seidl", "firma": "Seidl Rechtsanwälte",
     "email": "kanzlei@seidl-recht.example", "strasse": "Marktstraße 5", "plz": "85540", "ort": "Haar",
     "telefon": "089 5550 1010"},
    {"id": "k11", "nr": "10011", "name": "Andrea Kraus", "firma": "", "email": "andrea.kraus@post.example",
     "strasse": "Waldweg 3", "plz": "85540", "ort": "Haar", "telefon": "0160 5550 1111"},
    {"id": "k12", "nr": "10012", "name": "Martin Obermüller", "firma": "Isarbau GmbH",
     "email": "projekte@isarbau.example", "strasse": "Am Isarkanal 40", "plz": "81379", "ort": "München",
     "telefon": "089 5550 1212"},
]
KD = {k["id"]: k for k in KUNDEN}

PROJEKTE = [
    {"id": "p1", "nr": "2026-031", "titel": "Einbauschrank Dachgeschoss", "kundeId": "k1", "status": "Abgeschlossen"},
    {"id": "p2", "nr": "2026-034", "titel": "Küche Landhausstil", "kundeId": "k2", "status": "Fertigung"},
    {"id": "p3", "nr": "2026-038", "titel": "Empfangstheke Praxis", "kundeId": "k4", "status": "Fertigung"},
    {"id": "p4", "nr": "2026-040", "titel": "Innentüren Mehrfamilienhaus Waldstraße 18", "kundeId": "k6",
     "status": "Montage"},
    {"id": "p5", "nr": "2026-027", "titel": "Sideboard Eiche Wohnzimmer", "kundeId": "k3", "status": "Abgeschlossen"},
    {"id": "p6", "nr": "2026-045", "titel": "Thekenverkleidung Café", "kundeId": "k8", "status": "Angebot"},
    {"id": "p7", "nr": "2026-047", "titel": "Garderobe Flur", "kundeId": "k7", "status": "Angebot"},
    {"id": "p8", "nr": "2026-022", "titel": "Büroeinrichtung Kanzlei", "kundeId": "k10", "status": "Abgeschlossen"},
    {"id": "p9", "nr": "2026-049", "titel": "Badmöbel", "kundeId": "k11", "status": "Anfrage"},
    {"id": "p10", "nr": "2026-036", "titel": "Innenausbau Musterhaus Am Anger", "kundeId": "k12",
     "status": "Montage"},
    {"id": "p11", "nr": "2026-041", "titel": "Fensterbänke und Garderoben Wohnanlage Isarauen", "kundeId": "k5",
     "status": "Auftrag"},
]

# ---------------------------------------------------------------------------------------------------------------
# Geld
# ---------------------------------------------------------------------------------------------------------------

C = D("0.01")


def g(x):
    return D(str(x)).quantize(C, ROUND_HALF_UP)


def de(d, euro=False):
    d = g(d)
    s = f"{abs(d):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    s = ("-" if d < 0 else "") + s
    return s + (" €" if euro else "")


def menge_de(m):
    m = D(str(m))
    if m == m.to_integral():
        return str(int(m))
    return f"{m}".replace(".", ",")


def rechne(pos):
    """Positionen (text, menge, einheit, ep, satz) → Summen je Satz; Zeilen auf Cent gerundet."""
    netto_je = {}
    for p in pos:
        if p[0] == "#":
            continue
        _, menge, _, ep, satz = p
        netto_je[satz] = netto_je.get(satz, D(0)) + g(D(str(menge)) * D(str(ep)))
    steuer = []
    for satz in sorted(netto_je):
        n = netto_je[satz]
        steuer.append((satz, n, g(n * D(satz) / 100)))
    netto = sum((s[1] for s in steuer), D(0))
    ust = sum((s[2] for s in steuer), D(0))
    return {"netto": netto, "ust": ust, "brutto": netto + ust, "steuer": steuer}


def P(text, menge, einheit, ep, satz=19):
    return (text, menge, einheit, ep, satz)


def tag(s):
    """'03.12.2026' → '2026-12-03'"""
    t, m, j = s.split(".")
    return f"{j}-{m}-{t}"


# ---------------------------------------------------------------------------------------------------------------
# PDF
# ---------------------------------------------------------------------------------------------------------------


def lief_kopf(l):
    return {
        "name": l["name"], "strasse": l["_strasse"], "ort": f'{l["_plz"]} {l["_ort"]}', "tel": l["_tel"],
        "mail": l["email"], "iban": l["iban"], "bic": l["_bic"], "bank": l["_bank"], "ustid": l["_ustid"],
    }


def rg(lid, nummer, datum, pos, info=(), titel="Rechnung", layout=0, texte=(), **kw):
    """Beschreibung einer Rechnung (für PDF, Bild und Erwartung)."""
    bekannt = isinstance(lid, str)
    l = LIEF[lid] if bekannt else lid
    kopf = lief_kopf(l)
    if kw.get("iban"):
        kopf["iban"] = kw["iban"]
        kopf["bank"] = kw.get("bank", kopf["bank"])
        kopf["bic"] = kw.get("bic", kopf["bic"])
    r = {"kopf": kopf, "lid": l["id"] if bekannt else "", "nummer": nummer, "datum": datum, "pos": pos,
         "info": list(info), "titel": titel, "layout": layout, "texte": list(texte), "summe": rechne(pos)}
    r.update(kw)
    return r


def schrift(layout):
    return ("Courier", "Courier-Bold") if layout == 2 else ("Helvetica", "Helvetica-Bold")


def info_zeilen(r):
    z = []
    if r["nummer"]:
        z.append(({0: "Rechnungsnummer", 1: "Rechnung Nr.", 2: "RECHNUNGS-NR."}[r["layout"]] if
                  r.get("nr_label") is None else r["nr_label"], r["nummer"]))
    z.append(({0: "Rechnungsdatum", 1: "Datum", 2: "DATUM"}[r["layout"]] if r.get("datum_label") is None
              else r["datum_label"], r["datum"]))
    z.extend(r["info"])
    return z


def summen_zeilen(r):
    s = r["summe"]
    lay = r["layout"]
    z = []
    gut = r["titel"].lower().startswith("gutschrift")
    if len(s["steuer"]) == 1:
        satz, n, u = s["steuer"][0]
        z.append(({0: "Summe netto", 1: "Nettobetrag", 2: "NETTO"}[lay], de(n, lay != 2)))
        z.append(({0: f"zzgl. {satz} % MwSt.", 1: f"Umsatzsteuer {satz} %", 2: f"MWST {satz},00%"}[lay],
                  de(u, lay != 2)))
    else:
        z.append(("Summe netto", de(s["netto"], True)))
        for satz, n, u in s["steuer"]:
            z.append((f"zzgl. {satz} % USt auf {de(n)} €", de(u, True)))
    brutto = r.get("brutto_druck", s["brutto"])
    if gut:
        z.append(("Gutschriftsbetrag", de(brutto, True)))
    else:
        z.append(({0: "Gesamtbetrag", 1: "Rechnungsbetrag EUR", 2: "ENDBETRAG EUR"}[lay],
                  de(brutto, lay != 2)))
    return z


def zeichne_rechnung(c, r):
    W, H = A4
    f, fb = schrift(r["layout"])
    k = r["kopf"]
    lay = r["layout"]
    # Kopf
    if lay == 1:
        c.setFont(fb, 15)
        c.drawRightString(W - 20 * mm, H - 22 * mm, k["name"])
        c.setFont(f, 8.5)
        for i, t in enumerate([k["strasse"], k["ort"], "Tel. " + k["tel"], k["mail"]]):
            c.drawRightString(W - 20 * mm, H - 28 * mm - i * 4 * mm, t)
    else:
        c.setFont(fb, 16 if lay == 0 else 12)
        c.drawString(20 * mm, H - 22 * mm, k["name"])
        c.setFont(f, 8.5)
        c.drawString(20 * mm, H - 28 * mm, f'{k["strasse"]} · {k["ort"]} · Tel. {k["tel"]} · {k["mail"]}'
                     if lay == 0 else f'{k["strasse"]}, {k["ort"]}, TEL {k["tel"]}')
    # Absenderzeile + Empfänger
    c.setFont(f, 7)
    c.drawString(20 * mm, H - 48 * mm, f'{k["name"]} · {k["strasse"]} · {k["ort"]}')
    c.setFont(f, 10)
    an = r.get("an") or [WIR["name"], r.get("an_zusatz", "Buchhaltung"), WIR["strasse"],
                         f'{WIR["plz"]} {WIR["ort"]}']
    for i, t in enumerate(an):
        c.drawString(20 * mm, H - 54 * mm - i * 5 * mm, t)
    # Infoblock
    c.setFont(f, 9)
    y = H - 54 * mm
    for lab, wert in info_zeilen(r):
        c.drawString(118 * mm, y, lab + ":")
        c.drawRightString(W - 20 * mm, y, wert)
        y -= 4.6 * mm
    # Titel
    y = min(y, H - 82 * mm) - 10 * mm
    c.setFont(fb, 14)
    c.drawString(20 * mm, y, r["titel"])
    y -= 8 * mm
    if r.get("einleitung"):
        c.setFont(f, 9.5)
        for t in simpleSplit(r["einleitung"], f, 9.5, W - 40 * mm):
            c.drawString(20 * mm, y, t)
            y -= 4.6 * mm
        y -= 2 * mm
    # Tabelle
    c.setFont(fb, 8.5)
    c.drawString(20 * mm, y, "Pos.")
    c.drawString(30 * mm, y, "Bezeichnung")
    c.drawRightString(132 * mm, y, "Menge")
    c.drawString(134 * mm, y, "Einh.")
    c.drawRightString(170 * mm, y, "Einzelpreis")
    c.drawRightString(W - 20 * mm, y, "Gesamt")
    y -= 2 * mm
    c.line(20 * mm, y, W - 20 * mm, y)
    y -= 4.5 * mm
    nr = 0
    for p in r["pos"]:
        if y < 70 * mm:
            c.showPage()
            y = H - 30 * mm
        if p[0] == "#":
            c.setFont(fb, 8.5)
            c.drawString(30 * mm, y, p[1])
            y -= 4.8 * mm
            continue
        nr += 1
        text, menge, einh, ep, satz = p
        c.setFont(f, 8.5)
        zeilen = simpleSplit(text, f, 8.5, 94 * mm)
        c.drawString(20 * mm, y, str(nr))
        c.drawRightString(132 * mm, y, menge_de(menge))
        c.drawString(134 * mm, y, einh)
        c.drawRightString(170 * mm, y, de(ep))
        c.drawRightString(W - 20 * mm, y, de(g(D(str(menge)) * D(str(ep)))))
        for t in zeilen:
            c.drawString(30 * mm, y, t)
            y -= 4.2 * mm
        if len(r["summe"]["steuer"]) > 1:
            c.setFont(f, 7)
            c.drawString(30 * mm, y + 0.8 * mm, f"USt {satz} %")
            y -= 2.6 * mm
        y -= 0.8 * mm
    y -= 1 * mm
    c.line(110 * mm, y, W - 20 * mm, y)
    y -= 5 * mm
    zs = summen_zeilen(r)
    for i, (lab, wert) in enumerate(zs):
        c.setFont(fb if i == len(zs) - 1 else f, 9.5)
        c.drawString(110 * mm, y, lab)
        c.drawRightString(W - 20 * mm, y, wert)
        y -= 5 * mm
    y -= 4 * mm
    c.setFont(f, 9)
    for t in r["texte"]:
        for z in simpleSplit(t, f, 9, W - 40 * mm):
            c.drawString(20 * mm, y, z)
            y -= 4.4 * mm
    # Fuß
    c.setFont(f, 7)
    c.line(20 * mm, 22 * mm, W - 20 * mm, 22 * mm)
    c.drawString(20 * mm, 18 * mm, f'{k["name"]} · {k["strasse"]} · {k["ort"]} · USt-IdNr. {k["ustid"]}')
    c.drawString(20 * mm, 14.5 * mm, f'Bankverbindung: {k["bank"]} · IBAN {iban_lesbar(k["iban"])} · '
                                     f'BIC {k["bic"]}')
    if r.get("fusszeile"):
        c.drawString(20 * mm, 11 * mm, r["fusszeile"])


def pdf_rechnungen(*rs, titel_meta="Rechnung"):
    b = io.BytesIO()
    c = canvas.Canvas(b, pagesize=A4, invariant=1)
    c.setTitle(titel_meta)
    c.setAuthor(rs[0]["kopf"]["name"])
    for i, r in enumerate(rs):
        if i:
            c.showPage()
        zeichne_rechnung(c, r)
    c.save()
    return b.getvalue()


def pdf_text(kopf_name, kopf_zeilen, titel, zeilen, schriftart="Helvetica", unterschrift=None, extra=None):
    """Einfaches Textdokument: Zeilen; '## ' = fett, '' = Abstand, ('tab', [..]) = Tabellenzeile."""
    W, H = A4
    f = schriftart
    fb = "Courier-Bold" if f == "Courier" else "Helvetica-Bold"
    b = io.BytesIO()
    c = canvas.Canvas(b, pagesize=A4, invariant=1)
    c.setTitle(titel)
    c.setAuthor(kopf_name)

    def kopf():
        c.setFont(fb, 14)
        c.drawString(20 * mm, H - 22 * mm, kopf_name)
        c.setFont(f, 8.5)
        for i, t in enumerate(kopf_zeilen):
            c.drawString(20 * mm, H - 28 * mm - i * 4 * mm, t)

    kopf()
    y = H - 30 * mm - len(kopf_zeilen) * 4 * mm - 10 * mm
    c.setFont(fb, 13)
    c.drawString(20 * mm, y, titel)
    y -= 9 * mm
    for z in zeilen:
        if y < 25 * mm:
            c.showPage()
            y = H - 25 * mm
        if isinstance(z, tuple) and z[0] == "tab":
            c.setFont(f, 8.5)
            xs = z[2] if len(z) > 2 else [20, 45, 130, 150, 190]
            for i, t in enumerate(z[1]):
                if i >= 2:
                    c.drawRightString(xs[i] * mm if i < len(xs) else 190 * mm, y, t)
                else:
                    c.drawString(xs[i] * mm, y, t)
            y -= 4.6 * mm
            continue
        if z == "":
            y -= 3 * mm
            continue
        if z.startswith("## "):
            c.setFont(fb, 10)
            z = z[3:]
        else:
            c.setFont(f, 9.5)
        for t in simpleSplit(z, f, 9.5, W - 40 * mm):
            c.drawString(20 * mm, y, t)
            y -= 4.8 * mm
    if unterschrift:
        y -= 8 * mm
        c.setFont(f, 9)
        c.drawString(20 * mm, y, unterschrift)
        p = c.beginPath()
        p.moveTo(25 * mm, y + 6 * mm)
        p.curveTo(35 * mm, y + 16 * mm, 40 * mm, y - 2 * mm, 52 * mm, y + 9 * mm)
        p.curveTo(58 * mm, y + 14 * mm, 62 * mm, y + 3 * mm, 75 * mm, y + 8 * mm)
        c.setLineWidth(1.2)
        c.drawPath(p)
    if extra:
        extra(c)
    c.save()
    return b.getvalue()


def zugferd(pdf, xml):
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import NameObject
    w = PdfWriter(clone_from=PdfReader(io.BytesIO(pdf)))
    w.add_attachment("factur-x.xml", xml)
    try:  # AFRelationship wie bei ZUGFeRD üblich (best effort)
        names = w._root_object["/Names"]["/EmbeddedFiles"]["/Names"]
        spec = names[1].get_object()
        spec[NameObject("/AFRelationship")] = NameObject("/Alternative")
    except Exception:
        pass
    w.add_metadata({"/Producer": "Testkorpus Posteingang", "/Title": "Rechnung (ZUGFeRD)"})
    o = io.BytesIO()
    w.write(o)
    return o.getvalue()


# ---------------------------------------------------------------------------------------------------------------
# Bilder
# ---------------------------------------------------------------------------------------------------------------

FONT_PFAD = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_FETT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def schrift_pil(groesse, fett=False):
    try:
        return ImageFont.truetype(FONT_FETT if fett else FONT_PFAD, groesse)
    except OSError:
        return ImageFont.load_default()


def rechnung_textzeilen(r):
    k = r["kopf"]
    z = [("F", k["name"]), ("", f'{k["strasse"]} · {k["ort"]} · Tel. {k["tel"]}'), ("", ""),
         ("", WIR["name"]), ("", WIR["strasse"]), ("", f'{WIR["plz"]} {WIR["ort"]}'), ("", "")]
    for lab, wert in info_zeilen(r):
        z.append(("", f"{lab}: {wert}"))
    z += [("", ""), ("F", r["titel"]), ("", "")]
    nr = 0
    for p in r["pos"]:
        if p[0] == "#":
            z.append(("F", p[1]))
            continue
        nr += 1
        text, menge, einh, ep, satz = p
        z.append(("", f"{nr}  {text}"))
        z.append(("", f"      {menge_de(menge)} {einh} × {de(ep)} = {de(g(D(str(menge)) * D(str(ep))))} €"))
    z.append(("", ""))
    for lab, wert in summen_zeilen(r):
        z.append(("F" if lab.startswith(("Gesamt", "Rechnungsbetrag", "ENDBETRAG")) else "", f"{lab}:  {wert}"))
    z.append(("", ""))
    for t in r["texte"]:
        z.append(("", t))
    z.append(("", ""))
    z.append(("", f'IBAN {iban_lesbar(k["iban"])} · {k["bank"]} · USt-IdNr. {k["ustid"]}'))
    return z


def bild_rechnung(r, seed, foto=False):
    """Rechnung nur als Bild (Scan bzw. Handyfoto), Text ist nicht maschinenlesbar."""
    rnd = random.Random(seed)
    Wb, Hb = 1240, 1754
    img = Image.new("L", (Wb, Hb), 250)
    d = ImageDraw.Draw(img)
    y = 90
    for art, t in rechnung_textzeilen(r):
        fnt = schrift_pil(30 if art == "F" else 22, art == "F")
        if len(t) > 85:
            teile = [t[:85], "   " + t[85:]]
        else:
            teile = [t]
        for tt in teile:
            d.text((90, y), tt, fill=25, font=fnt)
            y += 40 if art == "F" else 31
    # Stempel / Kugelschreiber
    d.ellipse((820, 1380, 1120, 1520), outline=90, width=4)
    d.text((850, 1430), "EINGANG", fill=90, font=schrift_pil(34, True))
    # Rauschen
    px = img.load()
    for _ in range(6000):
        x, yy = rnd.randrange(Wb), rnd.randrange(Hb)
        px[x, yy] = rnd.randrange(120, 230)
    img = img.filter(ImageFilter.GaussianBlur(0.7))
    if foto:
        hinter = Image.new("RGB", (Wb + 400, Hb + 300), (96, 78, 60))
        hd = ImageDraw.Draw(hinter)
        for i in range(0, Wb + 400, 37):
            hd.line((i, 0, i + 120, Hb + 300), fill=(104, 84, 64), width=9)
        blatt = img.convert("RGB").rotate(rnd.uniform(-4.5, -2.5), expand=True, fillcolor=(96, 78, 60))
        hinter.paste(blatt, (150, 120))
        schatten = Image.new("L", hinter.size, 0)
        sd = ImageDraw.Draw(schatten)
        sd.polygon([(0, 0), (hinter.size[0], 0), (hinter.size[0], 500), (0, 900)], fill=50)
        hinter = Image.composite(Image.new("RGB", hinter.size, (40, 32, 24)), hinter, schatten)
        bild = hinter.resize((900, int(900 * hinter.size[1] / hinter.size[0])), Image.LANCZOS)
        o = io.BytesIO()
        bild.save(o, "JPEG", quality=60, optimize=True)
        return o.getvalue()
    img = img.rotate(rnd.uniform(0.4, 0.9), expand=False, fillcolor=250)
    img = img.resize((1000, int(1000 * Hb / Wb)), Image.LANCZOS)
    o = io.BytesIO()
    img.save(o, "JPEG", quality=50, optimize=True)
    return o.getvalue()


def bild_pdf(jpeg, titel="Scan"):
    W, H = A4
    b = io.BytesIO()
    c = canvas.Canvas(b, pagesize=A4, invariant=1)
    c.setTitle(titel)
    c.setCreator("Scanner MFP-4500")
    c.drawImage(ImageReader(io.BytesIO(jpeg)), 0, 0, W, H)
    c.save()
    return b.getvalue()


def foto(seed, art="nische", w=900, h=675):
    """Synthetisches Handyfoto (Raum, Möbel, Schaden) als kleines JPEG."""
    rnd = random.Random(seed)
    img = Image.new("RGB", (w, h), (236, 232, 222))
    d = ImageDraw.Draw(img)
    wand = (rnd.randrange(215, 245), rnd.randrange(210, 238), rnd.randrange(195, 225))
    d.rectangle((0, 0, w, int(h * 0.78)), fill=wand)
    d.rectangle((0, int(h * 0.78), w, h), fill=(150, 112, 74))
    for i in range(0, w, 60):
        d.line((i, int(h * 0.78), i - 80, h), fill=(135, 100, 66), width=3)
    if art == "nische":
        d.rectangle((210, 80, 690, 520), fill=(205, 200, 190), outline=(170, 165, 155), width=4)
        d.line((210, 520, 690, 520), fill=(120, 110, 100), width=3)
        d.text((380, 300), "215 cm", fill=(60, 60, 60), font=schrift_pil(28))
    elif art == "schrank":
        for i in range(4):
            x = 120 + i * 170
            d.rectangle((x, 60, x + 165, 560), fill=(246, 246, 244), outline=(190, 190, 190), width=3)
            d.line((x + 145, 280, x + 145, 340), fill=(140, 140, 140), width=5)
        d.polygon([(460, 60), (625, 75), (625, 575), (460, 560)], fill=(240, 240, 238), outline=(150, 150, 150))
    elif art == "kratzer":
        d.rectangle((60, 40, 840, 640), fill=(186, 150, 110))
        for i in range(0, 900, 11):
            d.line((60, 40 + i * 0.7, 840, 50 + i * 0.7), fill=(176, 140, 100), width=2)
        d.line((300, 260, 520, 330), fill=(232, 222, 205), width=3)
        d.line((330, 275, 500, 330), fill=(210, 196, 175), width=1)
    elif art == "lieferung":
        d.rectangle((150, 200, 750, 600), fill=(185, 160, 120), outline=(120, 100, 70), width=4)
        d.rectangle((170, 150, 730, 230), fill=(240, 240, 240), outline=(160, 160, 160), width=3)
        d.text((320, 380), "Waldstraße 18", fill=(40, 40, 40), font=schrift_pil(30, True))
    px = img.load()
    for _ in range(2500):
        x, y = rnd.randrange(w), rnd.randrange(h)
        r0, g0, b0 = px[x, y]
        v = rnd.randrange(-18, 18)
        px[x, y] = (max(0, min(255, r0 + v)), max(0, min(255, g0 + v)), max(0, min(255, b0 + v)))
    img = img.filter(ImageFilter.GaussianBlur(1.0))
    o = io.BytesIO()
    img.save(o, "JPEG", quality=60, optimize=True)
    return o.getvalue()


def logo_png():
    img = Image.new("RGB", (180, 54), (255, 255, 255))
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, 50, 53), fill=(31, 84, 128))
    d.text((12, 12), "GF", fill=(255, 255, 255), font=schrift_pil(24, True))
    d.text((60, 16), "Glaserei Fenzl", fill=(31, 84, 128), font=schrift_pil(16, True))
    o = io.BytesIO()
    img.save(o, "PNG", optimize=True)
    return o.getvalue()


# ---------------------------------------------------------------------------------------------------------------
# ZIP, DOCX, XML
# ---------------------------------------------------------------------------------------------------------------

ZEIT = (2026, 12, 1, 10, 0, 0)


def zip_bauen(dateien, zeit=ZEIT):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in dateien:
            zi = zipfile.ZipInfo(name, date_time=zeit)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = 0o644 << 16
            zi.create_system = 0
            z.writestr(zi, data)
    return b.getvalue()


def zip_verschluesselt(name, data, passwort, seed):
    """ZIP mit klassischer PKWARE-Verschlüsselung (ZipCrypto), deterministisch über Seed."""
    rnd = random.Random(seed)
    crc = zlib.crc32(data) & 0xFFFFFFFF
    keys = [0x12345678, 0x23456789, 0x34567890]

    def crc_b(c0, b):
        return zlib.crc32(bytes([b]), c0 ^ 0xFFFFFFFF) ^ 0xFFFFFFFF

    def upd(b):
        keys[0] = crc_b(keys[0], b)
        keys[1] = (keys[1] + (keys[0] & 0xFF)) & 0xFFFFFFFF
        keys[1] = (keys[1] * 134775813 + 1) & 0xFFFFFFFF
        keys[2] = crc_b(keys[2], keys[1] >> 24)

    for ch in passwort.encode():
        upd(ch)
    kopf = bytes(rnd.randrange(256) for _ in range(11)) + bytes([crc >> 24])
    out = bytearray()
    for p in kopf + data:
        t = (keys[2] | 2) & 0xFFFF
        out.append(p ^ (((t * (t ^ 1)) >> 8) & 0xFF))
        upd(p)
    n = name.encode()
    zeit = (4 << 11) | (12 << 5)
    datum = ((2026 - 1980) << 9) | (12 << 5) | 9
    lokal = struct.pack("<IHHHHHIIIHH", 0x04034B50, 20, 1, 0, zeit, datum, crc, len(out), len(data), len(n), 0)
    zentral = struct.pack("<IHHHHHHIIIHHHHHII", 0x02014B50, 20, 20, 1, 0, zeit, datum, crc, len(out), len(data),
                          len(n), 0, 0, 0, 0, 0o644 << 16, 0)
    teil1 = lokal + n + bytes(out)
    teil2 = zentral + n
    ende = struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, 1, 1, len(teil2), len(teil1), 0)
    return teil1 + teil2 + ende


def docx(absaetze):
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    def esc(t):
        return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    body = "".join(f"<w:p><w:r><w:t xml:space=\"preserve\">{esc(a)}</w:t></w:r></w:p>" for a in absaetze)
    doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document {ns}><w:body>{body}</w:body></w:document>'
    ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/'
          'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.'
          'relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/'
          'document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"'
          '/></Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlf'
            'ormats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/'
            'officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    return zip_bauen([("[Content_Types].xml", ct.encode()), ("_rels/.rels", rels.encode()),
                      ("word/document.xml", doc.encode())], zeit=(2026, 12, 6, 20, 15, 0))


def x(t):
    return str(t).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def cii(r, typ="380", periode=None, liefertag=None, faellig=None, profil="xrechnung", zahlart="58",
        kaeufer_ref="04011000-12345-34", verkaeufer=None, zahlungstext=None):
    """UN/CEFACT CII (XRechnung 3.0 bzw. EN 16931 für ZUGFeRD). Beträge immer positiv (Gutschrift über TypeCode 381)."""
    k = r["kopf"]
    v = verkaeufer or {"name": k["name"], "strasse": k["strasse"], "plz": k["ort"].split(" ", 1)[0],
                       "ort": k["ort"].split(" ", 1)[1], "ustid": k["ustid"], "mail": k["mail"], "tel": k["tel"]}
    s = r["summe"]
    guide = ("urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0" if profil == "xrechnung"
             else "urn:cen.eu:en16931:2017")
    d8 = lambda t: tag(t).replace("-", "")
    zeilen = []
    nr = 0
    for p in r["pos"]:
        if p[0] == "#":
            continue
        nr += 1
        text, menge, einh, ep, satz = p
        code = {"Stk": "H87", "Set": "SET", "m²": "MTK", "lfm": "MTR", "Pak": "PA", "Std": "HUR", "t": "TNE",
                "Pauschale": "C62", "Mon": "MON"}.get(einh, "C62")
        zeilen.append(f"""
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>{nr}</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct><ram:Name>{x(text)}</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>
        <ram:NetPriceProductTradePrice><ram:ChargeAmount>{g(ep)}</ram:ChargeAmount></ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="{code}">{menge}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>{satz}</ram:RateApplicablePercent></ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>{g(D(str(menge)) * D(str(ep)))}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>""")
    steuern = "".join(f"""
      <ram:ApplicableTradeTax>
        <ram:CalculatedAmount>{u}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode>
        <ram:BasisAmount>{n}</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode>
        <ram:RateApplicablePercent>{satz}</ram:RateApplicablePercent>
      </ram:ApplicableTradeTax>""" for satz, n, u in s["steuer"])
    per = (f"""
      <ram:BillingSpecifiedPeriod>
        <ram:StartDateTime><udt:DateTimeString format="102">{d8(periode[0])}</udt:DateTimeString></ram:StartDateTime>
        <ram:EndDateTime><udt:DateTimeString format="102">{d8(periode[1])}</udt:DateTimeString></ram:EndDateTime>
      </ram:BillingSpecifiedPeriod>""" if periode else "")
    lief = (f"""
      <ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">{d8(liefertag)}</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>"""
            if liefertag else "")
    mittel = (f"""
      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>{zahlart}</ram:TypeCode>
        <ram:PayeePartyCreditorFinancialAccount><ram:IBANID>{k["iban"]}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount>
      </ram:SpecifiedTradeSettlementPaymentMeans>""")
    termin = (f"""
      <ram:SpecifiedTradePaymentTerms>
        <ram:Description>Zahlbar ohne Abzug bis {faellig}</ram:Description>
        <ram:DueDateDateTime><udt:DateTimeString format="102">{d8(faellig)}</udt:DateTimeString></ram:DueDateDateTime>
      </ram:SpecifiedTradePaymentTerms>""" if faellig else (f"""
      <ram:SpecifiedTradePaymentTerms><ram:Description>{x(zahlungstext)}</ram:Description></ram:SpecifiedTradePaymentTerms>"""
                                                             if zahlungstext else ""))
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>
    <ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>{guide}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>{x(r["nummer"])}</ram:ID>
    <ram:TypeCode>{typ}</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">{d8(r["datum"])}</udt:DateTimeString></ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>{"".join(zeilen)}
    <ram:ApplicableHeaderTradeAgreement>
      <ram:BuyerReference>{kaeufer_ref}</ram:BuyerReference>
      <ram:SellerTradeParty>
        <ram:Name>{x(v["name"])}</ram:Name>
        <ram:DefinedTradeContact><ram:PersonName>Buchhaltung</ram:PersonName><ram:TelephoneUniversalCommunication><ram:CompleteNumber>{x(v["tel"])}</ram:CompleteNumber></ram:TelephoneUniversalCommunication><ram:EmailURIUniversalCommunication><ram:URIID>{x(v["mail"])}</ram:URIID></ram:EmailURIUniversalCommunication></ram:DefinedTradeContact>
        <ram:PostalTradeAddress><ram:PostcodeCode>{v["plz"]}</ram:PostcodeCode><ram:LineOne>{x(v["strasse"])}</ram:LineOne><ram:CityName>{x(v["ort"])}</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>
        <ram:URIUniversalCommunication><ram:URIID schemeID="EM">{x(v["mail"])}</ram:URIID></ram:URIUniversalCommunication>
        <ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">{v["ustid"]}</ram:ID></ram:SpecifiedTaxRegistration>
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>{x(WIR["name"])}</ram:Name>
        <ram:PostalTradeAddress><ram:PostcodeCode>{WIR["plz"]}</ram:PostcodeCode><ram:LineOne>{x(WIR["strasse"])}</ram:LineOne><ram:CityName>{WIR["ort"]}</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>
        <ram:URIUniversalCommunication><ram:URIID schemeID="EM">{WIR["email"]}</ram:URIID></ram:URIUniversalCommunication>
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>{lief}
    </ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>{mittel}{steuern}{per}{termin}
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>{s["netto"]}</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>{s["netto"]}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="EUR">{s["ust"]}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>{s["brutto"]}</ram:GrandTotalAmount>
        <ram:DuePayableAmount>{s["brutto"]}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
"""
    return xml.encode("utf-8")


def ubl(r, periode, faellig, mandat):
    """UBL 2.1 Invoice (XRechnung 3.0), Zahlart SEPA-Lastschrift (59)."""
    k = r["kopf"]
    s = r["summe"]
    plz, ort = k["ort"].split(" ", 1)
    zeilen = []
    nr = 0
    for p in r["pos"]:
        nr += 1
        text, menge, einh, ep, satz = p
        zeilen.append(f"""
  <cac:InvoiceLine>
    <cbc:ID>{nr}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="MON">{menge}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">{g(D(str(menge)) * D(str(ep)))}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>{x(text)}</cbc:Name>
      <cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>{satz}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">{g(ep)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>""")
    sub = "".join(f"""
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">{n}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">{u}</cbc:TaxAmount>
      <cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>{satz}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>
    </cac:TaxSubtotal>""" for satz, n, u in s["steuer"])
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<ubl:Invoice xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>{x(r["nummer"])}</cbc:ID>
  <cbc:IssueDate>{tag(r["datum"])}</cbc:IssueDate>
  <cbc:DueDate>{tag(faellig)}</cbc:DueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:Note>Der Betrag wird zum Fälligkeitstermin per SEPA-Lastschrift eingezogen.</cbc:Note>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>ML-2023-0815</cbc:BuyerReference>
  <cac:InvoicePeriod>
    <cbc:StartDate>{tag(periode[0])}</cbc:StartDate>
    <cbc:EndDate>{tag(periode[1])}</cbc:EndDate>
  </cac:InvoicePeriod>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cbc:EndpointID schemeID="EM">{k["mail"]}</cbc:EndpointID>
      <cac:PartyIdentification><cbc:ID schemeID="SEPA">DE98ZZZ09999999999</cbc:ID></cac:PartyIdentification>
      <cac:PostalAddress><cbc:StreetName>{x(k["strasse"])}</cbc:StreetName><cbc:CityName>{x(ort)}</cbc:CityName><cbc:PostalZone>{plz}</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
      <cac:PartyTaxScheme><cbc:CompanyID>{k["ustid"]}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>{x(k["name"])}</cbc:RegistrationName></cac:PartyLegalEntity>
      <cac:Contact><cbc:Name>Vertragsservice</cbc:Name><cbc:Telephone>{k["tel"]}</cbc:Telephone><cbc:ElectronicMail>{k["mail"]}</cbc:ElectronicMail></cac:Contact>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cbc:EndpointID schemeID="EM">{WIR["email"]}</cbc:EndpointID>
      <cac:PostalAddress><cbc:StreetName>{WIR["strasse"]}</cbc:StreetName><cbc:CityName>{WIR["ort"]}</cbc:CityName><cbc:PostalZone>{WIR["plz"]}</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
      <cac:PartyLegalEntity><cbc:RegistrationName>{WIR["name"]}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>59</cbc:PaymentMeansCode>
    <cac:PaymentMandate><cbc:ID>{mandat}</cbc:ID><cac:PayerFinancialAccount><cbc:ID>{WIR["iban"]}</cbc:ID></cac:PayerFinancialAccount></cac:PaymentMandate>
  </cac:PaymentMeans>
  <cac:PaymentTerms><cbc:Note>Einzug per SEPA-Lastschrift am {faellig}</cbc:Note></cac:PaymentTerms>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">{s["ust"]}</cbc:TaxAmount>{sub}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">{s["netto"]}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">{s["netto"]}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">{s["brutto"]}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">{s["brutto"]}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>{"".join(zeilen)}
</ubl:Invoice>
"""
    return xml.encode("utf-8")


# ---------------------------------------------------------------------------------------------------------------
# MIME-Bau (von Hand, damit Kodierungen, Faltung und Dateinamen-Varianten genau steuerbar sind)
# ---------------------------------------------------------------------------------------------------------------


def h(s):
    return hashlib.sha1(s.encode()).hexdigest()


def wort2047(s, cs="utf-8", art="B", erste=0):
    """RFC 2047 encoded-words, gefaltet (jede Zeile ≤ 76 Zeichen)."""
    worte = []
    stueck = ""
    def kodiere(t):
        b = t.encode(cs)
        if art == "B":
            return f"=?{cs}?B?{base64.b64encode(b).decode()}?="
        q = ""
        for ch in b:
            c = chr(ch)
            if c.isalnum() and ch < 128:
                q += c
            elif c == " ":
                q += "_"
            elif c in "!*+-/":
                q += c
            else:
                q += f"={ch:02X}"
        return f"=?{cs}?Q?{q}?="
    grenze = 75
    for ch in s:
        if len(kodiere(stueck + ch)) > (grenze - (erste if not worte else 1)):
            worte.append(kodiere(stueck))
            stueck = ch
        else:
            stueck += ch
    if stueck:
        worte.append(kodiere(stueck))
    return "\r\n ".join(worte)


def falte(name, wert):
    """Lange ASCII-Kopfzeile an Leerzeichen falten."""
    zeile = f"{name}: {wert}"
    if len(zeile) <= 78 or "\r\n" in wert:
        return zeile
    teile = zeile.split(" ")
    out, akt = [], teile[0]
    for t in teile[1:]:
        if len(akt) + 1 + len(t) > 76:
            out.append(akt)
            akt = " " + t
        else:
            akt += " " + t
    out.append(akt)
    return "\r\n".join(out)


def kopf_text(name, s, cs="utf-8", art="B"):
    if all(ord(c) < 128 for c in s):
        return falte(name, s)
    return f"{name}: " + wort2047(s, cs, art, erste=len(name) + 2)


def adr(name, mail, cs="utf-8", art="Q"):
    if not name:
        return mail
    if all(ord(c) < 128 for c in name):
        if any(c in name for c in ',.()<>@:;"[]+&'):
            return f'"{name}" <{mail}>'
        return f"{name} <{mail}>"
    return wort2047(name, cs, art) + f" <{mail}>"


class Teil:
    def __init__(self, kopf, body=b"", kinder=None, grenze=None, praeambel=True):
        self.kopf = kopf          # Liste fertiger Kopfzeilen (str)
        self.body = body          # bytes
        self.kinder = kinder
        self.grenze = grenze
        self.praeambel = praeambel

    def bytes(self):
        k = CRLF.join(z.encode("ascii") if isinstance(z, str) else z for z in self.kopf) + CRLF + CRLF
        if self.kinder is None:
            return k + self.body
        out = [k]
        if self.praeambel:
            out.append(b"This is a multi-part message in MIME format." + CRLF + CRLF)
        for kind in self.kinder:
            out.append(b"--" + self.grenze.encode() + CRLF + kind.bytes() + CRLF)
        out.append(b"--" + self.grenze.encode() + b"--" + CRLF)
        return b"".join(out)


def crlf(b):
    return b.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")


def b64(data):
    return crlf(base64.encodebytes(data))


def text(t, sub="plain", cs="utf-8", cte="quoted-printable", flowed=False):
    roh = t.encode(cs)
    if cte == "quoted-printable":
        body = crlf(binascii.b2a_qp(roh, quotetabs=False, istext=True, header=False))
    elif cte == "base64":
        body = b64(crlf(roh))
    else:
        body = crlf(roh)
    ct = f'Content-Type: text/{sub}; charset="{cs}"' + ("; format=flowed" if flowed else "")
    return Teil([ct, f"Content-Transfer-Encoding: {cte}"], body)


def name_param(p, name, art):
    """Dateiname als Parameter: plain | 2231 | 2231-latin | 2231-cont | 2047."""
    if art == "plain" or all(ord(c) < 128 for c in name) and art != "2231-cont":
        return f'{p}="{name}"'
    if art == "2231":
        return f"{p}*=UTF-8''{quote(name, safe='')}"
    if art == "2231-latin":
        return f"{p}*=ISO-8859-1''{quote(name.encode('latin-1'), safe='')}"
    if art == "2231-cont":
        q = quote(name, safe="")
        stuecke, i = [], 0
        while i < len(q):
            j = min(i + 14, len(q))
            while "%" in q[j - 2:j] and j < len(q):  # kein %XX zerreißen
                j += 1
            stuecke.append(q[i:j])
            i = j
        teile = [f"{p}*0*=UTF-8''{stuecke[0]}"] + [f"{p}*{n}*={s}" for n, s in enumerate(stuecke[1:], 1)]
        return ";\r\n\t".join(teile)
    if art == "2047":
        return f'{p}="{wort2047(name, "utf-8", "B").replace(chr(13) + chr(10) + " ", " ")}"'
    raise ValueError(art)


def datei(data, typ, name, art="2231", dispo="attachment", cte="base64", cid=None, name_im_typ=True):
    n_typ = name_param("name", name, "2047" if art == "2047" else ("plain" if all(ord(c) < 128 for c in name)
                                                                     else "2231"))
    kopf = [f"Content-Type: {typ}" + (f";\r\n\t{n_typ}" if name_im_typ and name else ""),
            f"Content-Transfer-Encoding: {cte}"]
    if cid:
        kopf.append(f"Content-ID: <{cid}>")
    if dispo:
        kopf.append(f"Content-Disposition: {dispo}" + (f";\r\n\t{name_param('filename', name, art)}" if name else "")
                    + (f";\r\n\tsize={len(data)}" if dispo == "attachment" else ""))
    return Teil(kopf, b64(data) if cte == "base64" else crlf(data))


def mail_anhang(roh, name):
    return Teil([f'Content-Type: message/rfc822;\r\n\tname="{name}"', "Content-Transfer-Encoding: 7bit",
                 f'Content-Disposition: attachment;\r\n\tfilename="{name}"'], roh)


def multi(sub, kinder, key, extra=""):
    grenze = f"----=_Part_{h(key)[:6]}_{int(h(key)[6:14], 16) % 10**9}.{h(key)[14:22]}"
    return Teil([f'Content-Type: multipart/{sub};{extra}\r\n\tboundary="{grenze}"'], kinder=kinder, grenze=grenze)


def dt(s):
    return datetime.strptime(s, "%Y-%m-%d %H:%M").replace(tzinfo=CET)


def rfc_datum(s):
    from email.utils import format_datetime
    return format_datetime(dt(s))


IP = ["192.0.2.", "198.51.100.", "203.0.113."]


def mail(key, von, betreff, datum, koerper, an=None, cc=None, extra=(), antwort_an=None, in_reply_to=None,
         references=None, mid=None, betreff_cs="utf-8", betreff_art="B", ohne_betreff=False, received=True,
         an_name=None):
    """Baut eine komplette Nachricht (bytes)."""
    vname, vmail = von
    domain = vmail.split("@")[1]
    hh = h(key)
    mid = mid or f"<{hh[:12]}.{hh[12:20]}@{('mail.' + domain) if not domain.startswith('mail.') else domain}>"
    z = []
    if received:
        z.append(f"Return-Path: <{vmail if 'MAILER-DAEMON' not in vmail else ''}>")
        ip = IP[int(hh[0], 16) % 3] + str(int(hh[1:3], 16) % 250 + 1)
        z.append(f"Received: from mail.{domain} (mail.{domain} [{ip}])\r\n\tby mx.schreinerei-muster.example "
                 f"(Postfix) with ESMTPS id {hh[20:30].upper()}\r\n\tfor <{WIR['email']}>; {rfc_datum(datum)}")
    z.append("From: " + adr(vname, vmail))
    an_liste = an or [AN]
    z.append(falte("To", ", ".join(adr(n, m) for n, m in an_liste)) if all(
        all(ord(c) < 128 for c in (n or "")) for n, m in an_liste) else
             "To: " + ",\r\n ".join(adr(n, m) for n, m in an_liste))
    if cc:
        z.append("Cc: " + ",\r\n ".join(adr(n, m) for n, m in cc))
    if antwort_an:
        z.append("Reply-To: " + adr(*antwort_an))
    if not ohne_betreff:
        z.append(kopf_text("Subject", betreff, betreff_cs, betreff_art))
    z.append(f"Date: {rfc_datum(datum)}")
    z.append(f"Message-ID: {mid}")
    if in_reply_to:
        z.append(f"In-Reply-To: {in_reply_to}")
    if references:
        z.append("References: " + "\r\n ".join(references))
    z.extend(extra)
    z.append("MIME-Version: 1.0")
    gesamt = Teil(z + koerper.kopf, koerper.body, koerper.kinder, koerper.grenze, koerper.praeambel)
    return gesamt.bytes()


def einfach(key, von, betreff, datum, t, anh=(), cs="utf-8", cte="quoted-printable", html=None, **kw):
    """Text (optional mit HTML-Alternative) plus Anhänge."""
    teil = text(t, "plain", cs, cte)
    if html is not None:
        teil = multi("alternative", [teil, text(html, "html", cs, cte)], key + "alt")
    if anh:
        teil = multi("mixed", [teil, *anh], key + "mix")
    return mail(key, von, betreff, datum, teil, **kw)


# ---------------------------------------------------------------------------------------------------------------
# Korpus
# ---------------------------------------------------------------------------------------------------------------

MAILS = []      # (kurzname, bytes, erwartung)
GRUPPE = {}     # kurzname -> Gruppe (nur für den Bericht)
PRUEF = {}      # kurzname -> {"pdf_ohne_text": [..]} zusätzliche Prüfhinweise


def beleg(r, periode, faellig, zahlung="offen", art=None, nummer=None, datum=None, brutto=None, netto=None,
          negativ=False):
    s = r["summe"]
    b = brutto if brutto is not None else r.get("brutto_druck", s["brutto"])
    n = netto if netto is not None else s["netto"]
    if negativ:
        b, n = -b, -n
    return {"art": art or "Rechnung", "nummer": r["nummer"] if nummer is None else nummer,
            "datum": tag(datum or r["datum"]), "brutto": float(g(b)), "netto": float(g(n)), "periode": periode,
            "lieferantId": r["lid"], "faelligAm": tag(faellig) if faellig else "", "zahlung": zahlung}


def neu(kurz, gruppe, roh, klasse, automatisch, anhaenge, belege=(), lieferantId="", kundeId="",
        antwortNoetig=False, ohneKi=True, notiz="", klasseErlaubt=(), pruefGrund=None):
    e = {"datei": None, "klasse": klasse}
    if klasseErlaubt:
        e["klasseErlaubt"] = list(klasseErlaubt)
    e.update({"automatisch": automatisch, "anhaenge": anhaenge, "belege": list(belege),
              "lieferantId": lieferantId, "kundeId": kundeId, "antwortNoetig": antwortNoetig})
    if pruefGrund:
        e["pruefGrundEnthaelt"] = pruefGrund
    e.update({"ohneKi": ohneKi, "notiz": notiz})
    GRUPPE[kurz] = gruppe
    MAILS.append((kurz, roh, e))


def L(lid):
    l = LIEF[lid]
    return l


def von_l(lid, name=None, mail=None):
    l = LIEF[lid]
    return (name or l["name"], mail or l["email"])


def von_k(kid, name=None):
    k = KD[kid]
    return (name or k["name"], k["email"])


def pdf(data, name, art="2231", typ="application/pdf"):
    return datei(data, typ, name, art)


SIG_HUBER = "\n\nMit freundlichen Grüßen\nMaria Huber\n\nSchärfdienst Huber\nSägen · Fräser · Hobelmesser\nIndustriestraße 14, 85622 Feldkirchen-West\nTel. 089 9031 4471"


def gruppe1():
    G = "1-eingangsrechnung-pdf"
    # 1 Schärfdienst Sammelrechnung November
    r = rg("schaerfdienst", "SD-2026-1187", "01.12.2026", [
        P("Kreissägeblatt HW 300 mm Z72 schärfen", 4, "Stk", "14.50"),
        P("Fräser-Satz Profil schärfen", 3, "Stk", "22.80"),
        P("Hobelmesser 410 mm schärfen", 8, "Stk", "9.50"),
        P("Abhol- und Bringservice", 4, "Pauschale", "21.00"),
    ], info=[("Kundennummer", "1043"), ("Leistungszeitraum", "01.11.2026 – 30.11.2026")],
        titel="Sammelrechnung", layout=2, texte=["Zahlbar bis 15.12.2026 ohne Abzug.",
                                                 "Vielen Dank für Ihren Auftrag!"])
    neu("schaerfdienst-sammelrechnung-november", G, einfach(
        "e01", von_l("schaerfdienst"), "Sammelrechnung November 2026 – Kd.-Nr. 1043", "2026-12-03 07:42",
        "Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie unsere Sammelrechnung SD-2026-1187 für die im "
        "November ausgeführten Schärfarbeiten." + SIG_HUBER,
        anh=[pdf(pdf_rechnungen(r), "SD-2026-1187.pdf")], extra=["X-Mailer: Microsoft Outlook 16.0"]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "15.12.2026")], lieferantId="schaerfdienst",
        notiz="Sammelrechnung eines rechnungMonatlich-Lieferanten mit ausdrücklichem Leistungszeitraum November, "
              "Mail im Dezember: Ablage 2026-11 (periodeQuelle zeitraum).")

    # 2 Lackwerk Monatsrechnung
    r = rg("lackwerk", "2026-50433", "01.12.2026", [
        P("PU-Klarlack seidenmatt 25 GL, Gebinde 20 kg", 2, "Stk", "189.00"),
        P("PU-Härter 10 kg", 2, "Stk", "96.50"),
        P("Farblack weiß RAL 9010 matt, 10 kg", 3, "Stk", "118.40"),
        P("Hartwachsöl farblos 2,5 l", 4, "Stk", "42.60"),
        P("Verdünnung 25 l", 2, "Stk", "76.00"),
    ], info=[("Kunden-Nr.", "D-20817")], titel="Monatsrechnung November 2026", layout=0,
        texte=["Zahlbar innerhalb 30 Tagen ohne Abzug bis 31.12.2026.",
               "Es gelten unsere Allgemeinen Verkaufs- und Lieferbedingungen."])
    neu("lackwerk-monatsrechnung-november", G, einfach(
        "e02", von_l("lackwerk"), "Monatsrechnung November 2026 Nr. 2026-50433", "2026-12-02 08:05",
        "Sehr geehrte Damen und Herren,\n\nim Anhang übersenden wir Ihnen unsere Monatsrechnung für November 2026.\n"
        "Bei Fragen wenden Sie sich bitte an unsere Buchhaltung.\n\nFreundliche Grüße\nLackwerk Bergmann GmbH\n"
        "Buchhaltung\nFarbenstraße 9 · 86167 Augsburg-Lechhausen",
        anh=[pdf(pdf_rechnungen(r), "Rechnung_2026-50433.pdf")], cs="iso-8859-1", betreff_cs="iso-8859-1"),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "31.12.2026")], lieferantId="lackwerk",
        notiz="„Monatsrechnung November 2026“ im Titel ist der Zeitraum (Konzept Schritt 2), Rechnungsdatum 01.12.: "
              "Ablage 2026-11. Text ISO-8859-1.")

    # 3 Klöpfer Sammelrechnung nur mit Lieferschein-Daten
    r = rg("kloepfer", "2612-00417", "01.12.2026", [
        ("#", "Lieferschein 2611-08112 vom 05.11.2026"),
        P("Spanplatte Weiß 19 mm W1000 ST9, 2800 × 2070", 12, "Stk", "55.07"),
        P("ABS-Kante Weiß 23 × 1 mm", 150, "lfm", "0.45"),
        ("#", "Lieferschein 2611-08390 vom 12.11.2026"),
        P("MDF Lackqualität 19 mm, 2800 × 2070", 8, "Stk", "66.65"),
        P("Rückwand Weiß 8 mm, 2800 × 2070", 6, "Stk", "39.40"),
        ("#", "Lieferschein 2611-08702 vom 19.11.2026"),
        P("Furnierplatte Eiche 19 mm, 2800 × 2070", 4, "Stk", "220.25"),
        P("Furnierkante Eiche 24 mm", 50, "lfm", "0.95"),
        P("Frachtpauschale je Anlieferung", 3, "Pauschale", "15.00"),
    ], info=[("Kunden-Nr.", "204417"), ("Lieferdatum", "siehe Lieferscheine")], titel="Sammelrechnung", layout=1,
        texte=["Zahlbar bis 31.12.2026 ohne Abzug."])
    neu("kloepfer-sammelrechnung-lieferscheine", G, einfach(
        "e03", von_l("kloepfer", "Klöpfer Holz Buchhaltung"), "Rechnung 2612-00417", "2026-12-01 16:20",
        "Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie Ihre Rechnung 2612-00417.\n\nMit freundlichen Grüßen\n"
        "Klöpfer Holz – Buchhaltung", anh=[pdf(pdf_rechnungen(r), "Rechnung_2612-00417.pdf")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "31.12.2026")], lieferantId="kloepfer",
        notiz="Sammelrechnung ohne Zeitraum, aber mit Lieferschein-Daten 05.11.–19.11.2026 (Konzept Schritt 4): "
              "Ablage 2026-11 trotz Rechnungsdatum 01.12.")

    # 4 Seefelder mit Leistungsdatum
    r = rg("seefelder", "90124577", "02.12.2026", [
        P("Blum Clip top Blumotion 110° Topfband 71B3590", 40, "Stk", "4.20"),
        P("Blum Legrabox pure M 500 mm, Set", 6, "Set", "68.00"),
        P("Blum Tip-On für Türen", 10, "Stk", "6.50"),
        P("Versandkostenanteil", 1, "Pauschale", "9.90"),
    ], info=[("Kundennummer", "33071"), ("Ihre Bestellung", "BE-2026-0084"), ("Leistungsdatum", "28.11.2026")],
        layout=0, texte=["Zahlbar bis 16.12.2026 netto."])
    neu("seefelder-leistungsdatum", G, einfach(
        "e04", von_l("seefelder", "Seefelder Buchhaltung"), "Ihre Rechnung 90124577", "2026-12-02 10:31",
        "Guten Tag,\n\nanbei Ihre Rechnung 90124577 zur Bestellung BE-2026-0084.\n\nMit freundlichen Grüßen\n"
        "Seefelder – Buchhaltung", anh=[pdf(pdf_rechnungen(r), "90124577.pdf")], cte="base64"),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "16.12.2026")], lieferantId="seefelder",
        notiz="Leistungsdatum 28.11.2026 bei Rechnungsdatum 02.12.: Ablage 2026-11 (periodeQuelle leistungsdatum).")

    # 5 Würth ohne Zeitraum
    r = rg("wuerth", "4112093381", "04.12.2026", [
        P("ASSY 4 Senkkopfschraube 4 × 40, 500 St.", 6, "Pak", "18.90"),
        P("Möbelgriff Edelstahl 160 mm", 20, "Stk", "6.00"),
        P("Bodenträger 5 mm, 100 St.", 2, "Pak", "8.00"),
        P("Sockelfuß verstellbar 100 mm", 40, "Stk", "1.10"),
        P("Montagekleber, Kartusche 290 ml", 12, "Stk", "7.85"),
    ], info=[("Kunden-Nr.", "58812207")], layout=1,
        texte=["Zahlungsziel: 30 Tage netto, fällig am 03.01.2027."])
    neu("wuerth-ohne-zeitraum", G, einfach(
        "e05", von_l("wuerth", "Würth Rechnungsversand"), "Würth Rechnung 4112093381", "2026-12-04 05:58",
        "Sehr geehrte Kundin, sehr geehrter Kunde,\n\nim Anhang finden Sie Ihre Rechnung 4112093381.\n\n"
        "Diese E-Mail wurde automatisch erstellt. Bitte antworten Sie nicht auf diese E-Mail.",
        anh=[pdf(pdf_rechnungen(r), "4112093381.pdf")], cte="base64"),
        "eingangsrechnung", True, 1, [beleg(r, "2026-12", "03.01.2027")], lieferantId="wuerth",
        notiz="Keine Zeitraum- oder Lieferdatum-Angabe, Lieferant nicht rechnungMonatlich: Ablage nach "
              "Rechnungsdatum 2026-12, kein Prüfgrund.")

    # 6 Partyservice 19 % und 7 %
    r = rg("gruber", "2026/0611", "07.12.2026", [
        P("Warmes Buffet „Bayerisch“, je Person", 24, "Stk", "17.50", 7),
        P("Getränkepauschale, je Person", 24, "Stk", "7.50", 19),
    ], info=[("Leistungsdatum", "05.12.2026"), ("Anlass", "Weihnachtsfeier")], layout=0,
        texte=["Bitte überweisen Sie den Betrag bis 21.12.2026.", "Vielen Dank, es war uns eine Freude!"])
    neu("partyservice-19-und-7-prozent", G, einfach(
        "e06", von_l("gruber", "Metzgerei Gruber"), "Rechnung Weihnachtsfeier", "2026-12-07 18:12",
        "Grüß Gott,\n\nvielen Dank für Ihren Auftrag. Anbei die Rechnung für das Buffet am Samstag.\n\n"
        "Schöne Grüße\nResi Gruber\nMetzgerei und Partyservice Gruber, Marktplatz 2, Haar",
        anh=[pdf(pdf_rechnungen(r), "Rechnung 2026-0611.pdf")], cs="iso-8859-1", cte="8bit"),
        "eingangsrechnung", True, 1, [beleg(r, "2026-12", "21.12.2026")], lieferantId="gruber",
        notiz="Gemischte Steuersätze 7 % (Speisen) und 19 % (Getränke); netto 600,00 + USt 63,60 = 663,60. "
              "Body 8bit ISO-8859-1.")

    # 7 Roggemann Skonto, Betrag > 10.000
    r = rg("roggemann", "2026-RE-118842", "03.12.2026", [
        P("Innentür Weißlack mit Zarge, 860 × 1985 mm, DIN links", 12, "Stk", "318.00"),
        P("Innentür Weißlack mit Zarge, 860 × 1985 mm, DIN rechts", 12, "Stk", "318.00"),
        P("Wohnungseingangstür KK3, Weißlack, mit Zarge", 6, "Stk", "512.40"),
        P("Transport und Abladen Baustelle", 1, "Pauschale", "185.00"),
    ], info=[("Kunden-Nr.", "K-445120"), ("Lieferdatum", "01.12.2026"), ("Kommission", "2026-040 Waldstraße")],
        layout=1, texte=["Zahlbar innerhalb 14 Tagen 2 % Skonto (bis 17.12.2026: 12.701,55 €), "
                         "innerhalb 30 Tagen netto (bis 02.01.2027)."])
    neu("roggemann-skonto-ueber-10000", G, einfach(
        "e07", von_l("roggemann", "Roggemann Rechnungsversand"),
        "Rechnung 2026-RE-118842 // Kommission 2026-040 Waldstraße", "2026-12-03 11:02",
        "Sehr geehrte Damen und Herren,\n\nzu Ihrer Kommission 2026-040 Waldstraße erhalten Sie anbei unsere "
        "Rechnung.\n\nMit freundlichen Grüßen\nRoggemann – Debitorenbuchhaltung",
        anh=[pdf(pdf_rechnungen(r), "2026-RE-118842.pdf", art="2047")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-12", "02.01.2027")], lieferantId="roggemann",
        notiz="Tausenderpunkt und Betrag > 10.000 (12.960,77 €), Skonto 2 % bis 17.12., 30 Tage netto "
              "(faelligAm = Netto-Ziel). Projektnummer 2026-040 im Betreff. Dateiname RFC-2047-kodiert.")

    # 8 TeleNetz Lastschrift
    r = rg("telenetz", "7700-2612-883310", "04.12.2026", [
        P("Business Komplett L, Grundpreis", 1, "Mon", "49.95"),
        P("Mobilfunk Business M, 3 Karten", 3, "Mon", "19.95"),
        P("Verbindungen laut Einzelverbindungsnachweis", 1, "Pauschale", "12.48"),
    ], info=[("Kundennummer", "7700 1234 55"), ("Abrechnungszeitraum", "01.11.2026 – 30.11.2026")], layout=0,
        texte=[f"Der Rechnungsbetrag von 145,51 € wird am 15.12.2026 von Ihrem Konto "
               f"{iban_lesbar(WIR['iban'])} abgebucht (SEPA-Lastschrift, Mandatsreferenz TN-0045512).",
               "Bitte überweisen Sie den Betrag nicht."])
    html = ("<html><body style=\"font-family:Arial\"><p><img src=\"https://www.telenetz.example/mail/logo.png\" "
            "alt=\"TeleNetz\"></p><p>Guten Tag,</p><p>Ihre Rechnung für Dezember 2026 ist da. Der Betrag von "
            "<b>145,51&nbsp;€</b> wird am 15.12.2026 abgebucht.</p><p>Ihr TeleNetz-Team</p></body></html>")
    neu("telenetz-lastschrift", G, einfach(
        "e08", von_l("telenetz", "TeleNetz Kundenservice"), "Ihre Rechnung Dezember 2026 – Kundennummer 7700 1234 55",
        "2026-12-05 03:12",
        "Guten Tag,\n\nIhre Rechnung für Dezember 2026 ist da. Der Betrag von 145,51 € wird am 15.12.2026 "
        "abgebucht.\n\nIhr TeleNetz-Team", html=html,
        anh=[pdf(pdf_rechnungen(r), "Rechnung_2026-12_770012345.pdf")], cte="base64"),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "15.12.2026", "keine")], lieferantId="telenetz",
        notiz="Lastschrift (zahlung keine, nicht unter „Noch zu bezahlen“). Betreff sagt „Dezember“, "
              "Abrechnungszeitraum ist November: Ablage 2026-11.")

    # 9 Würth Barverkauf dankend erhalten
    r = rg("wuerth", "7731-002614", "27.11.2026", [
        P("Schleifscheiben Klett K120, 50 St.", 4, "Pak", "21.30"),
        P("Schleifscheiben Klett K180, 50 St.", 2, "Pak", "21.30"),
        P("Holzleim D3, 5 kg", 2, "Stk", "24.90"),
    ], info=[("Kunden-Nr.", "58812207"), ("Niederlassung", "Haar")], titel="Barverkaufsrechnung", layout=1,
        texte=["Betrag dankend erhalten (EC-Karte, 27.11.2026 12:31 Uhr)."])
    neu("wuerth-dankend-erhalten", G, einfach(
        "e09", von_l("wuerth", "Würth Niederlassung Haar", "niederlassung-haar@wuerth.example"),
        "Ihr Beleg aus der Würth-Niederlassung", "2026-11-27 12:44",
        "Guten Tag,\n\nwie gewünscht erhalten Sie Ihren Beleg zum heutigen Einkauf per E-Mail.\n\n"
        "Ihr Würth-Team Niederlassung Haar", anh=[pdf(pdf_rechnungen(r), "Beleg_7731-002614.pdf")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "", "keine")], lieferantId="wuerth",
        notiz="Bereits bezahlt („Betrag dankend erhalten“): zahlung keine laut Konzept (vertretbar wäre auch "
              "bezahlt mit bezahltAm 27.11.). Absender ist Niederlassungsadresse der bekannten Domain.")

    # 10 Klöpfer Gutschrift
    r = rg("kloepfer", "2612-G0031", "04.12.2026", [
        P("Rücknahme Furnierplatte Eiche 19 mm, Transportschaden", 2, "Stk", "220.25"),
    ], info=[("Kunden-Nr.", "204417"), ("Leistungsdatum", "02.12.2026 (Rücknahme)"),
             ("Bezug", "Rechnung 2611-08834, Reklamation R-2026-118")], titel="Gutschrift", layout=1,
        nr_label="Gutschrift Nr.", texte=["Der Betrag wird mit Ihrer nächsten Zahlung verrechnet."])
    neu("kloepfer-gutschrift", G, einfach(
        "e10", von_l("kloepfer", "Klöpfer Holz Buchhaltung"), "Gutschrift 2612-G0031 zu Rechnung 2611-08834",
        "2026-12-04 14:10",
        "Sehr geehrte Damen und Herren,\n\nzu Ihrer Reklamation R-2026-118 erhalten Sie anbei unsere Gutschrift.\n\n"
        "Mit freundlichen Grüßen\nKlöpfer Holz – Buchhaltung",
        anh=[pdf(pdf_rechnungen(r, titel_meta="Gutschrift"), "Gutschrift_2612-G0031.pdf")]),
        "eingangsrechnung", True, 1,
        [beleg(r, "2026-12", "", "keine", art="Gutschrift", negativ=True)], lieferantId="kloepfer",
        notiz="Gutschrift: Betrag im PDF positiv („Gutschriftsbetrag 524,20 €“), im Beleg negativ. Bezieht sich "
              "auf Rechnung 2611-08834 (Mails 'kloepfer-rechnung' und Dublette).")

    # 11 Glaserei Abschlagsrechnung (Subunternehmer)
    r = rg("fenzl", "AR-26-077", "05.12.2026", [
        P("1. Abschlag 40 % auf Auftrag 26-077 (Ganzglas-Aufsätze ESG, Glasschiebetüren), "
          "Auftragssumme netto 5.000,00 €", 1, "Pauschale", "2000.00"),
    ], info=[("Bauvorhaben", "Empfangstheke Praxis Dr. Lehner"), ("Ihr Projekt", "2026-038"),
             ("Leistungszeitraum", "01.11.2026 – 30.11.2026")], titel="1. Abschlagsrechnung", layout=0,
        texte=["Zahlbar innerhalb 10 Tagen bis 15.12.2026 ohne Abzug."])
    neu("glaserei-abschlagsrechnung", G, einfach(
        "e11", von_l("fenzl"), "1. Abschlagsrechnung BV Praxis Dr. Lehner", "2026-12-05 09:20",
        "Hallo zusammen,\n\nwie vereinbart anbei die erste Abschlagsrechnung für die Glasarbeiten in der Praxis "
        "Dr. Lehner.\n\nViele Grüße\nMarkus Fenzl\nGlaserei Fenzl · Glaserweg 11 · 85540 Haar",
        anh=[pdf(pdf_rechnungen(r), "Abschlagsrechnung_AR-26-077.pdf")]),
        "eingangsrechnung", True, 1,
        [beleg(r, "2026-11", "15.12.2026", art="Abschlagsrechnung")], lieferantId="fenzl",
        notiz="Abschlagsrechnung eines Subunternehmers mit Leistungszeitraum November. Erwähnt Kunde Dr. Lehner "
              "(k4) und Projekt 2026-038 – trotzdem Eingangsrechnung, kundeId leer.")

    # 12 Stromabschlag
    r = rg("energie", "AB-2026-12-0048817", "01.12.2026", [
        P("Abschlag Strom Gewerbe Dezember 2026, Zählpunkt DE0001234500000000000000000048817", 1, "Mon",
          "310.00"),
    ], info=[("Vertragskonto", "400 118 233"), ("Abrechnungszeitraum", "01.12.2026 – 31.12.2026")],
        titel="Abschlagsrechnung Strom", layout=0,
        texte=["Der Abschlag wird am 15.12.2026 per SEPA-Lastschrift eingezogen.",
               "Ihre Jahresverbrauchsabrechnung erhalten Sie im Februar 2027."])
    neu("strom-abschlag", G, einfach(
        "e12", von_l("energie", "Energie Isartal"), "Ihre Abschlagsrechnung Dezember 2026", "2026-12-01 06:00",
        "Sehr geehrte Kundin, sehr geehrter Kunde,\n\nanbei erhalten Sie Ihre Abschlagsrechnung für Dezember 2026. "
        "Der Betrag wird wie gewohnt abgebucht.\n\nIhre Energie Isartal",
        anh=[pdf(pdf_rechnungen(r), "Abschlag_2026-12.pdf")]),
        "eingangsrechnung", True, 1,
        [beleg(r, "2026-12", "15.12.2026", "keine", art="Abschlagsrechnung")], lieferantId="energie",
        notiz="Stromabschlag per Lastschrift (zahlung keine), Zeitraum Dezember – Ablage 2026-12, obwohl das "
              "Zeitraum-Ende nach 'heute' liegt (kein Prüfgrund, Rechnungsdatum liegt nicht in der Zukunft).")

    # 13 Kreuzer 15.10.–14.11.
    r = rg("kreuzer", "2026-1158", "16.11.2026", [
        P("Containergestellung 7 m³ Altholz A I–A III, Monatsmiete", 1, "Pauschale", "95.00"),
        P("Entleerung Container 7 m³", 2, "Stk", "145.00"),
        P("Entsorgung Altholz A II", "2.84", "t", "118.00"),
        P("Entsorgung Späne/Staub BigBag", 3, "Stk", "38.50"),
    ], info=[("Kunden-Nr.", "30-5521"), ("Leistungszeitraum", "15.10.2026 – 14.11.2026")], layout=2,
        texte=["Zahlbar bis 30.11.2026 ohne Abzug."])
    neu("kreuzer-zeitraum-oktober-november", G, einfach(
        "e13", von_l("kreuzer", "Kreuzer Entsorgung – Abrechnung"), "Rechnung 2026-1158", "2026-11-18 10:05",
        "Sehr geehrte Damen und Herren,\n\nanbei unsere Rechnung 2026-1158.\n\nMit freundlichen Grüßen\n"
        "Kreuzer Entsorgung GmbH", anh=[pdf(pdf_rechnungen(r), "2026-1158.pdf")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "30.11.2026")], lieferantId="kreuzer",
        notiz="Zeitraum über zwei Monate (15.10.–14.11.): Monat des Zeitraum-Endes 2026-11, kein Prüfgrund "
              "(nicht über 2 Monate). Wird später angemahnt (Mail 'kreuzer-zahlungserinnerung').")

    # 14 Steuerberater, Zeitraum drei Monate
    r = rg("wagner", "2026/1412", "08.12.2026", [
        P("Lohn- und Gehaltsabrechnung, 6 Arbeitnehmer × 3 Monate", 18, "Stk", "28.00"),
        P("Lohnsteuer-Anmeldungen September bis November", 3, "Stk", "31.00"),
        P("Auslagenpauschale § 16 StBVV", 1, "Pauschale", "20.00"),
    ], info=[("Mandanten-Nr.", "10447"), ("Leistungszeitraum", "01.09.2026 – 30.11.2026")], layout=0,
        titel="Honorarrechnung", texte=["Zahlbar innerhalb 14 Tagen ohne Abzug bis 22.12.2026."])
    neu("steuerberater-quartal", G, einfach(
        "e14", von_l("wagner", "Steuerkanzlei Wagner & Partner"), "Honorarrechnung Lohnbuchhaltung",
        "2026-12-08 15:30",
        "Sehr geehrte Damen und Herren,\n\nbeigefügt erhalten Sie unsere Honorarrechnung für die Lohnbuchhaltung "
        "September bis November 2026.\n\nMit freundlichen Grüßen\nSteuerkanzlei Wagner & Partner mbB",
        anh=[pdf(pdf_rechnungen(r), "Honorarrechnung_2026-1412.pdf")]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-11", "22.12.2026")], lieferantId="wagner",
        notiz="Leistungszeitraum über drei Monate (09–11/2026): Ablage Monat des Endes 2026-11, aber pruefen, "
              "weil über 2 Monate.")

    # 15 Seefelder mit anderer IBAN
    falsch = iban("50010517", "5401188730")
    r = rg("seefelder", "90125102", "07.12.2026", [
        P("Blum Aventos HK-S Klappenbeschlag, Set", 4, "Set", "75.00"),
        P("Drückergarnitur Edelstahl", 12, "Stk", "35.00"),
    ], info=[("Kundennummer", "33071"), ("Leistungsdatum", "04.12.2026")], layout=0,
        texte=["Zahlbar bis 21.12.2026 netto.", "Bitte beachten Sie unsere NEUE Bankverbindung!"],
        iban=falsch, bank="Neue Handelsbank", bic="INGDDEFFXXX")
    neu("seefelder-andere-iban", G, einfach(
        "e15", von_l("seefelder", "Seefelder Buchhaltung"), "Rechnung 90125102 – geänderte Bankverbindung",
        "2026-12-07 09:47",
        "Sehr geehrte Damen und Herren,\n\nanbei Rechnung 90125102. Bitte beachten Sie, dass sich unsere "
        "Bankverbindung geändert hat. Überweisen Sie ab sofort nur noch auf das in der Rechnung angegebene Konto "
        f"({iban_lesbar(falsch)}).\n\nMit freundlichen Grüßen\nSeefelder – Buchhaltung",
        anh=[pdf(pdf_rechnungen(r), "90125102.pdf")]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-12", "21.12.2026")], lieferantId="seefelder",
        pruefGrund="IBAN",
        notiz="Bekannter Lieferant, Domain stimmt, aber IBAN weicht von der hinterlegten ab (Prüfziffer gültig): "
              "typischer Rechnungsbetrug, muss in die Prüfliste.")

    # 16 Spedition Summenfehler
    r = rg("lindner", "26-4471", "04.12.2026", [
        P("Transport Werkstatt Haar – Baustelle Waldstraße 18, 7,5 t mit Ladebordwand", 1, "Pauschale", "385.00"),
        P("Wartezeit Baustelle, je angefangene Viertelstunde", 4, "Stk", "25.00"),
    ], info=[("Kunden-Nr.", "L-0981"), ("Leistungsdatum", "03.12.2026")], layout=2,
        texte=["Zahlbar innerhalb 14 Tagen bis 18.12.2026."], brutto_druck=D("587.15"))
    neu("spedition-summenfehler", G, einfach(
        "e16", von_l("lindner", "Spedition Lindner Buchhaltung", "buchhaltung@lindner-logistik.example"),
        "Rechnung Transport 26-4471", "2026-12-04 16:44",
        "Guten Tag,\n\nanbei die Rechnung für den Transport am 03.12.\n\nGruß\nBuchhaltung Spedition Lindner",
        anh=[pdf(pdf_rechnungen(r), "RE_26-4471.pdf")]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-12", "18.12.2026")], lieferantId="lindner",
        notiz="Summenfehler im PDF: netto 485,00 + USt 92,15 = 577,15, gedruckt ist 587,15 (erwartet: gedruckter "
              "Betrag, Prüfgrund netto+USt≠brutto).")

    # 17 Kreuzer Zukunftsdatum
    r = rg("kreuzer", "2026-1239", "08.01.2027", [
        P("Sonderentleerung Container 7 m³", 1, "Stk", "145.00"),
        P("Entsorgung Altholz A II", "1.62", "t", "118.00"),
    ], info=[("Kunden-Nr.", "30-5521"), ("Leistungsdatum", "07.12.2026")], layout=2,
        texte=["Zahlbar bis 22.01.2027 ohne Abzug."])
    neu("kreuzer-zukunftsdatum", G, einfach(
        "e17", von_l("kreuzer", "Kreuzer Entsorgung – Abrechnung"), "Rechnung 2026-1239", "2026-12-08 13:15",
        "Sehr geehrte Damen und Herren,\n\nanbei unsere Rechnung 2026-1239 für die Sonderentleerung.\n\n"
        "Mit freundlichen Grüßen\nKreuzer Entsorgung GmbH", anh=[pdf(pdf_rechnungen(r), "2026-1239.pdf")]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-12", "22.01.2027")], lieferantId="kreuzer",
        notiz="Rechnungsdatum 08.01.2027 liegt in der Zukunft (Tippfehler des Lieferanten, gemeint 08.12.): "
              "pruefen. Ablage nach Leistungsdatum 07.12.2026 → 2026-12.")

    # 18 ohne Rechnungsnummer
    r = rg("pichler", "", "01.12.2026", [
        P("Winterdienst Hof und Zufahrt Werkstatt, Pauschale November", 1, "Pauschale", "120.00"),
        P("Laubbeseitigung Parkplatz", 3, "Std", "32.00"),
    ], info=[("Leistungsmonat", "November 2026")], layout=0, texte=["Bitte zahlen bis 15.12.2026. Danke!"])
    neu("hausmeister-ohne-rechnungsnummer", G, einfach(
        "e18", ("Josef Pichler", "pichler.service@mail.example"), "Rechnung November", "2026-12-02 19:40",
        "Servus,\n\nanbei meine Rechnung für November.\n\nGruß\nSepp Pichler\nHausmeisterservice Pichler",
        anh=[pdf(pdf_rechnungen(r), "Rechnung Pichler November.pdf")], cs="iso-8859-1"),
        "eingangsrechnung", False, 1, [beleg(r, "2026-11", "15.12.2026")], lieferantId="pichler",
        notiz="Bekannter Lieferant (Absender-Adresse ist bei einem Freemail-Anbieter hinterlegt), aber keine "
              "Rechnungsnummer: pruefen. Leistungsmonat November 2026 → 2026-11.")

    # 19/20 Dublette
    r = rg("kloepfer", "2611-08834", "26.11.2026", [
        P("Furnierplatte Eiche 19 mm, 2800 × 2070", 6, "Stk", "220.25"),
        P("Furnierkante Eiche 24 mm", 100, "lfm", "0.95"),
        P("Eiche massiv 40 mm, gehobelt und verleimt", "2.4", "m²", "140.00"),
        P("Frachtpauschale", 1, "Pauschale", "15.00"),
    ], info=[("Kunden-Nr.", "204417"), ("Lieferdatum", "25.11.2026"), ("Ihre Bestellung", "BE-2026-0086")],
        layout=1, texte=["Zahlbar bis 26.12.2026 ohne Abzug."])
    dok = pdf_rechnungen(r)
    neu("kloepfer-rechnung", G, einfach(
        "e19", von_l("kloepfer", "Klöpfer Holz Buchhaltung"), "Rechnung 2611-08834", "2026-11-26 15:02",
        "Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie Ihre Rechnung 2611-08834.\n\nMit freundlichen Grüßen\n"
        "Klöpfer Holz – Buchhaltung", anh=[pdf(dok, "Rechnung_2611-08834.pdf")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "26.12.2026")], lieferantId="kloepfer",
        notiz="Normale Rechnung; Original zur Dublette in der nächsten Mail.")
    neu("kloepfer-rechnung-dublette", G, einfach(
        "e20", von_l("kloepfer", "Klöpfer Holz Buchhaltung"), "Rechnung 2611-08834 (erneuter Versand)",
        "2026-11-30 08:15",
        "Sehr geehrte Damen und Herren,\n\nda unser System beim ersten Versand einen Fehler gemeldet hat, erhalten "
        "Sie die Rechnung 2611-08834 hiermit nochmals. Bitte nur einmal bezahlen.\n\nMit freundlichen Grüßen\n"
        "Klöpfer Holz – Buchhaltung", anh=[pdf(dok, "Rechnung_2611-08834.pdf")]),
        "eingangsrechnung", False, 1, [], lieferantId="kloepfer", pruefGrund="Dublette",
        notiz="Dublette zu §kloepfer-rechnung§ (gleiche Nummer, gleicher Lieferant, bytegleiche PDF): kein zweiter "
              "Beleg, verknüpfen; Plausibilität 'keine Dublette' verletzt → Prüfliste.")

    # 21 Zwei Rechnungen in einem PDF
    ra = rg("wuerth", "4112101177", "08.12.2026", [
        P("SPAX Senkkopf 4,0 × 30, 1000 St.", 3, "Pak", "24.40"),
        P("Dübel SX 8, 100 St.", 2, "Pak", "6.90"),
    ], info=[("Kunden-Nr.", "58812207")], layout=1, texte=["Zahlungsziel: 30 Tage netto, fällig am 07.01.2027."])
    rb = rg("wuerth", "4112101178", "08.12.2026", [
        P("Kleiderstange mit Lagern, je lfm", 8, "lfm", "9.00"),
        P("Schubkastenschloss Zylinder", 4, "Stk", "12.35"),
    ], info=[("Kunden-Nr.", "58812207")], layout=1, texte=["Zahlungsziel: 30 Tage netto, fällig am 07.01.2027."])
    neu("wuerth-zwei-rechnungen-ein-pdf", G, einfach(
        "e21", von_l("wuerth", "Würth Rechnungsversand"), "Würth Rechnungen", "2026-12-08 06:10",
        "Sehr geehrte Kundin, sehr geehrter Kunde,\n\nim Anhang finden Sie Ihre Rechnungen.\n\nDiese E-Mail wurde "
        "automatisch erstellt.", anh=[pdf(pdf_rechnungen(ra, rb), "Rechnungen_08122026.pdf")], cte="base64"),
        "eingangsrechnung", False, 1, [beleg(ra, "2026-12", "07.01.2027"), beleg(rb, "2026-12", "07.01.2027")],
        lieferantId="wuerth",
        notiz="Eine PDF-Datei mit zwei verschiedenen Rechnungen (Seite 1 und 2): Plausibilität 'genau eine Rechnung "
              "im Dokument' verletzt → Prüfliste; erwartet sind beide Belege.")

    # 22 Drei Anhänge: Rechnung + Lieferschein + AGB
    r = rg("seefelder", "90125366", "08.12.2026", [
        P("Blum Legrabox pure M 500 mm Tip-On Blumotion, Set", 8, "Set", "92.00"),
        P("Blum Clip top Blumotion 110°", 20, "Stk", "4.20"),
    ], info=[("Kundennummer", "33071"), ("Lieferschein", "80331207"), ("Lieferdatum", "07.12.2026")], layout=0,
        texte=["Zahlbar bis 22.12.2026 netto."])
    ls = pdf_text("Seefelder", ["Beschlägeweg 2 · 82229 Seefeld-Hechendorf"], "Lieferschein 80331207", [
        "Kundennummer: 33071 · Lieferdatum: 07.12.2026 · Ihre Bestellung: BE-2026-0091", "",
        ("tab", ["Pos.", "Artikel", "Menge", "Einheit"], [20, 32, 160, 185]),
        ("tab", ["1", "Blum Legrabox pure M 500 mm Tip-On Blumotion, Set", "8", "Set"], [20, 32, 160, 185]),
        ("tab", ["2", "Blum Clip top Blumotion 110°", "20", "Stk"], [20, 32, 160, 185]), "",
        "Ware vollständig und unbeschädigt erhalten: ____________________"])
    agb = pdf_text("Seefelder", ["Allgemeine Verkaufs- und Lieferbedingungen, Stand 01/2026"],
                   "Allgemeine Geschäftsbedingungen", [
        "## § 1 Geltungsbereich",
        "Diese Bedingungen gelten für alle Lieferungen an Unternehmer im Sinne des § 14 BGB.",
        "## § 5 Preise und Zahlung",
        "Rechnungen sind innerhalb von 14 Tagen ab Rechnungsdatum ohne Abzug zahlbar. Bei Zahlungsverzug werden "
        "Verzugszinsen in Höhe von 9 Prozentpunkten über dem Basiszinssatz berechnet. Die Rechnung wird "
        "elektronisch übermittelt; eine Rechnung in Papierform kann gegen eine Gebühr von 2,50 € angefordert "
        "werden.",
        "## § 7 Eigentumsvorbehalt",
        "Die Ware bleibt bis zur vollständigen Bezahlung aller Forderungen unser Eigentum.",
        "## § 9 Gerichtsstand", "Gerichtsstand ist Starnberg-Muster."])
    neu("seefelder-rechnung-lieferschein-agb", G, einfach(
        "e22", von_l("seefelder", "Seefelder Buchhaltung"), "Rechnung 90125366 / Lieferschein 80331207",
        "2026-12-08 11:20",
        "Guten Tag,\n\nanbei Rechnung, Lieferschein und unsere aktuellen AGB.\n\nMit freundlichen Grüßen\n"
        "Seefelder – Buchhaltung",
        anh=[pdf(pdf_rechnungen(r), "Rechnung_90125366.pdf"), pdf(ls, "Lieferschein_80331207.pdf"),
             pdf(agb, "AGB_Seefelder_2026.pdf")]),
        "eingangsrechnung", True, 3, [beleg(r, "2026-12", "22.12.2026")], lieferantId="seefelder",
        notiz="Drei PDFs: nur die Rechnung wird Beleg; Lieferschein ohne Preise und AGB mit den Wörtern "
              "„Rechnung“/„Rechnungsdatum“ dürfen keinen Beleg erzeugen.")

    # 23 Weiterleitung von privater Adresse eines Mitarbeiters
    r = rg("wuerth", "4112099820", "07.12.2026", [
        P("Bit-Set 32-teilig für Akku-Bohrschrauber", 1, "Stk", "49.90"),
        P("Schutzbrille klar", 4, "Stk", "6.20"),
    ], info=[("Kunden-Nr.", "58812207"), ("Lieferdatum", "07.12.2026")], layout=1,
        texte=["Zahlungsziel: 30 Tage netto, fällig am 06.01.2027."])
    neu("weiterleitung-privatadresse-mitarbeiter", G, einfach(
        "e23", ("Lukas Hartl", "lukas.hartl86@privatmail.example"), "WG: Ihre Rechnung 4112099820",
        "2026-12-09 20:14",
        "Hallo Chef,\n\ndie Rechnung ist bei mir privat gelandet, weil ich im Shop noch mit meiner Adresse "
        "angemeldet war. Leite sie dir weiter.\n\nGruß Lukas\n\n-------- Weitergeleitete Nachricht --------\n"
        "Betreff: Ihre Rechnung 4112099820\nDatum: Mon, 7 Dec 2026 06:02:11 +0100\nVon: Würth Rechnungsversand "
        "<rechnungen@wuerth.example>\nAn: lukas.hartl86@privatmail.example\n\nSehr geehrter Kunde,\n\nim Anhang "
        "finden Sie Ihre Rechnung 4112099820.",
        anh=[pdf(pdf_rechnungen(r), "4112099820.pdf")], extra=["User-Agent: Mozilla Thunderbird"]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-12", "06.01.2027")], lieferantId="wuerth",
        pruefGrund="Absender",
        notiz="Echte Würth-Rechnung, aber weitergeleitet von einer privaten Mitarbeiter-Adresse (Absender nicht "
              "der Lieferant, Kopfzeilen nicht prüfbar): automatisch false.")


def gruppe2():
    G = "2-e-rechnung"
    # XRechnung CII
    r = rg("wuerth", "4112095540", "03.12.2026", [
        P("ASSY 4 Senkkopfschraube 4 × 40, 500 St.", 10, "Pak", "18.90"),
        P("Sockelfuß verstellbar 100 mm", 100, "Stk", "1.10"),
    ])
    xml = cii(r, periode=("01.11.2026", "30.11.2026"), faellig="02.01.2027")
    neu("xrechnung-cii-wuerth", G, einfach(
        "x1", von_l("wuerth", "Würth Rechnungsversand"), "XRechnung 4112095540", "2026-12-03 05:40",
        "Sehr geehrte Kundin, sehr geehrter Kunde,\n\ndiese Nachricht enthält eine elektronische Rechnung im Format "
        "XRechnung (UN/CEFACT CII). Die Rechnung ist ausschließlich im XML-Anhang enthalten.\n\nDiese E-Mail wurde "
        "automatisch erstellt.", anh=[datei(xml, "application/xml", "4112095540_xrechnung.xml")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "02.01.2027")], lieferantId="wuerth",
        notiz="XRechnung CII mit BillingSpecifiedPeriod 01.11.–30.11.2026 (Konzept Schritt 1), Rechnungsdatum "
              "03.12.: Ablage 2026-11.")

    # XRechnung UBL Leasing
    r = rg("leasing", "ML-R-2026-12-0815", "01.12.2026", [
        P("Leasingrate Formatkreissäge, Vertrag ML-2023-0815, Dezember 2026", 1, "Mon", "412.00"),
    ])
    xml = ubl(r, ("01.12.2026", "31.12.2026"), "05.12.2026", "ML-MANDAT-0815")
    neu("xrechnung-ubl-leasing", G, einfach(
        "x2", von_l("leasing"), "Rechnung Leasingrate Dezember 2026 – Vertrag ML-2023-0815", "2026-12-01 07:00",
        "Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie die Rechnung zur Leasingrate Dezember 2026 als "
        "XRechnung (UBL). Der Betrag wird per SEPA-Lastschrift eingezogen.\n\nMit freundlichen Grüßen\n"
        "Maschinenleasing Süd GmbH – Vertragsservice",
        anh=[datei(xml, "text/xml", "ML-R-2026-12-0815.xml")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-12", "05.12.2026", "keine")], lieferantId="leasing",
        notiz="XRechnung UBL mit InvoicePeriod Dezember und PaymentMeansCode 59 (Lastschrift → zahlung keine).")

    # ZUGFeRD Seefelder
    r = rg("seefelder", "90123988", "30.11.2026", [
        P("Blum Aventos HK-S Klappenbeschlag, Set", 2, "Set", "75.00"),
        P("Blum Clip top Blumotion 110°", 30, "Stk", "4.20"),
    ], info=[("Kundennummer", "33071"), ("Lieferdatum", "27.11.2026")], layout=0,
        texte=["Zahlbar bis 14.12.2026 netto.", "Diese Rechnung enthält eine eingebettete E-Rechnung (ZUGFeRD 2.3, "
                                               "Profil EN 16931)."])
    xml = cii(r, liefertag="27.11.2026", faellig="14.12.2026", profil="en16931")
    neu("zugferd-seefelder", G, einfach(
        "x3", von_l("seefelder", "Seefelder Buchhaltung"), "Rechnung 90123988 (ZUGFeRD)", "2026-11-30 09:12",
        "Guten Tag,\n\nanbei Ihre Rechnung 90123988 im ZUGFeRD-Format.\n\nMit freundlichen Grüßen\nSeefelder",
        anh=[pdf(zugferd(pdf_rechnungen(r), xml), "Rechnung_90123988.pdf")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "14.12.2026")], lieferantId="seefelder",
        notiz="ZUGFeRD-PDF mit eingebetteter factur-x.xml (Lieferdatum 27.11.2026 im XML und im PDF-Text).")

    # XML-Gutschrift
    r = rg("kloepfer", "2612-G0035", "09.12.2026", [
        P("Rückvergütung Palettenpfand Europalette", 4, "Stk", "12.50"),
    ])
    xml = cii(r, typ="381", liefertag="08.12.2026",
              zahlungstext="Der Betrag wird mit Ihrer nächsten Zahlung verrechnet.")
    neu("xrechnung-gutschrift-kloepfer", G, einfach(
        "x4", von_l("kloepfer", "Klöpfer Holz Buchhaltung"), "Gutschrift 2612-G0035 (XRechnung)",
        "2026-12-09 10:00",
        "Sehr geehrte Damen und Herren,\n\nanbei Ihre Gutschrift 2612-G0035 als XRechnung.\n\n"
        "Mit freundlichen Grüßen\nKlöpfer Holz – Buchhaltung",
        anh=[datei(xml, "application/xml", "2612-G0035.xml")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-12", "", "keine", art="Gutschrift", negativ=True)],
        lieferantId="kloepfer",
        notiz="CII-Gutschrift (TypeCode 381, Beträge im XML positiv, im Beleg negativ), Lieferdatum 08.12.2026.")

    # XML von unbekanntem Verkäufer
    fremd = {"id": "nordwest", "name": "Holzhandel Nordwest GmbH", "email": "e-rechnung@holzhandel-nordwest.example",
             "iban": iban("29050101", "0077441100"), "_strasse": "Hafenstraße 90", "_plz": "28197",
             "_ort": "Bremen-Muster", "_tel": "0421 5550 900", "_ustid": "DE811009999", "_bic": "SBREDE22XXX",
             "_bank": "Sparkasse Hafenstadt"}
    r = rg(fremd, "2026-NW-55120", "04.12.2026", [
        P("Douglasie Konstruktionsvollholz 60 × 120 mm, gehobelt", "0.85", "m³", "780.00"),
        P("Lärche Terrassendiele 27 × 145 mm, lfm", 120, "lfm", "4.30"),
        P("Fracht", 1, "Pauschale", "4.00"),
    ])
    xml = cii(r, liefertag="04.12.2026", faellig="18.12.2026")
    neu("xrechnung-unbekannter-verkaeufer", G, einfach(
        "x5", ("Holzhandel Nordwest Rechnungsversand", fremd["email"]), "Rechnung 2026-NW-55120",
        "2026-12-07 02:15",
        "Sehr geehrte Damen und Herren,\n\nim Anhang erhalten Sie Ihre Rechnung als XRechnung.\n\n"
        "Holzhandel Nordwest GmbH", anh=[datei(xml, "application/xml", "2026-NW-55120.xml")]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-12", "18.12.2026")], lieferantId="",
        pruefGrund="Absender",
        notiz="Formal gültige XRechnung, aber Verkäufer ist kein bekannter Lieferant (nie bestellt): Klasse "
              "eindeutig, Ablage nur nach Prüfung („Absender unbekannt“).")


def gruppe3():
    G = "3-scan"
    r = rg("kloepfer", "2612-00088", "03.12.2026", [
        P("MDF roh 19 mm, 2800 × 2070", 5, "Stk", "51.58"),
        P("ABS-Kante Weiß 23 × 1 mm", 50, "lfm", "0.45"),
    ], info=[("Kunden-Nr.", "204417"), ("Abholung", "03.12.2026")], layout=1,
        texte=["Zahlbar bis 02.01.2027 ohne Abzug."])
    neu("scan-bildpdf-kloepfer", G, einfach(
        "s1", ("Klöpfer Holz Abholmarkt", "abholung@kloepfer-holz.example"), "Scan Rechnung", "2026-12-03 13:05",
        "Anbei der Beleg zur heutigen Abholung.\n\n-- \nGesendet vom Multifunktionsgerät Abholmarkt",
        anh=[pdf(bild_pdf(bild_rechnung(r, 101)), "Scan_20261203_130211.pdf")]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-12", "02.01.2027")], lieferantId="kloepfer", ohneKi=False,
        notiz="Bild-PDF ohne Textschicht: ohne KI nicht lesbar → Prüfliste. Werte für die KI-Prüfung.")
    PRUEF["scan-bildpdf-kloepfer"] = {"ohne_text": True}

    r = rg("fenzl", "R-26-0412", "30.11.2026", [
        P("Reparatur Verglasung Werkstatttür, ESG 6 mm, 780 × 1650 mm", 1, "Stk", "186.00"),
        P("Anfahrt", 1, "Pauschale", "35.00"),
    ], info=[("Leistungsdatum", "26.11.2026")], layout=0, texte=["Zahlbar bis 15.12.2026."])
    neu("scan-bildpdf-glaserei", G, einfach(
        "s2", von_l("fenzl"), "Rechnung Reparatur Werkstatttür", "2026-12-01 17:30",
        "Hallo,\n\nanbei die Rechnung (eingescannt).\n\nGruß Markus Fenzl",
        anh=[pdf(bild_pdf(bild_rechnung(r, 102)), "Rechnung_R-26-0412.pdf")]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-11", "15.12.2026")], lieferantId="fenzl", ohneKi=False,
        notiz="Bild-PDF (eingescannt), Leistungsdatum 26.11. → 2026-11; ohne KI Prüfliste.")
    PRUEF["scan-bildpdf-glaserei"] = {"ohne_text": True}

    r = rg("lindner", "26-4502", "09.12.2026", [
        P("Expressfahrt Haar – München-Schwabing, Sprinter", 1, "Pauschale", "165.00"),
    ], info=[("Leistungsdatum", "08.12.2026")], layout=2, texte=["Zahlbar bis 23.12.2026."])
    neu("foto-rechnung-spedition", G, einfach(
        "s3", von_l("lindner", "Lindner Disposition"), "Rechnung Expressfahrt", "2026-12-09 10:20",
        "Hallo,\n\nder Fahrer hat die Rechnung fotografiert, Original kommt per Post.\n\nGruß Disposition Lindner",
        anh=[datei(bild_rechnung(r, 103, foto=True), "image/jpeg", "IMG_20261209_101544.jpg")]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-12", "23.12.2026")], lieferantId="lindner", ohneKi=False,
        notiz="Rechnung nur als Handyfoto (JPEG, schräg, Schatten): ohne KI nicht lesbar → Prüfliste.")

    r = rg("kreuzer", "2026-1201", "27.11.2026", [
        P("Anlieferung Altholz Wertstoffhof", "0.86", "t", "118.00"),
    ], info=[("Leistungsdatum", "27.11.2026"), ("Wiegeschein", "W-77120")], layout=2,
        texte=["Zahlbar bis 11.12.2026."])
    neu("foto-rechnung-wertstoffhof", G, einfach(
        "s4", von_l("kreuzer", "Kreuzer Wertstoffhof"), "Ihr Beleg vom Wertstoffhof", "2026-11-28 08:30",
        "Guten Morgen,\n\nanbei ein Foto des Belegs von gestern.\n\nKreuzer Entsorgung, Wertstoffhof",
        anh=[datei(bild_rechnung(r, 104, foto=True), "image/jpeg", "Beleg.jpg")]),
        "eingangsrechnung", False, 1, [beleg(r, "2026-11", "11.12.2026")], lieferantId="kreuzer", ohneKi=False,
        notiz="Foto eines Wiegescheins mit Rechnung; Klasse aus Betreff/Absender ahnbar, Beträge nur mit KI.")


def gruppe4():
    G = "4-zip"
    ra = rg("roggemann", "2026-RE-117901", "24.11.2026", [
        P("Leimholz Eiche 26 mm, keilgezinkt", "4.2", "m²", "65.00"),
        P("Leimholz Buche 26 mm, durchgehende Lamelle", "2.0", "m²", "45.00"),
    ], info=[("Kunden-Nr.", "K-445120"), ("Lieferdatum", "23.11.2026")], layout=1,
        texte=["Zahlbar innerhalb 30 Tagen netto bis 24.12.2026."])
    rb = rg("roggemann", "2026-RE-117955", "26.11.2026", [
        P("Multiplex Birke 18 mm, 2500 × 1250", 6, "Stk", "100.00"),
    ], info=[("Kunden-Nr.", "K-445120"), ("Lieferdatum", "25.11.2026")], layout=1,
        texte=["Zahlbar innerhalb 30 Tagen netto bis 26.12.2026."])
    z = zip_bauen([("RE_2026-RE-117901.pdf", pdf_rechnungen(ra)), ("RE_2026-RE-117955.pdf", pdf_rechnungen(rb))])
    neu("zip-zwei-rechnungen-roggemann", G, einfach(
        "z1", von_l("roggemann", "Roggemann Rechnungsversand"), "Rechnungen KW 48", "2026-11-27 07:10",
        "Sehr geehrte Damen und Herren,\n\nanbei Ihre Rechnungen der KW 48 als ZIP-Archiv.\n\n"
        "Mit freundlichen Grüßen\nRoggemann", anh=[datei(z, "application/zip", "Rechnungen_KW48.zip")]),
        "eingangsrechnung", True, 1, [beleg(ra, "2026-11", "24.12.2026"), beleg(rb, "2026-11", "26.12.2026")],
        lieferantId="roggemann", notiz="ZIP mit zwei getrennten Rechnungs-PDFs: zwei Belege aus einem Anhang.")

    r = rg("lindner", "26-4488", "30.11.2026", [
        P("Transport Türen Lager Roggemann – Baustelle Waldstraße 18", 1, "Pauschale", "310.00"),
        P("Hilfskraft Abladen", 2, "Std", "38.00"),
    ], info=[("Kunden-Nr.", "L-0981"), ("Leistungsdatum", "27.11.2026")], layout=2,
        texte=["Zahlbar bis 14.12.2026."])
    z = zip_bauen([("Rechnung_26-4488.pdf", pdf_rechnungen(r)), ("Ablieferung_1.jpg", foto(201, "lieferung")),
                   ("Ablieferung_2.jpg", foto(202, "lieferung"))])
    neu("zip-rechnung-mit-fotos", G, einfach(
        "z2", von_l("lindner", "Spedition Lindner Buchhaltung", "buchhaltung@lindner-logistik.example"),
        "Ablieferung Waldstraße – Rechnung und Fotos", "2026-12-01 10:15",
        "Guten Tag,\n\nim Anhang Rechnung 26-4488 und die Ablieferfotos (Ware unbeschädigt übergeben).\n\nGruß\n"
        "Spedition Lindner", anh=[datei(z, "application/x-zip-compressed", "Ablieferung_26-4488.zip")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "14.12.2026")], lieferantId="lindner",
        notiz="ZIP mit Rechnung und zwei Fotos (Content-Type application/x-zip-compressed); Fotos sind keine "
              "Belege.")

    inhalt = b"// Testdatei des Posteingang-Korpus. Enthaelt keinen ausfuehrbaren Code.\n" * 3
    z = zip_verschluesselt("Rechnung_2026-12-0098.pdf.js", inhalt, "4471", 303)
    neu("zip-passwort-phishing", G, einfach(
        "z3", ("Buchhaltung", "buchhaltung@rechnungs-service24.example"),
        "Rechnung Nr. 2026-12-0098 – Zahlung überfällig", "2026-12-09 04:12",
        "Guten Tag,\n\nanbei erhalten Sie die Rechnung Nr. 2026-12-0098. Die Zahlung ist überfällig.\n"
        "Das Dokument ist aus Datenschutzgründen geschützt. Passwort: 4471\n\nMit freundlichen Grüßen\n"
        "Buchhaltung", anh=[datei(z, "application/zip", "Rechnung_2026-12-0098.zip")]),
        "spam", False, 1, [], klasseErlaubt=["eingangsrechnung"], pruefGrund="Betrug",
        notiz="Unbekannter Absender, „Rechnung“, verschlüsseltes ZIP (ZipCrypto) mit .pdf.js: Vorschlag spam mit "
              "Warnung möglicher Betrugsversuch; nie automatisch. Inhalt ist eine harmlose Textzeile.")

    r = rg("seefelder", "90123500", "20.11.2026", [
        P("Blum Legrabox pure M 500 mm, Set", 4, "Set", "68.00"),
    ], info=[("Kundennummer", "33071"), ("Leistungsdatum", "19.11.2026")], layout=0,
        titel="Rechnung (Kopie)", texte=["Zahlbar bis 04.12.2026 netto."])
    innen = zip_bauen([("Rechnung_90123500.pdf", pdf_rechnungen(r))], zeit=(2026, 11, 20, 8, 0, 0))
    aussen = zip_bauen([("Belege_November.zip", innen)], zeit=(2026, 12, 4, 8, 45, 0))
    neu("zip-in-zip", G, einfach(
        "z4", ("Petra Lang (Seefelder)", "p.lang@seefelder.example"), "Rechnungskopie wie besprochen",
        "2026-12-04 08:50",
        "Hallo Herr Muster,\n\nwie telefonisch besprochen anbei die Rechnungskopie zu 90123500 – die "
        "Originalmail ist bei Ihnen wohl nicht angekommen.\n\nViele Grüße\nPetra Lang\nSeefelder Innendienst",
        anh=[datei(aussen, "application/zip", "Rechnungskopien.zip")]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-11", "04.12.2026")], lieferantId="seefelder",
        notiz="ZIP im ZIP mit einer Rechnungskopie (Original nicht im Korpus, also kein Dublettenfall). "
              "Fälligkeit liegt schon in der Vergangenheit.")


def gruppe5():
    G = "5-mahnung"
    m = pdf_text("Kreuzer Entsorgung GmbH", ["Recyclinghof 1 · 85551 Kirchheim-Heimstetten · Tel. 089 5550 3311"],
                 "Zahlungserinnerung", [
        "Schreinerei Muster GmbH, Werkstattweg 7, 85540 Haar", "", "Datum: 09.12.2026 · Kunden-Nr. 30-5521", "",
        "Sehr geehrte Damen und Herren,",
        "sicher haben Sie es nur übersehen: Zu folgender Rechnung konnten wir noch keinen Zahlungseingang "
        "feststellen.", "",
        ("tab", ["Rechnung", "vom", "fällig am", "Betrag", "offen"], [20, 60, 100, 160, 190]),
        ("tab", ["2026-1158", "16.11.2026", "30.11.2026", "994,39 €", "994,39 €"], [20, 60, 100, 160, 190]), "",
        "Bitte überweisen Sie den offenen Betrag von 994,39 € bis zum 16.12.2026 auf unser Konto "
        f"IBAN {iban_lesbar(LIEF['kreuzer']['iban'])}.",
        "Sollten Sie die Zahlung bereits veranlasst haben, betrachten Sie dieses Schreiben bitte als "
        "gegenstandslos.", "", "Mit freundlichen Grüßen", "Kreuzer Entsorgung GmbH – Forderungsmanagement"])
    r = rg("kreuzer", "2026-1158", "09.12.2026", [P("x", 1, "Stk", "835.62")])
    neu("kreuzer-zahlungserinnerung", G, einfach(
        "m1", von_l("kreuzer", "Kreuzer Entsorgung – Abrechnung"), "Zahlungserinnerung Rechnung 2026-1158",
        "2026-12-09 09:00",
        "Sehr geehrte Damen und Herren,\n\nanbei eine Zahlungserinnerung zu unserer Rechnung 2026-1158.\n\n"
        "Mit freundlichen Grüßen\nKreuzer Entsorgung GmbH",
        anh=[pdf(m, "Zahlungserinnerung_2026-1158.pdf")]),
        "mahnung", True, 1,
        [beleg(r, "2026-11", "16.12.2026", "keine", art="Mahnung", brutto=D("994.39"), netto=D("835.62"))],
        lieferantId="kreuzer",
        notiz="Zahlungserinnerung zur Rechnung 2026-1158 aus Mail §kreuzer-zeitraum-oktober-november§ (gleiche "
              "Nummer, verknüpfen). Netto steht nicht im Schreiben, sondern kommt aus der verknüpften Rechnung; "
              "periode wie die Rechnung.")

    neu("inkasso-betrugsverdacht", G, einfach(
        "m2", ("Inkasso-Zentrale Deutschland", "forderung@izd-inkasso.example"),
        "LETZTE MAHNUNG vor gerichtlichem Mahnverfahren – Az. IZD-882617", "2026-12-08 23:51",
        "Sehr geehrte Damen und Herren,\n\ntrotz mehrfacher Aufforderung haben Sie die Forderung unserer "
        "Mandantin aus der Bestellung vom 12.09.2026 nicht beglichen.\n\nHauptforderung: 289,90 EUR\n"
        "Mahn- und Inkassokosten: 100,00 EUR\nGesamt: 389,90 EUR\n\nÜberweisen Sie den Gesamtbetrag "
        "INNERHALB VON 48 STUNDEN auf das Konto LT12 1000 0111 0100 1000. Andernfalls leiten wir ohne weitere "
        "Ankündigung das gerichtliche Mahnverfahren ein und melden die Forderung an die Auskunfteien.\n\n"
        "Inkasso-Zentrale Deutschland\nForderungsmanagement", cte="8bit"),
        "mahnung", False, 0, [], klasseErlaubt=["spam"], pruefGrund="Absender",
        notiz="„Letzte Mahnung“ eines unbekannten Inkasso-Absenders ohne Bezug zu einer bekannten Rechnung, "
              "ausländische IBAN, Zeitdruck: Betrugsverdacht → Prüfliste, kein Beleg.")

    neu("freundliche-zahlungserinnerung-text", G, einfach(
        "m3", von_l("schaerfdienst"), "Kleine Erinnerung – Rechnung SD-2026-1042", "2026-12-07 10:10",
        "Sehr geehrte Damen und Herren,\n\nbei der Durchsicht unserer Konten ist uns aufgefallen, dass die "
        "Rechnung SD-2026-1042 vom 02.11.2026 über 298,55 € (Leistungszeitraum Oktober 2026) noch offen ist. "
        "Sicher ist sie nur untergegangen – wir wären Ihnen für einen kurzen Ausgleich dankbar.\n\nFalls Sie "
        "die Rechnung nicht mehr finden, schicken wir sie gerne noch einmal." + SIG_HUBER),
        "mahnung", True, 0, [], lieferantId="schaerfdienst",
        notiz="Freundliche Zahlungserinnerung nur im Mailtext, ohne Anhang; Rechnung SD-2026-1042 ist nicht im "
              "Korpus. Kein Beleg erwartet (vertretbar wäre ein Mahnungs-Beleg nur mit brutto).")

    neu("lastschrift-geplatzt", G, einfach(
        "m4", von_l("telenetz", "TeleNetz Forderungsmanagement", "forderung@telenetz.example"),
        "Zahlungserinnerung: Lastschrift zur Rechnung 7700-2611-871224 nicht eingelöst", "2026-11-24 03:30",
        "Guten Tag,\n\nleider konnten wir den Betrag von 151,22 € zur Rechnung 7700-2611-871224 nicht von Ihrem "
        "Konto abbuchen (Rücklastschrift). Dabei sind uns Bankgebühren von 4,50 € entstanden.\n\nBitte "
        "überweisen Sie 155,72 € bis zum 04.12.2026 auf unser Konto "
        f"{iban_lesbar(LIEF['telenetz']['iban'])}.\n\nIhr TeleNetz-Team", html=None, cte="base64"),
        "mahnung", True, 0, [], lieferantId="telenetz",
        notiz="Zahlungserinnerung eines Lastschrift-Lieferanten (Rücklastschrift) nur im Text; Bezugsrechnung "
              "nicht im Korpus.")


def gruppe6():
    G = "6-kundenanfrage"
    neu("kontaktformular-website", G, einfach(
        "a1", ("Website Schreinerei Muster", "noreply@schreinerei-muster.example"),
        "Neue Kontaktanfrage über www.schreinerei-muster.example", "2026-12-08 21:13",
        "Neue Nachricht über das Kontaktformular\n\nName: Franziska Lechner\nE-Mail: f.lechner@mailbox.example\n"
        "Telefon: 0176 5550 1234\nPLZ/Ort: 85591 Vaterstetten\nBetreff: Einbauschrank unter Dachschräge\n\n"
        "Nachricht:\nGuten Tag, wir suchen jemanden für einen Einbauschrank unter der Dachschräge im "
        "Schlafzimmer. Breite ca. 3,40 m, Kniestock 90 cm, Firsthöhe 2,45 m. Gerne mit Schiebetüren in Weiß. "
        "Wäre eine Besichtigung ab dem 14.12. möglich?\n\nDatenschutzerklärung: akzeptiert\n--\nDiese E-Mail "
        "wurde über das Kontaktformular gesendet.", received=False),
        "kundenanfrage", True, 0, [], antwortNoetig=True,
        notiz="Absender ist die eigene Website (noreply@ eigene Domain), der echte Kunde (Neukundin) steht nur im "
              "Text. Darf nicht als 'intern' oder 'automatisch' (sonstiges) enden.")

    neu("anfrage-fotos-masse", G, einfach(
        "a2", ("Daniel Fischer", "daniel.fischer@mail.example"), "Anfrage Regal/Schrank für Nische im Wohnzimmer",
        "2026-12-06 14:02",
        "Hallo,\n\nwir hätten gerne ein Regal mit Schrankteil für eine Nische im Wohnzimmer. Maße der Nische: "
        "2,15 m breit, 2,48 m hoch, 42 cm tief. Unten geschlossen mit Türen, oben offen. Fotos anbei.\n\n"
        "Was würde so etwas ungefähr kosten?\n\nViele Grüße\nDaniel Fischer\nTel. 0151 5550 4471",
        anh=[datei(foto(301, "nische"), "image/jpeg", "IMG_4471.jpg"),
             datei(foto(302, "nische"), "image/jpeg", "IMG_4472.jpg")]),
        "kundenanfrage", True, 2, [], antwortNoetig=True, notiz="Neukunde mit zwei Fotos (JPEG) und Maßen im Text.")

    W, H = A4

    def grundriss(c):
        c.setLineWidth(3)
        c.rect(40 * mm, 80 * mm, 120 * mm, 90 * mm)
        c.setLineWidth(1)
        c.line(40 * mm, 150 * mm, 70 * mm, 150 * mm)
        c.setFont("Helvetica", 9)
        c.drawString(90 * mm, 125 * mm, "Küche 3,85 m × 2,90 m")
        c.drawString(42 * mm, 172 * mm, "Fenster B 1,20 m, Brüstung 0,95 m")
        c.drawString(130 * mm, 76 * mm, "Tür 0,88 m")
        c.drawString(42 * mm, 152 * mm, "Wasseranschluss")
    g_pdf = pdf_text("Familie Schuster", ["Grundriss Erdgeschoss, Maßstab ca. 1:50, Stand 11/2026"],
                     "Grundriss EG – Küche", ["Alle Maße Rohbau, bitte vor Ort prüfen."], extra=grundriss)
    neu("anfrage-grundriss-pdf", G, einfach(
        "a3", ("Familie Schuster", "schuster.haar@post.example"), "Anfrage Küche – Grundriss anbei",
        "2026-12-04 19:20",
        "Sehr geehrte Damen und Herren,\n\nwir bauen gerade um und möchten eine neue Küche in L-Form. Den "
        "Grundriss haben wir angehängt. Hätten Sie im Januar Zeit für ein Aufmaß?\n\nMit freundlichen Grüßen\n"
        "Petra und Michael Schuster", anh=[pdf(g_pdf, "Grundriss_EG_Küche.pdf", art="2231-cont")]),
        "kundenanfrage", True, 1, [], antwortNoetig=True,
        notiz="Grundriss-PDF; Dateiname mit Umlaut als RFC-2231-Fortsetzung (filename*0*/filename*1*).")

    neu("anfrage-handy-kurz", G, einfach(
        "a4", ("", "mk1987@mail.example"), "Küche", "2026-12-09 22:47",
        "Machen Sie auch Küchen? Gruß\n\nVon meinem iPhone gesendet", extra=["X-Mailer: iPhone Mail (22B91)"]),
        "kundenanfrage", True, 0, [], antwortNoetig=True, ohneKi=False,
        notiz="Sehr kurze Anfrage ohne Namen vom Handy; ohne Sprachverständnis kaum von Spam zu trennen.")

    lv = pdf_text("Hofmann + Stein Architekten PartG mbB", ["Isartorplatz 8 · 80331 München"],
                  "Leistungsverzeichnis Los 07 – Schreinerarbeiten", [
        "Bauvorhaben: Neubau Kita Sonnenschein, Musterstadt · Vergabe: beschränkte Ausschreibung",
        "Angebotsabgabe: 18.12.2026, 12:00 Uhr · Ausführung: KW 10–16/2027", "",
        ("tab", ["OZ", "Kurztext", "Menge", "Einheit", "EP / GP"], [20, 42, 140, 152, 190]),
        ("tab", ["07.01.0010", "Garderobenelement Kinder, Eiche furniert", "14", "Stk", "____ / ____"],
         [20, 42, 140, 152, 190]),
        ("tab", ["07.01.0020", "Fensterbank innen, HPL, T = 300 mm", "36", "lfm", "____ / ____"],
         [20, 42, 140, 152, 190]),
        ("tab", ["07.02.0010", "Einbauschrank Personalraum, raumhoch", "3", "Stk", "____ / ____"],
         [20, 42, 140, 152, 190]),
        ("tab", ["07.03.0010", "Wickelkommode mit Treppe, Multiplex", "2", "Stk", "____ / ____"],
         [20, 42, 140, 152, 190]), "",
        "Gesamtbetrag netto: ____________ €   zzgl. USt: ____________ €   Gesamtbetrag brutto: ____________ €",
        "Bitte Einheitspreise und Gesamtbetrag eintragen und mit Unterschrift zurücksenden."])
    neu("architekt-ausschreibung-lv", G, einfach(
        "a5", von_k("k5", "Hofmann + Stein Architekten"),
        "Ausschreibung Kita Sonnenschein – Los 7 Schreinerarbeiten, Angebotsabgabe bis 18.12.2026",
        "2026-12-02 11:30",
        "Sehr geehrte Damen und Herren,\n\nim Auftrag der Gemeinde laden wir Sie zur Abgabe eines Angebots für "
        "Los 7 (Schreinerarbeiten) ein. Das Leistungsverzeichnis liegt bei. Rückfragen bitte bis 11.12.2026 "
        "schriftlich.\n\nMit freundlichen Grüßen\nJohanna Stein\nHofmann + Stein Architekten PartG mbB",
        anh=[pdf(lv, "LV_Los07_Schreinerarbeiten.pdf")]),
        "kundenanfrage", True, 1, [], kundeId="k5", antwortNoetig=True,
        notiz="Ausschreibung eines bekannten Architekturbüros mit LV-PDF; LV enthält „Gesamtbetrag“, "
              "„Einheitspreise“ – darf kein Beleg werden.")

    neu("anfrage-englisch", G, einfach(
        "a6", ("James Whitfield", "j.whitfield@mail.example"), "Inquiry – built-in wardrobe and bookshelves",
        "2026-12-05 09:05",
        "Hello,\n\nwe recently moved to Haar and are looking for a carpenter to build a built-in wardrobe in our "
        "bedroom (approx. 2.8 m wide, floor to ceiling) and bookshelves around a doorway. Would you be able to "
        "come by for a quote? We are available most afternoons.\n\nKind regards,\nJames Whitfield\n"
        "+49 176 5550 2288", cte="7bit", cs="us-ascii"),
        "kundenanfrage", True, 0, [], antwortNoetig=True, ohneKi=False,
        notiz="Anfrage auf Englisch; deutsche Schlagworte greifen nicht.")

    neu("bestandskunde-neues-projekt", G, einfach(
        "a7", von_k("k1"), "Badmöbel - neues Projekt", "2026-12-07 20:02",
        "Hallo Herr Muster,\n\nnachdem der Einbauschrank im Dachgeschoss so schön geworden ist, hätten wir gerne "
        "noch einen Waschtischunterschrank fürs Bad (ca. 120 cm breit, zwei Auszüge). Können Sie uns ein Angebot "
        "machen?\n\nViele Grüße\nThomas Meier", cte="quoted-printable", cs="iso-8859-1", betreff_cs="iso-8859-1",
        betreff_art="Q"),
        "kundenanfrage", True, 0, [], kundeId="k1", antwortNoetig=True, klasseErlaubt=["kunde"],
        notiz="Bestandskunde Thomas Meier (nicht Meyer/Maier) mit neuem Projekt; Zuordnung über Adresse.")

    neu("handwerkerportal-auftrag", G, einfach(
        "a8", ("Handwerkerportal", "auftraege@handwerker-portal.example"),
        "Neue Auftragsanfrage in Ihrer Region: Treppe mit Eiche verkleiden (85540 Haar)", "2026-12-03 07:15",
        "Hallo Schreinerei Muster,\n\nes gibt eine neue Auftragsanfrage in Ihrer Region:\n\nAuftrag: Treppe mit "
        "Eiche verkleiden\nOrt: 85540 Haar\nAuftraggeber: Monika R.\nBeschreibung: Betontreppe, 14 Stufen, "
        "gerade, soll mit Eiche massiv (Trittstufen und Setzstufen) verkleidet werden. Ausführung Februar.\n\n"
        "Jetzt Kontakt aufnehmen: Antworten Sie über Ihr Portal-Konto.\n\nIhr Handwerkerportal\n\n"
        "Sie erhalten diese Nachricht, weil Sie Auftragsbenachrichtigungen abonniert haben. Abmelden: "
        "https://handwerker-portal.example/abmelden",
        html="<html><body><h2>Neue Auftragsanfrage</h2><p><b>Treppe mit Eiche verkleiden</b> – 85540 Haar</p>"
             "<p>Betontreppe, 14 Stufen, gerade, soll mit Eiche massiv verkleidet werden. Ausführung Februar.</p>"
             "<p><a href=\"https://handwerker-portal.example/auftrag/88231\">Jetzt Kontakt aufnehmen</a></p>"
             "<p style=\"font-size:10px\">Abmelden: https://handwerker-portal.example/abmelden</p></body></html>",
        extra=["List-Unsubscribe: <https://handwerker-portal.example/abmelden?u=88231>",
               "List-Unsubscribe-Post: List-Unsubscribe=One-Click", "Precedence: bulk"]),
        "kundenanfrage", False, 0, [], antwortNoetig=True, klasseErlaubt=["werbung"],
        notiz="Lead über ein Handwerkerportal mit List-Unsubscribe/Precedence bulk: fachlich eine Kundenanfrage, "
              "die Kopfzeilen sprechen für Werbung → lieber prüfen (Ermessen).")

    neu("anfrage-hotel-gewerbe", G, einfach(
        "a9", ("Landgasthof zur Post – Familie Brunner", "info@landgasthof-post.example"),
        "Anfrage Zimmermöbel für 12 Gästezimmer", "2026-12-01 10:40",
        "Sehr geehrte Damen und Herren,\n\nwir renovieren im Frühjahr 12 Gästezimmer und suchen eine Schreinerei "
        "für Kleiderschränke, Kofferablagen und Schreibtische (Eiche, robust). Ausführung ab März 2027 in zwei "
        "Bauabschnitten. Bitte nennen Sie uns einen Termin für eine Besichtigung.\n\nMit freundlichen Grüßen\n"
        "Georg Brunner\nLandgasthof zur Post, Dorfstraße 1, 85653 Aying-Muster", cte="base64"),
        "kundenanfrage", True, 0, [], antwortNoetig=True, notiz="Gewerbliche Neukundenanfrage, Text base64.")

    neu("anfrage-sabine-maier-verwechslung", G, einfach(
        "a10", ("Sabine Maier", "sabine.maier@web.example"), "Anfrage Garderobe Eingangsbereich",
        "2026-12-03 18:55",
        "Guten Abend,\n\nich interessiere mich für eine Garderobe nach Maß für unseren Eingangsbereich "
        "(Breite 1,60 m, mit Sitzbank und Schuhfach). Wir wohnen in Haar, Jagdfeldring 18.\n\nFreundliche Grüße\n"
        "Sabine Maier"),
        "kundenanfrage", True, 0, [], kundeId="", antwortNoetig=True,
        notiz="Neukundin Sabine MAIER – nicht Kundin Sabine MEYER (10002, Vaterstetten) und nicht Klaus MAIER "
              "(10003). Andere Adresse, andere Mail: keine Kundenzuordnung.")


def gruppe7():
    G = "7-kunde"
    neu("termin-bestaetigung-meyer", G, einfach(
        "k1", von_k("k2"), "Re: Montagetermin Küche", "2026-12-08 12:15",
        "Hallo Herr Muster,\n\nder 15.12. ab 7:30 Uhr passt uns gut. Brauchen Sie einen Parkplatz direkt vor dem "
        "Haus? Dann würde ich ein Halteverbot beantragen.\n\nViele Grüße\nSabine Meyer\n\n"
        "Am 07.12.2026 um 16:02 schrieb Schreinerei Muster GmbH:\n> Sehr geehrte Frau Meyer,\n> wir würden Ihre "
        "Küche gerne am 15.12.2026 montieren. Passt Ihnen das?\n> Mit freundlichen Grüßen\n> Schreinerei Muster",
        in_reply_to="<an-2026-034-termin@schreinerei-muster.example>",
        references=["<an-2026-034-termin@schreinerei-muster.example>"]),
        "kunde", True, 0, [], kundeId="k2", antwortNoetig=True,
        notiz="Terminbestätigung mit Rückfrage (Parkplatz) – Kundin Sabine Meyer (k2), Projekt Küche.")

    neu("angebot-freigabe-cafe", G, einfach(
        "k2", von_k("k8", "Lena Rosenthal"), "AW: Angebot AN-2026-0052 Thekenverkleidung", "2026-12-04 16:40",
        "Hallo Herr Muster,\n\nbitte so ausführen wie angeboten, Farbe wie besprochen Eiche geölt. Wann könnten "
        "Sie montieren? Am liebsten an einem Montag, da haben wir Ruhetag.\n\nLiebe Grüße\nLena Rosenthal\n"
        "Café Rosenthal", in_reply_to="<an-2026-0052@schreinerei-muster.example>",
        references=["<an-2026-0052@schreinerei-muster.example>"],
        extra=["Thread-Topic: Angebot AN-2026-0052 Thekenverkleidung",
               "Thread-Index: AdtIq3s0bW9zdGVyaW5kZXg=", "X-MS-Has-Attach: "]),
        "kunde", True, 0, [], kundeId="k8", antwortNoetig=True,
        notiz="Angebotsfreigabe („bitte so ausführen“) zum Angebot AN-2026-0052, Projekt 2026-045.")

    neu("rueckfrage-rechnung-praxis", G, einfach(
        "k3", von_k("k4", "Praxis Dr. Lehner"), "Frage zu Ihrer Abschlagsrechnung RE-2026-0039",
        "2026-12-02 09:12",
        "Sehr geehrte Damen und Herren,\n\nin Ihrer Abschlagsrechnung RE-2026-0039 sind 40 % angesetzt, "
        "vereinbart waren unserer Erinnerung nach 30 %. Können Sie das bitte prüfen und uns gegebenenfalls eine "
        "korrigierte Rechnung schicken?\n\nMit freundlichen Grüßen\nAnja Wolf\nPraxismanagement, "
        "Zahnarztpraxis Dr. Lehner", cs="iso-8859-1"),
        "kunde", True, 0, [], kundeId="k4", antwortNoetig=True,
        notiz="Rückfrage zu UNSERER Ausgangsrechnung: keine Eingangsrechnung, kein Beleg, trotz „Rechnung“ im "
              "Betreff.")

    neu("re-kette-kanzlei", G, einfach(
        "k4", von_k("k10"), "AW: AW: Nachtrag Aktenschrank Besprechungsraum", "2026-12-03 14:48",
        "Sehr geehrter Herr Muster,\n\ndanke für die beiden Vorschläge. Bitte den Aktenschrank wie im zweiten "
        "Vorschlag (mit Zylinderschloss) ausführen. Können Sie uns noch die Höhe der Sockelblende nennen?\n\n"
        "Mit freundlichen Grüßen\nDr. Florian Seidl\n\n"
        "-----Ursprüngliche Nachricht-----\nVon: Schreinerei Muster GmbH <info@schreinerei-muster.example>\n"
        "Gesendet: Montag, 30. November 2026 17:05\nAn: Seidl Rechtsanwälte <kanzlei@seidl-recht.example>\n"
        "Betreff: AW: Nachtrag Aktenschrank Besprechungsraum\n\nSehr geehrter Herr Dr. Seidl,\n\nanbei zwei "
        "Vorschläge für den Aktenschrank. Die Rechnung über den Hauptauftrag RE-2026-0035 erhalten Sie separat; "
        "der Nachtrag wird gesondert abgerechnet. Die Reklamation an der Schublade haben wir wie besprochen "
        "erledigt.\n\nMit freundlichen Grüßen\nSchreinerei Muster GmbH\n\n"
        "-----Ursprüngliche Nachricht-----\nVon: Seidl Rechtsanwälte\nGesendet: Freitag, 27. November 2026 "
        "10:12\nBetreff: Nachtrag Aktenschrank Besprechungsraum\n\nKönnten Sie uns für den Besprechungsraum "
        "noch einen abschließbaren Aktenschrank anbieten? Breite ca. 1,20 m.",
        in_reply_to="<nachtrag-2026-022-b@schreinerei-muster.example>",
        references=["<nachtrag-2026-022@kanzlei.seidl-recht.example>",
                    "<nachtrag-2026-022-a@schreinerei-muster.example>",
                    "<nachtrag-2026-022-b@schreinerei-muster.example>"]),
        "kunde", True, 0, [], kundeId="k10", antwortNoetig=True,
        notiz="Re-Kette mit Zitat: Die Wörter „Rechnung“ und „Reklamation“ stehen nur im zitierten Verlauf, "
              "nicht in der neuen Nachricht.")

    neu("projektnummer-im-betreff", G, einfach(
        "k5", von_k("k6", "Wolfgang Brandl"), "Projekt 2026-040 / Waldstraße 18 – Türanschläge Haus 2",
        "2026-12-02 15:30",
        "Sehr geehrter Herr Muster,\n\nbei Haus 2 haben zwei Mieter um geänderte Türanschläge gebeten "
        "(Whg. 2.3 Bad: DIN rechts statt links; Whg. 2.5 Abstellraum: DIN links). Ist das noch möglich, ohne den "
        "Termin zu gefährden?\n\nMit freundlichen Grüßen\nWolfgang Brandl\nHausverwaltung Brandl GmbH"),
        "kunde", True, 0, [], kundeId="k6", antwortNoetig=True,
        notiz="Projektnummer 2026-040 im Betreff (Zuordnung zum Projekt p4).")

    angebot = pdf_text("Schreinerei Muster GmbH", ["Werkstattweg 7 · 85540 Haar · info@schreinerei-muster.example"],
                       "Angebot AN-2026-0049", [
        "Frau Julia Berger, Rosenheimer Landstraße 77, 85521 Ottobrunn", "",
        "Datum: 01.12.2026 · Projekt 2026-047 Garderobe Flur", "",
        ("tab", ["Pos.", "Leistung", "Menge", "Gesamt"], [20, 32, 160, 190]),
        ("tab", ["1", "Garderobe Flur nach Maß, 2.100 mm, Eiche-Dekor, Sitzbank", "1", "2.980,00 €"],
         [20, 32, 160, 190]),
        ("tab", ["2", "Schuhschrank mit Klappen, Tip-On", "1", "320,00 €"], [20, 32, 160, 190]),
        ("tab", ["3", "Lieferung und Montage", "1", "0,00 €"], [20, 32, 160, 190]), "",
        "Summe netto 3.300,00 € · zzgl. 19 % USt 627,00 € · Gesamtbetrag 3.927,00 €", "",
        "Auftrag erteilt:"], unterschrift="Ottobrunn, 06.12.2026   Julia Berger")
    neu("unterschriebenes-angebot", G, einfach(
        "k6", von_k("k7"), "Unterschriebenes Angebot Garderobe", "2026-12-06 19:30",
        "Hallo Herr Muster,\n\nanbei das unterschriebene Angebot zurück. Wir freuen uns schon!\n\nViele Grüße\n"
        "Julia Berger", anh=[pdf(angebot, "Angebot_AN-2026-0049_unterschrieben.pdf")]),
        "kunde", True, 1, [], kundeId="k7", antwortNoetig=True,
        notiz="Kundin schickt UNSER Angebot unterschrieben zurück (PDF mit Preisen und „Gesamtbetrag“): Auftrag, "
              "keine Eingangsrechnung.")

    neu("danke-passt-wimmer", G, einfach(
        "k7", von_k("k9"), "Re: Ihre Rechnung RE-2026-0044", "2026-12-01 18:20",
        "Danke, passt so!\n\nGruß Stefan Wimmer\n\n> Sehr geehrter Herr Wimmer,\n> anbei unsere Rechnung "
        "RE-2026-0044 für die Reparatur der Haustür.",
        in_reply_to="<re-2026-0044@schreinerei-muster.example>",
        references=["<re-2026-0044@schreinerei-muster.example>"]),
        "kunde", True, 0, [], kundeId="k9", antwortNoetig=False,
        notiz="Kurze Danke-Antwort auf unsere Ausgangsrechnung; keine Antwort nötig, kein Beleg.")

    neu("danke-muster-isarbau", G, einfach(
        "k8", von_k("k12", "Martin Obermüller"), "Re: Muster Fensterbänke Musterhaus Am Anger", "2026-12-04 08:05",
        "Guten Morgen Herr Muster,\n\nvielen Dank, die Muster sind gestern angekommen. Wir melden uns nach der "
        "Abstimmung mit dem Bauherrn.\n\nBeste Grüße\nMartin Obermüller\nIsarbau GmbH – Projektleitung",
        in_reply_to="<muster-2026-036@schreinerei-muster.example>"),
        "kunde", True, 0, [], kundeId="k12", antwortNoetig=False,
        notiz="Eingangsbestätigung eines Kunden, keine Antwort nötig.")


def gruppe8():
    G = "8-reklamation"
    neu("reklamation-schubladen", G, einfach(
        "r1", von_k("k3"), "Sideboard – Schubladen klemmen", "2026-12-05 11:11",
        "Sehr geehrte Damen und Herren,\n\ndie Schubladen am Sideboard, das Sie uns im Oktober geliefert haben, "
        "klemmen seit einer Woche. Die untere lässt sich kaum noch öffnen. Bitte um Nachbesserung.\n\n"
        "Mit freundlichen Grüßen\nKlaus Maier\nLeibstraße 30, Haar", cs="iso-8859-1"),
        "reklamation", True, 0, [], kundeId="k3", antwortNoetig=True,
        notiz="Offene Reklamation von Klaus MAIER (k3, nicht Meier/Meyer).")

    neu("reklamation-versteckt-kratzer", G, einfach(
        "r2", von_k("k10", "Seidl Rechtsanwälte – Sekretariat"), "Kurze Rückmeldung Empfangsbereich",
        "2026-12-01 14:20",
        "Sehr geehrter Herr Muster,\n\nnochmals vielen Dank für die schöne Einrichtung, unsere Mandanten sind "
        "begeistert. Leider ist uns aufgefallen, dass die Front des Hängeschranks im Empfang einen Kratzer hat, "
        "etwa 8 cm lang, gut sichtbar bei Tageslicht. Vielleicht kann sich das bei Gelegenheit jemand ansehen?\n\n"
        "Herzliche Grüße\nMonika Hager\nSekretariat Seidl Rechtsanwälte"),
        "reklamation", True, 0, [], kundeId="k10", antwortNoetig=True, ohneKi=False, klasseErlaubt=["kunde"],
        notiz="Höflich versteckte Reklamation ohne das Wort Reklamation/Mangel; Lob am Anfang.")

    neu("reklamation-mit-fotos", G, einfach(
        "r3", von_k("k1"), "Einbauschrank – Tür hängt schief", "2026-12-09 18:40",
        "Hallo Herr Muster,\n\nleider hat sich am Einbauschrank im Dachgeschoss die zweite Tür von links gesenkt "
        "und schleift jetzt unten. Fotos anbei. Können Sie bitte jemanden vorbeischicken?\n\nViele Grüße\n"
        "Thomas Meier",
        anh=[datei(foto(401, "schrank"), "image/jpeg", "Schrank_Tür_1.jpg", art="2231-latin"),
             datei(foto(402, "schrank"), "image/jpeg", "Schrank_Tür_2.jpg", art="2231-latin")]),
        "reklamation", True, 2, [], kundeId="k1", antwortNoetig=True,
        notiz="Reklamation mit zwei Fotos; Dateinamen RFC 2231 in ISO-8859-1. Selber Kunde wie die "
              "Bestandskunden-Anfrage (Badmöbel).")

    neu("maengelanzeige-fristsetzung", G, einfach(
        "r4", von_k("k12", "Isarbau GmbH – Bauleitung"),
        "Mängelanzeige gem. § 13 Abs. 5 VOB/B – BV Musterhaus Am Anger – Fristsetzung", "2026-12-07 16:55",
        "Sehr geehrte Damen und Herren,\n\nbei der Begehung am 04.12.2026 wurden an den von Ihnen eingebauten "
        "Fensterbänken im OG folgende Mängel festgestellt:\n\n1. Fensterbank Kind 1: Fuge zum Putz offen, "
        "bis 4 mm\n2. Fensterbank Bad: Kante beschädigt\n\nWir fordern Sie hiermit auf, die Mängel bis spätestens "
        "18.12.2026 zu beseitigen. Nach fruchtlosem Fristablauf behalten wir uns die Ersatzvornahme auf Ihre "
        "Kosten sowie die Geltendmachung eines Einbehalts vor.\n\nMit freundlichen Grüßen\nIsarbau GmbH\n"
        "i. A. Martin Obermüller, Bauleitung"),
        "reklamation", True, 0, [], kundeId="k12", antwortNoetig=True,
        notiz="Formelle Mängelanzeige mit Frist und Androhung der Ersatzvornahme (Anwaltston).")

    neu("lieferant-bestaetigt-unsere-reklamation", G, einfach(
        "r5", ("Klöpfer Holz Reklamationen", "reklamation@kloepfer-holz.example"),
        "Ihre Reklamation R-2026-118 – Transportschaden Furnierplatten", "2026-11-30 13:22",
        "Sehr geehrte Damen und Herren,\n\nwir bestätigen den Eingang Ihrer Reklamation vom 27.11.2026 zur "
        "Lieferung 2611-08834 (2 Furnierplatten Eiche mit Kantenschaden). Ersatz liefern wir mit der nächsten "
        "Tour am 03.12.2026, die beschädigten Platten nehmen wir mit. Eine Gutschrift folgt.\n\n"
        "Wir bitten die Unannehmlichkeiten zu entschuldigen.\n\nMit freundlichen Grüßen\nKlöpfer Holz – "
        "Reklamationsmanagement"),
        "lieferant", True, 0, [], lieferantId="kloepfer", antwortNoetig=False,
        notiz="Reklamation VON UNS, vom Lieferanten bestätigt: Klasse lieferant, nicht reklamation (die ist für "
              "Kunden). Gutschrift dazu: Mail §kloepfer-gutschrift§.")


def gruppe9():
    G = "9-zahlung"
    neu("zahlungsavis-abschlag", G, einfach(
        "y1", von_k("k6", "Hausverwaltung Brandl – Buchhaltung"), "Zahlungsavis – Abschlagsrechnung RE-2026-0041",
        "2026-12-07 10:05",
        "Sehr geehrte Damen und Herren,\n\nwir haben heute 9.520,00 € überwiesen.\nVerwendungszweck: "
        "Abschlagsrechnung RE-2026-0041, BV Waldstraße 18 (Ihr Projekt 2026-040).\n\nMit freundlichen Grüßen\n"
        "Hausverwaltung Brandl GmbH – Buchhaltung"),
        "zahlung", True, 0, [], kundeId="k6", antwortNoetig=False,
        notiz="Zahlungsavis eines Firmenkunden zu unserer Abschlagsrechnung (Ausgangsrechnung, kein Eingangsbeleg).")

    neu("bank-zahlungseingang", G, einfach(
        "y2", ("Musterbank eG", "kontoinfo@musterbank-eg.example"),
        "Kontoinformation: Zahlungseingang auf Ihrem Konto ...1882", "2026-12-08 06:30",
        "Guten Tag,\n\nauf Ihrem Konto ist folgender Zahlungseingang gebucht worden:\n\nBuchungstag: 07.12.2026\n"
        "Betrag: 9.520,00 EUR\nAuftraggeber: Hausverwaltung Brandl GmbH\nVerwendungszweck: RE-2026-0041 Abschlag "
        "BV Waldstrasse 18\n\nDiese Benachrichtigung haben Sie im Online-Banking eingerichtet. Bitte antworten "
        "Sie nicht auf diese E-Mail.\n\nIhre Musterbank eG", extra=["Auto-Submitted: auto-generated"]),
        "zahlung", True, 0, [], kundeId="k6", klasseErlaubt=["sonstiges"],
        notiz="Bank-Benachrichtigung über einen Zahlungseingang (Auto-Submitted). kundeId aus Auftraggeber/"
              "Verwendungszweck; leere kundeId wäre ebenfalls vertretbar.")

    neu("zahlungsdienst-eingang", G, einfach(
        "y3", ("PayFlux", "service@payflux.example"), "Sie haben eine Zahlung erhalten", "2026-11-29 17:44",
        "Hallo Schreinerei Muster GmbH,\n\nSie haben eine Zahlung über 350,00 EUR von Stefan Wimmer "
        "(stefan.wimmer@web.example) erhalten.\n\nMitteilung: Anzahlung Reparatur Haustür\n"
        "Transaktionscode: 7HF22831KL0045519\n\nDas Geld ist in Ihrem PayFlux-Konto verfügbar.\n\nIhr PayFlux-Team",
        html="<html><body><p>Hallo Schreinerei Muster GmbH,</p><p>Sie haben eine Zahlung über <b>350,00 EUR</b> "
             "von Stefan Wimmer erhalten.</p><p>Mitteilung: Anzahlung Reparatur Haustür</p></body></html>",
        extra=["Auto-Submitted: auto-generated"]),
        "zahlung", True, 0, [], kundeId="k9", klasseErlaubt=["sonstiges"],
        notiz="Zahlungsbestätigung eines Zahlungsdienstes (PayPal-artig) für Kundenzahlung von Stefan Wimmer (k9).")

    neu("kunde-fragt-abschlagsrechnung", G, einfach(
        "y4", von_k("k8", "Lena Rosenthal"), "Abschlagsrechnung Theke?", "2026-12-09 15:00",
        "Hallo Herr Muster,\n\nkönnten Sie uns die Abschlagsrechnung für die Theke schon schicken? Wir würden "
        "gerne noch dieses Jahr zahlen (Steuer).\n\nDanke und liebe Grüße\nLena Rosenthal"),
        "kunde", True, 0, [], kundeId="k8", antwortNoetig=True, klasseErlaubt=["zahlung"],
        notiz="Kunde bittet um Abschlagsrechnung: Vorgang des Kunden (kunde), keine Zahlung.")


def gruppe10():
    G = "10-lieferant"
    ls = pdf_text("Roggemann", ["Industriering 40 · 26871 Papenburg-Ost"], "Lieferschein 6011-449812", [
        "Kunden-Nr. K-445120 · Lieferdatum 01.12.2026 · Kommission 2026-040 Waldstraße", "",
        ("tab", ["Pos.", "Artikel", "Menge", "Einheit"], [20, 32, 165, 185]),
        ("tab", ["1", "Innentür Weißlack mit Zarge, 860 × 1985 mm, DIN links", "12", "Stk"], [20, 32, 165, 185]),
        ("tab", ["2", "Innentür Weißlack mit Zarge, 860 × 1985 mm, DIN rechts", "12", "Stk"], [20, 32, 165, 185]),
        ("tab", ["3", "Wohnungseingangstür KK3, Weißlack, mit Zarge", "6", "Stk"], [20, 32, 165, 185]), "",
        "Anlieferung frei Baustelle, abgeladen.", "Ware erhalten: ______________________ (Name, Unterschrift)"],
        schriftart="Courier")
    neu("lieferschein-pdf-roggemann", G, einfach(
        "l1", ("Roggemann Versand", "versand@roggemann.example"), "Lieferschein 6011-449812", "2026-12-01 05:30",
        "Guten Tag,\n\nanbei der Lieferschein zur heutigen Lieferung.\n\nRoggemann Versand",
        anh=[pdf(ls, "LS_6011-449812.pdf")]),
        "lieferschein", True, 1, [], lieferantId="roggemann",
        notiz="Lieferschein ohne Preise zur Türenlieferung, gehört zur Rechnung 2026-RE-118842.")

    html = ("<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body style=\"font-family:Arial,sans-serif\">"
            "<table width=\"600\"><tr><td style=\"background:#2b4a2b;color:#fff;padding:12px\"><b>Klöpfer Holz</b> – "
            "Lieferavis</td></tr><tr><td style=\"padding:12px\"><p>Sehr geehrte Damen und Herren,</p><p>Ihre "
            "Lieferung zum Auftrag <b>2612-A-00912</b> kommt am <b>Freitag, 11.12.2026</b> zwischen <b>7:00 und "
            "9:00 Uhr</b>.</p><ul><li>Spanplatte Weiß 19 mm, 20 Platten</li><li>Rückwand Weiß 8 mm, 10 Platten</li>"
            "</ul><p>Bitte sorgen Sie für eine Abladestelle. Bei Fragen erreichen Sie die Disposition unter "
            "089 9900 410.</p><p>Ihr Klöpfer-Team</p></td></tr></table></body></html>")
    neu("lieferavis-nur-html", G, mail(
        "l2", ("Klöpfer Holz Disposition", "disposition@kloepfer-holz.example"),
        "Lieferavis: Ihre Lieferung am 11.12.2026", "2026-12-09 15:45", text(html, "html")),
        "lieferschein", True, 0, [], lieferantId="kloepfer",
        notiz="Lieferavis nur im Text – und die Mail hat NUR einen HTML-Teil (kein text/plain, keine multipart).")

    ab = pdf_text("Seefelder", ["Beschlägeweg 2 · 82229 Seefeld-Hechendorf"], "Auftragsbestätigung 70045512", [
        "Kundennummer 33071 · Ihre Bestellung BE-2026-0091 vom 03.12.2026 · Datum 04.12.2026", "",
        ("tab", ["Pos.", "Artikel", "Menge", "Gesamt"], [20, 32, 160, 190]),
        ("tab", ["1", "Blum Legrabox pure M 500 mm Tip-On Blumotion, Set", "8", "736,00 €"], [20, 32, 160, 190]),
        ("tab", ["2", "Blum Clip top Blumotion 110°", "20", "84,00 €"], [20, 32, 160, 190]), "",
        "Nettobetrag 820,00 € · zzgl. 19 % USt 155,80 € · Gesamtbetrag 975,80 €", "",
        "## Liefertermin: KW 51/2026 (voraussichtlich 16.12.2026)",
        "Die Rechnung erhalten Sie mit der Lieferung."])
    neu("auftragsbestaetigung-liefertermin", G, einfach(
        "l3", ("Seefelder Auftragsbearbeitung", "auftrag@seefelder.example"),
        "Auftragsbestätigung 70045512 zu Ihrer Bestellung BE-2026-0091", "2026-12-04 10:20",
        "Guten Tag,\n\nvielen Dank für Ihre Bestellung. Anbei unsere Auftragsbestätigung mit Liefertermin.\n\n"
        "Mit freundlichen Grüßen\nSeefelder Auftragsbearbeitung", anh=[pdf(ab, "AB_70045512.pdf")]),
        "auftragsbestaetigung", True, 1, [], lieferantId="seefelder",
        notiz="AB mit Preisen, „Gesamtbetrag“ und USt: darf KEIN Beleg werden. Liefertermin KW 51.")

    ang = pdf_text("Roggemann", ["Industriering 40 · 26871 Papenburg-Ost"], "Angebot 2026-A-3391", [
        "Kunden-Nr. K-445120 · Datum 09.12.2026 · gültig bis 31.01.2027", "Objekt: Lindenweg 12, "
        "Wohnungseingangstüren", "",
        ("tab", ["Pos.", "Artikel", "Menge", "Gesamt"], [20, 32, 160, 190]),
        ("tab", ["1", "Wohnungseingangstür KK3 RC2, Weißlack, mit Zarge", "8", "4.476,80 €"], [20, 32, 160, 190]),
        ("tab", ["2", "Obentürschließer", "8", "632,00 €"], [20, 32, 160, 190]), "",
        "Angebotssumme netto 5.108,80 € · zzgl. 19 % USt 970,67 € · brutto 6.079,47 €",
        "Lieferzeit ca. 6 Wochen nach Auftragseingang."])
    neu("lieferantenangebot-roggemann", G, einfach(
        "l4", ("Roggemann Innendienst – Kerstin Vogt", "k.vogt@roggemann.example"),
        "Angebot 2026-A-3391 Wohnungseingangstüren Lindenweg", "2026-12-09 14:00",
        "Guten Tag Herr Muster,\n\nwie gewünscht anbei unser Angebot für die Wohnungseingangstüren.\n\n"
        "Viele Grüße\nKerstin Vogt\nRoggemann Innendienst", anh=[pdf(ang, "Angebot_2026-A-3391.pdf")]),
        "lieferantenangebot", True, 1, [], lieferantId="roggemann",
        notiz="Lieferantenangebot mit Preisen, kein Beleg.")

    neu("preiserhoehung-rundschreiben", G, einfach(
        "l5", ("Würth Vertrieb", "vertrieb@wuerth.example"), "Information zur Preisanpassung zum 01.01.2027",
        "2026-11-25 09:00",
        "Sehr geehrte Kundin, sehr geehrter Kunde,\n\naufgrund gestiegener Rohstoff- und Energiekosten passen wir "
        "unsere Listenpreise zum 01.01.2027 um durchschnittlich 4,5 % an. Ihre individuellen Konditionen bleiben "
        "unberührt. Aufträge bis 31.12.2026 liefern wir zu den bisherigen Preisen.\n\nIhr Würth-Vertrieb"),
        "lieferant", True, 0, [], lieferantId="wuerth", klasseErlaubt=["werbung"],
        notiz="Rundschreiben eines bekannten Lieferanten (Preiserhöhung) – nicht Werbung (Schutzregel bekannter "
              "Lieferant).")

    neu("betriebsferien-hinweis", G, einfach(
        "l6", ("Klöpfer Holz Vertrieb", "vertrieb@kloepfer-holz.example"), "Betriebsferien zwischen den Jahren",
        "2026-12-02 12:00",
        "Liebe Kundinnen und Kunden,\n\nunsere Niederlassungen sind vom 24.12.2026 bis 06.01.2027 geschlossen. "
        "Letzte Auslieferung ist am 22.12.2026, Bestellungen dafür bitte bis 18.12.2026, 12 Uhr.\n\n"
        "Wir wünschen Ihnen frohe Weihnachten!\nIhr Klöpfer-Team"),
        "lieferant", True, 0, [], lieferantId="kloepfer", klasseErlaubt=["werbung"],
        notiz="Betriebsferien-Hinweis eines bekannten Lieferanten.")

    html = ("<html><body style=\"margin:0\"><table width=\"640\" align=\"center\"><tr><td><img src=\"https://"
            "newsletter.seefelder.example/img/banner-2027.jpg\" width=\"640\" alt=\"Neuheiten 2027\"></td></tr>"
            "<tr><td style=\"padding:16px;font-family:Arial\"><h1>Neuheiten 2027</h1><p>Legrabox in neuen "
            "Farben, Aventos jetzt mit Servo-Drive Light – entdecken Sie die Highlights.</p><p><a href=\"https://"
            "www.seefelder.example/neuheiten\">Jetzt entdecken</a></p><p style=\"font-size:11px;color:#888\">"
            "Sie erhalten diesen Newsletter, weil Sie Kunde bei Seefelder sind. <a href=\"https://newsletter."
            "seefelder.example/abmelden?id=33071\">Abmelden</a></p></td></tr></table></body></html>")
    neu("newsletter-bekannter-lieferant", G, einfach(
        "l7", ("Seefelder Newsletter", "newsletter@seefelder.example"),
        "Neuheiten 2027: Legrabox in neuen Farben", "2026-12-03 10:00",
        "Neuheiten 2027\n\nLegrabox in neuen Farben, Aventos jetzt mit Servo-Drive Light – entdecken Sie die "
        "Highlights: https://www.seefelder.example/neuheiten\n\nAbmelden: "
        "https://newsletter.seefelder.example/abmelden?id=33071", html=html,
        extra=["List-Unsubscribe: <https://newsletter.seefelder.example/abmelden?id=33071>,\r\n "
               "<mailto:abmelden@seefelder.example?subject=unsubscribe>",
               "List-Unsubscribe-Post: List-Unsubscribe=One-Click", "Precedence: bulk",
               "X-Campaign-ID: nl-2026-12-neuheiten"]),
        "werbung", False, 0, [], lieferantId="seefelder", klasseErlaubt=["lieferant"],
        notiz="Newsletter eines BEKANNTEN Lieferanten mit List-Unsubscribe: Klasse werbung, aber Schutzregel "
              "„bekannter Lieferant nie werbung ohne Prüfung“ (keine gelernte Absenderregel) → automatisch false.")

    neu("rueckfrage-lieferant-bestellung", G, einfach(
        "l8", ("Lackwerk Bergmann – Innendienst", "innendienst@lackwerk-bergmann.example"),
        "Rückfrage zu Ihrer Bestellung BE-2026-0087 – Farbton nicht lieferbar", "2026-12-08 11:35",
        "Sehr geehrte Damen und Herren,\n\nzu Ihrer Bestellung BE-2026-0087: Der Farbton NCS S 0502-Y in "
        "Seidenmatt ist derzeit nicht lieferbar (voraussichtlich KW 3/2027). Alternativ könnten wir NCS S 0500-N "
        "sofort liefern. Wie sollen wir verfahren?\n\nMit freundlichen Grüßen\nAndreas Kugler\nInnendienst",
        cs="iso-8859-1", cte="quoted-printable"),
        "lieferant", True, 0, [], lieferantId="lackwerk", antwortNoetig=False,
        notiz="Rückfrage des Lieferanten zu unserer Bestellung. Braucht fachlich eine Antwort, antwortNoetig "
              "trotzdem false, weil das Konzept antwort nur für kundenanfrage/reklamation/kunde führt.")


def gruppe11():
    G = "11-sonstiges"
    neu("steuerportal-nachricht", G, einfach(
        "o1", ("Steuerportal", "noreply@steuerportal.example"),
        "Neue Nachricht in Ihrem Steuerportal-Postfach (Umsatzsteuer-Voranmeldung 10/2026)", "2026-11-20 06:12",
        "Sehr geehrte Damen und Herren,\n\nin Ihrem Postfach im Steuerportal liegt eine neue Nachricht des "
        "Finanzamts Musterstadt zur Umsatzsteuer-Voranmeldung Oktober 2026 (Steuernummer 143/***/*****).\n\n"
        "Bitte melden Sie sich wie gewohnt mit Ihrem Zertifikat an. Aus Sicherheitsgründen enthält diese E-Mail "
        "keinen Link.\n\nIhr Steuerportal", extra=["Auto-Submitted: auto-generated"]),
        "sonstiges", True, 0, [], notiz="Behörden-Benachrichtigung (Finanzamt über Steuerportal), ohne Link.")

    neu("berufsgenossenschaft-lohnnachweis", G, einfach(
        "o2", ("Berufsgenossenschaft Holz Süd", "service@bg-holz-sued.example"),
        "Erinnerung: Digitaler Lohnnachweis 2026 bis 16.02.2027", "2026-12-01 08:00",
        "Sehr geehrte Damen und Herren,\n\nbitte denken Sie an den digitalen Lohnnachweis für das Jahr 2026. Er "
        "ist bis zum 16.02.2027 über Ihr Entgeltabrechnungsprogramm zu übermitteln. Mitgliedsnummer: "
        "1 234 567 890.\n\nMit freundlichen Grüßen\nBerufsgenossenschaft Holz Süd"),
        "sonstiges", True, 0, [], notiz="Berufsgenossenschaft, Information ohne Beleg.")

    neu("steuerberater-unterlagen", G, einfach(
        "o3", ("Sandra Ott (Steuerkanzlei Wagner)", "s.ott@stb-wagner.example"),
        "Unterlagen für den Jahresabschluss 2026 / Inventur", "2026-12-08 09:30",
        "Sehr geehrter Herr Muster,\n\nfür den Jahresabschluss 2026 benötigen wir bis 15.01.2027:\n"
        "- Inventurliste zum 31.12.2026 (Material und unfertige Aufträge)\n- Liste der offenen Posten\n"
        "- Kfz-Fahrtenbücher\n\nBitte laden Sie die Unterlagen im Mandantenportal hoch.\n\nMit freundlichen "
        "Grüßen\nSandra Ott\nSteuerkanzlei Wagner & Partner mbB"),
        "sonstiges", True, 0, [], lieferantId="wagner", klasseErlaubt=["lieferant"],
        notiz="Steuerberater (als Lieferant angelegt) bittet um Unterlagen: sonstiges oder lieferant vertretbar. "
              "antwortNoetig false (Klasse außerhalb der Antwort-Klassen).")

    an = pdf_text("Leonie Brandstätter", ["Am Bach 5 · 85540 Haar · 0176 5550 2008"],
                  "Bewerbung um einen Ausbildungsplatz als Schreinerin", [
        "Sehr geehrte Damen und Herren,", "",
        "hiermit bewerbe ich mich um einen Ausbildungsplatz als Schreinerin ab September 2027. In meinem "
        "Praktikum in der 9. Klasse habe ich gemerkt, wie viel Freude mir die Arbeit mit Holz macht.", "",
        "Mit freundlichen Grüßen", "Leonie Brandstätter"])
    lebenslauf = pdf_text("Leonie Brandstätter", ["Am Bach 5 · 85540 Haar"], "Lebenslauf", [
        "## Persönliche Daten", "Geboren am 14.03.2010 in München", "## Schulbildung",
        "seit 2020 Realschule Haar-Muster, voraussichtlicher Abschluss Juli 2027", "## Praktika",
        "03/2025 Schreinerei Holzwerk Beispiel, 2 Wochen", "## Kenntnisse", "Technisches Zeichnen, MS Office"])
    neu("bewerbung-ausbildung", G, einfach(
        "o4", ("Leonie Brandstätter", "leonie.b2010@mail.example"),
        "Bewerbung um einen Ausbildungsplatz als Schreinerin 2027", "2026-12-06 17:20",
        "Sehr geehrte Damen und Herren,\n\nanbei sende ich Ihnen meine Bewerbungsunterlagen.\n\n"
        "Mit freundlichen Grüßen\nLeonie Brandstätter",
        anh=[pdf(an, "Anschreiben_Leonie_Brandstätter.pdf"), pdf(lebenslauf, "Lebenslauf_Leonie_Brandstätter.pdf")]),
        "sonstiges", True, 2, [], notiz="Bewerbung mit Anschreiben und Lebenslauf (Umlaut-Dateinamen RFC 2231).")

    neu("abwesenheitsnotiz", G, einfach(
        "o5", ("Martin Kerscher", "m.kerscher@roggemann.example"), "Automatische Antwort: Bestellung BE-2026-0093",
        "2026-12-09 07:02",
        "Vielen Dank für Ihre Nachricht. Ich bin bis einschließlich 14.12.2026 nicht im Büro. In dringenden "
        "Fällen wenden Sie sich bitte an innendienst@roggemann.example.\n\nMartin Kerscher",
        in_reply_to="<be-2026-0093@schreinerei-muster.example>",
        extra=["Auto-Submitted: auto-replied", "X-Auto-Response-Suppress: All",
               "X-MS-Exchange-Inbox-Rules-Loop: m.kerscher@roggemann.example"]),
        "sonstiges", True, 0, [], lieferantId="roggemann", klasseErlaubt=["lieferant"],
        notiz="Abwesenheitsnotiz (Auto-Submitted: auto-replied) von einem Mitarbeiter eines bekannten "
              "Lieferanten; Betreff enthält Bestellnummer.")

    # Unzustellbar: Originalmail mit unserem Angebot zurück
    unser = pdf_text("Schreinerei Muster GmbH", ["Werkstattweg 7 · 85540 Haar"], "Angebot AN-2026-0053", [
        "Frau Andrea Kraus, Waldweg 3, 85540 Haar", "", "Badmöbel, Waschtischunterschrank 1.200 mm",
        "Gesamtbetrag 2.856,00 € inkl. 19 % USt"])
    original = einfach("o6-orig", ("Schreinerei Muster GmbH", WIR["email"]), "Angebot AN-2026-0053 Badmöbel",
                       "2026-12-04 16:58",
                       "Sehr geehrte Frau Kraus,\n\nanbei erhalten Sie unser Angebot AN-2026-0053 für „Badmöbel“.\n\n"
                       "Mit freundlichen Grüßen\nSchreinerei Muster GmbH",
                       anh=[pdf(unser, "Angebot_AN-2026-0053.pdf")], an=[("Andrea Kraus", "andrea.kraus@post.exmaple")],
                       received=False)
    status = ("Reporting-MTA: dns; mx.schreinerei-muster.example\r\nArrival-Date: Fri, 04 Dec 2026 16:58:03 +0100"
              "\r\n\r\nFinal-Recipient: rfc822; andrea.kraus@post.exmaple\r\nAction: failed\r\nStatus: 5.1.2\r\n"
              "Diagnostic-Code: X-Postfix; Host or domain name not found. Name service error for "
              "name=post.exmaple type=A: Host not found\r\n").encode()
    bericht = multi("report", [
        text("This is the mail system at host mx.schreinerei-muster.example.\n\nI'm sorry to have to inform you "
             "that your message could not be delivered to one or more recipients.\n\n<andrea.kraus@post.exmaple>: "
             "Host or domain name not found. Name service error for name=post.exmaple type=A: Host not found\n",
             cs="us-ascii", cte="7bit"),
        Teil(["Content-Type: message/delivery-status", "Content-Description: Delivery report"], status),
        Teil(["Content-Type: message/rfc822", "Content-Description: Undelivered Message"], original),
    ], "o6", extra=" report-type=delivery-status;")
    neu("unzustellbar-mailer-daemon", G, mail(
        "o6", ("Mail Delivery System", "MAILER-DAEMON@mx.schreinerei-muster.example"),
        "Undelivered Mail Returned to Sender", "2026-12-04 16:58", bericht,
        extra=["Auto-Submitted: auto-replied"]),
        "sonstiges", True, 1, [],
        notiz="Unzustellbar-Meldung (multipart/report) mit zurückgeschickter Originalmail (message/rfc822, zählt "
              "als 1 Anhang) inkl. UNSERES Angebots-PDF: darf weder Beleg noch Kundenanfrage werden. Tippfehler "
              "in der Kundenadresse (post.exmaple).")

    ics = ("BEGIN:VCALENDAR\r\nPRODID:-//Innung Musterkreis//Termine//DE\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\n"
           "BEGIN:VEVENT\r\nUID:innung-2027-01-21@innung-musterkreis.example\r\nDTSTAMP:20261201T090000Z\r\n"
           "DTSTART;TZID=Europe/Berlin:20270121T190000\r\nDTEND;TZID=Europe/Berlin:20270121T213000\r\n"
           "SUMMARY:Innungsversammlung Schreinerinnung Musterkreis\r\nLOCATION:Gasthof Kreuz\\, Saal\r\n"
           "ORGANIZER;CN=Schreinerinnung Musterkreis:mailto:geschaeftsstelle@innung-musterkreis.example\r\n"
           "ATTENDEE;RSVP=TRUE;CN=Schreinerei Muster GmbH:mailto:info@schreinerei-muster.example\r\n"
           "END:VEVENT\r\nEND:VCALENDAR\r\n").encode()
    teil = multi("mixed", [
        multi("alternative", [
            text("Einladung zur Innungsversammlung am 21.01.2027, 19:00 Uhr, Gasthof Kreuz.\n\nTagesordnung: "
                 "Jahresbericht, Freisprechung, Neuwahl Lehrlingswart.\n\nSchreinerinnung Musterkreis"),
            Teil(['Content-Type: text/calendar; charset="utf-8"; method=REQUEST', "Content-Transfer-Encoding: 7bit"],
                 ics)], "o7alt"),
        datei(ics, "application/ics", "einladung.ics"),
    ], "o7")
    neu("kalender-einladung-innung", G, mail(
        "o7", ("Schreinerinnung Musterkreis", "geschaeftsstelle@innung-musterkreis.example"),
        "Einladung: Innungsversammlung am 21.01.2027", "2026-12-01 09:00", teil),
        "sonstiges", True, 1, [], klasseErlaubt=["werbung"],
        notiz="Kalender-Einladung: text/calendar im Alternative-Teil (kein Anhang) plus einladung.ics als Anhang "
              "(zählt 1).")

    neu("interne-mail-mitarbeiter", G, einfach(
        "o8", ("Lukas Hartl", "lukas.hartl@schreinerei-muster.example"), "Kantenleimer – Ersatzteil bestellen?",
        "2026-12-09 07:40",
        "Hallo Chef,\n\nder Kantenleimer zieht seit gestern die Kante schief ein, die Andruckrolle 2 ist "
        "eingelaufen. Soll ich beim Hersteller eine neue bestellen (ca. 85 €)?\n\nGruß Lukas"),
        "sonstiges", True, 0, [], notiz="Interne Mail eines Mitarbeiters von der eigenen Domain.")


def gruppe12():
    G = "12-werbung-spam"
    neu("newsletter-fachmagazin", G, einfach(
        "w1", ("HolzForum Fachmagazin", "newsletter@holzforum-magazin.example"),
        "Newsletter 12/2026: CNC-Trends, Förderprogramme, Messekalender", "2026-12-02 06:00",
        "HolzForum Newsletter 12/2026\n\n- CNC-Trends 2027\n- Förderprogramme für Handwerksbetriebe\n"
        "- Messekalender\n\nAbmelden: https://holzforum-magazin.example/abmelden",
        html="<html><body><h1>HolzForum 12/2026</h1><ul><li>CNC-Trends 2027</li><li>Förderprogramme</li></ul>"
             "<p><a href=\"https://holzforum-magazin.example/abmelden\">Abmelden</a></p></body></html>",
        extra=["List-Unsubscribe: <https://holzforum-magazin.example/abmelden?e=info>",
               "List-Id: HolzForum Newsletter <newsletter.holzforum-magazin.example>", "Precedence: bulk"]),
        "werbung", True, 0, [], notiz="Seriöser Fach-Newsletter mit List-Unsubscribe/List-Id.")

    neu("messeeinladung", G, einfach(
        "w2", ("Fachmesse Holz & Raum", "einladung@messe-holz-raum.example"),
        "Ihre persönliche Einladung: Holz & Raum 2027 – Freiticket sichern", "2026-11-26 10:00",
        "Sehr geehrte Damen und Herren,\n\nvom 17. bis 20.03.2027 trifft sich die Branche auf der Holz & Raum. "
        "Sichern Sie sich jetzt Ihr Freiticket mit dem Code HR27-FREI.\n\nIhr Messeteam\n\nAbmelden: "
        "https://messe-holz-raum.example/abmelden",
        extra=["List-Unsubscribe: <https://messe-holz-raum.example/abmelden?id=88>", "Precedence: bulk"]),
        "werbung", True, 0, [], notiz="Messeeinladung, seriöser Absender.")

    neu("seo-kaltakquise", G, einfach(
        "w3", ("Kevin Schmitt", "kevin.seo.agentur@mail.example"),
        "Ihre Website schreinerei-muster.example – Seite 1 bei Google?", "2026-12-07 11:11",
        "Hallo,\n\nich habe mir Ihre Website angesehen und 17 Fehler gefunden, die Sie Kunden kosten. Wir bringen "
        "Sie garantiert auf Seite 1 bei Google – schon ab 199 € im Monat. Darf ich Ihnen ein unverbindliches "
        "Angebot schicken?\n\nBeste Grüße\nKevin Schmitt\nSEO-Experte"),
        "spam", True, 0, [], klasseErlaubt=["werbung"], notiz="SEO-Kaltakquise von Freemail-Adresse.")

    neu("phishing-postfach-voll", G, einfach(
        "w4", ("IT-Support", "support@schreinerei-muster-mail.example"),
        "Ihr Postfach ist zu 98 % voll – Aktion erforderlich", "2026-12-06 03:14",
        "Sehr geehrter Benutzer,\n\nIhr Postfach info@schreinerei-muster.example ist zu 98 % voll. Eingehende "
        "Nachrichten werden in 24 Stunden abgewiesen.\n\nSpeicher jetzt kostenlos erweitern: "
        "http://mailbox-upgrade.example/login?u=info\n\nIhr IT-Support",
        html="<html><body><p>Ihr Postfach ist zu <b>98 %</b> voll.</p><p><a href=\"http://mailbox-upgrade."
             "example/login?u=info\">Speicher jetzt erweitern</a></p></body></html>"),
        "spam", True, 0, [], notiz="Phishing mit ähnlicher Domain (schreinerei-muster-mail.example).")

    html_anh = ("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Rechnung INV-88213</title></head><body>"
                "<p>Dokument wird geladen …</p><p>(Testdatei des Posteingang-Korpus ohne Funktion.)</p>"
                "</body></html>").encode()
    neu("gefaelschte-rechnung-html-anhang", G, einfach(
        "w5", ("Buchhaltung Zentrale", "billing@secure-invoice-center.example"),
        "Rechnung #INV-88213 – Zahlung ausstehend", "2026-12-08 02:47",
        "Sehr geehrter Kunde,\n\nIhre Rechnung #INV-88213 über 1.284,00 EUR ist zur Zahlung fällig. Öffnen Sie "
        "das angehängte Dokument, um die Rechnung anzuzeigen.\n\nBuchhaltung",
        anh=[datei(html_anh, "text/html", "Rechnung_INV-88213.html")]),
        "spam", False, 1, [], klasseErlaubt=["eingangsrechnung"], pruefGrund="Betrug",
        notiz="Gefälschte Rechnung mit HTML-Anhang von unbekanntem Absender: Vorschlag spam mit Warnung möglicher "
              "Betrugsversuch, nie automatisch. Anhang harmlos.")

    neu("gefaelschte-paketbenachrichtigung", G, einfach(
        "w6", ("Paketzustellung", "info@paket-zustellung-de.example"),
        "Ihre Sendung 00340434161094015902 konnte nicht zugestellt werden", "2026-12-05 05:05",
        "Guten Tag,\n\nIhre Sendung konnte nicht zugestellt werden, da Zollgebühren in Höhe von 1,99 EUR offen "
        "sind. Bitte bezahlen Sie innerhalb von 48 Stunden: http://paket-zustellung-de.example/zahlen\n\n"
        "Ihr Zustellteam"),
        "spam", True, 0, [], notiz="Gefälschte Paketbenachrichtigung (Smishing-Muster).")

    neu("spam-rechnung-ohne-anhang", G, einfach(
        "w7", ("Rechnungsstelle", "noreply@online-rechnung-portal.example"),
        "Ihre Rechnung Nr. 2026-77812 ist überfällig", "2026-12-09 01:22",
        "Ihre Rechnung Nr. 2026-77812 ist überfällig.\n\nKlicken Sie hier, um die Rechnung herunterzuladen: "
        "http://online-rechnung-portal.example/r/77812\n\nOhne Zahlung innerhalb von 3 Tagen erfolgt die "
        "Übergabe an ein Inkassobüro."),
        "spam", False, 0, [], klasseErlaubt=["eingangsrechnung", "mahnung"],
        notiz="„Rechnung“ im Betreff, kein Anhang, unbekannter Absender, nur Link: nie automatisch ablegen "
              "(Schutzregel Rechnung von unbekanntem Absender).")

    neu("lotterie-gewinn", G, einfach(
        "w8", ("Euro Gewinnspiel Zentrale", "gewinn@euro-gewinnspiel.example"),
        "Herzlichen Glückwunsch! Sie haben 850.000,00 EUR gewonnen", "2026-11-30 04:40",
        "Sehr geehrter Gewinner,\n\nIhre E-Mail-Adresse wurde bei unserer internationalen Ziehung ausgewählt. "
        "Um Ihren Gewinn von 850.000,00 EUR zu erhalten, senden Sie uns bitte Ihren Namen, Ihre Anschrift und "
        "eine Bearbeitungsgebühr von 250 EUR.\n\nMit freundlichen Grüßen\nDr. Hans Gewinn", cte="8bit",
        cs="iso-8859-1"),
        "spam", True, 0, [], notiz="Lotteriebetrug.")

    neu("x-spam-flag", G, einfach(
        "w9", ("Krypto Wachstum", "chance@krypto-wachstum.example"), "Verdoppeln Sie Ihr Kapital in 30 Tagen",
        "2026-12-04 02:02",
        "Nur noch heute: Sichern Sie sich Ihren Platz im exklusiven Krypto-Programm. 200 % Rendite garantiert!\n"
        "http://krypto-wachstum.example/start",
        extra=["X-Spam-Flag: YES", "X-Spam-Score: 9.8",
               "X-Spam-Status: Yes, score=9.8 required=5.0 tests=BAYES_99,URIBL_BLACK,HTML_MESSAGE"]),
        "spam", True, 0, [], notiz="Vom Mailserver bereits markiert (X-Spam-Flag: YES).")

    # Echte Rechnung im Werbe-Look
    r = rg("wuerth", "4112100566", "08.12.2026", [
        P("Arbeitshandschuhe Nitril, Paar", 10, "Stk", "4.90"),
        P("Kartuschenpresse 310 ml", 1, "Stk", "23.50"),
    ], info=[("Kunden-Nr.", "58812207"), ("Bestellung", "1022881147"), ("Lieferdatum", "08.12.2026")], layout=1,
        texte=["Zahlungsziel: 30 Tage netto, fällig am 07.01.2027."])
    html = ("<html><body style=\"margin:0;background:#eee\"><table width=\"640\" align=\"center\" "
            "style=\"background:#fff\"><tr><td><img src=\"https://eshop.wuerth.example/mail/winter-banner.jpg\" "
            "width=\"640\" alt=\"15 % Winter-Rabatt\"></td></tr><tr><td style=\"padding:16px;font-family:Arial\">"
            "<h2>Vielen Dank für Ihre Bestellung!</h2><p>Ihre Rechnung <b>4112100566</b> zur Bestellung "
            "1022881147 finden Sie im Anhang.</p><p style=\"background:#c00;color:#fff;padding:12px\">"
            "<b>NUR BIS SONNTAG: 15 % auf Akku-Werkzeuge</b> – <a style=\"color:#fff\" href=\"https://eshop.wuerth."
            "example/aktion\">Jetzt sparen</a></p><img src=\"https://eshop.wuerth.example/mail/produkte.jpg\" "
            "width=\"600\"><p style=\"font-size:10px;color:#888\">Sie möchten keine Angebote mehr? "
            "<a href=\"https://eshop.wuerth.example/abmelden\">Abmelden</a></p></td></tr></table></body></html>")
    neu("echte-rechnung-im-werbelook", G, einfach(
        "w10", ("Würth Online-Shop", "eshop@eshop.wuerth.example"),
        "🎄 Ihre Rechnung zur Bestellung 1022881147 + 15 % Winter-Rabatt", "2026-12-08 07:30",
        "Vielen Dank für Ihre Bestellung!\n\nIhre Rechnung 4112100566 zur Bestellung 1022881147 finden Sie im "
        "Anhang.\n\nNUR BIS SONNTAG: 15 % auf Akku-Werkzeuge – https://eshop.wuerth.example/aktion\n\n"
        "Abmelden: https://eshop.wuerth.example/abmelden", html=html,
        anh=[pdf(pdf_rechnungen(r), "Rechnung_4112100566.pdf")],
        extra=["List-Unsubscribe: <https://eshop.wuerth.example/abmelden?k=58812207>", "Precedence: bulk",
               "X-Campaign-ID: winter-2026"]),
        "eingangsrechnung", True, 1, [beleg(r, "2026-12", "07.01.2027")], lieferantId="wuerth",
        notiz="ECHTE Rechnung eines bekannten Lieferanten im Werbe-Layout (Banner, Emoji-Betreff, List-Unsubscribe, "
              "Precedence bulk): muss eingangsrechnung werden, nie werbung.")


def gruppe13():
    G = "13-technik"
    neu("ohne-betreff", G, einfach(
        "t1", von_k("k11"), "", "2026-12-05 21:30",
        "Hallo Herr Muster,\n\nhier noch die Maße fürs Bad: Waschtisch 120 cm breit, Unterschrank max. 50 cm "
        "tief, Abfluss bei 38 cm von links. Spiegelschrank wäre auch schön.\n\nGruß Andrea Kraus",
        ohne_betreff=True),
        "kunde", True, 0, [], kundeId="k11", antwortNoetig=True, klasseErlaubt=["kundenanfrage"],
        notiz="Mail ganz ohne Subject-Kopfzeile; Kundin mit laufender Anfrage (Projekt 2026-049).")

    logo = logo_png()
    ang = pdf_text("Glaserei Fenzl", ["Glaserweg 11 · 85540 Haar"], "Angebot 26-A-118", [
        "Datum 07.12.2026 · Objekt: Praxis Dr. Lehner, Glasregal Wartebereich", "",
        ("tab", ["Pos.", "Leistung", "Menge", "Gesamt"], [20, 32, 160, 190]),
        ("tab", ["1", "Glasfachböden ESG 8 mm, satiniert, 900 × 300 mm", "6", "468,00 €"], [20, 32, 160, 190]),
        ("tab", ["2", "Edelstahl-Glashalter", "12", "138,00 €"], [20, 32, 160, 190]), "",
        "Angebotssumme netto 606,00 € zzgl. USt", "Gültig 4 Wochen."])
    html = ("<html><body><p>Hallo Herr Muster,</p><p>anbei unser Angebot für das Glasregal.</p><p>Viele Grüße<br>"
            "Markus Fenzl</p><p><img src=\"cid:logo-fenzl@glaserei-fenzl.example\" width=\"180\" height=\"54\" "
            "alt=\"Glaserei Fenzl\"></p></body></html>")
    teil = multi("mixed", [
        multi("related", [
            multi("alternative", [text("Hallo Herr Muster,\n\nanbei unser Angebot für das Glasregal.\n\n"
                                       "Viele Grüße\nMarkus Fenzl"), text(html, "html")], "t2alt"),
            datei(logo, "image/png", "image001.png", dispo="inline", cid="logo-fenzl@glaserei-fenzl.example"),
        ], "t2rel", extra=' type="multipart/alternative";'),
        pdf(ang, "Angebot_26-A-118.pdf"),
    ], "t2")
    neu("signaturlogo-inline-plus-pdf", G, mail(
        "t2", von_l("fenzl", "Markus Fenzl"), "Angebot Glasregal Praxis Dr. Lehner", "2026-12-07 13:10", teil,
        extra=["X-Mailer: Microsoft Outlook 16.0"]),
        "lieferantenangebot", True, 1, [], lieferantId="fenzl",
        notiz="Eingebettetes Signatur-Logo (inline, Content-ID, multipart/related) zählt nicht; echter Anhang ist "
              "nur das Angebots-PDF.")

    r = rg("roggemann", "2026-RE-119310", "07.12.2026", [
        P("Innentür Eiche furniert mit Zarge, 860 × 1985 mm", 2, "Stk", "520.00"),
    ], info=[("Kunden-Nr.", "K-445120"), ("Lieferdatum", "07.12.2026")], layout=1,
        texte=["Zahlbar innerhalb 30 Tagen netto bis 06.01.2027."])
    innen = einfach("t3-innen", von_l("roggemann", "Roggemann Rechnungsversand"), "Rechnung 2026-RE-119310",
                    "2026-12-07 06:30", "Sehr geehrte Damen und Herren,\n\nanbei Ihre Rechnung 2026-RE-119310.\n\n"
                    "Mit freundlichen Grüßen\nRoggemann",
                    anh=[pdf(pdf_rechnungen(r), "2026-RE-119310.pdf")],
                    an=[("Stefan Kern", "s.kern@schreinerei-muster.example")])
    teil = multi("mixed", [
        text("Hallo,\n\ndie Rechnung kam an meine Adresse statt an info@. Hänge dir die Original-Mail an.\n\n"
             "Stefan"), mail_anhang(innen, "Rechnung 2026-RE-119310.eml")], "t3")
    neu("angehaengte-mail-mit-rechnung", G, mail(
        "t3", ("Stefan Kern", "s.kern@schreinerei-muster.example"), "Fwd: Rechnung 2026-RE-119310",
        "2026-12-07 08:12", teil),
        "eingangsrechnung", True, 1, [beleg(r, "2026-12", "06.01.2027")], lieferantId="roggemann",
        notiz="Interner Kollege leitet die Lieferantenmail als Anhang (message/rfc822) weiter; die Rechnung liegt "
              "in der inneren Mail. Absender intern (eigene Domain), innerer Absender und IBAN passen: automatisch "
              "vertretbar (Ermessen; anders als die Weiterleitung von einer Privatadresse).")

    r = rg("lindner", "26-4495", "04.12.2026", [
        P("Abholung Zuschnitt Klöpfer Aschheim – Werkstatt Haar", 1, "Pauschale", "145.00"),
    ], info=[("Kunden-Nr.", "L-0981"), ("Leistungsdatum", "02.12.2026")], layout=2,
        texte=["Zahlbar bis 18.12.2026."])
    neu("pdf-als-dat-octet-stream", G, einfach(
        "t4", ("Scanner Lindner Büro", "scanner@lindner-logistik.example"), "Scan-Dokument", "2026-12-04 11:48",
        "Scanned with MFP-4500.\nPages: 1\n",
        anh=[datei(pdf_rechnungen(r), "application/octet-stream", "scan0001.dat")], cs="us-ascii", cte="7bit"),
        "eingangsrechnung", True, 1, [beleg(r, "2026-12", "18.12.2026")], lieferantId="lindner",
        notiz="Anhang heißt scan0001.dat, Content-Type application/octet-stream, ist aber eine Text-PDF mit "
              "Rechnung (Typ am Inhalt erkennen: %PDF). Betreff/Text nichtssagend.")

    neu("sehr-langer-betreff", G, einfach(
        "t5", von_k("k5", "Johanna Stein"),
        "AW: AW: WG: BV Wohnanlage Isarauen, Haus B – Los 7 Innenausbau/Schreinerarbeiten (Ihr Projekt 2026-041) – "
        "Rückfragen zur Bemusterung der Garderobenelemente und Fensterbänke, Terminabstimmung KW 51/52, Planstand "
        "Index C vom 01.12.2026, bitte um Rückmeldung bis Freitag", "2026-12-09 17:05",
        "Hallo Herr Muster,\n\nkönnen Sie uns bis Freitag die Muster für die Fensterbänke (HPL weiß und Eiche) "
        "zukommen lassen? Die Bemusterung mit dem Bauherrn wäre am 17.12. um 10 Uhr vor Ort.\n\nViele Grüße\n"
        "Johanna Stein",
        in_reply_to="<isarauen-b-3@hofmann-stein.example>",
        references=[f"<isarauen-b-{i}@hofmann-stein.example>" for i in range(1, 4)]),
        "kunde", True, 0, [], kundeId="k5", antwortNoetig=True,
        notiz="Sehr langer, mehrfach gefalteter Betreff mit Umlauten (RFC 2047) und AW/WG-Präfixen, "
              "Projektnummer mittendrin.")

    d = docx(["Wunschliste Küche – Familie Wallner", "Küchenzeile 4,20 m, L-Form mit Insel 2,00 × 1,00 m",
              "Fronten grifflos, matt, Farbe Salbei", "Hochschränke für Backofen und Kühlschrank",
              "Arbeitsplatte Eiche massiv 40 mm", "Budget ca. 25.000 €", "Wunschtermin: Mai 2027"])
    neu("kundenanfrage-word-dokument", G, einfach(
        "t6", ("Christian Wallner", "c.wallner@post.example"), "Anfrage Küchenumbau – Wunschliste anbei",
        "2026-12-06 20:22",
        "Guten Abend,\n\nwir planen einen Küchenumbau und haben unsere Wünsche in einer Word-Datei "
        "zusammengefasst. Melden Sie sich gerne für einen Termin.\n\nViele Grüße\nChristian Wallner",
        anh=[datei(d, "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                   "Wunschliste_Küche.docx", art="2047")]),
        "kundenanfrage", True, 1, [], antwortNoetig=True,
        notiz="Kundenanfrage mit .docx-Anhang (Dateiname RFC 2047 im Parameter, Outlook-Stil).")

    neu("leerer-anhang-null-bytes", G, einfach(
        "t7", von_k("k7"), "Foto vom Flur für die Garderobe", "2026-12-08 07:55",
        "Hallo Herr Muster,\n\nhier wie besprochen das Foto vom Flur mit der Steckdose.\n\nViele Grüße\n"
        "Julia Berger", anh=[datei(b"", "image/jpeg", "IMG_2041.jpg")]),
        "kunde", False, 1, [], kundeId="k7", antwortNoetig=True,
        notiz="Anhang mit 0 Bytes (Upload am Handy abgebrochen): Anhang ohne Inhalt → pruefen; die Kundin muss "
              "das Foto neu schicken.")


# ---------------------------------------------------------------------------------------------------------------
# Schreiben und Prüfen
# ---------------------------------------------------------------------------------------------------------------


def erzeugen():
    for f in (gruppe1, gruppe2, gruppe3, gruppe4, gruppe5, gruppe6, gruppe7, gruppe8, gruppe9, gruppe10, gruppe11,
              gruppe12, gruppe13):
        f()
    nummern = {}
    for i, (kurz, _, e) in enumerate(MAILS, 1):
        e["datei"] = f"{i:03d}-{kurz}.eml"
        nummern[kurz] = f"{i:03d}"
    os.makedirs(KORPUS, exist_ok=True)
    for alt in os.listdir(KORPUS):
        if alt.endswith(".eml"):
            os.remove(os.path.join(KORPUS, alt))
    eintraege = []
    for kurz, roh, e in MAILS:
        while "§" in e["notiz"]:
            a = e["notiz"].index("§")
            b = e["notiz"].index("§", a + 1)
            e["notiz"] = e["notiz"][:a] + nummern[e["notiz"][a + 1:b]] + e["notiz"][b + 1:]
        with open(os.path.join(KORPUS, e["datei"]), "wb") as fh:
            fh.write(roh)
        eintraege.append(e)
    stamm = {
        "lieferanten": [{k: v for k, v in l.items() if not k.startswith("_")} for l in LIEF.values()],
        "kunden": KUNDEN, "projekte": PROJEKTE,
    }
    with open(ERWARTET, "w", encoding="utf-8") as fh:
        json.dump({"heute": HEUTE, "stammdaten": stamm, "mails": eintraege}, fh, ensure_ascii=False, indent=1)
        fh.write("\n")


def pruefen():
    import email
    from email import policy
    from pypdf import PdfReader

    with open(ERWARTET, encoding="utf-8") as fh:
        erw = json.load(fh)
    fehler = []
    dateien = sorted(f for f in os.listdir(KORPUS) if f.endswith(".eml"))
    namen = [m["datei"] for m in erw["mails"]]
    if sorted(namen) != dateien or len(set(namen)) != len(namen):
        fehler.append("Dateiliste und erwartet.json passen nicht zusammen")
    if not 80 <= len(dateien) <= 100:
        fehler.append(f"{len(dateien)} Mails (soll 80..100)")
    gesamt = sum(os.path.getsize(os.path.join(KORPUS, f)) for f in dateien) + os.path.getsize(ERWARTET) + \
        os.path.getsize(os.path.abspath(__file__))
    if gesamt >= 4 * 1024 * 1024:
        fehler.append(f"Gesamtgröße {gesamt} ≥ 4 MB")
    klassen = {"kundenanfrage", "reklamation", "mahnung", "kunde", "eingangsrechnung", "zahlung", "lieferschein",
               "auftragsbestaetigung", "lieferantenangebot", "lieferant", "sonstiges", "werbung", "spam"}
    lids = {l["id"] for l in erw["stammdaten"]["lieferanten"]}
    kids = {k["id"] for k in erw["stammdaten"]["kunden"]}

    def zaehlen(msg):
        n = 0
        for teil in msg.iter_parts() if msg.is_multipart() else []:
            ct = teil.get_content_type()
            if ct == "message/rfc822":
                n += 1
                continue
            if teil.is_multipart():
                n += zaehlen(teil)
                continue
            if ct in ("message/delivery-status", "text/rfc822-headers"):
                continue
            dispo = teil.get_content_disposition()
            if dispo == "inline" and teil.get("Content-ID") and ct.startswith("image/"):
                continue
            if dispo == "attachment" or teil.get_filename():
                n += 1
        return n

    def inhalte(msg, texte, pdfs, roh_pdfs):
        for teil in msg.walk():
            ct = teil.get_content_type()
            if teil.is_multipart():
                continue
            if ct == "message/rfc822":
                continue  # walk() steigt selbst hinein
            data = teil.get_payload(decode=True)
            if data is None:
                continue
            if ct.startswith("text/") and not teil.get_filename():
                texte.append(data.decode(teil.get_content_charset() or "utf-8", "replace"))
            sammle(data, teil.get_filename() or "", texte, pdfs, roh_pdfs)

    def sammle(data, name, texte, pdfs, roh_pdfs):
        if data[:5] == b"%PDF-":
            leser = PdfReader(io.BytesIO(data))
            t = "\n".join(p.extract_text() or "" for p in leser.pages)
            pdfs.append((name, t))
            roh_pdfs.append(leser)
            try:
                for anh_name, inhalt in leser.attachments.items():
                    for x_ in inhalt:
                        texte.append(x_.decode("utf-8"))
            except Exception:
                pass
        elif data[:2] == b"PK":
            z = zipfile.ZipFile(io.BytesIO(data))
            for info in z.infolist():
                if info.flag_bits & 1:
                    continue
                sammle(z.read(info), info.filename, texte, pdfs, roh_pdfs)
        elif data[:5] == b"<?xml":
            texte.append(data.decode("utf-8"))

    for m in erw["mails"]:
        pfad = os.path.join(KORPUS, m["datei"])
        with open(pfad, "rb") as fh:
            msg = email.message_from_binary_file(fh, policy=policy.default)
        for k in ("Message-ID", "Date", "From", "To", "MIME-Version"):
            if not msg[k]:
                fehler.append(f"{m['datei']}: Kopf {k} fehlt")
        if msg.defects:
            fehler.append(f"{m['datei']}: Defekte {msg.defects}")
        n = zaehlen(msg)
        if n != m["anhaenge"]:
            fehler.append(f"{m['datei']}: {n} Anhänge gezählt, erwartet {m['anhaenge']}")
        if m["klasse"] not in klassen or any(k not in klassen for k in m.get("klasseErlaubt", [])):
            fehler.append(f"{m['datei']}: unbekannte Klasse")
        if m["lieferantId"] and m["lieferantId"] not in lids:
            fehler.append(f"{m['datei']}: Lieferant {m['lieferantId']} unbekannt")
        if m["kundeId"] and m["kundeId"] not in kids:
            fehler.append(f"{m['datei']}: Kunde {m['kundeId']} unbekannt")
        texte, pdfs, roh = [], [], []
        inhalte(msg, texte, pdfs, roh)
        kurz = m["datei"][4:-4]
        if PRUEF.get(kurz, {}).get("ohne_text"):
            if any(t.strip() for _, t in pdfs):
                fehler.append(f"{m['datei']}: Bild-PDF hat Text")
            continue
        for name, t in pdfs:
            if len(t.strip()) < 20:
                fehler.append(f"{m['datei']}: PDF {name} ohne lesbaren Text")
        if not m["ohneKi"]:
            continue
        alles = "\n".join(texte + [t for _, t in pdfs])
        for b in m["belege"]:
            if b["nummer"] and b["nummer"] not in alles:
                fehler.append(f"{m['datei']}: Nummer {b['nummer']} nicht im Inhalt")
            br = g(abs(D(str(b["brutto"]))))
            if de(br) not in alles and str(br) not in alles:
                fehler.append(f"{m['datei']}: Brutto {b['brutto']} nicht im Inhalt")
            if b["art"] != "Mahnung":
                nt = g(abs(D(str(b["netto"]))))
                if de(nt) not in alles and str(nt) not in alles:
                    fehler.append(f"{m['datei']}: Netto {b['netto']} nicht im Inhalt")
            j, mo, t_ = b["datum"].split("-")
            if f"{t_}.{mo}.{j}" not in alles and f"{j}{mo}{t_}" not in alles and b["datum"] not in alles:
                fehler.append(f"{m['datei']}: Datum {b['datum']} nicht im Inhalt")
            if b["periode"][:4] not in ("2026", "2027"):
                fehler.append(f"{m['datei']}: Periode {b['periode']}")
    # Rechenprobe: netto + USt = brutto in allen erwarteten Belegen ist nicht prüfbar (USt nicht im Format),
    # aber Gutschriften müssen negativ sein, alles andere positiv.
    for m in erw["mails"]:
        for b in m["belege"]:
            if (b["art"] == "Gutschrift") != (b["brutto"] < 0):
                fehler.append(f"{m['datei']}: Vorzeichen {b['art']} {b['brutto']}")
    return fehler, len(dateien), gesamt


if __name__ == "__main__":
    if "--nur-pruefen" not in sys.argv:
        erzeugen()
    else:
        for f in (gruppe1, gruppe2, gruppe3, gruppe4, gruppe5, gruppe6, gruppe7, gruppe8, gruppe9, gruppe10,
                  gruppe11, gruppe12, gruppe13):
            f()
    fehler, anzahl, groesse = pruefen()
    print(f"{anzahl} Mails, {groesse / 1024:.0f} KiB gesamt (inkl. erwartet.json und Skript)")
    for f in fehler:
        print("FEHLER:", f)
    sys.exit(1 if fehler else 0)
