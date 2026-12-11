// Test-Hilfe Posteingang: Betrieb mit Stammdaten, Rechnungs-PDFs, Mails durch die ganze Kette schicken.
import { standard } from "../../js/standard.js";
import * as E from "../../js/eingang.js";
import { mailLesen, mailDatensatz } from "../../js/lesen.js";
import { pdfErzeugen, werkzeugeNode } from "./pdf.mjs";

export const HEUTE = "2026-12-10";

export function betrieb() {
  const db = standard();
  const L = (id) => db.lieferanten.find((l) => l.id === id);
  Object.assign(L("kloepfer"), { email: "rechnung@kloepfer.de", emails: ["kloepfer.de"], iban: "DE89370400440532013000", kreditor: "70001", aufwandskonto: "3400" });
  Object.assign(L("seefelder"), { email: "info@seefelder.net" });
  Object.assign(L("wuerth"), { email: "rechnung@wuerth.de", zahlart: "lastschrift" });
  Object.assign(L("roggemann"), { email: "buchhaltung@roggemann.de", rechnungMonatlich: true });
  const kunde = (id, name, email, firma = "") => ({ id, nr: id, anrede: "", name, firma, strasse: "", plz: "", ort: "Haar", telefon: "", email, notiz: "" });
  db.kunden = [kunde("k1", "Petra Meier", "petra.meier@gmx.de"), kunde("k2", "Hans Huber", "info@huber-bau.de", "Huber Bau GmbH")];
  db.projekte = [{ id: "pA", nr: "2026-001", titel: "Küche", kundeId: "k1", status: "Auftrag", erstellt: "2026-03-01", rabatt: 0, notizen: "", montageTermin: "", tags: [], positionen: [] }];
  db.rechnungen = [{ id: "r1", nr: "2026-0012", art: "Rechnung", datum: "2026-11-20", betreff: "Küche", projektId: "pA", kunde: { id: "k1", name: "Petra Meier" } }];
  return db;
}

/** Text einer Lieferantenrechnung (Zeilen; Zellen als Array). */
export function rechnungZeilen(f = {}) {
  const netto = f.netto ?? 500, satz = f.satz ?? 19, ust = f.ust ?? Math.round(netto * satz) / 100, brutto = f.brutto ?? Math.round((netto + ust) * 100) / 100;
  const geld = (n) => n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
  return [
    f.kopf ?? "Klöpfer Holz GmbH & Co. KG · Industriestraße 1 · 80000 München",
    "Schreinerei Anton Rauscher GmbH", "Gronsdorfer Str. 3-5", "85540 Haar",
    f.titel ?? "Rechnung",
    ["Rechnungsnummer", "Rechnungsdatum", "Kundennummer"],
    [f.nummer ?? "RE-2026-11873", f.datum ?? "02.12.2026", "K-4711"],
    ...(f.zeitraum === null ? [] : [f.zeitraum ?? "Leistungszeitraum: 01.11.2026 – 30.11.2026"]),
    ...(f.positionen ?? ["1  Spanplatte Weiß 19 mm   10 Platten   300,00", "2  ABS-Kante Weiß   200 lfm   200,00"]),
    ["Summe netto", "", "", geld(netto)],
    ["zzgl. " + satz + " % MwSt", "", "", geld(ust)],
    ["Rechnungsbetrag", "", "", geld(brutto)],
    f.zahlung ?? "Zahlbar innerhalb 30 Tagen netto, bei Zahlung innerhalb 10 Tagen 2 % Skonto.",
    f.bank ?? "IBAN DE89 3704 0044 0532 0130 00  BIC COBADEFFXXX  USt-IdNr. DE123456789",
    ...(f.extra ?? []),
  ];
}
export const pdf = (zeilen, opt) => pdfErzeugen(zeilen, opt);
export const textBytes = (s) => new TextEncoder().encode(s);

let zaehler = 0;
/**
 * Mail wie aus mimeLesen bauen und durch lesen.js schicken. f: { von, vonName, betreff, text, datum, mid, anhaenge:
 * [{ name, bytes, typ, inline, mail }], kopf, junk, id, anhangZahl, an }. Liefert { satz, gelesen }.
 */
export async function mail(f = {}, werkzeuge = werkzeugeNode()) {
  const m = {
    von: f.von ?? "rechnung@kloepfer.de", vonName: f.vonName ?? "Klöpfer Holz", an: f.an ?? ["kontakt@schreinereirauscher.de"], cc: [],
    betreff: f.betreff ?? "Ihre Rechnung", datum: f.datum ?? "2026-12-02T07:15:00.000Z", mid: f.mid ?? `m${++zaehler}@test`,
    antwortAuf: "", bezug: [], text: f.text ?? "Sehr geehrte Damen und Herren,\nanbei erhalten Sie Ihre Rechnung.", html: "",
    kopf: { references: [], listUnsubscribe: "", autoSubmitted: "", precedence: "", spamFlag: false, ...(f.kopf || {}) },
    anhaenge: (f.anhaenge || []).map((a) => ({ typ: a.typ ?? "application/octet-stream", inline: !!a.inline, groesse: a.bytes?.length ?? 0, ...a })), fehler: f.fehler || [],
  };
  const gelesen = await mailLesen(m, werkzeuge);
  const satz = await mailDatensatz(m, { quelle: "Outlook", postfach: "kontakt", id: f.id, junk: f.junk });
  if (f.anhangZahl !== undefined) satz.anhangZahl = f.anhangZahl;
  return { satz, gelesen };
}
/** Verarbeiten und übernehmen. */
export function verarbeiten(db, x, opt = {}) {
  const e = E.mailVerarbeiten(db, x.satz, x.gelesen, { zeit: "2026-12-10T09:00:00.000Z", heute: HEUTE, ...opt });
  E.ergebnisUebernehmen(db, e);
  return e;
}
