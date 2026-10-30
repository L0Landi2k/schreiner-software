from django.urls import path

from apps.core.views import platzhalter

app_name = "posteingang"
urlpatterns = [
    path("", platzhalter, name="start"),
]
