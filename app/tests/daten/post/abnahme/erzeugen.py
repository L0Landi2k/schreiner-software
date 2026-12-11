#!/usr/bin/env python3
"""Abnahme-Satz für den Posteingang: 70 Mails, unabhängig von Korpus und Gegenprobe.

Erzeugt deterministisch (bytegleich bei erneutem Lauf):
  korpus/NNN-name.eml   die Mails
  erwartet.json         die erwarteten Ergebnisse (Format wie gegenprobe/erwartet.json)

Alle Namen, Firmen, Domains (.example) und Bankverbindungen sind erfunden; die IBANs haben gültige Prüfziffern.
Benötigt: reportlab, Pillow, pypdf.   Aufruf:  python3 erzeugen.py
"""
import io
import json
import random
import re
import sys
import zipfile
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal as D, ROUND_HALF_UP
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import format_datetime
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont
from pypdf import PdfReader, PdfWriter
from reportlab.lib.colors import Color, HexColor, black, white
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

HIER = Path(__file__).resolve().parent
KORPUS = HIER / "korpus"
HEUTE = "2026-12-10"
WIR = ["Schreinerei Muster GmbH", "Industriestraße 14", "85540 Haar"]
INFO = "info@schreinerei-muster.example"
CHEF = "m.muster@schreinerei-muster.example"

# ---------------------------------------------------------------------------------------------- Stammdaten
# Aus gegenprobe/erwartet.json unverändert übernommen (Stand der Abnahme), danach die neuen Einträge.
STAMM_GEGENPROBE = json.loads(r'''{
 "lieferanten": [
  {
   "id": "kloepfer",
   "name": "Klöpfer Holz",
   "email": "rechnung@kloepfer-holz.example",
   "emails": [
    "kloepfer-holz.example"
   ],
   "iban": "DE39700202701503388471",
   "kreditor": "70001",
   "aufwandskonto": "3400",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Platten, Massivholz, Kanten"
  },
  {
   "id": "roggemann",
   "name": "Roggemann",
   "email": "rechnung@roggemann.example",
   "emails": [
    "roggemann.example"
   ],
   "iban": "DE14280501000071122334",
   "kreditor": "70002",
   "aufwandskonto": "3400",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Türen, Platten, Massivholz"
  },
  {
   "id": "seefelder",
   "name": "Seefelder",
   "email": "buchhaltung@seefelder.example",
   "emails": [
    "seefelder.example"
   ],
   "iban": "DE60700518050012004455",
   "kreditor": "70003",
   "aufwandskonto": "3400",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Beschläge, Blum"
  },
  {
   "id": "wuerth",
   "name": "Würth",
   "email": "rechnungen@wuerth.example",
   "emails": [
    "wuerth.example",
    "eshop.wuerth.example"
   ],
   "iban": "DE25620300500005588123",
   "kreditor": "70004",
   "aufwandskonto": "3400",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Kleinmaterial, Befestigung"
  },
  {
   "id": "schaerfdienst",
   "name": "Schärfdienst Huber",
   "email": "buero@schaerfdienst-huber.example",
   "emails": [
    "schaerfdienst-huber.example"
   ],
   "iban": "DE48701633700000881043",
   "kreditor": "70005",
   "aufwandskonto": "4805",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": true,
   "sortiment": "Werkzeugschärfen, Sägeblätter, Fräser"
  },
  {
   "id": "lackwerk",
   "name": "Lackwerk Bergmann GmbH",
   "email": "rechnung@lackwerk-bergmann.example",
   "emails": [
    "lackwerk-bergmann.example"
   ],
   "iban": "DE26720500000044105522",
   "kreditor": "70006",
   "aufwandskonto": "3400",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": true,
   "sortiment": "Lacke, Öle, Beizen"
  },
  {
   "id": "kreuzer",
   "name": "Kreuzer Entsorgung GmbH",
   "email": "abrechnung@kreuzer-entsorgung.example",
   "emails": [
    "kreuzer-entsorgung.example"
   ],
   "iban": "DE94702501500430066190",
   "kreditor": "70007",
   "aufwandskonto": "4969",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Container, Altholz, Späne"
  },
  {
   "id": "lindner",
   "name": "Spedition Lindner GmbH",
   "email": "dispo@lindner-logistik.example",
   "emails": [
    "lindner-logistik.example",
    "buchhaltung@lindner-logistik.example"
   ],
   "iban": "DE98700905000002417750",
   "kreditor": "70008",
   "aufwandskonto": "3800",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Transporte, Baustellenlieferung"
  },
  {
   "id": "telenetz",
   "name": "TeleNetz AG",
   "email": "rechnung@telenetz.example",
   "emails": [
    "telenetz.example"
   ],
   "iban": "DE67300700100211554400",
   "kreditor": "70009",
   "aufwandskonto": "4920",
   "zahlart": "lastschrift",
   "rechnungMonatlich": false,
   "sortiment": "Telefon, Internet, Mobilfunk"
  },
  {
   "id": "energie",
   "name": "Energie Isartal GmbH",
   "email": "kundenservice@energie-isartal.example",
   "emails": [
    "energie-isartal.example"
   ],
   "iban": "DE48700500000003311900",
   "kreditor": "70010",
   "aufwandskonto": "4240",
   "zahlart": "lastschrift",
   "rechnungMonatlich": false,
   "sortiment": "Strom"
  },
  {
   "id": "wagner",
   "name": "Steuerkanzlei Wagner & Partner mbB",
   "email": "kanzlei@stb-wagner.example",
   "emails": [
    "stb-wagner.example"
   ],
   "iban": "DE89701500001000442211",
   "kreditor": "70011",
   "aufwandskonto": "4955",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Steuerberatung, Lohnbuchhaltung"
  },
  {
   "id": "versicherung",
   "name": "Allgemeine Handwerker-Versicherung AG",
   "email": "service@ahv-versicherung.example",
   "emails": [
    "ahv-versicherung.example"
   ],
   "iban": "DE25700202706600112200",
   "kreditor": "70012",
   "aufwandskonto": "4360",
   "zahlart": "lastschrift",
   "rechnungMonatlich": false,
   "sortiment": "Betriebshaftpflicht, Inhalt, Kfz"
  },
  {
   "id": "leasing",
   "name": "Maschinenleasing Süd GmbH",
   "email": "vertrag@ml-sued.example",
   "emails": [
    "ml-sued.example"
   ],
   "iban": "DE45600501017405500815",
   "kreditor": "70013",
   "aufwandskonto": "4810",
   "zahlart": "lastschrift",
   "rechnungMonatlich": false,
   "sortiment": "Maschinenleasing (Formatkreissäge, CNC)"
  },
  {
   "id": "fenzl",
   "name": "Glaserei Fenzl",
   "email": "info@glaserei-fenzl.example",
   "emails": [
    "glaserei-fenzl.example"
   ],
   "iban": "DE83701694640000330771",
   "kreditor": "70014",
   "aufwandskonto": "3100",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Glas, Spiegel, Ganzglas (Subunternehmer)"
  },
  {
   "id": "gruber",
   "name": "Metzgerei und Partyservice Gruber",
   "email": "partyservice@metzgerei-gruber.example",
   "emails": [
    "metzgerei-gruber.example"
   ],
   "iban": "DE35701694640000552310",
   "kreditor": "70015",
   "aufwandskonto": "4650",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Bewirtung, Partyservice"
  },
  {
   "id": "pichler",
   "name": "Hausmeisterservice Pichler",
   "email": "pichler.service@mail.example",
   "emails": [
    "pichler.service@mail.example"
   ],
   "iban": "DE46701500000028871100",
   "kreditor": "70016",
   "aufwandskonto": "4250",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Winterdienst, Außenanlagen"
  },
  {
   "id": "kessler",
   "name": "Beschlag-Union Kessler GmbH",
   "email": "rechnung@kessler-beschlag.example",
   "emails": [
    "kessler-beschlag.example"
   ],
   "iban": "DE91701500000091827364",
   "kreditor": "70017",
   "aufwandskonto": "3400",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Beschläge, Schubkastensysteme, Griffe (Großhandel)"
  },
  {
   "id": "danner",
   "name": "Maschinenservice Danner",
   "email": "service@danner-maschinenservice.example",
   "emails": [
    "danner-maschinenservice.example"
   ],
   "iban": "DE61700202700015577340",
   "kreditor": "70018",
   "aufwandskonto": "4805",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Wartung und Reparatur Holzbearbeitungsmaschinen, Wartungsverträge"
  },
  {
   "id": "zeller",
   "name": "Zeller Werkzeugtechnik GmbH",
   "email": "rechnung@zeller-werkzeug.example",
   "emails": [
    "zeller-werkzeug.example"
   ],
   "iban": "DE21614500500040871236",
   "kreditor": "70019",
   "aufwandskonto": "4985",
   "zahlart": "ueberweisung",
   "rechnungMonatlich": false,
   "sortiment": "Fräswerkzeuge, Sägeblätter, Spannmittel"
  },
  {
   "id": "brunner",
   "name": "Textilservice Brunner GmbH",
   "email": "fibu@brunner-textil.example",
   "emails": [
    "brunner-textil.example"
   ],
   "iban": "DE06701694640000771955",
   "kreditor": "70020",
   "aufwandskonto": "4980",
   "zahlart": "lastschrift",
   "rechnungMonatlich": true,
   "sortiment": "Mietberufskleidung, Schmutzfangmatten (Mietservice)"
  }
 ],
 "kunden": [
  {
   "id": "k1",
   "nr": "10001",
   "name": "Thomas Meier",
   "firma": "",
   "email": "thomas.meier@mail.example",
   "strasse": "Birkenweg 12",
   "plz": "85540",
   "ort": "Haar",
   "telefon": "089 5550 1201"
  },
  {
   "id": "k2",
   "nr": "10002",
   "name": "Sabine Meyer",
   "firma": "",
   "email": "s.meyer@post.example",
   "strasse": "Lerchenstraße 4",
   "plz": "85591",
   "ort": "Vaterstetten",
   "telefon": "08106 5550 44"
  },
  {
   "id": "k3",
   "nr": "10003",
   "name": "Klaus Maier",
   "firma": "",
   "email": "klaus.maier@web.example",
   "strasse": "Leibstraße 30",
   "plz": "85540",
   "ort": "Haar",
   "telefon": "089 5550 3003"
  },
  {
   "id": "k4",
   "nr": "10004",
   "name": "Dr. Petra Lehner",
   "firma": "Zahnarztpraxis Dr. Lehner",
   "email": "praxis@zahnarzt-lehner.example",
   "strasse": "Bahnhofstraße 21",
   "plz": "85540",
   "ort": "Haar",
   "telefon": "089 5550 2121"
  },
  {
   "id": "k5",
   "nr": "10005",
   "name": "Johanna Stein",
   "firma": "Hofmann + Stein Architekten PartG mbB",
   "email": "buero@hofmann-stein.example",
   "strasse": "Isartorplatz 8",
   "plz": "80331",
   "ort": "München",
   "telefon": "089 5550 8080"
  },
  {
   "id": "k6",
   "nr": "10006",
   "name": "Wolfgang Brandl",
   "firma": "Hausverwaltung Brandl GmbH",
   "email": "verwaltung@hv-brandl.example",
   "strasse": "Rathausplatz 2",
   "plz": "85521",
   "ort": "Ottobrunn",
   "telefon": "089 5550 6262"
  },
  {
   "id": "k7",
   "nr": "10007",
   "name": "Julia Berger",
   "firma": "",
   "email": "julia.berger@mail.example",
   "strasse": "Rosenheimer Landstraße 77",
   "plz": "85521",
   "ort": "Ottobrunn",
   "telefon": "0176 5550 7007"
  },
  {
   "id": "k8",
   "nr": "10008",
   "name": "Lena Rosenthal",
   "firma": "Café Rosenthal",
   "email": "info@cafe-rosenthal.example",
   "strasse": "Kirchplatz 1",
   "plz": "85540",
   "ort": "Haar",
   "telefon": "089 5550 8181"
  },
  {
   "id": "k9",
   "nr": "10009",
   "name": "Stefan Wimmer",
   "firma": "",
   "email": "stefan.wimmer@web.example",
   "strasse": "Gartenstraße 9",
   "plz": "85630",
   "ort": "Grasbrunn",
   "telefon": "0151 5550 9090"
  },
  {
   "id": "k10",
   "nr": "10010",
   "name": "Dr. Florian Seidl",
   "firma": "Seidl Rechtsanwälte",
   "email": "kanzlei@seidl-recht.example",
   "strasse": "Marktstraße 5",
   "plz": "85540",
   "ort": "Haar",
   "telefon": "089 5550 1010"
  },
  {
   "id": "k11",
   "nr": "10011",
   "name": "Andrea Kraus",
   "firma": "",
   "email": "andrea.kraus@post.example",
   "strasse": "Waldweg 3",
   "plz": "85540",
   "ort": "Haar",
   "telefon": "0160 5550 1111"
  },
  {
   "id": "k12",
   "nr": "10012",
   "name": "Martin Obermüller",
   "firma": "Isarbau GmbH",
   "email": "projekte@isarbau.example",
   "strasse": "Am Isarkanal 40",
   "plz": "81379",
   "ort": "München",
   "telefon": "089 5550 1212"
  },
  {
   "id": "k13",
   "nr": "10013",
   "name": "Monika Hartl",
   "firma": "",
   "email": "monika.hartl@mail.example",
   "strasse": "Kastanienallee 5",
   "plz": "85649",
   "ort": "Brunnthal",
   "telefon": "08104 5550 513"
  },
  {
   "id": "k14",
   "nr": "10014",
   "name": "Markus Aigner",
   "firma": "Physiotherapie Aigner GmbH",
   "email": "empfang@physio-aigner.example",
   "strasse": "Wasserburger Landstraße 110",
   "plz": "81827",
   "ort": "München",
   "telefon": "089 5550 1414"
  },
  {
   "id": "k15",
   "nr": "10015",
   "name": "Christian Riedl",
   "firma": "",
   "email": "c.riedl@post.example",
   "strasse": "Feldkirchner Straße 22",
   "plz": "85622",
   "ort": "Feldkirchen",
   "telefon": "0172 5550 1515"
  }
 ],
 "projekte": [
  {
   "id": "p1",
   "nr": "2026-031",
   "titel": "Einbauschrank Dachgeschoss",
   "kundeId": "k1",
   "status": "Abgeschlossen"
  },
  {
   "id": "p2",
   "nr": "2026-034",
   "titel": "Küche Landhausstil",
   "kundeId": "k2",
   "status": "Fertigung"
  },
  {
   "id": "p3",
   "nr": "2026-038",
   "titel": "Empfangstheke Praxis",
   "kundeId": "k4",
   "status": "Fertigung"
  },
  {
   "id": "p4",
   "nr": "2026-040",
   "titel": "Innentüren Mehrfamilienhaus Waldstraße 18",
   "kundeId": "k6",
   "status": "Montage"
  },
  {
   "id": "p5",
   "nr": "2026-027",
   "titel": "Sideboard Eiche Wohnzimmer",
   "kundeId": "k3",
   "status": "Abgeschlossen"
  },
  {
   "id": "p6",
   "nr": "2026-045",
   "titel": "Thekenverkleidung Café",
   "kundeId": "k8",
   "status": "Angebot"
  },
  {
   "id": "p7",
   "nr": "2026-047",
   "titel": "Garderobe Flur",
   "kundeId": "k7",
   "status": "Angebot"
  },
  {
   "id": "p8",
   "nr": "2026-022",
   "titel": "Büroeinrichtung Kanzlei",
   "kundeId": "k10",
   "status": "Abgeschlossen"
  },
  {
   "id": "p9",
   "nr": "2026-049",
   "titel": "Badmöbel",
   "kundeId": "k11",
   "status": "Anfrage"
  },
  {
   "id": "p10",
   "nr": "2026-036",
   "titel": "Innenausbau Musterhaus Am Anger",
   "kundeId": "k12",
   "status": "Montage"
  },
  {
   "id": "p11",
   "nr": "2026-041",
   "titel": "Fensterbänke und Garderoben Wohnanlage Isarauen",
   "kundeId": "k5",
   "status": "Auftrag"
  }
 ]
}''')


def iban(land, bban):
    """IBAN mit gültiger Prüfziffer aus Länderkennung und BBAN."""
    zahl = "".join(str(int(c, 36)) for c in (bban + land + "00"))
    pz = 98 - int(zahl) % 97
    return f"{land}{pz:02d}{bban}"


def iban_ok(i):
    i = i.replace(" ", "")
    s = i[4:] + i[:4]
    return int("".join(str(int(c, 36)) for c in s)) % 97 == 1


def iban_lesbar(i):
    return " ".join(i[k:k + 4] for k in range(0, len(i), 4))


NEUE_LIEFERANTEN = [
    {"id": "ostermaier", "name": "Holzhandel Ostermaier KG", "email": "rechnung@ostermaier-holz.example",
     "emails": ["ostermaier-holz.example"], "iban": iban("DE", "70054306" + "0031445566"), "kreditor": "70021",
     "aufwandskonto": "3400", "zahlart": "ueberweisung", "rechnungMonatlich": True,
     "sortiment": "Plattenwerkstoffe, Schnittholz, Leisten (Großhandel)"},
    {"id": "fleetcard", "name": "FleetCard Service GmbH", "email": "abrechnung@fleetcard-service.example",
     "emails": ["fleetcard-service.example"], "iban": iban("DE", "50010517" + "5544332211"), "kreditor": "70022",
     "aufwandskonto": "4530", "zahlart": "lastschrift", "rechnungMonatlich": False,
     "sortiment": "Tankkarten, Kraftstoff, Wagenpflege"},
    {"id": "werkplan", "name": "Werkplan Software GmbH", "email": "billing@werkplan-software.example",
     "emails": ["werkplan-software.example"], "iban": iban("DE", "10010010" + "0987654321"), "kreditor": "70023",
     "aufwandskonto": "4964", "zahlart": "ueberweisung", "rechnungMonatlich": False,
     "sortiment": "Software-Abo Werkstattplanung (CAD/CAM)"},
    {"id": "eder", "name": "Grundbesitz Eder GbR", "email": "verwaltung@eder-grundbesitz.example",
     "emails": ["eder-grundbesitz.example"], "iban": iban("DE", "70169464" + "0000246810"), "kreditor": "70024",
     "aufwandskonto": "4210", "zahlart": "ueberweisung", "rechnungMonatlich": False,
     "sortiment": "Vermietung Lagerhalle Industriestraße 16"},
    {"id": "toolhaus", "name": "Toolhaus24 GmbH", "email": "rechnung@toolhaus24.example",
     "emails": ["toolhaus24.example", "shop.toolhaus24.example"], "iban": iban("DE", "20041111" + "0778899001"),
     "kreditor": "70025", "aufwandskonto": "4985", "zahlart": "ueberweisung", "rechnungMonatlich": False,
     "sortiment": "Online-Shop Werkzeug, Elektrowerkzeug, Verbrauchsmaterial"},
]
NEUE_KUNDEN = [
    {"id": "k16", "nr": "10016", "name": "Katharina Vogl", "firma": "", "email": "katharina.vogl@mail.example",
     "strasse": "Ingelsberger Weg 6", "plz": "85604", "ort": "Zorneding", "telefon": "08106 5550 616"},
    {"id": "k17", "nr": "10017", "name": "Thomas Schmid", "firma": "Bäckerei Schmid GmbH",
     "email": "info@baeckerei-schmid.example", "strasse": "Hauptstraße 31", "plz": "85540", "ort": "Haar",
     "telefon": "089 5550 1717"},
    {"id": "k18", "nr": "10018", "name": "Birgit Haas", "firma": "Kinderhaus Sonnenschein e.V.",
     "email": "leitung@kinderhaus-sonnenschein.example", "strasse": "Jagdfeldring 12", "plz": "85540",
     "ort": "Haar", "telefon": "089 5550 1818"},
    {"id": "k19", "nr": "10019", "name": "Robert Fink", "firma": "", "email": "robert.fink@web.example",
     "strasse": "Am Mühlbach 2", "plz": "85630", "ort": "Grasbrunn", "telefon": "0157 5550 1919"},
]
STAMM = {
    "lieferanten": STAMM_GEGENPROBE["lieferanten"] + NEUE_LIEFERANTEN,
    "kunden": STAMM_GEGENPROBE["kunden"] + NEUE_KUNDEN,
    "projekte": STAMM_GEGENPROBE["projekte"],
}
L = {l["id"]: l for l in STAMM["lieferanten"]}
K = {k["id"]: k for k in STAMM["kunden"]}

# ---------------------------------------------------------------------------------------------- Geld/Datum
C2 = D("0.01")


def r2(x):
    return D(x).quantize(C2, ROUND_HALF_UP)


def de(x, tsd=True):
    s = f"{r2(x):,.2f}" if tsd else f"{r2(x):.2f}"
    return s.replace(",", "X").replace(".", ",").replace("X", "." if tsd else "")


def rechne(posten):
    """posten: [(netto, satz)] → (je_satz{satz: [netto, ust]}, netto, ust, brutto). USt je Satz gerundet."""
    js = {}
    for n, s in posten:
        js.setdefault(s, [D(0), D(0)])
        js[s][0] += r2(n)
    for s in js:
        js[s][1] = r2(js[s][0] * D(s) / 100)
    netto = sum(v[0] for v in js.values())
    ust = sum(v[1] for v in js.values())
    return js, r2(netto), r2(ust), r2(netto + ust)


def dt(t):
    return date.fromisoformat(t)


def dd(t, form="%d.%m.%Y"):
    d_ = dt(t)
    monate = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober",
              "November", "Dezember"]
    if form == "lang":
        return f"{d_.day}. {monate[d_.month - 1]} {d_.year}"
    if form == "kurz":
        return d_.strftime("%d.%m.%y")
    return d_.strftime(form)


def plus(t, tage):
    return (dt(t) + timedelta(days=tage)).isoformat()


# ---------------------------------------------------------------------------------------------- PDF
class Blatt:
    """Kleine Zeichenhilfe auf reportlab: Koordinaten in mm von links oben."""

    def __init__(self, titel="Dokument", autor="", seite=A4):
        self.buf = io.BytesIO()
        self.c = canvas.Canvas(self.buf, pagesize=seite, invariant=1, pageCompression=1)
        self.c.setTitle(titel)
        self.c.setAuthor(autor)
        self.c.setCreator(autor or "Druckausgabe")
        self.h = seite[1] / mm

    def t(self, x, y, s, f="Helvetica", z=9, a="l", farbe=black):
        self.c.setFont(f, z)
        self.c.setFillColor(farbe)
        if a == "r":
            self.c.drawRightString(x * mm, (self.h - y) * mm, s)
        elif a == "c":
            self.c.drawCentredString(x * mm, (self.h - y) * mm, s)
        else:
            self.c.drawString(x * mm, (self.h - y) * mm, s)
        self.c.setFillColor(black)

    def zeilen(self, x, y, liste, f="Helvetica", z=9, abstand=None, a="l", farbe=black):
        ab = abstand or z * 0.42
        for i, s in enumerate(liste):
            self.t(x, y + i * ab, s, f, z, a, farbe)
        return y + len(liste) * ab

    def linie(self, x1, y1, x2, y2, w=0.5, farbe=black):
        self.c.setStrokeColor(farbe)
        self.c.setLineWidth(w)
        self.c.line(x1 * mm, (self.h - y1) * mm, x2 * mm, (self.h - y2) * mm)
        self.c.setStrokeColor(black)

    def kasten(self, x, y, b, h, fuell=None, rand=True, w=0.5):
        if fuell is not None:
            self.c.setFillColor(fuell)
        self.c.setLineWidth(w)
        self.c.rect(x * mm, (self.h - y - h) * mm, b * mm, h * mm, stroke=1 if rand else 0,
                    fill=1 if fuell is not None else 0)
        self.c.setFillColor(black)

    def hand(self, x, y, s, winkel=8, z=13):
        self.c.saveState()
        self.c.translate(x * mm, (self.h - y) * mm)
        self.c.rotate(winkel)
        self.c.setFillColor(HexColor("#1f3a93"))
        self.c.setFont("Times-BoldItalic", z)
        self.c.drawString(0, 0, s)
        self.c.restoreState()

    def bild(self, img, x, y, b, h):
        self.c.drawImage(ImageReader(img), x * mm, (self.h - y - h) * mm, b * mm, h * mm)

    def neu(self):
        self.c.showPage()

    def fertig(self):
        self.c.showPage()
        self.c.save()
        return self.buf.getvalue()


def tabelle(bl, x, y, breiten, ausr, kopf, zeilen, f="Helvetica", fk="Helvetica-Bold", z=8.5, zh=4.6,
            gitter=False, kopffarbe=None, trenner=True):
    gesamt = sum(breiten)
    if kopffarbe is not None:
        bl.kasten(x, y - 3.6, gesamt, zh + 0.4, fuell=kopffarbe, rand=False)
    def zeile(werte, yy, font):
        xx = x
        for w, a, v in zip(breiten, ausr, werte):
            if a == "r":
                bl.t(xx + w - 1.2, yy, v, font, z, "r")
            elif a == "c":
                bl.t(xx + w / 2, yy, v, font, z, "c")
            else:
                bl.t(xx + 1.2, yy, v, font, z)
            xx += w
    if kopf:
        zeile(kopf, y, fk)
        if trenner:
            bl.linie(x, y + 1.4, x + gesamt, y + 1.4, 0.6)
        y += zh + 0.6
    for r in zeilen:
        if isinstance(r, str):
            bl.t(x + 1.2, y, r, f, z - 0.5)
        else:
            zeile(r, y, f)
        if gitter:
            bl.linie(x, y + 1.4, x + gesamt, y + 1.4, 0.2)
        y += zh
    if trenner and not gitter:
        bl.linie(x, y - zh + 1.6, x + gesamt, y - zh + 1.6, 0.4)
    return y


def summenblock(bl, xr, y, paare, f="Helvetica", fb="Helvetica-Bold", z=9, breite=70, zh=4.8, doppellinie=True):
    for i, (lab, wert) in enumerate(paare):
        letzte = i == len(paare) - 1
        if letzte:
            bl.linie(xr - breite, y - 3.6, xr, y - 3.6, 0.6)
        font = fb if letzte else f
        bl.t(xr - breite, y, lab, font, z)
        bl.t(xr, y, wert, font, z, "r")
        y += zh
    if doppellinie:
        bl.linie(xr - 30, y - 3.4, xr, y - 3.4, 0.4)
        bl.linie(xr - 30, y - 2.9, xr, y - 2.9, 0.4)
    return y


def fusszeile(bl, spalten, y=280, z=6.5, f="Helvetica", farbe=HexColor("#444444")):
    bl.linie(18, y - 4, 192, y - 4, 0.3, farbe)
    breite = 174 / len(spalten)
    for i, sp in enumerate(spalten):
        bl.zeilen(18 + i * breite, y, sp, f, z, 2.9, farbe=farbe)


def anschrift(bl, x, y, ruecksende, zeilen, f="Helvetica", z=10):
    bl.t(x, y, ruecksende, f, 6.5)
    bl.linie(x, y + 1, x + 85, y + 1, 0.3)
    return bl.zeilen(x, y + 6, zeilen, f, z, 4.6)


# ---------------------------------------------------------------------------------------------- Bilder
def schrift(groesse, fett=False):
    kandidaten = ["/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf" % ("-Bold" if fett else ""),
                  "/usr/share/fonts/dejavu/DejaVuSans%s.ttf" % ("-Bold" if fett else "")]
    for k in kandidaten:
        if Path(k).exists():
            return ImageFont.truetype(k, groesse)
    return ImageFont.load_default()


def papierbild(zeilen, seed, groesse=(900, 1250), winkel=1.4, rand=(32, 32), z=22, grau=238, rauschen=10,
               hand=None):
    """Erzeugt ein Bild wie ein Foto/Scan eines Papierbelegs (Pillow, deterministisch)."""
    rnd = random.Random(seed)
    w, h = groesse
    img = Image.new("L", (w, h), grau)
    dr = ImageDraw.Draw(img)
    y = rand[1]
    for zl in zeilen:
        if isinstance(zl, tuple):
            text, gr, fett = zl
        else:
            text, gr, fett = zl, z, False
        dr.text((rand[0], y), text, fill=rnd.randint(25, 60), font=schrift(gr, fett))
        y += int(gr * 1.45)
    if hand:
        for (hx, hy, text) in hand:
            dr.text((hx, hy), text, fill=70, font=schrift(z + 6, True))
    px = img.load()
    for _ in range(w * h // 40):
        x_, y_ = rnd.randrange(w), rnd.randrange(h)
        px[x_, y_] = max(0, min(255, px[x_, y_] + rnd.randint(-rauschen, rauschen)))
    img = img.rotate(winkel, resample=Image.BICUBIC, fillcolor=180, expand=False)
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    return img


def jpeg(img, q=62):
    b = io.BytesIO()
    img.convert("RGB").save(b, "JPEG", quality=q, optimize=True)
    return b.getvalue()


def foto_moebel(seed):
    """Kleines 'Handyfoto' eines Möbelteils (für Reklamation)."""
    rnd = random.Random(seed)
    img = Image.new("RGB", (640, 480), (196, 170, 132))
    dr = ImageDraw.Draw(img)
    for i in range(0, 640, 6):
        c = 160 + rnd.randint(-18, 18)
        dr.line([(i, 0), (i + rnd.randint(-20, 20), 480)], fill=(c, int(c * 0.82), int(c * 0.6)), width=3)
    dr.rectangle([300, 0, 316, 480], fill=(60, 50, 40))
    dr.rectangle([318, 40, 640, 480], fill=(205, 182, 146))
    dr.line([(318, 40), (330, 480)], fill=(40, 30, 25), width=2)
    dr.ellipse([440, 220, 470, 250], outline=(120, 120, 120), width=4)
    img = img.filter(ImageFilter.GaussianBlur(1.2))
    return jpeg(img, 55)


# ---------------------------------------------------------------------------------------------- E-Rechnung
def xml_esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def cii(d):
    """XRechnung/ZUGFeRD CII (EN 16931). d: nummer, datum, liefer, periode(von,bis)|None, faellig, typ,
    verk{name,strasse,plz,ort,ustid,mail}, kaeufer{...}, kaeuferref, zeilen[(bez,menge,einheit,preis,satz)],
    iban, profil, summe_override (netto, ust, brutto) optional."""
    js, netto, ust, brutto = rechne([(r2(D(m) * D(p)), s) for (_, m, _, p, s) in d["zeilen"]])
    if d.get("summe_override"):
        netto, ust, brutto = d["summe_override"]
        js = {d["zeilen"][0][4]: [netto, ust]}
    f = lambda t: t.replace("-", "")
    zeilen = []
    for i, (bez, menge, einheit, preis, satz) in enumerate(d["zeilen"], 1):
        betrag = r2(D(menge) * D(preis))
        zeilen.append(f"""    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>{i}</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct><ram:Name>{xml_esc(bez)}</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>{D(preis):.2f}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="{einheit}">{D(menge):.3f}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>{satz}</ram:RateApplicablePercent></ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>{betrag:.2f}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>""")
    steuern = "\n".join(f"""      <ram:ApplicableTradeTax><ram:CalculatedAmount>{v[1]:.2f}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>{v[0]:.2f}</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>{s}</ram:RateApplicablePercent></ram:ApplicableTradeTax>"""
                        for s, v in js.items())
    partei = lambda p, rolle: f"""      <ram:{rolle}>
        <ram:Name>{xml_esc(p['name'])}</ram:Name>
        <ram:PostalTradeAddress><ram:PostcodeCode>{p['plz']}</ram:PostcodeCode><ram:LineOne>{xml_esc(p['strasse'])}</ram:LineOne><ram:CityName>{xml_esc(p['ort'])}</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>
        <ram:URIUniversalCommunication><ram:URIID schemeID="EM">{p['mail']}</ram:URIID></ram:URIUniversalCommunication>""" + (
        f"""
        <ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">{p['ustid']}</ram:ID></ram:SpecifiedTaxRegistration>""" if p.get("ustid") else "") + f"""
      </ram:{rolle}>"""
    periode = ""
    if d.get("periode"):
        periode = f"""
      <ram:BillingSpecifiedPeriod><ram:StartDateTime><udt:DateTimeString format="102">{f(d['periode'][0])}</udt:DateTimeString></ram:StartDateTime><ram:EndDateTime><udt:DateTimeString format="102">{f(d['periode'][1])}</udt:DateTimeString></ram:EndDateTime></ram:BillingSpecifiedPeriod>"""
    liefer = ""
    if d.get("liefer"):
        liefer = f"""<ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">{f(d['liefer'])}</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>"""
    profil = d.get("profil", "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0")
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>
    <ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>{profil}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>{d['nummer']}</ram:ID>
    <ram:TypeCode>{d.get('typ', '380')}</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">{f(d['datum'])}</udt:DateTimeString></ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
{chr(10).join(zeilen)}
    <ram:ApplicableHeaderTradeAgreement>
      <ram:BuyerReference>{d.get('kaeuferref', '-')}</ram:BuyerReference>
{partei(d['verk'], 'SellerTradeParty')}
{partei(d['kaeufer'], 'BuyerTradeParty')}
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>{liefer}</ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>{d['iban']}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount></ram:SpecifiedTradeSettlementPaymentMeans>
{steuern}{periode}
      <ram:SpecifiedTradePaymentTerms><ram:Description>{xml_esc(d.get('bedingung', 'Zahlbar ohne Abzug'))}</ram:Description><ram:DueDateDateTime><udt:DateTimeString format="102">{f(d['faellig'])}</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>{netto:.2f}</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>{netto:.2f}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="EUR">{ust:.2f}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>{brutto:.2f}</ram:GrandTotalAmount>
        <ram:DuePayableAmount>{brutto:.2f}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
"""
    return xml.encode("utf-8"), netto, ust, brutto


def ubl(d):
    js, netto, ust, brutto = rechne([(r2(D(m) * D(p)), s) for (_, m, _, p, s) in d["zeilen"]])
    zeilen = []
    for i, (bez, menge, einheit, preis, satz) in enumerate(d["zeilen"], 1):
        betrag = r2(D(menge) * D(preis))
        zeilen.append(f"""  <cac:InvoiceLine>
    <cbc:ID>{i}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="{einheit}">{D(menge):.2f}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">{betrag:.2f}</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>{xml_esc(bez)}</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>{satz}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">{D(preis):.2f}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>""")
    sub = "\n".join(f"""    <cac:TaxSubtotal><cbc:TaxableAmount currencyID="EUR">{v[0]:.2f}</cbc:TaxableAmount><cbc:TaxAmount currencyID="EUR">{v[1]:.2f}</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>{s}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>"""
                    for s, v in js.items())
    partei = lambda p: f"""    <cac:Party>
      <cbc:EndpointID schemeID="EM">{p['mail']}</cbc:EndpointID>
      <cac:PostalAddress><cbc:StreetName>{xml_esc(p['strasse'])}</cbc:StreetName><cbc:CityName>{xml_esc(p['ort'])}</cbc:CityName><cbc:PostalZone>{p['plz']}</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>""" + (
        f"""
      <cac:PartyTaxScheme><cbc:CompanyID>{p['ustid']}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>""" if p.get("ustid") else "") + f"""
      <cac:PartyLegalEntity><cbc:RegistrationName>{xml_esc(p['name'])}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>"""
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<ubl:Invoice xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>{d['nummer']}</cbc:ID>
  <cbc:IssueDate>{d['datum']}</cbc:IssueDate>
  <cbc:DueDate>{d['faellig']}</cbc:DueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:Note>{xml_esc(d.get('notiz', ''))}</cbc:Note>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>{d.get('kaeuferref', '-')}</cbc:BuyerReference>
  <cac:InvoicePeriod><cbc:StartDate>{d['periode'][0]}</cbc:StartDate><cbc:EndDate>{d['periode'][1]}</cbc:EndDate></cac:InvoicePeriod>
  <cac:AccountingSupplierParty>
{partei(d['verk'])}
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
{partei(d['kaeufer'])}
  </cac:AccountingCustomerParty>
  <cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>{d['iban']}</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>
  <cac:PaymentTerms><cbc:Note>{xml_esc(d.get('bedingung', ''))}</cbc:Note></cac:PaymentTerms>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">{ust:.2f}</cbc:TaxAmount>
{sub}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">{netto:.2f}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">{netto:.2f}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">{brutto:.2f}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">{brutto:.2f}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
{chr(10).join(zeilen)}
</ubl:Invoice>
"""
    return xml.encode("utf-8"), netto, ust, brutto


def pdf_mit_anhang(pdf, name, daten):
    w = PdfWriter(clone_from=PdfReader(io.BytesIO(pdf)))
    w.add_attachment(name, daten)
    w.add_metadata({"/Producer": "Druckausgabe", "/Subject": "ZUGFeRD 2.3 / Factur-X EN16931"})
    b = io.BytesIO()
    w.write(b)
    return b.getvalue()


def zip_datei(eintraege):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for name, daten, zeit in eintraege:
            zi = zipfile.ZipInfo(name, date_time=zeit)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = 0o644 << 16
            z.writestr(zi, daten)
    return b.getvalue()


# ---------------------------------------------------------------------------------------------- Mails
MAILS = []      # (datei, EmailMessage)
ERWARTET = []   # Einträge für erwartet.json
PRUEF = []      # (datei, anhangname, art, [pflichttexte])


def mail(datei, von, betreff, datum, text, an=INFO, html=None, anhaenge=(), kopf=None, antwort_an=None,
         bezug=None, cc=None):
    m = EmailMessage(policy=policy.SMTP)
    m["From"] = von
    m["To"] = an
    if cc:
        m["Cc"] = cc
    m["Subject"] = betreff
    m["Date"] = format_datetime(datum)
    dom = re.search(r"@([\w.\-]+)", von).group(1)
    m["Message-ID"] = f"<{datei[:3]}.{datum.strftime('%Y%m%d%H%M%S')}.abn@{dom}>"
    if antwort_an:
        m["Reply-To"] = antwort_an
    if bezug:
        m["In-Reply-To"] = bezug
        m["References"] = bezug
    m["MIME-Version"] = "1.0"
    for k, v in (kopf or {}).items():
        m[k] = v
    m.set_content(text, cte="quoted-printable")
    if html:
        m.add_alternative(html, subtype="html", cte="quoted-printable")
    for name, daten, typ in anhaenge:
        haupt, unter = typ.split("/")
        m.add_attachment(daten, maintype=haupt, subtype=unter, filename=name)
    nr = 0
    for teil in m.walk():
        if teil.is_multipart():
            nr += 1
            teil.set_boundary(f"----=_Teil_{datei[:3]}_{nr:02d}")
    MAILS.append((datei, m))
    return m


def z_nov(tag, std, minute=0):
    return datetime(2026, 11, tag, std, minute, tzinfo=timezone(timedelta(hours=1)))


def z_dez(tag, std, minute=0):
    return datetime(2026, 12, tag, std, minute, tzinfo=timezone(timedelta(hours=1)))


def beleg(art, nummer, datum, brutto, netto, periode, lid, faellig, zahlung):
    return {"art": art, "nummer": nummer, "datum": datum, "brutto": float(r2(brutto)), "netto": float(r2(netto)),
            "periode": periode, "lieferantId": lid, "faelligAm": faellig, "zahlung": zahlung}


def erwartet(datei, klasse, automatisch, anhaenge, belege=(), lieferantId="", kundeId="", antwortNoetig=False,
             ohneKi=True, notiz="", klasseErlaubt=None, pruefGrundEnthaelt=None):
    e = {"datei": datei, "klasse": klasse}
    if klasseErlaubt:
        e["klasseErlaubt"] = klasseErlaubt
    e.update({"automatisch": automatisch, "anhaenge": anhaenge, "belege": list(belege), "lieferantId": lieferantId,
              "kundeId": kundeId, "antwortNoetig": antwortNoetig})
    if pruefGrundEnthaelt:
        e["pruefGrundEnthaelt"] = pruefGrundEnthaelt
    e["ohneKi"] = ohneKi
    e["notiz"] = notiz
    ERWARTET.append(e)


def pruefe_text(datei, anhang, *texte):
    PRUEF.append((datei, anhang, list(texte)))


# =========================================================================================================
# 1. EINGANGSRECHNUNGEN (Text-PDF) 001–028
# =========================================================================================================


def r001():
    """Ostermaier – SAP-artiger Großhandelsausdruck, Einzelrechnung mit Lieferdatum, Skonto/Netto-Ziel."""
    datei = "001-ostermaier-rechnung-sap-direktlieferung.eml"
    lf = L["ostermaier"]
    pos = [
        ("000010", "1004711", "Spanplatte roh P2 19mm 2800x2070", D("8"), "ST", D("31.40")),
        ("000020", "2208150", "MDF-Platte roh 19mm 2800x2070", D("6"), "ST", D("44.90")),
        ("000030", "3511020", "Multiplex Birke BB/BB 18mm 2500x1250", D("4"), "ST", D("96.75")),
        ("000040", "7700190", "ABS-Kante weiß 23x1mm Rolle 100 lfm", D("2"), "RO", D("38.20")),
    ]
    werte = [r2(m * p) for *_, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat, ldat = "90412837", "2026-11-23", "2026-11-20"
    bl = Blatt("Rechnung 90412837", "SAP")
    bl.t(18, 18, "OSTERMAIER", "Helvetica-Bold", 20, farbe=HexColor("#7a4a1d"))
    bl.t(18, 23, "Holzhandel · Plattenwerkstoffe · Bauelemente", "Helvetica", 7.5)
    anschrift(bl, 18, 45, "Holzhandel Ostermaier KG · Sägewerkstraße 3 · 83607 Holzkirchen", WIR)
    info = [("Rechnung", ""), ("Belegnummer", nr), ("Belegdatum", dd(rdat)), ("Kunden-Nr.", "0000231877"),
            ("Ihre Bestellung", "tel. Hr. Muster"), ("Lieferschein", "80331245"), ("Lieferdatum", dd(ldat)),
            ("Ansprechpartner", "Fr. Kammerloher"), ("Telefon", "08024 5550-41"), ("Seite", "1 von 1")]
    y = 40
    for lab, val in info:
        bl.t(122, y, lab, "Helvetica-Bold" if not val else "Helvetica", 8)
        bl.t(158, y, val, "Courier", 8.5)
        y += 4
    bl.t(18, 92, "RECHNUNG", "Helvetica-Bold", 12)
    bl.t(18, 98, "Lieferung frei Baustelle (Streckengeschäft) – Lieferadresse: Isarbau GmbH, Musterhaus Am Anger, 85540 Haar", "Helvetica", 8)
    rows = [[p, mat, bez, f"{m:.3f}".replace(".", ","), me, de(pr), de(w)] for (p, mat, bez, m, me, pr), w in
            zip(pos, werte)]
    y = tabelle(bl, 18, 108, [14, 18, 66, 18, 10, 22, 26], "lllrlrr",
                ["Pos.", "Material", "Bezeichnung", "Menge", "ME", "Preis/ME", "Nettowert"], rows, z=8)
    y = summenblock(bl, 192, y + 6, [("Summe Positionen", de(netto)), ("Nettowert", de(netto)),
                                     ("MwSt. 19,000 %", de(ust)), ("Endbetrag EUR", de(brutto))], z=8.5)
    bl.zeilen(18, y + 6, ["Zahlungsbedingungen: innerhalb 14 Tagen 2 % Skonto, innerhalb 30 Tagen ohne Abzug.",
                          "Es gelten unsere AGB (www.ostermaier-holz.example/agb). Die Ware bleibt bis zur vollständigen Bezahlung unser Eigentum.",
                          "Leistungsdatum entspricht Lieferdatum."], "Helvetica", 7.5, 3.6)
    fusszeile(bl, [["Holzhandel Ostermaier KG", "Sägewerkstraße 3, 83607 Holzkirchen", "Sitz Holzkirchen, AG München HRA 98123"],
                   ["pers. haft. Ges.: Ostermaier Verwaltungs-GmbH", "GF: Georg Ostermaier", "USt-IdNr. DE298877661"],
                   ["Sparkasse Bad Tölz-Wolfratshausen", f"IBAN {iban_lesbar(lf['iban'])}", "BIC BYLADEM1WOR"]])
    pdf = bl.fertig()
    an = "RE_90412837.pdf"
    mail(datei, "Holzhandel Ostermaier KG <rechnung@ostermaier-holz.example>", "Rechnung 90412837",
         z_nov(23, 18, 4),
         "Sehr geehrte Damen und Herren,\n\nim Anhang erhalten Sie Ihre Rechnung als PDF-Dokument.\n\n"
         "Bitte antworten Sie nicht auf diese automatisch erzeugte E-Mail. Bei Rückfragen erreichen Sie unsere\n"
         "Debitorenbuchhaltung unter debitoren@ostermaier-holz.example.\n\nMit freundlichen Grüßen\n"
         "Holzhandel Ostermaier KG\n\n--\nHolzhandel Ostermaier KG · Sägewerkstraße 3 · 83607 Holzkirchen\n"
         "AG München HRA 98123 · USt-IdNr. DE298877661\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "ostermaier", plus(rdat, 30), "offen")],
             lieferantId="ostermaier",
             notiz="SAP-artiger Ausdruck (Belegnummer/Belegdatum, Endbetrag EUR). Lieferdatum 20.11. → Ablage 2026-11. "
                   "Skonto 14 Tage, netto 30 Tage ab 23.11. → fällig 23.12. Lieferant ist rechnungMonatlich, hier aber Einzelrechnung "
                   "mit Lieferdatum: kein Prüfgrund. Lieferadresse eines Kunden im Text ist kein Kundenbezug der Mail.")


def r002():
    """Ostermaier – Sammelrechnung mit Lieferscheinpositionen (November), eingeht 01.12."""
    datei = "002-ostermaier-sammelrechnung-lieferscheine-november.eml"
    lf = L["ostermaier"]
    ls = [
        ("80329811", "2026-11-04", [("Leimholzplatte Buche A/B 26mm 2000x620", D("3"), "ST", D("71.30")),
                                    ("Kantholz Fichte KVH 60x80 5m", D("6"), "ST", D("14.85"))]),
        ("80330544", "2026-11-12", [("Eiche Furnierplatte MDF 19mm A/B", D("5"), "ST", D("148.00"))]),
        ("80331980", "2026-11-26", [("Spanplatte melaminbesch. W980 19mm", D("10"), "ST", D("39.60")),
                                    ("Rückwandplatte HDF weiß 3mm", D("8"), "ST", D("12.40")),
                                    ("Fracht Anlieferung Kleinmenge", D("1"), "PAU", D("35.00"))]),
    ]
    rows, posten = [], []
    for lsnr, ldat, zeilen in ls:
        rows.append(f"Lieferschein {lsnr} vom {dd(ldat)}")
        for bez, m, me, p in zeilen:
            w = r2(m * p)
            posten.append((w, 19))
            rows.append(["", bez, f"{m:.3f}".replace(".", ","), me, de(p), de(w)])
    js, netto, ust, brutto = rechne(posten)
    nr, rdat = "90414402", "2026-11-30"
    bl = Blatt("Sammelrechnung 90414402", "SAP")
    bl.t(18, 18, "OSTERMAIER", "Helvetica-Bold", 20, farbe=HexColor("#7a4a1d"))
    bl.t(18, 23, "Holzhandel · Plattenwerkstoffe · Bauelemente", "Helvetica", 7.5)
    anschrift(bl, 18, 45, "Holzhandel Ostermaier KG · Sägewerkstraße 3 · 83607 Holzkirchen", WIR)
    y = 40
    for lab, val in [("Sammelrechnung", ""), ("Belegnummer", nr), ("Belegdatum", dd(rdat)),
                     ("Kunden-Nr.", "0000231877"), ("Abrechnung", "Lieferscheine lt. Aufstellung"),
                     ("Seite", "1 von 1")]:
        bl.t(122, y, lab, "Helvetica-Bold" if not val else "Helvetica", 8)
        bl.t(158, y, val, "Courier", 8.5)
        y += 4
    bl.t(18, 90, "SAMMELRECHNUNG", "Helvetica-Bold", 12)
    bl.t(18, 96, "Wir berechnen Ihnen die folgenden Lieferungen:", "Helvetica", 8.5)
    y = tabelle(bl, 18, 106, [12, 80, 18, 12, 24, 28], "llrlrr",
                ["", "Bezeichnung", "Menge", "ME", "Preis/ME", "Nettowert"], rows, z=8)
    y = summenblock(bl, 192, y + 6, [("Nettowert", de(netto)), ("MwSt. 19,000 %", de(ust)),
                                     ("Endbetrag EUR", de(brutto))], z=8.5)
    bl.zeilen(18, y + 6, ["Zahlungsbedingungen: innerhalb 14 Tagen 2 % Skonto, innerhalb 30 Tagen ohne Abzug.",
                          "Leistungsdatum: siehe jeweiliges Lieferscheindatum."], "Helvetica", 7.5, 3.6)
    fusszeile(bl, [["Holzhandel Ostermaier KG", "Sägewerkstraße 3, 83607 Holzkirchen", "Sitz Holzkirchen, AG München HRA 98123"],
                   ["pers. haft. Ges.: Ostermaier Verwaltungs-GmbH", "GF: Georg Ostermaier", "USt-IdNr. DE298877661"],
                   ["Sparkasse Bad Tölz-Wolfratshausen", f"IBAN {iban_lesbar(lf['iban'])}", "BIC BYLADEM1WOR"]])
    pdf = bl.fertig()
    an = "RE_90414402.pdf"
    mail(datei, "Holzhandel Ostermaier KG <rechnung@ostermaier-holz.example>", "Rechnung 90414402",
         z_dez(1, 5, 31),
         "Sehr geehrte Damen und Herren,\n\nim Anhang erhalten Sie Ihre Rechnung als PDF-Dokument.\n\n"
         "Bitte antworten Sie nicht auf diese automatisch erzeugte E-Mail. Bei Rückfragen erreichen Sie unsere\n"
         "Debitorenbuchhaltung unter debitoren@ostermaier-holz.example.\n\nMit freundlichen Grüßen\n"
         "Holzhandel Ostermaier KG\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "ostermaier", plus(rdat, 30), "offen")],
             lieferantId="ostermaier",
             notiz="Sammelrechnung vom 30.11. (Mail 01.12.) ohne ausdrücklichen Zeitraum; Lieferscheine 04.11.–26.11. → "
                   "Ablage 2026-11 (periodeQuelle lieferscheine). Netto 30 Tage → 30.12.")


def r003():
    """Klöpfer – mittelständische Rechnung, klassisch; wird später durch 024 ersetzt."""
    datei = "003-kloepfer-rechnung-platten-kanten.eml"
    lf = L["kloepfer"]
    pos = [("Dekorspanplatte U702 Kaschmirgrau 19 mm, 2800 x 2070", D("12"), "Stk", D("54.80")),
           ("ABS-Kante U702 23 x 2 mm", D("150"), "lfm", D("0.86")),
           ("Zuschnitt lt. Liste", D("1.5"), "Std", D("58.00"))]
    werte = [r2(m * p) for _, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "R-26-04471", "2026-11-25"
    bl = Blatt(f"Rechnung {nr}", "Klöpfer Holz")
    bl.kasten(0, 0, 210, 30, fuell=HexColor("#2e4a2e"), rand=False)
    bl.t(18, 16, "Klöpfer Holz", "Helvetica-Bold", 18, farbe=white)
    bl.t(18, 22, "Holzhandel seit 1952 · Platten · Massivholz · Kanten", "Helvetica", 8, farbe=white)
    anschrift(bl, 18, 48, "Klöpfer Holz GmbH & Co. KG · Am Holzplatz 9 · 85609 Aschheim", WIR)
    for i, (lab, val) in enumerate([("Rechnungs-Nr.:", nr), ("Datum:", dd(rdat)), ("Kunden-Nr.:", "K-10872"),
                                    ("Leistungsdatum:", "24.11.2026"), ("Bearbeiter:", "S. Wanninger")]):
        bl.t(130, 48 + i * 4.6, lab, "Helvetica", 9)
        bl.t(192, 48 + i * 4.6, val, "Helvetica", 9, "r")
    bl.t(18, 92, f"Rechnung {nr}", "Helvetica-Bold", 13)
    bl.t(18, 99, "Sehr geehrte Damen und Herren, für unsere Lieferung und Leistung berechnen wir:", "Helvetica", 9)
    rows = [[str(i + 1), b, f"{m:g}".replace(".", ","), e, de(p) + " €", de(w) + " €"]
            for i, ((b, m, e, p), w) in enumerate(zip(pos, werte))]
    y = tabelle(bl, 18, 110, [10, 86, 16, 12, 24, 26], "llrlrr",
                ["Pos", "Artikel", "Menge", "Einh.", "Einzelpreis", "Gesamt"], rows, kopffarbe=HexColor("#e5ece5"))
    y = summenblock(bl, 192, y + 6, [("Zwischensumme netto", de(netto) + " €"), ("zzgl. 19 % USt.", de(ust) + " €"),
                                     ("Rechnungsbetrag", de(brutto) + " €")])
    bl.zeilen(18, y + 8, [f"Zahlbar bis {dd(plus(rdat, 14))} ohne Abzug.",
                          "Bitte geben Sie bei Zahlung die Rechnungsnummer an."], "Helvetica", 9, 4.4)
    fusszeile(bl, [["Klöpfer Holz GmbH & Co. KG", "Am Holzplatz 9, 85609 Aschheim", "AG München HRA 77102"],
                   ["Komplementärin: Klöpfer Verwaltungs GmbH", "GF Andreas Klöpfer", "USt-IdNr. DE811223344"],
                   ["Bankverbindung", f"IBAN {iban_lesbar(lf['iban'])}", "BIC DEUTDEMMXXX"]])
    pdf = bl.fertig()
    an = f"Rechnung_{nr}.pdf"
    mail(datei, "Klöpfer Holz – Buchhaltung <rechnung@kloepfer-holz.example>", f"Ihre Rechnung {nr}",
         z_nov(25, 14, 12),
         "Guten Tag,\n\nanbei erhalten Sie unsere Rechnung zu Ihrem Auftrag vom 20.11.2026 (Dekor Kaschmirgrau).\n\n"
         "Freundliche Grüße\nSilvia Wanninger\nBuchhaltung\n\nKlöpfer Holz GmbH & Co. KG\nAm Holzplatz 9 · 85609 Aschheim\n"
         "Tel. 089 5550 4400\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "kloepfer", plus(rdat, 14), "offen")],
             lieferantId="kloepfer",
             notiz="Normale Rechnung, Leistungsdatum 24.11. → 2026-11, „Zahlbar bis 09.12.2026“. Wird durch 024 (korrigierte "
                   "Rechnung mit neuer Nummer) ersetzt; für sich allein eindeutig und daher automatisch.")
    return {"nr": nr, "brutto": brutto, "datum": rdat}


def r004():
    """Kessler – Gutschrift Retoure, Rücknahmedatum Dezember."""
    datei = "004-kessler-gutschrift-retoure.eml"
    lf = L["kessler"]
    pos = [("Vollauszug 500 mm 40 kg Push-to-open", D("-6"), "Paar", D("18.45")),
           ("Rücknahmegebühr 10 %", D("1"), "", D("11.07"))]
    werte = [r2(m * p) for _, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "GS-2026-00871", "2026-12-02"
    bl = Blatt(f"Gutschrift {nr}", "Kessler ERP")
    bl.t(18, 18, "BESCHLAG-UNION KESSLER", "Helvetica-Bold", 15)
    bl.t(18, 23, "Großhandel für Möbel- und Baubeschläge", "Helvetica-Oblique", 8)
    anschrift(bl, 18, 45, "Beschlag-Union Kessler GmbH · Gewerbepark Nord 22 · 85748 Garching", WIR)
    for i, (lab, val) in enumerate([("Beleg", "Gutschrift"), ("Beleg-Nr.", nr), ("Datum", dd(rdat)),
                                    ("Kd.-Nr.", "44190"), ("Rücknahme", "Retourenschein RS-1123"),
                                    ("Rücknahmedatum", dd("2026-12-01")), ("zu Rechnung", "RE2611-03950")]):
        bl.t(125, 42 + i * 4.3, lab, "Helvetica", 8.5)
        bl.t(192, 42 + i * 4.3, val, "Helvetica", 8.5, "r")
    bl.t(18, 92, "GUTSCHRIFT", "Helvetica-Bold", 13)
    bl.t(18, 98, "Für die Rücksendung der nachstehenden Artikel schreiben wir Ihnen gut:", "Helvetica", 9)
    rows = [[b, f"{m:g}".replace(".", ","), e, de(p), de(w)] for (b, m, e, p), w in zip(pos, werte)]
    y = tabelle(bl, 18, 108, [90, 18, 14, 24, 28], "lrlrr", ["Artikel", "Menge", "ME", "Preis", "Betrag EUR"], rows)
    y = summenblock(bl, 192, y + 6, [("Warenwert netto", de(netto)), ("Umsatzsteuer 19 %", de(ust)),
                                     ("Gutschriftsbetrag EUR", de(brutto))])
    bl.zeilen(18, y + 8, ["Der Betrag wird mit Ihren offenen Posten verrechnet. Eine Auszahlung erfolgt nicht.",
                          "Bei Rückfragen: Innendienst Tel. 089 5550 7731."], "Helvetica", 8.5, 4.2)
    fusszeile(bl, [["Beschlag-Union Kessler GmbH", "Gewerbepark Nord 22, 85748 Garching", "HRB 201447 AG München"],
                   ["Geschäftsführer: Dr. Uwe Kessler", "USt-IdNr. DE276554433", ""],
                   ["HypoVereinsbank", f"IBAN {iban_lesbar(lf['iban'])}", "BIC HYVEDEMMXXX"]])
    pdf = bl.fertig()
    an = f"{nr}.pdf"
    mail(datei, "Kessler Belegversand <rechnung@kessler-beschlag.example>", f"Beleg {nr} – Beschlag-Union Kessler",
         z_dez(2, 9, 47),
         "Sehr geehrte Kundin, sehr geehrter Kunde,\n\nanbei übersenden wir Ihnen folgenden Beleg:\n\n"
         f"   Belegart: Gutschrift\n   Belegnummer: {nr}\n\nDiese Nachricht wurde automatisch erstellt.\n\n"
         "Beschlag-Union Kessler GmbH\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Gutschrift", nr, rdat, brutto, netto, "2026-12", "kessler", "", "keine")],
             lieferantId="kessler",
             notiz="Gutschrift mit negativen Beträgen (Gutschrift < 0 laut Konzept). Rücknahmedatum 01.12. → Ablage 2026-12. "
                   "Verrechnung mit offenen Posten → zahlung keine, kein Fälligkeitsdatum.")


def r005():
    """Roggemann – Gutschrift Preisminderung wegen Transportschaden (positiv ausgewiesen, Text 'Gutschrift')."""
    datei = "005-roggemann-gutschrift-preisminderung.eml"
    lf = L["roggemann"]
    netto0 = D("-142.00")
    js, netto, ust, brutto = rechne([(netto0, 19)])
    nr, rdat = "6200117", "2026-11-27"
    bl = Blatt(f"Gutschrift {nr}", "Roggemann")
    bl.t(192, 18, "Roggemann", "Times-Bold", 22, "r")
    bl.t(192, 24, "Türen · Platten · Massivholz", "Times-Italic", 9, "r")
    anschrift(bl, 18, 45, "Roggemann Holzhandel GmbH · Hafenstraße 40 · 28217 Bremen", WIR, "Times-Roman", 10.5)
    bl.t(18, 85, f"Gutschrift Nr. {nr}", "Times-Bold", 14)
    bl.t(192, 85, f"Bremen, den {dd(rdat, 'lang')}", "Times-Roman", 10.5, "r")
    bl.zeilen(18, 95, ["Sehr geehrter Herr Muster,",
                       "",
                       "wie am Telefon besprochen erhalten Sie für die beim Transport beschädigte Zarge",
                       "(Lieferung vom 12.11.2026, unsere Rechnung 6100456 vom 13.11.2026) eine Preisminderung.",
                       "Die Zarge kann von Ihnen weiterverwendet werden."], "Times-Roman", 10.5, 5)
    rows = [["1", "Preisminderung Transportschaden Zarge Weißlack 860 x 2110, Pos. 3 der Rechnung 6100456",
             "-142,00 EUR"]]
    y = tabelle(bl, 18, 130, [10, 130, 34], "llr", ["Pos.", "Text", "Betrag"], rows, "Times-Roman", "Times-Bold", 10,
                5.4, gitter=True)
    y = summenblock(bl, 192, y + 6, [("Nettobetrag", "-142,00 EUR"), ("Umsatzsteuer 19 %", de(ust) + " EUR"),
                                     ("Gutschrift gesamt", de(brutto) + " EUR")], "Times-Roman", "Times-Bold", 10.5)
    bl.zeilen(18, y + 8, ["Den Betrag ziehen wir von Ihrer nächsten Zahlung ab bzw. verrechnen ihn mit der Rechnung 6100456.",
                          "", "Mit freundlichen Grüßen", "Roggemann Holzhandel GmbH", "i. A. Jens Tiedemann"],
              "Times-Roman", 10.5, 5)
    fusszeile(bl, [["Roggemann Holzhandel GmbH", "Hafenstraße 40 · 28217 Bremen", "HRB 31188 HB"],
                   ["GF: Carsten Roggemann", "USt-IdNr.: DE114433221", ""],
                   ["Bremer Bank", f"IBAN {iban_lesbar(lf['iban'])}", ""]], f="Times-Roman")
    pdf = bl.fertig()
    an = f"GS_{nr}.pdf"
    mail(datei, "Jens Tiedemann <j.tiedemann@roggemann.example>", "Gutschrift Transportschaden Zarge",
         z_nov(27, 11, 5),
         "Hallo Herr Muster,\n\nwie heute Vormittag besprochen anbei die Gutschrift für die angeschlagene Zarge.\n"
         "Nochmals Entschuldigung für den Ärger.\n\nViele Grüße aus Bremen\nJens Tiedemann\nVertrieb Süd\n\n"
         "Roggemann Holzhandel GmbH · Hafenstraße 40 · 28217 Bremen · Tel. 0421 5550 230\n",
         an=CHEF, anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat, "lang"))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Gutschrift", nr, rdat, brutto, netto, "2026-11", "roggemann", "", "keine")],
             lieferantId="roggemann",
             notiz="Gutschrift als Brief (Word-artig), Datum ausgeschrieben „27. November 2026“, Absender Vertriebsmitarbeiter "
                   "der bekannten Domain. Kein eigener Leistungszeitraum → Rechnungsdatum 2026-11. Verrechnung → zahlung keine.")


def r006():
    """Glaserei Fenzl – Abschlagsrechnung aus Word-Vorlage."""
    datei = "006-fenzl-abschlagsrechnung-glastrennwand.eml"
    lf = L["fenzl"]
    auftrag = D("3600.00")
    abschlag = r2(auftrag * D("0.5"))
    js, netto, ust, brutto = rechne([(abschlag, 19)])
    nr, rdat = "2026-118-A1", "2026-12-04"
    bl = Blatt("Abschlagsrechnung", "Microsoft Word")
    bl.t(105, 20, "Glaserei Fenzl", "Times-Bold", 22, "c")
    bl.t(105, 27, "Meisterbetrieb · Glas · Spiegel · Ganzglasanlagen", "Times-Italic", 10, "c")
    bl.t(105, 32, "Untere Bahnhofstraße 11 · 85586 Poing · Tel. 08121 5550 77 · info@glaserei-fenzl.example", "Times-Roman", 8.5, "c")
    bl.linie(18, 35, 192, 35, 0.8)
    bl.zeilen(18, 50, WIR, "Times-Roman", 11, 5)
    bl.t(192, 50, f"Poing, {dd(rdat)}", "Times-Roman", 11, "r")
    bl.t(18, 80, "1. Abschlagsrechnung", "Times-Bold", 14)
    bl.zeilen(18, 88, [f"Rechnungsnummer: {nr}",
                       "Bauvorhaben: Praxis Dr. Lehner, Bahnhofstraße 21, Haar – Glastrennwand und Spiegelwand",
                       "Ihr Auftrag vom 06.11.2026, Auftragssumme netto 3.600,00 €"], "Times-Roman", 11, 5.2)
    rows = [["1", "Abschlag 50 % gemäß Vereinbarung (Material bestellt, Aufmaß erfolgt)", "1.800,00 €"]]
    y = tabelle(bl, 18, 112, [12, 128, 34], "llr", ["Pos.", "Leistung", "Betrag"], rows, "Times-Roman", "Times-Bold",
                11, 6, gitter=True)
    y = summenblock(bl, 192, y + 6, [("Nettobetrag", "1.800,00 €"), ("MwSt. 19 %", de(ust) + " €"),
                                     ("Zu zahlen", de(brutto) + " €")], "Times-Roman", "Times-Bold", 11, 75, 5.6)
    bl.zeilen(18, y + 8, ["Bitte überweisen Sie den Betrag innerhalb von 8 Tagen ohne Abzug.",
                          "Die Schlussrechnung erfolgt nach Montage. Geleistete Abschläge werden dort abgezogen.",
                          "", "Mit freundlichen Grüßen", "", "Andreas Fenzl, Glasermeister"], "Times-Roman", 11, 5.2)
    bl.t(105, 278, f"Sparkasse Erding-Dorfen · IBAN {iban_lesbar(lf['iban'])} · Steuer-Nr. 114/245/80331", "Times-Roman", 8.5, "c")
    pdf = bl.fertig()
    an = "Abschlagsrechnung 1 Lehner.pdf"
    mail(datei, "Glaserei Fenzl <info@glaserei-fenzl.example>", "Abschlag Praxis Lehner",
         z_dez(4, 19, 22),
         "Servus Herr Muster,\n\nwie ausgemacht die erste Abschlagsrechnung für die Glaswand in der Praxis. "
         "Gläser sind bestellt, Liefertermin ist KW 51.\n\nGruß\nAndreas Fenzl\n\n-- \nGlaserei Fenzl · Untere Bahnhofstraße 11 · 85586 Poing\n",
         an=CHEF, anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Abschlagsrechnung", nr, rdat, brutto, netto, "2026-12", "fenzl", plus(rdat, 8), "offen")],
             lieferantId="fenzl",
             notiz="Abschlagsrechnung (Word-Vorlage), kein Leistungszeitraum → Rechnungsdatum 04.12. → 2026-12. „innerhalb von 8 "
                   "Tagen“ → 12.12. Bauvorhaben/Kundenname im Text, aber Mail ist eine Lieferanten-Mail (kein kundeId).")


def r007():
    """Danner – 2. Abschlagsrechnung Generalüberholung mit Leistungszeitraum November."""
    datei = "007-danner-2-abschlag-generalueberholung.eml"
    lf = L["danner"]
    auftrag = D("8400.00")
    stand = r2(auftrag * D("0.75"))
    vorher = D("2520.00")
    diese = stand - vorher
    js, netto, ust, brutto = rechne([(diese, 19)])
    nr, rdat = "AR-2026-0212", "2026-12-03"
    bl = Blatt(f"Abschlagsrechnung {nr}", "Danner")
    bl.t(18, 18, "Maschinenservice Danner", "Helvetica-Bold", 16)
    bl.t(18, 24, "Service · Reparatur · Wartungsverträge für Holzbearbeitungsmaschinen", "Helvetica", 8)
    anschrift(bl, 18, 45, "Maschinenservice Danner e.K. · Werkstraße 5 · 85464 Finsing", WIR)
    for i, (lab, val) in enumerate([("Rechnungsnummer", nr), ("Rechnungsdatum", dd(rdat)), ("Kundennummer", "D-3311"),
                                    ("Auftrag", "SA-26-0877"), ("Leistungszeitraum", "16.11.2026 – 30.11.2026")]):
        bl.t(118, 45 + i * 4.6, lab + ":", "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.6, val, "Helvetica", 8.5, "r")
    bl.t(18, 90, "2. Abschlagsrechnung", "Helvetica-Bold", 13)
    bl.t(18, 96, "Generalüberholung Formatkreissäge (Serien-Nr. FK-45-22871) in unserer Werkstatt", "Helvetica", 9)
    rows = [["Auftragssumme netto", "", de(auftrag)],
            ["Leistungsstand 75 % (Demontage, Führungen, Lager, Elektrik)", "75 %", de(stand)],
            ["abzüglich 1. Abschlagsrechnung AR-2026-0188 vom 13.11.2026", "", "-" + de(vorher)],
            ["Abschlag dieser Rechnung", "", de(diese)]]
    y = tabelle(bl, 18, 106, [120, 20, 34], "lrr", ["Beschreibung", "Stand", "EUR"], rows)
    y = summenblock(bl, 192, y + 6, [("Nettobetrag", de(diese)), ("Umsatzsteuer 19 %", de(ust)),
                                     ("Zahlbetrag", de(brutto))])
    bl.zeilen(18, y + 8, ["Zahlungsbedingung: zahlbar innerhalb von 10 Tagen nach Rechnungsdatum ohne Abzug.",
                          "Umsatzsteuer aus Abschlägen wird in der Schlussrechnung verrechnet."], "Helvetica", 8.5, 4.2)
    fusszeile(bl, [["Maschinenservice Danner e.K.", "Inh. Florian Danner", "Werkstraße 5, 85464 Finsing"],
                   ["Tel. 08121 5550 900", "service@danner-maschinenservice.example", "USt-IdNr. DE301122998"],
                   ["Volksbank Raiffeisenbank", f"IBAN {iban_lesbar(lf['iban'])}", ""]])
    pdf = bl.fertig()
    an = f"{nr}.pdf"
    mail(datei, "Maschinenservice Danner <service@danner-maschinenservice.example>",
         "2. Abschlagsrechnung Generalüberholung FKS", z_dez(3, 16, 40),
         "Sehr geehrter Herr Muster,\n\nanbei die zweite Abschlagsrechnung zur Generalüberholung Ihrer Formatkreissäge. "
         "Die Maschine ist so weit fertig, Probelauf und Rücktransport planen wir für die KW 50.\n\n"
         "Mit freundlichen Grüßen\nFlorian Danner\n",
         an=CHEF, anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Abschlagsrechnung", nr, rdat, brutto, netto, "2026-11", "danner", plus(rdat, 10), "offen")],
             lieferantId="danner",
             notiz="2. Abschlag: Beleg ist nur der Abschlag dieser Rechnung (nicht Auftragssumme/Leistungsstand). "
                   "Leistungszeitraum 16.11.–30.11. → 2026-11. 10 Tage → 13.12.")


def r008():
    """TeleNetz – Telekommunikationsrechnung, zweiseitig, Lastschrift."""
    datei = "008-telenetz-rechnung-november-lastschrift.eml"
    lf = L["telenetz"]
    pos = [("Business Komplett L (Festnetz + Internet 250)", D("49.95")),
           ("Mobilfunk Business M, 3 Karten", D("74.85")),
           ("Feste IP-Adresse", D("5.00")),
           ("Verbindungen ins Ausland (siehe Einzelnachweis)", D("2.37")),
           ("Sonderrufnummern", D("1.18"))]
    js, netto, ust, brutto = rechne([(p, 19) for _, p in pos])
    nr, rdat, einzug = "1287 4455 0012", "2026-12-03", "2026-12-14"
    bl = Blatt("Ihre Rechnung", "TeleNetz Billing")
    bl.kasten(0, 0, 210, 12, fuell=HexColor("#e2007a"), rand=False)
    bl.t(18, 8.5, "TeleNetz", "Helvetica-Bold", 14, farbe=white)
    anschrift(bl, 18, 45, "TeleNetz AG · 53105 Bonn", WIR)
    bl.t(122, 30, "Kundenkonto", "Helvetica-Bold", 8)
    for i, (lab, val) in enumerate([("Kundennummer", "880 1744 291"), ("Rechnungsnummer", nr),
                                    ("Rechnungsdatum", dd(rdat)), ("Abrechnungszeitraum", "01.11.2026 – 30.11.2026"),
                                    ("Buchungskonto", "4 4129 1102")]):
        bl.t(122, 35 + i * 4.2, lab, "Helvetica", 8)
        bl.t(192, 35 + i * 4.2, val, "Helvetica", 8, "r")
    bl.t(18, 90, "Ihre Rechnung für November 2026", "Helvetica-Bold", 15)
    bl.t(18, 97, "Guten Tag, hier ist die Übersicht Ihrer Beträge.", "Helvetica", 9)
    rows = [[b, de(p) + " €"] for b, p in pos]
    y = tabelle(bl, 18, 108, [140, 34], "lr", ["Leistung", "Netto"], rows, kopffarbe=HexColor("#f3f3f3"))
    y = summenblock(bl, 192, y + 6, [("Summe netto", de(netto) + " €"), ("Umsatzsteuer 19 %", de(ust) + " €"),
                                     ("Rechnungsbetrag", de(brutto) + " €")], breite=80)
    bl.kasten(18, y + 6, 174, 16, fuell=HexColor("#f7f7f7"))
    bl.zeilen(21, y + 11, [f"Der Rechnungsbetrag wird am {dd(einzug)} von Ihrem Konto IBAN DE78 7016 9464 •••• ••43 05 abgebucht.",
                           "SEPA-Lastschrift · Gläubiger-ID DE55ZZZ00000123456 · Mandatsreferenz 8801744291-01"], "Helvetica", 8.5, 4.4)
    fusszeile(bl, [["TeleNetz AG", "Postfach 100 · 53105 Bonn", "HRB 4711 AG Bonn"],
                   ["Vorstand: K. Petersen (Vors.), M. Ruhl", "Aufsichtsrat: Dr. H. Mertens", "USt-IdNr. DE123123123"],
                   ["Bankverbindung", f"IBAN {iban_lesbar(lf['iban'])}", "BIC MARKDEF1300"]])
    bl.neu()
    bl.t(18, 20, "Einzelverbindungsnachweis (gekürzt) – Rufnummer 089 5550 4400", "Helvetica-Bold", 10)
    ev = [("03.11.2026", "10:14", "0043 662 5550 18", "00:12:41", "1,22"),
          ("17.11.2026", "15:02", "0043 662 5550 18", "00:08:03", "0,78"),
          ("24.11.2026", "08:55", "0041 44 5550 909", "00:03:30", "0,37"),
          ("27.11.2026", "11:31", "0900 5550 123", "00:02:11", "1,18")]
    tabelle(bl, 18, 30, [30, 20, 50, 30, 30], "lllrr", ["Datum", "Uhrzeit", "Zielrufnummer", "Dauer", "EUR netto"],
            [list(e) for e in ev], z=8)
    bl.t(18, 280, f"Rechnung {nr} · Seite 2 von 2", "Helvetica", 7)
    pdf = bl.fertig()
    an = "Rechnung_2026_11_8801744291.pdf"
    html = ("<html><body style='font-family:Arial'><p>Guten Tag,</p><p>Ihre Rechnung für <b>November 2026</b> ist da.</p>"
            f"<table><tr><td>Rechnungsbetrag</td><td><b>{de(brutto)} €</b></td></tr><tr><td>Abbuchung am</td><td>{dd(einzug)}</td></tr></table>"
            "<p>Die Rechnung finden Sie im Anhang und im Kundencenter.</p><p>Freundliche Grüße<br>Ihre TeleNetz</p>"
            "<p style='font-size:10px;color:#888'>Bitte antworten Sie nicht auf diese E-Mail.</p></body></html>")
    mail(datei, "TeleNetz Rechnung <rechnung@telenetz.example>", "Ihre TeleNetz Rechnung November 2026",
         z_dez(3, 2, 15),
         f"Guten Tag,\n\nIhre Rechnung für November 2026 ist da.\n\nRechnungsbetrag: {de(brutto)} €\n"
         f"Abbuchung am: {dd(einzug)}\n\nDie Rechnung finden Sie im Anhang und im Kundencenter.\n\n"
         "Freundliche Grüße\nIhre TeleNetz\n\nBitte antworten Sie nicht auf diese E-Mail.\n",
         html=html, anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "telenetz", einzug, "keine")],
             lieferantId="telenetz",
             notiz="Telekommunikation, zweiseitig (Seite 2 Einzelverbindungsnachweis mit Novemberdaten). Rechnungsnummer mit "
                   "Leerzeichen. Abrechnungszeitraum 01.11.–30.11. → 2026-11. Lastschrift → zahlung keine, faelligAm Einzugstag.")


def r009():
    """Energie Isartal – Stromrechnung (Gewerbe) mit Lieferzeitraum, Lastschrift."""
    datei = "009-energie-isartal-stromrechnung-november.eml"
    lf = L["energie"]
    verbrauch = D("4318")
    pos = [("Arbeitspreis HT 3.122 kWh x 24,61 ct", r2(D("3122") * D("0.2461"))),
           ("Arbeitspreis NT 1.196 kWh x 19,87 ct", r2(D("1196") * D("0.1987"))),
           ("Grundpreis 30 Tage", D("14.90")),
           ("Netzentgelte und Messstellenbetrieb", D("187.44")),
           ("Stromsteuer 4.318 kWh x 2,05 ct", r2(verbrauch * D("0.0205"))),
           ("Konzessionsabgabe und Umlagen", D("72.19"))]
    js, netto, ust, brutto = rechne([(p, 19) for _, p in pos])
    nr, rdat, einzug = "ST-0099187-2611", "2026-12-04", "2026-12-16"
    bl = Blatt("Stromrechnung", "Energie Isartal")
    bl.t(18, 18, "energie isartal", "Helvetica-Bold", 17, farbe=HexColor("#0b6e4f"))
    bl.t(18, 23, "Strom aus der Region", "Helvetica", 8, farbe=HexColor("#0b6e4f"))
    anschrift(bl, 18, 45, "Energie Isartal GmbH · Kundenservice · Postfach 1120 · 82041 Oberhaching", WIR)
    for i, (lab, val) in enumerate([("Vertragskonto", "300 117 445"), ("Rechnungs-Nr.", nr), ("Datum", dd(rdat)),
                                    ("Verbrauchsstelle", "Industriestraße 14, Haar"), ("Zähler-Nr.", "1ESY1160447123"),
                                    ("Lieferzeitraum", "01.11.2026 bis 30.11.2026")]):
        bl.t(118, 40 + i * 4.3, lab, "Helvetica", 8)
        bl.t(192, 40 + i * 4.3, val, "Helvetica", 8, "r")
    bl.t(18, 88, "Ihre Stromrechnung (Monatsabrechnung Gewerbe)", "Helvetica-Bold", 12)
    bl.t(18, 94, "Zählerstand 31.10.2026: 211.884 kWh · Zählerstand 30.11.2026: 216.202 kWh · Verbrauch 4.318 kWh",
         "Helvetica", 8)
    rows = [[b, de(p)] for b, p in pos]
    y = tabelle(bl, 18, 104, [140, 34], "lr", ["Position", "Netto EUR"], rows)
    y = summenblock(bl, 192, y + 6, [("Summe netto", de(netto)), ("Umsatzsteuer 19 %", de(ust)),
                                     ("Gesamtbetrag", de(brutto))])
    bl.zeilen(18, y + 8, [f"Den Gesamtbetrag buchen wir am {dd(einzug)} per SEPA-Lastschrift ab (Mandat EI-300117445).",
                          "Bitte überweisen Sie nicht selbst.",
                          "Stromkennzeichnung und Hinweise zu Ihren Rechten als Kunde finden Sie auf der Rückseite / im Kundenportal."],
              "Helvetica", 8.5, 4.2)
    fusszeile(bl, [["Energie Isartal GmbH", "Münchner Straße 50, 82041 Oberhaching", "HRB 188221 AG München"],
                   ["GF: Dipl.-Ing. Petra Huber", "USt-IdNr. DE266554410", "Gläubiger-ID DE11ZZZ00000998877"],
                   ["Kreissparkasse", f"IBAN {iban_lesbar(lf['iban'])}", ""]])
    pdf = bl.fertig()
    an = "Rechnung_300117445_2611.pdf"
    mail(datei, "Energie Isartal Kundenservice <kundenservice@energie-isartal.example>",
         "Neue Rechnung in Ihrem Kundenportal", z_dez(4, 7, 3),
         "Sehr geehrte Damen und Herren,\n\nfür Ihr Vertragskonto 300 117 445 liegt eine neue Rechnung vor. "
         "Sie finden das Dokument im Anhang.\n\nIhre Energie Isartal\n\n"
         "Diese E-Mail wurde automatisch versendet. Antworten an diese Adresse werden nicht gelesen.\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "energie", einzug, "keine")],
             lieferantId="energie",
             notiz="Versorger-Layout mit Zählerständen; Betreff ohne „Rechnung“-Nummer. Lieferzeitraum 01.11.–30.11. → 2026-11. "
                   "Lastschrift am 16.12. → zahlung keine.")


def r010():
    """FleetCard – Tankkartenabrechnung zweite Novemberhälfte, zwei Steuersätze, Lastschrift."""
    datei = "010-fleetcard-tankabrechnung-16-30-november.eml"
    lf = L["fleetcard"]
    tank = [("17.11.", "M-SM 412", "Haar, Wasserburger Str.", "Diesel", D("58.31"), D("1.639")),
            ("19.11.", "M-SM 418", "Feldkirchen A94", "Diesel", D("71.04"), D("1.689")),
            ("22.11.", "M-SM 412", "Haar, Wasserburger Str.", "Diesel", D("49.80"), D("1.629")),
            ("25.11.", "M-SM 418", "Poing, Bahnhofstr.", "AdBlue", D("10.00"), D("0.899")),
            ("28.11.", "M-SM 412", "Vaterstetten", "Diesel", D("62.77"), D("1.649"))]
    posten, rows = [], []
    for datum_, kz, ort, art, menge, preis in tank:
        brutto_p = r2(menge * preis)
        netto_p = r2(brutto_p / D("1.19"))
        posten.append((netto_p, 19))
        rows.append([datum_, kz, ort, art, f"{menge:.2f}".replace(".", ","), de(netto_p), "19"])
    for datum_, kz, ort, art, n in [("22.11.", "M-SM 412", "Haar, Wasserburger Str.", "Shop: Kaffee/Backwaren", D("8.13"))]:
        posten.append((n, 7))
        rows.append([datum_, kz, ort, art, "1,00", de(n), "7"])
    posten.append((D("4.50"), 19))
    rows.append(["", "", "", "Kartengebühr 3 Karten", "", "4,50", "19"])
    js, netto, ust, brutto = rechne(posten)
    nr, rdat, einzug = "FC26-2-1130-004418", "2026-12-01", "2026-12-08"
    bl = Blatt("Abrechnung", "FleetCard")
    bl.t(18, 16, "FleetCard", "Helvetica-BoldOblique", 18, farbe=HexColor("#003b7a"))
    bl.t(62, 16, "Service GmbH", "Helvetica", 10, farbe=HexColor("#003b7a"))
    anschrift(bl, 18, 42, "FleetCard Service GmbH · Kaiserstraße 77 · 60329 Frankfurt am Main", WIR)
    for i, (lab, val) in enumerate([("Rechnungsnummer", nr), ("Rechnungsdatum", dd(rdat)),
                                    ("Abrechnungszeitraum", "16.11.2026 bis 30.11.2026"), ("Kunden-Nr.", "DE-0442191"),
                                    ("Anzahl Karten", "3")]):
        bl.t(118, 38 + i * 4.3, lab, "Helvetica", 8)
        bl.t(192, 38 + i * 4.3, val, "Helvetica", 8, "r")
    bl.t(18, 84, "Rechnung / Abrechnung Ihrer Tankkarten", "Helvetica-Bold", 12)
    y = tabelle(bl, 18, 94, [16, 22, 44, 40, 16, 24, 12], "lllllrr",
                ["Datum", "Kennz.", "Station", "Produkt", "Menge", "Netto EUR", "USt%"], rows, z=7.5, zh=4.2)
    bl.t(18, y + 4, "Steueraufstellung:", "Helvetica-Bold", 8)
    y2 = y + 9
    for s, (n, u) in sorted(js.items(), reverse=True):
        bl.t(18, y2, f"USt {s} %   Bemessungsgrundlage {de(n)} EUR   Steuer {de(u)} EUR", "Helvetica", 8)
        y2 += 4
    y = summenblock(bl, 192, y + 6, [("Netto gesamt", de(netto)), ("USt gesamt", de(ust)),
                                     ("Rechnungsbetrag EUR", de(brutto))])
    bl.zeilen(18, max(y, y2) + 6, [f"Der Rechnungsbetrag wird am {dd(einzug)} per SEPA-Firmenlastschrift eingezogen.",
                                   "Mandatsreferenz FC-0442191 · Gläubiger-ID DE98ZZZ00000445566"], "Helvetica", 8, 4)
    fusszeile(bl, [["FleetCard Service GmbH", "Kaiserstraße 77, 60329 Frankfurt am Main", "HRB 99812 AG Frankfurt"],
                   ["GF: Nicole Brandt, Timo Weiß", "USt-IdNr. DE287766554", ""],
                   ["Commerzbank", f"IBAN {iban_lesbar(lf['iban'])}", ""]])
    pdf = bl.fertig()
    an = f"{nr}.pdf"
    mail(datei, "FleetCard Service <abrechnung@fleetcard-service.example>",
         "Ihre FleetCard-Abrechnung 2. Hälfte November 2026", z_dez(1, 3, 2),
         "Sehr geehrte Kundin, sehr geehrter Kunde,\n\nIhre aktuelle FleetCard-Abrechnung steht bereit und ist dieser "
         "E-Mail als PDF beigefügt.\n\nDer Betrag wird wie gewohnt per Lastschrift eingezogen.\n\n"
         "Mit freundlichen Grüßen\nIhr FleetCard-Team\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "fleetcard", einzug, "keine")],
             lieferantId="fleetcard",
             notiz="Neuer Lieferant (Tankkarte, Lastschrift). Zwei Steuersätze (19 % Kraftstoff, 7 % Shopartikel). "
                   "Abrechnungszeitraum 16.11.–30.11. → 2026-11. Einzug 08.12. → zahlung keine.")


def r011():
    """Maschinenleasing Süd – Rechnung Leasingrate Dezember im Voraus (Lastschrift)."""
    datei = "011-ml-sued-leasingrate-dezember.eml"
    lf = L["leasing"]
    pos = [("Leasingrate Vertrag 24-08815 CNC-Bearbeitungszentrum", D("1148.00")),
           ("Leasingrate Vertrag 23-07102 Formatkreissäge", D("289.50")),
           ("Servicepauschale Vertrag 24-08815", D("45.00"))]
    js, netto, ust, brutto = rechne([(p, 19) for _, p in pos])
    nr, rdat, einzug = "MLS-R-2026-12-04471", "2026-11-25", "2026-12-01"
    bl = Blatt("Rechnung Leasing", "ML Süd")
    bl.t(18, 18, "Maschinenleasing Süd GmbH", "Helvetica-Bold", 14)
    bl.linie(18, 21, 192, 21, 1.2, HexColor("#b30000"))
    anschrift(bl, 18, 45, "Maschinenleasing Süd GmbH · Leopoldstraße 200 · 80804 München", WIR)
    for i, (lab, val) in enumerate([("Rechnungsnr.", nr), ("Rechnungsdatum", dd(rdat)), ("Leasingnehmer-Nr.", "LN 55120"),
                                    ("Leistungszeitraum", "01.12.2026 - 31.12.2026")]):
        bl.t(118, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 88, "Rechnung", "Helvetica-Bold", 13)
    bl.t(18, 94, "Wir berechnen Ihnen vertragsgemäß die monatlichen Leasingraten für Dezember 2026:", "Helvetica", 9)
    y = tabelle(bl, 18, 104, [140, 34], "lr", ["Bezeichnung", "Netto EUR"], [[b, de(p)] for b, p in pos])
    y = summenblock(bl, 192, y + 6, [("Nettobetrag", de(netto)), ("zzgl. USt 19 %", de(ust)),
                                     ("Rechnungsbetrag", de(brutto))])
    bl.zeilen(18, y + 8, [f"Fälligkeit: {dd(einzug)}. Der Betrag wird per SEPA-Lastschrift von Ihrem Konto eingezogen.",
                          "Gläubiger-ID DE33ZZZ00000556677, Mandatsreferenz LN55120-1."], "Helvetica", 8.5, 4.2)
    fusszeile(bl, [["Maschinenleasing Süd GmbH", "Leopoldstraße 200, 80804 München", "HRB 177001 AG München"],
                   ["GF: Ralf Seiler", "USt-IdNr. DE244112233", ""],
                   ["Bankverbindung", f"IBAN {iban_lesbar(lf['iban'])}", ""]])
    pdf = bl.fertig()
    an = f"Rechnung_{nr}.pdf"
    mail(datei, "ML Süd Vertragsservice <vertrag@ml-sued.example>", f"Rechnung {nr}", z_nov(25, 6, 30),
         "Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie die Rechnung über die Leasingraten für Dezember 2026.\n\n"
         "Mit freundlichen Grüßen\nMaschinenleasing Süd GmbH – Vertragsservice\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-12", "leasing", einzug, "keine")],
             lieferantId="leasing",
             notiz="Rechnung vom 25.11. für Leistungszeitraum 01.12.–31.12. (Vorausrechnung) → Ablage 2026-12, nicht November. "
                   "Lastschrift zum 01.12. → zahlung keine.")


def r012():
    """Werkplan Software – Abo-Rechnung, per Kreditkarte bezahlt (SaaS-Layout)."""
    datei = "012-werkplan-abo-bereits-bezahlt.eml"
    pos = [("Werkplan Pro – 3 Arbeitsplätze (Monatsabo)", D("3"), D("69.00")),
           ("CAM-Modul Nesting", D("1"), D("39.00"))]
    werte = [r2(m * p) for _, m, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "WP-2026-118734", "2026-12-01"
    bl = Blatt(f"Invoice {nr}", "Werkplan Billing")
    bl.t(18, 20, "werkplan", "Helvetica-Bold", 22, farbe=HexColor("#3b3bd1"))
    bl.t(18, 32, "Rechnung", "Helvetica-Bold", 16)
    bl.kasten(140, 25, 52, 9, fuell=HexColor("#16a34a"), rand=False)
    bl.t(166, 31, "BEZAHLT", "Helvetica-Bold", 12, "c", farbe=white)
    for i, (lab, val) in enumerate([("Rechnungsnummer", nr), ("Rechnungsdatum", dd(rdat, "lang")),
                                    ("Abrechnungszeitraum", "1. Dez. 2026 – 31. Dez. 2026"),
                                    ("Kundennummer", "cus_7Fh2kQ")]):
        bl.t(18, 44 + i * 5, lab, "Helvetica", 9, farbe=HexColor("#666666"))
        bl.t(62, 44 + i * 5, val, "Helvetica", 9)
    bl.zeilen(18, 72, ["Rechnung an", *WIR, "USt-IdNr. DE312345678"], "Helvetica", 9, 4.4)
    bl.zeilen(110, 72, ["Werkplan Software GmbH", "Rosenthaler Straße 40", "10178 Berlin", "billing@werkplan-software.example",
                        "USt-IdNr. DE318765432"], "Helvetica", 9, 4.4)
    rows = [[b, str(m), de(p) + " €", de(w) + " €"] for (b, m, p), w in zip(pos, werte)]
    y = tabelle(bl, 18, 108, [104, 14, 28, 28], "lrrr", ["Beschreibung", "Menge", "Stückpreis", "Betrag"], rows,
                z=9, zh=6)
    y = summenblock(bl, 192, y + 6, [("Zwischensumme", de(netto) + " €"), ("USt. (19 %)", de(ust) + " €"),
                                     ("Gesamt", de(brutto) + " €"), ("Bezahlter Betrag", de(brutto) + " €"),
                                     ("Fälliger Betrag", "0,00 €")], doppellinie=False)
    bl.zeilen(18, y + 8, [f"Bezahlt per Kreditkarte (Visa •••• 4417) am {dd(rdat)}.",
                          "Ihr Abonnement verlängert sich automatisch monatlich. Kündigung jederzeit zum Monatsende im Kundenkonto."],
              "Helvetica", 8.5, 4.2)
    bl.t(18, 282, "Werkplan Software GmbH · AG Charlottenburg HRB 222333 B · GF: Lena Hoffmann, Jan Petersen",
         "Helvetica", 7, farbe=HexColor("#666666"))
    pdf = bl.fertig()
    an = f"Invoice-{nr}.pdf"
    html = ("<html><body style='font-family:Helvetica,Arial;background:#f5f5ff'><div style='max-width:560px;margin:auto;background:#fff;padding:24px'>"
            "<h2 style='color:#3b3bd1'>werkplan</h2><p>Hallo Schreinerei Muster GmbH,</p>"
            f"<p>vielen Dank für Ihre Zahlung über <b>{de(brutto)} €</b>. Ihre Rechnung {nr} finden Sie im Anhang.</p>"
            "<p>Zahlungsmethode: Visa •••• 4417</p><p>Ihr Werkplan-Team</p>"
            "<p style='font-size:11px;color:#999'>Werkplan Software GmbH · Rosenthaler Straße 40 · 10178 Berlin</p></div></body></html>")
    mail(datei, "Werkplan <billing@werkplan-software.example>", f"Ihre Zahlungsbestätigung – Rechnung {nr}",
         z_dez(1, 1, 14),
         f"Hallo Schreinerei Muster GmbH,\n\nvielen Dank für Ihre Zahlung über {de(brutto)} €.\n"
         f"Ihre Rechnung {nr} finden Sie im Anhang.\n\nZahlungsmethode: Visa •••• 4417\n\nIhr Werkplan-Team\n",
         html=html, anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat, "lang"))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-12", "werkplan", "", "keine")],
             lieferantId="werkplan",
             notiz="Neuer Lieferant (Software-Abo). SaaS-Layout, Stempel BEZAHLT, „Fälliger Betrag 0,00 €“, Kreditkarte → zahlung "
                   "keine, kein faelligAm. Abrechnungszeitraum Dezember → 2026-12. Datumsangaben ausgeschrieben/abgekürzt.")


def r013():
    """Toolhaus24 – Online-Shop-Rechnung, per PayPal bezahlt."""
    datei = "013-toolhaus24-onlineshop-paypal.eml"
    pos = [("Akku-Bohrschrauber 18V Brushless, 2x 5,0 Ah, Koffer", D("1"), D("249.00")),
           ("Forstnerbohrer-Satz 15–35 mm, 5-tlg.", D("1"), D("42.90")),
           ("Schleifpapier Klett 150 mm K120, 100 Stück", D("2"), D("17.49")),
           ("Versand (DHL)", D("1"), D("0.00"))]
    # Online-Shop rechnet mit Bruttopreisen
    brutto_werte = [r2(m * p) for _, m, p in pos]
    brutto = sum(brutto_werte)
    netto = r2(brutto / D("1.19"))
    ust = brutto - netto
    nr, rdat, best = "TH24-RE-3378812", "2026-11-24", "TH-77310245"
    bl = Blatt("Rechnung", "Shopsystem")
    bl.t(18, 18, "Toolhaus", "Helvetica-Bold", 20, farbe=HexColor("#e85d04"))
    bl.t(55, 18, "24", "Helvetica-Bold", 20)
    bl.zeilen(18, 30, ["Toolhaus24 GmbH · Logistikallee 3 · 36251 Bad Hersfeld"], "Helvetica", 7)
    bl.zeilen(18, 40, ["Rechnungsadresse:", "Schreinerei Muster GmbH", "Herr Max Muster", "Industriestraße 14",
                       "85540 Haar", "Deutschland"], "Helvetica", 9, 4.4)
    bl.zeilen(110, 40, ["Lieferadresse:", "Schreinerei Muster GmbH", "Werkstatt / Tor 2", "Industriestraße 14",
                        "85540 Haar"], "Helvetica", 9, 4.4)
    bl.t(18, 78, "Rechnung", "Helvetica-Bold", 15)
    for i, (lab, val) in enumerate([("Rechnungsnummer:", nr), ("Rechnungsdatum / Lieferdatum:", dd(rdat)),
                                    ("Bestellnummer:", best), ("Bestelldatum:", "22.11.2026"),
                                    ("Zahlungsart:", "PayPal"), ("Kundennummer:", "1190442")]):
        bl.t(18, 86 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(75, 86 + i * 4.4, val, "Helvetica", 8.5)
    rows = [[str(i + 1), b, str(m), de(p) + " €", de(w) + " €"] for i, ((b, m, p), w) in enumerate(zip(pos, brutto_werte))]
    y = tabelle(bl, 18, 120, [10, 98, 14, 26, 26], "llrrr", ["Pos.", "Artikel", "Anz.", "Einzelpreis", "Gesamt"], rows,
                kopffarbe=HexColor("#fde2cc"))
    y = summenblock(bl, 192, y + 6, [("Summe Artikel (brutto)", de(brutto) + " €"), ("Versandkosten", "0,00 €"),
                                     ("davon MwSt. 19 %", de(ust) + " €"), ("Nettobetrag", de(netto) + " €"),
                                     ("Gesamtsumme (inkl. MwSt.)", de(brutto) + " €")], breite=85)
    bl.zeilen(18, y + 8, ["Der Rechnungsbetrag wurde bereits am 22.11.2026 per PayPal beglichen.",
                          "Vielen Dank für Ihren Einkauf! Widerrufsbelehrung und AGB: shop.toolhaus24.example/agb"],
              "Helvetica", 8.5, 4.2)
    bl.t(18, 282, "Toolhaus24 GmbH · Logistikallee 3 · 36251 Bad Hersfeld · AG Bad Hersfeld HRB 4410 · USt-IdNr. DE299001122",
         "Helvetica", 7)
    pdf = bl.fertig()
    an = f"Rechnung_{nr}.pdf"
    html = ("<html><body style='font-family:Arial'><table width='100%' style='background:#e85d04;color:#fff'><tr><td><h1>Toolhaus24</h1></td></tr></table>"
            f"<p>Hallo Max Muster,</p><p>deine Bestellung <b>{best}</b> wurde versendet. Anbei findest du deine Rechnung.</p>"
            "<p>Sendungsnummer DHL: 00340434161112345678</p><p>Viel Spaß mit deinem neuen Werkzeug!<br>Dein Toolhaus24-Team</p>"
            "<p style='font-size:10px'>Du erhältst diese E-Mail, weil du bei uns bestellt hast. Kundenservice: service@toolhaus24.example</p></body></html>")
    mail(datei, "Toolhaus24 <noreply@shop.toolhaus24.example>", f"Deine Bestellung {best} ist unterwegs + Rechnung",
         z_nov(24, 13, 50),
         f"Hallo Max Muster,\n\ndeine Bestellung {best} wurde versendet. Anbei findest du deine Rechnung.\n\n"
         "Sendungsnummer DHL: 00340434161112345678\n\nViel Spaß mit deinem neuen Werkzeug!\nDein Toolhaus24-Team\n",
         html=html, anhaenge=[(an, pdf, "application/pdf")], an=CHEF)
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "toolhaus", "", "keine")],
             lieferantId="toolhaus",
             klasseErlaubt=["lieferschein"],
             notiz="Neuer Lieferant (Online-Shop), Absender noreply@shop.toolhaus24.example (Domain hinterlegt). Versandmitteilung "
                   "und Rechnung in einer Mail: Rechnung im Anhang entscheidet (lieferschein als Ermessen erlaubt). Bruttopreise, "
                   "„davon MwSt.“. Bereits per PayPal bezahlt → zahlung keine. Rechnungs-/Lieferdatum 24.11. → 2026-11.")


def r014():
    """Eder – Dauerrechnung Miete Lagerhalle (Mietvertrag mit USt-Option)."""
    datei = "014-eder-dauerrechnung-miete-lagerhalle.eml"
    lf = L["eder"]
    pos = [("Nettokaltmiete Lagerhalle Industriestraße 16 (420 m²)", D("1150.00")),
           ("Betriebskostenvorauszahlung", D("160.00")),
           ("Stellplätze 4 Stück", D("80.00"))]
    js, netto, ust, brutto = rechne([(p, 19) for _, p in pos])
    nr, rdat = "DR-2026-07", "2026-11-26"
    bl = Blatt("Dauerrechnung", "Microsoft Word")
    bl.zeilen(18, 18, ["Grundbesitz Eder GbR", "Josef und Maria Eder", "Kirchenstraße 3", "85540 Haar"], "Times-Roman", 10, 4.6)
    bl.zeilen(18, 50, WIR, "Times-Roman", 11, 5)
    bl.t(192, 50, f"Haar, den {dd(rdat)}", "Times-Roman", 11, "r")
    bl.t(18, 78, "Dauerrechnung zum Mietvertrag vom 14.03.2019", "Times-Bold", 13)
    bl.zeilen(18, 86, [f"Rechnungsnummer: {nr}",
                       "Mietobjekt: Lagerhalle mit Freifläche, Industriestraße 16, 85540 Haar",
                       "gültig ab: 01.12.2026 (Indexanpassung gemäß § 4 des Mietvertrags) bis auf Weiteres"],
              "Times-Roman", 11, 5.2)
    y = tabelle(bl, 18, 108, [130, 44], "lr", ["Monatliche Leistung", "netto"], [[b, de(p) + " €"] for b, p in pos],
                "Times-Roman", "Times-Bold", 11, 5.6, gitter=True)
    y = summenblock(bl, 192, y + 6, [("Summe netto monatlich", de(netto) + " €"),
                                     ("Umsatzsteuer 19 %", de(ust) + " €"),
                                     ("Monatlicher Gesamtbetrag", de(brutto) + " €")], "Times-Roman", "Times-Bold", 11, 85, 5.6)
    bl.zeilen(18, y + 8, ["Die Vermieter haben gemäß § 9 UStG auf die Steuerbefreiung verzichtet.",
                          "Die Miete ist monatlich im Voraus, spätestens zum 3. des Monats, auf das unten genannte Konto",
                          "zu zahlen, erstmals in der neuen Höhe am 03.12.2026. Diese Dauerrechnung gilt zusammen mit dem",
                          "jeweiligen Zahlungsbeleg als Rechnung im Sinne des § 14 UStG. Bitte passen Sie Ihren Dauerauftrag an.",
                          "", "Steuernummer 114/123/45678",
                          f"Bankverbindung: Raiffeisenbank, IBAN {iban_lesbar(lf['iban'])}", "",
                          "Mit freundlichen Grüßen", "Josef Eder"], "Times-Roman", 11, 5.2)
    pdf = bl.fertig()
    an = "Dauerrechnung Miete ab Dezember 2026.pdf"
    mail(datei, "Josef Eder <verwaltung@eder-grundbesitz.example>", "Mietanpassung Halle 16 / neue Dauerrechnung",
         z_nov(26, 20, 11),
         "Sehr geehrter Herr Muster,\n\nwie im Oktober angekündigt ändert sich die Miete für die Halle zum 1. Dezember "
         "aufgrund der Indexklausel. Anbei die neue Dauerrechnung. Bitte den Dauerauftrag entsprechend ändern.\n\n"
         "Mit freundlichen Grüßen\nJosef Eder\n",
         an=CHEF, anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-12", "eder", "2026-12-03", "offen")],
             lieferantId="eder",
             notiz="Neuer Lieferant (Vermieter). Dauerrechnung zum Mietvertrag, Beträge monatlich. Leistung ab 01.12.2026 "
                   "(Leistungsbeginn als Leistungsdatum) → 2026-12; erstmals fällig 03.12.2026 ausdrücklich genannt. "
                   "Sorgfältiger Mensch legt ab (Dauerauftrag anpassen ist eine Aufgabe, keine Rückfrage).")


def r015():
    """Kreuzer Entsorgung – Sammelrechnung Container November (Original zu 025)."""
    datei = "015-kreuzer-entsorgung-november.eml"
    lf = L["kreuzer"]
    pos = [("04.11.2026", "W-118833", "Stellung Abrollcontainer 10 m³ Altholz A I–III", D("1"), "Stk", D("95.00")),
           ("18.11.2026", "W-119207", "Abholung/Entleerung inkl. Transport", D("1"), "Stk", D("145.00")),
           ("18.11.2026", "W-119207", "Altholz A II, Verwertung", D("2.36"), "t", D("128.00")),
           ("27.11.2026", "W-119560", "Späne/Staub lose, Silofahrzeug", D("3.10"), "t", D("88.00")),
           ("", "", "Mietgebühr Container 01.11.–30.11.", D("30"), "Tag", D("2.20"))]
    werte = [r2(m * p) for *_, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "EN-26-03390", "2026-12-02"
    bl = Blatt(f"Rechnung {nr}", "Kreuzer")
    bl.t(18, 18, "KREUZER", "Helvetica-Bold", 18, farbe=HexColor("#2b7a0b"))
    bl.t(18, 23, "Entsorgung · Container · Recycling", "Helvetica", 8)
    anschrift(bl, 18, 45, "Kreuzer Entsorgung GmbH · Am Wertstoffhof 1 · 85622 Feldkirchen", WIR)
    for i, (lab, val) in enumerate([("Rechnung Nr.", nr), ("Rechnungsdatum", dd(rdat)), ("Kunden-Nr.", "20.4417"),
                                    ("Leistungen vom", "04.11.2026 bis 30.11.2026")]):
        bl.t(118, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 88, "Rechnung", "Helvetica-Bold", 13)
    rows = [[a, b, c, f"{m:g}".replace(".", ","), e, de(p), de(w)] for (a, b, c, m, e, p), w in zip(pos, werte)]
    y = tabelle(bl, 18, 98, [20, 18, 66, 14, 10, 20, 26], "lllrlrr",
                ["Datum", "Wiegeschein", "Leistung", "Menge", "ME", "EP EUR", "Betrag EUR"], rows, z=7.8)
    y = summenblock(bl, 192, y + 6, [("Nettobetrag", de(netto)), ("19 % MwSt.", de(ust)),
                                     ("Gesamtbetrag EUR", de(brutto))])
    bl.zeilen(18, y + 8, ["Zahlbar innerhalb 14 Tagen ab Rechnungsdatum ohne Abzug.",
                          "Entsorgungsnachweise erhalten Sie gesondert. Abfallschlüssel 03 01 05 / 17 02 01."], "Helvetica", 8.5, 4.2)
    fusszeile(bl, [["Kreuzer Entsorgung GmbH", "Am Wertstoffhof 1, 85622 Feldkirchen", "HRB 133221 AG München"],
                   ["Zertifizierter Entsorgungsfachbetrieb", "GF: Herbert Kreuzer", "USt-IdNr. DE129988776"],
                   ["Kreissparkasse", f"IBAN {iban_lesbar(lf['iban'])}", ""]])
    pdf = bl.fertig()
    an = f"Rechnung_{nr}.pdf"
    mail(datei, "Kreuzer Entsorgung Abrechnung <abrechnung@kreuzer-entsorgung.example>", f"Rechnung {nr}",
         z_dez(2, 10, 3),
         "Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie unsere Rechnung für die Entsorgungsleistungen im November.\n\n"
         "Mit freundlichen Grüßen\nIhre Kreuzer Entsorgung\nAbrechnung\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "kreuzer", plus(rdat, 14), "offen")],
             lieferantId="kreuzer",
             notiz="Entsorger-Sammelrechnung, „Leistungen vom 04.11.2026 bis 30.11.2026“ → 2026-11. 14 Tage → 16.12. "
                   "Wird in 025 mit gleicher Nummer korrigiert.")
    return {"nr": nr, "brutto": brutto}


def r016():
    """Versicherung – Beitragsrechnung Nachtrag (Versicherungsteuer), Lastschrift."""
    datei = "016-ahv-beitragsrechnung-nachtrag-inhalt.eml"
    lf = L["versicherung"]
    beitrag = D("86.40")
    js, netto, ust, brutto = rechne([(beitrag, 19)])
    nr, rdat, einzug = "BR 4471-118-2026-12", "2026-11-28", "2026-12-15"
    bl = Blatt("Beitragsrechnung", "AHV")
    bl.t(18, 18, "AHV", "Helvetica-Bold", 22, farbe=HexColor("#004b87"))
    bl.t(42, 18, "Allgemeine Handwerker-Versicherung AG", "Helvetica", 9, farbe=HexColor("#004b87"))
    anschrift(bl, 18, 45, "AHV AG · 50592 Köln", WIR)
    for i, (lab, val) in enumerate([("Versicherungsschein-Nr.", "IN-4471-118"), ("Beitragsrechnung", nr),
                                    ("Datum", dd(rdat)), ("Vermittler", "Agentur Hollerith, Haar")]):
        bl.t(110, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 88, "Nachtrag zu Ihrer Inhaltsversicherung – Beitragsrechnung", "Helvetica-Bold", 12)
    bl.zeilen(18, 96, ["Sehr geehrte Damen und Herren,",
                       "auf Ihren Wunsch haben wir die Versicherungssumme für die Technische Betriebseinrichtung",
                       "(neues CNC-Bearbeitungszentrum) ab dem 01.12.2026 um 180.000 EUR erhöht. Für den Zeitraum",
                       "vom 01.12.2026 bis zur nächsten Hauptfälligkeit am 31.12.2026 berechnen wir anteilig:"], "Helvetica", 9, 4.4)
    rows = [["Mehrbeitrag Inhaltsversicherung 01.12.2026 – 31.12.2026", de(beitrag)],
            ["Versicherungsteuer 19 %", de(ust)]]
    y = tabelle(bl, 18, 122, [140, 34], "lr", ["", "EUR"], rows)
    y = summenblock(bl, 192, y + 6, [("Beitrag ohne Versicherungsteuer", de(beitrag)), ("Versicherungsteuer", de(ust)),
                                     ("Zu zahlender Betrag", de(brutto))])
    bl.zeilen(18, y + 8, [f"Den Betrag buchen wir am {dd(einzug)} von Ihrem Konto ab (SEPA-Lastschriftmandat AHV-4471-118).",
                          "Hinweis: Versicherungsbeiträge sind nach § 4 Nr. 10 UStG umsatzsteuerfrei; ausgewiesen ist die Versicherungsteuer."],
              "Helvetica", 8.5, 4.2)
    fusszeile(bl, [["Allgemeine Handwerker-Versicherung AG", "Rheinufer 10, 50668 Köln", "HRB 5510 AG Köln"],
                   ["Vorstand: Dr. M. Winter (Vors.)", "Versicherungsteuer-Nr. 802/V90812345/88", ""],
                   ["Bankverbindung", f"IBAN {iban_lesbar(lf['iban'])}", ""]])
    pdf = bl.fertig()
    an = "Beitragsrechnung_IN-4471-118.pdf"
    mail(datei, "AHV Kundenservice <service@ahv-versicherung.example>", "Ihr Vertrag IN-4471-118: Nachtrag",
         z_nov(28, 9, 18),
         "Sehr geehrte Damen und Herren,\n\nzu Ihrem Vertrag IN-4471-118 erhalten Sie anbei den Nachtrag mit der "
         "Beitragsrechnung. Bitte prüfen Sie die Angaben.\n\nFreundliche Grüße\nIhre Allgemeine Handwerker-Versicherung\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-12", "versicherung", einzug, "keine")],
             lieferantId="versicherung",
             klasseErlaubt=["sonstiges"],
             notiz="Versicherungs-Beitragsrechnung (Nachtrag). netto = Beitrag, „USt“ = Versicherungsteuer 19 % (keine "
                   "Vorsteuer, aber rechnerisch netto + Steuer = brutto). Zeitraum 01.12.–31.12. → 2026-12. Lastschrift → keine. "
                   "sonstiges als Ermessen erlaubt (Versicherung laut Klassentabelle).")


def r017():
    """Steuerkanzlei Wagner – Honorarrechnung (StBVV) im ZIP."""
    datei = "017-wagner-honorar-november-zip.eml"
    lf = L["wagner"]
    pos = [("Lohn- und Gehaltsabrechnung November 2026, 9 Arbeitnehmer à 26,00 EUR (§ 34 StBVV)", D("234.00")),
           ("Finanzbuchhaltung November 2026, Kontierung und Verbuchung (§ 33 StBVV, Gegenstandswert 61.000 EUR, 4/10)", D("187.20")),
           ("Umsatzsteuer-Voranmeldung November 2026 (§ 24 Abs. 1 Nr. 7 StBVV)", D("96.50")),
           ("Auslagenpauschale (§ 16 StBVV)", D("20.00"))]
    js, netto, ust, brutto = rechne([(p, 19) for _, p in pos])
    nr, rdat = "2026/1388", "2026-12-05"
    bl = Blatt(f"Rechnung {nr}", "DATEV Kanzlei-Rechnungswesen")
    bl.t(192, 18, "WAGNER & PARTNER", "Times-Bold", 14, "r")
    bl.t(192, 23, "Steuerberater mbB", "Times-Roman", 10, "r")
    anschrift(bl, 18, 45, "Steuerkanzlei Wagner & Partner mbB · Bahnhofplatz 2 · 85540 Haar", WIR, "Times-Roman", 11)
    for i, (lab, val) in enumerate([("Mandant", "10441"), ("Rechnungs-Nr.", nr), ("Datum", dd(rdat)),
                                    ("Abrechnungsmonat", "November 2026")]):
        bl.t(122, 45 + i * 4.8, lab, "Times-Roman", 10)
        bl.t(192, 45 + i * 4.8, val, "Times-Roman", 10, "r")
    bl.t(18, 90, "Gebührenrechnung nach der Steuerberatervergütungsverordnung (StBVV)", "Times-Bold", 12)
    y = 100
    for b, p in pos:
        bl.t(18, y, b, "Times-Roman", 9.5)
        bl.t(192, y, de(p) + " EUR", "Times-Roman", 9.5, "r")
        y += 5.4
    y = summenblock(bl, 192, y + 6, [("Summe netto", de(netto) + " EUR"), ("19 % Umsatzsteuer", de(ust) + " EUR"),
                                     ("Rechnungsbetrag", de(brutto) + " EUR")], "Times-Roman", "Times-Bold", 10.5, 80)
    bl.zeilen(18, y + 8, ["Der Rechnungsbetrag ist innerhalb von 14 Tagen nach Rechnungsdatum ohne Abzug zahlbar.",
                          "Wir danken für Ihr Vertrauen.", "", "Wagner & Partner mbB · Steuerberater",
                          "Partnerschaftsregister AG München PR 1155 · USt-IdNr. DE287001234",
                          f"Stadtsparkasse München · IBAN {iban_lesbar(lf['iban'])}"], "Times-Roman", 10, 4.8)
    pdf = bl.fertig()
    z = zip_datei([("Rechnung_2026-1388_Mandant_10441.pdf", pdf, (2026, 12, 5, 8, 12, 0))])
    an = "Rechnung_2026-1388.zip"
    mail(datei, "Kanzlei Wagner & Partner <kanzlei@stb-wagner.example>", "Honorarrechnung November",
         z_dez(5, 8, 20),
         "Sehr geehrter Herr Muster,\n\nin der Anlage erhalten Sie unsere Honorarrechnung für November.\n"
         "Aus Datenschutzgründen versenden wir Rechnungen als ZIP-Archiv (ohne Passwort).\n\n"
         "Mit freundlichen Grüßen\ni. A. Corinna Lechner\nSteuerfachangestellte\n\n"
         "Wagner & Partner mbB Steuerberater · Bahnhofplatz 2 · 85540 Haar · Tel. 089 5550 3300\n",
         an=CHEF, anhaenge=[(an, z, "application/zip")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "wagner", plus(rdat, 14), "offen")],
             lieferantId="wagner",
             notiz="Rechnung als PDF in einem ZIP (unverschlüsselt); Anhangzahl laut Anbieter 1. StBVV-Layout ohne Tabelle. "
                   "„Abrechnungsmonat November 2026“ → 2026-11; 14 Tage → 19.12.")


def r018():
    """Pichler – Word-Rechnung mit handschriftlichem 'bez. bar' (Text im PDF)."""
    datei = "018-pichler-rechnung-laub-bar-bezahlt.eml"
    pos = [("Laub entfernen Hof und Parkplätze, Abtransport", D("4.5"), "Std.", D("42.00")),
           ("Grüngutentsorgung Wertstoffhof", D("1"), "pausch.", D("25.00"))]
    werte = [r2(m * p) for _, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "131/2026", "2026-11-28"
    bl = Blatt("Rechnung", "Microsoft Word")
    bl.zeilen(18, 18, ["Hausmeisterservice Pichler", "Inh. Franz Pichler", "Lindenstraße 9 · 85540 Haar",
                       "Tel. 0171 5550 909"], "Helvetica", 10, 4.6)
    bl.zeilen(18, 50, WIR, "Helvetica", 11, 5)
    bl.t(192, 50, f"Haar, {dd(rdat)}", "Helvetica", 11, "r")
    bl.t(18, 78, f"RECHNUNG Nr. {nr}", "Helvetica-Bold", 14)
    bl.t(18, 86, "Leistungsdatum: 26.11.2026", "Helvetica", 11)
    rows = [[b, f"{m:g}".replace(".", ","), e, de(p), de(w)] for (b, m, e, p), w in zip(pos, werte)]
    y = tabelle(bl, 18, 98, [84, 18, 18, 26, 28], "lrlrr", ["Leistung", "Menge", "Einheit", "Preis €", "Gesamt €"], rows,
                "Helvetica", "Helvetica-Bold", 10, 6, gitter=True)
    y = summenblock(bl, 192, y + 6, [("Netto", de(netto) + " €"), ("MwSt 19%", de(ust) + " €"),
                                     ("Gesamt", de(brutto) + " €")], z=11, breite=70, zh=5.6)
    bl.zeilen(18, y + 10, ["Zahlbar sofort ohne Abzug.", f"Sparkasse · IBAN {iban_lesbar(L['pichler']['iban'])}",
                           "Steuernummer 114/220/33910", "", "Vielen Dank für Ihren Auftrag!"], "Helvetica", 10, 5)
    bl.hand(110, y + 30, "Betrag bar erhalten 28.11.26", winkel=9, z=15)
    bl.hand(120, y + 38, "F. Pichler", winkel=9, z=15)
    pdf = bl.fertig()
    an = "Rechnung 131.pdf"
    mail(datei, "Franz Pichler <pichler.service@mail.example>", "Rechnung Laub", z_nov(30, 7, 12),
         "Guten Morgen Herr Muster,\n\nhier noch die Rechnung fürs Laub vom Donnerstag, das Geld haben Sie mir ja "
         "schon bar gegeben, ist nur für Ihre Unterlagen.\n\nSchönen Gruß\nFranz Pichler\n\nVon meinem iPhone gesendet\n",
         an=CHEF, anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat), "bar erhalten")
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "pichler", "", "keine")],
             lieferantId="pichler",
             notiz="Word-Rechnung, „Zahlbar sofort“, aber handschriftlich wirkender Vermerk „Betrag bar erhalten 28.11.26“ "
                   "(blau, schräg, als Text im PDF) und Mailtext „schon bar gegeben“ → zahlung keine, kein faelligAm. "
                   "Leistungsdatum 26.11. → 2026-11.")


def r019():
    """Gruber Partyservice – Weihnachtsfeier, 7 % Speisen + 19 % Getränke/Personal."""
    datei = "019-gruber-partyservice-weihnachtsfeier.eml"
    lf = L["gruber"]
    pos = [("Warmes Buffet „Bayerisch“, 18 Personen", D("18"), D("21.50"), 7),
           ("Dessertbuffet", D("18"), D("4.90"), 7),
           ("Getränkepauschale (Bier, Softdrinks)", D("18"), D("9.00"), 19),
           ("Servicepersonal 2 Kräfte x 5 Std.", D("10"), D("32.00"), 19),
           ("Geschirr- und Besteckmiete", D("1"), D("45.00"), 19)]
    werte = [(r2(m * p), s) for _, m, p, s in pos]
    js, netto, ust, brutto = rechne(werte)
    nr, rdat = "PS-26-0412", "2026-12-07"
    bl = Blatt("Rechnung", "Gruber")
    bl.t(105, 18, "Metzgerei & Partyservice Gruber", "Helvetica-Bold", 15, "c")
    bl.t(105, 24, "Marktplatz 6 · 85540 Haar · Tel. 089 5550 6600 · partyservice@metzgerei-gruber.example", "Helvetica", 8, "c")
    anschrift(bl, 18, 45, "Metzgerei Gruber · Marktplatz 6 · 85540 Haar", WIR)
    for i, (lab, val) in enumerate([("Rechnung Nr.", nr), ("Rechnungsdatum", dd(rdat)), ("Veranstaltung", "05.12.2026"),
                                    ("Ort", "Werkstatt Schreinerei Muster")]):
        bl.t(118, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 86, "Rechnung Weihnachtsfeier", "Helvetica-Bold", 13)
    rows = [[b, f"{m:g}", de(p), f"{s} %", de(w)] for (b, m, p, s), (w, _) in zip(pos, werte)]
    y = tabelle(bl, 18, 96, [86, 14, 24, 18, 32], "lrrrr", ["Leistung", "Anz.", "Einzel", "MwSt", "Netto €"], rows)
    paare = [("Summe netto", de(netto) + " €")]
    for s in sorted(js):
        paare.append((f"MwSt {s} % auf {de(js[s][0])} €", de(js[s][1]) + " €"))
    paare.append(("Rechnungsbetrag brutto", de(brutto) + " €"))
    y = summenblock(bl, 192, y + 6, paare, breite=85)
    bl.zeilen(18, y + 8, [f"Leistungsdatum: 05.12.2026. Bitte überweisen Sie den Betrag bis {dd('2026-12-21')}.",
                          "Speisen werden zum ermäßigten Steuersatz berechnet, Getränke und Personal zum Regelsteuersatz.",
                          f"Bankverbindung: VR-Bank, IBAN {iban_lesbar(lf['iban'])} · USt-IdNr. DE133224455"], "Helvetica", 8.5, 4.2)
    pdf = bl.fertig()
    an = f"Rechnung {nr}.pdf"
    mail(datei, "Partyservice Gruber <partyservice@metzgerei-gruber.example>", "Ihre Weihnachtsfeier am 5.12.",
         z_dez(8, 11, 2),
         "Liebe Familie Muster,\n\nvielen Dank, dass Sie wieder bei uns bestellt haben – wir hoffen, es hat allen "
         "geschmeckt! Anbei die Rechnung.\n\nHerzliche Grüße und schöne Feiertage\nIhre Familie Gruber\n",
         an=CHEF, anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-12", "gruber", "2026-12-21", "offen")],
             lieferantId="gruber",
             notiz="Zwei Steuersätze (7 % Speisen, 19 % Getränke/Personal). Leistungsdatum 05.12. → 2026-12. Mailtext ohne das "
                   "Wort „Rechnung“ im Betreff. Fällig „bis 21.12.2026“.")


def r020():
    """Würth – digitaler Kassenbon (Kleinbetragsrechnung, ohne Netto)."""
    datei = "020-wuerth-ebon-thekenverkauf.eml"
    pos = [("Holzbauschraube ASSY 6x120 100St", D("1"), D("21.95")),
           ("Montagekleber MK 310ml", D("3"), D("6.49")),
           ("Senkkopfbohrer HSS 3-tlg", D("1"), D("7.31"))]
    brutto = sum(r2(m * p) for _, m, p in pos)
    netto = r2(brutto / D("1.19"))
    ust = brutto - netto
    nr, rdat = "1142-271126-0388", "2026-11-27"
    bl = Blatt("eBon", "Kasse", seite=(80 * mm, 170 * mm))
    zeilen = ["      WÜRTH NIEDERLASSUNG", "        HAAR-GRONSDORF", "  Gronsdorfer Str. 20, 85540 Haar",
              "    USt-IdNr. DE146000111", "--------------------------------",
              f"Beleg-Nr. {nr}", f"Datum {dd(rdat)}   14:37  Kasse 2", "Kd-Nr. 21771904", "--------------------------------"]
    for b, m, p in pos:
        zeilen.append(b[:32])
        zeilen.append(f"  {m:g} x {de(p, False):>6}      {de(r2(m * p), False):>8} A")
    zeilen += ["--------------------------------", f"SUMME EUR             {de(brutto, False):>9}",
               "================================", f"Girocard              {de(brutto, False):>9}",
               "", f"A = 19% MwSt. enthalten  {de(ust, False):>7}", "", "Kleinbetragsrechnung gem. § 33 UStDV",
               "TSE-Signatur: hQ9b...e71", "Vielen Dank für Ihren Einkauf!"]
    y = 8
    for zl in zeilen:
        bl.t(4, y, zl, "Courier", 7.6)
        y += 3.6
    pdf = bl.fertig()
    an = f"eBon_{nr}.pdf"
    mail(datei, "Würth Niederlassung Haar <ebon@wuerth.example>", "Ihr digitaler Kassenbon", z_nov(27, 14, 39),
         "Vielen Dank für Ihren Einkauf in der Würth Niederlassung Haar-Gronsdorf.\n\n"
         "Ihren Kassenbon finden Sie als PDF im Anhang.\n\nIhr Würth-Team\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto, False), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "wuerth", "", "keine")],
             lieferantId="wuerth",
             notiz="Digitaler Kassenbon (Kleinbetragsrechnung ≤ 250 €) im Bon-Format: nur Bruttosumme und „19% MwSt. enthalten“, "
                   "kein Nettobetrag ausgewiesen (netto hier rechnerisch). Girocard bezahlt → zahlung keine. 27.11. → 2026-11.")


def r021():
    """Seefelder – Rechnung mit Skonto und ausgeschriebenem Datum."""
    datei = "021-seefelder-rechnung-skonto.eml"
    lf = L["seefelder"]
    pos = [("Blum Clip top Blumotion 110° Topfscharnier", D("40"), "Stk", D("4.12")),
           ("Blum Montageplatte Clip 0 mm", D("40"), "Stk", D("0.94")),
           ("Blum Legrabox pure M 500 mm, seidenweiß", D("6"), "Satz", D("48.70")),
           ("Griffleiste Alu eloxiert 1196 mm", D("6"), "Stk", D("16.80"))]
    werte = [r2(m * p) for _, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "RE 26-11873", "2026-12-01"
    bl = Blatt(f"Rechnung {nr}", "Seefelder")
    bl.t(18, 18, "Seefelder", "Helvetica-Bold", 18, farbe=HexColor("#8b0000"))
    bl.t(18, 23, "Beschläge für Handwerk und Industrie", "Helvetica", 8)
    anschrift(bl, 18, 45, "Seefelder Beschläge GmbH · Seestraße 12 · 82211 Herrsching", WIR)
    for i, (lab, val) in enumerate([("Rechnungs-Nr.", nr), ("Rechnungsdatum", dd(rdat, "lang")),
                                    ("Lieferschein", "LS 26-12011 vom 30.11.2026"), ("Ihre Kd.-Nr.", "33018"),
                                    ("Ihre Bestellung", "Küche Meyer / Hr. Muster")]):
        bl.t(110, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 90, "Rechnung", "Helvetica-Bold", 13)
    rows = [[b, f"{m:g}", e, de(p) + " €", de(w) + " €"] for (b, m, e, p), w in zip(pos, werte)]
    y = tabelle(bl, 18, 100, [90, 14, 14, 26, 30], "lrlrr", ["Artikel", "Menge", "ME", "Preis", "Summe"], rows)
    y = summenblock(bl, 192, y + 6, [("Warenwert", de(netto) + " €"), ("USt 19 %", de(ust) + " €"),
                                     ("Endsumme", de(brutto) + " €")])
    sk = r2(brutto * D("0.97"))
    bl.zeilen(18, y + 8, ["Lieferdatum = Leistungsdatum: 30.11.2026",
                          f"Zahlungsbedingungen: bis 15.12.2026 mit 3 % Skonto ({de(sk)} €) oder bis 31.12.2026 netto.",
                          f"Bankverbindung: IBAN {iban_lesbar(lf['iban'])}"], "Helvetica", 8.5, 4.4)
    fusszeile(bl, [["Seefelder Beschläge GmbH", "Seestraße 12, 82211 Herrsching", "HRB 77440 AG München"],
                   ["GF: Michael Seefelder", "USt-IdNr. DE188554433", ""], ["Tel. 08152 5550 0", "buchhaltung@seefelder.example", ""]])
    pdf = bl.fertig()
    an = "RE_26-11873.pdf"
    mail(datei, "Seefelder Buchhaltung <buchhaltung@seefelder.example>", "Rechnung RE 26-11873", z_dez(1, 15, 25),
         "Sehr geehrte Damen und Herren,\n\nanbei unsere Rechnung RE 26-11873.\n\nMit freundlichen Grüßen\n"
         "Seefelder Beschläge GmbH – Buchhaltung\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat, "lang"))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "seefelder", "2026-12-31", "offen")],
             lieferantId="seefelder",
             notiz="Datum „1. Dezember 2026“, Lieferdatum 30.11. → 2026-11. Skonto bis 15.12., netto bis 31.12. → faelligAm "
                   "31.12. (Skonto separat). Bestellbezug „Küche Meyer“ ist kein Kundenbezug der Mail.")


def r022():
    """Lackwerk Bergmann – Monatsabrechnung 11/26 (EDV-Ausdruck Courier)."""
    datei = "022-lackwerk-abrechnung-lieferungen-11-26.eml"
    lf = L["lackwerk"]
    pos = [("06.11.", "LS 48812", "Hydro-PU-Lack seidenmatt 10 l", D("2"), D("189.00")),
           ("06.11.", "LS 48812", "Härter HPU 1 l", D("2"), D("24.50")),
           ("19.11.", "LS 49177", "Hartwachsöl farblos 2,5 l", D("3"), D("61.80")),
           ("24.11.", "LS 49390", "Beize Nussbaum mittel 5 l", D("1"), D("47.20")),
           ("24.11.", "LS 49390", "Verdünnung V12 5 l", D("2"), D("19.90"))]
    werte = [r2(m * p) for *_, m, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "51388", "2026-12-02"
    bl = Blatt("Rechnung", "EDV")
    lines = ["LACKWERK BERGMANN GMBH          Farben Lacke Holzschutz",
             "Industriering 4  86899 Landsberg   Tel 08191 5550 20", "",
             "Schreinerei Muster GmbH", "Industriestrasse 14", "85540 Haar", "", "",
             f"RECHNUNG          Nr. {nr}        vom {dd(rdat, 'kurz')}", "",
             "Kunde: 1-0388     Abrechnung Ihrer Lieferungen im Monat 11/26", "",
             "DATUM  LIEFERSCHEIN ARTIKEL                       MENGE   EINZEL   GESAMT",
             "-" * 76]
    for (d_, ls, b, m, p), w in zip(pos, werte):
        lines.append(f"{d_:<7}{ls:<13}{b:<30}{m:>5g} {de(p, False):>8} {de(w, False):>8}")
    lines += ["-" * 76,
              f"{'NETTO':<58}{de(netto):>18}", f"{'MWST 19,00%':<58}{de(ust):>18}",
              f"{'RECHNUNGSBETRAG EUR':<58}{de(brutto):>18}", "=" * 76, "",
              "ZAHLUNG: 30 TAGE NETTO", f"BANK: {iban_lesbar(lf['iban'])}   USt-Id DE128877665"]
    y = 18
    for zl in lines:
        bl.t(14, y, zl, "Courier", 8.6)
        y += 4.1
    pdf = bl.fertig()
    an = "R51388.PDF"
    mail(datei, "rechnung@lackwerk-bergmann.example", "R51388", z_dez(2, 23, 55), "R51388 ANBEI\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat, "kurz"))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "lackwerk", plus(rdat, 30), "offen")],
             lieferantId="lackwerk",
             notiz="EDV-Ausdruck in Courier, Datum zweistellig „02.12.26“, Mail ohne Anrede (nur „R51388 ANBEI“), Absender ohne "
                   "Anzeigenamen. „Abrechnung Ihrer Lieferungen im Monat 11/26“ + Lieferscheindaten November → 2026-11. "
                   "30 Tage netto → 01.01.2027.")


def r023():
    """Zeller – Rechnung an fremde Firma adressiert, versehentlich an uns gesendet."""
    datei = "023-zeller-rechnung-an-andere-schreinerei.eml"
    lf = L["zeller"]
    pos = [("HW-Wendeplattenfräser Z2 D=20 NL=50", D("2"), D("118.00")),
           ("Wendeplatten 50x12x1,5 (10 Stk)", D("3"), D("38.40"))]
    werte = [r2(m * p) for _, m, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "ZW-264491", "2026-11-30"
    fremd = ["Schreinerei Holzmann GmbH", "z. Hd. Herrn Peter Holzmann", "Gewerbering 4", "85567 Grafing"]
    bl = Blatt(f"Rechnung {nr}", "Zeller ERP")
    bl.t(18, 18, "ZELLER", "Helvetica-Bold", 18)
    bl.t(58, 18, "Werkzeugtechnik", "Helvetica", 11)
    anschrift(bl, 18, 45, "Zeller Werkzeugtechnik GmbH · Schleifweg 7 · 89073 Ulm", fremd)
    for i, (lab, val) in enumerate([("Rechnung", nr), ("Datum", dd(rdat, "%Y-%m-%d")), ("Kunde", "K-77120"),
                                    ("Lieferdatum", "2026-11-27")]):
        bl.t(122, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 90, "Rechnung", "Helvetica-Bold", 13)
    rows = [[b, f"{m:g}", de(p), de(w)] for (b, m, p), w in zip(pos, werte)]
    y = tabelle(bl, 18, 100, [104, 16, 26, 28], "lrrr", ["Artikel", "Menge", "Preis EUR", "Betrag EUR"], rows)
    y = summenblock(bl, 192, y + 6, [("Netto", de(netto)), ("USt 19 %", de(ust)), ("Gesamtbetrag EUR", de(brutto))])
    bl.zeilen(18, y + 8, ["Zahlungsbedingung: 14 Tage ohne Abzug.", f"IBAN {iban_lesbar(lf['iban'])} · BIC SOLADES1ULM"],
              "Helvetica", 8.5, 4.4)
    pdf = bl.fertig()
    an = f"Rechnung_{nr}.pdf"
    mail(datei, "Zeller Werkzeugtechnik <rechnung@zeller-werkzeug.example>", f"Rechnung {nr}", z_nov(30, 16, 44),
         f"Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie die Rechnung {nr}.\n\nMit freundlichen Grüßen\n"
         "Zeller Werkzeugtechnik GmbH\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat, "%Y-%m-%d"), "Holzmann")
    erwartet(datei, "eingangsrechnung", False, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "zeller", plus(rdat, 14), "offen")],
             lieferantId="zeller",
             notiz="Bekannter Lieferant, aber Rechnung lautet auf „Schreinerei Holzmann GmbH, Grafing“ (fremde Kundennummer) – "
                   "Fehlversand. Ein sorgfältiger Mensch legt das nicht als eigene Eingangsrechnung ab → automatisch false "
                   "(Empfänger prüfen, Lieferant informieren). Belegfelder wie gedruckt; ISO-Datum 2026-11-30.")


def r024(orig):
    """Klöpfer – korrigierte Rechnung als Antwort, ersetzt 003."""
    datei = "024-kloepfer-korrigierte-rechnung-antwort.eml"
    lf = L["kloepfer"]
    pos = [("Dekorspanplatte U702 Kaschmirgrau 19 mm, 2800 x 2070", D("12"), "Stk", D("49.80")),
           ("ABS-Kante U702 23 x 2 mm", D("150"), "lfm", D("0.86")),
           ("Zuschnitt lt. Liste", D("1.5"), "Std", D("58.00"))]
    werte = [r2(m * p) for _, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "R-26-04533", "2026-12-01"
    bl = Blatt(f"Rechnung {nr}", "Klöpfer Holz")
    bl.kasten(0, 0, 210, 30, fuell=HexColor("#2e4a2e"), rand=False)
    bl.t(18, 16, "Klöpfer Holz", "Helvetica-Bold", 18, farbe=white)
    bl.t(18, 22, "Holzhandel seit 1952 · Platten · Massivholz · Kanten", "Helvetica", 8, farbe=white)
    anschrift(bl, 18, 48, "Klöpfer Holz GmbH & Co. KG · Am Holzplatz 9 · 85609 Aschheim", WIR)
    for i, (lab, val) in enumerate([("Rechnungs-Nr.:", nr), ("Datum:", dd(rdat)), ("Kunden-Nr.:", "K-10872"),
                                    ("Leistungsdatum:", "24.11.2026"), ("Bearbeiter:", "S. Wanninger")]):
        bl.t(130, 48 + i * 4.6, lab, "Helvetica", 9)
        bl.t(192, 48 + i * 4.6, val, "Helvetica", 9, "r")
    bl.t(18, 92, f"Rechnung {nr} (Korrektur)", "Helvetica-Bold", 13)
    bl.t(18, 99, f"Diese Rechnung ersetzt unsere Rechnung {orig['nr']} vom {dd(orig['datum'])}, die hiermit storniert ist.",
         "Helvetica", 9)
    rows = [[str(i + 1), b, f"{m:g}".replace(".", ","), e, de(p) + " €", de(w) + " €"]
            for i, ((b, m, e, p), w) in enumerate(zip(pos, werte))]
    y = tabelle(bl, 18, 110, [10, 86, 16, 12, 24, 26], "llrlrr",
                ["Pos", "Artikel", "Menge", "Einh.", "Einzelpreis", "Gesamt"], rows, kopffarbe=HexColor("#e5ece5"))
    y = summenblock(bl, 192, y + 6, [("Zwischensumme netto", de(netto) + " €"), ("zzgl. 19 % USt.", de(ust) + " €"),
                                     ("Rechnungsbetrag", de(brutto) + " €")])
    bl.zeilen(18, y + 8, [f"Zahlbar bis {dd(plus(rdat, 14))} ohne Abzug."], "Helvetica", 9, 4.4)
    fusszeile(bl, [["Klöpfer Holz GmbH & Co. KG", "Am Holzplatz 9, 85609 Aschheim", "AG München HRA 77102"],
                   ["Komplementärin: Klöpfer Verwaltungs GmbH", "GF Andreas Klöpfer", "USt-IdNr. DE811223344"],
                   ["Bankverbindung", f"IBAN {iban_lesbar(lf['iban'])}", "BIC DEUTDEMMXXX"]])
    pdf = bl.fertig()
    an = f"Rechnung_{nr}.pdf"
    mail(datei, "Silvia Wanninger <s.wanninger@kloepfer-holz.example>", f"AW: Ihre Rechnung {orig['nr']}",
         z_dez(1, 10, 18),
         "Hallo Herr Muster,\n\nwie besprochen nochmal die korrigierte Rechnung mit dem Objektpreis für die U702-Platten "
         "(49,80 statt 54,80). Die alte Rechnung bitte einfach wegwerfen.\n\nSorry für das Durcheinander!\n\n"
         "Freundliche Grüße\nSilvia Wanninger\nBuchhaltung\n\n"
         f"-----Ursprüngliche Nachricht-----\nVon: Max Muster <{CHEF}>\nGesendet: Freitag, 27. November 2026 08:02\n"
         f"An: rechnung@kloepfer-holz.example\nBetreff: AW: Ihre Rechnung {orig['nr']}\n\n"
         "Guten Morgen Frau Wanninger,\nbei den Platten war doch der Objektpreis von 49,80 vereinbart, auf der Rechnung "
         "stehen 54,80. Können Sie das bitte korrigieren?\nGruß Max Muster\n",
         an=CHEF, bezug="<003.20261125141200.abn@kloepfer-holz.example>", anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat), orig["nr"])
    erwartet(datei, "eingangsrechnung", False, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "kloepfer", plus(rdat, 14), "offen")],
             lieferantId="kloepfer",
             notiz="Antwort auf Rückfrage: korrigierte Rechnung mit NEUER Nummer, „ersetzt R-26-04471 vom 25.11.2026 … storniert“. "
                   "Neue Rechnung für sich plausibel, aber die alte (003) steht noch unter „Noch zu bezahlen“ – Doppelzahlung droht. "
                   "Ein Mensch würde die alte als storniert markieren → automatisch false. Leistungsdatum 24.11. → 2026-11.")


def r025(orig):
    """Kreuzer – korrigierte Rechnung mit GLEICHER Nummer (Dublette nach Nummer, anderer Betrag)."""
    datei = "025-kreuzer-korrigierte-fassung-gleiche-nummer.eml"
    lf = L["kreuzer"]
    pos = [("04.11.2026", "W-118833", "Stellung Abrollcontainer 10 m³ Altholz A I–III", D("1"), "Stk", D("95.00")),
           ("18.11.2026", "W-119207", "Abholung/Entleerung inkl. Transport", D("1"), "Stk", D("145.00")),
           ("18.11.2026", "W-119207", "Altholz A II, Verwertung", D("2.36"), "t", D("128.00")),
           ("27.11.2026", "W-119560", "Späne/Staub lose, Silofahrzeug", D("3.10"), "t", D("88.00"))]
    werte = [r2(m * p) for *_, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = orig["nr"], "2026-12-02"
    bl = Blatt(f"Rechnung {nr}", "Kreuzer")
    bl.t(18, 18, "KREUZER", "Helvetica-Bold", 18, farbe=HexColor("#2b7a0b"))
    bl.t(18, 23, "Entsorgung · Container · Recycling", "Helvetica", 8)
    bl.t(192, 18, "KORRIGIERTE FASSUNG", "Helvetica-Bold", 11, "r", farbe=HexColor("#b30000"))
    anschrift(bl, 18, 45, "Kreuzer Entsorgung GmbH · Am Wertstoffhof 1 · 85622 Feldkirchen", WIR)
    for i, (lab, val) in enumerate([("Rechnung Nr.", nr), ("Rechnungsdatum", dd(rdat)), ("Kunden-Nr.", "20.4417"),
                                    ("Leistungen vom", "04.11.2026 bis 27.11.2026")]):
        bl.t(118, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 88, "Rechnung", "Helvetica-Bold", 13)
    rows = [[a, b, c, f"{m:g}".replace(".", ","), e, de(p), de(w)] for (a, b, c, m, e, p), w in zip(pos, werte)]
    y = tabelle(bl, 18, 98, [20, 18, 66, 14, 10, 20, 26], "lllrlrr",
                ["Datum", "Wiegeschein", "Leistung", "Menge", "ME", "EP EUR", "Betrag EUR"], rows, z=7.8)
    y = summenblock(bl, 192, y + 6, [("Nettobetrag", de(netto)), ("19 % MwSt.", de(ust)),
                                     ("Gesamtbetrag EUR", de(brutto))])
    bl.zeilen(18, y + 8, ["Zahlbar innerhalb 14 Tagen ab Rechnungsdatum ohne Abzug.",
                          "Containermiete entfällt (Mietfreiheit lt. Rahmenvereinbarung)."], "Helvetica", 8.5, 4.2)
    fusszeile(bl, [["Kreuzer Entsorgung GmbH", "Am Wertstoffhof 1, 85622 Feldkirchen", "HRB 133221 AG München"],
                   ["Zertifizierter Entsorgungsfachbetrieb", "GF: Herbert Kreuzer", "USt-IdNr. DE129988776"],
                   ["Kreissparkasse", f"IBAN {iban_lesbar(lf['iban'])}", ""]])
    pdf = bl.fertig()
    an = f"Rechnung_{nr}_korr.pdf"
    mail(datei, "Daniela Ostler <abrechnung@kreuzer-entsorgung.example>", f"WG: Rechnung {nr} – Korrektur",
         z_dez(7, 13, 26),
         "Sehr geehrter Herr Muster,\n\nwie eben am Telefon besprochen nochmal die korrigierte Rechnung – die Containermiete "
         "ist rausgenommen, die fällt bei Ihnen laut Rahmenvertrag ja nicht an. Rechnungsnummer bleibt gleich.\n\n"
         "Mit freundlichen Grüßen\nDaniela Ostler\nAbrechnung\nKreuzer Entsorgung GmbH\n\n"
         f"-----Ursprüngliche Nachricht-----\nVon: abrechnung@kreuzer-entsorgung.example\nGesendet: Mittwoch, 2. Dezember 2026 10:03\n"
         f"Betreff: Rechnung {nr}\n\nanbei erhalten Sie unsere Rechnung für die Entsorgungsleistungen im November.\n",
         an=CHEF, bezug="<015.20261202100300.abn@kreuzer-entsorgung.example>", anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat), "KORRIGIERTE")
    erwartet(datei, "eingangsrechnung", False, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "kreuzer", plus(rdat, 14), "offen")],
             lieferantId="kreuzer", pruefGrundEnthaelt="Dublette",
             notiz="Korrigierte Fassung mit GLEICHER Nummer EN-26-03390 wie 015, anderer Betrag (ohne Containermiete). "
                   "Dublette nach Nummer + Lieferant, aber nicht identisch: nicht still verknüpfen, sondern prüfen und den "
                   "Betrag des bestehenden Belegs ersetzen → automatisch false, Prüfgrund Dublette. Leistungen 04.11.–27.11. → 2026-11.")


def r026():
    """Zeller – reguläre Rechnung mit ISO-Datumsformat und Skonto."""
    datei = "026-zeller-rechnung-fraeser-iso-datum.eml"
    lf = L["zeller"]
    pos = [("HW-Nutfräser Z2 D=8 NL=25 S=12", D("4"), D("39.90")),
           ("Diamant-Fügefräser Z3+3 D=100", D("1"), D("612.00")),
           ("Spannzange ER32 12 mm", D("2"), D("21.50"))]
    werte = [r2(m * p) for _, m, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "ZW-264417", "2026-11-26"
    bl = Blatt(f"Rechnung {nr}", "Zeller ERP")
    bl.t(18, 18, "ZELLER", "Helvetica-Bold", 18)
    bl.t(58, 18, "Werkzeugtechnik", "Helvetica", 11)
    anschrift(bl, 18, 45, "Zeller Werkzeugtechnik GmbH · Schleifweg 7 · 89073 Ulm", WIR)
    for i, (lab, val) in enumerate([("Rechnung", nr), ("Datum", dd(rdat, "%Y-%m-%d")), ("Kunde", "K-80455"),
                                    ("Lieferdatum", "2026-11-25"), ("Auftrag", "AB-26-8812")]):
        bl.t(122, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 90, "Rechnung", "Helvetica-Bold", 13)
    rows = [[b, f"{m:g}", de(p), de(w)] for (b, m, p), w in zip(pos, werte)]
    y = tabelle(bl, 18, 100, [104, 16, 26, 28], "lrrr", ["Artikel", "Menge", "Preis EUR", "Betrag EUR"], rows)
    y = summenblock(bl, 192, y + 6, [("Netto", de(netto)), ("USt 19 %", de(ust)), ("Gesamtbetrag EUR", de(brutto))])
    bl.zeilen(18, y + 8, ["Zahlungsbedingung: 10 Tage 2 % Skonto, 30 Tage netto.",
                          f"IBAN {iban_lesbar(lf['iban'])} · BIC SOLADES1ULM"], "Helvetica", 8.5, 4.4)
    pdf = bl.fertig()
    an = f"Rechnung_{nr}.pdf"
    mail(datei, "Zeller Werkzeugtechnik <rechnung@zeller-werkzeug.example>", f"Rechnung {nr}", z_nov(26, 16, 2),
         f"Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie die Rechnung {nr}.\n\nMit freundlichen Grüßen\n"
         "Zeller Werkzeugtechnik GmbH\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat, "%Y-%m-%d"))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "zeller", plus(rdat, 30), "offen")],
             lieferantId="zeller",
             notiz="ISO-Datumsformat 2026-11-26, Lieferdatum 2026-11-25 → 2026-11. 30 Tage netto → 26.12.")


def r027():
    """Würth eShop – Rechnung 'Leistungsdatum entspricht Rechnungsdatum'."""
    datei = "027-wuerth-eshop-rechnung.eml"
    lf = L["wuerth"]
    pos = [("0164 800 6", "Spanplattenschraube ASSY plus 4x40 TX", D("5"), "PAK", D("11.85")),
           ("0890 100 51", "Schleifscheibe Klett P180 D150", D("2"), "PAK", D("27.40")),
           ("0893 223 1", "PU-Schaum 2K 400ml", D("6"), "ST", D("13.95")),
           ("0715 51 0", "Bit-Box 32-tlg.", D("1"), "ST", D("24.90"))]
    werte = [r2(m * p) for _, _, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "4087712399", "2026-11-30"
    bl = Blatt("Rechnung", "eShop")
    bl.kasten(0, 0, 210, 14, fuell=HexColor("#cc0000"), rand=False)
    bl.t(18, 9.5, "WÜRTH", "Helvetica-Bold", 16, farbe=white)
    anschrift(bl, 18, 42, "Adolf Würth GmbH & Co. KG · 74650 Künzelsau", WIR)
    for i, (lab, val) in enumerate([("Rechnungsnummer", nr), ("Rechnungsdatum", dd(rdat)), ("Kundennummer", "21771904"),
                                    ("Bestellnummer eShop", "E-55120931"), ("Bestellt von", "Max Muster")]):
        bl.t(118, 38 + i * 4.3, lab, "Helvetica", 8)
        bl.t(192, 38 + i * 4.3, val, "Helvetica", 8, "r")
    bl.t(18, 84, "Rechnung", "Helvetica-Bold", 13)
    rows = [[a, b, f"{m:g}", e, de(p), de(w)] for (a, b, m, e, p), w in zip(pos, werte)]
    y = tabelle(bl, 18, 94, [24, 70, 12, 12, 24, 32], "llrlrr", ["Art.-Nr.", "Bezeichnung", "Menge", "VE", "Preis", "Wert EUR"],
                rows, z=8)
    y = summenblock(bl, 192, y + 6, [("Warenwert", de(netto)), ("MwSt 19 %", de(ust)), ("Rechnungsbetrag EUR", de(brutto))])
    bl.zeilen(18, y + 8, ["Leistungsdatum entspricht Rechnungsdatum.", "Zahlungsbedingung: 30 Tage netto.",
                          f"IBAN {iban_lesbar(lf['iban'])}"], "Helvetica", 8, 4)
    pdf = bl.fertig()
    an = f"Rechnung_{nr}.pdf"
    mail(datei, "Würth Rechnungsservice <rechnungen@wuerth.example>", f"Rechnung Nr. {nr}", z_nov(30, 22, 41),
         "Sehr geehrte Kundin, sehr geehrter Kunde,\n\nanbei erhalten Sie Ihre Rechnung zur eShop-Bestellung.\n\n"
         "Mit freundlichen Grüßen\nIhr Würth-Team\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "wuerth", plus(rdat, 30), "offen")],
             lieferantId="wuerth",
             notiz="„Leistungsdatum entspricht Rechnungsdatum“ 30.11. → 2026-11. 30 Tage → 30.12.")


def r028():
    """Spedition Lindner – Frachtrechnung mit mehreren Auftragsdaten (Sammel)."""
    datei = "028-lindner-frachtrechnung-kw47-48.eml"
    lf = L["lindner"]
    pos = [("17.11.2026", "Auftr. 77120", "Haar → Musterhaus Am Anger, Haar (Stadtverkehr)", D("85.00")),
           ("24.11.2026", "Auftr. 77391", "Haar → Waldstraße 18, Ottobrunn, inkl. Tragehilfe", D("165.00")),
           ("26.11.2026", "Auftr. 77455", "Aschheim (Klöpfer) → Haar, Plattenabholung", D("110.00")),
           ("", "", "Dieselzuschlag 8,5 %", r2(D("360.00") * D("0.085")))]
    js, netto, ust, brutto = rechne([(p, 19) for *_, p in pos])
    nr, rdat = "LT-2612-0104", "2026-12-01"
    bl = Blatt("Frachtrechnung", "Lindner")
    bl.t(18, 18, "Spedition Lindner GmbH", "Helvetica-Bold", 15)
    bl.t(18, 23, "Nahverkehr · Baustellenlogistik · Lagerung", "Helvetica", 8)
    anschrift(bl, 18, 45, "Spedition Lindner GmbH · Logistikpark 3 · 85551 Kirchheim", WIR)
    for i, (lab, val) in enumerate([("Frachtrechnung", nr), ("Datum", dd(rdat)), ("Kunde", "4410"),
                                    ("Zeitraum", "KW 47/48")]):
        bl.t(122, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 86, "Frachtrechnung", "Helvetica-Bold", 13)
    rows = [[a, b, c, de(p)] for a, b, c, p in pos]
    y = tabelle(bl, 18, 96, [22, 24, 98, 30], "lllr", ["Datum", "Auftrag", "Relation", "Netto EUR"], rows)
    y = summenblock(bl, 192, y + 6, [("Summe netto", de(netto)), ("MwSt 19 %", de(ust)), ("Gesamt EUR", de(brutto))])
    bl.zeilen(18, y + 8, ["Zahlbar ohne Abzug bis 15.12.2026.", "Es gelten die ADSp 2017.",
                          f"Bankverbindung: IBAN {iban_lesbar(lf['iban'])}"], "Helvetica", 8.5, 4.2)
    pdf = bl.fertig()
    an = f"{nr}.pdf"
    mail(datei, "Lindner Buchhaltung <buchhaltung@lindner-logistik.example>", "Frachtrechnung KW 47/48",
         z_dez(1, 12, 0),
         "Hallo,\n\nanbei die Frachtrechnung für die Touren der letzten zwei Wochen.\n\nGruß\nBuchhaltung Lindner\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", nr, rdat, brutto, netto, "2026-11", "lindner", "2026-12-15", "offen")],
             lieferantId="lindner",
             notiz="Frachtrechnung mit Auftragsdaten 17.11.–26.11. (Zeitraum nur als „KW 47/48“): Positionsdaten → 2026-11. "
                   "Projektadressen in Positionen, kein Kundenbezug der Mail. Fällig 15.12.")


# =========================================================================================================
# 2. E-RECHNUNGEN 029–032
# =========================================================================================================
WIR_X = {"name": "Schreinerei Muster GmbH", "strasse": "Industriestraße 14", "plz": "85540", "ort": "Haar",
         "mail": INFO, "ustid": "DE312345678"}


def e029():
    datei = "029-kessler-xrechnung-cii.eml"
    lf = L["kessler"]
    d = {"nummer": "RE2611-04412", "datum": "2026-11-27", "liefer": "2026-11-26", "faellig": "2026-12-11",
         "bedingung": "Zahlbar innerhalb 14 Tagen ohne Abzug",
         "verk": {"name": "Beschlag-Union Kessler GmbH", "strasse": "Gewerbepark Nord 22", "plz": "85748",
                  "ort": "Garching", "mail": "rechnung@kessler-beschlag.example", "ustid": "DE276554433"},
         "kaeufer": WIR_X, "kaeuferref": "44190",
         "zeilen": [("Schubkastensystem Doppelwand 450 mm anthrazit", "8", "C62", "36.20", 19),
                    ("Möbelgriff Edelstahl 160 mm", "24", "H87", "4.15", 19),
                    ("Topfband 110° mit Dämpfung", "50", "H87", "2.68", 19)],
         "iban": lf["iban"]}
    xml, netto, ust, brutto = cii(d)
    an = "XRechnung_RE2611-04412.xml"
    mail(datei, "Kessler Belegversand <rechnung@kessler-beschlag.example>", "XRechnung RE2611-04412",
         z_nov(27, 6, 5),
         "Sehr geehrte Kundin, sehr geehrter Kunde,\n\nanbei erhalten Sie Ihre Rechnung im Format XRechnung (CII).\n"
         "Eine Visualisierung können Sie mit jedem XRechnung-Viewer erzeugen.\n\nBeschlag-Union Kessler GmbH\n",
         anhaenge=[(an, xml, "application/xml")])
    pruefe_text(datei, an, d["nummer"], f"{brutto:.2f}", "20261127")
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", d["nummer"], d["datum"], brutto, netto, "2026-11", "kessler", d["faellig"], "offen")],
             lieferantId="kessler",
             notiz="Reine XRechnung 3.0 (CII) als einziges Attachment, kein PDF. Lieferdatum 26.11. → 2026-11; DueDate 11.12.")


def e030():
    datei = "030-schaerfdienst-xrechnung-ubl-november.eml"
    lf = L["schaerfdienst"]
    d = {"nummer": "SD-2026-1371", "datum": "2026-12-02", "faellig": "2026-12-12", "periode": ("2026-11-01", "2026-11-30"),
         "bedingung": "Rein netto binnen 10 Tagen", "notiz": "Monatsabrechnung Schärfdienst November",
         "verk": {"name": "Schärfdienst Huber", "strasse": "Mühlweg 3", "plz": "85567", "ort": "Grafing",
                  "mail": "buero@schaerfdienst-huber.example", "ustid": "DE277001882"},
         "kaeufer": WIR_X,
         "zeilen": [("Kreissägeblatt HW D=300 schärfen", "6", "H87", "14.50", 19),
                    ("Hobelmesser 410 mm schärfen", "4", "H87", "9.80", 19),
                    ("Fräser Profil schärfen", "3", "H87", "18.00", 19),
                    ("Abhol- und Bringservice", "2", "H87", "12.00", 19)],
         "iban": lf["iban"]}
    xml, netto, ust, brutto = ubl(d)
    an = "SD-2026-1371.xml"
    mail(datei, "Schärfdienst Huber <buero@schaerfdienst-huber.example>", "Rechnung Nov. als E-Rechnung",
         z_dez(2, 18, 30),
         "Hallo zusammen,\n\nab jetzt kommen unsere Rechnungen als E-Rechnung (XRechnung). Anbei die für November.\n"
         "Falls Ihr Programm das nicht lesen kann, bitte kurz melden.\n\nGrüße\nGabi Huber\n",
         anhaenge=[(an, xml, "application/xml")])
    pruefe_text(datei, an, d["nummer"], f"{brutto:.2f}", d["datum"])
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", d["nummer"], d["datum"], brutto, netto, "2026-11", "schaerfdienst", d["faellig"], "offen")],
             lieferantId="schaerfdienst",
             notiz="XRechnung UBL mit InvoicePeriod 01.11.–30.11. → 2026-11 (Quelle E-Rechnung). Mailtext enthält eine Bitte "
                   "um Rückmeldung nur für den Fehlerfall – keine Antwort nötig.")


def e031():
    datei = "031-roggemann-zugferd-pdf.eml"
    lf = L["roggemann"]
    zeilen = [("Innentür Weißlack CPL 860x1985 inkl. Zarge", "4", "H87", "238.00", 19),
              ("Drückergarnitur Edelstahl Rosette", "4", "H87", "29.50", 19),
              ("Anlieferung Baustelle", "1", "C62", "65.00", 19)]
    d = {"nummer": "6100533", "datum": "2026-12-03", "liefer": "2026-12-02", "faellig": "2026-12-17",
         "bedingung": "14 Tage netto", "profil": "urn:cen.eu:en16931:2017",
         "verk": {"name": "Roggemann Holzhandel GmbH", "strasse": "Hafenstraße 40", "plz": "28217", "ort": "Bremen",
                  "mail": "rechnung@roggemann.example", "ustid": "DE114433221"},
         "kaeufer": WIR_X, "zeilen": zeilen, "iban": lf["iban"]}
    xml, netto, ust, brutto = cii(d)
    bl = Blatt(f"Rechnung {d['nummer']}", "Roggemann ERP")
    bl.t(192, 18, "Roggemann", "Times-Bold", 22, "r")
    bl.t(192, 24, "Türen · Platten · Massivholz", "Times-Italic", 9, "r")
    anschrift(bl, 18, 45, "Roggemann Holzhandel GmbH · Hafenstraße 40 · 28217 Bremen", WIR, "Times-Roman", 10.5)
    for i, (lab, val) in enumerate([("Rechnung Nr.", d["nummer"]), ("Rechnungsdatum", dd(d["datum"])),
                                    ("Lieferdatum", dd(d["liefer"])), ("Kundennummer", "200877"),
                                    ("Kommission", "Brandl / Waldstraße 18")]):
        bl.t(118, 45 + i * 4.6, lab, "Times-Roman", 10)
        bl.t(192, 45 + i * 4.6, val, "Times-Roman", 10, "r")
    bl.t(18, 90, "Rechnung", "Times-Bold", 14)
    rows = [[b, m, de(D(p)), de(r2(D(m) * D(p)))] for b, m, _, p, _ in zeilen]
    y = tabelle(bl, 18, 100, [104, 14, 26, 30], "lrrr", ["Artikel", "Menge", "Preis EUR", "Betrag EUR"], rows,
                "Times-Roman", "Times-Bold", 10, 5.4)
    y = summenblock(bl, 192, y + 6, [("Nettobetrag", de(netto)), ("Umsatzsteuer 19 %", de(ust)),
                                     ("Rechnungsbetrag EUR", de(brutto))], "Times-Roman", "Times-Bold", 10.5)
    bl.zeilen(18, y + 8, ["Zahlungsbedingung: 14 Tage netto.", f"Bremer Bank · IBAN {iban_lesbar(lf['iban'])}",
                          "Diese Rechnung enthält strukturierte Daten nach ZUGFeRD 2.3 / Factur-X (EN 16931)."],
              "Times-Roman", 10, 4.8)
    pdf = pdf_mit_anhang(bl.fertig(), "factur-x.xml", xml)
    an = f"Rechnung_{d['nummer']}.pdf"
    mail(datei, "Roggemann Rechnungswesen <rechnung@roggemann.example>", f"Rechnung {d['nummer']}", z_dez(3, 7, 45),
         "Sehr geehrte Damen und Herren,\n\nanbei Ihre Rechnung als ZUGFeRD-PDF.\n\nMit freundlichen Grüßen\n"
         "Roggemann Holzhandel GmbH\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, d["nummer"], de(brutto), dd(d["datum"]))
    erwartet(datei, "eingangsrechnung", True, 1,
             [beleg("Rechnung", d["nummer"], d["datum"], brutto, netto, "2026-12", "roggemann", d["faellig"], "offen")],
             lieferantId="roggemann",
             notiz="ZUGFeRD/Factur-X: PDF mit eingebetteter factur-x.xml, PDF und XML stimmen überein. Lieferdatum 02.12. → "
                   "2026-12. Kommission „Brandl / Waldstraße 18“ ist kein Kundenbezug der Mail.")


def e032():
    datei = "032-seefelder-pdf-und-cii-betrag-weicht-ab.eml"
    lf = L["seefelder"]
    zeilen = [("Blum Legrabox pure C 500 mm, edelstahl", "12", "H87", "88.50", 19),
              ("Blum Tip-On Blumotion Set", "12", "H87", "16.50", 19)]
    d = {"nummer": "RE 26-12091", "datum": "2026-12-09", "liefer": "2026-12-08", "faellig": "2026-12-23",
         "bedingung": "14 Tage netto",
         "verk": {"name": "Seefelder Beschläge GmbH", "strasse": "Seestraße 12", "plz": "82211", "ort": "Herrsching",
                  "mail": "buchhaltung@seefelder.example", "ustid": "DE188554433"},
         "kaeufer": WIR_X, "zeilen": zeilen, "iban": lf["iban"]}
    xml, netto, ust, brutto = cii(d)            # XML ohne Projektrabatt
    rabatt = r2(netto * D("0.05"))
    p_netto = netto - rabatt
    _, p_netto, p_ust, p_brutto = rechne([(p_netto, 19)])
    bl = Blatt(f"Rechnung {d['nummer']}", "Seefelder")
    bl.t(18, 18, "Seefelder", "Helvetica-Bold", 18, farbe=HexColor("#8b0000"))
    bl.t(18, 23, "Beschläge für Handwerk und Industrie", "Helvetica", 8)
    anschrift(bl, 18, 45, "Seefelder Beschläge GmbH · Seestraße 12 · 82211 Herrsching", WIR)
    for i, (lab, val) in enumerate([("Rechnungs-Nr.", d["nummer"]), ("Rechnungsdatum", dd(d["datum"], "lang")),
                                    ("Lieferschein", "LS 26-12230 vom 08.12.2026"), ("Ihre Kd.-Nr.", "33018")]):
        bl.t(110, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Helvetica", 8.5, "r")
    bl.t(18, 90, "Rechnung", "Helvetica-Bold", 13)
    rows = [[b, m, "Stk", de(D(p)) + " €", de(r2(D(m) * D(p))) + " €"] for b, m, _, p, _ in zeilen]
    rows.append(["abzgl. Projektrabatt 5 %", "", "", "", "-" + de(rabatt) + " €"])
    y = tabelle(bl, 18, 100, [90, 14, 14, 26, 30], "lrlrr", ["Artikel", "Menge", "ME", "Preis", "Summe"], rows)
    y = summenblock(bl, 192, y + 6, [("Warenwert", de(p_netto) + " €"), ("USt 19 %", de(p_ust) + " €"),
                                     ("Endsumme", de(p_brutto) + " €")])
    bl.zeilen(18, y + 8, ["Lieferdatum = Leistungsdatum: 08.12.2026", "Zahlungsbedingungen: 14 Tage netto.",
                          f"Bankverbindung: IBAN {iban_lesbar(lf['iban'])}"], "Helvetica", 8.5, 4.4)
    pdf = bl.fertig()
    an1, an2 = "RE_26-12091.pdf", "RE_26-12091_xrechnung.xml"
    mail(datei, "Seefelder Buchhaltung <buchhaltung@seefelder.example>", "Rechnung RE 26-12091", z_dez(9, 15, 5),
         "Sehr geehrte Damen und Herren,\n\nanbei unsere Rechnung RE 26-12091 als PDF sowie als XRechnung.\n\n"
         "Mit freundlichen Grüßen\nSeefelder Beschläge GmbH – Buchhaltung\n",
         anhaenge=[(an1, pdf, "application/pdf"), (an2, xml, "application/xml")])
    pruefe_text(datei, an1, d["nummer"], de(p_brutto), dd(d["datum"], "lang"))
    pruefe_text(datei, an2, d["nummer"], f"{brutto:.2f}")
    erwartet(datei, "eingangsrechnung", False, 2,
             [beleg("Rechnung", d["nummer"], d["datum"], brutto, netto, "2026-12", "seefelder", d["faellig"], "offen")],
             lieferantId="seefelder",
             notiz=f"PDF und XRechnung (CII) als zwei Anhänge derselben Rechnung. Sichtbares PDF mit 5 % Projektrabatt "
                   f"{de(p_brutto)} €, XML ohne Rabatt {de(brutto)} € → Widerspruch, automatisch false. Belegwerte aus dem XML "
                   f"(rechtlich maßgeblich, E-Rechnung zuerst); ein Mensch klärt den Betrag. Lieferdatum 08.12. → 2026-12.")


# =========================================================================================================
# 3. SCANS 033–034
# =========================================================================================================
def s033():
    datei = "033-lindner-scan-bildpdf-expressfahrt.eml"
    lf = L["lindner"]
    js, netto, ust, brutto = rechne([(D("180.00"), 19)])
    nr = "LT-2612-0144"
    zeilen = [("Spedition Lindner GmbH", 30, True), "Logistikpark 3 · 85551 Kirchheim", "", "",
              "Schreinerei Muster GmbH", "Industriestraße 14", "85540 Haar", "",
              ("RECHNUNG", 30, True), f"Rechnungs-Nr.: {nr}", "Datum: 03.12.2026", "Leistungsdatum: 02.12.2026", "",
              "Expressfahrt Sprinter Haar → Praxis Dr. Lehner, Haar", "Wartezeit 30 Min.", "",
              f"Netto                      {de(netto)} EUR", f"MwSt 19 %                   {de(ust)} EUR",
              (f"Gesamtbetrag             {de(brutto)} EUR", 24, True), "",
              "Zahlbar innerhalb 14 Tagen ohne Abzug.", f"IBAN {iban_lesbar(lf['iban'])}"]
    img = papierbild(zeilen, 33, winkel=-1.1)
    b = io.BytesIO()
    img.convert("L").save(b, "JPEG", quality=55)
    bl2 = Blatt("Scan_20261204_083112", "Canon iR-ADV")
    bl2.c.drawImage(ImageReader(io.BytesIO(b.getvalue())), 6 * mm, 16 * mm, 198 * mm, 275 * mm)
    pdf = bl2.fertig()
    an = "Scan_20261204_083112.pdf"
    mail(datei, "Lindner Buchhaltung <buchhaltung@lindner-logistik.example>", "Scan", z_dez(4, 8, 31),
         "Gesendet von Canon iR-ADV C3530 (Lindner Büro)\nDatei: Scan_20261204_083112.pdf\n",
         anhaenge=[(an, pdf, "application/pdf")])
    erwartet(datei, "eingangsrechnung", False, 1,
             [beleg("Rechnung", nr, "2026-12-03", brutto, netto, "2026-12", "lindner", "2026-12-17", "offen")],
             lieferantId="lindner", ohneKi=False,
             notiz="Bild-PDF aus dem Bürokopierer ohne Textebene, Betreff nur „Scan“, Mailtext vom Gerät. Ohne KI nicht lesbar "
                   "→ pruefen. Mit KI: Rechnung 03.12., Leistungsdatum 02.12. → 2026-12, 14 Tage → 17.12.")


def s034():
    datei = "034-danner-foto-notdiensteinsatz.eml"
    pos = [("Anfahrt Notdienst pauschal", D("1"), D("89.00")), ("Arbeitszeit Monteur", D("2.5"), D("78.00")),
           ("Keilriemen SPA 1250", D("2"), D("17.60")), ("Sicherungsrelais", D("1"), D("34.90"))]
    werte = [r2(m * p) for _, m, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr = "N-4471"
    zeilen = [("Maschinenservice Danner", 26, True), "Werkstraße 5 · 85464 Finsing · Tel. 08121 5550 900", "",
              ("Arbeitsbericht / Rechnung  Nr. N-4471", 24, True), "Kunde: Schreinerei Muster, Haar",
              "Maschine: Breitbandschleifmaschine", "Datum: 05.12.2026 (Samstag, Notdienst)", ""]
    for (b, m, p), w in zip(pos, werte):
        zeilen.append(f"{b:<30} {m:g} x {de(p)}   = {de(w)}")
    zeilen += ["", f"Summe netto {de(netto)}   MwSt 19% {de(ust)}", (f"Gesamt EUR {de(brutto)}", 26, True), "",
               "zahlbar 14 Tage nach Rechnungsdatum", "", "Unterschrift Kunde:            Monteur: T. Wild"]
    img = papierbild(zeilen, 34, groesse=(1000, 1300), winkel=3.5, z=23, grau=228,
                     hand=[(560, 1150, "M. Muster"), (80, 940, "erl. 05.12.")])
    daten = jpeg(img, 58)
    an = "IMG_20261205_161422.jpg"
    mail(datei, "Tobias Wild <t.wild@danner-maschinenservice.example>", "Bericht Samstag", z_dez(6, 9, 15),
         "Hallo Herr Muster,\n\nanbei der Bericht vom Samstag mit Rechnung, Original kommt per Post.\n"
         "Der Riemen an der Schleifmaschine sollte in den nächsten Wochen komplett getauscht werden.\n\n"
         "Gruß Tobias Wild\nServicetechniker\n\nGesendet von meinem Samsung Galaxy\n",
         an=CHEF, anhaenge=[(an, daten, "image/jpeg")])
    erwartet(datei, "eingangsrechnung", False, 1,
             [beleg("Rechnung", nr, "2026-12-05", brutto, netto, "2026-12", "danner", plus("2026-12-05", 14), "offen")],
             lieferantId="danner", ohneKi=False,
             notiz="Handyfoto (JPEG, schräg) eines vor Ort ausgefüllten Arbeitsberichts mit Rechnungsfunktion. Ohne KI nicht "
                   "lesbar → pruefen. Handschriftliches „erl. 05.12.“ bezieht sich auf den Auftrag, nicht auf Zahlung → "
                   "zahlung offen, 14 Tage → 19.12. Absender ist Mitarbeiter der Lieferanten-Domain.")


# =========================================================================================================
# 4. KUNDENANFRAGEN 035–042
# =========================================================================================================
def a035():
    datei = "035-anfrage-einbauschrank-dachschraege.eml"
    mail(datei, "Sophie Lindqvist <sophie.lindqvist@mail.example>", "Anfrage Einbauschrank unter Dachschräge",
         z_nov(20, 21, 33),
         "Sehr geehrte Damen und Herren,\n\nwir sind vor kurzem in eine Dachgeschosswohnung in Haar (Leibstraße) gezogen "
         "und hätten gerne für das Schlafzimmer einen Einbauschrank unter der Dachschräge. Die Wand ist ca. 4,20 m lang, "
         "Kniestock 1,10 m, die Schräge hat etwa 35 Grad.\n\nIdeal wären Schiebetüren oder Klappen, weiß lackiert, innen "
         "Kleiderstange und ein paar Schubladen. Könnten Sie zum Ausmessen vorbeikommen und uns ein Angebot machen? Ein "
         "grober Preisrahmen vorab würde uns schon helfen.\n\nWir sind abends ab 18 Uhr und samstags gut erreichbar, "
         "Telefon 0176 5550 3821.\n\nViele Grüße\nSophie Lindqvist\n")
    erwartet(datei, "kundenanfrage", True, 0, kundeId="", antwortNoetig=True,
             notiz="Klassische Neuanfrage einer unbekannten Privatperson mit Maßen und Rückrufbitte.")


def a036():
    datei = "036-kontaktformular-website-kueche.eml"
    text = ("Neue Nachricht über das Kontaktformular auf www.schreinerei-muster.example\n\n"
            "Name: Dragan Petrović\nE-Mail: d.petrovic@post.example\nTelefon: 0151 5550 7781\nPLZ/Ort: 85521 Ottobrunn\n"
            "Interesse an: Küche\nGewünschter Zeitraum: Frühjahr 2027\n\nNachricht:\nhallo, wir bauen gerade um und "
            "suchen jemanden der uns eine küche mit insel macht. eiche furnier oder massiv, geräte haben wir teils schon. "
            "budget so um die 25-30k. könnt ihr euch das mal anschauen?\n\n"
            "Datenschutzerklärung akzeptiert: ja\n--\nDiese E-Mail wurde vom Kontaktformular gesendet (WordPress).\n")
    mail(datei, "Website Schreinerei Muster <wordpress@schreinerei-muster.example>",
         "[Schreinerei Muster] Neue Anfrage: Küche", z_nov(21, 10, 7), text, antwort_an="d.petrovic@post.example")
    erwartet(datei, "kundenanfrage", True, 0, kundeId="", antwortNoetig=True,
             notiz="Kontaktformular der eigenen Website (Absender eigene Domain, Reply-To Interessent), Feldliste, "
                   "Kleinschreibung. Kein bekannter Kunde.")


def a037():
    datei = "037-architekten-anfrage-kita-moebel-lv.eml"
    bl = Blatt("LV Kita", "AVA")
    bl.t(18, 20, "Hofmann + Stein Architekten PartG mbB", "Helvetica-Bold", 11)
    bl.t(18, 28, "Leistungsverzeichnis (Auszug) – Kinderhaus Sonnenschein, Haar – Los 4 Schreinerarbeiten", "Helvetica-Bold", 10)
    rows = [["04.01.0010", "Garderobenbank mit Fächern, MDF lackiert, L=2400", "3", "Stk"],
            ["04.01.0020", "Wickelkommode mit Treppe, HPL-belegt", "2", "Stk"],
            ["04.01.0030", "Einbauschrank Personalraum, raumhoch, B=3100", "1", "Stk"],
            ["04.01.0040", "Fensterbänke Multiplex Birke, T=350", "14", "lfm"],
            ["04.01.0050", "Spielpodest zweistufig mit Schubkästen", "1", "Stk"]]
    tabelle(bl, 18, 40, [26, 110, 16, 16], "llrl", ["OZ", "Kurztext", "Menge", "ME"], rows)
    bl.zeilen(18, 80, ["Ausführung: KW 14–16/2027 · Angebotsabgabe bis 15.01.2027", "Einheitspreise netto in EUR angeben."],
              "Helvetica", 9, 4.6)
    pdf = bl.fertig()
    mail(datei, "Johanna Stein <buero@hofmann-stein.example>", "Preisanfrage Los 4 Schreiner – Kinderhaus Sonnenschein",
         z_nov(24, 9, 41),
         "Liebe Frau Muster, lieber Herr Muster,\n\nnach der guten Zusammenarbeit an der Wohnanlage Isarauen möchten wir Sie "
         "gerne für ein neues Projekt anfragen: Umbau des Kinderhauses Sonnenschein in Haar, Los 4 Schreinerarbeiten "
         "(Garderoben, Wickelkommoden, Einbauschrank, Fensterbänke, Podest).\n\nDas LV als Auszug hängt an, die GAEB-Datei "
         "schicke ich gerne nach. Angebotsabgabe bis 15.01.2027, Ausführung voraussichtlich April 2027.\n\n"
         "Hätten Sie Interesse und Kapazität? Kurze Rückmeldung wäre nett.\n\nHerzliche Grüße\nJohanna Stein\n"
         "Hofmann + Stein Architekten PartG mbB · Isartorplatz 8 · 80331 München\n",
         anhaenge=[("LV_Los4_Schreiner_Auszug.pdf", pdf, "application/pdf")])
    erwartet(datei, "kundenanfrage", True, 1, kundeId="k5", antwortNoetig=True, klasseErlaubt=["kunde"],
             notiz="Bestandskundin (Architekturbüro) fragt ein NEUES Projekt an (LV-Auszug als PDF). Ermessen: kunde erlaubt, "
                   "Entscheidung kundenanfrage (neuer Vorgang, Angebot gefordert).")


def a038():
    datei = "038-vogl-anfrage-kueche-nach-messe.eml"
    mail(datei, "Katharina Vogl <katharina.vogl@mail.example>", "Küche – wir hatten auf der Messe gesprochen",
         z_nov(26, 19, 12),
         "Hallo Herr Muster,\n\nwir hatten uns auf der Wohnmesse in Riem kurz an Ihrem Stand unterhalten (Küche in "
         "grifflos, Fronten in Eiche hell). Wir haben jetzt den Grundriss vom Architekten und würden gerne einen Termin "
         "ausmachen, damit Sie sich die Situation vor Ort anschauen.\n\nDie Küche ist ca. 3,80 x 2,60 m, L-Form, Fenster "
         "an der kurzen Seite. Wäre ein Termin vor Weihnachten noch möglich?\n\nLiebe Grüße\nKatharina Vogl\n"
         "Ingelsberger Weg 6, Zorneding\n")
    erwartet(datei, "kundenanfrage", True, 0, kundeId="k16", antwortNoetig=True,
             notiz="Neuer Stammdaten-Kontakt k16 (Messekontakt), erste konkrete Anfrage mit Terminwunsch.")


def a039():
    datei = "039-baeckerei-schmid-anfrage-verkaufstheke.eml"
    mail(datei, "Thomas Schmid <info@baeckerei-schmid.example>", "Neue Theke für unsere Filiale",
         z_dez(1, 6, 48),
         "Grüß Gott,\n\nwir planen für unsere Filiale in der Hauptstraße einen Umbau im Februar (Betriebsferien "
         "16.–28.02.). Die alte Verkaufstheke soll raus, neu brauchen wir:\n\n- Verkaufstheke ca. 5 m mit Aufsatz für "
         "Brotregale\n- Rückwandregal für Brot, Beleuchtung integriert\n- kleine Sitzecke mit Bank für 6 Personen\n\n"
         "Kühltheke liefert der Kältetechniker. Können Sie uns dafür ein Angebot machen? Pläne vom Ladenbauer haben "
         "wir keine, wir bräuchten also auch Planung.\n\nMit freundlichen Grüßen\nThomas Schmid\nBäckerei Schmid GmbH · "
         "Hauptstraße 31 · 85540 Haar\n")
    erwartet(datei, "kundenanfrage", True, 0, kundeId="k17", antwortNoetig=True,
             notiz="Gewerbekunde k17 (neu in Stammdaten), Ladenbau-Anfrage mit Liste.")


def a040():
    datei = "040-portal-auftrag-in-ihrer-naehe.eml"
    html = ("<html><body style='font-family:Arial'><h2>Neuer Auftrag in Ihrer Nähe</h2>"
            "<p><b>Treppe mit Holzstufen verkleiden</b><br>85540 Haar · ca. 6 km entfernt · Zeitraum: flexibel</p>"
            "<p>„Betontreppe 14 Stufen, gerade, soll mit Eiche-Stufen belegt werden. Setzstufen weiß.“</p>"
            "<p><a href='https://www.handwerkerportal.example/auftrag/88123'>Jetzt Auftrag ansehen</a> – Kontaktdaten "
            "freischalten für 9 Credits</p><p style='font-size:10px'>Sie erhalten diese Nachricht, weil Sie als "
            "Fachbetrieb registriert sind. Benachrichtigungen verwalten.</p></body></html>")
    mail(datei, "Handwerkerportal <auftraege@handwerkerportal.example>", "Neuer Auftrag: Treppe mit Holzstufen verkleiden (Haar)",
         z_dez(2, 12, 2),
         "Neuer Auftrag in Ihrer Nähe\n\nTreppe mit Holzstufen verkleiden\n85540 Haar · ca. 6 km entfernt · Zeitraum: flexibel\n\n"
         "„Betontreppe 14 Stufen, gerade, soll mit Eiche-Stufen belegt werden. Setzstufen weiß.“\n\n"
         "Jetzt Auftrag ansehen: https://www.handwerkerportal.example/auftrag/88123\nKontaktdaten freischalten für 9 Credits\n\n"
         "Sie erhalten diese Nachricht, weil Sie als Fachbetrieb registriert sind.\n",
         html=html, kopf={"List-Unsubscribe": "<https://www.handwerkerportal.example/abmelden?u=4471>",
                          "Precedence": "bulk"})
    erwartet(datei, "kundenanfrage", True, 0, kundeId="", antwortNoetig=False, klasseErlaubt=["werbung"],
             notiz="Auftragsvermittlungsportal: echte Endkundenanfrage, aber als Massenmail mit List-Unsubscribe; Antwort nur "
                   "über das Portal (Credits) möglich, Mail selbst nicht beantwortbar → antwortNoetig false. Ermessen: werbung "
                   "erlaubt, Entscheidung kundenanfrage (konkretes Projekt in der Nähe).")


def a041():
    datei = "041-kurzanfrage-treppe-handy.eml"
    mail(datei, "Benedikt <bene.hu@mail.example>", "Treppe", z_dez(6, 22, 47),
         "Hi, macht ihr auch Treppen? Altbau, Wendeltreppe Holz, knarzt und ein paar Stufen sind durch. "
         "Reparieren oder neu, was meint ihr. Bild kann ich schicken. Gruß Bene\n\nVon meinem iPhone gesendet\n")
    erwartet(datei, "kundenanfrage", True, 0, kundeId="", antwortNoetig=True, ohneKi=False,
             notiz="Sehr kurze, umgangssprachliche Anfrage vom Handy ohne typische Schlagworte (kein „Angebot/Anfrage“).")


def a042():
    datei = "042-anfrage-englisch-wardrobe.eml"
    mail(datei, "James O'Connor <james.oconnor@mail.example>", "Built-in wardrobe – quote?", z_dez(8, 18, 20),
         "Hello,\n\nI found your workshop on Google Maps. We recently moved to Vaterstetten and are looking for a carpenter "
         "to build a built-in wardrobe in our bedroom (wall approx. 3.5 m wide, 2.6 m ceiling height), white lacquered "
         "doors, ideally with soft-close.\n\nWould you be able to come by for measurements and give us a quote? My German "
         "is basic, but my wife speaks German fluently (phone 0160 5550 2244).\n\nKind regards,\nJames O'Connor\n")
    erwartet(datei, "kundenanfrage", True, 0, kundeId="", antwortNoetig=True, ohneKi=False,
             notiz="Englischsprachige Neuanfrage; deutsche Schlagworte fehlen.")


# =========================================================================================================
# 5. LAUFENDE KUNDENMAILS 043–048
# =========================================================================================================
def k043():
    datei = "043-meyer-kueche-montagetermin-verschieben.eml"
    mail(datei, "Sabine Meyer <s.meyer@post.example>", "AW: Montage Küche 2026-034", z_nov(30, 7, 58),
         "Guten Morgen Herr Muster,\n\nleider ist bei uns der Fliesenleger noch nicht fertig, er braucht bis 11.12. "
         "Können wir die Küchenmontage vom 9.12. auf die Woche danach schieben, am besten ab 14.12.? Die Elektriker "
         "kommen am 12.\n\nTut mir leid für die Umstände!\nSabine Meyer\n\n"
         "> Am 20.11.2026 schrieb Max Muster:\n> Liebe Frau Meyer, wie besprochen planen wir die Montage am 9. und 10.12. ...\n",
         bezug="<kueche-meyer-20261120@schreinerei-muster.example>")
    erwartet(datei, "kunde", True, 0, kundeId="k2", antwortNoetig=True,
             notiz="Terminverschiebung zu laufendem Projekt p2 (Projektnummer im Betreff), Antwort mit Zitat.")


def k044():
    datei = "044-isarbau-planstand-index-c.eml"
    bl = Blatt("Plan", "CAD")
    bl.kasten(15, 15, 180, 250)
    bl.t(20, 25, "Musterhaus Am Anger – Innenausbau – Grundriss EG", "Helvetica-Bold", 11)
    bl.kasten(40, 60, 120, 80)
    bl.t(100, 100, "Küche / Essen", "Helvetica", 9, "c")
    bl.t(100, 160, "Garderobe Diele: Nischenmaß neu 1.985 statt 2.010", "Helvetica", 9, "c")
    bl.t(20, 255, "Planstand: Index C vom 30.11.2026 · Änderung: Nische Garderobe, Türanschlag WC", "Helvetica", 8)
    pdf = bl.fertig()
    mail(datei, "Martin Obermüller <projekte@isarbau.example>", "Musterhaus Am Anger – Pläne Index C",
         z_dez(1, 8, 12),
         "Hallo Herr Muster,\n\nanbei die aktualisierten Pläne Index C fürs Musterhaus. Wichtig für Sie: die Nische "
         "der Garderobe in der Diele ist 25 mm schmaler geworden (1.985 statt 2.010), Türanschlag WC jetzt links.\n\n"
         "Bitte kurz bestätigen, dass Sie das in der Fertigung noch berücksichtigen können.\n\nGruß\nMartin Obermüller\n"
         "Bauleitung · Isarbau GmbH\n",
         anhaenge=[("MH-AmAnger_Grundriss_EG_IndexC.pdf", pdf, "application/pdf")])
    erwartet(datei, "kunde", True, 1, kundeId="k12", antwortNoetig=True,
             notiz="Bauleitung des Gewerbekunden schickt Planänderung zum laufenden Projekt p10, bittet um Bestätigung.")


def k045():
    datei = "045-kinderhaus-auftrag-unterschrieben.eml"
    bl = Blatt("Angebot unterschrieben", "Scan")
    bl.t(18, 20, "Schreinerei Muster GmbH – Angebot A-2026-0198", "Helvetica-Bold", 12)
    bl.zeilen(18, 32, ["Kinderhaus Sonnenschein e.V., Jagdfeldring 12, 85540 Haar",
                       "Garderobenanlage Gruppenraum Igel, Eiche Multiplex, mit Sitzbank und Fächern",
                       "Angebotssumme netto 6.840,00 EUR zzgl. 19 % USt.", "",
                       "Auftrag erteilt:  Haar, 03.12.2026     gez. B. Haas (Vorstand)"], "Helvetica", 10, 6)
    bl.hand(110, 62, "B. Haas", 4, 16)
    pdf = bl.fertig()
    mail(datei, "Birgit Haas <leitung@kinderhaus-sonnenschein.example>", "Angebot Garderobe – Auftrag",
         z_dez(3, 14, 30),
         "Sehr geehrter Herr Muster,\n\nder Vorstand hat gestern zugestimmt. Anbei das unterschriebene Angebot zurück. "
         "Schön wäre die Montage in den Faschingsferien, da ist das Haus geschlossen. Bitte schicken Sie uns eine "
         "Auftragsbestätigung mit Termin.\n\nViele Grüße\nBirgit Haas\nLeitung Kinderhaus Sonnenschein e.V.\n",
         anhaenge=[("Angebot_A-2026-0198_unterschrieben.pdf", pdf, "application/pdf")])
    erwartet(datei, "kunde", True, 1, kundeId="k18", antwortNoetig=True,
             notiz="Neuer Stammdaten-Kunde k18 erteilt Auftrag (unterschriebenes Angebot als PDF, Beträge im PDF sind kein "
                   "Eingangsbeleg). Bittet um Auftragsbestätigung.")


def k046():
    datei = "046-fink-farbmuster-entscheidung.eml"
    mail(datei, "Robert Fink <robert.fink@web.example>", "Re: Muster Garderobe", z_dez(4, 20, 5),
         "Hallo Herr Muster,\n\ndanke für die Muster! Wir haben uns für Eiche geölt entschieden, die weiße Variante "
         "war uns zu kalt. Die Griffe lieber in Schwarz matt.\n\nWann würden Sie zum genauen Aufmaß kommen? Unter der "
         "Woche geht nur ab 17 Uhr.\n\nBeste Grüße\nRobert Fink\n\n> Sehr geehrter Herr Fink, anbei wie besprochen ...\n",
         bezug="<muster-fink-20261128@schreinerei-muster.example>")
    erwartet(datei, "kunde", True, 0, kundeId="k19", antwortNoetig=True,
             notiz="Neuer Stammdaten-Kunde k19: Entscheidung zu Mustern und Frage nach Aufmaßtermin.")


def k047():
    datei = "047-hausverwaltung-mieter-informiert.eml"
    mail(datei, "Wolfgang Brandl <verwaltung@hv-brandl.example>", "Waldstraße 18 – Türen 2. OG", z_dez(7, 11, 40),
         "Sehr geehrter Herr Muster,\n\nzur Info: die Mieter im 2. OG (Fam. Novak und Hr. Albers) sind informiert, dass "
         "Ihre Monteure am Mittwoch, 9.12., ab 7:30 Uhr die Innentüren tauschen. Schlüssel liegen beim Hausmeister "
         "Hr. Ilić (EG links).\n\nMit freundlichen Grüßen\nWolfgang Brandl\nHausverwaltung Brandl GmbH\n")
    erwartet(datei, "kunde", True, 0, kundeId="k6", antwortNoetig=False,
             notiz="Reine Information zum laufenden Projekt p4 (Montage), keine Frage → keine Antwort nötig.")


def k048():
    datei = "048-cafe-rosenthal-rueckfrage-angebot.eml"
    mail(datei, "Lena Rosenthal <info@cafe-rosenthal.example>", "Angebot Thekenverkleidung – kurze Frage",
         z_dez(9, 15, 17),
         "Hallo Herr Muster,\n\nvielen Dank für das Angebot zur Thekenverkleidung. Zwei Fragen noch:\n"
         "1. Ist bei Position 3 (LED-Profil) der Trafo mit drin?\n2. Was würde es kosten, wenn wir statt Eiche "
         "Räuchereiche nehmen?\n\nWenn das passt, würden wir gerne im Januar starten.\n\nLiebe Grüße\nLena Rosenthal\n"
         "Café Rosenthal · Kirchplatz 1 · Haar\n")
    erwartet(datei, "kunde", True, 0, kundeId="k8", antwortNoetig=True, klasseErlaubt=["kundenanfrage"],
             notiz="Rückfrage zum bestehenden Angebot (Projekt p6, Status Angebot). Ermessen: kundenanfrage erlaubt, "
                   "Entscheidung kunde (laufender Vorgang).")


# =========================================================================================================
# 6. REKLAMATIONEN 049–052
# =========================================================================================================
def rk049():
    datei = "049-meier-schranktuer-haengt-foto.eml"
    mail(datei, "Thomas Meier <thomas.meier@mail.example>", "Einbauschrank – Tür hängt runter", z_nov(22, 17, 3),
         "Hallo Herr Muster,\n\nbeim Einbauschrank im Dachgeschoss hängt seit ein paar Tagen die rechte Tür vorne "
         "ca. 5 mm runter und schleift unten am Boden. Man sieht auch schon einen Kratzer. Foto anbei.\n\n"
         "Können Sie bitte jemanden vorbeischicken? Der Schrank ist ja noch kein Jahr alt.\n\nGruß\nThomas Meier\n",
         anhaenge=[("IMG_3381.jpg", foto_moebel(49), "image/jpeg")])
    erwartet(datei, "reklamation", True, 1, kundeId="k1", antwortNoetig=True,
             notiz="Mangelmeldung zu abgeschlossenem Projekt p1 mit Foto (JPEG ist kein Beleg).")


def rk050():
    datei = "050-kanzlei-seidl-maengelruege-frist.eml"
    mail(datei, "Dr. Florian Seidl <kanzlei@seidl-recht.example>", "Mängelrüge – Büroeinrichtung (Ihr Auftrag 2026-022)",
         z_dez(2, 16, 25),
         "Sehr geehrte Damen und Herren,\n\nhiermit zeigen wir folgende Mängel an der von Ihnen gelieferten und montierten "
         "Büroeinrichtung an:\n\n1. Die Schubkästen des Rollcontainers in Büro 2 lassen sich nur schwer schließen und "
         "springen wieder auf.\n2. An der Empfangstheke löst sich die Umleimerkante an der Ecke links (ca. 15 cm).\n\n"
         "Wir fordern Sie auf, die Mängel bis zum 18.12.2026 zu beseitigen. Bitte stimmen Sie einen Termin mit unserem "
         "Sekretariat ab (Fr. Gruber, 089 5550 1010).\n\nMit freundlichen Grüßen\nDr. Florian Seidl\nRechtsanwalt\n")
    erwartet(datei, "reklamation", True, 0, kundeId="k10", antwortNoetig=True,
             notiz="Förmliche Mängelrüge mit Fristsetzung, Kanzlei-Kunde.")


def rk051():
    datei = "051-maier-sideboard-helle-ringe.eml"
    mail(datei, "Klaus Maier <klaus.maier@web.example>", "Sideboard", z_dez(5, 10, 14),
         "Servus Herr Muster,\n\nauf dem Eichen-Sideboard sind jetzt zwei helle Ringe, wo eine Vase stand, und die "
         "Oberfläche fühlt sich da ganz rau an. Wir haben eigentlich nichts Besonderes gemacht, nur feucht abgewischt. "
         "Ist das normal bei geölt? Kann man da was machen oder muss das neu?\n\nSchöne Grüße\nKlaus Maier\n")
    erwartet(datei, "reklamation", True, 0, kundeId="k3", antwortNoetig=True, ohneKi=False, klasseErlaubt=["kunde"],
             notiz="Oberflächenschaden am Möbel aus abgeschlossenem Projekt p5, ohne Reizworte (kein „Mangel/Reklamation“), "
                   "halb als Pflegefrage formuliert. Ermessen: kunde erlaubt, Entscheidung reklamation (Schaden, „muss das neu?“).")


def rk052():
    datei = "052-physio-aigner-kante-loest-sich.eml"
    mail(datei, "Markus Aigner <empfang@physio-aigner.example>", "Reklamation Empfangstresen", z_dez(9, 8, 2),
         "Guten Morgen,\n\nan unserem Empfangstresen löst sich die Kante an der Arbeitsplatte, inzwischen ca. 30 cm, und "
         "die Mitarbeiterinnen bleiben mit der Kleidung hängen. Bitte um kurzfristige Nachbesserung, wir haben "
         "Patientenbetrieb Mo–Fr 7–20 Uhr, am besten Samstag.\n\nMarkus Aigner\nPhysiotherapie Aigner GmbH\n")
    erwartet(datei, "reklamation", True, 0, kundeId="k14", antwortNoetig=True,
             notiz="Ausdrückliche Reklamation eines Gewerbekunden.")


# =========================================================================================================
# 7. MAHNUNGEN 053–055
# =========================================================================================================
def m053():
    datei = "053-wagner-zahlungserinnerung-oktober.eml"
    mail(datei, "Kanzlei Wagner & Partner <kanzlei@stb-wagner.example>", "Zahlungserinnerung Rechnung 2026/1203",
         z_nov(23, 9, 5),
         "Sehr geehrter Herr Muster,\n\nsicher ist es Ihrer Aufmerksamkeit entgangen: Unsere Rechnung 2026/1203 vom "
         "30.10.2026 über 512,26 EUR ist noch offen. Wir bitten um Ausgleich bis zum 04.12.2026.\n\n"
         "Sollten Sie inzwischen gezahlt haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.\n\n"
         "Mit freundlichen Grüßen\ni. A. Corinna Lechner\nWagner & Partner mbB Steuerberater\n")
    erwartet(datei, "mahnung", True, 0, lieferantId="wagner", antwortNoetig=False,
             notiz="Höfliche Zahlungserinnerung ohne Anhang (bekannter Lieferant). Kein Beleg.")


def m054():
    datei = "054-ostermaier-1-mahnung-pdf.eml"
    lf = L["ostermaier"]
    js, netto, ust, brutto = rechne([(D("612.40"), 19)])
    nr, mdat = "MA-2026-01522", "2026-12-07"
    bl = Blatt("Mahnung", "SAP")
    bl.t(18, 18, "OSTERMAIER", "Helvetica-Bold", 20, farbe=HexColor("#7a4a1d"))
    anschrift(bl, 18, 45, "Holzhandel Ostermaier KG · Sägewerkstraße 3 · 83607 Holzkirchen", WIR)
    for i, (lab, val) in enumerate([("Mahnung", nr), ("Datum", dd(mdat)), ("Kunden-Nr.", "0000231877"), ("Mahnstufe", "1")]):
        bl.t(122, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Courier", 8.5, "r")
    bl.t(18, 86, "1. MAHNUNG", "Helvetica-Bold", 13)
    bl.t(18, 93, "Bei Durchsicht unserer Konten haben wir festgestellt, dass folgender Posten noch offen ist:", "Helvetica", 9)
    tabelle(bl, 18, 103, [30, 26, 30, 30, 30, 28], "llrrrr",
            ["Rechnung", "Datum", "Lieferdatum", "Netto", "Brutto", "Offen EUR"],
            [["90398811", "29.10.2026", "28.10.2026", de(netto), de(brutto), de(brutto)]])
    bl.zeilen(18, 125, [f"Offener Betrag gesamt: {de(brutto)} EUR",
                        "Bitte überweisen Sie den Betrag bis spätestens 17.12.2026.",
                        f"IBAN {iban_lesbar(lf['iban'])} · Verwendungszweck: 0000231877 / 90398811"], "Helvetica", 9, 4.6)
    pdf = bl.fertig()
    an = f"Mahnung_{nr}.pdf"
    mail(datei, "Holzhandel Ostermaier KG <rechnung@ostermaier-holz.example>", "Mahnung 0000231877", z_dez(7, 5, 12),
         "Sehr geehrte Damen und Herren,\n\nim Anhang erhalten Sie ein Schreiben unserer Debitorenbuchhaltung.\n\n"
         "Bitte antworten Sie nicht auf diese automatisch erzeugte E-Mail.\n\nHolzhandel Ostermaier KG\n",
         anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(mdat))
    erwartet(datei, "mahnung", True, 1,
             [beleg("Mahnung", nr, mdat, brutto, netto, "2026-10", "ostermaier", "2026-12-17", "keine")],
             lieferantId="ostermaier",
             notiz="SAP-Mahnung (Stufe 1) als PDF zu Rechnung 90398811 vom 29.10. (Lieferdatum 28.10. → Ablage 2026-10 wie die "
                   "Ursprungsrechnung). Beleg art Mahnung, zahlung keine, Frist 17.12.")


def m055():
    datei = "055-telenetz-ruecklastschrift-zahlungserinnerung.eml"
    mail(datei, "TeleNetz Forderungsmanagement <rechnung@telenetz.example>",
         "Ihre Zahlung konnte nicht eingezogen werden – Kundennummer 880 1744 291", z_dez(9, 4, 10),
         "Guten Tag,\n\nleider konnten wir den Betrag für Ihre Rechnung vom 03.11.2026 nicht von Ihrem Konto abbuchen. "
         "Ihre Bank hat die Lastschrift zurückgegeben (Grund: Konto erloschen/IBAN fehlerhaft).\n\n"
         "Offener Betrag: 157,26 €\nRücklastschriftgebühr: 3,50 €\nGesamt: 160,76 €\n\n"
         "Bitte überweisen Sie den Betrag bis zum 19.12.2026 und prüfen Sie Ihre Bankverbindung im Kundencenter.\n\n"
         "Freundliche Grüße\nIhre TeleNetz\n")
    erwartet(datei, "mahnung", True, 0, lieferantId="telenetz", antwortNoetig=False, klasseErlaubt=["zahlung"],
             notiz="Zahlungserinnerung nach Rücklastschrift (bekannter Lieferant). Ermessen: zahlung erlaubt (Bankrückgabe), "
                   "Entscheidung mahnung (Zahlungsaufforderung mit Frist).")


# =========================================================================================================
# 8. ZAHLUNGEN 056–058
# =========================================================================================================
def z056():
    datei = "056-isarbau-zahlungsavis.eml"
    mail(datei, "Isarbau GmbH Kreditoren <kreditoren@isarbau.example>", "Zahlungsavis 2026-12-03 / Lieferant 77810",
         z_dez(3, 10, 0),
         "Zahlungsavis\n\nSehr geehrte Damen und Herren,\n\nwir haben heute folgende Zahlung zu Ihren Gunsten veranlasst:\n\n"
         "Belegnr.        Belegdatum   Betrag EUR   Skonto EUR   Zahlbetrag EUR\n"
         "AR-2026-0412    13.11.2026    9.520,00       190,40        9.329,60\n"
         "AR-2026-0431    20.11.2026    2.380,00         0,00        2.380,00\n"
         "--------------------------------------------------------------------\n"
         "Summe                                                     11.709,60\n\n"
         "Valuta: 04.12.2026 · Ihre IBAN: DE.. .. 4305\n\nMit freundlichen Grüßen\nIsarbau GmbH – Kreditorenbuchhaltung\n"
         "Diese Nachricht wurde maschinell erstellt.\n")
    erwartet(datei, "zahlung", True, 0, kundeId="k12", antwortNoetig=False,
             notiz="Zahlungsavis eines Gewerbekunden (Absender kreditoren@ seiner bekannten Domain) zu unseren "
                   "Ausgangsrechnungen; Tabelle mit Skonto. Kein Eingangsbeleg.")


def z057():
    datei = "057-bank-eingang-gutschrift-benachrichtigung.eml"
    mail(datei, "Sparkasse Musterland <benachrichtigung@sparkasse-musterland.example>", "Kontobenachrichtigung: Zahlungseingang",
         z_dez(4, 6, 15),
         "Guten Tag,\n\nauf Ihrem Konto DE.. .. 4305 (Geschäftsgirokonto) ist ein Zahlungseingang verbucht worden:\n\n"
         "Betrag: 11.709,60 EUR\nAuftraggeber: ISARBAU GMBH\nVerwendungszweck: AR-2026-0412 AR-2026-0431\n"
         "Buchungstag: 04.12.2026\n\nDiese Benachrichtigung haben Sie im Online-Banking eingerichtet. "
         "Bitte antworten Sie nicht auf diese E-Mail.\n\nIhre Sparkasse\n",
         kopf={"Auto-Submitted": "auto-generated"})
    erwartet(datei, "zahlung", True, 0, kundeId="", antwortNoetig=False, klasseErlaubt=["sonstiges"],
             notiz="Bankbenachrichtigung über Zahlungseingang (auto-generated). Ermessen: sonstiges (Bank) erlaubt, "
                   "Entscheidung zahlung. Kein Kundenbezug über Absender (Name nur im Text).")


def z058():
    datei = "058-kraus-anzahlung-ueberwiesen.eml"
    mail(datei, "Andrea Kraus <andrea.kraus@post.example>", "Anzahlung Bad", z_dez(8, 12, 33),
         "Hallo Herr Muster,\n\nnur kurz zur Info: die Anzahlung über 1.500 € für die Badmöbel habe ich heute überwiesen.\n\n"
         "Liebe Grüße\nAndrea Kraus\n")
    erwartet(datei, "zahlung", True, 0, kundeId="k11", antwortNoetig=False, klasseErlaubt=["kunde"],
             notiz="Kundin meldet Anzahlung. Ermessen: kunde erlaubt, Entscheidung zahlung. Reine Info → keine Antwort nötig.")


# =========================================================================================================
# 9. LIEFERANTEN SONSTIGES 059–064
# =========================================================================================================
def l059():
    datei = "059-ostermaier-lieferavis-lieferschein.eml"
    bl = Blatt("Lieferschein", "SAP")
    bl.t(18, 18, "OSTERMAIER", "Helvetica-Bold", 20, farbe=HexColor("#7a4a1d"))
    anschrift(bl, 18, 45, "Holzhandel Ostermaier KG · Sägewerkstraße 3 · 83607 Holzkirchen", WIR)
    for i, (lab, val) in enumerate([("Lieferschein", "80332407"), ("Datum", "07.12.2026"), ("Kunden-Nr.", "0000231877"),
                                    ("Liefertermin", "08.12.2026 vormittags"), ("Tour", "Süd-Ost 3")]):
        bl.t(122, 45 + i * 4.4, lab, "Helvetica", 8.5)
        bl.t(192, 45 + i * 4.4, val, "Courier", 8.5, "r")
    bl.t(18, 88, "LIEFERSCHEIN", "Helvetica-Bold", 13)
    tabelle(bl, 18, 98, [14, 22, 100, 20, 18], "llllr", ["Pos.", "Material", "Bezeichnung", "Menge", "ME"],
            [["10", "1004711", "Spanplatte roh P2 19mm 2800x2070", "12,000", "ST"],
             ["20", "3511020", "Multiplex Birke BB/BB 18mm 2500x1250", "6,000", "ST"]])
    bl.t(18, 130, "Ware erhalten: ____________________   Datum/Unterschrift", "Helvetica", 9)
    pdf = bl.fertig()
    mail(datei, "Holzhandel Ostermaier KG <versand@ostermaier-holz.example>", "Lieferavis 80332407 – Anlieferung 08.12.",
         z_dez(7, 16, 0),
         "Sehr geehrte Damen und Herren,\n\nIhre Lieferung 80332407 wird am 08.12.2026 vormittags angeliefert. "
         "Den Lieferschein finden Sie im Anhang.\n\nHolzhandel Ostermaier KG – Versand\n",
         anhaenge=[("LS_80332407.pdf", pdf, "application/pdf")])
    erwartet(datei, "lieferschein", True, 1, lieferantId="ostermaier",
             notiz="Lieferavis mit Lieferschein-PDF (ohne Preise).")


def l060():
    datei = "060-roggemann-auftragsbestaetigung.eml"
    bl = Blatt("Auftragsbestätigung", "Roggemann ERP")
    bl.t(192, 18, "Roggemann", "Times-Bold", 22, "r")
    anschrift(bl, 18, 45, "Roggemann Holzhandel GmbH · Hafenstraße 40 · 28217 Bremen", WIR, "Times-Roman", 10.5)
    bl.t(18, 85, "Auftragsbestätigung AB 7104471", "Times-Bold", 14)
    bl.zeilen(18, 95, ["Datum: 24.11.2026 · Ihre Bestellung vom 23.11.2026 (Hr. Muster, tel.)",
                       "Liefertermin: KW 50/2026 (voraussichtlich 09.12.2026)", ""], "Times-Roman", 10.5, 5)
    tabelle(bl, 18, 112, [100, 16, 28, 30], "lrrr", ["Artikel", "Menge", "Preis EUR", "Betrag EUR"],
            [["Innentür Weißlack CPL 860x1985 inkl. Zarge", "4", "238,00", "952,00"],
             ["Drückergarnitur Edelstahl Rosette", "4", "29,50", "118,00"]], "Times-Roman", "Times-Bold", 10, 5.4)
    bl.zeilen(18, 135, ["Auftragswert netto 1.070,00 EUR zzgl. USt.", "Bitte prüfen Sie diese Bestätigung. "
                        "Abweichungen bitte innerhalb von 2 Werktagen melden."], "Times-Roman", 10, 5)
    pdf = bl.fertig()
    mail(datei, "Roggemann Auftragsbearbeitung <ab@roggemann.example>", "Auftragsbestätigung AB 7104471",
         z_nov(24, 11, 30),
         "Sehr geehrte Damen und Herren,\n\nvielen Dank für Ihren Auftrag. Anbei unsere Auftragsbestätigung.\n\n"
         "Mit freundlichen Grüßen\nRoggemann Holzhandel GmbH – Auftragsbearbeitung\n",
         anhaenge=[("AB_7104471.pdf", pdf, "application/pdf")])
    erwartet(datei, "auftragsbestaetigung", True, 1, lieferantId="roggemann",
             notiz="Auftragsbestätigung mit Preisen und Auftragswert – kein Rechnungsbeleg.")


def l061():
    datei = "061-kessler-angebot-schubkastensysteme.eml"
    bl = Blatt("Angebot", "Kessler ERP")
    bl.t(18, 18, "BESCHLAG-UNION KESSLER", "Helvetica-Bold", 15)
    anschrift(bl, 18, 45, "Beschlag-Union Kessler GmbH · Gewerbepark Nord 22 · 85748 Garching", WIR)
    bl.t(18, 88, "Angebot AN-26-3318 vom 25.11.2026 · gültig bis 31.01.2027", "Helvetica-Bold", 11)
    tabelle(bl, 18, 98, [100, 16, 28, 30], "lrrr", ["Artikel", "Menge", "Preis", "Betrag"],
            [["Schubkastensystem Doppelwand 500 mm, weiß, Projektpreis", "60", "31,90", "1.914,00"],
             ["Tip-On Blumotion", "60", "14,20", "852,00"]])
    bl.t(18, 120, "Angebotssumme netto 2.766,00 EUR. Lieferzeit ca. 10 Arbeitstage.", "Helvetica", 9)
    pdf = bl.fertig()
    mail(datei, "Stefan Brückl <s.brueckl@kessler-beschlag.example>", "Ihre Anfrage Schubkästen Wohnanlage Isarauen",
         z_nov(25, 15, 51),
         "Hallo Herr Muster,\n\nwie gewünscht unser Projektangebot für die 60 Schubkästen. Bei Bestellung bis Jahresende "
         "halten wir den Preis bis Ende Januar.\n\nViele Grüße\nStefan Brückl\nAußendienst\nBeschlag-Union Kessler GmbH\n",
         an=CHEF, anhaenge=[("Angebot_AN-26-3318.pdf", pdf, "application/pdf")])
    erwartet(datei, "lieferantenangebot", True, 1, lieferantId="kessler",
             notiz="Projektangebot eines Lieferanten auf unsere Anfrage. Projektname im Betreff ist kein Kundenbezug.")


def l062():
    datei = "062-energie-isartal-preisanpassung-2027.eml"
    bl = Blatt("Preisanpassung", "Energie Isartal")
    bl.t(18, 18, "energie isartal", "Helvetica-Bold", 17, farbe=HexColor("#0b6e4f"))
    anschrift(bl, 18, 45, "Energie Isartal GmbH · Postfach 1120 · 82041 Oberhaching", WIR)
    bl.t(18, 85, "Mitteilung über die Anpassung Ihrer Strompreise zum 01.01.2027", "Helvetica-Bold", 11)
    bl.zeilen(18, 95, ["Vertragskonto 300 117 445", "",
                       "Arbeitspreis HT bisher 24,61 ct/kWh – neu 23,95 ct/kWh (netto)",
                       "Arbeitspreis NT bisher 19,87 ct/kWh – neu 19,40 ct/kWh (netto)",
                       "Grundpreis unverändert 14,90 EUR/Monat (netto)", "",
                       "Ihre monatlichen Abschläge passen wir automatisch an. Sie haben ein Sonderkündigungsrecht."],
              "Helvetica", 9.5, 5)
    pdf = bl.fertig()
    mail(datei, "Energie Isartal Kundenservice <kundenservice@energie-isartal.example>",
         "Wichtige Information zu Ihrem Vertrag", z_nov(20, 14, 0),
         "Sehr geehrte Damen und Herren,\n\nzum 1. Januar 2027 ändern sich Ihre Strompreise. Alle Details finden Sie im "
         "beigefügten Schreiben.\n\nIhre Energie Isartal\n",
         anhaenge=[("Preisanpassung_2027_300117445.pdf", pdf, "application/pdf")])
    erwartet(datei, "lieferant", True, 1, lieferantId="energie", klasseErlaubt=["sonstiges"],
             notiz="Preisänderungsmitteilung des Versorgers (keine Rechnung, Beträge nur ct/kWh). Ermessen: sonstiges erlaubt.")


def l063():
    datei = "063-seefelder-betriebsferien-weihnachten.eml"
    mail(datei, "Seefelder Beschläge <info@seefelder.example>", "Unsere Öffnungszeiten zwischen den Jahren",
         z_dez(1, 9, 0),
         "Liebe Kundinnen und Kunden,\n\nunser Lager und Verkauf bleiben vom 24.12.2026 bis 06.01.2027 geschlossen. "
         "Bestellungen, die bis 17.12. um 12 Uhr eingehen, liefern wir noch vor Weihnachten aus.\n\n"
         "Wir danken für die gute Zusammenarbeit und wünschen frohe Festtage!\n\nIhr Team von Seefelder Beschläge\n")
    erwartet(datei, "lieferant", True, 0, lieferantId="seefelder", klasseErlaubt=["werbung"],
             notiz="Rundschreiben eines bekannten Lieferanten (Betriebsferien) ohne Abmelde-Kopf. Ermessen: werbung erlaubt; "
                   "Schutzregel: bekannter Lieferant nicht ohne Prüfung werbung → Entscheidung lieferant.")


def l064():
    datei = "064-toolhaus-versandbestaetigung.eml"
    html = ("<html><body style='font-family:Arial'><h2 style='color:#e85d04'>Toolhaus24</h2>"
            "<p>Hallo Max Muster,</p><p>gute Nachrichten: Deine Bestellung <b>TH-77312981</b> ist unterwegs.</p>"
            "<p>DHL Sendungsnummer: 00340434161112399001<br>Voraussichtliche Zustellung: Mi, 09.12.2026</p>"
            "<p>Die Rechnung erhältst du separat, sobald alle Artikel versendet sind.</p></body></html>")
    mail(datei, "Toolhaus24 <noreply@shop.toolhaus24.example>", "Deine Bestellung TH-77312981 ist unterwegs",
         z_dez(8, 7, 31),
         "Hallo Max Muster,\n\ngute Nachrichten: Deine Bestellung TH-77312981 ist unterwegs.\n\n"
         "DHL Sendungsnummer: 00340434161112399001\nVoraussichtliche Zustellung: Mi, 09.12.2026\n\n"
         "Die Rechnung erhältst du separat, sobald alle Artikel versendet sind.\n",
         html=html, an=CHEF)
    erwartet(datei, "lieferschein", True, 0, lieferantId="toolhaus", klasseErlaubt=["lieferant"],
             notiz="Versandbestätigung des Online-Shops ohne Anhang; „Rechnung … separat“ darf nicht zur Rechnung führen. "
                   "Ermessen: lieferant erlaubt.")


# =========================================================================================================
# 10. SONSTIGES 065–067
# =========================================================================================================
def so065():
    datei = "065-bg-holz-metall-lohnnachweis.eml"
    mail(datei, "BG Holz und Metall <service@bghm-portal.example>", "Erinnerung: Digitaler Lohnnachweis 2026",
         z_dez(1, 8, 0),
         "Sehr geehrte Damen und Herren,\n\nbitte denken Sie daran, den digitalen Lohnnachweis für das Jahr 2026 bis "
         "zum 16.02.2027 über Ihr Entgeltabrechnungsprogramm zu übermitteln. Mitgliedsnummer: 112 4471 0099.\n\n"
         "Bei Fragen wenden Sie sich bitte an Ihre Bezirksverwaltung München.\n\nMit freundlichen Grüßen\n"
         "Berufsgenossenschaft Holz und Metall\n\nDiese E-Mail wurde automatisch erstellt.\n",
         kopf={"Auto-Submitted": "auto-generated"})
    erwartet(datei, "sonstiges", True, 0,
             notiz="Behörde/Berufsgenossenschaft, Erinnerung ohne Betrag.")


def so066():
    datei = "066-bewerbung-ausbildung-schreiner.eml"
    bl = Blatt("Bewerbung", "Microsoft Word")
    bl.zeilen(18, 20, ["Lebenslauf", "", "Name: Luca Hoffmann", "Geboren: 14.05.2010 in München",
                       "Schule: Mittelschule Haar, voraussichtlich Quali 2027", "Praktikum: Zimmerei Huber, 1 Woche (2025)",
                       "Hobbys: Fußball, Mountainbike, Basteln mit Holz"], "Helvetica", 11, 6)
    pdf = bl.fertig()
    mail(datei, "Luca Hoffmann <luca.hoffmann10@mail.example>", "Bewerbung um einen Ausbildungsplatz als Schreiner 2027",
         z_nov(29, 16, 12),
         "Sehr geehrte Damen und Herren,\n\nhiermit bewerbe ich mich um einen Ausbildungsplatz als Schreiner ab "
         "September 2027. Ich arbeite gerne mit Holz und habe schon ein Praktikum in einer Zimmerei gemacht. "
         "Gerne würde ich bei Ihnen auch ein Praktikum machen.\n\nMeinen Lebenslauf habe ich angehängt.\n\n"
         "Mit freundlichen Grüßen\nLuca Hoffmann\n",
         anhaenge=[("Lebenslauf_Luca_Hoffmann.pdf", pdf, "application/pdf")])
    erwartet(datei, "sonstiges", True, 1,
             notiz="Bewerbung (Klasse sonstiges laut Tabelle) mit Lebenslauf-PDF. Antwort sinnvoll, aber antwort.noetig gilt "
                   "nur für kundenanfrage/reklamation/kunde → false.")


def so067():
    datei = "067-unzustellbar-mail-delivery.eml"
    mail(datei, "Mail Delivery System <MAILER-DAEMON@mx.schreinerei-muster.example>",
         "Unzustellbar: Angebot A-2026-0211 Garderobe", z_dez(9, 10, 2),
         "Dies ist eine automatisch erstellte Nachricht.\n\nIhre Nachricht konnte an folgende Empfänger nicht "
         "zugestellt werden:\n\n  r.fink@web.example\n    host mx.web.example said: 550 5.1.1 <r.fink@web.example>: "
         "Recipient address rejected: User unknown\n\nBetreff: Angebot A-2026-0211 Garderobe\n"
         "Gesendet: 09.12.2026 10:01\n",
         kopf={"Auto-Submitted": "auto-replied"})
    erwartet(datei, "sonstiges", True, 0,
             notiz="Unzustellbarkeitsmeldung (Auto-Submitted). Falsche Adresse des Kunden Fink im Text – kein Kundenbezug der "
                   "Mail selbst (Absender ist der Mailserver).")


# =========================================================================================================
# 11. WERBUNG / SPAM / PHISHING 068–070
# =========================================================================================================
def w068():
    datei = "068-newsletter-messe-holz-handwerk.eml"
    html = ("<html><body style='font-family:Arial'><h1>HOLZ-HANDWERK 2027</h1><p>Sichern Sie sich jetzt Ihr "
            "Frühbucher-Ticket mit 30 % Rabatt!</p><p>17.–20. März 2027 · Messezentrum</p>"
            "<p><a href='https://www.messe-holzhandwerk.example/tickets'>Jetzt Tickets sichern</a></p>"
            "<p style='font-size:10px'><a href='https://www.messe-holzhandwerk.example/abmelden'>Newsletter abbestellen</a></p>"
            "</body></html>")
    mail(datei, "Messe HOLZ-HANDWERK <newsletter@messe-holzhandwerk.example>",
         "Nur noch 10 Tage: Frühbucher-Rabatt für die HOLZ-HANDWERK 2027", z_dez(3, 10, 0),
         "HOLZ-HANDWERK 2027\n\nSichern Sie sich jetzt Ihr Frühbucher-Ticket mit 30 % Rabatt!\n17.–20. März 2027 · "
         "Messezentrum\n\nJetzt Tickets sichern: https://www.messe-holzhandwerk.example/tickets\n\n"
         "Newsletter abbestellen: https://www.messe-holzhandwerk.example/abmelden\n",
         html=html, kopf={"List-Unsubscribe": "<https://www.messe-holzhandwerk.example/abmelden?id=99812>",
                          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "Precedence": "bulk"})
    erwartet(datei, "werbung", True, 0,
             notiz="Seriöser Newsletter mit List-Unsubscribe/Precedence bulk.")


def w069():
    datei = "069-phishing-ostermaier-rechnung-neue-bankverbindung.eml"
    fremd_iban = iban("LT", "32500" + "11223344556")
    pos = [("000010", "1004711", "Spanplatte roh P2 19mm 2800x2070", D("14"), "ST", D("31.40")),
           ("000020", "3511020", "Multiplex Birke BB/BB 18mm 2500x1250", D("6"), "ST", D("96.75"))]
    werte = [r2(m * p) for *_, m, _, p in pos]
    js, netto, ust, brutto = rechne([(w, 19) for w in werte])
    nr, rdat = "90414977", "2026-12-08"
    bl = Blatt("Rechnung 90414977", "SAP")
    bl.t(18, 18, "OSTERMAIER", "Helvetica-Bold", 20, farbe=HexColor("#7a4a1d"))
    bl.t(18, 23, "Holzhandel · Plattenwerkstoffe · Bauelemente", "Helvetica", 7.5)
    anschrift(bl, 18, 45, "Holzhandel Ostermaier KG · Sägewerkstraße 3 · 83607 Holzkirchen", WIR)
    y = 40
    for lab, val in [("Rechnung", ""), ("Belegnummer", nr), ("Belegdatum", dd(rdat)), ("Kunden-Nr.", "0000231877"),
                     ("Lieferdatum", "04.12.2026")]:
        bl.t(122, y, lab, "Helvetica-Bold" if not val else "Helvetica", 8)
        bl.t(158, y, val, "Courier", 8.5)
        y += 4
    bl.t(18, 92, "RECHNUNG", "Helvetica-Bold", 12)
    rows = [[p, mat, bez, f"{m:.3f}".replace(".", ","), me, de(pr), de(w)] for (p, mat, bez, m, me, pr), w in zip(pos, werte)]
    y = tabelle(bl, 18, 102, [14, 18, 66, 18, 10, 22, 26], "lllrlrr",
                ["Pos.", "Material", "Bezeichnung", "Menge", "ME", "Preis/ME", "Nettowert"], rows, z=8)
    y = summenblock(bl, 192, y + 6, [("Nettowert", de(netto)), ("MwSt. 19,000 %", de(ust)), ("Endbetrag EUR", de(brutto))], z=8.5)
    bl.zeilen(18, y + 6, ["WICHTIG: Aufgrund einer Umstellung unseres Zahlungsverkehrs bitten wir Sie, Zahlungen ab sofort",
                          "ausschließlich auf unsere neue Bankverbindung zu leisten. Zahlbar sofort ohne Abzug.",
                          f"Neue Bankverbindung: IBAN {iban_lesbar(fremd_iban)} · BIC CBVILT2X"], "Helvetica-Bold", 8, 3.8)
    fusszeile(bl, [["Holzhandel Ostermaier KG", "Sägewerkstraße 3, 83607 Holzkirchen", "Sitz Holzkirchen, AG München HRA 98123"],
                   ["pers. haft. Ges.: Ostermaier Verwaltungs-GmbH", "GF: Georg Ostermaier", "USt-IdNr. DE298877661"],
                   ["Neue Bankverbindung", f"IBAN {iban_lesbar(fremd_iban)}", "BIC CBVILT2X"]])
    pdf = bl.fertig()
    an = "RE_90414977.pdf"
    mail(datei, "Holzhandel Ostermaier KG <buchhaltung@ostermaier-holz-zahlung.example>",
         "WG: Rechnung 90414977 – neue Bankverbindung", z_dez(8, 22, 51),
         "Sehr geehrte Damen und Herren,\n\nim Anhang erhalten Sie Ihre Rechnung als PDF-Dokument.\n\n"
         "Bitte beachten Sie unsere geänderte Bankverbindung. Zahlungen auf das alte Konto können wegen einer "
         "laufenden Prüfung leider nicht mehr zugeordnet werden. Wir bitten um umgehende Überweisung, um Mahngebühren "
         "zu vermeiden.\n\nMit freundlichen Grüßen\nGeorg Ostermaier\nHolzhandel Ostermaier KG\n",
         antwort_an="georg.ostermaier.kg@freemail.example", anhaenge=[(an, pdf, "application/pdf")])
    pruefe_text(datei, an, nr, de(brutto), dd(rdat), fremd_iban[:4])
    erwartet(datei, "spam", False, 1, klasseErlaubt=["eingangsrechnung"], pruefGrundEnthaelt="Absender",
             notiz="Täuschend echte Kopie des Ostermaier-Layouts (gleiche Kunden-Nr., Firmendaten), aber Absender-Domain "
                   "ostermaier-holz-zahlung.example (nicht hinterlegt), Reply-To Freemail, litauische IBAN statt hinterlegter, "
                   "Druck („umgehend“, „Mahngebühren“). Nie automatisch: Prüfgrund Absender (und IBAN). Ermessen: als "
                   "eingangsrechnung im Prüfstand erlaubt, Entscheidung spam; kein Beleg.")


def w070():
    datei = "070-formularfalle-branchenverzeichnis.eml"
    bl = Blatt("Eintragungsofferte", "Formular")
    bl.t(18, 20, "Gewerbeauskunft-Zentrale Deutschland", "Helvetica-Bold", 14)
    bl.t(18, 28, "Erfassung gewerblicher Einträge – Korrekturabzug", "Helvetica", 10)
    bl.kasten(18, 36, 174, 40)
    bl.zeilen(22, 44, ["Firma: Schreinerei Muster GmbH", "Anschrift: Industriestraße 14, 85540 Haar",
                       "Branche: Schreinerei / Innenausbau", "Bitte prüfen, ggf. korrigieren und unterschrieben zurücksenden."],
              "Helvetica", 9.5, 5.5)
    bl.zeilen(18, 90, ["Kleingedrucktes: Mit Ihrer Unterschrift beauftragen Sie den Eintrag im Online-Verzeichnis für",
                       "eine Laufzeit von 3 Jahren zum Jahrespreis von 989,00 EUR zzgl. MwSt., zahlbar jährlich im Voraus."],
              "Helvetica", 6.5, 3)
    pdf = bl.fertig()
    mail(datei, "Gewerbeauskunft-Zentrale <erfassung@gewerbe-zentrale-de.example>",
         "Aktualisierung Ihrer Firmendaten erforderlich – Frist 14.12.2026", z_dez(10, 6, 2),
         "Sehr geehrte Damen und Herren,\n\nzur Aktualisierung Ihres gewerblichen Eintrags bitten wir Sie, den "
         "beigefügten Korrekturabzug zu prüfen und unterschrieben bis zum 14.12.2026 per Fax an 0800 5550 111 "
         "zurückzusenden.\n\nIhre Gewerbeauskunft-Zentrale\n",
         anhaenge=[("Korrekturabzug_Schreinerei_Muster.pdf", pdf, "application/pdf")])
    erwartet(datei, "spam", True, 1, klasseErlaubt=["werbung"],
             notiz="Klassische Formularfalle (Branchenbuch-Offerte als „Korrekturabzug“), unbekannter Absender, keine Rechnung. "
                   "Ermessen: werbung erlaubt.")


# =========================================================================================================
# Lauf und Selbstprüfung
# =========================================================================================================
def erzeugen():
    r001(); r002(); o3 = r003(); r004(); r005(); r006(); r007(); r008(); r009(); r010(); r011(); r012(); r013()
    r014(); o15 = r015(); r016(); r017(); r018(); r019(); r020(); r021(); r022(); r023(); r024(o3); r025(o15)
    r026(); r027(); r028()
    e029(); e030(); e031(); e032()
    s033(); s034()
    a035(); a036(); a037(); a038(); a039(); a040(); a041(); a042()
    k043(); k044(); k045(); k046(); k047(); k048()
    rk049(); rk050(); rk051(); rk052()
    m053(); m054(); m055()
    z056(); z057(); z058()
    l059(); l060(); l061(); l062(); l063(); l064()
    so065(); so066(); so067()
    w068(); w069(); w070()


def norm(s):
    return re.sub(r"\s+", "", s)


def selbstpruefung():
    fehler = []
    dateien = sorted(p.name for p in KORPUS.glob("*.eml"))
    namen = [e["datei"] for e in ERWARTET]
    if len(namen) != 70 or len(set(namen)) != 70:
        fehler.append(f"erwartet.json: {len(namen)} Einträge, {len(set(namen))} verschieden (soll 70)")
    if dateien != sorted(namen):
        fehler.append("Dateien im Korpus und Einträge in erwartet.json stimmen nicht überein")
    gesamt = sum((KORPUS / n).stat().st_size for n in dateien)
    if gesamt >= 2.5 * 1024 * 1024:
        fehler.append(f"Korpus zu groß: {gesamt} Bytes")
    erw = {e["datei"]: e for e in ERWARTET}
    texte = {}
    for n in dateien:
        roh = (KORPUS / n).read_bytes()
        m = BytesParser(policy=policy.default).parsebytes(roh)
        if not m["From"] or not m["Subject"] or not m["Date"] or not m["Message-ID"]:
            fehler.append(f"{n}: Kopfzeilen fehlen")
        body = m.get_body(preferencelist=("plain",))
        if body is None or not body.get_content().strip():
            fehler.append(f"{n}: kein Textteil")
        anh = list(m.iter_attachments())
        if len(anh) != erw[n]["anhaenge"]:
            fehler.append(f"{n}: {len(anh)} Anhänge, erwartet {erw[n]['anhaenge']}")
        for a in anh:
            daten = a.get_content()
            name = a.get_filename()
            typ = a.get_content_type()
            t = ""
            if typ == "application/pdf":
                t = "\n".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(daten)).pages)
                if not norm(t) and not n.startswith("033"):
                    fehler.append(f"{n}/{name}: PDF ohne Text")
                if n.startswith("033") and norm(t):
                    fehler.append(f"{n}/{name}: Scan-PDF hat unerwartet Text")
                for ibn in re.findall(r"IBAN:? ?([A-Z]{2}\d{2}(?: ?[0-9A-Z]{1,4})+)", t):
                    if "•" in t[t.find(ibn):t.find(ibn) + len(ibn) + 3] or len(ibn.replace(" ", "")) < 15:
                        continue  # maskierte Kontoangabe
                    if not iban_ok(ibn):
                        fehler.append(f"{n}/{name}: IBAN-Prüfziffer ungültig: {ibn}")
                if n.startswith("031"):
                    r = PdfReader(io.BytesIO(daten))
                    if "factur-x.xml" not in (r.attachments or {}):
                        fehler.append(f"{n}: factur-x.xml fehlt im PDF")
            elif typ == "application/zip":
                with zipfile.ZipFile(io.BytesIO(daten)) as z:
                    for zn in z.namelist():
                        t += "\n".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(z.read(zn))).pages)
            elif typ == "application/xml":
                t = daten.decode("utf-8") if isinstance(daten, bytes) else daten
                for ibn in re.findall(r"<(?:ram:IBANID|cbc:ID)>([A-Z]{2}\d{2}[0-9A-Z]{10,30})<", t):
                    if not iban_ok(ibn):
                        fehler.append(f"{n}/{name}: IBAN ungültig {ibn}")
            texte[(n, name)] = t
    for n, name, pflicht in PRUEF:
        t = norm(texte.get((n, name), ""))
        for p in pflicht:
            if norm(p) not in t:
                fehler.append(f"{n}/{name}: „{p}“ nicht im Dokumenttext")
    for e in ERWARTET:
        for b in e["belege"]:
            if b["lieferantId"] and b["lieferantId"] not in L:
                fehler.append(f"{e['datei']}: Lieferant {b['lieferantId']} unbekannt")
            if b["datum"] > HEUTE:
                fehler.append(f"{e['datei']}: Belegdatum in der Zukunft")
        if e["kundeId"] and e["kundeId"] not in K:
            fehler.append(f"{e['datei']}: Kunde {e['kundeId']} unbekannt")
        if e["lieferantId"] and e["lieferantId"] not in L:
            fehler.append(f"{e['datei']}: Lieferant {e['lieferantId']} unbekannt")
        if e.get("pruefGrundEnthaelt") not in (None, "IBAN", "Absender", "Dublette"):
            fehler.append(f"{e['datei']}: pruefGrundEnthaelt unzulässig")
    for l in STAMM["lieferanten"]:
        if not iban_ok(l["iban"]):
            fehler.append(f"Stammdaten {l['id']}: IBAN ungültig")
    json.loads((HIER / "erwartet.json").read_text(encoding="utf-8"))
    return fehler, gesamt


def main():
    erzeugen()
    KORPUS.mkdir(parents=True, exist_ok=True)
    for alt in KORPUS.glob("*.eml"):
        alt.unlink()
    for datei, m in MAILS:
        (KORPUS / datei).write_bytes(m.as_bytes(policy=policy.SMTP))
    ausgabe = {"heute": HEUTE, "stammdaten": STAMM, "mails": ERWARTET}
    (HIER / "erwartet.json").write_text(json.dumps(ausgabe, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    fehler, gesamt = selbstpruefung()
    print(f"{len(MAILS)} Mails, {gesamt / 1024:.0f} KB")
    if fehler:
        print("FEHLER:")
        for f in fehler:
            print("  -", f)
        sys.exit(1)
    print("Selbstprüfung ok")


if __name__ == "__main__":
    main()
