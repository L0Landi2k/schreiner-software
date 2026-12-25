# Zahlungen, offene Posten, Mahnwesen, Rechnungsausgangsbuch

Ziel: Das Büro sieht ohne Excel, was offen und überfällig ist, bucht Zahlungseingänge mit einem Tipp und mahnt in
Stufen – ohne dass die festgeschriebene Rechnung je verändert wird.

## Daten
- `rechnung.zahlungen[]`: `{ id, datum, betrag, art, notiz, wer, zeit }`. Gelöscht wird mit Vermerk
  (`{ id, geloescht, geloeschtVon }`), nie durch Weglassen. Zahlungsart „Skonto“ zählt als Nachlass.
- `rechnung.mahnungen[]`: `{ id, stufe, name, datum, frist, gebuehr, offen, text, verzug, baustein, wer, zeit, wie }`.
  Je Stufe ein Eintrag; das Schreiben wird aus diesem Eintrag und der Rechnung wieder genauso gedruckt.
- `rechnung.mahnsperre`: `{ grund, wer, zeit }` oder leer. `kunde.mahnsperre`: Grund als Text (gilt für alle
  Rechnungen des Kunden).
- `rechnung.skonto`: `{ prozent, tage }`, nur wenn beim Erstellen Skonto eingestellt war (steht dann auf der
  Rechnung).
- `rechnung.bezahltAm` bleibt als abgeleitetes Feld: Datum der letzten Zahlung, sobald ausgeglichen
  (`bezahltAmVon`). Alte Rechnungen mit `bezahltAm` ohne `zahlungen` gelten als voll bezahlt (`altBezahlt`); im
  Rechnungsfenster lässt sich das zurücknehmen.
- Regeln (Einstellungen › Zahlungen, am Server nur Verwalter): `db.regeln.zahlung` (Zahlungsarten, Toleranz, Skonto),
  `db.regeln.mahnung` (Stufen mit Name, Tagen, Frist, Gebühr, Mail-Baustein, Text; Hinweis auf Verzug),
  `db.regeln.erechnung`. Startwerte in `app/js/zahlungen.js` (`zahlungStandard`, `mahnungStandard`).

## Rechnen (`app/js/zahlungen.js`, reine Funktionen, Tests `app/tests/zahlungen.test.mjs`)
- `rechnungStand(r, regeln, heute, kunde)`: Forderung = Brutto + Mahngebühren; offen = Forderung − Zahlungen − Skonto.
  Das Brutto einer Schlussrechnung ist schon der Rest nach den Abschlägen. Stornorechnungen und stornierte Rechnungen
  sind kein offener Posten; eine Zahlung auf eine stornierte Rechnung wird als Guthaben gezeigt (und beim Stornieren
  gemeldet). Ausgeglichen ist eine Rechnung bis zu einem Rest in Höhe der Toleranz.
- Überfällig ab dem Tag nach `faelligAm`.
- Skonto: „Rest als Skonto ausbuchen“ erscheint, wenn die Zahlung innerhalb der Frist kam und der Rest höchstens das
  Skonto ist. Es gilt das Skonto der Rechnung, nicht die später geänderte Regel.
- `mahnVorschlag`: erste Stufe `nachTagen` nach Fälligkeit, jede weitere `nachTagen` nach Ablauf der zuletzt gesetzten
  Frist; nie bei Mahnsperre, nie nach der letzten Stufe. **Es wird nur vorgeschlagen, nie von allein gesendet.**
- `offenePosten`, `opSummen`, `ausgangsbuch`, `zeitraumVon` (Monat, Quartal, Jahr), CSV mit Semikolon und Komma.

## Oberfläche (`app/js/zahlungsseite.js`)
- **Ein Tipp:** „Heute bezahlt“ an jeder offenen Rechnung (Rechnungsliste, Projekt › Rechnung, „Heute“, offene
  Posten), daneben „Teilzahlung …“ (Betrag, Eingang am, Zahlungsart, Notiz). Jede Buchung und jedes Löschen steht im
  Projektverlauf (nur Büro).
- **Rechnungen › Offene Posten:** Kunde, Projekt, Rechnungsdatum, fällig am, Tage überfällig, offen, Mahnstufe; Filter
  Alle/Fällig/Überfällig/Gemahnt, Sortierung, Summen, CSV. Auf „Heute“: „3 Rechnungen überfällig (4.210 €)“ führt
  dorthin (nur Büro; die Werkstatt-Ansicht sieht nichts davon).
- **Mahnen:** öffnet das Mahnschreiben als Entwurf in der Druckansicht (Frist und Gebühr dort änderbar). Vermerkt wird
  die Stufe erst nach „Per E-Mail senden“ (Mail-Dialog mit dem Baustein der Stufe, `tb-mahnung-1…3`, Platzhalter
  `{rechnung}`, `{offen}`, `{frist}`, `{mahnstufe}`, `{mahngebuehr}`) oder „Per Post verschickt“. Das PDF liegt danach
  am Projekt (Dokumente, nur Büro). Das Schreiben liest nur die festgeschriebene Rechnung (Firma, Bank, Kunde).
- **Rechnungen › Ausgangsbuch:** alle Rechnungen nach Nummer mit netto, USt, brutto, bezahlt am, offen; Zeitraum,
  Summen, CSV. Stornorechnungen stehen mit negativem Betrag darin.

## Abgleich
- Teamdatei (`abgleich.js`): Zahlungen, Mahnungen und DATEV-Vermerke einer Rechnung werden je `id` vereinigt
  (`eintraegeVereinen`), ein Löschvermerk gewinnt. Buchen zwei Geräte je eine Teilzahlung, bleiben beide; `bezahltAm`
  wird danach neu abgeleitet.
- Server (`apps/plattform/rechte.py`, `mischen.eintraege_vereinen`): An festgeschriebenen Rechnungen dürfen
  `zahlungen`/`mahnungen` wachsen (vorhandene Einträge bleiben, wie sie sind), dazu `bezahltAm`, `versendet`,
  `mahnsperre`, `storniert` und der DATEV-Vermerk. Jede andere Änderung wird abgelehnt
  (`apps/plattform/tests/test_zahlungen.py`).

## DATEV
- Der Ausgangs-Export enthält weiterhin nur die Rechnungen (Debitor an Erlös). **Zahlungen werden nicht exportiert:**
  Das Format der App sieht keine Zahlungsbuchungen vor, die Kanzlei bucht sie vom Kontoauszug.
- Kunden ohne Debitor: Der Export-Dialog nennt sie und bietet zwei Wege – „Debitorennummern vergeben“ (nächste freie
  Nummer ab `debitorStart`, steht danach als `kunde.debitor` am Kunden und ist dort änderbar) oder ein Sammeldebitor
  (`db.datev.sammeldebitor`, Einstellungen › DATEV). Reihenfolge: eigene Nummer, Kundennummer im Debitorenbereich,
  Sammeldebitor.

## Grenzen
- Mahngebühren, Fristen und der Hinweis auf Verzugszinsen sind Startwerte und rechtlich nicht geprüft; bitte mit
  Steuerberater oder Anwalt abstimmen. Verzugszinsen werden nicht berechnet.
- Kein Bankabgleich: Zahlungen werden von Hand gebucht.
- Überzahlungen werden abgewiesen (höchstens der offene Betrag); Guthaben und Erstattungen führt die App nicht.

Browser-Test: `node app/tests/browser/zahlungen.mjs` (Bilder mit `SCREENSHOTS=/tmp/…`).
