"""Urlaub/Abwesenheiten und die Rolle „nur Zeiten“ am Server (app/js/urlaub.js, rechte.py)."""
import datetime

import pytest

from apps.plattform import abgleich, rechte
from apps.plattform.mischen import LISTEN
from apps.plattform.models import Betrieb, Mitglied

WERK = rechte.Sicht(False, False, False, "b3", "Tom Werk")
KOLLEGE = rechte.Sicht(False, False, False, "b4", "Kai Kollege")
BUERO = rechte.Sicht(False, True, True, "b2", "Eva Büro")
MEISTER_OHNE = rechte.Sicht(False, True, True, "b5", "Max Meister", urlaub_genehmigen=False)
MORGEN = (datetime.date.today() + datetime.timedelta(days=30)).isoformat()
GESTERN = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()
OFFEN = lambda b, m: False  # noqa: E731


def _a(**x):
    return {"id": "a1", "benutzerId": "b3", "person": "Tom Werk", "von": MORGEN, "bis": MORGEN, "halb": False, "art": "urlaub",
            "status": "beantragt", "notiz": "Zahnarzt", **x}


def _genehmigt(**x):
    return _a(**{"status": "genehmigt", "tage": 1, "tageListe": [{"datum": MORGEN, "soll": 8.5, "t": 1}], "artName": "Urlaub", "urlaub": True,
                 "stunden": "soll", "krank": False, "entschiedenVon": "Eva Büro", **x})


def test_liste_wird_abgeglichen():
    assert "abwesenheiten" in LISTEN and "abwesenheiten" in rechte.SICHTBAR_OHNE_PREISE


def test_kennung_bleibt_fuer_bestehende_rollen_gleich():
    assert WERK.kennung == "000:b3" and BUERO.kennung == "011:b2"
    assert MEISTER_OHNE.kennung == "011u:b5"
    assert rechte.Sicht(False, False, False, "b9", "Azubi", nur_zeiten=True).kennung == "000z:b9"
    assert BUERO.urlaub and not WERK.urlaub and not MEISTER_OHNE.urlaub


def test_kollegen_sehen_nur_genehmigtes_ohne_art_und_grund():
    krank = _genehmigt(art="krank", artName="Krank", krank=True, urlaub=False, notiz="Grippe")
    sicht = rechte.lesbar(KOLLEGE, "abwesenheiten", "a1", krank)
    assert sicht == {"id": "a1", "benutzerId": "b3", "person": "Tom Werk", "von": MORGEN, "bis": MORGEN, "halb": False,
                     "status": "genehmigt", "tage": 1, "tageListe": [{"datum": MORGEN, "soll": 8.5, "t": 1}]}
    assert "krank" not in str(sicht).lower() and "Grippe" not in str(sicht)
    assert rechte.lesbar(KOLLEGE, "abwesenheiten", "a1", _a()) is None  # Antrag eines anderen
    assert rechte.lesbar(KOLLEGE, "abwesenheiten", "a1", _a(status="abgelehnt", grund="Montage")) is None
    assert rechte.lesbar(MEISTER_OHNE, "abwesenheiten", "a1", krank) == sicht  # Preise ja, Urlaub genehmigen nein
    assert rechte.lesbar(WERK, "abwesenheiten", "a1", krank) == krank  # die Person selbst
    assert rechte.lesbar(BUERO, "abwesenheiten", "a1", krank) == krank


def test_person_stellt_aendert_und_zieht_antrag_zurueck():
    neu = rechte.schreiben(WERK, "abwesenheiten", "a1", None, _a(benutzerId="b9", person="Jemand"), gesperrt=OFFEN)
    assert neu["benutzerId"] == "b3" and neu["person"] == "Tom Werk" and neu["status"] == "beantragt"
    assert rechte.schreiben(WERK, "abwesenheiten", "a1", _a(), _a(notiz="doch später"), gesperrt=OFFEN)["notiz"] == "doch später"
    assert rechte.schreiben(WERK, "abwesenheiten", "a1", _a(), _a(status="storniert"), gesperrt=OFFEN)["status"] == "storniert"
    assert rechte.schreiben(WERK, "abwesenheiten", "a1", _a(), None, gesperrt=OFFEN) is None
    # „bin krank“ ist ein Antrag, den das Büro bestätigt
    assert rechte.schreiben(WERK, "abwesenheiten", "a2", None, _a(id="a2", art="krank"), gesperrt=OFFEN)["art"] == "krank"


def test_person_kann_nicht_selbst_genehmigen_und_nichts_fremdes_schreiben():
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "abwesenheiten", "a1", None, _genehmigt(), gesperrt=OFFEN)
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "abwesenheiten", "a1", _a(), _genehmigt(), gesperrt=OFFEN)
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "abwesenheiten", "a1", _a(), _a(status="abgelehnt"), gesperrt=OFFEN)
    with pytest.raises(rechte.Abgelehnt):  # fremder Antrag
        rechte.schreiben(KOLLEGE, "abwesenheiten", "a1", _a(), _a(notiz="x"), gesperrt=OFFEN)
    with pytest.raises(rechte.Abgelehnt):  # abgelehnt bleibt abgelehnt
        rechte.schreiben(WERK, "abwesenheiten", "a1", _a(status="abgelehnt"), _a(), gesperrt=OFFEN)
    with pytest.raises(rechte.Abgelehnt):  # Preisrecht allein genügt nicht
        rechte.schreiben(MEISTER_OHNE, "abwesenheiten", "a1", _a(), _genehmigt(), gesperrt=OFFEN)
    # festgehaltene Tage schreibt die Person nie (auch nicht in einen Antrag geschmuggelt)
    aus = rechte.schreiben(WERK, "abwesenheiten", "a1", None, _a(tage=0, tageListe=[], entschiedenVon="Ich"), gesperrt=OFFEN)
    assert not {"tage", "tageListe", "entschiedenVon"} & set(aus)


def test_genehmigtes_nimmt_die_person_nur_in_der_zukunft_zurueck():
    zurueck = rechte.schreiben(WERK, "abwesenheiten", "a1", _genehmigt(), _a(), gesperrt=OFFEN)
    assert zurueck["status"] == "beantragt" and "tageListe" not in zurueck
    laeuft = _genehmigt(von=GESTERN, bis=MORGEN)
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "abwesenheiten", "a1", laeuft, _a(von=GESTERN), gesperrt=OFFEN)
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(WERK, "abwesenheiten", "a1", _genehmigt(), None, gesperrt=OFFEN)
    assert rechte.schreiben(BUERO, "abwesenheiten", "a1", laeuft, {**laeuft, "status": "storniert"}, gesperrt=OFFEN)["status"] == "storniert"


def test_buero_genehmigt_aber_nicht_in_einem_bestaetigten_monat():
    assert rechte.schreiben(BUERO, "abwesenheiten", "a1", _a(), _genehmigt(), gesperrt=OFFEN)["status"] == "genehmigt"
    zu = lambda b, m: b == "b3" and m == "2026-11"  # noqa: E731
    alt = _a(von="2026-10-30", bis="2026-12-02")
    with pytest.raises(rechte.Abgelehnt):
        rechte.schreiben(BUERO, "abwesenheiten", "a1", alt, {**alt, "status": "genehmigt"}, gesperrt=zu)
    fest = {**alt, "status": "genehmigt"}
    with pytest.raises(rechte.Abgelehnt):  # auch zurücknehmen erst nach dem Aufheben
        rechte.schreiben(BUERO, "abwesenheiten", "a1", fest, {**fest, "status": "storniert"}, gesperrt=zu)
    assert rechte.schreiben(BUERO, "abwesenheiten", "a1", fest, dict(fest), gesperrt=zu) == fest  # unverändert: kein Fehler
    assert rechte.schreiben(BUERO, "abwesenheiten", "a1", alt, {**alt, "status": "abgelehnt"}, gesperrt=zu)["status"] == "abgelehnt"
    assert list(rechte._monate("2026-11-28", "2027-02-01")) == ["2026-11", "2026-12", "2027-01", "2027-02"]


def test_urlaubsanspruch_der_kollegen_bleibt_verborgen():
    person = {"id": "b4", "name": "Kai Kollege", "rolle": "werkstatt", "urlaub": {"anspruch": 28}, "eintritt": "2020-01-01"}
    assert "urlaub" not in rechte.lesbar(WERK, "benutzer", "b4", person)
    assert rechte.lesbar(KOLLEGE, "benutzer", "b4", person)["urlaub"] == {"anspruch": 28}


# ---------- Rolle „nur Zeiten“ ----------
HEUTE = datetime.date.today().isoformat()
AZUBI = rechte.Sicht(False, False, False, "b9", "Emil Azubi", urlaub_genehmigen=False, nur_zeiten=True,
                     eigene_projekte=frozenset({"p1"}), eigene_kunden=frozenset({"k1"}))
PROJEKT = {"id": "p1", "nr": "2026-001", "titel": "Küche Meier", "kundeId": "k1", "status": "Montage", "montageTermin": HEUTE, "rabatt": 5,
           "notizen": "Kunde zahlt in Raten", "positionen": [{"id": "x", "titel": "Unterschrank", "preisManuell": 900, "zeilen": [{"betrag": 12}]}],
           "auftragStand": {"netto": 4000}, "verlauf": [{"zeit": "2026-12-01", "text": "Angebot über 4.000,00 € gesendet"}],
           "hinweise": [{"id": "h1", "text": "Schlüssel beim Nachbarn", "benutzerId": "b2", "gelesen": {}}],
           "dokumente": [{"id": "d1", "name": "Plan.pdf", "nurBuero": False}, {"id": "d2", "name": "Angebot.pdf", "nurBuero": True}, {"id": "d3", "name": "alt.pdf"}]}


def test_nur_zeiten_sieht_vom_projekt_nur_titel_kunde_hinweise_unterlagen():
    d = rechte.lesbar(AZUBI, "projekte", "p1", PROJEKT)
    assert d == {"id": "p1", "nr": "2026-001", "titel": "Küche Meier", "kundeId": "k1", "status": "Montage", "montageTermin": HEUTE,
                 "hinweise": PROJEKT["hinweise"], "dokumente": [{"id": "d1", "name": "Plan.pdf", "nurBuero": False}],
                 "positionen": [], "verlauf": [], "tags": []}
    assert "900" not in str(d) and "4000" not in str(d) and "Raten" not in str(d)
    assert rechte.lesbar(AZUBI, "projekte", "p2", {**PROJEKT, "id": "p2"}) is None  # nicht im eigenen Tagesplan
    kunde = {"id": "k1", "name": "Anna Meier", "strasse": "Weg 1", "plz": "85540", "ort": "Haar", "telefon": "089 1", "email": "a@x.de", "notiz": "zahlt spät"}
    assert rechte.lesbar(AZUBI, "kunden", "k1", kunde) == {"id": "k1", "name": "Anna Meier", "strasse": "Weg 1", "plz": "85540", "ort": "Haar"}
    assert rechte.lesbar(AZUBI, "kunden", "k2", {**kunde, "id": "k2"}) is None


@pytest.mark.parametrize("liste", ["materialien", "bestellungen", "lieferscheine", "leistungen", "lieferanten", "bausteine", "moebeltypen",
                                   "kundenupdates", "inventuren", "rechnungen", "belege", "post", "checklisten", "_lagerbuch", "_nummer"])
def test_nur_zeiten_sieht_keine_anderen_listen(liste):
    assert rechte.lesbar(AZUBI, liste, "x", {"id": "x", "name": "irgendwas", "preis": 9}) is None
    assert not abgleich.liste_sichtbar(AZUBI, liste)


def test_nur_zeiten_sieht_eigenes_und_keine_preise_in_den_einstellungen():
    assert rechte.lesbar(AZUBI, "_einstellung", "werte.stundensatz", {"w": 80}) is None
    assert rechte.lesbar(AZUBI, "_einstellung", "regeln.arbeitszeit", {"w": {}}) == {"w": {}}
    assert rechte.lesbar(AZUBI, "termine", "t1", {"id": "t1", "person": "Emil Azubi"}) is not None
    assert rechte.lesbar(AZUBI, "termine", "t2", {"id": "t2", "person": "Tom Werk"}) is None
    assert rechte.lesbar(AZUBI, "feierabende", "b9-2026-12-01", {"benutzerId": "b9"}) is not None
    assert rechte.lesbar(AZUBI, "feierabende", "b3-2026-12-01", {"benutzerId": "b3"}) is None
    assert rechte.lesbar(AZUBI, "aufgaben", "a", {"id": "a", "person": "Emil Azubi"}) is not None
    assert rechte.lesbar(AZUBI, "aufgaben", "b", {"id": "b", "person": ""}) is None
    assert rechte.lesbar(AZUBI, "abwesenheiten", "a1", _a(benutzerId="b9")) is not None


def test_nur_zeiten_schreibt_nur_zeiten_abwesenheiten_und_hinweise():
    zeit = {"id": "z1", "projektId": "p1", "datum": HEUTE, "stunden": 2}
    assert rechte.schreiben(AZUBI, "zeiten", "z1", None, zeit)["benutzerId"] == "b9"
    antrag = _a(benutzerId="b9", person="Emil Azubi")
    assert rechte.schreiben(AZUBI, "abwesenheiten", "a1", None, antrag, gesperrt=OFFEN)["status"] == "beantragt"
    tag = {"id": f"b9-{HEUTE}", "benutzerId": "b9", "datum": HEUTE, "art": "arbeit"}
    assert rechte.schreiben(AZUBI, "feierabende", f"b9-{HEUTE}", None, tag, gesperrt=OFFEN)["benutzerId"] == "b9"
    # Hinweis am eigenen Projekt als gelesen markieren: alles andere am Projekt bleibt, wie es am Server steht
    gesehen = rechte.lesbar(AZUBI, "projekte", "p1", PROJEKT)
    gesehen["hinweise"][0]["gelesen"] = {"b9": "2026-12-20T08:00:00Z"}
    gesehen["status"] = "Anfrage"
    aus = rechte.schreiben(AZUBI, "projekte", "p1", PROJEKT, gesehen)
    assert aus["hinweise"][0]["gelesen"] == {"b9": "2026-12-20T08:00:00Z"}
    assert aus["status"] == "Montage" and aus["positionen"] == PROJEKT["positionen"] and len(aus["dokumente"]) == 3 and len(aus["verlauf"]) == 1
    for liste, alt, neu in [("projekte", {"id": "p2"}, {"id": "p2", "hinweise": []}), ("projekte", None, {"id": "p9"}), ("projekte", PROJEKT, None),
                            ("materialien", {"id": "m", "bestand": 5}, {"id": "m", "bestand": 4}), ("_lagerbuch", None, {"materialId": "m", "menge": -1}),
                            ("kunden", {"id": "k1"}, {"id": "k1", "name": "x"}), ("lieferscheine", None, {"id": "l"}), ("aufgaben", None, {"id": "n", "text": "x"}),
                            ("kundenupdates", None, {"id": "u", "status": "vorschlag"}), ("belege", None, {"id": "b"})]:
        with pytest.raises(rechte.Abgelehnt):
            rechte.schreiben(AZUBI, liste, (neu or alt)["id"] if "id" in (neu or alt) else "x", alt, neu)
    # zugewiesene Aufgabe abhaken, sonst nichts daran ändern
    aufgabe = {"id": "a", "text": "Werkstatt fegen", "person": "Emil Azubi", "erledigt": False}
    aus = rechte.schreiben(AZUBI, "aufgaben", "a", aufgabe, {**aufgabe, "erledigt": True, "text": "nix"})
    assert aus["erledigt"] is True and aus["text"] == "Werkstatt fegen"


@pytest.fixture
def betrieb(db, django_user_model):
    b = Betrieb.objects.create(name="Schreinerei Test", kurz="test", zwei_faktor_pflicht=False)
    morgen = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    abgleich.system_schreiben(b, [
        ("rollen", "zeiten", {"id": "zeiten", "name": "Nur Zeiten", "preise": True, "kalender": "alle", "urlaubGenehmigen": True, "nurZeiten": True}),
        ("rollen", "werkstatt", {"id": "werkstatt", "name": "Werkstatt", "preise": False, "kalender": "eigene"}),
        ("benutzer", "b9", {"id": "b9", "name": "Emil Azubi", "rolle": "zeiten"}),
        ("benutzer", "b3", {"id": "b3", "name": "Tom Werk", "rolle": "werkstatt", "urlaub": {"anspruch": 28}}),
        ("projekte", "p1", dict(PROJEKT)),
        ("projekte", "p2", {**PROJEKT, "id": "p2", "titel": "Praxis Huber", "kundeId": "k2"}),
        ("kunden", "k1", {"id": "k1", "name": "Anna Meier", "ort": "Haar", "telefon": "089 1"}),
        ("kunden", "k2", {"id": "k2", "name": "Dr. Huber", "ort": "München"}),
        ("materialien", "m1", {"id": "m1", "name": "Spanplatte", "preis": 9.5, "bestand": 3}),
        ("termine", "t1", {"id": "t1", "datum": morgen, "person": "Emil Azubi", "projektId": "p1", "titel": "Montage"}),
        ("termine", "t2", {"id": "t2", "datum": morgen, "person": "Tom Werk", "projektId": "p2", "titel": "Montage"}),
        ("termine", "t3", {"id": "t3", "datum": "2020-01-07", "person": "Emil Azubi", "projektId": "p2", "titel": "längst vorbei"}),
        ("abwesenheiten", "a1", _genehmigt(art="krank", artName="Krank", krank=True, notiz="Grippe")),
    ], "Test")
    u = django_user_model.objects.create_user(username="emil", password="Pw-lang-genug-123")
    m = Mitglied.objects.create(benutzer=u, betrieb=b, person_id="b9")
    return b, m


def test_nur_zeiten_am_server_stand_und_nachlieferung_bei_neuem_termin(betrieb):
    b, m = betrieb
    b.refresh_from_db()
    sicht = rechte.sicht_fuer(m)
    # „nur Zeiten“ geht vor Preisen und „alle Termine“ an derselben Rolle
    assert sicht.nur_zeiten and not sicht.preise and not sicht.voll and not sicht.alle_termine and not sicht.urlaub
    assert sicht.eigene_projekte == frozenset({"p1"}) and sicht.eigene_kunden == frozenset({"k1"})
    stand = abgleich.stand_holen(sicht, b, 0)
    da = {(e["l"], e["s"]): e["d"] for e in stand["datensaetze"]}
    assert ("projekte", "p1") in da and ("projekte", "p2") not in da
    assert ("kunden", "k1") in da and ("kunden", "k2") not in da and "telefon" not in da[("kunden", "k1")]
    assert not any(l == "materialien" for l, _ in da)
    assert ("termine", "t1") in da and ("termine", "t2") not in da
    assert da[("abwesenheiten", "a1")].get("art") is None and "Grippe" not in str(da)  # Kollege krank: nur „abwesend“
    assert "urlaub" not in da[("benutzer", "b3")]
    text = str(stand)
    assert "preisManuell" not in text and "4000" not in text and "9.5" not in text and "Praxis Huber" not in text
    # Das Büro plant den Azubi morgen auf das zweite Projekt um: p2 kommt nach, p1 verschwindet
    seit = stand["stand"]
    morgen = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    abgleich.system_schreiben(b, [("termine", "t1", {"id": "t1", "datum": morgen, "person": "Emil Azubi", "projektId": "p2", "titel": "Montage"})], "Test")
    b.refresh_from_db()
    sicht = rechte.sicht_fuer(m)
    neu = {(e["l"], e["s"]): e["d"] for e in abgleich.stand_holen(sicht, b, seit)["datensaetze"]}
    assert neu[("projekte", "p2")]["titel"] == "Praxis Huber" and neu[("projekte", "p1")] is None
    assert neu[("kunden", "k2")] == {"id": "k2", "name": "Dr. Huber", "ort": "München"} and neu[("kunden", "k1")] is None
    # Schreiben über den Abgleich: Material buchen wird abgelehnt, Antrag angenommen
    erg = abgleich.aenderungen_einspielen(sicht, b.pk, m.benutzer, [
        {"l": "materialien", "s": "m1", "d": {"id": "m1", "name": "Spanplatte", "bestand": 1}, "b": 0, "z": 0},
        {"l": "abwesenheiten", "s": "a2", "d": _a(id="a2", benutzerId="b9", person="Emil Azubi"), "b": 0, "z": 0},
        {"l": "abwesenheiten", "s": "a3", "d": _genehmigt(id="a3", benutzerId="b9"), "b": 0, "z": 0},
    ])["ergebnisse"]
    assert [e["status"] for e in erg] == ["abgelehnt", "ok", "abgelehnt"]
