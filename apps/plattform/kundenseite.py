"""Projektseite für Kunden: Baufortschritt mit Fotos, ohne Anmeldung, nur über einen geheimen Link.

Der Link enthält die Kennung ``projekt.kundenInfo.token`` (128 Bit, in der Web-App erzeugt, app/js/kundeninfo.js).
Gezeigt werden nur Kunden-Updates mit Status „gesendet“ (vom Büro freigegeben) und nur deren Text, Etappe, Datum
und Fotos; keine Preise, keine Adressen, keine anderen Projekte. Fotos lädt das Büro beim Senden hoch
(``POST /api/v1/kundenseite/foto``); gespeichert als ``Datei`` mit Namen ``kundenupdate:<update-id>:<nr>``.
"""
import base64
import binascii
import hashlib
import re

from django.core.files.base import ContentFile
from django.http import FileResponse, Http404, HttpResponse, JsonResponse
from django.template import engines
from django.views.decorators.http import require_GET

from .models import Datei, Datensatz

TOKEN = re.compile(r"^[0-9a-f]{32,64}$")
FOTO_MAX = 6 * 1024 * 1024
FOTO_JE_UPDATE = 10


def dateiname(update_id, nr):
    return f"kundenupdate:{update_id}:{int(nr)}"


def _projekt(token):
    if not TOKEN.match(token or ""):
        raise Http404
    d = Datensatz.objects.filter(liste="projekte", geloescht=False, daten__kundenInfo__token=token).select_related("betrieb").first()
    if not d or not d.betrieb.aktiv or not isinstance(d.daten, dict) or (d.daten.get("kundenInfo") or {}).get("an") is False:
        raise Http404
    return d


def _updates(projekt):
    qs = Datensatz.objects.filter(betrieb=projekt.betrieb, liste="kundenupdates", geloescht=False,
                                  daten__projektId=projekt.schluessel, daten__status="gesendet")
    aus = [x.daten for x in qs if isinstance(x.daten, dict)]
    return sorted(aus, key=lambda u: str((u.get("gesendet") or {}).get("am") or u.get("am") or ""), reverse=True)


def _einstellung(betrieb, schluessel, standard=""):
    d = Datensatz.objects.filter(betrieb=betrieb, liste="_einstellung", schluessel=schluessel, geloescht=False).first()
    w = (d.daten or {}).get("w") if d and isinstance(d.daten, dict) else None
    return w if w not in (None, "") else standard


def _etappen(betrieb):
    e = _einstellung(betrieb, "regeln.kundenUpdates", {})
    return {x.get("id"): x.get("name", "") for x in (e.get("etappen") or []) if isinstance(x, dict)} if isinstance(e, dict) else {}


STANDARD_ETAPPEN = {"start": "Fertigung beginnt", "zuschnitt": "Zuschnitt", "zusammenbau": "Verleimen und Zusammenbau",
                    "oberflaeche": "Oberfläche", "fertig": "Fertig"}

SEITE = engines["django"].from_string("""<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>{{ titel }} · {{ firma }}</title>
<style>
:root { --ink: #1d1a16; --muted: #6f675d; --line: #e6e0d6; --bg: #f6f3ee; --card: #fff; --oak: #9a5b1e; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --ink: #f2eee8; --muted: #a59d92; --line: #3a352f; --bg: #171513; --card: #211e1b; --oak: #d19a5b; } }
* { box-sizing: border-box; } body { margin: 0; font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); }
main { max-width: 720px; margin: 0 auto; padding: 28px 18px 60px; }
header small { color: var(--oak); font-weight: 650; letter-spacing: .06em; text-transform: uppercase; font-size: 12px; }
h1 { margin: 4px 0 6px; font-size: 28px; line-height: 1.2; } header p { margin: 0 0 22px; color: var(--muted); }
.etappen { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 26px; padding: 0; list-style: none; }
.etappen li { padding: 5px 12px; border-radius: 999px; border: 1px solid var(--line); font-size: 13.5px; color: var(--muted); }
.etappen li.an { background: var(--oak); border-color: var(--oak); color: #fff; }
article { background: var(--card); border: 1px solid var(--line); border-radius: 16px; overflow: hidden; margin-bottom: 18px; }
article .text { padding: 16px 18px 18px; } article h2 { margin: 0 0 2px; font-size: 18px; } article time { color: var(--muted); font-size: 13.5px; }
article p { margin: 10px 0 0; white-space: pre-line; } .bilder { display: grid; gap: 2px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
.bilder img { width: 100%; display: block; aspect-ratio: 4 / 3; object-fit: cover; background: var(--line); }
.leer { color: var(--muted); text-align: center; padding: 40px 0; } footer { color: var(--muted); font-size: 13.5px; text-align: center; margin-top: 30px; }
</style></head><body><main>
<header><small>{{ firma }}</small><h1>{{ titel }}</h1><p>So weit sind wir mit Ihrem Auftrag. Neue Bilder kommen hier dazu, sobald es weitergeht.</p></header>
{% if etappen %}<ol class="etappen">{% for e in etappen %}<li{% if e.an %} class="an"{% endif %}>{{ e.name }}</li>{% endfor %}</ol>{% endif %}
{% for u in updates %}<article>{% if u.bilder %}<div class="bilder">{% for b in u.bilder %}<img src="{{ b }}" alt="{{ u.etappe }}" loading="lazy">{% endfor %}</div>{% endif %}
<div class="text"><h2>{{ u.etappe }}</h2><time datetime="{{ u.am }}">{{ u.datum }}</time>{% if u.text %}<p>{{ u.text }}</p>{% endif %}</div></article>
{% empty %}<p class="leer">Noch keine Neuigkeiten. Wir melden uns, sobald es losgeht.</p>{% endfor %}
<footer>{{ firma }}{% if telefon %} · {{ telefon }}{% endif %}</footer>
</main></body></html>""")


def _datum(iso):
    s = str(iso or "")[:10]
    return f"{s[8:10]}.{s[5:7]}.{s[:4]}" if len(s) == 10 else ""


def _sicher(antwort):
    antwort["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    antwort["Referrer-Policy"] = "no-referrer"
    antwort["X-Robots-Tag"] = "noindex, nofollow"
    antwort["X-Content-Type-Options"] = "nosniff"
    antwort["Cache-Control"] = "private, max-age=60"
    return antwort


@require_GET
def seite(request, token):
    p = _projekt(token)
    namen = {**STANDARD_ETAPPEN, **_etappen(p.betrieb)}
    updates = _updates(p)
    dateien = set(Datei.objects.filter(betrieb=p.betrieb, name__startswith="kundenupdate:").values_list("name", flat=True))
    liste = []
    for u in updates:
        uid = str(u.get("id") or "")
        n = len(u.get("fotos") or [])
        bilder = [f"{token}/foto/{uid}/{i}" for i in range(min(n, FOTO_JE_UPDATE)) if dateiname(uid, i) in dateien]
        am = (u.get("gesendet") or {}).get("am") or u.get("am") or ""
        liste.append({"etappe": namen.get(u.get("etappe"), u.get("etappe") or ""), "text": u.get("text") or "", "am": am, "datum": _datum(am), "bilder": bilder})
    # Leiste der Etappen: erreicht = bis zur spätesten gesendeten
    reihe = list((_etappen(p.betrieb) or STANDARD_ETAPPEN).items())
    gesendet = {u.get("etappe") for u in updates}
    letzte = max([i for i, (k, _) in enumerate(reihe) if k in gesendet], default=-1)
    etappen = [{"name": n, "an": i <= letzte} for i, (_, n) in enumerate(reihe)]
    html = SEITE.render({"firma": _einstellung(p.betrieb, "firma.name", p.betrieb.name), "telefon": _einstellung(p.betrieb, "firma.telefon"),
                         "titel": p.daten.get("titel") or "Ihr Auftrag", "updates": liste, "etappen": etappen if updates else []})
    return _sicher(HttpResponse(html))


@require_GET
def foto(request, token, update_id, nr):
    p = _projekt(token)
    if not any(str(u.get("id")) == update_id for u in _updates(p)):
        raise Http404
    d = Datei.objects.filter(betrieb=p.betrieb, name=dateiname(update_id, nr)).first()
    if not d:
        raise Http404
    a = FileResponse(d.inhalt.open("rb"), content_type="image/jpeg")
    a["Cross-Origin-Resource-Policy"] = "same-origin"
    return _sicher(a)


def foto_hochladen(request, daten):
    """Foto eines Kunden-Updates ablegen (nur Rollen mit Preisrecht, d. h. das Büro). daten: {updateId, nr, inhalt (Base64 JPEG)}."""
    from .views import fehler

    if not request.sicht.voll:
        return fehler("Fotos für die Kundenseite lädt das Büro hoch", 403)
    uid, nr = str(daten.get("updateId") or ""), daten.get("nr")
    if not isinstance(nr, int) or not 0 <= nr < FOTO_JE_UPDATE or not re.match(r"^[A-Za-z0-9_-]{1,60}$", uid):
        return fehler("Ungültige Angaben")
    if not Datensatz.objects.filter(betrieb=request.mitglied.betrieb, liste="kundenupdates", schluessel=uid, geloescht=False).exists():
        return fehler("Dieses Kunden-Update kennt der Server noch nicht. Bitte zuerst abgleichen.", 409)
    try:
        roh = base64.b64decode(str(daten.get("inhalt") or ""), validate=True)
    except (binascii.Error, ValueError):
        return fehler("Foto nicht lesbar")
    if not roh.startswith(b"\xff\xd8\xff") or len(roh) > FOTO_MAX:
        return fehler("Nur JPEG-Fotos bis 6 MB")
    name = dateiname(uid, nr)
    alt = Datei.objects.filter(betrieb=request.mitglied.betrieb, name=name).first()
    sha = hashlib.sha256(roh).hexdigest()
    if alt and alt.sha == sha:
        return JsonResponse({"ok": True, "id": alt.pk})
    if alt:
        alt.delete()
    d = Datei(betrieb=request.mitglied.betrieb, name=name, typ="image/jpeg", groesse=len(roh), sha=sha, nur_preise=False)
    d.inhalt.save(f"{uid}-{nr}.jpg", ContentFile(roh), save=True)
    return JsonResponse({"ok": True, "id": d.pk})
