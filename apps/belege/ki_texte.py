"""KI-Texte für Belege – mit sauberem Fallback ohne KI.

Die KI formuliert nur Vorschläge; übernommen wird erst, wenn ein Mensch den Text freigibt
(Übernehmen-Knopf bzw. Festschreiben). Erfundene Zusagen sind ausdrücklich verboten.
"""
import logging
import random
import re

from apps.core import ki
from apps.core.models import KIEinstellungen

logger = logging.getLogger(__name__)


def fachliche_meldung(fehler, danach="bitte von Hand erfassen"):
    """Verständlicher Text für ``KINichtVerfuegbar`` – technische Details (Schlüssel, Variablen) nur ins Log.

    ``danach`` beschreibt, was der Nutzer stattdessen tun kann, z. B. „bitte Positionen von Hand erfassen“.
    """
    technisch = str(fehler or "")
    logger.info("KI nicht verfügbar: %s", technisch)
    klein = technisch.lower()
    if "schlüssel" in klein or "api_key" in klein or "api-key" in klein or "deaktiviert" in klein:
        return f"Automatisches Auslesen ist nicht eingerichtet – {danach}."
    if "budget" in klein:
        return f"Das Monatsbudget für die KI ist aufgebraucht – {danach}."
    if "erreichbar" in klein or "verbindung" in klein:
        return f"Die KI ist gerade nicht erreichbar – bitte später erneut versuchen oder {danach.removeprefix('bitte ')}."
    return f"Automatisches Auslesen hat nicht geklappt – {danach}."


def ki_text_meldung(fehler):
    """Wie ``fachliche_meldung``, aber für Text-Vorschläge (Umformulieren, Einleitung …)."""
    technisch = str(fehler or "")
    logger.info("KI-Text nicht verfügbar: %s", technisch)
    klein = technisch.lower()
    if "schlüssel" in klein or "api_key" in klein or "api-key" in klein or "deaktiviert" in klein:
        return "Textvorschläge per KI sind nicht eingerichtet. Den Text bitte von Hand anpassen."
    if "budget" in klein:
        return "Das Monatsbudget für die KI ist aufgebraucht. Den Text bitte von Hand anpassen."
    if "erreichbar" in klein or "verbindung" in klein:
        return "Die KI ist gerade nicht erreichbar. Bitte später erneut versuchen."
    return "Die KI konnte keinen Vorschlag liefern. Bitte später erneut versuchen oder den Text von Hand anpassen."

SYSTEM = """Du schreibst Texte für Angebote, Auftragsbestätigungen und Rechnungen einer deutschen Schreinerei \
(Innenausbau, Möbel nach Maß, Küchen, Innentüren).

Regeln, die immer gelten:
- Deutsch, Sie-Form. Schreibstil des Betriebs: {tonalitaet}
- Verwende ausschließlich Angaben aus den Daten. Erfinde nichts dazu: keine Garantien oder Gewährleistungszusagen, \
keine Liefer- oder Montagetermine und Fristen, keine Preise oder Rabatte, keine Normen, Prüfzeichen oder \
Zertifikate, keine Materialien oder Beschläge, die nicht genannt sind.
- Keine Superlative, keine Werbefloskeln, keine Emojis, kein Markdown (keine Sternchen, keine Überschriften).
- Antworte ausschließlich mit dem fertigen Text, ohne Vorbemerkung."""

STILE = [
    "Beginne mit der Konstruktion bzw. Bauweise.",
    "Beginne mit dem Material und der Oberfläche.",
    "Beginne mit der Funktion im Alltag – sachlich, ohne Werbesprache.",
    "Beginne mit der Einbausituation bzw. den Maßen.",
    "Beginne mit der Ausstattung und den Beschlägen.",
]
FORMEN = [
    "Schreibe einen zusammenhängenden Text aus 3 bis 5 kurzen Sätzen.",
    "Schreibe einen einleitenden Satz und danach 3 bis 6 kurze Aufzählungspunkte, jeder beginnend mit „– “.",
]


def _system():
    einst = KIEinstellungen.aktuell()
    return SYSTEM.format(tonalitaet=einst.tonalitaet.strip()), einst


def _bereinigen(text):
    text = (text or "").strip().strip('"„“')
    text = re.sub(r"\*\*?(.+?)\*\*?", r"\1", text)  # Markdown-Fett entfernen
    text = re.sub(r"^\s*[•*]\s+", "– ", text, flags=re.M)
    text = re.sub(r"^\s*-\s+", "– ", text, flags=re.M)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _stichworte(text):
    teile = re.split(r"[,;\n]+", text or "")
    return [t.strip() for t in teile if t.strip()]


def _gross(text):
    return text[:1].upper() + text[1:] if text else text


# ---------------------------------------------------------------------------
# Positionstext
# ---------------------------------------------------------------------------


def positionstext_fallback(bezeichnung, stichworte, masse_text="", material="", oberflaeche="", details=None):
    details = details or {}
    zeilen = []
    einstieg = random.choice([
        "Anfertigung nach Maß in folgender Ausführung:",
        "Ausführung:",
        f"{_gross(bezeichnung)} nach Maß, bestehend aus:" if bezeichnung else "Ausführung nach Maß:",
    ])
    if material:
        zeilen.append(f"– Material: {material}")
    if oberflaeche:
        zeilen.append(f"– Oberfläche: {oberflaeche}")
    for wort in _stichworte(stichworte):
        zeilen.append(f"– {_gross(wort)}")
    for schluessel, wert in details.items():
        if schluessel in ("montage", "lieferung", "benutzer") or not wert or isinstance(wert, bool):
            continue
        zeilen.append(f"– {_gross(str(schluessel))}: {wert}")
    if masse_text:
        zeilen.append(f"– Maße ca. {masse_text} (B × H × T)" if "×" in masse_text and "(" not in masse_text else f"– Maße: {masse_text}")
    if details.get("montage"):
        zeilen.append("– Lieferung und Montage vor Ort")
    elif details.get("lieferung"):
        zeilen.append("– Lieferung frei Verwendungsstelle")
    if not zeilen:
        return f"{_gross(bezeichnung)} nach Maß gemäß Abstimmung." if bezeichnung else ""
    return "\n".join([einstieg, *zeilen])


def positionstext_mit_quelle(bezeichnung, stichworte, masse_text="", material="", oberflaeche="", details=None, benutzer=None):
    """Liefert (text, ki_benutzt)."""
    details = dict(details or {})
    benutzer = benutzer or details.pop("benutzer", None)
    try:
        system, einst = _system()
        angaben = [
            f"Bezeichnung (steht schon als Überschrift darüber, nicht wiederholen): {bezeichnung}",
            f"Stichworte: {stichworte or '–'}",
        ]
        if masse_text:
            angaben.append(f"Maße: {masse_text}")
        if material:
            angaben.append(f"Material: {material}")
        if oberflaeche:
            angaben.append(f"Oberfläche: {oberflaeche}")
        for schluessel, wert in details.items():
            if wert in (None, "", False):
                continue
            if schluessel == "montage":
                angaben.append("Leistungsumfang: Lieferung und Montage vor Ort")
            elif schluessel == "lieferung":
                angaben.append("Leistungsumfang: Lieferung")
            else:
                angaben.append(f"{schluessel}: {wert}")
        auftrag = (
            "Schreibe den Langtext für eine Angebotsposition (Möbelstück bzw. Leistung). "
            f"{random.choice(FORMEN)} {random.choice(STILE)} "
            "Reihenfolge sinngemäß: Ausführung, Material, Oberfläche, Beschläge/Ausstattung, Maße, Leistungsumfang. "
            "Lieferung oder Montage nur erwähnen, wenn sie unten genannt sind. "
            "Formuliere individuell und nicht schablonenhaft – derselbe Inhalt darf jedes Mal anders klingen.\n\n"
            + "\n".join(angaben)
        )
        text = _bereinigen(ki.anfragen(
            "beleg_positionstext", system, auftrag, modell=einst.modell_texte, max_tokens=700, aufwand="low", benutzer=benutzer,
        ))
        if text:
            return text, True
    except ki.KINichtVerfuegbar as fehler:
        logger.info("KI-Positionstext nicht verfügbar: %s", fehler)
    except Exception:  # KI darf nie den Beleg blockieren
        logger.exception("KI-Positionstext fehlgeschlagen")
    return positionstext_fallback(bezeichnung, stichworte, masse_text, material, oberflaeche, details), False


def positionstext(bezeichnung, stichworte, masse_text="", material="", oberflaeche="", details=None, benutzer=None):
    """Ausführlicher, individueller Angebotstext für ein Möbelstück (Fallback ohne KI aus Stichworten)."""
    return positionstext_mit_quelle(bezeichnung, stichworte, masse_text, material, oberflaeche, details, benutzer)[0]


# ---------------------------------------------------------------------------
# Einleitung, Schlusstext, Erinnerung, Umformulieren
# ---------------------------------------------------------------------------


def _beleg_angaben(beleg):
    positionen = [p.bezeichnung for p in beleg.positionen.all() if p.art in ("leistung", "artikel") and p.bezeichnung][:8]
    return "\n".join([
        f"Belegart: {beleg.get_typ_display()}",
        f"Briefanrede (genau so als erste Zeile verwenden, danach Komma): {beleg.kunde.briefanrede}",
        f"Projekt: {beleg.projekt.titel} (Kommission {beleg.projekt.nummer})",
        f"Kundentyp: {beleg.kunde.get_typ_display()}",
        "Positionen: " + ("; ".join(positionen) if positionen else "–"),
    ])


def _ki_text(zweck, auftrag, benutzer=None, max_tokens=600):
    system, einst = _system()
    return _bereinigen(ki.anfragen(zweck, system, auftrag, modell=einst.modell_texte, max_tokens=max_tokens, aufwand="low", benutzer=benutzer))


def einleitung_mit_quelle(beleg, benutzer=None):
    from .services import EINLEITUNG_KATEGORIEN, platzhalter_ersetzen, standard_baustein

    try:
        text = _ki_text("beleg_einleitung", (
            "Schreibe die Einleitung für diesen Beleg: zuerst die Briefanrede mit Komma, dann eine Leerzeile, dann "
            "2 bis 3 Sätze. Bedanke dich passend zur Belegart (Anfrage, Auftrag) und leite auf die folgenden Positionen "
            "über. Keine Grußformel. Jede Formulierung soll individuell klingen.\n\n" + _beleg_angaben(beleg)
        ), benutzer)
        if text:
            return text, True
    except ki.KINichtVerfuegbar:
        pass
    except Exception:
        logger.exception("KI-Einleitung fehlgeschlagen")
    baustein = standard_baustein(EINLEITUNG_KATEGORIEN.get(beleg.typ, []))
    return (platzhalter_ersetzen(baustein.text, beleg, nur_statische=True) if baustein else ""), False


def schlusstext_mit_quelle(beleg, benutzer=None):
    from .services import SCHLUSS_KATEGORIEN, platzhalter_ersetzen, standard_baustein

    try:
        text = _ki_text("beleg_schlusstext", (
            "Schreibe den Schlusstext für diesen Beleg in 2 bis 3 Sätzen (ohne Grußformel, ohne Anrede). "
            "Angebot: Abstimmung der Details anbieten und Bereitschaft für Fragen. Auftragsbestätigung: um Prüfung "
            "bitten, Termin wird abgestimmt. Rechnung: Dank für den Auftrag. Nenne keine Fristen, Daten oder Beträge – "
            "die stehen bereits im Beleg.\n\n" + _beleg_angaben(beleg)
        ), benutzer)
        if text:
            return text, True
    except ki.KINichtVerfuegbar:
        pass
    except Exception:
        logger.exception("KI-Schlusstext fehlgeschlagen")
    baustein = standard_baustein(SCHLUSS_KATEGORIEN.get(beleg.typ, []))
    return (platzhalter_ersetzen(baustein.text, beleg, nur_statische=True) if baustein else ""), False


def einleitung(beleg, benutzer=None):
    return einleitung_mit_quelle(beleg, benutzer)[0]


def schlusstext(beleg, benutzer=None):
    return schlusstext_mit_quelle(beleg, benutzer)[0]


def erinnerung_mit_quelle(beleg, benutzer=None):
    """Freundlicher Nachfass-Text zu einem offenen Angebot – zum Kopieren in eine E-Mail."""
    from apps.core.models import Firma

    from .models import Textbaustein
    from .services import platzhalter_ersetzen

    try:
        tage = (beleg.nachgefasst_am or beleg.datum)
        text = _ki_text("beleg_erinnerung", (
            "Schreibe eine kurze, freundliche E-Mail, mit der wir bei einem Kunden zu unserem Angebot nachfragen. "
            "Nicht drängen, kein Druck, keine erfundenen Rabatte oder Fristen. Biete an, Fragen zu klären oder die "
            "Planung anzupassen. Beginne mit der Briefanrede, ende mit „Mit freundlichen Grüßen“ und dem Firmennamen.\n\n"
            + _beleg_angaben(beleg)
            + f"\nAngebotsnummer: {beleg.nummer} vom {beleg.datum:%d.%m.%Y}"
            + (f"\nGültig bis: {beleg.gueltig_bis:%d.%m.%Y}" if beleg.gueltig_bis else "")
            + (f"\nZuletzt nachgefragt am: {tage:%d.%m.%Y}" if beleg.nachgefasst_am else "")
            + f"\nFirmenname: {Firma.aktuell().name}"
        ), benutzer, max_tokens=700)
        if text:
            return text, True
    except ki.KINichtVerfuegbar:
        pass
    except Exception:
        logger.exception("KI-Erinnerung fehlgeschlagen")
    baustein = Textbaustein.objects.filter(kategorie=Textbaustein.Kategorie.ERINNERUNG).order_by("-standard", "sortierung").first()
    text = baustein.text if baustein else "{anrede},\n\nwir möchten kurz zu unserem Angebot für „{projekt}“ nachfragen.\n\nMit freundlichen Grüßen\n{firma}"
    return platzhalter_ersetzen(text, beleg), False


def umformulieren(text, hinweis="", benutzer=None):
    """Textbaustein neu formulieren – Platzhalter in geschweiften Klammern bleiben erhalten.

    Wirft ``KINichtVerfuegbar``, wenn keine KI erreichbar ist (dann gibt es nichts umzuformulieren).
    """
    platzhalter = sorted(set(re.findall(r"\{[a-z_]+\}", text or "")))
    auftrag = (
        "Formuliere diesen Textbaustein neu: gleicher Inhalt und gleiche Länge, aber frischer und natürlicher. "
        "Behalte alle Platzhalter in geschweiften Klammern exakt bei"
        + (f" ({', '.join(platzhalter)})" if platzhalter else "")
        + ". Behalte Absätze bei."
        + (f" Hinweis: {hinweis}" if hinweis else "")
        + f"\n\nText:\n{text}"
    )
    return _ki_text("textbaustein", auftrag, benutzer, max_tokens=800)


def fehlende_platzhalter(original, neu):
    return [p for p in sorted(set(re.findall(r"\{[a-z_]+\}", original or ""))) if p not in (neu or "")]
