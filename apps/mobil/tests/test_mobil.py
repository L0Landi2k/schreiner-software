import json
import uuid
from decimal import Decimal

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse

from apps.mobil.models import SyncEintrag
from apps.projekte.models import Aufmass, Dokument, Notiz
from apps.zeiterfassung.models import Materialbeleg, Wartungsvertrag, Zeiteintrag
from apps.zeiterfassung.tests.hilfen import HEUTE, benutzer, kunde, projekt

D = Decimal
pytestmark = pytest.mark.django_db

PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
    b"\x00\x00\x00\rIDATx\x9cc\xf8\xff\xff?\x00\x05\xfe\x02\xfe\xa7\x35\x81\x84\x00\x00\x00\x00IEND\xaeB`\x82"
)


@pytest.fixture
def monteur(client):
    u = benutzer("monteur", "monteur")
    client.force_login(u)
    return u


# ---------------------------------------------------------------------------
# Seiten
# ---------------------------------------------------------------------------


def test_heute_und_projekt_ohne_preise(client, monteur):
    partner = kunde(firma="Hausverwaltung Sonnenhof", vorname="", nachname="", typ="firma", mobil="0170 1234567")
    vertrag = Wartungsvertrag.objects.create(kunde=partner, bezeichnung="Rahmenvertrag", stundensatz=D("68.00"))
    p = projekt(partner, art="wartung", wartungsvertrag=vertrag, abrechnung_nach_stunden=True, objekt_strasse="Gartenstr. 7", objekt_plz="79098", objekt_ort="Freiburg", beschreibung="Fenster klemmt")
    p.monteure.add(monteur)
    Materialbeleg.objects.create(projekt=p, beschreibung="Griff", betrag_netto=D("19.99"))
    r = client.get(reverse("mobil:start"))
    assert r.status_code == 200 and p.titel in r.content.decode()
    r = client.get(reverse("mobil:projekt", args=[p.pk]))
    inhalt = r.content.decode()
    assert r.status_code == 200
    assert "https://maps.google.com/?q=Gartenstr.+7" in inhalt
    assert 'href="tel:01701234567"' in inhalt
    assert "Fenster klemmt" in inhalt
    for preis in ("68,00", "19,99", "€"):
        assert preis not in inhalt
    for seite in ("mobil:skizze", "mobil:aufmass"):
        assert client.get(reverse(seite, args=[p.pk])).status_code == 200
    # zuletzt besucht
    assert p.titel in client.get(reverse("mobil:start")).content.decode()


def test_suche(client, monteur):
    p = projekt(titel="Garderobe Huber")
    r = client.get(reverse("mobil:suche") + "?q=Huber")
    assert p.nummer in r.content.decode()


# ---------------------------------------------------------------------------
# Erfassen + Idempotenz
# ---------------------------------------------------------------------------


def test_notiz_idempotent(client, monteur):
    p = projekt()
    uid = str(uuid.uuid4())
    daten = {"projekt": p.pk, "text": "Wand nicht im Lot", "wichtig": "1", "client_uuid": uid}
    r1 = client.post(reverse("mobil:api_notiz"), daten)
    assert r1.status_code == 201 and r1.json()["ok"]
    r2 = client.post(reverse("mobil:api_notiz"), daten)
    assert r2.status_code == 200 and r2.json()["doppelt"] is True
    assert r2.json()["id"] == r1.json()["id"]
    n = Notiz.objects.get(projekt=p)
    assert n.quelle == "mobil" and n.wichtig and n.autor == monteur
    assert SyncEintrag.objects.filter(client_uuid=uid, objekt_typ="Notiz", objekt_id=n.pk).exists()


def test_fremde_uuid_wird_abgelehnt(client, monteur):
    p = projekt()
    uid = str(uuid.uuid4())
    client.post(reverse("mobil:api_notiz"), {"projekt": p.pk, "text": "a", "client_uuid": uid})
    andere = benutzer("lena", "monteur")
    client.force_login(andere)
    r = client.post(reverse("mobil:api_notiz"), {"projekt": p.pk, "text": "b", "client_uuid": uid})
    assert r.status_code == 409 and Notiz.objects.count() == 1


def test_fehler_wird_nicht_als_erledigt_gemerkt(client, monteur):
    p = projekt()
    uid = str(uuid.uuid4())
    r = client.post(reverse("mobil:api_notiz"), {"projekt": p.pk, "text": "  ", "client_uuid": uid})
    assert r.status_code == 400 and not SyncEintrag.objects.filter(client_uuid=uid).exists()
    r = client.post(reverse("mobil:api_notiz"), {"projekt": p.pk, "text": "jetzt richtig", "client_uuid": uid})
    assert r.status_code == 201


def test_foto_und_skizze(client, monteur):
    p = projekt()
    uid = str(uuid.uuid4())
    for _ in range(2):
        client.post(reverse("mobil:api_foto"), {"projekt": p.pk, "client_uuid": uid, "datei": SimpleUploadedFile("f.jpg", b"\xff\xd8\xff" + b"0" * 50, content_type="image/jpeg")})
    assert Dokument.objects.filter(projekt=p, kategorie="foto", quelle="mobil").count() == 1
    r = client.post(reverse("mobil:api_skizze"), {"projekt": p.pk, "titel": "Nische", "client_uuid": str(uuid.uuid4()), "datei": SimpleUploadedFile("skizze.png", PNG, content_type="image/png")})
    assert r.status_code == 201
    d = Dokument.objects.get(projekt=p, kategorie="skizze")
    assert d.quelle == "mobil" and d.titel == "Nische"


@pytest.mark.parametrize("name, inhalt, mime", [
    ("foto.jpg", b"\xff\xd8\xff\xe0" + b"0" * 50, "image/jpeg"),
    ("FOTO.JPEG", b"\xff\xd8\xff\xe1" + b"0" * 50, "image/jpeg"),
    ("skizze.png", PNG, "image/png"),
    ("bild.webp", b"RIFF\x10\x00\x00\x00WEBPVP8 " + b"0" * 40, "image/webp"),
    ("IMG_0001.HEIC", b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + b"0" * 40, "image/heif"),
    ("plan.pdf", b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n" + b"0" * 40, "application/pdf"),
])
def test_upload_erlaubte_typen(client, monteur, name, inhalt, mime):
    p = projekt()
    r = client.post(reverse("mobil:api_foto"), {"projekt": p.pk, "client_uuid": str(uuid.uuid4()), "datei": SimpleUploadedFile(name, inhalt, content_type="application/octet-stream")})
    assert r.status_code == 201, r.content
    assert Dokument.objects.get(projekt=p).mime_typ == mime  # geprüfter Typ statt Browser-Angabe


@pytest.mark.parametrize("url, name, inhalt", [
    ("mobil:api_foto", "seite.html", b"<html><script>alert(1)</script></html>"),
    ("mobil:api_foto", "bild.svg", b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),
    ("mobil:api_foto", "tarnung.jpg", b"<html><script>alert(1)</script></html>"),  # Endung passt, Inhalt nicht
    ("mobil:api_foto", "tarnung.pdf", b"\xff\xd8\xff" + b"0" * 50),  # JPEG mit PDF-Endung
    ("mobil:api_skizze", "skizze", PNG),  # ohne Endung
    ("mobil:api_bon", "bon.exe", b"MZ\x90\x00" + b"0" * 50),
])
def test_upload_unerlaubte_typen_verstaendlich_abgelehnt(client, monteur, url, name, inhalt):
    p = projekt()
    r = client.post(reverse(url), {"projekt": p.pk, "beschreibung": "x", "client_uuid": str(uuid.uuid4()), "datei": SimpleUploadedFile(name, inhalt, content_type="image/jpeg")})
    assert r.status_code == 415
    daten = r.json()
    assert daten["ok"] is False and "Dateityp wird nicht angenommen" in daten["fehler"]
    assert not Dokument.objects.filter(projekt=p).exists() and not Materialbeleg.objects.filter(projekt=p).exists()


def test_aufmass(client, monteur):
    p = projekt()
    masse = [{"bezeichnung": "Nische links", "breite": "1.250", "hoehe": "2400", "tiefe": "600,5", "anzahl": "2"}, {"bezeichnung": "", "breite": ""}]
    r = client.post(reverse("mobil:api_aufmass"), {"projekt": p.pk, "raum": "Flur", "masse": json.dumps(masse), "client_uuid": str(uuid.uuid4())})
    assert r.status_code == 201
    a = Aufmass.objects.get(projekt=p)
    assert a.raum == "Flur" and len(a.masse) == 1
    assert a.masse[0]["breite"] == 1250  # „1.250“ mit Tausenderpunkt
    assert a.masse[0]["tiefe"] == 600.5 and a.masse[0]["anzahl"] == 2


def test_bon_vom_handy(client, monteur):
    p = projekt()
    r = client.post(reverse("mobil:api_bon"), {"projekt": p.pk, "beschreibung": "Silikon", "client_uuid": str(uuid.uuid4()), "datei": SimpleUploadedFile("bon.jpg", b"\xff\xd8\xff" + b"0" * 50, content_type="image/jpeg")})
    assert r.status_code == 201
    b = Materialbeleg.objects.get(projekt=p)
    assert b.foto.kategorie == "materialbeleg" and b.foto.quelle == "mobil" and b.mitarbeiter == monteur
    assert "€" not in r.content.decode()


def test_zeit_und_stoppuhr_idempotent(client, monteur):
    p = projekt()
    uid = str(uuid.uuid4())
    daten = {"projekt": p.pk, "datum": HEUTE.isoformat(), "beginn": "22:00", "ende": "01:30", "pause_minuten": "30", "bereich": "montage", "client_uuid": uid}
    assert client.post(reverse("mobil:api_zeit"), daten).status_code == 201
    assert client.post(reverse("mobil:api_zeit"), daten).status_code == 200
    e = Zeiteintrag.objects.get(mitarbeiter=monteur)
    assert e.stunden == D("3.00") and e.erfasst_mobil
    # Überschneidung wird abgelehnt
    r = client.post(reverse("mobil:api_zeit"), {**daten, "beginn": "23:00", "ende": "23:30", "client_uuid": str(uuid.uuid4())})
    assert r.status_code == 400
    start_uid = str(uuid.uuid4())
    for _ in range(2):
        r = client.post(reverse("mobil:api_stoppuhr"), {"aktion": "start", "projekt": p.pk, "bereich": "montage", "client_uuid": start_uid})
    assert Zeiteintrag.objects.filter(mitarbeiter=monteur, laeuft=True).count() == 1
    assert client.get(reverse("mobil:api_status")).json()["uhr"]["laeuft"] is True
    r = client.post(reverse("mobil:api_stoppuhr"), {"aktion": "stopp", "client_uuid": str(uuid.uuid4())})
    assert r.status_code == 201 and not Zeiteintrag.objects.filter(mitarbeiter=monteur, laeuft=True).exists()


def test_rechte_api(client):
    buero = benutzer("buero", "werkstatt")
    client.force_login(buero)
    from apps.core.models import RolleRecht
    from apps.core.rechte import matrix_zuruecksetzen

    RolleRecht.objects.create(rolle="werkstatt", recht="dateien.hochladen", erlaubt=False)
    matrix_zuruecksetzen()
    p = projekt()
    r = client.post(reverse("mobil:api_notiz"), {"projekt": p.pk, "text": "x", "client_uuid": str(uuid.uuid4())})
    assert r.status_code == 403 and not Notiz.objects.exists()
    matrix_zuruecksetzen()


def test_anonym_wird_umgeleitet(client):
    r = client.post(reverse("mobil:api_notiz"), {"text": "x"})
    assert r.status_code == 302


# ---------------------------------------------------------------------------
# PWA
# ---------------------------------------------------------------------------


@override_settings(ROOT_URLCONF="apps.mobil.tests.urls_dev")
def test_web_app_wird_an_der_wurzel_ausgeliefert(client):
    # Seit dem Server-Betrieb liefert die Wurzel die Web-App (app/) mit ihrem eigenen Manifest und Service Worker
    r = client.get("/manifest.webmanifest")
    assert r.status_code == 200 and b"Schreiner" in b"".join(r.streaming_content)
    r = client.get("/sw.js")
    assert r.status_code == 200 and b"/api/" in b"".join(r.streaming_content)


@pytest.mark.skip(reason="Frühere Mobil-Ansicht: Manifest und Service Worker an der Wurzel gehören jetzt der Web-App")
def test_pwa_dateien(client, monteur):
    r = client.get("/manifest.webmanifest")
    m = json.loads(r.content)
    assert r["Content-Type"].startswith("application/manifest+json") and m["scope"] == "/" and m["display"] == "standalone"
    r = client.get("/sw.js")
    assert r["Content-Type"].startswith("application/javascript") and r["Service-Worker-Allowed"] == "/"
    text = r.content.decode()
    assert "importScripts(" in text and "baustelle-sync" in text and "/offline/" in text
    assert 'const MEDIEN_PRAEFIX = "/dateien/"' in text and '"/media/"' not in text
    with override_settings(MEDIA_URL="https://cdn.example.org/uploads/"):
        assert 'const MEDIEN_PRAEFIX = "/uploads/"' in client.get("/sw.js").content.decode()
    client.logout()
    assert client.get("/offline/").status_code == 200
    assert client.get("/sw.js").status_code == 200
