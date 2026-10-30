from django.urls import path

from apps.core.views import platzhalter

app_name = "kunden"
urlpatterns = [
    path("", platzhalter, name="liste"),
    path("neu/", platzhalter, name="neu"),
    path("<int:pk>/", platzhalter, name="detail"),
]
