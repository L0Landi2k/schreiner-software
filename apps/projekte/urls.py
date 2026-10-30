from django.urls import path

from . import views

app_name = "projekte"
urlpatterns = [
    path("", views.liste, name="liste"),
    path("neu/", views.bearbeiten, name="neu"),
    path("<int:pk>/", views.detail, name="detail"),
    path("<int:pk>/bearbeiten/", views.bearbeiten, name="bearbeiten"),
    path("<int:pk>/status/", views.status_setzen, name="status"),
    path("<int:pk>/akte/", views.akte, name="akte"),
    path("<int:pk>/notiz/", views.notiz, name="notiz"),
    path("<int:pk>/hochladen/", views.hochladen, name="hochladen"),
    path("<int:pk>/aufmass/neu/", views.aufmass, name="aufmass_neu"),
    path("<int:pk>/aufmass/<int:aufmass_pk>/", views.aufmass, name="aufmass"),
    path("dokument/<int:pk>/", views.dokument, name="dokument"),
]
