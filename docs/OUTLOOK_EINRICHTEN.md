# Microsoft 365 anbinden: Outlook-Posteingang und Teamdatei (einmalig, für die IT)

Die Web-App nutzt Microsoft Graph direkt im Browser für zwei Dinge: den Outlook-Posteingang lesen und die
gemeinsame Teamdatei in OneDrive/SharePoint abgleichen, damit auch Handys (Stempeluhr, Scans) denselben Stand
haben wie das Büro. Es gibt keinen Server und kein Client-Secret. Jede Person meldet sich mit ihrem eigenen
Microsoft-365-Konto an; die Anmeldung gilt, bis der Browser geschlossen wird. Eine App-Registrierung reicht
für beides.

## Schritte im Microsoft Entra Admin Center

1. **Identität → Anwendungen → App-Registrierungen → Neue Registrierung**
   - Name: `Schreiner-Plattform`
   - Unterstützte Kontotypen: *Nur Konten in diesem Organisationsverzeichnis*
   - Umleitungs-URI: Plattform **Single-Page-Anwendung (SPA)**, Adresse `https://l0landi2k.github.io/schreiner-software/`
     (genau so, mit Schrägstrich am Ende; läuft die App unter einer anderen Adresse, steht die richtige URI in der
     App unter *Einstellungen → Microsoft 365*).
2. **API-Berechtigungen → Berechtigung hinzufügen → Microsoft Graph → Delegierte Berechtigungen**
   - `Files.ReadWrite.All` (Teamdatei in OneDrive/SharePoint lesen und schreiben; delegiert, also nur Dateien,
     auf die die angemeldete Person ohnehin Zugriff hat)
   - `Mail.Read` (Posteingang lesen; nur für Personen nötig, die den Posteingang nutzen). Das Recht reicht für
     **alle** Ordner des Postfachs: Unterordner, Junk-E-Mail und Gesendete Elemente (daraus erkennt die App,
     welche Mails schon beantwortet sind). Die App ändert mit diesem Recht nichts im Postfach.
   - `offline_access` (Anmeldung während der Sitzung erneuern)
   - nur bei gemeinsamem Postfach zusätzlich `Mail.Read.Shared` (und die Person braucht in Exchange
     Lesezugriff auf das gemeinsame Postfach)
   - nur wenn die Sortierung auch in Outlook als Kategorie erscheinen soll (Schalter in der App):
     `Mail.ReadWrite` (bzw. `Mail.ReadWrite.Shared`) statt der Lese-Rechte. Für alles andere ist es nicht nötig.
   - `Mail.Send`, wenn Angebote, Rechnungen und Antworten mit Textbaustein direkt aus der App rausgehen sollen
     (Schalter „Mails direkt senden“). Gesendet wird immer aus dem eigenen Postfach der angemeldeten Person.
   - `Mail.ReadWrite` zusätzlich nur, wenn „Als Entwurf in Outlook“ angeboten werden soll (Schalter in der App):
     Die fertige Mail mit Anhang landet dann unter „Entwürfe“ und lässt sich in Outlook weiter bearbeiten.
   - danach **Administratorzustimmung erteilen**.
3. **Übersicht**: *Anwendungs-ID (Client)* und *Verzeichnis-ID (Mandant)* kopieren.
4. In der App unter **Einstellungen → Microsoft 365** beide IDs eintragen, bei Bedarf die Adresse des gemeinsamen
   Postfachs, dann **Bei Microsoft anmelden**.

Kein geheimer Clientschlüssel, kein Zertifikat, keine Anwendungsberechtigungen. Die beiden IDs sind nicht
vertraulich und werden über die Teamdatei an die anderen Arbeitsplätze verteilt.

## Teamdatei über Microsoft 365 (PCs und Handys)

1. Im Büro unter **Einstellungen → Daten** auf **Neue Teamdatei in meinem OneDrive anlegen**. Die App legt
   `Schreiner-Plattform/schreiner-plattform-team.json` im OneDrive der angemeldeten Person an und erzeugt einen
   Freigabe-Link „Personen in der Organisation, mit Bearbeiten“.
   - Sind Organisations-Links im Mandanten gesperrt, die Datei (oder ihren Ordner) in OneDrive von Hand mit den
     Kollegen teilen und den Link in der App einfügen. Liegt die Datei besser in einer SharePoint-Bibliothek
     des Betriebs, dort ablegen und über **Link zu einer vorhandenen Teamdatei** verbinden.
2. Danach zeigt die App unter **Handys und weitere Geräte verbinden** einen **Einrichtungslink** und einen
   QR-Code. Wer ihn öffnet, meldet sich bei Microsoft an und wählt seinen Namen. Der Link enthält nur die beiden
   IDs und den Freigabe-Link, kein Passwort und keinen Schlüssel.
3. Jedes Gerät gleicht ab, sobald sich etwas ändert, sonst etwa alle 30 Sekunden, solange die App offen ist.
   Ohne Netz oder ohne Anmeldung arbeitet das Gerät weiter und trägt alles nach.

Hinweise für die IT:
- Werkstatt-Handys fragen nur `Files.ReadWrite.All` an, Büro-Arbeitsplätze zusätzlich die Mail-Rechte.
- Die Anmeldung wird je Browser-Sitzung einmal still erneuert (`prompt=none`). Ist das Gerät bei Microsoft
  abgemeldet, erscheint in der App der Knopf **Bei Microsoft anmelden**.
- Zugriffsschutz ist die Freigabe der Datei: Wer keinen Zugriff auf die Teamdatei hat, bekommt keine Daten.
  Wer Zugriff hat, kann die ganze Datei lesen (auch Preise). Die Rollen in der App sind nur Sichtschutz.
- PCs sollten dieselbe Verbindung nutzen. Die ältere Variante „Datei im synchronisierten Ordner“ funktioniert
  weiter, sollte aber nicht mit der Microsoft-Verbindung auf derselben Datei gemischt werden (OneDrive legt
  sonst Konfliktkopien an).
- Microsoft hat angekündigt, die vorab signierten Download-Adressen ab April 2027 abzuschaffen. Die App nutzt
  sie heute zum Laden der Datei und ruft ersatzweise den Inhalt direkt mit Anmeldung ab. Ob das im Browser dann
  ohne Anpassung klappt, ist noch nicht bestätigt und rechtzeitig zu prüfen.

## Was die App mit den Mails macht

- Sie liest beim Öffnen des Posteingangs und danach alle paar Minuten (Einstellung *Posteingang → Abrufen alle*, nur
  in der Büro-Ansicht) **alle neuen Mails aus allen Ordnern** außer Gesendet, Entwürfe, Gelöscht und Postausgang,
  ab der Marke des letzten Abrufs mit einigen Tagen Überlappung, über alle Seiten. Eine Mail, die schon da ist,
  wird nicht doppelt angelegt (gleiche Outlook-ID oder gleiche Message-ID). Beim ersten Abruf reicht der
  Zeitraum so weit zurück wie unter *Posteingang → Erster Abruf holt* eingestellt.
- Jede Mail wird eingeordnet (Kundenanfrage, Rechnung, Lieferschein, Werbung …). Anhänge werden einzeln geladen
  und gelesen (PDF, Bilder, XML/E-Rechnung, ZIP, angehängte Mails). Zu große Anhänge, Cloud-Links und
  beschädigte Dateien werden mit Grund vermerkt, nie stillschweigend übergangen. Rechnungen werden als Beleg
  angelegt, die Datei im Gerät (bzw. mit Teamdatei im OneDrive-Ordner `Belege`) aufbewahrt.
- Nach jedem Abruf zählt die App bei Microsoft nach (`$count`), wie viele Mails seit Beginn im Postfach
  angekommen sind, und zeigt im Kopf „Alles erfasst: X von Y“ oder wie viele fehlen.
- Microsoft drosselt bei vielen Anfragen (Antwort 429). Die App wartet dann die genannte Zeit ab und macht
  weiter; die Marke rückt nur über Mails vor, die gespeichert sind.
- Vom Mailtext wird nur eine kurze Vorschau gespeichert, die ganze Mail öffnet der Link „In Outlook öffnen“.
  Zugangsdaten bleiben nur im Browser-Tab (sessionStorage), nie in der Teamdatei.
- Ist ein KI-Schlüssel hinterlegt (*Einstellungen → KI*), gehen nur unklare Mails und Scans an die KI, im
  Rahmen des Monatsbudgets.

## Ohne Outlook-Anbindung

Lieferscheine lassen sich jederzeit unter *Posteingang* per Datei hineinziehen (PDF, `.eml`, Foto) oder als
Text einfügen. Das Ergebnis ist dasselbe.
