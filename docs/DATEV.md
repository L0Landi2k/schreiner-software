# DATEV-Export (Web-App)

Stand: 10.12.2026. Code: `app/js/datev.js` (reine Funktionen), `app/js/zipschreiben.js` (ZIP ohne Kompression),
Tests: `node --test app/tests/datev.test.mjs`. Die ältere Server-Fassung steht in `apps/belege/datev.py`
(nur Ausgangsrechnungen, gleiche Spaltenliste).

> **Wichtig – Grenzen.** Der Export ist **nicht von DATEV zertifiziert** und wir sind kein DATEV-Marktplatz-Partner.
> Er wurde nur gegen die öffentlich zugängliche Formatbeschreibung und die unten genannten Quellen geprüft, **nicht in ein
> echtes DATEV Kanzlei-Rechnungswesen oder DATEV Unternehmen online eingelesen**. Vor dem ersten echten Einsatz bitte
> mit dem Steuerberater einen Probestapel (ein Monat, wenige Belege) einlesen und prüfen lassen.

## Was exportiert wird

| Datei | Funktion | Inhalt |
|---|---|---|
| `EXTF_Buchungsstapel_Eingang_JJJJMMTT-JJJJMMTT.csv` | `buchungsstapel(db, { von, bis, art: "eingang", nach }, jetzt)` | Eingangsrechnungen aus `db.belege` (Art Rechnung, Gutschrift, Abschlags-, Schlussrechnung) |
| `EXTF_Buchungsstapel_Ausgang_….csv` | `buchungsstapel(db, { von, bis, art: "ausgang" }, jetzt)` | Ausgangsrechnungen aus `db.rechnungen` (Rechnung, Abschlags-, Schluss-, Stornorechnung) |
| `EXTF_Debitoren.csv` / `EXTF_Kreditoren.csv` | `personenkonten(db, "debitoren" \| "kreditoren", jetzt)` | Stammdaten der Personenkonten (Kategorie 16), optional |
| Belegpaket (ZIP) | `belegpaket(db, { von, bis, art }, dateien, jetzt)` + `zipSchreiben()` | Belegdateien + `document.xml` für den Belegtransfer nach DATEV Unternehmen online |

Rückgabe von `buchungsstapel`: `{ dateiname, text, bytes, zeilen, buchungen[], warnungen[], fehler[] }`.
`bytes` ist die Datei in Windows-1252 (das, was heruntergeladen wird); `text` dient der Vorschau.

**Nie stiller Verlust.** Belege, die nicht sauber buchbar sind, stehen in `fehler` mit `{ belegId, nummer, grund }` und
bekommen *keine* Zeile. Gründe: `pruefen: true` (mit den Prüfgründen), keine Belegnummer, kein/ungültiger Kreditor bzw.
Debitor, kein Aufwands-/Erlöskonto, keine Steueraufteilung, Summenfehler (Netto je Satz, USt je Satz, Netto + USt ≠
Brutto, USt passt nicht zum Satz), Automatikkonto mit anderem Steuersatz, fehlender BU-Schlüssel, Rechnungsdatum außerhalb
des Stapels. Fehler mit `belegId: null` betreffen den ganzen Stapel (Berater-/Mandantennummer fehlt, Zeitraum über das
Wirtschaftsjahr); dann ist `text` leer. Der Aufrufer entscheidet, ob er den Stapel trotz einzelner Belegfehler herunterlädt
(die fehlerhaften Belege fehlen darin dann sichtbar).

Weitere Funktionen: `datevStandard()`, `stapelZeitraeume(db, von, bis, { monatlich })`, `exportMerken(db, stapel, jetzt)`,
`belegGuid(id)`, `beleglink(id)`, `cp1252(text)`, `cp1252Lesen(bytes)`, `belegfeld(text)`, `debitorVon(db, kunde)`,
`kreditorVon(db, beleg)`, `kreditorVorschlag(db)`, `wjBeginnVon(datum, wjBeginn)`.

## Einstellungen `db.datev` (Startwerte `datevStandard()`)

Alles sind Platzhalter, in der App änderbar, **vor dem ersten Export mit dem Steuerberater abzustimmen**.
Im Rechenweg steht kein Konto fest.

| Feld | Start | Bedeutung |
|---|---|---|
| `beraternummer` | `""` | Beraternummer der Kanzlei (1001–9999999). Pflicht – falsche Nummer = Import in fremden Bestand |
| `mandantennummer` | `""` | Mandantennummer (1–99999). Pflicht |
| `kontenrahmen` | `"SKR03"` | `"SKR03"` oder `"SKR04"` (Kopffeld 27 als „03“/„04“) |
| `wjBeginn` | `"01-01"` | Beginn des Wirtschaftsjahres (MM-TT) |
| `sachkontenlaenge` | `4` | Sachkontenlänge (4–8). Personenkonten haben eine Stelle mehr (4 → Debitoren/Kreditoren 5-stellig) |
| `aufwandskonto` | `"3400"` | Standard-Aufwandskonto, wenn weder Beleg (`konto`) noch Lieferant (`aufwandskonto`) eines nennen (mit Warnung) |
| `aufwandskonten` | `{ 19: "3400", 7: "3300" }` | Standard-Aufwandskonto je Steuersatz (hat Vorrang vor `aufwandskonto`) |
| `erloeskonten` | `{ 19: "8400", 7: "8300", 0: "" }` | Erlöskonto je Steuersatz |
| `anzahlungskonten` | `{}` | Konto für Abschlagsrechnungen je Steuersatz; leer = Restbetrags-Verfahren (siehe unten) |
| `automatikkonten` | `{ 3400: 19, 3300: 7, 8400: 19, 8300: 7 }` | Konten mit Steuer-Automatik und ihrem Satz: dort **kein** BU-Schlüssel |
| `buVorsteuer` | `{ 19: "9", 7: "8" }` | BU-Schlüssel Vorsteuer für Konten **ohne** Automatik |
| `buUmsatzsteuer` | `{ 19: "3", 7: "2" }` | BU-Schlüssel Umsatzsteuer für Konten ohne Automatik |
| `debitorStart` | `10000` | Beginn Debitorenbereich. Kundennummern (App: ab 10001) werden direkt Debitor, wenn sie passen |
| `kreditorStart` | `70000` | Beginn Kreditorenbereich (Debitor < `kreditorStart` ≤ Kreditor) |
| `sammeldebitor` | leer | Debitor für Kunden ohne eigene Nummer (`kunde.debitor`) und ohne passende Kundennummer. Leer = der Export meldet die Kunden und bietet „Debitorennummern vergeben“ an (siehe `docs/ZAHLUNGEN.md`) |
| `festschreibung` | `false` | Kopffeld 21 und Feld 114 jeder Zeile (immer ausdrücklich 0/1) |
| `diktatkuerzel` | `""` | 2 Zeichen, Kopffeld 18 |
| `herkunft`, `exportiertVon` | `"SP"`, `"Schreiner-Plattform"` | Kopffelder 8 und 9 |
| `beleglink` | `true` | Feld 20 „Beleglink“ (`BEDI "<GUID>"`) schreiben |
| `leistungsdatum` | `true` | Feld 115 setzen, wenn Leistungsmonat ≠ Belegmonat |
| `faelligkeit` | `true` | Feld 117 „Fälligkeit“ aus `faelligAm` |
| `stornoGeneralumkehr` | `false` | Storno als Generalumkehr (Feld 118 = 1, gleiches S/H) statt umgekehrtem S/H |
| `periodeAusserhalb` | `"fehler"` | `nach: "periode"`: Rechnungsdatum außerhalb des Stapels → `"fehler"` oder `"periodenende"` |

Am Lieferanten: `kreditor`, `aufwandskonto`. Am Beleg (überschreibt): `kreditor`, `konto`. Am Kunden optional `debitor`
(wenn die Kundennummer nicht in den Debitorenbereich passt). Die Konten-Startwerte sind die üblichen SKR03-Konten
(Wareneingang 19 %/7 % Vorsteuer, Erlöse 19 %/7 % USt) – bei SKR04 oder anderer Kanzlei-Praxis anpassen.

## Wie gebucht wird

Konto = Personenkonto (Kreditor bzw. Debitor), Gegenkonto = Sachkonto, BU-Schlüssel gehört zum Gegenkonto.
Umsatz immer positiv; die Richtung steht im Soll/Haben-Kennzeichen, das sich auf das Feld „Konto“ bezieht.

**Eingangsrechnung** – je Beleg und Steuersatz (`steuer[]`) eine Zeile: Aufwandskonto an Kreditor, d. h. Kreditor im
**Haben**, Umsatz = Netto + USt des Satzes. Ohne `steuer[]` wird der Satz aus netto/ust bestimmt, wenn er eindeutig zu
einem hinterlegten Satz passt, sonst Fehler. Eine Rundungsdifferenz von höchstens 2 Cent zwischen Zeilensumme und Brutto
wird in der größten Zeile ausgeglichen (mit Warnung), damit der offene Posten genau dem Zahlbetrag entspricht.
**Gutschrift**: umgekehrtes Kennzeichen (Kreditor im Soll), egal ob die Beträge positiv oder negativ erfasst sind.
Abschlags- und Schlussrechnungen von Lieferanten werden wie Rechnungen mit ihren ausgewiesenen Beträgen gebucht.

**Ausgangsrechnung** – Debitor an Erlöskonto, Debitor im **Soll**, Umsatz = Brutto. So baut die App Rechnungen auf
(`app/js/erweitert.js`): ein Steuersatz je Rechnung (`mwstSatz`); bei der Schlussrechnung ist `netto` die
Gesamtleistung, `abzuege[]` sind die netto berechneten Abschläge, `restNetto = netto − Σ abzuege`, `mwst` und `brutto`
beziehen sich nur auf den Rest. Daraus folgen zwei Verfahren:

1. **Restbetrags-Verfahren** (Standard, `anzahlungskonten` leer): Abschlag = Debitor an Erlöskonto (Brutto des Abschlags),
   Schlussrechnung = Debitor an Erlöskonto über den **Restbetrag** (Brutto der Schlussrechnung). Summe Erlöse und USt =
   Gesamtauftrag; jeder Betrag entspricht genau einer Rechnung (OP-Abgleich einfach).
2. **Anzahlungs-Verfahren** (`anzahlungskonten[satz]` gesetzt, z. B. ein Konto „erhaltene, versteuerte Anzahlungen“,
   als Automatikkonto eingetragen): Abschlag = Debitor an Anzahlungskonto; Schlussrechnung = Debitor an Erlöskonto über die
   **Gesamtleistung** und je angerechnetem Abschlag eine Zeile „Verrechnung Abschlag …“ (Debitor im Haben, Gegenkonto
   Anzahlungskonto). Debitor-Saldo = Summe der Rechnungsbeträge. Das Abschlags-Brutto wird aus `abzuege[].netto` neu
   gerechnet; bei mehreren Abschlägen kann sich die USt-Aufteilung um Cent von der gedruckten Rechnung unterscheiden.

Welches Verfahren gilt, entscheidet der Steuerberater.

**Stornorechnung**: Die App legt eine Stornorechnung mit eigener Nummer und negativen Beträgen an (`stornoVon` = Nummer des
Originals). Exportiert werden die Zeilen des **Originals** mit umgekehrtem Soll/Haben (bzw. Generalumkehr, wenn
eingestellt), Belegdatum = Storno-Datum, **Belegfeld 1 = Original-Nummer** (damit der offene Posten in DATEV ausgeglichen
wird), Belegfeld 2 = Storno-Nummer (max. 12 Zeichen). Fehlt das Original, wird aus den eigenen Beträgen gebucht (Warnung).

**Leistungsdatum (Feld 115)**: nur gesetzt, wenn der Leistungsmonat vom Monat des Rechnungsdatums abweicht. Eingang:
`leistungBis`, sonst `leistungVon`, sonst Ende der `periode`; Ausgang: `leistungsdatum`.

**Weitere Felder**: Belegdatum (TTMM), Belegfeld 1 (Rechnungsnummer, auf zulässige Zeichen gekürzt – mit Warnung),
Buchungstext (≤ 60 Zeichen: Lieferant/Kunde + Nummer bzw. Projekt), Beleginfo 1 (Lieferant bzw. Projekt), Beleginfo 2
(abweichendes Rechnungsdatum), Fälligkeit (TTMMJJJJ, nur bei Rechnungen), Festschreibung (immer 0 oder 1).

### Zeitraum, Wirtschaftsjahr, „nach Periode“ oder „nach Belegdatum“

- Ein Stapel darf **nur ein Wirtschaftsjahr** enthalten. Überschreitet `von–bis` den WJ-Beginn, liefert `buchungsstapel`
  einen Stapelfehler und in `teile` die Zeiträume für getrennte Stapel (`stapelZeitraeume()`, auf Wunsch auch je Monat).
  Empfehlung: **ein Stapel je Monat und Art**.
- Kopffelder „Datum vom/bis“ = Zeitraum, „WJ-Beginn“ = Beginn des Wirtschaftsjahres von `von`.
- Das Belegdatum hat **kein Jahr** (TTMM). Das Jahr ergibt sich in DATEV aus dem Stapel. Deshalb muss jedes Belegdatum im
  Zeitraum liegen.
- `nach: "belegdatum"` (empfohlen): Auswahl nach Rechnungsdatum. Eine Sammelrechnung für November vom 2. Dezember landet im
  Dezember-Stapel mit Leistungsdatum 30.11. Das passt zum Vorsteuerabzug, der eine vorliegende Rechnung voraussetzt.
- `nach: "periode"`: Auswahl nach Ablagemonat (`beleg.periode`). Liegt das Rechnungsdatum außerhalb des Stapels, ist das
  ein **Fehler** (Standard). Mit `periodeAusserhalb: "periodenende"` wird stattdessen das Ende des Periodenmonats als
  Belegdatum gesetzt, das echte Rechnungsdatum steht in Beleginfo 2, mit Warnung. Damit fällt die Vorsteuer in DATEV in den
  Periodenmonat. **Ob das steuerlich zulässig ist, entscheidet der Steuerberater**. Ausgangsrechnungen werden immer nach
  Rechnungsdatum ausgewählt.

### Bereits exportiert

`exportMerken(db, stapel, jetzt)` hängt `{ stapel: dateiname, am }` an `datev[]` jedes Belegs und jeder Rechnung mit Zeilen
im Stapel. An Rechnungen ist das nur ein Vermerk: Inhalt und Beträge bleiben unverändert (GoBD). Ein erneuter Export
derselben Belege bringt je Beleg eine Warnung „wurde bereits exportiert“. Doppelt eingelesene Stapel lassen sich in DATEV
nur von Hand bereinigen.

## Zeichensatz

DATEV erwartet „ANSI“ (Dok. 1003221). Die Datei wird als **Windows-1252** geschrieben (mit `€`, `„“`, `–`, Š/Ž usw.).
`TextEncoder` kann nur UTF-8, deshalb kodiert `cp1252()` selbst. Nicht darstellbare Zeichen werden ersetzt (Akzent weg:
`ź → z`, `Ł → L`; sonst `?`) und einmal in `warnungen` genannt. Hinweis: Manche Beschreibungen nennen ISO-8859-1. In dem
Fall fehlen `€` und die typografischen Anführungszeichen. Ob DATEV die Bytes 0x80–0x9F als Windows-1252 liest, ist bei
uns nicht geprüft (Annahme, die üblich ist). Textfelder stehen in Anführungszeichen, `"` im Text wird verdoppelt,
Zeilenumbrüche im Text werden zu Leerzeichen, Zeilenende CRLF.

## Belege an DATEV Unternehmen online (Belegpaket)

`belegpaket()` wählt dieselben Belege wie `buchungsstapel()` (nur Belege mit Buchungszeile; fehlerhafte Belege kommen
nicht ins Paket). Jeder Beleg bekommt eine **GUID, die aus seiner id berechnet wird** (UUID Version 5, fester Namensraum in
`datev.js`): Beim nächsten Export ist sie dieselbe, und sie lässt sich ohne gespeicherte Zuordnung nachrechnen. Dieselbe
GUID steht

- im Buchungsstapel, Feld 20 „Beleglink“: `BEDI "<guid>"` (in der CSV wegen des Quotings `"BEDI ""<guid>"""`), und
- in `document.xml`: `<document guid="<guid>" type="1|2">` (1 = Rechnungseingang, 2 = Rechnungsausgang) mit
  `<extension xsi:type="File" name="<Dateiname>"/>`.

Dateinamen: `ER|AR_<Rechnungsdatum>_<Nummer nur A–Z a–z 0–9 ->_<GUID-Anfang>.<Endung>`. Sie sind eindeutig und
enthalten nur ASCII ohne Leerzeichen. `dateien` ist eine `Map belegId → Uint8Array`. Fehlt eine Datei, steht der Beleg in
`fehlend` (Eintrag ohne `bytes`) und **nicht** in `document.xml`. Der Beleglink im Stapel zeigt dann ins Leere. Der
Aufrufer sollte das melden oder für diese Belege `beleglink: false` setzen. Das ZIP baut der Aufrufer:

```js
const p = belegpaket(db, opt, dateien, jetzt);
const zip = zipSchreiben([...p.eintraege.filter((e) => e.bytes), { name: "document.xml", bytes: p.documentXml }]);
```

`zipSchreiben` legt unkomprimiert („stored“) mit CRC-32, UTF-8-Namen-Flag und DOS-Zeit ab. Der Test öffnet das ZIP mit
Pythons `zipfile` und liest `document.xml` als XML.

## Einlesen beim Steuerberater

1. **Abstimmen** (einmalig): Berater-/Mandantennummer, Kontenrahmen, Sachkontenlänge, WJ-Beginn, Debitoren-/
   Kreditorenbereich, Aufwands-/Erlöskonten, welche Konten Automatikkonten sind, BU-Schlüssel, Verfahren für
   Abschlagsrechnungen, Festschreibung (wir empfehlen `false`: der Steuerberater schreibt fest), ob Leistungsdatum und
   Beleglink gewünscht sind, ob Personenkonten-Stammdaten geliefert werden sollen, Umgang mit `nach: "periode"`.
2. **Buchungsstapel** in DATEV Kanzlei-Rechnungswesen über den ASCII-Import im DATEV-Format einlesen (Stapelverarbeitung).
   Danach prüfen und verarbeiten. Die Menüpfade heißen je nach Programmversion verschieden. Wir haben das **nicht selbst
   gesehen**, bitte die aktuelle DATEV-Hilfe des Steuerberaters nutzen.
3. **Personenkonten** (optional) vorher als Debitoren/Kreditoren-Stammdaten einlesen.
4. **Belegpaket** (ZIP mit `document.xml`) mit dem Programm **DATEV Belegtransfer** im XML-Modus nach DATEV Unternehmen
   online übertragen (laut AHA-Consulting und DATEV-Community: ZIP bleibt gepackt, Belegtransfer auf XML-Format
   umstellen). Die Reihenfolge Stapel/Belege soll laut AHA-Consulting egal sein. Über den Beleglink (gleiche GUID) hängt
   das Belegbild an der Buchung. Laut DATEV-Community meldet Belegtransfer Fehler im XML teils nicht, sondern lädt einfach
   nichts hoch. Deshalb nach dem ersten Paket in Unternehmen online nachsehen.

## Was belegt ist und was Annahme

**Belegt durch DATEV-Dokumente (Dok. 1003221, Stand 13.09.2025; Dok. 0904313):**
- ANSI-Zeichensatz, Semikolon, Textfelder in Anführungszeichen mit verdoppelten `"`, Komma als Dezimalzeichen, keine
  Tausenderpunkte.
- Umsatz immer positiv, Soll/Haben bezieht sich auf „Konto“.
- Belegdatum TTMM, das Jahr wird ignoriert.
- Belegfeld 1: max. 36 Zeichen, nur `A–Z a–z 0–9 $ & % * + - /`. Belegfeld 2: max. 12 Zeichen. Buchungstext: max. 60.
- Beleglink (Feld 20, max. 210): 4-stelliges Systemkürzel, Leerzeichen, GUID bzw. Dateiname in Anführungszeichen;
  `BEDI` = Belegverwaltung online.
- Festschreibung Feld 114 (0/1). Ist ein Satz festgeschrieben, wird der ganze Stapel festgeschrieben. Seit der
  Jahreswechselversion 2016/2017 gilt das laut Dok. 1003221 auch für ein **leeres** Feld. Deshalb schreiben wir
  immer ausdrücklich 0 oder 1.
- Leistungsdatum Feld 115 (TTMMJJJJ), Einsatz mit dem Steuerberater abzustimmen.
- Felder 1–20 der Debitoren/Kreditoren-Stammdaten.
- BU-Schlüssel 9 = Vorsteuer 19 %, 8 = Vorsteuer 7 %, 3 = USt 19 %, 2 = USt 7 % (neuere Schlüssel 401/402/101/102).
  BU-Schlüssel nur bei Konten **ohne** Automatikfunktion (Dok. 0904313, Steuerschlüssel-Tabelle 2021, archiviert).

**Aus Sekundärquellen, nicht in einem DATEV-Originaldokument eingesehen** (developer.datev.de lädt Inhalte per JavaScript
und war für die Recherche nicht lesbar):
- Kopfzeile: `"EXTF";700;21;"Buchungsstapel";13;…` mit 31 Feldern: Erzeugt am `JJJJMMTThhmmssttt`, Berater, Mandant,
  WJ-Beginn, Sachkontenlänge, Datum vom/bis, Bezeichnung ≤ 30, Diktatkürzel, Buchungstyp 1, Rechnungslegungszweck 0,
  Festschreibung, WKZ, Sachkontenrahmen. Formatversion 13 = 125 Spalten. Die Kopfzeile stimmt mit unserer älteren
  Python-Fassung und mit preKonto überein.
- Kategorie 16 „Debitoren/Kreditoren“ mit Formatversion 5.
- Wertebereiche Beraternummer 1001–9999999 und Mandantennummer 1–99999.
- „Ein Buchungsstapel darf das Wirtschaftsjahr nicht überschreiten“ (preKonto).
- `document.xml`: Namensraum `http://xml.datev.de/bedi/tps/document/v06.0`, `version="6.0"`, `<document guid type>`,
  `<extension xsi:type="File" name>`; `type` 1 = Eingang, 2 = Ausgang (DATEV-Community, AHA-Consulting, PRODAT-Wiki mit
  DATEV-Musterdaten). Ob unser `document.xml` gegen `Document_v060.xsd` gültig ist, ist **nicht geprüft**, denn das Schema
  lag uns nicht vor.
- Die GUID im Beleglink muss im GUID-Format sein. Frei gewählte Texte scheiterten laut DATEV-Community. Ob eine UUID v5
  (statt einer zufälligen v4) akzeptiert wird, ist nicht belegt. Sie hat das gleiche Format.

**Annahmen / offen:**
- Personenkonten: Die Formatversion 5 hat deutlich mehr als 20 Felder (Bank, Mahnwesen, Zahlungsbedingungen …). Wir
  schreiben nur die 20 in Dok. 1003221 belegten Felder. **Ob DATEV verkürzte Sätze im EXTF-Format annimmt, ist nicht
  belegt.** Vor Gebrauch mit einem Probestapel testen. Sonst kann der Steuerberater die Personenkonten auch von Hand
  anlegen (es sind wenige). Natürliche Personen werden naiv in Vor-/Nachname geteilt (letztes Wort = Nachname).
- Ohne DATEV-Zertifizierung/Partnerschaft: Die **Dateischnittstellen** (DATEV-Format, XML-Schnittstelle online) sind auf
  developer.datev.de frei dokumentiert, der Zugang ist „kostenfrei und ohne Anmeldung“. Belegtransfer und
  Stapelverarbeitung liegen beim Steuerberater bzw. Mandanten. Wir haben keine Aussage gefunden, dass eine Zertifizierung
  **für den Dateiimport** nötig ist. Für die **Online-APIs** (z. B. Buchungsdatenservice, Rechnungsdatenservice) sind
  Registrierung als DATEV-Developer und ein Onboarding/Prüfprozess nötig. Die bauen wir hier bewusst nicht.
- Verfahren für Abschlags-/Schlussrechnungen und für Belege mit Rechnungsdatum nach dem Leistungsmonat: fachliche
  Entscheidung des Steuerberaters. Wir bieten die Varianten an, Standard ist die vorsichtigere.
- Steuersatz-Feld 119, KOST1/KOST2, EU-/Reverse-Charge-Fälle (§ 13b), Fremdwährung, Skonto und Kasse werden nicht
  exportiert. Solche Belege brauchen heute einen eigenen BU-Schlüssel und sollten über `pruefen` laufen.

## Quellen

- DATEV, Dok.-Nr. 1003221 „ASCII-Import: Feldbeschreibungen für Standardformate“ (Stand 13.09.2025):
  https://www.datev.de/dnlexom/v2/content/documents/1003221/pdf
- DATEV, Dok.-Nr. 0904313 „Steuerschlüssel-Tabelle 2021 – SKR03/SKR04“ (archiviert, Stand 10.01.2023):
  https://www.datev.de/dnlexom/v2/content/documents/0904313/pdf
- DATEV Developer Portal, DATEV-Format Header (per JavaScript, für uns nicht lesbar):
  https://developer.datev.de/datev/platform/en/dtvf/formate/header
- DATEV Developer Portal, Schnittstellenvorgaben XML-Schnittstelle online (ebenso):
  https://developer.datev.de/datev/platform/en/schnittstellenvorgaben/dxso
- DATEV, „Eigene Schnittstelle entwickeln“ (Developer Portal kostenfrei, ohne Anmeldung):
  https://www.datev.de/web/de/steuerberatung/wissen-weiterbildung/themen-im-fokus/schnittstellen/eigene-schnittstelle-entwickeln
- DATEV-Community, „Ausgangsrechnungen import in Datev / Beleglink erzeugen“ (Beleglink-Aufbau, GUID frei, aber im
  GUID-Format): https://www.datev-community.de/t5/Betriebliches-Rechnungswesen/Ausgangsrechnen-import-in-Datev-Beleglink-erzeugen/td-p/200357
- DATEV-Community, „Belegtransfer Document.xml und EXTF-Datei“ (Beispiel `document.xml` v06.0, Beleglink mit GUID):
  https://www.datev-community.de/t5/Unternehmen-online/Belegtransfer-Document-xml-und-EXTF-Datei/td-p/451502
- DATEV-Community, „Belegtransfer Document.xml selber erstellen“ (Import scheitert bei Abweichungen ohne Meldung):
  https://www.datev-community.de/t5/Technisches-zu-Software/Belegtransfer-Document-xml-selber-erstellen-von-MS-Access-oder/td-p/476072
- AHA Consulting, „Keine Buchung ohne Beleg – die DATEV XML-Schnittstelle“ (Varianten, ZIP über Belegtransfer im
  XML-Modus, `type` 1/2): https://ah.consulting/post/keine-buchung-ohne-beleg-die-datev-xml-schnittstelle
- PRODAT-Wiki, Beispiel `document.xml` aus DATEV-Musterdaten:
  https://redmine.prodat-sql.de/projects/prodat-v12-public/wiki/Buchhaltung_DATEV_2023_XML/6/diff
- preKonto, „DATEV-Buchungsstapel Format (EXTF): Felder und Fallstricke“ (Sekundärquelle für Kopfzeile, Formatversion 13,
  ein Wirtschaftsjahr je Stapel): https://prekonto.de/blog/datev-buchungsstapel-extf-erzeugen
