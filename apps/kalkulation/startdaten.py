"""Startdaten der Kalkulation (aus dem Konzept). Alle Preise und Zeiten sind Platzhalter
und werden in der App unter Stammdaten gepflegt. ``einrichten()`` ist idempotent:
vorhandene Einträge werden nicht überschrieben."""
from decimal import Decimal as D

from django.db import transaction

LIEFERANTEN = [
    # name, kurzname, sortiment, mail_domains
    ("Klöpfer Holz", "Klöpfer", "Platten, Massivholz, Kanten", "kloepfer-holz.de,kloepfer.de"),
    ("Roggemann", "Roggemann", "Platten, Massivholz", "roggemann.de"),
    ("Seefelder", "Seefelder", "Beschläge, Blum", "seefelder.de"),
    ("Würth", "Würth", "Kleinmaterial, Beschläge, Befestigung", "wuerth.de,wuerth.com"),
]

MATERIALARTEN = [
    # name, gruppe, verschnitt %, einheit, in_schnellkalkulation, sortierung, beschreibung
    ("Spanplatte", "platte", "30", "m²", True, 10, "Melaminbeschichtete Spanplatte (Egger, Pfleiderer …)"),
    ("MDF", "platte", "25", "m²", True, 20, "Roh oder lackierfähig"),
    ("Multiplex", "platte", "25", "m²", True, 30, "Birke, Pappel"),
    ("Furnierplatte", "platte", "30", "m²", True, 40, "Echtholzfurnier auf Träger"),
    ("HPL / Kompakt", "platte", "25", "m²", True, 50, "Schichtstoff, Kompaktplatten"),
    ("Rückwände", "platte", "15", "m²", False, 60, "Dünne Platten für Rückwände"),
    ("Massivholz", "massivholz", "50", "m³", False, 70, "Bohlen, Kanteln"),
    ("Leimholz", "massivholz", "20", "m²", False, 80, "Leimholzplatten"),
    ("Kanten", "kante", "10", "lfm", False, 90, "ABS, Furnier, Massivholzanleimer"),
    ("Beschläge", "beschlag", "0", "Stk", False, 100, "Bänder, Griffe, Bodenträger"),
    ("Schubkästen", "schubkasten", "0", "Set", False, 110, "Komplette Auszugssysteme"),
    ("Glas", "glas", "10", "m²", False, 120, "Floatglas, ESG, Spiegel"),
    ("Kleinmaterial", "kleinmaterial", "0", "Stk", False, 130, "Wird pauschal über % berechnet"),
]

# bezeichnung, materialart, hersteller, dekor, dekornummer, stärke, länge, breite, einheit, preis, lieferanten [(name, artikelnr, preis)]
MATERIALIEN = [
    ("Spanplatte Weiß Premium 19 mm", "Spanplatte", "Egger", "Weiß Premium", "W1000 ST9", "19", 2800, 2070, "m²", "9.50",
     [("Klöpfer Holz", "", "9.50"), ("Roggemann", "", "9.80")]),
    ("Spanplatte Eiche Halifax natur 19 mm", "Spanplatte", "Egger", "Eiche Halifax natur", "H1180 ST37", "19", 2800, 2070, "m²", "14.90",
     [("Klöpfer Holz", "", "14.90"), ("Roggemann", "", "14.40")]),
    ("Spanplatte Anthrazit 19 mm", "Spanplatte", "Egger", "Anthrazit", "U961 ST2", "19", 2800, 2070, "m²", "12.50", [("Klöpfer Holz", "", "12.50")]),
    ("MDF roh 19 mm", "MDF", "", "roh", "", "19", 2800, 2070, "m²", "8.90", [("Klöpfer Holz", "", "8.90"), ("Roggemann", "", "9.20")]),
    ("MDF Lackqualität 19 mm", "MDF", "", "lackierfähig", "", "19", 2800, 2070, "m²", "11.50", [("Klöpfer Holz", "", "11.50")]),
    ("Multiplex Birke 18 mm", "Multiplex", "", "Birke", "", "18", 2500, 1250, "m²", "32.00", [("Roggemann", "", "32.00")]),
    ("Furnierplatte Eiche 19 mm", "Furnierplatte", "", "Eiche", "", "19", 2800, 2070, "m²", "38.00", [("Klöpfer Holz", "", "38.00")]),
    ("Kompaktplatte HPL 12 mm", "HPL / Kompakt", "", "weiß", "", "12", 3050, 1300, "m²", "85.00", []),
    ("Rückwand Spanplatte Weiß 8 mm", "Rückwände", "", "Weiß", "W1000", "8", 2800, 2070, "m²", "6.80", [("Klöpfer Holz", "", "6.80")]),
    ("Eiche Bohle 52 mm", "Massivholz", "", "Eiche", "", "52", None, None, "m³", "2400.00", [("Klöpfer Holz", "", "2400.00"), ("Roggemann", "", "2350.00")]),
    ("Leimholz Buche 26 mm", "Leimholz", "", "Buche", "", "26", 3000, 1220, "m²", "45.00", []),
    ("Leimholz Eiche 26 mm", "Leimholz", "", "Eiche", "", "26", 3000, 1220, "m²", "65.00", []),
    ("ABS-Kante Weiß 23 × 1 mm", "Kanten", "", "Weiß Premium", "W1000", "1", None, None, "lfm", "0.45", [("Klöpfer Holz", "", "0.45")]),
    ("ABS-Kante Eiche Halifax 23 × 1 mm", "Kanten", "", "Eiche Halifax natur", "H1180", "1", None, None, "lfm", "0.75", [("Klöpfer Holz", "", "0.75")]),
    ("ABS-Kante Anthrazit 23 × 1 mm", "Kanten", "", "Anthrazit", "U961", "1", None, None, "lfm", "0.55", []),
    ("Furnierkante Eiche 24 mm", "Kanten", "", "Eiche", "", "0.6", None, None, "lfm", "0.95", []),
    ("Topfband Blum Clip top Blumotion 110°", "Beschläge", "Blum", "", "", None, None, None, "Stk", "4.20", [("Seefelder", "", "4.20")]),
    ("Blum Tip-On für Türen", "Beschläge", "Blum", "", "", None, None, None, "Stk", "6.50", [("Seefelder", "", "6.50")]),
    ("Möbelgriff Edelstahl 160 mm", "Beschläge", "", "", "", None, None, None, "Stk", "6.00", [("Würth", "", "6.00"), ("Seefelder", "", "6.40")]),
    ("Bodenträger 5 mm", "Beschläge", "", "", "", None, None, None, "Stk", "0.08", [("Würth", "", "0.08")]),
    ("Sockelfuß verstellbar 100 mm", "Beschläge", "", "", "", None, None, None, "Stk", "1.10", [("Würth", "", "1.10")]),
    ("Klappenbeschlag Blum Aventos HK-S", "Beschläge", "Blum", "", "", None, None, None, "Set", "75.00", [("Seefelder", "", "75.00")]),
    ("Blum Legrabox pure M 350 mm", "Schubkästen", "Blum", "", "", None, None, None, "Set", "62.00", [("Seefelder", "", "62.00")]),
    ("Blum Legrabox pure M 400 mm", "Schubkästen", "Blum", "", "", None, None, None, "Set", "64.00", [("Seefelder", "", "64.00")]),
    ("Blum Legrabox pure M 450 mm", "Schubkästen", "Blum", "", "", None, None, None, "Set", "66.00", [("Seefelder", "", "66.00")]),
    ("Blum Legrabox pure M 500 mm", "Schubkästen", "Blum", "", "", None, None, None, "Set", "68.00", [("Seefelder", "", "68.00")]),
    ("Blum Legrabox pure M 500 mm Tip-On Blumotion", "Schubkästen", "Blum", "", "", None, None, None, "Set", "92.00", [("Seefelder", "", "92.00")]),
    ("Floatglas 6 mm", "Glas", "", "klar", "", "6", None, None, "m²", "55.00", []),
]

OBERFLAECHEN = [
    # name, material €/m², min/m², fremd, fremd €/m², sortierung, beschreibung
    ("Lack deckend", "3.00", "20", False, "0", 10, "Deckend lackiert in RAL/NCS, inkl. Grundierung und Zwischenschliff"),
    ("Klarlack", "2.50", "15", False, "0", 20, "Farbloser Lack auf Furnier/Massivholz"),
    ("Öl / Hartwachs", "2.00", "10", False, "0", 30, "Geölt oder gewachst"),
    ("Beize und Lack", "4.00", "30", False, "0", 40, "Gebeizt und lackiert"),
    ("Lack außer Haus", "0", "0", True, "45.00", 50, "Lackierung durch Fremdbetrieb"),
]

ARBEITSGAENGE = [
    # schluessel, name, bezug, minuten, bereich, automatisch, sortierung
    ("planung", "Planung, Aufmaß, Arbeitsvorbereitung", "auftrag", "180", "werkstatt", True, 10),
    ("zuschnitt", "Zuschnitt", "platte", "15", "werkstatt", True, 20),
    ("bekanten", "Bekanten", "kante_lfm", "1", "werkstatt", True, 30),
    ("bohren", "Bohren / CNC", "teil", "3", "werkstatt", True, 40),
    ("korpus", "Korpus verleimen und montieren", "korpus", "45", "werkstatt", True, 50),
    ("front", "Front anschlagen und einstellen", "front", "15", "werkstatt", True, 60),
    ("schubkasten", "Schubkasten montieren", "schubkasten", "15", "werkstatt", True, 70),
    ("massivholz", "Massivholzbearbeitung", "massiv_m2", "45", "werkstatt", True, 80),
    ("verpacken", "Verpacken und Verladen", "auftrag", "60", "werkstatt", True, 90),
    ("montage", "Montage beim Kunden", "montage_korpus", "60", "montage", True, 100),
    ("lackieren", "Lackieren (zusätzlich, manuell)", "lack_m2", "20", "werkstatt", False, 110),
    ("sonstiges", "Sonstige Arbeit", "manuell", "60", "werkstatt", False, 200),
]

BESCHLAGREGELN = [
    # typ, name, material, von, bis, anzahl, variante
    ("band", "2 Topfbänder bis 900 mm", "Topfband Blum Clip top Blumotion 110°", 0, 900, "2", "Standard"),
    ("band", "3 Topfbänder bis 1600 mm", "Topfband Blum Clip top Blumotion 110°", 901, 1600, "3", "Standard"),
    ("band", "4 Topfbänder bis 2000 mm", "Topfband Blum Clip top Blumotion 110°", 1601, 2000, "4", "Standard"),
    ("band", "5 Topfbänder bis 2500 mm", "Topfband Blum Clip top Blumotion 110°", 2001, 2500, "5", "Standard"),
    ("band", "6 Topfbänder über 2500 mm", "Topfband Blum Clip top Blumotion 110°", 2501, 99999, "6", "Standard"),
    ("griff", "Griff je Front", "Möbelgriff Edelstahl 160 mm", 0, 99999, "1", "Standard"),
    ("griff", "Tip-On je Front (grifflos)", "Blum Tip-On für Türen", 0, 99999, "1", "Push-to-open"),
    ("schubkasten", "Legrabox 350 mm", "Blum Legrabox pure M 350 mm", 0, 399, "1", "Standard"),
    ("schubkasten", "Legrabox 400 mm", "Blum Legrabox pure M 400 mm", 400, 449, "1", "Standard"),
    ("schubkasten", "Legrabox 450 mm", "Blum Legrabox pure M 450 mm", 450, 499, "1", "Standard"),
    ("schubkasten", "Legrabox 500 mm", "Blum Legrabox pure M 500 mm", 500, 99999, "1", "Standard"),
    ("schubkasten", "Legrabox Tip-On Blumotion", "Blum Legrabox pure M 500 mm Tip-On Blumotion", 0, 99999, "1", "Push-to-open"),
    ("bodentraeger", "4 Bodenträger je Fachboden", "Bodenträger 5 mm", 0, 99999, "4", "Standard"),
    ("sockel", "4 Sockelfüße je Korpus", "Sockelfuß verstellbar 100 mm", 0, 99999, "4", "Standard"),
    ("klappe", "Klappenbeschlag", "Klappenbeschlag Blum Aventos HK-S", 0, 99999, "1", "Standard"),
]

MOEBELTYPEN = [
    # name, tiefe, fachboden_abstand, korpus_max, rückwand, fronten, tür_max, sockel, sortierung, textvorlage
    ("Einbauschrank", 600, 400, 1000, True, True, 600, False, 10, "Einbauschrank nach Maß, passgenau eingebaut, Korpus und Fronten, Fachböden verstellbar"),
    ("Kleiderschrank", 600, 400, 1000, True, True, 600, True, 20, "Kleiderschrank mit Drehtüren, Fachböden und Kleiderstange"),
    ("Sideboard / Lowboard", 450, 350, 1200, True, True, 600, True, 30, "Sideboard mit Türen und/oder Schubkästen"),
    ("Regal offen", 350, 350, 900, True, False, 600, False, 40, "Offenes Regal mit Fachböden"),
    ("Hängeschrank", 350, 300, 900, True, True, 500, False, 50, "Hängeschrank mit Türen"),
    ("Küchenunterschrank", 560, 400, 900, True, True, 600, True, 60, "Unterschrank mit Sockel, Türen oder Auszügen"),
    ("Waschtischunterschrank", 480, 0, 1200, True, True, 600, False, 70, "Waschtischunterschrank mit Auszügen, feuchtraumgeeignet"),
    ("Garderobe", 400, 350, 1200, True, True, 600, False, 80, "Garderobe mit Schrankteil und offener Nische"),
]


@transaction.atomic
def einrichten(ausgabe=print):
    from .models import (
        Arbeitsgang, Beschlagregel, KalkulationsEinstellungen, Lieferant, Lieferantenpreis, Material, Materialart, Moebeltyp, Oberflaeche,
    )

    lieferanten = {}
    for name, kurz, sortiment, domains in LIEFERANTEN:
        lieferanten[name], _ = Lieferant.objects.get_or_create(name=name, defaults={"kurzname": kurz, "sortiment": sortiment, "mail_domains": domains})
    arten = {}
    for name, gruppe, verschnitt, einheit, schnell, sort, beschr in MATERIALARTEN:
        arten[name], _ = Materialart.objects.get_or_create(
            name=name, defaults={"gruppe": gruppe, "verschnitt_prozent": D(verschnitt), "einheit": einheit, "in_schnellkalkulation": schnell, "sortierung": sort, "beschreibung": beschr}
        )
    materialien = {}
    neu_m = 0
    for bez, art, herst, dekor, nr, staerke, l, b, einheit, preis, preise in MATERIALIEN:
        m, neu = Material.objects.get_or_create(
            bezeichnung=bez,
            defaults={"materialart": arten[art], "hersteller": herst, "dekor": dekor, "dekornummer": nr, "staerke_mm": D(staerke) if staerke else None,
                      "format_laenge_mm": l, "format_breite_mm": b, "einheit": einheit, "preis": D(preis), "lagerartikel": art in ("Spanplatte", "Rückwände", "Kanten")},
        )
        materialien[bez] = m
        if neu:
            neu_m += 1
            for i, (lname, artnr, lpreis) in enumerate(preise):
                Lieferantenpreis.objects.create(material=m, lieferant=lieferanten[lname], artikelnummer=artnr, preis_je_einheit=D(lpreis), bevorzugt=i == 0)
    for name, mat, minuten, fremd, fremd_eur, sort, beschr in OBERFLAECHEN:
        Oberflaeche.objects.get_or_create(name=name, defaults={"material_eur_m2": D(mat), "minuten_je_m2": D(minuten), "fremdvergabe": fremd, "fremd_eur_m2": D(fremd_eur), "sortierung": sort, "beschreibung": beschr})
    for schl, name, bezug, minuten, bereich, auto, sort in ARBEITSGAENGE:
        Arbeitsgang.objects.get_or_create(schluessel=schl, defaults={"name": name, "bezug": bezug, "minuten": D(minuten), "bereich": bereich, "automatisch": auto, "sortierung": sort})
    if not Beschlagregel.objects.exists():
        for typ, name, mat, von, bis, anzahl, variante in BESCHLAGREGELN:
            Beschlagregel.objects.create(typ=typ, name=name, material=materialien[mat], masz_von_mm=von, masz_bis_mm=bis, anzahl=D(anzahl), variante=variante)
    for name, tiefe, abstand, kmax, rw, fronten, tmax, sockel, sort, text in MOEBELTYPEN:
        Moebeltyp.objects.get_or_create(name=name, defaults={"standard_tiefe_mm": tiefe, "fachboden_abstand_mm": abstand, "korpus_breite_max_mm": kmax, "mit_rueckwand": rw,
                                                            "mit_fronten": fronten, "tuer_breite_max_mm": tmax, "sockelfuesse": sockel, "sortierung": sort, "textvorlage": text})
    einst = KalkulationsEinstellungen.aktuell()
    geaendert = False
    for feld, bez in [("standard_korpusmaterial", "Spanplatte Weiß Premium 19 mm"), ("standard_rueckwand", "Rückwand Spanplatte Weiß 8 mm"), ("standard_kante", "ABS-Kante Weiß 23 × 1 mm")]:
        if getattr(einst, feld + "_id") is None and bez in materialien:
            setattr(einst, feld, materialien[bez])
            geaendert = True
    if geaendert:
        einst.save()
    ausgabe(f"Kalkulation: {len(arten)} Materialarten, {neu_m} neue Materialien, {Arbeitsgang.objects.count()} Arbeitsgänge, {Beschlagregel.objects.count()} Beschlagregeln.")
