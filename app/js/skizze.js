// Begradigen für die Aufmaß-Skizze: Freihand-Striche werden zu geraden Wänden (0/45/90° oder bewusst schräg),
// Räume schließen rechtwinklig, Enden rasten an vorhandenen Ecken ein. Reine Funktionen
// (Tests: app/tests/skizze.test.mjs); das Blatt selbst steht in blatt.js.

const RAD = Math.PI / 180;
const abstand = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Standardwerte, falls db.regeln.skizze fehlt. */
export const SKIZZE_STANDARD = { winkelToleranz: 10, fangAbstand: 24, glaetten: 14 };

/** Punktliste [[x,y], …] aus einem Strich [x,y,x,y,…]. */
export function punkte(strich) {
  const out = [];
  for (let i = 0; i + 1 < strich.length; i += 2) out.push([strich[i], strich[i + 1]]);
  return out;
}

/** Abstand Punkt–Strecke. */
export function abstandZuStrecke(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  if (!l2) return abstand(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return abstand(p, [a[0] + t * dx, a[1] + t * dy]);
}

/** Ramer-Douglas-Peucker: wenige Eckpunkte aus einem zittrigen Strich. */
export function vereinfachen(pts, eps) {
  if (pts.length < 3) return pts.slice();
  let max = 0, idx = 0;
  const a = pts[0], b = pts.at(-1);
  for (let i = 1; i < pts.length - 1; i++) {
    const d = abstandZuStrecke(pts[i], a, b);
    if (d > max) { max = d; idx = i; }
  }
  if (max <= eps) return [a, b];
  return [...vereinfachen(pts.slice(0, idx + 1), eps).slice(0, -1), ...vereinfachen(pts.slice(idx), eps)];
}

/** Richtung (Grad, 0 = rechts, 90 = nach unten) auf das nächste Vielfache von 45° ziehen, wenn nah genug. */
export function winkelFangen(grad, toleranz) {
  const ziel = Math.round(grad / 45) * 45;
  return Math.abs(grad - ziel) <= toleranz ? ziel : grad;
}

const richtung = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD;
const einheit = (grad) => [Math.cos(grad * RAD), Math.sin(grad * RAD)];
/** Projektion von p auf die Gerade durch q mit Richtung d (Einheitsvektor). */
const projizieren = (q, d, p) => { const t = (p[0] - q[0]) * d[0] + (p[1] - q[1]) * d[1]; return [q[0] + t * d[0], q[1] + t * d[1]]; };
/** Schnittpunkt zweier Geraden (Punkt + Richtung), null bei (fast) parallel. */
function schnitt(p, d, q, e) {
  const n = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(n) < 1e-6) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / n;
  return [p[0] + t * d[0], p[1] + t * d[1]];
}
/** Runden; mit Flächengröße zusätzlich auf die Fläche begrenzen (ohne: endlose Zeichenfläche). */
const gerundet = (p, breite, hoehe) => (breite ? [Math.round(Math.max(0, Math.min(breite, p[0]))), Math.round(Math.max(0, Math.min(hoehe, p[1])))] : [Math.round(p[0]), Math.round(p[1])]);

/** Nächster vorhandener Endpunkt innerhalb des Fangabstands (oder null). */
export function endpunktFangen(p, endpunkte, fang) {
  let best = null, bd = fang;
  for (const e of endpunkte || []) { const d = abstand(p, e); if (d <= bd) { bd = d; best = e; } }
  return best;
}

/** Alle Endpunkte vorhandener Linien. */
export function endpunkte(linien) {
  return (linien || []).flatMap((l) => [[l.p[0], l.p[1]], [l.p[2], l.p[3]]]);
}

/**
 * Einen Freihand-Strich begradigen. Ergebnis: Liste von Strecken [x1,y1,x2,y2] oder null (nur ein Tipp).
 * - Eckpunkte über Ramer-Douglas-Peucker, Richtungen innerhalb der Toleranz auf 0/45/90/135° gezogen,
 *   größere Abweichungen bleiben schräg (bewusst schräge Wand).
 * - Endet der Strich nahe seinem Anfang, wird der Raum geschlossen (letzte Ecke als Schnittpunkt).
 * - Anfang und Ende rasten an vorhandenen Endpunkten ein, damit Wände zusammenhängen.
 */
export function begradigen(strich, opt = {}) {
  const o = { ...SKIZZE_STANDARD, breite: 0, hoehe: 0, endpunkte: [], ...opt };
  const roh = punkte(strich);
  if (roh.length < 2) return null;
  let laenge = 0;
  for (let i = 1; i < roh.length; i++) laenge += abstand(roh[i - 1], roh[i]);
  if (laenge < o.fangAbstand) return null;

  let pts = vereinfachen(roh, o.glaetten);
  // sehr kurze Zwischenstücke (Zittern an Ecken) entfernen
  pts = pts.filter((p, i) => i === 0 || i === pts.length - 1 || (abstand(p, pts[i - 1]) >= o.fangAbstand && abstand(p, pts[i + 1]) >= o.fangAbstand / 2));
  const geschlossen = pts.length >= 4 && abstand(pts[0], pts.at(-1)) <= Math.max(o.fangAbstand * 2, laenge * 0.08);
  if (geschlossen) pts[pts.length - 1] = pts[0];

  // Richtungen fangen und gleiche Richtungen hintereinander zusammenfassen
  let ri = [];
  for (let i = 0; i + 1 < pts.length; i++) ri.push(winkelFangen(richtung(pts[i], pts[i + 1]), o.winkelToleranz));
  for (let i = ri.length - 1; i > 0; i--) {
    if (Math.abs(((ri[i] - ri[i - 1] + 540) % 360) - 180) < 1) { pts.splice(i, 1); ri.splice(i, 1); }
  }
  if (geschlossen && ri.length >= 2 && Math.abs(((ri[0] - ri.at(-1) + 540) % 360) - 180) < 1) {
    // Strich begann mitten in einer Wand: erste und letzte Wand zu einer zusammenfassen, Start in die letzte Ecke
    const start = pts[pts.length - 2];
    pts = [start, ...pts.slice(1, -1)];
    ri = [];
    for (let i = 0; i + 1 < pts.length; i++) ri.push(winkelFangen(richtung(pts[i], pts[i + 1]), o.winkelToleranz));
  }

  // Ecken neu aufbauen: jede Wand behält ihre gefangene Richtung
  const q = [endpunktFangen(pts[0], o.endpunkte, o.fangAbstand) || pts[0]];
  for (let i = 0; i < ri.length; i++) q.push(projizieren(q[i], einheit(ri[i]), pts[i + 1]));

  const n = ri.length;
  if (geschlossen && n >= 3) {
    const ecke = schnitt(q[n - 2], einheit(ri[n - 2]), q[0], einheit(ri[n - 1]));
    if (ecke && abstand(ecke, pts[n - 1]) <= laenge / 2) q[n - 1] = ecke;
    q[n] = q[0];
  } else {
    // offenes Ende: an vorhandenem Endpunkt oder am eigenen Anfang einrasten, ohne die Richtung zu verlieren
    const ziel = endpunktFangen(pts[n], [...o.endpunkte, q[0]].filter((e) => n > 1 || e !== q[0]), o.fangAbstand * 1.5);
    if (ziel) {
      const d = einheit(ri[n - 1]);
      const p = projizieren(q[n - 1], d, ziel);
      q[n] = abstand(p, ziel) <= o.fangAbstand ? ziel : p;
    }
  }

  const out = [];
  for (let i = 0; i < n; i++) {
    const a = gerundet(q[i], o.breite, o.hoehe), b = gerundet(q[i + 1], o.breite, o.hoehe);
    if (abstand(a, b) >= 2) out.push([...a, ...b]);
  }
  return out.length ? out : null;
}

/** Hat die Wand/Maßlinie ein Maß? */
export const hatMass = (l) => Number(l?.mm) > 0;

/** Länge einer Linie in Skizzen-Einheiten. */
export const linienLaenge = (l) => Math.hypot(l.p[2] - l.p[0], l.p[3] - l.p[1]);

/** Winkel einer Linie gegen die Waagrechte in Grad (0–179), z. B. für Schrägen. */
export function linienWinkel(l) {
  const g = Math.round(Math.atan2(l.p[3] - l.p[1], l.p[2] - l.p[0]) / RAD);
  return ((g % 180) + 180) % 180;
}

/** Maß für die Anzeige: 2350 → „2.350“ (mm, ohne Einheit). */
export function massText(mm) {
  const n = Math.round(Number(mm) || 0);
  return n ? new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 }).format(n) : "";
}

