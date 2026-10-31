from django import forms

from apps.core.models import Benutzer, Schlagwort

from .models import Aufmass, Dokument, Projekt


class ProjektForm(forms.ModelForm):
    schlagworte_text = forms.CharField(label="Schlagworte", required=False, help_text="Kommagetrennt, z. B. Eiche, Altbau, Eilig")

    class Meta:
        model = Projekt
        fields = [
            "kunde", "titel", "art", "status", "beschreibung", "anfrage_datum", "wunschtermin", "verantwortlich", "monteure",
            "objekt_bezeichnung", "objekt_strasse", "objekt_plz", "objekt_ort", "objekt_hinweis",
            "montage_von", "montage_bis", "externe_referenz", "wartungsvertrag", "abrechnung_nach_stunden",
        ]
        widgets = {
            "kunde": forms.HiddenInput(),
            "beschreibung": forms.Textarea(attrs={"rows": 4, "placeholder": "Was soll gebaut werden? Maße, Material, Wünsche …"}),
            "anfrage_datum": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"),
            "wunschtermin": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"),
            "montage_von": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"),
            "montage_bis": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"),
            "monteure": forms.CheckboxSelectMultiple(),
        }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        aktive = Benutzer.objects.filter(is_active=True).order_by("first_name", "username")
        self.fields["verantwortlich"].queryset = aktive
        self.fields["monteure"].queryset = aktive.filter(ist_monteur=True) | aktive.filter(rolle="monteur")
        self.fields["monteure"].required = False
        self.fields["wartungsvertrag"].required = False
        self.fields["beschreibung"].help_text = ""
        self.fields["anfrage_datum"].label = "Anfrage vom"
        self.fields["verantwortlich"].label = "Verantwortlich im Büro"
        self.fields["abrechnung_nach_stunden"].label = "Nach Aufwand abrechnen (Stunden + Material)"
        if not self.fields["monteure"].queryset.exists():
            self.fields["monteure"].widget = forms.MultipleHiddenInput()
        self.fields["kunde"].error_messages["required"] = "Bitte einen Kunden wählen oder neu anlegen."
        if self.instance.pk:
            self.fields["schlagworte_text"].initial = ", ".join(s.name for s in self.instance.schlagworte.all())
        else:
            self.fields.pop("status")

    def save(self, commit=True):
        projekt = super().save(commit=commit)
        if commit:
            namen = [n.strip() for n in (self.cleaned_data.get("schlagworte_text") or "").split(",") if n.strip()]
            projekt.schlagworte.set([Schlagwort.objects.get_or_create(name=n[:60])[0] for n in namen])
        return projekt


class MehrfachDateien(forms.ClearableFileInput):
    allow_multiple_selected = True


class MehrfachDateiFeld(forms.FileField):
    def __init__(self, *args, **kwargs):
        kwargs.setdefault("widget", MehrfachDateien())
        super().__init__(*args, **kwargs)

    def clean(self, data, initial=None):
        einzel = super().clean
        if isinstance(data, (list, tuple)):
            return [einzel(d, initial) for d in data]
        return [einzel(data, initial)] if data else []


MAX_DATEI_MB = 100
# Ausführbare oder im Browser aktive Formate werden nicht angenommen (Schutz vor eingeschleustem Code)
GESPERRTE_ENDUNGEN = {".html", ".htm", ".xhtml", ".svg", ".js", ".mjs", ".php", ".exe", ".bat", ".cmd", ".com", ".msi", ".sh", ".ps1", ".vbs", ".jar", ".scr", ".hta"}


class UploadForm(forms.Form):
    dateien = MehrfachDateiFeld(label="Dateien")
    kategorie = forms.ChoiceField(choices=[("", "automatisch erkennen")] + list(Dokument.Kategorie.choices), required=False)
    notiz = forms.CharField(required=False, max_length=500)

    def clean_dateien(self):
        import os

        dateien = self.cleaned_data.get("dateien") or []
        for d in dateien:
            endung = os.path.splitext(d.name or "")[1].lower()
            if endung in GESPERRTE_ENDUNGEN:
                raise forms.ValidationError(f"„{d.name}“: Dieser Dateityp wird aus Sicherheitsgründen nicht angenommen.")
            if d.size > MAX_DATEI_MB * 1024 * 1024:
                raise forms.ValidationError(f"„{d.name}“ ist größer als {MAX_DATEI_MB} MB.")
        return dateien


class DokumentForm(forms.ModelForm):
    class Meta:
        model = Dokument
        fields = ["titel", "kategorie", "datum", "projekt", "notiz"]
        widgets = {"datum": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d")}


class AufmassForm(forms.ModelForm):
    class Meta:
        model = Aufmass
        fields = ["titel", "raum", "datum", "notizen"]
        widgets = {"datum": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"), "notizen": forms.Textarea(attrs={"rows": 3})}
