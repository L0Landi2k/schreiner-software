# Automatisierter Posteingang: Fachkonzept und Datenvertrag

Stand: 10.12.2026. Gilt für Web-App (`app/`) und Server (`apps/plattform`) gleichermaßen. Die Mail bleibt beim
Anbieter (Outlook/Microsoft 365, Gmail, GMX, Zoho ...). Die Plattform ist die Arbeitsebene darüber: erfassen, lesen,
einordnen, ablegen, nachweisen.

## Zusage („darauf kann man sich verlassen“)

1. **Keine Mail geht verloren.** Abruf mit Fortsetzungsmarke und Überlappung, alle Seiten, alle Ordner außer
   Gesendet/Entwürfe/Gelöscht. Eine Mail, die sich nicht lesen lässt, wird trotzdem als Datensatz mit Stand `pruefen`
   angelegt. Nie überspringen, nie still verwerfen.
2. **Kein Anhang wird vergessen.** Jeder Anhang steht mit Name, Typ, Größe und Lesestand am Mail-Datensatz. Was nicht
   gelesen werden kann (Scan ohne KI, verschlüsseltes ZIP, zu groß, unbekanntes Format), führt zu `pruefen` mit Grund.
3. **Jede Mail hat genau einen Stand**: `neu` → `erkannt` | `pruefen` → `geprueft` → `abgelegt`. Jeder Wechsel steht im
   `nachweis` (Zeit, wer, was). `neu` ist nur ein Durchgangszustand.
4. **Lieber prüfen als falsch ablegen.** Automatisch abgelegt wird nur, was Regeln eindeutig oder die KI mit hoher
   Sicherheit erkennen und was alle Plausibilitätsprüfungen besteht. Alles andere steht in der Prüfliste.
5. **Rechnungen**: Jede erkannte Eingangsrechnung wird ein Beleg in `db.belege` und steht unter „Noch zu bezahlen“, bis
   sie als bezahlt markiert ist. Dubletten (gleiche Nummer + Lieferant oder gleicher Datei-Hash) werden verknüpft, nicht
   doppelt angelegt.
6. **Kontrolle**: `kontrolle(db, heute)` liefert jederzeit die Liste aller Verstöße (Mail in `neu` hängengeblieben,
   Anhang ohne Lesestand, Rechnungs-Mail ohne Beleg, Beleg ohne Zeitraum, Zählung Anbieter ≠ Plattform, offene
   Rechnung ohne Fälligkeit und ohne Prüf-Kennzeichen, USt-IdNr./IBAN in ungültigem Format, Mail der Klasse
   `lieferant`/`sonstiges`/`werbung` abgelegt mit einem Dokument-Anhang ohne Beleg, Lieferschein oder Belegart).
7. **Was automatisch abgelegt wird, muss stimmen.** Maßstab ist nicht die Automatik-Quote. Die Sicherheitsnetze
   (unten) greifen nach Prinzip, auch bei unbekannten Formulierungen und Layouts: fehlt ein positiver Beleg, geht die
   Mail mit klarem Grund in die Prüfliste (bzw. an die KI-Stufe).

## Bedienung (Web-App, Seite „Posteingang“)

- **Kopf**: *Abrufen* holt neue Mails (geschieht auch beim Öffnen und alle paar Minuten von selbst), *Datei*
  nimmt PDF, Bild, XML, ZIP oder gespeicherte Mails an (auch per Ziehen auf die Seite), *Scannen* fotografiert
  Papierbelege. Darunter: Stand des Postfachs, „Alles erfasst: X von Y seit …“ (Zählprobe), offene Punkte der
  Kontrolle (klicken öffnet die Liste) und der KI-Stand.
- **Links** (am Handy: Auswahlfeld über der Liste): *Zu erledigen*, *Noch zu bezahlen* (mit Summen, Skonto,
  „wird abgebucht“), *Unbeantwortet*, *Alle Mails*, darunter die Ordner (Prüfliste, Klassen,
  Eingangsrechnungen/Jahr/Monat …) und eigene Ordner (*Neuer Ordner*).
- **Mitte**: Liste mit Suche und *Filter* (Art, Stand, offen, Zeitraum), Sortierung, Mehrfachauswahl mit
  Sammelaktionen (verschieben, geprüft, bezahlt, Spam). Einträge lassen sich auf einen Ordner ziehen. Tastatur:
  ↑/↓ wählen, Enter öffnet, Leertaste markiert.
- **Rechts** (am Handy als Blatt von unten): was erkannt wurde und warum, Anhänge mit Lesestand (öffnen,
  herunterladen), Rechnungsfelder zum Korrigieren (Ablagemonat änderbar → Monatsordner), Verknüpfungen
  (Kunde/Projekt/Lieferant anlegen), Einordnung ändern (*Künftig immer so* merkt den Absender), *Als bezahlt
  markieren*, *Beantwortet*, Nachweis. **Stimmt so** bestätigt die Erkennung und springt zum nächsten Eintrag.
- **Projekt zuordnen** (unter „Verknüpft“): jede Mail von Hand einem Projekt geben, ändern oder die Zuordnung
  aufheben (`zuordnungHand`: erneutes Einlesen überschreibt sie nicht). Zugeordnete Mails stehen in der Akte des
  Projekts (Karte „Mails“). Am Anhang legt das Ordner-Symbol *Zum Projekt ablegen* die Datei als Dokument in die
  Projektmappe (`docs/PROJEKTMAPPE.md`).
- **DATEV** (Knopf über der Liste bei Rechnungsordnern): Zeitraum und Zuordnung wählen, Vorschau mit Fehlern und
  Hinweisen (anklicken springt zum Beleg), dann Buchungsstapel, Kreditoren/Debitoren und Belegpaket laden.
- **Werkstatt-Ansicht**: nur Scannen; der Beleg geht ans Büro, Mails und Beträge sind nicht sichtbar.
- **Einstellungen → Posteingang**: Schwellen, Schlagworte je Klasse, gelernte Absender und der **Testlauf mit
  Beispielmails** (liest `app/tests/daten/post/` auf dem gleichen Weg wie echte Mails; im echten Profil nur auf
  einer Kopie, es wird nichts gespeichert).

## Klassen (`mail.klasse`)

| id | Bedeutung | Standard-Priorität |
|---|---|---|
| `kundenanfrage` | Neue Anfrage eines (möglichen) Kunden | 1 |
| `reklamation` | Mangel, Beschwerde, Reklamation eines Kunden | 1 |
| `mahnung` | Mahnung/Zahlungserinnerung an uns | 1 |
| `kunde` | Mail eines Kunden zu laufendem Vorgang (Rückfrage, Termin, Freigabe) | 2 |
| `eingangsrechnung` | Rechnung/Gutschrift/Abschlagsrechnung eines Lieferanten oder Dienstleisters an uns | 2 |
| `zahlung` | Zahlungsavis, Abschlags-/Zahlungseingang, Bankmitteilung zu einer Zahlung | 2 |
| `lieferschein` | Lieferschein, Lieferavis, Versandanzeige | 3 |
| `auftragsbestaetigung` | Auftrags-/Bestellbestätigung eines Lieferanten | 3 |
| `lieferantenangebot` | Angebot/Preisauskunft eines Lieferanten | 3 |
| `lieferant` | Sonstige Mail eines Lieferanten | 3 |
| `sonstiges` | Behörde, Bank, Versicherung, Bewerbung, intern, automatisch (Abwesenheit, Unzustellbar) | 3 |
| `werbung` | Newsletter, Werbung seriöser Absender | 4 |
| `spam` | Unerwünscht, Betrugsversuch, Phishing | 4 |

Die Klassenliste, Schlagworte je Klasse, Prioritäten, Schwellen und gelernte Absenderregeln liegen in
`db.postRegeln` (Startwerte in `standard.js`, in der App änderbar). Keine Schlagworte im Programmcode.

Schutzregeln (immer, auch gegen die KI):
- Bekannter Kunde oder Lieferant wird nie `spam`/`werbung` ohne Prüfung. Ausnahme: gelernte Absenderregel.
- „Rechnung“ von unbekanntem Absender wird nie automatisch abgelegt (Stand `pruefen`, Grund „Absender unbekannt“).
  Mit ausführbarem/HTML/verschlüsseltem Anhang: Vorschlag `spam`, Warnung „möglicher Betrugsversuch“.
- Abweichende IBAN gegenüber der beim Lieferanten hinterlegten/zuletzt verwendeten: `pruefen`, Warnung.
- Mail im Junk-Ordner des Anbieters: Vorschlag `spam`, aber mit Anhang-Prüfung; erkannte Rechnung eines bekannten
  Lieferanten im Junk wird als `eingangsrechnung` mit Stand `pruefen` gerettet.

## Stufen der Erkennung

1. **Regeln** (`stufe: "regel"`): gelernte Absenderregel → Lieferanten-/Kundenabgleich (Adresse, Domain) → strukturierte
   Anhänge (E-Rechnung XML/ZUGFeRD ist immer eindeutig) → Schlagworte in Betreff/Text/Anhangtext/Dateiname → Kopfzeilen
   (List-Unsubscribe, Auto-Submitted, Precedence).
2. **KI** (`stufe: "ki"`): nur wenn Regeln unter der Schwelle `postRegeln.schwelleAuto` bleiben, ein Schlüssel/Server-KI
   vorhanden ist und das Monatsbudget (`db.ki.budgetMonat`, Verbrauch in `db.kiVerbrauch`) reicht. Antwort als JSON mit
   `klasse`, `sicherheit`, `grund` und bei Belegen den Rechnungsfeldern.
3. **KI-Gegenlesen** (`postRegeln.kiGegenlesen`, Standard an): siehe unten. Bestätigt oder widerspricht der
   Regel-Lesung eines Belegs; schlägt für Dokumente ohne Belegart Klasse und Felder vor.
4. **Mensch** (`stufe: "hand"`): Prüfliste. Korrektur kann als Absenderregel gemerkt werden.

Ergebnis je Mail: `klasse`, `sicherheit` (0..1), `stufe`, `grund` (ein Satz, deutsch), `pruefGruende[]`.

## Sicherheitsnetze

Jedes Netz ist eine Regel nach Prinzip (Schlagworte in `db.postRegeln`), kein Nachziehen einzelner Beispielmails.
Greift ein Netz, steht ein Prüfgrund an der Mail bzw. am Beleg; nichts wird still umsortiert.

| Netz | Regel | Prüfgrund (Beispiel) |
|---|---|---|
| **Intern nur mit Beleg** | „Interne Mail“ (eigene Domain) nur, wenn der Absender kein System-/Formularabsender ist (`systemAbsender`: noreply, formular, website, kontakt, wordpress, scanner, info …), nicht das Postfach selbst schreibt und kein Formularfeld eine fremde Mailadresse/Telefonnummer trägt. Ein Web-Formular als Feldliste (`formularFelder` + ein `formularNachrichtFelder`) von der eigenen Domain oder einem fremden System-Absender wird `kundenanfrage`, Kunde aus dem Text. | „Absender scanner@… ist ein System-/Formularabsender – nicht als interne Mail ablegen“ |
| **Werbung nur mit Werbe-Merkmal** | Massenversand-Kopfzeilen (List-Unsubscribe/Precedence) allein reichen nicht: automatisch `werbung` nur mit Werbe-Merkmal in Betreff/Text UND ohne Merkmal eines Geschäftsvorfalls (`vorfallBetragWorte` + Betrag mit Währung, `vorfallKontoWorte`/IBAN, `vorfallNummerWorte` + Nummer, `vorfallDatumWorte` + Datum). Gilt auch für Werbung ohne Massenversand. | „Massenversand, aber Merkmale eines Geschäftsvorfalls (Betrag („summe“), Ausführungs-/Lieferdatum)“ |
| **Dokument ohne Belegart** | Ein lesbares PDF/XML/Bild (auch aus ZIP), dessen Belegart nicht bestimmt wurde (oder eine Rechnung, die nicht gelesen werden konnte), verschwindet nie in `lieferant`, `sonstiges`, `werbung`, `spam`, `zahlung`, `lieferschein`, `auftragsbestaetigung`, `lieferantenangebot`. Ausnahme: ein anderes Dokument der Mail ist sicher als Beleg erkannt (dann `anhaenge[].dokArt = "anlage"`). Kundenklassen bleiben ohnehin sichtbar (`erkannt`). Eine erkannte Rechnung in einer dieser Klassen (z. B. über eine Absenderregel) wird ebenfalls nie still abgelegt. | „Anhang „x.pdf“ konnte keiner Belegart zugeordnet werden“ |
| **Zahlung verstanden** | Eine offene Rechnung wird nur automatisch abgelegt, wenn die Fälligkeit (Datum oder Frist) bestimmt ist oder ausdrücklich Lastschrift/bereits bezahlt erkannt wurde (`zahlung: "keine"`). Steht im Beleg ein Zahlungs-Stichwort (`zahlungHinweisWorte`, Lastschrift-/Bezahlt-Wendungen), das nicht sicher gelesen wurde – auch als Möglichkeit („Bei Zahlung per Lastschrift …“) – oder im Mailtext „wird abgebucht/bereits beglichen“ bei offenem Beleg: prüfen. Mehrere verschiedene Fälligkeiten: prüfen statt raten. Proforma/Vorkasse-Aufforderung (`proformaWorte`) und § 13b (`reverseChargeWorte`): immer prüfen. | „Fälligkeit/Zahlungsart nicht erkannt“, „Zahlungshinweis „kreditkarte“ im Beleg nicht sicher gelesen“ |
| **Felder leer statt Müll** | USt-IdNr. nur in gültigem Muster (DE + 9 Ziffern, ATU + 8, CHE, NL…B.., BE, FR, IT, LU, PL, CZ, DK, ES – `ustIdGueltig`); Skonto-Frist nur aus dem Skonto-Satz selbst (Sätze werden getrennt); Jahreszahl ist keine Rechnungsnummer; Lieferdatum ist kein Rechnungsdatum; „Ihre Bestellung vom …“ ist keine Bestellnummer; bedingte Sätze („falls bereits bezahlt“) setzen keine Zahlung. | – (Feld bleibt leer; ggf. greift ein anderes Netz) |
| **Reklamation aus dem Anhang** | Kundenmail: Reklamations-Schlagworte gelten auch für Dateinamen der Anhänge und den Kopf (erste 10 Zeilen) gelesener Dokumente („Mängelliste_Begehung.pdf“). | – (Klasse `reklamation`, bleibt sichtbar) |

Das Lesen deckt übliche Geschäftssprache ab (Schlagworte in `postRegeln`): Fälligkeit („fällig am“, „zahlbar bis“,
„innerhalb von/binnen N Tagen“ nur mit Zahlungsbezug, „rein netto binnen“, „sofort fällig“, „ohne Abzug bis“),
Zahlungsart (Lastschrift/SEPA-Einzug/Bankeinzug/„wird abgebucht“, „Zahlung erfolgte per …“, „bereits … beglichen“,
„paid by“), Bezeichnungen („Beleg-Nr.“, „Rg.-Nr.“, „Teilrechnung Nr.“, „Invoice No.“, „Rg.-Datum“, Briefdatum
„Haar, den 05.12.2026“, Kopfspalte mit Wert zwei Zeilen tiefer), gesperrte Schrift („R E C H N U N G“), Summenblock
(„Zwischensumme / Umsatzsteuer 19,00 % / Endbetrag“, „Gesamt EUR“, Netto je Steuersatz), Zeitraum („Leistungen im
November 2026“, „für den Monat 11/2026“, jedes Wort auf „…zeitraum“, Jahr nur am zweiten Datum), Auftragsbestätigung
(„Bestätigung Ihrer Bestellung“, „AB 2612-3301“ in Betreff/Dateiname).

## KI-Gegenlesen

Zweite, unabhängige Lesung jedes Belegs, den die Regeln gelesen haben (automatisch oder zur Prüfung; nicht
E-Rechnungen, nicht Mahnungen, nicht schon von der KI angelegte Belege). Reine Funktionen in `eingang.js`:

- `gegenlesenListe(db, mail, gelesen)` → `[{ beleg, text, anhang }]`: Belege der Mail ohne `gegenlesen` und – nur bei
  Mails in der Prüfliste – Dokument-Anhänge ohne Belegart (Netz „Dokument ohne Belegart“, `beleg.unbekannt`).
- `kiGegenlesenAuftrag(db, beleg, dokText)` → `{ modell, system, nutzer, schema, maxTokens }`. Die KI bekommt nur den
  Dokumenttext (bei Scans zusätzlich die Datei), nicht die Werte der Regeln. Felder: belegart, sicherheit, aussteller,
  nummer, datum, brutto, netto, ust, ablagemonat, leistungVon/-Bis, faelligAm, zahlung (offen/bezahlt/lastschrift/unklar),
  iban.
- `kiGegenlesenUebernehmen(db, beleg, antwort, opt)` vergleicht Feld für Feld (Beträge ± `betragToleranz`, Nummern ohne
  Trennzeichen, Datum/Monat exakt, Aussteller über ein gemeinsames Namenswort, Zahlung „unklar“ vergleicht nicht):
  - alles gleich → Nachweis „KI-Gegenlesen: bestätigt“, `gegengelesen: true`;
  - Abweichung → Beleg `pruefen` mit Grund je Feld („KI liest Fälligkeit 22.12.2026, Regel 15.12.2026“), Mail über
    `standSetzen` zurück auf `pruefen` (Nachweis);
  - Regel-Feld leer, KI liefert es → nur `vorschlag{}` am Beleg (nie als Wert), Prüfgrund „KI ergänzt …“ (IBAN nur
    Vorschlag ohne Prüfgrund);
  - ungültige/abgeschnittene Antwort → nur Nachweis, Regel-Lesung bleibt.
  - Dokument ohne Belegart: KI-Klasse und Felder als `mail.vorschlag` + Prüfgrund. Automatisch ein Beleg nur, wenn
    KI-Sicherheit ≥ `schwelleAuto`, `rechnungPruefen` ohne Grund (inkl. Fälligkeit) und der Absender ein bekannter
    Lieferant ist; „kein Beleg“ wird nur übernommen, wenn die KI sicher ist UND im Dokument kein Betrag/keine IBAN steht
    (`anhaenge[].dokArt = "kein-beleg"`).
- `gegenlesenAnwenden(db, ergebnis)` schreibt Beleg/Mail zurück.

Eingebunden in `postfach.js` (`postEinlesen` → `postKiGegenlesen`, nach der KI-Stufe) mit Budgetprüfung,
Verbrauchsbuchung und Server-Weg über `kiFrage` wie die KI-Stufe. Abschaltbar über `postRegeln.kiGegenlesen`.

## Vier-Augen-Regel für Rechnungen

Regeln lesen Rechnungen in bekannten Layouts sehr gut, in unbekannten aber nicht fehlerfrei (siehe „Tests“). Deshalb
gilt eine Rechnung erst als abgelegt, wenn ein zweiter, unabhängiger Leser sie bestätigt hat:

1. die E-Rechnung selbst (XRechnung/ZUGFeRD: strukturierte Daten, kein Lesen nötig), oder
2. das KI-Gegenlesen (liest dieselben Kernfelder unabhängig; jede Abweichung führt in die Prüfliste), oder
3. ein Mensch mit „Stimmt so“ (ein Klick, Felder stehen neben dem Dokument).

Bis dahin liegt die Rechnung bereits im richtigen Monatsordner und steht unter „Noch zu bezahlen“ (nichts geht
verloren), hat aber den Stand `pruefen` mit Grund „Noch nicht gegengelesen“. Umsetzung: `gegenlesenSichern(db, mailId,
zeit)` am Ende der Strecke `postEinlesen`; greift auch, wenn die KI aus ist, das Budget erschöpft ist oder der Aufruf
scheitert. Abschaltbar über `postRegeln.rechnungOhneGegenlesen = "ablegen"` (nicht empfohlen).

Wortlisten in `postRegeln` werden mit den Startwerten vereinigt (`regeln(db)`), damit verbesserte Startlisten auch
bestehende Betriebe erreichen; unerwünschte Worte stehen in `postRegeln.ohne`.

## Datensätze

### `db.post[]` (Mail)
```
id            stabil: Outlook ImmutableId bzw. "imap-<sha1(Message-ID)>" bzw. "datei-<sha>"
quelle        "Outlook" | "IMAP" | "Datei"
postfach      Name des Postfachs
mid           Internet-Message-ID (Dublettenschutz über Quellen hinweg)
konversation  conversationId bzw. erste References-ID
von, vonName, an[], betreff, datum (ISO, UTC), vorschau (≤180), link
junk          true, wenn im Junk-Ordner des Anbieters
kopf          { liste: bool (List-Unsubscribe), auto: bool (Auto-Submitted/Precedence bulk) }
anhangZahl    Zahl laut Anbieter (ohne eingebettete Bilder)
anhaenge[]    { id, name, typ, groesse, sha, inline, dateiId?, stand, grund, art, belegId, lieferscheinId }
              stand: "offen" | "gelesen" | "ki" | "nicht-lesbar" | "zu-gross" | "ohne-inhalt" | "ignoriert"
              dokArt: bestimmte Belegart des Dokuments ("rechnung", "lieferschein" …), "anlage" (neben einem erkannten
              Beleg), "eigene" (eigene Ausgangsrechnung), "kein-beleg" (KI-Gegenlesen); leer = Art nicht bestimmt
              ("ignoriert" für inline-Bilder/Signaturen, immer mit grund; der Server setzt
              "ignoriert" außerdem für Anhänge, die er bewusst nicht übernimmt – gefährliche oder unbekannte
              Dateitypen wie .exe/.js –, ebenfalls mit grund. Sie stehen weiter am Datensatz.)
klasse, sicherheit, stufe, grund, pruefGruende[]
stand         "neu" | "erkannt" | "pruefen" | "geprueft" | "abgelegt"
prio          1..4
ordnerId      nur wenn von Hand in einen eigenen Ordner gelegt; sonst ergibt sich der Ort aus Klasse/Zeitraum
lieferantId, kundeId, projektId, belegIds[], lieferscheinId
antwort       { noetig: bool, am: ISO|"" , wie: "mail"|"hand"|"" }   (für kundenanfrage, reklamation, kunde; "mail" auch nach
              „Antworten“ mit Textbaustein über Outlook oder Server-Postfach, siehe docs/TEXTBAUSTEINE.md)
erledigt      bool
nachweis[]    { zeit, wer, was }   nur anhängen
stub          true = verdichtet (nur noch id, mid, datum, von, betreff, klasse, stand, ordnerId)
vorschlag     { klasse, sicherheit, felder, quelle: "ki-gegenlesen", anhangId }  KI-Vorschlag für ein Dokument ohne Belegart
gegenlesen    [anhangId]  schon gegengelesene Dokumente ohne Belegart
```
Server-IMAP liefert zusätzlich `text` (≤20.000 Zeichen) und `neu: true`; die Web-App entfernt beides nach dem Lesen.

### `db.belege[]` (Beleg; Eingangsrechnungen sind `art` Rechnung/Gutschrift/Abschlagsrechnung/Mahnung)
Bestehende Felder bleiben (`id, art, absender, nummer, datum, betrag, projektId, lieferantId, zaehlt, sicher, quelle,
eingang, notiz`). Neu:
```
id            deterministisch bei Mail-Herkunft: "b-" + erste 16 Zeichen von sha256(Dateiinhalt) bzw. von (mailId + Nummer)
richtung      "eingang"
leistungVon, leistungBis (ISO-Tag), periode "JJJJ-MM" (Ablagemonat), periodeQuelle "zeitraum"|"leistungsdatum"|
              "lieferscheine"|"text"|"rechnungsdatum"|"hand"
netto, ust, brutto (Zahl, 2 Stellen; `betrag` = brutto bleibt), steuer[] { satz, netto, ust }
faelligAm, skonto { prozent, bis }, iban, ustId, kundennr, bestellNr
zahlung       "offen" | "bezahlt" | "keine" (Gutschrift, Mahnung, bereits per Lastschrift/„dankend erhalten“)
bezahltAm, lastschrift (bool)
mailId, anhangId, datei { name, typ, groesse, sha }
erechnung     "" | "xrechnung-cii" | "xrechnung-ubl" | "zugferd"
pruefen       bool, pruefGruende[]
zahlungUnklar, faelligUnklar[], proforma, reverseCharge   Lese-Kennzeichen (führen zu Prüfgründen)
gegenlesen    { am, ergebnis: "bestaetigt"|"abweichung"|"ungueltig"|"ki-gelesen", sicherheit }, gegengelesen (bool),
vorschlag     { feld: wert, quelle: "ki-gegenlesen" }   (von der KI ergänzte Felder, nie als Wert übernommen)
ordnerId      nur bei eigenem Ordner
konto         Aufwandskonto (Vorschlag aus Lieferant), kreditor
datev[]       { stapel, am }   (schon exportiert)
nachweis[]
```

### `db.ordner[]` (eigene Ordner)
`{ id, name, elternId }`. `elternId` ist die id eines eigenen Ordners oder eines Systemknotens. Systemknoten werden
berechnet, nicht gespeichert:

```
pruefen                         Prüfliste
kundenanfragen | reklamationen | kunden | mahnungen | zahlungen
eingangsrechnungen / er-JJJJ / er-JJJJ-MM          (Monat = beleg.periode)
ausgangsrechnungen / ar-JJJJ / ar-JJJJ-MM          (aus db.rechnungen, Monat = Rechnungsdatum)
lieferscheine | auftragsbestaetigungen | lieferantenangebote | lieferanten | sonstiges
werbung | spam
```
`ordnerBaum(db)` liefert den Baum mit Zählern (gesamt, offen), `ordnerInhalt(db, ordnerId)` die Einträge
(Mails, Belege, Ausgangsrechnungen) einheitlich als `{ typ, id, titel, unter, datum, betrag?, stand, ... }`.

### Einstellungen
- `db.postRegeln`: `{ schwelleAuto, schwellePruefen, antwortTage, abrufMinuten, ueberlappTage, erstabrufTage,
  anhangMaxMb, verdichtenWerbungTage, verdichtenMonate, klassen{ id: { name, prio, worte[], betreffWorte[] } },
  absender[] { muster, klasse, lieferantId, von: "hand" }, rechnungWorte ..., zeitraumWorte ... }`
- Lieferanten zusätzlich: `emails[]` (weitere Absender-Adressen/Domains), `iban`, `kreditor`, `aufwandskonto`,
  `zahlart` ("ueberweisung"|"lastschrift"), `rechnungMonatlich` (bool: Sammelrechnung für den Vormonat üblich).
- `db.ki`: zusätzlich `budgetMonat` (Startwert 150), `modellPost`, `preise { modell: { ein, aus } }` (EUR je Mio. Token),
  `db.kiVerbrauch { "JJJJ-MM": { eur, aufrufe } }`.
- `db.datev`: Berater-/Mandantennummer, Kontenrahmen, Wirtschaftsjahresbeginn, Sachkontenlänge, Standardkonten.
- `db.postStand`: je Postfach `{ marke, zuletzt, fehler, gezaehlt { anbieter, plattform, seit } }`.

## Leistungszeitraum und Ablagemonat

Reihenfolge (erste eindeutige Quelle gewinnt; `periodeQuelle` hält sie fest):
1. E-Rechnung: `BillingSpecifiedPeriod` / `InvoicePeriod` bzw. Lieferdatum.
2. Ausdrücklicher Zeitraum: „Leistungszeitraum/Abrechnungszeitraum/Lieferzeitraum 01.11.2026 – 30.11.2026“,
   „Leistungsmonat November 2026“, „Sammelrechnung/Monatsrechnung (für) November 2026“, „11/2026“.
3. Leistungs-/Lieferdatum („Leistungsdatum: 28.11.2026“).
4. Lieferschein-Daten der Positionen (Sammelrechnung): Zeitraum vom ersten bis zum letzten Datum.
5. Sonst Rechnungsdatum, `periodeQuelle: "rechnungsdatum"`. Ist der Lieferant als `rechnungMonatlich` gekennzeichnet
   oder steht „Sammelrechnung/Monatsrechnung“ im Text und es gibt keinen Zeitraum: `pruefen` mit Grund
   „Leistungsmonat nicht eindeutig“, Vorschlag Vormonat.
Erstreckt sich der Zeitraum über mehrere Monate: Monat des Zeitraum-Endes, `pruefen` nur wenn über 2 Monate.

## Plausibilität einer Rechnung (`rechnungPruefen`)

Rechnungsnummer vorhanden; Datum vorhanden und nicht in der Zukunft; brutto > 0 (Gutschrift < 0 erlaubt);
netto + USt = brutto (±0,02); Steuersatz bekannt (`db.werte`/`postRegeln`); IBAN-Prüfziffer gültig, falls vorhanden;
IBAN stimmt mit Lieferant überein; Lieferant bekannt; keine Dublette; genau eine Rechnung im Dokument; offene Rechnung
mit Fälligkeit; kein unsicherer Zahlungshinweis; Fälligkeit eindeutig; keine Proforma; kein § 13b; USt-IdNr. im
gültigen Format. Jeder Verstoß ist ein `pruefGruende`-Eintrag und setzt `pruefen`.

## Tests

`app/tests/korpus.test.mjs` liest drei Sätze über dieselbe Strecke wie echte Mails (ohne KI): Mini-Korpus, Korpus
(100 Mails, an denen der Kern abgestimmt ist) und Gegenprobe (60 nie gesehene Mails). Pflicht für alle: keine harte
Verletzung (automatisch abgelegt, aber falsche Klasse/Beleg/Periode), kein STRENG-Fall (erwarteter Prüfgrund, aber
automatisch), Anhänge vollständig, `kontrolle()` leer, zweiter Durchlauf ändert nichts. Die Automatik-Quote ist nur
Untergrenze: 95 % für Mini-Korpus und Korpus, 60 % für die Gegenprobe (dort zählt, dass nichts falsch abgelegt wird).
Die Netze und das KI-Gegenlesen haben eigene Unit-Tests mit eigenen Beispielen in `app/tests/eingang.test.mjs`.

### Ergebnisse der Regelstufe allein (ohne KI, ohne Vier-Augen-Regel), Stand 11.12.2026

| Satz | Mails | automatisch richtig | falsch abgelegt |
|---|---|---|---|
| Korpus (am Kern abgestimmt) | 100 | 76 von 77 | 0 |
| Gegenprobe (unabhängig gebaut), erster Lauf | 60 | 27 von 47 | 8 |
| Gegenprobe nach Härtung | 60 | 41 von 47 | 0 |
| Abnahme (dritter Satz), erster Lauf | 70 | 29 von 60 | 4 (davon 2 mit Folgen: Zahlungsstand, Ablagemonat) |
| Abnahme nach Korrektur | 70 | 38 von 60 | 0 |

Lehre daraus: Bei nie gesehenen Layouts legt die Regelstufe allein rund die Hälfte bis zwei Drittel richtig ab, der
Rest geht in die Prüfliste, und einzelne Fehlablagen sind bei neuen Layouts nicht auszuschließen. Darum die
Vier-Augen-Regel. Das KI-Gegenlesen ist nur mit nachgestellten Antworten getestet, nicht gegen die echte Schnittstelle.

## Abruf

- **Outlook (Graph, im Browser)**: `Prefer: IdType="ImmutableId"`, alle Ordner (`me/messages`), gefiltert nach
  `receivedDateTime ge Marke − Überlappung`, sortiert aufsteigend, alle Seiten über `@odata.nextLink`. Gesendet,
  Entwürfe, Gelöscht werden über `parentFolderId` ausgeschlossen, Junk markiert. Anhänge einzeln (`$value`),
  `itemAttachment` (weitergeleitete Mail als Anhang) wird als Mail gelesen. Antworten über Gesendete Elemente
  (`conversationId`). Zählprobe über `$count`.
- **IMAP (Server)**: UID-Marke je Postfach, jede Mail einzeln; Fehler erzeugt einen Prüf-Datensatz statt Auslassung.
  Alle Anhänge werden registriert; gespeichert werden PDF, Bilder, XML, ZIP, Office-Dateien, EML (Typ am Inhalt
  erkannt). Gesendet-Ordner wird für „beantwortet“ gelesen (nur Kopfzeilen).
- **Datei**: PDF, Bild, XML, ZIP, .eml von Hand hineinziehen; gleicher Weg wie eine Mail mit Anhang.

## DATEV

`app/js/datev.js`: Buchungsstapel (EXTF-CSV) für Eingangs- und Ausgangsrechnungen je Zeitraum und ein Belegpaket
(ZIP mit den Belegdateien und Zuordnung). Details und Grenzen siehe Abschnitt „DATEV“ in `docs/DATEV.md`.
