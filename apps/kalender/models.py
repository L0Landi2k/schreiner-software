from django.db import models

from apps.core.models import Benutzer


class Termin(models.Model):
    class Art(models.TextChoices):
        MONTAGE = "montage", "Montage"
        AUFMASS = "aufmass", "Aufmaß"
        KUNDE = "kunde", "Kundentermin"
        LIEFERUNG = "lieferung", "Lieferung"
        WARTUNG = "wartung", "Wartung / Reparatur"
        INTERN = "intern", "Intern"
        ABWESEND = "abwesend", "Urlaub / Abwesend"

    titel = models.CharField(max_length=200)
    art = models.CharField(max_length=12, choices=Art.choices, default=Art.MONTAGE)
    beginn = models.DateTimeField(db_index=True)
    ende = models.DateTimeField()
    ganztaegig = models.BooleanField(default=False)
    projekt = models.ForeignKey("projekte.Projekt", null=True, blank=True, on_delete=models.CASCADE, related_name="termine")
    teilnehmer = models.ManyToManyField(Benutzer, blank=True, related_name="termine")
    ort = models.CharField(max_length=300, blank=True)
    notiz = models.TextField(blank=True)
    erstellt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["beginn"]
        verbose_name = "Termin"
        verbose_name_plural = "Termine"

    def __str__(self):
        return f"{self.titel} {self.beginn:%d.%m.%Y}"
