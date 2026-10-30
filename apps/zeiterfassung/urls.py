from django.urls import path

from apps.core.views import platzhalter

app_name = "zeiterfassung"
urlpatterns = [
    path("", platzhalter, name="start"),
]
