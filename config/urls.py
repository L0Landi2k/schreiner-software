from django.conf import settings
from django.contrib import admin
from django.urls import include, path

from apps.core import views as core_views
from apps.plattform import kundenseite

urlpatterns = [
    path("api/v1/", include("apps.plattform.urls")),
    # Projektseite für Kunden (geheimer Link, ohne Anmeldung), siehe apps/plattform/kundenseite.py
    path("fortschritt/<str:token>", kundenseite.seite, name="kundenseite"),
    path("fortschritt/<str:token>/foto/<str:update_id>/<int:nr>", kundenseite.foto, name="kundenseite_foto"),
    path("", include("apps.core.urls")),
    path("", include("apps.mobil.urls_wurzel")),
    path("kunden/", include("apps.kunden.urls")),
    path("projekte/", include("apps.projekte.urls")),
    path("kalkulation/", include("apps.kalkulation.urls")),
    path("belege/", include("apps.belege.urls")),
    path("posteingang/", include("apps.posteingang.urls")),
    path("zeiten/", include("apps.zeiterfassung.urls")),
    path("kalender/", include("apps.kalender.urls")),
    path("m/", include("apps.mobil.urls")),
    path("system/", admin.site.urls),
    path("dateien/<path:pfad>", core_views.datei_ausliefern, name="datei"),
]

admin.site.site_header = "Schreiner-Plattform · Systemverwaltung"
admin.site.site_title = "Systemverwaltung"
