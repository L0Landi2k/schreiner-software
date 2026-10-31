"""Tests für das Belegmodul: Summen, Nummern, GoBD-Sperre, Kette, Storno, E-Rechnung, DATEV, KI-Fallback, Rechte."""
import csv
import io
import zipfile
from datetime import timedelta
from decimal import Decimal as D

import pytest
from django.urls import reverse
from django.utils import timezone
from lxml import etree

from apps.belege import datev, erechnung, ki_texte, services
from apps.belege.models import Beleg, BelegGesperrt, BelegPosition, Textbaustein
from apps.core.models import Benutzer, Firma
from apps.kunden.models import Kunde
from apps.projekte.models import Dokument, Projekt

T = Beleg.Typ
S = Beleg.Status

CII_NS = {
    "rsm": "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
    "ram": "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
}


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def _medien(settings, tmp_path):
    settings.MEDIA_ROOT = str(tmp_path / "media")
    settings.ANTHROPIC_API_KEY = ""


@pytest.fixture
def firma(db):
    f = Firma.aktuell()
    f.name = "Schreinerei Holzwerk GmbH"
    f.strasse, f.plz, f.ort = "Werkstraße 4", "50667", "Köln"
    f.email = "info@holzwerk.example"
    f.telefon = "0221 123456"
    f.ust_id = "DE123456789"
    f.steuernummer = "214/5678/0123"
    f.iban = "DE02120300000000202051"
    f.bic = "BYLADEM1001"
    f.bank_name = "Musterbank"
    f.handwerkskammer = "Handwerkskammer zu Köln"
    f.datev_beraternummer = "1234567"
    f.datev_mandantennummer = "12345"
    f.save()
    return f


@pytest.fixture
def admin(db):
    return Benutzer.objects.create_user("chef", "chef@example.org", "pw-123456", rolle="admin", first_name="Erika", last_name="Muster")


@pytest.fixture
def monteur(db):
    return Benutzer.objects.create_user("monteur", "m@example.org", "pw-123456", rolle="monteur")


@pytest.fixture
def kunde(db):
    return Kunde.objects.create(
        typ=Kunde.Typ.PRIVAT, anrede="Frau", vorname="Petra", nachname="Lindner", strasse="Lindenallee 12",
        plz="50935", ort="Köln", email="petra@example.org", zahlungsziel_tage=10,
    )


@pytest.fixture
def firmenkunde(db):
    return Kunde.objects.create(
        typ=Kunde.Typ.OEFFENTLICH, firma="Stadt Musterhausen", strasse="Rathausplatz 1", plz="12345", ort="Musterhausen",
        email="rechnung@musterhausen.example", leitweg_id="04011000-12345-34", e_rechnung=True,
    )


@pytest.fixture
def projekt(kunde):
    return Projekt.objects.create(titel="Einbauschrank Flur", kunde=kunde)


POSITIONEN = [
    {"bezeichnung": "Einbauschrank Flur", "langtext": "Korpus Eiche furniert", "menge": D("1"), "einheit": "Stk", "einzelpreis": D("3456.78")},
    {"bezeichnung": "Sockelblende", "langtext": "", "menge": D("2.5"), "einheit": "lfm", "einzelpreis": D("19.99")},
    {"bezeichnung": "LED-Beleuchtung", "langtext": "optional", "menge": D("1"), "einheit": "Stk", "einzelpreis": D("250"), "optional": True},
]


def _angebot(projekt, user=None):
    return services.beleg_anlegen(projekt, T.ANGEBOT, [dict(p) for p in POSITIONEN], user=user, betreff="Angebot Einbauschrank")


# ---------------------------------------------------------------------------
# Anlegen, Summen, Rundung
# ---------------------------------------------------------------------------


def test_beleg_anlegen_setzt_kopfdaten_und_summen(firma, projekt, admin):
    beleg = _angebot(projekt, admin)
    assert beleg.status == S.ENTWURF and beleg.nummer == ""
    assert beleg.kunde == projekt.kunde
    assert beleg.empfaenger == list(projekt.kunde.adresszeilen)
    assert beleg.zahlungsziel_tage == 10
    assert beleg.gueltig_bis is not None and beleg.gueltig_bis > timezone.localdate()
    assert beleg.betreff == "Angebot Einbauschrank"
    assert [p.pos_nr for p in beleg.positionen.all()] == ["1", "2", "3"]
    # 3456,78 + 2,5 × 19,99 (= 49,975 → 49,98); optionale Position nicht in der Summe
    assert beleg.netto == D("3506.76")
    assert beleg.ust == D("666.28")  # 3506,76 × 19 % = 666,2844
    assert beleg.brutto == D("4173.04")
    projekt.refresh_from_db()
    assert projekt.status == Projekt.Status.ANGEBOT


def test_ust_rundung_kaufmaennisch(firma, projekt):
    beleg = services.beleg_anlegen(projekt, T.RECHNUNG, [
        {"bezeichnung": "A", "menge": D("1"), "einheit": "Stk", "einzelpreis": D("0.05")},
        {"bezeichnung": "B", "menge": D("3"), "einheit": "Std", "einzelpreis": D("12.50")},
    ])
    # 0,05 + 37,50 = 37,55 netto → USt 7,1345 → 7,13
    assert (beleg.netto, beleg.ust, beleg.brutto) == (D("37.55"), D("7.13"), D("44.68"))
    p = BelegPosition(beleg=beleg, bezeichnung="x", menge=D("0.333"), einzelpreis=D("10.00"))
    assert p.berechnen() == D("3.33")


def test_titel_und_textzeilen_nummerierung(firma, projekt):
    beleg = services.beleg_anlegen(projekt, T.ANGEBOT, [
        {"art": "titel", "bezeichnung": "Küche"},
        {"bezeichnung": "Unterschrank", "menge": 1, "einzelpreis": D("100")},
        {"art": "text", "bezeichnung": "", "langtext": "Hinweis"},
        {"bezeichnung": "Hochschrank", "menge": 1, "einzelpreis": D("200")},
        {"art": "titel", "bezeichnung": "Bad"},
        {"bezeichnung": "Waschtisch", "menge": 1, "einzelpreis": D("300")},
    ])
    assert [p.pos_nr for p in beleg.positionen.all()] == ["1", "1.1", "", "1.2", "2", "2.1"]
    assert beleg.netto == D("600.00")


def test_platzhalter_in_standardtexten(firma, projekt):
    beleg = _angebot(projekt)
    assert "Frau Lindner" in beleg.einleitung or "Lindner" in beleg.einleitung
    assert "{anrede}" not in beleg.einleitung
    assert Textbaustein.objects.filter(kategorie="erinnerung").exists()
    assert Textbaustein.objects.filter(kategorie="einleitung_rechnung", standard=True).exists()


# ---------------------------------------------------------------------------
# Nummern, Festschreiben, GoBD
# ---------------------------------------------------------------------------


def test_lueckenlose_nummern_und_unveraenderbarkeit(firma, projekt, admin):
    a1 = services.festschreiben(_angebot(projekt), admin)
    a2 = services.festschreiben(_angebot(projekt), admin)
    jahr = timezone.localdate().year
    n1, n2 = a1.nummer, a2.nummer
    assert n1 and n2 and n1 != n2
    assert int(n2.rsplit("-", 1)[-1]) == int(n1.rsplit("-", 1)[-1]) + 1
    assert str(jahr) in n1
    assert a1.status == S.OFFEN and a1.pruefsumme and services.pruefsumme_ok(a1)

    # PDF unveränderbar in der Projektakte
    assert a1.pdf.unveraenderbar and a1.pdf.quelle == Dokument.Quelle.SYSTEM
    assert a1.pdf.kategorie == Dokument.Kategorie.ANGEBOT
    assert a1.pdf.datei.read()[:5] == b"%PDF-"

    a1.betreff = "geändert"
    with pytest.raises(BelegGesperrt):
        a1.save()
    a1.refresh_from_db()
    with pytest.raises(BelegGesperrt):
        a1.positionen.first().save()
    with pytest.raises(BelegGesperrt):
        a1.positionen.first().delete()
    with pytest.raises(BelegGesperrt):
        a1.delete()
    with pytest.raises(BelegGesperrt):
        services.festschreiben(a1, admin)
    # Statusfelder bleiben änderbar
    a1.nachgefasst_am = timezone.localdate()
    a1.save(update_fields=["nachgefasst_am"])


def test_fehlgeschlagenes_festschreiben_verbraucht_keine_nummer(firma, projekt, admin):
    leer = services.beleg_anlegen(projekt, T.RECHNUNG, [])
    with pytest.raises(services.BelegFehler):
        services.festschreiben(leer, admin)
    leer.refresh_from_db()
    assert leer.nummer == ""
    r = services.festschreiben(services.beleg_anlegen(projekt, T.RECHNUNG, [dict(POSITIONEN[0])]), admin)
    assert r.nummer.endswith("0001")


def test_platzhalter_werden_beim_festschreiben_ersetzt(firma, projekt, admin):
    beleg = _angebot(projekt)
    beleg.schlusstext = "Gültig bis {gueltig_bis}. Grüße von {firma}."
    beleg.save()
    beleg = services.festschreiben(beleg, admin)
    assert beleg.gueltig_bis.strftime("%d.%m.%Y") in beleg.schlusstext
    assert "Schreinerei Holzwerk GmbH" in beleg.schlusstext


# ---------------------------------------------------------------------------
# Kette Angebot → AB → Abschlag → Schlussrechnung, Storno
# ---------------------------------------------------------------------------


def test_kette_mit_abschlag_und_schlussrechnung(firma, projekt, admin):
    angebot = services.festschreiben(_angebot(projekt), admin)

    ab = services.folgebeleg_erstellen(angebot, T.AUFTRAGSBESTAETIGUNG, user=admin)
    angebot.refresh_from_db()
    projekt.refresh_from_db()
    if angebot.betreff.startswith("Angebot "):
        assert ab.betreff == "Auftragsbestätigung " + angebot.betreff[len("Angebot "):]
    assert angebot.status == S.ANGENOMMEN and projekt.status == Projekt.Status.AUFTRAG
    assert ab.vorgaenger == angebot and ab.positionen.count() == 3
    assert services.folgebeleg_erstellen(angebot, T.AUFTRAGSBESTAETIGUNG, user=admin) == ab  # kein Doppel
    ab = services.festschreiben(ab, admin)
    assert ab.nummer.startswith("AB")

    abschlag = services.folgebeleg_erstellen(ab, T.ABSCHLAGSRECHNUNG, user=admin, abschlag_prozent=D("30"))
    assert abschlag.netto == D("1052.03")  # 30 % von 3506,76
    abschlag = services.festschreiben(abschlag, admin)
    services.als_bezahlt_markieren(abschlag, admin)

    schluss = services.folgebeleg_erstellen(ab, T.RECHNUNG, user=admin)
    assert schluss.typ == T.SCHLUSSRECHNUNG  # wegen gestellter Abschläge
    assert schluss.bereits_berechnet == D("1052.03")
    assert list(schluss.abgezogene_abschlaege.all()) == [abschlag]
    assert not schluss.positionen.filter(optional=True).exists()  # optionale nicht übernommen
    assert schluss.netto == D("2454.73")
    assert schluss.brutto == schluss.netto + schluss.ust
    schluss = services.festschreiben(schluss, admin)
    assert [b.pk for b in angebot.kette()] == [angebot.pk, ab.pk, abschlag.pk, schluss.pk]
    ab.refresh_from_db()
    assert ab.status == S.ERLEDIGT

    # Keine zweite Rechnung für dieselbe Kommission
    with pytest.raises(services.BelegFehler):
        services.folgebeleg_erstellen(ab, T.RECHNUNG, user=admin)


def test_storno_erzeugt_negative_stornorechnung(firma, projekt, admin):
    rechnung = services.festschreiben(services.beleg_anlegen(projekt, T.RECHNUNG, [dict(p) for p in POSITIONEN[:2]]), admin)
    with pytest.raises(services.BelegFehler):
        services.stornieren(rechnung, admin, "")
    storno = services.stornieren(rechnung, admin, "Adresse falsch")
    rechnung.refresh_from_db()
    assert rechnung.status == S.STORNIERT and rechnung.storno_grund == "Adresse falsch"
    assert storno.typ == T.STORNO and storno.ist_festgeschrieben and storno.vorgaenger == rechnung
    assert storno.brutto == -rechnung.brutto and storno.netto == -rechnung.netto
    assert all(p.gesamt <= 0 for p in storno.positionen.all())
    assert storno.nummer.startswith("RE") and storno.nummer != rechnung.nummer
    # Nach Storno darf die Kommission neu abgerechnet werden
    assert services.rechnung_vorhanden(projekt) is None
    # Umsatz beim Kunden: Rechnung und Storno heben sich auf, nichts wird negativ
    from apps.kunden.services import kunden_kennzahlen, umsatz_je_kunde

    assert kunden_kennzahlen(projekt.kunde)["umsatz_gesamt"] == 0
    assert umsatz_je_kunde().get(projekt.kunde_id, 0) == 0


# ---------------------------------------------------------------------------
# E-Rechnung
# ---------------------------------------------------------------------------


def test_zugferd_xml_valide_und_im_pdf(firma, projekt, admin):
    rechnung = services.festschreiben(services.beleg_anlegen(projekt, T.RECHNUNG, [dict(p) for p in POSITIONEN]), admin)
    assert rechnung.e_rechnung_format == "zugferd"
    xml = erechnung.zugferd_xml(rechnung)
    erechnung.xml_pruefen(xml)
    baum = etree.fromstring(xml)
    assert baum.findtext(".//rsm:ExchangedDocument/ram:ID", namespaces=CII_NS) == rechnung.nummer
    assert baum.findtext(".//ram:GrandTotalAmount", namespaces=CII_NS) == f"{rechnung.brutto:.2f}"
    assert baum.findtext(".//ram:TaxBasisTotalAmount", namespaces=CII_NS) == f"{rechnung.netto:.2f}"

    with rechnung.pdf.datei.open("rb") as f:
        pdf_bytes = f.read()
    name, eingebettet = erechnung.xml_aus_pdf(pdf_bytes)
    assert name == "factur-x.xml"
    assert etree.fromstring(eingebettet).findtext(".//rsm:ExchangedDocument/ram:ID", namespaces=CII_NS) == rechnung.nummer


def test_runde_betraege_und_mengen_festschreibbar(firma, projekt, admin):
    """180,00 € und Menge 10 dürfen im XML nicht als 1.8E+2 / 1E+1 erscheinen (XSD lehnt das ab)."""
    positionen = [
        {"bezeichnung": "Blende", "menge": D("1"), "einheit": "Stk", "einzelpreis": D("180.00")},
        {"bezeichnung": "Fachböden", "menge": D("10"), "einheit": "Stk", "einzelpreis": D("2500.00")},
    ]
    rechnung = services.festschreiben(services.beleg_anlegen(projekt, T.RECHNUNG, positionen), admin)
    xml = erechnung.zugferd_xml(rechnung).decode()
    assert "E+" not in xml and "180.00" in xml


def test_xrechnung_bei_leitweg_id(firma, firmenkunde, admin):
    projekt = Projekt.objects.create(titel="Ratssaal Bestuhlung", kunde=firmenkunde)
    rechnung = services.festschreiben(services.beleg_anlegen(projekt, T.RECHNUNG, [dict(POSITIONEN[0])]), admin)
    assert rechnung.e_rechnung_format == "xrechnung" and rechnung.xml is not None
    with rechnung.xml.datei.open("rb") as f:
        xml = f.read()
    erechnung.xml_pruefen(xml)
    baum = etree.fromstring(xml)
    assert "xrechnung_3.0" in baum.findtext(".//ram:GuidelineSpecifiedDocumentContextParameter/ram:ID", namespaces=CII_NS)
    assert baum.findtext(".//ram:BuyerReference", namespaces=CII_NS) == "04011000-12345-34"
    assert rechnung.xml.unveraenderbar


def test_storno_e_rechnung_typ_381(firma, projekt, admin):
    rechnung = services.festschreiben(services.beleg_anlegen(projekt, T.RECHNUNG, [dict(POSITIONEN[0])]), admin)
    storno = services.stornieren(rechnung, admin, "Test")
    xml = erechnung.zugferd_xml(storno)
    erechnung.xml_pruefen(xml)
    assert etree.fromstring(xml).findtext(".//rsm:ExchangedDocument/ram:TypeCode", namespaces=CII_NS) == "381"


# ---------------------------------------------------------------------------
# DATEV
# ---------------------------------------------------------------------------


def test_datev_buchungsstapel(firma, projekt, admin):
    r = services.festschreiben(services.beleg_anlegen(projekt, T.RECHNUNG, [dict(p) for p in POSITIONEN[:2]]), admin)
    heute = timezone.localdate()
    export = datev.export_erstellen(heute - timedelta(days=1), heute, admin)
    assert export.anzahl == 1
    r.refresh_from_db()
    assert r.datev_exportiert is not None

    with export.csv.open("rb") as f:
        text = f.read().decode("cp1252")
    zeilen = list(csv.reader(io.StringIO(text), delimiter=";"))
    kopf = zeilen[0]
    assert kopf[0] == "EXTF" and kopf[1] == "700" and kopf[2] == "21" and kopf[3] == "Buchungsstapel"
    assert "1234567" in kopf and "12345" in kopf
    assert kopf[18] == "1"  # Buchungstyp Finanzbuchführung
    assert kopf[20] == "1"  # Festschreibung: Belege sind festgeschrieben
    spalten = zeilen[1]
    assert "Umsatz (ohne Soll/Haben-Kz)" in spalten and "Belegfeld 1" in spalten
    daten = dict(zip(spalten, zeilen[2]))
    assert daten["Umsatz (ohne Soll/Haben-Kz)"] == f"{r.brutto:.2f}".replace(".", ",")
    assert daten["Soll/Haben-Kennzeichen"] == "S"
    assert daten["Gegenkonto (ohne BU-Schlüssel)"] == "8400"
    assert daten["BU-Schlüssel"] == ""
    assert daten["Belegfeld 1"] == r.nummer.replace("_", "")
    assert int(daten["Konto"]) > firma.datev_debitor_start

    with export.zip.open("rb") as f:
        namen = zipfile.ZipFile(io.BytesIO(f.read())).namelist()
    assert any(n.endswith(".csv") for n in namen) and f"Belege/{r.nummer}.pdf" in namen

    # Ein zweiter Export ohne neue Belege ist leer
    with pytest.raises(ValueError):
        datev.export_erstellen(heute - timedelta(days=1), heute, admin)


# ---------------------------------------------------------------------------
# KI-Fallback
# ---------------------------------------------------------------------------


def test_ki_fallback_ohne_schluessel(firma, projekt):
    text, mit_ki = ki_texte.positionstext_mit_quelle(
        "Garderobe", "grifflos, weiß matt, Push-to-open", masse_text="B 1200 × H 2400 × T 400 mm",
        material="MDF lackiert", oberflaeche="Lack weiß matt", details={"montage": True},
    )
    assert mit_ki is False
    assert "1200" in text and "Grifflos" in text
    assert "montage" in text.lower() or "montiert" in text.lower()
    assert "€" not in text and "Garantie" not in text
    assert ki_texte.positionstext("Garderobe", "grifflos")
    beleg = _angebot(projekt)
    assert ki_texte.einleitung(beleg)
    assert ki_texte.schlusstext(beleg)


# ---------------------------------------------------------------------------
# Oberfläche und Rechte
# ---------------------------------------------------------------------------


def test_monteur_sieht_keine_belege(client, firma, projekt, monteur):
    beleg = _angebot(projekt)
    client.force_login(monteur)
    assert client.get(reverse("belege:liste")).status_code == 403
    assert client.get(reverse("belege:detail", args=[beleg.pk])).status_code == 403
    assert client.get(reverse("belege:vorschau", args=[beleg.pk])).status_code == 403
    assert client.post(reverse("belege:festschreiben", args=[beleg.pk])).status_code == 403
    assert client.get(reverse("belege:datev")).status_code == 403
    from apps.projekte import akte

    assert not [e for e in akte.eintraege(projekt, monteur) if e.get("typ") == "beleg"] if hasattr(akte, "eintraege") else True


def test_oberflaeche_ablauf(client, firma, projekt, admin):
    client.force_login(admin)
    # Projekt-Tab: GET legt einen leeren Entwurf an und leitet in den Editor
    antwort = client.get(reverse("belege:neu") + f"?projekt={projekt.pk}&typ=angebot")
    beleg = Beleg.objects.get(projekt=projekt, typ=T.ANGEBOT)
    assert antwort.status_code == 302 and antwort.url == beleg.get_absolute_url()
    client.get(reverse("belege:neu") + f"?projekt={projekt.pk}&typ=angebot")  # Neu laden: kein zweiter Entwurf
    assert Beleg.objects.filter(projekt=projekt, typ=T.ANGEBOT).count() == 1

    assert client.get(beleg.get_absolute_url()).status_code == 200
    client.post(reverse("belege:position_neu", args=[beleg.pk]), {"art": "leistung"}, HTTP_HX_REQUEST="true")
    pos = beleg.positionen.get()
    antwort = client.post(reverse("belege:position", args=[pos.pk]), {"bezeichnung": "Sideboard", "menge": "2", "einzelpreis": "1.234,50"}, HTTP_HX_REQUEST="true")
    assert antwort.status_code == 200 and "summen-box" in antwort.content.decode()
    beleg.refresh_from_db()
    assert beleg.netto == D("2469.00")
    client.post(reverse("belege:kopf", args=[beleg.pk]), {"betreff": "Sideboard Wohnzimmer"}, HTTP_HX_REQUEST="true")
    assert client.get(reverse("belege:vorschau", args=[beleg.pk]))["Content-Type"] == "application/pdf"

    antwort = client.post(reverse("belege:festschreiben", args=[beleg.pk]))
    beleg.refresh_from_db()
    assert antwort.status_code == 302 and beleg.ist_festgeschrieben and beleg.betreff == "Sideboard Wohnzimmer"
    # Gesperrt: Positionen ändern → 403
    assert client.post(reverse("belege:position", args=[pos.pk]), {"menge": "5"}).status_code == 403

    for url in (reverse("belege:liste"), reverse("belege:liste") + "?typ=rechnungen&status=offen",
                reverse("belege:liste") + "?typ=angebot&status=offen&q=Sideboard", reverse("belege:liste") + "?status=ueberfaellig&zeitraum=jahr",
                reverse("belege:textbausteine"), reverse("belege:textbaustein_neu"), reverse("belege:datev"), reverse("belege:neu"),
                beleg.get_absolute_url(), reverse("belege:datei", args=[beleg.pk, "pdf"])):
        assert client.get(url).status_code == 200, url
    assert beleg.nummer in client.get(reverse("belege:liste") + "?typ=angebot&status=offen").content.decode()
    assert beleg.nummer not in client.get(reverse("belege:liste") + "?typ=rechnungen").content.decode()

    # Rechnung aus dem Projekt-Tab übernimmt die Positionen der AB
    client.post(reverse("belege:folgebeleg", args=[beleg.pk, "auftragsbestaetigung"]))
    ab = Beleg.objects.get(typ=T.AUFTRAGSBESTAETIGUNG)
    client.post(reverse("belege:festschreiben", args=[ab.pk]))
    client.get(reverse("belege:neu") + f"?projekt={projekt.pk}&typ=rechnung")
    rechnung = Beleg.objects.get(typ=T.RECHNUNG)
    assert rechnung.vorgaenger_id == ab.pk and rechnung.netto == D("2469.00")


def test_kennzahl_offene_forderungen_mindert_gutschriften(firma, projekt, admin, client):
    rechnung = services.festschreiben(services.beleg_anlegen(projekt, T.RECHNUNG, [dict(POSITIONEN[0])]), admin)
    gutschrift = services.folgebeleg_erstellen(rechnung, T.GUTSCHRIFT, user=admin)
    pos = gutschrift.positionen.get()
    pos.einzelpreis = D("100.00")  # als positiver Betrag erfasst
    pos.save()
    services.summen_aktualisieren(gutschrift)
    gutschrift = services.festschreiben(gutschrift, admin)
    assert gutschrift.status == S.OFFEN
    client.force_login(admin)
    r = client.get(reverse("belege:liste"))
    k = r.context["k"]
    assert k["rechnungen_summe"] == rechnung.brutto - abs(gutschrift.brutto)
    assert k["rechnungen_anzahl"] == 1 and k["gutschriften_anzahl"] == 1
    seite = r.content.decode()
    assert "Offene Angebote (netto)" in seite and "Offene Forderungen (brutto)" in seite


def test_folgebeleg_betreff_nennt_den_neuen_belegtyp():
    vorgaenger = Beleg(typ=T.ANGEBOT, betreff="Angebot Garderobe Flur")
    assert services._betreff_folgebeleg(vorgaenger, T.RECHNUNG) == "Rechnung Garderobe Flur"
    assert services._betreff_folgebeleg(Beleg(typ=T.AUFTRAGSBESTAETIGUNG, betreff="Auftragsbestätigung Küche"), T.SCHLUSSRECHNUNG) == "Schlussrechnung Küche"
    assert services._betreff_folgebeleg(Beleg(typ=T.ANGEBOT, betreff="Küche Familie Berger"), T.RECHNUNG) == "Küche Familie Berger"
