"""Zusammenführen und Zerlegen des Web-App-Datenstands. Reine Funktionen.

``mischen`` ist die Python-Fassung von ``mischen`` in ``app/js/abgleich.js`` (Drei-Wege-Zusammenführung je Feld),
ergänzt um Verlaufslisten ohne ``id`` (``{zeit, text}``), die als Vereinigung zusammengeführt werden.
``zerlegen``/``zusammensetzen`` entsprechen ``app/js/server.js``.
"""
import json

# Wie in app/js/abgleich.js
LISTEN = [
    "kunden", "projekte", "bestellungen", "rechnungen", "lieferscheine", "post", "termine", "zeiten", "benutzer",
    "rollen", "terminarten", "uhren", "belege", "materialien", "leistungen", "lieferanten", "moebeltypen", "bausteine",
    "textbausteine", "aufgaben", "preisquellen", "preisabrufe", "ordner", "feierabende", "stundenabschluesse",
    "kundenupdates", "checklisten", "inventuren", "abwesenheiten", "wartungen",
]
# Einstellungsobjekte, feldweise als ``_einstellung`` „objekt.feld“ abgelegt (wie OBJEKTE in app/js/abgleich.js;
# ``ki`` nur am Server, siehe SERVER_OBJEKTE in app/js/serverabgleich.js)
OBJEKTE = ["firma", "werte", "texte", "regeln", "outlook", "postRegeln", "datev", "kiVerbrauch", "postStand", "ki"]
# Felder, die nie an den Server gehen (Geheimnisse)
GEHEIME_FELDER = {"ki": {"schluessel"}}
# Verlaufslisten an Mail/Beleg: werden immer vereinigt (nur anhängen), nie überschrieben
VEREINIGEN = {"nachweis": "zeit", "datev": "am"}
EINFACH = ["personen", "status", "materialarten", "leistungsgruppen"]
EINSTELLUNG = "_einstellung"
NUMMER = "_nummer"
LAGERBUCH = "_lagerbuch"
SONDER = {EINSTELLUNG, NUMMER, LAGERBUCH}
# Nie an den Server (Gerätesache oder Geheimnis)
NIE = {"pinHash", "geraet", "version", "geloescht", "stempel", "meta"}


def kanon(x):
    return json.dumps(x, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def gleich(a, b):
    return kanon(a) == kanon(b)


def _obj(x):
    return isinstance(x, dict)


def _mit_ids(a):
    return isinstance(a, list) and a and all(_obj(x) and x.get("id") is not None for x in a)


def _verlauf(a):
    return isinstance(a, list) and a and all(_obj(x) and "id" not in x and "zeit" in x and "text" in x for x in a)


def _nur_texte(a):
    return isinstance(a, list) and all(isinstance(x, str) for x in a) and len(set(a)) == len(a)


_FEHLT = object()


def vereinigung(a, b, zeitfeld="zeit"):
    """Zwei Verlaufslisten ohne id vereinigen: nichts geht verloren, doppelte Einträge einmal, sortiert nach Zeit.
    Gleiche Regeln wie ``vereinigung`` in app/js/abgleich.js."""
    gesehen, out = set(), []
    for x in [*(b if isinstance(b, list) else []), *(a if isinstance(a, list) else [])]:
        k = kanon(x)
        if k not in gesehen:
            gesehen.add(k)
            out.append(x)
    return sorted(out, key=lambda x: str(x.get(zeitfeld) or "") if _obj(x) else "")


def dokumente_mischen(b, l, f, l_gewinnt=True):
    """Dokumente am Projekt (``projekt.dokumente``): je Eintrag über die id, nie aus bloßem Fehlen löschen; der
    Löschvermerk ``geloescht`` gilt vor jeder anderen Änderung. Wie ``dokumenteMischen`` in app/js/abgleich.js."""
    def liste(x):
        return [d for d in x if _obj(d) and d.get("id") is not None] if isinstance(x, list) else []

    bm = {d["id"]: d for d in liste(b)}
    fm = {d["id"]: d for d in liste(f)}
    out, da = [], set()
    for x in liste(l):
        if x["id"] in da:
            continue
        da.add(x["id"])
        y = fm.get(x["id"])
        if y is None:
            out.append(x)
        elif x.get("geloescht") or y.get("geloescht"):
            if x.get("geloescht") and y.get("geloescht"):
                out.append(x if str(x["geloescht"]) <= str(y["geloescht"]) else y)
            else:
                out.append(x if x.get("geloescht") else y)
        else:
            out.append(mischen(bm.get(x["id"], _FEHLT), x, y, l_gewinnt))
    for y in liste(f):
        if y["id"] not in da:
            da.add(y["id"])
            out.append(y)
    return out


def eintraege_vereinen(bestand, eingehend):
    """Listen, an die nur angehängt wird (``rechnung.zahlungen``, ``rechnung.mahnungen``): Vereinigung über die id.
    Aus bloßem Fehlen wird nie auf Löschen geschlossen; gelöscht ist, was den Vermerk ``geloescht`` trägt (der
    frühere gilt). Ein vorhandener Eintrag wird nie überschrieben, nur durch seinen Löschvermerk ersetzt.
    Wie ``eintraegeVereinen`` in app/js/abgleich.js (dort entscheidet bei zwei verschiedenen Fassungen der Inhalt)."""
    def liste(x):
        return [e for e in x if _obj(e) and e.get("id") is not None] if isinstance(x, list) else []

    aus = {}
    for e in [*liste(bestand), *liste(eingehend)]:
        v = aus.get(e["id"])
        if v is None:
            aus[e["id"]] = e
        elif e.get("geloescht") or v.get("geloescht"):
            if e.get("geloescht") and v.get("geloescht"):
                aus[e["id"]] = v if str(v["geloescht"]) <= str(e["geloescht"]) else e
            else:
                aus[e["id"]] = e if e.get("geloescht") else v
    return sorted(aus.values(), key=lambda e: (str(e.get("datum") or ""), str(e.get("zeit") or e.get("geloescht") or ""), str(e["id"])))


def mischen(b, l, f, l_gewinnt=True):
    """b = gemeinsamer Stand, l = eingehende Änderung, f = Stand am Server. Fehlender Wert: ``_FEHLT``/None für b."""
    if gleich(l, f):
        return l
    if b is not _FEHLT and b is not None and gleich(l, b):
        return f
    if b is not _FEHLT and b is not None and gleich(f, b):
        return l
    if _obj(l) and _obj(f):
        bo = b if _obj(b) else {}
        out = {}
        for k in list(dict.fromkeys([*l.keys(), *f.keys()])):
            if k == "_g":
                continue
            lk, fk, bk = l.get(k, _FEHLT), f.get(k, _FEHLT), bo.get(k, _FEHLT)
            if lk is _FEHLT and fk is _FEHLT:
                continue
            if k in VEREINIGEN and all(x is _FEHLT or isinstance(x, list) for x in (lk, fk)):
                out[k] = vereinigung(None if lk is _FEHLT else lk, None if fk is _FEHLT else fk, VEREINIGEN[k])
                continue
            if k == "dokumente" and all(x is _FEHLT or isinstance(x, list) for x in (lk, fk)):
                out[k] = dokumente_mischen(None if bk is _FEHLT else bk, None if lk is _FEHLT else lk, None if fk is _FEHLT else fk, l_gewinnt)
                continue
            if lk is _FEHLT:
                if bk is _FEHLT or not gleich(fk, bk):
                    out[k] = fk
                continue
            if fk is _FEHLT:
                if bk is _FEHLT or not gleich(lk, bk):
                    out[k] = lk
                continue
            out[k] = mischen(bk, lk, fk, l_gewinnt)
        return out
    if isinstance(l, list) and isinstance(f, list) and (_verlauf(l) or _verlauf(f)) and all(
        _obj(x) and "zeit" in x for x in [*l, *f]
    ):
        # Verlauf: nichts geht verloren, neueste zuerst (so führt ihn die Web-App)
        gesehen, out = set(), []
        for x in [*f, *l]:
            k = kanon([x.get("zeit"), x.get("text")])
            if k not in gesehen:
                gesehen.add(k)
                out.append(x)
        return sorted(out, key=lambda x: str(x.get("zeit")), reverse=True)[:200]
    if (_mit_ids(l) or _mit_ids(f)) and isinstance(l, list) and isinstance(f, list) and all(
        _obj(x) and x.get("id") is not None for x in [*l, *f]
    ):
        bm = {x["id"]: x for x in (b if isinstance(b, list) else []) if _obj(x) and "id" in x}
        fm = {x["id"]: x for x in f}
        lm = {x["id"]: x for x in l}

        def behalten(x, alt):
            return alt is None or not gleich(x, alt)

        out = []
        for x in l:
            if x["id"] in fm:
                out.append(mischen(bm.get(x["id"], _FEHLT), x, fm[x["id"]], l_gewinnt))
            elif behalten(x, bm.get(x["id"])):
                out.append(x)
        for i, y in enumerate(f):
            if y["id"] in lm or not behalten(y, bm.get(y["id"])):
                continue
            pos = 0
            for j in range(i - 1, -1, -1):
                k = next((n for n, z in enumerate(out) if z.get("id") == f[j]["id"]), -1)
                if k >= 0:
                    pos = k + 1
                    break
            out.insert(pos, y)
        return out
    if _nur_texte(l) and _nur_texte(f) and (b is _FEHLT or b is None or _nur_texte(b)):
        bs, ls, fs = set(b or []) if b is not _FEHLT else set(), set(l), set(f)
        out = [x for x in l if x in fs or x not in bs]
        out += [x for x in f if x not in ls and x not in bs]
        return out
    return l if l_gewinnt else f


def mischen_datensatz(basis, eingehend, server, eingehend_neuer=True):
    """Datensatz zusammenführen; basis darf None sein (unbekannt)."""
    return mischen(_FEHLT if basis is None else basis, eingehend, server, eingehend_neuer)


def _ist_zahl(v):
    if isinstance(v, bool) or v is None or v == "":
        return False
    try:
        return float(v) == float(v) and abs(float(v)) != float("inf")
    except (TypeError, ValueError):
        return False


def _r3(n):
    r = round(n * 1000) / 1000
    return int(r) if r == int(r) else r


def lager_schon_gebucht(liste, schluessel, eingehend, vorhanden):
    """Kommt eine Buchung zum zweiten Mal an (die Antwort ging verloren, das Gerät schickt sie mit der alten Basis
    noch einmal)? Das Lagerbuch entscheidet: ``eingehend`` = Lagerbuch-Einträge derselben Sendung [(Schlüssel,
    Eintrag)], ``vorhanden`` = Schlüssel, die es am Server schon gibt. Liefert None (nichts davon ist bekannt:
    zusammenführen wie üblich) oder die Mengen, die wirklich noch fehlen: Material → Änderung des Bestands,
    Projekt → {materialId: Änderung der Entnahme}. Wie ``lagerSchonGebucht`` in app/js/abgleich.js."""
    if liste == "materialien":
        meine = [(k, e) for k, e in eingehend if _obj(e) and str(e.get("materialId")) == schluessel]
    elif liste == "projekte":
        meine = [(k, e) for k, e in eingehend if _obj(e) and str(e.get("projektId")) == schluessel and e.get("art") in ("entnahme", "rueckgabe")]
    else:
        return None
    if not any(k in vorhanden for k, _ in meine):
        return None
    neu = [e for k, e in meine if k not in vorhanden and _ist_zahl(e.get("menge"))]
    if liste == "materialien":
        return sum(float(e["menge"]) for e in neu)
    aus = {}
    for e in neu:
        aus[str(e.get("materialId"))] = aus.get(str(e.get("materialId")), 0.0) - float(e["menge"])
    return aus


def lager_mischen(liste, b, l, f, m, zeit="", fehlt=None):
    """Mengen im Lager zusammenführen, wenn zwei Geräte gleichzeitig gebucht haben (wie ``lagerMischen`` in
    app/js/abgleich.js). Material: Bestand = Basis + beide Änderungen; ginge er unter 0, bleibt er bei 0 mit Vermerk
    „Bestand prüfen“. Projekt: ``entnahme`` je Material = Basis + beide Änderungen, ``entnommen`` fällt nie zurück.
    b = gemeinsamer Stand, l/f = eingehend/Server, m = feldweise zusammengeführter Datensatz (wird verändert).
    ``fehlt`` (aus ``lager_schon_gebucht``): Die Sendung ist ganz oder zum Teil schon gebucht – dann gilt der Stand
    am Server plus das, was davon noch fehlt, und nichts wird doppelt gezählt."""
    if not (_obj(l) and _obj(f) and _obj(m)):
        return m
    if fehlt is not None:
        if liste == "materialien" and _ist_zahl(f.get("bestand")) and not isinstance(fehlt, dict):
            m["bestand"] = max(0, _r3(float(f["bestand"]) + fehlt))
        if liste == "projekte" and isinstance(fehlt, dict) and (_obj(l.get("entnahme")) or _obj(f.get("entnahme"))):
            fe = f["entnahme"] if _obj(f.get("entnahme")) else {}
            aus = {k: v for k, v in fe.items()}
            for k, d in fehlt.items():
                aus[k] = max(0, _r3((float(fe[k]) if _ist_zahl(fe.get(k)) else 0.0) + d))
            m["entnahme"] = aus
            if l.get("entnommen") or f.get("entnommen"):
                m["entnommen"] = True
        return m
    if liste == "materialien" and _obj(b) and all(_ist_zahl(s.get("bestand")) for s in (b, l, f)):
        bb, lb, fb = float(b["bestand"]), float(l["bestand"]), float(f["bestand"])
        if lb != bb and fb != bb:
            summe = _r3(lb + fb - bb)
            m["bestand"] = max(0, summe)
            if summe < -0.0005:
                m["bestandPruefen"] = {"zeit": zeit, "wer": "", "text": "Zwei Geräte haben gleichzeitig gebucht: "
                                       + str(-summe).replace(".", ",") + " mehr entnommen, als im Bestand war"}
    if liste == "projekte" and (_obj(l.get("entnahme")) or _obj(f.get("entnahme"))):
        le = l["entnahme"] if _obj(l.get("entnahme")) else {}
        fe = f["entnahme"] if _obj(f.get("entnahme")) else {}
        # Basis ohne Entnahme = bisher 0; nur ältere Aufträge ("entnommen" ohne Mengen) haben keinen gemeinsamen Stand
        be = None
        if _obj(b):
            be = b["entnahme"] if _obj(b.get("entnahme")) else (None if b.get("entnommen") else {})

        def z(v):
            return float(v) if _ist_zahl(v) else 0.0

        aus = {}
        for k in list(dict.fromkeys([*le.keys(), *fe.keys()])):
            lv, fv = z(le.get(k)), z(fe.get(k))
            aus[k] = max(0, _r3(lv + fv - z(be.get(k)))) if be is not None else _r3(max(lv, fv))
        m["entnahme"] = aus
        if l.get("entnommen") or f.get("entnommen"):
            m["entnommen"] = True
    return m


def lagerbuch_schluessel(e):
    return e.get("id") or f"{e.get('datum')}|{e.get('materialId')}|{e.get('menge')}"


def zerlegen(stand):
    """Datenstand der Web-App (teamStand oder Sicherung) → {(liste, schluessel): daten}."""
    out = {}
    for k, v in stand.items():
        if k in NIE or k.startswith("_"):
            continue
        if k in OBJEKTE and _obj(v):
            for feld, wert in v.items():
                if feld not in GEHEIME_FELDER.get(k, ()):
                    out[(EINSTELLUNG, f"{k}.{feld}")] = {"w": wert}
        elif k in EINFACH:
            out[(EINSTELLUNG, k)] = {"w": v}
        elif k == "nummern" and _obj(v):
            for n, wert in v.items():
                out[(NUMMER, n)] = {"w": wert}
        elif k == "lagerbuch" and isinstance(v, list):
            for e in v:
                if _obj(e):
                    out[(LAGERBUCH, lagerbuch_schluessel(e))] = e
        elif isinstance(v, list) and all(_obj(x) and x.get("id") is not None for x in v):
            for x in v:
                d = {a: b for a, b in x.items() if a != "_g"}
                out[(k, str(x["id"]))] = d
    return out
