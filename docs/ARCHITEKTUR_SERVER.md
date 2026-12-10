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
- `kalender: "eigene"`: Termine nur der eigenen Person, Zeiten und Stempeluhren nur die eigenen.
- Verwalter (am Mitglied, nicht in den Daten): Benutzer, Rollen, Firmendaten, Kalkulationswerte, Postfächer, Schlüssel.
- Rechnungen: einmal angelegt unveränderlich. Erlaubt ist nur `bezahltAm` setzen und `storniert` von false auf true.
  Löschen wird abgelehnt.

## Anmeldung

- Eigenes Passwort (mind. 10 Zeichen) plus optional zweiter Faktor per Authenticator-App (TOTP). Für Verwalter Pflicht,
  für alle anderen je Betrieb einschaltbar.
- Optional „Mit Microsoft anmelden“ und „Mit Google anmelden“ (OpenID Connect, Schlüssel nur in `.env` am Server).
  Zugeordnet wird über die E-Mail-Adresse eines vorhandenen Mitglieds; niemand legt sich selbst an.
- Sperre nach wiederholten Fehlversuchen, Sitzung 30 Tage, Abmelden aller Geräte durch den Verwalter.

## E-Mail

- Outlook/Microsoft 365: wie bisher über Microsoft Graph im Browser (IMAP mit Passwort ist bei Microsoft abgeschaltet).
- Alle anderen (Gmail privat, GMX, Web.de, Zoho, IONOS, Strato ...): IMAP am Server, alle 5 Minuten. Neue Mails landen als
  Datensätze in `post`, PDF-Anhänge als Datei am Server; die Web-App liest Lieferscheine daraus wie bei Outlook.
- Google Workspace verlangt OAuth statt Passwort; das ist noch nicht gebaut.

## Zugriff von überall

Siehe `docs/BETRIEB.md`, Abschnitt „Zugriff von außen“. Standard: HTTPS über eine eigene Adresse
(`plattform.firma.de`) mit Caddy und Let's-Encrypt, Anmeldung mit zweitem Faktor. Ohne öffentliche IPv4 (DS-Lite):
Cloudflare Tunnel. Verwaltung des Servers selbst nur im Büronetz oder per VPN.
