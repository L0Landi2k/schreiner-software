from decimal import Decimal, InvalidOperation

from django import forms
from django.core.exceptions import ValidationError

from apps.core.models import Benutzer
from apps.kunden.models import Kunde
from apps.projekte.models import Projekt

from .models import Materialbeleg, Wartungsvertrag, Zeiteintrag
from .services import ueberschneidung

D = Decimal


class DezimalFeld(forms.CharField):
    """Akzeptiert 1,5 und 1.5 sowie 1:30 (Stunden:Minuten)."""

    def __init__(self, *args, stellen=2, **kwargs):
        self.stellen = stellen
        kwargs.setdefault("required", False)
        super().__init__(*args, **kwargs)

    def to_python(self, value):
        value = (value or "").strip().replace(" ", "").replace(" ", "")
        if not value:
            return None
        try:
            if ":" in value:
                h, m = value.split(":", 1)
                return (D(int(h or 0)) + D(int(m or 0)) / D(60)).quantize(D("0.01"))
            if "," in value:
                value = value.replace(".", "").replace(",", ".")
            return D(value).quantize(D(10) ** -self.stellen)
        except (InvalidOperation, ValueError):
            raise ValidationError("Bitte eine Zahl eingeben, z. B. 1,5")

    def prepare_value(self, value):
        if isinstance(value, Decimal):
            text = f"{value:.{self.stellen}f}".replace(".", ",")
            return text.rstrip("0").rstrip(",") if "," in text else text
        return value


class ZeiteintragForm(forms.ModelForm):
    MODUS = [("zeiten", "Von – bis"), ("dauer", "Nur Dauer")]

    modus = forms.ChoiceField(choices=MODUS, initial="zeiten", widget=forms.RadioSelect, required=False)
    dauer = DezimalFeld(label="Dauer (h)")
    projekt = forms.ModelChoiceField(queryset=Projekt.objects.all(), required=False, widget=forms.HiddenInput)

    class Meta:
        model = Zeiteintrag
        fields = ["mitarbeiter", "projekt", "datum", "beginn", "ende", "pause_minuten", "bereich", "taetigkeit", "abrechenbar"]
        widgets = {
            "datum": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"),
            "beginn": forms.TimeInput(attrs={"type": "time"}, format="%H:%M"),
            "ende": forms.TimeInput(attrs={"type": "time"}, format="%H:%M"),
            "pause_minuten": forms.NumberInput(attrs={"min": 0, "step": 5, "inputmode": "numeric"}),
            "taetigkeit": forms.TextInput(attrs={"placeholder": "z. B. Korpusse verleimt, Küche montiert"}),
            "bereich": forms.RadioSelect,
        }
        labels = {"pause_minuten": "Pause (min)", "taetigkeit": "Tätigkeit"}

    def __init__(self, *args, user=None, darf_alle=False, darf_abrechnen=False, **kwargs):
        super().__init__(*args, **kwargs)
        self.user = user
        self.fields["mitarbeiter"].queryset = Benutzer.objects.filter(is_active=True)
        self.fields["mitarbeiter"].required = False
        if not darf_alle:
            del self.fields["mitarbeiter"]
        if not darf_abrechnen:
            del self.fields["abrechenbar"]
        self.fields["beginn"].required = False
        self.fields["ende"].required = False
        self.fields["pause_minuten"].required = False
        inst = self.instance
        if inst and inst.pk:
            if inst.beginn and inst.ende:
                self.initial["modus"] = "zeiten"
            else:
                self.initial["modus"] = "dauer"
            self.initial["dauer"] = inst.stunden

    def clean(self):
        daten = super().clean()
        modus = daten.get("modus") or "zeiten"
        beginn, ende = daten.get("beginn"), daten.get("ende")
        if modus == "dauer":
            dauer = daten.get("dauer")
            if not dauer or dauer <= 0:
                self.add_error("dauer", "Bitte die Dauer angeben.")
            elif dauer > 24:
                self.add_error("dauer", "Mehr als 24 Stunden sind nicht möglich.")
            daten["beginn"] = daten["ende"] = None
        else:
            if not beginn:
                self.add_error("beginn", "Beginn fehlt.")
            if not ende:
                self.add_error("ende", "Ende fehlt.")
            if beginn and ende and beginn == ende:
                self.add_error("ende", "Ende muss nach dem Beginn liegen.")
        if daten.get("pause_minuten") is None:
            daten["pause_minuten"] = 0
        return daten

    def save(self, commit=True):
        eintrag = super().save(commit=False)
        if self.cleaned_data.get("modus") == "dauer":
            eintrag.beginn = eintrag.ende = None
            eintrag.stunden = self.cleaned_data["dauer"]
        if not getattr(eintrag, "mitarbeiter_id", None):
            eintrag.mitarbeiter = self.user
        if eintrag.beginn and eintrag.ende:
            eintrag.stunden_berechnen()
        if commit:
            eintrag.save()
        return eintrag

    def _post_clean(self):
        super()._post_clean()
        if self.errors:
            return
        inst = self.instance
        if not inst.mitarbeiter_id and self.user:
            inst.mitarbeiter = self.user
        if self.cleaned_data.get("modus") != "dauer" and inst.beginn and inst.ende:
            if inst.netto_minuten() <= 0:
                self.add_error("pause_minuten", "Die Pause ist länger als die Arbeitszeit.")
                return
            andere = ueberschneidung(inst)
            if andere:
                zeit = f"{andere.beginn:%H:%M}–{andere.ende:%H:%M}" if andere.ende else f"ab {andere.beginn:%H:%M} (läuft)"
                self.add_error(None, f"Überschneidet sich mit einem anderen Eintrag am selben Tag ({zeit}).")


class StoppuhrForm(forms.Form):
    projekt = forms.ModelChoiceField(queryset=Projekt.objects.all(), required=False, widget=forms.HiddenInput)
    bereich = forms.ChoiceField(choices=Zeiteintrag.Bereich.choices, initial=Zeiteintrag.Bereich.WERKSTATT, required=False)
    taetigkeit = forms.CharField(max_length=300, required=False)


class WartungsvertragForm(forms.ModelForm):
    stundensatz = DezimalFeld(label="Stundensatz netto (€)", required=True)
    anfahrt_pauschale = DezimalFeld(label="Anfahrtspauschale netto (€)")
    material_zuschlag_prozent = DezimalFeld(label="Zuschlag auf Monteur-Material (%)")

    class Meta:
        model = Wartungsvertrag
        fields = [
            "kunde", "bezeichnung", "vertragsnummer", "stundensatz", "anfahrt_pauschale", "material_zuschlag_prozent",
            "takt_minuten", "gueltig_ab", "gueltig_bis", "aktiv", "notizen",
        ]
        widgets = {
            "gueltig_ab": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"),
            "gueltig_bis": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"),
            "notizen": forms.Textarea(attrs={"rows": 3}),
            "takt_minuten": forms.Select(choices=[(1, "Minutengenau"), (5, "5 Minuten"), (10, "10 Minuten"), (15, "15 Minuten"), (30, "30 Minuten"), (60, "60 Minuten")]),
        }
        labels = {"kunde": "Vertragspartner", "vertragsnummer": "Vertragsnummer"}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["kunde"].queryset = Kunde.objects.filter(aktiv=True).order_by("firma", "nachname")

    def clean_anfahrt_pauschale(self):
        return self.cleaned_data.get("anfahrt_pauschale") or D("0")

    def clean_material_zuschlag_prozent(self):
        return self.cleaned_data.get("material_zuschlag_prozent") or D("0")


class WartungsauftragForm(forms.Form):
    vertrag = forms.ModelChoiceField(queryset=Wartungsvertrag.objects.filter(aktiv=True), widget=forms.RadioSelect, empty_label=None)
    externe_referenz = forms.CharField(label="Auftragsnr. des Partners", max_length=100, required=False)
    titel = forms.CharField(label="Kurzbeschreibung", max_length=200, widget=forms.TextInput(attrs={"placeholder": "z. B. Fenster schließt nicht, Wohnung 3 OG links"}))
    beschreibung = forms.CharField(label="Auftrag / Schadensbeschreibung", required=False, widget=forms.Textarea(attrs={"rows": 4}))
    objekt_bezeichnung = forms.CharField(label="Objekt", max_length=200, required=False, widget=forms.TextInput(attrs={"placeholder": "z. B. WEG Lindenstraße 12"}))
    objekt_strasse = forms.CharField(label="Straße und Hausnummer", max_length=200)
    objekt_plz = forms.CharField(label="PLZ", max_length=10, required=False)
    objekt_ort = forms.CharField(label="Ort", max_length=100, required=False)
    objekt_hinweis = forms.CharField(label="Ansprechpartner vor Ort / Zugang", max_length=300, required=False, widget=forms.TextInput(attrs={"placeholder": "z. B. Mieterin Fr. Sommer, Tel. 0171 …, Schlüssel beim Hausmeister"}))
    termin_datum = forms.DateField(label="Termin", required=False, widget=forms.DateInput(attrs={"type": "date"}))
    termin_von = forms.TimeField(label="von", required=False, widget=forms.TimeInput(attrs={"type": "time"}))
    termin_bis = forms.TimeField(label="bis", required=False, widget=forms.TimeInput(attrs={"type": "time"}))
    monteure = forms.ModelMultipleChoiceField(queryset=Benutzer.objects.filter(is_active=True), required=False, widget=forms.CheckboxSelectMultiple)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["monteure"].queryset = Benutzer.objects.filter(is_active=True).order_by("-ist_monteur", "first_name")
        vertraege = self.fields["vertrag"].queryset
        if vertraege.count() == 1 and not self.is_bound:
            self.initial["vertrag"] = vertraege.first().pk

    def clean(self):
        daten = super().clean()
        von, bis = daten.get("termin_von"), daten.get("termin_bis")
        if (von or bis) and not daten.get("termin_datum"):
            self.add_error("termin_datum", "Bitte ein Datum für den Termin wählen.")
        if von and bis and bis <= von:
            self.add_error("termin_bis", "Ende muss nach dem Beginn liegen.")
        return daten


def mwst_satz():
    try:
        from apps.kalkulation.models import KalkulationsEinstellungen

        return D(KalkulationsEinstellungen.aktuell().mwst_prozent)
    except Exception:
        return D("19")


class MaterialbelegForm(forms.ModelForm):
    betrag_netto = DezimalFeld(label="Betrag netto (€)")
    betrag_brutto = DezimalFeld(label="Betrag brutto (€)")
    zuschlag_prozent = DezimalFeld(label="Eigener Zuschlag (%)", help_text="Leer = Zuschlag aus dem Vertrag")
    foto_datei = forms.FileField(label="Foto vom Bon", required=False, widget=forms.ClearableFileInput(attrs={"accept": "image/*,application/pdf", "capture": "environment"}))

    class Meta:
        model = Materialbeleg
        fields = ["datum", "haendler", "beschreibung", "betrag_netto", "betrag_brutto", "zuschlag_prozent", "weiterberechnen"]
        widgets = {"datum": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d")}
        labels = {"haendler": "Händler", "beschreibung": "Was wurde gekauft?", "weiterberechnen": "An den Kunden weiterberechnen"}

    def clean(self):
        daten = super().clean()
        netto, brutto = daten.get("betrag_netto"), daten.get("betrag_brutto")
        faktor = D("1") + mwst_satz() / D("100")
        if netto is None and brutto:
            daten["betrag_netto"] = (brutto / faktor).quantize(D("0.01"))
        if brutto is None and netto:
            daten["betrag_brutto"] = (netto * faktor).quantize(D("0.01"))
        daten["betrag_netto"] = daten.get("betrag_netto") or D("0")
        daten["betrag_brutto"] = daten.get("betrag_brutto") or D("0")
        return daten


class MaterialbelegOhnePreisForm(MaterialbelegForm):
    """Für Monteure: Bon fotografieren und beschreiben – Beträge trägt das Büro nach."""

    betrag_netto = None
    betrag_brutto = None
    zuschlag_prozent = None

    class Meta(MaterialbelegForm.Meta):
        fields = ["datum", "haendler", "beschreibung"]

    def clean(self):
        return forms.ModelForm.clean(self)
