"""Dublettenprüfung für Kunden – beim Anlegen, beim Import und im Posteingang.

``finden(...)`` liefert mögliche Treffer mit Punktzahl (0–100) und Begründung.
Ab 70 Punkten gilt ein Kunde als sehr wahrscheinlich identisch.
"""
from django.db.models import Q

from .models import Kunde, normalisiere_telefon, normalisiere_text

SICHER = 70


def finden(vorname="", nachname="", firma="", email="", telefon="", strasse="", plz="", ausser=None, limit=5):
    email_n = (email or "").strip().lower()
    tel_n = normalisiere_telefon(telefon)
    name_n = normalisiere_text(f"{firma} {vorname} {nachname}")
    nachname_n = normalisiere_text(nachname)
    firma_n = normalisiere_text(firma)
    adr_n = normalisiere_text(f"{strasse} {plz}")

    filter_q = Q()
    if email_n:
        filter_q |= Q(email_norm=email_n)
    if tel_n and len(tel_n) >= 7:
        filter_q |= Q(telefon_norm=tel_n) | Q(mobil_norm=tel_n)
    if adr_n and len(adr_n) >= 6:
        filter_q |= Q(adresse_norm=adr_n)
    if nachname_n and len(nachname_n) >= 3:
        filter_q |= Q(name_norm__contains=nachname_n)
    if firma_n and len(firma_n) >= 3:
        filter_q |= Q(name_norm__contains=firma_n)
    if not filter_q:
        return []
    qs = Kunde.objects.filter(filter_q, zusammengefuehrt_in__isnull=True)
    if ausser:
        qs = qs.exclude(pk=ausser)

    treffer = []
    for k in qs[:50]:
        punkte, gruende = 0, []
        if email_n and k.email_norm == email_n:
            punkte += 60
            gruende.append("gleiche E-Mail")
        if tel_n and len(tel_n) >= 7 and tel_n in (k.telefon_norm, k.mobil_norm):
            punkte += 50
            gruende.append("gleiche Telefonnummer")
        if adr_n and len(adr_n) >= 6 and k.adresse_norm == adr_n:
            punkte += 35
            gruende.append("gleiche Adresse")
        if name_n and k.name_norm == name_n:
            punkte += 40
            gruende.append("gleicher Name")
        elif nachname_n and len(nachname_n) >= 3 and nachname_n in k.name_norm:
            punkte += 20
            gruende.append("ähnlicher Name")
        elif firma_n and len(firma_n) >= 3 and firma_n in k.name_norm:
            punkte += 25
            gruende.append("ähnliche Firma")
        if punkte >= 20:
            treffer.append({"kunde": k, "punkte": min(punkte, 100), "gruende": gruende})
    treffer.sort(key=lambda t: -t["punkte"])
    return treffer[:limit]
