from django.db import models

from apps.core.models import Benutzer


class SyncEintrag(models.Model):
    """Merkt sich jede vom Handy gesendete Erfassung (Client-UUID), damit Wiederholungen nichts doppelt anlegen."""

    client_uuid = models.UUIDField(unique=True)
    benutzer = models.ForeignKey(Benutzer, on_delete=models.CASCADE, related_name="sync_eintraege")
    art = models.CharField(max_length=30)
    objekt_typ = models.CharField(max_length=60, blank=True)
    objekt_id = models.PositiveBigIntegerField(null=True, blank=True)
    antwort = models.JSONField(default=dict, blank=True)
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-angelegt"]
        verbose_name = "Mobil-Sync-Eintrag"
        verbose_name_plural = "Mobil-Sync-Einträge"

    def __str__(self):
        return f"{self.art} {self.client_uuid}"
