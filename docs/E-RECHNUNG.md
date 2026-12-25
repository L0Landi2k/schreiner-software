# E-Rechnung im Ausgang (ZUGFeRD / XRechnung)

Die App erzeugt aus jeder festgeschriebenen Rechnung eine strukturierte Rechnung nach EN 16931 in der Syntax
UN/CEFACT CII – entweder als ZUGFeRD/Factur-X (Profil EN 16931) oder als XRechnung (CII).

## Wer bekommt was
- Am Kunden: „Rechnung als E-Rechnung“ = Standard / nur PDF / ZUGFeRD / XRechnung, dazu Leitweg-ID (Behörden) und
  USt-IdNr. des Kunden.
- Standard in Einstellungen › Zahlungen › E-Rechnung (`db.regeln.erechnung`): Startwert Geschäftskunden (Kunde mit
  Firma) = ZUGFeRD, Privatkunden = nur PDF.
- Im Rechnungsfenster: Knopf „E-Rechnung (XML)“ lädt die XML jeder Rechnung herunter.

## Beim Senden (`erAnhaenge` in `app/js/zahlungsseite.js`)
| Format | mit Server | ohne Server (GitHub Pages, Teamdatei) |
|---|---|---|
| nur PDF | PDF | PDF |
| ZUGFeRD | ein PDF, die XML bettet der Server ein (`POST api/v1/erechnung/pdf`) | PDF mit eingebetteter XML **und** die XML als eigene Datei |
| XRechnung | PDF (Sichtkopie) und XML; maßgeblich ist die XML | wie links |

Fehlt eine Pflichtangabe (z. B. Leitweg-ID, IBAN, Steuernummer), nennt die App sie und fragt, ob nur das PDF gesendet
werden soll. Abgelegt wird am Projekt das gesendete PDF (mit der XML darin); die Projektmappe nimmt nur PDF und Bilder.

## Aufbau
- `app/js/erechnungAus.js` (reine Funktionen): `erechnungPruefen` (Pflichtfelder, stimmige Summen),
  `ciiXml(rechnung, { format, kunde, ursprung })`, `erechnungFormat`, Quellen im Dateikopf.
- `app/js/pdfAnhang.js`: hängt die XML als `factur-x.xml` an ein fertiges PDF (inkrementelle Sicherung,
  `/AFRelationship /Alternative`). Dieses PDF trägt **keine** PDF/A-Kennung.
- `apps/plattform/erechnung.py`: prüft die XML gegen das Schema, rechnet die Summenregeln nach, bettet mit
  `factur-x` ein (XMP mit PDF/A-3-Kennung) und ergänzt ein sRGB-Ausgabeprofil.

## Abbildung
- Rechnung und Schlussrechnung: Typ 380. Abschlagsrechnung: 326. Stornorechnung: 381 mit positiven Beträgen und Bezug
  auf die stornierte Rechnung.
- Schlussrechnung: Positionen über die ganze Leistung, jede Abschlagsrechnung als Abzug auf Belegebene (netto) und als
  Bezug auf die Vorrechnung. Netto, USt und Zahlbetrag stimmen so mit dem gedruckten Beleg überein.
- Mengeneinheit immer „Stück“ (C62), Steuerkategorie S. Steuer je Satz aus der Summe gerundet.
- Skonto der Rechnung als `#SKONTO#TAGE=…#PROZENT=…#` in den Zahlungsbedingungen.
- Zahlungen und Mahnungen stehen nicht in der E-Rechnung; sie zeigt den Stand beim Ausstellen.

## Geprüft
- Jede Testrechnung (normal, Abschlag, Schlussrechnung mit Abzügen, Storno, Kleinbeträge/Rundung, zwei Steuersätze,
  XRechnung) besteht das Schema „Factur-X EN 16931“ (XSD aus dem Paket `factur-x`), lässt sich mit `drafthorse`
  einlesen und erfüllt die nachgerechneten Summenregeln BR-CO-10/11/13/14/15/16, BR-S-08/09
  (`apps/plattform/tests/test_erechnung.py`).
- Rundlauf: Der Posteingang (`app/js/erechnung.js`) liest die eigenen Dateien mit denselben Summen
  (`app/tests/erechnungAus.test.mjs`).
- Eingebettete XML wird von `factur-x` und `pypdf` wiedergefunden.

## Ehrliche Grenzen – vor dem ersten echten Einsatz klären
- **Nicht mit dem KoSIT-Validator geprüft** (weder EN-16931- noch XRechnung-Schematron). Die Regeln BR-DE-… sind nach
  der Spezifikation und nach bestem Wissen umgesetzt; ein Teil der Regeltexte war bei der Recherche nicht abrufbar.
  Bitte eine echte Rechnung im amtlichen Prüfwerkzeug oder beim Empfängerportal testen.
- **Nicht mit einem Steuerberater abgestimmt.**
- **PDF/A-3 nicht geprüft** (kein veraPDF). Ohne Server ist das PDF sicher kein PDF/A-3 – darum geht die XML dann
  zusätzlich als eigene Datei mit. Auch das Server-PDF trägt nur die Kennung; ob Schriften und Farben des jsPDF-PDFs
  PDF/A-3 genügen, ist offen.
- XRechnung 3.0.x; XRechnung 4.0 und ZUGFeRD 2.6 sind angekündigt bzw. neu – Kennung in `KENNUNG` anpassen, wenn
  Empfänger sie verlangen.
- Mehrere Steuersätze kann nur der Generator (`position.mwstSatz`); die App stellt Rechnungen mit einem Satz aus.
  Rechnungen ohne Umsatzsteuer (0 %, Kleinunternehmer, § 13b) gehen noch nicht als E-Rechnung und werden gemeldet.
- Mengeneinheit ist immer „Stück“. Alte Rechnungen ohne festgeschriebene Firmendaten gehen nur als PDF.
- Die elektronische Adresse des Käufers ist seine E-Mail-Adresse; Peppol-Kennungen gibt es nicht.
