from django.urls import path
from django.views.generic import RedirectView

from . import views, views_einstellungen

app_name = "core"
urlpatterns = [
    path("", RedirectView.as_view(pattern_name="core:start", permanent=False)),
    path("login/", views.AnmeldenView.as_view(), name="login"),
    path("logout/", views.abmelden, name="logout"),
    path("gesund/", views.gesund, name="gesund"),
    path("start/", views.start, name="start"),
    path("suche/", views.suche, name="suche"),
    path("schlagworte.json", views.schlagworte_json, name="schlagworte"),
    path("einstellungen/", views_einstellungen.uebersicht, name="einstellungen"),
    path("einstellungen/firma/", views_einstellungen.firma, name="einstellungen_firma"),
    path("einstellungen/kalkulation/", views_einstellungen.kalkulation, name="einstellungen_kalkulation"),
    path("einstellungen/ki/", views_einstellungen.ki, name="einstellungen_ki"),
    path("einstellungen/benutzer/", views_einstellungen.benutzer_liste, name="benutzer"),
    path("einstellungen/benutzer/neu/", views_einstellungen.benutzer_bearbeiten, name="benutzer_neu"),
    path("einstellungen/benutzer/<int:pk>/", views_einstellungen.benutzer_bearbeiten, name="benutzer_bearbeiten"),
    path("einstellungen/rechte/", views_einstellungen.rechte, name="rechte"),
    path("einstellungen/nummernkreise/", views_einstellungen.nummernkreise, name="nummernkreise"),
    path("einstellungen/protokoll/", views_einstellungen.protokoll, name="protokoll"),
    path("einstellungen/suchindex/", views.suchindex_neu, name="suchindex_neu"),
]
