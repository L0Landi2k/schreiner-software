from django.db import migrations


def neu_berechnen(apps, schema_editor):
    from apps.kunden.models import normalisiere_telefon, normalisiere_text

    Kunde = apps.get_model("kunden", "Kunde")
    for k in Kunde.objects.all().iterator():
        k.name_norm = normalisiere_text(f"{k.firma} {k.vorname} {k.nachname}")
        k.adresse_norm = normalisiere_text(f"{k.strasse} {k.plz}")
        k.telefon_norm = normalisiere_telefon(k.telefon)
        k.mobil_norm = normalisiere_telefon(k.mobil)
        k.save(update_fields=["name_norm", "adresse_norm", "telefon_norm", "mobil_norm"])


class Migration(migrations.Migration):
    dependencies = [("kunden", "0001_initial")]
    operations = [migrations.RunPython(neu_berechnen, migrations.RunPython.noop)]
