# Überstundenkonto mit Feierabend-Knopf

Ziel: Über- und Minusstunden je Person ohne Pausen-Stempeln und ohne Bürokratie. Projektzeiten (Stempeluhr,
Nachkalkulation) bleiben davon getrennt.

## Ablauf
- **Abends, eine Frage:** Kurz vor dem regulären Feierabend (Einstellung „Frage auf der Startseite“, Standard
  60 Min. vorher) steht auf „Heute“: „Feierabend? Bis wann warst du heute da?“ mit „Pünktlich Schluss · 16:15“
  (ein Tipp) und „Andere Zeit“.
- **Andere Zeit:** Uhrzeit mit − / + (15 Min.) oder Schnellwahl (pünktlich, +30, +45, +1 Std.), Schalter
  „Mittag ausgelassen“ (+30 Min., nur an Tagen mit Mittagspause), Beginn nur bei Bedarf ändern, Kommission
  vorbelegt (laufende Stempeluhr bzw. letzte Stempelung des Tages, sonst Werkstatt), Notiz freiwillig. Unten steht
  immer das Ergebnis („+0,75 Std.“) und der Kontostand danach. Art des Tages: Gearbeitet, Urlaub, Krank,
  Überstunden abgebaut (ganzer Tag frei = −Soll).
- **Vergessen?** Beim nächsten Öffnen: „Fr., 11.12. fehlt noch dein Feierabend“ mit „Pünktlich“ je Tag. Erinnert
  wird ab Kontobeginn höchstens `nachtragTage` (14) zurück; so weit darf jede Person auch selbst korrigieren.
- **Stempeluhr vergessen?** Speichern des Feierabends beendet eine Uhr, die an dem Tag gestartet wurde, zur
  eingetragenen Uhrzeit. Liegt die noch in der Zukunft, läuft die Uhr bis dahin weiter und endet dann von selbst
  (`uhr.endetUm`), damit keine Projektzeit verloren geht.
- **Büro:** Seite „Stundenkonto“: alle Personen mit Übertrag, Monat, Konto, fehlenden Tagen; Person öffnen,
  Tage ändern, „Korrektur oder Auszahlung“ buchen, Monat bestätigen (einzeln oder alle). Bestätigte Monate sind
  festgeschrieben (Aufheben möglich). „Tabelle für den Lohn“ = CSV je Monat.

## Rechnen
- Soll je Wochentag = Feierabend − Beginn − Pausen aus `db.regeln.arbeitszeit` (`tage` und `pausen`; Vorbelegung
  Mo–Do 07:00–16:15 mit Frühstück 9:00/15 Min. und Mittag 12:00/30 Min. = 8,5 Std., Fr 07:00–13:15 nur mit
  Frühstück = 6 Std., zusammen 40 Std.).
- Pausen sind Zeitfenster und werden nur abgezogen, soweit die Person da war (wer um 11 Uhr geht, hat keine
  Mittagspause). „Mittag ausgelassen“ lässt die Pausen mit `mittag: true` weg.
- Arbeit an freien Tagen (Wochenende, Feiertag, Betriebsurlaub): Soll 0, Feierabend nicht vorbelegt, jede Stunde
  zählt.
- Jeder Eintrag speichert Beginn, Ende, Pause und Soll des Tages. Spätere Änderungen der Regel ändern alte Tage
  nicht.
- Arbeitsfrei (keine Frage, keine Lücke): kein Arbeitstag, gesetzliche Feiertage (Bayern, einzeln abwählbar),
  Betriebsurlaub/Brückentage, Kalender-Termine „Urlaub“/„Krank“ der Person, eigene freie Tage bei Teilzeit
  (`benutzer.arbeitstage`), Tage vor dem Eintritt und nach dem Austritt (`benutzer.eintritt`/`austritt`).
- Genehmigte Abwesenheiten (Urlaub, Krank …, siehe `docs/URLAUB.md`) zählen von selbst: Der ganze Tag steht als
  Eintrag im Konto (Soll erfüllt; „Überstunden abbauen“ = Soll als Minus; „unbezahlt“ = kein Soll), es kommt keine
  Feierabend-Frage und kein fehlender Tag. Bei einem halben Tag ist das Soll halbiert. Alte Feierabend-Einträge
  „Urlaub“/„Krank“ gelten weiter. Eine Korrektur des Büros ersetzt keinen Tageseintrag (der Tag fehlt weiterhin).
- Tabelle für den Lohn: Spalte „Tage“ und je Person die Zeilen „Urlaubstage“ und „Kranktage“ des Monats.
- Konto = Übertrag (`benutzer.kontoStart`) + Summe aller Abweichungen. Konto läuft ab `benutzer.kontoAb` oder dem
  ersten Eintrag.

## Daten
- `db.feierabende`: ein Eintrag je Person und Tag, id `benutzerId-JJJJ-MM-TT` (zwei Geräte erzeugen nie zwei Tage);
  Korrekturen `art: "korrektur"` mit `stunden`.
- `db.stundenabschluesse`: id `benutzerId-JJJJ-MM`, mit Summe und Saldo zum Zeitpunkt der Bestätigung.
- Code: `app/js/stunden.js` (reine Funktionen, Tests `app/tests/stunden.test.mjs`), `app/js/stundenkonto.js`
  (Oberfläche), Browser-Test `node app/tests/browser/stunden.mjs`.

## Rechte
- Web-App ohne Server: Sichtschutz wie überall (Werkstatt-Ansicht sieht nur das eigene Konto).
- Server (`apps/plattform/rechte.py`): ohne Preisrecht nur eigenes Konto lesen und eigene Tage schreiben, keine
  Korrekturen, keine Bestätigung, nichts in bestätigten Monaten, Schlüssel muss Person + Datum sein, keine Tage in
  der Zukunft. Mit Preisrecht (Büro) alles.

## Grenzen
- Kein Arbeitszeitgesetz-Check (10-Std.-Grenze, Ruhezeit). Teilzeit: eigene Arbeitstage je Person, aber die
  Zeiten des Tages kommen aus der Regelarbeitszeit des Betriebs. Personen ohne Konto: Einstellungen › Team › Stundenkonto „aus“.
- Feiertage nur Bayern bzw. bundesweit.
