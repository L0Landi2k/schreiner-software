# Preisdaten der Lieferanten

Wie Einkaufspreise der Lieferanten in die Plattform kommen. Für Betriebe (Einrichtung) und für die
IT von Lieferanten (welche Daten, welche Wege). Gleiche Regeln im Browser (`app/js/preise.js`) und
auf dem Server (`apps/preisimport/lesen.py`), gleiche Testdateien (`app/tests/daten/`).

## Was gebraucht wird

Je Artikel mindestens **Artikelnummer** und **Preis**. Hilfreich: Bezeichnung, Mengeneinheit,
Preiseinheit (Preis je 1/10/100 …), EAN, Hersteller und Herstellernummer.
Am besten die **kundenindividuellen Nettopreise** des Betriebs. Listenpreise gehen auch; dann trägt
der Betrieb seinen Rabatt (allgemein oder je Rabattgruppe) in der Plattform ein.

## Akzeptierte Wege, vom einfachsten an

| Stufe | Weg | Aufwand beim Lieferanten | Automatisch? |
|---|---|---|---|
| 1 | CSV- oder Excel-Datei per Mail oder Download im Kundenkonto | keiner, wenn der Shop das schon kann | Betrieb liest die Datei ein |
| 2 | DATANORM 4/5 oder BMEcat (1.2/2005) als Download | Standardexport der Warenwirtschaft | Betrieb liest die Datei ein |
| 3 | Fester Download-Link je Kunde (HTTPS, Basic-Auth oder Token) | einmal einrichten | Server holt nach Zeitplan |
| 4 | Lieferant schickt Preise selbst an die Plattform (HTTPS-POST mit Schlüssel) | kleines Skript oder Export-Job | sofort |

Formate werden am Inhalt erkannt. CSV: Trennzeichen `;` oder `,`, Überschriften wie
„Artikelnummer“, „Bezeichnung“, „Einheit“, „Preis je“, „Ihr Preis“; die Spaltenzuordnung wird beim
ersten Import einmal geprüft und gemerkt.

## Regeln beim Übernehmen

- Zuordnung **nur über Artikelnummer (oder EAN)** beim Material, nie über den Namen.
- Umrechnung auf die Einheit des Materials: Platte/Stück → m² über das Plattenformat, Rolle/Paket über „Umrechnung“ am Material.
- Preissprünge über `werte.preisPruefenAb` (Start 15 %) und unklare Einheiten werden nie automatisch übernommen, sondern zur Prüfung gezeigt.
- Jeder Import landet im Protokoll (`db.preisabrufe`), der alte Preis im Verlauf am Material (`preisVerlauf`).
- Ausgelistete Artikel (DATANORM Löschsatz) werden angezeigt, nicht gelöscht.

## Daten in der Web-App

- `db.preisquellen`: je Lieferant `lieferantId`, `format`, `url` (ohne Passwort), `rhythmusTage` (0 = nur von Hand), `preisart` (`netto`/`liste`), `rabatt`, `rabattgruppen`, `zuordnung` (CSV-Spalten), `datanormVersion`, `letzterAbruf`, `hinweis`.
- `db.preisabrufe`: Protokoll (gekürzt auf `werte.preisProtokollAnzahl`).
- Material: `artnr`, `ean`, `umrechnung`, `preis`, `preisStand`, `preisQuelle`, `preisVerlauf`.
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

## Stand bei den Lieferanten des Pilotbetriebs (recherchiert 12/2026)

- **Seefelder**: Kundenkonto im Webshop, eigene Einkaufspreise als CSV, DATANORM 4 und DATANORM 5. ComNorm nur für bestimmte Branchenprogramme (Triviso, Borm, Kuhnle).
- **Roggemann**: RogShop › Mein Konto › Download Artikeldaten (Freischaltung binnen eines Werktags), CSV je Produktbereich; DATANORM auf Anfrage.
- **Würth**: DATANORM, BMEcat, CSV/Excel über Verkäufer oder Formular „Schnittstelle anfragen“; dazu OCI/IDS für Branchensoftware-Partner.
- **Klöpfer Holz**: keine öffentlich beschriebene Schnittstelle gefunden; Kundenpreisliste beim Außendienst anfragen.
