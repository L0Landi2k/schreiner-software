import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client

from apps.core import suche
from apps.projekte.models import Dokument, Projekt

pytestmark = pytest.mark.django_db


@pytest.fixture
def monteur_client(benutzer):
    c = Client()
    c.force_login(benutzer("monteur"))
    return c


def test_html_upload_abgelehnt_und_nie_inline(admin_client, projekt, settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    r = admin_client.post(f"/projekte/{projekt.pk}/hochladen/", {"dateien": SimpleUploadedFile("notiz.html", b"<script>alert(1)</script>", content_type="text/html")})
    assert r.status_code == 302
    assert not Dokument.objects.filter(projekt=projekt).exists()
    # Eine trotzdem vorhandene HTML-Datei (z. B. aus einem Mail-Anhang) kommt nur als Download
    (tmp_path / "projekte").mkdir()
    (tmp_path / "projekte" / "x.html").write_bytes(b"<script>alert(1)</script>")
    r = admin_client.get("/dateien/projekte/x.html")
    assert r.status_code == 200
    assert r["Content-Type"] == "application/octet-stream"
    assert r["Content-Disposition"].startswith("attachment")
    assert "sandbox" in r["Content-Security-Policy"]


def test_pdf_wird_inline_angezeigt(admin_client, settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    (tmp_path / "projekte").mkdir()
    (tmp_path / "projekte" / "plan.pdf").write_bytes(b"%PDF-1.4\n%%EOF")
    r = admin_client.get("/dateien/projekte/plan.pdf")
    assert r["Content-Type"] == "application/pdf" and r["Content-Disposition"].startswith("inline")


def test_monteur_sieht_fremde_anfrage_nicht(monteur_client, projekt):
    projekt.status = Projekt.Status.ANFRAGE
    projekt.save()
    assert monteur_client.get(f"/projekte/{projekt.pk}/").status_code == 404
    assert monteur_client.post(f"/projekte/{projekt.pk}/notiz/", {"text": "x"}).status_code == 404
    assert monteur_client.get(f"/projekte/{projekt.pk}/aufmass/neu/").status_code == 404
    assert monteur_client.get(f"/m/p/{projekt.pk}/").status_code == 404
    suche.alles_neu_indexieren()
    r = monteur_client.get("/suche/", {"q": projekt.titel.split()[0]})
    assert projekt.titel not in r.content.decode()
    assert f'href="/projekte/{projekt.pk}/"' not in monteur_client.get(projekt.kunde.get_absolute_url()).content.decode()
    # laufender Auftrag ist sichtbar
    projekt.status = Projekt.Status.MONTAGE
    projekt.save()
    assert monteur_client.get(f"/projekte/{projekt.pk}/").status_code == 200


def test_abmelden_leert_offline_kopien(monteur_client):
    assert monteur_client.get("/logout/").status_code == 302 and monteur_client.get("/start/").status_code == 200
    r = monteur_client.post("/logout/")
    assert r.status_code == 302 and r["Location"].endswith("?abgemeldet=1")
    seite = monteur_client.get(r["Location"]).content.decode()
    assert "caches.delete" in seite
    assert monteur_client.get("/start/").status_code == 302
