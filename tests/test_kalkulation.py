from decimal import Decimal as D

import pytest

from apps.kalkulation import engine
from apps.kalkulation.models import Kalkulation, KalkPosition, KalkulationsEinstellungen, Material, Moebeltyp, Oberflaeche

pytestmark = pytest.mark.django_db


def _kalk(projekt, **pos):
    k = Kalkulation.objects.create(projekt=projekt, titel="Test")
    standard = dict(bezeichnung="Schrank", moebeltyp=Moebeltyp.objects.get(name="Einbauschrank"), breite_mm=1200, hoehe_mm=2000, tiefe_mm=600,
                    material=Material.objects.get(bezeichnung="Spanplatte Weiß Premium 19 mm"))
    standard.update(pos)
    KalkPosition.objects.create(kalkulation=k, **standard)
    engine.speichern(k)
    k.refresh_from_db()
    return k


def test_schnellkalkulation_ergibt_plausiblen_preis(stammdaten, projekt):
    k = _kalk(projekt)
    z = k.ergebnis["positionen"][0]
    assert k.netto > D("500")
    assert k.brutto == (k.netto * D("1.19")).quantize(D("0.01"))
    # Verkaufspreis ist auf 5 € gerundet
    assert D(z["ep"]) % 5 == 0
    # Selbstkosten + Gewinn ≈ Preis vor Rundung
    assert abs(D(z["selbstkosten"]) + D(z["gewinn"]) - D(z["preis_roh"])) < D("0.05")
    # Zwei Türen bei 1200 mm Breite (max. 600 mm), Höhe 2000 mm → 4 Bänder je Tür
    baender = next(m for m in z["material_zeilen"] if "Topfband" in m["bezeichnung"])
    assert D(baender["menge"]) == D("8")


def test_verschnitt_wird_je_materialart_aufgeschlagen(stammdaten, projekt):
    k = _kalk(projekt)
    platte = next(m for m in k.ergebnis["positionen"][0]["material_zeilen"] if m["bezeichnung"].startswith("Spanplatte"))
    assert D(platte["menge"]) == (D(platte["netto"]) * D("1.30")).quantize(D("0.001"))


def test_gewinn_ohne_lohn(stammdaten, projekt):
    mit = _kalk(projekt)
    einst = KalkulationsEinstellungen.aktuell()
    einst.gewinn_auf_lohn = False
    einst.save()
    ohne = _kalk(projekt)
    assert D(ohne.ergebnis["summen"]["gewinn"]) < D(mit.ergebnis["summen"]["gewinn"])


def test_push_to_open_setzt_tip_on_statt_griff(stammdaten, projekt):
    k = _kalk(projekt, stichworte="grifflos, Push-to-open")
    namen = [m["bezeichnung"] for m in k.ergebnis["positionen"][0]["material_zeilen"]]
    assert any("Tip-On" in n for n in namen)
    assert not any("Möbelgriff" in n for n in namen)


def test_festpreis_und_optional(stammdaten, projekt):
    k = Kalkulation.objects.create(projekt=projekt, titel="Test")
    KalkPosition.objects.create(kalkulation=k, bezeichnung="Blende", festpreis=D("180"), menge=D("2"))
    KalkPosition.objects.create(kalkulation=k, bezeichnung="Option", festpreis=D("99"), optional=True)
    engine.speichern(k)
    assert k.netto == D("360.00")
    assert D(k.ergebnis["summen"]["optional_netto"]) == D("99.00")


def test_oberflaeche_lack_erhoeht_preis(stammdaten, projekt):
    ohne = _kalk(projekt, front_material=Material.objects.get(bezeichnung="MDF Lackqualität 19 mm"))
    mit = _kalk(projekt, front_material=Material.objects.get(bezeichnung="MDF Lackqualität 19 mm"), oberflaeche=Oberflaeche.objects.get(name="Lack deckend"))
    assert mit.netto > ohne.netto


def test_exakte_plattenkosten_nicht_billiger(stammdaten, projekt):
    normal = _kalk(projekt)
    exakt = _kalk(projekt)
    exakt.exakte_plattenkosten = True
    exakt.save()
    engine.speichern(exakt)
    assert exakt.netto >= normal.netto


def test_in_detail_uebernehmen_behaelt_preis_nahezu(stammdaten, projekt):
    k = _kalk(projekt)
    vorher = k.netto
    pos = k.positionen.first()
    engine.in_detail_uebernehmen(pos)
    engine.speichern(k)
    assert pos.bauteile.count() >= 3
    assert abs(k.netto - vorher) <= vorher * D("0.02")


def test_materialliste_und_bestellung(admin_client, stammdaten, projekt):
    from apps.kalkulation.models import Bestellung, Materialbedarf

    k = _kalk(projekt)
    r = admin_client.post(f"/kalkulation/{k.pk}/material/")
    assert r.status_code == 302
    bedarf = Materialbedarf.objects.filter(kalkulation=k, ist_kleinmaterial=False)
    platte = bedarf.get(bezeichnung__startswith="Spanplatte")
    assert platte.plattenanzahl >= 1
    offen = list(bedarf.filter(status="offen", lieferant__isnull=False).values_list("pk", flat=True))
    lieferant = Materialbedarf.objects.get(pk=offen[0]).lieferant
    ids = list(bedarf.filter(status="offen", lieferant=lieferant).values_list("pk", flat=True))
    r = admin_client.post("/kalkulation/bestellungen/neu/", {"bedarf": ids})
    best = Bestellung.objects.get()
    assert r.status_code == 302 and best.positionen.count() == len(ids)
    admin_client.post(f"/kalkulation/bestellungen/{best.pk}/", {"aktion": "bestellt"})
    assert set(best.positionen.values_list("status", flat=True)) == {"bestellt"}


def test_vorschau_und_schnell_speichern(admin_client, stammdaten, projekt):
    m = Material.objects.get(bezeichnung="Spanplatte Weiß Premium 19 mm")
    daten = {"bezeichnung": "Regal", "menge": "1", "breite_mm": "900", "hoehe_mm": "1800", "material": m.pk, "mit_kanten": "on",
             "oberflaeche_umfang": "sicht", "anzahl_schubkaesten": "0", "zuschlag_prozent": "0", "projekt": projekt.pk}
    r = admin_client.post("/kalkulation/vorschau/", daten)
    assert r.status_code == 200 and "€" in r.content.decode()
    r = admin_client.post("/kalkulation/schnell/", {**daten, "weiter": "fertig"})
    assert r.status_code == 302
    assert Kalkulation.objects.get(projekt=projekt).netto > 0


def test_monteur_sieht_keine_kalkulation(client, benutzer, stammdaten, projekt):
    client.force_login(benutzer("monteur"))
    k = _kalk(projekt)
    assert client.get(f"/kalkulation/{k.pk}/").status_code == 403
    assert client.get("/kalkulation/stammdaten/materialien/").status_code in (403, 404)
