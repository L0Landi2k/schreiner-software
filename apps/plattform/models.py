"""Server-Fundament der Web-App: Betriebe (Mandanten), Mitglieder, Datensätze, Protokoll, Postfächer.

Jeder Betrieb ist vom anderen vollständig getrennt; alle Abfragen laufen über ``betrieb``.
"""
from django.conf import settings
from django.db import models


class Betrieb(models.Model):
    name = models.CharField(max_length=200)
    kurz = models.SlugField(max_length=60, unique=True, help_text="Kurzname, z. B. für die Anmeldeseite")
    stand = models.BigIntegerField(default=0, help_text="Letzte vergebene Datensatz-Version")
    zwei_faktor_pflicht = models.BooleanField(
        default=True, help_text="Zweiter Faktor Pflicht für alle Rollen mit Preisen und für Verwalter"
    )
    aktiv = models.BooleanField(default=True)
    erstellt = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Betrieb"
        verbose_name_plural = "Betriebe"

    def __str__(self):
        return self.name


class Mitglied(models.Model):
    """Anmeldekonto eines Betriebs. Die Person in der Web-App ist ``db.benutzer[id=person_id]``."""

    benutzer = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="mitglied")
    betrieb = models.ForeignKey(Betrieb, on_delete=models.CASCADE, related_name="mitglieder")
    person_id = models.CharField(max_length=60, blank=True)
    verwalter = models.BooleanField(default=False)
    totp_geheimnis = models.CharField(max_length=64, blank=True)
    totp_aktiv = models.BooleanField(default=False)
    totp_zuletzt = models.BigIntegerField(default=0, help_text="Letzter verwendeter Zeitschritt (gegen Wiederverwendung)")
    sitzung_generation = models.PositiveIntegerField(default=1, help_text="Erhöhen meldet alle Geräte ab")
    passwort_aendern = models.BooleanField(default=False, help_text="Startpasswort: bei nächster Anmeldung ändern")
    startpasswort_bis = models.DateTimeField(null=True, blank=True, help_text="Startpasswort gilt bis (leer = unbegrenzt)")
    oidc_kennung = models.JSONField(default=dict, blank=True, help_text="Feste Kennung je Anbieter (Microsoft tid:oid, Google sub)")

    class Meta:
        verbose_name = "Mitglied"
        verbose_name_plural = "Mitglieder"

    def __str__(self):
        return f"{self.benutzer.username} ({self.betrieb})"


class Datensatz(models.Model):
    betrieb = models.ForeignKey(Betrieb, on_delete=models.CASCADE, related_name="datensaetze")
    liste = models.CharField(max_length=40)
    schluessel = models.CharField(max_length=200)
    daten = models.JSONField(null=True, blank=True)
    version = models.BigIntegerField()
    geloescht = models.BooleanField(default=False)
    geaendert = models.DateTimeField(auto_now=True)
    geaendert_zeit = models.BigIntegerField(default=0, help_text="Zeitpunkt der Änderung am Gerät (ms), gedeckelt auf Serverzeit")
    geaendert_von = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        verbose_name = "Datensatz"
        verbose_name_plural = "Datensätze"
        constraints = [models.UniqueConstraint(fields=["betrieb", "liste", "schluessel"], name="datensatz_eindeutig")]
        indexes = [models.Index(fields=["betrieb", "version"])]


class Protokoll(models.Model):
    """Unveränderliches Änderungsprotokoll. Dient auch als Versionsgeschichte für die Zusammenführung."""

    betrieb = models.ForeignKey(Betrieb, on_delete=models.CASCADE, related_name="protokoll")
    zeit = models.DateTimeField(auto_now_add=True)
    benutzer = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    aktion = models.CharField(max_length=30)  # neu, geaendert, geloescht, abgelehnt, anmeldung, verwaltung, ...
    liste = models.CharField(max_length=40, blank=True)
    schluessel = models.CharField(max_length=200, blank=True)
    version = models.BigIntegerField(null=True, blank=True)
    vorher = models.JSONField(null=True, blank=True)
    nachher = models.JSONField(null=True, blank=True)
    text = models.CharField(max_length=300, blank=True)
    geraet = models.CharField(max_length=200, blank=True)

    class Meta:
        verbose_name = "Protokolleintrag"
        verbose_name_plural = "Protokoll"
        ordering = ["-id"]
        indexes = [models.Index(fields=["betrieb", "liste", "schluessel", "version"]), models.Index(fields=["betrieb", "-id"])]

    def save(self, *args, **kwargs):
        if self.pk:
            raise ValueError("Protokolleinträge sind unveränderlich.")
        super().save(*args, **kwargs)


class Anmeldeversuch(models.Model):
    benutzername = models.CharField(max_length=150, db_index=True)
    ip = models.GenericIPAddressField(null=True, blank=True, db_index=True)
    zeit = models.DateTimeField(auto_now_add=True, db_index=True)
    erfolgreich = models.BooleanField(default=False)


class Postfach(models.Model):
    """IMAP-Postfach (Gmail privat mit App-Passwort, GMX, Web.de, Zoho, IONOS, Strato ...)."""

    betrieb = models.ForeignKey(Betrieb, on_delete=models.CASCADE, related_name="postfaecher")
    name = models.CharField(max_length=100)
    server = models.CharField(max_length=200)
    port = models.PositiveIntegerField(default=993)
    benutzername = models.CharField(max_length=200)
    passwort_verschluesselt = models.TextField(blank=True)
    ordner = models.CharField(max_length=100, default="INBOX")
    aktiv = models.BooleanField(default=True)
    # Senden über dasselbe Postfach (SMTP, gleiche Zugangsdaten); leer = vom Anbieter abgeleitet
    senden = models.BooleanField(default=False, help_text="Mails aus der Plattform über dieses Postfach senden")
    smtp_server = models.CharField(max_length=200, blank=True)
    smtp_port = models.PositiveIntegerField(default=0, help_text="0 = automatisch (465 bzw. Anbieter)")
    absender = models.CharField(max_length=200, blank=True, help_text="Absenderadresse, leer = Benutzername")
    absender_name = models.CharField(max_length=200, blank=True, help_text="Anzeigename, z. B. Firmenname")
    letzte_uid = models.BigIntegerField(default=0, help_text="Veraltet, siehe ordner_stand (bleibt für ältere Stände)")
    uid_validity = models.BigIntegerField(default=0, help_text="Veraltet, siehe ordner_stand")
    ordner_stand = models.JSONField(
        default=dict, blank=True,
        help_text="UID-Marke je IMAP-Ordner: {ordner: {art, validity, uid, erst}}. Die Marke steht nur hinter Mails, "
                  "die als Datensatz existieren.",
    )
    seit = models.DateField(null=True, blank=True, help_text="Erstabruf ab diesem Tag (aus postRegeln.erstabrufTage)")
    gezaehlt = models.JSONField(default=dict, blank=True, help_text="Zählprobe des letzten Abrufs")
    zuletzt = models.DateTimeField(null=True, blank=True)
    fehler = models.CharField(max_length=500, blank=True)

    class Meta:
        verbose_name = "Postfach"
        verbose_name_plural = "Postfächer"


class Datei(models.Model):
    """Datei am Server (z. B. PDF-Anhang einer Mail). Ausgeliefert nur an Mitglieder desselben Betriebs."""

    betrieb = models.ForeignKey(Betrieb, on_delete=models.CASCADE, related_name="dateien")
    name = models.CharField(max_length=255)
    typ = models.CharField(max_length=120, blank=True)
    inhalt = models.FileField(upload_to="plattform/%Y/%m/")
    groesse = models.PositiveIntegerField(default=0)
    sha = models.CharField(max_length=64, blank=True, db_index=True, help_text="sha256 des Inhalts (gleiche Datei nur einmal)")
    nur_preise = models.BooleanField(default=True, help_text="Nur für Rollen mit Preisen sichtbar (z. B. Mail-Anhänge)")
    kennung = models.CharField(
        max_length=80, blank=True,
        help_text="Verweis aus dem Datenstand der Web-App (foto:<id>, dok:d<sha>) für Fotos und Belegdateien der Geräte",
    )
    erstellt = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["betrieb", "kennung"], condition=~models.Q(kennung=""), name="datei_kennung_eindeutig"),
        ]


class Zugangsschluessel(models.Model):
    """Schlüssel, mit dem ein Lieferant Preise einspielt. Gespeichert wird nur der Hash."""

    betrieb = models.ForeignKey(Betrieb, on_delete=models.CASCADE, related_name="schluessel")
    lieferant_id = models.CharField(max_length=60)
    name = models.CharField(max_length=120, blank=True)
    hash = models.CharField(max_length=64, unique=True)
    anfang = models.CharField(max_length=12, help_text="Erste Zeichen zum Wiedererkennen")
    aktiv = models.BooleanField(default=True)
    erstellt = models.DateTimeField(auto_now_add=True)
    zuletzt = models.DateTimeField(null=True, blank=True)


class Preiszugang(models.Model):
    """Zugangsdaten für den Abruf einer Preisliste (Link mit Anmeldung) je Lieferant. Passwort verschlüsselt."""

    betrieb = models.ForeignKey(Betrieb, on_delete=models.CASCADE, related_name="preiszugaenge")
    lieferant_id = models.CharField(max_length=60)
    benutzername = models.CharField(max_length=200, blank=True)
    passwort_verschluesselt = models.TextField(blank=True)
    kopfzeile = models.CharField(max_length=100, blank=True, help_text="z. B. Authorization, falls der Lieferant einen Schlüssel im Kopf erwartet")
    kopfwert_verschluesselt = models.TextField(blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["betrieb", "lieferant_id"], name="preiszugang_eindeutig")]
