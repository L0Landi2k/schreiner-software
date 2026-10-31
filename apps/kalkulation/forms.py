from django import forms
from django.forms import inlineformset_factory

from .models import (
    Arbeitsgang, Bauteil, Beschlagregel, Kalkulation, KalkPosition, Lieferant, Lieferantenpreis, Material, Materialart, Moebeltyp,
    Oberflaeche, Restplatte,
)


class SchnellForm(forms.ModelForm):
    """Eine Position der Schnellkalkulation."""

    class Meta:
        model = KalkPosition
        fields = [
            "bezeichnung", "menge", "moebeltyp", "breite_mm", "hoehe_mm", "tiefe_mm", "materialart", "material", "front_material",
            "mit_kanten", "kante", "oberflaeche", "oberflaeche_umfang", "anzahl_tueren", "anzahl_schubkaesten", "anzahl_fachboeden",
            "montage_stunden", "zuschlag_prozent", "festpreis", "stichworte", "optional",
        ]
        widgets = {
            "breite_mm": forms.NumberInput(attrs={"inputmode": "numeric", "placeholder": "Breite"}),
            "hoehe_mm": forms.NumberInput(attrs={"inputmode": "numeric", "placeholder": "Höhe"}),
            "tiefe_mm": forms.NumberInput(attrs={"inputmode": "numeric", "placeholder": "Tiefe"}),
            "stichworte": forms.TextInput(attrs={"placeholder": "z. B. weiß matt, grifflos Push-to-open, Kleiderstange"}),
        }
        labels = {
            "bezeichnung": "Bezeichnung", "menge": "Stück", "moebeltyp": "Möbeltyp", "breite_mm": "Breite", "hoehe_mm": "Höhe",
            "tiefe_mm": "Tiefe", "materialart": "Materialart", "material": "Korpus", "front_material": "Fronten", "mit_kanten": "Kanten anfahren",
            "kante": "Kante", "oberflaeche": "Oberfläche", "oberflaeche_umfang": "Umfang der Oberfläche", "anzahl_tueren": "Türen",
            "anzahl_schubkaesten": "Schubkästen", "anzahl_fachboeden": "Fachböden", "montage_stunden": "Montagestunden",
            "zuschlag_prozent": "Zuschlag %", "festpreis": "Festpreis", "stichworte": "Stichworte", "optional": "Optional",
        }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["moebeltyp"].queryset = Moebeltyp.objects.filter(aktiv=True)
        self.fields["moebeltyp"].empty_label = "Freies Möbel"
        platten = Material.objects.filter(aktiv=True, materialart__gruppe__in=["platte", "massivholz"]).select_related("materialart")
        self.fields["material"].queryset = platten
        self.fields["front_material"].queryset = platten
        self.fields["front_material"].empty_label = "wie Korpus"
        self.fields["kante"].queryset = Material.objects.filter(aktiv=True, materialart__gruppe="kante")
        self.fields["kante"].empty_label = "Standardkante"
        self.fields["oberflaeche"].queryset = Oberflaeche.objects.filter(aktiv=True)
        self.fields["oberflaeche"].empty_label = "keine (beschichtet)"
        self.fields["materialart"].queryset = Materialart.objects.filter(in_schnellkalkulation=True)
        self.fields["materialart"].required = False
        for f in ("breite_mm", "hoehe_mm"):
            self.fields[f].required = True


class KalkulationForm(forms.ModelForm):
    class Meta:
        model = Kalkulation
        fields = ["titel", "exakte_plattenkosten", "mit_montage", "anzahl_fahrten", "planung_stunden", "notiz"]
        widgets = {"notiz": forms.Textarea(attrs={"rows": 2})}


class PositionKopfForm(forms.ModelForm):
    class Meta:
        model = KalkPosition
        fields = ["bezeichnung", "menge", "stichworte", "langtext", "zuschlag_prozent", "festpreis", "optional"]
        widgets = {"langtext": forms.Textarea(attrs={"rows": 3})}


class BauteilForm(forms.ModelForm):
    class Meta:
        model = Bauteil
        fields = [
            "typ", "bezeichnung", "anzahl", "laenge_mm", "breite_mm", "tiefe_mm", "material", "rueckwand_material", "kante", "kanten_lfm",
            "oberflaeche", "oberflaeche_beidseitig", "fachboeden", "front_art", "beschlag_variante", "arbeitsgang", "stunden", "menge",
            "einzelpreis", "ohne_automatik", "notiz",
        ]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        mat = Material.objects.filter(aktiv=True).select_related("materialart")
        self.fields["material"].queryset = mat
        self.fields["rueckwand_material"].queryset = mat.filter(materialart__gruppe="platte")
        self.fields["kante"].queryset = mat.filter(materialart__gruppe="kante")
        self.fields["oberflaeche"].queryset = Oberflaeche.objects.filter(aktiv=True)
        self.fields["arbeitsgang"].queryset = Arbeitsgang.objects.filter(aktiv=True)
        for name, feld in self.fields.items():
            feld.widget.attrs.setdefault("class", "kompakt")
            if name != "typ":
                feld.required = False
            if name in self.LABELS:
                feld.label = self.LABELS[name]
        self.fields["typ"].error_messages["required"] = "Bitte wählen, was für ein Bauteil das ist."

    LABELS = {
        "rueckwand_material": "Rückwand", "oberflaeche": "Oberfläche", "oberflaeche_beidseitig": "Oberfläche beidseitig", "fachboeden": "Fachböden",
        "front_art": "Art der Front", "beschlag_variante": "Beschlag-Variante", "laenge_mm": "Länge/Höhe", "breite_mm": "Breite", "tiefe_mm": "Tiefe/Dicke",
        "kanten_lfm": "Kante lfm", "einzelpreis": "Preis netto", "menge": "Menge",
    }

    def clean(self):
        daten = super().clean()
        if daten.get("anzahl") in (None, ""):
            daten["anzahl"] = 1
        if daten.get("fachboeden") in (None, ""):
            daten["fachboeden"] = 0
        return daten


BauteilFormSet = inlineformset_factory(KalkPosition, Bauteil, form=BauteilForm, extra=0, can_delete=True)


# ---------------------------------------------------------------------------
# Stammdaten
# ---------------------------------------------------------------------------


class MaterialForm(forms.ModelForm):
    class Meta:
        model = Material
        fields = ["bezeichnung", "materialart", "hersteller", "dekor", "dekornummer", "staerke_mm", "format_laenge_mm", "format_breite_mm",
                  "einheit", "preis", "preis_stand", "verpackungseinheit", "lagerartikel", "aktiv", "notizen"]
        widgets = {"preis_stand": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d")}


class LieferantenpreisForm(forms.ModelForm):
    class Meta:
        model = Lieferantenpreis
        fields = ["lieferant", "artikelnummer", "preis_je_einheit", "rabatt_prozent", "stand", "bevorzugt", "aktiv"]
        widgets = {"stand": forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d")}


LieferantenpreisFormSet = inlineformset_factory(Material, Lieferantenpreis, form=LieferantenpreisForm, extra=1, can_delete=True)


def stamm_form(modell, felder):
    class F(forms.ModelForm):
        class Meta:
            model = modell
            fields = felder

    return F


STAMMDATEN = {
    # schluessel: (Modell, Titel, Icon, Felder im Formular, Spalten in der Liste, Hilfetext)
    "materialarten": (Materialart, "Materialarten", "layers",
                      ["name", "gruppe", "verschnitt_prozent", "materialzuschlag_prozent", "einheit", "in_schnellkalkulation", "sortierung", "beschreibung"],
                      [("name", "Name"), ("get_gruppe_display", "Gruppe"), ("verschnitt_prozent", "Verschnitt %"), ("materialzuschlag_prozent", "MGK %"), ("in_schnellkalkulation", "Reiter")],
                      "Verschnitt je Materialart wird automatisch auf die Netto-Fläche aufgeschlagen."),
    "oberflaechen": (Oberflaeche, "Oberflächen", "paint-bucket",
                     ["name", "material_eur_m2", "minuten_je_m2", "fremdvergabe", "fremd_eur_m2", "beschreibung", "sortierung", "aktiv"],
                     [("name", "Name"), ("material_eur_m2", "Material €/m²"), ("minuten_je_m2", "min/m²"), ("fremdvergabe", "Fremd"), ("fremd_eur_m2", "Fremd €/m²")],
                     "Zuschläge für Lack, Öl oder Fremdlackierung je m² Oberfläche."),
    "arbeitsgaenge": (Arbeitsgang, "Arbeitsgänge & Zeitwerte", "timer",
                      ["schluessel", "name", "bezug", "minuten", "bereich", "automatisch", "sortierung", "aktiv"],
                      [("name", "Arbeitsgang"), ("get_bezug_display", "Bezug"), ("minuten", "Minuten"), ("get_bereich_display", "Bereich"), ("automatisch", "Automatisch")],
                      "Aus diesen Zeitwerten entstehen die Stunden jeder Kalkulation."),
    "beschlagregeln": (Beschlagregel, "Beschlagregeln", "wrench",
                       ["typ", "name", "material", "masz_von_mm", "masz_bis_mm", "anzahl", "variante", "aktiv"],
                       [("get_typ_display", "Regel"), ("name", "Name"), ("material", "Artikel"), ("masz_von_mm", "von mm"), ("masz_bis_mm", "bis mm"), ("anzahl", "Anzahl"), ("variante", "Variante")],
                       "z. B. Türhöhe bis 1600 mm → 3 Topfbänder. Variante „Push-to-open“ greift bei Stichwort grifflos/Push."),
    "moebeltypen": (Moebeltyp, "Möbeltypen", "armchair",
                    ["name", "standard_tiefe_mm", "fachboden_abstand_mm", "korpus_breite_max_mm", "mit_rueckwand", "mit_fronten", "tuer_breite_max_mm",
                     "sockelfuesse", "korrektur_prozent", "textvorlage", "sortierung", "aktiv"],
                    [("name", "Möbeltyp"), ("standard_tiefe_mm", "Tiefe"), ("fachboden_abstand_mm", "Fachboden alle"), ("korpus_breite_max_mm", "Korpus max"), ("korrektur_prozent", "Korrektur %")],
                    "Vorlagen der Schnellkalkulation. Die Erfahrungskorrektur gleicht Abweichungen aus der Nachkalkulation aus."),
    "lieferanten": (Lieferant, "Lieferanten", "truck",
                    ["name", "kurzname", "sortiment", "kundennummer", "email_bestellung", "telefon", "website", "shop_url", "schnittstelle", "mail_domains", "notizen", "aktiv"],
                    [("name", "Lieferant"), ("sortiment", "Sortiment"), ("kundennummer", "Unsere Kundennr."), ("email_bestellung", "Bestell-Mail"), ("get_schnittstelle_display", "Schnittstelle")],
                    "Bestellungen gehen per E-Mail oder Shop raus. Mail-Domains helfen dem Posteingang beim Zuordnen."),
    "plattenlager": (Restplatte, "Plattenlager & Reste", "warehouse",
                     ["material", "bezeichnung", "dekor", "dekornummer", "staerke_mm", "laenge_mm", "breite_mm", "flaeche_m2", "anzahl", "lagerort", "reserviert_fuer", "verbraucht", "notiz"],
                     [("bezeichnung", "Platte / Rest"), ("dekornummer", "Dekor"), ("staerke_mm", "Stärke"), ("flaeche_m2", "m²"), ("anzahl", "Anz."), ("lagerort", "Lagerort"), ("verbraucht", "Verbraucht")],
                     "Reste werden bei neuen Kalkulationen mit gleichem Dekor als Hinweis angezeigt."),
}
