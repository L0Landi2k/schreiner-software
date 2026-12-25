"""Projektseite für Kunden: Baufortschritt mit Fotos, ohne Anmeldung, nur über einen geheimen Link.

Der Link enthält die Kennung ``projekt.kundenInfo.token`` (128 Bit, in der Web-App erzeugt, app/js/kundeninfo.js).
Gezeigt werden nur Kunden-Updates mit Status „gesendet“ (vom Büro freigegeben) und nur deren Text, Etappe, Datum
und Fotos; keine Preise, keine Adressen des Kunden, keine anderen Projekte. Die Fotos laden die Geräte ohnehin zum
Server (``Datei.kennung = "foto:<id>"``, siehe ``views.ablage``); ausgeliefert wird hier nur ein Foto, das an einem
gesendeten Update dieses Projekts hängt.
"""
import re

from django.http import FileResponse, Http404, HttpResponse
from django.template import engines
from django.views.decorators.http import require_GET

from .models import Datei, Datensatz

TOKEN = re.compile(r"^[0-9a-f]{32,64}$")
FOTO_JE_UPDATE = 10
BILD_TYPEN = {"image/jpeg", "image/png", "image/webp", "image/gif"}


def _projekt(token):
    if not TOKEN.match(token or ""):
        raise Http404
    d = Datensatz.objects.filter(liste="projekte", geloescht=False, daten__kundenInfo__token=token).select_related("betrieb").first()
    if not d or not d.betrieb.aktiv or not isinstance(d.daten, dict) or (d.daten.get("kundenInfo") or {}).get("an") is False:
        raise Http404
    regel = _einstellung(d.betrieb, "regeln.kundenUpdates", {})
    if isinstance(regel, dict) and regel.get("aktiv") is False:
        raise Http404  # Betrieb hat Kunden-Updates abgeschaltet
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
.leer { color: var(--muted); text-align: center; padding: 40px 0; } footer { color: var(--muted); font-size: 13.5px; text-align: center; margin-top: 30px; line-height: 1.7; }
footer a { color: var(--oak); } footer small { font-size: 12px; }
</style></head><body><main>
<header><small>{{ firma }}</small><h1>{{ titel }}</h1><p>So weit sind wir mit Ihrem Auftrag. Neue Bilder kommen hier dazu, sobald es weitergeht.</p></header>
{% if etappen %}<ol class="etappen">{% for e in etappen %}<li{% if e.an %} class="an"{% endif %}>{{ e.name }}</li>{% endfor %}</ol>{% endif %}
{% for u in updates %}<article>{% if u.bilder %}<div class="bilder">{% for b in u.bilder %}<img src="{{ b }}" alt="{{ u.etappe }}" loading="lazy">{% endfor %}</div>{% endif %}
<div class="text"><h2>{{ u.etappe }}</h2><time datetime="{{ u.am }}">{{ u.datum }}</time>{% if u.text %}<p>{{ u.text }}</p>{% endif %}</div></article>
{% empty %}<p class="leer">Noch keine Neuigkeiten. Wir melden uns, sobald es losgeht.</p>{% endfor %}
<footer><b>{{ firma }}</b>{% if anschrift %}<br>{{ anschrift }}{% endif %}{% if telefon or email %}<br>{{ telefon }}{% if telefon and email %} · {% endif %}{{ email }}{% endif %}
{% if web %}<br><a href="{{ web }}" rel="noopener">Website, Impressum und Datenschutz</a>{% endif %}
<br><small>Diese Seite ist nur über den Link aus unserer Mail erreichbar und wird nicht in Suchmaschinen aufgenommen.</small></footer>
</main></body></html>""")


def _fotos(u):
    return [f for f in (u.get("fotos") or [])[:FOTO_JE_UPDATE] if isinstance(f, str) and f.startswith("foto:")]


def _gross(text):
    """Etappentexte beginnen nach der Anrede der Mail klein („ein kurzer Blick …“); auf der Seite groß."""
    t = text.strip()
    return t[:1].upper() + t[1:] if t else t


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
    refs = [f for u in updates for f in _fotos(u)]
    da = set(Datei.objects.filter(betrieb=p.betrieb, kennung__in=refs, typ__in=BILD_TYPEN).values_list("kennung", flat=True)) if refs else set()
    liste = []
    for u in updates:
        uid = str(u.get("id") or "")
        bilder = [f"{token}/foto/{uid}/{i}" for i, f in enumerate(_fotos(u)) if f in da]
        am = (u.get("gesendet") or {}).get("am") or u.get("am") or ""
        name = u.get("etappeName") or namen.get(u.get("etappe")) or "Neues aus der Werkstatt"
        liste.append({"etappe": name, "text": _gross(u.get("text") or ""), "am": am, "datum": _datum(am), "bilder": bilder})
    # Leiste der Etappen: erreicht = bis zur spätesten gesendeten
    reihe = list((_etappen(p.betrieb) or STANDARD_ETAPPEN).items())
    gesendet = {u.get("etappe") for u in updates}
    letzte = max([i for i, (k, _) in enumerate(reihe) if k in gesendet], default=-1)
    etappen = [{"name": n, "an": i <= letzte} for i, (_, n) in enumerate(reihe)]
    e = lambda k: str(_einstellung(p.betrieb, "firma." + k) or "").strip()
    web = e("web")
    html = SEITE.render({"firma": e("name") or p.betrieb.name, "telefon": e("telefon"), "email": e("email"),
                         "anschrift": ", ".join(x for x in [e("strasse"), " ".join(x for x in [e("plz"), e("ort")] if x)] if x),
                         "web": web if web.startswith("http") else ("https://" + web if web else ""),
                         "titel": p.daten.get("titel") or "Ihr Auftrag", "updates": liste, "etappen": etappen if updates else []})
    return _sicher(HttpResponse(html))


@require_GET
def foto(request, token, update_id, nr):
    p = _projekt(token)
    u = next((x for x in _updates(p) if str(x.get("id")) == update_id), None)
    fotos = _fotos(u) if u else []
    if not 0 <= nr < len(fotos):
        raise Http404
    d = Datei.objects.filter(betrieb=p.betrieb, kennung=fotos[nr], typ__in=BILD_TYPEN).first()
    if not d:
        raise Http404
    a = FileResponse(d.inhalt.open("rb"), content_type=d.typ)
    a["Cross-Origin-Resource-Policy"] = "same-origin"
    return _sicher(a)
