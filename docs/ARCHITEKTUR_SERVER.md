# Schreiner-Plattform: Server-Betrieb (ein Produkt für alle Betriebe)

Stand: 10.12.2026. Gilt für jeden Betrieb gleich, ob 5 oder 100 Leute, ob Server im Büro oder später gehostet.

## Grundsatz

- **Die Web-App (`app/`) ist die Oberfläche.** Sie bleibt dieselbe, egal wo sie läuft.
- **Der Server (Django + PostgreSQL) ist das Fundament.** Er hält die Daten aller Geräte, prüft Anmeldung und Rechte,
  protokolliert Änderungen und holt E-Mails und Lieferantenpreise ab.
- **Ein Code, zwei Betriebsarten.** Selbst betrieben (Docker auf Mini-PC oder NAS des Kunden) oder gehostet (mehrere
  Betriebe auf einem Server). Der Unterschied ist nur die Zahl der Betriebe in der Datenbank, keine Sonderversion.
- **Ohne Server läuft die Web-App weiter wie bisher** (GitHub Pages, Daten im Browser, Teamdatei). Das ist der Demo- und
  Einstiegsweg. Sobald die App vom Server ausgeliefert wird, schaltet sie automatisch in den Server-Betrieb.

## Datenhaltung

Der Datenstand der Web-App besteht aus Listen von Datensätzen mit `id` (Kunden, Projekte, Zeiten, Termine, ...) und
Einstellungsobjekten (Firma, Kalkulationswerte, Texte, ...). Der Server speichert ihn **je Datensatz**:

| Tabelle | Inhalt |
|---|---|
| `Betrieb` | Mandant (Firma). Jeder Datensatz, jede Anmeldung, jedes Postfach gehört genau einem Betrieb. |
| `Mitglied` | Verknüpft ein Anmeldekonto mit Betrieb, Person in der Web-App (`db.benutzer[].id`), Rolle und Verwalter-Recht. |
| `Datensatz` | `(betrieb, liste, schluessel)` eindeutig, `daten` (JSON), `version` (fortlaufend je Betrieb), `geloescht`, wer/wann. |
| `Protokoll` | Jede Änderung mit vorher/nachher, Person, Zeit, Gerät. Unveränderlich. |
| `Postfach` | IMAP-Zugang je Betrieb (Passwort verschlüsselt mit Server-Schlüssel). |
| `Zugangsschluessel` | Schlüssel für Lieferanten (Preise einspielen), nur als Hash gespeichert. |

Einstellungsobjekte werden feldweise als Datensätze der Pseudo-Liste `_einstellung` abgelegt (`werte.stundensatz`,
`firma.name`, ...), Nummernkreise als `_nummer` (Zusammenführen = Maximum), das Lagerbuch als `_lagerbuch`.

Warum nicht die alten relationalen Django-Modelle? Die Web-App ist fachlich weiter und ändert sich schnell. Ein
Datensatz-Speicher mit Versionen übernimmt jede neue Liste ohne Migration, bleibt mit dem Offline-Abgleich verträglich
und skaliert mit Index auf `(betrieb, version)` problemlos auf 100 Personen und Hunderttausende Datensätze.
Auswertungen (DATEV, E-Rechnung) lesen dieselben Datensätze.

## Abgleich (offline-fähig)

1. Jedes Gerät hält den vollen (für seine Rolle sichtbaren) Stand lokal und arbeitet offline weiter.
2. `GET /api/v1/stand?seit=<version>` liefert alle Datensätze, die sich seit der letzten bekannten Version geändert haben.
3. `POST /api/v1/stand` schickt geänderte Datensätze mit der Version und dem Inhalt, auf dem die Änderung beruht (Basis).
   - Basis-Version = aktuelle Server-Version: Änderung wird übernommen.
   - Sonst: Drei-Wege-Zusammenführung je Feld (dieselben Regeln wie `app/js/abgleich.js` → `mischen`), gleiche Felder:
     die neuere Änderung gewinnt.
4. Der Server prüft dabei Rechte je Liste und je Feld und schreibt das Protokoll.

## Rechte am Server

Rollen kommen aus `db.rollen` (in der App pflegbar, nur Verwalter dürfen sie ändern):

- `preise: false` (Werkstatt, Montage): Preisfelder werden **am Server entfernt**, bevor Daten das Gerät erreichen
  (Einkaufs- und Verkaufspreise, Beträge, Stundensätze, Kalkulationswerte). Rechnungen und Belege mit Beträgen kommen gar
  nicht an. Speichert so ein Gerät einen Datensatz, ergänzt der Server die verborgenen Felder aus dem gespeicherten Stand.
- `kalender: "eigene"`: Termine nur der eigenen Person, Zeiten und Stempeluhren nur die eigenen. Termine ohne Person
  sind Betriebstermine (Betriebsurlaub, Versammlung): Alle sehen sie, ändern nur Rollen mit „alle Termine“.
- Ohne Preisrecht außerdem: Aufgaben anlegen darf jeder; ändern und erledigen nur zugewiesene, solche „für alle“ und
  selbst angelegte (`vonId` setzt der Server), löschen nur selbst angelegte (laut Protokoll); Lieferscheine löscht nur das
  Büro. Am Projekt: Hinweise (`hinweise[]`, „Aktueller Stand“) anlegen, bei fremden nur das eigene `gelesen` setzen, eigene
  aufheben – nie löschen. Verlaufseinträge mit Beträgen (`nurBuero` oder Eurozeichen) kommen nicht an und bleiben beim
  Zurückschreiben erhalten. Checklisten-Vorlagen (`checklisten`) lesen alle, ändern nur Verwalter. Von den Kollegen in `benutzer` kommen `kontoStart`/`kontoAb` nicht an, `wochenstunden` nur mit „alle Termine“
  (der Wochenplan rechnet daraus die Auslastung).
- Verwalter (am Mitglied, nicht in den Daten): Benutzer, Rollen, Firmendaten, Kalkulationswerte, Postfächer, Schlüssel.
  Die Web-App sperrt diese Felder für alle anderen (`srvNurLesen()`), und der Abgleich setzt abweichende Werte eines
  Geräts auf den Server-Stand zurück (`zuruecksetzen` in `app/js/serverabgleich.js`): Der Server ist die Wahrheit.
- Rechnungen: einmal angelegt unveränderlich. Erlaubt ist nur `bezahltAm` setzen und `storniert` von false auf true.
  Löschen wird abgelehnt.
- Abwesenheiten und Rolle „nur Zeiten“ (`docs/URLAUB.md`): Kollegen bekommen von Abwesenheiten nur Zeitraum und
  Tage genehmigter Einträge; die Rolle „nur Zeiten“ bekommt nur Zeiten, Termine, Abwesenheiten und von Projekten
  und Kunden nur die des eigenen Tagesplans in gekürzter Form (`SICHTBAR_NUR_ZEITEN`, `NUR_ZEITEN_PROJEKT`).
  Ändert sich der eigene Tagesplan, liefert `stand_holen` die Projekte und Kunden neu aus.

## Anmeldung

- Eigenes Passwort (mind. 10 Zeichen) plus optional zweiter Faktor per Authenticator-App (TOTP). Für Verwalter Pflicht,
  für alle anderen je Betrieb einschaltbar.
- Optional „Mit Microsoft anmelden“ und „Mit Google anmelden“ (OpenID Connect, Schlüssel nur in `.env` am Server).
  Zugeordnet wird über die E-Mail-Adresse eines vorhandenen Mitglieds; niemand legt sich selbst an.
- Sperre nach wiederholten Fehlversuchen, Sitzung 30 Tage, Abmelden aller Geräte durch den Verwalter.
- **Zugang gesperrt oder entfernt**: Legt ein Gerät das Sitzungs-Cookie einer früheren Anmeldung dieses Zugangs vor,
  antwortet der Server mit 401 und `code: "gesperrt"` (`/ich`: `gesperrt: true`), und das Gerät leert Datenstand,
  Basis, Fotos/Belegdateien und Zwischenspeicher (`serverGesperrt` in `app/js/server.js`). Die Sitzung liegt am Server
  und entsteht nur bei erfolgreicher Anmeldung; ohne sie (nie angemeldet, abgemeldet, abgelaufen) bleibt es bei
  „Bitte anmelden“ bzw. „Benutzername oder Passwort stimmt nicht“. So erfährt niemand, ob es einen Benutzernamen gibt,
  und eine abgelaufene Sitzung oder fehlendes Netz löscht nichts.
- Die frühere Server-Oberfläche (`/login/`, `/start/`, `/system/`) ist aus (`ALT_OBERFLAECHE`, Standard 0): Sie kennt
  weder zweiten Faktor noch Sperre.

## Fotos und Belegdateien

Im Datenstand steht nur der Verweis (`foto:<id>`, `dok:d<sha256, 40 Zeichen>`), der Inhalt liegt als `Datei` mit
`kennung` unter `MEDIA_ROOT` (in der Sicherung enthalten).

- `PUT /api/v1/ablage/foto/<id>` bzw. `/ablage/dok/<id>`: Inhalt roh im Rumpf, Sitzung und CSRF-Kopfzeile wie überall.
  Typ am Inhalt erkannt (Fotos: JPEG, PNG, WEBP, GIF bis 15 MB; Belege: PDF, XML, Bilder bis 25 MB), sonst 415/413.
  Bei `dok` muss die Kennung zum Inhalt passen. Was unter einer Kennung liegt, wird nie überschrieben.
- `GET` derselben Adresse: Fotos für alle Mitglieder des Betriebs, Belegdateien nur mit Preisrecht (wie Mail-Anhänge,
  `Datei.nur_preise`). Abgeben darf eine Belegdatei jeder (Quittung aus der Werkstatt).
- `POST /api/v1/erechnung/pdf` (nur mit Preisrecht): `{ pdf (base64), xml, titel }` → `{ pdf }` mit eingebetteter
  `factur-x.xml`. Die XML wird gegen das Schema EN 16931 geprüft, gespeichert wird nichts (`docs/E-RECHNUNG.md`).
- Rechnungen sind festgeschrieben; anhängen dürfen Geräte nur Zahlungen, Mahnungen und den DATEV-Vermerk
  (`rechte.RECHNUNG_ANHAENGE`, `docs/ZAHLUNGEN.md`).
- Dokumente der Projektmappe (`/ablage/pdok/<id>`, Verweis `pdok:<id>`, siehe `docs/PROJEKTMAPPE.md`): PDF und Bilder,
  größte Datei aus `regeln.dokumente.maxMb` (höchstens 45 MB). Abgeben darf jeder. Lesen richtet sich nach dem Eintrag in
  `projekt.dokumente`: Rollen ohne Preise bekommen die Datei nur, wenn ein Projekt sie mit `nurBuero: false` führt und
  kein Eintrag sie als „nur Büro“ kennzeichnet (`views.projektdokument_lesbar`) – eine geratene Kennung hilft nicht.
  Im Datenstand filtert `rechte.lesbar` die „nur Büro“-Einträge heraus; `rechte._dokumente_schreiben` erhält sie beim
  Zurückschreiben und lässt die Werkstatt nur eigene Einträge ändern oder (mit Vermerk) löschen.
- Die Web-App (`app/js/fotos.js`) lädt nach jedem Abgleich hoch, was noch nicht am Server liegt (auch offline
  Aufgenommenes), und holt beim Anzeigen, was dem Gerät fehlt.

## E-Mail

Fachkonzept und Datenvertrag: `docs/POSTEINGANG.md`. Der Server ist Abholer und Speicher, Einordnen und Lesen macht die
Web-App.

- Outlook/Microsoft 365: wie bisher über Microsoft Graph im Browser (IMAP mit Passwort ist bei Microsoft abgeschaltet).
- Alle anderen (Gmail privat, GMX, Web.de, Zoho, IONOS, Strato ...): IMAP am Server (`apps/plattform/imap.py`), Dienst
  `plattform_dienste` alle 5 Minuten. Nur lesen (Ordner readonly, `BODY.PEEK`), nie verschieben oder als gelesen markieren.
- **Keine Mail geht verloren.** UID-Marke je Ordner (`Postfach.ordner_stand`); sie läuft nur über Mails, die als
  Datensatz in `post` existieren. Lässt sich eine Mail nicht lesen (Fehler beim Zerlegen, Server liefert sie nicht),
  entsteht trotzdem ein Datensatz mit `stand: "pruefen"` und `pruefGruende: ["Mail konnte nicht gelesen werden: …"]`;
  Absender, Betreff und Datum kommen dann aus einem zweiten Abruf nur der Kopfzeilen. Bricht die Verbindung ab, bleibt
  die Marke vor der betroffenen Mail, der Fehler steht am Postfach und in `postStand`, der nächste Abruf setzt dort fort.
  Doppelt angelegt wird nichts: Schlüssel aus der Message-ID (`imap-<sha1>`), zusätzlich Abgleich über `mid` mit allen
  vorhandenen Mails des Betriebs (auch aus Outlook).
- **Erstabruf**: alle Mails seit `postRegeln.erstabrufTage` Tagen (Standard 30) per `SEARCH SINCE`, in Paketen zu 100
  je Ordner und Abruf (Rest folgt beim nächsten Abruf, `gezaehlt.rueckstand`). Danach nur neue UIDs. Bei
  UIDVALIDITY-Wechsel wird der Ordner ab demselben Tag neu gelesen; vorhandene Mails erkennt die Message-ID.
- **Ordner**: Hauptordner (Einstellung am Postfach, Standard INBOX), Spam-/Junk-Ordner (SPECIAL-USE `\Junk`, sonst
  bekannte Namen wie „Spam“, „Spamverdacht“, „Unerwünscht“) mit `junk: true`, Gesendet-Ordner (`\Sent`, sonst
  „Gesendet“, „Gesendete Objekte“ …) nur mit Kopfzeilen: zeigt In-Reply-To/References auf eine vorhandene Mail, wird dort
  `antwort: { noetig, am, wie: "mail" }` gesetzt (mit Nachweis). Andere eigene Ordner liest der Server nicht.
- **Anhänge**: jeder Anhang steht in `anhaenge[]` mit `id, name, typ, angabe (Typ laut Absender), groesse, sha (sha256),
  inline, stand, grund`, gespeicherte mit `dateiId`. Der Typ wird am Inhalt erkannt: PDF, PNG/JPEG/GIF/WEBP/HEIC/TIFF,
  XML, ZIP, Office (docx/xlsx/pptx/odt/ods/odp, als ZIP-Container unterschieden; mit Makros nicht), EML
  (`message/rfc822`, auch angehängte Mails als Ganzes), ICS, Text/CSV. Ausführbares, Skripte, HTML, SVG, altes
  Office/OLE, RAR/7z und Unbekanntes wird registriert (`stand: "ignoriert"`, `grund`), aber nicht gespeichert. Größer als
  `postRegeln.anhangMaxMb` (Standard 25): `zu-gross`. Leer: `ohne-inhalt`. Verschlüsseltes ZIP: `verschluesselt: true`.
  Gleiche Dateien (sha256) liegen nur einmal am Server.
- Auslieferung `GET /api/v1/dateien/<id>`: nur Mitglieder des Betriebs, Mail-Anhänge nur mit Preisrecht; PDF und Bilder
  mit ihrem Typ, alles andere (XML, ZIP, Office, EML ...) als `application/octet-stream` zum Herunterladen, immer mit
  `nosniff` und `Content-Security-Policy: sandbox`.
- **Zählprobe**: nach jedem Abruf am Postfach (`gezaehlt`) und als Einstellung `postStand.<postfach>` =
  `{ marke, zuletzt, fehler, gezaehlt: { anbieter, plattform, seit }, rueckstand }`. `anbieter` = Mails im Hauptordner
  seit dem Erstabruf-Tag laut IMAP (`SEARCH SINCE`, Eingangsdatum beim Anbieter), `plattform` = `post`-Datensätze dieses
  Postfachs ohne Junk mit Datum (Kopfzeile „Date“) ab diesem Tag. Am Tagesrand können die Zahlen deshalb um einzelne
  Mails abweichen; `postStand` schreibt nur der Server.
- Google Workspace verlangt OAuth statt Passwort; das ist noch nicht gebaut.

### Abgleich des Posteingangs

- Listen `post`, `belege`, `ordner`; Einstellungen `postRegeln.*`, `datev.*`, `kiVerbrauch.<JJJJ-MM>`, `postStand.*`,
  `ki.*` (am Server ohne `ki.schluessel`, der wird abgelehnt).
- `nachweis[]` und `datev[]` an Mail und Beleg werden immer vereinigt (nur anhängen), in `mischen.py` und
  `app/js/abgleich.js` gleich. Der Server lässt sie auch ohne Konflikt nie schrumpfen (Ausnahme: verdichtete Mail
  `stub: true` ohne `nachweis`). `kiVerbrauch` sinkt nie (je Feld Maximum).
- `post` wird von Geräten nie gelöscht (auch nicht vom Verwalter), nur verdichtet (`stub: true`).
- Rechte: Rollen ohne Preise sehen weder `post` noch `belege` noch `ordner` noch die Einstellungen `postRegeln`, `datev`,
  `kiVerbrauch`, `postStand`, `ki`. Einen neuen Beleg abgeben (Quittung) dürfen sie, danach gehört er dem Büro. Zweite
  Sperre: Mails der Klassen `eingangsrechnung`, `mahnung`, `zahlung`, `lieferantenangebot` sind für sie nie lesbar.
  `postRegeln` ändern Rollen mit Preisen, `datev` und `ki` nur Verwalter.

## KI über den Server

`POST /api/v1/ki` leitet eine Anfrage im Format der Anthropic Messages API an `https://api.anthropic.com/v1/messages`
weiter und gibt die Antwort unverändert zurück (Status und JSON). `GET /api/v1/ki` liefert
`{ bereit, schluessel, budgetMonat, verbrauch: { eur, aufrufe }, monat, modelle }`.

- Nur angemeldete Mitglieder mit Preisrecht. Der Schlüssel steht nur in `ANTHROPIC_API_KEY` (`.env` am Server), nie in
  den Daten. Ohne Schlüssel: 503.
- Erlaubt sind nur die Modelle aus `ki.modellPost` und `ki.modell`, die Felder `model, max_tokens, messages, system,
  stop_sequences, output_config, thinking, metadata, tools, tool_choice, temperature` (kein Streaming), `max_tokens`
  höchstens 8000, Anfrage höchstens 20 MB.
- Vor dem Aufruf wird das Monatsbudget `ki.budgetMonat` (EUR) gegen `kiVerbrauch.<JJJJ-MM>` geprüft; erschöpft: 402
  mit Meldung. Ohne Budget (0) oder ohne Preis für das Modell (`ki.preise[modell]` bzw. `ki.preise.standard`, EUR je
  Mio. Token `{ ein, aus }`) wird nicht aufgerufen. Gebucht wird nach der Antwort aus `usage` (Cache schreiben 1,25-fach,
  Cache lesen 0,1-fach des Eingabepreises), unter Sperre des Betriebs. Gleichzeitige Aufrufe können das Budget um die
  gerade laufenden Aufrufe überschreiten.

## Zugriff von überall

Siehe `docs/BETRIEB.md`, Abschnitt „Zugriff von außen“. Standard: HTTPS über eine eigene Adresse
(`plattform.firma.de`) mit Caddy und Let's-Encrypt, Anmeldung mit zweitem Faktor. Ohne öffentliche IPv4 (DS-Lite):
Cloudflare Tunnel. Verwaltung des Servers selbst nur im Büronetz oder per VPN.
