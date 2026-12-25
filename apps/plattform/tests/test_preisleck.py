"""Schutz gegen Preislecks: Der Startbestand der Web-App geht durch die Filterung für Rollen ohne Preise.

Geprüft werden zwei Quellen: ``standard()`` aus ``app/js/standard.js`` (über Node, immer der aktuelle Code) und der
Demo-Betrieb als Momentaufnahme ``daten/demo_stand.json`` (neu erzeugen: ``node app/tests/browser/demo_stand.mjs``).

Jeder Feldname, der nach Geld klingt (siehe ``STAEMME``), muss entweder am Server entfernt werden
(``rechte.PREIS_PFADE``, ``rechte.PREIS_WERTE``) oder hier in ``KEIN_PREIS`` mit Begründung stehen. Ein neues Feld wie
``materialien[].ekNeu`` oder ``projekte[].kostenFremd`` lässt den Test scheitern, bis jemand das entschieden hat.
"""
import json
import re
import subprocess
from pathlib import Path

import pytest

from apps.plattform import abgleich, rechte
from apps.plattform.mischen import zerlegen

WURZEL = Path(__file__).resolve().parents[3]
DEMO = Path(__file__).parent / "daten" / "demo_stand.json"

# Wortstämme, die auf Geld hindeuten (irgendwo im Feldnamen) bzw. ganze Wörter (bei Kürzeln)
STAEMME = re.compile(r"preis|netto|brutto|satz|kosten|rabatt|betrag|summe|gewinn|zuschlag|marge|aufschlag|umsatz|skonto|lohn|euro|wert", re.I)
WOERTER = {"ek", "vk", "eur", "einzel", "gesamt", "mwst", "fremd", "verschleiss"}

# Feldnamen, die nach Geld klingen, aber keins sind. Pfad wie in rechte.PREIS_PFADE, Einstellungen als „objekt.feld“.
KEIN_PREIS = {
    # Einstellungen
    "firma.zusatz": "Namenszusatz der Firma",
    "werte.mwst": "Steuersatz in Prozent, steht auf jedem Beleg",
    "werte.preisPruefenAb": "Schwelle in Prozent, ab der eine Preisänderung zur Prüfung vorgelegt wird",
    "werte.preisProtokollAnzahl": "Anzahl aufbewahrter Preisabrufe",
    "werte.preisVerlaufAnzahl": "Anzahl aufbewahrter Einträge im Preisverlauf",
    # Listen
    "rollen.preise": "Schalter der Rolle (sieht Preise ja/nein)",
    "lieferanten.aufwandskonto": "Kontonummer für die Buchhaltung, kein Betrag",
    "stundenabschluesse.summe": "Stunden des eigenen Kontos (fremde Abschlüsse kommen nicht an)",
}


def _woerter(name):
    return [w.lower() for w in re.findall(r"[A-ZÄÖÜ]?[a-zäöüß]+|[A-ZÄÖÜ]+(?![a-zäöüß])|\d+", name)]


def klingt_nach_geld(name):
    return bool(STAEMME.search(name)) or any(w in WOERTER for w in _woerter(name))


def _felder(daten, pfad):
    """Alle Feldpfade eines Datensatzes: „a“, „a[].b“ …"""
    if isinstance(daten, dict):
        for k, v in daten.items():
            p = f"{pfad}.{k}" if pfad else k
            yield p, k
            yield from _felder(v, p)
    elif isinstance(daten, list):
        for x in daten:
            yield from _felder(x, pfad + "[]")


def verdacht(stand, sicht):
    """Feldpfade, die nach der Filterung für ``sicht`` noch nach Geld klingen."""
    aus = set()
    for (liste, schluessel), daten in zerlegen(stand).items():
        if not abgleich.liste_sichtbar(sicht, liste):
            continue
        d = rechte.lesbar(sicht, liste, schluessel, daten)
        if d is None:
            continue
        if liste == "_einstellung":
            if klingt_nach_geld(schluessel.split(".", 1)[-1]):
                aus.add(schluessel)
            aus.update(p for p, k in _felder(d.get("w"), schluessel) if klingt_nach_geld(k))
        elif not liste.startswith("_"):
            aus.update(p for p, k in _felder(d, liste) if klingt_nach_geld(k))
    return aus


def _werkstatt(alle_termine=False):
    return rechte.Sicht(verwalter=False, preise=False, alle_termine=alle_termine, person_id="b3", person_name="Tobias Esser")


def _standard():
    try:
        out = subprocess.run(["node", "--input-type=module", "-e", "import { standard } from './app/js/standard.js'; console.log(JSON.stringify(standard()))"],
                             cwd=WURZEL, capture_output=True, text=True, timeout=60, check=True).stdout
    except (OSError, subprocess.SubprocessError) as e:
        pytest.skip(f"Node nicht verfügbar: {e}")
    return json.loads(out)


def test_feldnamen_muster_erkennt_preise():
    for name in ("preis", "ek", "vk", "ekNeu", "preisManuell", "netto", "brutto", "stundensatz", "kostenFremd", "rabatt", "betrag", "summe", "einzel"):
        assert klingt_nach_geld(name), name
    for name in ("strecke", "projektId", "name", "bestand", "menge", "geliefert"):
        assert not klingt_nach_geld(name), name


@pytest.mark.parametrize("alle_termine", [False, True])
def test_startwerte_der_web_app_ohne_preise_fuer_die_werkstatt(alle_termine):
    stand = _standard()
    assert stand["materialien"] and stand["leistungen"] and stand["werte"]["stundensatz"]
    rest = verdacht(stand, _werkstatt(alle_termine)) - set(KEIN_PREIS)
    assert not rest, f"Diese Felder erreichen die Werkstatt und klingen nach Geld: {sorted(rest)}. In rechte.PREIS_PFADE/PREIS_WERTE aufnehmen oder in KEIN_PREIS begründen."


@pytest.mark.parametrize("alle_termine", [False, True])
def test_demo_betrieb_ohne_preise_fuer_die_werkstatt(alle_termine):
    stand = json.loads(DEMO.read_text(encoding="utf-8"))
    assert any(p.get("auftragStand") for p in stand["projekte"]) and stand["bestellungen"] and stand["kunden"]
    # Belege festschreiben: Der Demo-Stand enthält gesendete Angebots-Fassungen und eingefrorene Auftragspreise
    assert any(p.get("angebotFassungen") for p in stand["projekte"]) and any((p.get("auftragStand") or {}).get("fest") for p in stand["projekte"])
    rest = verdacht(stand, _werkstatt(alle_termine)) - set(KEIN_PREIS)
    assert not rest, f"Diese Felder erreichen die Werkstatt und klingen nach Geld: {sorted(rest)}. In rechte.PREIS_PFADE/PREIS_WERTE aufnehmen oder in KEIN_PREIS begründen."


def test_buero_sieht_die_preise_weiter():
    """Gegenprobe: Mit Preisrecht bleibt alles da (sonst prüft der Test oben nichts)."""
    stand = json.loads(DEMO.read_text(encoding="utf-8"))
    buero = rechte.Sicht(verwalter=False, preise=True, alle_termine=True, person_id="b1", person_name="Anton Rauscher")
    alle = verdacht(stand, buero)
    assert {"materialien.preis", "werte.stundensatz", "werte.fahrtKmPreis", "projekte.rabatt", "projekte.auftragStand.netto",
            "projekte.positionen[].preisManuell", "bestellungen.zeilen[].preis", "leistungen.fremd",
            "projekte.angebotFassungen[].brutto", "projekte.angebotFassungen[].positionen[].einzel"} <= alle


def test_angebots_fassung_und_anerkannter_stand_erreichen_die_werkstatt_nicht():
    """Gesendete Angebote (mit Preisen) und der beim Nachtrag anerkannte Wert einer Position bleiben im Büro."""
    projekt = {"id": "p1", "nr": "2026-001", "titel": "Schrank", "angebotFassungen": [{"id": "f1", "brutto": 1190, "positionen": [{"titel": "Schrank", "einzel": 1000}]}],
               "positionen": [{"id": "a", "titel": "Schrank", "stueck": 3, "lautAuftrag": {"stueck": 3, "pruef": "x", "wert": 3000}}]}
    d = rechte.lesbar(_werkstatt(), "projekte", "p1", projekt)
    assert "angebotFassungen" not in d and "lautAuftrag" not in d["positionen"][0] and d["positionen"][0]["stueck"] == 3
