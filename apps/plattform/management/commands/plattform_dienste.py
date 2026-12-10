"""Hintergrunddienste: Postfächer per IMAP (alle 5 Minuten), Lieferantenpreise nach Zeitplan (stündlich prüfen),
Protokoll-Inhalte kürzen (täglich). Mit --schleife als Dauerdienst im Container „worker“."""
import logging
import time
from datetime import timedelta

from django.core.management.base import BaseCommand
from django.db import close_old_connections
from django.utils import timezone

from apps.plattform.models import Betrieb, Postfach, Protokoll

log = logging.getLogger("plattform.dienste")
PROTOKOLL_INHALT_TAGE = 365


def einmal(stunde_faellig=True):
    from apps.plattform import imap, preise

    for p in Postfach.objects.filter(aktiv=True, betrieb__aktiv=True).select_related("betrieb"):
        try:
            n = imap.abrufen(p)
            if n:
                log.info("%s: %s neue Mails", p.name, n)
        except Exception as e:  # noqa: BLE001
            p.fehler = str(e)[:500]
            p.save(update_fields=["fehler"])
            log.warning("Postfach %s: %s", p.name, e)
    if stunde_faellig:
        for b in Betrieb.objects.filter(aktiv=True):
            for lieferant, status, info in preise.faellige_abrufen(b):
                log.info("Preise %s/%s: %s %s", b.kurz, lieferant, status, info)
        # Vollständige Inhalte nur ein Jahr; danach bleibt, wer wann was geändert hat (Feldnamen im Text)
        grenze = timezone.now() - timedelta(days=PROTOKOLL_INHALT_TAGE)
        Protokoll.objects.filter(zeit__lt=grenze).exclude(nachher=None, vorher=None).update(vorher=None, nachher=None)


class Command(BaseCommand):
    help = "Postfächer abrufen, Preise nach Zeitplan holen"

    def add_arguments(self, parser):
        parser.add_argument("--schleife", action="store_true")
        parser.add_argument("--takt", type=int, default=300)

    def handle(self, *args, **o):
        if not o["schleife"]:
            einmal()
            return
        letzte = 0.0
        while True:
            close_old_connections()
            jetzt = time.time()
            try:
                einmal(stunde_faellig=jetzt - letzte >= 3600)
                if jetzt - letzte >= 3600:
                    letzte = jetzt
            except Exception:  # noqa: BLE001
                log.exception("Dienstlauf fehlgeschlagen")
            time.sleep(o["takt"])
