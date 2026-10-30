from django.urls import path

from . import views

app_name = "kalender"
urlpatterns = [
    path("", views.start, name="start"),
    path("termin/neu/", views.termin_neu, name="termin_neu"),
    path("termin/<int:pk>/", views.termin_bearbeiten, name="termin_bearbeiten"),
    path("termin/<int:pk>/loeschen/", views.termin_loeschen, name="termin_loeschen"),
    path("pruefen/", views.pruefen, name="pruefen"),
    path("abo/", views.abo, name="abo"),
    path("ics/<str:token>.ics", views.abo_feed, name="abo_feed"),
]
