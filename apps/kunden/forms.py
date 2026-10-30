from django import forms

from .models import Adresse, Ansprechpartner, Kunde


class KundeForm(forms.ModelForm):
    schlagworte_text = forms.CharField(label="Schlagworte", required=False, help_text="Kommagetrennt, z. B. Stammkunde, Architekt Müller")

    class Meta:
        model = Kunde
        fields = [
            "typ", "anrede", "titel", "vorname", "nachname", "firma", "zusatz", "strasse", "plz", "ort", "land",
            "telefon", "mobil", "email", "website", "ust_id", "leitweg_id", "e_rechnung", "zahlungsziel_tage",
            "rabatt_prozent", "bewertung", "bewertung_notiz", "quelle", "betreuer", "notizen",
        ]
        widgets = {
            "notizen": forms.Textarea(attrs={"rows": 3}),
            "plz": forms.TextInput(attrs={"inputmode": "numeric"}),
            "telefon": forms.TextInput(attrs={"type": "tel"}),
            "mobil": forms.TextInput(attrs={"type": "tel"}),
        }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if self.instance.pk:
            self.fields["schlagworte_text"].initial = ", ".join(s.name for s in self.instance.schlagworte.all())

    def clean(self):
        daten = super().clean()
        if not (daten.get("nachname") or daten.get("firma")):
            raise forms.ValidationError("Bitte mindestens Nachname oder Firma angeben.")
        return daten

    def save(self, commit=True):
        from apps.core.models import Schlagwort

        kunde = super().save(commit=commit)
        if commit:
            namen = [n.strip() for n in (self.cleaned_data.get("schlagworte_text") or "").split(",") if n.strip()]
            kunde.schlagworte.set([Schlagwort.objects.get_or_create(name=n[:60])[0] for n in namen])
        return kunde


class AnsprechpartnerForm(forms.ModelForm):
    class Meta:
        model = Ansprechpartner
        fields = ["name", "funktion", "telefon", "email", "notiz"]


class AdresseForm(forms.ModelForm):
    class Meta:
        model = Adresse
        fields = ["art", "bezeichnung", "name", "strasse", "plz", "ort", "hinweis"]
