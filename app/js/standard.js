// Startwerte der Plattform. Das ist die EINZIGE Stelle mit betriebsspezifischen Angaben.
// Alle Werte sind in der App unter „Einstellungen“ bzw. „Kalkulationswerte“ änderbar;
// diese Datei liefert nur die Vorbelegung beim allerersten Start (oder nach „Zurücksetzen“).
// Firmendaten: Impressum von www.schreinereirauscher.de (Stand 12/2026).
// Kalkulationswerte: branchenübliche Richtwerte, ausgerichtet am Stundensatz von 80 €.

import { textbausteineStandard, SIGNATUR_STANDARD } from "./textbausteine.js";
import { projektartenStandard } from "./arten.js";
import { kundenUpdatesStandard } from "./kundeninfo.js";
import { dokumenteStandard } from "./dokumente.js";
import { zahlungStandard, mahnungStandard, erechnungStandard } from "./zahlungen.js";

/** Checklisten-Vorlagen als Vorschlag: der Betrieb ändert sie unter Einstellungen › Checklisten. `ausloeser` = Statusname oder "" (von Hand). */
export function checklistenStandard() {
  const P = (id, text, buero = false) => ({ id, text, ...(buero ? { buero: true } : {}) }); // buero: nicht im Tagesplan der Werkstatt
  return [
    { id: "cl-auftrag", name: "Auftrag starten", ausloeser: "Auftrag", punkte: [P("material", "Material bestellt", true), P("zeichnung", "Werkstattzeichnung fertig"), P("liefertermine", "Liefertermine geprüft", true)] },
    { id: "cl-montage", name: "Montage vorbereiten", ausloeser: "Montage", punkte: [P("beschlaege", "Beschläge vollständig?"), P("werkzeug", "Werkzeug und Maschinen gerichtet"), P("termin", "Kundentermin bestätigt", true), P("abdecken", "Abdeckmaterial eingepackt"), P("zugang", "Schlüssel / Zugang geklärt")] },
  ];
}
/** Arbeitszeit und Überstundenkonto (Platzhalter, in der App unter Einstellungen › Team änderbar). Index 0 = Montag … 6 = Sonntag. */
export function arbeitszeitStandard() {
  const tag = (an, beginn = "07:00", ende = "16:15") => ({ an, beginn, ende });
  return {
    // Mo–Do 07:00–16:15 mit 15 Min. Frühstück und 30 Min. Mittag = 8,5 Std.; Fr 07:00–13:15 mit 15 Min. = 6 Std.; 40 Std./Woche
    tage: [tag(true), tag(true), tag(true), tag(true), tag(true, "07:00", "13:15"), tag(false, "", ""), tag(false, "", "")],
    // Pausen als feste Zeitfenster (werden nicht gestempelt). Abgezogen wird nur, was in der Anwesenheit liegt:
    // Wer um 11 Uhr geht, bekommt keine Mittagspause abgezogen. tage = Wochentage, an denen die Pause gilt (0 = Montag).
    pausen: [
      { id: "fruehstueck", name: "Frühstück", um: "09:00", min: 15, mittag: false, tage: [0, 1, 2, 3, 4, 5, 6] },
      { id: "mittag", name: "Mittag", um: "12:00", min: 30, mittag: true, tage: [0, 1, 2, 3, 5, 6] },
    ],
    schritt: 15, // Minuten je Tipp auf − / + bei der Uhrzeit
    nachtragTage: 14, // so weit zurück erinnert die App und darf jede Person selbst nachtragen und korrigieren
    fragenAb: 60, // Minuten vor dem regulären Feierabend erscheint die Frage auf der Startseite
    feiertage: "BY", // gesetzliche Feiertage: BY = Bayern, DE = nur bundesweite, "" = keine
    feiertageAus: [], // einzelne Feiertage abwählen (Name), z. B. „Mariä Himmelfahrt“
    freieTage: [], // Betriebsurlaub, Brückentage: { id, datum, bis, name }
    freiArten: ["Urlaub", "Krank"], // Kalender-Terminarten, die für die eingetragene Person als freier Tag zählen
  };
}

const M = (id, name, art, einheit, preis, verschnitt, lieferant, extra = {}) =>
  ({ id, name, art, einheit, preis, verschnitt, lieferant, artnr: "", formatL: 0, formatB: 0, bestand: 0, mindest: 0, lager: false, ...extra });
const L = (id, gruppe, name, einheit, minuten, material = 0, verschleiss = 0, fremd = 0) =>
  ({ id, gruppe, name, einheit, minuten, material, verschleiss, fremd });
const P = { formatL: 2800, formatB: 2070 };
const B = (id, gruppe, name, beschreibung, masse, zeilen = []) =>
  ({ id, gruppe, name, titel: name, beschreibung, stueck: 1, zeilen, eingabe: masse ? { titel: "", grifflos: false, montage: false, planung: false, stueck: 1, auto: false, ...masse } : null });

import { datevStandard } from "./datev.js";

// Zusatzfelder je Lieferant für den Posteingang: weitere Absender (Adressen oder Domains), Bankverbindung,
// Kreditor/Aufwandskonto für die Buchhaltung, Zahlart und ob monatliche Sammelrechnungen üblich sind.
const LZ = () => ({ emails: [], iban: "", kreditor: "", aufwandskonto: "", zahlart: "ueberweisung", rechnungMonatlich: false });
// Posteingang: Schlagworte, Schwellen und Fristen (Fachkonzept docs/POSTEINGANG.md). Wörter klein und ohne Umlaute
// geschrieben oder mit – beides wird vor dem Vergleich vereinheitlicht. „*“ steht für bis zu 80 beliebige Zeichen im
// selben Satz, ein Eintrag in /Schrägstrichen/ ist ein regulärer Ausdruck auf dem vereinheitlichten Text.
const K = (name, prio, betreffWorte, worte, extra = {}) => ({ name, prio, betreffWorte, worte, ablegen: true, antwort: false, ...extra });
export function postRegelnStandard() {
  return {
    schwelleAuto: 0.85, // ab dieser Sicherheit wird ohne Prüfung eingeordnet
    schwellePruefen: 0.5, // darunter gilt die Einordnung nur als grober Vorschlag
    antwortTage: 2, // Kundenmails ohne Antwort gelten danach als überfällig
    abrufMinuten: 15,
    ueberlappTage: 2,
    erstabrufTage: 60,
    anhangMaxMb: 25,
    zipMaxMb: 100, // entpackt, je ZIP insgesamt
    zipMaxEintraege: 200,
    zipMaxTiefe: 3, // ZIP in ZIP in ZIP …
    verdichtenWerbungTage: 30,
    verdichtenMonate: 24,
    skontoWarnTage: 3, // „Skonto läuft ab“ so viele Tage vorher
    betragToleranz: 0.02, // netto + USt = brutto auf ± diesen Betrag
    steuersaetze: [19, 7, 0], // bekannte Steuersätze (dazu werte.mwst)
    zeitraumWeitMonate: 12, // Leistungszeitraum so weit vom Rechnungsdatum weg: prüfen
    zeitraumMaxMonate: 2, // erstreckt sich ein Zeitraum über mehr Monate: prüfen
    kiTextZeichen: 12000, // so viel Text geht höchstens an die KI
    kiMaxTokens: 800,
    // KI-Gegenlesen: jeder von den Regeln gelesene Beleg wird von der KI unabhängig noch einmal gelesen und Feld für
    // Feld verglichen (Abweichung → Prüfliste, fehlendes Feld → nur Vorschlag). Abschaltbar.
    kiGegenlesen: true,
    // Rechnung, die nur die Regeln gelesen haben (keine E-Rechnung, kein KI-Gegenlesen): "pruefen" = ein Mensch bestätigt, "ablegen" = ohne Bestätigung
    rechnungOhneGegenlesen: "pruefen",
    ohne: [],
    kiGegenlesenMaxTokens: 700,
    // Sicherheit je Erkennungsweg (0..1)
    gewichte: { absenderregel: 0.99, erechnung: 0.99, dokument: 0.95, dokumentUnbekannt: 0.9, betreff: 0.9, text: 0.75, kunde: 0.92, lieferant: 0.9, intern: 0.9, weitergeleitet: 0.9, automatisch: 0.95, liste: 0.9, junk: 0.9, formular: 0.9, unbekannt: 0.4 },
    // Reihenfolge der Klassen = Vorrang bei gleich starken Treffern
    klassen: {
      kundenanfrage: K("Kundenanfrage", 1, ["anfrage", "angebotsanfrage", "kostenvoranschlag", "bitte um angebot", "angebot anfordern", "preisanfrage", "kontaktformular", "kontaktanfrage", "neue anfrage", "auftragsanfrage", "interesse an", "ausschreibung", "angebotsabgabe", "leistungsverzeichnis", "neues projekt", "inquiry", "request for quote"], ["bitte um ein angebot", "bitte um angebot", "bitten um ein angebot", "angebot erstellen", "angebot machen", "kostenvoranschlag", "was wuerde * kosten", "was kostet", "einbauschrank", "kleiderschrank", "moebel nach mass", "massanfertigung", "nach mass", "aufmass", "haetten sie zeit", "interesse an"], { ablegen: false, antwort: true }),
      reklamation: K("Reklamation", 1, ["reklamation", "mangel", "maengel", "maengelanzeige", "maengelliste", "maengelruege", "beschwerde", "beanstandung", "schaden", "defekt", "gewaehrleistung", "garantiefall", "nachbesserung", "schief", "haengt schief"], ["reklamation", "reklamieren", "mangel", "maengel", "beschwerde", "beanstandung", "beschaedigt", "schaden", "defekt", "kaputt", "kratzer", "gewaehrleistung", "nachbesserung", "funktioniert nicht", "klemmt", "loest sich", "nicht zufrieden", "verzogen", "abgebrochen", "schief", "schleift", "hat sich gesenkt", "undicht", "maengelliste", "maengelruege", "maengelanzeige", "maengelbeseitigung", "maengelprotokoll", "restmaengel", "beanstandungen", "nacharbeit"], { ablegen: false, antwort: true }),
      mahnung: K("Mahnung", 1, ["mahnung", "zahlungserinnerung", "letzte mahnung", "zahlungsaufforderung", "offene posten", "inkasso"], ["mahnung", "zahlungserinnerung", "zahlungsverzug", "noch nicht beglichen", "noch nicht ausgeglichen", "mahngebuehr", "ueberfaellig", "noch offen ist", "zahlungseingang feststellen", "ruecklastschrift"], { ablegen: false }),
      kunde: K("Kunde", 2, [], ["termin", "freigabe", "rueckfrage", "montage", "liefertermin", "aufmass", "zeichnung", "angebot"], { ablegen: false, antwort: true }),
      eingangsrechnung: K("Eingangsrechnung", 2, ["rechnung", "ihre rechnung", "rechnungskopie", "invoice", "gutschrift", "abschlagsrechnung", "sammelrechnung", "monatsrechnung", "e-rechnung", "xrechnung", "zugferd", "rechnungsversand"], ["anbei erhalten sie ihre rechnung", "anbei erhalten sie die rechnung", "rechnung im anhang", "rechnung als pdf", "ihre rechnung", "rechnungsnummer", "rechnungsbetrag"]),
      zahlung: K("Zahlung", 2, ["zahlungsavis", "zahlungseingang", "zahlungsbestaetigung", "zahlungsausgang", "gutschriftsanzeige", "lastschriftankuendigung", "pre-notification", "ueberweisung", "zahlung erhalten", "zahlung * erhalten"], ["zahlungsavis", "wir haben * ueberwiesen", "zahlung ist eingegangen", "zahlungseingang", "ueberweisung ausgefuehrt", "betrag wurde ueberwiesen"]),
      lieferschein: K("Lieferschein", 3, ["lieferschein", "lieferavis", "versandanzeige", "versandbestaetigung", "versandmitteilung", "warenausgang", "sendungsverfolgung", "ihre lieferung"], ["lieferschein", "lieferavis", "versandanzeige", "ihre ware wurde versandt", "sendungsnummer"]),
      auftragsbestaetigung: K("Auftragsbestätigung", 3, ["auftragsbestaetigung", "bestellbestaetigung", "bestaetigung ihrer bestellung", "bestaetigung ihres auftrags", "order confirmation", "ab-nr", "ab nr", "/(?<![a-z0-9])ab[ _-]?(?:nr\\.?\\s*)?[0-9]{2,}[-/][0-9]{3,}(?![0-9])/"], ["auftragsbestaetigung", "bestellbestaetigung", "wir bestaetigen ihre bestellung", "vielen dank fuer ihre bestellung"]),
      lieferantenangebot: K("Lieferantenangebot", 3, ["angebot", "ihr angebot", "unser angebot", "preisangebot", "preisauskunft", "quotation"], ["anbei unser angebot", "anbei das angebot", "preisauskunft"]),
      lieferant: K("Lieferant", 3, [], []),
      sonstiges: K("Sonstiges", 3, ["bewerbung", "finanzamt", "steuerbescheid", "berufsgenossenschaft", "krankenkasse", "versicherung", "handwerkskammer", "innung", "kontoauszug", "bescheid", "steuerportal", "umsatzsteuer-voranmeldung", "elster", "lohnnachweis", "sozialversicherung", "einladung", "innungsversammlung", "gesellenpruefung", "zwischenpruefung", "meisterpruefung", "ausbildung", "auszubildende", "auszubildenden", "berufsschule", "lehrlingsrolle"], ["bewerbung", "finanzamt", "berufsgenossenschaft", "krankenkasse", "versicherungsschein", "handwerkskammer"]),
      werbung: K("Werbung", 4, ["newsletter", "angebote der woche", "aktion", "rabatt", "sale", "gutschein", "webinar", "messe", "sonderangebot", "nur heute", "jetzt sparen", "% auf", "bei google", "suchmaschinenoptimierung", "seo", "google-ranking"], ["newsletter abbestellen", "newsletter abmelden", "vom newsletter abmelden", "abmelden", "abbestellen", "unsubscribe", "im browser ansehen", "online ansehen", "webversion"]),
      spam: K("Spam", 4, ["sie haben gewonnen", "sie haben * gewonnen", "gewinnbenachrichtigung", "postfach * voll", "aktion erforderlich", "speicherplatz * voll", "bitcoin", "krypto", "konto gesperrt", "konto wurde gesperrt", "verifizieren sie", "erbschaft", "lottery", "viagra"], ["bestaetigen sie ihre zugangsdaten", "passwort * ablaeuft", "ihr konto wird gesperrt", "konto * eingeschraenkt", "verifizieren sie ihr konto", "klicken sie auf den folgenden link", "zollgebuehr", "zollgebuehren", "bezahlen sie innerhalb von * stunden", "bearbeitungsgebuehr", "ihre e-mail-adresse wurde * ausgewaehlt"]),
    },
    // kurze Dankes-/Eingangsbestätigung eines Kunden ohne Frage: keine Antwort nötig
    dankWorte: ["danke", "vielen dank", "besten dank", "herzlichen dank", "dankeschoen"],
    dankMaxZeichen: 400,
    // reine Zusage („OK“, „Passt“) ohne Frage, sehr kurz (Mobil-Signaturen zählen nicht): keine Antwort nötig
    bestaetigungWorte: ["ok", "okay", "passt", "passt so", "einverstanden", "in ordnung", "geht klar", "alles klar", "abgemacht", "jawohl", "bestaetigt"],
    bestaetigungMaxZeichen: 40,
    absender: [], // gelernte Absenderregeln { muster, klasse, lieferantId, von: "hand" }
    eigeneDomains: [], // weitere eigene Domains (dazu die Domain aus firma.email): Kollegen, Weiterleitungen
    freemail: ["gmail.com", "googlemail.com", "gmx.de", "gmx.net", "gmx.at", "gmx.ch", "web.de", "t-online.de", "freenet.de", "outlook.com", "outlook.de", "hotmail.com", "hotmail.de", "live.de", "live.com", "yahoo.com", "yahoo.de", "icloud.com", "me.com", "aol.com", "aol.de", "posteo.de", "mailbox.org", "arcor.de", "online.de", "1und1.de", "vodafone.de", "protonmail.com", "proton.me"],
    // automatische Mails
    abwesenheitWorte: ["abwesenheit", "abwesenheitsnotiz", "automatische antwort", "out of office", "autoreply", "auto-reply", "automatic reply", "nicht im buero", "bin ich nicht erreichbar"],
    unzustellbarWorte: ["unzustellbar", "undeliverable", "delivery status notification", "mail delivery failed", "returned mail", "zustellung fehlgeschlagen", "nicht zugestellt", "delivery failure", "failure notice", "mail delivery subsystem", "undelivered mail"],
    bounceAbsender: ["mailer-daemon", "postmaster", "mail-daemon"],
    weiterleitungBetreff: ["wg", "fw", "fwd", "weitergeleitet"],
    antwortBetreff: ["re", "aw", "antw", "antwort"],
    // Anhänge mit Risiko (Endung); dazu HTML und Programme, die am Inhalt erkannt werden
    gefahrEndungen: ["exe", "scr", "com", "bat", "cmd", "pif", "js", "jse", "vbs", "vbe", "wsf", "hta", "ps1", "jar", "lnk", "iso", "img", "html", "htm", "shtml", "svg", "docm", "xlsm", "pptm", "msi", "reg", "cab", "chm", "one"],
    // Art eines Dokuments: Titelworte im Kopfbereich (erste Zeilen und Dateiname); früheste Fundstelle gewinnt
    dokumente: {
      mahnung: ["mahnung", "zahlungserinnerung", "letzte mahnung", "zahlungsaufforderung", "kontoauszug offene posten"],
      gutschrift: ["gutschrift", "rechnungskorrektur", "stornorechnung", "credit note"],
      abschlag: ["abschlagsrechnung", "anzahlungsrechnung", "teilrechnung", "vorauszahlungsrechnung", "abschlagsanforderung"],
      rechnung: ["rechnung", "invoice", "sammelrechnung", "monatsrechnung", "schlussrechnung", "rechnungskopie", "rechnungsduplikat", "e-rechnung"],
      auftragsbestaetigung: ["auftragsbestaetigung", "bestellbestaetigung", "bestaetigung ihrer bestellung", "bestaetigung ihres auftrags", "order confirmation", "/(?<![a-z0-9])ab[ _-]?(?:nr\\.?\\s*)?[0-9]{2,}[-/][0-9]{3,}(?![0-9])/"],
      lieferschein: ["lieferschein", "lieferavis", "packliste", "versandanzeige"],
      angebot: ["angebot", "preisangebot", "kostenvoranschlag", "quotation"],
      zahlung: ["zahlungsavis", "gutschriftsanzeige", "zahlungsbenachrichtigung"],
    },
    kopfZeilen: 25, // so viele Zeilen gelten als Kopfbereich eines Dokuments
    // Feldbezeichnungen auf Rechnungen
    felder: {
      nummer: ["rechnungsnummer", "rechnungs-nr", "rechnungsnr", "rechnung nr", "rechnung-nr", "re-nr", "re.-nr", "renr", "belegnummer", "beleg-nr", "belegnr", "beleg nr", "rg.-nr", "rg-nr", "rg nr", "rg.nr", "rgnr", "rechnungs-nummer", "invoice #", "/(?<![a-z0-9])[a-z]{3,}rechnung[ -]?(?:nr|nummer|no)(?![a-z])/", "gutschriftsnummer", "gutschrift-nr", "gutschrift nr", "gutschriftnr", "invoice no", "invoice number", "rechnung"],
      datum: ["rechnungsdatum", "rechnungs-datum", "rg.-datum", "rg-datum", "rg.datum", "belegdatum", "beleg-datum", "datum der rechnung", "gutschriftsdatum", "invoice date", "datum"],
      kundennr: ["kundennummer", "kunden-nr", "kundennr", "kd.-nr", "kd-nr", "kdnr", "ihre kundennummer", "debitor", "debitorennummer", "customer no"],
      bestellNr: ["ihre bestellung", "ihre bestellnummer", "bestellnummer", "bestell-nr", "bestellnr", "ihr zeichen", "ihre referenz", "auftragsnummer", "auftrags-nr", "kommission", "order no"],
      brutto: ["rechnungsbetrag", "gesamtbetrag", "endbetrag", "bruttobetrag", "summe brutto", "gesamt brutto", "brutto gesamt", "bruttosumme", "gesamtsumme", "rechnungssumme", "betrag inkl", "gesamt inkl", "total", "brutto", "gutschriftsbetrag", "zu zahlen", "zahlbetrag", "zahlungsbetrag", "gesamt"],
      zahlbetrag: ["zu zahlen", "zahlbetrag", "zahlungsbetrag", "noch zu zahlen", "restbetrag", "offener betrag"],
      netto: ["nettobetrag", "summe netto", "netto gesamt", "gesamt netto", "nettosumme", "netto-summe", "warenwert", "zwischensumme", "netto"],
      ust: ["mwst", "mehrwertsteuer", "ust", "umsatzsteuer", "u.st", "vat"],
      ustId: ["ust-idnr", "ust-id", "ustid", "ust.-id", "umsatzsteuer-id", "umsatzsteuer-identifikationsnummer", "vat id", "uid"],
      faellig: ["faellig am", "faellig bis", "faellig zum", "faelligkeit", "zahlbar bis", "zahlungsziel", "zahlbar am", "bitte zahlen sie bis", "zahlung bis", "bitte ueberweisen sie bis", "ueberweisen sie * bis", "zahlen sie * bis", "zahlen bis", "begleichen sie * bis", "spaetestens", "ohne abzug bis", "netto bis", "faelligkeitsdatum", "zahlungstermin", "zahlbar zum", "due date"],
    },
    // Zahlungsbedingungen
    // Frist in Tagen („innerhalb von 14 Tagen“): nur mit Zahlungsbezug in derselben Zeile (nicht „Lieferung innerhalb …“)
    tageNettoWorte: ["zahlbar innerhalb", "zahlungsziel", "zahlbar", "tage netto", "tagen netto", "ohne abzug", "netto kasse", "nach rechnungserhalt", "nach erhalt", "rein netto", "ueberweisen * innerhalb", "zahlen * innerhalb", "zahlung * innerhalb", "begleichen * innerhalb", "ueberweisen * binnen", "zahlen * binnen", "zahlung * binnen", "begleichen * binnen", "zahlbar * binnen", "netto * binnen", "binnen * netto", "innerhalb * netto", "ab rechnungsdatum", "nach rechnungsdatum", "ab rechnungseingang", "nach rechnungseingang"],
    sofortWorte: ["zahlbar sofort", "sofort zahlbar", "sofort faellig", "faellig sofort", "sofort ohne abzug", "sofort rein netto", "sofort nach erhalt", "zahlbar ab sofort", "due immediately"],
    skontoWorte: ["skonto"],
    lastschriftWorte: ["wird * abgebucht", "buchen * ab", "per lastschrift", "per sepa-lastschrift", "sepa-lastschrift", "lastschrifteinzug", "wird * eingezogen", "ziehen * ein", "abbuchung", "sepa-basislastschrift", "sepa-firmenlastschrift", "bankeinzug", "sepa-einzug", "lastschriftverfahren", "per einzug"],
    bezahltWorte: ["bereits bezahlt", "betrag dankend erhalten", "dankend erhalten", "bereits beglichen", "bezahlt per", "bar bezahlt", "bar erhalten", "in bar erhalten", "betrag erhalten", "per kreditkarte bezahlt", "paypal bezahlt", "zahlung erhalten",
      "bereits * bezahlt", "bereits * beglichen", "bereits * ausgeglichen", "bereits * gezahlt", "zahlung erfolgte", "bezahlt mit", "mit kreditkarte bezahlt", "per paypal bezahlt", "ueber paypal bezahlt", "paid by", "already paid", "keine weitere zahlung erforderlich", "keine zahlung erforderlich", "durch vorauszahlung * ausgeglichen", "mit * vorauszahlung * ausgeglichen", "per vorkasse * bezahlt"],
    // Zahlungs-Stichworte: steht eines davon im Beleg, ohne dass Lastschrift/„bezahlt“ sicher gelesen wurde → prüfen
    zahlungHinweisWorte: ["bar", "quittiert", "bezahlt", "beglichen", "ausgeglichen", "eingezogen", "abgebucht", "abbuchung", "lastschrift", "bankeinzug", "einzug", "kreditkarte", "paypal", "vorkasse", "vorauszahlung", "verrechnet", "paid", "mandatsreferenz", "nachnahme", "keine weitere zahlung"],
    // Steuerschuldnerschaft des Leistungsempfängers: Buchung (Steuerschlüssel) legt ein Mensch fest
    reverseChargeWorte: ["steuerschuldnerschaft des leistungsempfaengers", "13b ustg", "reverse charge", "reverse-charge", "umkehr der steuerschuldnerschaft"],
    // Proforma/Vorkasse-Aufforderung: keine Rechnung im Sinne des UStG → nie automatisch
    proformaWorte: ["proforma", "pro-forma", "pro forma", "proformarechnung", "vorkasserechnung", "zahlungsaufforderung vor lieferung", "kein beleg im sinne des ustg", "keine rechnung im sinne"],
    // vor einem Zahlungswort: macht es zur Bedingung/Möglichkeit („Bei Zahlung per Lastschrift …“, „Sie können auch …“)
    verneinungWorte: ["falls", "sollte", "sollten", "wenn", "sofern", "nicht", "bei", "koennen", "kann", "auf wunsch", "alternativ", "auch"],
    // nach einem Zahlungswort: nur eine Möglichkeit, keine Aussage
    moeglichWorte: ["moeglich", "zulaessig", "angeboten", "bieten wir", "akzeptieren wir", "kein abzug"],
    // echte Bedingung („falls bereits bezahlt“): gilt auch nicht als unsicherer Zahlungshinweis
    bedingtWorte: ["falls", "sollte", "sollten", "sofern", "wenn"],
    skipBetragWorte: ["skonto", "abzueglich", "abzgl", "rabatt", "anzahlung", "bereits gezahlt", "uebertrag"],
    // Leistungszeitraum
    zeitraumWorte: ["leistungszeitraum", "abrechnungszeitraum", "lieferzeitraum", "leistungszeit", "abrechnungsperiode", "zeitraum", "/(?<![a-z])[a-z]{3,}zeitraum(?![a-z])/", "abrechnung", "leistungsmonat", "abrechnungsmonat", "liefermonat", "monat", "periode"],
    zeitraumMonatWorte: ["sammelrechnung", "monatsrechnung", "sammelabrechnung", "fuer den monat", "fuer", "abrechnung", "leistungen im", "leistung im", "lieferungen im", "im monat"],
    leistungsdatumWorte: ["leistungsdatum", "lieferdatum", "liefertag", "leistungstag", "tag der leistung", "tag der lieferung", "datum der lieferung", "datum der leistung", "leistung erbracht am", "lieferung am", "lieferung vom", "geliefert am", "ausgefuehrt am"],
    leistungGleichRechnungWorte: ["leistungsdatum entspricht rechnungsdatum", "leistungsdatum = rechnungsdatum", "leistungsdatum gleich rechnungsdatum", "lieferdatum entspricht rechnungsdatum", "lieferdatum = rechnungsdatum", "leistungsdatum ist das rechnungsdatum"],
    lieferscheinWorte: ["lieferschein", "ls-nr", "ls nr", "lieferscheinnummer", "lieferscheinnr", "ls"],
    sammelWorte: ["sammelrechnung", "monatsrechnung", "monatsabrechnung", "sammelabrechnung"],
    // ---------- Sicherheitsnetze (docs/POSTEINGANG.md, „Sicherheitsnetze“) ----------
    // System-/Formularabsender (Teil vor dem @): Mails von dort sind nie „interne Mail“ ohne Prüfung
    systemAbsender: ["noreply", "no-reply", "no_reply", "donotreply", "do-not-reply", "formular", "form", "forms", "website", "webseite", "homepage", "web", "kontakt", "kontaktformular", "contact", "wordpress", "wp", "scanner", "scan", "drucker", "printer", "kopierer", "info", "mailer", "notification", "notifications", "benachrichtigung", "system", "admin", "webmaster", "shop", "automat"],
    // Feldnamen eines Web-Formulars („name: …“); eine Mail mit Nachrichtenfeld und weiteren Feldern ist ein Formular
    formularFelder: ["name", "vorname", "nachname", "e-mail", "email", "mail", "telefon", "telefonnummer", "tel", "phone", "mobil", "handy", "plz", "ort", "plz ort", "plz_ort", "adresse", "anschrift", "strasse", "firma", "unternehmen", "thema", "betreff", "rueckruf", "datenschutz", "budget", "termin", "wunschtermin"],
    formularNachrichtFelder: ["nachricht", "ihre nachricht", "message", "anliegen", "ihr anliegen", "anfrage", "ihre anfrage", "kommentar", "bemerkung", "beschreibung", "projektbeschreibung", "text"],
    // Merkmale eines Geschäftsvorfalls: Massenversand mit diesen Merkmalen wird nie ungeprüft als Werbung abgelegt
    vorfallBetragWorte: ["summe", "betrag", "gesamtbetrag", "rechnungsbetrag", "endbetrag", "zahlbetrag", "saldo", "kontostand", "belastung", "gutschrift", "ueberweisungsbetrag", "lastschriftbetrag", "abbuchung"],
    vorfallKontoWorte: ["iban", "kontonummer", "konto-nr", "kontonr", "/(?<![a-z])konto\\s*:/"],
    vorfallNummerWorte: ["auftragsnummer", "auftrags-nr", "auftragsnr", "bestellnummer", "bestell-nr", "bestellnr", "rechnungsnummer", "rechnungs-nr", "rechnung nr", "belegnummer", "beleg-nr", "vorgangsnummer", "transaktionsnummer", "transaktions-id", "referenznummer", "sendungsnummer", "mandatsreferenz"],
    vorfallDatumWorte: ["ausgefuehrt", "ausfuehrungstag", "ausfuehrungsdatum", "buchungstag", "buchungsdatum", "gebucht am", "wertstellung", "valuta", "lieferdatum", "geliefert am", "zugestellt am", "versandt am", "faellig am", "eingezogen am", "abgebucht am"],
  };
}

/** Rollen als Vorschlag (Einstellungen › Team). Die Namen sind frei, es zählen nur die Kennzeichen. */
export function rollenStandard() {
  return [
    { id: "leitung", name: "Büro und Leitung", preise: true, kalender: "alle", urlaubGenehmigen: true, loeschen: true, nurZeiten: false },
    { id: "meister", name: "Meister", preise: true, kalender: "alle", urlaubGenehmigen: true, loeschen: true, nurZeiten: false },
    { id: "werkstatt", name: "Werkstatt", preise: false, kalender: "eigene", urlaubGenehmigen: false, loeschen: false, nurZeiten: false },
    { id: "monteur", name: "Montage", preise: false, kalender: "eigene", urlaubGenehmigen: false, loeschen: false, nurZeiten: false },
    { id: "zeiten", name: "Nur Zeiten (Azubi, Aushilfe)", preise: false, kalender: "eigene", urlaubGenehmigen: false, loeschen: false, nurZeiten: true },
  ];
}
/** Erfundene Personen für Demo und Tests (im echten Betrieb legt der Assistent das Team an). */
export function demoBenutzer() {
  return [
    { id: "b1", name: "Karl Lindner", rolle: "leitung", wochenstunden: 40 },
    { id: "b2", name: "Michael Berger", rolle: "meister", wochenstunden: 40 },
    { id: "b3", name: "Felix Wagner", rolle: "werkstatt", wochenstunden: 40 },
    { id: "b4", name: "Lukas Keller", rolle: "werkstatt", wochenstunden: 40 },
    { id: "b5", name: "Peter Vogel", rolle: "werkstatt", wochenstunden: 40 },
  ];
}
/**
 * Urlaub und Abwesenheiten (Platzhalter, in der App unter Einstellungen › Team änderbar).
 * Arten: `urlaub` = zählt aufs Urlaubskonto; `stunden` = Wirkung im Stundenkonto: "soll" (Tag gilt als erfüllt),
 * "abbau" (Soll geht als Minus aufs Konto), "ohne" (kein Soll, z. B. unbezahlt); `antrag` = von jeder Person zu
 * beantragen; `krank` = Krankmeldung (für Kollegen nie als „krank“ sichtbar).
 */
export function urlaubStandard() {
  return {
    anspruch: 30, // Urlaubstage je Jahr für Personen ohne eigenen Wert
    verfall: "03-31", // Übertrag aus dem Vorjahr verfällt nach diesem Tag (MM-TT), leer = verfällt nicht
    mindestbesetzung: 0, // Hinweis, wenn an einem Arbeitstag weniger Personen anwesend wären (0 = aus)
    arten: [
      { id: "urlaub", name: "Urlaub", urlaub: true, stunden: "soll", antrag: true },
      { id: "abbau", name: "Überstunden abbauen", urlaub: false, stunden: "abbau", antrag: true },
      { id: "unbezahlt", name: "Unbezahlt frei", urlaub: false, stunden: "ohne", antrag: true },
      { id: "sonstiges", name: "Sonstiges", urlaub: false, stunden: "soll", antrag: true },
      { id: "krank", name: "Krank", urlaub: false, stunden: "soll", antrag: false, krank: true },
    ],
  };
}

export const STANDARD_VERSION = 1;

export function standard() {
  return {
    version: STANDARD_VERSION,
    firma: {
      checkliste: "https://claude.ai/artifact/3j4U2NKUcscmLhhzHEqvN6", // Schritt-für-Schritt-Liste bis zum Live-Gang (nur für Berechtigte lesbar)
      name: "Schreinerei Anton Rauscher GmbH",
      zusatz: "Möbel nach Maß. Räume zum Wohlfühlen.",
      inhaber: "Geschäftsführer: Anton Rauscher",
      strasse: "Gronsdorfer Str. 3-5",
      plz: "85540",
      ort: "Haar",
      telefon: "089 - 46 39 07",
      fax: "089 - 460 31 45",
      email: "kontakt@schreinereirauscher.de",
      web: "www.schreinereirauscher.de",
      ustid: "DE298491106",
      steuernr: "",
      register: "Amtsgericht München, HRB 214007",
      kammer: "Handwerkskammer für München und Oberbayern",
      bank: "",
      iban: "",
      bic: "",
      logo: "",
      logoUrl: "https://www.schreinereirauscher.de/upload/logo/logo.svg",
      // lage: { adresse, lat, lon } – Koordinaten der Firmenadresse; legt die App beim ersten Entfernung-Berechnen selbst an
    },
    werte: {
      stundensatz: 80,
      stundensatzMontage: 80,
      materialzuschlag: 15,
      kleinmaterial: 3,
      fremdzuschlag: 12,
      gewinn: 10,
      gewinnImStundensatz: false,
      mwst: 19,
      rundung: 5,
      angebotGueltigTage: 30,
      zahlungszielTage: 14,
      abschlagProzent: 40, zeitRundung: 5, arbeitstage: 5,
      abschlagAb: 5000, // Abschlagsrechnung als nächster Schritt erst ab diesem Nettobetrag
      nachfassTage: 7, // Wiedervorlage nach dem Senden eines Angebots
      nachfassTage2: 14,
      nachbestellFaktor: 2, // unter Mindestbestand auf dieses Vielfache des Mindestbestands auffüllen // nächste Wiedervorlage nach dem Nachfassen
      preisPruefenAb: 15, // Preissprünge über diesem Prozentsatz werden beim Preisimport nicht automatisch übernommen
      preisVerlaufAnzahl: 12, // so viele frühere Preise bleiben je Material im Verlauf
      preisProtokollAnzahl: 30, // so viele Preisimporte bleiben im Protokoll
      // An- und Abfahrt (Richtwerte, in der App unter Kalkulationswerte › Anfahrt änderbar):
      // Transporter bis 3,5 t: Diesel rund 10–12 l/100 km ≈ 0,18–0,22 €/km, Reifen, Wartung und Verschleiß
      // ≈ 0,12–0,18 €/km, anteiliger Wertverlust und Versicherung ≈ 0,20 €/km. Handwerks-Ratgeber nennen
      // 0,50 €/km als fairen Untergrenzen-Richtwert; 0,60 €/km deckt einen Transporter realistisch ab.
      fahrtKmPreis: 0.6, // € je gefahrenem km und Fahrzeug (Kraftstoff, Verschleiß, anteilig Fahrzeug)
      fahrtPersonen: 2, // Personen je Fahrzeug im Schnellpreis
      fahrtFahrzeuge: 1, // Fahrzeuge im Schnellpreis
      fahrtRuesten: 15, // Minuten je Fahrt und Person für Laden, Einweisen, Parkplatz suchen
      fahrtVerkehr: 20, // % Aufschlag auf die Fahrzeit des Routendienstes (rechnet ohne Stau und Stadtverkehr)
      fahrtSchnitt: 40, // km/h Durchschnitt, wenn keine Fahrzeit bekannt ist (Luftlinie oder km von Hand)
      fahrtUmweg: 1.3, // Straßen-km ≈ Luftlinie × Faktor, wenn kein Routendienst erreichbar ist
      fahrtStandardKm: 15, // km einfache Strecke, solange keine Adresse eingetragen ist
    },
    texte: {
      angebotEinleitung: "vielen Dank für Ihre Anfrage. Gerne bieten wir Ihnen die folgenden Leistungen an:",
      angebotSchluss: "Alle Möbel werden in unserer Werkstatt in Haar nach Maß gefertigt. Wir freuen uns auf Ihren Auftrag und stehen für Rückfragen jederzeit gerne zur Verfügung.",
      zahlung: "Zahlbar innerhalb von {zahlungsziel} Tagen nach Rechnungsstellung ohne Abzug. Bei Aufträgen über 5.000 € netto erbitten wir 40 % Anzahlung bei Auftragserteilung.",
      hinweis: "Die Ware bleibt bis zur vollständigen Bezahlung unser Eigentum. Dieses Angebot ist {gueltig} Tage gültig.",
      // Vor- und Nachtexte, die im Reiter „Angebot“ für ein einzelnes Angebot gewählt werden können (art: vor | nach)
      angebotBausteine: [
        { id: "ab-termin", art: "vor", name: "Nach dem Termin vor Ort", text: "vielen Dank für das freundliche Gespräch bei Ihnen vor Ort. Wie besprochen bieten wir Ihnen die folgenden Leistungen an:" },
        { id: "ab-wahl", art: "nach", name: "Mit Alternativen und Optionen", text: "Alternativ- und Bedarfspositionen sind in der Angebotssumme nicht enthalten. Sagen Sie uns einfach, welche Ausführung Sie wünschen, wir bestätigen Ihnen dann den Auftrag mit der passenden Summe." },
      ],
      bestellung: "Guten Tag,\n\nbitte liefern Sie uns folgende Artikel:",
      muster: "Guten Tag,\n\nbitte senden Sie uns Muster zu folgenden Artikeln:",
      rechnungEinleitung: "für unsere Leistungen berechnen wir Ihnen:",
      rechnungSchluss: "Vielen Dank für Ihren Auftrag.",
      rechnungHinweis: "Bitte überweisen Sie den Betrag bis zum {faellig} ohne Abzug unter Angabe der Rechnungsnummer. Privatkunden sind verpflichtet, diese Rechnung zwei Jahre aufzubewahren (§ 14b UStG).",
      gruss: "Mit freundlichen Grüßen",
      // Gruß- und Unterschriftsblock unter E-Mails ({unterschrift}); die Mail-Texte selbst stehen in textbausteine
      signatur: SIGNATUR_STANDARD,
      abnahme: "Die oben genannten Leistungen wurden heute gemeinsam besichtigt und abgenommen. Festgestellte Mängel sind im Protokoll aufgeführt und werden von uns innerhalb der vereinbarten Frist behoben.",
    },
    // Textbausteine für E-Mails an Kunden (Einstellungen › Textbausteine), Platzhalter siehe textbausteine.js
    textbausteine: textbausteineStandard(),
    personen: [],
    // Rollen steuern nur die Ansicht je Gerät (kein Passwortschutz). Kennzeichen: preise = Preise sichtbar,
    // kalender = alle Termine oder nur eigene, urlaubGenehmigen = Anträge und Krankmeldungen entscheiden,
    // loeschen = Status zurücksetzen und Projekte/Kunden/Bestellungen löschen, nurZeiten = sieht nur „Heute“ mit
    // Stempeluhr, eigenes Stundenkonto, eigenen Urlaub und die Aufträge der eigenen Termine (Azubi, Aushilfe).
    rollen: rollenStandard(),
    // Personen legt der Betrieb im Einrichtungsassistenten an (keine Namen im öffentlichen Code)
    benutzer: [],
    // Terminarten mit dem Richtwert, wie viele Stunden ein Termin am Tag bindet (für die Auslastung)
    terminarten: [
      { id: "t1", name: "Termin", stunden: 1 }, { id: "t2", name: "Aufmaß", stunden: 2 }, { id: "t3", name: "Beratung", stunden: 1 },
      { id: "t4", name: "Fertigung", stunden: 8 }, { id: "t5", name: "Lieferung", stunden: 1 }, { id: "t6", name: "Montage", stunden: 8 },
      { id: "t7", name: "Wartung", stunden: 4 }, { id: "t8", name: "Urlaub", stunden: 8 }, { id: "t9", name: "Krank", stunden: 8 },
    ],
    uhren: [],
    feierabende: [], // Überstundenkonto: ein Eintrag je Person und Tag (siehe stunden.js)
    stundenabschluesse: [], // vom Büro bestätigte Monate je Person
    // Urlaub, Krank, Überstunden abbauen: { id, benutzerId, person, von, bis, halb, art, status, tage, tageListe, notiz, grund, entschiedenVon, zeit }
    abwesenheiten: [],
    belege: [],
    aufgaben: [], // Aufgaben { id, art: "aufgabe"|"mangel", text, person ("" = alle), frist, projektId, foto, erledigt, checkliste? } – alte Einträge sind Mängel
    checklisten: checklistenStandard(), // Vorlagen, aus denen beim Statuswechsel Aufgaben am Projekt entstehen
    // Bauteil-Bibliothek: fertige Positionen mit Text. Mit „eingabe“ (Schnellpreis-Maße) wird mit den
    // aktuellen Regeln und Preisen gerechnet, mit „zeilen“ werden feste Kalkulationszeilen übernommen.
    bausteine: [
      B("b-us-auszug", "Küche", "Unterschrank 60 cm mit 3 Auszügen", "Unterschrank 600 mm mit drei Vollauszügen (Blum Legrabox), Korpus Spanplatte weiß, Fronten MDF lackiert, mit Sockelfüßen.", { typId: "kueche", breite: 600, hoehe: 720, tiefe: 560, korpusMat: "sp-weiss", frontMat: "mdf-lack", oberflaeche: "farbe3", oberflaecheUmfang: "fronten", tueren: 0, schubkaesten: 3, fachboeden: 0 }),
      B("b-us-tuer", "Küche", "Unterschrank 60 cm mit Tür", "Unterschrank 600 mm mit einer Drehtür und einem verstellbaren Fachboden, Fronten MDF lackiert.", { typId: "kueche", breite: 600, hoehe: 720, tiefe: 560, korpusMat: "sp-weiss", frontMat: "mdf-lack", oberflaeche: "farbe3", oberflaecheUmfang: "fronten", tueren: 1, schubkaesten: 0, fachboeden: 1 }),
      B("b-haenge", "Küche", "Hängeschrank 80 cm", "Hängeschrank 800 mm mit zwei Türen und zwei Fachböden, Fronten MDF lackiert.", { typId: "haengeschrank", breite: 800, hoehe: 700, tiefe: 350, korpusMat: "sp-weiss", frontMat: "mdf-lack", oberflaeche: "farbe3", oberflaecheUmfang: "fronten", tueren: 2, schubkaesten: 0, fachboeden: 2 }),
      B("b-hoch", "Küche", "Hochschrank 60 cm", "Hochschrank 600 mm, 2.100 mm hoch, mit zwei Türen und vier Fachböden, Fronten MDF lackiert.", { typId: "kueche", breite: 600, hoehe: 2100, tiefe: 560, korpusMat: "sp-weiss", frontMat: "mdf-lack", oberflaeche: "farbe3", oberflaecheUmfang: "fronten", tueren: 2, schubkaesten: 0, fachboeden: 4 }),
      B("b-kuechenmontage", "Küche", "Küchenmontage je Schrank", "Aufstellen, Ausrichten und Verbinden der Küchenschränke vor Ort.", null, [{ typ: "leistung", ref: "montage", menge: 0.5 }]),
      B("b-einbau-1m", "Schränke", "Einbauschrank 1 m mit Drehtüren", "Einbauschrank nach Maß, 1.000 mm breit, raumhoch bis 2.500 mm, zwei Drehtüren mit Topfbändern und Dämpfung, fünf verstellbare Fachböden, Fronten MDF lackiert.", { typId: "einbauschrank", breite: 1000, hoehe: 2500, tiefe: 600, korpusMat: "sp-weiss", frontMat: "mdf-lack", oberflaeche: "farbe3", oberflaecheUmfang: "fronten", tueren: 2, schubkaesten: 0, fachboeden: 5 }),
      B("b-kleider-2m", "Schränke", "Kleiderschrank 2 m", "Kleiderschrank 2.000 mm breit mit vier Drehtüren, Fachböden und Kleiderstange.", { typId: "kleiderschrank", breite: 2000, hoehe: 2300, tiefe: 600, korpusMat: "sp-weiss", frontMat: "", oberflaeche: "", oberflaecheUmfang: "fronten", tueren: 4, schubkaesten: 0, fachboeden: 6 }),
      B("b-sideboard", "Schränke", "Sideboard 1,8 m Eiche", "Sideboard 1.800 mm in Eiche-Dekor mit zwei Türen und drei Schubkästen, grifflos mit Tip-On.", { typId: "sideboard", breite: 1800, hoehe: 750, tiefe: 450, korpusMat: "sp-eiche", frontMat: "", oberflaeche: "", oberflaecheUmfang: "fronten", tueren: 2, schubkaesten: 3, fachboeden: 2, grifflos: true }),
      B("b-tuer-weiss", "Türen", "Innentür Weißlack", "Innentür Weißlack mit Zarge, Standardmaß, inklusive Drückergarnitur Edelstahl, geliefert und fachgerecht eingebaut.", null, [{ typ: "material", ref: "tuer-weiss", menge: 1 }, { typ: "material", ref: "druecker", menge: 1 }, { typ: "leistung", ref: "tuer-einbau", menge: 1 }]),
      B("b-tuer-eiche", "Türen", "Innentür Eiche furniert", "Innentür Eiche furniert mit Zarge, Standardmaß, inklusive Drückergarnitur Edelstahl, geliefert und fachgerecht eingebaut.", null, [{ typ: "material", ref: "tuer-eiche", menge: 1 }, { typ: "material", ref: "druecker", menge: 1 }, { typ: "leistung", ref: "tuer-einbau", menge: 1 }]),
      B("b-fensterbank", "Platten", "Fensterbank Eiche 1 m", "Fensterbank Eiche Leimholz 26 mm, 1.000 × 300 mm, Kanten gefast, zweifach geölt, montiert.", { typId: "platte", breite: 1000, hoehe: 0, tiefe: 300, korpusMat: "leimholz-eiche", frontMat: "", oberflaeche: "oel2", oberflaecheUmfang: "fronten", tueren: 0, schubkaesten: 0, fachboeden: 0 }),
      B("b-verpacken", "Service", "Verpacken und Lieferung", "Verpacken, Verladen und Lieferung.", null, [{ typ: "leistung", ref: "verpacken", menge: 1 }]),
      B("b-wartung", "Service", "Reparatur vor Ort (2 Std.)", "Reparatur- und Einstellarbeiten vor Ort, Abrechnung nach Aufwand. Inklusive Anfahrt.", null, [{ typ: "leistung", ref: "montagestunde", menge: 2 }]),
    ],
    lieferanten: [
      // shopUrl = Startseite des Online-Shops, shopArtikel = Link-Vorlage zum Artikel ({artnr} oder {suche}); in den Einstellungen änderbar
      { id: "kloepfer", name: "Klöpfer Holz", sortiment: "Platten, Massivholz, Kanten", email: "", telefon: "", kundennr: "", shopUrl: "https://www.kloepfer.de/", shopArtikel: "https://www.kloepfer.de/search/?text={suche}", ...LZ() },
      { id: "roggemann", name: "Roggemann", sortiment: "Türen, Platten, Massivholz", email: "", telefon: "", kundennr: "", shopUrl: "https://www.roggemann.de/shop/", shopArtikel: "", ...LZ() },
      { id: "seefelder", name: "Seefelder", sortiment: "Beschläge, Blum", email: "", telefon: "", kundennr: "", shopUrl: "https://www.seefelder.net/de_DE", shopArtikel: "", ...LZ() },
      { id: "wuerth", name: "Würth", sortiment: "Kleinmaterial, Befestigung", email: "", telefon: "", kundennr: "", shopUrl: "https://eshop.wuerth.de/", shopArtikel: "", ...LZ() },
    ],
    // Preisdaten je Lieferant: woher die Datei kommt (Hinweis), Format, Rhythmus in Tagen (0 = nur von Hand).
    // Zugangsdaten gehören NICHT hierher (Teamdatei), sondern in den Server bzw. den Browser des Lieferanten-Shops.
    preisquellen: [
      { id: "pq-kloepfer", lieferantId: "kloepfer", format: "auto", url: "", rhythmusTage: 7, preisart: "netto", rabatt: 0, rabattgruppen: {}, zuordnung: {}, datanormVersion: 0, letzterAbruf: "", geprueft: "", aktiv: true, hinweis: "Keine öffentliche Schnittstelle bekannt. Beim Außendienst eine Kundenpreisliste (CSV/Excel oder DATANORM) anfragen, am besten als fester Download-Link." },
      { id: "pq-roggemann", lieferantId: "roggemann", format: "auto", url: "", rhythmusTage: 7, preisart: "netto", rabatt: 0, rabattgruppen: {}, zuordnung: {}, datanormVersion: 0, letzterAbruf: "", geprueft: "", aktiv: true, hinweis: "RogShop: Mein Konto › Download Artikeldaten (einmal freischalten lassen), CSV je Produktbereich. DATANORM auf Anfrage über das Kontaktformular." },
      { id: "pq-seefelder", lieferantId: "seefelder", format: "auto", url: "", rhythmusTage: 7, preisart: "netto", rabatt: 0, rabattgruppen: {}, zuordnung: {}, datanormVersion: 0, letzterAbruf: "", geprueft: "", aktiv: true, hinweis: "Webshop-Kundenkonto: eigene Einkaufspreise als CSV, DATANORM 4 oder DATANORM 5 herunterladen." },
      { id: "pq-wuerth", lieferantId: "wuerth", format: "auto", url: "", rhythmusTage: 30, preisart: "netto", rabatt: 0, rabattgruppen: {}, zuordnung: {}, datanormVersion: 0, letzterAbruf: "", geprueft: "", aktiv: true, hinweis: "DATANORM, BMEcat oder CSV/Excel beim Würth-Verkäufer oder über „Schnittstelle anfragen“ auf wuerth.de bestellen." },
    ],
    preisabrufe: [],
    materialarten: ["Platte", "Massivholz", "Kante", "Beschlag", "Schubkasten", "Tür", "Glas", "Sonstiges"],
    materialien: [
      M("sp-weiss", "Spanplatte Weiß 19 mm (Egger W1000 ST9)", "Platte", "m²", 9.5, 30, "kloepfer", { ...P, lager: true }),
      M("sp-eiche", "Spanplatte Eiche Halifax natur 19 mm (Egger H1180)", "Platte", "m²", 14.9, 30, "kloepfer", { ...P, kante: "kante-eiche" }),
      M("sp-anthrazit", "Spanplatte Anthrazit 19 mm (Egger U961)", "Platte", "m²", 12.5, 30, "kloepfer", { ...P, kante: "kante-anthrazit" }),
      M("mdf-roh", "MDF roh 19 mm", "Platte", "m²", 8.9, 25, "kloepfer", P),
      M("mdf-lack", "MDF Lackqualität 19 mm", "Platte", "m²", 11.5, 25, "kloepfer", P),
      M("multiplex", "Multiplex Birke 18 mm", "Platte", "m²", 32, 25, "roggemann", { formatL: 2500, formatB: 1250 }),
      M("furnier-eiche", "Furnierplatte Eiche 19 mm", "Platte", "m²", 38, 30, "kloepfer", { ...P, kante: "kante-furnier" }),
      M("hpl", "Kompaktplatte HPL 12 mm", "Platte", "m²", 85, 25, "kloepfer", { formatL: 3050, formatB: 1300 }),
      M("rueckwand", "Rückwand Weiß 8 mm", "Platte", "m²", 6.8, 15, "kloepfer", { ...P, lager: true }),
      M("leimholz-eiche", "Leimholz Eiche 26 mm", "Massivholz", "m²", 65, 20, "roggemann"),
      M("leimholz-buche", "Leimholz Buche 26 mm", "Massivholz", "m²", 45, 20, "roggemann"),
      M("eiche-40", "Eiche massiv 40 mm, gehobelt und verleimt", "Massivholz", "m²", 140, 35, "kloepfer"),
      M("kante-weiss", "ABS-Kante Weiß 23 × 1 mm", "Kante", "lfm", 0.45, 10, "kloepfer", { lager: true }),
      M("kante-eiche", "ABS-Kante Eiche Halifax 23 × 1 mm", "Kante", "lfm", 0.75, 10, "kloepfer"),
      M("kante-anthrazit", "ABS-Kante Anthrazit 23 × 1 mm", "Kante", "lfm", 0.55, 10, "kloepfer"),
      M("kante-furnier", "Furnierkante Eiche 24 mm", "Kante", "lfm", 0.95, 10, "kloepfer"),
      M("band", "Topfband Blum Clip top Blumotion 110°", "Beschlag", "Stk", 4.2, 0, "seefelder", { lager: true }),
      M("tipon", "Blum Tip-On für Türen", "Beschlag", "Stk", 6.5, 0, "seefelder"),
      M("griff", "Möbelgriff Edelstahl 160 mm", "Beschlag", "Stk", 6, 0, "wuerth"),
      M("bodentraeger", "Bodenträger 5 mm", "Beschlag", "Stk", 0.08, 0, "wuerth", { lager: true }),
      M("sockelfuss", "Sockelfuß verstellbar 100 mm", "Beschlag", "Stk", 1.1, 0, "wuerth", { lager: true }),
      M("kleiderstange", "Kleiderstange mit Lagern, je lfm", "Beschlag", "lfm", 9, 0, "wuerth"),
      M("klappe", "Klappenbeschlag Blum Aventos HK-S", "Beschlag", "Set", 75, 0, "seefelder"),
      M("legrabox", "Blum Legrabox pure M 500 mm", "Schubkasten", "Set", 68, 0, "seefelder"),
      M("legrabox-tipon", "Blum Legrabox pure M 500 mm Tip-On Blumotion", "Schubkasten", "Set", 92, 0, "seefelder"),
      M("tuer-weiss", "Innentür Weißlack mit Zarge, Standardmaß", "Tür", "Stk", 320, 0, "roggemann"),
      M("tuer-eiche", "Innentür Eiche furniert mit Zarge, Standardmaß", "Tür", "Stk", 520, 0, "roggemann"),
      M("druecker", "Drückergarnitur Edelstahl", "Beschlag", "Stk", 35, 0, "seefelder"),
      M("glas", "Floatglas 6 mm", "Glas", "m²", 55, 10, ""),
      M("tischgestell", "Tischgestell Stahl, pulverbeschichtet", "Sonstiges", "Stk", 380, 0, ""),
    ],
    leistungsgruppen: ["Planung", "Werkstatt", "Oberfläche", "Montage"],
    leistungen: [
      L("planung", "Planung", "Planung, Aufmaß, Arbeitsvorbereitung", "Auftrag", 240),
      L("zuschnitt", "Werkstatt", "Zuschnitt", "Platte", 30),
      L("bekanten", "Werkstatt", "Bekanten", "lfm", 2, 0.05, 0),
      L("bohren", "Werkstatt", "Bohren / CNC", "Teil", 6),
      L("korpus", "Werkstatt", "Korpus verleimen und montieren", "Korpus", 120, 0.5, 0),
      L("front", "Werkstatt", "Front anschlagen und einstellen", "Front", 30),
      L("schubkasten", "Werkstatt", "Schubkasten montieren", "Stk", 30),
      L("massiv", "Werkstatt", "Massivholz bearbeiten (hobeln, fügen, schleifen)", "m²", 45, 0, 1),
      L("verpacken", "Werkstatt", "Verpacken und Verladen", "Auftrag", 90, 10, 0),
      L("regie", "Werkstatt", "Werkstattstunde", "Std", 60),
      L("klar1", "Oberfläche", "Klarlack, 1× lackiert", "m²", 12, 1.5, 0.8),
      L("klar2", "Oberfläche", "Klarlack, 2× lackiert mit Zwischenschliff", "m²", 22, 3, 1.5),
      L("farbe2", "Oberfläche", "Farblack deckend, Füller + 1× Decklack", "m²", 30, 4.5, 2),
      L("farbe3", "Oberfläche", "Farblack deckend, Füller + 2× Decklack", "m²", 42, 6.5, 2.5),
      L("oel1", "Oberfläche", "Geölt, 1× aufgetragen", "m²", 8, 1.2, 0.5),
      L("oel2", "Oberfläche", "Geölt, 2× aufgetragen (Hartwachsöl)", "m²", 15, 2.2, 0.8),
      L("beize", "Oberfläche", "Gebeizt + 2× Klarlack", "m²", 32, 4, 1.5),
      L("lack-fremd", "Oberfläche", "Lackierung außer Haus", "m²", 0, 0, 0, 45),
      L("montage", "Montage", "Montage beim Kunden (2 Monteure)", "Korpus", 210),
      L("tuer-einbau", "Montage", "Innentür mit Zarge einbauen", "Stk", 120, 8, 0),
      L("montagestunde", "Montage", "Montagestunde", "Std", 60),
    ],
    moebeltypen: [
      { id: "einbauschrank", name: "Einbauschrank", art: "korpus", tiefe: 600, fachbodenAbstand: 400, korpusMax: 1000, tuerMax: 600, rueckwand: true, fronten: true, sockel: false, text: "Einbauschrank nach Maß, passgenau eingebaut, mit verstellbaren Fachböden." },
      { id: "kleiderschrank", name: "Kleiderschrank", art: "korpus", tiefe: 600, fachbodenAbstand: 400, korpusMax: 1000, tuerMax: 600, rueckwand: true, fronten: true, sockel: true, text: "Kleiderschrank mit Drehtüren, Fachböden und Kleiderstange." },
      { id: "sideboard", name: "Sideboard", art: "korpus", tiefe: 450, fachbodenAbstand: 350, korpusMax: 1200, tuerMax: 600, rueckwand: true, fronten: true, sockel: true, text: "Sideboard nach Maß mit Türen und Schubkästen." },
      { id: "regal", name: "Regal", art: "korpus", tiefe: 350, fachbodenAbstand: 350, korpusMax: 900, tuerMax: 600, rueckwand: true, fronten: false, sockel: false, text: "Offenes Regal nach Maß mit Fachböden." },
      { id: "haengeschrank", name: "Hängeschrank", art: "korpus", tiefe: 350, fachbodenAbstand: 300, korpusMax: 900, tuerMax: 500, rueckwand: true, fronten: true, sockel: false, text: "Hängeschrank mit Türen." },
      { id: "kueche", name: "Küchenzeile", art: "korpus", tiefe: 560, fachbodenAbstand: 400, korpusMax: 900, tuerMax: 600, rueckwand: true, fronten: true, sockel: true, text: "Küchenmöbel nach Maß mit Sockel, Türen und Auszügen." },
      { id: "bad", name: "Badmöbel", art: "korpus", tiefe: 480, fachbodenAbstand: 0, korpusMax: 1200, tuerMax: 600, rueckwand: true, fronten: true, sockel: false, text: "Waschtischunterschrank mit Auszügen, für Feuchträume geeignet." },
      { id: "garderobe", name: "Garderobe", art: "korpus", tiefe: 400, fachbodenAbstand: 350, korpusMax: 1200, tuerMax: 600, rueckwand: true, fronten: true, sockel: false, text: "Garderobe nach Maß mit Schrankteil." },
      { id: "tisch", name: "Tisch", art: "platte", tiefe: 900, material: "eiche-40", oberflaeche: "oel2", vorlage: [{ typ: "material", ref: "tischgestell", menge: 1 }, { typ: "leistung", ref: "regie", menge: 2 }], text: "Tisch mit Massivholzplatte und Gestell." },
      { id: "platte", name: "Platte / Fensterbank", art: "platte", tiefe: 300, material: "leimholz-eiche", oberflaeche: "oel2", vorlage: [], text: "Massivholzplatte nach Maß." },
      { id: "innentuer", name: "Innentür", art: "stueck", vorlage: [{ typ: "material", ref: "tuer-weiss", menge: 1 }, { typ: "material", ref: "druecker", menge: 1 }, { typ: "leistung", ref: "tuer-einbau", menge: 1 }], text: "Innentür mit Zarge und Drückergarnitur, geliefert und eingebaut." },
      { id: "wartung", name: "Reparatur / Wartung", art: "stueck", vorlage: [{ typ: "leistung", ref: "montagestunde", menge: 2 }], text: "Reparatur- und Wartungsarbeiten vor Ort, Abrechnung nach Aufwand." },
    ],
    regeln: {
      baender: [{ bis: 900, anzahl: 2 }, { bis: 1600, anzahl: 3 }, { bis: 2000, anzahl: 4 }, { bis: 2500, anzahl: 5 }, { bis: 99999, anzahl: 6 }],
      bodentraegerJeBoden: 4,
      sockelJeKorpus: 4,
      griffJeFront: 1,
      schubkastenHoehe: 200,
      oberflaecheSeiten: 2,
      fahrtenJeAuftrag: 1, // Fahrten im Schnellpreis (z. B. eine Montagefahrt)
      // Projektarten (Einstellungen › Projektarten): Ablauf, Reiter und Checklisten je Art, siehe arten.js
      projektarten: projektartenStandard(),
      wartungVorlaufTage: 30, // so viele Tage vor dem Termin schlägt „Heute“ die nächste Wartung vor
      kleinauftrag: { rundungMinuten: 15 }, // Arbeitszeit auf der Rechnung nach Aufwand: aufrunden auf … Minuten (0 = genau)
      // Fahrtarten in der Detailkalkulation: Vorschlag für Personen und Fahrzeuge je Fahrt
      fahrtarten: [
        { id: "aufmass", name: "Aufmaß", personen: 1, fahrzeuge: 1 },
        { id: "lieferung", name: "Lieferung", personen: 2, fahrzeuge: 1 },
        { id: "montage", name: "Montage", personen: 2, fahrzeuge: 1 },
        { id: "nachbesserung", name: "Nachbesserung", personen: 1, fahrzeuge: 1 },
      ],
      // Entfernung automatisch: Adresse → Koordinaten (Photon, OpenStreetMap) und Route (OSRM-Server der FOSSGIS).
      // Kostenlose Dienste ohne Schlüssel mit Fair-Use-Regeln; hier abschaltbar oder auf einen eigenen Dienst umstellbar.
      entfernung: { aktiv: true, adressdienst: "https://photon.komoot.io/api/", routendienst: "https://routing.openstreetmap.de/routed-car/route/v1/driving/" },
      // Aufmaß-Zeichnung: gezogene Linien rasten bis zu dieser Abweichung auf 0/45/90° ein, Wandenden fangen
      // im Umkreis (Bildschirmpunkte) an vorhandene Ecken; glaetten = wie stark Zittern im Strich ignoriert wird
      skizze: { winkelToleranz: 10, fangAbstand: 24, glaetten: 14 },
      arbeitszeit: arbeitszeitStandard(),
      // Urlaubsanspruch, Verfall des Übertrags, Arten von Abwesenheit, Mindestbesetzung (urlaub.js)
      urlaub: urlaubStandard(),
      // Kunden über den Baufortschritt informieren (Etappen, Texte, Terminvorschläge), siehe kundeninfo.js
      kundenUpdates: kundenUpdatesStandard(),
      // Projektmappe: Arten der Dokumente, größte Datei, ab wann eine Datei nicht auf dem Gerät bleibt (dokumente.js)
      dokumente: dokumenteStandard(),
      // Zahlungsarten, Rundungstoleranz, Skonto; Mahnstufen mit Fristen und Gebühren; E-Rechnung je Kundenart (zahlungen.js)
      zahlung: zahlungStandard(),
      mahnung: mahnungStandard(),
      erechnung: erechnungStandard(),
      aufgabenErledigtTage: 14, // so lange bleiben erledigte Aufgaben auf „Heute“ eingeklappt sichtbar
      standardKorpus: "sp-weiss",
      rueckwand: "rueckwand",
      kante: "kante-weiss",
      band: "band",
      griff: "griff",
      tipOn: "tipon",
      schubkasten: "legrabox",
      bodentraeger: "bodentraeger",
      sockelfuss: "sockelfuss",
      leistungPlanung: "planung",
      leistungZuschnitt: "zuschnitt",
      leistungBekanten: "bekanten",
      leistungBohren: "bohren",
      leistungKorpus: "korpus",
      leistungFront: "front",
      leistungSchubkasten: "schubkasten",
      leistungMassiv: "massiv",
      leistungVerpacken: "verpacken",
      leistungMontage: "montage",
    },
    status: ["Anfrage", "Angebot", "Auftrag", "Fertigung", "Montage", "Abgeschlossen"],
    nummern: { kunde: 10000, projekt: 0, angebot: 0, bestellung: 0, rechnung: 0 },
    kunden: [],
    projekte: [],
    bestellungen: [],
    rechnungen: [],
    lieferscheine: [],
    post: [],
    postRegeln: postRegelnStandard(),
    ordner: [], // eigene Ordner im Posteingang { id, name, elternId }
    kiVerbrauch: {}, // { "JJJJ-MM": { eur, aufrufe } }
    postStand: {}, // je Postfach { marke, zuletzt, fehler, gezaehlt { anbieter, plattform, seit } }
    datev: datevStandard(), // Einstellungen für den DATEV-Export (mit dem Steuerberater abstimmen)
    outlook: { clientId: "", tenantId: "", postfach: "", kategorien: false, teamLink: "", anmeldung: false, senden: false, entwuerfe: false },
    termine: [],
    wartungen: [], // Wartungsverträge { id, kundeId, objekt, intervallMonate, preis, letzte, naechste, notiz, aktiv }
    kundenupdates: [], // Meldungen an Kunden zum Baufortschritt { id, projektId, etappe, text, fotos, status, gesendet }
    pinHash: "",
    lagerbuch: [], // { id, datum, materialId, name, menge, einheit, art, grund, projektId, wer, bestand } – ohne Preise
    inventuren: [], // { id, start, status: laeuft|abgeschlossen, gezaehlt: { materialId: { menge, buch, wer, zeit } }, ergebnis }
    zeiten: [],
    ki: { schluessel: "", modell: "claude-sonnet-5-5", stil: "Du schreibst kurze, sachliche Leistungsbeschreibungen für Angebote einer Schreinerei. Zwei bis vier Sätze, Kunden werden gesiezt, keine Werbesprache, keine Preise.",
      budgetMonat: 150, // € je Monat für KI im Posteingang
      modellPost: "claude-haiku-5-5",
      // € je 1 Mio. Tokens (Eingabe, Ausgabe) – Platzhalter, in den Einstellungen änderbar; „standard“ gilt für unbekannte Modelle
      preise: { "claude-haiku-5-5": { ein: 0.1, aus: 0.5 }, "claude-sonnet-5-5": { ein: 2, aus: 10 }, "claude-opus-5-5": { ein: 4, aus: 20 }, "claude-fable-5-1": { ein: 10, aus: 50 }, standard: { ein: 4, aus: 20 } } },
    meta: { letzteSicherung: null, erstellt: null, anfahrtUmgestellt: true },
  };
}
export { LZ as lieferantZusatz };
