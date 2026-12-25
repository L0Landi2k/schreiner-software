# Projektmappe: Dokumente, Pläne und Fotos am Projekt, Mails in der Akte

Ersetzt die Papiermappe je Auftrag: Monteure holen sich Pläne und Unterlagen selbst, auch wenn im Büro niemand
erreichbar ist.

## Bedienung

- **Projekt → Reiter „Dokumente“**: *Hochladen* (PDF und Bilder, auch mehrere auf einmal) und *Foto* (am Handy direkt
  die Kamera). Liste mit Vorschaubild, Name, Art, wer, wann, Größe; Filter nach Art. Antippen öffnet (Bild groß, PDF in
  neuem Tab). Der Stift benennt um, ändert die Art, schaltet „Nur Büro“ und löscht (mit Rückfrage) – das Büro bei
  allen, sonst nur, wer das Dokument abgelegt hat.
- **„Nur Büro“**: Pläne und Fotos sehen alle. Arten mit Preisen (Angebot, Rechnung, Vertrag/Auftrag) sind von selbst
  nur fürs Büro; die Werkstatt-Ansicht zeigt sie nicht und bietet diese Arten nicht an.
- **Tagesplan der Werkstatt**: an jeder Auftragskarte *Unterlagen* (mit Zahl) zeigt die sichtbaren Dokumente in einem
  Fenster, *Foto* legt ein Bild mit einem Tipp ab.
- **Fotos aus dem Projekt**: Fotos aus Aufmaß, Hinweisen, Mängeln/Aufgaben, Abnahme und Kunden-Updates erscheinen in
  der Sammelansicht (Filter „Fotos aus dem Projekt“ und im Fenster „Unterlagen“). Es sind Verweise, keine Kopien.
- **Gesendete Belege**: Wird ein Angebot, eine Rechnung, ein Nachtragsangebot oder ein unterschriebenes
  Abnahmeprotokoll über den Mail-Dialog gesendet (oder als PDF heruntergeladen, sobald es festgeschrieben ist), liegt
  genau dieses PDF danach als Dokument am Projekt (`quelle: "versand"`, Angebot/Rechnung nur Büro). Je Rechnung bzw.
  Angebotsfassung einmal: erneutes Senden legt nichts doppelt ab. Ein noch nicht gesendetes Angebot (Entwurf) wird
  beim Herunterladen nicht abgelegt. Die Auftragsbestätigung ist eine Mail ohne PDF und wird nur im Verlauf vermerkt.
- **Mails**: Akte → Karte „Mails“ zeigt die dem Projekt (oder, ohne Projekt, dem Kunden) zugeordneten Mails mit Datum,
  Absender, Betreff und Anhang-Zeichen; Antippen öffnet die Mail im Posteingang. Dort *Projekt zuordnen* und am Anhang
  *Zum Projekt ablegen*. Die Werkstatt sieht keine Mails (am Server kommt `post` bei ihr nicht an).
- **Suche**: Dokumente sind über Name und Art zu finden.
- **Einstellungen → Dokumente**: Arten (Name, „nur Büro“), größte Datei, „auf dem Gerät behalten bis … MB“.

## Daten

`projekt.dokumente[]`: `{ id, name, art, typ (MIME), groesse, wer, benutzerId, zeit, datei, nurBuero, quelle, bezug }`.
`quelle` = `upload`, `versand` oder `mail`; `bezug` hält den Ursprung fest (`rechnung:<Nr>`, `angebot:<Fassung>`,
`mail:<Mail>:<Anhang>`). Arten und Grenzen stehen in `db.regeln.dokumente` (`arten[]`, `maxMb`, `geraetMb`).

**Löschen** setzt am Eintrag den Vermerk `geloescht` (der Dateiverweis fällt weg, der Eintrag bleibt). Der Abgleich
führt `dokumente` je Eintrag über die `id` zusammen und schließt nie aus bloßem Fehlen auf Löschen
(`dokumenteMischen` in `abgleich.js`, `dokumente_mischen` in `mischen.py`): Laden zwei Geräte gleichzeitig hoch,
bleiben beide Einträge. Die Datei eines gelöschten Dokuments bleibt im Team-Ordner bzw. am Server liegen.

## Dateien

Die Dateien liegen nicht im Datenstand, sondern wie Fotos im Gerätespeicher (`fotos.js`, Verweis `pdok:<id>`):

- **Teamdatei über Microsoft 365**: Ordner „Dokumente“ neben der Teamdatei (wie „Fotos“ und „Belege“).
- **Server-Betrieb**: `PUT/GET api/v1/ablage/pdok/<id>`; Rechte siehe `docs/ARCHITEKTUR_SERVER.md`.
- **Nur dieses Gerät / Teamdatei als Datei am PC**: Die Dateien bleiben wie Fotos auf dem Gerät, das sie abgelegt hat,
  und stehen in der Sicherung.
- Bilder werden wie Fotos verkleinert, PDF bleiben im Original (bis `maxMb`).
- **Gerätespeicher**: Dateien über `geraetMb` werden nach dem Hochladen vom Gerät genommen und beim Öffnen geholt;
  ohne Netz sind sie dann nicht zu öffnen. Kleinere (auch alle Vorschaubilder) bleiben für den Betrieb ohne Netz.

## Tests

`node --test app/tests/dokumente.test.mjs` (reine Funktionen), Abgleich in `app/tests/abgleich.test.mjs`,
`apps/plattform/tests/test_dokumente.py` (Rechte, Dateien, Zusammenführen wie in der Web-App),
Browser: `node app/tests/browser/dokumente.mjs` (Bilder mit `SCREENSHOTS=/tmp/…`).
