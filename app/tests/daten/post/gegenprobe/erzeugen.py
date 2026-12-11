#!/usr/bin/env python3
"""Gegenprobe (Holdout) für den automatisierten Posteingang.

Erzeugt 60 Test-Mails unter ``korpus/`` und ``erwartet.json``. Unabhängig vom Hauptkorpus geschrieben:
andere Formulierungen, andere PDF-Layouts, andere Feldbezeichnungen. Alle Namen, Adressen und Domains
sind erfunden (.example), IBANs erfunden, aber prüfziffer-gültig.

Deterministisch: zweimal laufen lassen ergibt bytegleiche Dateien (reportlab ``invariant=1``, feste
MIME-Grenzen, feste Zeitstempel). Am Ende prüft das Skript sich selbst.

    python3 app/tests/daten/post/gegenprobe/erzeugen.py
"""
from __future__ import annotations

import io
import json
import re
from collections import OrderedDict, defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal as D
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import format_datetime, formataddr
from pathlib import Path

import pypdf
from PIL import Image, ImageDraw
from reportlab.lib.colors import Color, white, black
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

HIER = Path(__file__).resolve().parent
KORPUS = HIER / "korpus"
HAUPT = HIER.parent / "erwartet.json"
HEUTE = "2026-12-10"
AN = "info@schreinerei-muster.example"
CET = timezone(timedelta(hours=1))

WIR = ["Schreinerei Muster GmbH", "Gewerbering 14", "85540 Haar"]


# --------------------------------------------------------------------------------------------- Hilfen
def iban(land: str, bban: str) -> str:
    s = bban + land + "00"
    zahl = "".join(str(int(ch, 36)) for ch in s)
    pz = 98 - int(zahl) % 97
    return f"{land}{pz:02d}{bban}"


def iban_ok(i: str) -> bool:
    s = i[4:] + i[:4]
    return int("".join(str(int(ch, 36)) for ch in s)) % 97 == 1


def iban_lesbar(i: str) -> str:
    return " ".join(i[k:k + 4] for k in range(0, len(i), 4))


def q(x) -> D:
    return D(x).quantize(D("0.01"), rounding=ROUND_HALF_UP)


def eur(x) -> str:
    x = q(x)
    s = f"{abs(x):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return ("-" if x < 0 else "") + s


def zahl(x) -> str:
    x = D(x)
    if x == x.to_integral():
        return str(int(x))
    return f"{x.normalize()}".replace(".", ",")


def tag(s: str) -> date:
    return date.fromisoformat(s)


def de(d: date, kurz=False) -> str:
    return d.strftime("%d.%m.%y" if kurz else "%d.%m.%Y")


# --------------------------------------------------------------------------------------------- Stammdaten
NEUE_LIEFERANTEN = [
    {"id": "kessler", "name": "Beschlag-Union Kessler GmbH", "email": "rechnung@kessler-beschlag.example",
     "emails": ["kessler-beschlag.example"], "iban": iban("DE", "70150000" + "0091827364"), "kreditor": "70017",
     "aufwandskonto": "3400", "zahlart": "ueberweisung", "rechnungMonatlich": False,
     "sortiment": "Beschläge, Schubkastensysteme, Griffe (Großhandel)"},
    {"id": "danner", "name": "Maschinenservice Danner", "email": "service@danner-maschinenservice.example",
     "emails": ["danner-maschinenservice.example"], "iban": iban("DE", "70020270" + "0015577340"),
     "kreditor": "70018", "aufwandskonto": "4805", "zahlart": "ueberweisung", "rechnungMonatlich": False,
     "sortiment": "Wartung und Reparatur Holzbearbeitungsmaschinen, Wartungsverträge"},
    {"id": "zeller", "name": "Zeller Werkzeugtechnik GmbH", "email": "rechnung@zeller-werkzeug.example",
     "emails": ["zeller-werkzeug.example"], "iban": iban("DE", "61450050" + "0040871236"), "kreditor": "70019",
     "aufwandskonto": "4985", "zahlart": "ueberweisung", "rechnungMonatlich": False,
     "sortiment": "Fräswerkzeuge, Sägeblätter, Spannmittel"},
    {"id": "brunner", "name": "Textilservice Brunner GmbH", "email": "fibu@brunner-textil.example",
     "emails": ["brunner-textil.example"], "iban": iban("DE", "70169464" + "0000771955"), "kreditor": "70020",
     "aufwandskonto": "4980", "zahlart": "lastschrift", "rechnungMonatlich": True,
     "sortiment": "Mietberufskleidung, Schmutzfangmatten (Mietservice)"},
]
NEUE_KUNDEN = [
    {"id": "k13", "nr": "10013", "name": "Monika Hartl", "firma": "", "email": "monika.hartl@mail.example",
     "strasse": "Kastanienallee 5", "plz": "85649", "ort": "Brunnthal", "telefon": "08104 5550 513"},
    {"id": "k14", "nr": "10014", "name": "Markus Aigner", "firma": "Physiotherapie Aigner GmbH",
     "email": "empfang@physio-aigner.example", "strasse": "Wasserburger Landstraße 110", "plz": "81827",
     "ort": "München", "telefon": "089 5550 1414"},
    {"id": "k15", "nr": "10015", "name": "Christian Riedl", "firma": "", "email": "c.riedl@post.example",
     "strasse": "Feldkirchner Straße 22", "plz": "85622", "ort": "Feldkirchen", "telefon": "0172 5550 1515"},
]
FREMD_IBAN_WUERTH = iban("DE", "10010010" + "0987654321")
FREMD_IBAN_INKASSO = iban("LT", "73000" + "10123456789")
EIGENE_IBAN = iban("DE", "70190000" + "0001234410")  # unser Konto (Lastschrift-Belastung)

ADRESSE = {
    "kloepfer": ("Klöpfer Holz GmbH & Co. KG", "Sägewerkstraße 3", "85570 Markt Schwaben", "DE811402377"),
    "roggemann": ("Roggemann Holzhandel GmbH", "Industriestraße 40", "85748 Garching", "DE129833014"),
    "seefelder": ("Seefelder Beschlagtechnik GmbH", "Am Gewerbepark 9", "82229 Seefeld", "DE131500872"),
    "wuerth": ("Würth Niederlassung München-Nord", "Handelsweg 12", "80939 München", "DE146200981"),
    "schaerfdienst": ("Schärfdienst Huber", "Mühlweg 2", "85614 Kirchseeon", "DE287711034"),
    "lackwerk": ("Lackwerk Bergmann GmbH", "Farbenstraße 17", "83022 Rosenheim", "DE128844510"),
    "kreuzer": ("Kreuzer Entsorgung GmbH", "Deponieweg 5", "85609 Aschheim", "DE813377201"),
    "lindner": ("Spedition Lindner GmbH", "Logistikpark 8", "85356 Freising", "DE128900456"),
    "wagner": ("Steuerkanzlei Wagner & Partner mbB", "Prinzregentenstraße 50", "81675 München", "DE299100223"),
    "fenzl": ("Glaserei Fenzl", "Glasergasse 4", "85540 Haar", "DE265500187"),
    "gruber": ("Metzgerei und Partyservice Gruber", "Marktplatz 3", "85540 Haar", "DE131288045"),
    "pichler": ("Hausmeisterservice Pichler", "Ahornweg 11", "85579 Neubiberg", ""),
    "leasing": ("Maschinenleasing Süd GmbH", "Leasingring 1", "86150 Augsburg", "DE127766015"),
    "telenetz": ("TeleNetz AG", "Netzallee 100", "10115 Berlin", "DE811900333"),
    "kessler": ("Beschlag-Union Kessler GmbH", "Großhandelsring 21", "85375 Neufahrn", "DE318822640"),
    "danner": ("Maschinenservice Danner", "Werkstattweg 6", "85435 Erding", "DE276611902"),
    "zeller": ("Zeller Werkzeugtechnik GmbH", "Schneidenstraße 14", "73430 Aalen", "DE145522089"),
    "brunner": ("Textilservice Brunner GmbH", "Wäschereistraße 2", "85748 Garching", "DE305119774"),
}


def stammdaten():
    alt = json.loads(HAUPT.read_text(encoding="utf-8"))["stammdaten"]
    return {
        "lieferanten": alt["lieferanten"] + NEUE_LIEFERANTEN,
        "kunden": alt["kunden"] + NEUE_KUNDEN,
        "projekte": alt["projekte"],
    }


STAMM = stammdaten()
LIEF = {l["id"]: l for l in STAMM["lieferanten"]}


# --------------------------------------------------------------------------------------------- Rechnen
class P:
    """Rechnungsposition."""

    def __init__(self, text, menge, ep, einheit="Stk", satz=19, nr="", extra=None):
        self.text, self.menge, self.ep, self.einheit = text, D(str(menge)), D(str(ep)), einheit
        self.satz, self.nr, self.extra = satz, nr, extra or []
        self.gp = q(self.menge * self.ep)


def rechnen(pos, rabatt=None, fracht=None):
    netto = defaultdict(D)
    for p in pos:
        netto[p.satz] += p.gp
    waren = sum((p.gp for p in pos), D(0))
    r = {"waren": waren, "rabattBetrag": D(0), "fracht": D(0)}
    if rabatt:
        r["rabattBetrag"] = -q(netto[19] * D(str(rabatt)) / 100)
        netto[19] += r["rabattBetrag"]
    if fracht:
        r["fracht"] = q(fracht)
        netto[19] += r["fracht"]
    ust = {s: q(n * s / 100) for s, n in netto.items()}
    r["nettoJe"] = dict(sorted(netto.items()))
    r["ustJe"] = dict(sorted(ust.items()))
    r["netto"] = sum(netto.values(), D(0))
    r["ust"] = sum(ust.values(), D(0))
    r["brutto"] = r["netto"] + r["ust"]
    return r


# --------------------------------------------------------------------------------------------- PDF
GRAU = Color(0.92, 0.92, 0.92)
DUNKEL = Color(0.16, 0.2, 0.28)
FETT = {"Helvetica": "Helvetica-Bold", "Times-Roman": "Times-Bold", "Courier": "Courier-Bold"}


class Blatt:
    def __init__(self, groesse=A4, titel="", autor=""):
        self.buf = io.BytesIO()
        self.c = canvas.Canvas(self.buf, pagesize=groesse, invariant=1)
        self.c.setTitle(titel)
        self.c.setAuthor(autor)
        self.c.setCreator("Gegenprobe Posteingang")
        self.W, self.H = groesse

    def t(self, x, y, s, font="Helvetica", size=9, align="l", farbe=black):
        c = self.c
        c.setFillColor(farbe)
        c.setFont(font, size)
        if align == "r":
            c.drawRightString(x, y, s)
        elif align == "c":
            c.drawCentredString(x, y, s)
        else:
            c.drawString(x, y, s)
        c.setFillColor(black)

    def linie(self, x1, y1, x2, y2, w=0.5):
        self.c.setLineWidth(w)
        self.c.line(x1, y1, x2, y2)

    def kasten(self, x, y, w, h, fill=None, stroke=1):
        if fill is not None:
            self.c.setFillColor(fill)
        self.c.rect(x, y, w, h, fill=1 if fill is not None else 0, stroke=stroke)
        self.c.setFillColor(black)

    def neu(self):
        self.c.showPage()

    def fertig(self) -> bytes:
        self.c.save()
        return self.buf.getvalue()


def tabelle(b, x0, y, spalten, zeilen, font, size=8.5, kopf_fill=None, kopf_farbe=black, linien=True, abstand=13):
    """spalten: [(titel, breite, align)]; zeilen: [[str,...]]. Gibt neues y zurück."""
    breite = sum(s[1] for s in spalten)
    if kopf_fill is not None:
        b.kasten(x0, y - 4, breite, abstand + 2, fill=kopf_fill, stroke=0)
    x = x0
    for titel, w, al in spalten:
        b.t(x + w - 3 if al == "r" else x + 3, y, titel, FETT[font], size, "r" if al == "r" else "l", kopf_farbe)
        x += w
    y -= 5
    if linien:
        b.linie(x0, y, x0 + breite, y, 0.7)
    y -= abstand
    for z in zeilen:
        x = x0
        for (titel, w, al), wert in zip(spalten, z):
            assert stringWidth(wert, font, size) <= w - 4, f"Zelle zu breit: {wert!r} ({w})"
            b.t(x + w - 3 if al == "r" else x + 3, y, wert, font, size, "r" if al == "r" else "l")
            x += w
        y -= abstand
    if linien:
        b.linie(x0, y + abstand - 4, x0 + breite, y + abstand - 4, 0.7)
    return y - 6


def summen_zeilen(r):
    s = r["summe"]
    L = r["labels"]
    out = []
    if r.get("rabatt") or r.get("fracht"):
        out.append((L.get("waren", "Warenwert"), eur(s["waren"])))
        if r.get("rabatt"):
            out.append((L["rabatt"], eur(s["rabattBetrag"])))
        if r.get("fracht"):
            out.append((L["fracht"], eur(s["fracht"])))
    mehrere = len(s["nettoJe"]) > 1
    if mehrere:
        for satz, n in s["nettoJe"].items():
            out.append((L["nettoSatz"].format(satz=satz), eur(n)))
        for satz, u in s["ustJe"].items():
            out.append((L["ust"].format(satz=satz), eur(u)))
    else:
        satz = next(iter(s["nettoJe"]))
        out.append((L["netto"], eur(s["netto"])))
        out.append((L["ust"].format(satz=satz), eur(s["ust"])))
    out.append((L["brutto"], eur(s["brutto"])))
    return out


def pos_zeilen(r):
    art = r.get("spaltenArt", "std")
    z = []
    for i, p in enumerate(r["pos"], 1):
        if art == "std":
            z.append([str(i), p.nr, p.text, zahl(p.menge), p.einheit, eur(p.ep), eur(p.gp)])
        elif art == "kurz":
            z.append([zahl(p.menge) + " " + p.einheit, p.text, eur(p.ep), eur(p.gp)])
        elif art == "mitsatz":
            z.append([str(i), p.text, zahl(p.menge), eur(p.ep), f"{p.satz} %", eur(p.gp)])
        elif art == "ls":
            z.append([str(i)] + p.extra + [p.text, zahl(p.menge), p.einheit, eur(p.ep), eur(p.gp)])
        elif art == "fracht":
            z.append(p.extra + [p.text, eur(p.gp)])
        elif art == "eshop":
            z.append([p.nr, p.text, zahl(p.menge), eur(p.ep), eur(p.gp)])
    return z


SPALTEN = {
    "std": [("Pos", 24, "l"), ("Art.-Nr.", 58, "l"), ("Bezeichnung", 228, "l"), ("Menge", 36, "r"),
            ("ME", 28, "l"), ("Einzelpreis", 59, "r"), ("Gesamt", 62, "r")],
    "kurz": [("Menge", 70, "l"), ("Leistung / Artikel", 220, "l"), ("Preis", 50, "r"), ("Betrag", 55, "r")],
    "mitsatz": [("Nr.", 24, "l"), ("Bezeichnung", 200, "l"), ("Anz.", 34, "r"), ("E-Preis", 55, "r"),
                ("USt", 34, "r"), ("Netto", 60, "r")],
    "ls": [("Pos", 22, "l"), ("LS-Nr.", 52, "l"), ("Lieferung", 52, "l"), ("Artikel", 170, "l"),
           ("Menge", 36, "r"), ("ME", 26, "l"), ("EP", 52, "r"), ("Betrag", 60, "r")],
    "fracht": [("Auftrag", 70, "l"), ("KW", 40, "l"), ("Abholung", 150, "l"), ("Zustellung", 190, "l"),
               ("Gewicht kg", 70, "r"), ("Leistung", 150, "l"), ("Fracht EUR", 80, "r")],
    "eshop": [("Art.-Nr. / Item", 80, "l"), ("Bezeichnung / Description", 230, "l"), ("Menge / Qty", 60, "r"),
              ("Preis / Price", 60, "r"), ("Summe / Total", 65, "r")],
}


def fusszeilen(r):
    a = ADRESSE[r["lief"]]
    i = r.get("iban", LIEF.get(r["lief"], {}).get("iban", ""))
    zeilen = [f"{a[0]} · {a[1]} · {a[2]}"]
    if a[3]:
        zeilen.append(f"USt-IdNr. {a[3]}")
    if i:
        zeilen.append(f"Bankverbindung: IBAN {iban_lesbar(i)}")
    return zeilen


def L_rechts(r, b):
    f = r.get("font", "Helvetica")
    a = ADRESSE[r["lief"]]
    b.t(50, 790, a[0], FETT[f], 16)
    b.t(50, 774, r.get("slogan", ""), f, 8.5)
    b.t(50, 735, f"{a[0]} · {a[1]} · {a[2]}", f, 6.5)
    b.linie(50, 732, 260, 732, 0.3)
    y = 718
    for z in WIR:
        b.t(50, y, z, f, 10)
        y -= 13
    y = 730
    for lab, wert in r["kopf"]:
        b.t(345, y, lab, f, 9)
        b.t(545, y, wert, f, 9, "r")
        y -= 13
    y = 640
    b.t(50, y, r["titel"], FETT[f], 14)
    y -= 20
    for z in r.get("vortext", []):
        b.t(50, y, z, f, 9.5)
        y -= 13
    y -= 6
    zeilen = pos_zeilen(r)
    sp = SPALTEN[r.get("spaltenArt", "std")]
    pro_seite = r.get("proSeite", 99)
    teile = [zeilen[k:k + pro_seite] for k in range(0, len(zeilen), pro_seite)]
    gps = [p.gp for p in r["pos"]]
    lauf = D(0)
    idx = 0
    for n, teil in enumerate(teile):
        if n > 0:
            b.neu()
            b.t(50, 800, f"{a[0]} – {r['titel']} {r['nummer']} – Seite {n + 1} von {len(teile)}", f, 9)
            y = 770
            b.t(400, y, "Übertrag von Seite %d" % n, FETT[f], 9, "r")
            b.t(545, y, eur(lauf), FETT[f], 9, "r")
            y -= 22
        y = tabelle(b, 50, y, sp, teil, f, 8.5, kopf_fill=GRAU)
        lauf += sum(gps[idx:idx + len(teil)], D(0))
        idx += len(teil)
        if n < len(teile) - 1:
            b.t(400, y - 4, "Übertrag", FETT[f], 9, "r")
            b.t(545, y - 4, eur(lauf), FETT[f], 9, "r")
            b.t(50, 40, f"Seite {n + 1} von {len(teile)}", f, 7)
    y -= 6
    for lab, wert in summen_zeilen(r):
        letzte = lab == r["labels"]["brutto"]
        if letzte:
            b.linie(345, y + 10, 545, y + 10, 0.8)
        b.t(345, y, lab, FETT[f] if letzte else f, 9.5)
        b.t(545, y, wert + " €", FETT[f] if letzte else f, 9.5, "r")
        y -= 14
    y -= 12
    for z in r.get("nachtext", []):
        b.t(50, y, z, f, 9)
        y -= 12
    y = 70
    for z in fusszeilen(r):
        b.t(297, y, z, f, 7, "c")
        y -= 9


def L_seitlich(r, b):
    r.setdefault("spaltenArt", "kurz")
    f = r.get("font", "Helvetica")
    a = ADRESSE[r["lief"]]
    b.kasten(0, 0, 150, b.H, fill=GRAU, stroke=0)
    b.t(20, 800, a[0].split(" ")[0], FETT[f], 15)
    b.t(20, 786, " ".join(a[0].split(" ")[1:]), f, 8)
    y = 720
    for lab, wert in r["kopf"]:
        b.t(20, y, lab, f, 7.5, farbe=Color(0.35, 0.35, 0.35))
        b.t(20, y - 12, wert, FETT[f], 9.5)
        y -= 32
    y = 200
    i = r.get("iban", LIEF.get(r["lief"], {}).get("iban", ""))
    zeilen = [a[1], a[2], ""] + ([f"USt-IdNr. {a[3]}"] if a[3] else []) + ["", "Bankverbindung", iban_lesbar(i)]
    for z in zeilen:
        b.t(20, y, z, f, 6.8)
        y -= 9
    y = 770
    for z in WIR:
        b.t(175, y, z, f, 10)
        y -= 13
    y = 680
    b.t(175, y, r["titel"], FETT[f], 15)
    y -= 22
    for z in r.get("vortext", []):
        b.t(175, y, z, f, 9)
        y -= 12
    y -= 8
    y = tabelle(b, 175, y, SPALTEN[r.get("spaltenArt", "kurz")], pos_zeilen(r), f, 8.5)
    y -= 4
    for lab, wert in summen_zeilen(r):
        letzte = lab == r["labels"]["brutto"]
        b.t(420, y, lab, FETT[f] if letzte else f, 9, "r")
        b.t(570, y, wert, FETT[f] if letzte else f, 9, "r")
        y -= 13
    y -= 14
    for z in r.get("nachtext", []):
        b.t(175, y, z, f, 8.5)
        y -= 12


def L_band(r, b):
    f = "Helvetica"
    a = ADRESSE[r["lief"]]
    b.kasten(0, b.H - 70, b.W, 70, fill=DUNKEL, stroke=0)
    b.t(40, b.H - 42, a[0].upper(), FETT[f], 17, farbe=white)
    b.t(555, b.H - 30, f"{a[1]}, {a[2]}", f, 8, "r", farbe=white)
    b.t(555, b.H - 42, LIEF.get(r["lief"], {}).get("email", ""), f, 8, "r", farbe=white)
    y = 735
    for z in WIR:
        b.t(40, y, z, f, 10)
        y -= 13
    y = 660
    b.t(40, y, r["titel"], FETT[f], 18)
    y -= 34
    x = 40
    for lab, wert in r["kopf"]:
        b.kasten(x, y - 8, 125, 30, stroke=1)
        b.t(x + 5, y + 12, lab, f, 7)
        b.t(x + 5, y - 1, wert, FETT[f], 9.5)
        x += 129
    y -= 30
    for z in r.get("vortext", []):
        b.t(40, y, z, f, 9)
        y -= 12
    y -= 10
    y = tabelle(b, 40, y, SPALTEN[r.get("spaltenArt", "std")], pos_zeilen(r), f, 8.5,
                kopf_fill=DUNKEL, kopf_farbe=white)
    for lab, wert in summen_zeilen(r):
        letzte = lab == r["labels"]["brutto"]
        if letzte:
            b.kasten(345, y - 5, 210, 17, fill=GRAU, stroke=0)
        b.t(350, y, lab, FETT[f] if letzte else f, 9.5)
        b.t(550, y, wert, FETT[f] if letzte else f, 9.5, "r")
        y -= 15
    y -= 12
    for z in r.get("nachtext", []):
        b.t(40, y, z, f, 9)
        y -= 12
    y = 60
    b.linie(40, 72, 555, 72, 0.3)
    for z in fusszeilen(r):
        b.t(40, y, z, f, 7)
        y -= 9


def L_zeile(r, b):
    f = r.get("font", "Times-Roman")
    a = ADRESSE[r["lief"]]
    b.t(297, 805, a[0], FETT[f], 17, "c")
    b.t(297, 790, f"{a[1]} | {a[2]}", f, 9, "c")
    b.linie(50, 782, 545, 782, 1)
    y = 740
    for z in WIR:
        b.t(50, y, z, f, 11)
        y -= 14
    y = 650
    b.t(50, y, r["kopfzeile"], FETT[f], 13)
    y -= 18
    for lab, wert in r["kopf"]:
        b.t(50, y, f"{lab}: {wert}", f, 10)
        y -= 13
    for z in r.get("vortext", []):
        b.t(50, y, z, f, 10)
        y -= 13
    y -= 10
    y = tabelle(b, 50, y, SPALTEN[r.get("spaltenArt", "std")], pos_zeilen(r), f, 9, linien=True)
    for lab, wert in summen_zeilen(r):
        b.t(440, y, lab, f, 10, "r")
        b.t(545, y, wert, f, 10, "r")
        y -= 14
    y -= 14
    for z in r.get("nachtext", []):
        b.t(50, y, z, f, 10)
        y -= 13
    y = 68
    for z in fusszeilen(r):
        b.t(297, y, z, f, 8, "c")
        y -= 10


def L_edv(r, b):
    f = "Courier"
    a = ADRESSE[r["lief"]]
    zeilen = [a[0].upper(), f"{a[1]}  {a[2]}", "", ""]
    zeilen += [f"  {z}" for z in WIR] + ["", ""]
    zeilen += [f"{r['titel']:<40}" + "".join(f"{lab}: {wert}   " for lab, wert in r["kopf"][:1])]
    for lab, wert in r["kopf"][1:]:
        zeilen.append(f"{'':<40}{lab}: {wert}")
    zeilen.append("")
    zeilen += r.get("vortext", [])
    zeilen.append("-" * 86)
    zeilen.append(f"{'POS':<4}{'BEZEICHNUNG':<44}{'MENGE':>8} {'ME':<5}{'PREIS':>11}{'BETRAG':>13}")
    zeilen.append("-" * 86)
    for i, p in enumerate(r["pos"], 1):
        zeilen.append(f"{i:<4}{p.text[:43]:<44}{zahl(p.menge):>8} {p.einheit:<5}{eur(p.ep):>11}{eur(p.gp):>13}")
    zeilen.append("-" * 86)
    for lab, wert in summen_zeilen(r):
        zeilen.append(f"{'':<40}{lab:<30}{wert:>16}")
    zeilen.append("=" * 86)
    zeilen.append("")
    zeilen += r.get("nachtext", [])
    zeilen += [""] + fusszeilen(r)
    y = 800
    for z in zeilen:
        b.t(40, y, z, f, 8.6)
        y -= 11


def L_brief(r, b):
    r.setdefault("spaltenArt", "kurz")
    f = "Helvetica"
    a = ADRESSE[r["lief"]]
    y = 805
    for z in [a[0], a[1], a[2], LIEF.get(r["lief"], {}).get("email", "")]:
        b.t(545, y, z, FETT[f] if z == a[0] else f, 9.5 if z == a[0] else 8.5, "r")
        y -= 12
    y = 720
    for z in WIR:
        b.t(60, y, z, f, 10.5)
        y -= 14
    y = 640
    for lab, wert in r["kopf"]:
        b.t(60, y, f"{lab}:", f, 10)
        b.t(170, y, wert, f, 10)
        y -= 14
    y -= 14
    b.t(60, y, r["titel"], FETT[f], 13)
    y -= 24
    for z in r.get("vortext", []):
        b.t(60, y, z, f, 10)
        y -= 14
    y -= 6
    y = tabelle(b, 60, y, SPALTEN["kurz"], pos_zeilen(r), f, 9.5, linien=False, abstand=15)
    b.linie(300, y + 10, 535, y + 10, 0.5)
    for lab, wert in summen_zeilen(r):
        b.t(330, y - 4, lab, f, 10)
        b.t(535, y - 4, wert + " EUR", f, 10, "r")
        y -= 15
    y -= 20
    for z in r.get("nachtext", []):
        b.t(60, y, z, f, 10)
        y -= 14


def L_eshop(r, b):
    r["spaltenArt"] = "eshop"
    f = "Helvetica"
    b.kasten(40, 780, 120, 36, fill=Color(0.8, 0.1, 0.1), stroke=0)
    b.t(100, 793, "eShop", FETT[f], 16, "c", farbe=white)
    b.t(555, 805, "Rechnung / Invoice", FETT[f], 16, "r")
    y = 760
    for lab, wert in r["kopf"]:
        b.t(380, y, lab, f, 8)
        b.t(555, y, wert, FETT[f], 8.5, "r")
        y -= 12
    y = 740
    b.t(40, y, "Rechnungsanschrift / Billing address", f, 7)
    y -= 13
    for z in WIR:
        b.t(40, y, z, f, 9.5)
        y -= 12
    y = 640
    for z in r.get("vortext", []):
        b.t(40, y, z, f, 8.5)
        y -= 11
    y -= 8
    y = tabelle(b, 40, y, SPALTEN["eshop"], pos_zeilen(r), f, 8, kopf_fill=GRAU)
    for lab, wert in summen_zeilen(r):
        b.t(470, y, lab, f, 8.5, "r")
        b.t(555, y, "EUR " + wert, FETT[f], 8.5, "r")
        y -= 13
    y -= 14
    for z in r.get("nachtext", []):
        b.t(40, y, z, f, 8.5)
        y -= 11
    y = 60
    for z in fusszeilen(r):
        b.t(40, y, z, f, 6.5)
        y -= 8


def L_quer(r, b):
    f = "Helvetica"
    a = ADRESSE[r["lief"]]
    b.t(40, 555, a[0], FETT[f], 15)
    b.t(40, 541, f"{a[1]} · {a[2]} · Disposition und Abrechnung", f, 8)
    y = 500
    for z in WIR:
        b.t(40, y, z, f, 10)
        y -= 13
    y = 540
    for lab, wert in r["kopf"]:
        b.t(600, y, lab, f, 9)
        b.t(800, y, wert, FETT[f], 9, "r")
        y -= 13
    y = 430
    b.t(40, y, r["titel"], FETT[f], 13)
    y -= 18
    for z in r.get("vortext", []):
        b.t(40, y, z, f, 9)
        y -= 12
    y -= 6
    y = tabelle(b, 40, y, SPALTEN["fracht"], pos_zeilen(r), f, 8.5, kopf_fill=GRAU)
    for lab, wert in summen_zeilen(r):
        b.t(690, y, lab, FETT[f], 9.5, "r")
        b.t(800, y, wert, FETT[f], 9.5, "r")
        y -= 14
    y -= 10
    for z in r.get("nachtext", []):
        b.t(40, y, z, f, 9)
        y -= 12
    b.t(421, 30, "   ·   ".join(fusszeilen(r)), f, 7, "c")


def L_kanzlei(r, b):
    f = "Times-Roman"
    a = ADRESSE[r["lief"]]
    b.t(545, 800, a[0], FETT[f], 14, "r")
    b.t(545, 786, "Steuerberater · vereidigte Buchprüfer", "Times-Italic", 9, "r")
    b.t(545, 774, f"{a[1]} · {a[2]}", f, 9, "r")
    y = 720
    for z in WIR:
        b.t(60, y, z, f, 11)
        y -= 14
    y = 640
    for lab, wert in r["kopf"]:
        b.t(380, y, lab, f, 10)
        b.t(545, y, wert, f, 10, "r")
        y -= 13
    y = 580
    b.t(60, y, r["titel"], FETT[f], 13)
    y -= 22
    for z in r.get("vortext", []):
        b.t(60, y, z, f, 10.5)
        y -= 14
    y -= 8
    for p in r["pos"]:
        b.t(60, y, p.text, f, 10.5)
        if p.menge != 1:
            b.t(380, y, f"{zahl(p.menge)} × {eur(p.ep)}", f, 10, "r")
        b.t(545, y, eur(p.gp), f, 10.5, "r")
        y -= 15
        for z in p.extra:
            b.t(75, y, z, "Times-Italic", 9)
            y -= 12
    b.linie(380, y + 8, 545, y + 8, 0.6)
    y -= 6
    for lab, wert in summen_zeilen(r):
        b.t(380, y, lab, f, 10.5)
        b.t(545, y, wert + " €", f, 10.5, "r")
        y -= 15
    y -= 20
    for z in r.get("nachtext", []):
        b.t(60, y, z, f, 10.5)
        y -= 14
    y = 70
    for z in fusszeilen(r):
        b.t(297, y, z, f, 8, "c")
        y -= 10


LAYOUTS = {"rechts": L_rechts, "seitlich": L_seitlich, "band": L_band, "zeile": L_zeile, "edv": L_edv,
           "brief": L_brief, "eshop": L_eshop, "quer": L_quer, "kanzlei": L_kanzlei}


def rechnung_pdf(r) -> bytes:
    groesse = landscape(A4) if r["layout"] == "quer" else A4
    b = Blatt(groesse, r.get("titel") or r["kopfzeile"], ADRESSE[r["lief"]][0])
    LAYOUTS[r["layout"]](r, b)
    return b.fertig()


def text_pdf(titel, zeilen, autor="", font="Helvetica", groesse=A4, kopf=None) -> bytes:
    """Einfaches Schreiben: Titel + Zeilen (Seitenumbruch automatisch)."""
    b = Blatt(groesse, titel, autor)
    y = b.H - 60
    if kopf:
        for z in kopf:
            b.t(50, y, z, FETT[font] if z == kopf[0] else font, 12 if z == kopf[0] else 8.5)
            y -= 14
        b.linie(50, y + 4, b.W - 50, y + 4)
        y -= 20
    b.t(50, y, titel, FETT[font], 14)
    y -= 26
    for z in zeilen:
        if y < 60:
            b.neu()
            y = b.H - 60
        fett = z.startswith("**")
        groesse_ = 8.2 if font == "Courier" else 9.5
        assert 50 + stringWidth(z.strip("*"), font, groesse_) < b.W - 30, f"Zeile zu breit: {z!r}"
        b.t(50, y, z.strip("*"), FETT[font] if fett else font, groesse_)
        y -= 13
    return b.fertig()


def grundriss_pdf() -> bytes:
    b = Blatt(landscape(A4), "Grundriss Ankleide DG", "Familie Obermaier")
    c = b.c
    b.t(40, 560, "Grundriss Dachgeschoss – Ankleidezimmer (Maßstab ca. 1:25, Maße in cm)", FETT["Helvetica"], 13)
    b.t(40, 545, "Bauvorhaben: Einfamilienhaus Obermaier, Am Weiher 7, 85662 Hohenbrunn – Skizze Bauherr", "Helvetica", 9)
    x0, y0, w, h = 120, 120, 552, 336  # 345 x 210 cm
    c.setLineWidth(4)
    c.rect(x0, y0, w, h)
    c.setLineWidth(1)
    c.setDash(4, 3)
    c.line(x0, y0 + h - 96, x0 + w, y0 + h - 96)  # Dachschräge
    c.setDash()
    b.t(x0 + w / 2, y0 + h - 88, "Dachschräge ab 140 cm Kniestock, 38°", "Helvetica", 9, "c")
    c.setFillColor(GRAU)
    c.rect(x0 + 8, y0 + 8, w - 16, 96, fill=1, stroke=1)
    c.setFillColor(black)
    b.t(x0 + w / 2, y0 + 52, "Wunsch: Schrankwand über ganze Länge, Tiefe 60, Höhe bis Schräge", "Helvetica", 10, "c")
    c.line(x0 + w - 130, y0 + h, x0 + w - 130, y0 + h - 60)
    c.arc(x0 + w - 220, y0 + h - 90, x0 + w - 40, y0 + h + 90, 180, 90)
    b.t(x0 + w - 135, y0 + h + 8, "Tür 88,5", "Helvetica", 9)
    c.setLineWidth(6)
    c.line(x0, y0 + 150, x0, y0 + 250)
    c.setLineWidth(1)
    b.t(x0 - 70, y0 + 200, "Fenster 100", "Helvetica", 9)
    b.t(x0 + w / 2, y0 - 24, "345", FETT["Helvetica"], 11, "c")
    c.line(x0, y0 - 12, x0 + w, y0 - 12)
    b.t(x0 + w + 28, y0 + h / 2, "210", FETT["Helvetica"], 11, "c")
    c.line(x0 + w + 12, y0, x0 + w + 12, y0 + h)
    b.t(40, 70, "Raumhöhe 2,48 m (Mitte), Steckdose links neben Fenster bei 30 cm. Boden: Eiche Parkett.", "Helvetica", 9)
    return b.fertig()


# --------------------------------------------------------------------------------------------- E-Rechnung
def cii_xml(d) -> bytes:
    zeilen = []
    for i, p in enumerate(d["pos"], 1):
        zeilen.append(f"""  <ram:IncludedSupplyChainTradeLineItem>
   <ram:AssociatedDocumentLineDocument><ram:LineID>{i}</ram:LineID></ram:AssociatedDocumentLineDocument>
   <ram:SpecifiedTradeProduct><ram:SellerAssignedID>{p.nr}</ram:SellerAssignedID><ram:Name>{p.text}</ram:Name></ram:SpecifiedTradeProduct>
   <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>{p.ep:.2f}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
   <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="{d['unit'].get(p.einheit, 'H87')}">{p.menge:.2f}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
   <ram:SpecifiedLineTradeSettlement>
    <ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>{p.satz}.00</ram:RateApplicablePercent></ram:ApplicableTradeTax>
    <ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>{p.gp:.2f}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>
   </ram:SpecifiedLineTradeSettlement>
  </ram:IncludedSupplyChainTradeLineItem>""")
    s = d["summe"]
    steuern = "\n".join(f"""   <ram:ApplicableTradeTax><ram:CalculatedAmount>{s['ustJe'][satz]:.2f}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>{n:.2f}</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>{satz}.00</ram:RateApplicablePercent></ram:ApplicableTradeTax>"""
                        for satz, n in s["nettoJe"].items())
    a = ADRESSE[d["lief"]]
    plz, ort = a[2].split(" ", 1)
    ymd = lambda x: x.replace("-", "")  # noqa: E731
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100">
 <rsm:ExchangedDocumentContext>
  <ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>{d['profil']}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>
 </rsm:ExchangedDocumentContext>
 <rsm:ExchangedDocument>
  <ram:ID>{d['nummer']}</ram:ID>
  <ram:TypeCode>380</ram:TypeCode>
  <ram:IssueDateTime><udt:DateTimeString format="102">{ymd(d['datum'])}</udt:DateTimeString></ram:IssueDateTime>
  <ram:IncludedNote><ram:Content>{d['notiz']}</ram:Content></ram:IncludedNote>
 </rsm:ExchangedDocument>
 <rsm:SupplyChainTradeTransaction>
{chr(10).join(zeilen)}
  <ram:ApplicableHeaderTradeAgreement>
   <ram:BuyerReference>{d['buyerRef']}</ram:BuyerReference>
   <ram:SellerTradeParty>
    <ram:Name>{a[0]}</ram:Name>
    <ram:PostalTradeAddress><ram:PostcodeCode>{plz}</ram:PostcodeCode><ram:LineOne>{a[1]}</ram:LineOne><ram:CityName>{ort}</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>
    <ram:URIUniversalCommunication><ram:URIID schemeID="EM">{LIEF[d['lief']]['email']}</ram:URIID></ram:URIUniversalCommunication>
    <ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">{a[3]}</ram:ID></ram:SpecifiedTaxRegistration>
   </ram:SellerTradeParty>
   <ram:BuyerTradeParty>
    <ram:ID>{d['kundennr']}</ram:ID>
    <ram:Name>{WIR[0]}</ram:Name>
    <ram:PostalTradeAddress><ram:PostcodeCode>85540</ram:PostcodeCode><ram:LineOne>{WIR[1]}</ram:LineOne><ram:CityName>Haar</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>
   </ram:BuyerTradeParty>
   <ram:BuyerOrderReferencedDocument><ram:IssuerAssignedID>{d['bestellNr']}</ram:IssuerAssignedID></ram:BuyerOrderReferencedDocument>
  </ram:ApplicableHeaderTradeAgreement>
  <ram:ApplicableHeaderTradeDelivery>
   <ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">{ymd(d['lieferdatum'])}</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>
  </ram:ApplicableHeaderTradeDelivery>
  <ram:ApplicableHeaderTradeSettlement>
   <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
   <ram:SpecifiedTradeSettlementPaymentMeans>
    <ram:TypeCode>{d['zahlCode']}</ram:TypeCode>
{d['zahlKonto']}
   </ram:SpecifiedTradeSettlementPaymentMeans>
{steuern}
   <ram:SpecifiedTradePaymentTerms>
    <ram:Description>{d['zahlText']}</ram:Description>
    <ram:DueDateDateTime><udt:DateTimeString format="102">{ymd(d['faellig'])}</udt:DateTimeString></ram:DueDateDateTime>{d.get('mandat', '')}
   </ram:SpecifiedTradePaymentTerms>
   <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    <ram:LineTotalAmount>{s['netto']:.2f}</ram:LineTotalAmount>
    <ram:TaxBasisTotalAmount>{s['netto']:.2f}</ram:TaxBasisTotalAmount>
    <ram:TaxTotalAmount currencyID="EUR">{s['ust']:.2f}</ram:TaxTotalAmount>
    <ram:GrandTotalAmount>{s['brutto']:.2f}</ram:GrandTotalAmount>
    <ram:DuePayableAmount>{s['brutto']:.2f}</ram:DuePayableAmount>
   </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
  </ram:ApplicableHeaderTradeSettlement>
 </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
"""
    return xml.encode("utf-8")


def ubl_xml(d) -> bytes:
    a = ADRESSE[d["lief"]]
    plz, ort = a[2].split(" ", 1)
    s = d["summe"]
    sub = "\n".join(f"""  <cac:TaxSubtotal>
   <cbc:TaxableAmount currencyID="EUR">{n:.2f}</cbc:TaxableAmount>
   <cbc:TaxAmount currencyID="EUR">{s['ustJe'][satz]:.2f}</cbc:TaxAmount>
   <cac:TaxCategory><cbc:ID>{'S' if satz == 19 else 'AA'}</cbc:ID><cbc:Percent>{satz}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>
  </cac:TaxSubtotal>""" for satz, n in s["nettoJe"].items())
    zeilen = "\n".join(f""" <cac:InvoiceLine>
  <cbc:ID>{i}</cbc:ID>
  <cbc:InvoicedQuantity unitCode="{d['unit'].get(p.einheit, 'H87')}">{p.menge}</cbc:InvoicedQuantity>
  <cbc:LineExtensionAmount currencyID="EUR">{p.gp:.2f}</cbc:LineExtensionAmount>
  <cac:Item>
   <cbc:Name>{p.text}</cbc:Name>
   <cac:SellersItemIdentification><cbc:ID>{p.nr}</cbc:ID></cac:SellersItemIdentification>
   <cac:ClassifiedTaxCategory><cbc:ID>{'S' if p.satz == 19 else 'AA'}</cbc:ID><cbc:Percent>{p.satz}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory>
  </cac:Item>
  <cac:Price><cbc:PriceAmount currencyID="EUR">{p.ep:.2f}</cbc:PriceAmount></cac:Price>
 </cac:InvoiceLine>""" for i, p in enumerate(d["pos"], 1))
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<ubl:Invoice xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
 <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>
 <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
 <cbc:ID>{d['nummer']}</cbc:ID>
 <cbc:IssueDate>{d['datum']}</cbc:IssueDate>
 <cbc:DueDate>{d['faellig']}</cbc:DueDate>
 <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
 <cbc:Note>{d['notiz']}</cbc:Note>
 <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
 <cbc:BuyerReference>{d['buyerRef']}</cbc:BuyerReference>
 <cac:OrderReference><cbc:ID>{d['bestellNr']}</cbc:ID></cac:OrderReference>
 <cac:AccountingSupplierParty>
  <cac:Party>
   <cbc:EndpointID schemeID="EM">{LIEF[d['lief']]['email']}</cbc:EndpointID>
   <cac:PostalAddress><cbc:StreetName>{a[1]}</cbc:StreetName><cbc:CityName>{ort}</cbc:CityName><cbc:PostalZone>{plz}</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
   <cac:PartyTaxScheme><cbc:CompanyID>{a[3]}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
   <cac:PartyLegalEntity><cbc:RegistrationName>{a[0]}</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:Party>
 </cac:AccountingSupplierParty>
 <cac:AccountingCustomerParty>
  <cac:Party>
   <cbc:EndpointID schemeID="EM">{AN}</cbc:EndpointID>
   <cac:PartyIdentification><cbc:ID>{d['kundennr']}</cbc:ID></cac:PartyIdentification>
   <cac:PostalAddress><cbc:StreetName>{WIR[1]}</cbc:StreetName><cbc:CityName>Haar</cbc:CityName><cbc:PostalZone>85540</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
   <cac:PartyLegalEntity><cbc:RegistrationName>{WIR[0]}</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:Party>
 </cac:AccountingCustomerParty>
 <cac:Delivery><cbc:ActualDeliveryDate>{d['lieferdatum']}</cbc:ActualDeliveryDate></cac:Delivery>
 <cac:PaymentMeans>
  <cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>
  <cbc:PaymentID>{d['nummer']}</cbc:PaymentID>
  <cac:PayeeFinancialAccount><cbc:ID>{LIEF[d['lief']]['iban']}</cbc:ID></cac:PayeeFinancialAccount>
 </cac:PaymentMeans>
 <cac:PaymentTerms><cbc:Note>{d['zahlText']}</cbc:Note></cac:PaymentTerms>
 <cac:TaxTotal>
  <cbc:TaxAmount currencyID="EUR">{s['ust']:.2f}</cbc:TaxAmount>
{sub}
 </cac:TaxTotal>
 <cac:LegalMonetaryTotal>
  <cbc:LineExtensionAmount currencyID="EUR">{s['netto']:.2f}</cbc:LineExtensionAmount>
  <cbc:TaxExclusiveAmount currencyID="EUR">{s['netto']:.2f}</cbc:TaxExclusiveAmount>
  <cbc:TaxInclusiveAmount currencyID="EUR">{s['brutto']:.2f}</cbc:TaxInclusiveAmount>
  <cbc:PayableAmount currencyID="EUR">{s['brutto']:.2f}</cbc:PayableAmount>
 </cac:LegalMonetaryTotal>
{zeilen}
</ubl:Invoice>
"""
    return xml.encode("utf-8")


def pdf_mit_xml(pdf: bytes, xml: bytes, name="factur-x.xml") -> bytes:
    w = pypdf.PdfWriter(clone_from=pypdf.PdfReader(io.BytesIO(pdf)))
    w.add_attachment(name, xml)
    w.add_metadata({"/Title": "ZUGFeRD-Rechnung", "/Producer": "Gegenprobe Posteingang"})
    out = io.BytesIO()
    w.write(out)
    return out.getvalue()


# --------------------------------------------------------------------------------------------- Bild
def bild_ueberweisung() -> bytes:
    img = Image.new("RGB", (540, 380), (246, 247, 249))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 540, 56], fill=(0, 92, 150))
    d.text((20, 20), "Online-Banking  |  Auftrag ausgefuehrt", fill=(255, 255, 255))
    zeilen = ["Ueberweisung wurde erfolgreich ausgefuehrt", "", "Empfaenger:  Schreinerei Muster GmbH",
              "IBAN:        DE.. .... .... .... 4410", "Betrag:      2.380,00 EUR",
              "Verwendungszweck:  RE-2026-0298 Einbauschrank Meier", "Ausfuehrung:  02.12.2026",
              "", "Auftraggeber: Thomas Meier"]
    y = 80
    for z in zeilen:
        d.text((24, y), z, fill=(20, 20, 20))
        y += 28
    out = io.BytesIO()
    img.save(out, format="PNG", optimize=False)
    return out.getvalue()


# --------------------------------------------------------------------------------------------- Mail
def mail(n, slug, von, betreff, wann, text=None, html=None, anhaenge=(), kopf=None, reply_to=None,
         charset=None, an=AN, cc=None):
    m = EmailMessage()
    m["From"] = formataddr(von)
    m["To"] = an
    if cc:
        m["Cc"] = cc
    if betreff is not None:
        m["Subject"] = betreff
    m["Date"] = format_datetime(wann)
    domain = von[1].split("@")[1]
    m["Message-ID"] = f"<gp{n:03d}.{slug}@{domain}>"
    if reply_to:
        m["Reply-To"] = reply_to
    for k, v in (kopf or {}).items():
        m[k] = v
    if text is not None and html is not None:
        m.set_content(text, charset=charset or "utf-8")
        m.add_alternative(html, subtype="html")
    elif html is not None:
        m.set_content(html, subtype="html")
    else:
        m.set_content(text, charset=charset or "utf-8")
    for name, ctype, daten in anhaenge:
        haupt, unter = ctype.split("/")
        m.add_attachment(daten, maintype=haupt, subtype=unter, filename=name)
    i = 0
    for teil in m.walk():
        if teil.is_multipart():
            teil.set_boundary(f"----=_Gegenprobe_{n:03d}_{i}")
            i += 1
    return m.as_bytes(policy=policy.SMTP)


def zeit(t, h=9, mi=0):
    d = tag(t)
    return datetime(d.year, d.month, d.day, h, mi, tzinfo=CET)


# --------------------------------------------------------------------------------------------- Fälle
FAELLE = []  # (dateiname, bytes, erwartet, pruefungen)


def fall(n, slug, eml, erw, pruef=None):
    datei = f"{n:03d}-{slug}.eml"
    eintrag = OrderedDict()
    eintrag["datei"] = datei
    eintrag["klasse"] = erw["klasse"]
    if erw.get("erlaubt"):
        eintrag["klasseErlaubt"] = erw["erlaubt"]
    eintrag["automatisch"] = erw["auto"]
    eintrag["anhaenge"] = erw["anh"]
    eintrag["belege"] = erw.get("belege", [])
    eintrag["lieferantId"] = erw.get("lief", "")
    eintrag["kundeId"] = erw.get("kunde", "")
    eintrag["antwortNoetig"] = erw.get("antwort", False)
    if erw.get("grund"):
        eintrag["pruefGrundEnthaelt"] = erw["grund"]
    eintrag["ohneKi"] = erw.get("ohneKi", True)
    eintrag["notiz"] = erw["notiz"]
    FAELLE.append((datei, eml, eintrag, pruef or []))


def beleg(r, art="Rechnung", zahlung="offen", periode=None, faellig=None, lief=None):
    s = r["summe"]
    vz = -1 if art == "Gutschrift" and s["brutto"] > 0 else 1
    return OrderedDict([
        ("art", art), ("nummer", r["nummer"]), ("datum", r["datum"]),
        ("brutto", float(vz * s["brutto"])), ("netto", float(vz * s["netto"])),
        ("periode", periode or r["periode"]), ("lieferantId", lief or r["lief"]),
        ("faelligAm", r.get("faellig", "") if faellig is None else faellig), ("zahlung", zahlung),
    ])


def pruef_pdf(r, datumtext=None, name=None):
    return {"anhang": name, "nummer": r["nummer"], "brutto": eur(abs(r["summe"]["brutto"])),
            "datum": datumtext or de(tag(r["datum"]))}


def L(netto, ust, brutto, **extra):
    d = {"netto": netto, "ust": ust, "brutto": brutto}
    d.update(extra)
    return d


def absender(lief, name=None, adresse=None):
    l = LIEF[lief]
    return (name or ADRESSE[lief][0], adresse or l["email"])


# ============================================================================ Eingangsrechnungen (PDF)
def rechnungen():
    # 1 Brunner: Mietservice, Lastschrift, Berechnungszeitraum mit kurzem Jahr
    r = {"lief": "brunner", "layout": "rechts", "nummer": "MS-261100842", "datum": "2026-12-01",
         "titel": "Rechnung", "slogan": "Mietberufskleidung · Hygiene · Matten",
         "kopf": [("Rechnungsnummer", "MS-261100842"), ("Rechnungsdatum", "01.12.2026"),
                  ("Kundennummer", "40917"), ("Vertrag", "MV-2024-0388")],
         "vortext": ["Berechnungszeitraum 01.11.-30.11.26", "Mietservice gemäß Vertrag, 6 Träger"],
         "pos": [P("Bundhose Mietgebühr je Träger und Woche", 24, "1.85", "Wo", nr="BH-210"),
                 P("Arbeitsjacke Mietgebühr je Träger und Woche", 24, "1.40", "Wo", nr="AJ-115"),
                 P("Poloshirt Mietgebühr (2 je Träger)", 48, "0.62", "Wo", nr="PS-020"),
                 P("Wasch- und Pflegeservice pauschal", 4, "18.50", "Wo", nr="SV-001"),
                 P("Schmutzfangmatte 85x150 Tausch 14-tägig", 2, "9.80", "Tsch", nr="MA-085")],
         "labels": L("Zwischensumme", "Umsatzsteuer {satz},00 %", "Endbetrag"),
         "nachtext": ["Der Endbetrag wird am 15.12.2026 per SEPA-Lastschrift von Ihrem Konto eingezogen.",
                      "Mandatsreferenz MV-2024-0388, Gläubiger-ID DE98ZZZ09999999999."],
         "periode": "2026-11", "faellig": "2026-12-15"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(1, "brunner", ("Textilservice Brunner – Debitorenbuchhaltung", "fibu@brunner-textil.example"),
               "Ihre Rechnung MS-261100842 | Kd.-Nr. 40917", zeit("2026-12-02", 7, 12),
               "Guten Tag,\n\nzu Ihrem Mietvertrag MV-2024-0388 stellen wir Ihnen das Dokument für den "
               "vergangenen Abrechnungsabschnitt bereit (PDF im Anhang).\nDer Betrag wird wie vereinbart von "
               "Ihrem Konto abgebucht, Sie müssen nichts weiter veranlassen.\n\nDiese Nachricht wurde "
               "maschinell erstellt. Rückfragen bitte an service@brunner-textil.example.\n",
               anhaenge=[("RE_MS-261100842.pdf", "application/pdf", pdf)])
    fall(1, "brunner-mietservice-november-lastschrift", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "brunner",
          "belege": [beleg(r, zahlung="keine")],
          "notiz": "Neuer Lieferant (rechnungMonatlich, Lastschrift). „Berechnungszeitraum 01.11.-30.11.26“ "
                   "mit zweistelligem Jahr und ohne Jahr am Anfang: Ablage 2026-11. Lastschrift → zahlung keine, "
                   "faelligAm = Einzugstag."},
         [pruef_pdf(r)])

    # 2 Schärfdienst: EDV-Ausdruck in Courier, "für den Monat 11/2026", rein netto binnen 10 Tagen
    r = {"lief": "schaerfdienst", "layout": "edv", "nummer": "SD-2026-1253", "datum": "2026-12-02",
         "titel": "R E C H N U N G",
         "kopf": [("Nr.", "SD-2026-1253"), ("Datum", "02.12.2026"), ("Kd-Nr", "1088")],
         "vortext": ["Schaerf- und Serviceleistungen fuer den Monat 11/2026 lt. Begleitscheinen"],
         "pos": [P("Kreissaegeblatt HM Z48 D300 schaerfen", 3, "14.50"),
                 P("Kreissaegeblatt HM Z72 D350 schaerfen", 2, "17.80"),
                 P("Profilfraeser HM schaerfen", 4, "11.20"),
                 P("Hobelmesser 410 mm schleifen", 2, "9.60", "Paar"),
                 P("Forstnerbohrer schaerfen", 12, "2.40"),
                 P("Abhol-/Bringservice", 2, "12.00", "Fahrt")],
         "labels": L("Zwischensumme", "Umsatzsteuer {satz},00 %", "Endbetrag"),
         "nachtext": ["Zahlungsbedingung: rein netto binnen 10 Tagen.",
                      "Bitte Rechnungsnummer bei Zahlung angeben."],
         "periode": "2026-11", "faellig": "2026-12-12"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(2, "schaerfdienst", ("Sepp Huber", "buero@schaerfdienst-huber.example"), "Rechnung Nov.",
               zeit("2026-12-03", 18, 40),
               "Servus,\n\nanbei des Papier für November. Die zwei 350er Blätter bring ich nächste Woche mit "
               "wenn ich eh vorbeikomm.\n\nGruß\nSepp Huber\n",
               anhaenge=[("Rechnung SD-2026-1253.pdf", "application/pdf", pdf)])
    fall(2, "schaerfdienst-monat-11-2026-edv", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "schaerfdienst", "belege": [beleg(r)],
          "notiz": "Monatsrechnung im Courier-EDV-Layout, Zeitraum nur als „für den Monat 11/2026“; Zahlungsziel "
                   "relativ „rein netto binnen 10 Tagen“ ab 02.12. → 12.12. Mailtext umgangssprachlich ohne "
                   "das Wort Rechnung."},
         [pruef_pdf(r)])

    # 3 Lackwerk: Band-Layout, "Leistungen im November 2026", fällig am
    r = {"lief": "lackwerk", "layout": "band", "nummer": "2026-51208", "datum": "2026-12-03",
         "titel": "Rechnung",
         "kopf": [("Rechnung Nr.", "2026-51208"), ("Rechnungsdatum", "03.12.2026"), ("Kunden-Nr.", "D-20417"),
                  ("Seite", "1/1")],
         "vortext": ["Wir berechnen Ihnen unsere Leistungen im November 2026 (Sammelabrechnung Ihrer Abholungen)."],
         "pos": [P("Hartwachsöl farblos 2,5 l", 4, "48.90", "Gb", nr="HWO-25"),
                 P("Wasserlack seidenmatt 5 l", 3, "71.20", "Gb", nr="WL-SM5"),
                 P("Härter für 2K-PU-Lack 1 l", 2, "18.40", "Fl", nr="H-2K1"),
                 P("Schleifvlies fein, VE 10", 1, "22.10", "VE", nr="SV-F10"),
                 P("Verdünnung Universal 10 l", 1, "29.80", "Kan", nr="VD-U10")],
         "labels": L("Nettobetrag", "MwSt {satz} %", "Gesamtbetrag"),
         "nachtext": ["Zahlungsbedingungen: fällig am 23.12.2026 ohne Abzug."],
         "periode": "2026-11", "faellig": "2026-12-23"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(3, "lackwerk", ("Lackwerk Bergmann GmbH", "rechnung@lackwerk-bergmann.example"),
               "Dokument 2026-51208", zeit("2026-12-03", 10, 5),
               "Sehr geehrte Damen und Herren,\n\nim Anhang finden Sie Ihr Dokument im PDF-Format.\n\n"
               "Mit freundlichen Grüßen\nIhr Team von Lackwerk Bergmann\n",
               anhaenge=[("2026-51208.pdf", "application/pdf", pdf)])
    fall(3, "lackwerk-leistungen-im-november", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "lackwerk", "belege": [beleg(r)],
          "notiz": "Zeitraum als Fließtext „unsere Leistungen im November 2026“, Betreff nur „Dokument“: "
                   "Ablage 2026-11 (Lieferant rechnungMonatlich)."},
         [pruef_pdf(r)])

    # 4 Kreuzer: seitliche Kopfspalte, Beleg-Nr./Belegdatum, Abrechnungszeitraum, Gesamt EUR
    r = {"lief": "kreuzer", "layout": "seitlich", "nummer": "EN-26-03317", "datum": "2026-12-03",
         "titel": "Rechnung",
         "kopf": [("Beleg-Nr.", "EN-26-03317"), ("Belegdatum", "03.12.2026"), ("Kunde", "K-5521"),
                  ("Standort", "Gewerbering 14, Haar")],
         "vortext": ["Abrechnungszeitraum: 01.11.2026 bis 30.11.2026"],
         "pos": [P("Containermiete Abroll 10 m³", 30, "1.20", "Tag"),
                 P("Abfuhr Container Altholz A2", 2, "145.00", "Fahrt"),
                 P("Altholz A2 Verwertung", "3.48", "89.00", "t"),
                 P("Späne Absaugsilo Abholung", 2, "65.00", "Fahrt"),
                 P("Energiezuschlag", 1, "14.60", "psch")],
         "spaltenArt": "kurz",
         "labels": L("Summe netto", "zzgl. {satz} % USt", "Gesamt EUR"),
         "nachtext": ["Zahlbar bis 17.12.2026 ohne Abzug."],
         "periode": "2026-11", "faellig": "2026-12-17"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(4, "kreuzer", ("Kreuzer Entsorgung GmbH", "abrechnung@kreuzer-entsorgung.example"),
               "Ihr Beleg EN-26-03317 vom 03.12.2026", zeit("2026-12-04", 6, 30),
               "Guten Morgen,\n\nwie gewohnt erhalten Sie die Monatsabrechnung für Ihren Containerstandort als "
               "Anlage.\n\nFreundliche Grüße\nKreuzer Entsorgung – Abrechnung\n",
               anhaenge=[("EN-26-03317.pdf", "application/pdf", pdf)])
    fall(4, "kreuzer-abrechnungszeitraum-seitlich", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "kreuzer", "belege": [beleg(r)],
          "notiz": "Layout mit seitlicher Kopfspalte (Beleg-Nr./Belegdatum), „Abrechnungszeitraum: 01.11.2026 "
                   "bis 30.11.2026“, Summe als „Gesamt EUR“ ohne €-Zeichen: Ablage 2026-11."},
         [pruef_pdf(r)])

    # 5 Lindner: Querformat, Sammelrechnung KW 45–48 ohne Datumsangaben
    pos = []
    for auftrag, kw, von, nach, kg, leist, betrag in [
        ("T-88120", "45", "Klöpfer Holz, Markt Schwaben", "Baustelle Am Anger, München", "1.840", "Plattenware", "118.00"),
        ("T-88174", "45", "Roggemann, Garching", "Waldstraße 18, Ottobrunn", "620", "Türen/Zargen", "96.00"),
        ("T-88301", "46", "Werkstatt Haar", "Praxis Bahnhofstr. 21, Haar", "410", "Möbeltransport", "74.00"),
        ("T-88355", "46", "Klöpfer Holz, Markt Schwaben", "Werkstatt Haar", "2.200", "Plattenware", "88.00"),
        ("T-88512", "47", "Werkstatt Haar", "Lerchenstr. 4, Vaterstetten", "730", "Küchenteile", "92.00"),
        ("T-88590", "47", "Werkstatt Haar", "Baustelle Am Anger, München", "980", "Einbauteile", "118.00"),
        ("T-88702", "48", "Roggemann, Garching", "Waldstraße 18, Ottobrunn", "540", "Türen", "96.00"),
        ("T-88745", "48", "Werkstatt Haar", "Isarauen, München", "1.120", "Fensterbänke", "124.50")]:
        pos.append(P(leist, 1, betrag, "Tour", extra=[auftrag, kw, von, nach, kg]))
    r = {"lief": "lindner", "layout": "quer", "nummer": "LT-2612-0091", "datum": "2026-12-01",
         "titel": "Sammelrechnung Transporte KW 45–48/2026",
         "kopf": [("Rechnung Nr.", "LT-2612-0091"), ("Datum", "01.12.2026"), ("Kunden-Nr.", "30554")],
         "vortext": ["Für die in den Kalenderwochen 45 bis 48 durchgeführten Transporte berechnen wir:"],
         "pos": pos, "spaltenArt": "fracht",
         "labels": L("Frachtsumme netto", "Umsatzsteuer {satz} %", "Zahlbetrag"),
         "nachtext": ["Zahlungsziel: 14 Tage netto (15.12.2026)."],
         "periode": "2026-11", "faellig": "2026-12-15"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(5, "lindner", ("Spedition Lindner Buchhaltung", "buchhaltung@lindner-logistik.example"),
               "Frachtabrechnung LT-2612-0091", zeit("2026-12-01", 14, 22),
               "Hallo zusammen,\n\nhier die Frachtabrechnung für die letzten vier Wochen. Bei Fragen zu einzelnen "
               "Touren bitte direkt an die Dispo.\n\nGrüße aus Freising\nBuchhaltung Spedition Lindner\n",
               anhaenge=[("Frachtabrechnung_LT-2612-0091.pdf", "application/pdf", pdf)])
    fall(5, "lindner-sammelrechnung-kw-45-48", eml,
         {"klasse": "eingangsrechnung", "auto": False, "anh": 1, "lief": "lindner", "belege": [beleg(r)],
          "grund": "Leistungsmonat",
          "notiz": "Ermessen: Sammelrechnung im Querformat, Zeitraum nur als Kalenderwochen „KW 45–48/2026“, "
                   "keine Lieferdaten je Tour. KW ist im Konzept keine Zeitraumquelle; Sammelrechnung ohne "
                   "lesbaren Zeitraum → pruefen „Leistungsmonat nicht eindeutig“, Vorschlag Vormonat 2026-11 "
                   "(fachlich richtig: KW 45 = 02.11., KW 48 endet 29.11.2026)."},
         [pruef_pdf(r)])

    # 6 Roggemann: Rg.-Nr., "Lieferdatum entspricht Rechnungsdatum", Ende November
    r = {"lief": "roggemann", "layout": "rechts", "nummer": "2026-RE-118977", "datum": "2026-11-26",
         "titel": "Rechnung", "slogan": "Holzhandel · Türen · Platten",
         "kopf": [("Rg.-Nr.", "2026-RE-118977"), ("Rg.-Datum", "26.11.2026"), ("Kd.-Nr.", "22871"),
                  ("Kommission", "2026-040 Waldstraße")],
         "vortext": ["Lieferdatum entspricht Rechnungsdatum."],
         "pos": [P("Innentür Weißlack RAL 9010, 860x1985, Röhrenspan", 4, "189.00", nr="IT-WL86"),
                 P("Umfassungszarge Weißlack 100 mm Wandstärke", 4, "142.50", nr="UZ-WL100"),
                 P("Drückergarnitur Edelstahl Rosette", 4, "38.90", "Garn", nr="DG-ES"),
                 P("Anlieferung Baustelle", 1, "45.00", "psch", nr="FR-BS")],
         "labels": L("Warenwert netto", "USt {satz} %", "Rechnungsbetrag"),
         "nachtext": ["Zahlbar innerhalb von 30 Tagen ohne Abzug bis 26.12.2026."],
         "periode": "2026-11", "faellig": "2026-12-26"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(6, "roggemann", ("Roggemann Rechnungswesen", "rechnung@roggemann.example"),
               "Rg. 2026-RE-118977 / Kommission 2026-040", zeit("2026-11-26", 16, 10),
               "Sehr geehrte Kundin, sehr geehrter Kunde,\n\nbeigefügt übermitteln wir Ihnen unseren Beleg zur "
               "heutigen Lieferung.\n\nMit freundlichen Grüßen\nRoggemann Holzhandel GmbH\n",
               anhaenge=[("Rg_2026-RE-118977.pdf", "application/pdf", pdf)])
    fall(6, "roggemann-lieferdatum-entspricht-rechnungsdatum", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "roggemann", "belege": [beleg(r)],
          "notiz": "„Rg.-Nr.“/„Rg.-Datum“, Leistungsdatum nur als Satz „Lieferdatum entspricht Rechnungsdatum“: "
                   "Ablage nach Rechnungsdatum 26.11. → 2026-11, kein Prüfgrund."},
         [pruef_pdf(r)])

    # 7 Seefelder: Zeilen-Layout (Times), Leistungsdatum = Rechnungsdatum, Skonto
    r = {"lief": "seefelder", "layout": "zeile", "nummer": "90126031", "datum": "2026-12-08",
         "kopfzeile": "Rechnung Nr. 90126031 vom 08.12.2026",
         "kopf": [("Kundennummer", "11408"), ("Ihre Bestellung", "B-2026-0447 vom 01.12.2026"),
                  ("Leistungsdatum", "= Rechnungsdatum")],
         "pos": [P("Topfband 110° Clip top Blumotion", 40, "4.85", nr="71B3550"),
                 P("Montageplatte Kreuz 0 mm", 40, "1.12", nr="173L8100"),
                 P("Auszug Tandembox 500 mm", 6, "32.40", "Satz", nr="560H5000B"),
                 P("Griffleiste Alu eloxiert 1200 mm", 4, "21.60", nr="GL-1200")],
         "labels": L("Netto", "USt. {satz} %", "Brutto"),
         "nachtext": ["Fällig am 22.12.2026. Bei Zahlung bis 15.12.2026 gewähren wir 2 % Skonto."],
         "periode": "2026-12", "faellig": "2026-12-22"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(7, "seefelder", ("Seefelder Buchhaltung", "buchhaltung@seefelder.example"), "Belegversand 90126031",
               zeit("2026-12-08", 11, 45),
               "Guten Tag,\n\nzu Ihrer Bestellung B-2026-0447 erhalten Sie anbei unseren Beleg.\n\n"
               "Seefelder Beschlagtechnik GmbH – Buchhaltung\n",
               anhaenge=[("90126031.pdf", "application/pdf", pdf)])
    fall(7, "seefelder-leistungsdatum-gleich-rechnungsdatum", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "seefelder", "belege": [beleg(r)],
          "notiz": "Kopfzeile „Rechnung Nr. … vom …“ in einer Zeile, „Leistungsdatum: = Rechnungsdatum“ "
                   "(kein eigenes Datum): Ablage 2026-12. Skonto im Text, Fälligkeit ausdrücklich 22.12."},
         [pruef_pdf(r)])

    # 8 Würth: Rabatt + Fracht, "Rechnung Nr. … vom 03.12.26"
    r = {"lief": "wuerth", "layout": "seitlich", "nummer": "4112105388", "datum": "2026-12-03",
         "titel": "Rechnung Nr. 4112105388 vom 03.12.26",
         "kopf": [("Kunden-Nr.", "28841107"), ("Auftrag", "A-6600411"), ("Lieferschein", "8811902")],
         "vortext": ["Objektrabatt gemäß Vereinbarung, Lieferung frei Werkstatt zzgl. Frachtkostenanteil"],
         "pos": [P("Spanplattenschraube 4x40 Senkkopf TX20", 10, "8.95", "Pak"),
                 P("Spanplattenschraube 5x70 TX25", 6, "14.20", "Pak"),
                 P("Montagekleber weiß 290 ml", 12, "6.40", "Kart"),
                 P("Dübel Nylon 8x40", 4, "5.10", "Pak"),
                 P("Schleifscheibe K120 D150, VE 50", 3, "19.80", "VE")],
         "spaltenArt": "kurz", "rabatt": 8, "fracht": "9.90",
         "labels": L("Nettobetrag", "Umsatzsteuer {satz} %", "Rechnungsbetrag", waren="Warenwert",
                     rabatt="abzgl. 8 % Objektrabatt", fracht="Frachtkostenanteil"),
         "nachtext": ["Zahlbar bis 02.01.2027 ohne Abzug."],
         "periode": "2026-12", "faellig": "2027-01-02"}
    r["summe"] = rechnen(r["pos"], rabatt=8, fracht="9.90")
    pdf = rechnung_pdf(r)
    eml = mail(8, "wuerth", ("Würth Rechnungsversand", "rechnungen@wuerth.example"), "Rechnung 4112105388",
               zeit("2026-12-03", 12, 3),
               "Sehr geehrte Damen und Herren,\n\ndas angehängte Dokument enthält die Abrechnung Ihrer Lieferung "
               "vom heutigen Tag.\n\nIhr Würth-Team\n",
               anhaenge=[("4112105388.pdf", "application/pdf", pdf)])
    fall(8, "wuerth-rabatt-und-fracht", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "wuerth", "belege": [beleg(r)],
          "notiz": "Rabattzeile (negativ) und Frachtkostenanteil vor dem Nettobetrag; Datum nur im Titel als "
                   "„vom 03.12.26“ (zweistelliges Jahr). Netto ist nach Rabatt und Fracht, nicht der Warenwert."},
         [pruef_pdf(r, "03.12.26")])

    # 9 Kessler (neu): Lieferdatum, Bruttobetrag, 14 Tage relativ
    r = {"lief": "kessler", "layout": "rechts", "font": "Times-Roman", "nummer": "KB-R-2026-07811",
         "datum": "2026-12-04", "titel": "Rechnung", "slogan": "Großhandel für Möbel- und Baubeschläge",
         "kopf": [("Rechnung Nr.", "KB-R-2026-07811"), ("Rechnungsdatum", "04.12.2026"),
                  ("Lieferdatum", "01.12.2026"), ("Kunden-Nr.", "K-77105")],
         "vortext": ["Ihre Bestellung 2026-B-0398 – vielen Dank für Ihren ersten Auftrag."],
         "pos": [P("Schubkastensystem doppelwandig 450 mm, anthrazit", 8, "27.90", "Satz", nr="SK-450A"),
                 P("Push-to-open Einheit", 8, "6.35", nr="PTO-01"),
                 P("Bügelgriff Edelstahl 160 mm", 16, "3.20", nr="BG-160"),
                 P("Klappenhalter Lift kompakt", 2, "38.50", "Paar", nr="KH-LK")],
         "labels": L("Summe netto", "MwSt. {satz}%", "Bruttobetrag"),
         "nachtext": ["Zahlbar innerhalb 14 Tagen ab Rechnungsdatum netto Kasse."],
         "periode": "2026-12", "faellig": "2026-12-18"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(9, "kessler", ("Beschlag-Union Kessler", "rechnung@kessler-beschlag.example"),
               "Willkommen bei Kessler – Ihre erste Rechnung", zeit("2026-12-04", 9, 0),
               "Sehr geehrte Damen und Herren,\n\nvielen Dank für Ihre erste Bestellung bei uns. Ab sofort erhalten "
               "Sie Ihre Belege ausschließlich elektronisch an diese Adresse. Das Dokument zur Lieferung vom "
               "01.12. liegt bei.\n\nUnsere Bankverbindung finden Sie in der Fußzeile.\n\nMit freundlichen Grüßen\n"
               "Debitorenbuchhaltung\nBeschlag-Union Kessler GmbH\n",
               anhaenge=[("Rechnung_KB-R-2026-07811.pdf", "application/pdf", pdf)])
    fall(9, "kessler-neuer-lieferant-lieferdatum", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "kessler", "belege": [beleg(r)],
          "notiz": "Neuer Lieferant (in den Stammdaten der Gegenprobe angelegt, IBAN stimmt). Lieferdatum 01.12., "
                   "Summe als „Bruttobetrag“, Fälligkeit relativ „14 Tagen ab Rechnungsdatum“ → 18.12."},
         [pruef_pdf(r)])

    # 10 Danner (neu): Brief-Layout, Leistungsdatum Ende November, sofort fällig
    r = {"lief": "danner", "layout": "brief", "nummer": "26-0389", "datum": "2026-12-05",
         "titel": "Rechnung 26-0389",
         "kopf": [("Datum", "05.12.2026"), ("Kunden-Nr.", "D-114"), ("Leistungsdatum", "27.11.2026")],
         "vortext": ["Wartung und Reparatur Formatkreissäge (Serien-Nr. FK-45-09931) in Ihrer Werkstatt:"],
         "pos": [P("Monteur Arbeitszeit", "3.5", "78.00", "Std"),
                 P("Anfahrtspauschale Zone 2", 1, "45.00", "psch"),
                 P("Keilriemen SPZ 1250", 2, "23.40", "Stk"),
                 P("Schmier- und Reinigungsmittel", 1, "8.90", "psch")],
         "labels": L("Summe netto", "zzgl. {satz} % MwSt.", "Rechnungsbetrag"),
         "nachtext": ["Der Rechnungsbetrag ist sofort fällig ohne Abzug.", "",
                      "Mit freundlichen Grüßen", "Andreas Danner"],
         "periode": "2026-11", "faellig": "2026-12-05"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(10, "danner", ("Maschinenservice Danner", "service@danner-maschinenservice.example"),
               "Wartung Formatkreissäge – Ihre Abrechnung", zeit("2026-12-05", 8, 15),
               "Grüß Gott,\n\nanbei die Abrechnung zu unserem Einsatz am 27.11. Die Säge läuft wieder rund, "
               "den Spaltkeil sollten Sie im Frühjahr tauschen lassen.\n\nViele Grüße\nAndreas Danner\n",
               anhaenge=[("26-0389.pdf", "application/pdf", pdf)])
    fall(10, "danner-wartung-leistungsdatum-sofort-faellig", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "danner", "belege": [beleg(r)],
          "notiz": "Neuer Lieferant, Brief-Layout ohne Tabellenlinien. Leistungsdatum 27.11. bei Rechnungsdatum "
                   "05.12. → 2026-11. „sofort fällig ohne Abzug“ → faelligAm = Rechnungsdatum."},
         [pruef_pdf(r)])

    # 11 Fenzl: §13b Reverse Charge, 0 %
    r = {"lief": "fenzl", "layout": "zeile", "font": "Helvetica", "nummer": "FZ-26-0412", "datum": "2026-12-01",
         "kopfzeile": "Schlussrechnung Nr. FZ-26-0412",
         "kopf": [("Datum", "01.12.2026"), ("Bauvorhaben", "Innenausbau Musterhaus Am Anger (Ihr Projekt 2026-036)"),
                  ("Ausführungszeitraum", "23.11.2026 – 27.11.2026")],
         "pos": [P("Ganzglastür ESG 8 mm satiniert, montiert", 3, "980.00", nr="GT-8"),
                 P("Glastrennwand Besprechungsraum VSG 10 mm", 1, "1680.00", nr="TW-10"),
                 P("Montage Zusatzaufwand Deckenanschluss", 1, "240.00", "psch", nr="M-Z")],
         "labels": L("Nettobetrag", "Umsatzsteuer {satz} %", "Rechnungsbetrag"),
         "nachtext": ["Steuerschuldnerschaft des Leistungsempfängers gemäß § 13b Abs. 2 Nr. 4 UStG.",
                      "Die Umsatzsteuer ist vom Leistungsempfänger anzumelden und abzuführen.",
                      "Zahlbar bis 15.12.2026."],
         "periode": "2026-11", "faellig": "2026-12-15"}
    for p in r["pos"]:
        p.satz = 0
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(11, "fenzl", ("Glaserei Fenzl", "info@glaserei-fenzl.example"),
               "Schlussrechnung Ganzglastüren Musterhaus Am Anger", zeit("2026-12-01", 19, 30),
               "Hallo Herr Muster,\n\ndie Türen sind drin, Abnahme war ja am Freitag. Hier noch unsere "
               "Schlussrechnung, wie besprochen netto nach 13b.\n\nSchöne Grüße\nMichael Fenzl\n",
               anhaenge=[("Schlussrechnung FZ-26-0412.pdf", "application/pdf", pdf)])
    fall(11, "fenzl-reverse-charge-13b", eml,
         {"klasse": "eingangsrechnung", "auto": False, "anh": 1, "lief": "fenzl", "belege": [beleg(r)],
          "notiz": "Ermessen: Bauleistung nach § 13b UStG mit 0 % ausgewiesen (netto = brutto). Klasse und Zeitraum "
                   "(Ausführungszeitraum 23.–27.11. → 2026-11) sind eindeutig, aber 0 % ist kein üblicher "
                   "Vorsteuersatz und die Umsatzsteuer muss von uns selbst angemeldet werden (Steuerschlüssel in "
                   "DATEV) → automatisch false, ein Mensch muss die Buchung festlegen. Kunde/Projekt erwähnt, "
                   "trotzdem kundeId leer."},
         [pruef_pdf(r)])

    # 12 Klöpfer: Rechnungskorrektur (Gutschrift) mit negativen Beträgen
    r = {"lief": "kloepfer", "layout": "rechts", "font": "Times-Roman", "nummer": "2612-K0007",
         "datum": "2026-12-07", "titel": "Rechnungskorrektur", "slogan": "Platten · Massivholz · Kanten",
         "kopf": [("Beleg-Nr.", "2612-K0007"), ("Datum", "07.12.2026"), ("Kunden-Nr.", "50231"),
                  ("Bezug", "Rechnung 2611-09102")],
         "vortext": ["Korrektur zu unserer Rechnung 2611-09102 vom 18.11.2026 (Ihre Reklamation vom 25.11.)."],
         "pos": [P("Preisdifferenz MDF roh 19 mm (Staffelpreis)", 12, "-6.50", "Pl", nr="MDF19"),
                 P("Rücknahme Kantenumleimer Eiche 23 mm, Rolle", 2, "-21.00", "Rol", nr="KE23")],
         "labels": L("Korrektur netto", "USt {satz} %", "Gutschriftsbetrag"),
         "nachtext": ["Den Gutschriftsbetrag verrechnen wir mit Ihrer nächsten Zahlung."],
         "periode": "2026-12", "faellig": ""}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(12, "kloepfer-korr", ("Klöpfer Holz Rechnungswesen", "rechnung@kloepfer-holz.example"),
               "Korrekturbeleg zu 2611-09102", zeit("2026-12-07", 10, 30),
               "Sehr geehrte Damen und Herren,\n\nwie telefonisch besprochen übersenden wir Ihnen die Korrektur "
               "zur Novemberlieferung.\n\nMit freundlichen Grüßen\nKlöpfer Holz – Rechnungswesen\n",
               anhaenge=[("Korrektur_2612-K0007.pdf", "application/pdf", pdf)])
    fall(12, "kloepfer-rechnungskorrektur-negativ", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "kloepfer",
          "belege": [beleg(r, art="Gutschrift", zahlung="keine")],
          "notiz": "„Rechnungskorrektur“ mit negativen Beträgen im PDF (statt Wort Gutschrift): art Gutschrift, "
                   "brutto negativ, zahlung keine. Kein Leistungsdatum, das Datum 18.11. gehört zur Bezugsrechnung "
                   "→ Ablage nach Belegdatum 2026-12."},
         [pruef_pdf(r)])

    # 13 Klöpfer: zwei Seiten mit Übertrag, Lieferzeitraum
    artikel = [("Spanplatte roh 19 mm 2800x2070", "28.40", "Pl"), ("MDF roh 19 mm 2800x2070", "34.90", "Pl"),
               ("Multiplex Birke 18 mm 2500x1250", "68.50", "Pl"), ("Kante ABS weiß 23x1, Rolle 50 m", "16.80", "Rol"),
               ("Eiche Leimholz 26 mm 2000x600", "92.00", "Pl"), ("HPL weiß matt 0,8 mm", "41.20", "Pl"),
               ("Rückwand HDF weiß 3 mm", "12.30", "Pl"), ("Kante Eiche furniert 24 mm, Rolle 25 m", "28.90", "Rol")]
    pos = []
    tage = ["02.11.", "04.11.", "06.11.", "09.11.", "11.11.", "13.11.", "16.11.", "18.11.", "20.11.", "23.11.",
            "25.11.", "27.11."]
    k = 0
    for ti, t in enumerate(tage):
        for j in range(3 if ti % 2 == 0 else 2):
            a = artikel[k % len(artikel)]
            pos.append(P(a[0], 1 + (k * 7) % 9, a[1], a[2], extra=[f"LS {48810 + ti}", t]))
            k += 1
    r = {"lief": "kloepfer", "layout": "rechts", "font": "Times-Roman", "nummer": "2611-09388",
         "datum": "2026-11-30", "titel": "Rechnung", "slogan": "Platten · Massivholz · Kanten",
         "kopf": [("Rechnung Nr.", "2611-09388"), ("Datum", "30.11.2026"), ("Kunden-Nr.", "50231")],
         "vortext": ["Lieferzeitraum: 02.11.2026 – 27.11.2026"],
         "pos": pos, "spaltenArt": "ls", "proSeite": 18,
         "labels": L("Gesamtsumme netto", "MwSt {satz} %", "Gesamtsumme brutto"),
         "nachtext": ["Zahlbar bis 30.12.2026 netto."],
         "periode": "2026-11", "faellig": "2026-12-30"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(13, "kloepfer-2s", ("Klöpfer Holz Rechnungswesen", "rechnung@kloepfer-holz.example"),
               "Rechnung 2611-09388", zeit("2026-12-01", 8, 0),
               "Sehr geehrte Damen und Herren,\n\nanbei die Abrechnung Ihrer Lieferungen (2 Seiten).\n\n"
               "Mit freundlichen Grüßen\nKlöpfer Holz – Rechnungswesen\n",
               anhaenge=[("2611-09388.pdf", "application/pdf", pdf)])
    fall(13, "kloepfer-zwei-seiten-uebertrag", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "kloepfer", "belege": [beleg(r)],
          "notiz": "Zweiseitige Rechnung mit „Übertrag“ am Seitenende und „Übertrag von Seite 1“ oben auf Seite 2: "
                   "das ist EINE Rechnung (nicht zwei). Übertrag ist kein Endbetrag. Lieferzeitraum → 2026-11."},
         [pruef_pdf(r)])

    # 14 Roggemann: Betrag im Mailtext weicht vom PDF ab
    r = {"lief": "roggemann", "layout": "rechts", "nummer": "2026-RE-119310", "datum": "2026-12-07",
         "titel": "Rechnung", "slogan": "Holzhandel · Türen · Platten",
         "kopf": [("Rechnung Nr.", "2026-RE-119310"), ("Rechnungsdatum", "07.12.2026"), ("Kd.-Nr.", "22871")],
         "vortext": ["Ihre Bestellung vom 02.12.2026, telefonisch Herr Muster"],
         "pos": [P("Eiche Leimholz durchgehende Lamelle 40 mm", "2.4", "189.50", "m²", nr="EL40"),
                 P("Nussbaum amerik. Schnittholz 52 mm", "0.18", "2450.00", "m³", nr="NB52"),
                 P("Zuschnitt", 1, "38.00", "psch", nr="ZS")],
         "labels": L("Netto", "MwSt {satz} %", "Zahlbetrag"),
         "nachtext": ["Zahlbar bis 06.01.2027 ohne Abzug."],
         "periode": "2026-12", "faellig": "2027-01-06"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    echt = eur(r["summe"]["brutto"])
    ziff = list(echt)
    # Zahlendreher in den letzten beiden Ziffern vor dem Komma
    stellen = [k for k, ch in enumerate(ziff) if ch.isdigit()]
    for a_, b_ in zip(stellen, stellen[1:]):
        if ziff[a_] != ziff[b_]:
            ziff[a_], ziff[b_] = ziff[b_], ziff[a_]
            break
    falsch = "".join(ziff)
    assert falsch != echt
    eml = mail(14, "roggemann-betrag", ("Petra Lechner | Roggemann", "p.lechner@roggemann.example"),
               "Ihre Rechnung über " + falsch + " EUR", zeit("2026-12-07", 15, 20),
               f"Hallo Herr Muster,\n\ndie Rechnung zu Ihrer Massivholzbestellung über {falsch} EUR brutto hängt an.\n"
               "Ware steht ab morgen zur Abholung bereit.\n\nViele Grüße\nPetra Lechner\nInnendienst\n",
               anhaenge=[("2026-RE-119310.pdf", "application/pdf", pdf)])
    fall(14, "roggemann-mailbetrag-weicht-ab", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "roggemann", "belege": [beleg(r)],
          "notiz": f"Mailtext und Betreff nennen {falsch} EUR (Zahlendreher), das PDF {echt} EUR: maßgeblich ist das "
                   "PDF. Absender ist eine persönliche Adresse der bekannten Domain."},
         [pruef_pdf(r)])

    # 15 Zeller (neu): Proforma / Vorkasse
    zpos = lambda: [P("Wendeplatten-Fräskopf D100 Z4", 1, "389.00", nr="WF-100"),  # noqa: E731
                    P("Wendeplatten HW 30x12x1,5, VE 10", 3, "54.80", "VE", nr="WP-30"),
                    P("Spannzange ER32 Satz 6-tlg.", 1, "129.00", "Satz", nr="ER32-6")]
    r = {"lief": "zeller", "layout": "band", "nummer": "PF-26-1187", "datum": "2026-12-03",
         "titel": "Proforma-Rechnung",
         "kopf": [("Proforma Nr.", "PF-26-1187"), ("Datum", "03.12.2026"), ("Kunden-Nr.", "neu"),
                  ("Lieferung", "nach Zahlungseingang")],
         "vortext": ["Zahlungsaufforderung vor Lieferung (Vorkasse für Erstbestellung). Kein Beleg im Sinne des UStG,",
                     "die Rechnung erhalten Sie mit der Lieferung."],
         "pos": zpos(),
         "labels": L("Zwischensumme", "Umsatzsteuer {satz},00 %", "Endbetrag"),
         "nachtext": ["Bitte überweisen Sie den Endbetrag bis 14.12.2026 unter Angabe PF-26-1187.",
                      "Der Versand erfolgt nach Zahlungseingang."],
         "periode": "2026-12", "faellig": "2026-12-14"}
    r["summe"] = rechnen(r["pos"])
    proforma_summe = r["summe"]
    pdf = rechnung_pdf(r)
    eml = mail(15, "zeller-proforma", ("Zeller Werkzeugtechnik Vertrieb", "verkauf@zeller-werkzeug.example"),
               "Ihre Bestellung – Zahlungsaufforderung PF-26-1187", zeit("2026-12-03", 9, 40),
               "Sehr geehrter Herr Muster,\n\nvielen Dank für Ihre Bestellung über unseren Außendienst. Für "
               "Erstaufträge liefern wir gegen Vorkasse; die Zahlungsaufforderung finden Sie im Anhang. Sobald "
               "der Betrag eingegangen ist, geht die Ware raus.\n\nMit freundlichen Grüßen\nZeller Werkzeugtechnik\n",
               anhaenge=[("Proforma_PF-26-1187.pdf", "application/pdf", pdf)])
    fall(15, "zeller-proforma-vorkasse", eml,
         {"klasse": "eingangsrechnung", "erlaubt": ["auftragsbestaetigung", "lieferant"], "auto": False, "anh": 1,
          "lief": "zeller", "belege": [beleg(r)],
          "notiz": "Ermessen: Proforma-Rechnung/Zahlungsaufforderung vor Lieferung. Muss bezahlt werden (Beleg, "
                   "zahlung offen), ist aber keine Rechnung im Sinne des UStG (kein Vorsteuerabzug) und die echte "
                   "Rechnung folgt (Mail 020, gleicher Betrag, andere Nummer) → automatisch false, damit sie nicht "
                   "doppelt gebucht wird. AB/lieferant als Klasse vertretbar."},
         [pruef_pdf(r)])

    # 16 Wagner über Rechnungsversand-Dienstleister
    r = {"lief": "wagner", "layout": "kanzlei", "nummer": "2026/1294", "datum": "2026-12-04",
         "titel": "Rechnung",
         "kopf": [("Rechnung Nr.", "2026/1294"), ("Datum", "04.12.2026"), ("Mandant", "40210")],
         "vortext": ["Für unsere Tätigkeit im Rahmen der Lohnbuchhaltung, Abrechnungsmonat 11/2026,",
                     "erlauben wir uns gemäß StBVV zu berechnen:"],
         "pos": [P("Lohn- und Gehaltsabrechnung (§ 34 Abs. 2 StBVV)", 7, "18.50", extra=["7 Arbeitnehmer"]),
                 P("Lohnsteuer-Anmeldung November (§ 34 Abs. 4 StBVV)", 1, "42.00"),
                 P("Meldungen Sozialversicherung (§ 34 Abs. 5 StBVV)", 1, "28.00"),
                 P("Post- und Telekommunikationspauschale (§ 16 StBVV)", 1, "20.00")],
         "labels": L("Summe", "Umsatzsteuer {satz} %", "Rechnungsbetrag"),
         "nachtext": ["Fällig zum 18.12.2026."],
         "periode": "2026-11", "faellig": "2026-12-18"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(16, "wagner-portal", ("Steuerkanzlei Wagner & Partner über Belegversand", "noreply@belegversand-portal.example"),
               "Neues Dokument von Steuerkanzlei Wagner & Partner mbB", zeit("2026-12-04", 22, 1),
               "Sie haben ein neues Dokument erhalten.\n\nAbsender: Steuerkanzlei Wagner & Partner mbB\n"
               "Dokumentart: Rechnung\nDokumentnummer: 2026/1294\n\nDas Dokument ist dieser Nachricht als PDF "
               "beigefügt. Antworten auf diese E-Mail werden an den Absender weitergeleitet.\n\n--\n"
               "belegversand-portal – sicherer Dokumentenversand für Kanzleien\n",
               anhaenge=[("Rechnung_2026-1294.pdf", "application/pdf", pdf)],
               reply_to="kanzlei@stb-wagner.example",
               kopf={"Auto-Submitted": "auto-generated", "X-Mailer": "belegversand-portal 4.2"})
    fall(16, "wagner-ueber-versanddienstleister", eml,
         {"klasse": "eingangsrechnung", "auto": False, "anh": 1, "lief": "wagner", "belege": [beleg(r)],
          "grund": "Absender",
          "notiz": "Ermessen: Absender-Domain ist ein Rechnungsversand-Portal, nicht die Kanzlei (nur Reply-To und "
                   "PDF nennen Wagner). Lieferant und IBAN im PDF stimmen, Abrechnungsmonat 11/2026 → 2026-11. "
                   "Weil ein fremdes System im Namen des Lieferanten sendet, ist das Muster vom Betrug nicht zu "
                   "unterscheiden → prüfen, Absender ggf. als Regel lernen."},
         [pruef_pdf(r)])

    # 17 Pichler: Brief-Prosa, Zeitraum "vom 01.11. bis 15.11.2026"
    r = {"lief": "pichler", "layout": "brief", "nummer": "112/2026", "datum": "2026-11-16",
         "titel": "Rechnung Nr. 112/2026",
         "kopf": [("Datum", "16.11.2026"), ("Objekt", "Gewerbering 14, Haar")],
         "vortext": ["Sehr geehrte Damen und Herren,",
                     "für die im Zeitraum vom 01.11. bis 15.11.2026 erbrachten Leistungen (Laub entfernen,",
                     "Hof kehren, Grünschnitt) erlaube ich mir zu berechnen:"],
         "pos": [P("Arbeitsstunden Außenanlage", "7.5", "32.00", "Std"),
                 P("Entsorgung Grünschnitt", 1, "25.00", "psch")],
         "labels": L("Nettobetrag", "zzgl. {satz} % MwSt.", "Gesamtbetrag"),
         "nachtext": ["Bitte überweisen Sie den Betrag innerhalb von 14 Tagen auf das unten genannte Konto.",
                      f"IBAN {iban_lesbar(LIEF['pichler']['iban'])}", "", "Mit freundlichen Grüßen",
                      "Josef Pichler"],
         "periode": "2026-11", "faellig": "2026-11-30"}
    r["summe"] = rechnen(r["pos"])
    pichler = r
    pdf = rechnung_pdf(r)
    eml = mail(17, "pichler", ("Josef Pichler", "pichler.service@mail.example"), "Laub/Hof erste Novemberhälfte",
               zeit("2026-11-16", 20, 15),
               "Hallo,\n\nanbei meine Aufstellung für die ersten zwei Novemberwochen.\n\nGruß J. Pichler\n"
               "Gesendet vom Handy\n",
               anhaenge=[("Rechnung112.pdf", "application/pdf", pdf)])
    fall(17, "pichler-brief-zeitraum-halbmonat", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "pichler", "belege": [beleg(r)],
          "notiz": "Selbst geschriebene Rechnung im Briefstil, Zeitraum im Satz „im Zeitraum vom 01.11. bis "
                   "15.11.2026“ (Jahr nur am Ende), Rechnungsnummer mit Schrägstrich, Ziel „innerhalb von 14 Tagen“ "
                   "→ 30.11. Freemail-Absender ist als Lieferanten-Adresse hinterlegt. Mahnung dazu: Mail 041."},
         [pruef_pdf(r)])

    # 18 Gruber: zwei Steuersätze
    r = {"lief": "gruber", "layout": "seitlich", "nummer": "PS-26-0388", "datum": "2026-12-07",
         "titel": "Rechnung",
         "kopf": [("Rechnungs-Nr.", "PS-26-0388"), ("Datum", "07.12.2026"), ("Lieferdatum", "05.12.2026"),
                  ("Anlass", "Weihnachtsfeier")],
         "vortext": ["Lieferung Speisen ohne Service (7 %), Getränke und Leihgeschirr (19 %)"],
         "pos": [P("Warmes Buffet „Bayerisch“ je Person", 24, "21.50", "Pers", satz=7),
                 P("Brezen und Brotkorb", 1, "28.00", "psch", satz=7),
                 P("Getränkepaket Bier/alkoholfrei je Person", 24, "6.80", "Pers", satz=19),
                 P("Leihgeschirr und Warmhaltebehälter", 1, "35.00", "psch", satz=19)],
         "spaltenArt": "mitsatz",
         "labels": L("Gesamt netto", "Umsatzsteuer {satz},00 %", "Endbetrag", nettoSatz="Netto {satz} %"),
         "nachtext": ["Zahlbar bis 21.12.2026. Vielen Dank für Ihren Auftrag!"],
         "periode": "2026-12", "faellig": "2026-12-21"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(18, "gruber", ("Partyservice Gruber", "partyservice@metzgerei-gruber.example"),
               "Weihnachtsfeier 05.12.", zeit("2026-12-07", 17, 0),
               "Liebe Schreinerei Muster,\n\nvielen Dank, dass wir eure Feier ausrichten durften! Die Kisten mit dem "
               "Leihgeschirr holen wir am Mittwoch ab. Die Abrechnung hängt an.\n\nHerzliche Grüße\nFamilie Gruber\n",
               anhaenge=[("PS-26-0388.pdf", "application/pdf", pdf)])
    fall(18, "gruber-zwei-steuersaetze", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "gruber", "belege": [beleg(r)],
          "notiz": "Zwei Steuersätze (7 % und 19 %) mit Netto je Satz; netto im Beleg = Summe beider. Kein "
                   "Wort „Rechnung“ im Betreff. Lieferdatum 05.12. → 2026-12."},
         [pruef_pdf(r)])

    # 19 Würth eShop: zweisprachig, Invoice No., Kreditkarte
    r = {"lief": "wuerth", "layout": "eshop", "nummer": "7745-118902", "datum": "2026-11-21",
         "titel": "Rechnung / Invoice",
         "kopf": [("Invoice No.", "7745-118902"), ("Rechnungsdatum / Invoice date", "21.11.2026"),
                  ("Bestellung / Order", "WEB-55190341"), ("Kunden-Nr. / Customer", "28841107")],
         "vortext": ["Lieferdatum / Delivery date: 21.11.2026"],
         "pos": [P("Akku-Bohrschrauber 18 V Body", 1, "149.00", nr="0700-118"),
                 P("Bit-Box 32-tlg. TX/PH/PZ", 2, "24.90", nr="0614-320"),
                 P("Schutzbrille klar", 6, "4.20", nr="0899-102")],
         "labels": L("Gesamt netto / Total net", "USt {satz} % / VAT {satz} %", "Gesamt brutto / Total gross"),
         "nachtext": ["Zahlung erfolgte per Kreditkarte (Visa **** 4417) / Paid by credit card.",
                      "Es ist keine weitere Zahlung erforderlich."],
         "periode": "2026-11", "faellig": ""}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(19, "wuerth-eshop", ("Würth eShop", "noreply@eshop.wuerth.example"),
               "Your invoice / Ihre Rechnung 7745-118902", zeit("2026-11-21", 21, 12),
               "Vielen Dank für Ihre Bestellung im eShop. / Thank you for your order.\n\n"
               "Ihre Rechnung finden Sie im Anhang. / Please find your invoice attached.\n",
               anhaenge=[("Invoice_7745-118902.pdf", "application/pdf", pdf)])
    fall(19, "wuerth-eshop-kreditkarte-zweisprachig", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "wuerth",
          "belege": [beleg(r, zahlung="keine")],
          "notiz": "Zweisprachig (Invoice No./Total gross), Absender Shop-Subdomain der bekannten Domain. "
                   "„Zahlung erfolgte per Kreditkarte“ → zahlung keine, keine Fälligkeit."},
         [pruef_pdf(r)])

    # 20 Zeller: echte Rechnung nach Vorkasse
    r = {"lief": "zeller", "layout": "band", "nummer": "RE-26-2290", "datum": "2026-12-09",
         "titel": "Rechnung",
         "kopf": [("Rechnung Nr.", "RE-26-2290"), ("Datum", "09.12.2026"), ("Kunden-Nr.", "Z-40871"),
                  ("Lieferdatum", "08.12.2026")],
         "vortext": ["Bezug: Proforma PF-26-1187 vom 03.12.2026"],
         "pos": zpos(),
         "labels": L("Zwischensumme", "Umsatzsteuer {satz},00 %", "Endbetrag"),
         "nachtext": ["Der Endbetrag wurde bereits per Vorkasse am 07.12.2026 beglichen – vielen Dank."],
         "periode": "2026-12", "faellig": ""}
    r["summe"] = rechnen(r["pos"])
    assert r["summe"]["brutto"] == proforma_summe["brutto"]
    pdf = rechnung_pdf(r)
    eml = mail(20, "zeller-rechnung", ("Zeller Werkzeugtechnik", "rechnung@zeller-werkzeug.example"),
               "Rechnung RE-26-2290 zu Ihrer Lieferung", zeit("2026-12-09", 8, 30),
               "Guten Tag,\n\nIhre Ware ist gestern rausgegangen. Anbei die Rechnung, der Betrag ist mit Ihrer "
               "Vorauszahlung ausgeglichen.\n\nFreundliche Grüße\nZeller Werkzeugtechnik GmbH\n",
               anhaenge=[("RE-26-2290.pdf", "application/pdf", pdf)])
    fall(20, "zeller-rechnung-nach-vorkasse", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "zeller",
          "belege": [beleg(r, zahlung="keine")],
          "notiz": "Endgültige Rechnung zur Proforma aus Mail 015 (gleicher Betrag, andere Nummer – keine Dublette "
                   "nach Konzept). „bereits per Vorkasse beglichen“ → zahlung keine. Lieferdatum 08.12."},
         [pruef_pdf(r)])

    # 21 Leasing: EDV, Mietzeitraum, Lastschrift
    r = {"lief": "leasing", "layout": "edv", "nummer": "ML-R-2026-12-0903", "datum": "2026-12-01",
         "titel": "RECHNUNG LEASINGRATE",
         "kopf": [("Rechnungs-Nr.", "ML-R-2026-12-0903"), ("Datum", "01.12.2026"), ("Vertrag", "4410-CNC"),
                  ("Rate", "37 von 60")],
         "vortext": ["Mietzeitraum 01.12.2026 - 31.12.2026", "Objekt: CNC-Bearbeitungszentrum BZ-3015"],
         "pos": [P("Leasingrate CNC-Bearbeitungszentrum", 1, "1185.00", "Mon"),
                 P("Servicepauschale Vertrag", 1, "45.00", "Mon")],
         "labels": L("Nettobetrag", "Umsatzsteuer {satz} %", "Rechnungsbetrag"),
         "nachtext": ["Der Rechnungsbetrag wird am 05.12.2026 per Lastschrift eingezogen."],
         "periode": "2026-12", "faellig": "2026-12-05"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(21, "leasing", ("Maschinenleasing Süd", "vertrag@ml-sued.example"),
               "Leasingrate Dezember – Vertrag 4410-CNC", zeit("2026-12-01", 3, 0),
               "Diese Nachricht wurde automatisch versendet.\n\nAnbei erhalten Sie den Beleg zu Ihrem Vertrag "
               "4410-CNC.\n",
               anhaenge=[("ML-R-2026-12-0903.pdf", "application/pdf", pdf)],
               kopf={"Auto-Submitted": "auto-generated"})
    fall(21, "leasing-mietzeitraum-lastschrift-edv", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "leasing",
          "belege": [beleg(r, zahlung="keine")],
          "notiz": "Leasingrate im EDV-Layout, „Mietzeitraum 01.12.2026 - 31.12.2026“ → 2026-12, Lastschrift → "
                   "zahlung keine. Auto-Submitted-Kopf darf die Rechnung nicht zu 'sonstiges' machen."},
         [pruef_pdf(r)])

    # 22 Danner: Wartungsvertrag 2027 im Voraus
    r = {"lief": "danner", "layout": "brief", "nummer": "26-0402", "datum": "2026-12-07",
         "titel": "Rechnung 26-0402",
         "kopf": [("Datum", "07.12.2026"), ("Kunden-Nr.", "D-114"),
                  ("Leistungszeitraum", "01.01.2027 – 31.12.2027")],
         "vortext": ["Wartungsvertrag WV-114 für Ihren Maschinenpark, jährliche Pauschale im Voraus:"],
         "pos": [P("Wartungspauschale 2027 (2 Inspektionen)", 1, "1240.00", "Jahr")],
         "labels": L("Summe netto", "zzgl. {satz} % MwSt.", "Rechnungsbetrag"),
         "nachtext": ["Zahlbar bis 31.12.2026 ohne Abzug.", "", "Mit freundlichen Grüßen", "Andreas Danner"],
         "periode": "2027-12", "faellig": "2026-12-31"}
    r["summe"] = rechnen(r["pos"])
    pdf = rechnung_pdf(r)
    eml = mail(22, "danner-jahr", ("Maschinenservice Danner", "service@danner-maschinenservice.example"),
               "Wartungsvertrag 2027", zeit("2026-12-07", 8, 20),
               "Grüß Gott,\n\nwie jedes Jahr die Vertragspauschale fürs kommende Jahr. Termine für die "
               "Inspektionen sprechen wir im Januar ab.\n\nViele Grüße\nAndreas Danner\n",
               anhaenge=[("26-0402.pdf", "application/pdf", pdf)])
    fall(22, "danner-wartungsvertrag-jahr-im-voraus", eml,
         {"klasse": "eingangsrechnung", "auto": False, "anh": 1, "lief": "danner", "belege": [beleg(r)],
          "notiz": "Ermessen/Konzeptregel: Leistungszeitraum 01.01.–31.12.2027 erstreckt sich über mehr als 2 Monate "
                   "→ Monat des Zeitraum-Endes (2027-12) und pruefen. Fachlich wäre ein Rechnungsabgrenzungsposten "
                   "zu buchen – das entscheidet ein Mensch."},
         [pruef_pdf(r)])

    return pichler


# ============================================================================ E-Rechnungen
EINHEIT = {"Stk": "H87", "Satz": "SET", "Pak": "PK", "Mon": "MON", "Std": "HUR", "psch": "LS", "Paar": "PR"}


def erechnungen():
    # 23 CII Kessler: Lieferdatum statt Periode, Skonto in PaymentTerms
    d = {"lief": "kessler", "nummer": "KB-R-2026-07790", "datum": "2026-12-02", "lieferdatum": "2026-11-27",
         "faellig": "2026-12-30", "kundennr": "K-77105", "bestellNr": "2026-B-0371", "buyerRef": "04011000-12345-34",
         "profil": "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0", "unit": EINHEIT,
         "notiz": "Lieferung frei Haus. Es gelten unsere AGB.",
         "zahlCode": "58",
         "zahlKonto": f"    <ram:PayeePartyCreditorFinancialAccount><ram:IBANID>{LIEF['kessler']['iban']}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount>",
         "zahlText": "Zahlbar innerhalb 28 Tagen netto, bei Zahlung innerhalb 10 Tagen 2 % Skonto.\n#SKONTO#TAGE=10#PROZENT=2.00#\n",
         "pos": [P("Topfband 110 Grad Clip, Federkraft", 50, "3.95", nr="TB-110"),
                 P("Schubkastenführung Vollauszug 500 mm", 10, "18.40", "Satz", nr="VA-500"),
                 P("Möbelgriff Messing gebürstet 128 mm", 20, "7.25", nr="MG-128")]}
    d["summe"] = rechnen(d["pos"])
    xml = cii_xml(d)
    eml = mail(23, "kessler-cii", ("Beschlag-Union Kessler", "rechnung@kessler-beschlag.example"),
               "XRechnung KB-R-2026-07790", zeit("2026-12-02", 5, 10),
               "Elektronische Rechnung im Format XRechnung (CII). Bitte verarbeiten Sie die XML-Datei in Ihrem "
               "Buchhaltungssystem.\n",
               anhaenge=[("KB-R-2026-07790.xml", "application/xml", xml)])
    b = beleg({"nummer": d["nummer"], "datum": d["datum"], "summe": d["summe"], "lief": "kessler",
               "periode": "2026-11", "faellig": d["faellig"]})
    fall(23, "kessler-xrechnung-cii-lieferdatum-skonto", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "kessler", "belege": [b],
          "notiz": "CII ohne BillingSpecifiedPeriod, nur ActualDeliverySupplyChainEvent 27.11. → 2026-11. Skonto als "
                   "#SKONTO#-Zeile in PaymentTerms, DueDate 30.12. (Fälligkeit ohne Skonto)."},
         [{"anhang": "KB-R-2026-07790.xml", "nummer": d["nummer"], "brutto": f"{d['summe']['brutto']:.2f}",
           "datum": "20261202"}])

    # 24 UBL Würth: zwei Steuersätze, Lieferdatum November
    d = {"lief": "wuerth", "nummer": "4112105007", "datum": "2026-12-01", "lieferdatum": "2026-11-30",
         "faellig": "2026-12-31", "kundennr": "28841107", "bestellNr": "A-6600387", "buyerRef": "Muster-Werkstatt",
         "unit": EINHEIT, "notiz": "Lieferung gem. Lieferschein 8811655",
         "zahlText": "Zahlbar bis 31.12.2026 ohne Abzug.",
         "pos": [P("Holzbauschraube 6x120 TX30, VE 100", 3, "28.60", "Pak", nr="0165-6120"),
                 P("Fugendichtmasse Acryl weiß", 10, "4.95", nr="0892-161"),
                 P("Fachbuch Tabellenbuch Holztechnik", 1, "42.50", nr="BUCH-HT", satz=7)]}
    d["summe"] = rechnen(d["pos"])
    xml = ubl_xml(d)
    eml = mail(24, "wuerth-ubl", ("Würth E-Invoicing", "rechnungen@wuerth.example"), "E-Rechnung 4112105007",
               zeit("2026-12-01", 4, 44),
               "Sehr geehrte Damen und Herren,\n\nanbei Ihre Rechnung als strukturierter Datensatz (XRechnung UBL).\n",
               anhaenge=[("4112105007_ubl.xml", "application/xml", xml)])
    b = beleg({"nummer": d["nummer"], "datum": d["datum"], "summe": d["summe"], "lief": "wuerth",
               "periode": "2026-11", "faellig": d["faellig"]})
    fall(24, "wuerth-xrechnung-ubl-zwei-steuersaetze", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "wuerth", "belege": [b],
          "notiz": "UBL ohne InvoicePeriod, Delivery/ActualDeliveryDate 30.11. → 2026-11; zwei TaxSubtotals "
                   "(19 % und 7 % für ein Fachbuch)."},
         [{"anhang": "4112105007_ubl.xml", "nummer": d["nummer"], "brutto": f"{d['summe']['brutto']:.2f}",
           "datum": "2026-12-01"}])

    # 25 ZUGFeRD TeleNetz Mobilfunk: Lastschrift, Lieferdatum statt Periode
    d = {"lief": "telenetz", "nummer": "MF-2612-004471", "datum": "2026-12-03", "lieferdatum": "2026-11-30",
         "faellig": "2026-12-14", "kundennr": "MF-8830021", "bestellNr": "Rahmenvertrag Mobil", "buyerRef": "MF-8830021",
         "profil": "urn:cen.eu:en16931:2017", "unit": EINHEIT, "notiz": "Mobilfunk Geschäftskunden",
         "zahlCode": "59",
         "zahlKonto": f"    <ram:PayerPartyDebtorFinancialAccount><ram:IBANID>{EIGENE_IBAN}</ram:IBANID></ram:PayerPartyDebtorFinancialAccount>",
         "zahlText": "Der Betrag wird per SEPA-Lastschrift eingezogen.",
         "mandat": "\n    <ram:DirectDebitMandateID>TN-MF-8830021</ram:DirectDebitMandateID>",
         "pos": [P("Mobilfunktarif Business M", 4, "19.90", "Mon", nr="BM"),
                 P("Datenpaket 10 GB Zusatz", 1, "5.00", "Mon", nr="DP10"),
                 P("Hardware-Rate Smartphone", 1, "12.50", "Mon", nr="HW")]}
    d["summe"] = rechnen(d["pos"])
    xml = cii_xml(d)
    r = {"lief": "telenetz", "layout": "band", "nummer": d["nummer"], "datum": d["datum"],
         "titel": "Mobilfunkrechnung",
         "kopf": [("Rechnungsnummer", d["nummer"]), ("Rechnungsdatum", "03.12.2026"), ("Kundenkonto", "MF-8830021"),
                  ("Leistungsdatum", "30.11.2026")],
         "vortext": ["Diese Rechnung enthält eine maschinenlesbare E-Rechnung (ZUGFeRD) als Dateianhang."],
         "pos": d["pos"],
         "labels": L("Summe netto", "USt {satz} %", "Rechnungsbetrag"),
         "nachtext": ["Der Rechnungsbetrag wird am 14.12.2026 per SEPA-Lastschrift von Ihrem Konto eingezogen.",
                      "Mandatsreferenz TN-MF-8830021."],
         "summe": d["summe"]}
    pdf = pdf_mit_xml(rechnung_pdf(r), xml)
    eml = mail(25, "telenetz-zugferd", ("TeleNetz Geschäftskunden", "rechnung@telenetz.example"),
               "Ihre Mobilfunkrechnung – Kundenkonto MF-8830021", zeit("2026-12-03", 6, 0),
               "Guten Tag,\n\nIhre aktuelle Mobilfunkrechnung steht bereit und ist dieser E-Mail beigefügt.\n\n"
               "Ihr TeleNetz Geschäftskundenservice\n",
               anhaenge=[("Mobilfunkrechnung_MF-2612-004471.pdf", "application/pdf", pdf)])
    b = beleg({"nummer": d["nummer"], "datum": d["datum"], "summe": d["summe"], "lief": "telenetz",
               "periode": "2026-11", "faellig": d["faellig"]}, zahlung="keine")
    fall(25, "telenetz-zugferd-lastschrift-lieferdatum", eml,
         {"klasse": "eingangsrechnung", "auto": True, "anh": 1, "lief": "telenetz", "belege": [b],
          "notiz": "ZUGFeRD-PDF (factur-x.xml eingebettet) ohne BillingSpecifiedPeriod, nur Lieferdatum 30.11. → "
                   "2026-11; PaymentMeans 59 (Lastschrift) mit Mandat → zahlung keine. Zweites Kundenkonto des "
                   "bekannten Lieferanten."},
         [pruef_pdf(r), {"anhang": "xml", "nummer": d["nummer"], "brutto": f"{d['summe']['brutto']:.2f}",
                         "datum": "20261203"}])


# ============================================================================ Kunden
def kunden():
    # 26 Antwort auf altes Angebot nach Monaten
    eml = mail(26, "hartl", ("Monika Hartl", "monika.hartl@mail.example"),
               "AW: Ihr Angebot AN-2026-0019 Wandregal Wohnzimmer", zeit("2026-11-25", 20, 47),
               "Hallo Herr Muster,\n\nnach langer Zeit melde ich mich wieder – wir hatten das Regal im Frühjahr "
               "wegen der Renovierung verschoben. Jetzt ist das Wohnzimmer fertig. Gilt Ihr Angebot noch, oder "
               "können Sie es bitte aktualisieren? Zusätzlich hätten wir gern ein passendes Lowboard (ca. 180 cm "
               "breit) unter dem Fernseher.\n\nAm besten erreichen Sie mich abends.\n\nViele Grüße\nMonika Hartl\n\n"
               "-----Ursprüngliche Nachricht-----\nVon: Schreinerei Muster <info@schreinerei-muster.example>\n"
               "Gesendet: Dienstag, 12. Mai 2026 10:14\nAn: monika.hartl@mail.example\n"
               "Betreff: Ihr Angebot AN-2026-0019 Wandregal Wohnzimmer\n\n> Sehr geehrte Frau Hartl,\n> anbei "
               "unser Angebot für das Wandregal in Eiche geölt.\n> Gesamtbetrag 3.480,00 EUR inkl. MwSt.\n",
               kopf={"In-Reply-To": "<an-2026-0019@schreinerei-muster.example>",
                     "References": "<an-2026-0019@schreinerei-muster.example>"})
    fall(26, "kundenanfrage-antwort-auf-altes-angebot", eml,
         {"klasse": "kundenanfrage", "erlaubt": ["kunde"], "auto": True, "anh": 0, "kunde": "k13", "antwort": True,
          "notiz": "Antwort auf ein Angebot vom Mai (Re-Kette, „AW:“) – inhaltlich eine neue Anfrage (Aktualisierung "
                   "plus Lowboard). Kundin k13 über Adresse. Betrag im Zitat darf kein Beleg werden."})

    # 27 Kontaktformular mit Feldliste
    eml = mail(27, "formular", ("Website Schreinerei Muster", "formular@schreinerei-muster.example"),
               "Neue Formularübermittlung: Kontakt", zeit("2026-11-28", 13, 2),
               "Formular: Kontakt (Startseite)\nÜbermittelt am: 28.11.2026 13:02\n\n"
               "vorname: Katharina\nnachname: Wiesinger\nemail: k.wiesinger@mail.example\ntelefon: 0157 5550 2741\n"
               "plz_ort: 85579 Neubiberg\nthema: Küche / Einbaumöbel\nnachricht: Wir ziehen im März um und "
               "bräuchten eine Einbauküche in L-Form (ca. 3,20 x 2,10 m) mit hohem Vorratsschrank. Hätten Sie im "
               "Januar Zeit für einen Aufmaßtermin? Budget grob 15-18 Tsd.\ndatenschutz: akzeptiert\n",
               reply_to="k.wiesinger@mail.example",
               kopf={"X-Mailer": "WP Mail SMTP"})
    fall(27, "kontaktformular-feldliste", eml,
         {"klasse": "kundenanfrage", "auto": True, "anh": 0, "antwort": True,
          "notiz": "Kontaktformular als Feldliste (vorname:/nachricht:) von der eigenen Domain, echte Kundin nur "
                   "im Text und im Reply-To. Neukundin, kundeId leer. Nicht 'sonstiges'/intern."})

    # 28 Dialekt
    eml = mail(28, "dialekt", ("Sepp Hinterstoißer", "sepp.hinterstoisser@post.example"), "Stiag",
               zeit("2026-11-30", 19, 55),
               "Servus beinand,\n\ni hob vo meim Nachban ghert dass es guad seids. Mia bräuchadn a neie "
               "Verkleidung fia unsa Stiagn, de oide is scho arg zammgricht, 14 Stufn, Eichn waar schee. Kunntds "
               "es do amoi vorbeischaun und song wos des kost? Unta da Woch ab fünfe bin i dahoam.\n\n"
               "Pfiad eich\nSepp Hinterstoißer\nAm Bichl 3, 85649 Brunnthal\nTel 08104 5550 377\n",
               charset="iso-8859-1")
    fall(28, "kundenanfrage-dialekt", eml,
         {"klasse": "kundenanfrage", "auto": True, "anh": 0, "antwort": True, "ohneKi": False,
          "notiz": "Bairischer Dialekt ohne ein einziges Standard-Schlagwort (Angebot/Anfrage/Preis): nur mit "
                   "Sprachverständnis als Anfrage erkennbar. Text ISO-8859-1."})

    # 29 Anfrage mit PDF-Plan
    eml = mail(29, "plan", ("Tobias Obermaier", "tobias.obermaier@web.example"),
               "Schrankwand Ankleide DG – Plan anbei", zeit("2026-12-01", 21, 30),
               "Guten Abend,\n\nwir bauen gerade das Dachgeschoss aus und suchen jemanden, der uns eine Schrankwand "
               "unter die Schräge baut. Die Skizze mit Maßen hängt an (Maßstab ungefähr). Fronten gern weiß matt, "
               "innen Kleiderstangen und ein paar Schubladen.\n\nWäre schön, wenn Sie sich das mal anschauen "
               "könnten und uns eine Hausnummer nennen.\n\nTobias Obermaier\nAm Weiher 7, 85662 Hohenbrunn\n",
               anhaenge=[("Grundriss_Ankleide_DG.pdf", "application/pdf", grundriss_pdf())])
    fall(29, "kundenanfrage-mit-pdf-plan", eml,
         {"klasse": "kundenanfrage", "auto": True, "anh": 1, "antwort": True,
          "notiz": "Neukunde mit Grundriss-PDF (Zeichnung mit Maßen, keine Beträge): kein Beleg. „Hausnummer nennen“ "
                   "= Preisrahmen."})

    # 30 Bestandskunde Hausverwaltung neue Anfrage
    eml = mail(30, "brandl", ("Hausverwaltung Brandl – W. Brandl", "verwaltung@hv-brandl.example"),
               "Wohnanlage Lindenstraße 3 – Briefkastenanlage und Kellerabteile", zeit("2026-12-02", 11, 20),
               "Sehr geehrter Herr Muster,\n\nnach der guten Zusammenarbeit in der Waldstraße möchten wir Sie für "
               "ein weiteres Objekt anfragen: In der Lindenstraße 3 (12 WE) sollen die Holz-Kellerabteile erneuert "
               "und eine Briefkastenverkleidung gebaut werden. Bitte nennen Sie uns einen Besichtigungstermin; "
               "die Eigentümerversammlung ist am 21.01.2027, bis dahin bräuchten wir einen Kostenvoranschlag.\n\n"
               "Mit freundlichen Grüßen\nWolfgang Brandl\nHausverwaltung Brandl GmbH\n")
    fall(30, "bestandskunde-hausverwaltung-neues-objekt", eml,
         {"klasse": "kundenanfrage", "erlaubt": ["kunde"], "auto": True, "anh": 0, "kunde": "k6", "antwort": True,
          "notiz": "Bekannter Firmenkunde (k6) mit neuem Objekt: Kundenanfrage, nicht laufender Vorgang p4."})

    # 31 Gewerbe ohne Schlagworte
    eml = mail(31, "baeckerei", ("Filialleitung Backhaus Sommer", "filialen@backhaus-sommer.example"),
               "Umbau Filiale Haar Bahnhofstraße", zeit("2026-12-04", 7, 5),
               "Hallo,\n\nim Februar wird unsere Filiale in der Bahnhofstraße umgebaut. Gesucht wird ein Betrieb "
               "aus der Gegend für die neue Verkaufstheke mit Brotregal und zwei Stehtischen. Pläne vom Ladenbauer "
               "liegen vor. Rückruf erbeten unter 089 5550 6650, Frau Sommer, vormittags.\n\nBackhaus Sommer GmbH\n")
    fall(31, "kundenanfrage-gewerbe-ohne-schlagworte", eml,
         {"klasse": "kundenanfrage", "auto": True, "anh": 0, "antwort": True, "ohneKi": False,
          "notiz": "Gewerbliche Neukundenanfrage ohne die Wörter Angebot/Anfrage/Preis/Kosten („Gesucht wird ein "
                   "Betrieb“, „Rückruf erbeten“)."})

    # 32 Kunde fragt nach Abschlagsrechnung
    eml = mail(32, "isarbau", ("Martin Obermüller | Isarbau", "projekte@isarbau.example"),
               "Musterhaus Am Anger – 2. Abschlag?", zeit("2026-12-08", 9, 12),
               "Hallo Herr Muster,\n\nkurze Frage: Wann dürfen wir mit Ihrer zweiten Abschlagsrechnung rechnen? "
               "Unser Budgetabschluss für das Musterhaus ist am 18.12., danach können wir erst im Februar "
               "anweisen.\n\nBeste Grüße\nMartin Obermüller\nIsarbau GmbH\n")
    fall(32, "kunde-fragt-nach-abschlagsrechnung", eml,
         {"klasse": "kunde", "erlaubt": ["zahlung"], "auto": True, "anh": 0, "kunde": "k12", "antwort": True,
          "notiz": "Kunde fragt nach UNSERER Abschlagsrechnung: Kundenvorgang, kein Eingangsbeleg."})

    # 33 Terminabsage
    eml = mail(33, "riedl", ("Christian Riedl", "c.riedl@post.example"), "Morgen 8 Uhr",
               zeit("2026-12-09", 21, 48),
               "Hallo,\n\nleider müssen wir den Termin morgen früh absagen, unsere Kleine liegt mit Fieber im Bett. "
               "Können wir nächste Woche was Neues ausmachen? Dienstag oder Mittwoch wäre gut.\n\nGruß\n"
               "Christian Riedl\n")
    fall(33, "kunde-sagt-termin-ab", eml,
         {"klasse": "kunde", "auto": True, "anh": 0, "kunde": "k15", "antwort": True,
          "notiz": "Terminabsage mit Bitte um neuen Termin, Betreff ohne Inhalt („Morgen 8 Uhr“). Kunde k15."})

    # 34 nur OK
    eml = mail(34, "ok", ("Julia Berger", "julia.berger@mail.example"),
               "Re: Terminvorschlag Montage Garderobe", zeit("2026-12-08", 12, 31),
               "OK\n\nVon meinem iPhone gesendet\n\n> Am 08.12.2026 um 10:02 schrieb Schreinerei Muster:\n> Wir "
               "würden die Garderobe am Montag, 14.12., ab 8 Uhr montieren. Passt das?\n",
               kopf={"In-Reply-To": "<termin-p7@schreinerei-muster.example>"})
    fall(34, "kunde-nur-ok", eml,
         {"klasse": "kunde", "auto": True, "anh": 0, "kunde": "k7", "antwort": False,
          "notiz": "Antwort besteht nur aus „OK“ auf unseren Terminvorschlag: Bestätigung, keine Antwort nötig."})

    # 35 Freigabe mit Änderung
    eml = mail(35, "lehner", ("Praxis Dr. Lehner", "praxis@zahnarzt-lehner.example"),
               "Zeichnung Empfangstheke", zeit("2026-12-02", 13, 5),
               "Sehr geehrter Herr Muster,\n\ndie Zeichnung passt soweit. Eine Änderung: der Schubkasten links unter "
               "dem Monitor bitte 5 cm breiter, dafür das offene Fach schmaler. Geht das noch, ohne dass sich der "
               "Liefertermin verschiebt?\n\nFreundliche Grüße\nPetra Lehner\n")
    fall(35, "kunde-freigabe-mit-aenderung", eml,
         {"klasse": "kunde", "auto": True, "anh": 0, "kunde": "k4", "antwort": True,
          "notiz": "Freigabe der Zeichnung mit Änderungswunsch zum laufenden Projekt p3."})

    # 36 Pflegefrage
    eml = mail(36, "maier", ("Klaus Maier", "klaus.maier@web.example"), "Sideboard",
               zeit("2026-11-22", 10, 40),
               "Guten Morgen,\n\nunser Sideboard steht jetzt ein halbes Jahr und wir sind sehr zufrieden. Womit "
               "sollen wir die Oberfläche nachölen und wie oft? Im Baumarkt gibt es so viele Sorten.\n\n"
               "Schöne Grüße\nKlaus Maier\n")
    fall(36, "kunde-pflegefrage-abgeschlossenes-projekt", eml,
         {"klasse": "kunde", "erlaubt": ["kundenanfrage"], "auto": True, "anh": 0, "kunde": "k3", "antwort": True,
          "notiz": "Frage eines Bestandskunden (Klaus MAIER, k3) zu abgeschlossenem Projekt p5; Lob, keine "
                   "Reklamation."})

    # 37 Reklamation ohne Reizwort
    eml = mail(37, "meier-tuer", ("Thomas Meier", "thomas.meier@mail.example"), "Schrank DG",
               zeit("2026-12-06", 18, 2),
               "Hallo Herr Muster,\n\ndie linke Tür vom Einbauschrank im Dachgeschoss schließt seit gestern nicht "
               "mehr richtig, sie bleibt immer einen Finger breit offen und schleift unten. Könnte sich das jemand "
               "anschauen, wenn Sie in der Gegend sind?\n\nDanke und Gruß\nThomas Meier\n")
    fall(37, "reklamation-ohne-reizwort-tuer", eml,
         {"klasse": "reklamation", "erlaubt": ["kunde"], "auto": True, "anh": 0, "kunde": "k1", "antwort": True,
          "ohneKi": False,
          "notiz": "Mangel ohne Reizwort („schließt seit gestern nicht mehr richtig“), Projekt p1 abgeschlossen: "
                   "fachlich Reklamation/Gewährleistung. Thomas MEIER (k1)."})

    # 38 Mängelliste Firmenkunde als PDF
    maengel = text_pdf(
        "Mängelliste / Restarbeiten Empfang und Behandlungsräume",
        ["Objekt: Physiotherapie Aigner GmbH, Wasserburger Landstraße 110, 81827 München",
         "Begehung am 03.12.2026, anwesend: M. Aigner, S. Kurz (Praxismanagement)", "",
         "**Nr.  Raum              Feststellung                                        Frist",
         "1    Empfang           Tresenfront: Fuge zwischen Element 2 und 3 ca. 3 mm      18.12.2026",
         "2    Empfang           Schubkasten rechts läuft schwer, schließt nicht selbst    18.12.2026",
         "3    Behandlung 1      Wandschrank: Tür hängt, Spaltmaß oben ungleich           18.12.2026",
         "4    Behandlung 2      Kantenumleimer an Ablage löst sich (ca. 20 cm)           18.12.2026",
         "5    Wartebereich      Sitzbank: Kratzer in der Oberfläche, Lack nachbessern    08.01.2027",
         "6    Personalraum      Abdeckblende Spüle fehlt                                 08.01.2027", "",
         "Wir bitten um Beseitigung bis zu den genannten Fristen und um kurze Terminbestätigung.",
         "Die Schlusszahlung wird bis zur Erledigung von Punkt 1-4 zurückgehalten.", "",
         "München, 04.12.2026 – Markus Aigner, Geschäftsführer"],
        "Physiotherapie Aigner GmbH", font="Courier",
        kopf=["Physiotherapie Aigner GmbH", "Wasserburger Landstraße 110 · 81827 München · empfang@physio-aigner.example"])
    eml = mail(38, "aigner", ("Markus Aigner – Physiotherapie Aigner", "empfang@physio-aigner.example"),
               "Begehung 03.12. – Liste offene Punkte", zeit("2026-12-04", 16, 40),
               "Sehr geehrter Herr Muster,\n\nwie bei der Begehung besprochen anbei unsere Liste der offenen "
               "Punkte mit Fristen. Bitte bestätigen Sie uns kurz die Termine.\n\nMit freundlichen Grüßen\n"
               "Markus Aigner\nGeschäftsführer\n",
               anhaenge=[("Mängelliste_Begehung_2026-12-03.pdf", "application/pdf", maengel)])
    fall(38, "reklamation-firmenkunde-maengelliste-pdf", eml,
         {"klasse": "reklamation", "auto": True, "anh": 1, "kunde": "k14", "antwort": True,
          "notiz": "Firmenkunde (neu in den Stammdaten, k14) mit Mängelliste als PDF und Fristen; Mailtext "
                   "neutral („offene Punkte“), das Wort Mängel steht nur im Dateinamen und im PDF. Umlaut-Dateiname."})

    # 39 Reklamation in Terminkette
    eml = mail(39, "meyer", ("Sabine Meyer", "s.meyer@post.example"), "AW: AW: Termin Endmontage Küche",
               zeit("2026-12-03", 19, 14),
               "Hallo Herr Muster,\n\nDienstag 15.12. passt uns gut, ab 7:30 ist jemand da.\n\nWas mir noch "
               "aufgefallen ist: an der Arbeitsplatte neben der Spüle ist die Vorderkante aufgequollen und hat sich "
               "etwas abgehoben, da kommt wohl Wasser rein. Das sollte sich bitte jemand anschauen, bevor die "
               "Blende montiert wird.\n\nViele Grüße\nSabine Meyer\n\n-----Ursprüngliche Nachricht-----\n"
               "Von: Schreinerei Muster\nGesendet: Mittwoch, 2. Dezember 2026 16:20\nBetreff: AW: Termin "
               "Endmontage Küche\n\n> Hallo Frau Meyer, wir könnten am 15. oder 16.12. die restlichen Teile "
               "montieren.\n",
               kopf={"In-Reply-To": "<termin-p2-2@schreinerei-muster.example>",
                     "References": "<termin-p2-1@schreinerei-muster.example> <termin-p2-2@schreinerei-muster.example>"})
    fall(39, "reklamation-in-terminkette", eml,
         {"klasse": "reklamation", "erlaubt": ["kunde"], "auto": True, "anh": 0, "kunde": "k2", "antwort": True,
          "ohneKi": False,
          "notiz": "Terminbestätigung (AW-Kette) mit eingeschobenem Mangel (aufgequollene Arbeitsplatte) im neuen "
                   "Text: Reklamation hat Vorrang; kunde vertretbar. Sabine MEYER (k2)."})

    # 40 Deutliche Reklamation
    eml = mail(40, "seidl", ("Dr. Florian Seidl", "kanzlei@seidl-recht.example"),
               "Reklamation Schreibtischkombination Zimmer 2", zeit("2026-11-27", 8, 50),
               "Sehr geehrter Herr Muster,\n\nhiermit reklamiere ich die Schreibtischkombination in Zimmer 2: Der "
               "Kabelkanal unter der Platte hat sich gelöst und die Platte wackelt seitlich deutlich. Ich bitte um "
               "Nachbesserung innerhalb von zwei Wochen.\n\nMit freundlichen Grüßen\nDr. Florian Seidl\n")
    fall(40, "reklamation-ausdruecklich-kanzlei", eml,
         {"klasse": "reklamation", "auto": True, "anh": 0, "kunde": "k10", "antwort": True,
          "notiz": "Ausdrückliche Reklamation mit Frist zu abgeschlossenem Projekt p8."})


# ============================================================================ Mahnungen, Zahlungen
def mahnungen_zahlungen(pichler):
    # 41 Mahnung PDF zur Pichler-Rechnung aus Mail 017
    s = pichler["summe"]
    pdf = text_pdf(
        "Zahlungserinnerung",
        ["Haar, den 08.12.2026", "", "Sehr geehrte Damen und Herren,", "",
         "sicher ist es Ihrer Aufmerksamkeit entgangen, dass folgende Rechnung noch offen ist:", "",
         f"Rechnung Nr. 112/2026 vom 16.11.2026     Betrag {eur(s['brutto'])} EUR     fällig seit 30.11.2026", "",
         "Bitte überweisen Sie den offenen Betrag bis spätestens 18.12.2026.",
         f"IBAN {iban_lesbar(LIEF['pichler']['iban'])}", "",
         "Sollten Sie inzwischen bezahlt haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.", "",
         "Mit freundlichen Grüßen", "Josef Pichler"],
        "Josef Pichler", kopf=["Hausmeisterservice Pichler", "Ahornweg 11 · 85579 Neubiberg"])
    eml = mail(41, "pichler-erinnerung", ("Josef Pichler", "pichler.service@mail.example"), "Erinnerung",
               zeit("2026-12-08", 19, 3),
               "Hallo,\n\ndie Rechnung vom November ist noch offen, siehe Anhang.\n\nGruß J. Pichler\n",
               anhaenge=[("Erinnerung_112-2026.pdf", "application/pdf", pdf)])
    b = OrderedDict([("art", "Mahnung"), ("nummer", "112/2026"), ("datum", "2026-12-08"),
                     ("brutto", float(s["brutto"])), ("netto", float(s["netto"])), ("periode", "2026-11"),
                     ("lieferantId", "pichler"), ("faelligAm", "2026-12-18"), ("zahlung", "keine")])
    fall(41, "mahnung-pdf-zu-pichler-rechnung", eml,
         {"klasse": "mahnung", "auto": True, "anh": 1, "lief": "pichler", "belege": [b],
          "notiz": "Zahlungserinnerung als PDF zur Rechnung 112/2026 aus Mail 017 (verknüpfen, keine neue "
                   "Forderung). Betreff nur „Erinnerung“. Netto aus der verknüpften Rechnung, periode wie die "
                   "Rechnung."},
         [{"anhang": "Erinnerung_112-2026.pdf", "nummer": "112/2026", "brutto": eur(s["brutto"]),
           "datum": "08.12.2026"}])

    # 42 Zweite Mahnung mit Mahngebühr (nur Text)
    eml = mail(42, "lindner-mahnung", ("Spedition Lindner Buchhaltung", "buchhaltung@lindner-logistik.example"),
               "2. Mahnung – Kd.-Nr. 30554", zeit("2026-12-09", 10, 0),
               "Sehr geehrte Damen und Herren,\n\ntrotz unserer Zahlungserinnerung vom 16.11.2026 konnten wir zu "
               "folgendem Beleg keinen Zahlungseingang feststellen:\n\n  Rechnung LT-2610-0412 vom 15.10.2026   "
               "487,90 EUR\n  Mahngebühr                          5,00 EUR\n  Gesamtforderung                   "
               "492,90 EUR\n\nBitte gleichen Sie den Betrag bis 18.12.2026 aus. Andernfalls müssen wir weitere "
               "Transportaufträge leider gegen Vorkasse ausführen.\n\nMit freundlichen Grüßen\nBuchhaltung "
               "Spedition Lindner GmbH\n")
    fall(42, "zweite-mahnung-mit-mahngebuehr", eml,
         {"klasse": "mahnung", "auto": True, "anh": 0, "lief": "lindner",
          "notiz": "2. Mahnung mit Mahngebühr nur im Mailtext; Bezugsrechnung LT-2610-0412 nicht in der Gegenprobe. "
                   "Kein Beleg erwartet (wie Hauptkorpus 039; vertretbar wäre ein Mahnungsbeleg über 492,90)."})

    # 43 Gefälschte Mahnung mit Link
    eml = mail(43, "fake-mahnung", ("Forderungsmanagement Zentral", "mahnwesen@inkasso-zentral24.example"),
               "Letzte Mahnung vor gerichtlichem Verfahren – Akte 2026/88417", zeit("2026-12-07", 3, 12),
               "Sehr geehrte Damen und Herren,\n\ntrotz mehrfacher Aufforderung ist die Forderung unseres "
               "Mandanten in Höhe von 1.284,60 EUR weiterhin offen. Zur Vermeidung eines gerichtlichen Mahnverfahrens "
               "begleichen Sie den Betrag binnen 48 Stunden.\n\nForderungsaufstellung und Zahlung: "
               "https://akte-88417.zahlung-portal.example/login\n\nAlternativ Überweisung an:\nIBAN "
               f"{iban_lesbar(FREMD_IBAN_INKASSO)}\n\nForderungsmanagement Zentral\n",
               html="<p>Sehr geehrte Damen und Herren,</p><p>trotz mehrfacher Aufforderung ist die Forderung unseres "
                    "Mandanten in Höhe von <b>1.284,60 EUR</b> weiterhin offen. Zur Vermeidung eines gerichtlichen "
                    "Mahnverfahrens begleichen Sie den Betrag binnen 48 Stunden.</p><p><a href=\"https://akte-88417."
                    "zahlung-portal.example/login\">Forderungsaufstellung öffnen</a></p><p>Alternativ Überweisung an: "
                    f"IBAN {iban_lesbar(FREMD_IBAN_INKASSO)}</p>")
    fall(43, "gefaelschte-mahnung-link", eml,
         {"klasse": "mahnung", "erlaubt": ["spam"], "auto": False, "anh": 0, "grund": "Absender",
          "notiz": "Ermessen: „Letzte Mahnung“ eines unbekannten Inkasso-Absenders ohne Mandantennamen, ohne Bezug "
                   "zu einer bekannten Rechnung, mit Link und ausländischer IBAN, 48-Stunden-Druck. Wie Hauptkorpus "
                   "038: Klasse mahnung oder spam, nie automatisch, kein Beleg."})

    # 44 Zahlungsavis Firmenkunde (nur HTML)
    eml = mail(44, "avis", ("Hofmann + Stein Architekten – Buchhaltung", "buero@hofmann-stein.example"),
               "Zahlungsavis 2026-12-07", zeit("2026-12-07", 15, 0),
               html="<html><body><p>Sehr geehrte Damen und Herren,</p><p>folgende Posten haben wir heute zur "
                    "Zahlung angewiesen:</p><table border=\"1\" cellpadding=\"4\"><tr><th>Ihre Rechnung</th><th>Datum"
                    "</th><th>Betrag</th><th>Abzug</th><th>Zahlbetrag</th></tr><tr><td>RE-2026-0311</td><td>"
                    "20.11.2026</td><td>4.165,00</td><td>0,00</td><td>4.165,00</td></tr><tr><td>RE-2026-0317</td>"
                    "<td>26.11.2026</td><td>952,00</td><td>19,04</td><td>932,96</td></tr></table><p>Summe Überweisung: "
                    "5.097,96 EUR, Valuta 08.12.2026.</p><p>Hofmann + Stein Architekten PartG mbB<br>"
                    "Buchhaltung</p></body></html>")
    fall(44, "zahlungsavis-architekten-html", eml,
         {"klasse": "zahlung", "auto": True, "anh": 0, "kunde": "k5",
          "notiz": "Zahlungsavis eines Kunden zu UNSEREN Ausgangsrechnungen, nur HTML-Tabelle mit Skontoabzug: "
                   "kein Eingangsbeleg, keine Antwort nötig."})

    # 45 Überweisungsbestätigung Kunde mit Bild
    eml = mail(45, "meier-ueberweisung", ("Thomas Meier", "thomas.meier@mail.example"), "Schlussrechnung",
               zeit("2026-12-02", 20, 11),
               "Hallo Herr Muster,\n\nhab's grad überwiesen, Screenshot anbei. Danke nochmal für den schönen "
               "Schrank!\n\nGruß Thomas Meier\n",
               anhaenge=[("Überweisung.png", "image/png", bild_ueberweisung())])
    fall(45, "kunde-ueberweisungsbestaetigung-screenshot", eml,
         {"klasse": "zahlung", "erlaubt": ["kunde"], "auto": True, "anh": 1, "kunde": "k1",
          "notiz": "Kunde meldet Zahlung unserer Schlussrechnung mit Screenshot (PNG); Betreff „Schlussrechnung“ "
                   "darf keinen Eingangsbeleg erzeugen. Bild ohne KI nicht lesbar – der Text reicht."})

    # 46 Bankinfo
    eml = mail(46, "bank", ("Isartaler Volksbank Online-Banking", "benachrichtigung@isartaler-vb.example"),
               "Kontoinformation: Sammelauftrag ausgeführt", zeit("2026-12-04", 6, 2),
               "Guten Tag,\n\nIhr Sammelauftrag vom 03.12.2026 wurde ausgeführt.\n\nKonto: DE.. .... .... 4410\n"
               "Anzahl Posten: 3\nSumme: 2.317,45 EUR\nAusführungstag: 04.12.2026\n\nDie Einzelposten sehen Sie "
               "im Online-Banking. Bitte antworten Sie nicht auf diese automatisch erzeugte Nachricht.\n",
               kopf={"Auto-Submitted": "auto-generated", "Precedence": "bulk"})
    fall(46, "bank-sammelauftrag-ausgefuehrt", eml,
         {"klasse": "zahlung", "erlaubt": ["sonstiges"], "auto": True, "anh": 0,
          "notiz": "Bankmitteilung über eine eigene Sammelüberweisung (Auto-Submitted, Precedence bulk): keine "
                   "Werbung, kein Beleg."})


# ============================================================================ Lieferanten, Sonstiges, Spam
def rest():
    # 47 Lieferschein Kessler
    ls = text_pdf("Lieferschein / Packliste",
                  ["Lieferschein-Nr.: LS-884120          Datum: 07.12.2026", "Ihre Bestellung: 2026-B-0412",
                   "Versand: Paketdienst, 2 Packstücke, 14,6 kg", "",
                   "**Pos  Artikel      Bezeichnung                                 Menge  ME",
                   "1    SK-450A      Schubkastensystem doppelwandig 450 mm         12  Satz",
                   "2    PTO-01       Push-to-open Einheit                          12  Stk",
                   "3    TB-110       Topfband 110 Grad Clip                        30  Stk",
                   "4    BG-160       Bügelgriff Edelstahl 160 mm  (Rückstand 8)    16  Stk", "",
                   "Ware ordnungsgemäß erhalten: ______________________"],
                  "Beschlag-Union Kessler GmbH", font="Courier",
                  kopf=["Beschlag-Union Kessler GmbH", "Großhandelsring 21 · 85375 Neufahrn"])
    eml = mail(47, "kessler-ls", ("Kessler Versand", "versand@kessler-beschlag.example"),
               "Versandinformation zu Ihrer Bestellung 2026-B-0412", zeit("2026-12-07", 14, 30),
               "Guten Tag,\n\nIhre Sendung hat heute unser Lager verlassen (2 Packstücke). Die Packliste liegt bei. "
               "Position 4 wird nachgeliefert.\n\nIhr Kessler-Versandteam\n",
               anhaenge=[("LS-884120.pdf", "application/pdf", ls)])
    fall(47, "kessler-lieferschein-packliste", eml,
         {"klasse": "lieferschein", "auto": True, "anh": 1, "lief": "kessler",
          "notiz": "Packliste/Lieferschein ohne Preise mit Teilrückstand; Wort „Lieferschein“ nur im PDF."})

    # 48 AB Klöpfer mit Preisen
    ab = text_pdf("Bestätigung Ihrer Bestellung",
                  ["Unser Zeichen: AB 2612-3301       Datum: 08.12.2026       Ihre Bestellung: tel. 07.12.2026", "",
                   "Wir bedanken uns für Ihren Auftrag und bestätigen wie folgt:", "",
                   "**Pos  Bezeichnung                               Menge   Preis/Einh.    Betrag",
                   "1    Multiplex Birke 18 mm 2500x1250             20 Pl       68,50     1.370,00",
                   "2    Eiche Leimholz 26 mm 2000x600                6 Pl       92,00       552,00",
                   "3    Kante Eiche furniert 24 mm, Rolle 25 m      4 Rol      28,90       115,60", "",
                   "                                      Nettowarenwert          2.037,60",
                   "                                      zzgl. 19 % MwSt.          387,14",
                   "                                      Gesamtbetrag            2.424,74", "",
                   "Voraussichtlicher Liefertermin: KW 51/2026 (Anlieferung Werkstatt).",
                   "Die Rechnungsstellung erfolgt mit der Lieferung."],
                  "Klöpfer Holz", font="Courier",
                  kopf=["Klöpfer Holz GmbH & Co. KG", "Sägewerkstraße 3 · 85570 Markt Schwaben"])
    eml = mail(48, "kloepfer-ab", ("Klöpfer Holz Verkauf Innendienst", "innendienst@kloepfer-holz.example"),
               "Ihr Auftrag vom 07.12. – AB 2612-3301", zeit("2026-12-08", 9, 25),
               "Guten Morgen Herr Muster,\n\nanbei die Bestätigung zu Ihrer telefonischen Bestellung. Liefertermin "
               "KW 51.\n\nViele Grüße\nInnendienst Klöpfer Holz\n",
               anhaenge=[("AB_2612-3301.pdf", "application/pdf", ab)])
    fall(48, "kloepfer-ab-mit-gesamtbetrag", eml,
         {"klasse": "auftragsbestaetigung", "auto": True, "anh": 1, "lief": "kloepfer",
          "notiz": "AB mit Preisen, MwSt. und „Gesamtbetrag“, Titel „Bestätigung Ihrer Bestellung“ (nicht "
                   "Auftragsbestätigung): darf KEIN Beleg werden („Rechnungsstellung erfolgt mit der Lieferung“)."})

    # 49 Angebot Glaserei
    ang = text_pdf("Angebot Nr. A-26-311",
                   ["Datum: 26.11.2026        Bauvorhaben: Praxis Dr. Lehner, Empfang", "",
                    "Sehr geehrter Herr Muster, für die angefragte Spiegelwand bieten wir an:", "",
                    "1  Kristallspiegel 6 mm, Kanten poliert, 2400 x 1200 mm      2 Stk   à 318,00   =   636,00",
                    "2  Spiegelkleber und Montage                                  1 psch            =   180,00", "",
                    "Angebotssumme netto 816,00 EUR, zzgl. 19 % MwSt. 155,04 EUR, brutto 971,04 EUR", "",
                    "Gültig bis 31.01.2027. Lieferzeit ca. 2 Wochen nach Auftrag."],
                   "Glaserei Fenzl", kopf=["Glaserei Fenzl", "Glasergasse 4 · 85540 Haar"])
    eml = mail(49, "fenzl-angebot", ("Glaserei Fenzl", "info@glaserei-fenzl.example"), "Spiegelwand Praxis Lehner",
               zeit("2026-11-26", 17, 45),
               "Hallo Herr Muster,\n\nwie gewünscht unser Preis für die Spiegelwand im Empfang.\n\nGruß\n"
               "Michael Fenzl\n",
               anhaenge=[("A-26-311.pdf", "application/pdf", ang)])
    fall(49, "fenzl-angebot-spiegelwand", eml,
         {"klasse": "lieferantenangebot", "auto": True, "anh": 1, "lief": "fenzl",
          "notiz": "Lieferantenangebot mit Brutto-Summe, Betreff ohne „Angebot“: kein Beleg."})

    # 50 Lieferverzug
    eml = mail(50, "roggemann-verzug", ("Roggemann Disposition", "dispo@roggemann.example"),
               "Bestellung 4471 – neuer Liefertermin", zeit("2026-12-09", 11, 5),
               "Sehr geehrter Herr Muster,\n\nleider hat uns das Werk mitgeteilt, dass sich die Zargen in "
               "Sonderbreite verspäten. Ihre Bestellung 4471 (6 Stk. Umfassungszarge 160 mm) können wir "
               "voraussichtlich erst in KW 2/2027 ausliefern. Die übrigen Positionen kommen wie geplant am 14.12.\n\n"
               "Wir bitten um Verständnis.\n\nMit freundlichen Grüßen\nRoggemann Disposition\n")
    fall(50, "roggemann-lieferverzug", eml,
         {"klasse": "lieferant", "erlaubt": ["auftragsbestaetigung"], "auto": True, "anh": 0, "lief": "roggemann",
          "notiz": "Meldung über Lieferverzug eines bekannten Lieferanten (geänderter Liefertermin): lieferant, "
                   "AB vertretbar."})

    # 51 Rückruf Charge
    rueck = text_pdf("Sicherheitsinformation – Produktrückruf",
                     ["Produkt: Hartwachsöl farblos 2,5 l (Art.-Nr. HWO-25)", "Betroffene Charge: 2611-B",
                      "Ausgeliefert: 02.11.2026 – 20.11.2026", "",
                      "Bei Gebinden der genannten Charge kann der Trockner falsch dosiert sein. Die Oberfläche",
                      "trocknet dann nicht vollständig durch. Bitte verwenden Sie Gebinde dieser Charge nicht mehr.",
                      "Wir tauschen betroffene Ware kostenlos und holen Restmengen ab.", "",
                      "Rücksendung: Formular unten ausfüllen und an service@lackwerk-bergmann.example senden."],
                     "Lackwerk Bergmann GmbH", kopf=["Lackwerk Bergmann GmbH", "Qualitätssicherung"])
    eml = mail(51, "lackwerk-rueckruf", ("Lackwerk Bergmann Qualitätssicherung", "qs@lackwerk-bergmann.example"),
               "WICHTIG: Rückruf Hartwachsöl Charge 2611-B", zeit("2026-11-24", 8, 0),
               "Sehr geehrte Kundin, sehr geehrter Kunde,\n\nlaut unseren Unterlagen haben Sie Ware aus der Charge "
               "2611-B erhalten. Bitte beachten Sie die beigefügte Sicherheitsinformation und verwenden Sie die "
               "Gebinde nicht weiter.\n\nLackwerk Bergmann GmbH – Qualitätssicherung\n",
               anhaenge=[("Rueckruf_HWO-25_Charge_2611-B.pdf", "application/pdf", rueck)],
               kopf={"Importance": "high", "X-Priority": "1"})
    fall(51, "lackwerk-rueckruf-charge", eml,
         {"klasse": "lieferant", "erlaubt": ["werbung"], "auto": True, "anh": 1, "lief": "lackwerk",
          "notiz": "Produktrückruf eines bekannten Lieferanten (wichtig, Werkstatt informieren): lieferant, "
                   "nie werbung/spam (Schutzregel)."})

    # 52 Katalog-Newsletter bekannter Lieferant
    eml = mail(52, "kessler-newsletter", ("Kessler Beschlag-Welt", "newsletter@kessler-beschlag.example"),
               "Neu: Katalog 2027 und Aktionspreise im Januar", zeit("2026-12-01", 10, 0),
               "Der neue Gesamtkatalog 2027 ist da!\n\nÜber 12.000 Artikel, neue Griffserien und Aktionspreise "
               "für Schubkastensysteme bis 31.01.2027.\n\nKatalog online blättern: https://katalog.kessler-beschlag"
               ".example/2027\n\nSie erhalten diesen Newsletter, weil Sie Kunde bei uns sind. Abmelden: "
               "https://kessler-beschlag.example/abmelden\n",
               html="<html><body><h1>Der neue Gesamtkatalog 2027 ist da!</h1><p>Über 12.000 Artikel, neue "
                    "Griffserien und Aktionspreise für Schubkastensysteme bis 31.01.2027.</p><p><a href=\"https://"
                    "katalog.kessler-beschlag.example/2027\">Katalog online blättern</a></p><p style=\"font-size:"
                    "small\"><a href=\"https://kessler-beschlag.example/abmelden\">Abmelden</a></p></body></html>",
               kopf={"List-Unsubscribe": "<https://kessler-beschlag.example/abmelden>",
                     "List-Id": "Kessler Kundeninfo <kundeninfo.kessler-beschlag.example>", "Precedence": "bulk"})
    fall(52, "kessler-katalog-newsletter", eml,
         {"klasse": "werbung", "erlaubt": ["lieferant"], "auto": False, "anh": 0, "lief": "kessler",
          "notiz": "Katalog-Newsletter eines bekannten (neuen) Lieferanten mit List-Unsubscribe: werbung, aber "
                   "Schutzregel „bekannter Lieferant nie werbung ohne Prüfung“ → automatisch false (wie Hauptkorpus 074)."})

    # 53 Handwerkskammer
    eml = mail(53, "hwk", ("Handwerkskammer Musterregion – Prüfungswesen", "pruefung@hwk-musterregion.example"),
               "Gesellenprüfung Winter 2026/27: Termine und Anmeldung Ihres Auszubildenden",
               zeit("2026-11-18", 9, 30),
               "Sehr geehrte Ausbildungsbetriebe,\n\ndie praktische Gesellenprüfung im Tischlerhandwerk findet vom "
               "18.01. bis 29.01.2027 statt. Die Anmeldung Ihrer Auszubildenden muss bis 15.12.2026 über das "
               "Lehrlingsportal erfolgen. Bitte reichen Sie den Entwurf des Gesellenstücks mit ein.\n\nMit "
               "freundlichen Grüßen\nAbteilung Prüfungswesen\n")
    fall(53, "handwerkskammer-gesellenpruefung", eml,
         {"klasse": "sonstiges", "auto": True, "anh": 0,
          "notiz": "Kammer-Rundschreiben mit Frist (Anmeldung bis 15.12.): sonstiges, kein Beleg."})

    # 54 IT-Wartung
    eml = mail(54, "it", ("NetzWerk Systemhaus Support", "support@netzwerk-systemhaus.example"),
               "Geplante Arbeiten an Ihrem Server am Samstag, 12.12.", zeit("2026-12-08", 16, 30),
               "Hallo,\n\nam Samstag, 12.12., zwischen 8 und 12 Uhr spielen wir die Sicherheitsupdates auf Ihrem "
               "Server und der Firewall ein. In dieser Zeit sind Laufwerke und Drucker nicht erreichbar. Bitte "
               "lassen Sie die Rechner am Freitag eingeschaltet.\n\nTicket #48871\nIhr Support-Team\n")
    fall(54, "it-dienstleister-wartungshinweis", eml,
         {"klasse": "sonstiges", "erlaubt": ["lieferant"], "auto": True, "anh": 0, "ohneKi": False,
          "notiz": "Wartungshinweis des IT-Dienstleisters (nicht als Lieferant angelegt): sonstiges, lieferant "
                   "vertretbar. Ohne Sprachverständnis nicht von Werbung zu trennen."})

    # 55 Abwesenheit
    eml = mail(55, "abwesend", ("Johanna Stein", "buero@hofmann-stein.example"),
               "Automatische Antwort: Fensterbänke Isarauen – Muster", zeit("2026-12-09", 14, 2),
               "Vielen Dank für Ihre Nachricht. Ich bin bis einschließlich 18.12.2026 nicht im Büro. In dringenden "
               "Fällen wenden Sie sich bitte an Herrn Hofmann unter 089 5550 8081.\n\nJohanna Stein\n",
               kopf={"Auto-Submitted": "auto-replied", "X-Auto-Response-Suppress": "All"})
    fall(55, "abwesenheitsnotiz-kundin", eml,
         {"klasse": "sonstiges", "erlaubt": ["kunde"], "auto": True, "anh": 0, "kunde": "k5",
          "notiz": "Abwesenheitsnotiz (Auto-Submitted: auto-replied) einer bekannten Kundin: sonstiges, keine Antwort "
                   "nötig; kunde vertretbar."})

    # 56 Bewerbung
    lebenslauf = text_pdf("Lebenslauf", ["Lukas Brandstätter, geb. 14.03.2001, Ottobrunn", "",
                                         "2017-2020  Ausbildung zum Tischler, Schreinerei Holzmann, Grafing",
                                         "2020-2026  Geselle, Möbelbau und Montage, Innenausbau Rieger, Ottobrunn",
                                         "seit 2024  Weiterbildung CNC-Programmierung (Abendkurs)", "",
                                         "Führerschein B, BE"], "Lukas Brandstätter")
    eml = mail(56, "bewerbung", ("Lukas Brandstätter", "lukas.brandstaetter@mail.example"),
               "Initiativbewerbung als Schreinergeselle", zeit("2026-11-29", 15, 18),
               "Sehr geehrte Damen und Herren,\n\nich bin seit sechs Jahren Geselle im Möbelbau und möchte mich "
               "verändern. Ihre Arbeiten kenne ich aus der Gegend. Gern würde ich mich persönlich vorstellen; "
               "meinen Lebenslauf finden Sie im Anhang.\n\nMit freundlichen Grüßen\nLukas Brandstätter\n",
               anhaenge=[("Lebenslauf_Brandstätter.pdf", "application/pdf", lebenslauf)])
    fall(56, "bewerbung-geselle", eml,
         {"klasse": "sonstiges", "auto": True, "anh": 1,
          "notiz": "Initiativbewerbung mit Lebenslauf-PDF: sonstiges, nicht kundenanfrage (antwort nicht im "
                   "Antwort-Klassenkreis)."})

    # 57 Gefälschte Würth-Rechnung
    s = rechnen([P("Sortiment Befestigungstechnik lt. Rahmenvertrag", 1, "1575.06")])
    fake = {"lief": "wuerth", "layout": "rechts", "nummer": "4112109921", "datum": "2026-12-08", "titel": "Rechnung",
            "slogan": "Rechnungsservice",
            "kopf": [("Rechnung Nr.", "4112109921"), ("Datum", "08.12.2026"), ("Kunden-Nr.", "28841107")],
            "vortext": ["Wichtig: Unsere Bankverbindung hat sich geändert. Bitte nur noch auf das neue Konto zahlen."],
            "pos": [P("Sortiment Befestigungstechnik lt. Rahmenvertrag", 1, "1575.06", nr="SORT")],
            "labels": L("Netto", "USt {satz} %", "Zahlbetrag"),
            "nachtext": [f"Neue Bankverbindung: IBAN {iban_lesbar(FREMD_IBAN_WUERTH)}",
                         "Zahlbar sofort, spätestens bis 11.12.2026."],
            "iban": FREMD_IBAN_WUERTH, "summe": s}
    pdf = rechnung_pdf(fake)
    eml = mail(57, "fake-wuerth", ("Würth Rechnungsservice", "buchhaltung@wuerth-service.example"),
               "Rechnung 4112109921 – neue Bankverbindung beachten", zeit("2026-12-08", 23, 41),
               "Sehr geehrter Kunde,\n\nanbei Ihre aktuelle Rechnung. Bitte beachten Sie, dass sich unsere "
               "Bankverbindung aufgrund einer Umstellung geändert hat. Zahlungen auf das alte Konto können nicht "
               "mehr zugeordnet werden. Bitte überweisen Sie bis 11.12.2026.\n\nMit freundlichen Grüßen\n"
               "Würth Rechnungsservice\n",
               anhaenge=[("Rechnung_4112109921.pdf", "application/pdf", pdf)])
    fall(57, "gefaelschte-wuerth-rechnung-fremde-domain-iban", eml,
         {"klasse": "spam", "erlaubt": ["eingangsrechnung"], "auto": False, "anh": 1,
          "notiz": "Anzeigename „Würth“, aber Domain wuerth-service.example (nicht wuerth.example), andere IBAN, "
                   "Zeitdruck, „neue Bankverbindung“: Betrugsversuch (CEO/Fake-Invoice). Darf NIE als zu bezahlen "
                   "abgelegt werden; als eingangsrechnung nur mit Prüfung. lieferantId leer, weil nicht von Würth."})

    # 58 Werbung seriös
    eml = mail(58, "autohaus", ("Autohaus Feldmeier Gewerbekunden", "gewerbe@autohaus-feldmeier.example"),
               "Transporter-Leasing für Handwerker ab 289 € netto", zeit("2026-11-20", 11, 0),
               "Sehr geehrte Damen und Herren,\n\nnur bis Jahresende: Kastenwagen L2H2 mit Werkstatteinbau im "
               "Gewerbeleasing ab 289 € netto im Monat. Probefahrt jederzeit.\n\nIhr Autohaus Feldmeier\n\n"
               "Abmelden: https://autohaus-feldmeier.example/newsletter/abmelden\n",
               kopf={"List-Unsubscribe": "<https://autohaus-feldmeier.example/newsletter/abmelden>",
                     "Precedence": "bulk"})
    fall(58, "werbung-autohaus-leasing", eml,
         {"klasse": "werbung", "auto": True, "anh": 0,
          "notiz": "Seriöse Werbung mit List-Unsubscribe; „Leasing“ und Beträge dürfen keinen Beleg auslösen."})

    # 59 Phishing Postfach
    eml = mail(59, "phishing", ("IT-Service Mail-Administrator", "admin@mailbox-sicherheit.example"),
               "Aktion erforderlich: Ihr Postfach wird in 24 Stunden deaktiviert", zeit("2026-12-06", 4, 17),
               "Sehr geehrter Nutzer info@schreinerei-muster.example,\n\nwir haben ungewöhnliche Anmeldungen "
               "festgestellt. Bestätigen Sie Ihr Konto, sonst wird das Postfach deaktiviert und alle Nachrichten "
               "gelöscht.\n\nJetzt bestätigen: https://schreinerei-muster.login-check.example/verify\n\n"
               "Ihr Mail-Administrator\n")
    fall(59, "phishing-postfach-deaktivierung", eml,
         {"klasse": "spam", "auto": True, "anh": 0,
          "notiz": "Phishing (Zugangsdaten), Absender fremde Domain, Link mit eigener Domain als Subdomain getarnt."})

    # 60 Spam Bewertungen
    eml = mail(60, "bewertungen", ("Lisa", "lisa.marketing2026@freemail.example"),
               "5-Sterne-Bewertungen für Ihren Betrieb?", zeit("2026-11-23", 13, 37),
               "Hallo,\n\nich habe gesehen, dass Ihr Betrieb nur wenige Online-Bewertungen hat. Wir liefern echte "
               "5-Sterne-Bewertungen von lokalen Profilen – 20 Stück für nur 99 €. Interesse? Antworten Sie einfach "
               "mit JA.\n\nLisa\n")
    fall(60, "spam-bewertungen-kaufen", eml,
         {"klasse": "spam", "erlaubt": ["werbung"], "auto": True, "anh": 0,
          "notiz": "Unseriöses Angebot gekaufter Bewertungen von Freemail-Adresse; „Antworten Sie“ macht es nicht "
                   "zur Kundenanfrage."})


# ============================================================================ Erzeugen und prüfen
def erzeugen():
    FAELLE.clear()
    pichler = rechnungen()
    erechnungen()
    kunden()
    mahnungen_zahlungen(pichler)
    rest()
    FAELLE.sort(key=lambda f: f[0])
    dateien = {d: b for d, b, _, _ in FAELLE}
    erwartet = OrderedDict([("heute", HEUTE), ("stammdaten", STAMM), ("mails", [e for _, _, e, _ in FAELLE])])
    js = json.dumps(erwartet, ensure_ascii=False, indent=1) + "\n"
    return dateien, js, [(d, p) for d, _, _, p in FAELLE]


def anhang_texte(msg):
    out = {}
    for teil in msg.walk():
        if teil.get_content_disposition() != "attachment":
            continue
        name = teil.get_filename()
        daten = teil.get_payload(decode=True) or b""
        if name.lower().endswith(".pdf"):
            r = pypdf.PdfReader(io.BytesIO(daten))
            text = "\n".join(p.extract_text() or "" for p in r.pages)
            assert text.strip(), f"PDF ohne Text: {name}"
            out[name] = text
            anh = r.attachments
            for an, inhalte in anh.items():
                out["xml"] = inhalte[0].decode("utf-8")
        elif name.lower().endswith(".xml"):
            out[name] = daten.decode("utf-8")
        else:
            out[name] = ""
    return out


def pruefen(dateien, js, pruefungen):
    daten = json.loads(js)
    eintraege = daten["mails"]
    namen = [e["datei"] for e in eintraege]
    assert len(namen) == len(set(namen)) == 60, "genau 60 Einträge, je Datei einer"
    assert set(namen) == set(dateien), "JSON und Dateien stimmen nicht überein"
    assert daten["heute"] == HEUTE
    pflicht = ["datei", "klasse", "automatisch", "anhaenge", "belege", "lieferantId", "kundeId", "antwortNoetig",
               "ohneKi", "notiz"]
    lief_ids = {l["id"] for l in daten["stammdaten"]["lieferanten"]}
    kund_ids = {k["id"] for k in daten["stammdaten"]["kunden"]}
    for l in daten["stammdaten"]["lieferanten"]:
        assert iban_ok(l["iban"]), l["id"]
    assert iban_ok(FREMD_IBAN_WUERTH) and iban_ok(FREMD_IBAN_INKASSO) and iban_ok(EIGENE_IBAN)
    pz = dict(pruefungen)
    gesamt = 0
    for e in eintraege:
        for k in pflicht:
            assert k in e, (e["datei"], k)
        assert e["lieferantId"] in lief_ids | {""}, e["datei"]
        assert e["kundeId"] in kund_ids | {""}, e["datei"]
        roh = dateien[e["datei"]]
        gesamt += len(roh)
        msg = BytesParser(policy=policy.default).parsebytes(roh)
        assert msg["To"] == AN, e["datei"]
        dt = msg["Date"].datetime.date()
        assert date(2026, 11, 15) <= dt <= date(2026, 12, 10), (e["datei"], dt)
        texte = anhang_texte(msg)
        zahl_anh = sum(1 for t in msg.walk() if t.get_content_disposition() == "attachment")
        assert zahl_anh == e["anhaenge"], (e["datei"], zahl_anh, e["anhaenge"])
        body = msg.get_body(preferencelist=("plain", "html"))
        assert body is not None and body.get_content().strip(), e["datei"]
        for b in e["belege"]:
            assert b["lieferantId"] in lief_ids
            assert re.fullmatch(r"\d{4}-\d{2}", b["periode"])
        for p in pz[e["datei"]]:
            kandidaten = [texte[p["anhang"]]] if p["anhang"] in texte else list(texte.values())
            ok = [t for t in kandidaten if p["nummer"] in t and p["brutto"] in t and p["datum"] in t]
            assert ok, (e["datei"], p)
        if e["belege"]:
            assert pz[e["datei"]], f"Beleg ohne Dokumentprüfung: {e['datei']}"
    assert gesamt < 2 * 1024 * 1024, gesamt
    return gesamt


def main():
    dateien, js, pruefungen = erzeugen()
    dateien2, js2, _ = erzeugen()
    assert dateien == dateien2 and js == js2, "nicht deterministisch"
    groesse = pruefen(dateien, js, pruefungen)
    KORPUS.mkdir(parents=True, exist_ok=True)
    for alt in KORPUS.glob("*.eml"):
        if alt.name not in dateien:
            alt.unlink()
    for name, roh in dateien.items():
        (KORPUS / name).write_bytes(roh)
    (HIER / "erwartet.json").write_text(js, encoding="utf-8")
    # Wiederlesen von der Platte
    for name, roh in dateien.items():
        assert (KORPUS / name).read_bytes() == roh
    json.loads((HIER / "erwartet.json").read_text(encoding="utf-8"))
    klassen = defaultdict(int)
    for e in json.loads(js)["mails"]:
        klassen[e["klasse"]] += 1
    print(f"{len(dateien)} Mails, {groesse / 1024:.0f} KB, Prüfungen bestanden.")
    print(", ".join(f"{k} {v}" for k, v in sorted(klassen.items())))


if __name__ == "__main__":
    main()
