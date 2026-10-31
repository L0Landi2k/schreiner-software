from django import forms
from django.contrib import messages
from django.shortcuts import get_object_or_404, redirect, render

from .models import Benutzer, Firma, KIEinstellungen, Nummernkreis, RolleRecht, AuditLog
from .rechte import RECHTE, STANDARD_RECHTE, Rolle, matrix_zuruecksetzen, recht_erforderlich, rechte_matrix


# Einstellungsseiten der Fachmodule: (URL-Name, Symbol, Titel, Text, Recht)
WEITERE_SEITEN = [
    ("belege:textbausteine", "quote", "Textbausteine", "Einleitungen, Schlusstexte, Zahlungsbedingungen", "einstellungen.bearbeiten"),
    ("belege:datev", "landmark", "DATEV-Export", "Rechnungen für den Steuerberater", "belege.sehen"),
]


def _weitere(benutzer):
    from django.urls import NoReverseMatch, reverse

    from .rechte import hat_recht

    eintraege = []
    for name, icon, titel, text, recht in WEITERE_SEITEN:
        if not hat_recht(benutzer, recht):
            continue
        try:
            eintraege.append({"url": reverse(name), "icon": icon, "titel": titel, "text": text})
        except NoReverseMatch:
            continue
    return eintraege


@recht_erforderlich("einstellungen.bearbeiten")
def uebersicht(request):
    return render(request, "core/einstellungen/uebersicht.html", {"ki_monat": _ki_monat(), "weitere": _weitere(request.user)})


def _ki_monat():
    from .ki import monatsverbrauch

    return monatsverbrauch()


class FirmaForm(forms.ModelForm):
    class Meta:
        model = Firma
        exclude = ["aktualisiert"]
        labels = {
            "name": "Firmenname", "inhaber": "Inhaber", "strasse": "Straße und Hausnummer", "plz": "PLZ", "email": "E-Mail",
            "steuernummer": "Steuernummer", "handelsregister": "Handelsregister", "handwerkskammer": "Handwerkskammer / Betriebsnummer",
            "bank_name": "Bank", "akzentfarbe": "Akzentfarbe für Belege", "kleinunternehmer": "Kleinunternehmer (§ 19 UStG, ohne Umsatzsteuer)",
            "datev_beraternummer": "DATEV Beraternummer", "datev_mandantennummer": "DATEV Mandantennummer", "datev_kontenrahmen": "Kontenrahmen",
            "datev_erloeskonto_19": "Erlöskonto 19 %", "datev_erloeskonto_7": "Erlöskonto 7 %", "datev_debitor_start": "Debitorennummern ab",
        }
        help_texts = {
            "datev_beraternummer": "Vom Steuerberater. Konten und Nummernbereich bitte mit ihm abstimmen.",
            "datev_debitor_start": "Kundennummern für die Buchhaltung beginnen bei diesem Wert.",
        }
        widgets = {"akzentfarbe": forms.TextInput(attrs={"type": "color"})}


@recht_erforderlich("einstellungen.bearbeiten")
def firma(request):
    obj = Firma.aktuell()
    form = FirmaForm(request.POST or None, request.FILES or None, instance=obj)
    if request.method == "POST" and form.is_valid():
        form.save()
        messages.success(request, "Firmendaten gespeichert.")
        return redirect("core:einstellungen_firma")
    return render(request, "core/einstellungen/firma.html", {"form": form})


@recht_erforderlich("einstellungen.bearbeiten")
def kalkulation(request):
    from apps.kalkulation.models import KalkulationsEinstellungen

    obj = KalkulationsEinstellungen.aktuell()

    class Form(forms.ModelForm):
        class Meta:
            model = KalkulationsEinstellungen
            exclude = ["geaendert", "geaendert_von"]
            labels = {"standard_korpusmaterial": "Standard-Korpusmaterial", "standard_rueckwand": "Standard-Rückwand", "standard_kante": "Standard-Kante"}

    form = Form(request.POST or None, instance=obj)
    if request.method == "POST" and form.is_valid():
        einst = form.save(commit=False)
        einst.geaendert_von = request.user
        einst.save()
        from .audit import protokollieren

        protokollieren("einstellungen", einst, {"werte": einst.als_dict()})
        messages.success(request, "Kalkulationssätze gespeichert. Neue Kalkulationen verwenden ab sofort diese Werte.")
        return redirect("core:einstellungen_kalkulation")
    return render(
        request,
        "core/einstellungen/formular.html",
        {
            "form": form,
            "titel": "Kalkulationssätze",
            "untertitel": "Vollkostenschema: Stundensätze, Zuschläge, Gewinn. Bestehende Kalkulationen behalten ihre Werte, bis man sie aktualisiert.",
        },
    )


@recht_erforderlich("einstellungen.bearbeiten")
def ki(request):
    obj = KIEinstellungen.aktuell()

    class Form(forms.ModelForm):
        class Meta:
            model = KIEinstellungen
            fields = "__all__"
            labels = {
                "monatsbudget_eur": "Monatsbudget in €", "modell_texte": "Modell für Angebotstexte",
                "modell_posteingang": "Modell für die Mail-Sortierung", "modell_belege": "Modell zum Auslesen von Belegen",
            }
            help_texts = {"usd_eur_kurs": "Die API rechnet in US-Dollar ab; der Kurs dient nur der Budgetanzeige."}

    form = Form(request.POST or None, instance=obj)
    if request.method == "POST" and form.is_valid():
        form.save()
        messages.success(request, "KI-Einstellungen gespeichert.")
        return redirect("core:einstellungen_ki")
    from .models import KIAufruf

    return render(
        request,
        "core/einstellungen/ki.html",
        {"form": form, "monat": _ki_monat(), "aufrufe": KIAufruf.objects.all()[:30]},
    )


@recht_erforderlich("benutzer.verwalten")
def benutzer_liste(request):
    return render(request, "core/einstellungen/benutzer.html", {"benutzer": Benutzer.objects.all()})


class BenutzerForm(forms.ModelForm):
    passwort = forms.CharField(label="Neues Passwort", required=False, widget=forms.PasswordInput, help_text="Leer lassen, um es nicht zu ändern. Mindestens 10 Zeichen.")

    class Meta:
        model = Benutzer
        fields = ["username", "first_name", "last_name", "email", "rolle", "kuerzel", "telefon", "farbe", "ist_monteur", "is_active"]
        labels = {"username": "Benutzername", "first_name": "Vorname", "last_name": "Nachname", "is_active": "Aktiv"}
        widgets = {"farbe": forms.TextInput(attrs={"type": "color"})}
        help_texts = {"username": "Zum Anmelden, z. B. der Vorname. Buchstaben, Ziffern und @ . + - _"}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if not self.instance.pk:
            feld = self.fields["passwort"]
            feld.label, feld.required, feld.help_text = "Passwort", True, "Mindestens 10 Zeichen. Gib es der Person persönlich weiter."

    def clean_passwort(self):
        pw = self.cleaned_data.get("passwort")
        if pw and len(pw) < 10:
            raise forms.ValidationError("Mindestens 10 Zeichen.")
        if pw:
            from django.contrib.auth.password_validation import validate_password

            validate_password(pw, self.instance)
        if not pw and not self.instance.pk:
            raise forms.ValidationError("Für neue Benutzer ist ein Passwort nötig.")
        return pw


@recht_erforderlich("benutzer.verwalten")
def benutzer_bearbeiten(request, pk=None):
    obj = get_object_or_404(Benutzer, pk=pk) if pk else Benutzer()
    form = BenutzerForm(request.POST or None, instance=obj)
    if request.method == "POST" and form.is_valid():
        b = form.save(commit=False)
        if form.cleaned_data.get("passwort"):
            b.set_password(form.cleaned_data["passwort"])
        b.is_staff = b.rolle == Rolle.ADMIN
        b.save()
        messages.success(request, f"Benutzer {b} gespeichert.")
        return redirect("core:benutzer")
    titel = f"{obj} bearbeiten" if obj.pk else "Neuer Benutzer"
    return render(request, "core/einstellungen/formular.html", {"form": form, "titel": titel, "zurueck": "core:benutzer"})


@recht_erforderlich("benutzer.verwalten")
def rechte(request):
    rollen = [r for r in Rolle.CHOICES if r[0] != Rolle.ADMIN]
    if request.method == "POST":
        for rolle, _ in rollen:
            for schluessel, _, _ in RECHTE:
                gesetzt = f"{rolle}:{schluessel}" in request.POST
                standard = schluessel in STANDARD_RECHTE[rolle]
                if gesetzt == standard:
                    RolleRecht.objects.filter(rolle=rolle, recht=schluessel).delete()
                else:
                    RolleRecht.objects.update_or_create(rolle=rolle, recht=schluessel, defaults={"erlaubt": gesetzt})
        matrix_zuruecksetzen()
        messages.success(request, "Rechte gespeichert.")
        return redirect("core:rechte")
    matrix = rechte_matrix()
    bereiche = {}
    for schluessel, bereich, text in RECHTE:
        zeile = {"schluessel": schluessel, "text": text, "rollen": []}
        for rolle, _ in rollen:
            zeile["rollen"].append({"rolle": rolle, "an": schluessel in matrix.get(rolle, set()), "standard": schluessel in STANDARD_RECHTE[rolle]})
        bereiche.setdefault(bereich, []).append(zeile)
    return render(request, "core/einstellungen/rechte.html", {"rollen": rollen, "bereiche": bereiche})


@recht_erforderlich("einstellungen.bearbeiten")
def nummernkreise(request):
    for schluessel, vorgabe in Nummernkreis.STANDARD.items():
        Nummernkreis.objects.get_or_create(schluessel=schluessel, defaults=vorgabe)
    kreise = Nummernkreis.objects.all().order_by("bezeichnung")
    if request.method == "POST":
        fehler = []
        for k in kreise:
            praefix = request.POST.get(f"praefix_{k.pk}")
            start = (request.POST.get(f"start_{k.pk}") or "").replace(".", "").strip()
            if praefix is not None:
                k.praefix = praefix.strip()[:10]
            if start:
                if start.isdigit():
                    k.startwert = int(start)
                else:
                    fehler.append(k.bezeichnung)
            k.save()
        if fehler:
            messages.error(request, f"Startwert ist keine ganze Zahl: {', '.join(fehler)}. Die übrigen Angaben sind gespeichert.")
        else:
            messages.success(request, "Nummernkreise gespeichert. Bereits vergebene Nummern bleiben unverändert.")
        return redirect("core:nummernkreise")
    return render(request, "core/einstellungen/nummernkreise.html", {"kreise": kreise})


@recht_erforderlich("einstellungen.bearbeiten")
def protokoll(request):
    return render(request, "core/einstellungen/protokoll.html", {"eintraege": AuditLog.objects.select_related("benutzer")[:300]})
