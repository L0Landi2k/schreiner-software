"""Abnahme über alle Stufen: Zusicherungen, die vorher kein Test geprüft hat (Zusammenspiel, Wiederholung, Lecks)."""
import pytest

from apps.plattform import abgleich, rechte

from .test_server import _alles, _login, _schicken, _zugang, betrieb  # noqa: F401


# ---------- Lager: dieselbe Buchung kommt zweimal an (Antwort ging im Funkloch verloren) ----------
def test_wiederholte_buchung_zaehlt_nicht_doppelt(betrieb, django_user_model):  # noqa: F811
    """Das Handy schickt eine Entnahme, die Antwort geht verloren, es schickt dieselbe Änderung mit derselben
    Basis noch einmal: Bestand und Entnahme dürfen nur einmal sinken bzw. steigen."""
    t, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(t, "tom")
    d, _ = _alles(t)
    m, mv = d[("materialien", "sp")]["d"], d[("materialien", "sp")]["v"]
    p, pv = d[("projekte", "p1")]["d"], d[("projekte", "p1")]["v"]
    senden = lambda: _schicken(t, [
        {"l": "materialien", "s": "sp", "d": {**m, "bestand": 3}, "b": mv},
        {"l": "projekte", "s": "p1", "d": {**p, "entnommen": True, "entnahme": {"sp": 1}}, "b": pv},
        {"l": "_lagerbuch", "s": "lb-1", "d": {"id": "lb-1", "datum": "2026-12-10T08:00:00Z", "materialId": "sp", "menge": -1, "art": "entnahme", "wer": "Tom Werk", "projektId": "p1"}, "b": 0}])["ergebnisse"]
    e = senden()
    assert e[0]["d"]["bestand"] == 3 and e[1]["d"]["entnahme"] == {"sp": 1}
    e = senden()  # Wiederholung mit alter Basis
    assert e[0]["d"]["bestand"] == 3, "Bestand wurde beim Wiederholen noch einmal abgezogen"
    assert e[1]["d"]["entnahme"] == {"sp": 1}, "Entnahme wurde beim Wiederholen verdoppelt"


def test_wiederholte_buchung_nach_fremder_buchung_und_mit_neuer_dazu(betrieb, django_user_model):  # noqa: F811
    """Wie oben, aber dazwischen bucht ein Kollege, und das erste Handy hat vor dem Wiederholen noch einmal entnommen:
    Am Ende zählt jede Buchung genau einmal (4 − 1 Tom − 1 Udo − 1 Tom = 1)."""
    t, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    u, _ = _zugang(betrieb, django_user_model, "udo", "b4")
    _login(t, "tom")
    _login(u, "udo")
    d, _ = _alles(t)
    m, mv = d[("materialien", "sp")]["d"], d[("materialien", "sp")]["v"]
    p, pv = d[("projekte", "p1")]["d"], d[("projekte", "p1")]["v"]
    lb = lambda nr, wer: {"l": "_lagerbuch", "s": nr, "b": 0, "d": {"id": nr, "datum": "2026-12-10T08:00:00Z", "materialId": "sp", "menge": -1, "art": "entnahme", "wer": wer, "projektId": "p1"}}
    _schicken(t, [{"l": "materialien", "s": "sp", "d": {**m, "bestand": 3}, "b": mv}, {"l": "projekte", "s": "p1", "d": {**p, "entnommen": True, "entnahme": {"sp": 1}}, "b": pv}, lb("lb-t1", "Tom Werk")])
    _schicken(u, [{"l": "materialien", "s": "sp", "d": {**m, "bestand": 3}, "b": mv}, {"l": "projekte", "s": "p1", "d": {**p, "entnommen": True, "entnahme": {"sp": 1}}, "b": pv}, lb("lb-u1", "Udo Werk")])
    # Tom hat die Antwort nie bekommen, inzwischen noch einmal entnommen und schickt alles mit der alten Basis
    e = _schicken(t, [{"l": "materialien", "s": "sp", "d": {**m, "bestand": 2}, "b": mv}, {"l": "projekte", "s": "p1", "d": {**p, "entnommen": True, "entnahme": {"sp": 2}}, "b": pv},
                      lb("lb-t1", "Tom Werk"), lb("lb-t2", "Tom Werk")])["ergebnisse"]
    assert e[0]["d"]["bestand"] == 1
    assert e[1]["d"]["entnahme"] == {"sp": 3}


# ---------- Projektmappe: Rolle „nur Zeiten“ holt keine Datei eines fremden Projekts über die direkte Adresse ----------
def test_nur_zeiten_liest_pdok_nur_von_eigenen_projekten(betrieb):  # noqa: F811
    from apps.plattform import views
    from apps.plattform.models import Datensatz

    alt = Datensatz.objects.get(betrieb=betrieb, liste="projekte", schluessel="p1").daten
    abgleich.system_schreiben(betrieb, [("projekte", "p1", {**alt, "dokumente": [{"id": "d1", "name": "plan.pdf", "nurBuero": False, "datei": "pdok:planabc123456"}]})], "Test")
    werkstatt = rechte.Sicht(False, False, False, "b3", "Tom Werk")
    azubi_fremd = rechte.Sicht(False, False, False, "b9", "Emil Azubi", urlaub_genehmigen=False, nur_zeiten=True, eigene_projekte=frozenset({"p2"}))
    azubi_eigen = rechte.Sicht(False, False, False, "b9", "Emil Azubi", urlaub_genehmigen=False, nur_zeiten=True, eigene_projekte=frozenset({"p1"}))
    assert views.projektdokument_lesbar(betrieb, "planabc123456", werkstatt)
    assert views.projektdokument_lesbar(betrieb, "planabc123456", azubi_eigen)
    assert not views.projektdokument_lesbar(betrieb, "planabc123456", azubi_fremd)
