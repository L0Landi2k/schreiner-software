// Planung: Benutzer und Rollen, Stempeluhr, Wochenplanung (Kapazität) und Nachkalkulation.
// Reine Funktionen, ohne Oberfläche.
import { zahl, stueckZahl, freieMenge, zeileRechnen, projektRechnen, anfahrtRechnen, findeMaterial, findeLeistung, zaehlPositionen } from "./rechnen.js";
import { materialSollIst } from "./lager.js";
import * as S from "./stunden.js";
import * as U from "./urlaub.js";
import * as AR from "./arten.js";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const rolleVon = (db, benutzer) => (db.rollen || []).find((r) => r.id === benutzer?.rolle) || null;

// ---------- Stempeluhr ----------
/** Gelaufene Arbeitszeit einer Stempelung in Stunden, Pausen abgezogen. */
export function dauerStunden(s, jetzt = Date.now()) {
  const ende = s.pauseSeit ? new Date(s.pauseSeit).getTime() : jetzt;
  return Math.max(0, (ende - new Date(s.start).getTime() - zahl(s.pauseMs)) / 3600000);
}
/** Auf volle Schritte (Minuten) runden; 0 = genau. Mindestens ein Schritt, sobald gearbeitet wurde. */
export function rundeStunden(std, schrittMin) {
  const schritt = zahl(schrittMin);
  if (schritt <= 0) return r2(std);
  const min = std * 60;
  return r2((Math.max(1, Math.round(min / schritt)) * schritt) / 60);
}
export function uhr(std) {
  const s = Math.max(0, Math.round(std * 3600));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sek = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sek).padStart(2, "0")}`;
}

// ---------- Kalender ----------
/** Montag der Woche, in der das Datum liegt (verschoben um ganze Wochen). */
export function montag(datum, wochen = 0) {
  const d = new Date(datum + "T12:00");
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + wochen * 7);
  return iso(d);
}
export function wochentage(mo, anzahl = 5) {
  return Array.from({ length: anzahl }, (_, i) => { const d = new Date(mo + "T12:00"); d.setDate(d.getDate() + i); return iso(d); });
}
const trifft = (t, tag) => t.datum <= tag && (t.bis && t.bis > t.datum ? t.bis : t.datum) >= tag;
/** Stunden, die ein Termin an einem Tag bindet: eigener Wert, sonst der Richtwert der Terminart. */
export function terminStunden(db, t) {
  if (t.stunden !== undefined && t.stunden !== "" && t.stunden !== null) return zahl(t.stunden);
  return zahl((db.terminarten || []).find((a) => a.name === t.art)?.stunden);
}
/** Welche Termine ein Benutzer sieht: mit dem Recht „alle Termine“ alles, sonst eigene und die fürs ganze Team. */
export function sichtbareTermine(db, termine, benutzer) {
  const rolle = rolleVon(db, benutzer);
  if (!benutzer || !rolle || rolle.kalender === "alle") return termine;
  return termine.filter((t) => !t.person || t.person === benutzer.name);
}
/**
 * Wochenplan: je Person die Termine und gebundenen Stunden je Tag sowie die Auslastung der Woche.
 * Termine ohne Person stehen in der Zeile „Ganzes Team“.
 */
export function wochenplan(db, termine, mo, benutzer = null) {
  const tage = wochentage(mo, zahl(db.werte.arbeitstage) || 5);
  const rolle = rolleVon(db, benutzer);
  const alle = !benutzer || !rolle || rolle.kalender === "alle";
  const R = S.regeln(db), wSoll = S.wochenSoll(R);
  // Wer die Art einer Abwesenheit sieht: Rollen mit „Urlaub genehmigen“ (ohne Benutzer: Büro-Gerät) und die Person selbst
  const wer = { ichId: benutzer?.id || "", alles: !benutzer || !rolle || kennzeichen(rolle).urlaubGenehmigen };
  const feiertag = tage.map((tag) => U.betriebFrei(db, tag));
  const zeile = (name, b) => {
    const eigene = termine.filter((t) => (b ? t.person === b.name : !t.person));
    const zellen = tage.map((tag, i) => {
      const ts = eigene.filter((t) => trifft(t, tag));
      const a = b && !feiertag[i] ? U.abwesendAm(db, b, tag, wer) : null;
      return { datum: tag, termine: ts, stunden: r2(ts.reduce((s, t) => s + terminStunden(db, t), 0)), feiertag: feiertag[i], abwesend: a };
    });
    // Kapazität: Wochenstunden der Person, anteilig gekürzt um Feiertage, Betriebsurlaub und genehmigte Abwesenheiten
    const voll = b ? zahl(b.wochenstunden) : 0;
    let fehlt = 0;
    if (b && wSoll > 0) for (const z of zellen) {
      if (!S.arbeitstag(R, b, z.datum) || !S.imBetrieb(b, z.datum)) continue;
      const soll = S.sollTag(R, z.datum).stunden;
      if (z.feiertag) fehlt += soll;
      else if (z.abwesend?.status === "genehmigt") fehlt += z.abwesend.halb ? soll / 2 : soll;
    }
    const kapazitaet = b ? r2(Math.max(0, voll - (wSoll > 0 ? (fehlt / wSoll) * voll : 0))) : 0, geplant = r2(zellen.reduce((s, z) => s + z.stunden, 0));
    return { name, benutzer: b, zellen, geplant, kapazitaet, kapazitaetVoll: voll, frei: r2(kapazitaet - geplant), prozent: kapazitaet > 0 ? Math.round((geplant / kapazitaet) * 100) : geplant > 0 ? 999 : 0 };
  };
  const zeilen = (db.benutzer || []).filter((b) => (alle || b.id === benutzer.id) && tage.some((t) => S.imBetrieb(b, t))).map((b) => zeile(b.name, b));
  return { tage, feiertage: feiertag, zeilen: [zeile("Ganzes Team", null), ...zeilen] };
}
/** Personen eines Termins, die an einem seiner Tage (genehmigt) fehlen: Namen für die Warnung beim Anlegen. */
export function terminTrifftAbwesenheit(db, termin, namen) {
  const bis = termin.bis && termin.bis > termin.datum ? termin.bis : termin.datum;
  return (db.benutzer || []).filter((b) => namen.includes(b.name) && (db.abwesenheiten || []).some((a) => a.benutzerId === b.id && a.status === "genehmigt" && a.von <= bis && a.bis >= termin.datum && (a.tageListe || []).some((t) => t.datum >= termin.datum && t.datum <= bis))).map((b) => b.name);
}

// ---------- Rollen-Kennzeichen ----------
/**
 * Kennzeichen einer Rolle. Rollen von vor dem Urlaubskonto kennen die neuen Kennzeichen nicht: dann gilt, was
 * bisher galt (wer Preise sieht, durfte alles). Bestehende Rollen werden dafür nicht umgeschrieben.
 */
export function kennzeichen(rolle) {
  const voll = rolle?.preise === true;
  return {
    urlaubGenehmigen: typeof rolle?.urlaubGenehmigen === "boolean" ? rolle.urlaubGenehmigen : voll,
    loeschen: typeof rolle?.loeschen === "boolean" ? rolle.loeschen : voll,
    nurZeiten: rolle?.nurZeiten === true,
  };
}
/** Darf die Rolle den Status frei setzen (auch zurück) und Projekte, Kunden, Bestellungen löschen? */
export const darfLoeschen = (rolle) => kennzeichen(rolle).loeschen;
/**
 * Statuswechsel erlaubt? Mit dem Kennzeichen „löschen“ alles. Sonst nur die Schritte der Werkstatt: vorwärts, ab dem
 * erteilten Auftrag, und nicht bis „Abgeschlossen“ (das macht das Büro mit der Schlussrechnung).
 */
export function statusErlaubt(db, rolle, von, nach) {
  if (von === nach || darfLoeschen(rolle)) return true;
  const a = AR.statusKey(db, von), b = AR.statusKey(db, nach);
  return AR.PHASEN.indexOf(a) >= AR.PHASEN.indexOf("auftrag") && AR.statusVor(db, von, nach) && b !== "abgeschlossen";
}
/** Projekte des eigenen Tagesplans für Rollen „nur Zeiten“: Aufträge mit eigenem Termin heute oder morgen und der, auf den die eigene Uhr läuft. */
export function eigeneProjektIds(db, benutzer, heute) {
  const morgen = S.plusTage(heute, 1), ids = new Set();
  if (!benutzer) return ids;
  for (const t of db.termine || []) if (t.projektId && t.person === benutzer.name && t.datum <= morgen && (t.bis && t.bis > t.datum ? t.bis : t.datum) >= heute) ids.add(t.projektId);
  for (const u of db.uhren || []) if (u.projektId && u.benutzerId === benutzer.id) ids.add(u.projektId);
  return ids;
}

// ---------- Nachkalkulation ----------
/**
 * Soll und Ist eines Auftrags: Stunden je Leistungsgruppe, Material zum Einkaufspreis und das Ergebnis.
 * Ist-Stunden kommen aus der Zeiterfassung, Ist-Material aus den Lagerentnahmen für den Auftrag (ohne Entnahme: aus
 * gelieferten Bestellzeilen und Lieferscheinen), dazu freie Kostenzeilen wie kalkuliert und Belege. `material` = Soll/Ist je Material.
 */
export function nachkalkulation(db, p) {
  const w = db.werte, satz = (g) => zahl(g === "Montage" ? w.stundensatzMontage : w.stundensatz);
  const gruppen = new Map();
  const g = (name) => gruppen.get(name) || gruppen.set(name, { gruppe: name, soll: 0, ist: 0 }).get(name);
  for (const name of db.leistungsgruppen || []) g(name);
  let materialSoll = 0, sonstMaterial = 0, fremd = 0, lohnSoll = 0;
  for (const pos of zaehlPositionen(p)) {
    const n = stueckZahl(pos.stueck);
    for (const z of pos.zeilen || []) {
      const r = zeileRechnen(db, z);
      if (z.typ === "material") { const m = findeMaterial(db, z.ref); if (m) materialSoll += zahl(z.menge) * zahl(m.preis) * (1 + zahl(m.verschnitt) / 100) * n; continue; }
      const gruppe = z.typ === "leistung" ? findeLeistung(db, z.ref)?.gruppe || "Sonstiges" : "Sonstiges";
      g(gruppe).soll += (r.minuten / 60) * n;
      lohnSoll += r.lohn * n;
      fremd += r.fremd * n;
      // Verbrauchsmaterial der Leistung und freie Kostenzeilen: dafür gibt es keine Buchung, sie zählen im Ist wie kalkuliert
      const sonst = (z.typ === "leistung" ? r.material / (1 + zahl(w.materialzuschlag) / 100) : zahl(z.betrag) * freieMenge(z)) * n;
      materialSoll += sonst; sonstMaterial += sonst;
    }
  }
  // An- und Abfahrt: Fahrzeit zählt zur Montage, km-Kosten wie Fremdkosten
  const fahrt = anfahrtRechnen(db, p.anfahrt);
  if (fahrt.aktiv) {
    g((db.leistungsgruppen || []).includes("Montage") ? "Montage" : "Sonstiges").soll += fahrt.stunden;
    lohnSoll += fahrt.lohn;
    fremd += fahrt.fahrtkosten;
  }
  let lohnIst = 0;
  const personen = new Map();
  for (const z of db.zeiten || []) {
    if (z.projektId !== p.id) continue;
    const name = z.gruppe && gruppen.has(z.gruppe) ? z.gruppe : "Ohne Zuordnung";
    g(name).ist += zahl(z.stunden);
    lohnIst += zahl(z.stunden) * satz(z.gruppe);
    personen.set(z.person || "Ohne Name", (personen.get(z.person || "Ohne Name") || 0) + zahl(z.stunden));
  }
  // Ist-Material: was aus dem Lager entnommen wurde (auch Zusatz-Material, Rückgaben abgezogen), sonst die Lieferung
  const lager = materialSollIst(db, p);
  const erfasst = lager.erfasst, materialIst = lager.istWert + sonstMaterial;
  let belege = 0;
  for (const b of db.belege || []) if (b.projektId === p.id && b.zaehlt) belege += zahl(b.betrag);
  // Nach Aufwand abgerechnet (Kleinauftrag ohne kalkulierte Position): Der Erlös ist, was berechnet wurde
  const berechnet = () => (db.rechnungen || []).reduce((n, r) => n + (r.projektId === p.id ? zahl(r.restNetto ?? r.netto) : 0), 0);
  const netto = projektRechnen(db, p).netto || berechnet();
  const zeilen = [...gruppen.values()].filter((x) => x.soll > 0.004 || x.ist > 0.004).map((x) => ({ gruppe: x.gruppe, soll: r2(x.soll), ist: r2(x.ist), diff: r2(x.ist - x.soll) }));
  const stundenSoll = r2(zeilen.reduce((s, x) => s + x.soll, 0)), stundenIst = r2(zeilen.reduce((s, x) => s + x.ist, 0));
  const matIst = (erfasst ? materialIst : materialSoll) + belege;
  const geplant = netto - lohnSoll - materialSoll - fremd, ergebnis = netto - lohnIst - matIst - fremd;
  return {
    zeilen, stundenSoll, stundenIst, stundenDiff: r2(stundenIst - stundenSoll),
    lohnSoll: r2(lohnSoll), lohnIst: r2(lohnIst),
    materialSoll: r2(materialSoll), materialIst: r2(matIst), materialErfasst: erfasst, belege: r2(belege), fremd: r2(fremd),
    material: lager.zeilen, materialSonst: r2(sonstMaterial),
    netto: r2(netto), geplant: r2(geplant), ergebnis: r2(ergebnis), abweichung: r2(ergebnis - geplant),
    personen: [...personen.entries()].map(([name, stunden]) => ({ name, stunden: r2(stunden) })).sort((a, b) => b.stunden - a.stunden),
  };
}

/** Datum (JJJJ-MM-TT) eines Zeitpunkts in Ortszeit: eine Uhr, die kurz nach Mitternacht startet, gehört zum neuen Tag. */
export function ortsDatum(zeit) {
  const d = new Date(zeit);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
