"""Anmelden mit Microsoft oder Google (OpenID Connect, Code-Fluss mit PKCE). Optional.

Eingeschaltet nur, wenn die Zugangsdaten in der .env am Server stehen. Zugeordnet wird ausschließlich über die
E-Mail-Adresse eines vorhandenen, aktiven Mitglieds; neue Konten entstehen so nie. Die Mehr-Faktor-Anmeldung liegt
dann bei Microsoft bzw. Google.
"""
import base64
import hashlib
import os
import secrets
from urllib.parse import urlencode

import jwt
import requests
from django.contrib.auth import get_user_model
from django.http import Http404, HttpResponseRedirect

ANBIETER = {
    "microsoft": {
        "name": "Microsoft",
        "id": "OIDC_MICROSOFT_CLIENT_ID",
        "geheim": "OIDC_MICROSOFT_CLIENT_SECRET",
        "basis": lambda: f"https://login.microsoftonline.com/{os.environ.get('OIDC_MICROSOFT_TENANT') or 'organizations'}/v2.0",
    },
    "google": {
        "name": "Google",
        "id": "OIDC_GOOGLE_CLIENT_ID",
        "geheim": "OIDC_GOOGLE_CLIENT_SECRET",
        "basis": lambda: "https://accounts.google.com",
    },
}
_KONFIG = {}


def anbieter_liste():
    return [{"id": k, "name": a["name"]} for k, a in ANBIETER.items() if os.environ.get(a["id"]) and os.environ.get(a["geheim"])]


def _konfig(k):
    if k not in _KONFIG:
        r = requests.get(ANBIETER[k]["basis"]() + "/.well-known/openid-configuration", timeout=10)
        r.raise_for_status()
        _KONFIG[k] = r.json()
    return _KONFIG[k]


def _zurueck_url(request, k):
    return request.build_absolute_uri(f"/api/v1/oidc/{k}/zurueck")


def start(request, anbieter):
    a = ANBIETER.get(anbieter)
    if not a or anbieter not in {x["id"] for x in anbieter_liste()}:
        raise Http404
    k = _konfig(anbieter)
    verifier = secrets.token_urlsafe(48)
    state, nonce = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
    request.session["oidc"] = {"anbieter": anbieter, "state": state, "nonce": nonce, "verifier": verifier}
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    q = {
        "client_id": os.environ[a["id"]], "response_type": "code", "redirect_uri": _zurueck_url(request, anbieter),
        "scope": "openid email profile", "state": state, "nonce": nonce, "code_challenge": challenge,
        "code_challenge_method": "S256", "prompt": "select_account",
    }
    return HttpResponseRedirect(k["authorization_endpoint"] + "?" + urlencode(q))


def _zurueck_fehler(text):
    return HttpResponseRedirect("/?anmeldefehler=" + requests.utils.quote(text))


def zurueck(request, anbieter):
    from .views import sitzung_starten

    merk = request.session.pop("oidc", None)
    if not merk or merk.get("anbieter") != anbieter or request.GET.get("state") != merk.get("state"):
        return _zurueck_fehler("Die Anmeldung ist abgelaufen. Bitte erneut versuchen.")
    if request.GET.get("error"):
        return _zurueck_fehler("Anmeldung abgebrochen.")
    a, k = ANBIETER[anbieter], _konfig(anbieter)
    try:
        t = requests.post(k["token_endpoint"], data={
            "grant_type": "authorization_code", "code": request.GET.get("code", ""), "redirect_uri": _zurueck_url(request, anbieter),
            "client_id": os.environ[a["id"]], "client_secret": os.environ[a["geheim"]], "code_verifier": merk["verifier"],
        }, timeout=15)
        t.raise_for_status()
        angaben = pruefen(anbieter, t.json()["id_token"], os.environ[a["id"]], merk["nonce"], k)
    except Exception:  # noqa: BLE001 - jede Abweichung heißt: nicht anmelden
        return _zurueck_fehler("Die Anmeldung konnte nicht bestätigt werden.")
    email = (angaben.get("email") or angaben.get("preferred_username") or "").strip().lower()
    if anbieter == "google" and not angaben.get("email_verified"):
        email = ""
    treffer = list(get_user_model().objects.filter(email__iexact=email, is_active=True, mitglied__isnull=False)) if email else []
    if len(treffer) != 1:
        return _zurueck_fehler(f"Für {email or 'dieses Konto'} gibt es keinen Zugang. Bitte den Verwalter fragen.")
    sitzung_starten(request, treffer[0])
    request.session["extern"] = anbieter
    return HttpResponseRedirect("/")


def pruefen(anbieter, id_token, client_id, nonce, konfig):
    schluessel = jwt.PyJWKClient(konfig["jwks_uri"]).get_signing_key_from_jwt(id_token).key
    angaben = jwt.decode(id_token, schluessel, algorithms=["RS256"], audience=client_id, options={"verify_iss": False})
    if angaben.get("nonce") != nonce:
        raise ValueError("nonce")
    iss = angaben.get("iss", "")
    if anbieter == "microsoft":
        if iss != f"https://login.microsoftonline.com/{angaben.get('tid')}/v2.0":
            raise ValueError("iss")
        tenant = os.environ.get("OIDC_MICROSOFT_TENANT") or ""
        if tenant and tenant not in ("organizations", "common") and angaben.get("tid") != tenant:
            raise ValueError("tenant")
    elif iss not in ("https://accounts.google.com", "accounts.google.com"):
        raise ValueError("iss")
    return angaben
