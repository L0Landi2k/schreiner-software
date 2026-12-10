"""Preisdaten der Lieferanten lesen und auf die Materialien der Web-App anwenden.

Python-Gegenstück zu app/js/preise.js mit denselben Regeln und denselben Testdateien
(app/tests/daten/). Reine Funktionen ohne Django-Modelle, damit der Server sie im
Lieferanten-Eingang (POST /api/v1/lieferanten/<id>/preise) und beim Abruf nach Zeitplan nutzt.

Zwischenformat je Artikel (dict): artnr, name, einheit, preis, preiseinheit, rabatt, ean,
hersteller, herstellerArtnr, warengruppe, rabattgruppe, preisart ("netto" | "liste").
Materialien sind die Datensätze der Web-App-Liste "materialien" (dict mit id, lieferant, artnr,
ean, einheit, preis, formatL, formatB, umrechnung, preisVerlauf …).
"""

from __future__ import annotations

import csv
import html
import io
import json
import math
import re
from datetime import date

NAN = float("nan")


# ---------- Zahlen und Einheiten ----------

def zahl_lesen(s) -> float:
    t = re.sub(r"\s|€|EUR", "", str("" if s is None else s), flags=re.I)
    if not t:
        return NAN
    if "," in t and "." in t:
        t = t.replace(".", "").replace(",", ".") if t.rfind(",") > t.rfind(".") else t.replace(",", "")
    elif "," in t:
        t = t.replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(\.\d{3})+", t):
        t = t.replace(".", "")
    try:
        n = float(t)
    except ValueError:
        return NAN
    return n if math.isfinite(n) else NAN


def _ok(n) -> bool:
    return isinstance(n, (int, float)) and math.isfinite(n)


EINHEITEN = [
    ("m²", ["m2", "m²", "qm", "mtk", "quadratmeter"]),
    ("lfm", ["m", "lfm", "lfdm", "mtr", "meter", "lm", "lfd. m", "lfd.m"]),
    ("Stk", ["stk", "st", "stück", "stueck", "c62", "pce", "pc", "pcs", "ea", "h87"]),
    ("Platte", ["platte", "pl", "tafel", "tfl", "bogen"]),
    ("m³", ["m3", "m³", "cbm", "mtq"]),
    ("kg", ["kg", "kgm"]),
    ("l", ["l", "ltr", "liter"]),
    ("Set", ["set", "satz", "sa", "garn", "garnitur"]),
    ("Paar", ["paar", "pr", "pa"]),
    ("Pak", ["pak", "pk", "pck", "paket", "karton", "ktn", "vpe", "rolle", "ro", "rol"]),
]


def einheit_norm(e) -> str:
    t = str(e or "").strip().lower().rstrip(".")
    if not t:
        return ""
    for norm, namen in EINHEITEN:
        if t in namen:
            return norm
    return str(e).strip()


def _artikel(**kw) -> dict:
    a = {"artnr": "", "name": "", "einheit": "", "preis": NAN, "preiseinheit": 1, "rabatt": 0, "ean": "", "hersteller": "",
         "herstellerArtnr": "", "warengruppe": "", "rabattgruppe": "", "preisart": "netto"}
    a.update(kw)
    return a


def _liste(format, artikel, version="", ersteller="", geloescht=None, fehler=None, **extra) -> dict:
    return {"format": format, "version": version, "ersteller": ersteller, "artikel": artikel, "geloescht": geloescht or [], "fehler": fehler or [], **extra}


# ---------- Datanorm 4 / 5 ----------

DATANORM_LAYOUT = {
    "A": {"verarbeitung": 1, "artnr": 2, "kurztext1": 4, "kurztext2": 5, "preiskennzeichen": 6, "preiseinheit": 7, "einheit": 8, "preis": 9, "rabattgruppe": 10, "warengruppe": 11},
    "B": {"verarbeitung": 1, "artnr": 2, "ean": 9, "hersteller": 12, "herstellerArtnr": 13},
    "P": {"start": 2, "block": 7, "artnr": 0, "preiskennzeichen": 1, "preis": 2, "rabatt1": 4},
}


def _f(felder, i) -> str:
    return felder[i].strip() if 0 <= i < len(felder) else ""


def _dn_preis(roh, version):
    t = str(roh or "").strip()
    if not t:
        return NAN
    if version >= 5 or re.search(r"[.,]", t):
        return zahl_lesen(t)
    try:
        return int(t) / 100
    except ValueError:
        return NAN


def _dn_preiseinheit(roh, version):
    try:
        n = float(str(roh or "").strip() or 0)
    except ValueError:
        n = 0
    if version < 5 and 0 <= n <= 3 and n == int(n):
        return 10 ** int(n)
    return n if n > 0 else 1


def _dn_preisart(k):
    return "liste" if str(k or "").strip() == "1" else "netto"


def datanorm_lesen(text: str, layout: dict | None = None, version_vorgabe: int = 0) -> dict:
    L = {k: {**DATANORM_LAYOUT[k], **((layout or {}).get(k) or {})} for k in DATANORM_LAYOUT}
    version, ersteller = 4, ""
    art: dict[str, dict] = {}
    geloescht, fehler = [], []

    def hole(nr):
        return art.setdefault(nr, _artikel(artnr=nr))

    for i, z in enumerate(str(text).lstrip("﻿").splitlines()):
        if not z.strip():
            continue
        if version_vorgabe:
            version = version_vorgabe
        satz = z[0]
        if satz == "V":
            f = z.split(";")
            if len(f) > 3:
                if any(re.fullmatch(r"0?5\d?|5\.\d", x.strip()) for x in f):
                    version = 5
                ersteller = _f(f, 2)
            else:
                ersteller = re.sub(r"\s+", " ", z[1:]).strip()[:80]
            continue
        f = z.split(";")
        if satz == "A":
            nr = _f(f, L["A"]["artnr"])
            if not nr:
                fehler.append(f"Zeile {i + 1}: A-Satz ohne Artikelnummer")
                continue
            if _f(f, L["A"]["verarbeitung"]).upper() == "L":
                geloescht.append(nr)
                continue
            a = hole(nr)
            a["name"] = " ".join(x for x in (_f(f, L["A"]["kurztext1"]), _f(f, L["A"]["kurztext2"])) if x)
            a["preis"] = _dn_preis(_f(f, L["A"]["preis"]), version)
            a["preiseinheit"] = _dn_preiseinheit(_f(f, L["A"]["preiseinheit"]), version)
            a["einheit"] = einheit_norm(_f(f, L["A"]["einheit"]))
            a["preisart"] = _dn_preisart(_f(f, L["A"]["preiskennzeichen"]))
            a["rabattgruppe"] = _f(f, L["A"]["rabattgruppe"])
            a["warengruppe"] = _f(f, L["A"]["warengruppe"])
        elif satz == "B":
            nr = _f(f, L["B"]["artnr"])
            if not nr:
                continue
            if _f(f, L["B"]["verarbeitung"]).upper() == "L":
                geloescht.append(nr)
                continue
            a = hole(nr)
            for k in ("ean", "hersteller", "herstellerArtnr"):
                if _f(f, L["B"][k]):
                    a[k] = _f(f, L["B"][k])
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
                    a["preisart"] = _dn_preisart(_f(f, s + P["preiskennzeichen"]))
                    try:
                        rab = float(_f(f, s + P["rabatt1"]) or 0)
                    except ValueError:
                        rab = 0
                    if rab > 0:
                        a["rabatt"] = rab / 100 if version < 5 else rab
                s += P["block"]
    return _liste("datanorm", list(art.values()), version, ersteller, geloescht, fehler)


# ---------- BMEcat ----------

PREISARTEN = ["net_customer", "net_customer_exp", "net_list", "nrp", "gros_list"]


def _xml_text(s: str) -> str:
    s = re.sub(r"<!\[CDATA\[([\s\S]*?)\]\]>", r"\1", s)
    return html.unescape(re.sub(r"<[^>]+>", "", s)).strip()


def _tag(xml: str, name: str) -> str:
    m = re.search(rf"<{name}(?:\s[^>]*)?>([\s\S]*?)</{name}>", xml, re.I)
    return _xml_text(m.group(1)) if m else ""


def bmecat_lesen(xml: str) -> dict:
    text = str(xml)
    fehler = []
    bloecke = [m.group(0) for m in re.finditer(r"<(ARTICLE|PRODUCT)(?:\s[^>]*)?>[\s\S]*?</\1>", text, re.I)]
    if not bloecke and not re.search(r"<BMECAT", text, re.I):
        fehler.append("Keine BMEcat-Datei (BMECAT-Element fehlt).")
    artikel = []
    for b in bloecke:
        artnr = _tag(b, "SUPPLIER_PID") or _tag(b, "SUPPLIER_AID")
        if not artnr:
            continue
        preise = [
            {"typ": m.group(1).lower(), "betrag": zahl_lesen(_tag(m.group(2), "PRICE_AMOUNT")), "menge": zahl_lesen(_tag(m.group(2), "PRICE_QUANTITY"))}
            for m in re.finditer(r"<(?:ARTICLE_|PRODUCT_)PRICE\s[^>]*price_type=\"([^\"]+)\"[^>]*>([\s\S]*?)</(?:ARTICLE_|PRODUCT_)PRICE>", b, re.I)
        ]
        preise.sort(key=lambda x: PREISARTEN.index(x["typ"]) if x["typ"] in PREISARTEN else 98)
        p = next((x for x in preise if _ok(x["betrag"])), None)
        ean = _tag(b, "EAN")
        if not ean:
            m = re.search(r"<INTERNATIONAL_PID[^>]*type=\"(?:gtin|ean)\"[^>]*>([^<]*)<", b, re.I)
            ean = m.group(1).strip() if m else ""
        artikel.append(_artikel(
            artnr=artnr, name=_tag(b, "DESCRIPTION_SHORT"), einheit=einheit_norm(_tag(b, "ORDER_UNIT")),
            preis=p["betrag"] if p else NAN, preiseinheit=p["menge"] if p and _ok(p["menge"]) and p["menge"] > 0 else 1,
            ean=ean, hersteller=_tag(b, "MANUFACTURER_NAME"), herstellerArtnr=_tag(b, "MANUFACTURER_PID") or _tag(b, "MANUFACTURER_AID"),
            warengruppe=_tag(b, "CATALOG_GROUP_ID"), preisart="netto" if not p or p["typ"].startswith("net") else "liste",
        ))
    v = re.search(r"<BMECAT[^>]*version=\"([^\"]+)\"", text, re.I)
    return _liste("bmecat", artikel, v.group(1) if v else "", _tag(text, "SUPPLIER_NAME"), fehler=fehler)


# ---------- CSV / Excel ----------

PREIS_SPALTEN = {
    "artnr": ["artikelnummer", "artikelnr", "art-nr", "artnr", "art nr", "artikel-nr", "artikel nr", "bestellnummer", "bestellnr", "sachnummer", "materialnummer", "nummer", "sku", "supplier_pid", "supplier_aid"],
    "name": ["bezeichnung", "artikelbezeichnung", "artikel", "beschreibung", "kurztext", "text", "name", "produkt", "description_short"],
    "preis": ["ihr preis", "nettopreis", "netto", "einkaufspreis", "ek", "ek-preis", "kundenpreis", "preis netto", "preis", "price", "price_amount", "listenpreis", "bruttopreis"],
    "einheit": ["einheit", "mengeneinheit", "me", "abrechnungseinheit", "bestelleinheit", "order_unit", "unit"],
    "preiseinheit": ["preiseinheit", "pe", "preis je", "price_quantity", "preis pro"],
    "rabatt": ["rabatt", "rabatt %", "rabatt in %", "nachlass"],
    "ean": ["ean", "gtin", "ean-code", "barcode"],
    "hersteller": ["hersteller", "marke", "manufacturer_name"],
    "herstellerArtnr": ["herstellernummer", "hersteller-artikelnummer", "hersteller artnr", "manufacturer_pid"],
    "warengruppe": ["warengruppe", "produktgruppe", "gruppe", "kategorie"],
}


def _kopf_norm(s) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[.:_]", "", str(s or "").lower())).strip()


def spalten_erkennen(kopf, syn=PREIS_SPALTEN) -> dict:
    """Wie spaltenErkennen in app/js/ablauf.js: erst genaue Treffer, dann Wortanfänge (> 3 Zeichen)."""
    k = [_kopf_norm(x) for x in kopf]
    out, belegt = {}, set()
    for feld, namen in syn.items():
        i = next((i for i, x in enumerate(k) if i not in belegt and x in namen), -1)
        if i >= 0:
            out[feld] = i
            belegt.add(i)
    for feld, namen in syn.items():
        if feld in out:
            continue
        i = next((i for i, x in enumerate(k) if i not in belegt and any(len(n) > 3 and x.startswith(n) for n in namen)), -1)
        if i >= 0:
            out[feld] = i
            belegt.add(i)
    return out


def csv_text_lesen(text: str) -> list[list[str]]:
    text = str(text).lstrip("﻿")
    erste = text.split("\n", 1)[0]
    trenner = ";" if erste.count(";") >= erste.count(",") else ","
    return [z for z in csv.reader(io.StringIO(text), delimiter=trenner) if any(f != "" for f in z)]


def csv_preise_lesen(zeilen, zuordnung: dict | None = None, preisart: str = "netto") -> dict:
    kopf, rest = (zeilen[0], zeilen[1:]) if zeilen else ([], [])
    spalten = spalten_erkennen(kopf)
    for feld, ueberschrift in (zuordnung or {}).items():
        if ueberschrift == "":
            spalten.pop(feld, None)
            continue
        i = next((i for i, k in enumerate(kopf) if _kopf_norm(k) == _kopf_norm(ueberschrift)), -1)
        if i >= 0:
            spalten[feld] = i
    fehler = []
    if "artnr" not in spalten:
        fehler.append("Keine Spalte für die Artikelnummer gefunden.")
    if "preis" not in spalten:
        fehler.append("Keine Spalte für den Preis gefunden.")

    def hole(r, f):
        i = spalten.get(f)
        return str(r[i]).strip() if i is not None and i < len(r) and r[i] is not None else ""

    listenpreis = preisart == "liste" or ("preis" in spalten and re.search(r"liste|brutto", _kopf_norm(kopf[spalten["preis"]])))
    artikel = []
    if not fehler:
        for r in rest:
            pe = zahl_lesen(hole(r, "preiseinheit"))
            rab = zahl_lesen(hole(r, "rabatt"))
            a = _artikel(artnr=hole(r, "artnr"), name=hole(r, "name"), einheit=einheit_norm(hole(r, "einheit")), preis=zahl_lesen(hole(r, "preis")),
                         preiseinheit=pe if _ok(pe) and pe > 0 else 1, rabatt=rab if _ok(rab) else 0, ean=hole(r, "ean"), hersteller=hole(r, "hersteller"),
                         herstellerArtnr=hole(r, "herstellerArtnr"), warengruppe=hole(r, "warengruppe"), preisart="liste" if listenpreis else "netto")
            if a["artnr"]:
                artikel.append(a)
    return _liste("csv", artikel, fehler=fehler, spalten={f: kopf[i] for f, i in spalten.items()}, kopf=list(kopf))


# ---------- JSON ----------

def json_preise_lesen(text) -> dict:
    try:
        d = json.loads(text) if isinstance(text, (str, bytes)) else text
    except ValueError:
        return _liste("json", [], fehler=["Kein gültiges JSON."])
    liste = d if isinstance(d, list) else (d or {}).get("artikel", [])
    artikel = []
    for a in liste:
        pe = zahl_lesen(a.get("preiseinheit"))
        rab = zahl_lesen(a.get("rabatt"))
        x = _artikel(artnr=str(a.get("artnr", a.get("artikelnummer", "")) or "").strip(), name=str(a.get("name", a.get("bezeichnung", "")) or "").strip(),
                     einheit=einheit_norm(a.get("einheit")), preis=zahl_lesen(a.get("preis")), preiseinheit=pe if _ok(pe) and pe > 0 else 1,
                     rabatt=rab if _ok(rab) else 0, ean=str(a.get("ean", "") or ""), hersteller=str(a.get("hersteller", "") or ""),
                     herstellerArtnr=str(a.get("herstellerArtnr", "") or ""), warengruppe=str(a.get("warengruppe", "") or ""),
                     rabattgruppe=str(a.get("rabattgruppe", "") or ""), preisart="liste" if a.get("preisart") == "liste" else "netto")
        if x["artnr"]:
            artikel.append(x)
    meta = d if isinstance(d, dict) else {}
    return _liste("json", artikel, str(meta.get("version", "")), str(meta.get("lieferant", "")), [str(x) for x in meta.get("geloescht", [])])


def format_erkennen(text: str, dateiname: str = "") -> str:
    t = str(text).lstrip("﻿").lstrip()
    if re.search(r"\.xml$", dateiname, re.I) or t.startswith("<"):
        return "bmecat"
    if t.startswith("{") or t.startswith("["):
        return "json"
    if re.search(r"^datpreis|^datanorm|\.\d{3}$", dateiname, re.I) or re.match(r"V[ ;]", t) or re.search(r"^[ABP];[NALX]?;", t[:2000], re.M):
        return "datanorm"
    return "csv"


def preisliste_lesen(text: str = "", zeilen=None, dateiname: str = "", format: str = "auto", quelle: dict | None = None) -> dict:
    q = quelle or {}
    f = format if format and format != "auto" else ("csv" if zeilen is not None else format_erkennen(text, dateiname))
    if f == "datanorm":
        return datanorm_lesen(text, q.get("layout"), int(q.get("datanormVersion") or 0))
    if f == "bmecat":
        return bmecat_lesen(text)
    if f == "json":
        return json_preise_lesen(text)
    return csv_preise_lesen(zeilen if zeilen is not None else csv_text_lesen(text), q.get("zuordnung") or {}, q.get("preisart") or "netto")


# ---------- Umrechnen und Abgleich ----------

def _r(n, s=4):
    return round(n + 0.0, s)


def netto_je_einheit(a: dict, material: dict, quelle: dict | None = None) -> dict:
    q = quelle or {}
    if not _ok(a.get("preis")) or a["preis"] < 0:
        return {"grund": "kein Preis"}
    rabatt = a.get("rabatt") or 0
    if a.get("preisart") == "liste":
        rg = q.get("rabattgruppen") or {}
        if a.get("rabattgruppe") and a["rabattgruppe"] in rg:
            rabatt = float(rg[a["rabattgruppe"]])
        else:
            rabatt = rabatt or float(q.get("rabatt") or 0)
    netto = a["preis"] * (1 - rabatt / 100) / (a.get("preiseinheit") or 1)
    ae, me = a.get("einheit") or material.get("einheit"), material.get("einheit")
    fl = float(material.get("formatL") or 0) * float(material.get("formatB") or 0) / 1e6
    um = float(material.get("umrechnung") or 0)
    if ae == me:
        return {"preis": _r(netto)}
    if um > 0:
        return {"preis": _r(netto / um), "hinweis": f"umgerechnet 1 {ae} = {material.get('umrechnung')} {me}"}
    if ae in ("Platte", "Stk") and me == "m²" and fl > 0:
        return {"preis": _r(netto / fl), "hinweis": f"Platte {material.get('formatL')} × {material.get('formatB')} mm"}
    if ae == "Stk" and me in ("Set", "Paar"):
        return {"preis": _r(netto), "hinweis": f"{ae} als {me}"}
    return {"grund": f"Einheit {ae} passt nicht zu {me}"}


def _nr(s) -> str:
    return re.sub(r"\s+", "", str(s or "").strip().upper())


def preisabgleich(materialien: list[dict], lieferant_id: str, liste: dict, quelle: dict | None = None, schwelle_prozent: float = 15) -> dict:
    """Wie preisabgleich in preise.js. Zuordnung nur über Artikelnummer oder EAN, nie über den Namen."""
    mats = [m for m in materialien if m.get("lieferant") == lieferant_id and (m.get("artnr") or m.get("ean"))]
    nach_nr, nach_ean = {}, {}
    for a in liste["artikel"]:
        nach_nr[_nr(a["artnr"])] = a
        if a.get("ean"):
            nach_ean[_nr(a["ean"])] = a
    geloescht = {_nr(x) for x in liste.get("geloescht", [])}
    zeilen, fehlend, benutzt = [], [], set()
    for m in mats:
        a = (m.get("artnr") and nach_nr.get(_nr(m["artnr"]))) or (m.get("ean") and nach_ean.get(_nr(m["ean"])))
        alt = float(m.get("preis") or 0)
        if not a:
            if m.get("artnr") and _nr(m["artnr"]) in geloescht:
                zeilen.append({"materialId": m["id"], "name": m.get("name", ""), "artnr": m["artnr"], "alt": alt, "neu": None, "prozent": 0, "status": "geloescht", "grund": "beim Lieferanten ausgelistet"})
            else:
                fehlend.append(m)
            continue
        benutzt.add(id(a))
        u = netto_je_einheit(a, m, quelle)
        if "preis" not in u:
            zeilen.append({"materialId": m["id"], "name": m.get("name", ""), "artnr": a["artnr"], "alt": alt, "neu": None, "prozent": 0, "status": "pruefen", "grund": u["grund"]})
            continue
        neu = _r(u["preis"])
        prozent = _r((neu - alt) / alt * 100, 2) if alt > 0 else 0
        status, grund = ("gleich" if abs(neu - alt) < 0.005 else "geaendert"), u.get("hinweis", "")
        if status == "geaendert" and alt > 0 and abs(prozent) > schwelle_prozent:
            status, grund = "pruefen", f"Preissprung über {schwelle_prozent:g} %"
        if status == "geaendert" and neu == 0:
            status, grund = "pruefen", "Preis 0"
        zeilen.append({"materialId": m["id"], "name": m.get("name", ""), "artnr": a["artnr"], "alt": alt, "neu": neu, "prozent": prozent, "status": status, "grund": grund})
    ohne = [a for a in liste["artikel"] if id(a) not in benutzt]
    return {"zeilen": zeilen, "ohneMaterial": ohne, "fehlend": fehlend, "artikelAnzahl": len(liste["artikel"])}


def preise_uebernehmen(materialien: list[dict], zeilen: list[dict], datum: str | None = None, herkunft: str = "", verlauf_max: int = 12) -> list[dict]:
    """Setzt preis, preisStand, preisQuelle und schreibt den alten Preis in preisVerlauf. Ändert die dicts direkt."""
    datum = datum or date.today().isoformat()
    nach_id = {m["id"]: m for m in materialien}
    fertig = []
    for z in zeilen:
        if z.get("neu") is None or z["materialId"] not in nach_id:
            continue
        m = nach_id[z["materialId"]]
        verlauf = list(m.get("preisVerlauf") or [])
        if abs(float(m.get("preis") or 0) - z["neu"]) >= 0.005:
            verlauf.append({"datum": m.get("preisStand", ""), "preis": float(m.get("preis") or 0), "quelle": m.get("preisQuelle", "")})
        m["preisVerlauf"] = verlauf[-verlauf_max:] if verlauf_max > 0 else []
        m["preis"], m["preisStand"], m["preisQuelle"] = z["neu"], datum, herkunft
        if z.get("artnr") and not m.get("artnr"):
            m["artnr"] = z["artnr"]
        fertig.append(z)
    return fertig


def automatisch_anwenden(materialien: list[dict], lieferant_id: str, liste: dict, quelle: dict | None = None, schwelle_prozent: float = 15, **kw) -> tuple[list[dict], dict]:
    """Für den Abruf nach Zeitplan: nur eindeutige Änderungen (status "geaendert") übernehmen, Prüffälle bleiben offen."""
    ab = preisabgleich(materialien, lieferant_id, liste, quelle, schwelle_prozent)
    fertig = preise_uebernehmen(materialien, [z for z in ab["zeilen"] if z["status"] == "geaendert"], **kw)
    return fertig, ab


def preisquelle_faellig(q: dict, heute: date | str) -> bool:
    tage = int(q.get("rhythmusTage") or 0) if q else 0
    if not q or q.get("aktiv") is False or tage <= 0:
        return False
    if not q.get("letzterAbruf"):
        return True
    h = heute if isinstance(heute, date) else date.fromisoformat(str(heute)[:10])
    return (h - date.fromisoformat(str(q["letzterAbruf"])[:10])).days >= tage
