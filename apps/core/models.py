from decimal import Decimal

from django.contrib.auth.models import AbstractUser
from django.contrib.postgres.indexes import GinIndex
from django.contrib.postgres.search import SearchVectorField
from django.db import models, transaction
from django.utils import timezone

from .rechte import Rolle


class Benutzer(AbstractUser):
    rolle = models.CharField(max_length=20, choices=Rolle.CHOICES, default=Rolle.MONTEUR)
    kuerzel = models.CharField("Kürzel", max_length=6, blank=True)
    telefon = models.CharField(max_length=40, blank=True)
    farbe = models.CharField("Kalenderfarbe", max_length=7, default="#3F6B5A")
    ist_monteur = models.BooleanField("Wird für Montage eingeplant", default=False)

    class Meta:
        verbose_name = "Benutzer"
        verbose_name_plural = "Benutzer"
        ordering = ["first_name", "last_name", "username"]

    def __str__(self):
        return self.anzeigename

    @property
    def anzeigename(self):
        name = f"{self.first_name} {self.last_name}".strip()
        return name or self.username

    @property
    def initialen(self):
        if self.kuerzel:
            return self.kuerzel.upper()
        teile = [t for t in [self.first_name, self.last_name] if t]
        if teile:
            return "".join(t[0] for t in teile).upper()
        return self.username[:2].upper()

    def darf(self, recht):
        from .rechte import hat_recht

        return hat_recht(self, recht)


class RolleRecht(models.Model):
    """Abweichung von den Standardrechten einer Rolle (vom Admin gesetzt)."""

    rolle = models.CharField(max_length=20, choices=Rolle.CHOICES)
    recht = models.CharField(max_length=60)
    erlaubt = models.BooleanField(default=True)

    class Meta:
        unique_together = [("rolle", "recht")]
        verbose_name = "Rollenrecht"
        verbose_name_plural = "Rollenrechte"


class Firma(models.Model):
    """Firmendaten für Briefkopf, Belege und E-Rechnung. Es gibt genau einen Datensatz."""

    name = models.CharField(max_length=200, default="Schreinerei Mustermann")
    inhaber = models.CharField(max_length=200, blank=True, default="Max Mustermann")
    rechtsform_zusatz = models.CharField("Zusatz", max_length=200, blank=True, default="Meisterbetrieb für Innenausbau")
    strasse = models.CharField(max_length=200, default="Werkstattweg 1")
    plz = models.CharField(max_length=10, default="80000")
    ort = models.CharField(max_length=100, default="Musterstadt")
    land = models.CharField(max_length=2, default="DE")
    telefon = models.CharField(max_length=40, blank=True, default="0000 000000")
    email = models.EmailField(blank=True, default="info@schreinerei-beispiel.de")
    website = models.CharField(max_length=200, blank=True, default="www.schreinerei-beispiel.de")
    ust_id = models.CharField("USt-IdNr.", max_length=20, blank=True, default="DE000000000")
    steuernummer = models.CharField(max_length=30, blank=True, default="000/000/00000")
    handelsregister = models.CharField(max_length=100, blank=True)
    handwerkskammer = models.CharField(max_length=200, blank=True, default="Handwerkskammer (bitte eintragen)")
    bank_name = models.CharField(max_length=100, blank=True, default="Musterbank")
    iban = models.CharField("IBAN", max_length=34, blank=True, default="DE00000000000000000000")
    bic = models.CharField("BIC", max_length=11, blank=True, default="XXXXDEXXXXX")
    logo = models.ImageField(upload_to="firma/", blank=True)
    akzentfarbe = models.CharField(max_length=7, default="#2F4A3F")
    kleinunternehmer = models.BooleanField(default=False)
    # DATEV
    datev_beraternummer = models.CharField(max_length=10, blank=True)
    datev_mandantennummer = models.CharField(max_length=10, blank=True)
    datev_kontenrahmen = models.CharField(max_length=5, default="SKR03", choices=[("SKR03", "SKR 03"), ("SKR04", "SKR 04")])
    datev_erloeskonto_19 = models.CharField(max_length=8, default="8400")
    datev_erloeskonto_7 = models.CharField(max_length=8, default="8300")
    datev_debitor_start = models.PositiveIntegerField(default=10000)
    aktualisiert = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Firmendaten"
        verbose_name_plural = "Firmendaten"

    def __str__(self):
        return self.name

    @classmethod
    def aktuell(cls):
        obj = cls.objects.order_by("pk").first()
        if obj is None:
            obj = cls.objects.create()
        return obj

    @property
    def adresse_einzeilig(self):
        return f"{self.name} · {self.strasse} · {self.plz} {self.ort}"


class Nummernkreis(models.Model):
    """Lückenlose, fortlaufende Nummern (GoBD) – Vergabe nur über ``naechste``."""

    schluessel = models.CharField(max_length=30, unique=True)
    bezeichnung = models.CharField(max_length=100)
    praefix = models.CharField(max_length=10, blank=True)
    jahresbezogen = models.BooleanField(default=True)
    stellen = models.PositiveSmallIntegerField(default=4)
    jahr = models.PositiveIntegerField(default=0)
    zaehler = models.PositiveIntegerField(default=0)
    startwert = models.PositiveIntegerField(default=1)

    STANDARD = {
        "kunde": dict(bezeichnung="Kundennummer", praefix="", jahresbezogen=False, stellen=5, startwert=10001),
        "projekt": dict(bezeichnung="Projekt / Kommission", praefix="", jahresbezogen=True, stellen=3),
        "angebot": dict(bezeichnung="Angebot", praefix="AN", jahresbezogen=True, stellen=4),
        "auftragsbestaetigung": dict(bezeichnung="Auftragsbestätigung", praefix="AB", jahresbezogen=True, stellen=4),
        "rechnung": dict(bezeichnung="Rechnung", praefix="RE", jahresbezogen=True, stellen=4),
        "bestellung": dict(bezeichnung="Bestellung", praefix="BE", jahresbezogen=True, stellen=4),
        "kalkulation": dict(bezeichnung="Kalkulation", praefix="KA", jahresbezogen=True, stellen=4),
    }

    class Meta:
        verbose_name = "Nummernkreis"
        verbose_name_plural = "Nummernkreise"

    def __str__(self):
        return self.bezeichnung

    @property
    def vorschau(self):
        from django.utils import timezone

        jahr = timezone.localdate().year
        zaehler = 0 if (self.jahresbezogen and self.jahr != jahr) else self.zaehler
        return self.formatieren(jahr, max(zaehler + 1, self.startwert))

    def formatieren(self, jahr, wert):
        nummer = str(wert).zfill(self.stellen)
        teile = [t for t in [self.praefix, str(jahr) if self.jahresbezogen else "", nummer] if t]
        return "-".join(teile)

    @classmethod
    def naechste(cls, schluessel, datum=None):
        datum = datum or timezone.localdate()
        with transaction.atomic():
            kreis = cls.objects.select_for_update().filter(schluessel=schluessel).first()
            if kreis is None:
                vorgabe = cls.STANDARD.get(schluessel, dict(bezeichnung=schluessel, praefix=schluessel[:2].upper()))
                cls.objects.get_or_create(schluessel=schluessel, defaults=vorgabe)
                kreis = cls.objects.select_for_update().get(schluessel=schluessel)
            if kreis.jahresbezogen and kreis.jahr != datum.year:
                kreis.jahr = datum.year
                kreis.zaehler = 0
            if kreis.zaehler < kreis.startwert - 1:
                kreis.zaehler = kreis.startwert - 1
            kreis.zaehler += 1
            kreis.save(update_fields=["jahr", "zaehler"])
            return kreis.formatieren(datum.year, kreis.zaehler)


class Schlagwort(models.Model):
    name = models.CharField(max_length=60, unique=True)
    farbe = models.CharField(max_length=7, blank=True)

    class Meta:
        ordering = ["name"]
        verbose_name = "Schlagwort"
        verbose_name_plural = "Schlagwörter"

    def __str__(self):
        return self.name


class AuditLog(models.Model):
    """Protokoll: wer hat wann was geändert (GoBD, Nachvollziehbarkeit)."""

    zeitpunkt = models.DateTimeField(default=timezone.now, db_index=True)
    benutzer = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL)
    aktion = models.CharField(max_length=30)
    objekt_typ = models.CharField(max_length=60)
    objekt_id = models.CharField(max_length=40)
    objekt_text = models.CharField(max_length=255, blank=True)
    details = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ["-zeitpunkt"]
        verbose_name = "Protokolleintrag"
        verbose_name_plural = "Protokoll"
        indexes = [models.Index(fields=["objekt_typ", "objekt_id"])]

    def __str__(self):
        return f"{self.zeitpunkt:%d.%m.%Y %H:%M} {self.aktion} {self.objekt_text}"


class SuchEintrag(models.Model):
    """Zentraler Suchindex über alle Bereiche (Kunde, Projekt, Beleg, Datei, Mail …)."""

    typ = models.CharField(max_length=30)
    objekt_id = models.PositiveBigIntegerField()
    kunde_id = models.PositiveBigIntegerField(null=True, blank=True, db_index=True)
    projekt_id = models.PositiveBigIntegerField(null=True, blank=True, db_index=True)
    titel = models.CharField(max_length=300)
    untertitel = models.CharField(max_length=300, blank=True)
    such_titel = models.CharField(max_length=600, blank=True)
    url = models.CharField(max_length=300)
    text = models.TextField(blank=True)
    datum = models.DateField(null=True, blank=True)
    suchvektor = SearchVectorField(null=True)
    aktualisiert = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("typ", "objekt_id")]
        indexes = [GinIndex(fields=["suchvektor"])]
        verbose_name = "Suchindex-Eintrag"
        verbose_name_plural = "Suchindex"


class KIEinstellungen(models.Model):
    monatsbudget_eur = models.DecimalField(max_digits=8, decimal_places=2, default=Decimal("150.00"))
    usd_eur_kurs = models.DecimalField("Umrechnung 1 USD in EUR", max_digits=6, decimal_places=4, default=Decimal("0.9200"))
    modell_texte = models.CharField(max_length=60, default="claude-opus-5-5")
    modell_posteingang = models.CharField(max_length=60, default="claude-opus-5-5")
    modell_belege = models.CharField(max_length=60, default="claude-opus-5-5")
    aktiv = models.BooleanField("KI verwenden", default=True)
    tonalitaet = models.TextField(
        "Schreibstil für Texte",
        default=(
            "Freundlich, kompetent und handwerklich präzise. Sie-Form. Keine Floskeln, keine Superlative, "
            "keine Emojis. Materialien, Oberflächen und Maße konkret benennen. Kurze Sätze."
        ),
    )

    class Meta:
        verbose_name = "KI-Einstellungen"
        verbose_name_plural = "KI-Einstellungen"

    @classmethod
    def aktuell(cls):
        obj = cls.objects.order_by("pk").first()
        return obj or cls.objects.create()


class KIAufruf(models.Model):
    zeitpunkt = models.DateTimeField(default=timezone.now, db_index=True)
    zweck = models.CharField(max_length=40)
    modell = models.CharField(max_length=60)
    eingabe_tokens = models.PositiveIntegerField(default=0)
    ausgabe_tokens = models.PositiveIntegerField(default=0)
    kosten_eur = models.DecimalField(max_digits=10, decimal_places=4, default=Decimal("0"))
    erfolgreich = models.BooleanField(default=True)
    fehler = models.TextField(blank=True)
    benutzer = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["-zeitpunkt"]
        verbose_name = "KI-Aufruf"
        verbose_name_plural = "KI-Aufrufe"
