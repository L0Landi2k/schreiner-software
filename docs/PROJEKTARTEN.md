# Projektarten, Kleinauftrag, Wartung

Code: `app/js/arten.js` und `app/js/kleinauftrag.js` (reine Funktionen, Tests `arten.test.mjs`, `kleinauftrag.test.mjs`),
`app/js/kundenpflege.js` (Dubletten, Zusammenführen, Baustelle), Oberfläche `app/js/artenseite.js`.
Browser-Test: `node app/tests/browser/kleinauftrag.mjs`.

## Status über Schlüssel
- Phasen: `anfrage, angebot, auftrag, fertigung, montage, erledigt, abgeschlossen`. Am Projekt steht weiter der Name
  (`projekt.status`); nur `arten.js` übersetzt (`statusKey`, `statusName`, `abPhase`, `laeuft` …).
- `db.status` (sechs Namen) bleibt unverändert und wird der Stelle nach gelesen; „Erledigt“ kommt aus `arten.js`.
  Ein Gerät mit altem Programmstand kennt „Erledigt“ nicht und zeigt ein solches Projekt wie eine Anfrage.
- Nirgends mehr `db.status.indexOf` oder feste Stellen. Etappen der Kunden-Updates tragen `bei` als Schlüssel
  (alte Zahlen liest `phaseAusAlt`).

## Projektarten (`db.regeln.projektarten`, Einstellungen › Projektarten, am Server nur Verwalter)
- Je Art: `phasen`, `reiter` (die übrigen unter „Mehr“), `checklisten` (`null` = alle Vorlagen), `intervallMonate`.
- Startwerte: „Auftrag“ (voller Ablauf), „Kleinauftrag / Reparatur“ und „Wartung“ (Anfrage → Auftrag → Erledigt →
  Abgeschlossen). Anfrage, Auftrag und Abgeschlossen hat jede Art.
- Projekt ohne `art` = „Auftrag“ und verhält sich wie vor dieser Stufe.
- `naechsterSchritt` geht über die Phasen der Art; `arten.test.mjs` prüft alle Arten × Phasen × Zustände auf Sackgassen.

## Kleinauftrag
- „Neue Anfrage“ mit Art: eine Zeile, Stunden/Material grob oder Festpreis (alles leer = nach Aufwand), auf Wunsch
  gleich als Auftrag.
- Tagesplan der Werkstatt: „Erledigt melden“ (laufende Uhr wird beendet, Stunden nachtragen, Entnahme, Notiz, Foto,
  Unterschrift) → `projekt.erledigt`, Status „Erledigt“.
- Büro: „Rechnung stellen“ auf „Heute“. `rechnungVorschlag`: Festpreis, sonst Ist-Zeit × Stundensatz (aufgerundet auf
  `db.regeln.kleinauftrag.rundungMinuten`), entnommenes Material zum Einkaufspreis mit Materialzuschlag, An- und
  Abfahrt. Jede Zeile ist vor dem Erstellen änderbar; danach gilt die Rechnung wie jede andere (festgeschrieben).

## Wartung
- Wartungsvertrag am Kunden (`db.wartungen`): Objekt, Intervall, Pauschale, letzte/nächste Wartung. Nur Büro; am
  Server ohne Preisrecht nicht sichtbar.
- Ist die nächste Wartung innerhalb von `db.regeln.wartungVorlaufTage` fällig und läuft kein Projekt dazu, steht sie
  unter „Zu tun“. „Wartung anlegen“ erzeugt das Projekt (Pauschale als Festpreis). Beim Abschluss schreibt
  `wartungErledigt` den Vertrag fort.

## Kunden
- Dubletten-Warnung beim Anlegen (auch in „Neue Anfrage“): Name ähnlich **und** gleiche PLZ, Telefon oder Mail;
  „Vorhandenen verwenden“. Es wird gewarnt, nicht verboten.
- Zusammenführen (Kundenordner, nur Büro): Projekte, Mails, Verträge wandern; Rechnungen bleiben unverändert,
  `kunde.zusammengefuehrt` merkt sich die alte ID.
- Baustelle (`projekt.baustelle`): gilt für Anfahrt, Tagesplan, Navigation und Abnahme. Rechnungsadresse bleibt der Kunde.
