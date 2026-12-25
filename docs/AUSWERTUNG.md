# Auswertung

Seite `#/auswertung` (nur mit Preisrecht). Code: `app/js/auswertung.js` (reine Funktionen, Tests
`app/tests/auswertung.test.mjs` an einem festen Datenstand), Oberfläche `app/js/auswertungsseite.js`.
Gerechnet wird nur aus dem vorhandenen Datenstand; gespeichert wird nichts, auch nicht am Server.

Zeitraum: dieser/letzter Monat, dieses/letztes Quartal, dieses/letztes Jahr oder frei.

| Kennzahl | So gerechnet |
| --- | --- |
| Umsatz netto | Rechnungen nach Rechnungsdatum; Schlussrechnung nur mit dem Rest nach Abschlägen; Stornorechnung zieht in ihrem Monat ab |
| Zahlungseingang | Zahlungen nach Zahlungsdatum, brutto; Skonto ist kein Eingang |
| Offene Posten | Stand heute (nicht Zeitraum), über `rechnungStand`; überfällig getrennt |
| Auftragseingang | Projekte ab „Auftrag“, Tag der Annahme im Zeitraum, Wert aus `auftragStand.netto` |
| Auftragsbestand | Stand heute: laufende Aufträge abzüglich schon Berechnetem |
| Angebotsquote | im Zeitraum zum ersten Mal gesendete Angebote; beauftragt nach Anzahl und nach Wert |
| Ergebnis | abgeschlossene Projekte aus der Nachkalkulation (festgehalten beim Abschluss, sonst jetzt gerechnet) |
| Stunden je Person | auf Projekte gebuchte Stunden gegen Anwesenheit aus den Feierabenden (Urlaub/Krank zählen nicht als Anwesenheit) |
| Top-Kunden, Projektart | Umsatz je Kunde (zusammengeführte Kunden zählen zusammen) und je Projektart |
| Durchlaufzeit | Tage von `projekt.erstellt` bis zur ersten Rechnung über alles |

Darstellung: Kacheln, Balken als inline-SVG ohne Bibliothek (`monatsBalkenSvg`), Tabellen, CSV-Export (`auswertungCsv`).

Grenzen: Die Anwesenheit gibt es nur, soweit Feierabende eingetragen sind. Nach Aufwand abgerechnete Kleinaufträge
zählen im Ergebnis mit dem berechneten Betrag als Erlös. Keine Vorjahresvergleiche, keine Plan-Zahlen.
