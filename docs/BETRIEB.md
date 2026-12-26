# Betrieb auf dem eigenen Server

Eine Anleitung für jeden Betrieb, egal ob 5 oder 100 Leute. Dieselbe Software läuft bei allen gleich; nur die
Einstellungen in der Datei `.env` unterscheiden sich. Aufbau und Rechte: `docs/ARCHITEKTUR_SERVER.md`.

## Schnellweg ohne IT: gemieteter Server (empfohlen)

Für Betriebe ohne eigene IT. Die Schritt-für-Schritt-Fassung mit Bildschirmwegen steht in der Checkliste bis zum
Live-Gang (Link in der App unter Einstellungen); hier die technische Zusammenfassung.

1. Cloud-Server mit Ubuntu 24.04 bestellen (z. B. Hetzner CX33, 4 Kerne, 8 GB; Backups des Anbieters anhaken).
   Unter „Cloud config“ einfügen:
   ```
   #cloud-config
   runcmd:
     - curl -fsSL https://raw.githubusercontent.com/L0Landi2k/schreiner-software/main/installieren.sh | FIRMA="…" PASSWORT="mind. 12 Zeichen" MELDUNG_URL="https://hc-ping.com/…" bash
   ```
   Alternativ in der Server-Konsole als root: `curl -fsSL …/installieren.sh | bash` (fragt nach).
2. `installieren.sh` richtet ein: Docker, Plattform in `/opt/schreiner-plattform`, `.env` mit Zufallsschlüsseln,
   Firewall (22/80/443), unbeaufsichtigte Sicherheitsupdates (Neustart 04:30), HTTPS über Caddy, systemd-Timer
   `schreiner-waechter.timer` (alle 10 Min.) und `schreiner-update.timer` (So 03:15), erste Sicherung,
   Zugangsdaten in `/root/plattform-zugang.txt`. Ohne `ADRESSE` gilt vorläufig `https://<IP-mit-Bindestrichen>.sslip.io`.
3. Eigene Adresse: A-Eintrag auf die Server-IP, dann `plattform adresse plattform.firma.de` (prüft DNS vorher).
   Vor dem Einrichten der Geräte erledigen, denn installierte App-Symbole merken sich die Adresse.
4. KI: `plattform ki-schluessel` (fragt verdeckt, schreibt `ANTHROPIC_API_KEY`, startet web/worker neu).
   Ausfall-Meldung nachträglich: `plattform meldung https://hc-ping.com/…`.
5. Zugänge in der App anlegen (Einstellungen › Zugänge) und je Person den **Zugangszettel** drucken
   (Adresse als QR-Code, Benutzername, Startpasswort, vier Schritte bis zum App-Symbol).

Der Befehl `plattform` (Hilfe ohne Argument) deckt den Alltag ab:

| Befehl | Wirkung |
| --- | --- |
| `plattform status` | Gesundheit, letzte Sicherung, letztes Update, Speicher |
| `plattform sicherung` / `sicherungen` | jetzt sichern / Liste (neueste zuerst) |
| `plattform zurueckspielen [N]` | Sicherung N zurückspielen; sichert vorher den heutigen Stand, spielt erst in eine zweite Datenbank und tauscht nur bei Erfolg |
| `plattform aktualisieren [--immer]` | neue Fassung holen; Bau scheitert: alte läuft unberührt weiter; Start scheitert: alter Commit, Neubau, Sicherung zurück, Meldung |
| `plattform notfall [NAME]` | Startpasswort für 7 Tage, zweiter Faktor zurückgesetzt, alle Sitzungen beendet |
| `plattform adresse NAME` | eigene Adresse setzen |
| `plattform ki-schluessel`, `plattform meldung URL` | KI-Schlüssel bzw. Ausfall-Meldung eintragen |
| `plattform neustart`, `plattform protokoll` | neu starten / letzte Meldungen |
| `plattform waechter` | Prüfung wie der Timer: Gesundheit (startet einmal neu), Sicherung älter als 36 h, Platte über 90 %, fehlgeschlagenes Update; meldet an `MELDUNG_URL` und schreibt `daten/zustand/probleme` (Verwalter sehen das als Band auf „Heute“) |

Sicherung, Zurückspielen, Update und Wächter teilen sich eine Sperre (`/run/lock/schreiner-plattform.lock`); der
Wächter überspringt seinen Lauf, solange etwas anderes läuft. Werte in `.env` stehen in einfachen Anführungszeichen
(`$`, `#` und Leerzeichen bleiben wörtlich). Das Installationsprotokoll `/var/log/schreiner-installation.log` ist nur
für root lesbar und enthält kein Passwort; der erste Verwalter muss sein Passwort beim ersten Anmelden ändern.
Schlägt die Installation fehl, geht eine Meldung an `MELDUNG_URL/fail`; ein zweiter Lauf ist gefahrlos.

Nicht gegen einen echten Hetzner-Server geprüft: Let's Encrypt, der apt-Schritt und das Auslösen der systemd-Timer.
Geprüft (Docker hier): Installation mit nachgestelltem apt/ufw/systemd, Sicherung und Zurückspielen,
Update mit Rückweg bei kaputtem Commit, Notfallzugang, Caddy mit HTTPS.

## Was läuft wo

| Container | Aufgabe |
|---|---|
| `db` | PostgreSQL 16, alle Daten |
| `web` | Die Plattform: liefert die Web-App aus, Anmeldung, Rechte, Abgleich aller Geräte (`/api/v1/`) |
| `worker` | Holt alle 5 Minuten Mails aus den Postfächern (IMAP) und Lieferantenpreise nach Zeitplan |
| `backup` | Sichert jede Nacht Datenbank und Dateien |
| `caddy` | HTTPS mit eigener Adresse (Profil `https`) |
| `cloudflared` | Alternative ohne Portfreigabe (Profil `tunnel`) |

## Hardware

Empfehlung: **Mini-PC mit Intel N150 (oder N100), 16 GB RAM, 512 GB SSD, Netzwerkkabel-Anschluss.**
Preis ca. 200 bis 300 € (Stand Dezember 2026). Reicht für 100 Personen und viele Jahre Daten. Dazu:

- **USB-Festplatte oder USB-SSD (1 TB)** für die Sicherung im Haus, ca. 60 bis 90 €
- **Kleine USV** (Notstrom, z. B. 700 VA), ca. 80 bis 120 €, damit ein Stromausfall die Datenbank nicht beschädigt
- Betriebssystem: **Ubuntu Server 24.04 LTS** (kostenlos) mit automatischen Sicherheitsupdates

Ein NAS geht auch, wenn es Docker kann (Synology „Container Manager“ ab DSM 7.2 mit Intel/AMD-Prozessor, QNAP
„Container Station“). **Nicht geeignet** sind ältere oder Einsteiger-Geräte mit ARM-Prozessor ohne Docker, z. B.
Synology DS213j. So ein Gerät bleibt als zusätzliches Sicherungsziel im Haus nützlich (Freigabe einbinden und
`SICHERUNG_ORDNER` darauf zeigen lassen).

## Zugriff von überall: Entscheidung

Handys, Tablets und PCs sollen von überall arbeiten, ohne dass jeder ein VPN einrichten muss. Deshalb ist der Standard:

**HTTPS über eine eigene Adresse** (z. B. `plattform.schreinerei-muster.de`), davor **Caddy** mit automatischem
Zertifikat, dahinter die Plattform mit **eigener Anmeldung und zweitem Faktor** für alle, die Preise sehen.

| Weg | Für wen | Bewertung |
|---|---|---|
| **HTTPS mit Caddy** (Standard) | Internetanschluss mit öffentlicher IPv4 (bei Firmenanschlüssen üblich, FRITZ!Box zeigt sie unter Internet › Online-Monitor) | Jedes Gerät mit Browser kommt dran, keine App nötig. Offen ist nur Port 443; Datenbank und Verwaltung bleiben intern. |
| **Cloudflare Tunnel** | Anschluss ohne öffentliche IPv4 (DS-Lite, viele Kabel- und Glasfaseranschlüsse) | Kein offener Port, kostenlos. Verbindung läuft über Cloudflare (US-Anbieter, entschlüsselt dort): Auftragsverarbeitungsvertrag mit Cloudflare abschließen. |
| **VPN** (FRITZ!Box-WireGuard, Tailscale) | Nur für die Verwaltung des Servers selbst (SSH, Updates) | Für 20 bis 100 private Handys im Alltag nicht praktikabel. Tailscale kostet für Firmen 8 $ je Person und Monat. |

Pflicht, sobald die Plattform aus dem Internet erreichbar ist:
- Zweiter Faktor für alle mit Preisen und alle Verwalter (Standard, in der App unter Einstellungen › Zugänge abschaltbar)
- Sperre nach 5 Fehlversuchen je Zugang (15 Minuten) und 30 je Gerät
- Sicherheitsupdates automatisch (`unattended-upgrades`), Plattform-Updates monatlich
- Sicherung außer Haus (siehe unten)
- Die alte Server-Oberfläche (`/start/`, `/login/`, `/system/`) ist immer abgeschaltet, auch ohne `DOMAIN`; erreichbar
  sind nur die Web-App und `/api/v1/`. Ihre Anmeldung nimmt dieselben Zugänge nur mit Passwort an, ohne zweiten Faktor
  und ohne Sperre. Einschalten nur ausdrücklich mit `ALT_OBERFLAECHE=1` in `.env` (z. B. kurz für `/system/`), nie auf
  einem Server, der von außen erreichbar ist
- Der Web-Dienst lauscht nur auf `127.0.0.1` (`PORT_BIND`). Für einen Test im Büro-Netz ohne Caddy kurzzeitig `PORT_BIND=0.0.0.0` setzen und danach zurück

## Installation

Einmalig, ca. 1 Stunde, durch die IT oder jemanden mit Linux-Grundkenntnissen.

```bash
# 1. Docker installieren (Ubuntu)
curl -fsSL https://get.docker.com | sh

# 2. Plattform holen
git clone https://github.com/L0Landi2k/schreiner-software.git
cd schreiner-software
cp .env.example .env
nano .env     # DJANGO_SECRET_KEY, POSTGRES_PASSWORD, ADMIN_BENUTZER, ADMIN_PASSWORT, BETRIEB_NAME, DOMAIN
mkdir -p daten/dateien sicherung && sudo chown -R 1000:1000 daten/dateien

# 3a. Standard: mit eigener Adresse und HTTPS
#     vorher: DNS-Eintrag (A-Record) plattform.firma.de → öffentliche IP, im Router 80 und 443 auf den Server
docker compose --profile https up -d --build

# 3b. oder: Cloudflare Tunnel (in Cloudflare Zero Trust einen Tunnel anlegen, Ziel http://web:8000, Token in .env)
docker compose --profile tunnel up -d --build
```

Danach `https://<DOMAIN>` öffnen, mit `ADMIN_BENUTZER`/`ADMIN_PASSWORT` anmelden und den zweiten Faktor einrichten.
Beim ersten Start legt der Server den Betrieb (`BETRIEB_NAME`) an und macht den Admin zum Verwalter.

Nur zum Ausprobieren im Büro-Netz geht auch `docker compose up -d --build` und `http://<Server-IP>:8000`. Handys
brauchen HTTPS für die Offline-Funktion; für den Alltag also immer 3a oder 3b.

## Einrichten in der App

1. **Daten übernehmen:** Wer schon mit der Browser-Version (GitHub Pages) gearbeitet hat: dort Einstellungen › Daten ›
   Sicherung herunterladen, am Server unter Einstellungen › Daten › „Datei einspielen“. Ohne Altdaten wird der Stand
   des Verwalter-Browsers beim ersten Anmelden zum Startbestand.
2. **Team und Rollen:** Einstellungen › Team: Personen mit Rolle (Rollen ohne Preise sehen am Server keine Preise,
   keine Rechnungen, keine Mails und nur eigene Termine und Zeiten).
3. **Zugänge:** Einstellungen › Zugänge: je Person „Zugang anlegen“. Das Startpasswort wird einmal angezeigt; bei
   der ersten Anmeldung legt die Person ein eigenes fest.
4. **E-Mail:** Einstellungen › E-Mail › Postfächer: Gmail (App-Passwort), GMX/Web.de (IMAP in deren Einstellungen
   erlauben), Zoho, IONOS, Strato oder eigener Mailserver. Microsoft 365/Outlook: wie bisher im Browser über
   Microsoft Graph (`docs/OUTLOOK_EINRICHTEN.md`), da Microsoft IMAP mit Passwort abgeschaltet hat.
   Google Workspace (Firmen-Gmail) verlangt OAuth statt Passwort: noch nicht unterstützt.
5. **Lieferantenpreise:** Einstellungen › Lieferanten: Preisdaten-Quellen anlegen; Zugangsdaten für Links mit
   Anmeldung und Schlüssel für Lieferanten, die selbst einspielen, liegen nur am Server
   (`docs/LIEFERANTEN-PREISDATEN.md`).

## Anmeldung mit Microsoft oder Google (optional)

Neben dem eigenen Passwort. Beim ersten Mal wird über die E-Mail-Adresse zugeordnet, die der Verwalter beim Zugang einträgt, danach fest über die Konto-Kennung von Microsoft bzw. Google;
niemand kann sich selbst einen Zugang anlegen. Den zweiten Faktor übernimmt dann Microsoft bzw. Google.

- **Microsoft:** Entra Admin Center › App-Registrierungen › Neu: Name „Schreiner-Plattform Anmeldung“, Konten nur
  in diesem Verzeichnis, Umleitungs-URI (Web) `https://<DOMAIN>/api/v1/oidc/microsoft/zurueck`. Unter „Zertifikate &
  Geheimnisse“ einen geheimen Clientschlüssel erzeugen. In `.env`: `OIDC_MICROSOFT_CLIENT_ID`,
  `OIDC_MICROSOFT_CLIENT_SECRET`, `OIDC_MICROSOFT_TENANT` (Verzeichnis-ID als GUID, Pflicht: mit `common` oder `organizations` bietet der Server die Microsoft-Anmeldung aus Sicherheitsgründen nicht an).
- **Google:** Google Cloud Console › APIs & Dienste › Anmeldedaten › OAuth-Client-ID (Webanwendung), autorisierte
  Weiterleitungs-URI `https://<DOMAIN>/api/v1/oidc/google/zurueck`. In `.env`: `OIDC_GOOGLE_CLIENT_ID`,
  `OIDC_GOOGLE_CLIENT_SECRET`.

Danach `docker compose up -d`. Auf der Anmeldeseite erscheinen die Knöpfe automatisch.

## Sicherung

Jede Nacht um `SICHERUNG_UHRZEIT` (Standard 02:30) nach `SICHERUNG_ORDNER`, `SICHERUNG_TAGE` Tage lang.
Gesichert werden die Datenbank und der Ordner `daten/dateien`: Dort liegen die Mail-Anhänge und alles, was die Geräte
hochladen (Fotos aus Aufmaß, Abnahme und Mängeln, Belegdateien).
Sofort sichern: `docker compose exec backup /bin/sh /backup.sh jetzt`.

**Außer Haus sichern ist Pflicht** (Brand, Diebstahl, Verschlüsselungstrojaner; GoBD: Rechnungen 10 Jahre):
wöchentlich die USB-Platte tauschen und mitnehmen oder den Sicherungsordner verschlüsselt in einen deutschen
Cloud-Speicher kopieren (z. B. mit `restic` zu Hetzner Storage Box).

Wiederherstellen:

```bash
docker compose stop web worker
docker compose exec -T db pg_restore -U schreiner -d schreiner --clean --if-exists < sicherung/datenbank_JJJJ-MM-TT_HHMM.dump
tar -xzf sicherung/dateien_JJJJ-MM-TT_HHMM.tar.gz -C daten/
docker compose start web worker
```

## Zugang sperren

Einstellungen › Zugänge › „Sperren“: Der Zugang kann sich nicht mehr anmelden, alle seine Geräte sind abgemeldet. Sobald
ein Gerät dieses Zugangs wieder Verbindung zum Server hat (App offen, spätestens beim nächsten Abgleich), löscht es
seinen Datenstand, seine Fotos und Belegdateien selbst und zeigt „Dieser Zugang wurde gesperrt“. Grenzen: Ein Gerät,
das nie mehr online geht, behält seine Kopie; ebenso ein Gerät, dessen Anmeldung schon vorher abgelaufen war (30 Tage)
oder das abgemeldet wurde – der Server gibt die Auskunft „gesperrt“ nur der Sitzung einer echten früheren Anmeldung.
„Alle Geräte abmelden“ und ein neues Passwort löschen nichts.

## Updates

```bash
cd schreiner-software
git pull
docker compose --profile https up -d --build     # Migrationen laufen beim Start automatisch
```

## Gehosteter Betrieb (später)

Derselbe Code mit mehreren Betrieben in einer Datenbank. Jeder Datensatz, Zugang, jedes Postfach gehört genau einem
Betrieb; der Server trennt sie bei jeder Abfrage. Neuen Kunden anlegen:

```bash
docker compose exec web python manage.py betrieb_anlegen "Schreinerei Muster GmbH" --kurz muster --verwalter max.muster --email max@muster.de
```

## Nützliche Befehle

```bash
docker compose ps                                                  # läuft alles?
docker compose logs -f web worker                                  # Protokolle
docker compose exec web python manage.py plattform_dienste         # Mails und Preise sofort abrufen
docker compose exec web python manage.py datenstand_einspielen sicherung.json   # Altdaten übernehmen
docker compose exec web python manage.py changepassword <name>     # Passwort eines Verwalters setzen
```
