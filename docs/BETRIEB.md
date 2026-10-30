# Betrieb auf dem NAS

Die Plattform läuft als Docker-Compose-Projekt mit vier Containern:

| Container | Aufgabe |
|-----------|---------|
| `db`      | PostgreSQL 16 – alle Daten außer Dateien |
| `web`     | Die Plattform selbst (Gunicorn, Port 8000) |
| `worker`  | Holt alle 5 Minuten Mails aus Microsoft 365, sortiert sie, liest Lieferscheine und Rechnungen aus |
| `backup`  | Sichert jede Nacht Datenbank und Dateien nach `./sicherung` |

Alle Daten liegen im Projektordner auf dem NAS:

```
schreiner-software/
├── daten/datenbank/   PostgreSQL
├── daten/dateien/     Projektakten, Fotos, Belege (PDF/XML), Scans
└── sicherung/         nächtliche Sicherungen (30 Tage)
```

## Erstinstallation

Voraussetzung: NAS mit Docker / Container Manager (z. B. Synology DSM 7.2+, QNAP Container Station, Unraid) und SSH-Zugang.

```bash
git clone https://github.com/L0Landi2k/schreiner-software.git
cd schreiner-software
cp .env.example .env
nano .env                      # mindestens DJANGO_SECRET_KEY, POSTGRES_PASSWORD, ADMIN_* setzen
mkdir -p daten/dateien sicherung && sudo chown -R 1000:1000 daten/dateien
docker compose up -d --build
docker compose logs -f web     # bis "Listening at: http://0.0.0.0:8000"
```

Danach im Browser `http://<NAS-IP>:8000` öffnen und mit `ADMIN_BENUTZER` / `ADMIN_PASSWORT` anmelden.
Der erste Start legt automatisch Nummernkreise, Materialarten, Materialien, Oberflächen, Zeitwerte,
Beschlagregeln, Möbeltypen und Lieferanten an (alles Platzhalter, in der App änderbar).

Beispieldaten zum Ausprobieren (Demo-Kunden, -Projekte und Benutzer `meister`, `werkstatt`, `monteur`
mit Passwort `demo-passwort`):

```bash
docker compose exec web python manage.py plattform_einrichten --demo
```

## Zugriff von unterwegs (VPN) und HTTPS für die Handy-App

Empfehlung: **Tailscale** auf dem NAS (Paket im Synology-Paketzentrum bzw. Docker) und auf jedem Handy/Laptop.
Dann ist die Plattform nur für eingeloggte Geräte erreichbar – kein offener Port im Router.

Die Mobil-Ansicht kann als App auf den Startbildschirm gelegt werden und offline Fotos und Stunden
zwischenspeichern. Das funktioniert nur über **HTTPS**. Mit Tailscale geht das ohne eigenes Zertifikat:

```bash
tailscale serve --bg 8000          # auf dem NAS
# → https://<nas-name>.<tailnet>.ts.net
```

Diese Adresse in `.env` bei `DJANGO_ALLOWED_HOSTS` und `DJANGO_CSRF_TRUSTED_ORIGINS` eintragen,
`DJANGO_SECURE_COOKIES=1` setzen und `docker compose up -d` ausführen.

Alternative ohne Tailscale: Reverse Proxy des NAS (Synology: Systemsteuerung → Anmeldeportal → Erweitert → Reverse Proxy)
mit Let's-Encrypt-Zertifikat auf Port 8000 – dann aber Zugriff nur über das vorhandene VPN der Fritzbox o. ä. freigeben.

## Microsoft 365 / Outlook anbinden

Einmalig durch den IT-Ansprechpartner im Microsoft-Entra-Admin-Center:

1. **App-Registrierung** anlegen: „Schreiner-Plattform“, nur dieses Verzeichnis.
2. **API-Berechtigungen** → Microsoft Graph → *Anwendungsberechtigungen*: `Mail.ReadWrite` (Mails lesen, in Ordner verschieben),
   danach „Administratorzustimmung erteilen“.
3. Empfohlen: Zugriff per **Application Access Policy** auf die betroffenen Postfächer beschränken
   (`New-ApplicationAccessPolicy -AccessRight RestrictAccess …`).
4. **Geheimen Clientschlüssel** erzeugen (Laufzeit 24 Monate, Ablaufdatum notieren).
5. Werte in `.env` eintragen: `M365_TENANT_ID` (Verzeichnis-ID), `M365_CLIENT_ID` (Anwendungs-ID), `M365_CLIENT_SECRET`.
6. `docker compose up -d` und in der App unter **Posteingang → Postfächer** die Postfächer anlegen und „Verbindung testen“.

## Claude API (KI)

API-Schlüssel unter https://console.anthropic.com anlegen, in `.env` als `ANTHROPIC_API_KEY` eintragen,
`docker compose up -d`. Monatsbudget (Standard 150 €) und Modelle stehen unter **Einstellungen → KI & Budget**.
Ohne Schlüssel oder bei erreichtem Budget arbeitet die Plattform mit Textbausteinen und manueller Eingabe weiter.

## Updates

```bash
cd schreiner-software
git pull
docker compose up -d --build       # Migrationen laufen beim Start automatisch
```

## Sicherung und Wiederherstellung

Die Sicherung läuft jede Nacht um `SICHERUNG_UHRZEIT` (Standard 02:30) und behält `SICHERUNG_TAGE` Tage.
Sofort sichern: `docker compose exec backup /bin/sh /backup.sh jetzt`.

**Bitte den Ordner `sicherung/` zusätzlich außer Haus sichern** (Synology Hyper Backup in die Cloud oder auf eine USB-Platte) –
GoBD verlangt 10 Jahre Aufbewahrung für Rechnungen.

Wiederherstellen:

```bash
docker compose stop web worker
docker compose exec -T db pg_restore -U schreiner -d schreiner --clean --if-exists < sicherung/datenbank_JJJJ-MM-TT_HHMM.dump
tar -xzf sicherung/dateien_JJJJ-MM-TT_HHMM.tar.gz -C daten/
docker compose start web worker
```

## Nützliche Befehle

```bash
docker compose ps                                        # läuft alles?
docker compose logs -f web worker                        # Protokolle
docker compose exec web python manage.py createsuperuser # weiterer Admin
docker compose exec web python manage.py plattform_einrichten   # Stammdaten ergänzen (überschreibt nichts)
docker compose exec web python manage.py posteingang_abrufen    # Mails sofort abrufen
```
