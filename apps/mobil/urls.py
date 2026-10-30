from django.urls import path

from apps.core.views import platzhalter

app_name = "mobil"
urlpatterns = [
    path("", platzhalter, name="start"),
]
