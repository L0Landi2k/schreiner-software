import io

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook

from apps.kunden import importieren as imp
from apps.kunden.models import Kunde

pytestmark = pytest.mark.django_db

OUTLOOK = (
    "Vorname;Nachname;Firma;Straße geschäftlich;Postleitzahl geschäftlich;Ort geschäftlich;Telefon geschäftlich;Mobiltelefon;E-Mail-Adresse\n"
    "Sabine;Keller;;Lindenweg 4;88212;Ravensburg;0751 1234567;;s.keller@example.de\n"
    "Peter;Neu;;Bergstraße 1;88250;Weingarten;;0171 555666;peter@example.de\n"
    "Peter;Neu;;Bergstraße 1;88250;Weingarten;;0171 555666;peter@example.de\n"
    ";;;;;;;;\n"
    ";;Bau GmbH;Industriestr. 3;7546;Lindau;;;info@bau.example\n"
    ";;;Nur Straße 1;88212;Ravensburg;;;\n"
).encode("cp1252")


def test_outlook_csv_zuordnung_und_dubletten(kunde, benutzer):
    kunde.vorname, kunde.nachname, kunde.email = "Sabine", "Keller", "s.keller@example.de"
    kunde.save()
    kopf, zeilen = imp.datei_lesen(SimpleUploadedFile("kontakte.csv", OUTLOOK))
    zuordnung = imp.zuordnung_vorschlagen(kopf)
    assert set(zuordnung.values()) >= {"vorname", "nachname", "firma", "strasse", "plz", "ort", "telefon", "mobil", "email"}
    status = [v["status"] for v in imp.pruefen(kopf, zeilen, zuordnung)]
    assert status == ["dublette", "neu", "doppelt", "neu", "leer"]
    zaehler = imp.ausfuehren(kopf, zeilen, zuordnung, "Outlook", benutzer())
    assert zaehler == {"angelegt": 2, "dublette": 1, "doppelt": 1, "leer": 1}
    firma = Kunde.objects.get(firma="Bau GmbH")
    assert firma.typ == Kunde.Typ.GEWERBE and firma.plz == "07546" and firma.importiert_aus == "Outlook"


def test_excel_mit_namensspalte():
    mappe = Workbook()
    blatt = mappe.active
    blatt.append(["Kunde", "PLZ Ort", "Tel"])
    blatt.append(["Müller, Hans", "88212 Ravensburg", 751123456])
    blatt.append(["Praxis Dr. Huber", "88045 Friedrichshafen", None])
    puffer = io.BytesIO()
    mappe.save(puffer)
    kopf, zeilen = imp.datei_lesen(SimpleUploadedFile("liste.xlsx", puffer.getvalue()))
    zuordnung = imp.zuordnung_vorschlagen(kopf)
    assert zuordnung == {0: "name", 1: "plz_ort", 2: "telefon"}
    w = imp.zeile_zu_kunde(zeilen[0], zuordnung)
    assert (w["vorname"], w["nachname"], w["plz"], w["ort"], w["telefon"]) == ("Hans", "Müller", "88212", "Ravensburg", "751123456")
    assert imp.zeile_zu_kunde(zeilen[1], zuordnung)["firma"] == "Praxis Dr. Huber"


def test_import_oberflaeche(admin_client):
    r = admin_client.post("/kunden/import/", {"datei": SimpleUploadedFile("kontakte.csv", OUTLOOK)})
    assert r.status_code == 302
    r = admin_client.get("/kunden/import/")
    assert r.status_code == 200 and "Spalten zuordnen" in r.content.decode()
    r = admin_client.post("/kunden/import/", {**{f"spalte_{i}": f for i, f in enumerate(["vorname", "nachname", "firma", "strasse", "plz", "ort", "telefon", "mobil", "email"])}, "aktion": "importieren", "herkunft": "Test"})
    assert r.status_code == 302
    assert Kunde.objects.filter(importiert_aus="Test").count() == 3
