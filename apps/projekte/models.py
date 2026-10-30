import hashlib
import os

from django.db import models
from django.urls import reverse
from django.utils import timezone

from apps.core.models import Benutzer, Nummernkreis, Schlagwort
from apps.kunden.models import Kunde


class Projekt(models.Model):
    """Ein Auftrag bzw. eine Kommission. Alles (Belege, Mails, Dateien, Stunden) hängt hier."""

    class Status(models.TextChoices):
        ANFRAGE = "anfrage", "Anfrage"
        ANGEBOT = "angebot", "Angebot"
        AUFTRAG = "auftrag", "Auftrag"
        FERTIGUNG = "fertigung", "In Fertigung"
        MONTAGE = "montage", "Montage"
        ABRECHNUNG = "abrechnung", "Abrechnung"
        ABGESCHLOSSEN = "abgeschlossen", "Abgeschlossen"
        VERLOREN = "verloren", "Nicht beauftragt"

    class Art(models.TextChoices):
        MOEBEL = "moebel", "Möbel"
        KUECHE = "kueche", "Küche"
        EINBAU = "einbau", "Einbauschrank"
        INNENTUER = "innentuer", "Innentüren"
        INNENAUSBAU = "innenausbau", "Innenausbau"
        WARTUNG = "wartung", "Wartung / Reparatur"
        SONSTIGES = "sonstiges", "Sonstiges"

    OFFENE_STATUS = [Status.ANFRAGE, Status.ANGEBOT, Status.AUFTRAG, Status.FERTIGUNG, Status.MONTAGE, Status.ABRECHNUNG]
    LAUFENDE_STATUS = [Status.AUFTRAG, Status.FERTIGUNG, Status.MONTAGE, Status.ABRECHNUNG]

    nummer = models.CharField("Kommissionsnummer", max_length=20, unique=True, editable=False)
    titel = models.CharField("Bezeichnung", max_length=200, help_text="z. B. Einbauschrank Flur, Küche Neubau")
    kunde = models.ForeignKey(Kunde, on_delete=models.PROTECT, related_name="projekte")
    art = models.CharField(max_length=20, choices=Art.choices, default=Art.MOEBEL)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ANFRAGE, db_index=True)
    beschreibung = models.TextField(blank=True, help_text="Was soll gebaut werden? Wünsche, Besonderheiten.")
    objekt_bezeichnung = models.CharField("Objekt", max_length=200, blank=True)
    objekt_strasse = models.CharField("Straße", max_length=200, blank=True)
    objekt_plz = models.CharField("PLZ", max_length=10, blank=True)
    objekt_ort = models.CharField("Ort", max_length=100, blank=True)
    objekt_hinweis = models.CharField("Zugang / Hinweis", max_length=300, blank=True)
    verantwortlich = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="verantwortete_projekte")
    monteure = models.ManyToManyField(Benutzer, blank=True, related_name="montage_projekte")
    schlagworte = models.ManyToManyField(Schlagwort, blank=True)
    anfrage_datum = models.DateField(default=timezone.localdate)
    wunschtermin = models.DateField(null=True, blank=True)
    montage_von = models.DateField(null=True, blank=True)
    montage_bis = models.DateField(null=True, blank=True)
    externe_referenz = models.CharField("Auftragsnr. des Kunden", max_length=100, blank=True, help_text="z. B. Auftragsnummer des Wartungspartners")
    wartungsvertrag = models.ForeignKey("zeiterfassung.Wartungsvertrag", null=True, blank=True, on_delete=models.SET_NULL, related_name="auftraege")
    abrechnung_nach_stunden = models.BooleanField(default=False)
    verloren_grund = models.CharField(max_length=300, blank=True)
    angelegt = models.DateTimeField(auto_now_add=True)
    geaendert = models.DateTimeField(auto_now=True)
    angelegt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-angelegt"]
        verbose_name = "Projekt"
        verbose_name_plural = "Projekte"

    def __str__(self):
        return f"{self.nummer} {self.titel}"

    def get_absolute_url(self):
        return reverse("projekte:detail", args=[self.pk])

    @property
    def kommission(self):
        """Kurzname für Lieferanten: Kundenname + Bezeichnung."""
        return f"{self.nummer} {self.kunde.nachname or self.kunde.firma} – {self.titel}"

    @property
    def objekt_adresse(self):
        if self.objekt_strasse or self.objekt_ort:
            return ", ".join(t for t in [self.objekt_strasse, f"{self.objekt_plz} {self.objekt_ort}".strip()] if t)
        return self.kunde.adresse_einzeilig

    @property
    def ist_offen(self):
        return self.status in self.OFFENE_STATUS

    def save(self, *args, **kwargs):
        if not self.nummer:
            self.nummer = Nummernkreis.naechste("projekt")
        if not (self.objekt_strasse or self.objekt_ort) and self.kunde_id:
            self.objekt_strasse = self.kunde.strasse
            self.objekt_plz = self.kunde.plz
            self.objekt_ort = self.kunde.ort
        super().save(*args, **kwargs)


def dokument_pfad(instance, dateiname):
    datum = timezone.localdate()
    if instance.projekt_id:
        basis = f"projekte/{instance.projekt.nummer}"
    elif instance.kunde_id:
        basis = f"kunden/{instance.kunde.kundennummer}"
    else:
        basis = f"eingang/{datum:%Y-%m}"
    name, endung = os.path.splitext(dateiname)
    sicher = "".join(z if z.isalnum() or z in "-_." else "_" for z in name)[:80] or "datei"
    return f"{basis}/{instance.kategorie}/{datum:%Y%m%d}_{sicher}{endung.lower()}"


class Dokument(models.Model):
    """Jede Datei in der Projekt- oder Kundenakte: PDFs, Fotos, Skizzen, Mails, Belege."""

    class Kategorie(models.TextChoices):
        ANFRAGE = "anfrage", "Anfrage"
        ANGEBOT = "angebot", "Angebot"
        AUFTRAGSBESTAETIGUNG = "auftragsbestaetigung", "Auftragsbestätigung"
        RECHNUNG = "rechnung", "Rechnung"
        LIEFERSCHEIN = "lieferschein", "Lieferschein"
        LIEFERANTENANGEBOT = "lieferantenangebot", "Lieferantenangebot"
        LIEFERANTEN_AB = "lieferanten_ab", "AB Lieferant"
        EINGANGSRECHNUNG = "eingangsrechnung", "Eingangsrechnung"
        BESTELLUNG = "bestellung", "Bestellung"
        EMAIL = "email", "E-Mail"
        FOTO = "foto", "Foto"
        SKIZZE = "skizze", "Skizze"
        AUFMASS = "aufmass", "Aufmaß"
        PLAN = "plan", "Plan / Zeichnung"
        MATERIALBELEG = "materialbeleg", "Materialbeleg (Bon)"
        VERTRAG = "vertrag", "Vertrag"
        ALTAKTE = "altakte", "Altakte (Scan)"
        SONSTIGES = "sonstiges", "Sonstiges"

    class Quelle(models.TextChoices):
        UPLOAD = "upload", "Hochgeladen"
        MOBIL = "mobil", "Mobil / Baustelle"
        POSTEINGANG = "posteingang", "Posteingang"
        SCAN = "scan", "Scan"
        SYSTEM = "system", "Von der Plattform erzeugt"

    projekt = models.ForeignKey(Projekt, null=True, blank=True, on_delete=models.PROTECT, related_name="dokumente")
    kunde = models.ForeignKey(Kunde, null=True, blank=True, on_delete=models.PROTECT, related_name="dokumente")
    kategorie = models.CharField(max_length=30, choices=Kategorie.choices, default=Kategorie.SONSTIGES, db_index=True)
    titel = models.CharField(max_length=300)
    datei = models.FileField(upload_to=dokument_pfad, max_length=400)
    dateiname = models.CharField(max_length=300, blank=True)
    mime_typ = models.CharField(max_length=100, blank=True)
    groesse = models.PositiveBigIntegerField(default=0)
    sha256 = models.CharField(max_length=64, blank=True, db_index=True)
    datum = models.DateField(default=timezone.localdate, db_index=True)
    quelle = models.CharField(max_length=20, choices=Quelle.choices, default=Quelle.UPLOAD)
    text_inhalt = models.TextField("Erkannter Text", blank=True)
    metadaten = models.JSONField(default=dict, blank=True)
    unveraenderbar = models.BooleanField(default=False, help_text="Archivierter Beleg (GoBD)")
    notiz = models.CharField(max_length=500, blank=True)
    hochgeladen_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-datum", "-angelegt"]
        verbose_name = "Dokument"
        verbose_name_plural = "Dokumente"

    def __str__(self):
        return self.titel

    @property
    def ist_bild(self):
        return (self.mime_typ or "").startswith("image/")

    @property
    def ist_pdf(self):
        return self.mime_typ == "application/pdf" or self.dateiname.lower().endswith(".pdf")

    def save(self, *args, **kwargs):
        if self.datei and not self.sha256:
            try:
                self.datei.open("rb")
                h = hashlib.sha256()
                for block in self.datei.chunks():
                    h.update(block)
                self.sha256 = h.hexdigest()
                self.groesse = self.datei.size
                self.datei.seek(0)
            except (FileNotFoundError, ValueError):
                pass
        if self.datei and not self.dateiname:
            self.dateiname = os.path.basename(self.datei.name)
        if not self.mime_typ and self.dateiname:
            import mimetypes

            self.mime_typ = mimetypes.guess_type(self.dateiname)[0] or "application/octet-stream"
        if not self.kunde_id and self.projekt_id:
            self.kunde_id = self.projekt.kunde_id
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        if self.unveraenderbar:
            raise ValueError("Archivierte Belege dürfen nicht gelöscht werden (GoBD).")
        return super().delete(*args, **kwargs)


class Notiz(models.Model):
    projekt = models.ForeignKey(Projekt, null=True, blank=True, on_delete=models.CASCADE, related_name="notizen")
    kunde = models.ForeignKey(Kunde, null=True, blank=True, on_delete=models.CASCADE, related_name="notizen_eintraege")
    text = models.TextField()
    wichtig = models.BooleanField(default=False)
    autor = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL)
    quelle = models.CharField(max_length=20, default="buero")
    angelegt = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-angelegt"]
        verbose_name = "Notiz"
        verbose_name_plural = "Notizen"

    def __str__(self):
        return self.text[:60]


class Aufmass(models.Model):
    """Aufmaß vor Ort: Maßliste, Skizze und Fotos – direkt im Projekt."""

    projekt = models.ForeignKey(Projekt, on_delete=models.CASCADE, related_name="aufmasse")
    titel = models.CharField(max_length=200, default="Aufmaß")
    datum = models.DateField(default=timezone.localdate)
    raum = models.CharField(max_length=100, blank=True)
    masse = models.JSONField(default=list, blank=True, help_text="[{bezeichnung, breite, hoehe, tiefe, anzahl, notiz}] in mm")
    notizen = models.TextField(blank=True)
    skizze = models.ForeignKey(Dokument, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    erstellt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL)
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-datum", "-angelegt"]
        verbose_name = "Aufmaß"
        verbose_name_plural = "Aufmaße"

    def __str__(self):
        return f"{self.titel} {self.datum:%d.%m.%Y}"
