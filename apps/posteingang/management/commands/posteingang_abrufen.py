"""Mails aller aktiven Postfächer abrufen und sortieren.

    python manage.py posteingang_abrufen                 # einmal
    python manage.py posteingang_abrufen --schleife      # dauerhaft (Worker-Container), alle 300 s
    python manage.py posteingang_abrufen --schleife --intervall 120

Im Schleifenbetrieb werden zwischen den Abrufen wartende Scans (Lieferscheine,
Altakten) ausgelesen. Beenden mit Strg+C bzw. SIGTERM (docker stop) – der
laufende Schritt wird sauber abgeschlossen.
"""
import logging
import signal
import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections

logger = logging.getLogger("apps.posteingang.worker")


class Command(BaseCommand):
    help = "Ruft Mails aus Microsoft 365 ab, sortiert sie und liest wartende Scans aus."

    def add_arguments(self, parser):
        parser.add_argument("--schleife", action="store_true", help="Dauerhaft laufen (Worker)")
        parser.add_argument("--intervall", type=int, default=300, help="Sekunden zwischen zwei Abrufen (Standard 300)")
        parser.add_argument("--postfach", type=int, help="Nur dieses Postfach (ID)")
        parser.add_argument("--ohne-scans", action="store_true", help="Wartende Scans nicht auslesen")

    def handle(self, *args, **opt):
        self._stopp = False
        if opt["schleife"]:
            signal.signal(signal.SIGTERM, self._beenden)
            signal.signal(signal.SIGINT, self._beenden)
            logger.info("Posteingang-Worker gestartet, Intervall %s s", opt["intervall"])
        while True:
            close_old_connections()
            try:
                self.durchgang(opt)
            except Exception:  # Worker darf nie sterben
                logger.exception("Durchgang fehlgeschlagen")
            if not opt["schleife"] or self._stopp:
                break
            ende = time.monotonic() + max(opt["intervall"], 10)
            while time.monotonic() < ende and not self._stopp:
                if opt["ohne_scans"] or not self.scans(1):
                    time.sleep(1)
        if opt["schleife"]:
            logger.info("Posteingang-Worker beendet")

    def _beenden(self, signum, frame):
        logger.info("Signal %s empfangen – beende nach diesem Schritt", signum)
        self._stopp = True

    def scans(self, limit):
        from apps.posteingang.services import naechste_verarbeiten

        close_old_connections()
        try:
            return naechste_verarbeiten(limit=limit)
        except Exception:
            logger.exception("Scan-Verarbeitung fehlgeschlagen")
            return 0

    def durchgang(self, opt):
        from apps.posteingang import graph
        from apps.posteingang.models import Postfach
        from apps.posteingang.services import abrufen

        postfaecher = Postfach.objects.filter(aktiv=True)
        if opt.get("postfach"):
            postfaecher = postfaecher.filter(pk=opt["postfach"])
        if not postfaecher.exists():
            meldung = "Kein aktives Postfach eingerichtet."
            logger.info(meldung)
            if not opt["schleife"]:
                self.stdout.write(meldung)
        elif not graph.konfiguriert():
            meldung = "Microsoft 365 nicht konfiguriert (M365_TENANT_ID, M365_CLIENT_ID, M365_CLIENT_SECRET) – Abruf übersprungen."
            logger.warning(meldung)
            if not opt["schleife"]:
                self.stdout.write(meldung)
        else:
            client = graph.GraphClient()
            for p in postfaecher:
                if self._stopp:
                    break
                ergebnis = abrufen(p, client)
                (logger.warning if ergebnis.fehler else logger.info)(ergebnis.text)
                if not opt["schleife"]:
                    self.stdout.write(ergebnis.text)
        if not opt["ohne_scans"] and not self._stopp:
            anzahl = self.scans(25)
            if anzahl:
                logger.info("%s Scan(s) ausgelesen", anzahl)
