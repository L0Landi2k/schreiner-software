"""Graph-Client mit gemocktem requests/msal und kompletter Abruf mit Attrappe."""
from unittest import mock

import pytest
import requests

from apps.posteingang import graph, services
from apps.posteingang.models import EingangsMail, Kategorie, Lieferschein
from apps.posteingang.tests.hilfen import GraphAttrappe, graph_nachricht, pdf_aus_text


def _antwort(status=200, daten=None, kopf=None, inhalt=None):
    a = mock.Mock()
    a.status_code = status
    a.headers = kopf or {}
    a.content = inhalt if inhalt is not None else (b"{}" if daten is not None else b"")
    a.json.return_value = daten or {}
    return a


@pytest.fixture
def client():
    session = mock.Mock(spec=requests.Session)
    c = graph.GraphClient("tenant", "app", "geheim", session=session)
    app = mock.Mock()
    app.acquire_token_for_client.return_value = {"access_token": "tok-1", "expires_in": 3600}
    c._app = app
    return c


def test_nicht_konfiguriert_wirft_verstaendlichen_fehler(settings):
    settings.M365_TENANT_ID = ""
    assert not graph.konfiguriert()
    with pytest.raises(graph.NichtKonfiguriert):
        graph.GraphClient()


def test_delta_folgt_nextlink_und_liefert_deltalink(client):
    client.session.request.side_effect = [
        _antwort(daten={"value": [{"id": "1"}, {"id": "x", "@removed": {}}], "@odata.nextLink": "https://graph.microsoft.com/v1.0/next"}),
        _antwort(daten={"value": [{"id": "2"}], "@odata.deltaLink": "https://graph.microsoft.com/v1.0/delta?token=abc"}),
    ]
    nachrichten, delta = client.delta("info@firma.de")
    assert [n["id"] for n in nachrichten] == ["1", "2"]
    assert delta.endswith("token=abc")
    erster = client.session.request.call_args_list[0]
    assert erster.args[1].endswith("/users/info@firma.de/mailFolders/inbox/messages/delta")
    assert erster.kwargs["headers"]["Authorization"] == "Bearer tok-1"
    assert erster.kwargs["timeout"] == graph.TIMEOUT


def test_ordner_wird_gefunden_oder_angelegt(client):
    client.session.request.side_effect = [
        _antwort(daten={"value": [{"id": "o1", "displayName": "Lieferscheine"}]}),
        _antwort(status=201, daten={"id": "o2", "displayName": "Werbung"}),
    ]
    assert client.ordner_finden_oder_anlegen("info@firma.de", "lieferscheine") == "o1"
    vorhandene = [{"id": "o1", "displayName": "Lieferscheine"}]
    assert client.ordner_finden_oder_anlegen("info@firma.de", "Werbung", vorhandene=vorhandene) == "o2"
    post = client.session.request.call_args_list[1]
    assert post.args[0] == "POST" and post.kwargs["json"] == {"displayName": "Werbung"}


def test_verschieben(client):
    client.session.request.return_value = _antwort(status=201, daten={"id": "neu-id"})
    assert client.verschieben("info@firma.de", "m1", "o1") == "neu-id"
    aufruf = client.session.request.call_args
    assert aufruf.args[1].endswith("/messages/m1/move") and aufruf.kwargs["json"] == {"destinationId": "o1"}


def test_403_wird_zu_klarer_meldung(client):
    client.session.request.return_value = _antwort(status=403, daten={"error": {"code": "ErrorAccessDenied", "message": "Access is denied"}})
    with pytest.raises(graph.GraphFehler) as info:
        client.postfach_pruefen("info@firma.de")
    assert "Mail.ReadWrite" in str(info.value)
    assert info.value.status == 403


def test_drosselung_wird_wiederholt(client):
    client.session.request.side_effect = [
        _antwort(status=429, daten={}, kopf={"Retry-After": "1"}),
        _antwort(daten={"id": "inbox", "displayName": "Posteingang", "totalItemCount": 5, "unreadItemCount": 2}),
    ]
    with mock.patch("apps.posteingang.graph.time.sleep") as schlafen:
        info = client.postfach_pruefen("info@firma.de")
    schlafen.assert_called_once_with(1)
    assert info["gesamt"] == 5


def test_timeout_und_netzfehler(client):
    client.session.request.side_effect = requests.Timeout()
    with mock.patch("apps.posteingang.graph.time.sleep"), pytest.raises(graph.GraphFehler, match="Zeitüberschreitung"):
        client.postfach_pruefen("info@firma.de")
    client.session.request.side_effect = requests.ConnectionError()
    with pytest.raises(graph.GraphFehler, match="Keine Verbindung"):
        client.postfach_pruefen("info@firma.de")


def test_token_abgelehnt(client):
    client._app.acquire_token_for_client.return_value = {"error": "invalid_client", "error_description": "AADSTS7000215: Invalid client secret\nTrace"}
    with pytest.raises(graph.GraphFehler, match="Invalid client secret"):
        client.token()


def test_401_meldet_neu_an(client):
    client.session.request.side_effect = [_antwort(status=401, daten={}), _antwort(daten={"id": "inbox"})]
    client.postfach_pruefen("info@firma.de")
    assert client._app.acquire_token_for_client.call_count == 2


@pytest.mark.django_db
def test_abruf_sortiert_und_verschiebt_in_outlook(postfach, lieferanten, projekte):
    services.standardregeln_anlegen()
    p = projekte["a"]
    pdf = pdf_aus_text(f"Lieferschein Nr. LS-4711\nDatum: 28.10.2026\nKommission: {p.nummer}")
    attrappe = GraphAttrappe(
        [
            graph_nachricht("a1", "lager@kloepfer-holz.de", "Lieferschein LS-4711", "anbei", anhaenge=True),
            graph_nachricht("a2", "news@shop.de", "Black Friday – 30 % Rabatt", "jetzt sichern", kopf={"List-Unsubscribe": "<x>"}),
            graph_nachricht("a3", "sabine.huber@web.de", "Rückfrage", "Passt die Farbe?"),
        ],
        gesendet=[graph_nachricht("s1", "info@schreinerei-muster.de", "Preisanfrage Türen", "Bitte um Angebot", an="angebote@roggemann.de")],
        anhaenge={"a1": [("LS-4711.pdf", "application/pdf", pdf)]},
    )
    erg = services.abrufen(postfach, attrappe)
    assert erg.neu == 3 and erg.gesendet == 1 and not erg.fehler
    ls_mail = EingangsMail.objects.get(graph_id="a1")
    assert ls_mail.kategorie == Kategorie.LIEFERSCHEIN and ls_mail.lieferant == lieferanten["Klöpfer"]
    assert ls_mail.verschoben_in == "Lieferscheine"
    ls = Lieferschein.objects.get(mail=ls_mail)
    assert ls.nummer == "LS-4711" and ls.dokument.kategorie == "lieferschein" and ls.dokument.quelle == "posteingang"
    werbung = EingangsMail.objects.get(graph_id="a2")
    assert werbung.kategorie == Kategorie.WERBUNG and werbung.verschoben_in == "Werbung"
    assert EingangsMail.objects.get(graph_id="a3").projekt == p
    assert EingangsMail.objects.get(kategorie=Kategorie.AUSGEHENDE_ANFRAGE).lieferant == lieferanten["Roggemann"]
    namen = {o["displayName"] for o in attrappe.ordner}
    assert {"Lieferscheine", "Werbung", "Kunden laufend"} <= namen
    postfach.refresh_from_db()
    assert postfach.delta_link == "delta-inbox-1" and postfach.letzter_erfolg

    # Zweiter Abruf derselben Mails: keine Duplikate
    assert services.abrufen(postfach, attrappe).neu == 0
    assert EingangsMail.objects.count() == 4


@pytest.mark.django_db
def test_gleicher_anhang_wird_nur_einmal_gespeichert(postfach):
    from apps.projekte.models import Dokument

    pdf = pdf_aus_text("Angebot 1")
    attrappe = GraphAttrappe(
        [graph_nachricht("d1", "a@x.de", "Angebot", "", anhaenge=True), graph_nachricht("d2", "a@x.de", "WG: Angebot", "", anhaenge=True)],
        anhaenge={"d1": [("a.pdf", "application/pdf", pdf)], "d2": [("a-kopie.pdf", "application/pdf", pdf)]},
    )
    services.abrufen(postfach, attrappe)
    assert Dokument.objects.count() == 1
    assert EingangsMail.objects.get(graph_id="d2").daten.get("doppelte_anhaenge") == 1


@pytest.mark.django_db
def test_antwort_auf_preisanfrage_wird_erkannt(postfach, lieferanten):
    attrappe = GraphAttrappe(gesendet=[graph_nachricht("s1", "info@schreinerei-muster.de", "Preisanfrage Türen", "Bitte um Angebot", an="angebote@roggemann.de", conversation="c-77")])
    services.abrufen(postfach, attrappe)
    anfrage = EingangsMail.objects.get(kategorie=Kategorie.AUSGEHENDE_ANFRAGE)
    assert anfrage.wartet_auf_antwort
    attrappe.nachrichten = [graph_nachricht("r1", "angebote@roggemann.de", "AW: Preisanfrage Türen", "Gerne, anbei", conversation="c-77")]
    services.abrufen(postfach, attrappe)
    anfrage.refresh_from_db()
    assert anfrage.beantwortet_am and not anfrage.wartet_auf_antwort


@pytest.mark.django_db
def test_abruf_ohne_konfiguration_stuerzt_nicht_ab(postfach):
    ergebnisse = services.alle_abrufen()
    assert len(ergebnisse) == 1 and "nicht verbunden" in ergebnisse[0].fehler


@pytest.mark.django_db
def test_command_einmal_ohne_konfiguration_und_mit_attrappe(postfach, settings):
    from io import StringIO

    from django.core.management import call_command

    ausgabe = StringIO()
    # close_old_connections würde in der Test-Transaktion die Verbindung schließen
    with mock.patch("apps.posteingang.management.commands.posteingang_abrufen.close_old_connections"):
        call_command("posteingang_abrufen", stdout=ausgabe)
        assert "nicht konfiguriert" in ausgabe.getvalue()

        settings.M365_TENANT_ID, settings.M365_CLIENT_ID, settings.M365_CLIENT_SECRET = "t", "c", "s"
        attrappe = GraphAttrappe([graph_nachricht("c1", "x@firma.de", "Hallo", "Text")])
        with mock.patch("apps.posteingang.graph.GraphClient", return_value=attrappe):
            call_command("posteingang_abrufen", stdout=ausgabe)
    assert "Info: 1 neue Mail" in ausgabe.getvalue()
    assert EingangsMail.objects.filter(graph_id="c1").exists()
