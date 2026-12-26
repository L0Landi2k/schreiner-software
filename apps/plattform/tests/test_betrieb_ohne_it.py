"""Betrieb ohne IT: Notfall-Befehl am Server und Zustand des Servers für den Verwalter (docker/plattform)."""
import io
import json

import pytest
from django.core.management import call_command

from apps.plattform.models import Anmeldeversuch, Mitglied, Protokoll

from .test_server import PW, _login, _zugang, betrieb  # noqa: F401


def test_notfall_oeffnet_zugang_mit_startpasswort(betrieb, django_user_model):  # noqa: F811
    c, m = _zugang(betrieb, django_user_model, "chef", "b1", verwalter=True, totp=True)
    gen = m.sitzung_generation
    for _ in range(6):
        Anmeldeversuch.objects.create(benutzername="chef", ip="10.0.0.1", erfolgreich=False)
    m.benutzer.is_active = False
    m.benutzer.save()
    aus = io.StringIO()
    call_command("zugang_notfall", "chef", stdout=aus)
    pw = next(z.split(": ", 1)[1] for z in aus.getvalue().splitlines() if z.startswith("Startpasswort"))
    m.refresh_from_db()
    m.benutzer.refresh_from_db()
    assert m.benutzer.is_active and m.benutzer.check_password(pw)
    assert not m.totp_aktiv and m.totp_geheimnis == "" and m.passwort_aendern and m.startpasswort_bis
    assert m.sitzung_generation == gen + 1  # alte Geräte sind abgemeldet
    assert not Anmeldeversuch.objects.filter(benutzername="chef", erfolgreich=False).exists()
    assert Protokoll.objects.filter(betrieb=betrieb, liste="_zugang", schluessel="chef").exists()
    r = c.post("/api/v1/anmelden", json.dumps({"benutzername": "chef", "passwort": pw}), content_type="application/json")
    assert r.status_code == 200, r.content
    assert c.get("/api/v1/ich").json()["passwortAendern"] is True


def test_notfall_ohne_namen_listet_verwalter(betrieb, django_user_model):  # noqa: F811
    _zugang(betrieb, django_user_model, "chef", "b1", verwalter=True)
    _zugang(betrieb, django_user_model, "tom", "b3")
    aus = io.StringIO()
    call_command("zugang_notfall", stdout=aus)
    assert "chef" in aus.getvalue() and "tom" not in aus.getvalue()


def test_server_zustand_nur_fuer_verwalter(betrieb, django_user_model, tmp_path, monkeypatch):  # noqa: F811
    (tmp_path / "probleme").write_text("Letzte Sicherung vor 40 Stunden\n", encoding="utf-8")
    (tmp_path / "sicherung").write_text("2027-01-06 02:30", encoding="utf-8")
    monkeypatch.setenv("ZUSTAND_ORDNER", str(tmp_path))
    chef, _ = _zugang(betrieb, django_user_model, "chef", "b1", verwalter=True)
    tom, _ = _zugang(betrieb, django_user_model, "tom", "b3")
    _login(chef, "chef")
    _login(tom, "tom")
    z = chef.get("/api/v1/ich").json()["serverZustand"]
    assert z["probleme"] == "Letzte Sicherung vor 40 Stunden" and z["sicherung"] == "2027-01-06 02:30"
    assert "serverZustand" not in tom.get("/api/v1/ich").json()


def test_server_zustand_ohne_ordner(betrieb, django_user_model, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setenv("ZUSTAND_ORDNER", str(tmp_path / "gibt-es-nicht"))
    chef, _ = _zugang(betrieb, django_user_model, "chef", "b1", verwalter=True)
    _login(chef, "chef")
    assert chef.get("/api/v1/ich").json()["serverZustand"] is None


@pytest.mark.django_db
def test_erster_verwalter_aus_env_muss_passwort_aendern(monkeypatch, django_user_model):
    """installieren.sh legt den Verwalter mit ADMIN_PASSWORT aus .env an (Cloud-config, Protokoll): beim ersten Anmelden ändern."""
    from apps.plattform.models import Betrieb
    if Betrieb.objects.exists():
        pytest.skip("Betrieb existiert schon")
    django_user_model.objects.create_user(username="chef", password="vorlaeufig-123456")
    monkeypatch.setenv("BETRIEB_NAME", "Testbetrieb")
    monkeypatch.setenv("ADMIN_BENUTZER", "chef")
    monkeypatch.setenv("ADMIN_PASSWORT", "vorlaeufig-123456")
    call_command("betrieb_anlegen", "--aus-umgebung", stdout=io.StringIO())
    assert Mitglied.objects.get(benutzer__username="chef").passwort_aendern
