# Schreiner-Plattform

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
