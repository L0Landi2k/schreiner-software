"""Angebotspositionen aus einer berechneten Kalkulation (für ``apps.belege.services.beleg_anlegen``)."""
from decimal import Decimal as D

from .ki_texte import texte_fuer, vorlage_text
from .models import KalkPosition


def angebot_positionen(k, mit_ki=False, benutzer=None):
    """Liefert (positionen, ki_benutzt). ``k.ergebnis`` muss aktuell sein (``engine.speichern``)."""
    positionen = list(k.positionen.select_related("moebeltyp", "material", "front_material", "oberflaeche"))
    zeilen = {z.get("id"): z for z in k.ergebnis.get("positionen", [])}
    if mit_ki:
        texte, ki_benutzt = texte_fuer(k, positionen, benutzer=benutzer)
    else:
        texte, ki_benutzt = {p.pk: (p.bezeichnung, p.langtext or vorlage_text(p, zeilen.get(p.pk))[1]) for p in positionen}, False
    daten = []
    for p in positionen:
        kurz, lang = texte[p.pk]
        if p.langtext and not mit_ki:
            lang = p.langtext
        daten.append({
            "bezeichnung": kurz, "langtext": lang, "menge": p.menge, "einheit": "Stk", "einzelpreis": D(zeilen.get(p.pk, {}).get("ep", "0")),
            "optional": p.optional, "kalk_position": p, "quelle": "kalkulation",
        })
        if mit_ki and ki_benutzt and not p.langtext:
            KalkPosition.objects.filter(pk=p.pk).update(langtext=lang)
    for z in k.ergebnis.get("positionen", []):
        if z.get("auftragskosten"):
            daten.append({"bezeichnung": z["bezeichnung"], "menge": D("1"), "einheit": "psch", "einzelpreis": D(z["ep"]), "quelle": "kalkulation"})
    return daten, ki_benutzt
