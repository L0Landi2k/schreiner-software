import secrets

from django.db import models
from django.utils import timezone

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

    #: Diese Arten belegen die Teilnehmer (Konfliktprüfung, Auslastung). „Lieferung“ und „Intern“
    #: (z. B. Werkstatt-Notiz, Erinnerung) blockieren niemanden.
    BLOCKIERENDE_ARTEN = (Art.MONTAGE, Art.WARTUNG, Art.ABWESEND, Art.AUFMASS, Art.KUNDE)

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

    @property
    def dauer_text(self):
        if self.ganztaegig:
            tage = (timezone.localtime(self.ende).date() - timezone.localtime(self.beginn).date()).days + 1
            return "ganztägig" if tage <= 1 else f"{tage} Tage"
        von, bis = timezone.localtime(self.beginn), timezone.localtime(self.ende)
        if von.date() == bis.date():
            return f"{von:%H:%M}–{bis:%H:%M}"
        return f"{von:%d.%m. %H:%M} – {bis:%d.%m. %H:%M}"

    @property
    def blockiert(self):
        """Montagen, Wartungen und Abwesenheiten blocken die Teilnehmer."""
        return self.art in self.BLOCKIERENDE_ARTEN


def _neues_token():
    return secrets.token_urlsafe(32)


class KalenderAbo(models.Model):
    """Geheimer Link je Benutzer, um den Kalender in Outlook/Handy zu abonnieren (ICS)."""

    benutzer = models.OneToOneField(Benutzer, on_delete=models.CASCADE, related_name="kalender_abo")
    token = models.CharField(max_length=64, unique=True, default=_neues_token)
    angelegt = models.DateTimeField(auto_now_add=True)
    zuletzt_abgerufen = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Kalender-Abo"
        verbose_name_plural = "Kalender-Abos"

    def __str__(self):
        return f"Kalender-Abo {self.benutzer}"

    def neu_erzeugen(self):
        self.token = _neues_token()
        self.save(update_fields=["token"])

    @classmethod
    def fuer(cls, benutzer):
        abo, _ = cls.objects.get_or_create(benutzer=benutzer)
        return abo
