// Testfälle für die E-Rechnung im Ausgang, gebaut mit denselben Funktionen wie in der App (rechnungBauen, stornoBauen).
// Node-Tests (erechnungAus.test.mjs) und pytest (apps/plattform/tests/test_erechnung.py) nutzen dieselben Fälle:
//   node app/tests/erechnung_faelle.mjs   → JSON { name: { format, xml, brutto, netto, ust, typ } } auf der Standardausgabe
import { standard } from "../js/standard.js";
import * as B from "../js/belege.js";
import { ciiXml, erechnungPruefen, erechnungSummen, TYPCODE } from "../js/erechnungAus.js";

const FIRMA = { name: "Muster Schreinerei GmbH", inhaber: "Geschäftsführer: Max Muster", strasse: "Werkstattweg 1", plz: "85540", ort: "Haar", telefon: "089 000000", email: "info@muster.example", ustid: "DE123456789", steuernr: "", bank: "Musterbank", iban: "DE02120300000000202051", bic: "BYLADEM1001" };
export const KUNDE = { id: "k1", nr: "10012", anrede: "Frau", name: "Erika Beispiel", firma: "Beispiel & Söhne <Bau> GmbH", strasse: "Rathausplatz 1", plz: "85540", ort: "Haar", email: "rechnung@beispiel.example", ustid: "DE999999999" };
export const BEHOERDE = { ...KUNDE, id: "k2", firma: "Gemeinde Beispielhausen", leitwegId: "991-01234-44", ustid: "" };
const POS = [{ titel: "Einbauschrank Eiche", beschreibung: "zweitürig, geölt", menge: 2, einzel: 1499.5, gesamt: 2999 }, { titel: "Montage", beschreibung: "", menge: 1, einzel: 480, gesamt: 480 }];
const projekt = { id: "p1", nr: "2026-012", titel: "Einbauschrank Flur" };

export function grundlage() {
  const db = standard();
  Object.assign(db.firma, FIRMA);
  db.kunden = [KUNDE, BEHOERDE];
  return db;
}
const bauen = (db, k) => B.rechnungBauen(db, { projekt, kunde: KUNDE, heute: "2026-12-01", leistungsdatum: "2026-11-28", ...k });

/** Alle Fälle: { name: { r, opt } }. */
export function faelle() {
  const db = grundlage();
  const normal = bauen(db, { id: "r1", nr: "RE-2026-0001", art: "Rechnung", daten: { netto: 3479, positionen: POS, abzuege: [] } });
  const abschlag = bauen(db, { id: "r2", nr: "RE-2026-0002", art: "Abschlagsrechnung", heute: "2026-10-01", leistungsdatum: "", daten: { netto: 1000, positionen: [{ titel: "1. Abschlag (30 %) auf den Auftrag „Einbauschrank Flur“", beschreibung: "gemäß Angebot AN-2026-0004", menge: 1, einzel: 1000, gesamt: 1000 }], abzuege: [] } });
  const abschlag2 = bauen(db, { id: "r3", nr: "RE-2026-0003", art: "Abschlagsrechnung", heute: "2026-11-01", leistungsdatum: "", daten: { netto: 500.55, positionen: [{ titel: "2. Abschlag", beschreibung: "", menge: 1, einzel: 500.55, gesamt: 500.55 }], abzuege: [] } });
  const schluss = bauen(db, { id: "r4", nr: "RE-2026-0004", art: "Schlussrechnung", daten: { netto: 3305.05, positionen: [...POS, { titel: "Nachlass 5 %", beschreibung: "", menge: 1, einzel: -173.95, gesamt: -173.95 }], abzuege: [abschlag, abschlag2].map((a) => ({ nr: a.nr, datum: a.datum, netto: a.netto })) } });
  const storno = B.stornoBauen(db, normal, { id: "r5", nr: "RE-2026-0005", heute: "2026-12-03" });
  // Kleinbeträge und Rundung: drei Positionen, deren Steuer einzeln anders rundet als in Summe
  const klein = bauen(db, { id: "r6", nr: "RE-2026-0006", art: "Rechnung", daten: { netto: 0.39, positionen: [{ titel: "Schraube", beschreibung: "", menge: 3, einzel: 0.03, gesamt: 0.09 }, { titel: "Dübel", beschreibung: "", menge: 1, einzel: 0.13, gesamt: 0.13 }, { titel: "Kantenrest", beschreibung: "", menge: 0.5, einzel: 0.34, gesamt: 0.17 }], abzuege: [] } });
  // Zwei Steuersätze: stellt die App selbst nicht aus (ein Satz je Rechnung); der Generator kann es über position.mwstSatz
  const zwei = { ...normal, id: "r7", nr: "RE-2026-0007", positionen: [{ ...POS[0], mwstSatz: 19 }, { titel: "Fachbuch Holzpflege", beschreibung: "", menge: 2, einzel: 20, gesamt: 40, mwstSatz: 7 }], netto: 3039, restNetto: 3039, mwst: 572.61, brutto: 3611.61 };
  const behoerde = { ...normal, id: "r8", nr: "RE-2026-0008", kunde: { ...BEHOERDE } };
  return {
    normal: { r: normal, opt: { format: "zugferd", kunde: KUNDE } },
    abschlag: { r: abschlag, opt: { format: "zugferd", kunde: KUNDE } },
    schluss: { r: schluss, opt: { format: "zugferd", kunde: KUNDE } },
    storno: { r: storno, opt: { format: "zugferd", kunde: KUNDE, ursprung: normal } },
    klein: { r: klein, opt: { format: "zugferd", kunde: KUNDE } },
    zweiSaetze: { r: zwei, opt: { format: "zugferd", kunde: KUNDE } },
    xrechnung: { r: behoerde, opt: { format: "xrechnung", kunde: BEHOERDE } },
    xrechnungSchluss: { r: { ...schluss, id: "r9", nr: "RE-2026-0009", kunde: { ...BEHOERDE } }, opt: { format: "xrechnung", kunde: BEHOERDE } },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const aus = {};
  for (const [name, { r, opt }] of Object.entries(faelle())) {
    const p = erechnungPruefen(r, opt), s = erechnungSummen(r);
    aus[name] = { format: opt.format, fehler: p.fehler, xml: p.fehler.length ? "" : ciiXml(r, opt), nr: r.nr, typ: TYPCODE[r.art], netto: s.netto, ust: s.ust, brutto: s.brutto, abzuege: s.abzuege };
  }
  process.stdout.write(JSON.stringify(aus));
}
