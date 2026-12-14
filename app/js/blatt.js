// Aufmaß-Blatt: endlose Zeichenfläche mit Strichen, Wänden (begradigt, mit Maß), Maßlinien, Text,
// Handschrift-Notizen und Fotos. Reine Funktionen (Tests: app/tests/blatt.test.mjs), Oberfläche in aufmass.js.
//
// Datenform am Aufmaß: a.blatt = { v: 1, elemente: [...] }, Koordinaten in Blatt-Einheiten (1 = 1 Bildschirmpunkt bei 100 %).
//   strich { id, art: "strich", p: [x,y,…], f, d }        Freihand
//   wand   { id, art: "wand",   p: [x1,y1,x2,y2], f, d, mm } begradigte Linie mit Maß
//   mass   { id, art: "mass",   p: [x1,y1,x2,y2], f, mm }    Maßlinie mit Endstrichen (auch auf Fotos)
//   text   { id, art: "text",   x, y, t, f, g }              Beschriftung (g = Schriftgröße)
//   notiz  { id, art: "notiz",  x, y, b, h, s: [[…]], t }    Handschrift (s in 0…1000 × 0…500), t = erkannter Text
//   foto   { id, art: "foto",   x, y, b, h, foto }           Foto (Verweis wie in a.fotos)
//   kreis  { id, art: "kreis",  x, y, rx, ry, w, f, d, mm }  Kreis/Ellipse (Mitte x/y, Drehung w in Grad, mm = Durchmesser)
//   bogen  { id, art: "bogen",  p: [x1,y1,xm,ym,x2,y2], f, d } Kreisbogen durch drei Punkte
//   pfeil  { id, art: "pfeil",  p: [x1,y1,x2,y2], f, d }     Hinweispfeil (Spitze am Ende)
//   Notizen direkt auf dem Blatt: notiz mit sk (Striche relativ zu x/y, Maßstab sc), sf/sd = Farbe/Dicke,
//   zeige "text" = erkannten Text statt Handschrift zeigen. Wände aus einem Zug tragen zug (gemeinsame ID),
//   der erste zusätzlich roh (gezeichneter Strich), damit man nachträglich zwischen eingerastet/frei/Freihand wechseln kann.
// Alte Aufmaße haben nur a.skizze = { striche } auf 1000 × 600; blattVon() liest sie ohne sie zu ändern.

import { abstandZuStrecke, massText, hatMass, kreisDurch } from "./skizze.js";

/** Elemente mit Punktliste p. */
const MIT_P = { strich: 2, wand: 4, mass: 4, pfeil: 4, bogen: 6 };
export const istLinie = (e) => e?.art in MIT_P;

export const FARBEN = [
  { id: "#1b1c1a", name: "Schwarz" },
  { id: "#c62828", name: "Rot" },
  { id: "#1565c0", name: "Blau" },
  { id: "#2e7d32", name: "Grün" },
  { id: "#b7791f", name: "Eiche" },
];
export const DICKEN = [{ id: 2, name: "Fein" }, { id: 4, name: "Mittel" }, { id: 8, name: "Dick" }];
export const NOTIZ = { b: 1000, h: 500 }; // Schreibfläche der Handschrift-Notiz
const TINTE = FARBEN[0].id;

/** Blatt eines Aufmaßes zum Ansehen (ohne das Aufmaß zu ändern). Alte Skizzen werden umgerechnet. */
/** Element mit gültiger Form (kaputte Einträge aus der Teamdatei werden übersprungen). */
export function gueltig(e) {
  if (!e || typeof e !== "object") return false;
  if (e.art in MIT_P) return Array.isArray(e.p) && e.p.length >= MIT_P[e.art] && e.p.every(Number.isFinite);
  if (e.art === "kreis") return [e.x, e.y, e.rx, e.ry].every(Number.isFinite) && e.rx > 0 && e.ry > 0;
  if (["text", "notiz", "foto"].includes(e.art)) return Number.isFinite(e.x) && Number.isFinite(e.y) && (e.art === "text" || (Number.isFinite(e.b) && Number.isFinite(e.h)));
  return false;
}

export function blattVon(a) {
  if (a?.blatt?.elemente) return a.blatt;
  return blattAusSkizze(a?.skizze);
}
/** Neues Blatt aus einer alten Skizze (Striche auf 1000 × 600, Linien aus der Zwischenversion). */
export function blattAusSkizze(s) {
  const elemente = [];
  (s?.striche || []).forEach((p, i) => p.length >= 2 && elemente.push({ id: "alt" + i, art: "strich", p: p.slice(), f: TINTE, d: 5 }));
  (s?.linien || []).forEach((l) => elemente.push({ id: l.id, art: "wand", p: l.p.slice(), f: TINTE, d: 5, mm: l.mm ?? null }));
  return { v: 1, elemente };
}
export const blattLeer = (b) => !(b?.elemente?.length);

/** Begrenzung eines Elements { x1, y1, x2, y2 }. */
export function elementBox(e, mitSchild = true) {
  if (e.art in MIT_P) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    const pts = e.art === "bogen" ? bogenPunkte(e.p, 24) : e.p;
    for (let i = 0; i + 1 < pts.length; i += 2) { x1 = Math.min(x1, pts[i]); x2 = Math.max(x2, pts[i]); y1 = Math.min(y1, pts[i + 1]); y2 = Math.max(y2, pts[i + 1]); }
    const r = (e.d || 2) / 2 + ((e.art === "wand" || e.art === "mass") && mitSchild ? 24 : e.art === "pfeil" ? 12 : 0); // Platz für Maßschild/Spitze
    return { x1: x1 - r, y1: y1 - r, x2: x2 + r, y2: y2 + r };
  }
  if (e.art === "kreis") {
    const w = (e.w || 0) * Math.PI / 180, c = Math.cos(w), s = Math.sin(w);
    const hx = Math.hypot(e.rx * c, e.ry * s), hy = Math.hypot(e.rx * s, e.ry * c), r = (e.d || 2) / 2 + (mitSchild && hatMass(e) ? 40 : 0);
    return { x1: e.x - hx - (e.d || 2) / 2, y1: e.y - hy - r, x2: e.x + hx + (e.d || 2) / 2, y2: e.y + hy + (e.d || 2) / 2 };
  }
  if (e.art === "text") {
    const zeilen = String(e.t || "").split("\n"), g = e.g || 24;
    const b = Math.max(...zeilen.map((z) => z.length), 1) * g * 0.58;
    return { x1: e.x, y1: e.y - g, x2: e.x + b, y2: e.y - g + zeilen.length * g * 1.25 };
  }
  return { x1: e.x, y1: e.y, x2: e.x + (e.b || 0), y2: e.y + (e.h || 0) };
}

/** Begrenzung aller Elemente (oder null bei leerem Blatt). */
export function grenzen(blatt) {
  const el = (blatt?.elemente || []).filter(gueltig);
  if (!el.length) return null;
  const g = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  for (const e of el) { const b = elementBox(e); g.x1 = Math.min(g.x1, b.x1); g.y1 = Math.min(g.y1, b.y1); g.x2 = Math.max(g.x2, b.x2); g.y2 = Math.max(g.y2, b.y2); }
  return g;
}

/** viewBox für eine Vorschau: alles sichtbar, etwas Rand, mindestens im Seitenverhältnis 5:3 gefüllt. */
export function vorschauBox(blatt, verhaeltnis = 5 / 3, rand = 24) {
  const g = grenzen(blatt);
  if (!g) return "0 0 1000 600";
  let x = g.x1 - rand, y = g.y1 - rand, b = g.x2 - g.x1 + 2 * rand, h = g.y2 - g.y1 + 2 * rand;
  if (b / h > verhaeltnis) { const nh = b / verhaeltnis; y -= (nh - h) / 2; h = nh; } else { const nb = h * verhaeltnis; x -= (nb - b) / 2; b = nb; }
  return [x, y, b, h].map((n) => Math.round(n)).join(" ");
}

/** Ansicht (x, y = linke obere Ecke in Blatt-Einheiten, z = Zoom), die alles in w × h Bildpunkte einpasst. */
export function einpassen(blatt, w, h, rand = 40) {
  const g = grenzen(blatt);
  if (!g) return { x: 0, y: 0, z: 1 };
  const z = Math.max(0.1, Math.min(3, Math.min((w - 2 * rand) / Math.max(1, g.x2 - g.x1), (h - 2 * rand) / Math.max(1, g.y2 - g.y1))));
  return { x: (g.x1 + g.x2) / 2 - w / 2 / z, y: (g.y1 + g.y2) / 2 - h / 2 / z, z };
}

/** Zoomen um einen Bildschirmpunkt (px, py relativ zur Fläche): der Punkt bleibt unter dem Finger. */
export function zoomUm(ansicht, px, py, faktor, min = 0.1, max = 8) {
  const z = Math.max(min, Math.min(max, ansicht.z * faktor));
  const wx = ansicht.x + px / ansicht.z, wy = ansicht.y + py / ansicht.z;
  return { x: wx - px / z, y: wy - py / z, z };
}

/** Element unter einem Punkt (oberstes zuerst). Fotos nur, wenn mitFotos. */
export function elementBei(blatt, p, tol, { mitFotos = true, arten = null } = {}) {
  const el = (blatt?.elemente || []).filter(gueltig);
  for (let i = el.length - 1; i >= 0; i--) {
    const e = el[i];
    if (arten && !arten.includes(e.art)) continue;
    if (e.art === "foto" && !mitFotos) continue;
    if (trifft(e, p, tol)) return e;
  }
  return null;
}
export function trifft(e, p, tol) {
  if (e.art in MIT_P) {
    const t = tol + (e.d || 2) / 2;
    if (e.p.length === 2) return Math.hypot(p[0] - e.p[0], p[1] - e.p[1]) <= t;
    const pts = e.art === "bogen" ? bogenPunkte(e.p, 32) : e.p;
    for (let i = 0; i + 3 < pts.length; i += 2) if (abstandZuStrecke(p, [pts[i], pts[i + 1]], [pts[i + 2], pts[i + 3]]) <= t) return true;
    if ((e.art === "wand" || e.art === "mass") && hatMass(e)) { const m = massPunkt(e, tol * 1.6); if (Math.hypot(p[0] - m[0], p[1] - m[1]) <= tol * 2.2) return true; }
    return false;
  }
  if (e.art === "kreis") {
    const w = -(e.w || 0) * Math.PI / 180, dx = p[0] - e.x, dy = p[1] - e.y;
    const u = dx * Math.cos(w) - dy * Math.sin(w), v = dx * Math.sin(w) + dy * Math.cos(w);
    const k = Math.hypot(u / e.rx, v / e.ry);
    if (Math.abs(k - 1) * Math.min(e.rx, e.ry) <= tol + (e.d || 2) / 2) return true;
    if (hatMass(e)) { const m = massPunkt(e, tol * 1.6); return Math.hypot(p[0] - m[0], p[1] - m[1]) <= tol * 2.2; }
    return false;
  }
  const b = elementBox(e);
  return p[0] >= b.x1 - tol && p[0] <= b.x2 + tol && p[1] >= b.y1 - tol && p[1] <= b.y2 + tol;
}

/** Element verschieben (gibt ein neues Objekt zurück). */
export function verschoben(e, dx, dy) {
  const r = (v) => Math.round(v * 100) / 100;
  if (Array.isArray(e.p)) return { ...e, p: e.p.map((v, i) => r(v + (i % 2 ? dy : dx))) };
  return { ...e, x: r(e.x + dx), y: r(e.y + dy) };
}

/** Wände und Maßlinien in Zeichenreihenfolge (Ziel für Maße vom Laser). */
export const messbare = (blatt) => (blatt?.elemente || []).filter((e) => (e.art === "wand" || e.art === "mass" || (e.art === "kreis" && (!e.nurForm || hatMass(e)))) && gueltig(e));
/** Nächste Wand/Maßlinie ohne Maß nach der angegebenen (im Kreis). */
export function naechstesOffen(blatt, nachId) {
  const l = messbare(blatt);
  const s = l.findIndex((e) => e.id === nachId);
  for (let k = 1; k <= l.length; k++) { const e = l[(s + k + l.length) % l.length]; if (e && !hatMass(e)) return e; }
  return null;
}

/** Stelle des Maßschilds: Mitte, ein Stück nach links oben versetzt (senkrecht zur Linie). */
export function massPunkt(e, versatz = 22) {
  if (e.art === "kreis") { const b = elementBox(e, false); return [e.x, b.y1 - versatz]; }
  const [x1, y1, x2, y2] = e.p;
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  let nx = (y2 - y1) / len, ny = -(x2 - x1) / len;
  if (ny > 0 || (ny === 0 && nx > 0)) { nx = -nx; ny = -ny; } // immer nach oben bzw. links
  return [(x1 + x2) / 2 + nx * versatz, (y1 + y2) / 2 + ny * versatz];
}

/** Text in Zeilen umbrechen (für Notizen). */
export function umbrechen(text, zeichen) {
  const out = [];
  for (const absatz of String(text || "").split("\n")) {
    let z = "";
    for (const w of absatz.split(/\s+/).filter(Boolean)) {
      if (z && (z + " " + w).length > zeichen) { out.push(z); z = w; } else z = z ? z + " " + w : w;
    }
    out.push(z);
  }
  return out;
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const farbe = (f) => (/^#[0-9a-f]{6}$/i.test(f || "") ? f : TINTE);
const n = (v) => Math.round(Number(v) * 100) / 100;

/** Bogen durch drei Punkte als Punktliste (zum Treffen und für Grenzen). */
export function bogenPunkte(p, n = 24) {
  const [a, m, b] = [[p[0], p[1]], [p[2], p[3]], [p[4], p[5]]];
  const k = kreisDurch(a, m, b);
  if (!k) return p.slice();
  const wa = Math.atan2(a[1] - k.y, a[0] - k.x), wm = Math.atan2(m[1] - k.y, m[0] - k.x), wb = Math.atan2(b[1] - k.y, b[0] - k.x);
  const norm = (w) => ((w % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // Richtung so wählen, dass der Mittelpunkt auf dem Weg liegt
  let span = norm(wb - wa);
  if (norm(wm - wa) > span) span -= 2 * Math.PI;
  const out = [];
  for (let i = 0; i <= n; i++) { const w = wa + span * i / n; out.push(k.x + k.r * Math.cos(w), k.y + k.r * Math.sin(w)); }
  return out;
}
/** SVG-Pfad eines Bogens (echter Kreisbogen). */
export function bogenPfad(p) {
  const k = kreisDurch([p[0], p[1]], [p[2], p[3]], [p[4], p[5]]);
  if (!k) return `M${n(p[0])} ${n(p[1])}L${n(p[4])} ${n(p[5])}`;
  const kreuz = (p[2] - p[0]) * (p[5] - p[1]) - (p[3] - p[1]) * (p[4] - p[0]);
  const gross = Math.hypot(p[2] - (p[0] + p[4]) / 2, p[3] - (p[1] + p[5]) / 2) > k.r ? 1 : 0;
  return `M${n(p[0])} ${n(p[1])}A${n(k.r)} ${n(k.r)} 0 ${gross} ${kreuz > 0 ? 1 : 0} ${n(p[4])} ${n(p[5])}`;
}

/** SVG-Pfad aus einer Punktliste (mit Punkt für einen Tipp). */
export function pfadVon(p) {
  if (!p || p.length < 2) return "";
  let d = `M${n(p[0])} ${n(p[1])}`;
  for (let i = 2; i + 1 < p.length; i += 2) d += `L${n(p[i])} ${n(p[i + 1])}`;
  if (p.length === 2) d += "l0.1 0.1";
  return d;
}

function schild(x, y, text, { aktiv = false, offen = false, g = 17 } = {}) {
  const b = Math.max(3, text.length) * g * 0.62 + g * 0.7, h = g * 1.6;
  const kl = "schild" + (aktiv ? " aktiv" : "") + (offen ? " offen" : "");
  return `<g class="${kl}"><rect x="${n(x - b / 2)}" y="${n(y - h / 2)}" width="${n(b)}" height="${n(h)}" rx="${n(h / 2)}" stroke-width="${n(g / 14)}"/><text x="${n(x)}" y="${n(y + g * 0.36)}" font-size="${g}" text-anchor="middle">${esc(text)}</text></g>`;
}

/**
 * SVG-Inhalt (ohne <svg>-Hülle) eines Blatts. opt: { fotoSrc(ref), auswahl: id, ziel: id, mitSchildern, massstab }
 * massstab: Größe der Maßschilder (im Werkzeug 1/Zoom, damit sie am Bildschirm immer gleich groß sind).
 * Ein Inhalt für Zeichenfläche, Vorschau, Druck und PDF-Bild.
 */
export function blattSvg(blatt, opt = {}) {
  const { fotoSrc = (r) => r, auswahl = "", ziel = "", mitSchildern = true, massstab = 1 } = opt;
  const teile = [], schilder = [];
  const nummer = {};
  if (opt.nummern) masseListe(blatt).forEach((m) => { nummer[m.id] = m.kurz; });
  for (const e of (blatt?.elemente || []).filter(gueltig)) {
    const sel = e.id === auswahl ? ' data-auswahl="1"' : "";
    const id = ` data-id="${esc(e.id)}"`;
    if (e.art === "strich" || e.art === "bogen") {
      teile.push(`<path${id}${sel} class="el ${e.art}" d="${e.art === "bogen" ? bogenPfad(e.p) : pfadVon(e.p)}" stroke="${farbe(e.f)}" stroke-width="${n(e.d || 4)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
    } else if (e.art === "pfeil") {
      const [x1, y1, x2, y2] = e.p, d = e.d || 3, len = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      const s = Math.min(len * 0.45, 10 + d * 3);
      const k = `M${n(x2 - ux * s - uy * s * 0.55)} ${n(y2 - uy * s + ux * s * 0.55)}L${n(x2)} ${n(y2)}L${n(x2 - ux * s + uy * s * 0.55)} ${n(y2 - uy * s - ux * s * 0.55)}`;
      teile.push(`<path${id}${sel} class="el pfeil" d="M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}${k}" stroke="${farbe(e.f)}" stroke-width="${n(d)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
    } else if (e.art === "kreis") {
      const dreh = e.w ? ` transform="rotate(${n(e.w)} ${n(e.x)} ${n(e.y)})"` : "";
      teile.push(`<ellipse${id}${sel} class="el kreis${e.id === ziel ? " ziel" : ""}" cx="${n(e.x)}" cy="${n(e.y)}" rx="${n(e.rx)}" ry="${n(e.ry)}"${dreh} stroke="${farbe(e.f)}" stroke-width="${n(e.d || 4)}" fill="none"/>`);
      if (mitSchildern && (hatMass(e) || e.id === ziel)) {
        const [mx, my] = massPunkt(e, 22 * massstab);
        schilder.push(schild(mx, my, (nummer[e.id] ? nummer[e.id] + " · " : "") + "Ø " + (hatMass(e) ? massText(e.mm) : "?"), { aktiv: e.id === ziel, offen: !hatMass(e), g: 17 * massstab }));
      }
    } else if (e.art === "wand" || e.art === "mass") {
      const [x1, y1, x2, y2] = e.p, d = e.art === "mass" ? Math.max(1.5, (e.d || 2)) : e.d || 4;
      let extra = "";
      if (e.art === "mass") {
        const len = Math.hypot(x2 - x1, y2 - y1) || 1, nx = -(y2 - y1) / len * 9, ny = (x2 - x1) / len * 9;
        extra = `M${n(x1 - nx)} ${n(y1 - ny)}L${n(x1 + nx)} ${n(y1 + ny)}M${n(x2 - nx)} ${n(y2 - ny)}L${n(x2 + nx)} ${n(y2 + ny)}`;
      }
      const kl = `el ${e.art}${e.id === ziel ? " ziel" : ""}${hatMass(e) ? "" : " ohne-mass"}`;
      teile.push(`<path${id}${sel} class="${kl}" d="M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}${extra}" stroke="${farbe(e.f)}" stroke-width="${n(d)}" fill="none" stroke-linecap="round"/>`);
      if (mitSchildern && (hatMass(e) || e.id === ziel)) {
        const [mx, my] = massPunkt(e, 22 * massstab);
        schilder.push(schild(mx, my, (nummer[e.id] ? nummer[e.id] + " · " : "") + (hatMass(e) ? massText(e.mm) : "?"), { aktiv: e.id === ziel, offen: !hatMass(e), g: 17 * massstab }));
      }
    } else if (e.art === "text") {
      const g = e.g || 24, zeilen = String(e.t || "").split("\n");
      teile.push(`<text${id}${sel} class="el text" x="${n(e.x)}" y="${n(e.y)}" font-size="${n(g)}" fill="${farbe(e.f)}">${zeilen.map((z, i) => `<tspan x="${n(e.x)}" dy="${i ? n(g * 1.25) : 0}">${esc(z) || " "}</tspan>`).join("")}</text>`);
    } else if (e.art === "notiz" && Array.isArray(e.sk)) {
      // Handschrift direkt auf dem Blatt: bleibt als Handschrift stehen; erkannter Text auf Wunsch statt dessen
      if (e.zeige === "text" && e.t) {
        const g = Math.max(12, Math.min(48, e.h / Math.max(1, String(e.t).split("\n").length) / 1.3)), z = String(e.t).split("\n");
        teile.push(`<g${id}${sel} class="el notiz"><rect x="${n(e.x)}" y="${n(e.y)}" width="${n(e.b)}" height="${n(e.h)}" fill="transparent"/><text x="${n(e.x)}" y="${n(e.y + g)}" font-size="${n(g)}" fill="${farbe(e.sf)}">${z.map((t, i) => `<tspan x="${n(e.x)}" dy="${i ? n(g * 1.25) : 0}">${esc(t) || " "}</tspan>`).join("")}</text></g>`);
      } else {
        const sc = Number(e.sc) > 0 ? e.sc : 1;
        const marke = opt.marken && e.t ? `<g class="notiz-marke"><circle cx="${n(e.x + e.b)}" cy="${n(e.y)}" r="${n(9 * massstab)}"/><text x="${n(e.x + e.b)}" y="${n(e.y + 4 * massstab)}" font-size="${n(11 * massstab)}" text-anchor="middle">T</text></g>` : "";
        teile.push(`<g${id}${sel} class="el notiz hand"><rect x="${n(e.x)}" y="${n(e.y)}" width="${n(e.b)}" height="${n(e.h)}" fill="transparent"/><path transform="translate(${n(e.x)} ${n(e.y)}) scale(${n(sc * 1000) / 1000})" d="${e.sk.map(pfadVon).join("")}" stroke="${farbe(e.sf)}" stroke-width="${n((e.sd || 3) / sc)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>${marke}</g>`);
      }
    } else if (e.art === "notiz") {
      const inhalt = e.t
        ? (() => { const g = Math.max(12, Math.min(26, e.h / 8)); const z = umbrechen(e.t, Math.max(8, Math.floor((e.b - 24) / (g * 0.55)))); return `<text x="${n(e.x + 12)}" y="${n(e.y + 12 + g)}" font-size="${n(g)}" fill="#1b1c1a">${z.map((t, i) => `<tspan x="${n(e.x + 12)}" dy="${i ? n(g * 1.3) : 0}">${esc(t) || " "}</tspan>`).join("")}</text>`; })()
        : `<g transform="translate(${n(e.x)} ${n(e.y)}) scale(${n(e.b / NOTIZ.b * 1000) / 1000} ${n(e.h / NOTIZ.h * 1000) / 1000})"><path d="${(e.s || []).map(pfadVon).join("")}" stroke="#1b1c1a" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>`;
      teile.push(`<g${id}${sel} class="el notiz"><rect x="${n(e.x)}" y="${n(e.y)}" width="${n(e.b)}" height="${n(e.h)}" rx="10" fill="#fff6d8" stroke="#e5d39a"/>${inhalt}</g>`);
    } else if (e.art === "foto") {
      teile.push(`<g${id}${sel} class="el foto"><image href="${esc(fotoSrc(e.foto))}" x="${n(e.x)}" y="${n(e.y)}" width="${n(e.b)}" height="${n(e.h)}" preserveAspectRatio="xMidYMid slice"/><rect x="${n(e.x)}" y="${n(e.y)}" width="${n(e.b)}" height="${n(e.h)}" fill="none" stroke="#d9d4c8"/></g>`);
    }
    if (sel) { const b = elementBox(e, false), r = 8 * massstab; teile.push(`<rect class="auswahl-rahmen" x="${n(b.x1 - r)}" y="${n(b.y1 - r)}" width="${n(b.x2 - b.x1 + 2 * r)}" height="${n(b.y2 - b.y1 + 2 * r)}" rx="${n(r)}" fill="none"/>`); }
  }
  // Fotos zuunterst, damit Bemaßung und Beschriftung darüber liegen
  const fotos = teile.filter((t) => t.includes('class="el foto"')), rest = teile.filter((t) => !t.includes('class="el foto"'));
  return [...fotos, ...rest, ...schilder, ...(opt.extra ? [opt.extra] : [])].join("");
}

/** Liste der Maße aus der Zeichnung für Druck und Kalkulation. */
export function masseListe(blatt) {
  let w = 0, m = 0, k = 0;
  return messbare(blatt).map((e) => {
    if (e.art === "kreis") { const nr = ++k; return { id: e.id, name: `Kreis ${nr} (Ø)`, kurz: "K" + nr, mm: hatMass(e) ? Math.round(Number(e.mm)) : null }; }
    const nr = e.art === "wand" ? ++w : ++m;
    return { id: e.id, name: e.art === "wand" ? `Wand ${nr}` : `Maß ${nr}`, kurz: (e.art === "wand" ? "W" : "M") + nr, mm: hatMass(e) ? Math.round(Number(e.mm)) : null };
  });
}

/** Eigenständiges SVG (für Bild/Druck). fotoSrc muss Daten-Adressen liefern, sonst fehlen Fotos im Bild. */
export function blattSvgDatei(blatt, fotoSrc) {
  const g = grenzen(blatt) || { x1: 0, y1: 0, x2: 1000, y2: 600 };
  const massstab = Math.max(1, Math.max(g.x2 - g.x1, g.y2 - g.y1) / 900), rand = 30 + 50 * massstab; // Platz für die größeren Schilder
  const x = g.x1 - rand, y = g.y1 - rand, b = g.x2 - g.x1 + 2 * rand, h = g.y2 - g.y1 + 2 * rand;
  const stil = `<style>text{font-family:Inter,Arial,sans-serif}.schild rect{fill:#fff;stroke:#1b1c1a;stroke-width:1.2}.schild text{fill:#1b1c1a;font-weight:600}.schild.offen rect{stroke-dasharray:4 3}.auswahl-rahmen{display:none}</style>`;
  return { b, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(x)} ${n(y)} ${n(b)} ${n(h)}" width="${Math.round(b)}" height="${Math.round(h)}">${stil}<rect x="${n(x)}" y="${n(y)}" width="${n(b)}" height="${n(h)}" fill="#fff"/>${blattSvg(blatt, { fotoSrc, nummern: true, massstab })}</svg>` };
}

/** Text in Teile zerlegen, Telefonnummern (beginnen mit 0 oder +, mind. 7 Ziffern) als { text, tel }. */
export function telefonTeile(t) {
  const out = [], re = /(?:\+[1-9]|\b0[1-9])[\d /()-]{5,}\d/g;
  let pos = 0, m;
  const text = String(t || "");
  while ((m = re.exec(text))) {
    const ziffern = m[0].replace(/[^\d+]/g, "");
    if (ziffern.replace("+", "").length < 7) continue;
    if (m.index > pos) out.push({ text: text.slice(pos, m.index) });
    out.push({ text: m[0], tel: ziffern });
    pos = m.index + m[0].length;
  }
  if (pos < text.length) out.push({ text: text.slice(pos) });
  return out;
}
