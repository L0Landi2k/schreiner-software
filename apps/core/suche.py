"""Zentrale Suche über alle Bereiche.

Jede App meldet für ihre Modelle eine Funktion an, die einen Suchtreffer beschreibt.
Gespeichert wird in ``SuchEintrag``; gesucht wird per PostgreSQL-Volltext mit
Präfix-Treffern ("Müll" findet "Müller") und Tippfehler-Toleranz (Trigramme).
"""
import logging
import re
import unicodedata

from django.contrib.postgres.search import SearchQuery, SearchRank, SearchVector, TrigramSimilarity
from django.db.models.signals import post_delete, post_save

logger = logging.getLogger(__name__)

_REGISTRY = {}

TYP_INFO = {
    "kunde": ("Kunden", "users"),
    "projekt": ("Projekte", "folder-kanban"),
    "kalkulation": ("Kalkulationen", "calculator"),
    "beleg": ("Belege", "file-text"),
    "dokument": ("Dateien", "paperclip"),
    "mail": ("E-Mails", "mail"),
    "lieferschein": ("Lieferscheine", "truck"),
    "material": ("Materialien", "layers"),
}


def normalisieren(text):
    if not text:
        return ""
    text = unicodedata.normalize("NFKD", str(text))
    text = "".join(z for z in text if not unicodedata.combining(z))
    text = text.lower().replace("ß", "ss")
    # Müller = Mueller = Muller (gleiche Faltung wie apps.kunden.models.normalisiere_text)
    text = text.replace("ae", "a").replace("oe", "o").replace("ue", "u")
    text = re.sub(r"[^a-z0-9@.\-/ ]+", " ", text)
    text = text.replace("/", " ").replace("-", " ")
    return re.sub(r"\s+", " ", text).strip()


def registrieren(modell, typ, funktion):
    """``funktion(obj)`` liefert dict(titel, untertitel, url, text, kunde_id, projekt_id, datum) oder None."""
    _REGISTRY[modell] = (typ, funktion)

    def gespeichert(sender, instance, **kwargs):
        try:
            indexieren(instance)
        except Exception:  # Suche darf nie das Speichern verhindern
            logger.exception("Suchindex für %s konnte nicht aktualisiert werden", instance)

    def geloescht(sender, instance, **kwargs):
        from .models import SuchEintrag

        SuchEintrag.objects.filter(typ=typ, objekt_id=instance.pk).delete()

    post_save.connect(gespeichert, sender=modell, weak=False, dispatch_uid=f"suche_save_{typ}")
    post_delete.connect(geloescht, sender=modell, weak=False, dispatch_uid=f"suche_del_{typ}")


def indexieren(obj):
    from .models import SuchEintrag

    eintrag = _REGISTRY.get(type(obj))
    if not eintrag:
        return
    typ, funktion = eintrag
    daten = funktion(obj)
    if daten is None:
        SuchEintrag.objects.filter(typ=typ, objekt_id=obj.pk).delete()
        return
    text = normalisieren(" ".join(str(t) for t in [daten.get("titel", ""), daten.get("untertitel", ""), daten.get("text", "")] if t))
    se, _ = SuchEintrag.objects.update_or_create(
        typ=typ,
        objekt_id=obj.pk,
        defaults=dict(
            titel=(daten.get("titel") or "")[:300],
            untertitel=(daten.get("untertitel") or "")[:300],
            such_titel=normalisieren(daten.get("titel", ""))[:600],
            url=daten["url"],
            text=text,
            kunde_id=daten.get("kunde_id"),
            projekt_id=daten.get("projekt_id"),
            datum=daten.get("datum"),
        ),
    )
    SuchEintrag.objects.filter(pk=se.pk).update(
        suchvektor=SearchVector("such_titel", weight="A", config="simple") + SearchVector("text", weight="C", config="simple")
    )


def alles_neu_indexieren():
    anzahl = 0
    for modell in list(_REGISTRY):
        for obj in modell.objects.all().iterator():
            indexieren(obj)
            anzahl += 1
    return anzahl


def suchen(begriff, typen=None, limit=40):
    from .models import SuchEintrag

    woerter = [w for w in normalisieren(begriff).split(" ") if w]
    if not woerter:
        return []
    raw = " & ".join(f"{re.sub(r'[^a-z0-9@.]', '', w)}:*" for w in woerter if re.sub(r"[^a-z0-9@.]", "", w))
    if not raw:
        return []
    abfrage = SearchQuery(raw, search_type="raw", config="simple")
    qs = SuchEintrag.objects.filter(suchvektor=abfrage)
    if typen:
        qs = qs.filter(typ__in=typen)
    treffer = list(qs.annotate(rang=SearchRank("suchvektor", abfrage)).order_by("-rang", "-datum")[:limit])
    if not treffer and len(begriff) >= 3:
        # Tippfehler-Toleranz
        qs = SuchEintrag.objects.annotate(aehnlich=TrigramSimilarity("such_titel", normalisieren(begriff))).filter(aehnlich__gt=0.25)
        if typen:
            qs = qs.filter(typ__in=typen)
        treffer = list(qs.order_by("-aehnlich")[:limit])
        for t in treffer:
            t.unscharf = True
    return treffer


def gruppiert(treffer):
    gruppen = {}
    for t in treffer:
        titel, icon = TYP_INFO.get(t.typ, (t.typ, "search"))
        gruppen.setdefault(t.typ, {"titel": titel, "icon": icon, "eintraege": []})["eintraege"].append(t)
    reihenfolge = list(TYP_INFO)
    return [gruppen[k] for k in sorted(gruppen, key=lambda k: reihenfolge.index(k) if k in reihenfolge else 99)]
