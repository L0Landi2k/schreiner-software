from decimal import Decimal

from django.db import migrations

STANDARDREGELN = [
    ("lieferschein|lieferavis|versandbestätigung|versandbestaetigung|versandmitteilung|delivery note", "lieferschein", "0.85"),
    ("auftragsbestätigung|auftragsbestaetigung|bestellbestätigung|bestellbestaetigung|order confirmation|ab-nr", "auftragsbestaetigung", "0.85"),
    ("rechnung|invoice|gutschrift|zahlungserinnerung|e-rechnung|xrechnung", "eingangsrechnung", "0.78"),
    ("ihr angebot|unser angebot|angebot nr|preisauskunft|quotation", "lieferantenangebot", "0.75"),
    ("newsletter|webinar|gewinnspiel|rabattaktion|sonderaktion|aktionswoche|jetzt sichern|nur noch heute|messeeinladung|black friday|umfrage|% rabatt", "werbung", "0.86"),
    ("wartung|reparatur|defekt|schaden|klemmt|reparaturauftrag|wartungsauftrag", "wartung", "0.72"),
]


def anlegen(apps, schema_editor):
    Sortierregel = apps.get_model("posteingang", "Sortierregel")
    for muster, kategorie, konfidenz in STANDARDREGELN:
        Sortierregel.objects.get_or_create(
            quelle="fest", betreff_muster=muster, absender="", domain="",
            defaults={"kategorie": kategorie, "konfidenz": Decimal(konfidenz)},
        )


class Migration(migrations.Migration):
    dependencies = [("posteingang", "0001_initial")]
    operations = [migrations.RunPython(anlegen, migrations.RunPython.noop)]
