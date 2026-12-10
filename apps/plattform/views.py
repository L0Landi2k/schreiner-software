"""JSON-Schnittstelle der Web-App: /api/v1/...

Anmeldung über Django-Sitzung (Cookie, HttpOnly) plus CSRF-Kopfzeile. Jede Anfrage wird am Server geprüft:
angemeldet, Mitglied eines aktiven Betriebs, Sitzung nicht widerrufen, zweiter Faktor erledigt.
"""
import json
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
            "passwortGesetzt": bool(p.passwort_verschluesselt)}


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
        for feld, key in (("name", "name"), ("server", "server"), ("benutzername", "benutzername"), ("ordner", "ordner")):
            if key in d:
                setattr(p, feld, str(d[key] or "").strip()[:200])
        if "port" in d:
            p.port = int(d["port"] or 993)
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
            return JsonResponse({"postfach": _postfach_json(p), "test": {"ok": ok, "text": text}})
    return JsonResponse({"postfaecher": [_postfach_json(p) for p in b.postfaecher.order_by("name")]})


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
