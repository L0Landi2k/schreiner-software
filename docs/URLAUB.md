# Urlaubskonto, Abwesenheiten, Rolle „nur Zeiten“, sicherer Gerätestart

Urlaub wird am Handy beantragt, das Büro genehmigt auf „Heute“, und alles Weitere folgt von selbst: Stundenkonto,
Wochenkalender, Auslastung, Urlaubsplan. Seite `#/urlaub`, Karte „Mein Urlaub“ auf „Heute“.

## Ablauf
- **Antrag** (zwei Tipps): „Urlaub beantragen“ auf „Heute“ → vorbelegt mit dem nächsten Arbeitstag → „Beantragen“.
  Im Fenster: erster/letzter Tag, halber Tag (nur bei einem einzelnen Tag), Art, Bemerkung. Darunter steht sofort,
  wie viele Tage das kostet, der Rest danach, wer in der Zeit schon fehlt (nur Namen) und ggf. die Mindestbesetzung.
- **Büro** (Rollen-Kennzeichen „Urlaub genehmigen“): offene Anträge stehen unter „Zu tun“ und auf der Urlaubsseite.
  Genehmigen mit einem Klick, Ablehnen nur mit Grund. Die Person sieht den Stand auf „Heute“ (abgelehnt und
  zurückgenommen bleiben 14 Tage stehen).
- **Zurücknehmen**: Das Büro jederzeit. Die Person selbst, solange der Urlaub ganz in der Zukunft liegt – er wird
  dann wieder ein Antrag, den sie ändern oder zurückziehen kann.
- **Krank**: Das Büro trägt ein („Krank eintragen“, auch rückwirkend und über mehrere Tage). Oder die Person tippt
  „Bin heute krank“; das Büro bestätigt die Meldung.
- **Urlaubsplan „Wer fehlt wann“**: Monat, Zeilen = Personen, Spalten = Tage, am Handy seitlich scrollbar.
  Genehmigt = gefüllt, beantragt = gestrichelt, Feiertage/Betriebsurlaub schraffiert. Kollegen sehen nur „abwesend“,
  nie die Art; die Art sehen das Büro und die Person selbst. Fremde Anträge sieht nur das Büro.

## Rechnen (`app/js/urlaub.js`, Tests `app/tests/urlaub.test.mjs`)
- Gezählt werden nur Arbeitstage der Person: Regelarbeitszeit (`db.regeln.arbeitszeit`), eigene Arbeitstage bei
  Teilzeit (`benutzer.arbeitstage`), ohne Feiertage, Betriebsurlaub/Brückentage, Tage vor dem Eintritt oder nach dem
  Austritt. Halber Tag = 0,5.
- Beim Genehmigen wird festgehalten, was gilt (`tageListe` mit Datum, Soll und Anteil; `tage`, `artName`, `urlaub`,
  `stunden`, `krank`). Spätere Änderungen an Feiertagen oder der Arbeitszeit ändern genehmigte Abwesenheiten nicht.
- Konto je Person und Jahr: Anspruch (`benutzer.urlaub.jahre[Jahr].anspruch`, sonst `benutzer.urlaub.anspruch`,
  sonst `db.regeln.urlaub.anspruch`) + Übertrag − verfallen − genommen − geplant = Rest; „noch frei“ zieht auch
  Beantragtes ab. Jeder Tag zählt in seinem Kalenderjahr (Urlaub über den Jahreswechsel verteilt sich).
- Übertrag: je Person und Jahr von Hand (Einstellungen › Team), die App schlägt den Rest des Vorjahres vor. Er wird
  zuerst verbraucht; was nach dem Verfallstag (`db.regeln.urlaub.verfall`, „MM-TT“, je Person/Jahr überschreibbar,
  leer = nie) übrig ist, verfällt.
- Alte Feierabend-Einträge „Urlaub“ zählen als genommen mit, aber nie doppelt zu einer Abwesenheit am selben Tag.
- Arten (`db.regeln.urlaub.arten`, pflegbar): `urlaub` (kostet Urlaubstage), `stunden` = `soll` (Tag gilt als
  gearbeitet), `abbau` (Überstunden abbauen: Soll als Minus), `ohne` (unbezahlt: kein Soll), `antrag` (im Antrag
  wählbar), `krank` (die eine Krank-Art, nicht löschbar).
- Mindestbesetzung (`db.regeln.urlaub.mindestbesetzung`, 0 = aus): nur ein Hinweis im Antrag, unter „Zu tun“ und
  im Urlaubsplan.

## Stundenkonto und Planung
- Ein genehmigter ganzer Tag erscheint im Stundenkonto von selbst (kein Feierabend, kein fehlender Tag). Halber
  Tag: Die Person trägt den Feierabend ein, das Soll ist halbiert. Bestätigte Monate bleiben gesperrt: Genehmigen,
  Ändern und Zurücknehmen in einem bestätigten Monat geht erst, wenn das Büro die Bestätigung aufhebt.
- Die Tabelle für den Lohn hat die Spalte „Tage“ und je Person die Zeilen „Urlaubstage“ und „Kranktage“.
- Wochenkalender: Feiertag im Kopf, Abwesenheit in der Zelle (beantragt gestrichelt). Die Kapazität sinkt um
  Feiertage, Betriebsurlaub und genehmigte Abwesenheiten (anteilig nach Soll). Ein Termin für eine abwesende Person
  warnt einmal und lässt sich trotzdem eintragen.
- Eintritt/Austritt (`benutzer.eintritt`, `austritt`): Davor und danach fehlt kein Tag, die Person steht nicht im
  Plan. Der Urlaubsanspruch wird im Eintrittsjahr nicht anteilig gekürzt – den Anspruch des Jahres von Hand setzen.

## Daten und Rechte
- `db.abwesenheiten[]`: `id`, `benutzerId`, `person`, `von`, `bis`, `halb`, `art`, `notiz`, `status`
  (`beantragt`/`genehmigt`/`abgelehnt`/`storniert`), nach der Entscheidung die festgehaltenen Felder, `grund`.
  Abgleich als Liste je Datensatz (`abgleich.js`, `mischen.py`).
- Server (`apps/plattform/rechte.py`, Tests `tests/test_urlaub.py`): Ohne „Urlaub genehmigen“ sieht man eigene
  Einträge ganz, von Kollegen nur genehmigte und davon nur Zeitraum und Tage. Schreiben: eigene Anträge stellen,
  ändern, zurückziehen; eigenes Genehmigtes nur zurücknehmen, solange es in der Zukunft liegt; nie die
  Entscheidungsfelder. Bestätigte Monate sind für alle gesperrt.

## Rollen-Kennzeichen (Einstellungen › Team › Rollen)
- **Urlaub genehmigen**, **Status zurücksetzen, löschen**, **Nur Zeiten**. Rollen von früher kennen die
  Kennzeichen nicht: Dann gilt wie bisher „wer Preise sieht, darf“ (`kennzeichen()` in `planung.js`, `sicht_fuer`
  in `rechte.py`); nichts wird umgeschrieben.
- **Nur Zeiten** (Azubi, Aushilfe): nur „Heute“ (Stempeluhr, Feierabend), eigenes Stundenkonto, eigener Urlaub,
  eigene Termine. Von Aufträgen nur die mit eigenem Termin (heute/morgen) oder laufender eigener Uhr: Titel, Nummer,
  Adresse, Hinweise, Unterlagen ohne „nur Büro“. Keine Kundenliste, keine Suche, keine Preise. **Lager: nein** –
  Entnahmen bucht, wer den Auftrag ganz sieht; das hält den Bestand nachvollziehbar. Der Server liefert dieser Rolle
  nichts anderes aus und nimmt nur Zeiten, eigene Termine, Abwesenheiten, „gelesen“/neue Hinweise an eigenen
  Aufträgen und das Abhaken eigener Aufgaben an.
- Ohne „Status zurücksetzen, löschen“: Status nur vorwärts ab dem Auftrag und nicht bis „Abgeschlossen“; Projekte,
  Kunden, Bestellungen, Material und Lieferscheine lassen sich nicht löschen. **Das sperrt die Oberfläche**; am
  Server gelten dafür weiter die bisherigen Rechte (Preise ja/nein).

## Sicherer Gerätestart (ohne Server)
- Gibt es Personen im Betrieb, aber an diesem Gerät ist niemand gewählt, steht die Benutzerwahl über allem. Bis
  dahin gilt die Ansicht ohne Preise. Ein leerer Betrieb startet den Einrichtungsassistenten; die erste angelegte
  Person bekommt die Büro-Rolle und ist die Person des Geräts.
- Ohne Büro-PIN fordern der Assistent und ein Band in den Einstellungen dazu auf, eine zu setzen. Rollen und PIN
  sind **Sichtschutz, keine Sicherheit** – echte Zugriffskontrolle gibt es nur mit Server.
- Im Code stehen keine Personen mehr (`standard().benutzer` ist leer); Demo und Tests nutzen erfundene Namen
  (`demoBenutzer()`).

## Grenzen
- Kein anteiliger Anspruch bei Ein-/Austritt im Jahr, kein automatischer Übertrag zum Jahreswechsel (Vorschlag per
  Knopf), keine Sonderurlaubs-Kontingente, keine Krankmeldung mit Attest-Ablage.
- Halber Tag: Ein schon eingetragener Feierabend dieses Tages behält sein Soll; ggf. den Tag neu eintragen.
- Rolle „nur Zeiten“ am Server: Fällt ein Auftrag aus dem eigenen Tagesplan, bleibt er bis zur nächsten Termin-
  oder Uhr-Änderung der Person auf deren Gerät stehen (ohne Preise und Inhalte).
- Browser-Test: `node app/tests/browser/urlaub.mjs`. Gegen einen echten Server ist die Oberfläche nicht geprüft.
