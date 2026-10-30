"""Lieferschein ↔ Materialbedarf: Zuordnung vorschlagen, bestätigen, zurücknehmen.

Stufe 2 des Lieferschein-Workflows. Jede Position wird mit dem offenen bzw.
bestellten Materialbedarf aller laufenden Projekte verglichen (Artikelnummer,
Dekor, Bezeichnung, Kommission, Bestellnummer). Die Menge wird auf die besten
Treffer verteilt – z. B. 5 weiße Platten → 3 für Projekt A, 2 für Projekt B.
Ein Mensch bestätigt; erst dann werden ``geliefert_menge`` und Status gebucht.
"""
import re
import unicodedata
from decimal import Decimal

from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone

from .models import Lieferschein, LieferscheinPosition, LieferscheinZuordnung

D = Decimal
SCHWELLE = 45  # ab diesen Punkten wird automatisch vorgeschlagen

EINHEITEN = {
    "stk": "Stk", "st": "Stk", "stck": "Stk", "stuck": "Stk", "stueck": "Stk", "pcs": "Stk", "pc": "Stk", "x": "Stk",
    "platte": "Stk", "platten": "Stk", "plt": "Stk", "tafel": "Stk", "tafeln": "Stk", "c62": "Stk", "h87": "Stk",
    "m2": "m²", "m²": "m²", "qm": "m²", "mtk": "m²",
    "lfm": "lfm", "lfdm": "lfm", "m": "lfm", "mtr": "lfm", "lm": "lfm", "mtr.": "lfm",
    "m3": "m³", "m³": "m³", "mtq": "m³",
    "paar": "Paar", "pr": "Paar", "par": "Paar",
    "set": "Set", "satz": "Set",
    "pak": "Pak", "paket": "Pak", "pck": "Pak", "pkt": "Pak", "ve": "Pak", "kar": "Pak", "karton": "Pak",
    "kg": "kg", "kgm": "kg", "l": "l", "ltr": "l", "ltr.": "l",
}
STUECK_EINHEITEN = {"Stk"}


def einheit_norm(wert):
    schluessel = (wert or "").strip().lower().rstrip(".")
    return EINHEITEN.get(schluessel, (wert or "").strip() or "Stk")


def _norm(text):
    text = unicodedata.normalize("NFKD", str(text or ""))
    text = "".join(z for z in text if not unicodedata.combining(z)).lower().replace("ß", "ss")
    return text


def _kompakt(text):
    return re.sub(r"[^a-z0-9]", "", _norm(text))


def _woerter(text):
    return {w for w in re.split(r"[^a-z0-9]+", _norm(text)) if len(w) >= 3 or w.isdigit()}


def _bedarf_offen(bedarf, einheit):
    """Offene Menge eines Bedarfs in der Einheit der Lieferschein-Position (Stk ↔ Platten)."""
    rest = (bedarf.menge or D("0")) - (bedarf.geliefert_menge or D("0"))
    if einheit in STUECK_EINHEITEN and bedarf.plattenanzahl and einheit_norm(bedarf.einheit) not in STUECK_EINHEITEN:
        if not bedarf.menge:
            return D(bedarf.plattenanzahl)
        anteil = rest / bedarf.menge
        return (anteil * bedarf.plattenanzahl).quantize(D("0.001"))
    return rest


def _in_bedarfseinheit(bedarf, menge, einheit):
    """Rechnet eine gelieferte Menge in die Einheit des Bedarfs um (für geliefert_menge)."""
    if einheit in STUECK_EINHEITEN and bedarf.plattenanzahl and einheit_norm(bedarf.einheit) not in STUECK_EINHEITEN:
        return (D(menge) / D(bedarf.plattenanzahl) * bedarf.menge).quantize(D("0.001"))
    return D(menge)


def _passt_einheit(bedarf, einheit):
    eb = einheit_norm(bedarf.einheit)
    if eb == einheit:
        return True
    return einheit in STUECK_EINHEITEN and bool(bedarf.plattenanzahl)


def offene_bedarfe(lieferant=None):
    from apps.kalkulation.models import Materialbedarf
    from apps.projekte.models import Projekt

    qs = Materialbedarf.objects.filter(
        status__in=[Materialbedarf.Status.OFFEN, Materialbedarf.Status.BESTELLT],
        geliefert_menge__lt=F("menge"),
        projekt__status__in=Projekt.OFFENE_STATUS,
    ).select_related("projekt", "projekt__kunde", "material", "bestellung", "lieferant").prefetch_related("material__lieferantenpreise")
    if lieferant is not None:
        qs = qs.filter(Q(lieferant=lieferant) | Q(lieferant__isnull=True) | Q(bestellung__lieferant=lieferant))
    return qs


def _projekt_im_text(projekt, text):
    if not text:
        return False
    kompakt = _kompakt(text)
    if projekt.nummer and _kompakt(projekt.nummer) in kompakt:
        return True
    namen = [projekt.kunde.nachname, projekt.kunde.firma]
    return any(n and len(n) >= 4 and _kompakt(n) in kompakt for n in namen)


def bewerten(position, bedarf, lieferschein=None):
    """Punkte (0–100+) und Begründung, wie gut ein Bedarf zur Position passt."""
    lieferschein = lieferschein or position.lieferschein
    punkte, gruende = 0, []
    einheit = einheit_norm(position.einheit)

    art_pos = _kompakt(position.artikelnummer)
    art_bedarf = {_kompakt(bedarf.artikelnummer)}
    if bedarf.material_id:
        art_bedarf |= {_kompakt(p.artikelnummer) for p in bedarf.material.lieferantenpreise.all() if p.artikelnummer}
    art_bedarf.discard("")
    if art_pos and len(art_pos) >= 3 and art_pos in art_bedarf:
        punkte += 60
        gruende.append("Artikelnummer stimmt")

    dekor_pos = _kompakt(position.dekor)
    dekor_quellen = [bedarf.dekor, bedarf.bezeichnung]
    if bedarf.material_id:
        dekor_quellen += [bedarf.material.dekor, bedarf.material.dekornummer]
    dekor_bedarf = " ".join(_kompakt(t) for t in dekor_quellen if t)
    if dekor_pos and len(dekor_pos) >= 3 and dekor_pos in dekor_bedarf:
        punkte += 30
        gruende.append(f"Dekor {position.dekor}")
    elif bedarf.material_id and bedarf.material.dekornummer and _kompakt(bedarf.material.dekornummer) in _kompakt(f"{position.bezeichnung} {position.dekor}"):
        punkte += 30
        gruende.append(f"Dekor {bedarf.material.dekornummer}")

    w_pos = _woerter(f"{position.bezeichnung} {position.dekor}")
    w_bed = _woerter(f"{bedarf.bezeichnung} {bedarf.dekor}")
    if w_pos and w_bed:
        gemeinsam = w_pos & w_bed
        anteil = len(gemeinsam) / max(min(len(w_pos), len(w_bed)), 1)
        if anteil >= 0.3:
            punkte += int(25 * min(anteil, 1))
            if not gruende:
                gruende.append("Bezeichnung ähnlich")

    if _passt_einheit(bedarf, einheit):
        punkte += 5
    else:
        punkte -= 20

    komm_text = " ".join(t for t in [position.kommission, position.bestellnummer, lieferschein.kommission] if t)
    if _projekt_im_text(bedarf.projekt, komm_text):
        punkte += 40
        gruende.append(f"Kommission {bedarf.projekt.nummer}")

    bestellnr = position.bestellnummer or lieferschein.bestellnummer
    if bedarf.bestellung_id and (
        (bestellnr and _kompakt(bedarf.bestellung.nummer) == _kompakt(bestellnr))
        or (lieferschein.bestellung_id and lieferschein.bestellung_id == bedarf.bestellung_id)
    ):
        punkte += 40
        gruende.append(f"Bestellung {bedarf.bestellung.nummer}")

    if lieferschein.lieferant_id and bedarf.lieferant_id == lieferschein.lieferant_id:
        punkte += 5
    if bedarf.status == "bestellt":
        punkte += 5
    return max(punkte, 0), " · ".join(gruende)


def kandidaten(position, limit=8, bedarfe=None):
    """Sortierte Liste ``[(bedarf, punkte, begruendung, offen)]`` für eine Position."""
    lieferschein = position.lieferschein
    bedarfe = bedarfe if bedarfe is not None else list(offene_bedarfe(lieferschein.lieferant))
    einheit = einheit_norm(position.einheit)
    liste = []
    for bedarf in bedarfe:
        punkte, grund = bewerten(position, bedarf, lieferschein)
        offen = _bedarf_offen(bedarf, einheit)
        if offen <= 0:
            continue
        liste.append((bedarf, punkte, grund, offen))
    liste.sort(key=lambda t: (-t[1], t[0].projekt.montage_von or timezone.localdate().replace(year=2999), t[0].projekt.angelegt))
    return liste[:limit]


@transaction.atomic
def vorschlagen(lieferschein):
    """Erzeugt Zuordnungsvorschläge für alle Positionen (bestätigte bleiben unangetastet).

    Liefert die Anzahl der Vorschläge. Status: vorgeschlagen bzw. pruefen.
    """
    if lieferschein.status == Lieferschein.Status.ZUGEORDNET:
        return 0
    LieferscheinZuordnung.objects.filter(position__lieferschein=lieferschein, status=LieferscheinZuordnung.Status.VORGESCHLAGEN).delete()
    bedarfe = list(offene_bedarfe(lieferschein.lieferant))
    verbraucht = {}  # bedarf.pk → in diesem Lauf bereits verteilte Menge (Positionseinheit)
    anzahl = 0
    for position in lieferschein.positionen.all():
        rest = position.menge - position.zugeordnet_menge
        if rest <= 0:
            continue
        for bedarf, punkte, grund, offen in kandidaten(position, limit=20, bedarfe=bedarfe):
            if punkte < SCHWELLE or rest <= 0:
                continue
            frei = offen - verbraucht.get(bedarf.pk, D("0"))
            if frei <= 0:
                continue
            menge = min(rest, frei)
            LieferscheinZuordnung.objects.create(
                position=position, projekt=bedarf.projekt, materialbedarf=bedarf, menge=menge, punkte=min(punkte, 999), begruendung=grund[:300]
            )
            verbraucht[bedarf.pk] = verbraucht.get(bedarf.pk, D("0")) + menge
            rest -= menge
            anzahl += 1
    if lieferschein.status != Lieferschein.Status.WARTET:
        lieferschein.status = Lieferschein.Status.VORGESCHLAGEN if anzahl else Lieferschein.Status.PRUEFEN
        if not anzahl and lieferschein.positionen.exists():
            lieferschein.hinweis = "Kein passender offener Materialbedarf gefunden – bitte Projekt zuordnen oder ohne Projekt ablegen."
        lieferschein.save(update_fields=["status", "hinweis"])
    return anzahl


@transaction.atomic
def bestaetigen(lieferschein, benutzer=None):
    """Bucht alle vorgeschlagenen Zuordnungen: geliefert_menge, Status Bedarf/Bestellung, Akte."""
    from apps.core.audit import protokollieren
    from apps.kalkulation.models import Bestellung, Materialbedarf

    lieferschein = Lieferschein.objects.select_for_update().get(pk=lieferschein.pk)
    jetzt = timezone.now()
    bestellungen = set()
    zuordnungen = LieferscheinZuordnung.objects.filter(
        position__lieferschein=lieferschein, status=LieferscheinZuordnung.Status.VORGESCHLAGEN
    ).select_related("position", "materialbedarf")
    anzahl = 0
    for z in zuordnungen:
        if z.menge <= 0:
            z.delete()
            continue
        if z.materialbedarf_id:
            bedarf = Materialbedarf.objects.select_for_update().get(pk=z.materialbedarf_id)
            gebucht = _in_bedarfseinheit(bedarf, z.menge, einheit_norm(z.position.einheit))
            z.bedarf_status_vorher = bedarf.status
            bedarf.geliefert_menge = (bedarf.geliefert_menge or D("0")) + gebucht
            if bedarf.geliefert_menge >= bedarf.menge - D("0.001"):
                bedarf.status = Materialbedarf.Status.GELIEFERT
            bedarf.save(update_fields=["geliefert_menge", "status"])
            z.gebucht_menge = gebucht
            if bedarf.bestellung_id:
                bestellungen.add(bedarf.bestellung_id)
        z.status = LieferscheinZuordnung.Status.BESTAETIGT
        z.bestaetigt_von = benutzer
        z.bestaetigt_am = jetzt
        z.save()
        anzahl += 1
    for bestellung in Bestellung.objects.filter(pk__in=bestellungen):
        offen = bestellung.positionen.exclude(status=Materialbedarf.Status.GELIEFERT).exists()
        neu = Bestellung.Status.TEILGELIEFERT if offen else Bestellung.Status.GELIEFERT
        if bestellung.status != neu and bestellung.status != Bestellung.Status.STORNIERT:
            bestellung.status = neu
            bestellung.save(update_fields=["status"])
    lieferschein.status = Lieferschein.Status.ZUGEORDNET if lieferschein_hat_zuordnung(lieferschein) else Lieferschein.Status.ABGELEGT
    lieferschein.bestaetigt_von = benutzer
    lieferschein.bestaetigt_am = jetzt
    lieferschein.hinweis = ""
    lieferschein.save(update_fields=["status", "bestaetigt_von", "bestaetigt_am", "hinweis"])
    protokollieren("lieferschein_bestaetigt", lieferschein, {"zuordnungen": anzahl}, benutzer=benutzer)
    _suchindex(lieferschein)
    return anzahl


def lieferschein_hat_zuordnung(lieferschein):
    return LieferscheinZuordnung.objects.filter(position__lieferschein=lieferschein).exists()


@transaction.atomic
def zuruecknehmen(lieferschein, benutzer=None):
    """Hebt eine Bestätigung auf und bucht geliefert_menge zurück – für Korrekturen."""
    from apps.core.audit import protokollieren
    from apps.kalkulation.models import Materialbedarf

    for z in LieferscheinZuordnung.objects.filter(position__lieferschein=lieferschein, status=LieferscheinZuordnung.Status.BESTAETIGT).select_related("materialbedarf"):
        if z.materialbedarf_id and z.gebucht_menge:
            bedarf = Materialbedarf.objects.select_for_update().get(pk=z.materialbedarf_id)
            bedarf.geliefert_menge = max((bedarf.geliefert_menge or D("0")) - z.gebucht_menge, D("0"))
            if bedarf.status == Materialbedarf.Status.GELIEFERT and bedarf.geliefert_menge < bedarf.menge:
                vorher = z.bedarf_status_vorher if z.bedarf_status_vorher and z.bedarf_status_vorher != Materialbedarf.Status.GELIEFERT else ""
                bedarf.status = vorher or (Materialbedarf.Status.BESTELLT if bedarf.bestellung_id else Materialbedarf.Status.OFFEN)
            bedarf.save(update_fields=["geliefert_menge", "status"])
        z.status = LieferscheinZuordnung.Status.VORGESCHLAGEN
        z.gebucht_menge = D("0")
        z.bedarf_status_vorher = ""
        z.bestaetigt_von = None
        z.bestaetigt_am = None
        z.save()
    lieferschein.status = Lieferschein.Status.VORGESCHLAGEN if lieferschein_hat_zuordnung(lieferschein) else Lieferschein.Status.PRUEFEN
    lieferschein.bestaetigt_am = None
    lieferschein.bestaetigt_von = None
    lieferschein.save(update_fields=["status", "bestaetigt_am", "bestaetigt_von"])
    protokollieren("lieferschein_zurueckgenommen", lieferschein, benutzer=benutzer)
    _suchindex(lieferschein)


def zuordnung_hinzufuegen(position, projekt, menge=None, materialbedarf=None):
    """Manuelle Zuordnung (Aufteilen): Standardmenge = Rest der Position bzw. offener Bedarf."""
    rest = position.rest
    if menge is None:
        menge = rest
        if materialbedarf is not None:
            menge = min(rest, _bedarf_offen(materialbedarf, einheit_norm(position.einheit))) or rest
    if menge <= 0:
        menge = D("1")
    grund = "manuell zugeordnet"
    punkte = 0
    if materialbedarf is not None:
        punkte, g = bewerten(position, materialbedarf)
        grund = g or grund
    z = LieferscheinZuordnung.objects.create(position=position, projekt=projekt, materialbedarf=materialbedarf, menge=menge, punkte=min(punkte, 999), begruendung=grund[:300])
    ls = position.lieferschein
    if ls.status in (Lieferschein.Status.PRUEFEN, Lieferschein.Status.ABGELEGT):
        ls.status = Lieferschein.Status.VORGESCHLAGEN
        ls.save(update_fields=["status"])
    return z


def _suchindex(lieferschein):
    from apps.core.suche import indexieren

    try:
        indexieren(lieferschein)
    except Exception:
        pass


def position_status(position):
    """(klasse, text) für die Anzeige des Zuordnungsstands einer Position."""
    zugeordnet = position.zugeordnet_menge
    if zugeordnet <= 0:
        return ("warn", "nicht zugeordnet")
    if zugeordnet < position.menge:
        return ("info", f"Rest {_menge_text(position.menge - zugeordnet)} {position.einheit}")
    if zugeordnet > position.menge:
        return ("bad", f"{_menge_text(zugeordnet - position.menge)} {position.einheit} zu viel")
    return ("ok", "vollständig")


def _menge_text(menge):
    menge = D(menge)
    text = f"{menge.normalize():f}" if menge == menge.to_integral() else f"{menge.quantize(D('0.01')):f}"
    return text.replace(".", ",")


__all__ = [
    "LieferscheinPosition", "bestaetigen", "bewerten", "einheit_norm", "kandidaten", "offene_bedarfe",
    "position_status", "vorschlagen", "zuordnung_hinzufuegen", "zuruecknehmen",
]
