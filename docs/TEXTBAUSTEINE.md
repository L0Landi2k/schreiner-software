# Textbausteine und Mail-Versand

Ziel: Aus Angebot, Rechnung, Abnahme, Termin, Projekt, Kunde oder einer Mail im Posteingang entsteht mit einem Klick
eine fertige Mail (Empfänger, Betreff, Text aus dem Baustein, PDF im Anhang), die man noch abwandeln kann und dann
sendet. Kein Hardcoding: Texte, Unterschrift und Grußformeln sind in der App änderbar.

## Daten
- `db.textbausteine[]`: `{ id, anlass, name, betreff, text }`. `anlass` aus `ANLAESSE` in `app/js/textbausteine.js`
  (angebot, nachfassen, auftrag, termin, rechnung, abnahme, anfrage, reklamation, allgemein). Der passende Baustein
  wird vorgeschlagen, alle anderen stehen in der Auswahl. Abgleich über Teamdatei und Server wie jede Liste.
- `db.texte.signatur`: Block für `{unterschrift}` (Standard `{gruss}`, Leerzeile, `{benutzer}`, `{firma}`,
  `Tel. {telefon}`, `{web}`). Zeilen, deren Platzhalter leer bleiben und die sonst kaum Text haben, fallen weg.
- Je Person in `db.benutzer[]`: `gruss` (z. B. „Liebe Grüße“), `telefon`, `email` (leer = Werte des Betriebs).
- Je Kunde `briefanrede` (z. B. „Lieber Thomas,“) hat Vorrang vor der automatischen Anrede; gilt auch im Angebot.
- Alte Mail-Texte (`texte.angebotMail`, `nachfassen`, `rechnungMail`, `abnahmeMail`) werden beim ersten Start
  übernommen, wenn der Betrieb sie geändert hatte (`textbausteineErgaenzen`).

## Platzhalter
`PLATZHALTER` in `textbausteine.js` (mit Hilfetext, als Knöpfe im Editor). Werte aus `werteAus(kontext)`:
Kunde (Anrede, Name, Vor-/Nachname), Projekt (Bauvorhaben, Kommission, Angebotsnr./-datum, Gültig bis), Rechnung
(Nummer, Betrag brutto, Fällig am), Anhang, nächster Termin im Projekt (Datum, Uhrzeit, Art), beantwortete Mail
(Betreff, Datum), Person und Betrieb. Fehlt ein Wert, meldet der Mail-Dialog „Noch nicht ausgefüllt: …“.
Bei Antworten ist der Betreff immer „AW: <Betreff der Mail>“.

## Wege (Mail-Dialog, `mailWege()` in `versand.js`)
1. **Outlook** (`outlook.senden`, Recht Mail.Send): `me/sendMail` mit Anhängen; Antwort auf eine Outlook-Mail ohne
   Anhang über `messages/{id}/reply` (bleibt im Verlauf). Anhänge bis 2,8 MB.
2. **Server-Postfach** (Server-Betrieb, Postfach mit „Auch zum Senden nutzen“): `POST api/v1/mail/senden`, SMTP mit
   den IMAP-Zugangsdaten, Kopie per IMAP in „Gesendet“ (Gmail legt selbst ab). Nur Rollen mit Preisen. Protokoll.
3. **Entwurf**: Outlook (`outlook.entwuerfe`, Recht Mail.ReadWrite; Antwort über `createReply`) bzw. Server-Postfach
   (IMAP APPEND in „Entwürfe“). Danach wird nichts als gesendet vermerkt.
4. **Teilen** am Handy (PDF in der Mail-App), **Mail-Datei (.eml)** am PC mit Anhang und `X-Unsent: 1`: das klassische
   Outlook öffnet sie als neue Mail. Das neue Outlook für Windows behandelt `X-Unsent` je nach Version nicht
   zuverlässig; dort Outlook-Weg oder Entwurf nutzen. Ohne Anhang: `mailto:`.

Nach dem Senden: Angebot → gesendet + Wiedervorlage, Nachfassen → vermerkt, Rechnung → `versendet`, Antwort →
`mail.antwort = { am, wie: "mail" }` (nur bei Outlook/Server; bei Mail-Programm nur Nachweis, Haken von Hand),
Verlauf im Projekt.

## Tests
- `node --test app/tests/textbausteine.test.mjs` (Platzhalter, Anrede, Leerzeilen, Umstellung, .eml gegen `mimeLesen`)
- `pytest apps/plattform/tests/test_mail_senden.py` (SMTP/IMAP nachgestellt, Rechte, Fehlermeldungen)
- `node app/tests/browser/textbausteine.mjs` (Playwright, Graph nachgestellt; Bilder mit `SCREENSHOTS=/tmp/…`)
Gegen ein echtes Outlook-Postfach und einen echten SMTP-Server ist das nicht geprüft.
