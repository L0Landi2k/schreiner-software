from django.urls import path

from . import views

app_name = "mobil"
urlpatterns = [
    path("", views.start, name="start"),
    path("suche/", views.suche, name="suche"),
    path("p/<int:pk>/", views.projekt, name="projekt"),
    path("p/<int:pk>/skizze/", views.skizze, name="skizze"),
    path("p/<int:pk>/aufmass/", views.aufmass, name="aufmass"),
    path("api/foto/", views.api_foto, name="api_foto"),
    path("api/skizze/", views.api_skizze, name="api_skizze"),
    path("api/notiz/", views.api_notiz, name="api_notiz"),
    path("api/aufmass/", views.api_aufmass, name="api_aufmass"),
    path("api/bon/", views.api_bon, name="api_bon"),
    path("api/zeit/", views.api_zeit, name="api_zeit"),
    path("api/stoppuhr/", views.api_stoppuhr, name="api_stoppuhr"),
    path("api/status/", views.api_status, name="api_status"),
]
