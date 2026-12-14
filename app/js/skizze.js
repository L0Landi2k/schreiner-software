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

/** Kleinster Unterschied zweier Richtungen in Grad (−180…180). */
export const winkelDiff = (a, b) => ((a - b + 540) % 360) - 180;
const richtung = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD;
const einheit = (grad) => [Math.cos(grad * RAD), Math.sin(grad * RAD)];
/** Projektion von p auf die Gerade durch q mit Richtung d (Einheitsvektor). */
const projizieren = (q, d, p) => { const t = (p[0] - q[0]) * d[0] + (p[1] - q[1]) * d[1]; return [q[0] + t * d[0], q[1] + t * d[1]]; };
/** Schnittpunkt zweier Geraden (Punkt + Richtung), null bei (fast) parallel. */
export function schnittpunkt(p, d, q, e) { return schnitt(p, d, q, e); }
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

  // kurze Striche zittern stärker: etwas großzügiger fangen
  if (o.winkelToleranz > 0 && laenge < o.fangAbstand * 6) o.winkelToleranz = Math.min(22, o.winkelToleranz * 1.5);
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
    // offenes Ende: an vorhandenem Endpunkt oder am eigenen Anfang einrasten, ohne die Winkel zu verlieren
    const startFest = q[0] !== pts[0];
    const ziel = endpunktFangen(pts[n], [...o.endpunkte, q[0]].filter((e) => n > 1 || e !== q[0]), o.fangAbstand * 1.5);
    if (ziel) {
      const d = einheit(ri[n - 1]);
      const p = projizieren(q[n - 1], d, ziel);
      const versatz = abstand(p, ziel);
      if (versatz <= 0.5) q[n] = ziel;
      else if (versatz <= o.fangAbstand) {
        if (n > 1) {
          // letzte Ecke auf der vorletzten Wand so verschieben, dass die letzte Wand (gleiche Richtung) das Ziel trifft
          const ecke = schnitt(q[n - 2], einheit(ri[n - 2]), ziel, d);
          if (ecke && abstand(ecke, q[n - 1]) <= o.fangAbstand * 2) { q[n - 1] = ecke; q[n] = ziel; } else q[n] = p;
        } else if (!startFest && versatz <= o.fangAbstand / 2) {
          // einzelne Linie mit freiem Anfang: parallel verschieben, damit das Ende trifft
          const dx = ziel[0] - p[0], dy = ziel[1] - p[1];
          q[0] = [q[0][0] + dx, q[0][1] + dy]; q[1] = ziel;
        } else if (Math.abs(winkelDiff(richtung(q[0], ziel), ri[0])) <= 1.5) q[1] = ziel;
        else q[1] = p; // beide Enden fest und Winkel passt nicht: Winkel geht vor, Ende bleibt knapp daneben
      } else q[n] = p;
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


// ---------- Nachträglich ausrichten, Nachziehen, Ketten ----------

/**
 * Linienzug ausrichten (Knopf „Rechtwinklig“): jede Richtung auf das nächste Vielfache von raster (Grad,
 * oder eine Funktion Grad → Grad),
 * Ecken als Schnittpunkte neu. pts = [[x,y], …] (geschlossen: letzter Punkt = erster). Gleiche Punktzahl zurück.
 */
export function ausrichten(pts, geschlossen = false, raster = 90) {
  const n = pts.length - 1;
  if (n < 1) return pts.slice();
  const ri = [];
  const fangen = typeof raster === "function" ? raster : (g) => Math.round(g / raster) * raster;
  for (let i = 0; i < n; i++) ri.push(fangen(richtung(pts[i], pts[i + 1])));
  const q = [pts[0].slice()];
  for (let i = 0; i < n; i++) q.push(projizieren(q[i], einheit(ri[i]), pts[i + 1]));
  if (geschlossen && n >= 3) {
    const ecke = schnitt(q[n - 2], einheit(ri[n - 2]), q[0], einheit(ri[n - 1]));
    if (ecke) q[n - 1] = ecke;
    q[n] = q[0];
  }
  return q.map((p) => [Math.round(p[0]), Math.round(p[1])]);
}

/** Endpunkt einer Linie ziehen: Richtung zum festen Ende auf 0/45/90° fangen, vorhandene Ecken gehen vor. */
export function punktZiehen(fest, p, { winkelToleranz = 10, fangAbstand = 24, endpunkte = [] } = {}) {
  const ziel = endpunktFangen(p, endpunkte, fangAbstand);
  if (ziel) return [Math.round(ziel[0]), Math.round(ziel[1])];
  const len = abstand(fest, p);
  if (!winkelToleranz || len < 1) return [Math.round(p[0]), Math.round(p[1])];
  const g = winkelFangen(richtung(fest, p), winkelToleranz), d = einheit(g);
  const t = (p[0] - fest[0]) * d[0] + (p[1] - fest[1]) * d[1];
  return [Math.round(fest[0] + t * d[0]), Math.round(fest[1] + t * d[1])];
}

/**
 * Zieht die neue Strecke eine vorhandene nach? (gleiche Richtung, beide Enden nah an der alten Linie,
 * überwiegend überdeckt). Dann ersetzt sie die alte, statt doppelt darüber zu liegen.
 */
export function zeichnetNach(neu, alt, tol) {
  const a = [alt[0], alt[1]], b = [alt[2], alt[3]], c = [neu[0], neu[1]], d = [neu[2], neu[3]];
  const la = abstand(a, b), ln = abstand(c, d);
  if (la < 1 || ln < 1) return false;
  const w = Math.abs(winkelDiff(richtung(a, b), richtung(c, d)));
  if (Math.min(w, 180 - w) > 15) return false;
  // nur echtes Nachziehen: fast gleich lang, nah an der alten (kurze Striche auf einer Wand sind Fenster/Türen)
  if (ln < 0.7 * la) return false;
  const t = tol;
  const naheNeu = abstandZuStrecke(c, a, b) <= t && abstandZuStrecke(d, a, b) <= t;
  const naheAlt = abstandZuStrecke(a, c, d) <= t && abstandZuStrecke(b, c, d) <= t; // neue ist länger, alte liegt auf ihr
  if (!naheNeu && !naheAlt) return false;
  const e = [(b[0] - a[0]) / la, (b[1] - a[1]) / la];
  const s1 = (c[0] - a[0]) * e[0] + (c[1] - a[1]) * e[1], s2 = (d[0] - a[0]) * e[0] + (d[1] - a[1]) * e[1];
  const ueber = Math.min(la, Math.max(s1, s2)) - Math.max(0, Math.min(s1, s2));
  return ueber >= 0.7 * la;
}

const gleich = (x1, y1, x2, y2) => Math.abs(x1 - x2) <= 0.5 && Math.abs(y1 - y2) <= 0.5;

/**
 * Zusammenhängende Wände ab einer Wand (über gemeinsame Ecken). Ergebnis { ids, punkte, geschlossen }
 * in Zugreihenfolge; Abzweigungen beenden die Kette.
 */
export function kette(waende, startId) {
  const start = waende.find((w) => w.id === startId);
  if (!start) return null;
  const nachbarn = (x, y, ohne) => waende.filter((w) => !ohne.has(w.id) && (gleich(w.p[0], w.p[1], x, y) || gleich(w.p[2], w.p[3], x, y)));
  const alleAn = (x, y) => waende.filter((w) => gleich(w.p[0], w.p[1], x, y) || gleich(w.p[2], w.p[3], x, y)).length;
  const ids = [start.id], benutzt = new Set(ids);
  let pts = [[start.p[0], start.p[1]], [start.p[2], start.p[3]]];
  // nach vorn
  for (;;) {
    const [x, y] = pts.at(-1);
    if (alleAn(x, y) !== 2) break;
    const w = nachbarn(x, y, benutzt)[0];
    if (!w) break;
    benutzt.add(w.id); ids.push(w.id);
    pts.push(gleich(w.p[0], w.p[1], x, y) ? [w.p[2], w.p[3]] : [w.p[0], w.p[1]]);
  }
  const geschlossen = ids.length >= 3 && gleich(pts[0][0], pts[0][1], pts.at(-1)[0], pts.at(-1)[1]);
  if (!geschlossen) {
    // nach hinten
    for (;;) {
      const [x, y] = pts[0];
      if (alleAn(x, y) !== 2) break;
      const w = nachbarn(x, y, benutzt)[0];
      if (!w) break;
      benutzt.add(w.id); ids.unshift(w.id);
      pts.unshift(gleich(w.p[0], w.p[1], x, y) ? [w.p[2], w.p[3]] : [w.p[0], w.p[1]]);
    }
  }
  if (geschlossen) pts[pts.length - 1] = pts[0].slice();
  return { ids, punkte: pts, geschlossen };
}

// ---------- Formen erkennen (Kreis, Ellipse, Bogen) ----------

/** Strich in gleich lange Abschnitte teilen (n Punkte). */
export function gleichmaessig(roh, n = 64) {
  const laengen = [0];
  for (let i = 1; i < roh.length; i++) laengen.push(laengen[i - 1] + abstand(roh[i - 1], roh[i]));
  const gesamt = laengen.at(-1);
  if (!gesamt) return [];
  const out = [];
  let j = 1;
  for (let k = 0; k < n; k++) {
    const s = (gesamt * k) / (n - 1);
    while (j < roh.length - 1 && laengen[j] < s) j++;
    const t = (s - laengen[j - 1]) / ((laengen[j] - laengen[j - 1]) || 1);
    out.push([roh[j - 1][0] + (roh[j][0] - roh[j - 1][0]) * t, roh[j - 1][1] + (roh[j][1] - roh[j - 1][1]) * t]);
  }
  return out;
}

/** Kreis durch Punkte (algebraisch, Kasa). { x, y, r, fehler } mit fehler = mittlere Abweichung / r. */
export function kreisAnpassen(pts) {
  const n = pts.length;
  if (n < 3) return null;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p[0]; my += p[1]; }
  mx /= n; my /= n;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of pts) {
    const u = p[0] - mx, v = p[1] - my;
    suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9) return null;
  const a = 0.5 * (suuu + suvv), b = 0.5 * (svvv + svuu);
  const uc = (a * svv - b * suv) / det, vc = (b * suu - a * suv) / det;
  const x = uc + mx, y = vc + my, r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
  let f = 0;
  for (const p of pts) f += (abstand(p, [x, y]) - r) ** 2;
  return { x, y, r, fehler: Math.sqrt(f / n) / r };
}

/** Ellipse über Hauptachsen (Schwerpunkt + Kovarianz). { x, y, rx, ry, w, fehler } */
export function ellipseAnpassen(pts) {
  const n = pts.length;
  if (n < 5) return null;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p[0]; my += p[1]; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) { const u = p[0] - mx, v = p[1] - my; sxx += u * u; syy += v * v; sxy += u * v; }
  sxx /= n; syy /= n; sxy /= n;
  const w = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const c = Math.cos(w), s = Math.sin(w);
  // Halbachsen aus der Ausdehnung in Achsrichtung (gleichmäßig verteilte Punkte würden sie unterschätzen)
  let u1 = Infinity, u2 = -Infinity, v1 = Infinity, v2 = -Infinity;
  for (const p of pts) { const u = (p[0] - mx) * c + (p[1] - my) * s, v = -(p[0] - mx) * s + (p[1] - my) * c; u1 = Math.min(u1, u); u2 = Math.max(u2, u); v1 = Math.min(v1, v); v2 = Math.max(v2, v); }
  const rx = (u2 - u1) / 2, ry = (v2 - v1) / 2;
  if (!rx || !ry) return null;
  const uc = (u1 + u2) / 2, vc = (v1 + v2) / 2;
  const x = mx + uc * c - vc * s, y = my + uc * s + vc * c;
  let f = 0;
  for (const p of pts) {
    const u = (p[0] - x) * c + (p[1] - y) * s, v = -(p[0] - x) * s + (p[1] - y) * c;
    f += (Math.hypot(u / rx, v / ry) - 1) ** 2;
  }
  return { x, y, rx, ry, w: w / RAD, fehler: Math.sqrt(f / n) };
}

/** Größte Richtungsänderung über je vier Abschnitte (Grad) – Ecken eines Rechtecks sind scharf, Kreise nicht. */
function schaerfsteEcke(g, geschlossen, k = 4) {
  let max = 0;
  const n = g.length;
  for (let i = 0; i < n; i++) {
    if (!geschlossen && (i < k || i > n - 1 - k)) continue;
    const a = g[(i - k + n) % n], b = g[i], c = g[(i + k) % n];
    if (abstand(a, b) < 1e-6 || abstand(b, c) < 1e-6) continue;
    max = Math.max(max, Math.abs(winkelDiff(richtung(b, c), richtung(a, b))));
  }
  return max;
}

/**
 * Freihand-Strich als Form erkennen. Ergebnis:
 *   { art: "kreis", x, y, rx, ry, w }  Kreis oder Ellipse (geschlossen, ohne Ecken)
 *   { art: "bogen", p: [x1,y1,xm,ym,x2,y2] }  offener, gleichmäßig gekrümmter Strich
 *   null  keine Form (dann begradigen)
 * winkelToleranz richtet Ellipsen waagrecht/senkrecht aus; 0 = Drehung so lassen.
 */
export function formErkennen(strich, { winkelToleranz = 10, fangAbstand = 24, minStich = 0.08 } = {}) {
  const roh = punkte(strich);
  if (roh.length < 8) return null;
  let laenge = 0;
  for (let i = 1; i < roh.length; i++) laenge += abstand(roh[i - 1], roh[i]);
  if (laenge < fangAbstand * 3) return null;
  const luecke = abstand(roh[0], roh.at(-1));
  const geschlossen = luecke <= Math.max(fangAbstand * 2, laenge * 0.12);
  const g = gleichmaessig(geschlossen ? [...roh, roh[0]] : roh, 64);
  if (geschlossen) g.pop();
  // gleichmäßig gekrümmt (keine Ecken) und nicht fast gerade
  if (schaerfsteEcke(g, geschlossen) > (geschlossen ? 85 : 60)) return null;
  if (geschlossen) {
    const e = ellipseAnpassen(g);
    if (!e || e.fehler > 0.065) return null;
    let { rx, ry, w } = e;
    if (Math.min(rx, ry) / Math.max(rx, ry) >= 0.85) { const r = (rx + ry) / 2; rx = ry = r; w = 0; }
    else {
      const gf = winkelFangen(w, winkelToleranz || 0);
      if (gf !== w && gf % 90 === 0) w = gf;
      w = ((w % 180) + 180) % 180;
      if (w === 90) { [rx, ry] = [ry, rx]; w = 0; }
    }
    return { art: "kreis", x: Math.round(e.x), y: Math.round(e.y), rx: Math.round(rx), ry: Math.round(ry), w: Math.round(w) };
  }
  const k = kreisAnpassen(g);
  if (!k || k.fehler > 0.05) return null;
  const sehne = abstand(g[0], g.at(-1));
  const mitte = g[Math.floor(g.length / 2)];
  const stich = abstandZuStrecke(mitte, g[0], g.at(-1));
  if (sehne < 1 || stich / sehne < minStich || k.r > laenge * 3) return null; // fast gerade
  const auf = (p) => { const d = abstand(p, [k.x, k.y]) || 1; return [Math.round(k.x + (p[0] - k.x) * k.r / d), Math.round(k.y + (p[1] - k.y) * k.r / d)]; };
  return { art: "bogen", p: [...auf(g[0]), ...auf(mitte), ...auf(g.at(-1))] };
}

/** Kreis durch drei Punkte (für Bögen) oder null, wenn sie auf einer Linie liegen. */
export function kreisDurch(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-6) return null;
  const q = (p) => p[0] * p[0] + p[1] * p[1];
  const x = (q(a) * (b[1] - c[1]) + q(b) * (c[1] - a[1]) + q(c) * (a[1] - b[1])) / d;
  const y = (q(a) * (c[0] - b[0]) + q(b) * (a[0] - c[0]) + q(c) * (b[0] - a[0])) / d;
  return { x, y, r: abstand(a, [x, y]) };
}
