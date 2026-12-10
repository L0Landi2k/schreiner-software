// Startwerte der Plattform. Das ist die EINZIGE Stelle mit betriebsspezifischen Angaben.
// Alle Werte sind in der App unter „Einstellungen“ bzw. „Kalkulationswerte“ änderbar;
// diese Datei liefert nur die Vorbelegung beim allerersten Start (oder nach „Zurücksetzen“).
// Firmendaten: Impressum von www.schreinereirauscher.de (Stand 12/2026).
// Kalkulationswerte: branchenübliche Richtwerte, ausgerichtet am Stundensatz von 80 €.

const M = (id, name, art, einheit, preis, verschnitt, lieferant, extra = {}) =>
  ({ id, name, art, einheit, preis, verschnitt, lieferant, artnr: "", formatL: 0, formatB: 0, bestand: 0, mindest: 0, lager: false, ...extra });
const L = (id, gruppe, name, einheit, minuten, material = 0, verschleiss = 0, fremd = 0) =>
  ({ id, gruppe, name, einheit, minuten, material, verschleiss, fremd });
const P = { formatL: 2800, formatB: 2070 };
const B = (id, gruppe, name, beschreibung, masse, zeilen = []) =>
  ({ id, gruppe, name, titel: name, beschreibung, stueck: 1, zeilen, eingabe: masse ? { titel: "", grifflos: false, montage: false, planung: false, stueck: 1, auto: false, ...masse } : null });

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
      bestellung: "Guten Tag,\n\nbitte liefern Sie uns folgende Artikel:",
      muster: "Guten Tag,\n\nbitte senden Sie uns Muster zu folgenden Artikeln:",
      rechnungEinleitung: "für unsere Leistungen berechnen wir Ihnen:",
      rechnungSchluss: "Vielen Dank für Ihren Auftrag.",
      rechnungHinweis: "Bitte überweisen Sie den Betrag bis zum {faellig} ohne Abzug unter Angabe der Rechnungsnummer. Privatkunden sind verpflichtet, diese Rechnung zwei Jahre aufzubewahren (§ 14b UStG).",
      gruss: "Mit freundlichen Grüßen",
      rechnungMail: "{anrede}\n\nanbei erhalten Sie unsere {beleg} als PDF.\n\nVielen Dank für Ihren Auftrag.",
      abnahmeMail: "{anrede}\n\nanbei erhalten Sie das {beleg} zu „{betreff}“ für Ihre Unterlagen.",
      angebotMail: "{anrede}\n\nanbei erhalten Sie unser Angebot {angebot} für „{betreff}“.\n\nWenn Sie Fragen haben oder etwas anpassen möchten, rufen Sie uns gerne an.",
      nachfassen: "{anrede}\n\nvor einigen Tagen haben wir Ihnen unser Angebot {angebot} für „{betreff}“ geschickt. Passt alles für Sie, oder sollen wir noch etwas anpassen?\n\nGerne besprechen wir die Details auch persönlich oder bei einem Termin bei Ihnen vor Ort.",
      abnahme: "Die oben genannten Leistungen wurden heute gemeinsam besichtigt und abgenommen. Festgestellte Mängel sind im Protokoll aufgeführt und werden von uns innerhalb der vereinbarten Frist behoben.",
    },
    personen: [],
    // Rollen steuern nur die Ansicht je Gerät (kein Passwortschutz): Preise sichtbar, alle Termine sichtbar
    rollen: [
      { id: "leitung", name: "Büro und Leitung", preise: true, kalender: "alle" },
      { id: "meister", name: "Meister", preise: true, kalender: "alle" },
      { id: "werkstatt", name: "Werkstatt", preise: false, kalender: "eigene" },
      { id: "monteur", name: "Montage", preise: false, kalender: "eigene" },
    ],
    benutzer: [
      { id: "b1", name: "Anton Rauscher", rolle: "leitung", wochenstunden: 40 },
      { id: "b2", name: "Andreas Esser", rolle: "meister", wochenstunden: 40 },
      { id: "b3", name: "Tobias Esser", rolle: "werkstatt", wochenstunden: 40 },
      { id: "b4", name: "Raphael Frohnhöfer", rolle: "werkstatt", wochenstunden: 40 },
      { id: "b5", name: "Gerhard Schlemmer", rolle: "werkstatt", wochenstunden: 40 },
    ],
    // Terminarten mit dem Richtwert, wie viele Stunden ein Termin am Tag bindet (für die Auslastung)
    terminarten: [
      { id: "t1", name: "Termin", stunden: 1 }, { id: "t2", name: "Aufmaß", stunden: 2 }, { id: "t3", name: "Beratung", stunden: 1 },
      { id: "t4", name: "Fertigung", stunden: 8 }, { id: "t5", name: "Lieferung", stunden: 1 }, { id: "t6", name: "Montage", stunden: 8 },
      { id: "t7", name: "Wartung", stunden: 4 }, { id: "t8", name: "Urlaub", stunden: 8 }, { id: "t9", name: "Krank", stunden: 8 },
    ],
    uhren: [],
    belege: [],
    aufgaben: [], // Mängel aus der Abnahme und andere Aufgaben je Auftrag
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
      { id: "kloepfer", name: "Klöpfer Holz", sortiment: "Platten, Massivholz, Kanten", email: "", telefon: "", kundennr: "", shopUrl: "https://www.kloepfer.de/", shopArtikel: "https://www.kloepfer.de/search/?text={suche}" },
      { id: "roggemann", name: "Roggemann", sortiment: "Türen, Platten, Massivholz", email: "", telefon: "", kundennr: "", shopUrl: "https://www.roggemann.de/shop/", shopArtikel: "" },
      { id: "seefelder", name: "Seefelder", sortiment: "Beschläge, Blum", email: "", telefon: "", kundennr: "", shopUrl: "https://www.seefelder.net/de_DE", shopArtikel: "" },
      { id: "wuerth", name: "Würth", sortiment: "Kleinmaterial, Befestigung", email: "", telefon: "", kundennr: "", shopUrl: "https://eshop.wuerth.de/", shopArtikel: "" },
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
    outlook: { clientId: "", tenantId: "", postfach: "", kategorien: false, teamLink: "", anmeldung: false, senden: false },
    termine: [],
    pinHash: "",
    lagerbuch: [],
    zeiten: [],
    ki: { schluessel: "", modell: "claude-sonnet-5-5", stil: "Du schreibst kurze, sachliche Leistungsbeschreibungen für Angebote einer Schreinerei. Zwei bis vier Sätze, Kunden werden gesiezt, keine Werbesprache, keine Preise." },
    meta: { letzteSicherung: null, erstellt: null, anfahrtUmgestellt: true },
  };
}
