// Abgleich des gemeinsamen Datenstands (Teamdatei).
// Jeder Datensatz trägt einen Zeitstempel seiner letzten Änderung (_g), jedes Einstellungsfeld einen
// Stempel, jedes Löschen einen Vermerk. Zusammengeführt wird je Datensatz nach „neuester Stand gilt“.
// Das Verfahren ist unempfindlich gegen überschriebene oder veraltete Dateien (z. B. durch OneDrive):
// Fehlt ein Datensatz in der Datei ohne Löschvermerk, wird er beim nächsten Abgleich wieder ergänzt.
// Reine Funktionen, ohne Oberfläche.

export const LISTEN = ["kunden", "projekte", "bestellungen", "rechnungen", "lieferscheine", "post", "termine", "zeiten", "benutzer", "rollen", "terminarten", "uhren", "belege", "materialien", "leistungen", "lieferanten", "moebeltypen", "bausteine", "aufgaben"];
export const OBJEKTE = ["firma", "werte", "texte", "regeln", "outlook"];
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
  for (const k of LISTEN) {
    const b = new Map((basis[k] || []).map((x) => [x.id, x]));
    const da = new Set();
    for (const x of lokal[k] || (lokal[k] = [])) {
      da.add(x.id);
      const alt = b.get(x.id);
      x._g = alt && kern(alt) === kern(x) ? alt._g || 0 : jetzt;
    }
    for (const id of b.keys()) if (!da.has(id)) (lokal.geloescht[k] ||= {})[id] = jetzt;
  }
  for (const k of OBJEKTE) for (const f of Object.keys(lokal[k] || {})) if (!gleich(lokal[k][f], basis[k]?.[f])) lokal.stempel[`${k}.${f}`] = jetzt;
  for (const k of EINFACH) if (!gleich(lokal[k], basis[k])) lokal.stempel[k] = jetzt;
  return lokal;
}

/** Zwei gestempelte Stände zusammenführen. Ergebnis ist unabhängig von der Reihenfolge der Abgleiche. */
export function zusammenfuehren(lokal, fern) {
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
    for (const x of lokal[k] || []) {
      const y = f.get(x.id);
      const sieger = y && (y._g || 0) > (x._g || 0) ? y : x;
      if (lebt(sieger)) liste.push(sieger);
    }
    out[k] = liste;
  }
  const st = (s, key) => s.stempel?.[key] || 0;
  for (const k of OBJEKTE) {
    out[k] = {};
    for (const f of new Set([...Object.keys(lokal[k] || {}), ...Object.keys(fern[k] || {})])) {
      const key = `${k}.${f}`;
      const nimmFern = fern[k]?.[f] !== undefined && (lokal[k]?.[f] === undefined || st(fern, key) > st(lokal, key));
      out[k][f] = nimmFern ? fern[k][f] : lokal[k][f];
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

/** Zusammengeführten Stand in die laufende Datenbank übernehmen; inhaltlich unveränderte Datensätze bleiben dieselben Objekte. */
export function uebernehmen(db, stand) {
  let geaendert = false;
  for (const k of LISTEN) {
    const alt = new Map((db[k] || []).map((x) => [x.id, x]));
    const neu = (stand[k] || []).map((x) => { const a = alt.get(x.id); return a && kern(a) === kern(x) ? a : JSON.parse(JSON.stringify(x)); });
    if ((db[k] || []).length !== neu.length || neu.some((x, i) => x !== db[k][i])) { db[k] = neu; geaendert = true; }
  }
  for (const k of OBJEKTE) for (const [f, v] of Object.entries(stand[k] || {})) if (!gleich(db[k][f], v)) { db[k][f] = v; geaendert = true; }
  for (const k of [...EINFACH, "nummern", "lagerbuch"]) if (stand[k] !== undefined && !gleich(db[k], stand[k])) { db[k] = stand[k]; geaendert = true; }
  return geaendert;
}
