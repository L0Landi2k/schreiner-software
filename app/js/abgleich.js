// Abgleich des gemeinsamen Datenstands (Teamdatei).
import { istStandardSaat } from "./textbausteine.js";
import { bezahltAmVon } from "./zahlungen.js";
// Jeder Datensatz trägt einen Zeitstempel seiner letzten Änderung (_g), jedes Einstellungsfeld einen
// Stempel, jedes Löschen einen Vermerk. Zusammengeführt wird je Datensatz nach „neuester Stand gilt“.
// Das Verfahren ist unempfindlich gegen überschriebene oder veraltete Dateien (z. B. durch OneDrive):
// Fehlt ein Datensatz in der Datei ohne Löschvermerk, wird er beim nächsten Abgleich wieder ergänzt.
// Reine Funktionen, ohne Oberfläche.

export const LISTEN = ["kunden", "projekte", "bestellungen", "rechnungen", "lieferscheine", "post", "termine", "zeiten", "benutzer", "rollen", "terminarten", "uhren", "belege", "materialien", "leistungen", "lieferanten", "moebeltypen", "bausteine", "textbausteine", "aufgaben", "preisquellen", "preisabrufe", "ordner", "feierabende", "stundenabschluesse", "kundenupdates", "checklisten", "inventuren", "abwesenheiten", "wartungen"];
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
/**
 * Dokumente am Projekt (`projekt.dokumente`, dokumente.js): je Eintrag über die id zusammenführen. Aus bloßem Fehlen
 * wird nie auf Löschen geschlossen (zwei Geräte laden gleichzeitig hoch → beide bleiben; ein Gerät ohne Preisrecht
 * kennt „nur Büro“-Einträge nicht); gelöscht ist nur, was den Vermerk `geloescht` trägt, und der gilt vor jeder
 * anderen Änderung. Wie dokumente_mischen() in mischen.py.
 */
export function dokumenteMischen(b, l, f, lGewinnt) {
  const liste = (x) => (Array.isArray(x) ? x.filter((d) => istObj(d) && d.id != null) : []);
  const bm = new Map(liste(b).map((d) => [d.id, d])), fm = new Map(liste(f).map((d) => [d.id, d]));
  const out = [], da = new Set();
  for (const x of liste(l)) {
    if (da.has(x.id)) continue;
    da.add(x.id);
    const y = fm.get(x.id);
    if (!y) out.push(x);
    else if (x.geloescht || y.geloescht) out.push(x.geloescht && y.geloescht ? (String(x.geloescht) <= String(y.geloescht) ? x : y) : x.geloescht ? x : y);
    else out.push(mischen(bm.get(x.id), x, y, lGewinnt));
  }
  for (const y of liste(f)) if (!da.has(y.id)) { da.add(y.id); out.push(y); }
  return out;
}
const istZahl = (v) => v !== null && v !== "" && Number.isFinite(Number(v));
const r3 = (n) => Math.round(n * 1000) / 1000;
const buchSchluessel = (e) => e.id || `${e.datum}|${e.materialId}|${e.menge}`;
/**
 * Kommt eine Buchung zum zweiten Mal an? (Die Teamdatei wurde geschrieben, aber das Gerät hat sich den neuen
 * gemeinsamen Stand nicht mehr gemerkt – Verbindung weg, App geschlossen – und führt mit der alten Basis noch einmal
 * zusammen.) Das Lagerbuch entscheidet: `eigene` = Lagerbuch-Einträge dieses Geräts seit der Basis, `vorhanden` =
 * Schlüssel, die die andere Seite schon kennt. Liefert null (nichts davon ist dort bekannt: zusammenführen wie üblich)
 * oder was wirklich noch fehlt: Material → Änderung des Bestands, Projekt → { materialId: Änderung der Entnahme }.
 * Wie lager_schon_gebucht in mischen.py.
 */
export function lagerSchonGebucht(liste, id, eigene, vorhanden) {
  let meine;
  if (liste === "materialien") meine = eigene.filter((e) => istObj(e) && String(e.materialId) === String(id));
  else if (liste === "projekte") meine = eigene.filter((e) => istObj(e) && String(e.projektId) === String(id) && (e.art === "entnahme" || e.art === "rueckgabe"));
  else return null;
  if (!meine.some((e) => vorhanden.has(buchSchluessel(e)))) return null;
  const neu = meine.filter((e) => !vorhanden.has(buchSchluessel(e)) && istZahl(e.menge));
  if (liste === "materialien") return neu.reduce((s, e) => s + Number(e.menge), 0);
  const aus = {};
  for (const e of neu) aus[String(e.materialId)] = (aus[String(e.materialId)] || 0) - Number(e.menge);
  return aus;
}
/**
 * Mengen im Lager zusammenführen, wenn zwei Geräte gleichzeitig gebucht haben (wie lager_mischen in mischen.py).
 * Material: Bestand = Basis + beide Änderungen; ginge er unter 0, bleibt er bei 0 mit Vermerk „Bestand prüfen“.
 * Projekt: `entnahme` je Material = Basis + beide Änderungen (nicht „neuester gewinnt“), `entnommen` fällt nie zurück.
 * b = gemeinsamer Stand, x/y = beide Seiten, m = feldweise zusammengeführter Datensatz (wird verändert).
 */
export function lagerMischen(liste, b, x, y, m, zeit = 0, fehlt = null) {
  // Die Buchungen dieses Geräts stehen ganz oder zum Teil schon in der Teamdatei (lagerSchonGebucht): Dann gilt ihr
  // Stand plus das, was davon noch fehlt – nichts wird doppelt gezählt.
  if (fehlt !== null) {
    if (liste === "materialien" && typeof fehlt === "number" && istZahl(y?.bestand)) m.bestand = Math.max(0, r3(Number(y.bestand) + fehlt));
    if (liste === "projekte" && istObj(fehlt) && (istObj(x?.entnahme) || istObj(y?.entnahme))) {
      const ye = istObj(y.entnahme) ? y.entnahme : {}, aus = { ...ye };
      for (const [id, d] of Object.entries(fehlt)) aus[id] = Math.max(0, r3((istZahl(ye[id]) ? Number(ye[id]) : 0) + d));
      m.entnahme = aus;
      if (x.entnommen || y.entnommen) m.entnommen = true;
    }
    return m;
  }
  if (liste === "materialien" && [b, x, y].every((s) => istZahl(s?.bestand)) && Number(x.bestand) !== Number(b.bestand) && Number(y.bestand) !== Number(b.bestand)) {
    const summe = r3(Number(x.bestand) + Number(y.bestand) - Number(b.bestand));
    m.bestand = Math.max(0, summe);
    if (summe < -0.0005) m.bestandPruefen = { zeit: zeit ? new Date(zeit).toISOString() : "", wer: "", text: `Zwei Geräte haben gleichzeitig gebucht: ${String(-summe).replace(".", ",")} mehr entnommen, als im Bestand war` };
  }
  if (liste === "projekte" && (istObj(x?.entnahme) || istObj(y?.entnahme))) {
    const xe = istObj(x.entnahme) ? x.entnahme : {}, ye = istObj(y.entnahme) ? y.entnahme : {}, be = istObj(b?.entnahme) ? b.entnahme : b && !b.entnommen ? {} : null; // Basis ohne Entnahme = bisher 0
    const aus = {};
    for (const id of new Set([...Object.keys(xe), ...Object.keys(ye)])) {
      const xv = Number(xe[id]) || 0, yv = Number(ye[id]) || 0;
      // ohne gemeinsamen Stand der Mengen (älterer Auftrag, beide Geräte haben ihn umgestellt): nichts doppelt zählen
      aus[id] = be ? Math.max(0, r3(xv + yv - (Number(be[id]) || 0))) : Math.max(xv, yv);
    }
    m.entnahme = aus;
    if (x.entnommen || y.entnommen) m.entnommen = true;
  }
  return m;
}
/**
 * Listen, an die nur angehängt wird (Zahlungen und Mahnungen einer Rechnung): Vereinigung über die id. Aus bloßem
 * Fehlen wird nie auf Löschen geschlossen; gelöscht ist, was den Vermerk `geloescht` trägt (der frühere gilt).
 * Feste Reihenfolge (Datum, Zeit, id), damit jedes Gerät dasselbe erhält. Wie eintraege_vereinen() in mischen.py.
 */
export function eintraegeVereinen(a, b) {
  const liste = (x) => (Array.isArray(x) ? x.filter((e) => istObj(e) && e.id != null) : []);
  const aus = new Map();
  for (const e of [...liste(a), ...liste(b)]) {
    const v = aus.get(e.id);
    if (!v) aus.set(e.id, e);
    else if (e.geloescht || v.geloescht) aus.set(e.id, e.geloescht && v.geloescht ? (String(v.geloescht) <= String(e.geloescht) ? v : e) : e.geloescht ? e : v);
    else if (kanon(e) < kanon(v)) aus.set(e.id, e);
  }
  const s = (e) => [String(e.datum || ""), String(e.zeit || e.geloescht || ""), String(e.id)];
  return [...aus.values()].sort((p, q) => { const x = s(p), y = s(q); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; });
}
export const RECHNUNG_ANHAENGE = ["zahlungen", "mahnungen"];
/** Zahlungen, Mahnungen und DATEV-Vermerke beider Fassungen einer Rechnung im Sieger zusammenführen (oder null, wenn nichts zu tun ist). */
function rechnungAnhaengeMischen(x, y, sieger) {
  let neu = null;
  for (const f of RECHNUNG_ANHAENGE) {
    if (x[f] === undefined && y[f] === undefined) continue;
    const v = eintraegeVereinen(x[f], y[f]);
    if (kanon(v) !== kanon(sieger[f])) (neu ||= { ...sieger })[f] = v;
  }
  if ((Array.isArray(x.datev) || Array.isArray(y.datev)) && [x.datev, y.datev].every((v) => v === undefined || Array.isArray(v))) {
    const v = vereinigung(x.datev, y.datev, "am");
    if (kanon(v) !== kanon(sieger.datev)) (neu ||= { ...sieger }).datev = v;
  }
  return neu;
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
      if (k === "dokumente" && [lk, fk].every((x) => x === undefined || Array.isArray(x))) { out[k] = dokumenteMischen(bk, lk, fk, lGewinnt); continue; }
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
  // Lagerbuch-Einträge dieses Geräts seit dem letzten gemeinsamen Stand und was die Teamdatei davon schon kennt
  const buchBasis = new Set((basis?.lagerbuch || []).map(buchSchluessel)), buchFern = new Set((fern.lagerbuch || []).map(buchSchluessel));
  const buchEigen = basis ? (lokal.lagerbuch || []).filter((e) => !buchBasis.has(buchSchluessel(e))) : [];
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
        let m = mischen(b, x, y, sieger === x);
        // Abwesenheit: Der Antrag wurde geändert, während das Büro entschieden hat. Die Entscheidung gilt für den Antrag,
        // wie er dem Büro vorlag (festgehaltene Tage) – nie „genehmigt“ mit anderem Zeitraum zusammensetzen.
        if (k === "abwesenheiten" && x.status !== y.status && (x.status === "beantragt" || y.status === "beantragt")) {
          const { _g, ...entschieden } = x.status === "beantragt" ? y : x;
          m = entschieden;
        }
        // Das Ergebnis ist ein neuer Stand und muss neuer sein als beide Seiten, sonst verwirft ihn das andere Gerät wieder
        // Lagerbestand und Entnahmen je Auftrag: beide Buchungen zählen (Stand beim letzten Abgleich plus beide Änderungen)
        lagerMischen(k, b, x, y, m, Math.max(xg, yg), buchEigen.length ? lagerSchonGebucht(k, x.id, buchEigen, buchFern) : null);
        sieger = kanon(m) === kern(y) ? y : { ...m, _g: Math.max(xg, yg) + 1 };
      }
      // Rechnungen sind festgeschrieben; nur „storniert“ und „bezahlt am“ ändern sich. Ein Storno fällt nie zurück,
      // eine Zahlung der anderen Seite bleibt erhalten.
      if (y && k === "rechnungen" && (!!x.storniert !== !!y.storniert || (x.bezahltAm || "") !== (y.bezahltAm || ""))) {
        const storniert = !!(x.storniert || y.storniert);
        const bezahltAm = x.bezahltAm && y.bezahltAm ? (x.bezahltAm < y.bezahltAm ? x.bezahltAm : y.bezahltAm) : x.bezahltAm || y.bezahltAm || "";
        if (!!sieger.storniert !== storniert || (sieger.bezahltAm || "") !== bezahltAm) sieger = { ...sieger, storniert, bezahltAm, _g: Math.max(xg, yg) + 1 };
      }
      // Zahlungen und Mahnungen sind der einzige Teil einer Rechnung, der wächst: je Eintrag über die id vereinen
      // (zwei Geräte buchen gleichzeitig je eine Teilzahlung → beide bleiben), Löschvermerk gilt vor dem Eintrag.
      if (y && k === "rechnungen") {
        const neu = rechnungAnhaengeMischen(x, y, sieger);
        if (neu) sieger = { ...neu, _g: Math.max(xg, yg, sieger._g || 0) + 1 };
      }
      if (y && NUR_ANHAENGEN.has(k)) sieger = verlaufBewahren(x, y, sieger);
      // Projektmappe: Auch wenn nur eine Seite das Projekt geändert hat, geht kein Dokument durch bloßes Fehlen verloren
      if (y && k === "projekte" && (Array.isArray(x.dokumente) || Array.isArray(y.dokumente))) {
        const dok = dokumenteMischen(b?.dokumente, x.dokumente, y.dokumente, sieger === x);
        // Nur die Reihenfolge anders: Stand des Siegers lassen. Sonst schriebe jedes Gerät bei jedem Abgleich seine
        // Reihenfolge mit neuem Stempel zurück, und die Geräte kämen nie zur Ruhe.
        const menge = (l) => kanon([...l].sort((p, q) => (String(p?.id) < String(q?.id) ? -1 : 1)));
        if (menge(dok) !== menge(sieger.dokumente || [])) sieger = { ...sieger, dokumente: dok, _g: Math.max(xg, yg, sieger._g || 0) + 1 };
      }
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
  for (const e of [...(fern.lagerbuch || []), ...(lokal.lagerbuch || [])]) buch.set(e.id || `${e.datum}|${e.materialId}|${e.menge}`, e); // mit id: zwei gleiche Buchungen im selben Augenblick bleiben beide
  out.lagerbuch = [...buch.values()].sort((a, b) => String(b.datum).localeCompare(String(a.datum))).slice(0, 500);
  nummernBereinigen(out);
  // „Bezahlt am“ folgt aus den Zahlungen (jedes Gerät rechnet aus demselben Stand dasselbe)
  for (let i = 0; i < out.rechnungen.length; i++) {
    const r = out.rechnungen[i];
    if (!(Array.isArray(r.zahlungen) && r.zahlungen.length)) continue;
    const soll = bezahltAmVon(r, out.regeln);
    if ((r.bezahltAm || "") !== soll) out.rechnungen[i] = { ...r, bezahltAm: soll };
  }
  return out;
}

// ---------- Doppelte Nummern (zwei Geräte haben vor dem Abgleich dieselbe Nummer vergeben) ----------
/** Zeit des Anlegens aus der ID (beginnt mit Date.now() zur Basis 36); unbekannte IDs gelten als alt. */
function angelegt(x) {
  const t = parseInt(String(x.id || "").slice(0, 8), 36);
  return String(x.id || "").length >= 12 && Number.isFinite(t) && t > 1e12 && t < 1e13 ? t : 0;
}
const frueher = (a, b) => angelegt(a) - angelegt(b) || (String(a.id) < String(b.id) ? -1 : 1);
const NR_FORM = {
  kunden: { art: "kunde", re: /^()(\d+)$/ },
  projekte: { art: "projekt", re: /^(\d{4}-)(\d+)$/ },
  bestellungen: { art: "bestellung", re: /^(BE-\d{4}-)(\d+)$/ },
  angebote: { art: "angebot", re: /^(AN-\d{4}-)(\d+)$/ },
};
/** Nächste freie Nummer eines Nummernkreises im Muster der alten Nummer; zählt den Kreis im Stand hoch. */
function naechsteNummer(stand, form, alt, belegt) {
  const m = form.re.exec(String(alt)) || ["", "", ""];
  let n = Number(stand.nummern?.[form.art]) || 0;
  for (const nr of belegt) { const b = form.re.exec(String(nr)); if (b) n = Math.max(n, Number(b[2])); }
  let neu;
  do { n++; neu = m[1] + String(n).padStart(m[2].length, "0"); } while (belegt.has(neu));
  (stand.nummern ||= {})[form.art] = n;
  belegt.add(neu);
  return neu;
}
/**
 * Doppelt vergebene Nummern im zusammengeführten Stand auflösen. Jedes Gerät entscheidet aus demselben Stand gleich:
 * Kunden, Projekte, Bestellungen: Der früher angelegte Datensatz behält die Nummer, spätere bekommen die nächste
 * freie (bei Projekten behält sie zuerst, wer schon eine Rechnung hat, denn dort ist sie gedruckt).
 * Angebotsnummern: nur bei noch nicht gesendeten Angeboten. Rechnungen und gesendete Angebote werden nie geändert
 * (der Beleg ist vielleicht schon beim Kunden): Sie meldet `doppelteNummern` dem Büro. Verändert `stand`.
 * Liefert die Änderungen [{ liste, id, alt, neu }].
 */
export function nummernBereinigen(stand) {
  const aenderungen = [];
  const mitRechnung = new Set((stand.rechnungen || []).map((r) => r.projektId));
  const lauf = (liste, feld, form, rang) => {
    const gruppen = new Map(), belegt = new Set();
    for (const x of stand[liste] || []) { const nr = String(x[feld] || ""); if (!nr) continue; belegt.add(nr); (gruppen.get(nr) || gruppen.set(nr, []).get(nr)).push(x); }
    const fertig = [];
    for (const [nr, g] of [...gruppen.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (g.length < 2) continue;
      g.sort((a, b) => rang(a) - rang(b) || frueher(a, b));
      const fest = g.filter((x) => rang(x) === 0);
      for (const x of g.slice(Math.max(1, fest.length))) fertig.push([x, nr]);
    }
    for (const [x, nr] of fertig) {
      const neu = naechsteNummer(stand, form, nr, belegt);
      const i = stand[liste].indexOf(x);
      stand[liste][i] = { ...x, [feld]: neu, _g: (x._g || 0) + 1 };
      aenderungen.push({ liste, id: x.id, alt: nr, neu });
    }
  };
  lauf("kunden", "nr", NR_FORM.kunden, () => 1);
  lauf("projekte", "nr", NR_FORM.projekte, (p) => (mitRechnung.has(p.id) ? 1 : 2));
  lauf("bestellungen", "nr", NR_FORM.bestellungen, () => 1);
  // Rang 0 = gesendet: behält die Nummer immer, auch wenn es mehrere sind (dann warnt doppelteNummern)
  lauf("projekte", "angebotNr", NR_FORM.angebote, (p) => (angebotGesendet(p) ? 0 : 1));
  return aenderungen;
}
const angebotGesendet = (p) => !!(p.angebotInfo?.gesendet || (p.angebotFassungen || []).length);
/**
 * Doppelte Belegnummern, die niemand automatisch ändern darf: Rechnungen (ohne stornierte) und gesendete Angebote.
 * Liefert [{ art: "rechnung" | "angebot", nr, eintraege: [{ id, kunde, projektId }] }] für die Warnung im Büro.
 */
export function doppelteNummern(db) {
  const kundeName = (id) => { const k = (db.kunden || []).find((x) => x.id === id); return k ? k.name || k.firma || "" : ""; };
  const aus = [];
  const sammeln = (art, liste, nrVon, eintrag) => {
    const g = new Map();
    for (const x of liste) { const nr = String(nrVon(x) || ""); if (nr) (g.get(nr) || g.set(nr, []).get(nr)).push(x); }
    for (const [nr, l] of g) if (l.length > 1) aus.push({ art, nr, eintraege: [...l].sort(frueher).map(eintrag) });
  };
  sammeln("rechnung", (db.rechnungen || []).filter((r) => !r.storniert), (r) => r.nr, (r) => ({ id: r.id, projektId: r.projektId || "", kunde: r.kunde?.name || r.kunde?.firma || "ohne Kunde" }));
  sammeln("angebot", (db.projekte || []).filter(angebotGesendet), (p) => p.angebotNr, (p) => ({ id: p.id, projektId: p.id, kunde: kundeName(p.kundeId) || p.titel || "ohne Kunde" }));
  return aus;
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
