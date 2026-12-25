// Abgleich des gemeinsamen Datenstands (Teamdatei).
import { istStandardSaat } from "./textbausteine.js";
// Jeder Datensatz trägt einen Zeitstempel seiner letzten Änderung (_g), jedes Einstellungsfeld einen
// Stempel, jedes Löschen einen Vermerk. Zusammengeführt wird je Datensatz nach „neuester Stand gilt“.
// Das Verfahren ist unempfindlich gegen überschriebene oder veraltete Dateien (z. B. durch OneDrive):
// Fehlt ein Datensatz in der Datei ohne Löschvermerk, wird er beim nächsten Abgleich wieder ergänzt.
// Reine Funktionen, ohne Oberfläche.

export const LISTEN = ["kunden", "projekte", "bestellungen", "rechnungen", "lieferscheine", "post", "termine", "zeiten", "benutzer", "rollen", "terminarten", "uhren", "belege", "materialien", "leistungen", "lieferanten", "moebeltypen", "bausteine", "textbausteine", "aufgaben", "preisquellen", "preisabrufe", "ordner", "feierabende", "stundenabschluesse", "kundenupdates"];
// Einstellungsobjekte, feldweise abgeglichen. Posteingang: postRegeln, datev, kiVerbrauch (Monat → { eur, aufrufe },
// sinkt nie), postStand (schreibt nur der Server). „ki“ gleicht nur der Server-Betrieb ab (ohne Schlüssel).
export const OBJEKTE = ["firma", "werte", "texte", "regeln", "outlook", "postRegeln", "datev", "kiVerbrauch", "postStand"];
// Verlaufslisten an Mail und Beleg: nur anhängen, beim Zusammenführen immer vereinigt (wie VEREINIGEN in mischen.py)
export const VEREINIGEN = { nachweis: "zeit", datev: "am" };
const NUR_ANHAENGEN = new Set(["post", "belege"]);
export const EINFACH = ["personen", "status", "materialarten", "leistungsgruppen", "pinHash"];

/** Stabile Textform (Schlüssel sortiert), damit die Reihenfolge der Felder keinen Unterschied macht. */
export function kanon(x) {
  if (Array.isArray(x)) return "[" + x.map(kanon).join(",") + "]";
  if (x && typeof x === "object") return "{" + Object.keys(x).filter((k) => x[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + kanon(x[k])).join(",") + "}";
  return JSON.stringify(x) ?? "null";
}
const gleich = (a, b) => kanon(a) === kanon(b);
/** Inhalt eines Datensatzes ohne Zeitstempel. */
const kern = (x) => { const { _g, ...rest } = x; return kanon(rest); };

/** Nur die Teile, die ins Team gehören (ohne Geräte-Einstellungen und ohne KI-Schlüssel). */
export function teamStand(db) {
  const out = { version: db.version, nummern: db.nummern, lagerbuch: db.lagerbuch || [] };
  for (const k of [...LISTEN, ...OBJEKTE, ...EINFACH]) if (db[k] !== undefined) out[k] = db[k];
  return JSON.parse(JSON.stringify(out));
}

/** Lokale Änderungen seit dem letzten Abgleich (basis) mit der aktuellen Zeit stempeln. Verändert `lokal`. */
export function stempeln(basis, lokal, jetzt = Date.now()) {
  basis = basis || {};
  lokal.geloescht = JSON.parse(JSON.stringify(basis.geloescht || {}));
  lokal.stempel = { ...(basis.stempel || {}) };
  const bekannt = Object.keys(basis).some((k) => LISTEN.includes(k)); // schon einmal abgeglichen
  for (const k of LISTEN) {
    const b = new Map((basis[k] || []).map((x) => [x.id, x]));
    const da = new Set();
    for (const x of lokal[k] || (lokal[k] = [])) {
      da.add(x.id);
      const alt = b.get(x.id);
      // Eine Änderung ist immer neuer als ihr Vorgänger, auch wenn die Uhr dieses Geräts nachgeht.
      // Neu hinzugekommene Liste nach einem Update (Basis kennt sie nicht): unveränderte Startwerte zählen nicht als
      // Änderung, sonst überschreiben sie, was ein anderes Gerät schon angepasst hat.
      x._g = alt ? (kern(alt) === kern(x) ? alt._g || 0 : Math.max(jetzt, (alt._g || 0) + 1)) : bekannt && basis[k] === undefined && istStandardSaat(k, x.id, x, lokal.texte) ? 0 : jetzt;
    }
    for (const [id, alt] of b) if (!da.has(id)) (lokal.geloescht[k] ||= {})[id] = Math.max(jetzt, (alt._g || 0) + 1);
  }
  for (const k of OBJEKTE) for (const f of Object.keys(lokal[k] || {})) {
    if (gleich(lokal[k][f], basis[k]?.[f])) continue;
    if (bekannt && basis[k] && !(f in basis[k]) && istStandardSaat(k, f, lokal[k][f])) continue; // Startwert nach Update
    lokal.stempel[`${k}.${f}`] = jetzt;
  }
  for (const k of EINFACH) if (!gleich(lokal[k], basis[k])) lokal.stempel[k] = jetzt;
  return lokal;
}

const istObj = (x) => x && typeof x === "object" && !Array.isArray(x);

/** Zwei Verlaufslisten (ohne id) vereinigen: nichts geht verloren, Doppeltes einmal, nach Zeit sortiert
 *  (gleiche Zeit: fest nach Inhalt, damit jedes Gerät dieselbe Reihenfolge erhält). Wie vereinigung() in mischen.py. */
export function vereinigung(a, b, zeitfeld = "zeit") {
  const gesehen = new Map();
  for (const x of [...(Array.isArray(b) ? b : []), ...(Array.isArray(a) ? a : [])]) { const k = kanon(x); if (!gesehen.has(k)) gesehen.set(k, x); }
  const z = ([k, x]) => [istObj(x) ? String(x[zeitfeld] || "") : "", k];
  const vgl = (p, q) => { const [a1, a2] = z(p), [b1, b2] = z(q); return a1 < b1 ? -1 : a1 > b1 ? 1 : a2 < b2 ? -1 : a2 > b2 ? 1 : 0; };
  return [...gesehen.entries()].sort(vgl).map(([, x]) => x);
}

/** Beide Fassungen eines Datensatzes: nachweis/datev beider Seiten bleiben im Sieger erhalten. */
function verlaufBewahren(x, y, sieger) {
  let neu = null;
  for (const [feld, zeit] of Object.entries(VEREINIGEN)) {
    if (x[feld] === undefined && y[feld] === undefined) continue;
    if (![x[feld], y[feld]].every((v) => v === undefined || Array.isArray(v))) continue;
    if (feld === "nachweis" && sieger.stub === true && sieger.nachweis === undefined) continue; // verdichtete Mail
    const v = vereinigung(x[feld], y[feld], zeit);
    if (kanon(v) !== kanon(sieger[feld])) (neu ||= { ...sieger })[feld] = v;
  }
  return neu ? { ...neu, _g: Math.max(x._g || 0, y._g || 0) + 1 } : sieger;
}
const mitIds = (a) => Array.isArray(a) && a.length > 0 && a.every((x) => istObj(x) && x.id != null);
const nurTexte = (a) => Array.isArray(a) && a.every((x) => typeof x === "string") && new Set(a).size === a.length;

/**
 * Drei-Wege-Zusammenführung eines Werts: b = gemeinsamer Stand beim letzten Abgleich, l/f = beide Seiten.
 * Was nur eine Seite geändert hat, wird übernommen; ändern beide dasselbe Feld, gilt die neuere Seite (lGewinnt).
 * Listen mit IDs (Positionen, Zeilen, Aufmaße) werden je Eintrag zusammengeführt, Textlisten (Fotos, Schlagworte)
 * als Menge. Reine Funktion.
 */
export function mischen(b, l, f, lGewinnt) {
  if (gleich(l, f)) return l;
  if (b !== undefined && gleich(l, b)) return f;
  if (b !== undefined && gleich(f, b)) return l;
  if (istObj(l) && istObj(f)) {
    const out = {}, bo = istObj(b) ? b : {};
    for (const k of new Set([...Object.keys(l), ...Object.keys(f)])) {
      if (k === "_g") continue;
      const lk = l[k], fk = f[k], bk = bo[k];
      // Feld nur auf einer Seite: neu hinzugekommen (behalten) oder auf der anderen Seite entfernt
      if (lk === undefined && fk === undefined) continue;
      if (k === "verlauf" && [lk, fk].every((x) => Array.isArray(x) && x.every((e) => istObj(e) && e.id == null))) { out[k] = vereinigung(lk, fk, "zeit").reverse().slice(0, 200); continue; }
      if (VEREINIGEN[k] && [lk, fk].every((x) => x === undefined || Array.isArray(x))) { out[k] = vereinigung(lk, fk, VEREINIGEN[k]); continue; }
      if (lk === undefined) { if (bk === undefined || !gleich(fk, bk)) out[k] = fk; continue; }
      if (fk === undefined) { if (bk === undefined || !gleich(lk, bk)) out[k] = lk; continue; }
      out[k] = mischen(bk, lk, fk, lGewinnt);
    }
    return out;
  }
  if ((mitIds(l) || mitIds(f)) && Array.isArray(l) && Array.isArray(f) && [...l, ...f].every((x) => istObj(x) && x.id != null)) {
    const bm = new Map((Array.isArray(b) ? b : []).filter((x) => istObj(x)).map((x) => [x.id, x]));
    const fm = new Map(f.map((x) => [x.id, x])), lm = new Map(l.map((x) => [x.id, x]));
    const behalten = (x, alt) => !alt || !gleich(x, alt); // auf der anderen Seite gelöscht: nur behalten, wenn hier geändert
    const out = [];
    for (const x of l) {
      if (fm.has(x.id)) out.push(mischen(bm.get(x.id), x, fm.get(x.id), lGewinnt));
      else if (behalten(x, bm.get(x.id))) out.push(x);
    }
    // Neues von der anderen Seite hinter seinem Vorgänger einsortieren
    f.forEach((y, i) => {
      if (lm.has(y.id) || !behalten(y, bm.get(y.id))) return;
      let pos = 0;
      for (let j = i - 1; j >= 0; j--) { const k = out.findIndex((z) => z.id === f[j].id); if (k >= 0) { pos = k + 1; break; } }
      out.splice(pos, 0, y);
    });
    return out;
  }
  if (nurTexte(l) && nurTexte(f) && (b === undefined || nurTexte(b))) {
    const bs = new Set(b || []), ls = new Set(l), fs = new Set(f);
    const out = l.filter((x) => fs.has(x) || !bs.has(x));
    for (const x of f) if (!ls.has(x) && !bs.has(x)) out.push(x);
    return out;
  }
  return lGewinnt ? l : f;
}

/** Zwei gestempelte Stände zusammenführen. Ergebnis ist unabhängig von der Reihenfolge der Abgleiche.
 *  Mit `basis` (Stand beim letzten Abgleich dieses Geräts) werden gleichzeitige Änderungen am selben Datensatz
 *  feldweise zusammengeführt statt dass der neuere Datensatz ganz gewinnt. */
export function zusammenfuehren(lokal, fern, basis = null) {
  const out = { version: Math.max(lokal.version || 1, fern.version || 1), geloescht: {}, stempel: {} };
  for (const k of LISTEN) {
    const tot = { ...(fern.geloescht?.[k] || {}) };
    for (const [id, t] of Object.entries(lokal.geloescht?.[k] || {})) tot[id] = Math.max(tot[id] || 0, t);
    if (Object.keys(tot).length) out.geloescht[k] = tot;
    const l = new Map((lokal[k] || []).map((x) => [x.id, x]));
    const lebt = (x) => !(tot[x.id] >= (x._g || 0));
    const liste = [];
    for (const x of fern[k] || []) if (!l.has(x.id) && lebt(x)) liste.push(x); // neu im Team: nach vorn
    const f = new Map((fern[k] || []).map((x) => [x.id, x]));
    const bm = new Map((basis?.[k] || []).map((x) => [x.id, x]));
    for (const x of lokal[k] || []) {
      const y = f.get(x.id);
      const xg = x._g || 0, yg = y ? y._g || 0 : 0;
      // Gleicher Stempel, anderer Inhalt (Uhren der Geräte): fest entscheiden, damit alle Geräte dasselbe wählen
      let sieger = y && (yg > xg || (yg === xg && kern(y) > kern(x))) ? y : x;
      const b = bm.get(x.id);
      // Beide Seiten haben seit dem letzten gemeinsamen Stand geändert: feldweise zusammenführen.
      // Nicht, wenn die Datei älter ist als die Basis (veraltete Teamdatei): dann gilt der Stand dieses Geräts.
      if (y && b && kern(x) !== kern(y) && kern(x) !== kern(b) && kern(y) !== kern(b) && yg >= (b._g || 0) && k !== "rechnungen") {
        const m = mischen(b, x, y, sieger === x);
        // Das Ergebnis ist ein neuer Stand und muss neuer sein als beide Seiten, sonst verwirft ihn das andere Gerät wieder
        // Lagerbestand: beide Buchungen zählen (Stand beim letzten Abgleich plus beide Änderungen), statt dass eine verloren geht
        if (k === "materialien" && [b, x, y].every((s) => Number.isFinite(Number(s.bestand))) && Number(x.bestand) !== Number(b.bestand) && Number(y.bestand) !== Number(b.bestand))
          m.bestand = Math.max(0, Math.round((Number(x.bestand) + Number(y.bestand) - Number(b.bestand)) * 1000) / 1000);
        sieger = kanon(m) === kern(y) ? y : { ...m, _g: Math.max(xg, yg) + 1 };
      }
      // Rechnungen sind festgeschrieben; nur „storniert“ und „bezahlt am“ ändern sich. Ein Storno fällt nie zurück,
      // eine Zahlung der anderen Seite bleibt erhalten.
      if (y && k === "rechnungen" && (!!x.storniert !== !!y.storniert || (x.bezahltAm || "") !== (y.bezahltAm || ""))) {
        const storniert = !!(x.storniert || y.storniert);
        const bezahltAm = x.bezahltAm && y.bezahltAm ? (x.bezahltAm < y.bezahltAm ? x.bezahltAm : y.bezahltAm) : x.bezahltAm || y.bezahltAm || "";
        if (!!sieger.storniert !== storniert || (sieger.bezahltAm || "") !== bezahltAm) sieger = { ...sieger, storniert, bezahltAm, _g: Math.max(xg, yg) + 1 };
      }
      if (y && NUR_ANHAENGEN.has(k)) sieger = verlaufBewahren(x, y, sieger);
      if (lebt(sieger)) liste.push(sieger);
    }
    out[k] = liste;
  }
  const st = (s, key) => s.stempel?.[key] || 0;
  for (const k of OBJEKTE) {
    if (lokal[k] === undefined && fern[k] === undefined) continue; // neues Objekt, das keine Seite kennt
    out[k] = {};
    for (const f of new Set([...Object.keys(lokal[k] || {}), ...Object.keys(fern[k] || {})])) {
      const key = `${k}.${f}`;
      const nimmFern = fern[k]?.[f] !== undefined && (lokal[k]?.[f] === undefined || st(fern, key) > st(lokal, key));
      out[k][f] = nimmFern ? fern[k][f] : lokal[k][f];
      if (k === "kiVerbrauch") out[k][f] = kiMax(lokal[k]?.[f], fern[k]?.[f]);
      out.stempel[key] = Math.max(st(lokal, key), st(fern, key));
    }
  }
  for (const k of EINFACH) {
    const nimmFern = fern[k] !== undefined && (lokal[k] === undefined || st(fern, k) > st(lokal, k));
    out[k] = nimmFern ? fern[k] : lokal[k];
    out.stempel[k] = Math.max(st(lokal, k), st(fern, k));
  }
  out.nummern = {};
  for (const k of new Set([...Object.keys(lokal.nummern || {}), ...Object.keys(fern.nummern || {})])) out.nummern[k] = Math.max(Number(lokal.nummern?.[k]) || 0, Number(fern.nummern?.[k]) || 0);
  const buch = new Map();
  for (const e of [...(fern.lagerbuch || []), ...(lokal.lagerbuch || [])]) buch.set(`${e.datum}|${e.materialId}|${e.menge}`, e);
  out.lagerbuch = [...buch.values()].sort((a, b) => String(b.datum).localeCompare(String(a.datum))).slice(0, 500);
  return out;
}

/** KI-Verbrauch eines Monats sinkt nie: je Feld das Maximum beider Seiten. */
function kiMax(a, b) {
  const n = (x, k) => (istObj(x) && Number.isFinite(Number(x[k])) ? Number(x[k]) : 0);
  return { eur: Math.max(n(a, "eur"), n(b, "eur")), aufrufe: Math.max(n(a, "aufrufe"), n(b, "aufrufe")) };
}

/** Zusammengeführten Stand in die laufende Datenbank übernehmen; inhaltlich unveränderte Datensätze bleiben dieselben Objekte. */
export function uebernehmen(db, stand) {
  let geaendert = false;
  for (const k of LISTEN) {
    const alt = new Map((db[k] || []).map((x) => [x.id, x]));
    const neu = (stand[k] || []).map((x) => { const a = alt.get(x.id); return a && kern(a) === kern(x) ? a : JSON.parse(JSON.stringify(x)); });
    if ((db[k] || []).length !== neu.length || neu.some((x, i) => x !== db[k][i])) { db[k] = neu; geaendert = true; }
  }
  for (const k of OBJEKTE) for (const [f, v] of Object.entries(stand[k] || {})) if (!gleich(db[k]?.[f], v)) { (db[k] ||= {})[f] = v; geaendert = true; }
  for (const k of [...EINFACH, "nummern", "lagerbuch"]) if (stand[k] !== undefined && !gleich(db[k], stand[k])) { db[k] = stand[k]; geaendert = true; }
  return geaendert;
}
