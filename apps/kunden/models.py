import re
import unicodedata

from django.db import models
from django.urls import reverse

from apps.core.models import Benutzer, Nummernkreis, Schlagwort


def normalisiere_text(wert):
    """Kleinbuchstaben, ohne Akzente/Sonderzeichen – für Dublettenprüfung."""
    if not wert:
        return ""
    wert = unicodedata.normalize("NFKD", wert)
    wert = "".join(z for z in wert if not unicodedata.combining(z))
    wert = wert.lower().replace("ß", "ss")
    wert = re.sub(r"\b(str|strasse|straße)\b\.?", "strasse", wert)
    # Müller = Mueller = Muller
    wert = wert.replace("ae", "a").replace("oe", "o").replace("ue", "u")
    return re.sub(r"[^a-z0-9]", "", wert)


def normalisiere_telefon(wert):
    """+49 (0) 89 / 123-45 → 4989 12345 … nur Ziffern mit Landesvorwahl."""
    if not wert:
        return ""
    ziffern = re.sub(r"[^\d+]", "", wert)
    if ziffern.startswith("+"):
        ziffern = ziffern[1:]
    elif ziffern.startswith("00"):
        ziffern = ziffern[2:]
    elif ziffern.startswith("0"):
        ziffern = "49" + ziffern[1:]
    if ziffern.startswith("490"):
        ziffern = "49" + ziffern[3:]
    return ziffern


class Kunde(models.Model):
    class Typ(models.TextChoices):
        PRIVAT = "privat", "Privatkunde"
        GEWERBE = "gewerbe", "Gewerbekunde"
        HAUSVERWALTUNG = "hausverwaltung", "Hausverwaltung"
        PARTNER = "partner", "Partner / Rahmenvertrag"
        OEFFENTLICH = "oeffentlich", "Öffentlicher Auftraggeber"
        ARCHITEKT = "architekt", "Architekt / Planer"

    class Bewertung(models.TextChoices):
        TOP = "top", "Sehr angenehm"
        NORMAL = "normal", "Normal"
        SCHWIERIG = "schwierig", "Schwierig"

    kundennummer = models.CharField(max_length=20, unique=True, editable=False)
    typ = models.CharField(max_length=20, choices=Typ.choices, default=Typ.PRIVAT)
    anrede = models.CharField(max_length=20, blank=True, choices=[("Herr", "Herr"), ("Frau", "Frau"), ("Familie", "Familie"), ("Firma", "Firma"), ("", "–")])
    titel = models.CharField(max_length=30, blank=True)
    vorname = models.CharField(max_length=100, blank=True)
    nachname = models.CharField(max_length=100, blank=True)
    firma = models.CharField("Firma", max_length=200, blank=True)
    zusatz = models.CharField("Adresszusatz", max_length=200, blank=True)
    strasse = models.CharField("Straße und Hausnummer", max_length=200, blank=True)
    plz = models.CharField("PLZ", max_length=10, blank=True)
    ort = models.CharField(max_length=100, blank=True)
    land = models.CharField(max_length=2, default="DE")
    telefon = models.CharField(max_length=40, blank=True)
    mobil = models.CharField(max_length=40, blank=True)
    email = models.EmailField("E-Mail", blank=True)
    website = models.CharField(max_length=200, blank=True)
    ust_id = models.CharField("USt-IdNr.", max_length=20, blank=True)
    leitweg_id = models.CharField("Leitweg-ID (XRechnung)", max_length=50, blank=True)
    e_rechnung = models.BooleanField("Will E-Rechnung", default=False, help_text="Bei Firmenkunden ab 2027/2028 Pflicht.")
    zahlungsziel_tage = models.PositiveSmallIntegerField(default=14)
    rabatt_prozent = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    bewertung = models.CharField(max_length=12, choices=Bewertung.choices, default=Bewertung.NORMAL)
    bewertung_notiz = models.CharField("Hinweis zur Bewertung", max_length=300, blank=True)
    quelle = models.CharField("Wie gefunden", max_length=100, blank=True)
    notizen = models.TextField(blank=True)
    schlagworte = models.ManyToManyField(Schlagwort, blank=True)
    betreuer = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="betreute_kunden")
    aktiv = models.BooleanField(default=True)
    importiert_aus = models.CharField(max_length=100, blank=True, help_text="z. B. Papierakte 2019")
    zusammengefuehrt_in = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="dubletten")
    angelegt = models.DateTimeField(auto_now_add=True)
    geaendert = models.DateTimeField(auto_now=True)
    angelegt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    # Normalisierte Felder für Dublettenprüfung
    name_norm = models.CharField(max_length=300, blank=True, db_index=True, editable=False)
    email_norm = models.CharField(max_length=254, blank=True, db_index=True, editable=False)
    telefon_norm = models.CharField(max_length=40, blank=True, db_index=True, editable=False)
    mobil_norm = models.CharField(max_length=40, blank=True, db_index=True, editable=False)
    adresse_norm = models.CharField(max_length=300, blank=True, db_index=True, editable=False)

    class Meta:
        ordering = ["nachname", "firma", "vorname"]
        verbose_name = "Kunde"
        verbose_name_plural = "Kunden"

    def __str__(self):
        return self.anzeigename

    def get_absolute_url(self):
        return reverse("kunden:detail", args=[self.pk])

    @property
    def ist_firma(self):
        return self.typ != self.Typ.PRIVAT and bool(self.firma)

    @property
    def personenname(self):
        return " ".join(t for t in [self.titel, self.vorname, self.nachname] if t).strip()

    @property
    def anzeigename(self):
        if self.firma and self.typ != self.Typ.PRIVAT:
            return self.firma
        name = self.personenname
        if self.anrede == "Familie" and self.nachname:
            name = f"Familie {self.nachname}"
        return name or self.firma or f"Kunde {self.kundennummer}"

    @property
    def sortiername(self):
        return self.firma if self.ist_firma else f"{self.nachname}, {self.vorname}".strip(", ")

    @property
    def briefanrede(self):
        if self.anrede == "Herr" and self.nachname:
            return f"Sehr geehrter Herr {' '.join(t for t in [self.titel, self.nachname] if t)}"
        if self.anrede == "Frau" and self.nachname:
            return f"Sehr geehrte Frau {' '.join(t for t in [self.titel, self.nachname] if t)}"
        if self.anrede == "Familie" and self.nachname:
            return f"Sehr geehrte Familie {self.nachname}"
        if not self.ist_firma and self.nachname:
            # Privatkunde ohne Anrede: nicht „Damen und Herren“, sondern mit Namen
            return f"Guten Tag {' '.join(t for t in [self.titel, self.vorname, self.nachname] if t)}"
        return "Sehr geehrte Damen und Herren"

    @property
    def adresszeilen(self):
        zeilen = []
        if self.firma and self.typ != self.Typ.PRIVAT:
            zeilen.append(self.firma)
            if self.personenname:
                zeilen.append(f"z. Hd. {self.anrede + ' ' if self.anrede in ('Herr', 'Frau') else ''}{self.personenname}")
        else:
            if self.anrede == "Familie":
                zeilen.append(f"Familie {self.nachname}")
            else:
                zeilen.append(" ".join(t for t in [self.anrede if self.anrede in ("Herr", "Frau") else "", self.personenname] if t))
        if self.zusatz:
            zeilen.append(self.zusatz)
        if self.strasse:
            zeilen.append(self.strasse)
        if self.plz or self.ort:
            zeilen.append(f"{self.plz} {self.ort}".strip())
        if self.land and self.land != "DE":
            zeilen.append(self.land)
        return [z for z in zeilen if z]

    @property
    def adresse_einzeilig(self):
        return ", ".join(t for t in [self.strasse, f"{self.plz} {self.ort}".strip()] if t)

    def normalisieren(self):
        self.name_norm = normalisiere_text(f"{self.firma} {self.vorname} {self.nachname}")
        self.email_norm = (self.email or "").strip().lower()
        self.telefon_norm = normalisiere_telefon(self.telefon)
        self.mobil_norm = normalisiere_telefon(self.mobil)
        self.adresse_norm = normalisiere_text(f"{self.strasse} {self.plz}")

    def save(self, *args, **kwargs):
        if not self.kundennummer:
            self.kundennummer = Nummernkreis.naechste("kunde")
        self.normalisieren()
        super().save(*args, **kwargs)


class Ansprechpartner(models.Model):
    kunde = models.ForeignKey(Kunde, on_delete=models.CASCADE, related_name="ansprechpartner")
    name = models.CharField(max_length=200)
    funktion = models.CharField(max_length=100, blank=True)
    telefon = models.CharField(max_length=40, blank=True)
    email = models.EmailField(blank=True)
    notiz = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["name"]
        verbose_name = "Ansprechpartner"
        verbose_name_plural = "Ansprechpartner"

    def __str__(self):
        return self.name


class Adresse(models.Model):
    """Weitere Adressen eines Kunden: Liefer-/Objektadressen, abweichende Rechnungsadresse."""

    class Art(models.TextChoices):
        OBJEKT = "objekt", "Objekt / Baustelle"
        LIEFER = "liefer", "Lieferadresse"
        RECHNUNG = "rechnung", "Abweichende Rechnungsadresse"

    kunde = models.ForeignKey(Kunde, on_delete=models.CASCADE, related_name="adressen")
    art = models.CharField(max_length=12, choices=Art.choices, default=Art.OBJEKT)
    bezeichnung = models.CharField(max_length=200, blank=True, help_text="z. B. Ferienwohnung, Objekt Lindenstraße")
    name = models.CharField(max_length=200, blank=True)
    strasse = models.CharField(max_length=200)
    plz = models.CharField(max_length=10)
    ort = models.CharField(max_length=100)
    hinweis = models.CharField(max_length=300, blank=True, help_text="Zugang, Etage, Schlüssel …")

    class Meta:
        verbose_name = "Adresse"
        verbose_name_plural = "Adressen"

    def __str__(self):
        return self.bezeichnung or f"{self.strasse}, {self.ort}"

    @property
    def einzeilig(self):
        return f"{self.strasse}, {self.plz} {self.ort}"
