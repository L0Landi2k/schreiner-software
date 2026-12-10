# Preisdaten der Lieferanten

Wie Einkaufspreise der Lieferanten in die Plattform kommen. Für Betriebe (Einrichtung) und für die
IT von Lieferanten (welche Daten, welche Wege). Gleiche Regeln im Browser (`app/js/preise.js`) und
auf dem Server (`apps/preisimport/lesen.py`), gleiche Testdateien und gemeinsame Fälle (`app/tests/daten/`, `faelle.json`).

## Was gebraucht wird

Je Artikel mindestens **Artikelnummer** und **Preis**. Hilfreich: Bezeichnung, Mengeneinheit,
Preiseinheit (Preis je 1/10/100 …), EAN, Hersteller und Herstellernummer.
Am besten die **kundenindividuellen Nettopreise** des Betriebs. Listenpreise gehen auch; dann trägt
der Betrieb seinen Rabatt (allgemein oder je Rabattgruppe) in der Plattform ein. Ohne hinterlegten
Rabatt wird ein Listenpreis nie übernommen.

Erwartet wird: **eine Zeile je Artikel** (keine Staffelpreise; Staffeln werden nur zur Prüfung
gezeigt), Preise in **EUR** netto, Dezimaltrenner je Format (CSV/Excel deutsch mit Komma, DATANORM 4
in Cent, DATANORM 5/BMEcat/JSON mit Punkt). Tabulator wird in CSV nicht als Trenner gelesen.

## Akzeptierte Wege, vom einfachsten an

| Stufe | Weg | Aufwand beim Lieferanten | Automatisch? |
|---|---|---|---|
| 1 | CSV- oder Excel-Datei per Mail oder Download im Kundenkonto | keiner, wenn der Shop das schon kann | Betrieb liest die Datei ein |
| 2 | DATANORM 4/5 oder BMEcat (1.2/2005) als Download | Standardexport der Warenwirtschaft | Betrieb liest die Datei ein |
| 3 | Fester Download-Link je Kunde (HTTPS, Basic-Auth oder Token) | einmal einrichten | Server holt nach Zeitplan (in Vorbereitung, kommt mit der Server-Version) |
| 4 | Lieferant schickt Preise selbst an die Plattform (HTTPS-POST mit Schlüssel) | kleines Skript oder Export-Job | sofort (in Vorbereitung, kommt mit der Server-Version) |

Formate werden am Inhalt erkannt. CSV: Trennzeichen `;` oder `,`, Überschriften wie
„Artikelnummer“, „Bezeichnung“, „Einheit“, „Preis je“, „Ihr Preis“; die Spaltenzuordnung wird beim
ersten Import einmal geprüft und gemerkt.

## Regeln beim Übernehmen

- Zuordnung **nur über Artikelnummer (oder EAN)** beim Material, nie über den Namen.
- Umrechnung auf die Einheit des Materials: Platte/Stück → m² über das Plattenformat, Rolle/Paket über „Umrechnung“ am Material.
- **Erste Datei je Quelle bestätigt ein Mensch.** Ändern sich Format, DATANORM-Version oder die
  CSV-Spalten (`quelleSignatur` / `quelle_signatur`), muss wieder ein Mensch bestätigen
  (`preisquelle.geprueft`). Erst danach darf der Server unauffällige Änderungen selbst übernehmen.
- Automatisch übernommen wird nur Status „geändert“. Immer zur Prüfung statt automatisch: Preissprünge
  über `werte.preisPruefenAb` (Start 15 %), Erstpreise (bisher 0), Preis 0, fehlende oder unklare
  Einheit/Preiseinheit, mehrdeutige Zahlen wie „2.450“, Listenpreis ohne Rabatt, BMEcat-Brutto- oder
  Richtpreise, andere Währung, Staffelpreise, doppelte Artikelnummern mit verschiedenen Preisen,
  DATANORM-Preisänderungen ohne Artikelsatz und Rabattkennzeichen ungleich Prozent.
- Für Rollen- und Paketware braucht das Material eine **Liefereinheit** (z. B. Pak) und die Umrechnung;
  passt die Einheit der Datei nicht dazu, wird nichts übernommen.
- Jeder Import landet im Protokoll (`db.preisabrufe`), der alte Preis im Verlauf am Material (`preisVerlauf`).
- Ausgelistete Artikel (DATANORM Löschsatz) werden angezeigt, nicht gelöscht.

## Daten in der Web-App

- `db.preisquellen`: je Lieferant `lieferantId`, `format`, `url` (ohne Passwort), `rhythmusTage` (0 = nur von Hand), `preisart` (`netto`/`liste`), `rabatt`, `rabattgruppen`, `zuordnung` (CSV-Spalten), `datanormVersion`, `geprueft` (bestätigte Datei-Art), `letzterAbruf`, `hinweis`.
- `db.preisabrufe`: Protokoll (gekürzt auf `werte.preisProtokollAnzahl`).
- Material: `artnr`, `ean`, `liefereinheit`, `umrechnung`, `preis`, `preisStand`, `preisQuelle`, `preisVerlauf`.
- **Keine Zugangsdaten in `db`** (Teamdatei). Zugangsdaten für Abruf-Links liegen nur auf dem Server.

## Grenzen der Browser-Version

Im Browser holt die Plattform Preise nur, solange sie geöffnet ist, und Abruf-Links scheitern meist an
der Browser-Sperre fremder Seiten (CORS) oder an der Anmeldung. Fällige Lieferanten erscheinen unter
„Heute“; die Datei wird dann von Hand eingelesen. Abruf nach Zeitplan (Stufe 3) und Eingang mit
Schlüssel (Stufe 4) laufen in der Server-Version: dort ruft der Server `preisliste_lesen` und
`automatisch_anwenden` aus `apps/preisimport/lesen.py` auf.

## JSON für Stufe 4

```json
{
  "lieferant": "Musterholz GmbH",
  "version": "2026-12-10",
  "artikel": [
    { "artnr": "100200", "name": "Spanplatte W1000 ST9 19 mm", "einheit": "m2", "preis": 9.90, "preiseinheit": 1, "ean": "4007654321098", "preisart": "netto" }
  ],
  "geloescht": ["100900"]
}
```

Statt JSON darf der Inhalt auch direkt eine CSV-, DATANORM- oder BMEcat-Datei sein.
