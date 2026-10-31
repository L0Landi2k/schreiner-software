"""Kalkulationsmotor: aus Positionen (Schnell- oder Detailkalkulation) einen Verkaufspreis.

Ablauf je Position
    1. Bauteile bestimmen – bei der Schnellkalkulation werden sie aus Maßen und Möbeltyp
       erzeugt (``bauteile_aus_schnellparametern``), sonst die gepflegten Bauteile.
    2. Bauteile in Zuschnittteile zerlegen: Flächen je Material, Kanten-lfm, Stückzahlen
       für die Arbeitsgänge, Beschläge aus den Beschlagregeln, Lackflächen.
    3. Vollkostenschema:
          Material (inkl. Verschnitt je Materialart) + Kleinmaterial
        + Materialgemeinkosten
        + Lohn (Stunden aus Zeitwerten × Stundensatz)
        + Fremdleistungen + Zuschlag
        + anteilige Auftragskosten (Planung, Anfahrt, Verpacken)
        = Selbstkosten
        + Wagnis und Gewinn (wahlweise ohne Lohnanteil)
        ± Positionszuschlag, Erfahrungskorrektur des Möbeltyps
        = Einzelpreis, gerundet

Alles rechnet mit ``Decimal``. Ergebnis ist ein JSON-fähiges dict (Beträge als Strings), das in
``Kalkulation.ergebnis`` gespeichert wird und Grundlage für Angebot und Materialliste ist.
"""
from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass, field
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal

from django.utils import timezone

D = Decimal
NULL = D("0")
EINS = D("1")
HUNDERT = D("100")
TAUSEND = D("1000")
MIO = D("1000000")

STANDARD_STAERKE = D("19")
SCHUBKASTEN_FRONTHOEHE = 200  # mm, Annahme Schnellkalkulation
RUECKWAND_STAERKE = D("8")
LACKIERBARE_ARTEN = {"MDF", "Furnierplatte", "Multiplex", "Leimholz", "Massivholz"}


def d(wert, standard=NULL):
    if wert is None or wert == "":
        return standard
    if isinstance(wert, Decimal):
        return wert
    try:
        return D(str(wert).replace(",", "."))
    except Exception:
        return standard


def geld(wert):
    return d(wert).quantize(D("0.01"), rounding=ROUND_HALF_UP)


def runden_auf(wert, schritt):
    schritt = d(schritt)
    if schritt <= 0:
        return geld(wert)
    return ((d(wert) / schritt).quantize(EINS, rounding=ROUND_HALF_UP) * schritt).quantize(D("0.01"))


def prozent(wert):
    return d(wert) / HUNDERT


# ---------------------------------------------------------------------------
# Stammdaten-Cache für einen Rechenlauf
# ---------------------------------------------------------------------------


class Stamm:
    """Lädt Arbeitsgänge, Beschlagregeln und Restplatten einmal je Rechenlauf."""

    def __init__(self, parameter):
        from .models import Arbeitsgang, Beschlagregel, KalkulationsEinstellungen

        self.p = {k: (d(v) if isinstance(v, str) else v) for k, v in parameter.items()}
        self.einst = KalkulationsEinstellungen.aktuell()
        self.arbeitsgaenge = list(Arbeitsgang.objects.filter(aktiv=True))
        self.regeln = defaultdict(list)
        for r in Beschlagregel.objects.filter(aktiv=True).select_related("material__materialart"):
            self.regeln[r.typ].append(r)

    def satz(self, name, standard=NULL):
        return d(self.p.get(name), standard)

    def regel(self, typ, masz, variante=""):
        kandidaten = [r for r in self.regeln.get(typ, []) if r.masz_von_mm <= (masz or 0) <= r.masz_bis_mm]
        if not kandidaten:
            return None
        v = (variante or "").strip().lower()
        if v:
            passend = [r for r in kandidaten if r.variante.strip().lower() == v]
            if passend:
                return passend[0]
        standard = [r for r in kandidaten if r.variante.strip().lower() in ("", "standard")]
        return (standard or kandidaten)[0]


# ---------------------------------------------------------------------------
# Bauteile
# ---------------------------------------------------------------------------


@dataclass
class Teil:
    """Bauteil (gespeichert oder aus der Schnellkalkulation erzeugt)."""

    typ: str
    bezeichnung: str = ""
    anzahl: Decimal = EINS
    laenge: int | None = None  # Höhe bei Korpus/Front
    breite: int | None = None
    tiefe: int | None = None
    material: object = None
    rueckwand_material: object = None
    kante: object = None
    kanten_lfm: Decimal | None = None
    oberflaeche: object = None
    beidseitig: bool = True
    nur_aussen: bool = False  # Korpus: nur sichtbare Außenseiten lackieren
    sichtwangen: int = 2  # Anzahl sichtbarer Seitenwände (nur_aussen)
    fachboeden: int = 0
    front_art: str = "tuer"
    beschlag_variante: str = ""
    arbeitsgang: object = None
    stunden: Decimal | None = None
    menge: Decimal | None = None
    einzelpreis: Decimal | None = None
    zuschlag_prozent: Decimal | None = None
    ohne_automatik: bool = False
    mit_rueckwand: bool = True
    sockel: bool = False
    korpus_tiefe: int | None = None  # für Schubkastenauszüge


def teil_aus_bauteil(b):
    return Teil(
        typ=b.typ, bezeichnung=b.bezeichnung, anzahl=d(b.anzahl, EINS), laenge=b.laenge_mm, breite=b.breite_mm, tiefe=b.tiefe_mm,
        material=b.material, rueckwand_material=b.rueckwand_material, kante=b.kante, kanten_lfm=b.kanten_lfm, oberflaeche=b.oberflaeche,
        beidseitig=b.oberflaeche_beidseitig, fachboeden=b.fachboeden or 0, front_art=b.front_art or "tuer", beschlag_variante=b.beschlag_variante,
        arbeitsgang=b.arbeitsgang, stunden=b.stunden, menge=b.menge, einzelpreis=b.einzelpreis, zuschlag_prozent=b.zuschlag_prozent,
        ohne_automatik=b.ohne_automatik, mit_rueckwand=b.rueckwand_material_id is not None or b.typ != "korpus", korpus_tiefe=b.tiefe_mm,
    )


def variante_aus_stichworten(text):
    t = (text or "").lower()
    if "push" in t or "tip-on" in t or "tipon" in t or "grifflos" in t:
        return "Push-to-open"
    if "soft" in t:
        return "Soft-Close"
    return ""


def bauteile_aus_schnellparametern(pos, einst=None):
    """Erzeugt aus Ansichtsmaßen und Möbeltyp die Bauteile eines Möbels (je Stück)."""
    from .models import KalkulationsEinstellungen

    einst = einst or KalkulationsEinstellungen.aktuell()
    typ = pos.moebeltyp
    b = int(pos.breite_mm or 0)
    h = int(pos.hoehe_mm or 0)
    t = int(pos.tiefe_mm or (typ.standard_tiefe_mm if typ else 600))
    if not (b and h):
        return []
    korpusmaterial = pos.material or einst.standard_korpusmaterial
    frontmaterial = pos.front_material or korpusmaterial
    kante = (pos.kante or einst.standard_kante) if pos.mit_kanten else None
    rueckwand = einst.standard_rueckwand
    variante = variante_aus_stichworten(pos.stichworte)
    teile = []

    max_breite = (typ.korpus_breite_max_mm if typ else 1200) or 1200
    korpusse = max(1, math.ceil(b / max_breite))
    korpus_b = round(b / korpusse)
    abstand = typ.fachboden_abstand_mm if typ else 350
    if pos.anzahl_fachboeden is not None:
        fachboeden_gesamt = pos.anzahl_fachboeden
        je_korpus = [fachboeden_gesamt // korpusse + (1 if i < fachboeden_gesamt % korpusse else 0) for i in range(korpusse)]
    else:
        auto = max(0, round(h / abstand) - 1) if abstand else 0
        je_korpus = [auto] * korpusse
    schubkaesten = int(pos.anzahl_schubkaesten or 0)
    # Fachböden entfallen in Korpussen mit Schubkästen anteilig
    if schubkaesten:
        je_korpus[0] = max(0, je_korpus[0] - math.ceil(schubkaesten * SCHUBKASTEN_FRONTHOEHE / max(abstand or 350, 1)))

    oberflaeche = pos.oberflaeche
    komplett = pos.oberflaeche_umfang == "komplett"
    # Beschichtete Platten (Spanplatte, HPL) werden im Korpus nur bei "komplett" behandelt
    korpus_lackierbar = korpusmaterial is not None and korpusmaterial.materialart.name in LACKIERBARE_ARTEN
    for i in range(korpusse):
        wangen = 2 if korpusse == 1 else (1 if i in (0, korpusse - 1) else 0)
        teile.append(Teil(
            typ="korpus", bezeichnung=f"Korpus {i + 1}" if korpusse > 1 else "Korpus", laenge=h, breite=korpus_b, tiefe=t,
            material=korpusmaterial, rueckwand_material=rueckwand, kante=kante, fachboeden=je_korpus[i],
            mit_rueckwand=typ.mit_rueckwand if typ else True, sockel=typ.sockelfuesse if typ else False,
            oberflaeche=oberflaeche if (komplett or korpus_lackierbar) else None, beidseitig=komplett, nur_aussen=not komplett, sichtwangen=wangen,
        ))

    if not typ or typ.mit_fronten:
        flaeche_sk = 0
        if schubkaesten:
            teile.append(Teil(
                typ="schubkasten", bezeichnung="Schubkasten mit Front", anzahl=D(schubkaesten), laenge=SCHUBKASTEN_FRONTHOEHE, breite=korpus_b,
                tiefe=t, material=frontmaterial, kante=kante, oberflaeche=oberflaeche, beidseitig=True, beschlag_variante=variante, korpus_tiefe=t,
            ))
            flaeche_sk = schubkaesten * SCHUBKASTEN_FRONTHOEHE * korpus_b
        tuerflaeche = b * h - flaeche_sk
        if tuerflaeche > 0:
            max_tuer = (typ.tuer_breite_max_mm if typ else 600) or 600
            tueren = pos.anzahl_tueren if pos.anzahl_tueren is not None else max(1, math.ceil(b / max_tuer))
            if tueren:
                tuer_h = h if not schubkaesten else max(200, round(tuerflaeche / b))
                tuer_b = round(tuerflaeche / tuer_h / tueren)
                teile.append(Teil(
                    typ="front", bezeichnung="Drehtür", anzahl=D(tueren), laenge=tuer_h, breite=tuer_b, material=frontmaterial,
                    kante=kante, oberflaeche=oberflaeche, beidseitig=True, front_art="tuer", beschlag_variante=variante,
                ))
    return teile


# ---------------------------------------------------------------------------
# Rechnen
# ---------------------------------------------------------------------------


@dataclass
class Sammler:
    """Mengen und Kosten einer Position (je Stück)."""

    flaechen: dict = field(default_factory=lambda: defaultdict(lambda: NULL))  # material -> m² netto
    kanten: dict = field(default_factory=lambda: defaultdict(lambda: NULL))  # material -> lfm netto
    artikel: dict = field(default_factory=lambda: defaultdict(lambda: NULL))  # material -> Menge
    massiv: dict = field(default_factory=lambda: defaultdict(lambda: NULL))  # material -> Menge in Materialeinheit
    massiv_m2: Decimal = NULL
    lack: dict = field(default_factory=lambda: defaultdict(lambda: NULL))  # oberfläche -> m²
    zaehler: dict = field(default_factory=lambda: defaultdict(lambda: NULL))  # bezug -> Anzahl
    stunden: dict = field(default_factory=lambda: {"werkstatt": NULL, "montage": NULL})
    arbeitszeilen: list = field(default_factory=list)
    fremd: Decimal = NULL
    sonder: Decimal = NULL
    direkt_artikel: Decimal = NULL  # Artikel mit Einzelpreis ohne Material
    hinweise: list = field(default_factory=list)


def _m2(l, b):
    return d(l) * d(b) / MIO


def _material_preis_m2(m):
    """Preis je m² für Plattenmaterial (auch wenn je Platte bepreist)."""
    preis = d(m.ek_preis)
    if m.einheit == "Stk" and m.platte_m2:
        return preis / m.platte_m2
    return preis


def _platte(s: Sammler, material, flaeche, anzahl_teile=1):
    if material is None:
        s.hinweise.append("Bauteil ohne Material – bitte Material wählen.")
        return
    s.flaechen[material] += flaeche
    s.zaehler["teil"] += d(anzahl_teile)


def _kante(s: Sammler, kante, lfm):
    if kante is not None and lfm > 0:
        s.kanten[kante] += lfm
        s.zaehler["kante_lfm"] += lfm


def _lack(s: Sammler, oberflaeche, m2):
    if oberflaeche is not None and m2 > 0:
        s.lack[oberflaeche] += m2


def _beschlag(s: Sammler, stamm: Stamm, typ, masz, menge, variante=""):
    regel = stamm.regel(typ, masz, variante)
    if regel:
        s.artikel[regel.material] += d(regel.anzahl) * d(menge)
    return regel


def teil_sammeln(s: Sammler, teil: Teil, stamm: Stamm):
    n = d(teil.anzahl, EINS)
    st = STANDARD_STAERKE
    if teil.material is not None and teil.material.staerke_mm:
        st = d(teil.material.staerke_mm)
    if teil.typ == "korpus":
        h, b, t = d(teil.laenge), d(teil.breite), d(teil.tiefe)
        innen_b = b - 2 * st
        fb = d(teil.fachboeden)
        flaeche = 2 * _m2(h, t) + 2 * _m2(innen_b, t) + fb * _m2(innen_b, t - 20)
        _platte(s, teil.material, flaeche * n, (4 + fb) * n)
        if teil.mit_rueckwand and teil.rueckwand_material is not None:
            s.flaechen[teil.rueckwand_material] += _m2(h, b) * n
            s.zaehler["teil"] += n
        lfm = d(teil.kanten_lfm) if teil.kanten_lfm is not None else (2 * h + 2 * b + fb * innen_b) / TAUSEND
        _kante(s, teil.kante, lfm * n)
        s.zaehler["korpus"] += n
        s.zaehler["montage_korpus"] += n
        if teil.oberflaeche is not None:
            if teil.nur_aussen:
                _lack(s, teil.oberflaeche, (teil.sichtwangen * _m2(h, t)) * n)  # sichtbare Wangen
            else:
                _lack(s, teil.oberflaeche, flaeche * 2 * n)
        if not teil.ohne_automatik:
            if fb:
                _beschlag(s, stamm, "bodentraeger", int(t), fb * n)
            if teil.sockel:
                _beschlag(s, stamm, "sockel", int(b), n)
    elif teil.typ in ("front", "schubkasten"):
        h, b = d(teil.laenge), d(teil.breite)
        flaeche = _m2(h, b)
        _platte(s, teil.material, flaeche * n, n)
        lfm = d(teil.kanten_lfm) if teil.kanten_lfm is not None else 2 * (h + b) / TAUSEND
        _kante(s, teil.kante, lfm * n)
        _lack(s, teil.oberflaeche, flaeche * (2 if teil.beidseitig else 1) * n)
        s.zaehler["front"] += n
        if not teil.ohne_automatik:
            if teil.typ == "schubkasten":
                s.zaehler["schubkasten"] += n
                if not _beschlag(s, stamm, "schubkasten", int(teil.korpus_tiefe or teil.tiefe or 500), n, teil.beschlag_variante):
                    s.hinweise.append(f"Keine Schubkasten-Regel für Tiefe {teil.korpus_tiefe or teil.tiefe} mm hinterlegt.")
            elif teil.front_art == "klappe":
                _beschlag(s, stamm, "klappe", int(h), n, teil.beschlag_variante)
            elif teil.front_art == "tuer":
                if not _beschlag(s, stamm, "band", int(h), n, teil.beschlag_variante):
                    s.hinweise.append(f"Keine Bänder-Regel für Türhöhe {int(h)} mm hinterlegt.")
            griff_noetig = teil.front_art != "blende" and not (teil.typ == "schubkasten" and teil.beschlag_variante == "Push-to-open")
            if griff_noetig:
                _beschlag(s, stamm, "griff", int(h), n, teil.beschlag_variante)
    elif teil.typ == "platte":
        h, b = d(teil.laenge), d(teil.breite)
        flaeche = _m2(h, b)
        _platte(s, teil.material, flaeche * n, n)
        if teil.kanten_lfm is not None:
            _kante(s, teil.kante, d(teil.kanten_lfm) * n)
        elif teil.kante is not None:
            _kante(s, teil.kante, 2 * (h + b) / TAUSEND * n)
        _lack(s, teil.oberflaeche, flaeche * (2 if teil.beidseitig else 1) * n)
    elif teil.typ == "massivholz":
        l, b, t = d(teil.laenge), d(teil.breite), d(teil.tiefe or 0)
        flaeche = _m2(l, b)
        if teil.material is None:
            s.hinweise.append("Massivholzteil ohne Material.")
        else:
            if teil.material.einheit == "m³":
                s.massiv[teil.material] += flaeche * t / TAUSEND * n
            elif teil.material.einheit == "lfm":
                s.massiv[teil.material] += l / TAUSEND * n
            else:
                s.massiv[teil.material] += flaeche * n
        s.massiv_m2 += flaeche * n
        s.zaehler["teil"] += n
        _lack(s, teil.oberflaeche, flaeche * (2 if teil.beidseitig else 1) * n)
    elif teil.typ == "artikel":
        menge = d(teil.menge, n) if teil.menge is not None else n
        if teil.material is not None and teil.einzelpreis is None:
            s.artikel[teil.material] += menge
        else:
            s.direkt_artikel += d(teil.einzelpreis) * menge
    elif teil.typ == "arbeit":
        bereich = teil.arbeitsgang.bereich if teil.arbeitsgang else "werkstatt"
        if teil.stunden is not None:
            stunden = d(teil.stunden) * n
        elif teil.arbeitsgang is not None:
            stunden = d(teil.arbeitsgang.minuten) * n / 60
        else:
            stunden = NULL
        s.stunden[bereich] += stunden
        s.arbeitszeilen.append({"name": teil.bezeichnung or (teil.arbeitsgang.name if teil.arbeitsgang else "Arbeit"), "bereich": bereich, "stunden": stunden})
    elif teil.typ == "fremd":
        s.fremd += d(teil.einzelpreis) * n
    elif teil.typ == "sonder":
        s.sonder += d(teil.einzelpreis) * n


def _ag_name(ag):
    return ag.name


def position_rechnen(pos, stamm: Stamm, kalk_optionen, teile=None):
    """Rechnet eine Position je Stück. Liefert dict mit Kosten, Stunden, Materialmengen."""
    from .models import KalkulationsEinstellungen  # noqa: F401

    s = Sammler()
    if teile is None:
        if pos.ist_detail and pos.pk:
            teile = [teil_aus_bauteil(b) for b in pos.bauteile.select_related("material__materialart", "rueckwand_material__materialart", "kante__materialart", "oberflaeche", "arbeitsgang")]
        else:
            teile = bauteile_aus_schnellparametern(pos, stamm.einst)
    for t in teile:
        teil_sammeln(s, t, stamm)

    # Platten je Material: Verschnitt, Plattenanzahl (Zuschnitt)
    material_zeilen = []
    mat_kosten = NULL
    mgk = NULL
    mgk_standard = stamm.satz("materialgemeinkosten_prozent")
    exakt = kalk_optionen.get("exakte_plattenkosten", False)
    heute = timezone.localdate()
    veraltet_tage = int(stamm.einst.preise_veraltet_tage or 90)

    def mgk_satz(material):
        art = material.materialart
        return d(art.materialzuschlag_prozent) if art.materialzuschlag_prozent is not None else mgk_standard

    def preis_pruefen(material):
        if d(material.ek_preis) <= 0:
            s.hinweise.append(f"Kein Preis für {material} hinterlegt.")
        elif material.preis_stand and (heute - material.preis_stand).days > veraltet_tage and not material.lieferantenpreise.exists():
            s.hinweise.append(f"Preis für {material} ist älter als {veraltet_tage} Tage.")

    platten_gesamt = NULL
    for material, netto in s.flaechen.items():
        if netto <= 0:
            continue
        v = prozent(material.materialart.verschnitt_prozent)
        brutto_m2 = netto * (EINS + v)
        preis_m2 = _material_preis_m2(material)
        platten = None
        if material.platte_m2:
            platten_dez = brutto_m2 / material.platte_m2
            platten_gesamt += platten_dez
            platten = platten_dez
        if exakt and material.platte_m2:
            ganze = d(math.ceil(platten_dez * menge_faktor(pos) - D("0.0001"))) / menge_faktor(pos)  # ganze Platten über alle Stück
            kosten = ganze * material.platte_m2 * preis_m2
        else:
            kosten = brutto_m2 * preis_m2
        preis_pruefen(material)
        mat_kosten += kosten
        mgk += kosten * prozent(mgk_satz(material))
        material_zeilen.append({"material": material, "gruppe": material.materialart.gruppe, "netto": netto, "menge": brutto_m2, "einheit": "m²", "platten": platten, "kosten": kosten, "verschnitt": material.materialart.verschnitt_prozent})

    for kante, lfm in s.kanten.items():
        v = prozent(kante.materialart.verschnitt_prozent)
        menge = lfm * (EINS + v)
        kosten = menge * d(kante.ek_preis)
        preis_pruefen(kante)
        mat_kosten += kosten
        mgk += kosten * prozent(mgk_satz(kante))
        material_zeilen.append({"material": kante, "gruppe": "kante", "netto": lfm, "menge": menge, "einheit": "lfm", "platten": None, "kosten": kosten, "verschnitt": kante.materialart.verschnitt_prozent})

    for m, menge in list(s.massiv.items()) + list(s.artikel.items()):
        v = prozent(m.materialart.verschnitt_prozent)
        menge_b = menge * (EINS + v)
        kosten = menge_b * d(m.ek_preis)
        preis_pruefen(m)
        mat_kosten += kosten
        mgk += kosten * prozent(mgk_satz(m))
        material_zeilen.append({"material": m, "gruppe": m.materialart.gruppe, "netto": menge, "menge": menge_b, "einheit": m.einheit, "platten": None, "kosten": kosten, "verschnitt": m.materialart.verschnitt_prozent})

    mat_kosten += s.direkt_artikel
    mgk += s.direkt_artikel * prozent(mgk_standard)

    # Oberflächen
    lack_material = NULL
    lack_fremd = NULL
    lack_stunden = NULL
    lack_m2_gesamt = NULL
    for o, m2 in s.lack.items():
        lack_m2_gesamt += m2
        if o.fremdvergabe:
            lack_fremd += m2 * d(o.fremd_eur_m2)
        else:
            lack_material += m2 * d(o.material_eur_m2)
            lack_stunden += m2 * d(o.minuten_je_m2) / 60
    mat_kosten += lack_material
    mgk += lack_material * prozent(mgk_standard)
    kleinmaterial = mat_kosten * prozent(stamm.satz("kleinmaterial_prozent"))
    mgk += kleinmaterial * prozent(mgk_standard)

    # Arbeitsgänge aus Zeitwerten
    s.zaehler["platte"] = platten_gesamt
    s.zaehler["massiv_m2"] = s.massiv_m2
    s.zaehler["lack_m2"] = lack_m2_gesamt
    if lack_stunden:
        s.stunden["werkstatt"] += lack_stunden
        s.arbeitszeilen.append({"name": "Oberfläche", "bereich": "werkstatt", "stunden": lack_stunden})
    mit_montage = kalk_optionen.get("mit_montage", True)
    montage_manuell = pos.montage_stunden is not None and not pos.ist_detail
    for ag in stamm.arbeitsgaenge:
        if not ag.automatisch or ag.bezug in ("auftrag", "manuell"):
            continue
        if ag.bereich == "montage" and (not mit_montage or montage_manuell):
            continue
        menge = s.zaehler.get(ag.bezug, NULL)
        if not menge:
            continue
        stunden = d(menge) * d(ag.minuten) / 60
        s.stunden[ag.bereich] += stunden
        s.arbeitszeilen.append({"name": ag.name, "bereich": ag.bereich, "stunden": stunden, "menge": menge, "bezug": ag.get_bezug_display()})
    if montage_manuell and mit_montage:
        s.stunden["montage"] += d(pos.montage_stunden)
        s.arbeitszeilen.append({"name": "Montage (geschätzt)", "bereich": "montage", "stunden": d(pos.montage_stunden)})

    lohn_w = s.stunden["werkstatt"] * stamm.satz("stundensatz_werkstatt")
    lohn_m = s.stunden["montage"] * stamm.satz("stundensatz_montage")
    fremd = s.fremd + lack_fremd
    fremd_zuschlag = fremd * prozent(stamm.satz("fremdleistung_zuschlag_prozent"))

    return {
        "material": mat_kosten + kleinmaterial,
        "kleinmaterial": kleinmaterial,
        "mgk": mgk,
        "lohn_werkstatt": lohn_w,
        "lohn_montage": lohn_m,
        "stunden_werkstatt": s.stunden["werkstatt"],
        "stunden_montage": s.stunden["montage"],
        "fremd": fremd,
        "fremd_zuschlag": fremd_zuschlag,
        "sonder": s.sonder,
        "material_zeilen": material_zeilen,
        "arbeitszeilen": s.arbeitszeilen,
        "lack_m2": lack_m2_gesamt,
        "zaehler": dict(s.zaehler),
        "hinweise": list(dict.fromkeys(s.hinweise)),
        "teile": teile,
    }


def menge_faktor(pos):
    m = d(pos.menge, EINS)
    return m if m > 0 else EINS


def _str(wert, stellen="0.01"):
    if isinstance(wert, Decimal):
        return str(wert.quantize(D(stellen), rounding=ROUND_HALF_UP))
    return wert


def positionen_laden(kalkulation):
    """Gespeicherte Positionen einer Kalkulation, so geladen, wie ``berechnen`` sie braucht."""
    if not kalkulation.pk:
        return []
    return list(kalkulation.positionen.select_related("moebeltyp", "material__materialart", "front_material__materialart", "kante__materialart", "oberflaeche").all())


def _ist_kleinunternehmer():
    """Kleinunternehmer nach § 19 UStG weisen keine Umsatzsteuer aus (Einstellung bei der Firma)."""
    from apps.core.models import Firma

    return bool(Firma.aktuell().kleinunternehmer)


def vorschau_berechnen(kalkulation, position, ersetzt_pk=None):
    """Rechnet die ganze Kalkulation so, als wäre ``position`` schon gespeichert.

    Auftragskosten (Planung, Anfahrt) werden auf alle Positionen verteilt – der Preis einer
    Position hängt also von den anderen ab. Damit die Live-Vorschau genau den Preis zeigt, der
    nach dem Speichern in der Kalkulation steht, rechnen wir alle gespeicherten Positionen mit
    der neuen (bzw. geänderten, ``ersetzt_pk``) zusammen. Rückgabe: (Ergebnis, Zeile der Position).
    """
    positionen = []
    eingefuegt = False
    for p in positionen_laden(kalkulation):
        if ersetzt_pk and p.pk == ersetzt_pk:
            positionen.append(position)
            eingefuegt = True
        else:
            positionen.append(p)
    if not eingefuegt:
        positionen.append(position)
    ergebnis = berechnen(kalkulation, positionen=positionen)
    index = next(i for i, p in enumerate(positionen) if p is position)
    return ergebnis, ergebnis["positionen"][index]


def berechnen(kalkulation, positionen=None, parameter=None, ohne_auftragskosten=False):
    """Rechnet eine Kalkulation komplett. ``positionen`` erlaubt Vorschau ungespeicherter Positionen."""
    from .models import KalkulationsEinstellungen

    parameter = parameter or kalkulation.parameter or KalkulationsEinstellungen.aktuell().als_dict()
    stamm = Stamm(parameter)
    if positionen is None:
        positionen = positionen_laden(kalkulation)
    optionen = {"exakte_plattenkosten": kalkulation.exakte_plattenkosten, "mit_montage": kalkulation.mit_montage}

    rohe = []
    for pos in positionen:
        r = position_rechnen(pos, stamm, optionen, teile=getattr(pos, "_vorschau_teile", None))
        rohe.append((pos, r))

    # Auftragskosten: Planung/Verpacken (Arbeitsgänge je Auftrag) und Anfahrten
    auftrag_stunden = {"werkstatt": NULL, "montage": NULL}
    auftrag_zeilen = []
    for ag in stamm.arbeitsgaenge:
        if ag.bezug != "auftrag" or not ag.automatisch:
            continue
        if ag.bereich == "montage" and not kalkulation.mit_montage:
            continue
        stunden = d(ag.minuten) / 60
        if ag.schluessel == "planung" and kalkulation.planung_stunden is not None:
            stunden = d(kalkulation.planung_stunden)
        auftrag_stunden[ag.bereich] += stunden
        auftrag_zeilen.append({"name": ag.name, "schluessel": ag.schluessel, "bereich": ag.bereich, "stunden": stunden, "standard": d(ag.minuten) / 60})
    if not positionen or ohne_auftragskosten:
        auftrag_stunden = {"werkstatt": NULL, "montage": NULL}
        auftrag_zeilen = []
    anfahrt = stamm.satz("anfahrt_pauschale") * d(kalkulation.anzahl_fahrten) if kalkulation.mit_montage and positionen and not ohne_auftragskosten else NULL
    auftrag_lohn = auftrag_stunden["werkstatt"] * stamm.satz("stundensatz_werkstatt") + auftrag_stunden["montage"] * stamm.satz("stundensatz_montage")
    auftragskosten = auftrag_lohn + anfahrt

    # Verteilung nach direkten Kosten (nur nicht-optionale Positionen)
    basis = {}
    for pos, r in rohe:
        direkt = (r["material"] + r["mgk"] + r["lohn_werkstatt"] + r["lohn_montage"] + r["fremd"] + r["fremd_zuschlag"] + r["sonder"]) * menge_faktor(pos)
        basis[id(pos)] = direkt if not pos.optional else NULL
    basis_summe = sum(basis.values(), NULL)
    verteilen = bool(stamm.p.get("auftragskosten_verteilen", True))

    wg = prozent(stamm.satz("wagnis_gewinn_prozent"))
    gewinn_auf_lohn = bool(stamm.p.get("gewinn_auf_lohn", True))
    kleinunternehmer = _ist_kleinunternehmer()
    ust_satz = NULL if kleinunternehmer else stamm.satz("mwst_prozent", D("19"))
    rundung = stamm.satz("rundung_auf", D("1"))

    ergebnis_pos = []
    summen = defaultdict(lambda: NULL)
    material_gesamt = {}
    hinweise = []

    def preis_bilden(selbstkosten, lohn, zuschlag_prozent, korrektur):
        gewinnbasis = selbstkosten if gewinn_auf_lohn else selbstkosten - lohn
        gewinn = gewinnbasis * wg
        preis = (selbstkosten + gewinn) * (EINS + prozent(zuschlag_prozent)) * (EINS + prozent(korrektur))
        return preis, gewinn

    for pos, r in rohe:
        mf = menge_faktor(pos)
        anteil = NULL
        if verteilen and basis_summe > 0 and not pos.optional:
            anteil = auftragskosten * basis[id(pos)] / basis_summe / mf
        lohn = r["lohn_werkstatt"] + r["lohn_montage"]
        selbstkosten = r["material"] + r["mgk"] + lohn + r["fremd"] + r["fremd_zuschlag"] + r["sonder"] + anteil
        lohn_mit_auftrag = lohn + (auftrag_lohn * basis[id(pos)] / basis_summe / mf if verteilen and basis_summe > 0 and not pos.optional else NULL)
        korrektur = pos.moebeltyp.korrektur_prozent if pos.moebeltyp_id and not pos.ist_detail else NULL
        preis_roh, gewinn = preis_bilden(selbstkosten, lohn_mit_auftrag, pos.zuschlag_prozent, korrektur)
        if pos.festpreis is not None:
            ep = geld(pos.festpreis)
        else:
            ep = runden_auf(preis_roh, rundung) if preis_roh > 0 else NULL
        gp = geld(ep * mf)
        hinweise.extend(f"{pos.bezeichnung}: {h}" for h in r["hinweise"])

        zeile = {
            "id": pos.pk,
            "bezeichnung": pos.bezeichnung,
            "menge": _str(mf, "0.01"),
            "optional": pos.optional,
            "ep": _str(ep),
            "gp": _str(gp),
            "preis_roh": _str(preis_roh),
            "selbstkosten": _str(selbstkosten),
            "material": _str(r["material"]),
            "kleinmaterial": _str(r["kleinmaterial"]),
            "mgk": _str(r["mgk"]),
            "lohn_werkstatt": _str(r["lohn_werkstatt"]),
            "lohn_montage": _str(r["lohn_montage"]),
            "fremd": _str(r["fremd"] + r["fremd_zuschlag"]),
            "sonder": _str(r["sonder"]),
            "auftragsanteil": _str(anteil),
            "gewinn": _str(gewinn),
            "stunden_werkstatt": _str(r["stunden_werkstatt"]),
            "stunden_montage": _str(r["stunden_montage"]),
            "lack_m2": _str(r["lack_m2"], "0.01"),
            "arbeit": [{**a, "stunden": _str(a["stunden"]), **({"menge": _str(d(a["menge"]), "0.01")} if "menge" in a else {})} for a in r["arbeitszeilen"]],
            "material_zeilen": [
                {"material_id": z["material"].pk, "bezeichnung": str(z["material"]), "gruppe": z["gruppe"], "menge": _str(z["menge"], "0.001"),
                 "netto": _str(z["netto"], "0.001"), "einheit": z["einheit"], "platten": _str(z["platten"], "0.01") if z["platten"] is not None else None,
                 "kosten": _str(z["kosten"]), "verschnitt": _str(d(z["verschnitt"]), "0.1")}
                for z in r["material_zeilen"]
            ],
            "teile": [_teil_json(t) for t in r["teile"]] if not pos.ist_detail else [],
            "hinweise": r["hinweise"],
            "zaehler": {k: _str(d(v), "0.01") for k, v in r["zaehler"].items()},
        }
        ergebnis_pos.append(zeile)

        if pos.optional:
            summen["optional_netto"] += gp
            continue
        summen["netto"] += gp
        summen["selbstkosten"] += selbstkosten * mf
        summen["material"] += r["material"] * mf
        summen["mgk"] += r["mgk"] * mf
        summen["lohn"] += lohn * mf
        summen["fremd"] += (r["fremd"] + r["fremd_zuschlag"] + r["sonder"]) * mf
        summen["stunden_werkstatt"] += r["stunden_werkstatt"] * mf
        summen["stunden_montage"] += r["stunden_montage"] * mf
        for z in r["material_zeilen"]:
            m = z["material"]
            eintrag = material_gesamt.setdefault(m.pk, {"material": m, "gruppe": z["gruppe"], "menge": NULL, "netto": NULL, "einheit": z["einheit"], "platten": NULL, "kosten": NULL})
            eintrag["menge"] += z["menge"] * mf
            eintrag["netto"] += z["netto"] * mf
            eintrag["kosten"] += z["kosten"] * mf
            if z["platten"] is not None:
                eintrag["platten"] += z["platten"] * mf

    if not verteilen and auftragskosten > 0:
        selbst = auftragskosten
        preis_roh, gewinn = preis_bilden(selbst, auftrag_lohn, NULL, NULL)
        ep = runden_auf(preis_roh, rundung)
        ergebnis_pos.append({"id": None, "bezeichnung": "Planung, Arbeitsvorbereitung und Anfahrt", "menge": "1.00", "optional": False, "ep": _str(ep), "gp": _str(ep),
                             "selbstkosten": _str(selbst), "lohn_werkstatt": _str(auftrag_lohn), "material": "0.00", "gewinn": _str(gewinn), "auftragskosten": True})
        summen["netto"] += ep
        summen["selbstkosten"] += selbst
        summen["lohn"] += auftrag_lohn
    summen["stunden_werkstatt"] += auftrag_stunden["werkstatt"]
    summen["stunden_montage"] += auftrag_stunden["montage"]
    summen["anfahrt"] = anfahrt
    summen["auftragskosten"] = auftragskosten
    summen["gewinn"] = summen["netto"] - summen["selbstkosten"]
    summen["ust_satz"] = ust_satz
    summen["kleinunternehmer"] = kleinunternehmer
    summen["ust"] = geld(summen["netto"] * prozent(ust_satz))
    summen["brutto"] = summen["netto"] + summen["ust"]
    summen["marge_prozent"] = (summen["gewinn"] / summen["netto"] * HUNDERT) if summen["netto"] else NULL
    personen = int(stamm.p.get("montage_personen") or 2) or 1
    summen["montage_tage"] = (summen["stunden_montage"] / personen / 8).quantize(D("0.1"), rounding=ROUND_CEILING) if summen["stunden_montage"] else NULL

    # Platten über alle Positionen: ganze Platten für Bestellung
    material_liste = []
    for e in sorted(material_gesamt.values(), key=lambda x: (_GRUPPEN_REIHENFOLGE.get(x["gruppe"], 9), str(x["material"]))):
        m = e["material"]
        ganze = int(e["platten"].to_integral_value(rounding=ROUND_CEILING)) if e["platten"] else None
        material_liste.append({
            "material_id": m.pk, "bezeichnung": str(m), "dekor": m.dekor, "gruppe": e["gruppe"], "menge": _str(e["menge"], "0.001"), "netto": _str(e["netto"], "0.001"),
            "einheit": e["einheit"], "platten": ganze, "kosten": _str(e["kosten"]), "ek_preis": _str(d(m.ek_preis)),
            "verschnitt_m2": _str(d(ganze) * m.platte_m2 - e["netto"], "0.01") if ganze and m.platte_m2 else None,
        })

    return {
        "berechnet": timezone.now().isoformat(),
        "positionen": ergebnis_pos,
        "auftrag": {"zeilen": [{**z, "stunden": _str(z["stunden"]), "standard": _str(z["standard"])} for z in auftrag_zeilen], "anfahrt": _str(anfahrt), "lohn": _str(auftrag_lohn), "verteilt": verteilen},
        "summen": {k: _str(v) if isinstance(v, Decimal) else v for k, v in summen.items()},
        "material": material_liste,
        "hinweise": list(dict.fromkeys(hinweise)),
        "parameter": {k: (str(v) if isinstance(v, Decimal) else v) for k, v in stamm.p.items()},
    }


_GRUPPEN_REIHENFOLGE = {"platte": 0, "massivholz": 1, "kante": 2, "beschlag": 3, "schubkasten": 4, "glas": 5, "kleinmaterial": 6, "sonstiges": 7}


def _teil_json(t: Teil):
    return {
        "typ": t.typ, "bezeichnung": t.bezeichnung, "anzahl": _str(d(t.anzahl), "0.01"), "laenge": t.laenge, "breite": t.breite, "tiefe": t.tiefe,
        "material": str(t.material) if t.material else "", "fachboeden": t.fachboeden,
    }


def speichern(kalkulation):
    """Rechnet und speichert Ergebnis, Netto und Brutto."""
    ergebnis = berechnen(kalkulation)
    kalkulation.ergebnis = ergebnis
    kalkulation.netto = D(ergebnis["summen"].get("netto", "0"))
    kalkulation.brutto = D(ergebnis["summen"].get("brutto", "0"))
    kalkulation.save(update_fields=["ergebnis", "netto", "brutto", "geaendert"])
    return ergebnis


def in_detail_uebernehmen(pos):
    """Schreibt die aus der Schnellkalkulation erzeugten Bauteile als echte Bauteile fest."""
    from .models import Bauteil

    if pos.ist_detail:
        return
    teile = bauteile_aus_schnellparametern(pos)
    for i, t in enumerate(teile):
        Bauteil.objects.create(
            position=pos, sortierung=(i + 1) * 10, typ=t.typ, bezeichnung=t.bezeichnung, anzahl=t.anzahl, laenge_mm=t.laenge, breite_mm=t.breite,
            tiefe_mm=t.tiefe if t.typ != "schubkasten" else t.korpus_tiefe, material=t.material,
            rueckwand_material=t.rueckwand_material if t.mit_rueckwand else None, kante=t.kante, oberflaeche=t.oberflaeche,
            oberflaeche_beidseitig=t.beidseitig and not t.nur_aussen, fachboeden=t.fachboeden, front_art=t.front_art if t.typ == "front" else ("schubkastenfront" if t.typ == "schubkasten" else ""),
            beschlag_variante=t.beschlag_variante,
        )
    sockel = sum((t.anzahl for t in teile if t.typ == "korpus" and t.sockel), NULL)
    if sockel:
        from .models import Beschlagregel

        regel = Beschlagregel.objects.filter(typ="sockel", aktiv=True).select_related("material").first()
        if regel:
            Bauteil.objects.create(position=pos, sortierung=800, typ="artikel", bezeichnung="Sockelfüße", material=regel.material, menge=d(regel.anzahl) * sockel, ohne_automatik=True)
    if pos.montage_stunden is not None:
        from .models import Arbeitsgang

        ag = Arbeitsgang.objects.filter(bereich="montage").first()
        Bauteil.objects.create(position=pos, sortierung=900, typ="arbeit", bezeichnung="Montage (geschätzt)", arbeitsgang=ag, stunden=pos.montage_stunden, ohne_automatik=True)
    pos.ist_detail = True
    pos.save(update_fields=["ist_detail"])
