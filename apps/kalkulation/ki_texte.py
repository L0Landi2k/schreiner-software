"""Angebotstexte aus Stichworten: mit Claude, sonst aus Vorlagen.

Ein Aufruf für alle Positionen einer Kalkulation (spart Kosten). Ohne KI entsteht ein
sauberer Text aus Möbeltyp-Vorlage, Maßen, Material und Stichworten.
"""
import logging

from apps.core import ki

logger = logging.getLogger(__name__)

SYSTEM = """Du schreibst Positionstexte für Angebote einer Schreinerei (Innenausbau, Möbel nach Maß).
Stil: sachlich, hochwertig, präzise, ohne Werbefloskeln und ohne Superlative. Deutsch, Sie-Form ist nicht nötig, da es Leistungsbeschreibungen sind.
Jede Position bekommt
- kurztext: prägnante Bezeichnung, höchstens 70 Zeichen (z. B. "Einbauschrank Dachschräge, weiß lackiert")
- langtext: 2 bis 6 kurze Zeilen Leistungsbeschreibung. Nenne Maße (B × H × T in mm), Korpus- und Frontmaterial, Oberfläche,
  Ausstattung (Türen, Schubkästen, Fachböden, Beschläge) und die Montage, soweit angegeben. Keine Preise. Nichts erfinden, was nicht in den Angaben steht.
  Zeilen mit "– " beginnen."""

SCHEMA = {
    "type": "object",
    "properties": {
        "positionen": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"nr": {"type": "integer"}, "kurztext": {"type": "string"}, "langtext": {"type": "string"}},
                "required": ["nr", "kurztext", "langtext"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["positionen"],
    "additionalProperties": False,
}


def _angaben(pos, zeile=None):
    teile = [f"Bezeichnung: {pos.bezeichnung}", f"Menge: {pos.menge}"]
    if pos.moebeltyp_id:
        teile.append(f"Möbeltyp: {pos.moebeltyp.name}")
        if pos.moebeltyp.textvorlage:
            teile.append(f"Vorlage: {pos.moebeltyp.textvorlage}")
    if pos.masse_text:
        teile.append(f"Maße B × H × T: {pos.masse_text}")
    if pos.material_id:
        teile.append(f"Korpus: {pos.material.bezeichnung}" + (f" ({pos.material.dekor})" if pos.material.dekor else ""))
    if pos.front_material_id:
        teile.append(f"Fronten: {pos.front_material.bezeichnung}")
    if pos.oberflaeche_id:
        teile.append(f"Oberfläche: {pos.oberflaeche.name} ({pos.get_oberflaeche_umfang_display()})")
    if pos.anzahl_schubkaesten:
        teile.append(f"Schubkästen: {pos.anzahl_schubkaesten}")
    if pos.anzahl_tueren:
        teile.append(f"Türen: {pos.anzahl_tueren}")
    if zeile and zeile.get("teile"):
        tueren = sum(float(t["anzahl"]) for t in zeile["teile"] if t["typ"] == "front")
        fachboeden = sum(int(t["fachboeden"] or 0) for t in zeile["teile"] if t["typ"] == "korpus")
        if tueren and not pos.anzahl_tueren:
            teile.append(f"Türen (errechnet): {int(tueren)}")
        if fachboeden:
            teile.append(f"Fachböden: {fachboeden}")
    if pos.stichworte:
        teile.append(f"Stichworte: {pos.stichworte}")
    if pos.langtext:
        teile.append(f"Vorhandener Text (verbessern, Inhalt behalten): {pos.langtext}")
    return "\n".join(teile)


def vorlage_text(pos, zeile=None):
    """Text ohne KI."""
    zeilen = []
    if pos.moebeltyp_id and pos.moebeltyp.textvorlage:
        zeilen.append(pos.moebeltyp.textvorlage)
    if pos.masse_text:
        zeilen.append(f"Maße (B × H × T): {pos.masse_text}")
    if pos.material_id:
        zeilen.append(f"Korpus: {pos.material.dekor or pos.material.bezeichnung}")
    if pos.front_material_id and pos.front_material_id != pos.material_id:
        zeilen.append(f"Fronten: {pos.front_material.dekor or pos.front_material.bezeichnung}")
    if pos.oberflaeche_id:
        zeilen.append(f"Oberfläche: {pos.oberflaeche.name}")
    if zeile and zeile.get("teile"):
        tueren = int(sum(float(t["anzahl"]) for t in zeile["teile"] if t["typ"] == "front"))
        fachboeden = sum(int(t["fachboeden"] or 0) for t in zeile["teile"] if t["typ"] == "korpus")
        ausstattung = []
        if tueren:
            ausstattung.append(f"{tueren} Tür{'en' if tueren != 1 else ''}")
        if pos.anzahl_schubkaesten:
            ausstattung.append(f"{pos.anzahl_schubkaesten} Schubkäst{'en' if pos.anzahl_schubkaesten != 1 else 'en'} mit Vollauszug")
        if fachboeden:
            ausstattung.append(f"{fachboeden} Fachböden")
        if ausstattung:
            zeilen.append("Ausstattung: " + ", ".join(ausstattung))
    if pos.stichworte:
        zeilen.append(pos.stichworte[:1].upper() + pos.stichworte[1:])
    return pos.bezeichnung, "\n".join(f"– {z}" for z in zeilen)


def texte_fuer(kalkulation, positionen, benutzer=None):
    """Liefert {pos.pk: (kurztext, langtext)} und ob die KI benutzt wurde."""
    zeilen = {z.get("id"): z for z in (kalkulation.ergebnis or {}).get("positionen", [])}
    ergebnis = {p.pk: vorlage_text(p, zeilen.get(p.pk)) for p in positionen}
    if not ki.verfuegbar():
        return ergebnis, False
    anfrage = "\n\n".join(f"Position {i}:\n{_angaben(p, zeilen.get(p.pk))}" for i, p in enumerate(positionen, start=1))
    try:
        antwort = ki.anfragen("angebotstexte", SYSTEM, anfrage, schema=SCHEMA, max_tokens=4000, aufwand="low", benutzer=benutzer)
    except ki.KINichtVerfuegbar as fehler:
        logger.info("Angebotstexte ohne KI: %s", fehler)
        return ergebnis, False
    for eintrag in antwort.get("positionen", []):
        idx = eintrag.get("nr", 0) - 1
        if 0 <= idx < len(positionen):
            p = positionen[idx]
            ergebnis[p.pk] = ((eintrag.get("kurztext") or p.bezeichnung)[:200], eintrag.get("langtext") or ergebnis[p.pk][1])
    return ergebnis, True
