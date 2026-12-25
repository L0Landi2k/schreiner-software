# Lager

Bestand, Reservierung, Entnahme, Lagerbuch, Scan, Inventur und Nachkalkulation in der Web-App (`app/`).
Reine Logik: `app/js/lager.js` und `lagerZuteilung` in `app/js/rechnen.js` (Tests `app/tests/lager.test.mjs`),
Oberfläche: `app/js/lagerseite.js` (Methoden `lg…`), Browser-Test `node app/tests/browser/lager.mjs`.

## Begriffe

| Begriff | Bedeutung |
| --- | --- |
| Bestand | was laut Lagerbuch im Lager liegt (`material.bestand`) |
| Reserviert | was laufende Aufträge (Auftrag bis Montage) davon brauchen und noch nicht entnommen haben, je Auftrag |
| Frei verfügbar | Bestand − reserviert |
| Unterwegs | offene Mengen aller Bestellungen (bestellt, noch nicht geliefert) |
| Bestand prüfen | Vermerk am Material, wenn mehr gebucht wurde, als da war (`material.bestandPruefen`) |

## Zuteilung (`lagerZuteilung`)

Eine Rechnung für alle Ansichten: Die laufenden Aufträge werden nach dem Datum der Beauftragung geordnet. Je Material
bekommt ein Auftrag zuerst, was auf ihn geliefert wurde (`eigenLager`), dann seine eigene offene Bestellung
(`unterwegs`), dann freien Lagerbestand (`lager`), dann offene Lagerbestellungen (`kommt`); der Rest `fehlt`.
`materialBedarf`, `zuBestellen`, `lieferstand`, `bestellvorschlag` und die Lagerseite lesen dasselbe Ergebnis – zwei
Aufträge können denselben Bestand nicht doppelt verplanen. Mindestbestand: Liegt frei verfügbar + fürs Lager unterwegs
darunter, schlägt `mindestFehl` die Auffüllung auf `mindest × db.werte.nachbestellFaktor` vor.

## Entnahme und Rückgabe

Fenster „Material entnehmen“ (Projekt › Material, Tagesplan, Scan): je Material Soll, schon entnommen, Lagerbestand,
Menge mit +/−, „Rest“, „Alles Restliche entnehmen“, weiteres Material per Suche oder Scan, Umschalter „Zurück ins
Lager“ mit Grund. `entnahmeBuchen` hält die Mengen in `projekt.entnahme` (materialId → Menge, auch Material außerhalb
der Kalkulation) und schreibt über `lagerBuchen` ins Lagerbuch: wer, wann, Projekt, Menge, Bestand danach – ohne
Beträge. Am Projekt entsteht ein Verlaufseintrag ohne Beträge. Reicht der Bestand nicht, warnt das Fenster;
„Trotzdem buchen“ setzt den Bestand auf 0 und den Vermerk „Bestand prüfen“. Ältere Aufträge mit `entnommen: true`
ohne Mengen gelten als vollständig entnommen und bekommen ihre Mengen beim nächsten Buchen.

## Lagerbuch

`db.lagerbuch` (neueste zuerst), Arten `zugang`, `entnahme`, `rueckgabe`, `korrektur`, `inventur` (alte Einträge
werden am Text erkannt). Je Material „Bewegungen“, Gesamtansicht im Reiter „Bewegungen“ mit Filter nach Zeitraum, Art
und Projekt. Bestand von Hand ändert nur das Büro, nur mit Grund (`lgKorrigieren`). In der Teamdatei bleiben die
letzten 500 Einträge, am Server alle.

## Scan und Etiketten

`BarcodeDetector` (QR, EAN, Code 128), wo der Browser ihn hat; sonst Eingabe von Artikelnummer oder EAN
(`scanTreffer`: Etikett `M:<id>`, EAN, Artikelnummer). Treffer → Menge → Entnahme auf den zuletzt gewählten Auftrag
(`geraet.lgProjekt`). Etiketten: Druckbogen mit QR-Code und Name; der QR-Code entsteht in `qrMatrix` (Byte-Modus,
Fehlerkorrektur M, Versionen 1–6, ohne Bibliothek).

## Inventur

`db.inventuren[]`: `{ id, start, von, status: laeuft|abgeschlossen, gezaehlt: { materialId: { menge, buch, wer, zeit } } }`.
Gezählt wird je Zeile, mehrere Geräte gleichen je Zeile ab; `buch` ist der Bestand im Moment des Zählens. Der
Abschluss (nur Büro) bucht die Differenz als Änderung (Entnahmen nach dem Zählen bleiben richtig), hält `ergebnis[]`
mit dem Einkaufspreis des Tages fest und ist als Protokoll druckbar und als CSV ladbar. Die Werkstatt zählt, sieht
keine Werte und schließt nicht ab (Server: `rechte._inventur_schreiben`, `PREIS_PFADE["inventuren"]`).

## Nachkalkulation

`materialSollIst`: Soll = kalkulierter Bedarf; Ist = tatsächliche Entnahmen (mit Zusatz-Material, Rückgaben
abgezogen) zum Einkaufspreis, ohne Entnahme die Lieferung auf den Auftrag. Dazu kommen freie Kostenzeilen und
Verbrauchsmaterial wie kalkuliert sowie Belege (`planung.js`). Beim Abschluss wird die Tabelle in
`projekt.nachkalkulation.material` festgehalten. Vor „Abgeschlossen“ meldet die Abschlussprüfung Material, das noch
für den Auftrag im Lager liegt.

## Abgleich

Bestand und `projekt.entnahme` werden bei gleichzeitigen Buchungen als Summe beider Änderungen zusammengeführt
(`lagerMischen` in `abgleich.js`, `lager_mischen` in `mischen.py`), Lagerbuch-Einträge als Vereinigung. Ginge der
Bestand dabei unter 0: Bestand 0 und „Bestand prüfen“. „Bestand danach“ im Lagerbuch ist der Stand des buchenden Geräts.

## Lieferschein doppelt

Ohne Nummer gilt Lieferant + Datum + Positionen als Fingerabdruck (`lieferscheinAbdruck`). Ein Treffer wird nicht
automatisch gebucht (`doppeltVon`), beim Buchen von Hand kommt eine Rückfrage.

## Nicht geprüft

Kamera-Scan (BarcodeDetector) ist im Test nicht prüfbar; geprüft ist der Weg über die Eingabe.
