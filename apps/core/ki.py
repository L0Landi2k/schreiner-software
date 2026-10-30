"""Anbindung an die Claude API mit Budgetkontrolle.

Jeder Aufruf wird mit Tokens und Kosten in ``KIAufruf`` protokolliert. Ist das
Monatsbudget erreicht oder kein API-Schlüssel hinterlegt, wirft ``anfragen``
``KINichtVerfuegbar`` – die aufrufenden Stellen fallen dann auf Textbausteine
bzw. manuelle Eingabe zurück. Die Plattform funktioniert also auch ohne KI.
"""
import base64
import json
import logging
from decimal import Decimal

from django.conf import settings
from django.db.models import Sum
from django.utils import timezone

logger = logging.getLogger(__name__)

# USD je 1 Mio. Tokens (Eingabe, Ausgabe) – Stand Okt. 2026, bei Bedarf anpassen
PREISE_USD = {
    "claude-fable-5-1": (Decimal("10"), Decimal("50")),
    "claude-opus-5-5": (Decimal("4"), Decimal("20")),
    "claude-sonnet-5-5": (Decimal("2"), Decimal("10")),
    "claude-haiku-5-5": (Decimal("0.10"), Decimal("0.50")),
}
STANDARD_PREIS = (Decimal("4"), Decimal("20"))
# Modelle, die den serverseitigen Fallback bei Ablehnungen unterstützen
MIT_FALLBACK = {"claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"}


class KINichtVerfuegbar(Exception):
    pass


def _einstellungen():
    from .models import KIEinstellungen

    return KIEinstellungen.aktuell()


def monatsverbrauch():
    from .models import KIAufruf

    heute = timezone.localdate()
    qs = KIAufruf.objects.filter(zeitpunkt__year=heute.year, zeitpunkt__month=heute.month)
    summe = qs.aggregate(s=Sum("kosten_eur"))["s"] or Decimal("0")
    einst = _einstellungen()
    budget = einst.monatsbudget_eur or Decimal("0")
    anteil = int(summe / budget * 100) if budget else 0
    return {
        "summe": summe.quantize(Decimal("0.01")),
        "budget": budget,
        "prozent": min(anteil, 100),
        "aufrufe": qs.count(),
        "aktiv": einst.aktiv and bool(settings.ANTHROPIC_API_KEY),
        "schluessel": bool(settings.ANTHROPIC_API_KEY),
    }


def verfuegbar():
    v = monatsverbrauch()
    return v["aktiv"] and v["summe"] < v["budget"]


def kosten_berechnen(modell, eingabe, ausgabe):
    preis_ein, preis_aus = PREISE_USD.get(modell, STANDARD_PREIS)
    usd = (Decimal(eingabe) * preis_ein + Decimal(ausgabe) * preis_aus) / Decimal(1_000_000)
    return (usd * _einstellungen().usd_eur_kurs).quantize(Decimal("0.0001"))


def _client():
    import anthropic

    return anthropic.Anthropic(api_key=settings.ANTHROPIC_API_KEY, max_retries=2, timeout=120)


def anfragen(zweck, system, inhalt, modell=None, max_tokens=4000, schema=None, aufwand="medium", benutzer=None):
    """Ein Claude-Aufruf. ``inhalt`` ist Text oder eine Liste von Content-Blöcken.

    Mit ``schema`` (JSON-Schema) wird strukturiertes JSON erzwungen und als dict zurückgegeben,
    sonst der Text.
    """
    import anthropic

    from .models import KIAufruf

    einst = _einstellungen()
    if not settings.ANTHROPIC_API_KEY:
        raise KINichtVerfuegbar("Kein API-Schlüssel hinterlegt (ANTHROPIC_API_KEY).")
    if not einst.aktiv:
        raise KINichtVerfuegbar("KI ist in den Einstellungen deaktiviert.")
    verbrauch = monatsverbrauch()
    if verbrauch["summe"] >= verbrauch["budget"]:
        raise KINichtVerfuegbar(f"Monatsbudget von {verbrauch['budget']} € ist ausgeschöpft.")

    modell = modell or einst.modell_texte
    nachrichten = [{"role": "user", "content": inhalt}]
    output_config = {"effort": aufwand}
    if schema:
        output_config["format"] = {"type": "json_schema", "schema": schema}
    parameter = dict(model=modell, max_tokens=max_tokens, system=system, messages=nachrichten, output_config=output_config)

    protokoll = KIAufruf(zweck=zweck, modell=modell, benutzer=benutzer)
    try:
        client = _client()
        if modell in MIT_FALLBACK:
            antwort = client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **parameter)
        else:
            antwort = client.messages.create(**parameter)
    except anthropic.APIStatusError as fehler:
        protokoll.erfolgreich = False
        protokoll.fehler = f"{fehler.status_code}: {fehler.message}"[:2000]
        protokoll.save()
        logger.warning("Claude-Aufruf %s fehlgeschlagen: %s", zweck, protokoll.fehler)
        raise KINichtVerfuegbar("Die KI ist gerade nicht erreichbar. Bitte später erneut versuchen.") from fehler
    except anthropic.APIConnectionError as fehler:
        protokoll.erfolgreich = False
        protokoll.fehler = "Keine Verbindung zur Claude API"
        protokoll.save()
        raise KINichtVerfuegbar("Keine Verbindung zur KI (Internet?).") from fehler

    nutzung = antwort.usage
    protokoll.eingabe_tokens = getattr(nutzung, "input_tokens", 0) or 0
    protokoll.ausgabe_tokens = getattr(nutzung, "output_tokens", 0) or 0
    protokoll.modell = getattr(antwort, "model", modell) or modell
    protokoll.kosten_eur = kosten_berechnen(protokoll.modell, protokoll.eingabe_tokens, protokoll.ausgabe_tokens)

    if antwort.stop_reason == "refusal":
        protokoll.erfolgreich = False
        protokoll.fehler = "Anfrage abgelehnt"
        protokoll.save()
        raise KINichtVerfuegbar("Die KI hat die Anfrage abgelehnt.")

    text = "".join(block.text for block in antwort.content if getattr(block, "type", "") == "text").strip()
    protokoll.save()
    if schema:
        try:
            return json.loads(text)
        except json.JSONDecodeError as fehler:
            protokoll.erfolgreich = False
            protokoll.fehler = "Antwort war kein gültiges JSON"
            protokoll.save(update_fields=["erfolgreich", "fehler"])
            raise KINichtVerfuegbar("Die KI-Antwort war unvollständig.") from fehler
    return text


def datei_block(daten: bytes, mime_typ: str):
    """PDF oder Bild als Content-Block für Claude."""
    b64 = base64.standard_b64encode(daten).decode("ascii")
    if mime_typ == "application/pdf":
        return {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": b64}}
    if mime_typ in ("image/jpeg", "image/png", "image/gif", "image/webp"):
        return {"type": "image", "source": {"type": "base64", "media_type": mime_typ, "data": b64}}
    raise ValueError(f"Dateityp {mime_typ} kann nicht ausgelesen werden.")
