from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("plattform", "0004_postfach_ordner_stand")]

    operations = [
        migrations.AddField(model_name="postfach", name="senden", field=models.BooleanField(default=False, help_text="Mails aus der Plattform über dieses Postfach senden")),
        migrations.AddField(model_name="postfach", name="smtp_server", field=models.CharField(blank=True, max_length=200)),
        migrations.AddField(model_name="postfach", name="smtp_port", field=models.PositiveIntegerField(default=0, help_text="0 = automatisch (465 bzw. Anbieter)")),
        migrations.AddField(model_name="postfach", name="absender", field=models.CharField(blank=True, help_text="Absenderadresse, leer = Benutzername", max_length=200)),
        migrations.AddField(model_name="postfach", name="absender_name", field=models.CharField(blank=True, help_text="Anzeigename, z. B. Firmenname", max_length=200)),
    ]
