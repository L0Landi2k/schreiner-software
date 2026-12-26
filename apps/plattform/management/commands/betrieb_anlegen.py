"""Betrieb (Mandant) anlegen und einen Verwalter zuordnen.

Selbst betrieben: beim ersten Start automatisch aus der .env (``--aus-umgebung``: BETRIEB_NAME, ADMIN_BENUTZER).
Gehostet: je Kunde einmal ``python manage.py betrieb_anlegen "Schreinerei Muster" --kurz muster --verwalter max``.
"""
import os
import secrets

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.utils.text import slugify

from apps.plattform.models import Betrieb, Mitglied
from apps.plattform.sicherheit import startpasswort


class Command(BaseCommand):
    help = "Betrieb anlegen und Verwalter zuordnen"

    def add_arguments(self, parser):
        parser.add_argument("name", nargs="?", default="")
        parser.add_argument("--kurz", default="")
        parser.add_argument("--verwalter", default="", help="Benutzername des Verwalters (wird angelegt, falls neu)")
        parser.add_argument("--email", default="")
        parser.add_argument("--aus-umgebung", action="store_true", help="Nur wenn noch kein Betrieb existiert, Werte aus .env")

    def handle(self, *args, **o):
        User = get_user_model()
        if o["aus_umgebung"]:
            if Betrieb.objects.exists():
                return
            o["name"] = os.environ.get("BETRIEB_NAME", "").strip() or "Mein Betrieb"
            o["verwalter"] = os.environ.get("ADMIN_BENUTZER", "").strip()
        if not o["name"]:
            raise CommandError("Bitte einen Namen angeben.")
        kurz = slugify(o["kurz"] or o["name"])[:50] or "betrieb"
        if Betrieb.objects.filter(kurz=kurz).exists():
            kurz = f"{kurz}-{secrets.token_hex(2)}"
        b = Betrieb.objects.create(name=o["name"], kurz=kurz)
        self.stdout.write(self.style.SUCCESS(f"Betrieb „{b.name}“ ({b.kurz}) angelegt."))
        if o["verwalter"]:
            u = User.objects.filter(username=o["verwalter"]).first()
            pw = None
            if not u:
                pw = startpasswort()
                u = User.objects.create_user(username=o["verwalter"], password=pw, email=o["email"])
            if hasattr(u, "mitglied"):
                raise CommandError(f"{u.username} gehört schon zu einem Betrieb.")
            # Aus .env angelegt (installieren.sh, Cloud-config): das Passwort stand im Klartext in Dateien → beim ersten Anmelden ändern
            aus_env = o["aus_umgebung"] and bool(os.environ.get("ADMIN_PASSWORT", "").strip())
            Mitglied.objects.create(benutzer=u, betrieb=b, verwalter=True, passwort_aendern=bool(pw) or aus_env)
            self.stdout.write(self.style.SUCCESS(f"Verwalter „{u.username}“ zugeordnet." + (f" Startpasswort: {pw}" if pw else "")))
