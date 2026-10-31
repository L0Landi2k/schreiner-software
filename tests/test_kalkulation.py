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


# ---------------------------------------------------------------------------
# Nachbesserungen aus der Prüfung
# ---------------------------------------------------------------------------


def _schnell_daten(projekt, **extra):
    m = Material.objects.get(bezeichnung="Spanplatte Weiß Premium 19 mm")
    daten = {"bezeichnung": "Regal", "menge": "1", "breite_mm": "900", "hoehe_mm": "1800", "material": m.pk, "mit_kanten": "on",
             "oberflaeche_umfang": "sicht", "anzahl_schubkaesten": "0", "zuschlag_prozent": "0", "projekt": projekt.pk}
    daten.update(extra)
    return daten


def _offener_bedarf_mit_lieferant(k):
    from apps.kalkulation.models import Materialbedarf

    bedarf = Materialbedarf.objects.filter(kalkulation=k, ist_kleinmaterial=False, status="offen", lieferant__isnull=False)
    lieferant = bedarf.first().lieferant
    return list(bedarf.filter(lieferant=lieferant).values_list("pk", flat=True))


def test_bestellung_zweiter_klick_legt_nichts_doppelt_an(admin_client, stammdaten, projekt):
    from apps.kalkulation.models import Bestellung

    k = _kalk(projekt)
    admin_client.post(f"/kalkulation/{k.pk}/material/")
    ids = _offener_bedarf_mit_lieferant(k)
    admin_client.post("/kalkulation/bestellungen/neu/", {"bedarf": ids})
    r = admin_client.post("/kalkulation/bestellungen/neu/", {"bedarf": ids})
    assert r.status_code == 302 and Bestellung.objects.count() == 1
    # Übersicht zeigt die vorbereiteten Positionen nicht mehr als offen
    r = admin_client.get("/kalkulation/bestellungen/")
    offen_ids = {b.pk for _, zeilen in r.context["gruppen"] for b in zeilen}
    assert not offen_ids & set(ids)
    # Auflösen macht sie wieder bestellbar
    best = Bestellung.objects.get()
    admin_client.post(f"/kalkulation/bestellungen/{best.pk}/", {"aktion": "storniert"})
    r = admin_client.get("/kalkulation/bestellungen/")
    assert set(ids) <= {b.pk for _, zeilen in r.context["gruppen"] for b in zeilen}


def test_material_uebernehmen_ersetzt_offenen_bedarf_anderer_kalkulation(admin_client, stammdaten, projekt):
    from apps.kalkulation.models import Materialbedarf

    a = _kalk(projekt)
    b = _kalk(projekt)
    admin_client.post(f"/kalkulation/{a.pk}/material/")
    platte_a = Materialbedarf.objects.get(kalkulation=a, bezeichnung__startswith="Spanplatte")
    # Ein Teil aus A ist schon bestellt – der bleibt unangetastet
    ids = _offener_bedarf_mit_lieferant(a)
    admin_client.post("/kalkulation/bestellungen/neu/", {"bedarf": ids})
    bestellt = set(Materialbedarf.objects.filter(bestellung__isnull=False).values_list("pk", flat=True))
    assert bestellt
    r = admin_client.post(f"/kalkulation/{b.pk}/material/", follow=True)
    meldung = " ".join(str(m) for m in r.context["messages"])
    # Bestellter Bedarf bleibt, offener Bedarf aus A ist ersetzt, kein Material doppelt
    assert bestellt <= set(Materialbedarf.objects.values_list("pk", flat=True))
    assert not Materialbedarf.objects.filter(kalkulation=a, status="offen", bestellung__isnull=True, ist_kleinmaterial=False).exists()
    assert Materialbedarf.objects.filter(kalkulation=b, ist_kleinmaterial=False).exists()
    material_ids = list(Materialbedarf.objects.filter(projekt=projekt, material__isnull=False).values_list("material_id", flat=True))
    assert len(material_ids) == len(set(material_ids))
    assert Materialbedarf.objects.filter(projekt=projekt, ist_kleinmaterial=True).count() == 1
    assert "schon bestellt" in meldung
    if platte_a.pk not in bestellt:
        assert f"aus {a.nummer} ersetzt" in meldung
    # Ein zweites Übernehmen derselben Kalkulation ändert nichts an der Anzahl
    anzahl = Materialbedarf.objects.count()
    admin_client.post(f"/kalkulation/{b.pk}/material/")
    assert Materialbedarf.objects.count() == anzahl


def test_vorschau_zeigt_gespeicherten_preis_auch_bei_weiteren_positionen(admin_client, stammdaten, projekt):
    k = _kalk(projekt)
    daten = _schnell_daten(projekt, kalkulation=k.pk)
    r = admin_client.post("/kalkulation/vorschau/", daten)
    vorschau_ep = r.context["zeile"]["ep"]
    vorschau_netto = r.context["e"]["summen"]["netto"]
    r = admin_client.post(f"/kalkulation/schnell/?kalkulation={k.pk}", {**daten, "weiter": "fertig"})
    assert r.status_code == 302
    k.refresh_from_db()
    neu = k.positionen.order_by("-pk").first()
    gespeichert = next(z for z in k.ergebnis["positionen"] if z["id"] == neu.pk)
    assert gespeichert["ep"] == vorschau_ep
    assert str(k.netto) == vorschau_netto
    # Bearbeiten einer vorhandenen Position: Vorschau = gespeicherter Preis
    daten = _schnell_daten(projekt, kalkulation=k.pk, pos=neu.pk, breite_mm="1000")
    r = admin_client.post("/kalkulation/vorschau/", daten)
    vorschau_ep = r.context["zeile"]["ep"]
    admin_client.post(f"/kalkulation/schnell/{neu.pk}/", {**daten, "weiter": "fertig"})
    k.refresh_from_db()
    assert next(z for z in k.ergebnis["positionen"] if z["id"] == neu.pk)["ep"] == vorschau_ep
    assert k.positionen.count() == 2


def test_neu_per_get_verbraucht_keine_nummer(admin_client, stammdaten, projekt):
    from apps.kalkulation.models import Kalkulation

    r = admin_client.get(f"/kalkulation/neu/?projekt={projekt.pk}&art=detail")
    assert r.status_code == 200 and Kalkulation.objects.count() == 0
    r = admin_client.get(f"/kalkulation/neu/?projekt={projekt.pk}")
    assert r.status_code == 302 and "/kalkulation/schnell/" in r["Location"] and Kalkulation.objects.count() == 0
    r = admin_client.post("/kalkulation/neu/", {"projekt": projekt.pk, "art": "detail"})
    assert r.status_code == 302 and Kalkulation.objects.count() == 1
    k = Kalkulation.objects.get()
    assert admin_client.get(f"/kalkulation/{k.pk}/position/neu/").status_code == 405
    assert k.positionen.count() == 1
    assert admin_client.post(f"/kalkulation/{k.pk}/position/neu/").status_code == 302
    assert k.positionen.count() == 2


def test_unsaubere_parameter_ergeben_keinen_500er(admin_client, stammdaten, projekt):
    from apps.kalkulation.models import Bestellung, Lieferant

    assert admin_client.get("/kalkulation/schnell/?kalkulation=abc").status_code == 404
    assert admin_client.get("/kalkulation/schnell/?projekt=abc").status_code == 404
    assert admin_client.get("/kalkulation/neu/?projekt=abc").status_code == 404
    assert admin_client.get("/kalkulation/stammdaten/materialien/?art=abc").status_code == 200
    assert admin_client.post("/kalkulation/vorschau/", _schnell_daten(projekt, kalkulation="abc", pos="x")).status_code == 200
    assert admin_client.post("/kalkulation/bestellungen/neu/", {"bedarf": ["abc"], "lieferant": "x"}).status_code == 302
    best = Bestellung.objects.create(lieferant=Lieferant.objects.first())
    r = admin_client.post(f"/kalkulation/bestellungen/{best.pk}/", {"aktion": "speichern", "liefertermin": "nächste Woche", "notiz": "Bitte anrufen"}, follow=True)
    assert r.status_code == 200 and "Liefertermin" in " ".join(str(m) for m in r.context["messages"])
    best.refresh_from_db()
    assert best.liefertermin is None and best.notiz == "Bitte anrufen"
    admin_client.post(f"/kalkulation/bestellungen/{best.pk}/", {"aktion": "speichern", "liefertermin": "15.11.2026"})
    best.refresh_from_db()
    assert str(best.liefertermin) == "2026-11-15"


def test_bauteile_fehlermeldung_ohne_feldnamen(admin_client, stammdaten, projekt):
    k = Kalkulation.objects.create(projekt=projekt, titel="Test")
    pos = KalkPosition.objects.create(kalkulation=k, bezeichnung="Detail", ist_detail=True)
    r = admin_client.get(f"/kalkulation/position/{pos.pk}/bauteile/")
    assert "__typ__" in r.content.decode()  # Vorlage für „+ Fremdleistung“ & Co. trägt den Typ
    daten = {"kopf-bezeichnung": "Detail", "kopf-menge": "1", "kopf-zuschlag_prozent": "0", "teile-TOTAL_FORMS": "1", "teile-INITIAL_FORMS": "0",
             "teile-0-typ": "", "teile-0-bezeichnung": "Montage Fremdfirma", "teile-0-einzelpreis": "250"}
    inhalt = admin_client.post(f"/kalkulation/position/{pos.pk}/bauteile/", daten).content.decode()
    assert "typ: Dieses Feld" not in inhalt and "Typ: Bitte wählen" in inhalt
    daten["teile-0-typ"] = "fremd"
    assert admin_client.post(f"/kalkulation/position/{pos.pk}/bauteile/", daten).status_code == 302
    assert pos.bauteile.get().typ == "fremd"


def test_bestellung_ek_gleich_in_uebersicht_und_detail(admin_client, stammdaten, projekt):
    from apps.kalkulation.models import Bestellung, Materialbedarf

    k = _kalk(projekt)
    admin_client.post(f"/kalkulation/{k.pk}/material/")
    platte = Materialbedarf.objects.get(kalkulation=k, bezeichnung__startswith="Spanplatte")
    erwartet = platte.ek_preis * platte.plattenanzahl * platte.material.platte_m2
    assert platte.ek_bestellmenge == erwartet
    from apps.core.templatetags.ui import euro

    text = str(euro(erwartet))
    assert text in admin_client.get("/kalkulation/bestellungen/").content.decode()
    admin_client.post("/kalkulation/bestellungen/neu/", {"bedarf": [platte.pk]})
    best = Bestellung.objects.get()
    assert text in admin_client.get(f"/kalkulation/bestellungen/{best.pk}/").content.decode()


def test_meldung_deutsch_formatiert(admin_client, stammdaten, projekt):
    r = admin_client.post("/kalkulation/schnell/", {**_schnell_daten(projekt), "weiter": "fertig"}, follow=True)
    meldung = " ".join(str(m) for m in r.context["messages"])
    k = Kalkulation.objects.get(projekt=projekt)
    from apps.core.templatetags.ui import zahl_de

    assert f"{zahl_de(k.netto)} € netto" in meldung and str(k.netto) not in meldung


def test_kleinunternehmer_ohne_ust(stammdaten, projekt):
    from apps.core.models import Firma

    firma = Firma.aktuell()
    firma.kleinunternehmer = True
    firma.save()
    k = _kalk(projekt)
    assert k.brutto == k.netto
    assert k.ergebnis["summen"]["kleinunternehmer"] is True and k.ergebnis["summen"]["ust"] == "0.00"


def test_angebot_erstellen_aktualisiert_vorhandenen_entwurf(admin_client, stammdaten, projekt):
    from apps.belege.models import Beleg

    k = _kalk(projekt)
    admin_client.post(f"/kalkulation/{k.pk}/angebot/")
    entwurf = Beleg.objects.get(kalkulation=k)
    KalkPosition.objects.create(kalkulation=k, bezeichnung="Blende", festpreis=D("180"))
    r = admin_client.post(f"/kalkulation/{k.pk}/angebot/", follow=True)
    assert Beleg.objects.filter(kalkulation=k).count() == 1
    assert "Vorhandener Entwurf aktualisiert" in " ".join(str(m) for m in r.context["messages"])
    entwurf.refresh_from_db()
    k.refresh_from_db()
    assert entwurf.netto == k.netto
    assert entwurf.positionen.filter(bezeichnung="Blende").count() == 1


def test_angebot_erstellen_nach_festschreiben_legt_neue_version_an(admin_client, stammdaten, projekt):
    from django.utils import timezone

    from apps.belege.models import Beleg

    k = _kalk(projekt)
    admin_client.post(f"/kalkulation/{k.pk}/angebot/")
    erstes = Beleg.objects.get(kalkulation=k)
    Beleg.objects.filter(pk=erstes.pk).update(festgeschrieben=timezone.now(), status="offen", nummer="AN-TEST-1")
    admin_client.post(f"/kalkulation/{k.pk}/angebot/")
    neu = Beleg.objects.filter(kalkulation=k).exclude(pk=erstes.pk).get()
    assert neu.vorgaenger_id == erstes.pk and neu.festgeschrieben is None
    # Ein weiterer Klick aktualisiert diesen Entwurf statt noch einen anzulegen
    admin_client.post(f"/kalkulation/{k.pk}/angebot/")
    assert Beleg.objects.filter(kalkulation=k).count() == 2
