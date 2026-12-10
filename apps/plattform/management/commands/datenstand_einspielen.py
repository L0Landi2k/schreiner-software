"""Sicherungsdatei oder Teamdatei der Web-App als Datenstand eines Betriebs einspielen (Umzug auf den Server)."""
import json

from django.core.management.base import BaseCommand, CommandError

from apps.plattform.abgleich import system_schreiben
from apps.plattform.mischen import zerlegen
from apps.plattform.models import Betrieb, Datensatz


class Command(BaseCommand):
    help = "Datenstand (JSON der Web-App) einspielen"

    def add_arguments(self, parser):
        parser.add_argument("datei")
        parser.add_argument("--betrieb", default="", help="Kurzname; ohne Angabe der einzige Betrieb")
        parser.add_argument("--ersetzen", action="store_true")

    def handle(self, *args, **o):
        b = Betrieb.objects.get(kurz=o["betrieb"]) if o["betrieb"] else Betrieb.objects.get()
        with open(o["datei"], encoding="utf-8") as f:
            stand = json.load(f)
        if not isinstance(stand.get("materialien"), list):
            raise CommandError("Das ist kein Datenstand der Schreiner-Plattform.")
        if Datensatz.objects.filter(betrieb=b, geloescht=False).exclude(liste__startswith="_").exists() and not o["ersetzen"]:
            raise CommandError("Am Server liegen schon Daten. Mit --ersetzen überschreiben.")
        teile = zerlegen(stand)
        erg = system_schreiben(b, [(l, s, d) for (l, s), d in teile.items()], "Datenstand eingespielt", geraet="Befehl")
        self.stdout.write(self.style.SUCCESS(f"{len(teile)} Datensätze eingespielt, Stand {erg['stand']}."))
