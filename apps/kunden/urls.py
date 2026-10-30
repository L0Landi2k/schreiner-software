from django.urls import path

from . import views

app_name = "kunden"
urlpatterns = [
    path("", views.liste, name="liste"),
    path("neu/", views.bearbeiten, name="neu"),
    path("auswertung/", views.auswertung, name="auswertung"),
    path("export.csv", views.export_csv, name="export"),
    path("import/", views.importieren, name="import"),
    path("dubletten/", views.dubletten_pruefen, name="dubletten"),
    path("auswahl/", views.auswahl, name="auswahl"),
    path("<int:pk>/", views.detail, name="detail"),
    path("<int:pk>/bearbeiten/", views.bearbeiten, name="bearbeiten"),
    path("<int:pk>/zusammenfuehren/", views.zusammenfuehren_view, name="zusammenfuehren"),
    path("<int:pk>/ansprechpartner/neu/", views.ansprechpartner, name="ansprechpartner_neu"),
    path("<int:pk>/ansprechpartner/<int:ap_pk>/", views.ansprechpartner, name="ansprechpartner"),
    path("<int:pk>/adresse/neu/", views.adresse, name="adresse_neu"),
    path("<int:pk>/adresse/<int:adr_pk>/", views.adresse, name="adresse"),
    path("<int:pk>/notiz/", views.notiz, name="notiz"),
]
