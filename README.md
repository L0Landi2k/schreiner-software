# Schreiner-Plattform

## Web-App (GitHub Pages)

**Live:** https://l0landi2k.github.io/schreiner-software/

Die Web-App im Ordner [`app/`](app/) läuft ohne Server direkt im Browser und wird bei jedem Push auf `main`
automatisch über GitHub Actions veröffentlicht. Arbeitsablauf in der Reihenfolge der Navigation:

1. **Schnellpreis** – Möbeltyp, Maße, Material, Oberfläche: Preis in einer Minute.
2. **Projekte** – genaue Kalkulation je Position, Angebot als PDF, Zeiten (Soll/Ist), Rechnung (Abschlag,
   Schlussrechnung, Storno), Akte mit Verlauf, Notizen und Montagetermin.
3. **Material & Lager** – Preise, Verschnitt, Bestand, Mindestbestand, Preisliste per CSV.
4. **Bestellungen** – Bestellung je Lieferant aus dem Materialbedarf (ganze Platten, Lager abgezogen),
   Musteranfragen, Export als E-Mail, CSV oder Druck.

Dazu **Kalender** (Montagen und eigene Termine), **Rechnungen** (offene Posten), **Kunden** und eine
**Werkstatt-Ansicht** ohne Preise (mit PIN zurück ins Büro).

Alle Zahlen stehen unter **Kalkulationswerte** (Stundensatz, Zuschläge, Minuten/Material/Verschleiß je Leistung,
Möbeltypen, Beschlagregeln). Ein Feld ändern, alle Preise folgen. Im Code ist kein fachlicher Wert fest verdrahtet;
die Vorbelegung steht ausschließlich in [`app/js/standard.js`](app/js/standard.js). Für einen anderen Betrieb genügt es,
diese Datei bzw. die Einstellungen in der App anzupassen.

**Gemeinsamer Datenstand:** Alle Geräte gleichen dieselbe **Teamdatei** ab, je Datensatz gilt der neueste
Stand (`app/js/abgleich.js`, mit Tests). Zwei Wege unter *Einstellungen → Daten*:
- **Über Microsoft 365** (PCs und Handys, jeder Browser): Die Datei liegt in OneDrive/SharePoint, jede Person
  meldet sich mit ihrem Microsoft-Konto an. Handys werden über einen Einrichtungslink oder QR-Code verbunden.
  So kommen gestempelte Zeiten und Scans von der Baustelle im Büro an. Ohne Netz arbeitet das Gerät weiter und
  trägt nach. Einmalige Einrichtung durch die IT: [`docs/OUTLOOK_EINRICHTEN.md`](docs/OUTLOOK_EINRICHTEN.md).
- **Als Datei im geteilten Ordner** (nur PCs mit Edge/Chrome), ohne Microsoft-Anmeldung.

**Posteingang und Lieferscheine:** Unter *Posteingang* werden Lieferscheine gelesen (PDF, gespeicherte E-Mail,
Text; Scans und Fotos mit eigenem KI-Schlüssel), über Artikelnummer, Bezeichnung, Bestell- oder Kommissionsangabe
dem richtigen Auftrag zugeordnet und ins Lager gebucht. Im Projekt zeigt der Reiter *Material* je Position, ob die
Ware geliefert, bestellt oder noch offen ist. Unklare Lieferscheine bleiben zur Prüfung liegen. Das Outlook-Postfach
lässt sich direkt im Browser anbinden (Microsoft 365, Anmeldung mit PKCE, kein Server, kein Geheimnis); die
einmalige Einrichtung durch die IT steht in [docs/OUTLOOK_EINRICHTEN.md](docs/OUTLOOK_EINRICHTEN.md).

**Kundenordner und Suche:** Jeder Kunde hat einen Ordner mit allen Projekten, Rechnungen, Bestellungen,
Lieferscheinen, Terminen und E-Mails. Die Suche oben links findet über alles hinweg: „Meier“ zeigt den ganzen
Ordner, „Meier 2026“ oder „Küche Meier“ grenzt ein, Schreibweisen wie Meier/Meyer/Maier gelten als gleich.
Projekte tragen Schlagworte (eigene und automatische), die Akte zeigt alle Verknüpfungen.

**Benutzer, Zeiterfassung und Planung:** Der Einrichtungsassistent führt beim ersten Start durch Firma, Team und
Kalkulationswerte; neue Kolleginnen und Kollegen öffnen nur die Teamdatei, wählen ihren Namen und bekommen eine
kurze Einführung. Jede Person hat eine Rolle (Preise sichtbar oder nicht, alle Termine oder nur eigene). Die
Stempeluhr auf der Startseite bucht mit Start, Pause und Beenden auf den Auftrag und die Person; beim Abschluss
entsteht die Nachkalkulation (Stunden je Bereich, Material zum Einkauf, Ergebnis). Der Kalender zeigt je Woche,
wer verplant ist und wie viele Stunden frei sind. Über „Scannen“ fotografiert das Handy Lieferscheine,
Rechnungen und Quittungen; sie werden gelesen und dem Projekt zugeordnet (braucht den eigenen KI-Schlüssel).
Rollen sind ein Sichtschutz je Gerät, kein Passwortschutz.

**Daten und Datenschutz:** Kunden, Projekte, Lager und ein optionaler KI-Schlüssel liegen nur im Browser des
jeweiligen Geräts (IndexedDB des Browsers), niemals in diesem öffentlichen Repository. Sicherung und Übertragung auf ein
anderes Gerät über *Einstellungen → Daten*. Der KI-Schlüssel wird nicht in die Sicherungsdatei geschrieben.

**Entwickeln und prüfen:**
```bash
cd app && python3 -m http.server 8765      # http://localhost:8765
node --test app/tests/*.test.mjs           # Rechenkern
```

Was einen Server braucht (E-Rechnung/DATEV-Export, echte Benutzerkonten mit Rechten), ist in der Server-Version unten umgesetzt.

---

## Server-Version (Django)


Branchensoftware für eine Schreinerei im Innenausbau: vom ersten Anruf über Kalkulation und Angebot
bis zur E-Rechnung, mit Posteingang aus Outlook, Zeiterfassung, Teamkalender und einer Handy-Ansicht
für die Baustelle. Läuft im eigenen Netz auf dem NAS, Zugriff von unterwegs per VPN.

## Was die Plattform kann

| Bereich | Inhalt |
|---|---|
| **Kunden** | Kundendatenbank mit Dublettenprüfung beim Anlegen, Zusammenführen, Import aus Excel und Outlook, Ansprechpartner, Objektadressen, Auswertung nach Umsatz |
| **Projektakte** | Eine Akte je Kommission: Zeitleiste mit Notizen, Mails, Belegen, Lieferscheinen, Fotos, Terminen und Stunden; Status-Pipeline und Tafel; Dateien mit automatischer Kategorie; Aufmaß |
| **Kalkulation** | Schnellkalkulation über Möbeltyp und Maße, Detailkalkulation mit Bauteilen, Vollkostenschema (Material + Verschnitt, Gemeinkosten, Lohn, Fremdleistung, Wagnis und Gewinn), Materialliste mit Plattenanzahl und Beschlägen, Bestellungen je Lieferant |
| **Belege** | Angebot, Auftragsbestätigung, Abschlags- und Schlussrechnung, Gutschrift, Storno; PDF im Firmenlayout; ZUGFeRD und XRechnung; GoBD-Festschreibung; DATEV-Export; Textbausteine; KI-Texte aus Stichworten |
| **Posteingang** | Abruf aus Microsoft 365, Sortierung in Outlook-Ordner (Regeln, sonst KI), Lieferscheine mit Abgleich gegen den Materialbedarf, Eingangsrechnungen (E-Rechnung ohne KI), Auftragsbestätigungen, Altakten-Import aus Scans |
| **Zeiten und Wartung** | Stoppuhr und Stundenbuchung je Kommission, Wochenübersicht, Soll/Ist, Wartungsverträge, Stundenrechnung je Einsatz mit Anfahrt und Material-Bons |
| **Kalender** | Teamkalender (Woche, Monat, Liste) mit Überschneidungswarnung, Abo für Outlook |
| **Mobil** | Handy-App (PWA) für Monteure: heutige Termine, Baustelle mit Navigation, Fotos, Skizze, Notiz, Aufmaß, Stunden, Material-Bon, funktioniert auch ohne Netz |

Rollen: Admin, Inhaber/Meister, Werkstatt, Monteur. Monteure sehen keine Preise und keine Kalkulation und nur
laufende oder eigene Projekte, die Werkstatt keine fremden Stunden. Die Rechte sind je Rolle unter
**Einstellungen → Rollen & Rechte** anpassbar. Alle fachlichen Werte (Stundensätze, Zuschläge, Verschnitt, Zeitwerte,
Preise) sind Platzhalter und in der App unter **Einstellungen** und **Kalkulation → Stammdaten** pflegbar.

## Betrieb auf dem NAS

```bash
git clone https://github.com/L0Landi2k/schreiner-software.git
cd schreiner-software
cp .env.example .env && nano .env      # Schlüssel, Passwörter, Adressen eintragen
docker compose up -d --build
```

Danach `http://<NAS-IP>:8000` öffnen und mit `ADMIN_BENUTZER` / `ADMIN_PASSWORT` aus der `.env` anmelden. Die Startseite
führt mit der Karte **Erste Schritte** durch die Einrichtung: Firmendaten, Kalkulationssätze, Mitarbeiter, Kundenimport,
Postfach und KI. Mit Platzhaltern in der `.env` startet die Plattform absichtlich nicht.

Ausführlich (VPN/HTTPS, Microsoft 365, Claude API, Sicherung, Updates): [docs/BETRIEB.md](docs/BETRIEB.md).

## Entwicklung

```bash
python -m venv .venv && . .venv/bin/activate && pip install -r requirements-dev.txt
cp .env.example .env        # DJANGO_DEBUG=1 und POSTGRES_* für die lokale Datenbank setzen
python manage.py migrate && python manage.py plattform_einrichten --demo
python manage.py runserver
TESTING=1 pytest tests apps
```

Technik: Django 5.2, PostgreSQL 16, HTMX und Alpine.js (ohne Build-Schritt), WeasyPrint, drafthorse/factur-x,
Anthropic SDK, Microsoft Graph. Hinweise für die Weiterentwicklung stehen in [CLAUDE.md](CLAUDE.md).
