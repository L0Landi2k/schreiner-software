from django.urls import path

from apps.core.views import platzhalter

app_name = "kalkulation"
urlpatterns = [
    path("", platzhalter, name="liste"),
    path("schnell/", platzhalter, name="schnell"),
    path("<int:pk>/", platzhalter, name="detail"),
    path("bestellungen/", platzhalter, name="bestellungen"),
    path("stammdaten/", platzhalter, name="stammdaten"),
]
