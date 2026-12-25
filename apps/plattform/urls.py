from django.urls import path

from . import oidc, views

app_name = "plattform"
urlpatterns = [
    path("ich", views.ich, name="ich"),
    path("anmelden", views.anmelden, name="anmelden"),
    path("abmelden", views.abmelden, name="abmelden"),
    path("passwort", views.passwort, name="passwort"),
    path("zweiter-faktor/start", views.zweiter_faktor_start, name="zf_start"),
    path("zweiter-faktor/bestaetigen", views.zweiter_faktor_bestaetigen, name="zf_bestaetigen"),
    path("oidc/<str:anbieter>/start", oidc.start, name="oidc_start"),
    path("oidc/<str:anbieter>/zurueck", oidc.zurueck, name="oidc_zurueck"),
    path("stand", views.stand, name="stand"),
    path("dateien/<int:pk>", views.datei, name="datei"),
    path("ablage/<str:art>/<str:kennung>", views.ablage, name="ablage"),
    path("ki", views.ki, name="ki"),
    path("mail/senden", views.mail_senden, name="mail_senden"),
    path("erechnung/pdf", views.erechnung_pdf, name="erechnung_pdf"),
    path("verwaltung/mitglieder", views.mitglieder, name="mitglieder"),
    path("verwaltung/mitglieder/<int:pk>", views.mitglied_aendern, name="mitglied_aendern"),
    path("verwaltung/betrieb", views.betrieb, name="betrieb"),
    path("verwaltung/protokoll", views.protokoll, name="protokoll"),
    path("verwaltung/einspielen", views.einspielen, name="einspielen"),
    path("verwaltung/postfaecher", views.postfaecher, name="postfaecher"),
    path("verwaltung/lieferanten", views.lieferanten_schluessel, name="lieferanten"),
    path("lieferanten/<str:lieferant_id>/preise", views.lieferant_preise, name="lieferant_preise"),
]
