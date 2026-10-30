"""PWA-Dateien unter der Wurzel (Scope „/“).

Einbinden in ``config/urls.py``::

    path("", include("apps.mobil.urls_wurzel")),
"""
from django.urls import path

from . import views

app_name = "mobil_wurzel"
urlpatterns = [
    path("manifest.webmanifest", views.manifest, name="manifest"),
    path("sw.js", views.service_worker, name="sw"),
    path("offline/", views.offline, name="offline"),
]
