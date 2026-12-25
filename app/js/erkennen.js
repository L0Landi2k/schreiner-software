// Erkennen und Verknüpfen: Lieferscheine lesen und Aufträgen zuordnen, Lieferstand je Projekt,
// E-Mails vorsortieren, übergreifende Suche mit Tags. Reine Funktionen, ohne Oberfläche.
import { zahl, materialBedarf, plattenFlaeche } from "./rechnen.js";

// ---------- Text-Grundlagen ----------
export const norm = (s) => String(s ?? "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFD").replace(/[̀-ͯ]/g, "");
export const woerter = (s) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
/** Grobe Lautform, damit Meier, Meyer, Maier und Mayer gleich klingen. */
export const laut = (w) => norm(w).replace(/[ae][iy]/g, "ei").replace(/y/g, "i").replace(/ph/g, "f").replace(/th/g, "t").replace(/ck/g, "k").replace(/dt/g, "t").replace(/tz/g, "z").replace(/ie/g, "i").replace(/(.)\1+/g, "$1");
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const FUELL = new Set(["mm", "x", "cm", "und", "mit", "je", "der", "die", "das", "fuer", "von"]);

// ---------- Lieferschein lesen ----------
const EINHEITEN = "stk|stueck|st|pl|platte|platten|m2|qm|lfm|lfdm|m|set|pck|pak|vpe";
const MENGE = new RegExp(`(?<![\\d.,])(\\d{1,5}(?:[.,]\\d{1,3})?)\\s*(${EINHEITEN})(?![a-zäöüß0-9])`, "gi");
/** Mengenangabe einer Zeile; steht sie mehrfach da, gilt die letzte (vorn steht oft die Positionsnummer). */
const mengeIn = (zeile) => [...zeile.replace(/m²/gi, "m2").matchAll(MENGE)].pop() || null;

function materialTreffer(db, zeile) {
  const n = norm(zeile).replace(/m²/g, "m2");
  const tok = new Set(woerter(zeile));
  let best = null;
  for (const m of db.materialien) {
    let wert = 0, sicher = false;
    const artnr = norm(m.artnr).replace(/\s+/g, "");
    if (artnr.length >= 3 && n.replace(/\s+/g, "").includes(artnr)) { wert = 2; sicher = true; }
    else {
      let summe = 0, treffer = 0, wort = false, code = false;
      for (const w of new Set(woerter(m.name))) {
        if (FUELL.has(w)) continue;
        const istCode = /[a-z]/.test(w) && /\d/.test(w), istZahl = /^\d+$/.test(w);
        const gewicht = istCode ? 3 : istZahl ? 1 : 2;
        summe += gewicht;
        const da = tok.has(w) || (!istZahl && w.length >= 4 && [...tok].some((t) => t.startsWith(w) || (t.length >= 5 && w.startsWith(t))));
        if (da) { treffer += gewicht; if (istCode) code = true; else if (!istZahl) wort = true; }
      }
      wert = summe ? treffer / summe : 0;
      if (!wort && !code) wert = 0;
      sicher = wert >= 0.8 || (code && wert >= 0.6);
    }
    if (wert >= 0.6 && (!best || wert > best.wert)) best = { material: m, wert, sicher };
  }
  return best;
}

/**
 * Text eines Lieferscheins auswerten.
 * Liefert Lieferant, Nummer, Datum, erkannte Bezüge (Projekte, Bestellungen) und die Artikelzeilen.
 */
export function lieferscheinLesen(db, text, hinweis = {}) {
  const alles = `${hinweis.betreff || ""}\n${hinweis.absender || ""}\n${text}`;
  const n = norm(alles);
  const zeilen = String(text).split(/\r?\n/).map((z) => z.trim()).filter(Boolean);
  // Lieferant: Mail-Domain oder Name
  let lieferantId = "";
  for (const l of db.lieferanten) {
    const domain = norm((l.email || "").split("@")[1] || "");
    const name = woerter(l.name).filter((w) => w.length >= 4 && !["holz", "gmbh"].includes(w));
    if ((domain && n.includes(domain)) || (name.length && name.every((w) => n.includes(w)))) { lieferantId = l.id; break; }
  }
  const nummer = (alles.match(/Liefersch(?:ein)?[\s.-]*(?:Nr\.?|Nummer)?[\s.:#-]*([A-Z]{0,3}[-/]?\d[\w/-]{2,})/i) || [])[1] || "";
  const d = alles.match(/\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/);
  const datum = d ? `${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}` : "";
  // Bezüge: Bestell- und Projektnummern, Kommissionszeile mit Kundenname
  const bestellungen = db.bestellungen.filter((b) => n.includes(norm(b.nr))).map((b) => b.id);
  const projekte = new Set(db.bestellungen.filter((b) => bestellungen.includes(b.id) && b.projektId).map((b) => b.projektId));
  for (const p of db.projekte) if (new RegExp(`(^|[^0-9])${p.nr.replace(/[-/]/g, "[-/ ]?")}([^0-9]|$)`).test(alles)) projekte.add(p.id);
  const kommZeile = zeilen.filter((z) => /komm(ission)?\b|\bkom\.|bauvorhaben|\bbv\b|objekt|ihr zeichen/i.test(z)).join(" ");
  if (kommZeile) {
    const kw = new Set(woerter(kommZeile).map(laut));
    let kand = [];
    for (const p of db.projekte) {
      const k = db.kunden.find((x) => x.id === p.kundeId);
      const nachname = k ? laut(woerter(k.name || k.firma).pop() || "") : "";
      const titel = woerter(p.titel).filter((w) => w.length >= 5 && !/^\d/.test(w)).map(laut);
      const name = nachname.length >= 3 && kw.has(nachname), imTitel = titel.some((w) => kw.has(w));
      if (name || imTitel) kand.push({ p, punkte: (name ? 1 : 0) + (imTitel ? 2 : 0), offen: db.status.indexOf(p.status) < db.status.length - 1 });
    }
    // Name und Titel schlägt nur Name; laufende Aufträge schlagen abgeschlossene
    const max = Math.max(0, ...kand.map((x) => x.punkte));
    kand = kand.filter((x) => x.punkte === max);
    if (kand.some((x) => x.offen)) kand = kand.filter((x) => x.offen);
    for (const x of kand) projekte.add(x.p.id);
  }
  const artikel = [];
  for (const z of zeilen) {
    const t = materialTreffer(db, z);
    if (!t) continue;
    const m = mengeIn(z);
    let menge = m ? zahl(m[1]) : 1, einheit = m ? norm(m[2]) : "";
    const pf = plattenFlaeche(t.material);
    if (pf > 0 && /^(stk|stueck|st|pl|platte|platten)$/.test(einheit)) menge = r2(menge * pf); // Platten → m²
    artikel.push({ text: z.slice(0, 160), menge, materialId: t.material.id, sicher: t.sicher && !!m });
  }
  return { lieferantId, nummer, datum, projekte: [...projekte], bestellungen, zeilen: artikel };
}

const laufend = (db, p) => { const i = db.status.indexOf(p.status); return i >= 2 && i < db.status.length - 1; };

/** Gelieferte Menge je Material für ein Projekt (aus Bestellungen und frei zugeordneten Lieferscheinen). */
export function geliefert(db, projekt) {
  const map = new Map();
  const plus = (id, n) => map.set(id, (map.get(id) || 0) + zahl(n));
  for (const b of db.bestellungen) if (b.projektId === projekt.id && b.art === "Bestellung") for (const z of b.zeilen) plus(z.materialId, z.geliefert);
  for (const l of db.lieferscheine || []) if (l.status === "zugeordnet") for (const z of l.zeilen) if (z.projektId === projekt.id && !z.zeileId) plus(z.materialId, z.menge);
  return map;
}

/** Lieferstand je Material eines Projekts: Bedarf, bestellt, geliefert, Status. */
export function lieferstand(db, projekt) {
  const g = geliefert(db, projekt);
  const bestellt = new Map();
  for (const b of db.bestellungen) if (b.projektId === projekt.id && b.art === "Bestellung") for (const z of b.zeilen) bestellt.set(z.materialId, (bestellt.get(z.materialId) || 0) + zahl(z.menge));
  return materialBedarf(db, projekt).map((b) => {
    const gel = r2(g.get(b.material.id) || 0), best = r2(bestellt.get(b.material.id) || 0);
    const ziel = best > 0 ? Math.min(best, b.bedarf) : b.bedarf;
    // „offen“ = es fehlt noch etwas, das weder im Lager liegt noch bestellt ist (auch wenn ein Teil schon bestellt wurde)
    const status = b.bestellen > 0 ? "offen" : gel >= ziel - 0.005 && gel > 0 ? "geliefert" : gel > 0 ? "teilweise" : best > 0 || b.unterwegs > 0.005 ? "bestellt" : b.entnommen >= b.bedarf - 0.005 ? "entnommen" : "vorrätig";
    return { ...b, bestellt: best, geliefert: gel, status };
  });
}
export function lieferQuote(db, projekt) {
  const s = lieferstand(db, projekt).filter((x) => x.status !== "vorrätig" && x.status !== "entnommen");
  return { gesamt: s.length, da: s.filter((x) => x.status === "geliefert").length };
}

/**
 * Fingerabdruck eines Lieferscheins ohne Nummer: Lieferant, Datum und Positionen (Material und Menge, sortiert).
 * Zwei Lieferscheine mit demselben Abdruck sind sehr wahrscheinlich derselbe (Mail und Foto, zweimal eingelesen).
 */
export function lieferscheinAbdruck(l) {
  const zeilen = (l.zeilen || []).filter((z) => z.materialId && zahl(z.menge)).map((z) => `${z.materialId}:${r2(z.menge)}`).sort();
  return zeilen.length ? [l.lieferantId || "", String(l.datum || "").slice(0, 10), ...zeilen].join("|") : "";
}
/**
 * Ist dieser Lieferschein schon da? Mit Nummer: gleiche Nummer beim selben Lieferanten. Ohne Nummer (oder wenn die
 * Nummer nur auf einem der beiden steht): gleicher Fingerabdruck. Liefert den vorhandenen Lieferschein oder null.
 * `nurGebucht`: nur schon gebuchte zählen (vor dem Buchen gefragt).
 */
export function lieferscheinDoppelt(db, l, { nurGebucht = false } = {}) {
  const abdruck = lieferscheinAbdruck(l);
  for (const x of db.lieferscheine || []) {
    if (x === l || (l.id && x.id === l.id) || (nurGebucht && x.status !== "zugeordnet")) continue;
    if (l.nummer && x.nummer) { if (x.nummer === l.nummer && (x.lieferantId || "") === (l.lieferantId || "")) return x; continue; }
    if (abdruck && lieferscheinAbdruck(x) === abdruck) return x;
  }
  return null;
}

/** Artikelzeilen eines gelesenen Lieferscheins Bestellungen und Projekten zuordnen. */
export function zuordnen(db, gelesen) {
  const rest = new Map(); // offene Menge je Bestellzeile, während wir verteilen
  return gelesen.zeilen.map((z) => {
    const out = { ...z, projektId: "", bestellungId: "", zeileId: "" };
    const offen = [];
    for (const b of db.bestellungen) {
      if (b.art !== "Bestellung") continue;
      for (const bz of b.zeilen) {
        if (bz.materialId !== z.materialId) continue;
        const r = rest.has(bz.id) ? rest.get(bz.id) : zahl(bz.menge) - zahl(bz.geliefert);
        if (r > 0.005) offen.push({ b, bz, r, bezug: gelesen.bestellungen.includes(b.id) || gelesen.projekte.includes(b.projektId), lieferant: !gelesen.lieferantId || b.lieferantId === gelesen.lieferantId });
      }
    }
    offen.sort((a, b) => Number(b.bezug) - Number(a.bezug) || Number(b.lieferant) - Number(a.lieferant) || String(a.b.datum).localeCompare(String(b.b.datum)));
    if (offen.length) {
      const o = offen[0];
      rest.set(o.bz.id, o.r - z.menge);
      Object.assign(out, { bestellungId: o.b.id, zeileId: o.bz.id, projektId: o.b.projektId || "" });
      out.sicher = z.sicher && (o.bezug || offen.filter((x) => x.lieferant).length === 1);
      return out;
    }
    // keine Bestellung in der Plattform: direkt dem Auftrag zuordnen, der dieses Material braucht
    const kandidaten = db.projekte.filter((p) => (laufend(db, p) || gelesen.projekte.includes(p.id)) && p.positionen.some((pos) => pos.zeilen.some((x) => x.typ === "material" && x.ref === z.materialId)))
      .map((p) => { const st = lieferstand(db, p).find((x) => x.material.id === z.materialId); return { p, fehlt: st ? st.bedarf - st.geliefert : 0, bezug: gelesen.projekte.includes(p.id) }; })
      .filter((k) => k.bezug || k.fehlt > 0.005)
      .sort((a, b) => Number(b.bezug) - Number(a.bezug) || String(a.p.erstellt).localeCompare(String(b.p.erstellt)));
    if (kandidaten.length) {
      out.projektId = kandidaten[0].p.id;
      out.sicher = z.sicher && (kandidaten[0].bezug || kandidaten.length === 1);
    } else {
      // kein Auftrag wartet darauf: steht genau eine Kommission auf dem Lieferschein, dorthin, sonst Lagerware
      if (gelesen.projekte.length === 1) out.projektId = gelesen.projekte[0];
      out.sicher = false;
    }
    return out;
  });
}

// ---------- Gescannte Belege (Rechnung, Quittung) einem Projekt zuordnen ----------
/**
 * Beleg aus dem Scan einordnen. `daten` kommt aus der Texterkennung: art, absender, nummer, datum, betrag,
 * kommission, kunde, text. Liefert Lieferant, Projekt und ob die Zuordnung eindeutig ist.
 */
export function belegZuordnen(db, daten) {
  const alles = `${daten.absender || ""}\n${daten.kommission || ""}\n${daten.kunde || ""}\n${daten.text || ""}`;
  const n = norm(alles);
  const lieferant = db.lieferanten.find((l) => { const w = woerter(l.name).filter((x) => x.length >= 4 && !["holz", "gmbh"].includes(x)); return w.length && w.every((x) => n.includes(x)); });
  const offen = (p) => db.status.indexOf(p.status) < db.status.length - 1;
  let kand = db.projekte.filter((p) => p.nr && new RegExp(`(^|[^0-9])${p.nr.replace(/[-/]/g, "[-/ ]?")}([^0-9]|$)`).test(alles)).map((p) => ({ p, punkte: 5 }));
  if (!kand.length) {
    const kw = new Set(woerter(`${daten.kommission || ""} ${daten.kunde || ""}`).map(laut));
    const tw = new Set(woerter(alles).map(laut));
    for (const p of db.projekte) {
      const k = db.kunden.find((x) => x.id === p.kundeId);
      const nachname = k ? laut(woerter(k.name || k.firma).pop() || "") : "";
      const name = nachname.length >= 3 && (kw.has(nachname) || (kw.size === 0 && tw.has(nachname)));
      const titel = woerter(p.titel).filter((w) => w.length >= 5 && !/^\d/.test(w)).map(laut).some((w) => (kw.size ? kw : tw).has(w));
      if (name) kand.push({ p, punkte: 1 + (titel ? 2 : 0) + (offen(p) ? 0.5 : 0) });
    }
  }
  kand.sort((a, b) => b.punkte - a.punkte);
  const beste = kand.filter((x) => x.punkte === kand[0]?.punkte);
  return { lieferantId: lieferant?.id || "", projektId: kand[0]?.p.id || "", kundeId: kand[0]?.p.kundeId || "", sicher: beste.length === 1 };
}

// ---------- E-Mails vorsortieren ----------
export function mailEinordnen(db, mail) {
  const von = norm(mail.von), domain = von.split("@")[1] || "";
  const text = norm(`${mail.betreff} ${mail.vorschau || ""}`);
  const lieferant = db.lieferanten.find((l) => { const d = norm((l.email || "").split("@")[1] || ""); return (d && d === domain) || woerter(l.name).filter((w) => w.length >= 5).some((w) => domain.includes(w) || norm(mail.vonName).includes(w)); });
  const kunde = db.kunden.find((k) => k.email && norm(k.email) === von);
  let art = "Sonstiges";
  if (/liefersch|lieferavis|versandanzeige|warenausgang|lieferung/.test(text)) art = "Lieferschein";
  else if (/auftragsbestaet|bestellbestaet|\bab[- ]?nr/.test(text)) art = "Auftragsbestätigung";
  else if (/rechnung|invoice|gutschrift|mahnung|zahlungserinnerung/.test(text)) art = "Rechnung";
  else if (kunde || /anfrage|angebot|termin|aufmass|kostenvoranschlag/.test(text)) art = "Kunde";
  else if (/newsletter|abmelden|unsubscribe|webinar|rabattaktion/.test(text)) art = "Werbung";
  else if (lieferant) art = "Lieferant";
  const projekt = db.projekte.find((p) => text.includes(norm(p.nr)));
  return { art, lieferantId: lieferant?.id || "", kundeId: kunde?.id || projekt?.kundeId || "", projektId: projekt?.id || "" };
}

// ---------- Tags und Suche ----------
export function autoTags(db, p) {
  const tags = new Set();
  for (const pos of p.positionen || []) { const t = db.moebeltypen.find((x) => x.id === pos.eingabe?.typId); if (t) tags.add(t.name); }
  if (p.erstellt) tags.add(p.erstellt.slice(0, 4));
  return [...tags];
}
export const alleTags = (db, p) => [...new Set([...(p.tags || []), ...autoTags(db, p)])];

function passt(token, wortliste, lautliste) {
  if (/^\d+$/.test(token)) return wortliste.some((w) => w.includes(token));
  const l = laut(token);
  return wortliste.some((w) => w.includes(token)) || (l.length >= 3 && lautliste.some((w) => w.startsWith(l)));
}

/**
 * Übergreifende Suche. Jedes Suchwort muss im Eintrag oder in seinem Umfeld (Kunde, Projekt) vorkommen.
 * Ergebnis: nach Kunden gruppierte Treffer („Ordner“), beste zuerst.
 */
export function suchen(db, anfrage, { buero = true } = {}) {
  const tokens = woerter(anfrage);
  if (!tokens.length) return [];
  const kundeText = (k) => (k ? `${k.name} ${k.firma} ${k.nr} ${k.ort}` : "");
  const K = (id) => db.kunden.find((k) => k.id === id);
  const P = (id) => db.projekte.find((p) => p.id === id);
  const L = (id) => db.lieferanten.find((l) => l.id === id)?.name || "";
  const projektText = (p) => (p ? `${p.nr} ${p.titel} ${alleTags(db, p).join(" ")}` : "");
  const docs = [];
  const add = (typ, id, titel, unter, kundeId, haupt, umfeld, link, datum = "") => docs.push({ typ, id, titel, unter, kundeId: kundeId || "", haupt, umfeld, link, datum });
  for (const k of db.kunden) add("Kunde", k.id, k.name || k.firma, [k.nr, k.firma && k.name ? k.firma : "", [k.plz, k.ort].filter(Boolean).join(" ")].filter(Boolean).join(" · "), k.id, `${kundeText(k)} ${k.email} ${k.telefon} ${k.strasse}`, k.notiz || "", `#/kunde/${k.id}`);
  for (const p of db.projekte) add("Projekt", p.id, p.titel || "Ohne Titel", `${p.nr} · ${p.status}`, p.kundeId, projektText(p) + " " + p.status, `${kundeText(K(p.kundeId))} ${(p.positionen || []).map((x) => x.titel).join(" ")} ${p.notizen || ""} ${(p.hinweise || []).map((h) => h.text).join(" ")} ${p.angebotNr || ""} ${p.montageTermin || ""}`, `#/projekt/${p.id}/akte`, p.erstellt);
  for (const r of db.rechnungen || []) add("Rechnung", r.id, `${r.art} ${r.nr}`, `${r.datum.slice(0, 4)} · ${r.betreff}`, r.kunde?.id || P(r.projektId)?.kundeId, `${r.nr} ${r.art} ${r.datum}`, `${kundeText(r.kunde)} ${r.betreff} ${projektText(P(r.projektId))}`, `#/projekt/${r.projektId}/rechnung`, r.datum);
  for (const b of db.bestellungen) { const p = P(b.projektId); add(b.art, b.id, `${b.art} ${b.nr}`, `${L(b.lieferantId)} · ${b.status}`, p?.kundeId, `${b.nr} ${b.art} ${L(b.lieferantId)} ${b.datum}`, `${b.zeilen.map((z) => z.name + " " + z.artnr).join(" ")} ${projektText(p)} ${kundeText(K(p?.kundeId))}`, p ? `#/projekt/${p.id}/material` : "#/bestellungen", b.datum); }
  for (const l of db.lieferscheine || []) {
    const ps = [...new Set(l.zeilen.map((z) => z.projektId).filter(Boolean))].map(P).filter(Boolean);
    add("Lieferschein", l.id, `Lieferschein ${l.nummer || ""}`.trim(), `${L(l.lieferantId)} · ${l.datum || ""}`, ps[0]?.kundeId, `${l.nummer} lieferschein ${L(l.lieferantId)} ${l.datum}`, `${l.zeilen.map((z) => db.materialien.find((m) => m.id === z.materialId)?.name || z.text).join(" ")} ${ps.map((p) => projektText(p) + " " + kundeText(K(p.kundeId))).join(" ")}`, ps[0] ? `#/projekt/${ps[0].id}/material` : "#/posteingang", l.datum);
  }
  for (const b of db.belege || []) { const p = P(b.projektId); add("Beleg", b.id, [b.art, b.nummer].filter(Boolean).join(" "), `${b.absender} · ${b.datum}`, p?.kundeId, `${b.art} ${b.nummer} ${b.absender} ${b.datum}`, `${projektText(p)} ${kundeText(K(p?.kundeId))}`, p ? `#/projekt/${p.id}/akte` : "#/posteingang", b.datum); }
  for (const t of db.termine || []) { const p = P(t.projektId); add("Termin", t.id, t.titel, `${t.datum} · ${t.art}`, p?.kundeId, `${t.titel} ${t.art} ${t.datum} ${t.person}`, `${projektText(p)} ${kundeText(K(p?.kundeId))}`, "#/kalender", t.datum); }
  for (const a of db.aufgaben || []) { const p = P(a.projektId); add("Aufgabe", a.id, a.text, [a.erledigt ? "erledigt" : "offen", a.person || "alle", a.frist].filter(Boolean).join(" · "), p?.kundeId, `${a.text} aufgabe ${String(a.art || "mangel").toLowerCase() === "aufgabe" ? "" : "mangel"} ${a.person || ""}`, `${projektText(p)} ${kundeText(K(p?.kundeId))}`, p ? `#/projekt/${p.id}/${a.checkliste || String(a.art || "mangel").toLowerCase() === "aufgabe" ? "akte" : "abnahme"}` : "#/start", a.frist || a.erstellt || ""); }
  // Dokumente der Projektmappe (dokumente.js): nach Name und Art; „nur Büro“ nicht in der Werkstatt-Ansicht
  const artName = (id) => (db.regeln?.dokumente?.arten || []).find((a) => a.id === id)?.name || "";
  for (const p of db.projekte) for (const d of Array.isArray(p.dokumente) ? p.dokumente : []) {
    if (!d || d.geloescht || (d.nurBuero && !buero)) continue;
    add("Dokument", d.id, d.name || "Dokument", [artName(d.art), p.nr, String(d.zeit || "").slice(0, 10)].filter(Boolean).join(" · "), p.kundeId, `${d.name || ""} ${artName(d.art)} dokument`, `${projektText(p)} ${kundeText(K(p.kundeId))} ${d.wer || ""}`, `#/projekt/${p.id}/dokumente`, String(d.zeit || "").slice(0, 10));
  }
  for (const m of db.materialien) add("Material", m.id, m.name, `${m.art} · ${L(m.lieferant)}`, "", `${m.name} ${m.artnr} ${m.art}`, L(m.lieferant), "#/lager");

  const treffer = [];
  for (const d of docs) {
    const hw = woerter(d.haupt), uw = woerter(d.umfeld), hl = hw.map(laut), ul = uw.map(laut);
    let punkte = 0, ok = true;
    for (const t of tokens) {
      if (passt(t, hw, hl)) punkte += 3;
      else if (passt(t, uw, ul)) punkte += 1;
      else { ok = false; break; }
    }
    if (ok) treffer.push({ ...d, punkte });
  }
  const rang = { Kunde: 0, Projekt: 1, Rechnung: 2, Bestellung: 3, Muster: 3, Lieferschein: 4, Beleg: 4, Dokument: 4, Termin: 5, Aufgabe: 5, Material: 6 };
  const gruppen = new Map();
  for (const t of treffer) (gruppen.get(t.kundeId) || gruppen.set(t.kundeId, []).get(t.kundeId)).push(t);
  return [...gruppen.entries()].map(([kundeId, liste]) => {
    liste.sort((a, b) => rang[a.typ] - rang[b.typ] || b.punkte - a.punkte || String(b.datum).localeCompare(String(a.datum)));
    return { kunde: K(kundeId) || null, treffer: liste, punkte: Math.max(...liste.map((t) => t.punkte)) + (liste.some((t) => t.typ === "Kunde") ? 2 : 0) };
  }).sort((a, b) => Number(!a.kunde) - Number(!b.kunde) || b.punkte - a.punkte);
}

/** Alles, was mit einem Projekt verknüpft ist (für die Akte). */
export function verknuepfungen(db, p) {
  const out = [];
  const k = db.kunden.find((x) => x.id === p.kundeId);
  if (k) out.push({ typ: "Kunde", titel: k.name || k.firma, unter: "Kundenordner", link: `#/kunde/${k.id}` });
  for (const x of db.projekte) if (k && x.kundeId === k.id && x.id !== p.id) out.push({ typ: "Projekt", titel: x.titel, unter: `${x.nr} · ${x.status} · gleicher Kunde`, link: `#/projekt/${x.id}/akte` });
  for (const r of db.rechnungen || []) if (r.projektId === p.id) out.push({ typ: "Rechnung", titel: `${r.art} ${r.nr}`, unter: r.datum, link: `#/projekt/${p.id}/rechnung` });
  for (const b of db.bestellungen) if (b.projektId === p.id) out.push({ typ: b.art, titel: `${b.art} ${b.nr}`, unter: `${db.lieferanten.find((l) => l.id === b.lieferantId)?.name || ""} · ${b.status}`, link: `#/projekt/${p.id}/material` });
  for (const l of db.lieferscheine || []) if (l.zeilen.some((z) => z.projektId === p.id)) out.push({ typ: "Lieferschein", titel: `Lieferschein ${l.nummer || ""}`.trim(), unter: `${db.lieferanten.find((x) => x.id === l.lieferantId)?.name || ""} · ${l.datum || ""}`, link: `#/projekt/${p.id}/material` });
  for (const b of db.belege || []) if (b.projektId === p.id) out.push({ typ: "Beleg", titel: [b.art, b.nummer].filter(Boolean).join(" "), unter: `${b.absender} · ${b.datum}`, link: "#/posteingang" });
  for (const t of db.termine || []) if (t.projektId === p.id) out.push({ typ: "Termin", titel: t.titel, unter: t.datum, link: "#/kalender" });
  // gleiche prägende Materialien in anderen Projekten
  const eigen = new Set(p.positionen.flatMap((pos) => pos.zeilen.filter((z) => z.typ === "material").map((z) => z.ref)));
  const praegend = new Set(db.materialien.filter((m) => eigen.has(m.id) && ["Platte", "Massivholz", "Tür"].includes(m.art) && m.id !== db.regeln.standardKorpus && m.id !== db.regeln.rueckwand).map((m) => m.id));
  for (const x of db.projekte) {
    if (x.id === p.id || (k && x.kundeId === k.id)) continue;
    const gemeinsam = [...new Set(x.positionen.flatMap((pos) => pos.zeilen.filter((z) => z.typ === "material" && praegend.has(z.ref)).map((z) => z.ref)))];
    if (gemeinsam.length) out.push({ typ: "Projekt", titel: x.titel, unter: `gleiches Material: ${db.materialien.find((m) => m.id === gemeinsam[0]).name}`, link: `#/projekt/${x.id}/akte` });
  }
  return out;
}
