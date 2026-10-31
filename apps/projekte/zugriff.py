"""Wer darf welches Projekt sehen – an einer Stelle für Akte, Dateien, Suche und Mobil.

Ohne das Recht ``projekte.alle`` (Vorgabe: Monteure) sind nur laufende Aufträge und eigene
Projekte (als Monteur zugeteilt oder verantwortlich) sichtbar.
"""
from django.db.models import Q
from django.http import Http404
from django.shortcuts import get_object_or_404

from apps.core.rechte import hat_recht

from .models import Projekt


def alle_sichtbar(user):
    return hat_recht(user, "projekte.alle") or hat_recht(user, "projekte.bearbeiten")


def sichtbare_projekte(user, qs=None):
    qs = Projekt.objects.all() if qs is None else qs
    if alle_sichtbar(user):
        return qs
    return qs.filter(Q(monteure=user) | Q(verantwortlich=user) | Q(status__in=Projekt.LAUFENDE_STATUS)).distinct()


def darf_projekt_sehen(user, projekt):
    if projekt is None or alle_sichtbar(user):
        return True
    return projekt.status in Projekt.LAUFENDE_STATUS or projekt.verantwortlich_id == user.pk or projekt.monteure.filter(pk=user.pk).exists()


def projekt_oder_404(user, pk, qs=None):
    projekt = get_object_or_404(Projekt.objects.all() if qs is None else qs, pk=pk)
    if not darf_projekt_sehen(user, projekt):
        raise Http404
    return projekt
