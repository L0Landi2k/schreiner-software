from django.urls import path

from . import views

app_name = "zeiterfassung"
urlpatterns = [
    path("", views.start, name="start"),
    path("neu/", views.neu, name="neu"),
    path("<int:pk>/", views.bearbeiten, name="bearbeiten"),
    path("<int:pk>/loeschen/", views.loeschen, name="loeschen"),
    path("stoppuhr/start/", views.stoppuhr_start, name="stoppuhr_start"),
    path("stoppuhr/stopp/", views.stoppuhr_stopp, name="stoppuhr_stopp"),
    path("team/", views.team, name="team"),
    path("team.csv", views.team_csv, name="team_csv"),
    path("projekte/", views.projekte, name="projekte"),
    path("projekte/<int:pk>/", views.projekt, name="projekt"),
    path("projekte.json", views.projekt_suche, name="projekt_suche"),
    path("wartung/", views.wartung, name="wartung"),
    path("wartung/neu/", views.wartung_neu, name="wartung_neu"),
    path("wartung/<int:pk>/abrechnen/", views.abrechnen, name="abrechnen"),
    path("wartung/vertraege/", views.vertraege, name="vertraege"),
    path("wartung/vertraege/neu/", views.vertrag_bearbeiten, name="vertrag_neu"),
    path("wartung/vertraege/<int:pk>/", views.vertrag_bearbeiten, name="vertrag_bearbeiten"),
    path("material/neu/<int:projekt_pk>/", views.material_neu, name="material_neu"),
    path("material/<int:pk>/", views.material_bearbeiten, name="material_bearbeiten"),
]
