from decimal import Decimal

from django.db import models
from django.utils import timezone

from apps.core.models import Benutzer
from apps.kunden.models import Kunde

D = Decimal


class Wartungsvertrag(models.Model):
    """Rahmenvertrag, z. B. mit dem Wartungspartner. Jeder Einsatz wird ein eigenes Projekt (Kommission)."""

    kunde = models.ForeignKey(Kunde, on_delete=models.PROTECT, related_name="wartungsvertraege")
    bezeichnung = models.CharField(max_length=200)
    vertragsnummer = models.CharField(max_length=60, blank=True)
    stundensatz = models.DecimalField(max_digits=7, decimal_places=2, default=D("80.00"))
    anfahrt_pauschale = models.DecimalField(max_digits=7, decimal_places=2, default=D("0.00"))
    material_zuschlag_prozent = models.DecimalField("Zuschlag auf Monteur-Material %", max_digits=5, decimal_places=2, default=D("10.00"))
    takt_minuten = models.PositiveSmallIntegerField("Abrechnung im Takt von … Minuten", default=15)
    gueltig_ab = models.DateField(default=timezone.localdate)
    gueltig_bis = models.DateField(null=True, blank=True)
    aktiv = models.BooleanField(default=True)
    notizen = models.TextField(blank=True)

    class Meta:
        ordering = ["bezeichnung"]
        verbose_name = "Wartungsvertrag"
        verbose_name_plural = "Wartungsverträge"

    def __str__(self):
        return self.bezeichnung


class Zeiteintrag(models.Model):
    class Bereich(models.TextChoices):
        WERKSTATT = "werkstatt", "Werkstatt"
        MONTAGE = "montage", "Montage"
        FAHRT = "fahrt", "Fahrt"
        BUERO = "buero", "Büro / Planung"
        WARTUNG = "wartung", "Wartung / Reparatur"

    mitarbeiter = models.ForeignKey(Benutzer, on_delete=models.PROTECT, related_name="zeiteintraege")
    projekt = models.ForeignKey("projekte.Projekt", null=True, blank=True, on_delete=models.PROTECT, related_name="zeiteintraege")
    datum = models.DateField(default=timezone.localdate, db_index=True)
    beginn = models.TimeField(null=True, blank=True)
    ende = models.TimeField(null=True, blank=True)
    pause_minuten = models.PositiveSmallIntegerField(default=0)
    stunden = models.DecimalField(max_digits=5, decimal_places=2, default=D("0"))
    bereich = models.CharField(max_length=10, choices=Bereich.choices, default=Bereich.WERKSTATT)
    taetigkeit = models.CharField(max_length=300, blank=True)
    laeuft = models.BooleanField("Stoppuhr läuft", default=False)
    gestartet = models.DateTimeField(null=True, blank=True)
    abrechenbar = models.BooleanField(default=True)
    abgerechnet_in = models.ForeignKey("belege.Beleg", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    erfasst_mobil = models.BooleanField(default=False)
    angelegt = models.DateTimeField(auto_now_add=True)
    geaendert = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-datum", "-beginn"]
        verbose_name = "Zeiteintrag"
        verbose_name_plural = "Zeiteinträge"

    def __str__(self):
        return f"{self.mitarbeiter} {self.datum:%d.%m.%Y} {self.stunden} h"

    @property
    def ueber_mitternacht(self):
        return bool(self.beginn and self.ende and self.ende < self.beginn)

    def brutto_minuten(self):
        """Minuten von Beginn bis Ende (ohne Pausenabzug); Ende vor Beginn heißt: über Mitternacht."""
        if not (self.beginn and self.ende):
            return None
        start = self.beginn.hour * 60 + self.beginn.minute
        ende = self.ende.hour * 60 + self.ende.minute
        minuten = ende - start
        if minuten < 0:
            minuten += 24 * 60
        return minuten

    def netto_minuten(self):
        brutto = self.brutto_minuten()
        if brutto is None:
            return int((D(self.stunden or 0) * 60).quantize(D("1")))
        return max(brutto - (self.pause_minuten or 0), 0)

    def stunden_berechnen(self):
        if self.beginn and self.ende:
            self.stunden = (D(self.netto_minuten()) / D(60)).quantize(D("0.01"))
        return self.stunden

    @property
    def ist_abgerechnet(self):
        return self.abgerechnet_in_id is not None

    @property
    def laufzeit_sekunden(self):
        if not (self.laeuft and self.gestartet):
            return 0
        return max(int((timezone.now() - self.gestartet).total_seconds()), 0)

    def save(self, *args, **kwargs):
        if self.beginn and self.ende and not self.laeuft:
            self.stunden_berechnen()
        super().save(*args, **kwargs)


class Materialbeleg(models.Model):
    """Material, das ein Monteur unterwegs kauft (Bon-Foto), wird beim Auftrag mit abgerechnet."""

    projekt = models.ForeignKey("projekte.Projekt", on_delete=models.PROTECT, related_name="materialbelege")
    mitarbeiter = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL)
    datum = models.DateField(default=timezone.localdate)
    haendler = models.CharField(max_length=150, blank=True)
    beschreibung = models.CharField(max_length=300)
    betrag_netto = models.DecimalField(max_digits=10, decimal_places=2, default=D("0"))
    betrag_brutto = models.DecimalField(max_digits=10, decimal_places=2, default=D("0"))
    weiterberechnen = models.BooleanField(default=True)
    zuschlag_prozent = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    foto = models.ForeignKey("projekte.Dokument", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    abgerechnet_in = models.ForeignKey("belege.Beleg", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-datum"]
        verbose_name = "Materialbeleg"
        verbose_name_plural = "Materialbelege"

    def __str__(self):
        return f"{self.beschreibung} {self.betrag_netto} €"
