from django.urls import path

from . import views

app_name = "posteingang"
urlpatterns = [
    path("", views.start, name="start"),
    path("abrufen/", views.abrufen_jetzt, name="abrufen"),
    path("mail/<int:pk>/", views.mail, name="mail"),
    path("mail/<int:pk>/kategorie/", views.mail_kategorie, name="mail_kategorie"),
    path("mail/<int:pk>/zuordnen/", views.mail_zuordnen, name="mail_zuordnen"),
    path("mail/<int:pk>/loesen/", views.mail_loesen, name="mail_loesen"),
    path("mail/<int:pk>/vorschlag/", views.mail_vorschlag, name="mail_vorschlag"),
    path("mail/<int:pk>/erledigt/", views.mail_erledigt, name="mail_erledigt"),
    path("mail/<int:pk>/neu-einordnen/", views.mail_neu_einordnen, name="mail_neu_einordnen"),
    path("mail/<int:pk>/anfrage/", views.mail_anfrage, name="mail_anfrage"),
    path("zuordnung-suche/", views.zuordnung_suche, name="zuordnung_suche"),
    path("dubletten/", views.dubletten, name="dubletten"),
    path("datei/<int:pk>/", views.datei, name="datei"),
    path("verarbeiten/", views.verarbeiten, name="verarbeiten"),
    # Lieferscheine
    path("lieferscheine/", views.lieferscheine, name="lieferscheine"),
    path("lieferscheine/hochladen/", views.lieferscheine_hochladen, name="lieferscheine_hochladen"),
    path("lieferscheine/<int:pk>/", views.lieferschein, name="lieferschein"),
    path("lieferscheine/<int:pk>/kopf/", views.lieferschein_kopf, name="lieferschein_kopf"),
    path("lieferscheine/<int:pk>/position/", views.position_neu, name="position_neu"),
    path("lieferscheine/<int:pk>/<slug:aktion>/", views.lieferschein_aktion, name="lieferschein_aktion"),
    path("lieferscheine/position/<int:pk>/", views.position_bearbeiten, name="position_bearbeiten"),
    path("lieferscheine/position/<int:pk>/zuordnen/", views.position_zuordnen, name="position_zuordnen"),
    path("lieferscheine/zuordnung/<int:pk>/", views.zuordnung_aendern, name="zuordnung_aendern"),
    # Altakten
    path("altakten/", views.altakten_start, name="altakten"),
    path("altakten/hochladen/", views.altakten_hochladen, name="altakten_hochladen"),
    path("altakten/seite/<int:pk>/", views.altakte, name="altakte"),
    # Einstellungen
    path("einstellungen/", views.einstellungen, name="einstellungen"),
    path("einstellungen/postfach/neu/", views.postfach_bearbeiten, name="postfach_neu"),
    path("einstellungen/postfach/<int:pk>/", views.postfach_bearbeiten, name="postfach"),
    path("einstellungen/postfach/<int:pk>/abrufen/", views.abrufen_jetzt, name="postfach_abrufen"),
    path("einstellungen/postfach/<int:pk>/testen/", views.postfach_testen, name="postfach_testen"),
    path("einstellungen/regeln/neu/", views.regel_neu, name="regel_neu"),
    path("einstellungen/regeln/<int:pk>/", views.regel_aendern, name="regel_aendern"),
]
