"""URL-Konfiguration für Tests und lokale Sichtprüfung: Hauptkonfiguration plus PWA-Wurzel-Routen.

Im Betrieb bindet ``config/urls.py`` ``apps.mobil.urls_wurzel`` selbst ein.
"""
from django.urls import include, path

from config.urls import urlpatterns as haupt

urlpatterns = [path("", include("apps.mobil.urls_wurzel"))] + list(haupt)
