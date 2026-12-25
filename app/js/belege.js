// Belege festschreiben: Was auf einem gesendeten Angebot oder einer Rechnung stand, bleibt so stehen.
// Reine Funktionen ohne Oberfläche (Tests in app/tests/belege.test.mjs):
// - Firmendaten und Texte als Stand zum Beleg (firmaStand, rechnungTexte), Zeilen für Briefkopf und Fußzeile
// - Angebot als festgehaltene Fassung (angebotFassung) und Vergleich mit der laufenden Kalkulation
// - Rechnungen: Abschlag, Schlussrechnung, Storno (rechnungBauen, abschlagDaten, schlussDaten, stornoBauen)
// - Pflichtangaben und Eingabegrenzen
import { zahl, projektRechnen } from "./rechnen.js";
import { anredeText } from "./textbausteine.js";
import { belegPositionen } from "./angebot.js";
import { skontoFuerRechnung, skontoZeile } from "./zahlungen.js";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const sauber = (v) => (v === undefined || v === null ? "" : String(v).trim());
const tagPlus = (iso, tage) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + zahl(tage)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const tagDeutsch = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join(".") : "");

// ---------- Firma ----------
export const FIRMA_FELDER = ["name", "zusatz", "inhaber", "strasse", "plz", "ort", "telefon", "fax", "email", "web", "ustid", "steuernr", "register", "kammer", "bank", "iban", "bic"];

/** Kurze Kennung eines hochgeladenen Logos (Daten-Adresse), damit der Beleg auf genau dieses Logo verweist. */
export function logoKennung(daten) {
  const t = String(daten || "");
  let a = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) a = Math.imul(a ^ t.charCodeAt(i), 0x01000193);
  return t.length.toString(36) + "-" + (a >>> 0).toString(36);
}
/**
 * Firmendaten, wie sie auf dem Beleg stehen (Kopie aller gedruckten Felder). Das Logo wird als Verweis festgehalten:
 * eine Adresse (logoUrl) direkt, ein hochgeladenes Logo über seine Kennung, damit die Teamdatei klein bleibt.
 */
export function firmaStand(firma) {
  const f = firma || {}, aus = {};
  for (const k of FIRMA_FELDER) aus[k] = sauber(f[k]);
  if (sauber(f.logo)) aus.logo = { art: "upload", kennung: logoKennung(f.logo) };
  else if (sauber(f.logoUrl)) aus.logo = { art: "url", url: sauber(f.logoUrl) };
  return aus;
}
/** Bild-Adresse des Logos zu einem festgehaltenen Stand: nur, wenn es noch dasselbe Logo ist (sonst ""). */
export function logoZuStand(stand, firma) {
  const l = stand?.logo;
  if (!l) return "";
  if (l.art === "url") return l.url || "";
  return sauber(firma?.logo) && logoKennung(firma.logo) === l.kennung ? firma.logo : "";
}
/** Pflichtangaben für Rechnungen (§ 14 UStG und zum Bezahlen): Liste dessen, was fehlt. */
export function firmaFehlt(firma) {
  const f = firma || {}, fehlt = [];
  if (!sauber(f.name)) fehlt.push("Firmenname");
  if (!sauber(f.strasse) || !sauber(f.plz) || !sauber(f.ort)) fehlt.push("Anschrift");
  if (!sauber(f.steuernr) && !sauber(f.ustid)) fehlt.push("Steuernummer oder USt-IdNr.");
  if (!sauber(f.iban)) fehlt.push("Bankverbindung (IBAN)");
  return fehlt;
}
const verbinde = (teile, trenner) => teile.map(sauber).filter(Boolean).join(trenner);
/** Zeilen für Briefkopf, Absenderzeile und die drei Spalten der Fußzeile: leere Felder fallen ganz weg. */
export function firmaZeilen(firma) {
  const f = firma || {};
  const ort = verbinde([f.plz, f.ort], " ");
  const mit = (vor, wert) => (sauber(wert) ? vor + sauber(wert) : "");
  return {
    name: sauber(f.name),
    kopf: [sauber(f.zusatz), verbinde([f.strasse, ort], " · "), mit("Tel. ", f.telefon), sauber(f.email)].filter(Boolean),
    absender: verbinde([f.name, f.strasse, ort], " · "),
    fuss: [
      [sauber(f.strasse), ort, sauber(f.inhaber)].filter(Boolean),
      [mit("Tel. ", f.telefon), mit("Fax ", f.fax), sauber(f.email), sauber(f.web)].filter(Boolean),
      [sauber(f.register), mit("USt-IdNr. ", f.ustid), mit("St.-Nr. ", f.steuernr), sauber(f.iban) ? verbinde([f.bank, "IBAN " + sauber(f.iban), mit("BIC ", f.bic)], " · ") : ""].filter(Boolean),
    ],
  };
}

// ---------- Texte ----------
/** Platzhalter der Belegtexte füllen: {zahlungsziel}, {gueltig}, {faellig}. Leere Werte hinterlassen kein „undefined“. */
export function textFuellen(text, werte = {}) {
  return sauber(text).replaceAll("{zahlungsziel}", sauber(werte.zahlungsziel)).replaceAll("{gueltig}", sauber(werte.gueltig)).replaceAll("{faellig}", sauber(werte.faellig));
}
/** Texte einer Rechnung, fertig gefüllt (stehen danach unveränderlich an der Rechnung). */
export function rechnungTexte(db, r) {
  const t = db.texte || {}, w = { zahlungsziel: db.werte?.zahlungszielTage, gueltig: db.werte?.angebotGueltigTage, faellig: tagDeutsch(r.faelligAm) };
  return { einleitung: textFuellen(t.rechnungEinleitung, w), hinweis: textFuellen(t.rechnungHinweis, w), schluss: textFuellen(t.rechnungSchluss, w), gruss: sauber(t.gruss) };
}
export const STORNO_EINLEITUNG = "hiermit stornieren wir die oben genannte Rechnung:";
export const ABSCHLAG_HINWEIS = "Abschlag auf noch zu erbringende Leistung.";

// ---------- Angebot ----------
/**
 * Das Angebot, wie es jetzt gedruckt würde: Positionen mit Menge, Einzel- und Gesamtpreis, Summen, Texte, Firma
 * und Kunde. Als festgehaltene Fassung (p.angebotFassungen) reicht es, um das PDF jederzeit wieder zu erzeugen.
 * opt: { heute, nachtrag (nur Nachtrags-Positionen), id, wie }
 */
export function angebotFassung(db, p, kunde, opt = {}) {
  const nachtrag = !!opt.nachtrag;
  const e = projektRechnen(db, nachtrag ? { ...p, positionen: (p.positionen || []).filter((x) => x.nachtrag) } : p);
  const datum = p.angebotDatum || opt.heute || "";
  const w = { zahlungsziel: db.werte.zahlungszielTage, gueltig: db.werte.angebotGueltigTage, faellig: "" };
  const t = db.texte || {};
  const auftragTag = tagDeutsch(p.auftragStand?.datum);
  // Alternativ- und Bedarfspositionen stehen mit Preis und Kennzeichnung im Angebot, aber in keiner Summe
  const beleg = belegPositionen(e);
  const eigen = p.angebotTexte || {}; // Vor- und Nachtext nur für dieses Angebot (sonst die Texte aus den Einstellungen)
  const aus = {
    art: nachtrag ? "Nachtragsangebot" : "Angebot", nr: sauber(p.angebotNr) + (nachtrag && p.angebotNr ? "-N" : ""), datum,
    gueltigBis: datum ? tagPlus(datum, db.werte.angebotGueltigTage) : "", projektNr: sauber(p.nr), betreff: sauber(p.betreff) || sauber(p.titel),
    kunde: kunde ? JSON.parse(JSON.stringify(kunde)) : null,
    positionen: beleg.positionen,
    summe: e.summe, rabattProzent: e.rabatt > 0 ? e.rabattProzent : 0, rabatt: e.rabatt, netto: e.netto, mwstSatz: zahl(db.werte.mwst), mwst: e.mwst, brutto: e.brutto,
    texte: {
      anrede: anredeText(kunde),
      // Nachtragsangebot: eine Einleitung mit Bezug auf den Auftrag statt „vielen Dank für Ihre Anfrage“
      einleitung: nachtrag ? `zu unserem Auftrag${auftragTag ? " vom " + auftragTag : ""} bieten wir Ihnen folgende zusätzliche bzw. geänderte Leistungen an:` : textFuellen(sauber(eigen.einleitung) || t.angebotEinleitung, w),
      zahlung: textFuellen(t.zahlung, w), hinweis: textFuellen(t.hinweis, w), schluss: textFuellen(sauber(eigen.schluss) || t.angebotSchluss, w), gruss: sauber(t.gruss),
    },
    firma: firmaStand(db.firma),
  };
  if (beleg.abschnitte.length) aus.abschnitte = beleg.abschnitte;
  if (opt.id) Object.assign(aus, { id: opt.id, gesendet: opt.heute || "", wie: sauber(opt.wie) });
  return aus;
}
/** Die zuletzt gesendete Fassung eines Angebots (oder null). */
export function letzteFassung(p) { const l = p?.angebotFassungen; return Array.isArray(l) && l.length ? l[l.length - 1] : null; }
// Reihenfolge, Nummern und Abschnitte zählen nicht: Reines Umsortieren oder Gliedern ist keine Abweichung
const posKurz = (l) => JSON.stringify((l || []).map((x) => JSON.stringify(x.kenn ? [x.titel, x.beschreibung, x.menge, x.einzel, x.gesamt, x.kenn] : [x.titel, x.beschreibung, x.menge, x.einzel, x.gesamt])).sort());
/**
 * Weicht die laufende Kalkulation vom gesendeten Angebot ab? Verglichen werden Positionen (Text, Menge, Preise),
 * Nachlass und Summe; `betrag` ist der Unterschied brutto (neu minus gesendet).
 */
export function angebotAbweichung(fassung, jetzt) {
  if (!fassung || !jetzt) return { abweichend: false, betrag: 0 };
  const abweichend = posKurz(fassung.positionen) !== posKurz(jetzt.positionen) || Math.abs(zahl(fassung.brutto) - zahl(jetzt.brutto)) >= 0.005 || zahl(fassung.rabattProzent) !== zahl(jetzt.rabattProzent);
  return { abweichend, betrag: r2(zahl(jetzt.brutto) - zahl(fassung.brutto)) };
}

// ---------- Rechnungen ----------
/**
 * Rechnung fertig rechnen und festschreiben: Kunde, Firma, Texte und Zahlungsziel stehen als Kopie an der Rechnung.
 * k: { id, nr, art, projekt, kunde, heute, leistungsdatum, daten: { netto, positionen, abzuege } }
 */
export function rechnungBauen(db, k) {
  const p = k.projekt || {}, tage = zahl(db.werte.zahlungszielTage);
  const r = {
    id: k.id, nr: k.nr, art: k.art, projektId: p.id || "", projektNr: sauber(p.nr), betreff: sauber(p.betreff) || sauber(p.titel), angebotNr: sauber(p.angebotNr),
    datum: k.heute, leistungsdatum: k.art === "Abschlagsrechnung" ? "" : k.leistungsdatum || k.heute, faelligAm: tagPlus(k.heute, tage), bezahltAm: "", storniert: false, stornoVon: "",
    kunde: k.kunde ? JSON.parse(JSON.stringify(k.kunde)) : null, mwstSatz: zahl(db.werte.mwst), abzuege: [], ...k.daten,
  };
  r.restNetto = r2(r.netto - r.abzuege.reduce((s, a) => s + a.netto, 0));
  r.mwst = r2((r.restNetto * r.mwstSatz) / 100);
  r.brutto = r2(r.restNetto + r.mwst);
  r.zahlungszielTage = tage;
  // Skonto (nur wenn in den Regeln ein Satz steht): Satz und Frist stehen fest an der Rechnung
  const skonto = k.art === "Stornorechnung" ? null : skontoFuerRechnung(db.regeln);
  if (skonto) r.skonto = skonto;
  r.firma = firmaStand(db.firma);
  r.texte = rechnungTexte(db, r);
  return r;
}
/** Abschlagsrechnung: Betrag und Position, oder `fehler` (Text für die Meldung). */
export function abschlagDaten(p, netto, prozent, bisherige, f) {
  prozent = zahl(prozent);
  if (!netto || prozent <= 0 || prozent > 100) return { fehler: "Bitte Kalkulation und Prozentsatz prüfen." };
  const betrag = r2((netto * prozent) / 100);
  const bisher = r2((bisherige || []).reduce((s, a) => s + a.netto, 0));
  if (r2(bisher + betrag) > netto) return { fehler: `Mit diesem Abschlag wäre mehr berechnet als die Auftragssumme (bisher ${f.euro(bisher)} von ${f.euro(netto)} netto).` };
  const n = (bisherige || []).length + 1, was = sauber(p.betreff) || sauber(p.titel);
  return { betrag, daten: { netto: betrag, positionen: [{ titel: `${n}. Abschlag (${f.fmt(prozent)} %) auf den Auftrag „${was}“`, beschreibung: p.angebotNr ? `gemäß Angebot ${p.angebotNr}, Auftragssumme ${f.euro(netto)} netto` : `Auftragssumme ${f.euro(netto)} netto`, menge: 1, einzel: betrag, gesamt: betrag }] } };
}
/** Schlussrechnung (oder Rechnung über alles): Positionen aus der Kalkulation, Nachlass, Abzug der Abschläge. */
export function schlussDaten(p, e, abschlaege, f) {
  const ab = abschlaege || [];
  if (!e.netto) return { fehler: "Die Kalkulation enthält noch keine Positionen." };
  if (r2(ab.reduce((s, a) => s + a.netto, 0)) > e.netto) return { fehler: "Die Abschläge sind höher als die Auftragssumme. Bitte zuerst einen Abschlag stornieren oder die Kalkulation prüfen." };
  // Nur was zählt: Alternativ- und Bedarfspositionen, die nicht beauftragt wurden, stehen in keiner Rechnung
  const beleg = e.alle ? belegPositionen(e, { nurZaehlend: true }) : { positionen: e.positionen.map((x) => ({ titel: x.position.titel, beschreibung: x.position.beschreibung, menge: x.menge ?? x.stueck, einzel: x.einzel, gesamt: x.gesamt })), abschnitte: [] };
  const positionen = beleg.positionen;
  if (e.rabatt > 0) positionen.push({ titel: `Nachlass ${f.fmt(e.rabattProzent ?? p.rabatt)} %`, beschreibung: "", menge: 1, einzel: -e.rabatt, gesamt: -e.rabatt });
  const daten = { netto: e.netto, positionen, abzuege: ab.map((a) => ({ nr: a.nr, datum: a.datum, netto: a.netto })) };
  if (beleg.abschnitte.length) daten.abschnitte = beleg.abschnitte;
  return { art: ab.length ? "Schlussrechnung" : "Rechnung", daten };
}
/** Stornorechnung zu einer Rechnung: gleiche Positionen mit umgekehrtem Vorzeichen, Firma vom Tag des Stornos. */
export function stornoBauen(db, r, k) {
  const s = {
    ...JSON.parse(JSON.stringify(r)), id: k.id, nr: k.nr, art: "Stornorechnung", datum: k.heute, stornoVon: r.nr, bezahltAm: "", storniert: false,
    abzuege: (r.abzuege || []).map((a) => ({ ...a, netto: -a.netto })), positionen: (r.positionen || []).map((x) => ({ ...x, einzel: -x.einzel, gesamt: -x.gesamt })),
    netto: -r.netto, restNetto: -r.restNetto, mwst: -r.mwst, brutto: -r.brutto,
  };
  if (r.abschnitte) s.abschnitte = r.abschnitte.map((a) => ({ ...a, summe: -a.summe }));
  // Zahlungen, Mahnungen und Vermerke gehören zur stornierten Rechnung, nicht zum Storno
  for (const f of ["versendet", "zahlungen", "mahnungen", "mahnsperre", "skonto", "datev"]) delete s[f];
  s.firma = firmaStand(db.firma);
  s.texte = { einleitung: STORNO_EINLEITUNG, hinweis: "", schluss: "", gruss: sauber(db.texte?.gruss) };
  return s;
}
/**
 * Was die Druckansicht einer Rechnung braucht: Firma und Texte aus der Rechnung selbst. Rechnungen von vor dem
 * Festschreiben (ohne `firma`/`texte`) nehmen wie bisher den aktuellen Stand.
 */
export function rechnungSicht(db, r) {
  const storno = r.art === "Stornorechnung";
  const texte = r.texte || (storno ? { einleitung: STORNO_EINLEITUNG, hinweis: "", schluss: "", gruss: sauber(db.texte?.gruss) } : rechnungTexte(db, r));
  return { firma: r.firma || firmaStand(db.firma), texte, leistungsdatum: sauber(r.leistungsdatum), skonto: storno ? "" : skontoZeile(r), abschlagHinweis: r.art === "Abschlagsrechnung" && !sauber(r.leistungsdatum) ? ABSCHLAG_HINWEIS : "" };
}

// ---------- Eingabegrenzen ----------
/** Termin: „Bis“ darf nicht vor dem Datum liegen. Liefert die Meldung oder "". */
export function terminFehler(t) {
  if (!sauber(t?.titel) || !t?.datum) return "Bitte Titel und Datum eintragen.";
  if (t.bis && t.bis < t.datum) return "„Bis“ liegt vor dem Datum. Bitte prüfen.";
  return "";
}
/** „Bezahlt am“ darf nicht vor dem Rechnungsdatum liegen. Liefert die Meldung oder "". */
export function bezahltFehler(r, am) {
  if (am && r?.datum && am < r.datum) return `„Bezahlt am“ liegt vor dem Rechnungsdatum (${tagDeutsch(r.datum)}).`;
  return "";
}
