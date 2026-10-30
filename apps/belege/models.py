import hashlib
import json
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db import models
from django.urls import reverse
from django.utils import timezone

from apps.core.models import Benutzer
from apps.kunden.models import Kunde
from apps.projekte.models import Dokument, Projekt

D = Decimal
CENT = D("0.01")


def runden(wert):
    return D(wert).quantize(CENT, rounding=ROUND_HALF_UP)


class BelegGesperrt(Exception):
    """Festgeschriebene Belege dürfen nicht mehr verändert werden (GoBD)."""


class Beleg(models.Model):
    class Typ(models.TextChoices):
        ANGEBOT = "angebot", "Angebot"
        AUFTRAGSBESTAETIGUNG = "auftragsbestaetigung", "Auftragsbestätigung"
        ABSCHLAGSRECHNUNG = "abschlagsrechnung", "Abschlagsrechnung"
        RECHNUNG = "rechnung", "Rechnung"
        SCHLUSSRECHNUNG = "schlussrechnung", "Schlussrechnung"
        STORNO = "storno", "Stornorechnung"
        GUTSCHRIFT = "gutschrift", "Gutschrift"

    class Status(models.TextChoices):
        ENTWURF = "entwurf", "Entwurf"
        OFFEN = "offen", "Versendet / offen"
        ANGENOMMEN = "angenommen", "Angenommen"
        ABGELEHNT = "abgelehnt", "Abgelehnt"
        BEZAHLT = "bezahlt", "Bezahlt"
        STORNIERT = "storniert", "Storniert"
        ERLEDIGT = "erledigt", "Erledigt"

    RECHNUNGSTYPEN = [Typ.ABSCHLAGSRECHNUNG, Typ.RECHNUNG, Typ.SCHLUSSRECHNUNG, Typ.STORNO, Typ.GUTSCHRIFT]
    NUMMERNKREIS = {
        Typ.ANGEBOT: "angebot",
        Typ.AUFTRAGSBESTAETIGUNG: "auftragsbestaetigung",
        Typ.ABSCHLAGSRECHNUNG: "rechnung",
        Typ.RECHNUNG: "rechnung",
        Typ.SCHLUSSRECHNUNG: "rechnung",
        Typ.STORNO: "rechnung",
        Typ.GUTSCHRIFT: "rechnung",
    }
    GESPERRTE_FELDER = [
        "typ", "nummer", "kunde_id", "projekt_id", "datum", "leistung_von", "leistung_bis", "empfaenger",
        "betreff", "einleitung", "schlusstext", "zahlungsziel_tage", "netto", "ust", "brutto",
        "gueltig_bis", "bereits_berechnet", "arbeitskosten_netto",
    ]
    #: Status, die als "offen" zählen (Liste, Startseite)
    TYPEN_MIT_ZAHLUNG = [Typ.ABSCHLAGSRECHNUNG, Typ.RECHNUNG, Typ.SCHLUSSRECHNUNG, Typ.GUTSCHRIFT]

    typ = models.CharField(max_length=25, choices=Typ.choices)
    nummer = models.CharField(max_length=30, blank=True, db_index=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.ENTWURF, db_index=True)
    projekt = models.ForeignKey(Projekt, on_delete=models.PROTECT, related_name="belege")
    kunde = models.ForeignKey(Kunde, on_delete=models.PROTECT, related_name="belege")
    vorgaenger = models.ForeignKey("self", null=True, blank=True, on_delete=models.PROTECT, related_name="nachfolger")
    kalkulation = models.ForeignKey("kalkulation.Kalkulation", null=True, blank=True, on_delete=models.SET_NULL, related_name="belege")
    datum = models.DateField(default=timezone.localdate)
    leistung_von = models.DateField("Leistungszeitraum von", null=True, blank=True)
    leistung_bis = models.DateField("Leistungsdatum / bis", null=True, blank=True)
    gueltig_bis = models.DateField("Angebot gültig bis", null=True, blank=True)
    zahlungsziel_tage = models.PositiveSmallIntegerField(default=14)
    empfaenger = models.JSONField("Empfängeradresse (Momentaufnahme)", default=list, blank=True)
    betreff = models.CharField(max_length=300, blank=True)
    einleitung = models.TextField(blank=True)
    schlusstext = models.TextField(blank=True)
    interne_notiz = models.TextField(blank=True)
    abschlag_prozent = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    netto = models.DecimalField(max_digits=12, decimal_places=2, default=D("0"))
    ust = models.DecimalField(max_digits=12, decimal_places=2, default=D("0"))
    brutto = models.DecimalField(max_digits=12, decimal_places=2, default=D("0"))
    bereits_berechnet = models.DecimalField("Abzüglich Abschläge netto", max_digits=12, decimal_places=2, default=D("0"))
    e_rechnung_format = models.CharField(
        max_length=12, blank=True, choices=[("", "Nur PDF"), ("zugferd", "ZUGFeRD (PDF mit XML)"), ("xrechnung", "XRechnung (XML)")]
    )
    pdf = models.ForeignKey(Dokument, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    xml = models.ForeignKey(Dokument, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    festgeschrieben = models.DateTimeField(null=True, blank=True)
    festgeschrieben_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    pruefsumme = models.CharField(max_length=64, blank=True)
    versendet_am = models.DateTimeField(null=True, blank=True)
    bezahlt_am = models.DateField(null=True, blank=True)
    nachgefasst_am = models.DateField("Erinnerung gesendet", null=True, blank=True)
    datev_exportiert = models.DateTimeField(null=True, blank=True)
    angenommen_am = models.DateField("Angenommen am", null=True, blank=True)
    storno_grund = models.CharField("Grund für Storno / Ablehnung", max_length=300, blank=True)
    arbeitskosten_netto = models.DecimalField(
        "Arbeits- und Fahrtkosten netto (§ 35a EStG)", max_digits=12, decimal_places=2, null=True, blank=True,
        help_text="Wird bei Privatkunden auf der Rechnung ausgewiesen (Steuerermäßigung für Handwerkerleistungen).",
    )
    abgezogene_abschlaege = models.ManyToManyField(
        "self", symmetrical=False, blank=True, related_name="abgezogen_in",
        help_text="Abschlagsrechnungen, die in dieser Schlussrechnung abgezogen werden",
    )
    erstellt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    angelegt = models.DateTimeField(auto_now_add=True)
    geaendert = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-datum", "-angelegt"]
        verbose_name = "Beleg"
        verbose_name_plural = "Belege"
        constraints = [
            models.UniqueConstraint(fields=["nummer"], condition=~models.Q(nummer=""), name="beleg_nummer_eindeutig"),
        ]

    def __str__(self):
        return f"{self.get_typ_display()} {self.nummer or '(Entwurf)'}"

    def get_absolute_url(self):
        return reverse("belege:detail", args=[self.pk])

    @property
    def ist_rechnung(self):
        return self.typ in self.RECHNUNGSTYPEN

    @property
    def ist_festgeschrieben(self):
        return self.festgeschrieben is not None

    @property
    def faellig_am(self):
        return self.datum + timedelta(days=self.zahlungsziel_tage) if self.ist_rechnung else None

    @property
    def ist_ueberfaellig(self):
        return (
            self.ist_rechnung
            and self.status == self.Status.OFFEN
            and self.brutto > 0
            and bool(self.faellig_am)
            and self.faellig_am < timezone.localdate()
        )

    @property
    def ueberfaellig_tage(self):
        return (timezone.localdate() - self.faellig_am).days if self.ist_ueberfaellig else 0

    @property
    def ist_angebot(self):
        return self.typ == self.Typ.ANGEBOT

    @property
    def ist_gutschrift_art(self):
        """Storno und Gutschrift mindern den Umsatz (E-Rechnung Typ 381)."""
        return self.typ in (self.Typ.STORNO, self.Typ.GUTSCHRIFT)

    @property
    def ist_entwurf(self):
        return not self.ist_festgeschrieben

    @property
    def ist_abgelaufen(self):
        return self.ist_angebot and self.status == self.Status.OFFEN and self.gueltig_bis and self.gueltig_bis < timezone.localdate()

    @property
    def wurzel(self):
        beleg, gesehen = self, set()
        while beleg.vorgaenger_id and beleg.pk not in gesehen:
            gesehen.add(beleg.pk)
            beleg = beleg.vorgaenger
        return beleg

    def kette(self):
        """Alle Belege der Kette (Angebot → AB → Rechnungen), chronologisch."""
        wurzel = self.wurzel
        ergebnis, offen = [], [wurzel]
        while offen:
            b = offen.pop(0)
            ergebnis.append(b)
            offen.extend(b.nachfolger.order_by("angelegt"))
        return ergebnis

    @property
    def zahlbetrag(self):
        """Brutto abzüglich bereits gestellter Abschläge."""
        return self.brutto

    @property
    def anzeige_titel(self):
        return f"{self.get_typ_display()} {self.nummer}" if self.nummer else f"{self.get_typ_display()} (Entwurf)"

    def summen_berechnen(self, mwst_prozent=None):
        from apps.kalkulation.models import KalkulationsEinstellungen

        if mwst_prozent is None:
            mwst_prozent = KalkulationsEinstellungen.aktuell().mwst_prozent
        netto = D("0")
        ust_je_satz = {}
        for pos in self.positionen.all():
            if pos.art not in (BelegPosition.Art.LEISTUNG, BelegPosition.Art.ARTIKEL) or pos.optional:
                continue
            netto += pos.gesamt
            satz = pos.ust_prozent if pos.ust_prozent is not None else mwst_prozent
            ust_je_satz[satz] = ust_je_satz.get(satz, D("0")) + pos.gesamt
        netto -= self.bereits_berechnet
        if self.bereits_berechnet and ust_je_satz:
            # Abschläge werden vom Standardsatz abgezogen
            satz = max(ust_je_satz, key=lambda s: abs(ust_je_satz[s]))
            ust_je_satz[satz] -= self.bereits_berechnet
        ust = sum((runden(basis * satz / 100) for satz, basis in ust_je_satz.items()), D("0"))
        self.netto = runden(netto)
        self.ust = runden(ust)
        self.brutto = runden(self.netto + self.ust)
        return self.netto, self.ust, self.brutto

    def inhalt_fuer_pruefsumme(self):
        daten = {f: str(getattr(self, f)) for f in self.GESPERRTE_FELDER}
        daten["positionen"] = [
            [p.pos_nr, p.art, p.bezeichnung, p.langtext, str(p.menge), p.einheit, str(p.einzelpreis), str(p.gesamt)]
            for p in self.positionen.all()
        ]
        return json.dumps(daten, sort_keys=True, ensure_ascii=False)

    def pruefsumme_berechnen(self):
        return hashlib.sha256(self.inhalt_fuer_pruefsumme().encode("utf-8")).hexdigest()

    def save(self, *args, **kwargs):
        if self.pk and not kwargs.pop("erlaube_aenderung", False):
            alt = Beleg.objects.filter(pk=self.pk).values(*self.GESPERRTE_FELDER, "festgeschrieben").first()
            if alt and alt["festgeschrieben"]:
                for feld in self.GESPERRTE_FELDER:
                    if alt[feld] != getattr(self, feld):
                        raise BelegGesperrt(f"Beleg {self.nummer} ist festgeschrieben – Feld '{feld}' kann nicht geändert werden.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        if self.ist_festgeschrieben:
            raise BelegGesperrt("Festgeschriebene Belege können nur storniert, nicht gelöscht werden.")
        return super().delete(*args, **kwargs)


class BelegPosition(models.Model):
    class Art(models.TextChoices):
        LEISTUNG = "leistung", "Leistung"
        ARTIKEL = "artikel", "Artikel"
        TITEL = "titel", "Überschrift"
        TEXT = "text", "Textzeile"

    beleg = models.ForeignKey(Beleg, on_delete=models.CASCADE, related_name="positionen")
    pos_nr = models.CharField(max_length=10, blank=True)
    sortierung = models.PositiveSmallIntegerField(default=10)
    art = models.CharField(max_length=10, choices=Art.choices, default=Art.LEISTUNG)
    bezeichnung = models.CharField(max_length=300)
    langtext = models.TextField(blank=True)
    menge = models.DecimalField(max_digits=10, decimal_places=3, default=D("1"))
    einheit = models.CharField(max_length=10, default="Stk")
    einzelpreis = models.DecimalField(max_digits=12, decimal_places=2, default=D("0"))
    rabatt_prozent = models.DecimalField(max_digits=5, decimal_places=2, default=D("0"))
    ust_prozent = models.DecimalField(max_digits=4, decimal_places=2, null=True, blank=True)
    gesamt = models.DecimalField(max_digits=12, decimal_places=2, default=D("0"))
    optional = models.BooleanField("Optional (nicht in Summe)", default=False)
    kalk_position = models.ForeignKey("kalkulation.KalkPosition", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    quelle = models.CharField(max_length=30, blank=True, help_text="z. B. zeiteintrag:12")

    class Meta:
        ordering = ["sortierung", "pk"]
        verbose_name = "Belegposition"
        verbose_name_plural = "Belegpositionen"

    def __str__(self):
        return self.bezeichnung

    def berechnen(self):
        if self.art in (self.Art.TITEL, self.Art.TEXT):
            self.gesamt = D("0")
        else:
            self.gesamt = runden(self.menge * self.einzelpreis * (1 - self.rabatt_prozent / 100))
        return self.gesamt

    def save(self, *args, **kwargs):
        if self.beleg_id and self.beleg.ist_festgeschrieben and not kwargs.pop("erlaube_aenderung", False):
            raise BelegGesperrt("Positionen festgeschriebener Belege sind gesperrt.")
        self.berechnen()
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        if self.beleg.ist_festgeschrieben:
            raise BelegGesperrt("Positionen festgeschriebener Belege sind gesperrt.")
        return super().delete(*args, **kwargs)


class Textbaustein(models.Model):
    class Kategorie(models.TextChoices):
        EINLEITUNG_ANGEBOT = "einleitung_angebot", "Einleitung Angebot"
        SCHLUSS_ANGEBOT = "schluss_angebot", "Schlusstext Angebot"
        EINLEITUNG_AB = "einleitung_ab", "Einleitung Auftragsbestätigung"
        SCHLUSS_AB = "schluss_ab", "Schlusstext Auftragsbestätigung"
        EINLEITUNG_RECHNUNG = "einleitung_rechnung", "Einleitung Rechnung"
        SCHLUSS_RECHNUNG = "schluss_rechnung", "Schlusstext Rechnung"
        EINLEITUNG_ABSCHLAG = "einleitung_abschlag", "Einleitung Abschlagsrechnung"
        EINLEITUNG_SCHLUSS = "einleitung_schluss", "Einleitung Schlussrechnung"
        EINLEITUNG_STORNO = "einleitung_storno", "Einleitung Storno / Gutschrift"
        POSITION = "position", "Positionstext"
        ERINNERUNG = "erinnerung", "Erinnerung offenes Angebot"
        HINWEIS = "hinweis", "Rechtlicher Hinweis"

    kategorie = models.CharField(max_length=25, choices=Kategorie.choices)
    titel = models.CharField(max_length=150)
    text = models.TextField(help_text="Platzhalter: {anrede}, {projekt}, {kommission}, {gueltig_bis}, {zahlungsziel}, {faellig_am}, {firma}")
    standard = models.BooleanField(default=False)
    sortierung = models.PositiveSmallIntegerField(default=100)

    class Meta:
        ordering = ["kategorie", "sortierung", "titel"]
        verbose_name = "Textbaustein"
        verbose_name_plural = "Textbausteine"

    def __str__(self):
        return self.titel


def datev_pfad(instance, dateiname):
    return f"datev/{timezone.localdate():%Y}/{dateiname}"


class DatevExport(models.Model):
    """Ein DATEV-Buchungsstapel (EXTF) für den Steuerberater, mit allen Beleg-PDFs als ZIP."""

    von = models.DateField()
    bis = models.DateField()
    erstellt = models.DateTimeField(default=timezone.now)
    erstellt_von = models.ForeignKey(Benutzer, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    anzahl = models.PositiveIntegerField(default=0)
    summe_brutto = models.DecimalField(max_digits=14, decimal_places=2, default=D("0"))
    csv = models.FileField(upload_to=datev_pfad, max_length=300)
    zip = models.FileField(upload_to=datev_pfad, max_length=300, blank=True)
    belege = models.ManyToManyField(Beleg, blank=True, related_name="datev_exporte")
    hinweise = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["-erstellt"]
        verbose_name = "DATEV-Export"
        verbose_name_plural = "DATEV-Exporte"

    def __str__(self):
        return f"DATEV {self.von:%d.%m.%Y}–{self.bis:%d.%m.%Y}"
