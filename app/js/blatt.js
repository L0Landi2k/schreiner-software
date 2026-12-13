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
// Alte Aufmaße haben nur a.skizze = { striche } auf 1000 × 600; blattVon() liest sie ohne sie zu ändern.

import { abstandZuStrecke, massText, hatMass } from "./skizze.js";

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
  if (e.art === "strich" || e.art === "wand" || e.art === "mass") return Array.isArray(e.p) && e.p.length >= (e.art === "strich" ? 2 : 4) && e.p.every(Number.isFinite);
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
  if (e.art === "strich" || e.art === "wand" || e.art === "mass") {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i + 1 < e.p.length; i += 2) { x1 = Math.min(x1, e.p[i]); x2 = Math.max(x2, e.p[i]); y1 = Math.min(y1, e.p[i + 1]); y2 = Math.max(y2, e.p[i + 1]); }
    const r = (e.d || 2) / 2 + (e.art === "strich" || !mitSchild ? 0 : 24); // Platz für Maßschild
    return { x1: x1 - r, y1: y1 - r, x2: x2 + r, y2: y2 + r };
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
  if (e.art === "strich" || e.art === "wand" || e.art === "mass") {
    const t = tol + (e.d || 2) / 2;
    if (e.p.length === 2) return Math.hypot(p[0] - e.p[0], p[1] - e.p[1]) <= t;
    for (let i = 0; i + 3 < e.p.length; i += 2) if (abstandZuStrecke(p, [e.p[i], e.p[i + 1]], [e.p[i + 2], e.p[i + 3]]) <= t) return true;
    if (e.art !== "strich" && hatMass(e)) { const m = massPunkt(e, tol * 1.6); if (Math.hypot(p[0] - m[0], p[1] - m[1]) <= tol * 2.2) return true; }
    return false;
  }
  const b = elementBox(e);
  return p[0] >= b.x1 - tol && p[0] <= b.x2 + tol && p[1] >= b.y1 - tol && p[1] <= b.y2 + tol;
}

/** Element verschieben (gibt ein neues Objekt zurück). */
export function verschoben(e, dx, dy) {
  if (Array.isArray(e.p)) return { ...e, p: e.p.map((v, i) => Math.round(v + (i % 2 ? dy : dx))) };
  return { ...e, x: Math.round(e.x + dx), y: Math.round(e.y + dy) };
}

/** Wände und Maßlinien in Zeichenreihenfolge (Ziel für Maße vom Laser). */
export const messbare = (blatt) => (blatt?.elemente || []).filter((e) => (e.art === "wand" || e.art === "mass") && gueltig(e));
/** Nächste Wand/Maßlinie ohne Maß nach der angegebenen (im Kreis). */
export function naechstesOffen(blatt, nachId) {
  const l = messbare(blatt);
  const s = l.findIndex((e) => e.id === nachId);
  for (let k = 1; k <= l.length; k++) { const e = l[(s + k + l.length) % l.length]; if (e && !hatMass(e)) return e; }
  return null;
}

/** Stelle des Maßschilds: Mitte, ein Stück nach links oben versetzt (senkrecht zur Linie). */
export function massPunkt(e, versatz = 22) {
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
const n = (v) => Math.round(Number(v) * 10) / 10;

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
    if (e.art === "strich") {
      teile.push(`<path${id}${sel} class="el strich" d="${pfadVon(e.p)}" stroke="${farbe(e.f)}" stroke-width="${n(e.d || 4)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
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
  return [...fotos, ...rest, ...schilder].join("");
}

/** Liste der Maße aus der Zeichnung für Druck und Kalkulation. */
export function masseListe(blatt) {
  let w = 0, m = 0;
  return messbare(blatt).map((e) => {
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
