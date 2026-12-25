# Schreiner-Plattform – Hinweise für die Entwicklung

Branchensoftware für eine Schreinerei (Innenausbau): Kunden, Projektakte, Kalkulation,
Angebote/Rechnungen mit E-Rechnung, Posteingang, Zeiten/Wartung, Teamkalender, Mobil-Ansicht.
Oberfläche und Code-Bezeichner sind **deutsch**.

## Stack
- Django 5.2, PostgreSQL 16 (Volltext + pg_trgm), Server-gerendert mit HTMX 2 und Alpine.js 3 (in `static/vendor`, kein Build-Schritt).
- Eigenes Designsystem in `static/css/app.css` (Tokens in `:root`, Dark Mode). Icons: Lucide-Sprite `templates/partials/icons.svg`, im Template `{% icon "name" %}`.
- PDFs mit WeasyPrint, E-Rechnung mit drafthorse (CII) + factur-x, KI über `apps/core/ki.py` (Anthropic SDK, Budget-Protokoll).
- Betrieb: `docker compose up -d` (siehe `docker/` und `docs/BETRIEB.md`).

## Konventionen
- Apps unter `apps/`: core, kunden, projekte, kalkulation, belege, posteingang, zeiterfassung, kalender, mobil.
- Rechte **immer** über `apps.core.rechte`: `@recht_erforderlich("kalkulation.sehen")`, im Template `request.user|darf:"preise.einkauf"`.
  Monteure dürfen keine Kalkulation/Preise sehen, Werkstatt keine fremden Stunden.
- Templates erweitern `base.html`, Blöcke `titel`, `inhalt`, optional `breite` (narrow/wide), `skripte`.
  Seitenkopf: `<div class="page-head">…</div>`, Inhalte in `.card` mit `.card-head`/`.card-body`.
- Geldbeträge: `Decimal`, Anzeige mit Filter `|euro`, Zahlen `|zahl`. Nie float für Geld.
- Suche: Modelle melden sich in `apps.py ready()` über `apps.core.suche.registrieren(Model, typ, funktion)` an.
- Projektakte: Apps liefern Einträge für die Zeitleiste über `apps.projekte.akte.registrieren(funktion)`.
- Festgeschriebene Belege (GoBD) sind unveränderbar – nur Storno.
- Alle fachlichen Werte (Stundensatz, Zuschläge, Preise) sind Platzhalter und in der App pflegbar.

## Entwickeln
```bash
python -m venv .venv && . .venv/bin/activate && pip install -r requirements-dev.txt
cp .env.example .env   # DJANGO_DEBUG=1, POSTGRES_* setzen
python manage.py migrate && python manage.py plattform_einrichten --demo
python manage.py runserver
pytest
```

## Web-App (GitHub Pages) in `app/`
- Statische App ohne Build-Schritt: Alpine.js, ES-Module. Veröffentlichung über `.github/workflows/pages.yml` bei Push auf `main`.
- `app/js/rechnen.js` = reiner Rechenkern (Tests: `node --test app/tests/*.test.mjs`), `app/js/standard.js` = einzige Stelle mit Startwerten/Firmendaten, `app/js/app.js` = Oberfläche.
- Keine fachlichen Zahlen im Code: alles kommt aus `db.werte`, `db.leistungen`, `db.materialien`, `db.regeln` und ist in der App änderbar.
- Daten nur im Browser (localStorage, Schlüssel `schreiner-plattform-v1`). Nie Kundendaten oder Schlüssel ins Repo (öffentlich!).
- Neue Felder in `standard()` ergänzen; `ergaenzen()` in `app.js` füllt sie bei bestehenden Nutzern nach.
- `app/js/abgleich.js` = Teamdatei-Abgleich (Zeitstempel je Datensatz, Löschvermerke; nie aus bloßem Fehlen auf Löschen schließen). `app/js/erweitert.js` = Team, Rechnungen, Kalender, Werkstatt-Ansicht (nur Methoden, keine Getter).
- Rechnungen sind nach dem Erstellen unveränderlich (Snapshot in `db.rechnungen`), nur Storno. Preise in Elementen mit `.nur-buero` oder `.betrag` (Werkstatt-Ansicht blendet sie aus).
- Browser-Tests laufen mit `?profil=x&opfs=datei` (eigener Speicher je Profil, Teamdatei im OPFS).
- `app/js/erkennen.js` = reine Funktionen für Lieferschein-Erkennung, Zuordnung, Lieferstand, Mail-Vorsortierung und Suche (Tests in `app/tests/erkennen.test.mjs`). `app/js/post.js` = Oberfläche dazu: Posteingang, Outlook über Microsoft Graph (PKCE, Token nur in sessionStorage), Kundenordner, Suche, Schlagworte.
- Lieferscheine liegen in `db.lieferscheine` (Status `offen`/`zugeordnet`); gebucht wird über `lieferscheinBuchen`, das `geliefert` an der Bestellzeile erhöht und ins Lager bucht. Nur eindeutige Zuordnungen automatisch buchen, alles andere bleibt zur Prüfung.
- Keine Client-Secrets oder Tokens ins Repo oder in `db` (Teamdatei). Outlook-Client-ID und Tenant-ID sind keine Geheimnisse und stehen in `db.outlook`.
- `app/js/planung.js` = reine Funktionen für Stempeluhr, Wochenplan/Auslastung, Sichtbarkeit je Rolle und Nachkalkulation (Tests in `app/tests/planung.test.mjs`). `app/js/team.js` = Oberfläche dazu: Benutzerwahl je Gerät (`geraet.benutzerId`), Stempeluhr (`db.uhren` → `db.zeiten`), Scanner, Belege (`db.belege`), Einrichtungsassistent, Einführung.
- Benutzer in `db.benutzer` (Rolle aus `db.rollen`: `preise`, `kalender` = alle/eigene). Zeiten und Termine tragen den Namen der Person. `werkstatt()` bleibt die eine Abfrage für „ohne Preise“. Rollen sind Sichtschutz, keine Sicherheit.
- `lokal.stempel` gehört dem Teamabgleich (Zeitstempel), nicht als Datenliste verwenden.
- `app/js/cloud.js` = Teamdatei über Microsoft 365 (OneDrive/SharePoint per Graph) für Handys und PCs. Der Abgleich in `erweitert.js` arbeitet gegen eine „Ablage“ mit `marke()`, `lesen()`, `schreiben()` (Datei am PC oder Graph); Zusammenführen bleibt in `abgleich.js`. Verbindung je Gerät in `geraet.cloud`, Freigabe-Link in `db.outlook.teamLink`, Einladung als `?team=`-Parameter (nur IDs und Link). Anmeldung mit Zwecken `geraet.ms` (`mail`, `datei`); Token weiter nur in sessionStorage.
- Browser-Test dazu stellt Microsoft per Playwright-Routen nach (Anmeldung, Graph, Download-Adresse); gegen einen echten Mandanten ist es nicht geprüft.
- Gestaltung (`app/css/app.css`, Abschnitt „PREMIUM-FEINSCHLIFF“): Tinte (`.btn.primary`) nur für die eine Hauptaktion je Seite, `.btn.tonal` für Aktionen in Listen, Eiche (`--oak`) für Auswahl/Stand. Ladezustand über `.btn.laedt`. Die Druckansicht und `app/js/pdf.js` (Farben, Linien, Gesamt-Band, Falzmarken) müssen zusammenpassen; in `.papier` kein `text-transform`, weil `pdf.js` `innerText` liest.
- Preisdaten der Lieferanten: `app/js/preise.js` = reine Funktionen (DATANORM 4/5, BMEcat, CSV/Excel, JSON lesen, Abgleich nur über Artikelnummer/EAN, Umrechnung, Preisverlauf; Tests `app/tests/preise.test.mjs`, Testdateien `app/tests/daten/`), `app/js/lieferpreise.js` = Oberfläche (Einstellungen › Lieferanten › Preisdaten, Prüfdialog). Daten in `db.preisquellen` und `db.preisabrufe`, keine Zugangsdaten in `db`. Python-Gegenstück für den Server: `apps/preisimport/lesen.py` (gleiche Regeln, gleiche Testdateien). Beschreibung: `docs/LIEFERANTEN-PREISDATEN.md`.
- An- und Abfahrt: Rechenkern `anfahrtRechnen`, `fahrtenSchnell`, `luftlinieKm`, `ortAuswerten`, `routeAuswerten` in `rechnen.js` (Tests `app/tests/anfahrt.test.mjs`), Oberfläche `app/js/anfahrt.js`. Daten am Projekt in `projekt.anfahrt` (Adresse, km/Minuten einfach, Quelle, `fahrten[]`), Schnellpreis in `sp.anfahrt` mit Pauschale aus `db.werte.fahrt*` und `db.regeln.fahrtenJeAuftrag`. Keine eigene Angebotsposition: `projektRechnen` legt den Fahrtpreis nach Positionswert auf berechnete Positionen um (nicht auf Preis von Hand/Nachträge); nach dem Auftrag gilt `auftragStand.umlage`. Entfernung über Photon + OSRM der FOSSGIS (`db.regeln.entfernung`, abschaltbar), sonst Luftlinie × `fahrtUmweg`, sonst km von Hand; ohne Entfernung Richtwert `fahrtStandardKm`. Adressdienst nie beim Tippen abfragen (Fair-Use), Treffer im Gerät zwischenspeichern.
- Automatischer Posteingang: Kern in `eingang.js`/`lesen.js`/`mime.js`/`zip.js`/`erechnung.js`/`datev.js` (reine Funktionen, Fachkonzept `docs/POSTEINGANG.md`). Oberfläche und Abruf in `app/js/postfach.js`: eine Strecke `postEinlesen` für Outlook, Server und Datei (mailLesen → mailDatensatz → mailVerarbeiten → ergebnisUebernehmen → Lieferscheine → KI-Stufe), Fehler je Mail ergeben einen Prüf-Datensatz. `post.js` behält Lieferscheine, Anmeldung, Kundenordner, Suche.
- Ansichten rechnen auf `Alpine.raw(db)`; reaktiv werden sie über `pfDb()` (liest `dbStand`, den der Speicher-Effekt hochzählt). Bearbeiten nur über `pfObjektEdit` (Proxy). Über `await` hinweg keine Unterobjekte von `db` festhalten (der Teamabgleich ersetzt sie), siehe `postStandZugriff`.
- Belegdateien: `fotos.js` mit Schlüssel `dok:` (IndexedDB, Teamdatei-Ordner `Belege/`), am Server `dateiId`. DATEV-Werte in `db.datev` (`datevStandard()`), Posteingang-Regeln in `db.postRegeln`; `postErgaenzen` in `app.js` füllt tief nach und übernimmt alte `post`-Einträge.
- Testlauf (Einstellungen › Posteingang) liest `app/tests/daten/post/` über dieselbe Strecke; im echten Profil nur auf einer Kopie. Browser-Test: `node app/tests/browser/posteingang.mjs` (Playwright, Graph nachgestellt; Bilder mit `SCREENSHOTS=/tmp/…`).
- KI im Posteingang: direkt mit strukturierter Ausgabe und Budgetprüfung vorher (`kiBudgetFrei`), am Server über `api/v1/ki` (Schlüssel bleibt am Server). Outlook-Rechte: `docs/OUTLOOK_EINRICHTEN.md`.
- Textbausteine für Mails: `app/js/textbausteine.js` = reine Funktionen (Platzhalter, Anrede, Unterschrift, `.eml` bauen; Tests `app/tests/textbausteine.test.mjs`), Daten in `db.textbausteine` und `db.texte.signatur`, Grußformel/Telefon je Person in `db.benutzer`. Ein Mail-Dialog für alles (`mailOeffnen` in `versand.js`): Angebot/Rechnung/Abnahme mit PDF, Nachfassen, Auftrags- und Terminbestätigung, Antwort im Posteingang. Wege: Outlook (Mail.Send, Entwurf mit Mail.ReadWrite), Server-Postfach (`api/v1/mail/senden`, `apps/plattform/smtp.py`), Teilen, `.eml`, mailto. Beschreibung: `docs/TEXTBAUSTEINE.md`, Browser-Test `node app/tests/browser/textbausteine.mjs`.
- Aufmaß-Werkzeug: `app/js/skizze.js` (Begradigen 0/45/90°, Räume schließen), `app/js/blatt.js` (Blatt-Modell `a.blatt.elemente` mit strich/wand/mass/text/notiz/foto, SVG-Ausgabe für Werkzeug, Vorschau und Druck, Treffer, Zoom), `app/js/laser.js` (Bosch-GLM-C-Rahmen C0 55 … mit CRC-8 0xA6/0xAA, Leica DISTO; Quellen im Dateikopf) – alle reine Funktionen mit Tests. Oberfläche `app/js/aufmass.js` (Vollbild, Zeiger/Stift/Kneifen, Handschrift → KI über `kiFrage`, Web Bluetooth, Druck). Alte Aufmaße (`a.skizze.striche`) nur lesen; `a.blatt` entsteht erst beim ersten Zeichnen (`awBlatt(true)`). Elemente nur über `awAendern`/`awAendernEl` ändern (Rückgängig, frische Objekte nach dem Teamabgleich, `awAufmass()` hängt den Dialog um). Laser ist nur gegen ein nachgestelltes Gerät geprüft; Rahmen unbekannten Typs werden erfragt. Werte in `db.regeln.skizze`. Browser-Test: `node app/tests/browser/aufmass.mjs`.
- Aufmaß nachträglich bearbeiten (Vorbild Skizzen-Apps wie Concepts): gewähltes Element zeigt Griffe (`awGriffe`, Ziehen nur als Vorschau `aw.vorschau`, übernommen beim Loslassen; angeschlossene Wände gehen mit). Nachziehen einer Wand ersetzt sie (`zeichnetNach`, gleiche ID, Maß bleibt). Einrasten je Gerät `geraet.awFang`. Wände aus einem Zug tragen `zug`, der erste `roh` + `modus` (fang/frei) für „Eingerastet/Winkel frei/Freihand“. Formen: `formErkennen` (Kreis/Ellipse `kreis` mit Ø-Maß, `bogen` durch drei Punkte), Stift „kurz halten“ → Linie/Form. Handschrift direkt aufs Blatt: Notiz mit `sk` (Striche relativ zu x/y, `sc`), bleibt als Handschrift, `t` = erkannter Text (`awHandErkennen`), Liste im Aufmaß-Dialog mit Telefonnummern (`telefonTeile`). `pfeil` als Hinweis.
- Überstundenkonto: `app/js/stunden.js` = reine Funktionen (Regelarbeitszeit `db.regeln.arbeitszeit`, Feiertage Bayern, Tag rechnen, fehlende Tage, Saldo, Monat, CSV; Tests `app/tests/stunden.test.mjs`), `app/js/stundenkonto.js` = Oberfläche (Feierabend-Frage auf „Heute“, Dialog, Seite `#/stunden`, Einstellungen › Team). Daten `db.feierabende` (id `benutzerId-Datum`, jeder Eintrag speichert sein Soll und seine Pause) und `db.stundenabschluesse` (id `benutzerId-Monat`, bestätigte Monate sind gesperrt). Feierabend beendet die Stempeluhr des Tages; Projektzeiten bleiben getrennt. Server-Rechte in `apps/plattform/rechte.py` (`STUNDEN_LISTEN`). Beschreibung `docs/STUNDENKONTO.md`, Browser-Test `node app/tests/browser/stunden.mjs`.
- Kunden-Updates zum Baufortschritt: `app/js/kundeninfo.js` = reine Funktionen (Etappen, Vorschläge für „Heute“, Terminvorschläge, Mail-Platzhalter; Tests `app/tests/kundeninfo.test.mjs`), `app/js/kundenupdates.js` = Oberfläche (Foto-Knopf im Tagesplan, Freigabe-Dialog, Karte in der Akte, Einstellungen › Kunden-Updates). Daten `db.kundenupdates` (Status `vorschlag`/`gesendet`/`verworfen`), Etappen `db.regeln.kundenUpdates`, am Projekt `kundenInfo = { an, token }`. Gesendet wird nur über `mailOeffnen` (Hook `kuGesendet` in `versandVermerken`). Werkstatt schlägt nur vor (`rechte.py`). Projektseite für Kunden am Server `/fortschritt/<token>` (`apps/plattform/kundenseite.py`). Beschreibung `docs/KUNDEN-UPDATES.md`, Browser-Test `node app/tests/browser/kundenupdates.mjs`.
