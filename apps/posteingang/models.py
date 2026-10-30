"""Posteingang: Mails aus Microsoft 365, Lieferscheine, Altakten-Import.

Mails werden über Microsoft Graph abgerufen, per Regel oder KI einer Kategorie
zugeordnet und direkt in Outlook in den passenden Unterordner verschoben.
Was das System nicht sicher erkennt, landet unter „Prüfen“ – ein Mensch ordnet
zu und das System merkt sich die Korrektur als Sortierregel.
"""
from datetime import timedelta
from decimal import Decimal

from django.db import models
from django.urls import reverse
from django.utils import timezone

from apps.core.models import Benutzer

D = Decimal


class Kategorie(models.TextChoices):
    KUNDENANFRAGE = "kundenanfrage", "Kundenanfragen"
    KUNDE_LAUFEND = "kunde_laufend", "Kunden laufend"
    LIEFERSCHEIN = "lieferschein", "Lieferscheine"
    AUFTRAGSBESTAETIGUNG = "auftragsbestaetigung", "Auftragsbestätigungen"
    LIEFERANTENANGEBOT = "lieferantenangebot", "Lieferantenangebote"
    EINGANGSRECHNUNG = "eingangsrechnung", "Eingangsrechnungen"
    WARTUNG = "wartung", "Wartung und Reparatur"
    AUSGEHENDE_ANFRAGE = "ausgehende_anfrage", "Ausgehende Anfragen"
    WERBUNG = "werbung", "Werbung"
    SONSTIGES = "sonstiges", "Sonstiges"
    PRUEFEN = "pruefen", "Prüfen"


# Kurzbeschreibung, Icon und Farbe je Kategorie (für Oberfläche und KI-Prompt)
KATEGORIE_INFO = {
    Kategorie.KUNDENANFRAGE: ("Neue Anfrage eines (möglichen) Kunden: Möbel, Küche, Einbauschrank, Türen, Innenausbau", "sparkles", "oak"),
    Kategorie.KUNDE_LAUFEND: ("Mail eines Kunden zu einem laufenden Auftrag oder Angebot (Rückfragen, Termine, Freigaben)", "users", "accent"),
    Kategorie.LIEFERSCHEIN: ("Lieferschein eines Lieferanten (meist PDF im Anhang)", "truck", "info"),
    Kategorie.AUFTRAGSBESTAETIGUNG: ("Auftrags- oder Bestellbestätigung eines Lieferanten mit Liefertermin", "file-check", "info"),
    Kategorie.LIEFERANTENANGEBOT: ("Angebot oder Preisauskunft eines Lieferanten", "badge-euro", "info"),
    Kategorie.EINGANGSRECHNUNG: ("Rechnung oder Gutschrift eines Lieferanten oder Dienstleisters an uns", "receipt", "warn"),
    Kategorie.WARTUNG: ("Wartungs- oder Reparaturauftrag, Schadensmeldung, Auftrag eines Wartungspartners", "wrench", "accent"),
    Kategorie.AUSGEHENDE_ANFRAGE: ("Von uns gesendete Preis- oder Angebotsanfrage an einen Lieferanten", "send", ""),
    Kategorie.WERBUNG: ("Newsletter, Werbung, Messeeinladung, Rabattaktion, Umfrage – alles ohne konkreten Geschäftsvorfall", "ban", ""),
    Kategorie.SONSTIGES: ("Alles andere mit Bezug zum Betrieb (Behörden, Bank, Versicherung, intern) – bleibt im Posteingang", "mail", ""),
    Kategorie.PRUEFEN: ("Nicht sicher zuzuordnen – ein Mensch entscheidet", "circle-alert", "warn"),
}

# Ordnernamen in Outlook (Unterordner unter „Posteingang“). Leer = nicht verschieben.
STANDARD_ORDNER = {
    Kategorie.KUNDENANFRAGE: "Kundenanfragen",
    Kategorie.KUNDE_LAUFEND: "Kunden laufend",
    Kategorie.LIEFERSCHEIN: "Lieferscheine",
    Kategorie.AUFTRAGSBESTAETIGUNG: "Auftragsbestätigungen",
    Kategorie.LIEFERANTENANGEBOT: "Lieferantenangebote",
    Kategorie.EINGANGSRECHNUNG: "Eingangsrechnungen",
    Kategorie.WARTUNG: "Wartung und Reparatur",
    Kategorie.WERBUNG: "Werbung",
    Kategorie.PRUEFEN: "Prüfen",
}

# Diese Kategorien enthalten Einkaufspreise und sind nur mit „preise.einkauf“ sichtbar
VERTRAULICHE_KATEGORIEN = {Kategorie.EINGANGSRECHNUNG, Kategorie.LIEFERANTENANGEBOT}


class Einstellungen(models.Model):
    """Globale Einstellungen des Posteingangs (genau ein Datensatz)."""

    konfidenz_schwelle = models.DecimalField(
        "Sicherheit für automatisches Sortieren", max_digits=3, decimal_places=2, default=D("0.80"),
        help_text="0,80 = ab 80 % Sicherheit wird automatisch sortiert, sonst „Prüfen“.",
    )
    erinnerung_tage = models.PositiveSmallIntegerField("Erinnern bei Preisanfragen ohne Antwort nach Tagen", default=3)
    rechnungen_weiterleiten_an = models.EmailField(
        "Eingangsrechnungen weiterleiten an", blank=True,
        help_text="z. B. Belegtransfer-Adresse von DATEV Unternehmen online. Leer = nicht weiterleiten (wie bisher manuell).",
    )
    anhang_max_mb = models.PositiveSmallIntegerField("Anhänge bis MB übernehmen", default=25)
    ki_klassifikation = models.BooleanField("KI für unklare Mails verwenden", default=True)
    ki_belege = models.BooleanField("KI zum Auslesen von Lieferscheinen und Belegen", default=True)
    geaendert = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Posteingang-Einstellungen"
        verbose_name_plural = "Posteingang-Einstellungen"

    @classmethod
    def aktuell(cls):
        obj = cls.objects.order_by("pk").first()
        return obj or cls.objects.create()


class Postfach(models.Model):
    name = models.CharField(max_length=100, help_text="z. B. Info, Büro, Bestellung")
    adresse = models.EmailField("Adresse / UPN", unique=True)
    aktiv = models.BooleanField(default=True)
    verschieben = models.BooleanField("In Outlook in Ordner sortieren", default=True)
    gesendete_pruefen = models.BooleanField("Gesendete Preisanfragen verfolgen", default=True)
    abruf_ab = models.DateField("Mails abrufen ab", default=timezone.localdate, help_text="Beim ersten Abruf werden nur Mails ab diesem Tag gelesen.")
    ordner = models.JSONField("Ordner-Zuordnung", default=dict, blank=True, help_text="{kategorie: {name, id}}")
    delta_link = models.TextField(blank=True, editable=False)
    delta_link_gesendet = models.TextField(blank=True, editable=False)
    letzter_abruf = models.DateTimeField(null=True, blank=True)
    letzter_erfolg = models.DateTimeField(null=True, blank=True)
    letzter_fehler = models.TextField(blank=True)
    abgerufen_gesamt = models.PositiveIntegerField(default=0)
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        verbose_name = "Postfach"
        verbose_name_plural = "Postfächer"

    def __str__(self):
        return f"{self.name} ({self.adresse})"

    def ordnername(self, kategorie):
        eintrag = (self.ordner or {}).get(kategorie)
        if eintrag is None:
            return STANDARD_ORDNER.get(kategorie, "")
        return (eintrag or {}).get("name", "")

    def ordner_id(self, kategorie):
        return ((self.ordner or {}).get(kategorie) or {}).get("id", "")

    @property
    def status(self):
        if not self.aktiv:
            return ("plain", "Pausiert")
        if self.letzter_fehler:
            return ("bad", "Fehler")
        if self.letzter_erfolg:
            return ("ok", "Verbunden")
        return ("warn", "Noch nicht abgerufen")


class EingangsMail(models.Model):
    class Status(models.TextChoices):
        NEU = "neu", "Neu"
        SORTIERT = "sortiert", "Sortiert"
        PRUEFEN = "pruefen", "Prüfen"
        ERLEDIGT = "erledigt", "Erledigt"

    class Richtung(models.TextChoices):
        EINGANG = "eingang", "Eingang"
        AUSGANG = "ausgang", "Gesendet"

    class Quelle(models.TextChoices):
        REGEL = "regel", "Regel"
        KI = "ki", "KI"
        MANUELL = "manuell", "Manuell"
        SYSTEM = "system", "Automatisch"

    postfach = models.ForeignKey(Postfach, null=True, blank=True, on_delete=models.SET_NULL, related_name="mails")
    graph_id = models.CharField(max_length=300, blank=True, db_index=True)
    internet_message_id = models.CharField(max_length=500, unique=True)
    conversation_id = models.CharField(max_length=300, blank=True, db_index=True)
    richtung = models.CharField(max_length=10, choices=Richtung.choices, default=Richtung.EINGANG)
    absender_name = models.CharField(max_length=300, blank=True)
    absender = models.CharField("Absender-Adresse", max_length=300, blank=True, db_index=True)
    empfaenger = models.JSONField(default=list, blank=True)
    cc = models.JSONField(default=list, blank=True)
    betreff = models.CharField(max_length=500, blank=True)
    empfangen = models.DateTimeField(default=timezone.now, db_index=True)
    text = models.TextField(blank=True)
    text_auszug = models.CharField(max_length=500, blank=True)
    hat_anhaenge = models.BooleanField(default=False)
    anhaenge = models.ManyToManyField("projekte.Dokument", blank=True, related_name="eingangsmails")
    kopfzeilen = models.JSONField(default=dict, blank=True, help_text="Ausgewählte Mail-Header (List-Unsubscribe …)")

    kategorie = models.CharField(max_length=30, choices=Kategorie.choices, default=Kategorie.PRUEFEN, db_index=True)
    vorschlag = models.CharField("Vorschlag bei „Prüfen“", max_length=30, choices=Kategorie.choices, blank=True)
    konfidenz = models.DecimalField(max_digits=3, decimal_places=2, default=D("0"))
    begruendung = models.CharField(max_length=500, blank=True)
    quelle = models.CharField(max_length=10, choices=Quelle.choices, default=Quelle.SYSTEM)
    regel = models.ForeignKey("Sortierregel", null=True, blank=True, on_delete=models.SET_NULL, related_name="mails")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.NEU, db_index=True)
    verschoben_in = models.CharField(max_length=200, blank=True)
    verschoben_am = models.DateTimeField(null=True, blank=True)
    weitergeleitet_an = models.CharField(max_length=300, blank=True)
    fehler = models.TextField(blank=True)

    projekt = models.ForeignKey("projekte.Projekt", null=True, blank=True, on_delete=models.SET_NULL, related_name="eingangsmails")
    kunde = models.ForeignKey("kunden.Kunde", null=True, blank=True, on_delete=models.SET_NULL, related_name="eingangsmails")
    lieferant = models.ForeignKey("kalkulation.Lieferant", null=True, blank=True, on_delete=models.SET_NULL, related_name="eingangsmails")
    bestellung = models.ForeignKey("kalkulation.Bestellung", null=True, blank=True, on_delete=models.SET_NULL, related_name="eingangsmails")
    daten = models.JSONField("Ausgelesene Daten", default=dict, blank=True)
    kosten_eur = models.DecimalField(max_digits=8, decimal_places=4, default=D("0"))

    # Ausgehende Anfragen: Antwort-Verfolgung
    beantwortet_am = models.DateTimeField(null=True, blank=True)
    antwort = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    bearbeitet_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    bearbeitet_am = models.DateTimeField(null=True, blank=True)
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-empfangen"]
        verbose_name = "E-Mail"
        verbose_name_plural = "E-Mails"
        indexes = [models.Index(fields=["kategorie", "status", "-empfangen"])]

    def __str__(self):
        return self.betreff or "(ohne Betreff)"

    def get_absolute_url(self):
        return reverse("posteingang:mail", args=[self.pk])

    @property
    def absender_anzeige(self):
        return self.absender_name or self.absender

    @property
    def domain(self):
        return self.absender.rsplit("@", 1)[-1].lower() if "@" in self.absender else ""

    @property
    def konfidenz_prozent(self):
        return int((self.konfidenz or 0) * 100)

    @property
    def kategorie_icon(self):
        return KATEGORIE_INFO.get(self.kategorie, ("", "mail", ""))[1]

    @property
    def kategorie_farbe(self):
        return KATEGORIE_INFO.get(self.kategorie, ("", "mail", ""))[2]

    @property
    def wartet_auf_antwort(self):
        return self.kategorie == Kategorie.AUSGEHENDE_ANFRAGE and not self.beantwortet_am and self.status != self.Status.ERLEDIGT

    def ueberfaellig(self, tage=None):
        if not self.wartet_auf_antwort:
            return False
        tage = tage if tage is not None else Einstellungen.aktuell().erinnerung_tage
        return self.empfangen <= timezone.now() - timedelta(days=tage)


class Sortierregel(models.Model):
    """Wenn alle gesetzten Bedingungen passen, bekommt die Mail diese Kategorie.

    Gelernte Regeln entstehen, wenn jemand eine Mail umsortiert. Feste Regeln
    (Stichwörter) sind vorbelegt und können abgeschaltet werden.
    """

    class Quelle(models.TextChoices):
        GELERNT = "gelernt", "Gelernt"
        MANUELL = "manuell", "Manuell"
        FEST = "fest", "Vorgabe"

    absender = models.CharField("Absender (genau)", max_length=300, blank=True, db_index=True)
    domain = models.CharField("Domain", max_length=200, blank=True, db_index=True, help_text="ohne @, z. B. kloepfer-holz.de")
    betreff_muster = models.CharField("Betreff enthält", max_length=200, blank=True, help_text="Mehrere Stichwörter mit | trennen")
    kategorie = models.CharField(max_length=30, choices=Kategorie.choices)
    lieferant = models.ForeignKey("kalkulation.Lieferant", null=True, blank=True, on_delete=models.CASCADE, related_name="+")
    kunde = models.ForeignKey("kunden.Kunde", null=True, blank=True, on_delete=models.CASCADE, related_name="+")
    konfidenz = models.DecimalField(max_digits=3, decimal_places=2, default=D("0.95"))
    quelle = models.CharField(max_length=10, choices=Quelle.choices, default=Quelle.MANUELL)
    aktiv = models.BooleanField(default=True)
    treffer = models.PositiveIntegerField(default=0)
    zuletzt_getroffen = models.DateTimeField(null=True, blank=True)
    angelegt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-treffer", "-angelegt"]
        verbose_name = "Sortierregel"
        verbose_name_plural = "Sortierregeln"

    def __str__(self):
        return f"{self.bedingung_text} → {self.get_kategorie_display()}"

    @property
    def bedingungen(self):
        teile = []
        if self.absender:
            teile.append(("Absender", self.absender))
        if self.domain:
            teile.append(("Domain", f"@{self.domain}"))
        if self.betreff_muster:
            teile.append(("Betreff enthält", self.betreff_muster.replace("|", " / ")))
        return teile

    @property
    def bedingung_text(self):
        return " und ".join(f"{a}: {b}" for a, b in self.bedingungen) or "–"

    @property
    def spezifitaet(self):
        return (3 if self.absender else 0) + (2 if self.domain else 0) + (1 if self.betreff_muster else 0)


# ---------------------------------------------------------------------------
# Lieferscheine
# ---------------------------------------------------------------------------


class Lieferschein(models.Model):
    class Status(models.TextChoices):
        WARTET = "wartet", "Wird ausgelesen"
        PRUEFEN = "pruefen", "Prüfen"
        VORGESCHLAGEN = "vorgeschlagen", "Zuordnung prüfen"
        ZUGEORDNET = "zugeordnet", "Zugeordnet"
        ABGELEGT = "abgelegt", "Abgelegt (ohne Projekt)"

    class Quelle(models.TextChoices):
        MAIL = "mail", "E-Mail"
        SCAN = "scan", "Scan / Foto"

    lieferant = models.ForeignKey("kalkulation.Lieferant", null=True, blank=True, on_delete=models.SET_NULL, related_name="lieferscheine")
    lieferant_text = models.CharField("Lieferant laut Beleg", max_length=200, blank=True)
    nummer = models.CharField("Lieferschein-Nr.", max_length=80, blank=True, db_index=True)
    datum = models.DateField(null=True, blank=True)
    monat = models.DateField(db_index=True, help_text="Erster Tag des Ablage-Monats")
    kommission = models.CharField("Kommission / Referenz", max_length=300, blank=True)
    bestellnummer = models.CharField(max_length=100, blank=True)
    bestellung = models.ForeignKey("kalkulation.Bestellung", null=True, blank=True, on_delete=models.SET_NULL, related_name="lieferscheine")
    dokument = models.ForeignKey("projekte.Dokument", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    mail = models.ForeignKey(EingangsMail, null=True, blank=True, on_delete=models.SET_NULL, related_name="lieferscheine")
    quelle = models.CharField(max_length=10, choices=Quelle.choices, default=Quelle.MAIL)
    status = models.CharField(max_length=15, choices=Status.choices, default=Status.WARTET, db_index=True)
    auslesung = models.CharField(max_length=20, blank=True, help_text="ki, xml, manuell, keine")
    hinweis = models.CharField(max_length=500, blank=True)
    rohdaten = models.JSONField(default=dict, blank=True)
    kosten_eur = models.DecimalField(max_digits=8, decimal_places=4, default=D("0"))
    notiz = models.CharField(max_length=500, blank=True)
    bestaetigt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    bestaetigt_am = models.DateTimeField(null=True, blank=True)
    hochgeladen_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-monat", "-datum", "-angelegt"]
        verbose_name = "Lieferschein"
        verbose_name_plural = "Lieferscheine"

    def __str__(self):
        teile = ["Lieferschein", self.nummer or "ohne Nr."]
        if self.lieferant_anzeige:
            teile.append(f"· {self.lieferant_anzeige}")
        return " ".join(teile)

    def get_absolute_url(self):
        return reverse("posteingang:lieferschein", args=[self.pk])

    @property
    def lieferant_anzeige(self):
        return str(self.lieferant) if self.lieferant_id else self.lieferant_text

    @property
    def ist_offen(self):
        return self.status in (self.Status.WARTET, self.Status.PRUEFEN, self.Status.VORGESCHLAGEN)

    @property
    def status_klasse(self):
        return {"wartet": "plain", "pruefen": "warn", "vorgeschlagen": "info", "zugeordnet": "ok", "abgelegt": "plain"}.get(self.status, "plain")

    def projekte(self):
        from apps.projekte.models import Projekt

        ids = LieferscheinZuordnung.objects.filter(position__lieferschein=self).values_list("projekt_id", flat=True)
        return Projekt.objects.filter(pk__in=set(ids)).select_related("kunde")

    def save(self, *args, **kwargs):
        if not self.monat:
            basis = self.datum or timezone.localdate()
            self.monat = basis.replace(day=1)
        super().save(*args, **kwargs)


class LieferscheinPosition(models.Model):
    lieferschein = models.ForeignKey(Lieferschein, on_delete=models.CASCADE, related_name="positionen")
    pos = models.PositiveSmallIntegerField(default=1)
    artikelnummer = models.CharField(max_length=80, blank=True)
    bezeichnung = models.CharField(max_length=300)
    dekor = models.CharField(max_length=120, blank=True)
    menge = models.DecimalField(max_digits=10, decimal_places=3, default=D("1"))
    einheit = models.CharField(max_length=12, default="Stk")
    kommission = models.CharField(max_length=200, blank=True, help_text="Bei Sammellieferscheinen: Kommission dieser Position")
    bestellnummer = models.CharField(max_length=100, blank=True)

    class Meta:
        ordering = ["pos", "pk"]
        verbose_name = "Lieferschein-Position"
        verbose_name_plural = "Lieferschein-Positionen"

    def __str__(self):
        return f"{self.menge} {self.einheit} {self.bezeichnung}"

    @property
    def zugeordnet_menge(self):
        return sum((z.menge for z in self.zuordnungen.all()), D("0"))

    @property
    def rest(self):
        return self.menge - self.zugeordnet_menge


class LieferscheinZuordnung(models.Model):
    class Status(models.TextChoices):
        VORGESCHLAGEN = "vorgeschlagen", "Vorgeschlagen"
        BESTAETIGT = "bestaetigt", "Bestätigt"

    position = models.ForeignKey(LieferscheinPosition, on_delete=models.CASCADE, related_name="zuordnungen")
    projekt = models.ForeignKey("projekte.Projekt", on_delete=models.PROTECT, related_name="lieferschein_zuordnungen")
    materialbedarf = models.ForeignKey("kalkulation.Materialbedarf", null=True, blank=True, on_delete=models.SET_NULL, related_name="lieferschein_zuordnungen")
    menge = models.DecimalField(max_digits=10, decimal_places=3)
    status = models.CharField(max_length=15, choices=Status.choices, default=Status.VORGESCHLAGEN)
    punkte = models.PositiveSmallIntegerField(default=0)
    begruendung = models.CharField(max_length=300, blank=True)
    gebucht_menge = models.DecimalField(
        max_digits=10, decimal_places=3, default=D("0"),
        help_text="Beim Bestätigen auf Materialbedarf.geliefert_menge gebuchte Menge (in Einheit des Bedarfs)",
    )
    bedarf_status_vorher = models.CharField(max_length=12, blank=True, help_text="Status des Bedarfs vor dem Buchen (für Zurücknehmen)")
    bestaetigt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    bestaetigt_am = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["position__pos", "-punkte", "pk"]
        verbose_name = "Lieferschein-Zuordnung"
        verbose_name_plural = "Lieferschein-Zuordnungen"

    def __str__(self):
        return f"{self.menge} → {self.projekt}"


# ---------------------------------------------------------------------------
# Altakten-Import
# ---------------------------------------------------------------------------


class AltaktenImport(models.Model):
    name = models.CharField(max_length=200, help_text="z. B. Ordner 2016 A–K")
    angelegt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-angelegt"]
        verbose_name = "Altakten-Import"
        verbose_name_plural = "Altakten-Importe"

    def __str__(self):
        return self.name

    def zaehler(self):
        werte = dict(self.seiten.values_list("status").annotate(n=models.Count("pk")))
        werte["gesamt"] = sum(werte.values())
        return werte


class AltaktenSeite(models.Model):
    class Status(models.TextChoices):
        WARTET = "wartet", "Wird ausgelesen"
        PRUEFEN = "pruefen", "Zu prüfen"
        UEBERNOMMEN = "uebernommen", "Übernommen"
        VERWORFEN = "verworfen", "Verworfen"

    FELDER = ["anrede", "vorname", "nachname", "firma", "strasse", "plz", "ort", "telefon", "mobil", "email", "belegart", "datum", "betrag", "projekt", "notiz"]

    import_lauf = models.ForeignKey(AltaktenImport, on_delete=models.CASCADE, related_name="seiten")
    dokument = models.ForeignKey("projekte.Dokument", on_delete=models.PROTECT, related_name="+")
    status = models.CharField(max_length=15, choices=Status.choices, default=Status.WARTET, db_index=True)
    daten = models.JSONField("Ausgelesene Daten", default=dict, blank=True)
    dubletten = models.JSONField(default=list, blank=True, help_text="[{kunde_id, name, punkte, gruende}]")
    konfidenz = models.DecimalField(max_digits=3, decimal_places=2, default=D("0"))
    hinweis = models.CharField(max_length=500, blank=True)
    kosten_eur = models.DecimalField(max_digits=8, decimal_places=4, default=D("0"))
    kunde = models.ForeignKey("kunden.Kunde", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    neu_angelegt = models.BooleanField(default=False)
    bearbeitet_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    bearbeitet_am = models.DateTimeField(null=True, blank=True)
    angelegt = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["pk"]
        verbose_name = "Altakten-Seite"
        verbose_name_plural = "Altakten-Seiten"

    def __str__(self):
        return self.dokument.dateiname if self.dokument_id else f"Seite {self.pk}"

    def get_absolute_url(self):
        return reverse("posteingang:altakte", args=[self.pk])

    @property
    def name_anzeige(self):
        d = self.daten or {}
        name = " ".join(t for t in [d.get("vorname", ""), d.get("nachname", "")] if t).strip()
        if d.get("firma"):
            return f"{d['firma']}{' · ' + name if name else ''}"
        return name or "Name nicht erkannt"

    @property
    def beste_dublette(self):
        return self.dubletten[0] if self.dubletten else None
