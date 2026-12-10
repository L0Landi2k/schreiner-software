"""Preisdaten der Lieferanten lesen und auf die Materialien der Web-App anwenden.

Python-Gegenstück zu app/js/preise.js mit denselben Regeln. Gemeinsame Fälle für beide Seiten:
app/tests/daten/faelle.json. Reine Funktionen ohne Django-Modelle, damit der Server sie im
Lieferanten-Eingang und beim Abruf nach Zeitplan nutzt.

Zwischenformat je Artikel (dict): artnr, name, einheit, preis, preiseinheit, rabatt, ean, hersteller,
herstellerArtnr, warengruppe, rabattgruppe, preisart ("netto" | "liste"), pruefen (Grund oder "").
Materialien sind die Datensätze der Web-App-Liste "materialien".

Grundsatz: lieber einmal zu oft "pruefen" als ein falscher Preis. automatisch_anwenden übernimmt nur
Zeilen mit Status "geaendert" und nur, wenn die Datei-Art der Quelle schon einmal von einem Menschen
bestätigt wurde (quelle["geprueft"] == quelle_signatur(liste)).
"""

from __future__ import annotations

import json
import math
import re
from datetime import date

NAN = float("nan")


def _ok(n) -> bool:
    return isinstance(n, (int, float)) and not isinstance(n, bool) and math.isfinite(n)


def _runden(n: float, stellen: int) -> float:
    """Wie Math.round in JavaScript (x,5 rundet nach oben), damit beide Seiten gleich rechnen."""
    f = 10 ** stellen
    return math.floor(n * f + 0.5) / f


# ---------- Zahlen und Einheiten ----------

def zahl_lesen(s, dezimalpunkt: bool = False) -> float:
    if _ok(s):
        return float(s)
    if isinstance(s, (int, float)) and not isinstance(s, bool):
        return NAN
    t = re.sub(r"\s|€|EUR", "", str("" if s is None else s), flags=re.I)
    if not t:
        return NAN
    if "," in t and "." in t:
        t = t.replace(".", "").replace(",", ".") if t.rfind(",") > t.rfind(".") else t.replace(",", "")
    elif "," in t:
        if t.count(",") > 1:
            return NAN
        t = t.replace(",", ".")
    elif not dezimalpunkt and re.fullmatch(r"-?\d{1,3}(\.\d{3})+", t):
        t = t.replace(".", "")
    if not re.fullmatch(r"-?\d+(\.\d+)?", t):
        return NAN
    return float(t)


def zahl_mehrdeutig(s) -> bool:
    return isinstance(s, str) and bool(re.fullmatch(r"\s*-?\d{1,3}\.\d{3}\s*", s))


def wert(v, standard):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return standard
    return n if v != "" and math.isfinite(n) else standard


EINHEITEN = [
    ("m²", ["m2", "m²", "qm", "mtk", "quadratmeter"]),
    ("lfm", ["m", "lfm", "lfdm", "mtr", "meter", "lm", "lfd. m", "lfd.m"]),
    ("Stk", ["stk", "st", "stück", "stueck", "c62", "pce", "pc", "pcs", "ea", "h87"]),
    ("Platte", ["platte", "pl", "tafel", "tfl"]),
    ("m³", ["m3", "m³", "cbm", "mtq"]),
    ("kg", ["kg", "kgm"]),
    ("l", ["l", "ltr", "liter"]),
    ("Set", ["set", "satz", "sa", "garn", "garnitur"]),
    ("Paar", ["paar", "pr"]),
    ("Pak", ["pak", "pk", "pck", "paket", "karton", "ktn", "vpe", "rolle", "ro", "rol"]),
]


def einheit_norm(e) -> str:
    t = str(e if e is not None else "").strip().lower()
    t = t[:-1] if t.endswith(".") else t
    if not t:
        return ""
    for norm, namen in EINHEITEN:
        if t in namen:
            return norm
    return str(e).strip()


def _artikel(**kw) -> dict:
    a = {"artnr": "", "name": "", "einheit": "", "preis": NAN, "preiseinheit": 1, "rabatt": 0, "ean": "", "hersteller": "",
         "herstellerArtnr": "", "warengruppe": "", "rabattgruppe": "", "preisart": "netto", "pruefen": ""}
    a.update(kw)
    return a


def _merke(a: dict, grund: str) -> None:
    if grund and not a["pruefen"]:
        a["pruefen"] = grund


def _liste(format, artikel, version="", ersteller="", geloescht=None, fehler=None, **extra) -> dict:
    return {"format": format, "version": version, "ersteller": ersteller, "artikel": artikel, "geloescht": geloescht or [], "fehler": fehler or [], **extra}


def _zeilen(text: str) -> list[str]:
    return [z[:-1] if z.endswith("\r") else z for z in str(text).lstrip("﻿").split("\n")]


# ---------- Datanorm 4 / 5 (Feldpositionen wie in preise.js, je Quelle überschreibbar) ----------

DATANORM_LAYOUT = {
    "A": {"verarbeitung": 1, "artnr": 2, "kurztext1": 4, "kurztext2": 5, "preiskennzeichen": 6, "preiseinheit": 7, "einheit": 8, "preis": 9, "rabattgruppe": 10, "warengruppe": 11},
    "B": {"verarbeitung": 1, "artnr": 2, "ean": 9},
    "P": {"start": 2, "block": 7, "artnr": 0, "preiskennzeichen": 1, "preis": 2, "rabattkennzeichen": 3, "rabatt1": 4},
}


def _f(felder, i) -> str:
    return felder[i].strip() if i is not None and 0 <= i < len(felder) else ""


def _dn_preis(roh, version):
    t = str(roh or "").strip()
    if not t:
        return NAN
    if version >= 5 or re.search(r"[.,]", t):
        return zahl_lesen(t, True)
    return int(t) / 100 if re.fullmatch(r"\d+", t) else NAN


def _dn_preiseinheit(roh, version):
    t = str(roh or "").strip()
    if not t:
        return 1
    if not re.fullmatch(r"\d+", t):
        return NAN
    n = int(t)
    if version < 5 and n <= 3:
        return 10 ** n
    return n if n > 0 else 1


def _dn_preisart(k):
    return "liste" if str(k or "").strip() == "1" else "netto"


def datanorm_lesen(text: str, layout: dict | None = None, version_vorgabe: int = 0) -> dict:
    L = {k: {**DATANORM_LAYOUT[k], **((layout or {}).get(k) or {})} for k in DATANORM_LAYOUT}
    zeilen = _zeilen(text)
    version, version_erkannt, ersteller = 4, False, ""
    vz = next((z for z in zeilen if z.startswith("V")), None)
    if vz is not None:
        f = vz.split(";")
        if len(f) > 3:
            ersteller = _f(f, 2)
            if any(re.fullmatch(r"0?5\d?|5\.\d", x.strip()) for x in f):
                version = 5
            version_erkannt = True
        else:
            ersteller = re.sub(r"\s+", " ", vz[1:]).strip()[:80]
            version_erkannt = bool(re.search(r" 04|04(EUR|DEM)\s*$", vz))
    if version_vorgabe:
        version, version_erkannt = int(version_vorgabe), True
    art: dict[str, dict] = {}
    mit_a, geloescht, fehler = set(), [], []

    def hole(nr):
        return art.setdefault(nr, _artikel(artnr=nr))

    for i, z in enumerate(zeilen):
        if not z.strip() or z[0] == "V":
            continue
        satz, f = z[0], z.split(";")
        if satz == "A":
            A = L["A"]
            nr = _f(f, A["artnr"])
            if not nr:
                fehler.append(f"Zeile {i + 1}: A-Satz ohne Artikelnummer")
                continue
            if _f(f, A["verarbeitung"]).upper() == "L":
                geloescht.append(nr)
                continue
            a = hole(nr)
            mit_a.add(nr)
            a["name"] = " ".join(x for x in (_f(f, A["kurztext1"]), _f(f, A["kurztext2"])) if x)
            a["preis"] = _dn_preis(_f(f, A["preis"]), version)
            pe = _dn_preiseinheit(_f(f, A["preiseinheit"]), version)
            if not _ok(pe):
                pe = 1
                _merke(a, "Preiseinheit unlesbar")
            a["preiseinheit"] = pe
            a["einheit"] = einheit_norm(_f(f, A["einheit"]))
            a["preisart"] = _dn_preisart(_f(f, A["preiskennzeichen"]))
            a["rabattgruppe"] = _f(f, A["rabattgruppe"])
            a["warengruppe"] = _f(f, A["warengruppe"])
        elif satz == "B":
            B = L["B"]
            nr = _f(f, B["artnr"])
            if not nr:
                continue
            if _f(f, B["verarbeitung"]).upper() == "L":
                geloescht.append(nr)
                continue
            a = hole(nr)
            for k in ("ean", "hersteller", "herstellerArtnr"):
                if k in B and _f(f, B[k]):
                    a[k] = _f(f, B[k])
        elif satz == "P":
            P = L["P"]
            s = P["start"]
            while s + P["preis"] < len(f):
                nr = _f(f, s + P["artnr"])
                if nr:
                    a = hole(nr)
                    p = _dn_preis(_f(f, s + P["preis"]), version)
                    if _ok(p):
                        a["preis"] = p
                    else:
                        _merke(a, "Preis im P-Satz unlesbar")
                    a["preisart"] = _dn_preisart(_f(f, s + P["preiskennzeichen"]))
                    kz, rab_roh = _f(f, s + P["rabattkennzeichen"]), _f(f, s + P["rabatt1"])
                    if rab_roh:
                        rab = int(rab_roh) / 100 if version < 5 and re.fullmatch(r"\d+", rab_roh) else zahl_lesen(rab_roh, True)
                        if _ok(rab) and rab > 0:
                            a["rabatt"] = rab
                        elif not _ok(rab):
                            _merke(a, "Rabatt unlesbar")
                    if kz and kz != "1" and rab_roh:
                        _merke(a, f"Rabattkennzeichen {kz} (kein Prozent-Rabatt)")
                s += P["block"]
    artikel = list(art.values())
    for a in artikel:
        if a["artnr"] not in mit_a:
            _merke(a, "nur Preisänderung, Einheit/Preiseinheit nicht in der Datei")
    return _liste("datanorm", artikel, version, ersteller, geloescht, fehler, versionErkannt=version_erkannt)


# ---------- BMEcat ----------

PREISARTEN = ["net_customer", "net_customer_exp", "net_list", "gros_list", "nrp"]


def _xml_text(s: str) -> str:
    s = re.sub(r"<!\[CDATA\[([\s\S]*?)\]\]>", r"\1", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&apos;", "'")
    s = re.sub(r"&#x([0-9a-fA-F]+);", lambda m: chr(int(m.group(1), 16)), s)
    s = re.sub(r"&#(\d+);", lambda m: chr(int(m.group(1))), s)
    return s.replace("&amp;", "&").strip()


def _tag(xml: str, name: str) -> str:
    m = re.search(rf"<{name}(?:\s[^>]*)?>([\s\S]*?)</{name}>", xml, re.I)
    return _xml_text(m.group(1)) if m else ""


def bmecat_lesen(xml: str) -> dict:
    text = re.sub(r"<(/?)[A-Za-z_][\w.-]*:", r"<\1", str(xml))
    fehler = [] if re.search(r"<BMECAT", text, re.I) else ["Keine BMEcat-Datei (BMECAT-Element fehlt)."]
    artikel = []
    for mb in re.finditer(r"<(ARTICLE|PRODUCT)(?:\s[^>]*)?>[\s\S]*?</\1>", text, re.I):
        b = mb.group(0)
        artnr = _tag(b, "SUPPLIER_PID") or _tag(b, "SUPPLIER_AID")
        if not artnr:
            continue
        preise = []
        for m in re.finditer(r"<(?:ARTICLE_|PRODUCT_)PRICE\s[^>]*price_type=\"([^\"]+)\"[^>]*>([\s\S]*?)</(?:ARTICLE_|PRODUCT_)PRICE>", b, re.I):
            faktor, ab = zahl_lesen(_tag(m.group(2), "PRICE_FACTOR"), True), zahl_lesen(_tag(m.group(2), "LOWER_BOUND"), True)
            betrag = zahl_lesen(_tag(m.group(2), "PRICE_AMOUNT"), True) * (faktor if _ok(faktor) else 1)
            if _ok(betrag):
                preise.append({"typ": m.group(1).lower(), "betrag": betrag, "menge": zahl_lesen(_tag(m.group(2), "PRICE_QUANTITY"), True),
                               "ab": ab if _ok(ab) else 1, "waehrung": _tag(m.group(2), "PRICE_CURRENCY").upper()})
        preise.sort(key=lambda x: (PREISARTEN.index(x["typ"]) if x["typ"] in PREISARTEN else 98, x["ab"]))
        p = preise[0] if preise else None
        ean = _tag(b, "EAN")
        if not ean:
            m = re.search(r"<INTERNATIONAL_PID[^>]*type=\"(?:gtin|ean)\"[^>]*>([^<]*)<", b, re.I)
            ean = m.group(1).strip() if m else ""
        a = _artikel(artnr=artnr, name=_tag(b, "DESCRIPTION_SHORT"), einheit=einheit_norm(_tag(b, "ORDER_UNIT")),
                     preis=p["betrag"] if p else NAN, preiseinheit=p["menge"] if p and _ok(p["menge"]) and p["menge"] > 0 else 1,
                     ean=ean, hersteller=_tag(b, "MANUFACTURER_NAME"), herstellerArtnr=_tag(b, "MANUFACTURER_PID") or _tag(b, "MANUFACTURER_AID"),
                     warengruppe=_tag(b, "CATALOG_GROUP_ID"), preisart="netto" if p and p["typ"].startswith("net_customer") else "liste")
        if p and not p["typ"].startswith("net"):
            _merke(a, f"Preisart {p['typ']} (Brutto- oder Richtpreis)")
        if p and p["waehrung"] and p["waehrung"] != "EUR":
            _merke(a, f"Währung {p['waehrung']}")
        if p and sum(1 for x in preise if x["typ"] == p["typ"]) > 1:
            _merke(a, "Staffelpreise, kleinste Staffel genommen")
        artikel.append(a)
    v = re.search(r"<BMECAT[^>]*version=\"([^\"]+)\"", text, re.I)
    return _liste("bmecat", artikel, v.group(1) if v else "", _tag(text, "SUPPLIER_NAME"), fehler=fehler)


# ---------- CSV / Excel ----------

PREIS_SPALTEN = {
    "artnr": ["artikelnummer", "artikelnr", "art-nr", "artnr", "art nr", "artikel-nr", "artikel nr", "bestellnummer", "bestellnr", "sachnummer", "materialnummer", "sku", "supplier_pid", "supplier_aid", "nummer"],
    "name": ["bezeichnung", "artikelbezeichnung", "kurztext", "beschreibung", "artikel", "text", "name", "produkt", "description_short"],
    "preis": ["ihr preis", "kundenpreis", "nettopreis", "einkaufspreis", "ek-preis", "ek", "preis netto", "netto", "netto eur", "nettopreis eur", "preis", "price", "price_amount", "listenpreis", "bruttopreis"],
    "einheit": ["mengeneinheit", "einheit", "me", "abrechnungseinheit", "bestelleinheit", "order_unit", "unit"],
    "preiseinheit": ["preiseinheit", "pe", "preis je", "preis pro", "preisbasis", "price_quantity"],
    "rabatt": ["rabatt", "rabatt %", "rabatt in %", "nachlass"],
    "ean": ["ean", "gtin", "ean-code", "barcode"],
    "hersteller": ["hersteller", "marke", "manufacturer_name"],
    "herstellerArtnr": ["herstellernummer", "hersteller-artikelnummer", "hersteller artnr", "manufacturer_pid"],
    "warengruppe": ["warengruppe", "produktgruppe", "kategorie", "gruppe"],
    "abMenge": ["ab menge", "staffel", "ab", "mindestmenge", "lower_bound"],
}
NUR_GENAU = {"preis", "ek", "ab", "pe", "me", "text", "name", "artikel", "gruppe", "nummer", "netto", "unit", "price"}


def _kopf_norm(s) -> str:
    s = re.sub(r"[.:]", "", str(s or "").lower())
    return re.sub(r"\s+", " ", re.sub(r"[_()]", " ", s)).strip()


def _ist_preis_spalte(k: str) -> bool:
    return bool(re.search(r"preis|netto|^ek\b|price|^liste|brutto", k)) and not re.search(r"preis ?(je|pro|basis|einheit)|^pe$|price quantity|waehrung|währung", k)


def preis_spalten_erkennen(kopf) -> dict:
    k = [_kopf_norm(x) for x in kopf]
    out, belegt = {}, set()
    for feld, namen in PREIS_SPALTEN.items():
        for roh in namen:
            n = _kopf_norm(roh)
            i = next((j for j, x in enumerate(k) if j not in belegt and x == n), -1)
            if i < 0 and n not in NUR_GENAU and len(n) > 3:
                i = next((j for j, x in enumerate(k) if j not in belegt and x.startswith(n) and (feld != "preis" or _ist_preis_spalte(x))), -1)
            if i >= 0:
                out[feld] = i
                belegt.add(i)
                break
    return out


def csv_text_lesen(text: str) -> list[list[str]]:
    """Wie csvLesen in app/js/tabelle.js: Trenner aus der ersten Zeile, Anführungszeichen nur am Feldanfang."""
    text = str(text).lstrip("﻿")
    erste = text.split("\n", 1)[0]
    trenner = ";" if erste.count(";") >= erste.count(",") else ","
    zeilen, zeile, feld, in_quote, i = [], [], "", False, 0
    while i < len(text):
        c = text[i]
        if in_quote:
            if c == '"':
                if i + 1 < len(text) and text[i + 1] == '"':
                    feld += '"'
                    i += 1
                else:
                    in_quote = False
            else:
                feld += c
        elif c == '"' and feld == "":
            in_quote = True
        elif c == trenner:
            zeile.append(feld)
            feld = ""
        elif c in "\r\n":
            if c == "\r" and i + 1 < len(text) and text[i + 1] == "\n":
                i += 1
            zeile.append(feld)
            feld = ""
            if any(x != "" for x in zeile):
                zeilen.append(zeile)
            zeile = []
        else:
            feld += c
        i += 1
    zeile.append(feld)
    if any(x != "" for x in zeile):
        zeilen.append(zeile)
    return zeilen


def csv_preise_lesen(zeilen, zuordnung: dict | None = None, preisart: str = "netto", dezimalpunkt: bool = False) -> dict:
    kopf, rest = (list(zeilen[0]), zeilen[1:]) if zeilen else ([], [])
    spalten = preis_spalten_erkennen(kopf)
    for feld, ueberschrift in (zuordnung or {}).items():
        if ueberschrift == "":
            spalten.pop(feld, None)
            continue
        i = next((i for i, k in enumerate(kopf) if _kopf_norm(k) == _kopf_norm(ueberschrift)), -1)
        if i >= 0:
            for f2 in [f2 for f2, j in spalten.items() if j == i and f2 != feld]:
                del spalten[f2]
            spalten[feld] = i
    fehler = []
    if "artnr" not in spalten:
        fehler.append("Keine Spalte für die Artikelnummer gefunden.")
    if "preis" not in spalten:
        fehler.append("Keine Spalte für den Preis gefunden.")
    preis_spalten = [k for k in map(_kopf_norm, kopf) if _ist_preis_spalte(k)]

    def hole(r, f):
        i = spalten.get(f)
        return str(r[i]).strip() if i is not None and i < len(r) and r[i] is not None else ""

    listenpreis = preisart == "liste" or ("preis" in spalten and bool(re.search(r"liste|brutto", _kopf_norm(kopf[spalten["preis"]]))))
    artikel = []
    if not fehler:
        for r in rest:
            pe_roh, preis_roh, rab_roh = hole(r, "preiseinheit"), hole(r, "preis"), hole(r, "rabatt")
            a = _artikel(artnr=hole(r, "artnr"), name=hole(r, "name"), einheit=einheit_norm(hole(r, "einheit")), preis=zahl_lesen(preis_roh, dezimalpunkt),
                         ean=hole(r, "ean"), hersteller=hole(r, "hersteller"), herstellerArtnr=hole(r, "herstellerArtnr"),
                         warengruppe=hole(r, "warengruppe"), preisart="liste" if listenpreis else "netto")
            if pe_roh:
                m = re.fullmatch(r"\s*(\d+(?:[.,]\d+)?)\s*[A-Za-zäöüÄÖÜ²³.]*\s*", pe_roh)
                pe = zahl_lesen(m.group(1), dezimalpunkt) if m else NAN
                if _ok(pe) and pe > 0:
                    a["preiseinheit"] = pe
                else:
                    _merke(a, f"Preiseinheit „{pe_roh}“ unlesbar")
            if rab_roh:
                rab = zahl_lesen(rab_roh.replace("%", ""), dezimalpunkt)
                if _ok(rab):
                    a["rabatt"] = rab
                else:
                    _merke(a, "Rabatt unlesbar")
            if not dezimalpunkt and zahl_mehrdeutig(preis_roh):
                _merke(a, f"Zahl „{preis_roh}“ mehrdeutig (Punkt als Tausender oder Komma?)")
            ab = zahl_lesen(hole(r, "abMenge"), dezimalpunkt)
            if hole(r, "abMenge") and _ok(ab) and ab > 1:
                _merke(a, "Staffelpreis (ab Menge)")
            if a["artnr"]:
                artikel.append(a)
    return _liste("csv", artikel, fehler=fehler, spalten={f: kopf[i] for f, i in spalten.items()}, kopf=kopf, mehrerePreisspalten=len(preis_spalten) > 1)


# ---------- JSON (Eingang über die Server-Schnittstelle) ----------

def json_preise_lesen(text) -> dict:
    def leer(f):
        return _liste("json", [], fehler=[f])

    try:
        d = json.loads(text) if isinstance(text, (str, bytes, bytearray)) else text
    except ValueError:
        return leer("Kein gültiges JSON.")
    liste = d if isinstance(d, list) else d.get("artikel") if isinstance(d, dict) else None
    if not isinstance(liste, list):
        return leer("JSON ohne Liste „artikel“.")

    def s(v):
        return "" if v is None else str(v).strip()

    artikel = []
    for a in liste:
        if not isinstance(a, dict):
            continue
        pe, rab = zahl_lesen(a.get("preiseinheit"), True), zahl_lesen(a.get("rabatt"), True)
        x = _artikel(artnr=s(a.get("artnr") if a.get("artnr") is not None else a.get("artikelnummer")),
                     name=s(a.get("name") if a.get("name") is not None else a.get("bezeichnung")), einheit=einheit_norm(a.get("einheit")),
                     preis=zahl_lesen(a.get("preis"), True), preiseinheit=pe if _ok(pe) and pe > 0 else 1, rabatt=rab if _ok(rab) else 0,
                     ean=s(a.get("ean")), hersteller=s(a.get("hersteller")), herstellerArtnr=s(a.get("herstellerArtnr")),
                     warengruppe=s(a.get("warengruppe")), rabattgruppe=s(a.get("rabattgruppe")), preisart="liste" if a.get("preisart") == "liste" else "netto")
        if a.get("preiseinheit") not in (None, "") and not (_ok(pe) and pe > 0):
            _merke(x, "Preiseinheit unlesbar")
        if x["artnr"]:
            artikel.append(x)
    meta = d if isinstance(d, dict) else {}
    gel = meta.get("geloescht")
    return _liste("json", artikel, s(meta.get("version")), s(meta.get("lieferant")), [s(x) for x in gel] if isinstance(gel, list) else [])


def format_erkennen(text: str, dateiname: str = "") -> str:
    t = str(text).lstrip("﻿").lstrip()
    if re.search(r"\.xml$", dateiname or "", re.I) or t.startswith("<"):
        return "bmecat"
    if t.startswith("{") or t.startswith("["):
        return "json"
    erste = [z for z in t.split("\n")[:20] if z.strip()]
    dn = sum(1 for z in erste if re.match(r"[ABPTV][;\s]", z) and len(z.split(";")) >= 4)
    if re.match(r"V[ ;]", t) or (erste and dn / len(erste) >= 0.8):
        return "datanorm"
    return "csv"


def preisliste_lesen(text: str = "", zeilen=None, dateiname: str = "", format: str = "auto", quelle: dict | None = None, excel: bool = False) -> dict:
    q = quelle or {}
    f = format if format and format != "auto" else (q.get("format") if q.get("format") not in (None, "", "auto") else None)
    f = f or ("csv" if zeilen is not None else format_erkennen(text, dateiname))
    if f == "datanorm":
        return datanorm_lesen(text, q.get("layout"), int(q.get("datanormVersion") or 0))
    if f == "bmecat":
        return bmecat_lesen(text)
    if f == "json":
        return json_preise_lesen(text)
    return csv_preise_lesen(zeilen if zeilen is not None else csv_text_lesen(text), q.get("zuordnung") or {}, q.get("preisart") or "netto", excel)


# ---------- Umrechnen und Abgleich ----------

def netto_je_einheit(a: dict, material: dict, quelle: dict | None = None) -> dict:
    q = quelle or {}
    if not _ok(a.get("preis")) or a["preis"] < 0:
        return {"grund": "kein Preis"}
    rabatt = 0.0
    if a.get("preisart") == "liste":
        rg = q.get("rabattgruppen") or {}
        if a.get("rabattgruppe") and a["rabattgruppe"] in rg:
            rabatt = wert(rg[a["rabattgruppe"]], 0)
        else:
            rabatt = a.get("rabatt") or wert(q.get("rabatt"), 0)
        if not rabatt > 0:
            return {"grund": "Listenpreis ohne hinterlegten Rabatt"}
    netto = a["preis"] * (1 - rabatt / 100) / (a.get("preiseinheit") or 1)
    me, um, le = material.get("einheit"), wert(material.get("umrechnung"), 0), material.get("liefereinheit") or ""
    fl = wert(material.get("formatL"), 0) * wert(material.get("formatB"), 0) / 1e6
    ae = a.get("einheit") or ""
    rab_hinweis = f"abzüglich {rabatt:g} %" if rabatt else ""
    if not ae:
        if um > 0 or (me == "m²" and fl > 0):
            return {"grund": "Einheit fehlt in der Datei"}
        return {"preis": _runden(netto, 4), "hinweis": rab_hinweis}
    if um > 0 and ae != me:
        if not le:
            return {"grund": f"Liefereinheit beim Material eintragen (Datei: {ae})"}
        if le != ae:
            return {"grund": f"Einheit {ae} statt {le}"}
        return {"preis": _runden(netto / um, 4), "hinweis": f"1 {ae} = {um:g} {me}"}
    if ae == me or (ae == "Platte" and me == "Stk"):
        return {"preis": _runden(netto, 4), "hinweis": rab_hinweis}
    if ae in ("Platte", "Stk") and me == "m²" and fl > 0:
        return {"preis": _runden(netto / fl, 4), "hinweis": f"Platte {material.get('formatL')} × {material.get('formatB')} mm"}
    return {"grund": f"Einheit {ae} passt nicht zu {me}"}


def _nr(s) -> str:
    return re.sub(r"\s+", "", str(s if s is not None else "").strip().upper())


def preisabgleich(materialien: list[dict], lieferant_id: str, liste: dict, quelle: dict | None = None, schwelle_prozent: float = 15) -> dict:
    """Wie preisabgleich in preise.js. Zuordnung nur über Artikelnummer oder EAN, nie über den Namen."""
    mats = [m for m in materialien if m.get("lieferant") == lieferant_id and (m.get("artnr") or m.get("ean"))]
    nach_nr, nach_ean, doppelt = {}, {}, set()

    def gleichwertig(x, y):
        return all(x[k] == y[k] for k in ("preis", "einheit", "preiseinheit", "preisart"))

    for a in liste["artikel"]:
        k = _nr(a["artnr"])
        if k in nach_nr and not gleichwertig(nach_nr[k], a):
            doppelt.add(k)
        nach_nr.setdefault(k, a)
        if a.get("ean"):
            nach_ean.setdefault(_nr(a["ean"]), a)
    geloescht = {_nr(x) for x in liste.get("geloescht", [])}
    zeilen, fehlend, benutzt = [], [], set()
    for m in mats:
        a = (m.get("artnr") and nach_nr.get(_nr(m["artnr"]))) or (m.get("ean") and nach_ean.get(_nr(m["ean"]))) or None
        alt = wert(m.get("preis"), 0)

        def zeile(**x):
            z = {"materialId": m["id"], "name": m.get("name", ""), "artnr": a["artnr"] if a else m.get("artnr", ""), "alt": alt, "neu": None, "prozent": 0, "status": "pruefen", "grund": ""}
            z.update(x)
            zeilen.append(z)

        if not a:
            if m.get("artnr") and _nr(m["artnr"]) in geloescht:
                zeile(status="geloescht", grund="beim Lieferanten ausgelistet")
            else:
                fehlend.append(m)
            continue
        benutzt.add(id(a))
        u = netto_je_einheit(a, m, quelle)
        if "preis" not in u:
            zeile(grund=u["grund"])
            continue
        neu = _runden(u["preis"], 4)
        prozent = _runden((neu - alt) / alt * 100, 2) if alt > 0 else 0
        if abs(neu - alt) < 0.00005:
            zeile(neu=neu, status="gleich", grund=u.get("hinweis", ""))
            continue
        grund = ""
        if _nr(a["artnr"]) in doppelt:
            grund = "mehrfach in der Datei mit verschiedenen Preisen"
        elif a.get("pruefen"):
            grund = a["pruefen"]
        elif neu <= 0:
            grund = "Preis 0"
        elif alt <= 0:
            grund = "Erstpreis, bisher kein Preis"
        elif abs(prozent) > schwelle_prozent:
            grund = f"Preissprung über {schwelle_prozent:g} %"
        zeile(neu=neu, prozent=prozent, status="pruefen" if grund else "geaendert", grund=grund or u.get("hinweis", ""))
    ohne = [a for a in liste["artikel"] if id(a) not in benutzt]
    return {"zeilen": zeilen, "ohneMaterial": ohne, "fehlend": fehlend, "artikelAnzahl": len(liste["artikel"])}


def preis_setzen(m: dict, neu: float, datum: str, herkunft: str = "", verlauf_max: int = 12, alt=None) -> None:
    vorher = wert(alt if alt is not None else m.get("preis"), 0)
    verlauf = list(m.get("preisVerlauf") or [])
    if abs(vorher - neu) >= 0.00005:
        verlauf.append({"datum": m.get("preisStand", ""), "preis": vorher, "quelle": m.get("preisQuelle", "")})
    m["preisVerlauf"] = verlauf[-verlauf_max:] if verlauf_max > 0 else []
    m["preis"], m["preisStand"], m["preisQuelle"] = neu, datum, herkunft


def preise_uebernehmen(materialien: list[dict], zeilen: list[dict], datum: str | None = None, herkunft: str = "", verlauf_max: int = 12) -> list[dict]:
    """Setzt preis, preisStand, preisQuelle und schreibt den alten Preis in preisVerlauf. Ändert die dicts direkt."""
    datum = datum or date.today().isoformat()
    nach_id = {m["id"]: m for m in materialien}
    fertig = []
    for z in zeilen:
        if z.get("neu") is None or z["materialId"] not in nach_id:
            continue
        m = nach_id[z["materialId"]]
        preis_setzen(m, z["neu"], datum, herkunft, verlauf_max)
        if z.get("artnr") and not m.get("artnr"):
            m["artnr"] = z["artnr"]
        fertig.append(z)
    return fertig


def quelle_signatur(liste: dict) -> str:
    """Kennzeichen der Datei-Art (wie quelleSignatur in preise.js). Ändert sich Format, Version oder Spaltenbelegung,
    muss ein Mensch die erste Datei wieder bestätigen."""
    if liste["format"] == "datanorm":
        return f"datanorm{liste['version']}" + ("" if liste.get("versionErkannt") else "?")
    if liste["format"] == "csv":
        sp = liste.get("spalten") or {}
        return "csv:" + "|".join(str(sp.get(f, "")) for f in ("artnr", "preis", "einheit", "preiseinheit", "rabatt"))
    return liste["format"]


def automatisch_anwenden(materialien: list[dict], lieferant_id: str, liste: dict, quelle: dict | None = None, schwelle_prozent: float = 15, **kw) -> tuple[list[dict], dict]:
    """Für Abruf und Eingang am Server: nur unauffällige Änderungen (Status "geaendert") übernehmen, und nur wenn die
    Datei-Art dieser Quelle schon einmal von einem Menschen bestätigt wurde. Alles andere bleibt offen (ab["bestaetigt"])."""
    q = quelle or {}
    ab = preisabgleich(materialien, lieferant_id, liste, q, schwelle_prozent)
    ab["bestaetigt"] = bool(q.get("geprueft")) and q.get("geprueft") == quelle_signatur(liste)
    if not ab["bestaetigt"] or liste.get("fehler"):
        return [], ab
    fertig = preise_uebernehmen(materialien, [z for z in ab["zeilen"] if z["status"] == "geaendert"], **kw)
    return fertig, ab


def preisquelle_faellig(q: dict, heute: date | str) -> bool:
    tage = int(wert(q.get("rhythmusTage"), 0)) if q else 0
    if not q or q.get("aktiv") is False or tage <= 0:
        return False
    if not q.get("letzterAbruf"):
        return True
    h = heute if isinstance(heute, date) else date.fromisoformat(str(heute)[:10])
    return (h - date.fromisoformat(str(q["letzterAbruf"])[:10])).days >= tage
