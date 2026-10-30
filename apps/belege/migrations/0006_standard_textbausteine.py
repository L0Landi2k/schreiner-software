"""Deutsche Standard-Textbausteine für Angebote, Auftragsbestätigungen und Rechnungen.

Platzhalter: {anrede} {projekt} {kommission} {gueltig_bis} {zahlungsziel} {faellig_am} {firma}
Die Texte sind Vorschläge und in der App unter Belege › Textbausteine änderbar.
"""
from django.db import migrations

BAUSTEINE = [
    # (kategorie, titel, standard, sortierung, text)
    (
        "einleitung_angebot", "Angebot – Standard", True, 10,
        "{anrede},\n\nvielen Dank für Ihre Anfrage und Ihr Interesse an unserer Arbeit. Für das Vorhaben „{projekt}“ "
        "bieten wir Ihnen die nachstehenden Leistungen an. Alle Möbel fertigen wir in unserer Werkstatt individuell nach Maß.",
    ),
    (
        "einleitung_angebot", "Angebot – nach Aufmaß vor Ort", False, 20,
        "{anrede},\n\nauf Grundlage unseres Aufmaßes und Ihrer Wünsche unterbreiten wir Ihnen für „{projekt}“ "
        "das folgende Angebot.",
    ),
    (
        "schluss_angebot", "Angebot – Standard", True, 10,
        "Maße, Materialien und Details stimmen wir vor Fertigungsbeginn gemeinsam mit Ihnen ab. Bei Fragen oder "
        "Änderungswünschen sind wir gerne für Sie da – wir freuen uns auf Ihren Auftrag.",
    ),
    (
        "einleitung_ab", "Auftragsbestätigung – Standard", True, 10,
        "{anrede},\n\nvielen Dank für Ihren Auftrag und das entgegengebrachte Vertrauen. Hiermit bestätigen wir Ihnen "
        "die Ausführung der folgenden Leistungen für „{projekt}“ (Kommission {kommission}).",
    ),
    (
        "schluss_ab", "Auftragsbestätigung – Standard", True, 10,
        "Bitte prüfen Sie diese Auftragsbestätigung. Sollte etwas von Ihrer Beauftragung abweichen, geben Sie uns bitte "
        "kurz Bescheid. Den Liefer- und Montagetermin stimmen wir rechtzeitig mit Ihnen ab.",
    ),
    (
        "einleitung_rechnung", "Rechnung – Standard", True, 10,
        "{anrede},\n\nvielen Dank für Ihren Auftrag. Für die ausgeführten Leistungen für „{projekt}“ "
        "(Kommission {kommission}) berechnen wir Ihnen:",
    ),
    (
        "schluss_rechnung", "Rechnung – Dank", True, 10,
        "Wir bedanken uns für Ihren Auftrag und die gute Zusammenarbeit. Bei Fragen zur Rechnung sind wir gerne für "
        "Sie da.",
    ),
    (
        "schluss_rechnung", "Rechnung – mit Zahlungsziel", False, 20,
        "Bitte überweisen Sie den Rechnungsbetrag ohne Abzug innerhalb von {zahlungsziel} Tagen, spätestens bis zum "
        "{faellig_am}, unter Angabe der Rechnungsnummer. Vielen Dank für Ihren Auftrag.",
    ),
    (
        "einleitung_abschlag", "Abschlagsrechnung – Standard", True, 10,
        "{anrede},\n\nwie vereinbart berechnen wir Ihnen für „{projekt}“ (Kommission {kommission}) die folgende "
        "Abschlagszahlung:",
    ),
    (
        "einleitung_schluss", "Schlussrechnung – Standard", True, 10,
        "{anrede},\n\nnach Fertigstellung der Arbeiten für „{projekt}“ (Kommission {kommission}) berechnen wir Ihnen "
        "unsere Leistungen wie folgt. Bereits gestellte Abschlagsrechnungen sind abgezogen.",
    ),
    (
        "einleitung_storno", "Storno – Standard", True, 10,
        "{anrede},\n\nmit diesem Beleg stornieren wir die oben genannte Rechnung in voller Höhe. "
        "Die ursprüngliche Rechnung ist damit gegenstandslos.",
    ),
    (
        "erinnerung", "Freundliche Nachfrage", True, 10,
        "{anrede},\n\nvor einiger Zeit haben wir Ihnen unser Angebot für „{projekt}“ geschickt. Hatten Sie schon "
        "Gelegenheit, es sich in Ruhe anzusehen? Wenn noch Fragen offen sind oder Sie etwas an der Planung ändern "
        "möchten, melden Sie sich gerne – wir passen das Angebot dann an.\n\nDas Angebot ist bis zum {gueltig_bis} "
        "gültig. Wir würden uns freuen, Ihr Projekt umzusetzen.\n\nMit freundlichen Grüßen\n{firma}",
    ),
    (
        "hinweis", "Zahlungsplan mit Abschlägen (Beispiel – bitte anpassen)", False, 10,
        "Zahlungsweise: 40 % Abschlag nach Auftragsbestätigung, 50 % bei Anlieferung, Restbetrag nach Montage und "
        "Abnahme. Die Abschläge werden in der Schlussrechnung verrechnet.",
    ),
    (
        "hinweis", "Holz als Naturprodukt", False, 20,
        "Holz ist ein Naturprodukt: Abweichungen in Farbe und Maserung gegenüber Mustern sind materialtypisch und "
        "kein Mangel.",
    ),
    (
        "hinweis", "Eigentumsvorbehalt", False, 30,
        "Die gelieferte Ware bleibt bis zur vollständigen Bezahlung unser Eigentum.",
    ),
    (
        "position", "Lieferung und Montage", False, 10,
        "Anlieferung frei Verwendungsstelle und fachgerechte Montage durch unsere Monteure, einschließlich Entsorgung "
        "des Verpackungsmaterials.",
    ),
]


def anlegen(apps, schema_editor):
    Textbaustein = apps.get_model("belege", "Textbaustein")
    for kategorie, titel, standard, sortierung, text in BAUSTEINE:
        Textbaustein.objects.get_or_create(
            kategorie=kategorie, titel=titel, defaults={"standard": standard, "sortierung": sortierung, "text": text}
        )


def entfernen(apps, schema_editor):
    Textbaustein = apps.get_model("belege", "Textbaustein")
    for kategorie, titel, *_ in BAUSTEINE:
        Textbaustein.objects.filter(kategorie=kategorie, titel=titel).delete()


class Migration(migrations.Migration):
    dependencies = [("belege", "0005_erweiterungen")]

    operations = [migrations.RunPython(anlegen, entfernen)]
