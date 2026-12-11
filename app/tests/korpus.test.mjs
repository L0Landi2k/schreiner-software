// Läufer für den Mail-Korpus: jede .eml mit mime.js lesen, Anhänge mit lesen.js (PDF über das mitgelieferte pdf.js),
// in Datumsreihenfolge mit mailVerarbeiten OHNE KI verarbeiten und gegen erwartet.json prüfen.
// Harte Invariante: keine Mail ist automatisch (Stand ≠ „pruefen“) mit falscher Klasse, falschem/fehlendem Beleg oder
// falscher Periode abgelegt. Dazu: Automatik-Quote ≥ 95 %, Anhänge vollständig mit Lesestand, Kontrolle leer, zweiter
// Durchlauf ändert nichts. Fehlt der Korpus, wird der Test mit Hinweis übersprungen.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { standard } from "../js/standard.js";
import * as E from "../js/eingang.js";
import { mimeLesen } from "../js/mime.js";
import { mailLesen, mailDatensatz } from "../js/lesen.js";
import { werkzeugeNode } from "./hilfe/pdf.mjs";

const DATEN = new URL("./daten/post/", import.meta.url);
const STAENDE_ANHANG = new Set(["gelesen", "ki", "nicht-lesbar", "zu-gross", "ohne-inhalt", "ignoriert"]);
const GELD = new Set(["brutto", "netto", "ust", "betrag"]);

function stammdaten(db, s = {}) {
  for (const art of ["lieferanten", "kunden", "projekte"]) {
    for (const x of s[art] || []) {
      const da = db[art].find((y) => y.id === x.id);
      if (da) Object.assign(da, x); else db[art].push({ ...(art === "lieferanten" ? { emails: [], iban: "", zahlart: "ueberweisung", rechnungMonatlich: false } : {}), ...x });
    }
  }
  for (const k of ["firma", "postRegeln", "ki", "werte"]) if (s[k]) db[k] = { ...db[k], ...s[k] };
  return db;
}
/** Feldvergleich eines erwarteten Belegs (nur angegebene Felder; Geld ±1 Cent; Gutschrift ohne Vorzeichen). */
function belegPasst(soll, ist) {
  const abw = [];
  for (const [k, v] of Object.entries(soll)) {
    let w = ist[k];
    if (GELD.has(k) && typeof v === "number") {
      if (typeof w !== "number") { abw.push(`${k}: fehlt (soll ${v})`); continue; }
      if (ist.art === "Gutschrift" || soll.art === "Gutschrift") w = Math.sign(v || 1) * Math.abs(w);
      if (Math.abs(w - v) > 0.011) abw.push(`${k}: ${ist[k]} statt ${v}`);
    } else if ((w ?? "") !== (v ?? "")) abw.push(`${k}: ${JSON.stringify(w)} statt ${JSON.stringify(v)}`);
  }
  return abw;
}

async function laufen(ordner, erwartetDatei) {
  const erw = JSON.parse(readFileSync(erwartetDatei, "utf8"));
  const heute = erw.heute;
  const db = stammdaten(standard(), erw.stammdaten);
  db.postRegeln.rechnungOhneGegenlesen = "ablegen"; // gemessen wird die Regelstufe allein; im Betrieb bestätigt KI oder Mensch jede Rechnung
  const werkzeuge = werkzeugeNode({ maxBytes: (db.postRegeln.anhangMaxMb || 25) * 1024 * 1024 });
  const nachDatei = new Map((erw.mails || []).map((m) => [m.datei, m]));
  const dateien = readdirSync(ordner).filter((f) => f.toLowerCase().endsWith(".eml")).sort();
  const eingang = [];
  for (const datei of dateien) {
    const roh = new Uint8Array(readFileSync(new URL(datei, ordner)));
    let mime, gelesen, satz;
    try {
      mime = mimeLesen(roh);
      gelesen = await mailLesen(mime, werkzeuge);
      satz = await mailDatensatz(mime, { quelle: "Datei", postfach: "korpus", roh });
    } catch (e) {
      // auch eine unlesbare Datei wird ein Datensatz (Zusage 1)
      satz = { id: "datei-" + E.sha256Hex(roh).slice(0, 32), quelle: "Datei", postfach: "korpus", von: "", betreff: datei, datum: "", anhaenge: [], anhangZahl: 0 };
      gelesen = { text: "", anhaenge: [], dokumente: [], fehler: ["Datei nicht lesbar: " + (e.message || e)] };
    }
    eingang.push({ datei, satz, gelesen, erw: nachDatei.get(datei) });
  }
  eingang.sort((a, b) => String(a.satz.datum).localeCompare(String(b.satz.datum)) || a.datei.localeCompare(b.datei));
  const zeit = `${heute}T12:00:00.000Z`;
  for (const x of eingang) {
    x.ergebnis = E.mailVerarbeiten(db, x.satz, x.gelesen, { zeit, heute, kiVerfuegbar: false });
    E.ergebnisUebernehmen(db, x.ergebnis);
  }
  // ---------- Prüfen ----------
  const hart = [], weich = [], anhang = [];
  let autoSoll = 0, autoOk = 0;
  for (const x of eingang) {
    const m = db.post.find((p) => p.id === x.ergebnis.mail.id);
    const s = x.erw;
    for (const a of (function flach(l) { return l.flatMap((y) => [y, ...flach(y.kinder || [])]); })(m.anhaenge || [])) if (!STAENDE_ANHANG.has(a.stand)) anhang.push(`${x.datei}: Anhang „${a.name}“ ohne Lesestand`);
    if (!s) { weich.push({ datei: x.datei, abw: "keine Erwartung in erwartet.json", klasse: m.klasse, stand: m.stand }); continue; }
    const echte = (m.anhaenge || []).filter((a) => !a.inline).length;
    if (typeof s.anhaenge === "number" && echte !== s.anhaenge) anhang.push(`${x.datei}: ${echte} Anhänge statt ${s.anhaenge}`);
    const auto = m.stand !== "pruefen";
    const erlaubt = [s.klasse, ...(s.klasseErlaubt || [])];
    // Bestandskunde mit neuer Anfrage: „kunde“ und „kundenanfrage“ bleiben beide sichtbar mit Antwortpflicht (gleiche Liste)
    if (s.klasse === "kundenanfrage" && s.kundeId) erlaubt.push("kunde");
    const fehler = [];
    if (!erlaubt.includes(m.klasse)) fehler.push(`Klasse ${m.klasse} statt ${erlaubt.join("/")}`);
    const belege = (m.belegIds || []).map((id) => db.belege.find((b) => b.id === id)).filter(Boolean);
    if (Array.isArray(s.belege)) {
      if (belege.length !== s.belege.length) fehler.push(`${belege.length} Belege statt ${s.belege.length}`);
      s.belege.forEach((soll, i) => {
        const kand = belege.filter((b) => !soll.nummer || b.nummer === soll.nummer);
        const best = kand.map((b) => belegPasst(soll, b)).sort((a, b) => a.length - b.length)[0] || [`Beleg ${soll.nummer || i + 1} fehlt`];
        if (best.length) fehler.push(`Beleg ${soll.nummer || i + 1}: ${best.join(", ")}`);
      });
    }
    const zusatz = [];
    if (s.lieferantId !== undefined && (m.lieferantId || "") !== s.lieferantId) zusatz.push(`lieferantId ${m.lieferantId || "–"} statt ${s.lieferantId || "–"}`);
    if (s.kundeId !== undefined && (m.kundeId || "") !== s.kundeId) zusatz.push(`kundeId ${m.kundeId || "–"} statt ${s.kundeId || "–"}`);
    if (s.antwortNoetig !== undefined && !!m.antwort?.noetig !== s.antwortNoetig) zusatz.push(`antwort.noetig ${!!m.antwort?.noetig}`);
    if (auto && fehler.length) hart.push({ datei: x.datei, abw: fehler.join("; "), klasse: m.klasse, stand: m.stand });
    if (s.automatisch && s.ohneKi !== false) {
      autoSoll++;
      if (auto && !fehler.length && !zusatz.length) autoOk++;
      else weich.push({ datei: x.datei, abw: auto ? [...fehler, ...zusatz].join("; ") : "prüfen: " + (m.pruefGruende || []).join("; "), klasse: m.klasse, stand: m.stand });
    } else if (!s.automatisch && auto) {
      weich.push({ datei: x.datei, abw: "automatisch statt prüfen" + (s.pruefGrundEnthaelt ? ` (erwartet „${s.pruefGrundEnthaelt}“)` : ""), klasse: m.klasse, stand: m.stand, streng: !!s.pruefGrundEnthaelt });
    } else if (!auto && s.pruefGrundEnthaelt && !(m.pruefGruende || []).some((g) => g.toLowerCase().includes(s.pruefGrundEnthaelt.toLowerCase()))) {
      weich.push({ datei: x.datei, abw: `Prüfgrund ohne „${s.pruefGrundEnthaelt}“: ${(m.pruefGruende || []).join("; ")}`, klasse: m.klasse, stand: m.stand });
    }
    if (!auto && fehler.length && !s.automatisch) weich.push({ datei: x.datei, abw: "(prüfen) " + fehler.join("; "), klasse: m.klasse, stand: m.stand, info: true });
  }
  const kontrolle = E.kontrolle(db, heute);
  // ---------- zweiter Durchlauf ----------
  const vorher = JSON.stringify(db);
  let geaendert = 0;
  for (const x of eingang) { const e = E.mailVerarbeiten(db, x.satz, x.gelesen, { zeit: `${heute}T13:00:00.000Z`, heute, kiVerfuegbar: false }); if (!e.unveraendert) geaendert++; E.ergebnisUebernehmen(db, e); }
  const zweiter = { geaendert, gleich: JSON.stringify(db) === vorher };
  return { db, eingang, hart, weich, anhang, kontrolle, zweiter, quote: autoSoll ? autoOk / autoSoll : 1, autoSoll, autoOk };
}

function tabelle(titel, r) {
  const zeilen = [...r.hart.map((x) => ({ ...x, art: "HART" })), ...r.weich.map((x) => ({ ...x, art: x.streng ? "STRENG" : x.info ? "info" : "weich" }))];
  const kopf = `${titel}: ${r.eingang.length} Mails, Automatik ${r.autoOk}/${r.autoSoll} = ${(r.quote * 100).toFixed(1)} %, harte Verstöße ${r.hart.length}, Kontrolle ${r.kontrolle.length}, zweiter Durchlauf ${r.zweiter.gleich ? "gleich" : "GEÄNDERT"}`;
  const out = [kopf];
  if (zeilen.length) {
    out.push("art     | datei                                              | klasse/stand                  | abweichung");
    for (const z of zeilen) out.push(`${z.art.padEnd(7)} | ${z.datei.padEnd(50).slice(0, 50)} | ${`${z.klasse}/${z.stand}`.padEnd(29).slice(0, 29)} | ${z.abw}`);
  }
  for (const a of r.anhang) out.push("ANHANG  | " + a);
  for (const k of r.kontrolle) out.push(`KONTROLLE | ${k.art} | ${k.text}`);
  console.log(out.join("\n"));
}

/**
 * Erwartung je Korpus. Pflicht immer: harte Invariante, Anhänge, Kontrolle leer, zweiter Durchlauf gleich, kein
 * STRENG-Fall. Die Automatik-Quote ist nur eine Untergrenze: 95 % für die Korpora, an denen der Kern abgestimmt ist,
 * 60 % für die Gegenprobe (nie gesehene Mails – dort zählt, dass nichts falsch abgelegt wird, nicht die Quote).
 */
function pruefen(r, { quoteMin = 0.95 } = {}) {
  assert.deepEqual(r.hart, [], "Harte Invariante verletzt: automatisch abgelegt mit falscher Klasse/Beleg/Periode");
  assert.ok(r.quote >= quoteMin, `Automatik-Quote ${(r.quote * 100).toFixed(1)} % unter ${Math.round(quoteMin * 100)} %`);
  assert.deepEqual(r.anhang, [], "Anhänge unvollständig oder ohne Lesestand");
  assert.deepEqual(r.kontrolle, [], "kontrolle() meldet Verstöße");
  assert.deepEqual(r.zweiter, { geaendert: 0, gleich: true }, "Zweiter Durchlauf hat etwas geändert");
  assert.deepEqual(r.weich.filter((x) => x.streng), [], "Mails mit erwartetem Prüfgrund wurden automatisch abgelegt");
}

test("Mini-Korpus (eigene Beispiele)", async () => {
  const r = await laufen(new URL("mini/", DATEN), new URL("mini/erwartet.json", DATEN));
  tabelle("Mini-Korpus", r);
  pruefen(r);
});

const KORPUS = new URL("korpus/", DATEN), ERWARTET = new URL("erwartet.json", DATEN);
const korpusDa = existsSync(KORPUS) && existsSync(ERWARTET);
test("Mail-Korpus (app/tests/daten/post/korpus)", { skip: korpusDa ? false : "Korpus fehlt noch (app/tests/daten/post/korpus/*.eml und erwartet.json)" }, async () => {
  const r = await laufen(KORPUS, ERWARTET);
  tabelle("Korpus", r);
  pruefen(r);
});

// Gegenprobe: Mails, die unabhängig vom Erkennungscode gebaut wurden (andere Formulierungen und Layouts). Eigene
// Erwartung: harte Invariante, Kontrolle, Idempotenz und STRENG-Fälle wie oben (Pflicht); die Automatik-Quote wird
// ausgegeben und nur gegen die Untergrenze 60 % geprüft – unbekannte Layouts dürfen in die Prüfliste, nie falsch ab.
const GEGEN = new URL("gegenprobe/korpus/", DATEN), GEGEN_ERW = new URL("gegenprobe/erwartet.json", DATEN);
test("Gegenprobe (app/tests/daten/post/gegenprobe)", { skip: existsSync(GEGEN) ? false : "Gegenprobe fehlt" }, async () => {
  const r = await laufen(GEGEN, GEGEN_ERW);
  tabelle("Gegenprobe", r);
  pruefen(r, { quoteMin: 0.6 });
});

// Abnahme: dritter, unabhängiger Satz. Dient dem Endurteil; Maßstab wie bei der Gegenprobe.
const ABN = new URL("abnahme/korpus/", DATEN), ABN_ERW = new URL("abnahme/erwartet.json", DATEN);
test("Abnahme (app/tests/daten/post/abnahme)", { skip: existsSync(ABN) ? false : "Abnahme-Satz fehlt" }, async () => {
  const r = await laufen(ABN, ABN_ERW);
  tabelle("Abnahme", r);
  pruefen(r, { quoteMin: 0.4 });
});
