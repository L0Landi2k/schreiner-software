"""Notfall: Zugang wieder öffnen, wenn niemand mehr in die App kommt (Handy mit dem Code verloren, Passwort vergessen).

Für Betriebe ohne IT gedacht und über ``plattform notfall <benutzername>`` erreichbar. Setzt ein Startpasswort
(7 Tage gültig, bei der ersten Anmeldung zu ändern), schaltet den zweiten Faktor ab (wird bei der nächsten Anmeldung
neu eingerichtet), hebt die Sperre nach Fehlversuchen auf und meldet alle Geräte dieses Zugangs ab.
Ohne Benutzernamen listet der Befehl die Verwalter auf. Steht im Protokoll des Betriebs.
"""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from apps.plattform.models import Anmeldeversuch, Mitglied, Protokoll
from apps.plattform.sicherheit import startpasswort


class Command(BaseCommand):
    help = "Zugang im Notfall wieder öffnen (neues Startpasswort, zweiter Faktor neu, Sperre aufheben)"

    def add_arguments(self, parser):
        parser.add_argument("benutzername", nargs="?", default="")

    def handle(self, *args, **o):
        name = o["benutzername"].strip()
        if not name:
            self.stdout.write("Verwalter-Zugänge:")
            for m in Mitglied.objects.filter(verwalter=True).select_related("benutzer", "betrieb"):
                self.stdout.write(f"  {m.benutzer.username}  ({m.betrieb.name})")
            self.stdout.write("Aufruf: plattform notfall <benutzername>")
            return
        u = get_user_model().objects.filter(username=name).first()
        if not u:
            raise CommandError(f"Zugang „{name}“ gibt es nicht. Ohne Namen aufrufen, um die Verwalter zu sehen.")
        pw = startpasswort()
        u.set_password(pw)
        u.is_active = True
        u.save()
        m = getattr(u, "mitglied", None)
        if m:
            m.totp_aktiv = False
            m.totp_geheimnis = ""
            m.totp_zuletzt = 0
            m.passwort_aendern = True
            m.startpasswort_bis = timezone.now() + timedelta(days=7)
            m.sitzung_generation += 1
            m.save()
            self._protokoll(m)
        Anmeldeversuch.objects.filter(benutzername__iexact=name, erfolgreich=False).delete()
        self.stdout.write(self.style.SUCCESS(f"Zugang „{name}“ ist wieder offen."))
        self.stdout.write(f"Startpasswort (7 Tage gültig): {pw}")
        self.stdout.write("Bei der Anmeldung legt die Person ein eigenes Passwort fest und richtet den Code am Handy neu ein.")

    def _protokoll(self, m):
        Protokoll.objects.create(betrieb=m.betrieb, aktion="verwaltung", liste="_zugang", schluessel=m.benutzer.username,
                                 text="Zugang per Notfall-Befehl am Server geöffnet (neues Startpasswort, zweiter Faktor neu)")
