"""JSON-Schnittstelle der Web-App: /api/v1/...

Anmeldung über Django-Sitzung (Cookie, HttpOnly) plus CSRF-Kopfzeile. Jede Anfrage wird am Server geprüft:
angemeldet, Mitglied eines aktiven Betriebs, Sitzung nicht widerrufen, zweiter Faktor erledigt.
"""
import json
import re
from datetime import timedelta
from functools import wraps

from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import FileResponse, Http404, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_http_methods

from . import abgleich, oidc, rechte, sicherheit
from .mischen import zerlegen
from .models import Anmeldeversuch, Betrieb, Datei, Datensatz, Mitglied, Postfach, Preiszugang, Protokoll, Zugangsschluessel

SPERRE_MIN = 15
MAX_FEHLER_NAME_IP = 5   # je Zugang und Gerät
MAX_FEHLER_NAME = 25     # je Zugang von überall (höher, damit Fremde niemanden einfach aussperren)
MAX_FEHLER_IP = 30       # je Gerät, nur mit verlässlicher Adresse


def _json(request):
    try:
        return json.loads(request.body or b"{}")
    except ValueError:
        return {}


def _ip(request):
    """Adresse des Geräts. Hinter Caddy/Cloudflare steht sie als letzter Eintrag in X-Forwarded-For."""
    from django.conf import settings

    xff = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if settings.DOMAIN and xff:
        return xff.split(",")[-1].strip() or None
    return request.META.get("REMOTE_ADDR")


def _geraet(request):
    return (request.headers.get("X-Geraet") or request.META.get("HTTP_USER_AGENT", ""))[:200]


def fehler(text, status=400, **extra):
    return JsonResponse({"fehler": text, **extra}, status=status)


def zwei_faktor_noetig(m, sicht=None):
    if not m.betrieb.zwei_faktor_pflicht:
        return False
    sicht = sicht or rechte.sicht_fuer(m)
    return sicht.verwalter or sicht.preise


def _no_store(antwort):
    antwort["Cache-Control"] = "no-store"
    return antwort


def api(verwalter=False, ohne_zweiten_faktor=False):
    def deko(view):
        @wraps(view)
        def innen(request, *args, **kwargs):
            return _no_store(_innen(request, *args, **kwargs))

        def _innen(request, *args, **kwargs):
            u = request.user
            if not u.is_authenticated or not u.is_active:
                return fehler("Bitte anmelden.", 401, code="anmelden")
            m = getattr(u, "mitglied", None)
            if m is None or not m.betrieb.aktiv:
                return fehler("Kein Zugang zu einem Betrieb.", 403, code="kein_betrieb")
            if request.session.get("gen") != m.sitzung_generation:
                logout(request)
                return fehler("Bitte neu anmelden.", 401, code="anmelden")
            request.mitglied = m
            request.sicht = rechte.sicht_fuer(m)
            if not ohne_zweiten_faktor and not request.session.get("extern"):
                if m.passwort_aendern:
                    return fehler("Bitte zuerst ein eigenes Passwort festlegen.", 403, code="passwort_aendern")
                if zwei_faktor_noetig(m, request.sicht) and not m.totp_aktiv:
                    return fehler("Bitte zuerst den zweiten Faktor einrichten.", 403, code="zweiter_faktor_einrichten")
            if verwalter and not request.sicht.verwalter:
                return fehler("Nur für Verwalter.", 403, code="verwalter")
            return view(request, *args, **kwargs)

        return innen

    return deko


def _ich(request):
    m = request.user.mitglied
    s = rechte.sicht_fuer(m)
    return {
        "angemeldet": True,
        "benutzername": request.user.username,
        "name": request.user.get_full_name() or s.person_name or request.user.username,
        "email": request.user.email,
        "betrieb": {"name": m.betrieb.name, "kurz": m.betrieb.kurz, "zweiFaktorPflicht": m.betrieb.zwei_faktor_pflicht},
        "personId": m.person_id,
        "verwalter": s.verwalter,
        "preise": s.voll,
        "alleTermine": s.alle_termine or s.verwalter,
        "zweiterFaktor": m.totp_aktiv,
        "zweiterFaktorNoetig": zwei_faktor_noetig(m, s) and not m.totp_aktiv,
        "passwortAendern": m.passwort_aendern,
        "stand": m.betrieb.stand,
        "sicht": s.kennung,
    }


@ensure_csrf_cookie
def ich(request):
    u = request.user
    if not u.is_authenticated or not u.is_active or not getattr(u, "mitglied", None) or request.session.get("gen") != u.mitglied.sitzung_generation:
        return _no_store(JsonResponse({"angemeldet": False, "server": True, "anbieter": oidc.anbieter_liste()}, status=401))
    return _no_store(JsonResponse({**_ich(request), "server": True, "anbieter": oidc.anbieter_liste()}))


def _sperr_ip(request):
    """Adresse für die Fehlversuch-Sperre: IPv6 je /64-Netz (ein Anschluss hat viele Adressen)."""
    import ipaddress

    ip = _ip(request)
    try:
        a = ipaddress.ip_address(ip)
    except (TypeError, ValueError):
        return ip
    if a.version == 6:
        if a.ipv4_mapped:
            return str(a.ipv4_mapped)
        return str(ipaddress.ip_network(f"{a}/64", strict=False).network_address)
    return str(a)


def _startpasswort_frist():
    return timezone.now() + timedelta(days=sicherheit.STARTPASSWORT_TAGE)


def _gesperrt(name, ip):
    seit = timezone.now() - timedelta(minutes=SPERRE_MIN)
    f = Anmeldeversuch.objects.filter(zeit__gte=seit, erfolgreich=False)
    n = f.filter(benutzername=name.lower())
    if n.count() >= MAX_FEHLER_NAME:
        return True
    return bool(ip) and (n.filter(ip=ip).count() >= MAX_FEHLER_NAME_IP or f.filter(ip=ip).count() >= MAX_FEHLER_IP)


def sitzung_starten(request, user):
    login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    request.session["gen"] = user.mitglied.sitzung_generation
    Anmeldeversuch.objects.create(benutzername=user.username.lower(), ip=_ip(request), erfolgreich=True)
    Protokoll.objects.create(betrieb=user.mitglied.betrieb, benutzer=user, aktion="anmeldung", text="Anmeldung", geraet=_geraet(request))


@require_http_methods(["POST"])
def anmelden(request):
    d = _json(request)
    name = str(d.get("benutzername") or "").strip()
    pw = str(d.get("passwort") or "")
    ip = _sperr_ip(request)
    if _gesperrt(name, ip):
        return fehler(f"Zu viele Fehlversuche. Bitte in {SPERRE_MIN} Minuten erneut versuchen.", 429)
    user = authenticate(request, username=name, password=pw)
    m = getattr(user, "mitglied", None) if user else None
    if not user or not m or not m.betrieb.aktiv:
        Anmeldeversuch.objects.create(benutzername=name.lower(), ip=ip)
        return fehler("Benutzername oder Passwort stimmt nicht.", 401)
    if m.passwort_aendern and m.startpasswort_bis and timezone.now() > m.startpasswort_bis:
        return fehler("Das Startpasswort ist abgelaufen. Bitte im Büro ein neues anfordern.", 401)
    if m.totp_aktiv:
        if not d.get("code"):
            return JsonResponse({"zweiterFaktor": True})
        schritt = sicherheit.totp_pruefen(m.totp_geheimnis, d.get("code"), m.totp_zuletzt)
        if not schritt:
            Anmeldeversuch.objects.create(benutzername=name.lower(), ip=ip)
            return fehler("Der Code stimmt nicht. Bitte den aktuellen Code aus der Authenticator-App eingeben.", 401, zweiterFaktor=True)
        Mitglied.objects.filter(pk=m.pk).update(totp_zuletzt=schritt)
    sitzung_starten(request, user)
    return _no_store(JsonResponse(_ich(request)))


@require_http_methods(["POST"])
def abmelden(request):
    logout(request)
    return JsonResponse({"ok": True})


@require_http_methods(["POST"])
@api(ohne_zweiten_faktor=True)
def passwort(request):
    d = _json(request)
    u = request.user
    if not u.check_password(str(d.get("alt") or "")):
        return fehler("Das bisherige Passwort stimmt nicht.", 400)
    neu = str(d.get("neu") or "")
    try:
        validate_password(neu, u)
    except ValidationError as e:
        return fehler(" ".join(e.messages))
    u.set_password(neu)
    u.save()
    m = request.mitglied
    m.passwort_aendern = False
    m.sitzung_generation += 1  # andere Geräte abmelden
    m.save()
    sitzung_starten(request, u)
    return JsonResponse(_ich(request))


@require_http_methods(["POST"])
@api(ohne_zweiten_faktor=True)
def zweiter_faktor_start(request):
    m = request.mitglied
    if m.totp_aktiv:
        return fehler("Der zweite Faktor ist bereits eingerichtet.")
    m.totp_geheimnis = sicherheit.totp_geheimnis()
    m.save(update_fields=["totp_geheimnis"])
    return JsonResponse({"geheimnis": m.totp_geheimnis, "uri": sicherheit.totp_uri(m.totp_geheimnis, f"{request.user.username} ({m.betrieb.name})")})


@require_http_methods(["POST"])
@api(ohne_zweiten_faktor=True)
def zweiter_faktor_bestaetigen(request):
    m = request.mitglied
    schritt = sicherheit.totp_pruefen(m.totp_geheimnis, _json(request).get("code"), 0)
    if not schritt:
        return fehler("Der Code stimmt nicht. Bitte Uhrzeit am Handy prüfen und den aktuellen Code eingeben.")
    m.totp_aktiv = True
    m.totp_zuletzt = schritt
    m.save(update_fields=["totp_aktiv", "totp_zuletzt"])
    Protokoll.objects.create(betrieb=m.betrieb, benutzer=request.user, aktion="verwaltung", text="Zweiten Faktor eingerichtet")
    return JsonResponse(_ich(request))


@require_http_methods(["GET", "POST"])
@api()
def stand(request):
    m = request.mitglied
    if request.method == "GET":
        try:
            seit = int(request.GET.get("seit") or 0)
        except ValueError:
            seit = 0
        return JsonResponse({**abgleich.stand_holen(request.sicht, m.betrieb, seit), "sicht": request.sicht.kennung})
    if request.headers.get("X-Sicht") != request.sicht.kennung:
        return fehler("Deine Rolle wurde geändert. Das Gerät lädt den Datenstand neu.", 409, code="sicht_geaendert", sicht=request.sicht.kennung)
    d = _json(request)
    aenderungen = d.get("aenderungen")
    if not isinstance(aenderungen, list) or len(aenderungen) > 5000:
        return fehler("Ungültige Änderungen.")
    return JsonResponse(abgleich.aenderungen_einspielen(request.sicht, m.betrieb_id, request.user, aenderungen, _geraet(request)))


SICHERE_TYPEN = {"application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"}


@api()
def datei(request, pk):
    d = Datei.objects.filter(pk=pk, betrieb=request.mitglied.betrieb).first()
    if not d or (d.nur_preise and not request.sicht.voll):
        raise Http404
    sicher = d.typ in SICHERE_TYPEN
    antwort = FileResponse(d.inhalt.open("rb"), filename=d.name, as_attachment=not sicher,
                           content_type=d.typ if sicher else "application/octet-stream")
    antwort["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
    antwort["X-Content-Type-Options"] = "nosniff"
    antwort["Cross-Origin-Resource-Policy"] = "same-origin"
    return antwort


# ---------------- Verwaltung ----------------

def _mitglied_json(m):
    u = m.benutzer
    return {
        "id": m.pk, "benutzername": u.username, "name": u.get_full_name(), "email": u.email, "personId": m.person_id,
        "verwalter": m.verwalter, "aktiv": u.is_active, "zweiterFaktor": m.totp_aktiv,
        "letzteAnmeldung": u.last_login.isoformat() if u.last_login else None, "passwortAendern": m.passwort_aendern,
    }


def _protokoll(request, text):
    Protokoll.objects.create(betrieb=request.mitglied.betrieb, benutzer=request.user, aktion="verwaltung", text=text[:300], geraet=_geraet(request))


@require_http_methods(["GET", "POST"])
@api(verwalter=True)
def mitglieder(request):
    b = request.mitglied.betrieb
    if request.method == "GET":
        return JsonResponse({"mitglieder": [_mitglied_json(m) for m in b.mitglieder.select_related("benutzer").order_by("benutzer__username")]})
    d = _json(request)
    name = str(d.get("benutzername") or "").strip().lower()
    if not name or not name.replace(".", "").replace("-", "").replace("_", "").isalnum():
        return fehler("Bitte einen Benutzernamen aus Buchstaben und Ziffern wählen (z. B. vorname.nachname).")
    User = get_user_model()
    if User.objects.filter(username__iexact=name).exists():
        return fehler("Diesen Benutzernamen gibt es schon.")
    pw = sicherheit.startpasswort()
    with transaction.atomic():
        voll = str(d.get("name") or "").strip()
        vor, _, nach = voll.partition(" ")
        u = User.objects.create_user(username=name, password=pw, email=str(d.get("email") or "").strip(), first_name=vor[:150], last_name=nach[:150])
        m = Mitglied.objects.create(benutzer=u, betrieb=b, person_id=str(d.get("personId") or ""), verwalter=bool(d.get("verwalter")), passwort_aendern=True, startpasswort_bis=_startpasswort_frist())
    _protokoll(request, f"Zugang {name} angelegt")
    return JsonResponse({"mitglied": _mitglied_json(m), "startpasswort": pw})


@require_http_methods(["POST"])
@api(verwalter=True)
def mitglied_aendern(request, pk):
    m = Mitglied.objects.filter(pk=pk, betrieb=request.mitglied.betrieb).select_related("benutzer").first()
    if not m:
        raise Http404
    d = _json(request)
    u = m.benutzer
    aus = {}
    selbst = m.pk == request.mitglied.pk
    if "personId" in d:
        m.person_id = str(d["personId"] or "")
    if "email" in d:
        u.email = str(d["email"] or "").strip()
    if "verwalter" in d:
        if selbst and not d["verwalter"]:
            return fehler("Du kannst dir das Verwalter-Recht nicht selbst nehmen.")
        m.verwalter = bool(d["verwalter"])
    if "aktiv" in d:
        if selbst and not d["aktiv"]:
            return fehler("Du kannst deinen eigenen Zugang nicht sperren.")
        u.is_active = bool(d["aktiv"])
        m.sitzung_generation += 1
    if d.get("passwortZuruecksetzen"):
        aus["startpasswort"] = sicherheit.startpasswort()
        u.set_password(aus["startpasswort"])
        m.passwort_aendern = True
        m.startpasswort_bis = _startpasswort_frist()
        m.sitzung_generation += 1
    if d.get("zweiterFaktorZuruecksetzen"):
        m.totp_aktiv = False
        m.totp_geheimnis = ""
        m.sitzung_generation += 1
    if d.get("abmelden"):
        m.sitzung_generation += 1
    u.save()
    m.save()
    _protokoll(request, f"Zugang {u.username} geändert: {', '.join(k for k in d)}")
    if selbst and request.session.get("gen") != m.sitzung_generation:
        request.session["gen"] = m.sitzung_generation
    return JsonResponse({"mitglied": _mitglied_json(m), **aus})


@require_http_methods(["GET", "POST"])
@api(verwalter=True)
def betrieb(request):
    b = request.mitglied.betrieb
    if request.method == "POST":
        d = _json(request)
        if "zweiFaktorPflicht" in d:
            b.zwei_faktor_pflicht = bool(d["zweiFaktorPflicht"])
        if d.get("name"):
            b.name = str(d["name"])[:200]
        b.save()
        _protokoll(request, "Betriebseinstellungen geändert")
    return JsonResponse({"name": b.name, "kurz": b.kurz, "zweiFaktorPflicht": b.zwei_faktor_pflicht, "stand": b.stand,
                         "datensaetze": Datensatz.objects.filter(betrieb=b, geloescht=False).count()})


@api(verwalter=True)
def protokoll(request):
    qs = Protokoll.objects.filter(betrieb=request.mitglied.betrieb).select_related("benutzer")
    if request.GET.get("liste"):
        qs = qs.filter(liste=request.GET["liste"])
    if request.GET.get("schluessel"):
        qs = qs.filter(schluessel=request.GET["schluessel"])
    if request.GET.get("vor"):
        qs = qs.filter(id__lt=int(request.GET["vor"]))
    eintraege = [
        {"id": p.id, "zeit": p.zeit.isoformat(), "wer": (p.benutzer.get_full_name() or p.benutzer.username) if p.benutzer else "System",
         "aktion": p.aktion, "liste": p.liste, "schluessel": p.schluessel, "text": p.text,
         "titel": _titel(p.nachher or p.vorher)}
        for p in qs[:200]
    ]
    return JsonResponse({"eintraege": eintraege})


def _titel(d):
    if not isinstance(d, dict):
        return ""
    for k in ("nr", "titel", "name", "betreff", "datum"):
        if d.get(k):
            return str(d[k])[:80]
    return ""


@require_http_methods(["POST"])
@api(verwalter=True)
def einspielen(request):
    """Bestehenden Datenstand (Sicherung oder Teamdatei der Web-App) als Erststand übernehmen."""
    b = request.mitglied.betrieb
    d = _json(request)
    stand_daten = d.get("stand")
    if not isinstance(stand_daten, dict) or not isinstance(stand_daten.get("materialien"), list):
        return fehler("Das ist kein Datenstand der Schreiner-Plattform.")
    vorhanden = Datensatz.objects.filter(betrieb=b, geloescht=False).exclude(liste__startswith="_").count()
    if vorhanden and not d.get("ersetzen"):
        return fehler("Am Server liegen schon Daten. Zum Überschreiben „ersetzen“ bestätigen.", 409, vorhanden=vorhanden)
    teile = zerlegen(stand_daten)
    aenderungen = [(l, s, x) for (l, s), x in teile.items()]
    if d.get("ersetzen"):
        neu = set(teile)
        for x in Datensatz.objects.filter(betrieb=b, geloescht=False):
            if (x.liste, x.schluessel) not in neu and x.liste not in ("benutzer", "rollen"):
                aenderungen.append((x.liste, x.schluessel, None))
    erg = abgleich.system_schreiben(b, aenderungen, "Datenstand eingespielt", benutzer=request.user, geraet=_geraet(request), bremse=False)
    probleme = [e for e in erg["ergebnisse"] if e.get("status") not in ("ok", "gemischt", "gleich")]
    _protokoll(request, f"Datenstand eingespielt ({len(teile)} Datensätze, {len(probleme)} nicht übernommen)")
    return JsonResponse({"ok": not probleme, "stand": erg["stand"], "datensaetze": len(teile), "nichtUebernommen": len(probleme),
                         "probleme": probleme[:20]})


# ---------------- Postfächer (IMAP) ----------------

def _postfach_json(p):
    return {"id": p.pk, "name": p.name, "server": p.server, "port": p.port, "benutzername": p.benutzername, "ordner": p.ordner,
            "aktiv": p.aktiv, "zuletzt": p.zuletzt.isoformat() if p.zuletzt else None, "fehler": p.fehler,
            "passwortGesetzt": bool(p.passwort_verschluesselt), "seit": p.seit.isoformat() if p.seit else None,
            "gezaehlt": p.gezaehlt or {}, "ordner": p.ordner,
            "senden": p.senden, "smtpServer": p.smtp_server, "smtpPort": p.smtp_port or None, "absender": p.absender, "absenderName": p.absender_name,
            "ordnerStand": {o: {"art": (st or {}).get("art", ""), "uid": (st or {}).get("uid", 0), "erst": bool((st or {}).get("erst"))}
                            for o, st in (p.ordner_stand or {}).items()}}


@require_http_methods(["GET", "POST"])
@api(verwalter=True)
def postfaecher(request):
    b = request.mitglied.betrieb
    if request.method == "POST":
        d = _json(request)
        p = Postfach.objects.filter(pk=d.get("id"), betrieb=b).first() if d.get("id") else Postfach(betrieb=b)
        if d.get("loeschen") and p.pk:
            p.delete()
            _protokoll(request, f"Postfach {p.name} entfernt")
            return JsonResponse({"ok": True})
        for feld, key in (("name", "name"), ("server", "server"), ("benutzername", "benutzername"), ("ordner", "ordner"),
                          ("smtp_server", "smtpServer"), ("absender", "absender"), ("absender_name", "absenderName")):
            if key in d:
                setattr(p, feld, str(d[key] or "").strip()[:200])
        if "port" in d:
            p.port = int(d["port"] or 993)
        if "smtpPort" in d:
            p.smtp_port = max(0, min(65535, int(d["smtpPort"] or 0)))
        if "senden" in d:
            p.senden = bool(d["senden"])
        if "aktiv" in d:
            p.aktiv = bool(d["aktiv"])
        if d.get("passwort"):
            p.passwort_verschluesselt = sicherheit.verschluesseln(str(d["passwort"]))
        if not p.server or not p.benutzername:
            return fehler("Bitte Server und Benutzername angeben.")
        p.name = p.name or p.benutzername
        p.save()
        _protokoll(request, f"Postfach {p.name} gespeichert")
        if d.get("testen"):
            from .imap import verbindung_testen

            ok, text = verbindung_testen(p)
            if ok and p.senden:
                from .smtp import smtp_test

                ok, zusatz = smtp_test(p)
                text = f"{text} {zusatz}"
            return JsonResponse({"postfach": _postfach_json(p), "test": {"ok": ok, "text": text}})
    return JsonResponse({"postfaecher": [_postfach_json(p) for p in b.postfaecher.order_by("name")]})


# ---------------- Mails senden (Textbausteine, Belege) ----------------

@require_http_methods(["GET", "POST"])
@api()
def mail_senden(request):
    """GET: Postfächer, über die gesendet werden darf. POST: senden oder als Entwurf ablegen.

    Nur Rollen mit Preisen (Büro): Angebote und Rechnungen tragen Preise, und die Absenderadresse ist die des Betriebs.
    """
    import base64
    import binascii

    from . import smtp

    if not request.sicht.preise:
        return fehler("Senden aus der Plattform ist dem Büro vorbehalten.", 403, code="preise")
    b = request.mitglied.betrieb
    liste = b.postfaecher.filter(aktiv=True, senden=True).order_by("name")
    if request.method == "GET":
        return JsonResponse({"postfaecher": [{"id": p.pk, "name": p.name, "absender": p.absender or p.benutzername} for p in liste]})
    d = _json(request)
    try:
        p = liste.filter(pk=int(d["postfach"])).first() if d.get("postfach") else liste.first()
    except (TypeError, ValueError):
        p = None
    if not p:
        return fehler("Kein Postfach zum Senden eingerichtet (Einstellungen › E-Mail › Postfach › „Auch senden“).", 400, code="kein_postfach")
    def adressen(x):
        x = x or []
        return [str(a) for a in (re.split(r"[;,\s]+", x) if isinstance(x, str) else x) if a]

    an, cc = adressen(d.get("an")), adressen(d.get("cc"))
    try:
        anhaenge = []
        for a in d.get("anhaenge") or []:
            try:
                anhaenge.append((str(a.get("name") or "Anhang"), str(a.get("typ") or ""), base64.b64decode(str(a.get("inhalt") or ""), validate=True)))
            except (binascii.Error, ValueError):
                return fehler("Ein Anhang ist beschädigt.")
        n = smtp.nachricht_bauen(p, an, str(d.get("betreff") or ""), str(d.get("text") or ""), anhaenge, str(d.get("inReplyTo") or ""), cc)
        text = smtp.entwurf(p, n) if d.get("entwurf") else smtp.senden(p, n)
    except smtp.SendeFehler as e:
        return fehler(str(e), 400, code="senden")
    Protokoll.objects.create(betrieb=b, benutzer=request.user, aktion="mail", geraet=_geraet(request),
                             text=(f"{'Entwurf' if d.get('entwurf') else 'Mail'} über {p.name} an {', '.join(an)[:120]}: {n['Subject']}")[:300])
    return JsonResponse({"ok": True, "text": text, "messageId": n["Message-ID"]})


# ---------------- Lieferanten: Schlüssel und Preiszugänge ----------------

@require_http_methods(["GET", "POST"])
@api(verwalter=True)
def lieferanten_schluessel(request):
    b = request.mitglied.betrieb
    if request.method == "POST":
        d = _json(request)
        if d.get("sperren"):
            Zugangsschluessel.objects.filter(pk=d["sperren"], betrieb=b).update(aktiv=False)
            _protokoll(request, "Lieferanten-Schlüssel gesperrt")
        elif d.get("lieferantId"):
            roh, h = sicherheit.neuer_schluessel()
            z = Zugangsschluessel.objects.create(betrieb=b, lieferant_id=str(d["lieferantId"])[:60], name=str(d.get("name") or "")[:120], hash=h, anfang=roh[:10])
            from .preise import schluessel_quelle

            schluessel_quelle(b, z.lieferant_id)
            _protokoll(request, f"Lieferanten-Schlüssel für {z.lieferant_id} erzeugt")
            return JsonResponse({"schluessel": roh, "id": z.pk})
        if d.get("zugang"):
            z = d["zugang"]
            pz, _ = Preiszugang.objects.get_or_create(betrieb=b, lieferant_id=str(z.get("lieferantId") or "")[:60])
            pz.benutzername = str(z.get("benutzername") or "")[:200]
            if z.get("passwort"):
                pz.passwort_verschluesselt = sicherheit.verschluesseln(str(z["passwort"]))
            pz.kopfzeile = str(z.get("kopfzeile") or "")[:100]
            if z.get("kopfwert"):
                pz.kopfwert_verschluesselt = sicherheit.verschluesseln(str(z["kopfwert"]))
            pz.save()
            _protokoll(request, f"Preis-Zugang für {pz.lieferant_id} gespeichert")
    return JsonResponse({
        "schluessel": [{"id": z.pk, "lieferantId": z.lieferant_id, "name": z.name, "anfang": z.anfang, "aktiv": z.aktiv,
                        "erstellt": z.erstellt.isoformat(), "zuletzt": z.zuletzt.isoformat() if z.zuletzt else None}
                       for z in b.schluessel.order_by("-erstellt")],
        "zugaenge": [{"lieferantId": z.lieferant_id, "benutzername": z.benutzername, "passwortGesetzt": bool(z.passwort_verschluesselt),
                      "kopfzeile": z.kopfzeile} for z in b.preiszugaenge.all()],
    })


@csrf_exempt
@require_http_methods(["POST"])
def lieferant_preise(request, lieferant_id):
    """Eingang für Lieferanten: Authorization: Bearer <Schlüssel>. Inhalt: JSON {artikel:[...]} oder Preisdatei."""
    kopf = request.headers.get("Authorization", "")
    roh = kopf[7:].strip() if kopf.lower().startswith("bearer ") else ""
    z = Zugangsschluessel.objects.filter(hash=sicherheit.schluessel_hash(roh), aktiv=True).select_related("betrieb").first() if roh else None
    if not z or z.lieferant_id != lieferant_id or not z.betrieb.aktiv:
        return fehler("Schlüssel ungültig.", 401)
    if len(request.body) > 50_000_000:
        return fehler("Datei zu groß (max. 50 MB).", 413)
    from .preise import preise_einspielen

    try:
        erg = preise_einspielen(z.betrieb, lieferant_id, request.body, request.headers.get("Content-Type", ""),
                                dateiname=request.headers.get("X-Dateiname", ""), herkunft="Lieferant (Schnittstelle)")
    except ValueError as e:
        return fehler(str(e), 422)
    z.zuletzt = timezone.now()
    z.save(update_fields=["zuletzt"])
    return JsonResponse(erg)


# ---------------- KI über den Server (Anthropic Messages API) ----------------

KI_URL = "https://api.anthropic.com/v1/messages"
KI_VERSION = "2023-06-01"
KI_MAX_TOKENS = 8000            # höchstens so viele Ausgabe-Tokens je Aufruf
KI_MAX_BYTES = 20_000_000       # Anfrage (mit PDF/Bild als base64)
KI_FELDER = {"model", "max_tokens", "messages", "system", "stop_sequences", "output_config", "thinking", "metadata",
             "tools", "tool_choice", "temperature"}
# Kosten der Cache-Tokens relativ zum Eingabepreis (Schreiben 1,25-fach, Lesen 0,1-fach)
KI_CACHE_SCHREIBEN, KI_CACHE_LESEN = 1.25, 0.1


def _ki_lage(betrieb):
    from django.conf import settings

    lesen = abgleich.einstellung_lesen
    monat = timezone.localdate().strftime("%Y-%m")
    v = lesen(betrieb, f"kiVerbrauch.{monat}", {}) or {}
    try:
        budget = float(lesen(betrieb, "ki.budgetMonat", 0) or 0)
    except (TypeError, ValueError):
        budget = 0.0
    modelle = [m for m in (lesen(betrieb, "ki.modellPost", ""), lesen(betrieb, "ki.modell", "")) if isinstance(m, str) and m]
    preise = lesen(betrieb, "ki.preise", {}) or {}
    verbrauch = {"eur": round(float(v.get("eur") or 0), 4), "aufrufe": int(v.get("aufrufe") or 0)} if isinstance(v, dict) else {"eur": 0.0, "aufrufe": 0}
    schluessel = bool(getattr(settings, "ANTHROPIC_API_KEY", ""))
    return {"monat": monat, "budget": budget, "verbrauch": verbrauch, "modelle": list(dict.fromkeys(modelle)),
            "preise": preise if isinstance(preise, dict) else {}, "schluessel": schluessel}


def ki_kosten(usage, preis):
    """EUR aus ``usage`` der Antwort und dem Preis {ein, aus} in EUR je Mio. Token."""
    u = usage if isinstance(usage, dict) else {}
    n = lambda k: max(int(u.get(k) or 0), 0)  # noqa: E731
    ein = n("input_tokens") + n("cache_creation_input_tokens") * KI_CACHE_SCHREIBEN + n("cache_read_input_tokens") * KI_CACHE_LESEN
    return (ein * float(preis.get("ein") or 0) + n("output_tokens") * float(preis.get("aus") or 0)) / 1_000_000


@require_http_methods(["GET", "POST"])
@api()
def ki(request):
    """GET: {bereit, budgetMonat, verbrauch}. POST: Messages-Anfrage an die Anthropic-API weiterleiten, Antwort 1:1.
    Nur mit Preis-Recht; Schlüssel nur in der Umgebung des Servers; Modell aus der Erlaubt-Liste; Budget vorher geprüft."""
    import requests
    from django.conf import settings
    from django.http import HttpResponse

    if not request.sicht.voll:
        return fehler("KI über den Server nur mit Preisrecht.", 403, code="preise")
    b = request.mitglied.betrieb
    lage = _ki_lage(b)
    erschoepft = lage["budget"] <= 0 or lage["verbrauch"]["eur"] >= lage["budget"]
    if request.method == "GET":
        return JsonResponse({"bereit": lage["schluessel"] and bool(lage["modelle"]) and not erschoepft,
                             "schluessel": lage["schluessel"], "budgetMonat": lage["budget"], "verbrauch": lage["verbrauch"],
                             "monat": lage["monat"], "modelle": lage["modelle"]})
    if not lage["schluessel"]:
        return fehler("Am Server ist kein KI-Schlüssel eingerichtet (ANTHROPIC_API_KEY).", 503, code="kein_schluessel")
    if len(request.body) > KI_MAX_BYTES:
        return fehler(f"Anfrage zu groß (max. {KI_MAX_BYTES // 1_000_000} MB).", 413)
    try:
        anfrage = json.loads(request.body or b"{}")
    except ValueError:
        return fehler("Anfrage ist kein JSON.")
    if not isinstance(anfrage, dict) or not isinstance(anfrage.get("messages"), list) or not anfrage["messages"]:
        return fehler("Anfrage braucht „messages“.")
    fremd = sorted(set(anfrage) - KI_FELDER)
    if fremd:
        return fehler("Nicht erlaubte Felder: " + ", ".join(fremd[:10]))
    modell = anfrage.get("model")
    if modell not in lage["modelle"]:
        return fehler("Modell nicht erlaubt. Erlaubt: " + (", ".join(lage["modelle"]) or "keins eingestellt (ki.modell)"), 400, code="modell")
    preis = lage["preise"].get(modell) or lage["preise"].get("standard")
    if not isinstance(preis, dict) or not (preis.get("ein") or preis.get("aus")):
        return fehler(f"Für {modell} ist kein Preis hinterlegt (ki.preise); ohne Preis lässt sich das Budget nicht prüfen.", 400, code="preis")
    if erschoepft:
        return fehler(f"Das KI-Monatsbudget von {lage['budget']:.2f} € ist ausgeschöpft (verbraucht {lage['verbrauch']['eur']:.2f} €). "
                      "Der Verwalter kann es in den Einstellungen erhöhen.", 402, code="budget", verbrauch=lage["verbrauch"], budgetMonat=lage["budget"])
    try:
        max_tokens = int(anfrage.get("max_tokens") or KI_MAX_TOKENS)
    except (TypeError, ValueError):
        return fehler("max_tokens ist keine Zahl.")
    anfrage["max_tokens"] = max(1, min(max_tokens, KI_MAX_TOKENS))
    try:
        r = requests.post(KI_URL, data=json.dumps(anfrage).encode(), timeout=180, headers={
            "x-api-key": settings.ANTHROPIC_API_KEY, "anthropic-version": KI_VERSION, "content-type": "application/json"})
    except requests.RequestException:
        return fehler("Die KI ist gerade nicht erreichbar. Bitte später erneut versuchen.", 502, code="nicht_erreichbar")
    try:
        daten = r.json()
    except ValueError:
        daten = None
    if isinstance(daten, dict) and isinstance(daten.get("usage"), dict):
        abgleich.ki_buchen(b, lage["monat"], ki_kosten(daten["usage"], preis), benutzer=request.user, geraet=_geraet(request))
    antwort = HttpResponse(r.content, status=r.status_code, content_type=r.headers.get("content-type", "application/json"))
    return antwort


@require_http_methods(["POST"])
@api()
def kundenseite_foto(request):
    """Foto eines gesendeten Kunden-Updates für die Projektseite des Kunden (siehe kundenseite.py)."""
    from .kundenseite import foto_hochladen

    return foto_hochladen(request, _json(request))
