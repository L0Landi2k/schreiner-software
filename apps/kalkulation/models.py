from decimal import Decimal

from django.db import models
from django.urls import reverse
from django.utils import timezone

from apps.core.models import Benutzer, Nummernkreis
from apps.projekte.models import Projekt

D = Decimal


# ---------------------------------------------------------------------------
# Stammdaten
# ---------------------------------------------------------------------------


class Lieferant(models.Model):
    class Schnittstelle(models.TextChoices):
        KEINE = "keine", "Keine (Preise manuell)"
        DATANORM = "datanorm", "DATANORM-Datei"
        IDS = "ids", "IDS-Connect"
        API = "api", "Eigene API"
        CSV = "csv", "CSV / Excel-Preisliste"

    name = models.CharField(max_length=200)
    kurzname = models.CharField(max_length=40, blank=True)
    sortiment = models.CharField(max_length=300, blank=True, help_text="z. B. Platten, Massivholz")
    kundennummer = models.CharField("Unsere Kundennr.", max_length=60, blank=True)
    email_bestellung = models.EmailField("E-Mail für Bestellungen", blank=True)
    telefon = models.CharField(max_length=40, blank=True)
    website = models.CharField(max_length=200, blank=True)
    shop_url = models.CharField("Shop / Login", max_length=300, blank=True)
    schnittstelle = models.CharField(max_length=12, choices=Schnittstelle.choices, default=Schnittstelle.KEINE)
    mail_domains = models.CharField("E-Mail-Domains", max_length=300, blank=True, help_text="Kommagetrennt, zur Erkennung im Posteingang")
    notizen = models.TextField(blank=True)
    aktiv = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        verbose_name = "Lieferant"
        verbose_name_plural = "Lieferanten"

    def __str__(self):
        return self.kurzname or self.name


class Materialart(models.Model):
    """Reiter in der Kalkulation. Trägt die Standardzuschläge (z. B. Spanplatte +30 % Verschnitt)."""

    class Gruppe(models.TextChoices):
        PLATTE = "platte", "Plattenwerkstoff"
        MASSIVHOLZ = "massivholz", "Massivholz"
        KANTE = "kante", "Kanten"
        BESCHLAG = "beschlag", "Beschläge"
        SCHUBKASTEN = "schubkasten", "Schubkästen"
        KLEINMATERIAL = "kleinmaterial", "Kleinmaterial"
        GLAS = "glas", "Glas / Spiegel"
        SONSTIGES = "sonstiges", "Sonstiges"

    name = models.CharField(max_length=100, unique=True)
    gruppe = models.CharField(max_length=20, choices=Gruppe.choices)
    verschnitt_prozent = models.DecimalField("Verschnitt %", max_digits=5, decimal_places=2, default=D("0"))
    materialzuschlag_prozent = models.DecimalField(
        "Materialgemeinkosten % (leer = Standard)", max_digits=5, decimal_places=2, null=True, blank=True
    )
    einheit = models.CharField(max_length=10, default="m²")
    in_schnellkalkulation = models.BooleanField("Als Reiter in der Schnellkalkulation", default=False)
    sortierung = models.PositiveSmallIntegerField(default=100)
    beschreibung = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["sortierung", "name"]
        verbose_name = "Materialart"
        verbose_name_plural = "Materialarten"

    def __str__(self):
        return self.name


class Material(models.Model):
    class Einheit(models.TextChoices):
        M2 = "m²", "m²"
        LFM = "lfm", "lfm"
        STK = "Stk", "Stück"
        M3 = "m³", "m³"
        SET = "Set", "Set"
        PAAR = "Paar", "Paar"
        L = "l", "Liter"
        KG = "kg", "kg"
        PAK = "Pak", "Paket"

    bezeichnung = models.CharField(max_length=200)
    materialart = models.ForeignKey(Materialart, on_delete=models.PROTECT, related_name="materialien")
    hersteller = models.CharField(max_length=100, blank=True)
    dekor = models.CharField(max_length=100, blank=True, help_text="z. B. Weiß Premium, Eiche Halifax")
    dekornummer = models.CharField(max_length=50, blank=True, help_text="z. B. W1000 ST9")
    staerke_mm = models.DecimalField("Stärke mm", max_digits=6, decimal_places=1, null=True, blank=True)
    format_laenge_mm = models.PositiveIntegerField("Plattenlänge mm", null=True, blank=True)
    format_breite_mm = models.PositiveIntegerField("Plattenbreite mm", null=True, blank=True)
    einheit = models.CharField(max_length=6, choices=Einheit.choices, default=Einheit.M2)
    preis = models.DecimalField("Einkaufspreis netto je Einheit", max_digits=10, decimal_places=2, default=D("0"))
    preis_stand = models.DateField(default=timezone.localdate)
    verpackungseinheit = models.DecimalField("Mindestmenge / VE", max_digits=8, decimal_places=2, null=True, blank=True)
    lagerartikel = models.BooleanField("Normalerweise vorrätig", default=False)
    aktiv = models.BooleanField(default=True)
    notizen = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["materialart__sortierung", "bezeichnung"]
        verbose_name = "Material"
        verbose_name_plural = "Materialien"

    def __str__(self):
        teile = [self.bezeichnung]
        if self.dekornummer and self.dekornummer not in self.bezeichnung:
            teile.append(self.dekornummer)
        return " · ".join(teile)

    @property
    def platte_m2(self):
        if self.format_laenge_mm and self.format_breite_mm:
            return D(self.format_laenge_mm) * D(self.format_breite_mm) / D(1_000_000)
        return None

    def bester_preis(self):
        """Günstigster aktueller Lieferantenpreis oder Standardpreis."""
        preise = [p for p in self.lieferantenpreise.all() if p.aktiv]
        if not preise:
            return None
        return min(preise, key=lambda p: (not p.bevorzugt, p.preis_je_einheit))

    @property
    def ek_preis(self):
        bester = self.bester_preis()
        return bester.preis_je_einheit if bester else self.preis


class Lieferantenpreis(models.Model):
    class Quelle(models.TextChoices):
        MANUELL = "manuell", "Manuell"
        IMPORT = "import", "Preisliste / DATANORM"
        API = "api", "Schnittstelle"
        ANGEBOT = "angebot", "Lieferantenangebot"

    material = models.ForeignKey(Material, on_delete=models.CASCADE, related_name="lieferantenpreise")
    lieferant = models.ForeignKey(Lieferant, on_delete=models.CASCADE, related_name="preise")
    artikelnummer = models.CharField(max_length=80, blank=True)
    preis_je_einheit = models.DecimalField("Preis netto je Einheit", max_digits=10, decimal_places=2)
    rabatt_prozent = models.DecimalField(max_digits=5, decimal_places=2, default=D("0"))
    stand = models.DateField(default=timezone.localdate)
    quelle = models.CharField(max_length=10, choices=Quelle.choices, default=Quelle.MANUELL)
    bevorzugt = models.BooleanField(default=False)
    aktiv = models.BooleanField(default=True)

    class Meta:
        ordering = ["preis_je_einheit"]
        verbose_name = "Lieferantenpreis"
        verbose_name_plural = "Lieferantenpreise"

    def __str__(self):
        return f"{self.lieferant}: {self.preis_je_einheit} €"


class Oberflaeche(models.Model):
    name = models.CharField(max_length=100, unique=True)
    material_eur_m2 = models.DecimalField("Material € je m²", max_digits=8, decimal_places=2, default=D("0"))
    minuten_je_m2 = models.DecimalField("Arbeitszeit min je m²", max_digits=6, decimal_places=1, default=D("0"))
    fremdvergabe = models.BooleanField("Wird außer Haus lackiert", default=False)
    fremd_eur_m2 = models.DecimalField("Fremdpreis € je m²", max_digits=8, decimal_places=2, default=D("0"))
    beschreibung = models.CharField(max_length=300, blank=True)
    sortierung = models.PositiveSmallIntegerField(default=100)
    aktiv = models.BooleanField(default=True)

    class Meta:
        ordering = ["sortierung", "name"]
        verbose_name = "Oberfläche"
        verbose_name_plural = "Oberflächen"

    def __str__(self):
        return self.name


class Arbeitsgang(models.Model):
    class Bezug(models.TextChoices):
        AUFTRAG = "auftrag", "je Auftrag"
        PLATTE = "platte", "je Platte (Zuschnitt)"
        KANTE_LFM = "kante_lfm", "je lfm Kante"
        TEIL = "teil", "je Teil"
        KORPUS = "korpus", "je Korpus"
        FRONT = "front", "je Front"
        SCHUBKASTEN = "schubkasten", "je Schubkasten"
        LACK_M2 = "lack_m2", "je m² Lackfläche"
        MASSIV_M2 = "massiv_m2", "je m² Massivholz"
        MONTAGE_KORPUS = "montage_korpus", "Montage je Korpus"
        MANUELL = "manuell", "manuell (Stunden)"

    class Bereich(models.TextChoices):
        WERKSTATT = "werkstatt", "Werkstatt"
        MONTAGE = "montage", "Montage"

    schluessel = models.SlugField(max_length=40, unique=True)
    name = models.CharField(max_length=120)
    bezug = models.CharField(max_length=20, choices=Bezug.choices)
    minuten = models.DecimalField("Minuten je Bezugsgröße", max_digits=7, decimal_places=1, default=D("0"))
    bereich = models.CharField(max_length=10, choices=Bereich.choices, default=Bereich.WERKSTATT)
    automatisch = models.BooleanField("Automatisch ansetzen", default=True)
    sortierung = models.PositiveSmallIntegerField(default=100)
    aktiv = models.BooleanField(default=True)

    class Meta:
        ordering = ["sortierung", "name"]
        verbose_name = "Arbeitsgang"
        verbose_name_plural = "Arbeitsgänge"

    def __str__(self):
        return self.name


class Beschlagregel(models.Model):
    """Regel: aus Maßen ergibt sich ein Beschlag, z. B. Türhöhe bis 1600 mm → 3 Topfbänder."""

    class Typ(models.TextChoices):
        BAND = "band", "Bänder je Tür (nach Höhe)"
        SCHUBKASTEN = "schubkasten", "Schubkasten (nach Korpustiefe)"
        GRIFF = "griff", "Griff je Front"
        KLAPPE = "klappe", "Klappenbeschlag"
        SOCKEL = "sockel", "Sockelfüße je Korpus"
        BODENTRAEGER = "bodentraeger", "Bodenträger je Fachboden"

    typ = models.CharField(max_length=15, choices=Typ.choices)
    name = models.CharField(max_length=150)
    material = models.ForeignKey(Material, on_delete=models.PROTECT, related_name="+")
    masz_von_mm = models.PositiveIntegerField("Maß von (mm)", default=0)
    masz_bis_mm = models.PositiveIntegerField("Maß bis (mm)", default=99999)
    anzahl = models.DecimalField("Anzahl je Teil", max_digits=6, decimal_places=2, default=D("1"))
    variante = models.CharField(max_length=40, blank=True, help_text="z. B. Standard, Push-to-open, Soft-Close")
    aktiv = models.BooleanField(default=True)

    class Meta:
        ordering = ["typ", "variante", "masz_von_mm"]
        verbose_name = "Beschlagregel"
        verbose_name_plural = "Beschlagregeln"

    def __str__(self):
        return f"{self.get_typ_display()}: {self.masz_von_mm}–{self.masz_bis_mm} mm → {self.anzahl} × {self.material}"


class Moebeltyp(models.Model):
    """Vorlage für die Schnellkalkulation: wie aus Ansichtsfläche ein Korpus wird."""

    name = models.CharField(max_length=100, unique=True)
    standard_tiefe_mm = models.PositiveIntegerField(default=600)
    fachboden_abstand_mm = models.PositiveIntegerField("Fachboden alle … mm", default=350, help_text="0 = keine Fachböden")
    korpus_breite_max_mm = models.PositiveIntegerField("Max. Korpusbreite mm", default=1200, help_text="Breitere Möbel werden in mehrere Korpusse geteilt")
    mit_rueckwand = models.BooleanField(default=True)
    mit_fronten = models.BooleanField("Fronten über ganze Fläche", default=True)
    tuer_breite_max_mm = models.PositiveIntegerField("Max. Türbreite mm", default=600)
    sockelfuesse = models.BooleanField(default=False)
    korrektur_prozent = models.DecimalField("Erfahrungskorrektur %", max_digits=5, decimal_places=2, default=D("0"), help_text="+/- auf den errechneten Preis, aus Nachkalkulation")
    textvorlage = models.TextField(blank=True, help_text="Stichworte für den Angebotstext")
    sortierung = models.PositiveSmallIntegerField(default=100)
    aktiv = models.BooleanField(default=True)

    class Meta:
        ordering = ["sortierung", "name"]
        verbose_name = "Möbeltyp"
        verbose_name_plural = "Möbeltypen"

    def __str__(self):
        return self.name


class KalkulationsEinstellungen(models.Model):
    """Zentrale Sätze des Vollkostenschemas. Pflege nur durch den Admin."""

    stundensatz_werkstatt = models.DecimalField("Stundensatz Werkstatt €", max_digits=7, decimal_places=2, default=D("80.00"))
    stundensatz_montage = models.DecimalField("Stundensatz Montage €", max_digits=7, decimal_places=2, default=D("80.00"))
    kleinmaterial_prozent = models.DecimalField("Kleinmaterial % auf Material", max_digits=5, decimal_places=2, default=D("3.00"))
    materialgemeinkosten_prozent = models.DecimalField("Materialgemeinkosten %", max_digits=5, decimal_places=2, default=D("15.00"))
    fremdleistung_zuschlag_prozent = models.DecimalField("Zuschlag Fremdleistungen %", max_digits=5, decimal_places=2, default=D("12.00"))
    wagnis_gewinn_prozent = models.DecimalField("Wagnis und Gewinn %", max_digits=5, decimal_places=2, default=D("10.00"))
    gewinn_auf_lohn = models.BooleanField(
        "Gewinnzuschlag auch auf Lohn",
        default=True,
        help_text="Aus, wenn der Stundensatz den Gewinn schon enthält – dann nur auf Material und Fremdleistungen.",
    )
    mwst_prozent = models.DecimalField("Umsatzsteuer %", max_digits=4, decimal_places=2, default=D("19.00"))
    anfahrt_pauschale = models.DecimalField("Anfahrt je Fahrt €", max_digits=7, decimal_places=2, default=D("60.00"))
    montage_personen = models.PositiveSmallIntegerField("Monteure je Einsatz", default=2)
    rundung_auf = models.DecimalField("Verkaufspreis runden auf €", max_digits=6, decimal_places=2, default=D("5.00"))
    preise_veraltet_tage = models.PositiveSmallIntegerField("Preis gilt als veraltet nach Tagen", default=90)
    auftragskosten_verteilen = models.BooleanField("Planung/Anfahrt auf Positionen verteilen", default=True)
    standard_korpusmaterial = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    standard_rueckwand = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    standard_kante = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angebot_gueltig_tage = models.PositiveSmallIntegerField("Angebot gültig Tage", default=30)
    geaendert = models.DateTimeField(auto_now=True)
    geaendert_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        verbose_name = "Kalkulationseinstellungen"
        verbose_name_plural = "Kalkulationseinstellungen"

    @classmethod
    def aktuell(cls):
        obj = cls.objects.order_by("pk").first()
        return obj or cls.objects.create()

    def als_dict(self):
        felder = [
            "stundensatz_werkstatt", "stundensatz_montage", "kleinmaterial_prozent", "materialgemeinkosten_prozent",
            "fremdleistung_zuschlag_prozent", "wagnis_gewinn_prozent", "gewinn_auf_lohn", "mwst_prozent",
            "anfahrt_pauschale", "montage_personen", "rundung_auf", "auftragskosten_verteilen",
        ]
        daten = {}
        for f in felder:
            wert = getattr(self, f)
            daten[f] = str(wert) if isinstance(wert, Decimal) else wert
        return daten


# ---------------------------------------------------------------------------
# Kalkulation
# ---------------------------------------------------------------------------


class Kalkulation(models.Model):
    class Status(models.TextChoices):
        ENTWURF = "entwurf", "Entwurf"
        FREIGEGEBEN = "freigegeben", "Freigegeben"
        ARCHIV = "archiv", "Archiviert"

    nummer = models.CharField(max_length=20, unique=True, editable=False)
    projekt = models.ForeignKey(Projekt, on_delete=models.CASCADE, related_name="kalkulationen")
    titel = models.CharField(max_length=200, default="Kalkulation")
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.ENTWURF)
    exakte_plattenkosten = models.BooleanField(
        "Exakte Plattenkosten", default=False, help_text="Ganze Platten statt m² plus Verschnitt berechnen"
    )
    mit_montage = models.BooleanField(default=True)
    anzahl_fahrten = models.PositiveSmallIntegerField("Anfahrten", default=1)
    planung_stunden = models.DecimalField("Planung/Aufmaß Stunden (leer = Standard)", max_digits=6, decimal_places=2, null=True, blank=True)
    parameter = models.JSONField(default=dict, blank=True, help_text="Sätze zum Zeitpunkt der Kalkulation")
    ergebnis = models.JSONField(default=dict, blank=True)
    netto = models.DecimalField(max_digits=12, decimal_places=2, default=D("0"))
    brutto = models.DecimalField(max_digits=12, decimal_places=2, default=D("0"))
    notiz = models.TextField(blank=True)
    erstellt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angelegt = models.DateTimeField(auto_now_add=True)
    geaendert = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-angelegt"]
        verbose_name = "Kalkulation"
        verbose_name_plural = "Kalkulationen"

    def __str__(self):
        return f"{self.nummer} {self.titel}"

    def get_absolute_url(self):
        return reverse("kalkulation:detail", args=[self.pk])

    def save(self, *args, **kwargs):
        if not self.nummer:
            self.nummer = Nummernkreis.naechste("kalkulation")
        if not self.parameter:
            self.parameter = KalkulationsEinstellungen.aktuell().als_dict()
        super().save(*args, **kwargs)

    @property
    def ist_detail(self):
        return any(p.ist_detail for p in self.positionen.all())


class KalkPosition(models.Model):
    """Ein Möbelstück bzw. eine Angebotsposition."""

    class Seiten(models.TextChoices):
        SICHT = "sicht", "Sichtseiten"
        KOMPLETT = "komplett", "Komplett (innen und außen)"

    kalkulation = models.ForeignKey(Kalkulation, on_delete=models.CASCADE, related_name="positionen")
    sortierung = models.PositiveSmallIntegerField(default=10)
    bezeichnung = models.CharField(max_length=200, default="Möbel")
    menge = models.DecimalField(max_digits=8, decimal_places=2, default=D("1"))
    moebeltyp = models.ForeignKey(Moebeltyp, null=True, blank=True, on_delete=models.SET_NULL)
    stichworte = models.CharField("Stichworte für den Angebotstext", max_length=500, blank=True, help_text="z. B. grifflos, weiß matt, Push-to-open")
    langtext = models.TextField("Angebotstext", blank=True)
    # Schnellkalkulation
    breite_mm = models.PositiveIntegerField(null=True, blank=True)
    hoehe_mm = models.PositiveIntegerField(null=True, blank=True)
    tiefe_mm = models.PositiveIntegerField(null=True, blank=True)
    materialart = models.ForeignKey(Materialart, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    material = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    front_material = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    mit_kanten = models.BooleanField(default=True)
    kante = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    oberflaeche = models.ForeignKey(Oberflaeche, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    oberflaeche_umfang = models.CharField(max_length=10, choices=Seiten.choices, default=Seiten.SICHT)
    anzahl_tueren = models.PositiveSmallIntegerField(null=True, blank=True, help_text="leer = automatisch")
    anzahl_schubkaesten = models.PositiveSmallIntegerField(default=0)
    anzahl_fachboeden = models.PositiveSmallIntegerField(null=True, blank=True, help_text="leer = automatisch")
    montage_stunden = models.DecimalField("Montagestunden (leer = automatisch)", max_digits=6, decimal_places=2, null=True, blank=True)
    zuschlag_prozent = models.DecimalField("Auf-/Abschlag %", max_digits=6, decimal_places=2, default=D("0"))
    festpreis = models.DecimalField("Festpreis netto je Stück", max_digits=10, decimal_places=2, null=True, blank=True)
    ist_detail = models.BooleanField(default=False, help_text="Wird aus Bauteilen gerechnet")
    optional = models.BooleanField("Optionale Position", default=False)

    class Meta:
        ordering = ["sortierung", "pk"]
        verbose_name = "Kalkulationsposition"
        verbose_name_plural = "Kalkulationspositionen"

    def __str__(self):
        return self.bezeichnung

    @property
    def masse_text(self):
        teile = [str(x) for x in [self.breite_mm, self.hoehe_mm, self.tiefe_mm] if x]
        return " × ".join(teile) + " mm" if teile else ""


class Bauteil(models.Model):
    class Typ(models.TextChoices):
        KORPUS = "korpus", "Korpus"
        FRONT = "front", "Front / Tür"
        SCHUBKASTEN = "schubkasten", "Schubkasten"
        PLATTE = "platte", "Plattenteil"
        MASSIVHOLZ = "massivholz", "Massivholzteil"
        ARTIKEL = "artikel", "Artikel / Beschlag"
        ARBEIT = "arbeit", "Arbeitsgang"
        FREMD = "fremd", "Fremdleistung"
        SONDER = "sonder", "Sonderkosten"

    class FrontArt(models.TextChoices):
        TUER = "tuer", "Drehtür"
        SCHUBKASTENFRONT = "schubkastenfront", "Schubkastenfront"
        KLAPPE = "klappe", "Klappe"
        BLENDE = "blende", "Blende / fest"

    position = models.ForeignKey(KalkPosition, on_delete=models.CASCADE, related_name="bauteile")
    sortierung = models.PositiveSmallIntegerField(default=10)
    typ = models.CharField(max_length=12, choices=Typ.choices)
    bezeichnung = models.CharField(max_length=200, blank=True)
    anzahl = models.DecimalField(max_digits=8, decimal_places=2, default=D("1"))
    laenge_mm = models.PositiveIntegerField("Länge/Höhe mm", null=True, blank=True)
    breite_mm = models.PositiveIntegerField("Breite mm", null=True, blank=True)
    tiefe_mm = models.PositiveIntegerField("Tiefe/Dicke mm", null=True, blank=True)
    material = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    rueckwand_material = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    kante = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    kanten_lfm = models.DecimalField("Kanten lfm (leer = automatisch)", max_digits=8, decimal_places=2, null=True, blank=True)
    oberflaeche = models.ForeignKey(Oberflaeche, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    oberflaeche_beidseitig = models.BooleanField(default=True)
    fachboeden = models.PositiveSmallIntegerField(default=0)
    front_art = models.CharField(max_length=20, choices=FrontArt.choices, default=FrontArt.TUER, blank=True)
    beschlag_variante = models.CharField(max_length=40, blank=True)
    arbeitsgang = models.ForeignKey(Arbeitsgang, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    stunden = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    menge = models.DecimalField("Menge (Artikel)", max_digits=10, decimal_places=3, null=True, blank=True)
    einzelpreis = models.DecimalField("Preis netto (Artikel/Fremd/Sonder)", max_digits=10, decimal_places=2, null=True, blank=True)
    zuschlag_prozent = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    ohne_automatik = models.BooleanField("Keine automatischen Arbeitsgänge/Beschläge", default=False)
    notiz = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["sortierung", "pk"]
        verbose_name = "Bauteil"
        verbose_name_plural = "Bauteile"

    def __str__(self):
        return self.bezeichnung or self.get_typ_display()


# ---------------------------------------------------------------------------
# Materialliste, Bestellung, Plattenlager
# ---------------------------------------------------------------------------


class Bestellung(models.Model):
    class Status(models.TextChoices):
        ENTWURF = "entwurf", "Entwurf"
        BESTELLT = "bestellt", "Bestellt"
        BESTAETIGT = "bestaetigt", "Bestätigt"
        TEILGELIEFERT = "teilgeliefert", "Teilweise geliefert"
        GELIEFERT = "geliefert", "Geliefert"
        STORNIERT = "storniert", "Storniert"

    nummer = models.CharField(max_length=20, unique=True, editable=False)
    lieferant = models.ForeignKey(Lieferant, on_delete=models.PROTECT, related_name="bestellungen")
    projekt = models.ForeignKey(Projekt, null=True, blank=True, on_delete=models.PROTECT, related_name="bestellungen")
    status = models.CharField(max_length=15, choices=Status.choices, default=Status.ENTWURF)
    bestellt_am = models.DateField(null=True, blank=True)
    liefertermin = models.DateField(null=True, blank=True)
    lieferadresse = models.CharField(max_length=300, blank=True, default="Werkstatt")
    notiz = models.TextField(blank=True)
    erstellt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-angelegt"]
        verbose_name = "Bestellung"
        verbose_name_plural = "Bestellungen"

    def __str__(self):
        return f"{self.nummer} {self.lieferant}"

    def save(self, *args, **kwargs):
        if not self.nummer:
            self.nummer = Nummernkreis.naechste("bestellung")
        super().save(*args, **kwargs)


class Materialbedarf(models.Model):
    """Eine Zeile der Material-/Bestellliste eines Auftrags (aus der Kalkulation erzeugt)."""

    class Status(models.TextChoices):
        OFFEN = "offen", "Zu bestellen"
        VORRAETIG = "vorraetig", "Vorrätig"
        LAGER = "lager", "Aus Restlager"
        BESTELLT = "bestellt", "Bestellt"
        GELIEFERT = "geliefert", "Geliefert"

    projekt = models.ForeignKey(Projekt, on_delete=models.CASCADE, related_name="materialbedarf")
    kalkulation = models.ForeignKey(Kalkulation, null=True, blank=True, on_delete=models.SET_NULL, related_name="materialbedarf")
    material = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="bedarfe")
    gruppe = models.CharField(max_length=20, default="platte")
    bezeichnung = models.CharField(max_length=250)
    dekor = models.CharField(max_length=120, blank=True)
    artikelnummer = models.CharField(max_length=80, blank=True)
    lieferant = models.ForeignKey(Lieferant, null=True, blank=True, on_delete=models.SET_NULL)
    menge = models.DecimalField(max_digits=10, decimal_places=3)
    einheit = models.CharField(max_length=6, default="m²")
    plattenanzahl = models.PositiveIntegerField(null=True, blank=True)
    ek_preis = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.OFFEN)
    ist_kleinmaterial = models.BooleanField(default=False)
    bestellung = models.ForeignKey(Bestellung, null=True, blank=True, on_delete=models.SET_NULL, related_name="positionen")
    restplatte = models.ForeignKey("Restplatte", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    geliefert_menge = models.DecimalField(max_digits=10, decimal_places=3, default=D("0"))
    notiz = models.CharField(max_length=300, blank=True)
    sortierung = models.PositiveSmallIntegerField(default=100)

    class Meta:
        ordering = ["sortierung", "gruppe", "bezeichnung"]
        verbose_name = "Materialbedarf"
        verbose_name_plural = "Materialbedarf"

    def __str__(self):
        return f"{self.bezeichnung} {self.menge} {self.einheit}"

    @property
    def ek_summe(self):
        return (self.ek_preis or D("0")) * (self.menge or D("0"))

    @property
    def ek_bestellmenge(self):
        """Einkauf für die tatsächliche Bestellmenge: bei Platten ganze Platten × Plattenfläche × Preis je m²."""
        if self.plattenanzahl and self.material_id and self.material.platte_m2 and self.einheit == "m²":
            return (self.ek_preis or D("0")) * D(self.plattenanzahl) * self.material.platte_m2
        return self.ek_summe

    @property
    def bestellmenge_text(self):
        if self.plattenanzahl:
            return f"{self.plattenanzahl} Platte{'n' if self.plattenanzahl != 1 else ''}"
        menge = self.menge.normalize() if self.menge == self.menge.to_integral() else self.menge.quantize(D("0.01"))
        return f"{menge:f} {self.einheit}".replace(".", ",")


class Restplatte(models.Model):
    """Plattenlager light: übrig gebliebene Platten und Reste."""

    material = models.ForeignKey(Material, null=True, blank=True, on_delete=models.SET_NULL, related_name="reste")
    bezeichnung = models.CharField(max_length=200)
    dekor = models.CharField(max_length=100, blank=True)
    dekornummer = models.CharField(max_length=50, blank=True, db_index=True)
    staerke_mm = models.DecimalField(max_digits=6, decimal_places=1, null=True, blank=True)
    laenge_mm = models.PositiveIntegerField(null=True, blank=True)
    breite_mm = models.PositiveIntegerField(null=True, blank=True)
    flaeche_m2 = models.DecimalField("Fläche m²", max_digits=8, decimal_places=3)
    anzahl = models.PositiveSmallIntegerField(default=1)
    lagerort = models.CharField(max_length=100, blank=True)
    herkunft = models.ForeignKey(Projekt, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    reserviert_fuer = models.ForeignKey(Projekt, null=True, blank=True, on_delete=models.SET_NULL, related_name="reservierte_reste")
    verbraucht = models.BooleanField(default=False)
    notiz = models.CharField(max_length=300, blank=True)
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["verbraucht", "-angelegt"]
        verbose_name = "Restplatte"
        verbose_name_plural = "Plattenlager"

    def __str__(self):
        return f"{self.bezeichnung} {self.flaeche_m2} m²"

    def save(self, *args, **kwargs):
        if self.material_id:
            self.dekor = self.dekor or self.material.dekor
            self.dekornummer = self.dekornummer or self.material.dekornummer
            self.staerke_mm = self.staerke_mm or self.material.staerke_mm
        super().save(*args, **kwargs)
