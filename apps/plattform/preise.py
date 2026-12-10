"""Lieferantenpreise am Server einspielen: per Schnittstelle (Lieferant schickt) oder per Abruf nach Zeitplan.

Lesen und Zuordnen kommen aus ``apps.preisimport.lesen`` (dieselben Regeln wie ``app/js/preise.js``). Nur eindeutige
Änderungen werden übernommen; Prüffälle bleiben im Protokoll ``preisabrufe`` für das Büro.
"""
import secrets
from datetime import date

import requests
from django.utils import timezone

from apps.preisimport import lesen as P

from . import abgleich, sicherheit
from .models import Preiszugang


def _text(roh: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252", "cp850"):
        try:
            return roh.decode(enc)
        except UnicodeDecodeError:
            continue
    return roh.decode("latin-1")


def _wert(betrieb, name, vorgabe):
    d = abgleich.liste_lesen(betrieb, "_einstellung").get(f"werte.{name}")
    try:
        return float(d["w"]) if d and d.get("w") not in (None, "") else vorgabe
    except (TypeError, ValueError):
        return vorgabe


def preise_einspielen(betrieb, lieferant_id, roh: bytes, content_type="", dateiname="", herkunft="", quelle=None):
    text = _text(roh)
    if not text.strip():
        raise ValueError("Leere Preisliste.")
    quellen = [q for q in abgleich.liste_lesen(betrieb, "preisquellen").values() if q.get("lieferantId") == lieferant_id]
    quelle = quelle or (quellen[0] if quellen else {})
    fmt = "json" if "json" in (content_type or "") else "auto"
    liste = P.preisliste_lesen(text=text, dateiname=dateiname, format=fmt, quelle=quelle)
    if not liste.get("artikel"):
        raise ValueError("Keine Artikel mit Preis erkannt. " + "; ".join(liste.get("fehler", [])[:3]))
    mats = list(abgleich.liste_lesen(betrieb, "materialien").values())
    vorher = {m["id"]: dict(m) for m in mats}
    heute = date.today().isoformat()
    fertig, ab = P.automatisch_anwenden(
        mats, lieferant_id, liste, quelle, _wert(betrieb, "preisPruefenAb", 15),
        datum=heute, herkunft=herkunft or "Preisliste", verlauf_max=int(_wert(betrieb, "preisVerlaufAnzahl", 12)),
    )
    aenderungen = [("materialien", m["id"], m) for m in mats if m != vorher.get(m["id"])]
    z = ab["zeilen"]
    protokoll = {
        "id": "srv" + secrets.token_hex(5), "quelleId": quelle.get("id", ""), "lieferantId": lieferant_id,
        "datum": timezone.now().isoformat(), "person": herkunft or "Server", "datei": dateiname,
        "artikel": ab["artikelAnzahl"], "zugeordnet": len(z), "geaendert": len(fertig),
        "gleich": sum(1 for x in z if x["status"] == "gleich"),
        "offen": sum(1 for x in z if x["status"] == "pruefen"),
        "ohneMaterial": len(ab["ohneMaterial"]),
        "aenderungen": [{k: x.get(k) for k in ("materialId", "name", "alt", "neu", "prozent")} for x in fertig[:200]],
        "pruefen": [{k: x.get(k) for k in ("materialId", "name", "artnr", "alt", "neu", "prozent", "grund")} for x in z if x["status"] == "pruefen"][:200],
    }
    aenderungen.append(("preisabrufe", protokoll["id"], protokoll))
    if quelle.get("id"):
        aenderungen.append(("preisquellen", quelle["id"], {**quelle, "letzterAbruf": heute}))
    abgleich.system_schreiben(betrieb, aenderungen, "Preisliste eingespielt", geraet=herkunft or "Preisliste")
    return {k: protokoll[k] for k in ("artikel", "zugeordnet", "geaendert", "gleich", "offen", "ohneMaterial")}


def faellige_abrufen(betrieb, heute=None, holen=None):
    """Preisquellen mit Link und Rhythmus abrufen. holen(url, zugang) → bytes (für Tests austauschbar)."""
    heute = heute or date.today()
    holen = holen or _holen
    ergebnisse = []
    for q in abgleich.liste_lesen(betrieb, "preisquellen").values():
        if not q.get("url") or not P.preisquelle_faellig(q, heute):
            continue
        zugang = Preiszugang.objects.filter(betrieb=betrieb, lieferant_id=q.get("lieferantId", "")).first()
        try:
            roh = holen(q["url"], zugang)
            erg = preise_einspielen(betrieb, q["lieferantId"], roh, dateiname=q["url"].rsplit("/", 1)[-1], herkunft="Abruf nach Zeitplan", quelle=q)
            ergebnisse.append((q.get("lieferantId"), "ok", erg))
        except Exception as e:  # noqa: BLE001 - ein Lieferant darf die anderen nicht aufhalten
            ergebnisse.append((q.get("lieferantId"), "fehler", str(e)[:300]))
            abgleich.system_schreiben(betrieb, [("preisquellen", q["id"], {**q, "hinweis": f"Abruf am {heute}: {str(e)[:200]}"})], "Preisabruf fehlgeschlagen")
    return ergebnisse


def _holen(url, zugang):
    if not url.lower().startswith("https://"):
        raise ValueError("Nur https-Links werden abgerufen.")
    kopf, auth = {}, None
    if zugang:
        if zugang.benutzername:
            auth = (zugang.benutzername, sicherheit.entschluesseln(zugang.passwort_verschluesselt))
        if zugang.kopfzeile:
            kopf[zugang.kopfzeile] = sicherheit.entschluesseln(zugang.kopfwert_verschluesselt)
    r = requests.get(url, headers=kopf, auth=auth, timeout=60)
    r.raise_for_status()
    return r.content
