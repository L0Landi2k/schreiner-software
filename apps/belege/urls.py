from django.urls import path

from . import views

app_name = "belege"
urlpatterns = [
    path("", views.liste, name="liste"),
    path("neu/", views.neu, name="neu"),
    path("textbausteine/", views.textbausteine, name="textbausteine"),
    path("textbausteine/neu/", views.textbaustein_bearbeiten, name="textbaustein_neu"),
    path("textbausteine/ki/", views.textbaustein_ki, name="textbaustein_ki"),
    path("textbausteine/<int:pk>/", views.textbaustein_bearbeiten, name="textbaustein_bearbeiten"),
    path("textbausteine/<int:pk>/loeschen/", views.textbaustein_loeschen, name="textbaustein_loeschen"),
    path("datev/", views.datev_seite, name="datev"),
    path("datev/<int:pk>/<str:art>/", views.datev_datei, name="datev_datei"),
    path("<int:pk>/", views.detail, name="detail"),
    path("<int:pk>/kopf/", views.kopf_speichern, name="kopf"),
    path("<int:pk>/positionen/neu/", views.position_neu, name="position_neu"),
    path("<int:pk>/positionen/sortieren/", views.positionen_sortieren, name="positionen_sortieren"),
    path("<int:pk>/ki/<str:feld>/", views.text_ki, name="text_ki"),
    path("<int:pk>/vorschau.pdf", views.vorschau, name="vorschau"),
    path("<int:pk>/datei/<str:art>/", views.datei, name="datei"),
    path("<int:pk>/festschreiben/", views.festschreiben, name="festschreiben"),
    path("<int:pk>/folgebeleg/<str:typ>/", views.folgebeleg, name="folgebeleg"),
    path("<int:pk>/stornieren/", views.stornieren, name="stornieren"),
    path("<int:pk>/status/<str:aktion>/", views.status_aendern, name="status"),
    path("<int:pk>/erinnerung/", views.erinnerung, name="erinnerung"),
    path("<int:pk>/neue-version/", views.neue_version, name="neue_version"),
    path("<int:pk>/loeschen/", views.loeschen, name="loeschen"),
    path("position/<int:pk>/", views.position_speichern, name="position"),
    path("position/<int:pk>/ki/", views.position_ki, name="position_ki"),
    path("position/<int:pk>/<str:aktion>/", views.position_aktion, name="position_aktion"),
]
