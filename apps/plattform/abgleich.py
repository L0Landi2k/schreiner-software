"""Abgleich der Web-App mit dem Server: Änderungen holen und einspielen, mit Rechten und Protokoll."""
import re
import time

from django.db import transaction

from . import rechte
from .mischen import EINSTELLUNG, LAGERBUCH, NUMMER, VEREINIGEN, dokumente_mischen, gleich, kanon, lager_mischen, lager_schon_gebucht, mischen_datensatz, vereinigung
from .models import Betrieb, Datensatz, Protokoll

SEITE = 2000
MAX_BYTES = 3_000_000
MAX_LOESCHEN = {False: 50, True: 200}  # je Benutzer in LOESCH_FENSTER: sonst Verdacht auf Fehler am Gerät
LOESCH_FENSTER_MIN = 10
# Listen, deren Verlaufsfelder (nachweis, datev) nur wachsen dürfen
NUR_ANHAENGEN = {"post", "belege"}
LISTE_RE = re.compile(r"^_?[a-z][a-zA-Z0-9]{0,39}$")
RECHNUNG_RE = re.compile(r"^(.*?)(\d+)$")


# Zeit, mit der Geräte Startwerte nach einem Update schicken (SAAT_ZEIT in app/js/serverabgleich.js)
SAAT_ZEIT = 1

def jetzt_ms():
    return int(time.time() * 1000)


def _iso(ms):
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(ms / 1000)) + ".000Z"


def liste_sichtbar(sicht, liste):
    if sicht.nur_zeiten:
        return liste in rechte.SICHTBAR_NUR_ZEITEN
    return sicht.voll or liste in rechte.SICHTBAR_OHNE_PREISE


def stand_holen(sicht, betrieb, seit=0):
    """Alle seit ``seit`` geänderten Datensätze, gefiltert für diese Sicht. ``d`` = None heißt: auf dem Gerät entfernen."""
    qs = Datensatz.objects.filter(betrieb=betrieb, version__gt=seit).order_by("version")
    zeilen = list(qs[: SEITE + 1])
    weiter = len(zeilen) > SEITE
    zeilen = zeilen[:SEITE]
    aus = []
    for d in zeilen:
        if not liste_sichtbar(sicht, d.liste):
            continue
        daten = None if d.geloescht else rechte.lesbar(sicht, d.liste, d.schluessel, d.daten)
        if daten is None and seit == 0:
            continue  # beim Erstabruf nichts zum Entfernen melden
        aus.append({"l": d.liste, "s": d.schluessel, "v": d.version, "d": daten})
    # Rolle „nur Zeiten“: Welche Projekte und Kunden sie sieht, hängt an ihren Terminen. Hat sich an Terminen oder
    # Uhren etwas geändert, kommen darum alle Projekte und Kunden noch einmal: die eigenen mit Inhalt, alle anderen
    # als „entfernen“ (auch wenn sich das Projekt selbst nicht geändert hat).
    if sicht.nur_zeiten and seit > 0 and not weiter and any(d.liste in ("termine", "uhren") for d in zeilen):
        da = {(e["l"], e["s"]) for e in aus}
        for d in Datensatz.objects.filter(betrieb=betrieb, liste__in=("projekte", "kunden")).order_by("version"):
            if (d.liste, d.schluessel) in da:
                continue
            daten = None if d.geloescht else rechte.lesbar(sicht, d.liste, d.schluessel, d.daten)
            aus.append({"l": d.liste, "s": d.schluessel, "v": d.version, "d": daten})
    bis = zeilen[-1].version if (weiter and zeilen) else betrieb.stand
    aus_ = {"stand": bis, "weiter": weiter, "datensaetze": aus}
    if seit == 0:  # für den Umzug vom Browser: hat der Betrieb überhaupt schon Daten?
        aus_["leer"] = not Datensatz.objects.filter(betrieb=betrieb, geloescht=False).exclude(liste__startswith="_").exists()
    return aus_


def _geaenderte_felder(alt, neu):
    if not isinstance(alt, dict) or not isinstance(neu, dict):
        return ""
    return ", ".join(sorted(k for k in set(alt) | set(neu) if not gleich(alt.get(k), neu.get(k))))[:250]


def _basis(betrieb, liste, schluessel, version):
    if not version:
        return None
    p = Protokoll.objects.filter(betrieb=betrieb, liste=liste, schluessel=schluessel, version=version).only("nachher").first()
    return p.nachher if p else None


def _rechnungsnummer_frei(betrieb, schluessel, daten):
    """Offline doppelt vergebene Rechnungsnummer: neue, freie Nummer am Server vergeben."""
    nr = str(daten.get("nr") or "")
    belegt = set(
        Datensatz.objects.filter(betrieb=betrieb, liste="rechnungen").exclude(schluessel=schluessel).values_list("daten__nr", flat=True)
    )
    if nr and nr not in belegt:
        return daten, None
    m = RECHNUNG_RE.match(nr) or RECHNUNG_RE.match("RE-" + time.strftime("%Y") + "-0000")
    kopf, zahl = m.group(1), m.group(2)
    n = int(zahl)
    for b in belegt:
        mb = RECHNUNG_RE.match(str(b or ""))
        if mb and mb.group(1) == kopf:
            n = max(n, int(mb.group(2)))
    n += 1
    neu = f"{kopf}{str(n).zfill(len(zahl))}"
    return {**daten, "nr": neu, "nrUrspruenglich": nr}, n


def _speichern(betrieb, alt_obj, liste, schluessel, daten, benutzer, zeit, aktion, vorher, geraet, text=""):
    betrieb.stand += 1
    if alt_obj is None:
        alt_obj = Datensatz(betrieb=betrieb, liste=liste, schluessel=schluessel)
    alt_obj.daten = daten
    alt_obj.geloescht = daten is None
    alt_obj.version = betrieb.stand
    alt_obj.geaendert_zeit = zeit
    alt_obj.geaendert_von = benutzer
    alt_obj.save()
    Protokoll.objects.create(
        betrieb=betrieb, benutzer=benutzer, aktion=aktion, liste=liste, schluessel=schluessel, version=betrieb.stand,
        vorher=vorher, nachher=daten, text=text or _geaenderte_felder(vorher, daten), geraet=geraet[:200],
    )
    return alt_obj


def _loeschungen_zuletzt(betrieb_id, benutzer):
    from datetime import timedelta

    from django.utils import timezone

    if benutzer is None or not getattr(benutzer, "pk", None):
        return 0
    seit = timezone.now() - timedelta(minutes=LOESCH_FENSTER_MIN)
    return Protokoll.objects.filter(betrieb_id=betrieb_id, benutzer=benutzer, aktion="geloescht", zeit__gte=seit).count()


def aenderungen_einspielen(sicht, betrieb_id, benutzer, aenderungen, geraet="", bremse=True):
    """aenderungen: [{l, s, d (None = löschen), b (Basis-Version), z (Zeit am Gerät, ms)}]

    Löschbremse: Mehr als MAX_LOESCHEN Löschungen eines Benutzers in LOESCH_FENSTER_MIN Minuten (über alle Anfragen
    gezählt) werden verworfen. Ohne Bremse nur für bewusste Vorgänge am Server (Import mit „ersetzen“)."""
    ergebnisse = []
    loeschungen = sum(1 for a in aenderungen if isinstance(a, dict) and a.get("d") is None)
    zu_viele = bremse and loeschungen and (loeschungen + _loeschungen_zuletzt(betrieb_id, benutzer)) > MAX_LOESCHEN[sicht.verwalter]
    with transaction.atomic():
        betrieb = Betrieb.objects.select_for_update().get(pk=betrieb_id)
        # Lagerbuch-Einträge dieser Sendung: Gibt es einen davon schon, kommt die Buchung zum zweiten Mal an
        # (Antwort verloren, Gerät wiederholt mit alter Basis) und darf Bestand und Entnahme nicht noch einmal ändern.
        buch = [(str(a.get("s")), a.get("d")) for a in aenderungen
                if isinstance(a, dict) and a.get("l") == LAGERBUCH and isinstance(a.get("s"), str) and isinstance(a.get("d"), dict)]
        buch_da = set(Datensatz.objects.filter(betrieb=betrieb, liste=LAGERBUCH, schluessel__in=[k for k, _ in buch])
                      .values_list("schluessel", flat=True)) if buch else set()
        for a in aenderungen:
            if not isinstance(a, dict):
                ergebnisse.append({"l": None, "s": None, "status": "fehler", "grund": "Ungültiger Datensatz"})
                continue
            liste, schluessel, neu = a.get("l"), a.get("s"), a.get("d")
            if not isinstance(liste, str) or not LISTE_RE.match(liste) or not isinstance(schluessel, str) or not 0 < len(schluessel) <= 200:
                ergebnisse.append({"l": liste, "s": schluessel, "status": "fehler", "grund": "Ungültiger Datensatz"})
                continue
            if neu is not None and (not isinstance(neu, dict) or len(kanon(neu)) > MAX_BYTES):
                ergebnisse.append({"l": liste, "s": schluessel, "status": "fehler", "grund": "Inhalt ungültig oder zu groß"})
                continue
            if isinstance(neu, dict):
                neu.pop("_g", None)
            zeit, basis_v = _ganzzahl(a.get("z")), _ganzzahl(a.get("b"))
            if zeit is None or basis_v is None:
                ergebnisse.append({"l": liste, "s": schluessel, "status": "fehler", "grund": "Zeit (z) und Basis-Version (b) müssen Zahlen sein"})
                continue
            zeit = min(zeit or jetzt_ms(), jetzt_ms())
            obj = Datensatz.objects.select_for_update().filter(betrieb=betrieb, liste=liste, schluessel=schluessel).first()
            alt = obj.daten if obj and not obj.geloescht else None

            def antwort(status="ok", grund="", obj=obj):
                aktuell = obj.daten if obj and not obj.geloescht else None
                d = rechte.lesbar(sicht, liste, schluessel, aktuell) if aktuell is not None else None
                e = {"l": liste, "s": schluessel, "v": obj.version if obj else 0, "d": d, "status": status}
                if grund:
                    e["grund"] = grund
                return e

            if alt is None and neu is None:
                ergebnisse.append(antwort())
                continue
            # Nur Startwerte (echte Änderungen beleben weiter wieder, im Zweifel nicht löschen).
            # Startwert eines Geräts nach einem Update (Zeit 1, siehe SAAT_ZEIT in app/js/serverabgleich.js) belebt
            # nichts wieder, was ein anderes Gerät inzwischen gelöscht hat
            if obj and obj.geloescht and neu is not None and obj.version != basis_v and zeit <= SAAT_ZEIT:
                ergebnisse.append(antwort("verworfen", "Inzwischen gelöscht"))
                continue
            if neu is None and zu_viele:
                ergebnisse.append(antwort("verworfen", f"Zu viele Löschungen in kurzer Zeit ({loeschungen}). Bitte im Büro prüfen."))
                continue
            # Zusammenführen, wenn der Server-Stand neuer ist als die Basis der Änderung
            if obj and obj.version != basis_v and alt is not None and neu is not None and liste != "rechnungen":
                if liste != NUMMER:
                    basis = _basis(betrieb, liste, schluessel, basis_v)
                    b = rechte.lesbar(sicht, liste, schluessel, basis) if basis is not None else None
                    eingehend, am_server = neu, rechte.lesbar(sicht, liste, schluessel, alt)
                    neu = mischen_datensatz(b, eingehend, am_server, zeit >= obj.geaendert_zeit)
                    # Lager: Zwei Geräte haben gleichzeitig gebucht → Bestand und Entnahmen als Summe beider Änderungen
                    if b is not None and liste in ("materialien", "projekte"):
                        neu = lager_mischen(liste, b, eingehend, am_server, neu, _iso(zeit),
                                            fehlt=lager_schon_gebucht(liste, schluessel, buch, buch_da) if buch_da else None)
            elif obj and obj.version != basis_v and neu is None and alt is not None:
                # Gelöscht auf einem Gerät, das den neuesten Stand nicht kannte: Änderung bleibt
                ergebnisse.append(antwort("verworfen", "Inzwischen geändert, nicht gelöscht"))
                continue
            if liste in NUR_ANHAENGEN and isinstance(alt, dict) and isinstance(neu, dict):
                neu = nachweis_bewahren(alt, neu)
            # Projektmappe: Kein Dokument geht verloren, weil es einem Gerät fehlt (gelöscht wird mit Vermerk am Eintrag).
            # Rollen ohne Preise behandelt rechte._dokumente_schreiben (sie kennen „nur Büro“-Einträge nicht).
            if liste == "projekte" and sicht.voll and isinstance(alt, dict) and isinstance(neu, dict) and (alt.get("dokumente") or neu.get("dokumente")):
                neu = {**neu, "dokumente": dokumente_mischen(alt.get("dokumente"), neu.get("dokumente"), alt.get("dokumente"))}
            try:
                ziel = rechte.schreiben(
                    sicht, liste, schluessel, alt, neu,
                    gesperrt=lambda person, monat: Datensatz.objects.filter(
                        betrieb=betrieb, liste="stundenabschluesse", schluessel=f"{person}-{monat}", geloescht=False).exists(),
                    selbst_angelegt=lambda liste=liste, schluessel=schluessel: _selbst_angelegt(betrieb, benutzer, liste, schluessel))
            except rechte.Abgelehnt as e:
                Protokoll.objects.create(
                    betrieb=betrieb, benutzer=benutzer, aktion="abgelehnt", liste=liste, schluessel=schluessel,
                    text=str(e)[:300], geraet=geraet[:200],
                )
                ergebnisse.append(antwort("abgelehnt", str(e)))
                continue
            if liste == "rechnungen" and alt is None and ziel is not None:
                ziel, n = _rechnungsnummer_frei(betrieb, schluessel, ziel)
                if n:
                    _nummer_mindestens(betrieb, benutzer, "rechnung", n, geraet)
            if ziel is not None and alt is not None and gleich(ziel, alt):
                ergebnisse.append(antwort())
                continue
            aktion = "geloescht" if ziel is None else ("neu" if alt is None else "geaendert")
            obj = _speichern(betrieb, obj, liste, schluessel, ziel, benutzer, zeit, aktion, alt, geraet)
            ergebnisse.append(antwort(obj=obj))
        betrieb.save(update_fields=["stand"])
    return {"stand": betrieb.stand, "ergebnisse": ergebnisse}


def _ganzzahl(x):
    """Zahl aus einer Anfrage (None/leer = 0). Liefert None, wenn es keine Zahl ist."""
    if x is None or x == "":
        return 0
    if isinstance(x, bool) or not isinstance(x, (int, float, str)):
        return None
    try:
        zahl = int(float(x))
    except (ValueError, OverflowError):
        return None
    return zahl if 0 <= zahl < 2**62 else None


def _selbst_angelegt(betrieb, benutzer, liste, schluessel):
    """Hat diese Person den Datensatz angelegt? Maßgeblich ist der jüngste „neu“-Eintrag im Protokoll."""
    if benutzer is None or not getattr(benutzer, "pk", None):
        return False
    p = Protokoll.objects.filter(betrieb=betrieb, liste=liste, schluessel=schluessel, aktion="neu").order_by("-id").values_list("benutzer_id", flat=True).first()
    return p is not None and p == benutzer.pk


def nachweis_bewahren(alt, neu):
    """``nachweis`` und ``datev`` werden nie überschrieben, nur ergänzt (auch wenn ein Gerät Einträge weglässt).
    Ausnahme: ``stub`` (verdichtete Mail) darf ``nachweis`` ablegen; ``datev`` bleibt immer."""
    aus = dict(neu)
    for feld, zeit in VEREINIGEN.items():
        if feld == "nachweis" and neu.get("stub") is True and "nachweis" not in neu:
            continue
        if isinstance(alt.get(feld), list) or isinstance(neu.get(feld), list):
            if alt.get(feld) is None or isinstance(alt.get(feld), list):
                if neu.get(feld) is None or isinstance(neu.get(feld), list):
                    aus[feld] = vereinigung(neu.get(feld), alt.get(feld), zeit)
    return aus


def _zahl(x):
    try:
        return int(float(x))
    except (TypeError, ValueError):
        return 0


def _nummer_mindestens(betrieb, benutzer, art, n, geraet):
    obj = Datensatz.objects.select_for_update().filter(betrieb=betrieb, liste=NUMMER, schluessel=art).first()
    alt = obj.daten if obj and not obj.geloescht else None
    if alt and _zahl(alt.get("w")) >= n:
        return
    _speichern(betrieb, obj, NUMMER, art, {"w": n}, benutzer, jetzt_ms(), "geaendert" if alt else "neu", alt, geraet, "Nummer am Server vergeben")


def system_schreiben(betrieb, aenderungen, text, benutzer=None, geraet="Server", bremse=True):
    """Änderungen ohne Rechteprüfung (Import, Mail-Abruf, Preisabruf). aenderungen: [(liste, schluessel, daten)] oder
    [(liste, schluessel, daten, basis_version)]: mit Basis wird bei inzwischen geändertem Datensatz feldweise
    zusammengeführt (Änderung nur einzelner Felder), sonst gilt der übergebene Inhalt."""
    alle = rechte.Sicht(True, True, True, "", "", system=True)
    return aenderungen_einspielen(
        alle, betrieb.pk, benutzer,
        [{"l": a[0], "s": a[1], "d": a[2], "b": a[3] if len(a) > 3 else _aktuelle_version(betrieb, a[0], a[1]), "z": jetzt_ms()}
         for a in aenderungen],
        geraet=geraet, bremse=bremse,
    )


def einstellung_lesen(betrieb, schluessel, standard=None):
    """Wert einer Einstellung (``_einstellung`` „objekt.feld“ = {"w": wert}) oder ``standard``."""
    d = Datensatz.objects.filter(betrieb=betrieb, liste=EINSTELLUNG, schluessel=schluessel, geloescht=False).values_list("daten", flat=True).first()
    return d["w"] if isinstance(d, dict) and "w" in d and d["w"] is not None else standard


def ki_buchen(betrieb, monat, eur, benutzer=None, geraet="KI"):
    """KI-Kosten atomar auf ``kiVerbrauch.<monat>`` buchen (Sperre auf den Betrieb, wie beim Abgleich)."""
    with transaction.atomic():
        b = Betrieb.objects.select_for_update().get(pk=betrieb.pk)
        schluessel = f"kiVerbrauch.{monat}"
        obj = Datensatz.objects.select_for_update().filter(betrieb=b, liste=EINSTELLUNG, schluessel=schluessel).first()
        alt = obj.daten if obj and not obj.geloescht else None
        w = (alt or {}).get("w") if isinstance((alt or {}).get("w"), dict) else {}
        neu = {"w": {"eur": round(float(w.get("eur") or 0) + float(eur), 4), "aufrufe": int(w.get("aufrufe") or 0) + 1}}
        _speichern(b, obj, EINSTELLUNG, schluessel, neu, benutzer, jetzt_ms(), "geaendert" if alt else "neu", alt, geraet,
                   f"KI-Aufruf gebucht: {eur:.4f} EUR")
        b.save(update_fields=["stand"])
    return neu["w"]


def _aktuelle_version(betrieb, liste, schluessel):
    return Datensatz.objects.filter(betrieb=betrieb, liste=liste, schluessel=schluessel).values_list("version", flat=True).first() or 0


def liste_lesen(betrieb, liste):
    return {d.schluessel: d.daten for d in Datensatz.objects.filter(betrieb=betrieb, liste=liste, geloescht=False)}
