# Kunden-Updates zum Baufortschritt

Der Kunde erlebt mit, wie sein Möbel entsteht: kurze Mails mit einem Foto aus der Werkstatt
(„Ihre Teile werden gerade zugeschnitten“) bis zur Meldung „fertig“ mit der Frage nach dem Montagetermin.

## Ablauf

1. **Werkstatt** (Handy, Tagesplan): bei Aufträgen in Fertigung „Foto für Kunden“ → Etappe antippen
   (vorgewählt ist die nächste) → Foto machen → optional eine Notiz → „Ans Büro geben“. Fertig.
2. **Büro** (Heute → Zu tun): „Kunden-Update: Zuschnitt“ mit Vorschaubild → „Ansehen und senden“.
   Foto groß ansehen, einzelne Fotos weglassen, Text anpassen, „Weiter zur Mail“.
3. Der bekannte Mail-Dialog öffnet sich mit Baustein „Baufortschritt“ (bzw. „Fertig, Montagetermin“), Empfänger aus
   dem Kundenstamm und Foto im Anhang. Senden über Outlook, Server-Postfach, Teilen oder Mail-Datei wie bei Angeboten.
4. Erst wenn die Mail raus ist, gilt das Update als gesendet (Verlauf im Projekt). „Nicht senden“ verwirft es;
   derselbe Vorschlag kommt dann nicht wieder.

Ohne Werkstattfoto schlägt „Heute“ von selbst vor:
- **Fertigung beginnt**, sobald ein Projekt auf „Fertigung“ gesetzt wird,
- **Fertig, Montagetermin**, sobald es auf „Montage“ gesetzt wird. Steht schon ein Montagetermin im Kalender
  (oder am Projekt), nennt die Mail ihn; sonst schlägt sie drei freie Werktage vor (ab 5 Werktagen Vorlauf,
  ohne Wochenende, Feiertage in Bayern und Tage mit Montage im Kalender). Der Kunde antwortet per Mail oder Telefon.

Vorschläge entstehen nur für Statuswechsel der letzten 14 Tage (kein Schwall nach dem Update) und nur für Projekte
mit Kunde. Abgeschlossene Projekte schlagen nichts mehr vor.

## Einstellungen

Einstellungen › Kunden-Updates: ein/aus für den Betrieb, Standard für alle Projekte, Etappen mit Name, Text
(„{betreff}“ = Projekttitel), mit/ohne Foto und „von selbst ab Status“, Vorlauf und Anzahl der Terminvorschläge.
Die Mail-Texte selbst sind Textbausteine (Platzhalter `{fortschritt}`, `{etappe}`, `{terminvorschlaege}`,
`{kundenseite}`). Am Projekt (Reiter Akte) lässt sich jeder Kunde einzeln ausschalten.

## Projektseite für Kunden (nur Server-Betrieb)

Läuft die Plattform am eigenen Server, steht in jeder Mail ein Link `https://<adresse>/fortschritt/<kennung>`.
Die Seite zeigt ohne Anmeldung alle freigegebenen Updates des Projekts mit Fotos, Datum und Etappen-Leiste,
keine Preise, keine Adresse. Die Kennung (128 Bit) entsteht beim ersten Senden; wird das Projekt ausgeschaltet,
ist die Seite weg, ebenso wenn der Betrieb die Funktion abschaltet. Die Fotos liegen ohnehin am Server (jedes Gerät
lädt seine Fotos hoch, `Datei.kennung = "foto:<id>"`); die Seite liefert nur Fotos aus, die an einem gesendeten
Update dieses Projekts hängen. Im Fuß stehen Firmenanschrift, Telefon, E-Mail und der Link zur Website
(Impressum, Datenschutz). Ohne Server (GitHub Pages) gibt es Mail mit Foto, aber keine Seite.

## Rechte und Daten

- `db.kundenupdates`: `{ id, projektId, etappe, etappeName, text, notiz, fotos: ["foto:…"], von, benutzerId, am, status, gesendet }`,
  Status `vorschlag` → `gesendet` oder `verworfen`. Abgleich über Teamdatei und Server wie andere Listen.
- Werkstatt (ohne Preisrecht) legt am Server nur eigene Vorschläge an, ändert oder zieht sie zurück; senden und
  freigeben nur mit Preisrecht (`apps/plattform/rechte.py`).
- Etappen in `db.regeln.kundenUpdates`, Schalter und Kennung am Projekt in `projekt.kundenInfo = { an, token }`.
- Rechenkern `app/js/kundeninfo.js` (Tests `app/tests/kundeninfo.test.mjs`), Oberfläche `app/js/kundenupdates.js`,
  Seite `apps/plattform/kundenseite.py` (Tests `apps/plattform/tests/test_kundenupdates.py`),
  Browser-Test `node app/tests/browser/kundenupdates.mjs`.

## Grenzen

- Echte Push-Nachrichten aufs Handy gibt es nicht; die Mail kommt auf dem Handy des Kunden als Benachrichtigung an.
- Fotos von Werkstatt-Handys erreichen das Büro über den eigenen Server oder die Teamdatei in Microsoft 365
  (Ordner „Fotos“). Ohne beides bleibt das Foto auf dem Handy. Ist ein Foto beim Senden noch nicht angekommen,
  fragt die Plattform nach, statt still ohne Bild zu senden.
- Der Link zur Projektseite läuft nicht von selbst ab; Abschalten am Projekt nimmt die Seite sofort weg.
- Terminbuchung durch den Kunden selbst ist noch nicht gebaut (Vorschläge stehen nur im Text).
