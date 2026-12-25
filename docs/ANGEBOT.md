# Angebot: kopieren, gliedern, Alternativen, Favoriten

Code: `app/js/angebot.js` (reine Funktionen, Tests `app/tests/angebot.test.mjs`), Oberfläche `app/js/angebotseite.js`
(`ag…`), gerechnet wird in `rechnen.js` (`projektRechnen`). Browser-Test: `node app/tests/browser/angebot.mjs`.

## Kopieren und übernehmen
- **Als neues Projekt kopieren** (Kopf des Projekts): Positionen, Gliederung, Nachlass, Betreff, Angebotstexte,
  Projektart, Schlagworte, auf Wunsch die Aufmaße; der Kunde ist wählbar. Nicht kopiert werden Belege, Fassungen,
  Auftrag, Zeiten, Entnahmen, Hinweise, Dokumente, Abnahme. Die Nummer kommt über `nummerVorbereiten`/`nummerMelden`.
  Die Kopie rechnet mit den **heutigen** Werten; das Fenster sagt das.
- **Aus anderem Projekt** (Kalkulation): Projekt suchen, Positionen ankreuzen. Nach dem Auftrag kommen sie als Nachtrag.

## Sortieren und gliedern
- Reihenfolge = Reihenfolge in `projekt.positionen`. Ziehen am Griff (PC) oder Hoch/Runter-Knöpfe (Tastatur, Handy).
- Ein Abschnitt ist ein Eintrag `{ id, art: "abschnitt", titel, zeilen: [] }` in derselben Liste; alles bis zum nächsten
  Abschnitt gehört dazu. `projektRechnen` liefert `alle` (Anzeige-Reihenfolge mit `nr` 1.1, 1.2 …) und `abschnitte`
  (mit Zwischensumme); `positionen` enthält weiter nur, was zählt.
- Reihenfolge und Gliederung ändern weder Preis noch Auftrag: `positionPruef`, `auftragStand.fest` und der Vergleich der
  Angebots-Fassung hängen an der Position, nicht an ihrer Stelle. Nach dem Auftrag darf sortiert werden.
- Druck und PDF lesen dieselben Zeilen (`belegZeilen`: Abschnitt, Position, Zwischensumme); Angebots-Fassung und
  Rechnung halten `nr`, `abschnitt` und `abschnitte[]` fest. Ältere Belege ohne diese Felder drucken wie bisher.

## Alternativ- und Bedarfspositionen
- `pos.wahl`: `"alternativ"` (mit `alternativZu` = Grundposition), `"optional"`, nach dem Auftrag `"entfallen"`.
  Einzustellen an der Position unter „Im Angebot“.
- Solche Positionen stehen mit Preis und Hinweis im Angebot, zählen aber nicht: Summe, Nachlass, Anfahrts-Umlage,
  Materialbedarf, Reservierung, Bestellvorschlag, Stunden, Nachkalkulation, Rechnung und E-Rechnung lesen
  `zaehlPositionen`.
- Beim Auftrag fragt ein Fenster, was beauftragt ist (`wahlAnwenden`): Eine gewählte Alternative ersetzt ihre
  Grundposition (bleibt als „Entfällt“ sichtbar), eine gewählte Option kommt dazu. Erst danach wird der Auftrag
  festgehalten. Nicht Gewähltes bleibt gekennzeichnet stehen. Die Nummern bleiben wie im Angebot (Lücken möglich).

## Favoriten, Textbausteine, Nachlass
- Stern in der Bibliothek: `baustein.favorit` (für alle). „Zuletzt verwendet“ merkt sich das Gerät
  (`geraet.bausteinZuletzt`).
- Vor- und Nachtext eines einzelnen Angebots: `projekt.angebotTexte`, Bausteine dafür in `db.texte.angebotBausteine`
  (Einstellungen › Texte).
- Der Nachlass steht ab dem Auftrag in `auftragStand.rabatt` und ist dann fest. Aufträge von vorher (ohne das Feld)
  rechnen weiter mit `projekt.rabatt`.

## Nicht enthalten
- Rabatt oder Zuschlag je Position (bewusst weggelassen: hätte den eingefrorenen Positionspreis und den Nachtrag berührt).
