import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as D from "../js/datev.js";
import { zipSchreiben, crc32 } from "../js/zipschreiben.js";

const JETZT = new Date(2026, 11, 10, 9, 30, 15, 42);

function grunddaten() {
  const datev = { ...D.datevStandard(), beraternummer: "29098", mandantennummer: "55003", diktatkuerzel: "SR" };
  return {
    datev,
    lieferanten: [
      { id: "kloepfer", name: "Klöpfer Holz", kreditor: "70001", aufwandskonto: "" },
      { id: "wuerth", name: "Würth", kreditor: "70002", aufwandskonto: "4985" },
      { id: "neu", name: "Neuer Lieferant", kreditor: "" },
    ],
    kunden: [{ id: "k1", nr: "10001", name: "Anna Müller", firma: "", strasse: "Hauptstr. 1", plz: "85540", ort: "Haar" },
      { id: "k2", nr: "10002", name: "", firma: "Bäckerei „Süß“ GmbH", strasse: "Weg 2", plz: "81669", ort: "München" }],
    belege: [],
    rechnungen: [],
  };
}
const beleg = (x) => ({ richtung: "eingang", art: "Rechnung", absender: "Klöpfer Holz", lieferantId: "kloepfer", zaehlt: false, pruefen: false, pruefGruende: [], ...x });
const rechnung = (x) => {
  const r = { art: "Rechnung", projektNr: "2026-007", betreff: "Einbauküche", kunde: { id: "k1", nr: "10001", name: "Anna Müller", firma: "" }, mwstSatz: 19, abzuege: [], storniert: false, stornoVon: "", leistungsdatum: x.datum, faelligAm: "2026-12-24", ...x };
  r.restNetto ??= Math.round((r.netto - r.abzuege.reduce((s, a) => s + a.netto, 0)) * 100) / 100;
  r.mwst ??= Math.round(r.restNetto * r.mwstSatz) / 100;
  r.brutto ??= Math.round((r.restNetto + r.mwst) * 100) / 100;
  return r;
};

/** CSV-Zeile in Felder zerlegen (DATEV-Quoting: "" im Text). */
function felder(zeile) {
  const aus = []; let f = "", q = false;
  for (let i = 0; i < zeile.length; i++) {
    const c = zeile[i];
    if (q) { if (c === '"') { if (zeile[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ";") { aus.push(f); f = ""; }
    else f += c;
  }
  aus.push(f);
  return aus;
}
const zeilenVon = (st) => st.text.split("\r\n").filter(Boolean);
const spalte = (name) => D.SPALTEN_BUCHUNG.indexOf(name);
const feld = (z, name) => felder(z)[spalte(name)];

test("Kopfzeile Feld für Feld", () => {
  const db = grunddaten();
  db.belege.push(beleg({ id: "b1", nummer: "R-1", datum: "2026-11-05", periode: "2026-11", netto: 100, ust: 19, brutto: 119, steuer: [{ satz: 19, netto: 100, ust: 19 }] }));
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  assert.deepEqual(st.fehler, []);
  const k = st.text.split("\r\n")[0].split(";");
  assert.equal(k.length, 31);
  const erwartet = ['"EXTF"', "700", "21", '"Buchungsstapel"', "13", "20261210093015042", "", '"SP"', '"Schreiner-Plattform"', '""',
    "29098", "55003", "20260101", "4", "20261101", "20261130", '"Eingangsrechnungen 11/2026"', '"SR"', "1", "0", "0", '"EUR"',
    "", '""', "", "", '"03"', "", "", '""', '""'];
  erwartet.forEach((w, i) => assert.equal(k[i], w, `Kopffeld ${i + 1}`));
  // Zeile 2 = Spaltenüberschriften
  assert.equal(st.text.split("\r\n")[1], D.SPALTEN_BUCHUNG.join(";"));
  assert.ok(st.text.endsWith("\r\n"));
  assert.equal(st.dateiname, "EXTF_Buchungsstapel_Eingang_20261101-20261130.csv");
});

test("Festschreibung, SKR04 und abweichendes Wirtschaftsjahr im Kopf", () => {
  const db = grunddaten();
  Object.assign(db.datev, { festschreibung: true, kontenrahmen: "SKR04", wjBeginn: "07-01" });
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  const k = st.text.split("\r\n")[0].split(";");
  assert.equal(k[12], "20260701");
  assert.equal(k[20], "1");
  assert.equal(k[26], '"04"');
});

test("Spaltenzahl jeder Zeile, Betragsformat mit Komma, gemischte Steuersätze", () => {
  const db = grunddaten();
  db.belege.push(beleg({ id: "b1", nummer: "R-2026/4711", datum: "2026-11-12", periode: "2026-11", netto: 1200.5, ust: 204.1, brutto: 1404.6, faelligAm: "2026-11-26",
    steuer: [{ satz: 19, netto: 1000.5, ust: 190.1 }, { satz: 7, netto: 200, ust: 14 }] }));
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  assert.deepEqual(st.fehler, []);
  const z = zeilenVon(st);
  assert.equal(z.length, 4);
  for (const zeile of z.slice(1)) assert.equal(felder(zeile).length, 125);
  assert.equal(felder(z[0]).length, 31);
  const [a, b] = z.slice(2);
  assert.equal(feld(a, "Umsatz (ohne Soll/Haben-Kz)"), "1190,60");
  assert.equal(feld(b, "Umsatz (ohne Soll/Haben-Kz)"), "214,00");
  assert.equal(feld(a, "Soll/Haben-Kennzeichen"), "H");
  assert.equal(feld(a, "Konto"), "70001");
  assert.equal(feld(a, "Gegenkonto (ohne BU-Schlüssel)"), "3400");
  assert.equal(feld(b, "Gegenkonto (ohne BU-Schlüssel)"), "3300");
  assert.equal(feld(a, "BU-Schlüssel"), ""); // Automatikkonto
  assert.equal(feld(a, "Belegdatum"), "1211");
  assert.equal(feld(a, "Belegfeld 1"), "R-2026/4711");
  assert.equal(feld(a, "Fälligkeit"), "26112026");
  assert.equal(feld(a, "Festschreibung"), "0");
  assert.match(feld(a, "Beleglink"), /^BEDI "[0-9a-f-]{36}"$/);
  assert.ok(a.includes('"BEDI ""'), "Anführungszeichen im Beleglink verdoppelt");
  assert.equal(st.buchungen.length, 2);
  assert.equal(st.buchungen[0].umsatz + st.buchungen[1].umsatz, 1404.6);
});

test("Nicht-Automatikkonto bekommt BU-Schlüssel, Automatikkonto mit falschem Satz ist Fehler", () => {
  const db = grunddaten();
  db.belege.push(beleg({ id: "w1", lieferantId: "wuerth", absender: "Würth", nummer: "W1", datum: "2026-11-03", netto: 50, ust: 9.5, brutto: 59.5, steuer: [{ satz: 19, netto: 50, ust: 9.5 }] }));
  db.belege.push(beleg({ id: "w2", lieferantId: "wuerth", absender: "Würth", nummer: "W2", datum: "2026-11-04", netto: 50, ust: 3.5, brutto: 53.5, steuer: [{ satz: 7, netto: 50, ust: 3.5 }] }));
  db.belege.push(beleg({ id: "k7", nummer: "K7", konto: "3400", datum: "2026-11-05", netto: 10, ust: 0.7, brutto: 10.7, steuer: [{ satz: 7, netto: 10, ust: 0.7 }] }));
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  const z = zeilenVon(st).slice(2);
  assert.equal(feld(z[0], "BU-Schlüssel"), "9");
  assert.equal(feld(z[1], "BU-Schlüssel"), "8");
  assert.equal(st.fehler.length, 1);
  assert.equal(st.fehler[0].belegId, "k7");
  assert.match(st.fehler[0].grund, /Automatikkonto für 19 %/);
});

test("Gutschrift mit umgekehrtem Kennzeichen", () => {
  const db = grunddaten();
  db.belege.push(beleg({ id: "g1", art: "Gutschrift", nummer: "GS-9", datum: "2026-11-20", netto: -100, ust: -19, brutto: -119, steuer: [{ satz: 19, netto: -100, ust: -19 }], faelligAm: "2026-12-01" }));
  db.belege.push(beleg({ id: "g2", art: "Gutschrift", nummer: "GS-10", datum: "2026-11-21", netto: 10, ust: 1.9, brutto: 11.9, steuer: [{ satz: 19, netto: 10, ust: 1.9 }] }));
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  assert.deepEqual(st.fehler, []);
  const z = zeilenVon(st).slice(2);
  assert.equal(feld(z[0], "Soll/Haben-Kennzeichen"), "S");
  assert.equal(feld(z[0], "Umsatz (ohne Soll/Haben-Kz)"), "119,00");
  assert.equal(feld(z[0], "Fälligkeit"), "");
  assert.equal(feld(z[1], "Soll/Haben-Kennzeichen"), "S", "positiv erfasste Gutschrift wird trotzdem als Gutschrift gebucht");
});

test("Sammelrechnung November mit Rechnungsdatum Dezember: Leistungsdatum gesetzt", () => {
  const db = grunddaten();
  db.belege.push(beleg({ id: "s1", nummer: "SR-11", datum: "2026-12-02", periode: "2026-11", leistungVon: "2026-11-01", leistungBis: "2026-11-30", netto: 500, ust: 95, brutto: 595, steuer: [{ satz: 19, netto: 500, ust: 95 }] }));
  db.belege.push(beleg({ id: "s2", nummer: "SR-12", datum: "2026-12-03", periode: "2026-12", netto: 10, ust: 1.9, brutto: 11.9, steuer: [{ satz: 19, netto: 10, ust: 1.9 }] }));
  // nach Belegdatum: im Dezember-Stapel mit Leistungsdatum 30.11.
  const dez = D.buchungsstapel(db, { von: "2026-12-01", bis: "2026-12-31", art: "eingang", nach: "belegdatum" }, JETZT);
  assert.deepEqual(dez.fehler, []);
  const z = zeilenVon(dez).slice(2);
  assert.equal(feld(z[0], "Belegdatum"), "0212");
  assert.equal(feld(z[0], "Leistungsdatum"), "30112026");
  assert.equal(feld(z[1], "Leistungsdatum"), "", "gleicher Monat: kein Leistungsdatum");
  // nach Periode im November: Rechnungsdatum liegt außerhalb → Fehler statt falscher Buchung (Standard)
  const nov = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang", nach: "periode" }, JETZT);
  assert.equal(nov.zeilen, 0);
  assert.equal(nov.fehler.length, 1);
  assert.match(nov.fehler[0].grund, /außerhalb des Stapelzeitraums/);
  // auf Wunsch: Belegdatum Periodenende, Rechnungsdatum als Beleginfo, mit Warnung
  db.datev.periodeAusserhalb = "periodenende";
  const nov2 = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang", nach: "periode" }, JETZT);
  const z2 = zeilenVon(nov2).slice(2);
  assert.equal(z2.length, 1);
  assert.equal(feld(z2[0], "Belegdatum"), "3011");
  assert.equal(feld(z2[0], "Beleginfo - Inhalt 2"), "02.12.2026");
  assert.ok(nov2.warnungen.some((w) => /Vorsteuer-Zeitpunkt/.test(w)));
});

test("Jahreswechsel: Stapel über das Wirtschaftsjahr ist Fehler mit Aufteilung", () => {
  const db = grunddaten();
  db.belege.push(beleg({ id: "j1", nummer: "J1", datum: "2026-12-30", netto: 10, ust: 1.9, brutto: 11.9, steuer: [{ satz: 19, netto: 10, ust: 1.9 }] }));
  db.belege.push(beleg({ id: "j2", nummer: "J2", datum: "2027-01-02", netto: 10, ust: 1.9, brutto: 11.9, steuer: [{ satz: 19, netto: 10, ust: 1.9 }] }));
  const st = D.buchungsstapel(db, { von: "2026-12-01", bis: "2027-01-31", art: "eingang" }, JETZT);
  assert.equal(st.text, "");
  assert.equal(st.fehler[0].belegId, null);
  assert.deepEqual(st.teile, [{ von: "2026-12-01", bis: "2026-12-31" }, { von: "2027-01-01", bis: "2027-01-31" }]);
  const jan = D.buchungsstapel(db, st.teile[1], JETZT);
  assert.equal(jan.text.split("\r\n")[0].split(";")[12], "20270101");
  assert.equal(jan.zeilen, 1);
  // abweichendes WJ
  db.datev.wjBeginn = "07-01";
  assert.deepEqual(D.stapelZeitraeume(db, "2026-05-01", "2026-08-15"), [{ von: "2026-05-01", bis: "2026-06-30" }, { von: "2026-07-01", bis: "2026-08-15" }]);
  assert.equal(D.stapelZeitraeume(db, "2026-07-01", "2026-09-30", { monatlich: true }).length, 3);
});

test("Umlaute und Sonderzeichen in Windows-1252, Semikolon und Anführungszeichen im Buchungstext", () => {
  const db = grunddaten();
  db.lieferanten[0].name = "Klöpfer";
  db.belege.push(beleg({ id: "u1", absender: 'Schäfer & Söhne; "Holz" – Ünal Łódź €', nummer: "Ü-12 3", datum: "2026-11-05", netto: 10, ust: 1.9, brutto: 11.9, steuer: [{ satz: 19, netto: 10, ust: 1.9 }] }));
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  assert.deepEqual(st.fehler, []);
  const z = zeilenVon(st)[2];
  assert.equal(felder(z).length, 125, "Semikolon im Text verschiebt keine Spalten");
  const text = feld(z, "Buchungstext");
  assert.ok(text.startsWith('Schäfer & Söhne; "Holz" – Ünal'), text);
  assert.equal(feld(z, "Belegfeld 1"), "-123", "unzulässige Zeichen entfernt");
  assert.ok(st.warnungen.some((w) => /Belegfeld 1/.test(w)));
  // Bytes: ä=0xE4, ö=0xF6, Ü=0xDC, €=0x80, –=0x96; Ł/ź → L/z mit Warnung
  const b = st.bytes;
  for (const x of [0xe4, 0xf6, 0xdc, 0x80, 0x96]) assert.ok(b.includes(x), `Byte ${x.toString(16)}`);
  assert.ok(!b.some((x) => x === 0xc3), "kein UTF-8");
  assert.ok(st.warnungen.some((w) => /Windows-1252/.test(w) && w.includes("Ł") && w.includes("ź")));
  assert.ok(D.cp1252Lesen(b).includes("Lódz €"));
  assert.equal(D.cp1252Lesen(b), st.text.replace(/[Łź]/g, (c) => ({ Ł: "L", ź: "z" })[c]));
  // eigenständige Kodierung
  const k = D.cp1252("€ „x“ ✓");
  assert.deepEqual([...k.bytes], [0x80, 0x20, 0x84, 0x78, 0x93, 0x20, 0x3f]);
  assert.deepEqual(k.ersetzt, ["✓"]);
});

test("Fehlender Kreditor, Prüfung, fehlende Nummer, Summenfehler → Fehler statt Zeile", () => {
  const db = grunddaten();
  const ok = { netto: 10, ust: 1.9, brutto: 11.9, steuer: [{ satz: 19, netto: 10, ust: 1.9 }] };
  db.belege.push(beleg({ id: "f1", lieferantId: "neu", nummer: "A1", datum: "2026-11-05", ...ok }));
  db.belege.push(beleg({ id: "f2", nummer: "A2", datum: "2026-11-05", pruefen: true, pruefGruende: ["IBAN abweichend"], ...ok }));
  db.belege.push(beleg({ id: "f3", nummer: "", datum: "2026-11-05", ...ok }));
  db.belege.push(beleg({ id: "f4", nummer: "A4", datum: "2026-11-05", netto: 10, ust: 1.9, brutto: 12.9, steuer: [{ satz: 19, netto: 10, ust: 1.9 }] }));
  db.belege.push(beleg({ id: "f5", nummer: "A5", datum: "2026-11-05", betrag: 11.9 })); // Altbeleg ohne Steueraufteilung
  db.belege.push(beleg({ id: "f6", nummer: "A6", datum: "2026-11-05", lieferantId: "x", kreditor: "123", ...ok }));
  db.belege.push(beleg({ id: "x1", art: "Lieferschein", nummer: "LS1", datum: "2026-11-05" }));
  db.belege.push(beleg({ id: "ok", nummer: "A7", datum: "2026-11-05", ...ok }));
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  const grund = Object.fromEntries(st.fehler.map((f) => [f.belegId, f.grund]));
  assert.match(grund.f1, /Kreditor fehlt/);
  assert.match(grund.f2, /Prüfung.*IBAN abweichend/);
  assert.match(grund.f3, /Belegnummer fehlt/);
  assert.match(grund.f4, /Summenfehler/);
  assert.match(grund.f5, /Steueraufteilung fehlt/);
  assert.match(grund.f6, /Kreditor 123 muss 5 Stellen/);
  assert.equal(grund.x1, undefined, "Lieferschein ist keine Buchung");
  assert.equal(st.zeilen, 1);
  assert.deepEqual(st.buchungen.map((b) => b.belegId), ["ok"]);
});

test("Ohne Berater-/Mandantennummer kein Stapel", () => {
  const db = grunddaten();
  db.datev.beraternummer = "";
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  assert.equal(st.text, "");
  assert.match(st.fehler[0].grund, /Beraternummer/);
});

test("Rundungsdifferenz bis 2 Cent wird mit Warnung ausgeglichen", () => {
  const db = grunddaten();
  db.belege.push(beleg({ id: "r1", nummer: "RD1", datum: "2026-11-05", netto: 30.01, ust: 3.99, brutto: 34.01, steuer: [{ satz: 19, netto: 10.01, ust: 1.9 }, { satz: 7, netto: 20, ust: 1.4 }] }));
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  // netto+ust je Satz = 33,31; Belegsumme ust 3,99 ≠ 3,30 → Fehler, nicht stiller Ausgleich
  assert.equal(st.zeilen, 0);
  const db2 = grunddaten();
  db2.belege.push(beleg({ id: "r2", nummer: "RD2", datum: "2026-11-05", netto: 30.01, ust: 3.3, brutto: 33.32, steuer: [{ satz: 19, netto: 10.01, ust: 1.9 }, { satz: 7, netto: 20, ust: 1.4 }] }));
  const st2 = D.buchungsstapel(db2, { von: "2026-11-01", bis: "2026-11-30", art: "eingang" }, JETZT);
  assert.deepEqual(st2.fehler, []);
  assert.equal(Math.round(st2.buchungen.reduce((s, b) => s + b.umsatz, 0) * 100), 3332);
  assert.ok(st2.warnungen.some((w) => /Rundungsdifferenz 0,01/.test(w)));
});

test("Ausgang: Rechnung, Abschlag, Schlussrechnung (Restbetrag), Storno", () => {
  const db = grunddaten();
  const ab = rechnung({ id: "a1", nr: "RE-2026-0001", art: "Abschlagsrechnung", datum: "2026-11-02", netto: 4000 });
  const schluss = rechnung({ id: "a2", nr: "RE-2026-0002", art: "Schlussrechnung", datum: "2026-11-20", leistungsdatum: "2026-10-28", netto: 10000, abzuege: [{ nr: "RE-2026-0001", datum: "2026-11-02", netto: 4000 }] });
  const r3 = rechnung({ id: "a3", nr: "RE-2026-0003", datum: "2026-11-21", netto: 100, mwstSatz: 7, kunde: { id: "k2", nr: "10002", firma: "Bäckerei „Süß“ GmbH" }, storniert: true });
  const storno = rechnung({ id: "a4", nr: "RE-2026-0004", art: "Stornorechnung", stornoVon: "RE-2026-0003", datum: "2026-11-22", netto: -100, restNetto: -100, mwst: -7, brutto: -107, mwstSatz: 7, kunde: r3.kunde });
  db.rechnungen.push(storno, r3, schluss, ab);
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "ausgang" }, JETZT);
  assert.deepEqual(st.fehler, []);
  const z = zeilenVon(st).slice(2);
  assert.equal(z.length, 4);
  const [za, zs, z3, z4] = z;
  assert.equal(feld(za, "Konto"), "10001");
  assert.equal(feld(za, "Gegenkonto (ohne BU-Schlüssel)"), "8400");
  assert.equal(feld(za, "Umsatz (ohne Soll/Haben-Kz)"), "4760,00");
  assert.equal(feld(za, "Soll/Haben-Kennzeichen"), "S");
  assert.match(feld(za, "Buchungstext"), /^Abschlag Anna Müller 2026-007/);
  // Schlussrechnung: nur der Restbetrag (6000 netto + 19 %)
  assert.equal(feld(zs, "Umsatz (ohne Soll/Haben-Kz)"), "7140,00");
  assert.equal(feld(zs, "Leistungsdatum"), "28102026");
  assert.equal(feld(z3, "Gegenkonto (ohne BU-Schlüssel)"), "8300");
  assert.equal(feld(z3, "Konto"), "10002");
  // Storno: umgekehrtes Kennzeichen, OP-Ausgleich über Original-Nummer
  assert.equal(feld(z4, "Soll/Haben-Kennzeichen"), "H");
  assert.equal(feld(z4, "Umsatz (ohne Soll/Haben-Kz)"), "107,00");
  assert.equal(feld(z4, "Belegfeld 1"), "RE-2026-0003");
  assert.equal(feld(z4, "Belegfeld 2"), "RE-2026-0004");
  assert.equal(feld(z4, "Fälligkeit"), "");
  assert.equal(feld(z4, "Generalumkehr (GU)"), "");
  assert.equal(st.dateiname, "EXTF_Buchungsstapel_Ausgang_20261101-20261130.csv");
  // Storno als Generalumkehr
  db.datev.stornoGeneralumkehr = true;
  const gu = zeilenVon(D.buchungsstapel(db, { von: "2026-11-22", bis: "2026-11-22", art: "ausgang" }, JETZT))[2];
  assert.equal(feld(gu, "Soll/Haben-Kennzeichen"), "S");
  assert.equal(feld(gu, "Generalumkehr (GU)"), "1");
});

test("Ausgang: Schlussrechnung im Anzahlungsverfahren", () => {
  const db = grunddaten();
  Object.assign(db.datev, { anzahlungskonten: { "19": "1718" }, automatikkonten: { ...db.datev.automatikkonten, "1718": 19 } });
  db.rechnungen.push(rechnung({ id: "a1", nr: "RE-1", art: "Abschlagsrechnung", datum: "2026-11-02", netto: 4000 }));
  db.rechnungen.push(rechnung({ id: "a2", nr: "RE-2", art: "Schlussrechnung", datum: "2026-11-20", netto: 10000, abzuege: [{ nr: "RE-1", netto: 4000 }] }));
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "ausgang" }, JETZT);
  assert.deepEqual(st.fehler, []);
  const z = zeilenVon(st).slice(2);
  assert.deepEqual(z.map((x) => [feld(x, "Gegenkonto (ohne BU-Schlüssel)"), feld(x, "Soll/Haben-Kennzeichen"), feld(x, "Umsatz (ohne Soll/Haben-Kz)")]),
    [["1718", "S", "4760,00"], ["8400", "S", "11900,00"], ["1718", "H", "4760,00"]]);
  // Debitor-Saldo = Summe der Rechnungsbeträge
  const saldo = st.buchungen.reduce((s, b) => s + (b.sh === "S" ? 1 : -1) * Math.round(b.umsatz * 100), 0);
  assert.equal(saldo, 476000 + 714000);
});

test("Ausgang: Kunde ohne passenden Debitor → Fehler", () => {
  const db = grunddaten();
  db.rechnungen.push(rechnung({ id: "a1", nr: "RE-1", datum: "2026-11-02", netto: 10, kunde: { id: "z", nr: "K-7", name: "X" } }));
  const st = D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "ausgang" }, JETZT);
  assert.equal(st.zeilen, 0);
  assert.match(st.fehler[0].grund, /Kein Debitor/);
  // eigenes Feld am Kunden hilft
  db.kunden.push({ id: "z", nr: "K-7", name: "X", debitor: "10500" });
  assert.equal(D.buchungsstapel(db, { von: "2026-11-01", bis: "2026-11-30", art: "ausgang" }, JETZT).zeilen, 1);
});

test("Beleglink-GUID ist stabil und eindeutig (UUID v5)", () => {
  const g = D.belegGuid("b-0123456789abcdef");
  assert.equal(g, D.belegGuid("b-0123456789abcdef"));
  assert.match(g, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(g, D.belegGuid("b-0123456789abcdeg"));
  assert.equal(D.belegGuid("x"), "51457c59-f6ad-5bd1-9620-22a8d1219aa9"); // = Python uuid.uuid5(NAMENSRAUM, "beleg:x")
  assert.equal(D.beleglink("x"), 'BEDI "51457c59-f6ad-5bd1-9620-22a8d1219aa9"');
});

test("Export merken und Warnung bei erneutem Export", () => {
  const db = grunddaten();
  db.belege.push(beleg({ id: "e1", nummer: "E1", datum: "2026-11-05", netto: 10, ust: 1.9, brutto: 11.9, steuer: [{ satz: 19, netto: 10, ust: 1.9 }] }));
  const opt = { von: "2026-11-01", bis: "2026-11-30", art: "eingang" };
  const st = D.buchungsstapel(db, opt, JETZT);
  assert.equal(st.warnungen.filter((w) => /bereits exportiert/.test(w)).length, 0);
  assert.equal(D.exportMerken(db, st, JETZT), 1);
  assert.equal(db.belege[0].datev[0].stapel, st.dateiname);
  const nochmal = D.buchungsstapel(db, opt, JETZT);
  assert.ok(nochmal.warnungen.some((w) => /E1: wurde bereits exportiert/.test(w)));
});

test("Personenkonten (Kategorie 16)", () => {
  const db = grunddaten();
  db.kunden.push({ id: "k3", nr: "abc", name: "Ohne Nummer" });
  const deb = D.personenkonten(db, "debitoren", JETZT);
  const z = deb.text.split("\r\n").filter(Boolean);
  const k = z[0].split(";");
  assert.deepEqual(k.slice(0, 5), ['"EXTF"', "700", "16", '"Debitoren/Kreditoren"', "5"]);
  assert.equal(k.length, 31);
  assert.equal(z.length, 4);
  assert.deepEqual(felder(z[2]).slice(0, 8), ["10001", "", "", "Müller", "Anna", "", "1", "Anna Müller"]);
  assert.equal(felder(z[3])[1], "Bäckerei „Süß“ GmbH");
  assert.equal(felder(z[3])[6], "2");
  assert.ok(z.slice(1).every((x) => felder(x).length === D.SPALTEN_PERSONEN.length));
  assert.equal(deb.fehler.length, 1);
  const kred = D.personenkonten(db, "kreditoren", JETZT);
  assert.equal(kred.zeilen, 2);
  assert.equal(D.kreditorVorschlag(db), "70003");
});

test("ZIP-Schreiber: CRC und Aufbau", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const zip = zipSchreiben([{ name: "a.txt", bytes: "hallo", zeit: new Date(2026, 10, 5, 12, 0, 0) }]);
  assert.equal(new DataView(zip.buffer).getUint32(0, true), 0x04034b50);
  assert.throws(() => zipSchreiben([{ name: "a", bytes: "1" }, { name: "a", bytes: "2" }]), /doppelt/);
});

function python() {
  try { execFileSync("python3", ["-c", "print(1)"], { stdio: "ignore" }); return true; } catch { return false; }
}

test("Belegpaket: Dateien, document.xml, fehlende Dateien, ZIP mit Python lesbar", { skip: !python() && "python3 fehlt" }, () => {
  const db = grunddaten();
  const ok = { netto: 10, ust: 1.9, brutto: 11.9, steuer: [{ satz: 19, netto: 10, ust: 1.9 }] };
  db.belege.push(beleg({ id: "p1", nummer: "RE 1/26", datum: "2026-11-05", datei: { name: "Rechnung März.pdf", typ: "application/pdf" }, ...ok }));
  db.belege.push(beleg({ id: "p2", nummer: "RE 1/26", absender: "Würth", lieferantId: "wuerth", datum: "2026-11-05", ...ok }));
  db.belege.push(beleg({ id: "p3", nummer: "X-3", datum: "2026-11-06", ...ok }));
  db.belege.push(beleg({ id: "p4", lieferantId: "neu", nummer: "X-4", datum: "2026-11-06", ...ok })); // Fehler: kein Kreditor
  const pdf = new TextEncoder().encode("%PDF-1.4\n% Beleg\n");
  const dateien = new Map([["p1", pdf], ["p2", pdf], ["p4", pdf]]);
  const opt = { von: "2026-11-01", bis: "2026-11-30", art: "eingang" };
  const paket = D.belegpaket(db, opt, dateien, JETZT);
  assert.deepEqual(paket.fehlend, [{ belegId: "p3", nummer: "X-3" }]);
  assert.equal(paket.fehler.length, 1);
  assert.ok(!paket.eintraege.some((e) => e.belegId === "p4"), "Beleg mit Fehler ohne Buchung → nicht im Paket");
  const mit = paket.eintraege.filter((e) => e.bytes);
  assert.equal(mit.length, 2);
  assert.equal(new Set(paket.eintraege.map((e) => e.name)).size, paket.eintraege.length);
  for (const e of paket.eintraege) assert.match(e.name, /^ER_\d{4}-\d{2}-\d{2}_[A-Za-z0-9_-]+_[0-9a-f]{8}\.pdf$/);
  // GUIDs stimmen mit dem Beleglink im Stapel überein
  const st = D.buchungsstapel(db, opt, JETZT);
  for (const e of paket.eintraege) {
    assert.equal(e.guid, D.belegGuid(e.belegId));
    assert.ok(st.text.includes(`BEDI ""${e.guid}""`));
    if (e.bytes) assert.ok(paket.documentXml.includes(`<document guid="${e.guid}" type="1">`) && paket.documentXml.includes(`name="${e.name}"`));
  }
  assert.match(paket.documentXml, /xmlns="http:\/\/xml\.datev\.de\/bedi\/tps\/document\/v06\.0"/);
  assert.match(paket.documentXml, /<date>2026-12-10T09:30:15<\/date>/);
  // ZIP bauen und mit Python prüfen
  const zip = zipSchreiben([...mit.map((e) => ({ name: e.name, bytes: e.bytes, zeit: JETZT })), { name: "document.xml", bytes: paket.documentXml, zeit: JETZT }, { name: "Prüfung/Umlaut ä.txt", bytes: "x" }]);
  const ordner = mkdtempSync(join(tmpdir(), "datev-"));
  try {
    const pfad = join(ordner, "belege.zip");
    writeFileSync(pfad, zip);
    const aus = execFileSync("python3", ["-I", "-c", `import sys, zipfile, json
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
import xml.dom.minidom
xml.dom.minidom.parseString(z.read("document.xml"))
print(json.dumps({"namen": z.namelist(), "zeit": list(z.infolist()[0].date_time), "inhalt": z.read(z.namelist()[0]).decode()}))`, pfad], { encoding: "utf8" });
    const j = JSON.parse(aus);
    assert.deepEqual(j.namen, [...mit.map((e) => e.name), "document.xml", "Prüfung/Umlaut ä.txt"]);
    assert.deepEqual(j.zeit, [2026, 12, 10, 9, 30, 14]);
    assert.equal(j.inhalt, "%PDF-1.4\n% Beleg\n");
  } finally { rmSync(ordner, { recursive: true, force: true }); }
});

test("datevStandard: nur Platzhalter, keine Zugangsdaten", () => {
  const s = D.datevStandard();
  assert.equal(s.beraternummer, "");
  assert.equal(s.mandantennummer, "");
  assert.ok(["SKR03", "SKR04"].includes(s.kontenrahmen));
  for (const k of ["wjBeginn", "sachkontenlaenge", "aufwandskonto", "erloeskonten", "automatikkonten", "buVorsteuer", "buUmsatzsteuer", "debitorStart", "kreditorStart", "festschreibung", "diktatkuerzel"]) assert.ok(k in s, k);
});
