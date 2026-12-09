# Outlook-Postfach anbinden (einmalig, für die IT)

Die Web-App liest den Posteingang direkt im Browser über Microsoft Graph. Es gibt keinen Server und kein
Client-Secret. Jede Person meldet sich mit ihrem eigenen Microsoft-365-Konto an; die Anmeldung gilt, bis der
Browser geschlossen wird.

## Schritte im Microsoft Entra Admin Center

1. **Identität → Anwendungen → App-Registrierungen → Neue Registrierung**
   - Name: `Schreiner-Plattform`
   - Unterstützte Kontotypen: *Nur Konten in diesem Organisationsverzeichnis*
   - Umleitungs-URI: Plattform **Single-Page-Anwendung (SPA)**, Adresse `https://l0landi2k.github.io/schreiner-software/`
     (genau so, mit Schrägstrich am Ende; läuft die App unter einer anderen Adresse, steht die richtige URI in der
     App unter *Einstellungen → Outlook*).
2. **API-Berechtigungen → Berechtigung hinzufügen → Microsoft Graph → Delegierte Berechtigungen**
   - `Mail.Read` (Posteingang lesen)
   - `offline_access` (Anmeldung während der Sitzung erneuern)
   - nur bei gemeinsamem Postfach zusätzlich `Mail.Read.Shared`
   - nur wenn die Sortierung auch in Outlook als Kategorie erscheinen soll: `Mail.ReadWrite`
     (bzw. `Mail.ReadWrite.Shared`) statt der Lese-Rechte
   - danach **Administratorzustimmung erteilen**.
3. **Übersicht**: *Anwendungs-ID (Client)* und *Verzeichnis-ID (Mandant)* kopieren.
4. In der App unter **Einstellungen → Outlook** beide IDs eintragen, bei Bedarf die Adresse des gemeinsamen
   Postfachs, dann **Bei Microsoft anmelden**.

Kein geheimer Clientschlüssel, kein Zertifikat, keine Anwendungsberechtigungen. Die beiden IDs sind nicht
vertraulich und werden über die Teamdatei an die anderen Arbeitsplätze verteilt.

## Was die App mit den Mails macht

- Sie holt die neuesten 50 Mails des Posteingangs (Betreff, Absender, Datum, Vorschau) und sortiert sie vor:
  Lieferschein, Auftragsbestätigung, Rechnung, Kunde, Lieferant, Werbung, Sonstiges.
- Bei Lieferschein-Mails liest sie den PDF-Anhang (sonst den Mailtext), erkennt die Artikel und ordnet sie dem
  Auftrag zu. Eindeutige Lieferscheine werden gebucht, unklare bleiben unter *Posteingang* zur Prüfung.
- Gespeichert werden nur Betreff, Absender, Datum, eine kurze Vorschau und der Link zur Mail in Outlook.
  Anhänge und Mailtexte werden nicht abgelegt. Zugangsdaten bleiben nur im Browser-Tab.

## Ohne Outlook-Anbindung

Lieferscheine lassen sich jederzeit unter *Posteingang* per Datei hineinziehen (PDF, `.eml`, Foto) oder als
Text einfügen. Das Ergebnis ist dasselbe.
