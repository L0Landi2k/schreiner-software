"""Schlanker Microsoft-Graph-Client für Outlook-Postfächer (App-Registrierung, Client-Credentials).

Benötigt in Entra ID die Anwendungsberechtigung ``Mail.ReadWrite`` (und ``Mail.Send``,
falls Eingangsrechnungen weitergeleitet werden sollen). Zugangsdaten kommen aus
``settings.M365_TENANT_ID``, ``M365_CLIENT_ID`` und ``M365_CLIENT_SECRET``.

Alle Fehler werden als ``GraphFehler`` mit deutscher Meldung geworfen – nie als
rohe requests- oder msal-Ausnahme. Ohne Konfiguration wirft der Client
``NichtKonfiguriert``; die Plattform läuft dann ohne Mail-Abruf weiter.
"""
import logging
import time
from urllib.parse import quote

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

BASIS = "https://graph.microsoft.com/v1.0"
SCOPE = ["https://graph.microsoft.com/.default"]
TIMEOUT = (10, 60)  # Verbindungsaufbau, Lesen
MAX_VERSUCHE = 4

NACHRICHT_FELDER = (
    "id,internetMessageId,conversationId,subject,from,sender,toRecipients,ccRecipients,"
    "receivedDateTime,sentDateTime,hasAttachments,bodyPreview,parentFolderId,isDraft"
)


class GraphFehler(Exception):
    def __init__(self, meldung, status=None, code=""):
        super().__init__(meldung)
        self.status = status
        self.code = code


class NichtKonfiguriert(GraphFehler):
    pass


def konfiguriert():
    return bool(settings.M365_TENANT_ID and settings.M365_CLIENT_ID and settings.M365_CLIENT_SECRET)


def _upn(adresse):
    return quote(adresse.strip(), safe="@.")


class GraphClient:
    def __init__(self, tenant_id=None, client_id=None, client_secret=None, session=None):
        self.tenant_id = tenant_id or settings.M365_TENANT_ID
        self.client_id = client_id or settings.M365_CLIENT_ID
        self.client_secret = client_secret or settings.M365_CLIENT_SECRET
        if not (self.tenant_id and self.client_id and self.client_secret):
            raise NichtKonfiguriert(
                "Microsoft 365 ist noch nicht verbunden: M365_TENANT_ID, M365_CLIENT_ID und M365_CLIENT_SECRET fehlen."
            )
        self.session = session or requests.Session()
        self._token = None
        self._token_ablauf = 0
        self._app = None

    # ------------------------------------------------------------------ Token
    def _msal_app(self):
        if self._app is None:
            import msal

            self._app = msal.ConfidentialClientApplication(
                self.client_id,
                authority=f"https://login.microsoftonline.com/{self.tenant_id}",
                client_credential=self.client_secret,
                timeout=20,
            )
        return self._app

    def token(self, erneuern=False):
        if self._token and not erneuern and time.time() < self._token_ablauf - 60:
            return self._token
        try:
            ergebnis = self._msal_app().acquire_token_for_client(scopes=SCOPE)
        except Exception as fehler:  # Netzwerk, ungültige Tenant-ID …
            raise GraphFehler(f"Anmeldung bei Microsoft nicht möglich: {fehler}") from fehler
        if "access_token" not in ergebnis:
            beschreibung = ergebnis.get("error_description") or ergebnis.get("error") or "unbekannter Fehler"
            raise GraphFehler(f"Anmeldung bei Microsoft abgelehnt: {beschreibung.splitlines()[0]}", code=ergebnis.get("error", ""))
        self._token = ergebnis["access_token"]
        self._token_ablauf = time.time() + int(ergebnis.get("expires_in", 3600))
        return self._token

    # --------------------------------------------------------------- Anfragen
    def _anfrage(self, methode, pfad_oder_url, params=None, json=None, kopf=None, roh=False):
        url = pfad_oder_url if pfad_oder_url.startswith("http") else f"{BASIS}{pfad_oder_url}"
        neu_angemeldet = False
        for versuch in range(MAX_VERSUCHE):
            header = {"Authorization": f"Bearer {self.token()}", "Prefer": 'IdType="ImmutableId"'}
            if kopf:
                header.update(kopf)
            try:
                antwort = self.session.request(methode, url, params=params, json=json, headers=header, timeout=TIMEOUT)
            except requests.Timeout as fehler:
                if versuch < MAX_VERSUCHE - 1:
                    time.sleep(2 * (versuch + 1))
                    continue
                raise GraphFehler("Microsoft 365 antwortet nicht (Zeitüberschreitung).") from fehler
            except requests.RequestException as fehler:
                raise GraphFehler(f"Keine Verbindung zu Microsoft 365: {fehler.__class__.__name__}") from fehler

            if antwort.status_code == 401 and not neu_angemeldet:
                neu_angemeldet = True
                self.token(erneuern=True)
                continue
            if antwort.status_code in (429, 503, 504) and versuch < MAX_VERSUCHE - 1:
                warten = min(int(antwort.headers.get("Retry-After", "0") or 0) or 2 ** (versuch + 1), 60)
                logger.info("Graph drosselt (%s), warte %s s", antwort.status_code, warten)
                time.sleep(warten)
                continue
            if antwort.status_code >= 400:
                raise self._fehler(antwort)
            if roh:
                return antwort
            if antwort.status_code == 204 or not antwort.content:
                return {}
            try:
                return antwort.json()
            except ValueError as fehler:
                raise GraphFehler("Unerwartete Antwort von Microsoft 365.") from fehler
        raise GraphFehler("Microsoft 365 ist überlastet. Bitte später erneut versuchen.")

    @staticmethod
    def _fehler(antwort):
        code, meldung = "", ""
        try:
            fehler = antwort.json().get("error", {})
            code, meldung = fehler.get("code", ""), fehler.get("message", "")
        except ValueError:
            pass
        texte = {
            401: "Zugriff verweigert – Client-Schlüssel abgelaufen oder falsch?",
            403: "Keine Berechtigung – in Entra ID fehlt Mail.ReadWrite (Anwendung) oder die Administratorzustimmung.",
            404: "Postfach oder Ordner nicht gefunden – stimmt die Adresse?",
        }
        text = texte.get(antwort.status_code, f"Microsoft 365 meldet Fehler {antwort.status_code}")
        if meldung and antwort.status_code not in (401, 403):
            text = f"{text}: {meldung[:200]}"
        return GraphFehler(text, status=antwort.status_code, code=code)

    # ------------------------------------------------------------- Postfach
    def postfach_pruefen(self, adresse):
        """Liest den Posteingang – dient als Verbindungstest. Liefert Anzahl gelesen/ungelesen."""
        daten = self._anfrage("GET", f"/users/{_upn(adresse)}/mailFolders/inbox", params={"$select": "id,displayName,totalItemCount,unreadItemCount"})
        return {"id": daten.get("id"), "name": daten.get("displayName"), "gesamt": daten.get("totalItemCount", 0), "ungelesen": daten.get("unreadItemCount", 0)}

    def ordner_liste(self, adresse, eltern="inbox"):
        ergebnis = []
        url = f"/users/{_upn(adresse)}/mailFolders/{eltern}/childFolders"
        params = {"$select": "id,displayName,totalItemCount", "$top": "100"}
        while url:
            daten = self._anfrage("GET", url, params=params)
            ergebnis.extend(daten.get("value", []))
            url, params = daten.get("@odata.nextLink"), None
        return ergebnis

    def ordner_finden_oder_anlegen(self, adresse, name, eltern="inbox", vorhandene=None):
        """Sucht einen Unterordner (Groß-/Kleinschreibung egal) und legt ihn sonst an. Liefert die Ordner-ID."""
        vorhandene = vorhandene if vorhandene is not None else self.ordner_liste(adresse, eltern)
        for ordner in vorhandene:
            if (ordner.get("displayName") or "").strip().lower() == name.strip().lower():
                return ordner["id"]
        try:
            neu = self._anfrage("POST", f"/users/{_upn(adresse)}/mailFolders/{eltern}/childFolders", json={"displayName": name})
        except GraphFehler as fehler:
            if fehler.code == "ErrorFolderExists":  # parallel angelegt
                for ordner in self.ordner_liste(adresse, eltern):
                    if (ordner.get("displayName") or "").strip().lower() == name.strip().lower():
                        return ordner["id"]
            raise
        vorhandene.append(neu)
        return neu["id"]

    # ------------------------------------------------------------- Nachrichten
    def delta(self, adresse, ordner="inbox", delta_link=None, seit=None, max_seiten=20):
        """Neue/geänderte Nachrichten seit dem letzten Abruf.

        Liefert ``(nachrichten, neuer_delta_link)``. Ohne ``delta_link`` beginnt ein
        neuer Abgleich, optional nur ab ``seit`` (datetime). Ist ``max_seiten``
        erreicht, wird der nextLink als Fortsetzung zurückgegeben.
        """
        kopf = {"Prefer": 'IdType="ImmutableId", odata.maxpagesize=50'}
        if delta_link:
            url, params = delta_link, None
        else:
            url = f"/users/{_upn(adresse)}/mailFolders/{ordner}/messages/delta"
            params = {"$select": NACHRICHT_FELDER}
            if seit:
                params["$filter"] = f"receivedDateTime ge {seit.strftime('%Y-%m-%dT%H:%M:%SZ')}"
        nachrichten = []
        for _ in range(max_seiten):
            try:
                daten = self._anfrage("GET", url, params=params, kopf=kopf)
            except GraphFehler as fehler:
                if delta_link and fehler.status in (400, 404, 410):
                    # Delta-Token abgelaufen (SyncStateNotFound) → neu beginnen
                    logger.warning("Delta-Token für %s ungültig, beginne neu", adresse)
                    return self.delta(adresse, ordner=ordner, delta_link=None, seit=seit, max_seiten=max_seiten)
                raise
            nachrichten.extend(n for n in daten.get("value", []) if "@removed" not in n)
            if daten.get("@odata.deltaLink"):
                return nachrichten, daten["@odata.deltaLink"]
            url, params = daten.get("@odata.nextLink"), None
            if not url:
                break
        return nachrichten, url or delta_link or ""

    def nachricht(self, adresse, nachricht_id):
        """Eine Nachricht mit Text (als Klartext) und ausgewählten Kopfzeilen."""
        return self._anfrage(
            "GET",
            f"/users/{_upn(adresse)}/messages/{nachricht_id}",
            params={"$select": NACHRICHT_FELDER + ",body,internetMessageHeaders"},
            kopf={"Prefer": 'IdType="ImmutableId", outlook.body-content-type="text"'},
        )

    def anhaenge(self, adresse, nachricht_id):
        """Liste der Dateianhänge (ohne Inhalt): id, name, contentType, size, isInline."""
        daten = self._anfrage(
            "GET",
            f"/users/{_upn(adresse)}/messages/{nachricht_id}/attachments",
            params={"$select": "id,name,contentType,size,isInline"},
        )
        return [a for a in daten.get("value", []) if a.get("@odata.type", "").endswith("fileAttachment")]

    def anhang_inhalt(self, adresse, nachricht_id, anhang_id):
        antwort = self._anfrage("GET", f"/users/{_upn(adresse)}/messages/{nachricht_id}/attachments/{anhang_id}/$value", roh=True)
        return antwort.content

    def verschieben(self, adresse, nachricht_id, ziel_ordner_id):
        """Verschiebt die Nachricht; liefert die (bei ImmutableId gleichbleibende) neue ID."""
        daten = self._anfrage("POST", f"/users/{_upn(adresse)}/messages/{nachricht_id}/move", json={"destinationId": ziel_ordner_id})
        return daten.get("id", nachricht_id)

    def weiterleiten(self, adresse, nachricht_id, an, kommentar=""):
        """Leitet weiter (benötigt Mail.Send). Wird z. B. für DATEV-Belegtransfer genutzt."""
        self._anfrage(
            "POST",
            f"/users/{_upn(adresse)}/messages/{nachricht_id}/forward",
            json={"comment": kommentar, "toRecipients": [{"emailAddress": {"address": an}}]},
        )
