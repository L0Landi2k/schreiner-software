"""Richtet die Plattform ein: Firma, Nummernkreise, Stammdaten aller Apps und den ersten Admin.

    python manage.py plattform_einrichten            # Stammdaten (idempotent)
    python manage.py plattform_einrichten --demo     # zusätzlich Beispielbenutzer, -kunden und -projekte

Den ersten Admin legt der Befehl aus ADMIN_BENUTZER / ADMIN_PASSWORT (.env) an, falls noch
kein Admin existiert.
"""
import importlib
import os
from datetime import timedelta
from decimal import Decimal as D

from django.apps import apps as django_apps
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone


class Command(BaseCommand):
    help = "Plattform einrichten (Stammdaten, Nummernkreise, erster Admin). Mit --demo auch Beispieldaten."

    def add_arguments(self, parser):
        parser.add_argument("--demo", action="store_true", help="Beispielbenutzer, -kunden und -projekte anlegen")

    def handle(self, *args, **opts):
        from apps.core.models import Benutzer, Firma, KIEinstellungen, Nummernkreis

        Firma.aktuell()
        KIEinstellungen.aktuell()
        for schluessel, vorgabe in Nummernkreis.STANDARD.items():
            Nummernkreis.objects.get_or_create(schluessel=schluessel, defaults=vorgabe)
        self.stdout.write("Firma, KI-Einstellungen und Nummernkreise bereit.")

        for app in django_apps.get_app_configs():
            if not app.name.startswith("apps."):
                continue
            try:
                modul = importlib.import_module(f"{app.name}.startdaten")
            except ModuleNotFoundError as fehler:
                if fehler.name != f"{app.name}.startdaten":
                    raise
                continue
            if hasattr(modul, "einrichten"):
                modul.einrichten(ausgabe=self.stdout.write)

        name = os.environ.get("ADMIN_BENUTZER", "").strip()
        passwort = os.environ.get("ADMIN_PASSWORT", "").strip()
        if name and passwort and not Benutzer.objects.filter(rolle="admin").exists():
            Benutzer.objects.create_superuser(username=name, password=passwort, rolle="admin", first_name=os.environ.get("ADMIN_VORNAME", ""))
            self.stdout.write(self.style.SUCCESS(f"Admin „{name}“ angelegt."))

        from apps.core import suche

        if opts["demo"]:
            self.demo()
        anzahl = suche.alles_neu_indexieren()
        self.stdout.write(f"Suchindex: {anzahl} Einträge.")
        self.stdout.write(self.style.SUCCESS("Fertig."))

    @transaction.atomic
    def demo(self):
        from apps.core.models import Benutzer
        from apps.kunden.models import Kunde
        from apps.projekte.models import Notiz, Projekt

        benutzer = {}
        for username, vorname, nachname, rolle, farbe, monteur in [
            ("meister", "Stefan", "Meister", "meister", "#2F6B4F", False),
            ("werkstatt", "Jonas", "Werkstatt", "werkstatt", "#8A5A2B", False),
            ("monteur", "Lukas", "Monteur", "monteur", "#3B6EA8", True),
            ("monteur2", "Tim", "Monteur", "monteur", "#7A4E9B", True),
        ]:
            u, neu = Benutzer.objects.get_or_create(username=username, defaults={"first_name": vorname, "last_name": nachname, "rolle": rolle, "farbe": farbe, "ist_monteur": monteur})
            if neu:
                u.set_password("demo-passwort")
                u.save()
            benutzer[username] = u
        if Kunde.objects.filter(importiert_aus="Demo").exists():
            self._demo_betrieb(benutzer)
            self.stdout.write("Demodaten sind schon vorhanden.")
            return
        kunden = [
            dict(anrede="Frau", vorname="Sabine", nachname="Keller", strasse="Lindenweg 4", plz="88212", ort="Ravensburg", telefon="0751 1234567", email="s.keller@example.de", bewertung="top", quelle="Empfehlung"),
            dict(anrede="Herr", vorname="Thomas", nachname="Brenner", strasse="Hauptstraße 12", plz="88250", ort="Weingarten", mobil="0170 1234567", email="thomas.brenner@example.de"),
            dict(typ="gewerbe", firma="Praxis Dr. Huber", anrede="Frau", titel="Dr.", vorname="Anna", nachname="Huber", strasse="Bahnhofstraße 3", plz="88045", ort="Friedrichshafen", email="info@praxis-huber.example", zahlungsziel_tage=30),
            dict(typ="hausverwaltung", firma="Bodensee Immobilien GmbH", nachname="Fischer", vorname="Markus", anrede="Herr", strasse="Seestraße 40", plz="88131", ort="Lindau", email="verwaltung@bodensee-immo.example", e_rechnung=True),
            dict(typ="partner", firma="Hausservice Süd GmbH", nachname="Wagner", strasse="Industriestraße 8", plz="88214", ort="Ravensburg", email="auftraege@hausservice-sued.example", e_rechnung=True, zahlungsziel_tage=30),
            dict(anrede="Familie", nachname="Schmid", strasse="Am Hang 7", plz="88069", ort="Tettnang", telefon="07542 98765", bewertung="schwierig", bewertung_notiz="Zahlt spät, viele Nachforderungen"),
        ]
        objs = [Kunde.objects.create(importiert_aus="Demo", **k) for k in kunden]
        heute = timezone.localdate()
        projekte = [
            (objs[0], "Einbauschrank Dachschräge Flur", "einbau", "angebot", "Einbauschrank in der Dachschräge, weiß matt lackiert, grifflos mit Push-to-open, Innenleben mit Fachböden und Kleiderstange."),
            (objs[1], "Küche Neubau", "kueche", "fertigung", "Küchenzeile 3,60 m mit Hochschränken, Fronten Eiche Halifax, Arbeitsplatte Kompakt HPL."),
            (objs[2], "Empfangstheke Praxis", "innenausbau", "auftrag", "Empfangstheke mit Ablage, Schubkästen und Kabeldurchlass, Fronten HPL weiß."),
            (objs[3], "Wohnungsübergabe Seestraße – Türen einstellen", "wartung", "montage", "Innentüren einstellen, zwei Schlösser tauschen, Silikonfugen Bad."),
            (objs[4], "Auftrag 2026-4711: Küchenfront tauschen", "wartung", "abrechnung", "Beschädigte Küchenfront austauschen, Bänder nachstellen."),
            (objs[0], "Sideboard Wohnzimmer", "moebel", "anfrage", "Lowboard 2,40 m für TV, Eiche, mit Schubkästen."),
            (objs[5], "Garderobe Eingang", "moebel", "verloren", "Garderobe mit Bank und Schuhschrank."),
        ]
        for i, (kunde, titel, art, status, beschreibung) in enumerate(projekte):
            p = Projekt.objects.create(
                kunde=kunde, titel=titel, art=art, status=status, beschreibung=beschreibung, verantwortlich=benutzer["meister"],
                anfrage_datum=heute - timedelta(days=30 - i * 3), wunschtermin=heute + timedelta(days=20 + i * 7) if status in ("anfrage", "angebot", "auftrag") else None,
                montage_von=heute + timedelta(days=2 + i) if status in ("fertigung", "montage", "auftrag") else None,
                externe_referenz="2026-4711" if kunde.typ == "partner" else "", abrechnung_nach_stunden=art == "wartung",
                verloren_grund="Preis zu hoch" if status == "verloren" else "",
            )
            if status in ("fertigung", "montage", "auftrag", "abrechnung"):
                p.monteure.add(benutzer["monteur"])
            Notiz.objects.create(projekt=p, kunde=kunde, text="Erstes Telefonat: Termin für Aufmaß vereinbart.", autor=benutzer["meister"])
        self._demo_kalkulation(Projekt.objects.get(titel="Einbauschrank Dachschräge Flur"), benutzer["meister"])
        self._demo_betrieb(benutzer)
        self.stdout.write(self.style.SUCCESS(f"Demo: {len(objs)} Kunden, {len(projekte)} Projekte, Benutzer meister/werkstatt/monteur (Passwort demo-passwort)."))

    def _demo_kalkulation(self, projekt, user):
        from apps.kalkulation import engine
        from apps.kalkulation.models import Kalkulation, KalkPosition, Material, Moebeltyp, Oberflaeche

        k = Kalkulation.objects.create(projekt=projekt, titel="Einbauschrank Flur", erstellt_von=user)
        KalkPosition.objects.create(
            kalkulation=k, sortierung=10, bezeichnung="Einbauschrank Dachschräge", moebeltyp=Moebeltyp.objects.filter(name="Einbauschrank").first(),
            breite_mm=2400, hoehe_mm=2300, tiefe_mm=600, material=Material.objects.filter(bezeichnung__startswith="Spanplatte Weiß").first(),
            front_material=Material.objects.filter(bezeichnung="MDF Lackqualität 19 mm").first(), oberflaeche=Oberflaeche.objects.filter(name="Lack deckend").first(),
            stichworte="weiß matt lackiert, grifflos Push-to-open, Fachböden verstellbar, Kleiderstange", anzahl_schubkaesten=2,
        )
        KalkPosition.objects.create(kalkulation=k, sortierung=20, bezeichnung="Blende zur Dachschräge, angepasst", menge=D("1"), festpreis=D("180.00"), stichworte="Passblende lackiert")
        engine.speichern(k)

    def _demo_betrieb(self, benutzer):
        """Termine, Stunden und Belege, damit Startseite, Kalender und Auswertungen etwas zeigen."""
        from datetime import datetime, time

        from apps.belege import services as belege
        from apps.belege.models import Beleg
        from apps.kalender.models import Termin
        from apps.kalkulation.models import Kalkulation
        from apps.projekte.models import Projekt
        from apps.zeiterfassung.models import Zeiteintrag

        if Termin.objects.filter(notiz="Demo").exists():
            return
        heute = timezone.localdate()
        tz = timezone.get_current_timezone()

        def zeitpunkt(tag, stunde, minute=0):
            return datetime.combine(tag, time(stunde, minute), tzinfo=tz)

        def projekt(titel):
            return Projekt.objects.filter(titel=titel, kunde__importiert_aus="Demo").first()

        def werktag(abstand):
            tag = heute + timedelta(days=abstand)
            while tag.weekday() >= 5:
                tag += timedelta(days=1)
            return tag

        termine = [
            ("Aufmaß Sideboard", "aufmass", projekt("Sideboard Wohnzimmer"), werktag(1), (9, 0), (10, 0), ["meister"]),
            ("Montage Küche Brenner", "montage", projekt("Küche Neubau"), werktag(2), (7, 30), (16, 0), ["monteur", "monteur2"]),
            ("Montage Küche Brenner, Tag 2", "montage", projekt("Küche Neubau"), werktag(3), (7, 30), (12, 0), ["monteur"]),
            ("Türen einstellen Seestraße", "wartung", projekt("Wohnungsübergabe Seestraße – Türen einstellen"), werktag(1), (13, 0), (16, 0), ["monteur2"]),
            ("Abstimmung Empfangstheke", "kunde", projekt("Empfangstheke Praxis"), werktag(4), (17, 0), (18, 0), ["meister"]),
        ]
        for titel, art, p, tag, (h1, m1), (h2, m2), teilnehmer in termine:
            if not p:
                continue
            t = Termin.objects.create(titel=titel, art=art, projekt=p, beginn=zeitpunkt(tag, h1, m1), ende=zeitpunkt(tag, h2, m2), ort=p.objekt_adresse, notiz="Demo", erstellt_von=benutzer["meister"])
            t.teilnehmer.set([benutzer[n] for n in teilnehmer])

        kueche, theke, wartung = projekt("Küche Neubau"), projekt("Empfangstheke Praxis"), projekt("Auftrag 2026-4711: Küchenfront tauschen")
        for abstand, wer, p, bereich, von, bis, text in [
            (-6, "werkstatt", kueche, "werkstatt", (7, 0), (16, 0), "Korpusse zuschneiden und bekanten"),
            (-5, "werkstatt", kueche, "werkstatt", (7, 0), (15, 30), "Fronten Eiche, Arbeitsplatte Ausschnitte"),
            (-4, "monteur", kueche, "werkstatt", (7, 0), (12, 0), "Korpusse vormontieren"),
            (-3, "werkstatt", theke, "werkstatt", (7, 0), (16, 0), "Theke Unterbau"),
            (-2, "monteur", wartung, "wartung", (8, 0), (10, 15), "Front getauscht, Bänder nachgestellt"),
        ]:
            if not p:
                continue
            tag = heute + timedelta(days=abstand)
            stunden = D(str(round(((bis[0] * 60 + bis[1]) - (von[0] * 60 + von[1]) - (30 if bis[0] - von[0] >= 6 else 0)) / 60, 2)))
            Zeiteintrag.objects.create(mitarbeiter=benutzer[wer], projekt=p, datum=tag, beginn=time(*von), ende=time(*bis), pause_minuten=30 if bis[0] - von[0] >= 6 else 0, stunden=stunden, bereich=bereich, taetigkeit=text)

        kalk = Kalkulation.objects.filter(projekt__titel="Einbauschrank Dachschräge Flur", projekt__kunde__importiert_aus="Demo").first()
        if kalk and not Beleg.objects.filter(projekt=kalk.projekt).exists():
            from apps.kalkulation import engine
            from apps.kalkulation.angebot import angebot_positionen

            engine.speichern(kalk)
            positionen, _ = angebot_positionen(kalk)
            try:
                angebot = belege.beleg_anlegen(kalk.projekt, "angebot", positionen, kalkulation=kalk, user=benutzer["meister"], betreff="Einbauschrank Dachschräge Flur")
                belege.festschreiben(angebot, benutzer["meister"])
                Beleg.objects.filter(pk=angebot.pk).update(datum=heute - timedelta(days=18))
            except Exception as fehler:  # Demo soll nie am Belegmodul scheitern
                self.stdout.write(f"Demo-Angebot übersprungen: {fehler}")
        self.stdout.write("Demo: Termine, Stunden und ein Angebot angelegt.")
