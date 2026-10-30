from django.urls import path

from . import views

app_name = "kalkulation"
urlpatterns = [
    path("", views.liste, name="liste"),
    path("schnell/", views.schnell, name="schnell"),
    path("schnell/<int:pos_pk>/", views.schnell, name="schnell_bearbeiten"),
    path("vorschau/", views.vorschau, name="vorschau"),
    path("neu/", views.neu, name="neu"),
    path("<int:pk>/", views.detail, name="detail"),
    path("<int:pk>/einstellungen/", views.einstellungen, name="einstellungen"),
    path("<int:pk>/position/neu/", views.detail_position_neu, name="detail_position_neu"),
    path("<int:pk>/angebot/", views.angebot_erstellen, name="angebot"),
    path("<int:pk>/material/", views.material_uebernehmen, name="material_uebernehmen"),
    path("position/<int:pos_pk>/aktion/", views.position_aktion, name="position_aktion"),
    path("position/<int:pos_pk>/bauteile/", views.bauteile, name="bauteile"),
    path("projekt/<int:projekt_pk>/material/", views.projekt_material, name="projekt_material"),
    path("bestellungen/", views.bestellungen, name="bestellungen"),
    path("bestellungen/neu/", views.bestellung_anlegen, name="bestellung_anlegen"),
    path("bestellungen/<int:pk>/", views.bestellung, name="bestellung"),
    path("stammdaten/", views.stammdaten, name="stammdaten"),
    path("stammdaten/materialien/", views.materialien, name="materialien"),
    path("stammdaten/materialien/neu/", views.material_bearbeiten, name="material_neu"),
    path("stammdaten/materialien/<int:pk>/", views.material_bearbeiten, name="material"),
    path("stammdaten/<slug:bereich>/", views.stamm_liste, name="stamm_liste"),
    path("stammdaten/<slug:bereich>/neu/", views.stamm_bearbeiten, name="stamm_neu"),
    path("stammdaten/<slug:bereich>/<int:pk>/", views.stamm_bearbeiten, name="stamm_bearbeiten"),
]
