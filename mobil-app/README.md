# Store-App (Android, iPhone, iPad)

Die App ist eine schlanke Hülle um die Plattform. Beim ersten Start fragt sie einmal nach der Adresse eures
Firmenservers (z. B. `plattform.eure-firma.de`), prüft sie und lädt dann die Plattform direkt vom Server. Anmeldung,
Rechte und Daten bleiben komplett am Server, genau wie im Browser.

## Warum so (und nicht anders)

- **Capacitor statt Neubau:** Die Oberfläche gibt es nur einmal (`app/`). Die App zeigt dieselbe Plattform, nur mit
  eigenem Symbol, ohne Adresszeile und mit Funktionen, die der Browser am Handy nicht kann. Ein zweiter Nachbau (etwa
  in React Native/Expo wie bei Tuckly) würde jede Funktion doppelt bedeuten.
- **Server-Adresse einstellbar, nicht eingebaut:** Dieselbe App funktioniert für jeden Betrieb und nach einem
  Serverumzug. Der Startbildschirm, die Fehlerseite und ein Beispielbetrieb liegen in der App selbst.
- **Gleiche Herkunft wie im Browser:** Die Plattform kommt vom Server, also gelten Sitzungs-Cookie und CSRF-Schutz
  unverändert. Am Server musste nichts geändert werden.
- **Updates ohne Store:** Neue Funktionen kommen wie bisher mit dem Server. Eine neue App-Fassung braucht es nur,
  wenn sich an der Hülle etwas ändert (und bei TestFlight spätestens alle 90 Tage, siehe unten).
- **Apple-Richtlinie 4.2 (keine reine Webseite):** Die App bringt eigenen Inhalt mit (Startbildschirm, Beispielbetrieb
  ohne Internet) und native Funktionen (Bluetooth-Laser, Teilen, Drucken, Kamera). Für Betriebs-Apps mit Anmeldung ist
  das üblich; eine Garantie gibt Apple nie.

## Was die App kann, was der Browser am Handy nicht kann

| Funktion | Browser am Handy | App |
| --- | --- | --- |
| Laser (Bosch GLM C, Leica DISTO) | nur Chrome auf Android, iPhone nur mit „Bluefy“ | Android und iPhone (natives Bluetooth über `app/js/bluetoothBruecke.js`) |
| PDF, CSV, Belegpaket „herunterladen“ | Download-Ordner | Teilen-Menü: in „Dateien“ sichern, per Mail/WhatsApp senden |
| Drucken | Browser-Druck | Druckdialog des Geräts (AirPrint, Android-Druck) |
| Symbol, eigenes Fenster | über „Zum Startbildschirm“ | aus dem Store, ohne Adresszeile |

Die Anpassungen in der Plattform stehen in `app/js/nativ.js` und greifen nur, wenn die Plattform in der App läuft
(`inStoreApp()`). Im Browser ändert sich nichts.

## Aufbau

- `www/` Startbildschirm (`index.html`, `verbinden.js`, reine Funktionen in `adresse.js`), Fehlerseite `fehler.html`
  (kein Empfang), beim Bau kommt `www/plattform/` dazu (Kopie von `app/` als Beispielbetrieb).
- `android/`, `ios/` native Projekte. Eigener Code nur in `MainActivity.java`, `SchreinerAppPlugin.java` und
  `ios/App/App/CapacitorView.swift` (Plugin `SchreinerApp`: `lesen`, `setzen`, `vergessen`, `drucken`).
- `werkzeuge/` `kennung.mjs` (App-ID/Name/Team/Version vor dem Bau), `plattform-kopieren.mjs`, `bilder.mjs` (Symbole).
- Bau in der Cloud: `.github/workflows/mobil-app.yml`. Kein Mac und kein Android Studio nötig.

## Bauen

Jede Änderung an `mobil-app/` löst einen Probe-Bau für Android und iPhone aus (unsigniert, wird nirgends hochgeladen).
Für eine echte Fassung: GitHub › Actions › „Store-App bauen“ › „Run workflow“ › Ziel `android`, `iphone-testflight`
oder `beide`.

| GitHub-Einstellung | Art | Inhalt |
| --- | --- | --- |
| `APP_ID` | Variable | App-ID, z. B. `de.schreinerrauscher.plattform`. **Nach dem ersten Hochladen nie mehr änderbar.** |
| `APP_NAME` | Variable | Name unter dem Symbol, höchstens 30 Zeichen (Standard „Schreiner-Plattform“) |
| `APPLE_TEAM_ID` | Variable | 10 Zeichen, developer.apple.com › Account › Mitgliedschaft |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORT` | Secret | Upload-Schlüssel für Google Play (optional `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORT`) |
| `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` | Secret | App-Store-Connect-API-Schlüssel (Rolle „Admin“, damit Zertifikat und Profil automatisch entstehen) |

**Android-Upload-Schlüssel ohne Software am PC:** Secret `ANDROID_KEYSTORE_PASSWORT` anlegen (zufällig, mindestens
20 Zeichen, im Passwort-Manager aufheben), dann „Run workflow“ › Ziel `android-schluessel-erzeugen`. Der Lauf legt
die mit diesem Passwort geschützte Schlüsseldatei einen Tag lang als Text unter „Artifacts“ ab. Text als Secret
`ANDROID_KEYSTORE_BASE64` eintragen und den Lauf sofort löschen: Im öffentlichen Repo kann jeder angemeldete
GitHub-Nutzer Artefakte laden; geschützt ist die Datei dann nur durch das Passwort. Es ist nur der Upload-Schlüssel
(Google signiert die App selbst, „Play App Signing“); ginge er verloren, setzt Google ihn auf Antrag zurück.

Android: Ergebnis ist eine `.aab`-Datei unter „Artifacts“ des Laufs; sie wird in der Play Console im internen Test
hochgeladen (das erste Mal muss das ohnehin von Hand geschehen). iPhone: geht direkt zu TestFlight.

Lokal (Node 24): `npm ci && npm test && npm run vorbereiten`. Browser-Test mit nachgestellter App-Brücke:
`node app/tests/browser/storeapp.mjs` (vorher `node mobil-app/werkzeuge/plattform-kopieren.mjs`).

## Grenzen (Stand Dezember 2026)

- **Nur gegen nachgestellte Geräte geprüft.** Der Probe-Bau läuft in der Cloud; signierte Fassungen (Play-Paket,
  TestFlight) sind noch nie gebaut worden, und die App ist noch auf keinem echten Handy gelaufen. Erst der interne
  Test zeigt, ob Laser, Teilen und Drucken auf euren Geräten wie erwartet laufen.
- **iPhone-Signatur in der Cloud:** Xcode legt Zertifikat und Profil über den API-Schlüssel selbst an (Rolle „Admin“).
  Bekannte Stolpersteine: Der App-Eintrag in App Store Connect muss vor dem Hochladen bestehen, und manche Konten
  verlangen beim Archivieren mindestens ein registriertes Gerät (developer.apple.com › Devices, das eigene iPhone).
  Meldet der Lauf das, Gerät eintragen und neu starten.
- **Start ohne Empfang:** Am iPhone kann die App die Plattform ohne Netz nicht laden (Apple erlaubt den
  Offline-Zwischenspeicher in Apps nur für fest eingebaute Adressen); sie zeigt dann „Keine Verbindung“ mit
  „Nochmal versuchen“. Ist die Plattform einmal offen, arbeitet sie wie im Browser offline weiter. Android sollte
  über den Zwischenspeicher der Plattform (`sw.js`) auch offline starten; das ist noch auf keinem Gerät geprüft.
- **Anmeldung mit Google** geht in Apps nicht (Google sperrt eingebettete Anmeldungen); der Knopf ist in der App
  ausgeblendet. Benutzername/Passwort und Microsoft gehen. Leitet Microsoft auf einen fremden Anmeldedienst weiter
  (föderierte Anmeldung, z. B. ADFS), öffnet sich der Browser des Geräts und die Anmeldung kommt nicht in der App an;
  dann Benutzername/Passwort nehmen.
- **Große Dateien** (z. B. ein Belegpaket für den Steuerberater) gehen in der App komplett durch den Speicher; das
  macht man besser am PC.
- **Nur mit https.** Ein Server im Büro ohne Zertifikat (http://192.168…) geht in der App nicht.
- **TestFlight:** Jede Fassung läuft nach 90 Tagen ab. Bis zum Wechsel in den Store (ggf. als „nicht gelistete App“)
  alle zwei bis drei Monate „Run workflow“ › `iphone-testflight` drücken.
- **Push-Benachrichtigungen** sind noch nicht eingebaut (bräuchten Firebase/APNs und einen Dienst am Server).
