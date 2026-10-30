from django.urls import path

from apps.core.views import platzhalter

app_name = "belege"
urlpatterns = [
    path("", platzhalter, name="liste"),
    path("<int:pk>/", platzhalter, name="detail"),
]
