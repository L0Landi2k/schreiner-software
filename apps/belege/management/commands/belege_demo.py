"""Beispieldaten für das Belegmodul: Kunden, Projekte und Belege in verschiedenen Stadien.

    python manage.py belege_demo            # legt Beispiele an (idempotent über Kundennamen)
    python manage.py belege_demo --admin    # zusätzlich Benutzer "admin" / "admin-passwort-123"
"""
from datetime import timedelta
from decimal import Decimal as D

from django.core.management.base import BaseCommand
from django.utils import timezone


class Command(BaseCommand):
    help = "Legt Beispiel-Belege (Angebot, AB, Abschlag, Rechnungen) an."

    def add_arguments(self, parser):
        parser.add_argument("--admin", action="store_true", help="Admin-Benutzer anlegen")

    def handle(self, *args, **opts):
        from apps.core.models import Benutzer
        from apps.kunden.models import Kunde
        from apps.projekte.models import Projekt

        from apps.belege import services

        admin = Benutzer.objects.filter(username="admin").first()
        if opts["admin"] and not admin:
            admin = Benutzer.objects.create_superuser(
                "admin", "admin@example.org", "admin-passwort-123", rolle="admin", first_name="Andrea", last_name="Esser",
                telefon="0151 2345678",
            )
            self.stdout.write("Benutzer admin / admin-passwort-123 angelegt.")
        user = admin

        heute = timezone.localdate()
        if Kunde.objects.filter(nachname="Lindner").exists():
            self.stdout.write("Beispieldaten sind schon vorhanden.")
            return

        lindner = Kunde.objects.create(
            typ=Kunde.Typ.PRIVAT, anrede="Familie", vorname="Julia und Tobias", nachname="Lindner",
            strasse="Kastanienallee 14", plz="80638", ort="München", email="lindner@example.org", telefon="089 1234567",
        )
        p1 = Projekt.objects.create(
            titel="Einbauschrank Flur und Garderobe", kunde=lindner, art=Projekt.Art.EINBAU,
            beschreibung="Raumhoher Einbauschrank in der Dachschräge, Garderobe mit Sitzbank.",
            montage_von=heute - timedelta(days=6), montage_bis=heute - timedelta(days=4),
        )
        angebot = services.beleg_anlegen(p1, "angebot", [
            {"art": "titel", "bezeichnung": "Einbauschrank Flur"},
            {
                "bezeichnung": "Einbauschrank raumhoch mit Dachschräge",
                "langtext": (
                    "Korpus aus 19 mm Spanplatte, melaminbeschichtet in Weiß, Kanten 1 mm ABS. "
                    "Fronten MDF, weiß matt lackiert, grifflos mit Push-to-open. Innen vier verstellbare Fachböden "
                    "und eine Kleiderstange. Dachschräge nach Aufmaß angepasst.\nMaße ca. 2.380 × 2.450 × 620 mm (B × H × T)."
                ),
                "menge": D("1"), "einheit": "Stk", "einzelpreis": D("4380.00"),
            },
            {
                "bezeichnung": "Innenbeleuchtung LED", "langtext": "LED-Profil unter dem Oberboden, Bewegungsmelder, warmweiß 3.000 K.",
                "menge": D("1"), "einheit": "Stk", "einzelpreis": D("390.00"), "optional": True,
            },
            {"art": "titel", "bezeichnung": "Garderobe"},
            {
                "bezeichnung": "Garderobe mit Sitzbank",
                "langtext": "Sitzbank Eiche massiv geölt mit zwei Schubkästen (Vollauszug, Softclose), Rückwand mit sechs Garderobenhaken.",
                "menge": D("1"), "einheit": "Stk", "einzelpreis": D("1640.00"),
            },
            {"bezeichnung": "Lieferung und Montage", "langtext": "Anlieferung, Montage durch zwei Monteure, Entsorgung der Verpackung.",
             "menge": D("6"), "einheit": "Std", "einzelpreis": D("78.00")},
        ], user=user)
        angebot.arbeitskosten_netto = D("1468.00")
        angebot.save()
        angebot = services.festschreiben(angebot, user)
        ab = services.folgebeleg_erstellen(angebot, "auftragsbestaetigung", user=user)
        ab = services.festschreiben(ab, user)
        abschlag = services.folgebeleg_erstellen(ab, "abschlagsrechnung", user=user, abschlag_prozent=D("40"))
        abschlag = services.festschreiben(abschlag, user)
        services.als_bezahlt_markieren(abschlag, user, heute - timedelta(days=10))
        schluss = services.folgebeleg_erstellen(ab, "schlussrechnung", user=user)
        self.stdout.write(f"Projekt {p1}: {angebot.nummer}, {ab.nummer}, {abschlag.nummer}, Schlussrechnung (Entwurf) #{schluss.pk}")

        hv = Kunde.objects.create(
            typ=Kunde.Typ.HAUSVERWALTUNG, firma="Isar Hausverwaltung GmbH", anrede="Frau", vorname="Sabine", nachname="Krämer",
            strasse="Leopoldstraße 88", plz="80802", ort="München", email="technik@isar-hv.example", ust_id="DE298765432",
            e_rechnung=True, zahlungsziel_tage=30,
        )
        p2 = Projekt.objects.create(titel="Wohnungstüren Haus B, 3. OG", kunde=hv, art=Projekt.Art.INNENTUER, externe_referenz="HV-2026-118")
        rechnung = services.beleg_anlegen(p2, "rechnung", [
            {"bezeichnung": "Wohnungseingangstür einstellen und abdichten", "langtext": "Bänder nachgestellt, Dichtung erneuert, Schließblech versetzt.",
             "menge": D("3"), "einheit": "Stk", "einzelpreis": D("145.00")},
            {"bezeichnung": "Arbeitszeit Monteur", "menge": D("4.5"), "einheit": "Std", "einzelpreis": D("72.00")},
            {"bezeichnung": "Anfahrt", "menge": D("1"), "einheit": "psch", "einzelpreis": D("45.00")},
        ], user=user)
        rechnung = services.festschreiben(rechnung, user)
        rechnung.datum = rechnung.datum  # bleibt unverändert
        self.stdout.write(f"Projekt {p2}: {rechnung.nummer}")

        stadt = Kunde.objects.create(
            typ=Kunde.Typ.OEFFENTLICH, firma="Stadt Musterstadt – Hochbauamt", strasse="Rathausplatz 1", plz="80001", ort="Musterstadt",
            email="hochbau@musterstadt.example", leitweg_id="09162000-HBA01-12", e_rechnung=True, zahlungsziel_tage=30,
        )
        p3 = Projekt.objects.create(titel="Theke Bürgerbüro", kunde=stadt, art=Projekt.Art.INNENAUSBAU)
        angebot3 = services.beleg_anlegen(p3, "angebot", [
            {"bezeichnung": "Empfangstheke Bürgerbüro", "langtext": "Theke aus Multiplex Birke mit HPL-Belag anthrazit, barrierefreie Absenkung, Kabelkanal.",
             "menge": D("1"), "einheit": "Stk", "einzelpreis": D("6950.00")},
        ], user=user)
        self.stdout.write(f"Projekt {p3}: Angebot (Entwurf) #{angebot3.pk}")
