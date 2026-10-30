from datetime import datetime, time, timedelta

from django import forms
from django.utils import timezone

from apps.core.models import Benutzer
from apps.projekte.models import Projekt

from .models import Termin


class TerminForm(forms.Form):
    art = forms.ChoiceField(choices=Termin.Art.choices, initial=Termin.Art.MONTAGE)
    titel = forms.CharField(max_length=200, widget=forms.TextInput(attrs={"placeholder": "z. B. Montage Küche Familie Berger"}))
    projekt = forms.ModelChoiceField(queryset=Projekt.objects.all(), required=False, widget=forms.HiddenInput)
    teilnehmer = forms.ModelMultipleChoiceField(queryset=Benutzer.objects.filter(is_active=True), required=False, widget=forms.CheckboxSelectMultiple)
    datum_von = forms.DateField(label="Datum", widget=forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"))
    zeit_von = forms.TimeField(label="von", required=False, widget=forms.TimeInput(attrs={"type": "time"}, format="%H:%M"))
    datum_bis = forms.DateField(label="bis Datum", required=False, widget=forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d"))
    zeit_bis = forms.TimeField(label="bis", required=False, widget=forms.TimeInput(attrs={"type": "time"}, format="%H:%M"))
    ganztaegig = forms.BooleanField(required=False)
    ort = forms.CharField(max_length=300, required=False, widget=forms.TextInput(attrs={"placeholder": "Adresse – wird beim Projekt automatisch übernommen"}))
    notiz = forms.CharField(required=False, widget=forms.Textarea(attrs={"rows": 3, "placeholder": "Hinweise für das Team"}))

    def __init__(self, *args, termin=None, **kwargs):
        self.termin = termin
        if termin and "initial" not in kwargs:
            von = timezone.localtime(termin.beginn)
            bis = timezone.localtime(termin.ende)
            kwargs["initial"] = {
                "art": termin.art,
                "titel": termin.titel,
                "projekt": termin.projekt_id,
                "teilnehmer": [u.pk for u in termin.teilnehmer.all()],
                "datum_von": von.date(),
                "zeit_von": von.time() if not termin.ganztaegig else None,
                "datum_bis": bis.date(),
                "zeit_bis": bis.time() if not termin.ganztaegig else None,
                "ganztaegig": termin.ganztaegig,
                "ort": termin.ort,
                "notiz": termin.notiz,
            }
        super().__init__(*args, **kwargs)
        self.fields["teilnehmer"].queryset = Benutzer.objects.filter(is_active=True).order_by("-ist_monteur", "first_name", "last_name")

    def clean(self):
        d = super().clean()
        von_tag = d.get("datum_von")
        if not von_tag:
            return d
        bis_tag = d.get("datum_bis") or von_tag
        tz = timezone.get_current_timezone()
        if d.get("ganztaegig"):
            if bis_tag < von_tag:
                self.add_error("datum_bis", "Das Ende liegt vor dem Beginn.")
                return d
            d["beginn"] = timezone.make_aware(datetime.combine(von_tag, time(0, 0)), tz)
            d["ende"] = timezone.make_aware(datetime.combine(bis_tag, time(23, 59)), tz)
        else:
            zv, zb = d.get("zeit_von"), d.get("zeit_bis")
            if not zv:
                self.add_error("zeit_von", "Bitte Uhrzeit angeben oder „ganztägig“ wählen.")
                return d
            beginn = timezone.make_aware(datetime.combine(von_tag, zv), tz)
            if zb:
                ende = timezone.make_aware(datetime.combine(bis_tag, zb), tz)
            else:
                ende = beginn + timedelta(hours=1)
            if ende <= beginn:
                self.add_error("zeit_bis", "Das Ende muss nach dem Beginn liegen.")
                return d
            d["beginn"], d["ende"] = beginn, ende
        if not d.get("ort") and d.get("projekt"):
            d["ort"] = d["projekt"].objekt_adresse
        return d

    def speichern(self, user):
        d = self.cleaned_data
        t = self.termin or Termin(erstellt_von=user)
        for feld in ("art", "titel", "projekt", "beginn", "ende", "ganztaegig", "ort", "notiz"):
            setattr(t, feld, d.get(feld) if d.get(feld) is not None else ("" if feld in ("ort", "notiz") else d.get(feld)))
        t.ganztaegig = bool(d.get("ganztaegig"))
        t.save()
        t.teilnehmer.set(d.get("teilnehmer") or [])
        return t
