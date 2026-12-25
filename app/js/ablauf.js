// Ablauf eines Auftrags: nächster Schritt, Aufgaben für heute, Angebotsstatus mit Wiedervorlage,
// Nachträge nach Auftragserteilung, Bestellvorschlag über alle Aufträge, Bausteine, Skizzen und Import.
// Reine Funktionen, ohne Oberfläche (Tests in app/tests/ablauf.test.mjs).
import { zahl, projektRechnen, positionRechnen, positionPruef, stueckZahl, findeMaterial, plattenFlaeche, moebelZeilen, entnommenMenge } from "./rechnen.js";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const isoTag = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
export function plusTage(tag, n) { const d = new Date(tag + "T12:00:00"); d.setDate(d.getDate() + zahl(n)); return isoTag(d); }
const tageZwischen = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5);

/** Index der Phase im Status-Ablauf (Anfrage 0, Angebot 1, Auftrag 2, Fertigung 3, Montage 4, Abgeschlossen 5). */
export const phase = (db, p) => Math.max(0, db.status.indexOf(p.status));

// ---------- Angebot: gesendet, Wiedervorlage, Ergebnis ----------
/** Stand des Angebots: entwurf | gesendet | faellig | angenommen | abgelehnt. */
export function angebotsStand(db, p, heute) {
  const a = p.angebotInfo || {};
  if (a.ergebnis === "abgelehnt") return { stand: "abgelehnt", text: "Abgelehnt" + (a.grund ? ": " + a.grund : "") };
  if (a.ergebnis === "angenommen" || phase(db, p) >= 2) return { stand: "angenommen", text: "Beauftragt" };
  if (!a.gesendet) return { stand: "entwurf", text: p.angebotNr ? "Noch nicht gesendet" : "Noch kein Angebot" };
  const wv = a.wiedervorlage || plusTage(a.gesendet, db.werte.nachfassTage);
  const tage = tageZwischen(wv, heute);
  const nachgefasst = (a.nachgefasst || []).length;
  if (tage >= 0) return { stand: "faellig", wiedervorlage: wv, nachgefasst, text: tage === 0 ? "Heute nachfassen" : `Nachfassen seit ${tage} ${tage === 1 ? "Tag" : "Tagen"} fällig` };
  return { stand: "gesendet", wiedervorlage: wv, nachgefasst, text: `Gesendet, Wiedervorlage in ${-tage} ${tage === -1 ? "Tag" : "Tagen"}` };
}
/** Angebot als gesendet vermerken und Wiedervorlage setzen. Verändert p. */
export function angebotGesendet(db, p, heute) {
  p.angebotInfo = { ...(p.angebotInfo || {}), gesendet: heute, wiedervorlage: plusTage(heute, db.werte.nachfassTage), ergebnis: "" };
  return p.angebotInfo;
}
/** Nachgefasst: vermerken und nächste Wiedervorlage setzen (zweiter Abstand aus den Werten). */
export function nachgefasst(db, p, heute) {
  const a = (p.angebotInfo ||= {});
  a.nachgefasst = [...(a.nachgefasst || []), heute];
  a.wiedervorlage = plusTage(heute, db.werte.nachfassTage2 || db.werte.nachfassTage);
  return a;
}

// ---------- Nachtrag: Änderungen nach Auftragserteilung ----------
/**
 * Beim Auftrag festhalten, was beauftragt wurde. `fest` friert je Position den Verkaufspreis ein: Einzelpreis,
 * Stückzahl, Stückpreis ohne Anfahrt und den Prüfwert des Inhalts (siehe projektRechnen). Verändert p.
 */
export function auftragFesthalten(db, p, heute) {
  for (const pos of p.positionen || []) delete pos.lautAuftrag; // Reste eines früheren Auftrags
  const r = projektRechnen(db, p);
  p.auftragStand = {
    datum: heute, netto: r.netto,
    positionen: Object.fromEntries(r.positionen.map((x) => [x.position.id, x.gesamt])),
    titel: Object.fromEntries(r.positionen.map((x) => [x.position.id, x.position.titel || ""])),
    // An- und Abfahrt je Stück, wie sie beim Auftrag in den Positionen steckte (bleibt danach fest)
    umlage: Object.fromEntries(r.positionen.filter((x) => x.umlage).map((x) => [x.position.id, x.umlage])),
    fest: Object.fromEntries(r.positionen.map((x) => [x.position.id, { einzel: x.einzel, stueck: x.stueck, ohne: x.ohneUmlage, pruef: positionPruef(x.position) }])),
  };
  return p.auftragStand;
}
/**
 * Abweichungen zum Auftrag: geänderte Positionen (ohne Nachtragsvermerk), neue Positionen ohne
 * Nachtragsvermerk und entfallene (gelöschte) Positionen. `offen` zählt alle Abweichungen, auch wenn
 * sie sich im Betrag gegenseitig aufheben. Geänderte Werte (Stundensatz, Materialpreise) sind keine Abweichung.
 */
export function nachtragPruefen(db, p) {
  const st = p.auftragStand;
  if (!st) return { geaendert: [], neu: [], entfallen: [], differenz: 0, offen: 0 };
  const geaendert = [], neu = [], da = new Set();
  const rech = new Map(projektRechnen(db, p).positionen.map((x) => [x.position.id, x]));
  for (const pos of p.positionen || []) {
    da.add(pos.id);
    if (pos.nachtrag) continue;
    const x = rech.get(pos.id), jetzt = x.gesamt;
    if (!(pos.id in st.positionen)) neu.push({ pos, betrag: jetzt });
    else if (Math.abs(jetzt - st.positionen[pos.id]) >= 0.01) geaendert.push({ pos, alt: st.positionen[pos.id], neu: jetzt, differenz: r2(jetzt - st.positionen[pos.id]), mengeDelta: x.mengeDelta, heute: x.heuteGesamt });
  }
  const entfallen = Object.entries(st.positionen).filter(([id]) => !da.has(id)).map(([id, alt]) => ({ id, titel: st.titel?.[id] || "Position", alt }));
  const differenz = r2(geaendert.reduce((s, g) => s + g.differenz, 0) + neu.reduce((s, n) => s + n.betrag, 0) - entfallen.reduce((s, e) => s + e.alt, 0));
  return { geaendert, neu, entfallen, differenz, offen: geaendert.length + neu.length + entfallen.length };
}
const tagText = (iso) => String(iso || "").split("-").reverse().join(".");
/** Die Position gilt in ihrem jetzigen Stand als geklärt: Im Beleg steht sie wie beauftragt (siehe projektRechnen). */
const alsGeklaert = (pos, g) => { pos.lautAuftrag = { stueck: stueckZahl(pos.stueck), pruef: positionPruef(pos), wert: g.heute }; };
/**
 * Abweichungen als Nachtrag ausweisen: Geänderte Positionen bleiben im Beleg, wie sie beauftragt wurden (Menge und
 * Einzelpreis des Auftrags), die Änderung wird eine eigene Nachtrags-Position: bei geänderter Stückzahl mit der
 * Mehr- oder Mindermenge zum beauftragten Stückpreis, sonst als Differenz. Neue Positionen bekommen den
 * Nachtragsvermerk; entfallene Positionen stehen wieder mit dem beauftragten Preis da, darunter die Minderung
 * (negative Nachtrags-Position). Gibt die Zahl der Nachtrags-Positionen zurück. Verändert p.
 */
export function nachtragAusweisen(db, p, heute, neueId) {
  const { geaendert, neu, entfallen } = nachtragPruefen(db, p);
  const st = p.auftragStand, tag = tagText(heute), auftragTag = tagText(st.datum);
  let n = 0;
  for (const g of geaendert) {
    const f = st.fest?.[g.pos.id];
    let nachtrag;
    if (f) {
      alsGeklaert(g.pos, g);
      const d = g.mengeDelta;
      if (d) nachtrag = { titel: `${d > 0 ? "Nachtrag" : "Minderung"} zu „${g.pos.titel}“`, beschreibung: `${Math.abs(d)} Stück ${d > 0 ? "zusätzlich" : "weniger"} gegenüber dem Auftrag vom ${auftragTag}.`, stueck: Math.abs(d), preisManuell: d > 0 ? zahl(f.ohne) : -zahl(f.ohne) };
      else nachtrag = { titel: `Nachtrag zu „${g.pos.titel}“`, beschreibung: `Änderung gegenüber dem Auftrag vom ${auftragTag}.`, stueck: 1, preisManuell: g.differenz };
    } else {
      // Auftrag von vor dem Einfrieren der Preise: Die Position bleibt über einen Preis von Hand beim beauftragten
      // Betrag. Der Stückpreis ist auf Cent gerundet: Was bei der Position wirklich stehen bleibt, gilt ab jetzt als
      // beauftragt, der Rest (auch Rundungs-Cent) steht im Nachtrag.
      g.pos.preisManuell = r2(g.alt / stueckZahl(g.pos.stueck));
      const bleibt = positionRechnen(db, g.pos).gesamt;
      st.positionen[g.pos.id] = bleibt;
      nachtrag = { titel: `Nachtrag zu „${g.pos.titel}“`, beschreibung: `Änderung gegenüber dem Auftrag vom ${tag}.`, stueck: 1, preisManuell: r2(g.neu - bleibt) };
    }
    p.positionen.splice(p.positionen.indexOf(g.pos) + 1, 0, { id: neueId(), ...nachtrag, eingabe: null, zeilen: [], nachtrag: heute });
    n++;
  }
  for (const x of neu) { x.pos.nachtrag = heute; n++; }
  for (const e of entfallen) {
    // Die beauftragte Position kommt mit ihrem Preis zurück (ohne Material und Zeit), der Entfall steht
    // als Minderung darunter: So ist im Nachtragsangebot und in der Rechnung nachvollziehbar, was wegfiel.
    p.positionen.push(entfallenePosition(st, e));
    p.positionen.push({ id: neueId(), titel: `Entfall „${e.titel}“`, beschreibung: `Position entfällt gegenüber dem Auftrag (Minderung, vermerkt am ${tag}).`, stueck: 1, preisManuell: -e.alt, eingabe: null, zeilen: [], nachtrag: heute });
    n++;
  }
  return n;
}
/** Eine gelöschte, beauftragte Position mit Menge und Einzelpreis des Auftrags wiederherstellen (ohne Zeilen). */
function entfallenePosition(st, e) {
  const f = st.fest?.[e.id];
  const pos = { id: e.id, titel: e.titel, beschreibung: "", stueck: f ? stueckZahl(f.stueck) : 1, preisManuell: f ? zahl(f.einzel) : e.alt, eingabe: null, zeilen: [] };
  if (f) { f.pruef = positionPruef(pos); f.ohne = zahl(f.einzel); } // ab jetzt ist dieser Stand der beauftragte
  return pos;
}
/**
 * Abweichungen nicht berechnen: Der Preis bleibt, wie er beauftragt wurde. Geänderte Positionen behalten Material
 * und Zeiten (für Bestellung und Nachkalkulation) und stehen im Beleg wie beauftragt; neue Positionen werden zu
 * Nachträgen ohne Berechnung; gelöschte kommen mit dem beauftragten Preis zurück. Gibt die Zahl zurück. Verändert p.
 */
export function nachtragVerwerfen(db, p, heute) {
  const { geaendert, neu, entfallen } = nachtragPruefen(db, p);
  const st = p.auftragStand;
  for (const g of geaendert) {
    if (st.fest?.[g.pos.id]) alsGeklaert(g.pos, g);
    else { g.pos.preisManuell = r2(g.alt / stueckZahl(g.pos.stueck)); st.positionen[g.pos.id] = positionRechnen(db, g.pos).gesamt; }
  }
  for (const x of neu) { x.pos.nachtrag = heute; x.pos.preisManuell = 0; }
  for (const e of entfallen) p.positionen.push(entfallenePosition(st, e));
  return geaendert.length + neu.length + entfallen.length;
}

// ---------- Nächster Schritt je Auftrag ----------
/**
 * Der eine nächste Schritt für einen Auftrag, damit nichts liegen bleibt.
 * k = { heute, bestellungen (des Projekts), rechnungen (des Projekts, ohne Stornos), lieferQuote {da, gesamt}, aufgaben (offene des Projekts) }
 * Ergebnis: { text, unter, aktion, tab, dringend }
 */
export function naechsterSchritt(db, p, k) {
  const ph = phase(db, p), st = db.status;
  const pos = (p.positionen || []).length;
  const ang = angebotsStand(db, p, k.heute);
  const offeneMaengel = (k.aufgaben || []).filter((a) => !a.erledigt);
  if (ang.stand === "abgelehnt") return { text: "Angebot abgelehnt", unter: ang.text, aktion: "tab", tab: "angebot", dringend: false, ruht: true };
  if (ph === 0 || ph === 1) {
    if (!pos && !(p.aufmass || []).length) return { text: "Aufmaß erfassen", unter: "Maße, Fotos und Skizze vom Kunden. Ohne Aufmaß geht es über „Kalkulation“ direkt zum Preis.", aktion: "aufmassNeu", tab: "aufmass", dringend: false };
    if (!pos) return { text: "Aufmaß kalkulieren", unter: `${p.aufmass.length} Aufmaß${p.aufmass.length === 1 ? "" : "e"} vorhanden`, aktion: "aufmassKalk", tab: "aufmass", dringend: true };
    if (ang.stand === "entwurf") return { text: "Angebot senden", unter: p.angebotNr ? "Angebot " + p.angebotNr + " ist fertig" : "Kalkulation steht", aktion: "angebotSenden", tab: "angebot", dringend: true };
    if (ang.stand === "faellig") return { text: "Beim Kunden nachfassen", unter: ang.text, aktion: "nachfassen", tab: "angebot", dringend: true };
    return { text: "Auf Antwort des Kunden warten", unter: ang.text, aktion: "beauftragt", tab: "angebot", dringend: false, wartet: true };
  }
  if (ph === 2) {
    const zuBestellen = k.zuBestellen || 0;
    if (zuBestellen > 0) return { text: "Material bestellen", unter: `${zuBestellen} Material${zuBestellen === 1 ? "" : "ien"} noch nicht bestellt`, aktion: "bestellen", tab: "material", dringend: true };
    const offen = (k.bestellungen || []).filter((b) => b.art === "Bestellung" && b.status === "offen");
    if (offen.length) return { text: "Bestellung absenden", unter: offen.map((b) => b.nr).join(", ") + " noch nicht verschickt", aktion: "bestellungSenden", tab: "material", dringend: true };
    if (zahl(db.werte.abschlagProzent) > 0 && !(k.rechnungen || []).length && projektRechnen(db, p).netto >= zahl(db.werte.abschlagAb)) return { text: "Abschlagsrechnung stellen", unter: `${db.werte.abschlagProzent} % bei Auftrag`, aktion: "tab", tab: "rechnung", dringend: true };
    const imLager = k.imLager || 0;
    if (imLager > 0) return { text: "Material aus dem Lager nehmen", unter: `${imLager} Material${imLager === 1 ? " liegt" : "ien liegen"} im Lager und ${imLager === 1 ? "wird" : "werden"} für diesen Auftrag ausgebucht`, aktion: "entnehmen", tab: "material", dringend: true };
    return { text: "Fertigung starten", unter: "Material ist bestellt oder am Lager", aktion: "status", status: st[3], dringend: false };
  }
  if (ph === 3) {
    const q = k.lieferQuote || { da: 0, gesamt: 0 };
    if (q.gesamt && q.da < q.gesamt) return { text: "Ware fehlt noch", unter: `${q.da} von ${q.gesamt} Materialien geliefert`, aktion: "tab", tab: "material", dringend: false, wartet: true };
    if (!p.montageTermin) return { text: "Montage einplanen", unter: "Noch kein Montagetermin", aktion: "termin", dringend: true };
    return { text: "Zur Montage", unter: "Montage am " + p.montageTermin.split("-").reverse().join("."), aktion: "status", status: st[4], dringend: false };
  }
  if (ph === 4) {
    const ab = p.abnahme || {};
    if (ab.unterschrieben && ab.ergebnis === "nein") return { text: "Abnahme wiederholen", unter: "Abnahme wurde verweigert" + (offeneMaengel.length ? `, ${offeneMaengel.length} ${offeneMaengel.length === 1 ? "Mangel" : "Mängel"} offen` : ""), aktion: "tab", tab: "abnahme", dringend: true };
    if (!ab.unterschrieben) return { text: "Abnahme mit dem Kunden", unter: "Protokoll mit Unterschrift und Fotos", aktion: "tab", tab: "abnahme", dringend: true };
    if (offeneMaengel.length) return { text: "Mängel beheben", unter: `${offeneMaengel.length} offen aus der Abnahme`, aktion: "tab", tab: "abnahme", dringend: true };
    if (!(k.rechnungen || []).some((r) => r.art === "Schlussrechnung" || r.art === "Rechnung")) return { text: (k.rechnungen || []).some((r) => r.art === "Abschlagsrechnung") ? "Schlussrechnung stellen" : "Rechnung stellen", unter: "Abnahme ist erfolgt", aktion: "tab", tab: "rechnung", dringend: true };
    return { text: "Auftrag abschließen", unter: "Rechnung ist gestellt", aktion: "status", status: st[5], dringend: false };
  }
  return { text: "Nachkalkulation ansehen", unter: "Auftrag ist abgeschlossen", aktion: "tab", tab: "nachkalkulation", dringend: false, ruht: true };
}

// ---------- Bestellvorschlag über alle laufenden Aufträge ----------
/** Schon bestellte Mengen je Material für ein Projekt (Bestellungen der Art „Bestellung“). */
export function bestelltFuer(db, projektId) {
  const m = new Map();
  for (const b of db.bestellungen || []) if (b.projektId === projektId && b.art === "Bestellung") for (const z of b.zeilen) m.set(z.materialId, (m.get(z.materialId) || 0) + zahl(z.menge));
  return m;
}
/** Materialbedarf eines Projekts inklusive Verschnitt: Map materialId → Menge. */
export function bruttoBedarf(db, p) {
  const map = new Map();
  for (const pos of p.positionen || []) {
    const stueck = stueckZahl(pos.stueck);
    for (const z of pos.zeilen || []) {
      if (z.typ !== "material") continue;
      const m = findeMaterial(db, z.ref);
      if (m) map.set(m.id, (map.get(m.id) || 0) + zahl(z.menge) * stueck * (1 + zahl(m.verschnitt) / 100));
    }
  }
  return map;
}
/** Bedarf eines Projekts, der noch weder bestellt noch aus dem Lager entnommen ist (inkl. Verschnitt). */
export function offenerBedarf(db, p) {
  const bestellt = bestelltFuer(db, p.id);
  return [...bruttoBedarf(db, p).entries()].map(([id, menge]) => ({ material: findeMaterial(db, id), menge: r2(Math.max(0, menge - (bestellt.get(id) || 0) - entnommenMenge(p, id, menge))) })).filter((x) => x.menge > 0.001);
}
/**
 * Ware, die für einen laufenden Auftrag bestellt und schon geliefert wurde, liegt im Lagerbestand,
 * gehört aber diesem Auftrag, bis sie entnommen ist. Sie darf nicht für andere Aufträge verplant werden.
 */
export function reservierterBestand(db) {
  const m = new Map(), ende = db.status.length - 1;
  for (const p of db.projekte || []) {
    if (p.entnommen || phase(db, p) >= ende) continue;
    const da = new Map();
    for (const b of db.bestellungen || []) {
      if (b.art !== "Bestellung" || b.projektId !== p.id) continue;
      for (const z of b.zeilen) { const n = b.status === "geliefert" ? Math.max(zahl(z.geliefert), zahl(z.menge)) : zahl(z.geliefert); if (n > 0) da.set(z.materialId, (da.get(z.materialId) || 0) + n); }
    }
    if (!da.size) continue;
    const bedarf = bruttoBedarf(db, p); // mehr als der Auftrag braucht (z. B. Rest einer Platte) ist frei
    for (const [id, n] of da) { const r = Math.min(n, bedarf.get(id) || 0); if (r > 0) m.set(id, (m.get(id) || 0) + r); }
  }
  return m;
}
/**
 * Bestellvorschlag: Bedarf aller Aufträge in Phase Auftrag/Fertigung, die noch nichts bestellt haben,
 * abzüglich Lagerbestand, plus Nachbestellung für Lagermaterial unter Mindestbestand. Gruppiert je Lieferant.
 */
export function bestellvorschlag(db) {
  const reserviert = reservierterBestand(db);
  const bedarf = new Map(); // materialId → { material, menge, projekte: [{id, nr, menge}] }
  for (const p of db.projekte || []) {
    const ph = phase(db, p);
    if (ph < 2 || ph > 3) continue;
    for (const x of offenerBedarf(db, p)) {
      const e = bedarf.get(x.material.id) || { material: x.material, menge: 0, projekte: [] };
      e.menge += x.menge; e.projekte.push({ id: p.id, nr: p.nr, titel: p.titel, menge: r2(x.menge) });
      bedarf.set(x.material.id, e);
    }
  }
  const zeilen = [];
  const offenBestellt = new Map(); // bereits bestellte, noch nicht gelieferte Lagermengen ohne Projekt
  for (const b of db.bestellungen || []) if (!b.projektId && b.art === "Bestellung" && b.status !== "geliefert") for (const z of b.zeilen) offenBestellt.set(z.materialId, (offenBestellt.get(z.materialId) || 0) + zahl(z.menge) - zahl(z.geliefert));
  for (const m of db.materialien || []) {
    const e = bedarf.get(m.id);
    const projektMenge = e ? e.menge : 0;
    const bestand = Math.max(0, zahl(m.bestand) - (reserviert.get(m.id) || 0)) + (offenBestellt.get(m.id) || 0);
    let fehl = projektMenge - bestand;
    let grund = e ? "Aufträge" : "";
    const mindest = zahl(m.mindest);
    if (mindest > 0 && bestand - projektMenge < mindest) { fehl = mindest * (zahl(db.werte.nachbestellFaktor) || 2) - (bestand - projektMenge); grund = e ? "Aufträge und Mindestbestand" : "Mindestbestand"; }
    if (fehl <= 0.001) continue;
    const pf = plattenFlaeche(m);
    let menge, platten = null;
    if (pf > 0) { platten = Math.max(1, Math.ceil(fehl / pf - 1e-9)); menge = r2(platten * pf); }
    else menge = m.einheit === "Stk" || m.einheit === "Set" ? Math.ceil(fehl - 1e-9) : Math.ceil(fehl * 10 - 1e-9) / 10;
    zeilen.push({ material: m, menge, platten, grund, projekte: e ? e.projekte : [], wert: r2(menge * zahl(m.preis)) });
  }
  const gruppen = new Map();
  for (const z of zeilen) { const l = z.material.lieferant || ""; if (!gruppen.has(l)) gruppen.set(l, []); gruppen.get(l).push(z); }
  return [...gruppen.entries()].map(([lieferantId, liste]) => ({ lieferantId, zeilen: liste, wert: r2(liste.reduce((s, z) => s + z.wert, 0)) }))
    .sort((a, b) => (a.lieferantId ? 0 : 1) - (b.lieferantId ? 0 : 1) || b.wert - a.wert);
}

// ---------- Bausteine (Bauteil-Bibliothek) ----------
/** Baustein aus einer kalkulierten Position machen (ohne IDs der Zeilen). */
export function bausteinAusPosition(pos, gruppe, neueId) {
  return { id: neueId(), gruppe: gruppe || "Eigene", name: pos.titel, titel: pos.titel, beschreibung: pos.beschreibung || "", stueck: 1, eingabe: pos.eingabe ? JSON.parse(JSON.stringify(pos.eingabe)) : null, zeilen: (pos.zeilen || []).map(({ id, ...z }) => ({ ...z })) };
}
/**
 * Neue Position aus einem Baustein. Bausteine mit Möbel-Eingabe (Schnellpreis-Maße) werden mit den
 * aktuellen Regeln und Preisen neu berechnet, Bausteine mit festen Zeilen übernehmen diese.
 */
export function positionAusBaustein(db, b, neueId) {
  const eingabe = b.eingabe ? JSON.parse(JSON.stringify(b.eingabe)) : null;
  const zeilen = (b.zeilen || []).length ? b.zeilen : eingabe ? moebelZeilen(db, eingabe) : [];
  return { id: neueId(), titel: b.titel || b.name, beschreibung: b.beschreibung || "", stueck: stueckZahl(b.stueck), preisManuell: null, eingabe, zeilen: zeilen.map(({ id, ...z }) => ({ ...z, id: neueId() })), baustein: b.id };
}

// ---------- Skizze und Unterschrift (Striche statt Bild, klein in der Teamdatei) ----------
/** SVG-Pfad aus Strichen [[x,y,x,y,…], …] (Koordinaten gerundet). */
export function pfad(striche) {
  return (striche || []).filter((s) => s.length >= 2).map((s) => {
    let d = `M${s[0]} ${s[1]}`;
    for (let i = 2; i < s.length; i += 2) d += `L${s[i]} ${s[i + 1]}`;
    if (s.length === 2) d += `l0.1 0.1`;
    return d;
  }).join("");
}

// ---------- Import aus Excel/CSV ----------
const SYN = {
  name: ["name", "kunde", "kundenname", "nachname", "ansprechpartner", "kontakt"],
  vorname: ["vorname"],
  firma: ["firma", "firmenname", "unternehmen", "company"],
  anrede: ["anrede"],
  strasse: ["strasse", "straße", "str", "adresse", "anschrift"],
  plz: ["plz", "postleitzahl"],
  ort: ["ort", "stadt", "wohnort"],
  telefon: ["telefon", "tel", "telefonnummer", "mobil", "handy", "phone"],
  email: ["email", "e-mail", "mail"],
  nr: ["kundennummer", "kundennr", "kd-nr", "kdnr", "nr", "nummer"],
  notiz: ["notiz", "bemerkung", "info", "hinweis"],
};
const normKopf = (s) => String(s || "").toLowerCase().replace(/[.:_]/g, "").replace(/\s+/g, " ").trim();
/**
 * Spalten anhand üblicher Überschriften zuordnen: { feld: spaltenIndex }.
 * Erst alle genauen Treffer, dann Wortanfänge in noch freien Spalten – so landet „Kundennr“ nicht als Name.
 */
export function spaltenErkennen(kopf, syn = SYN) {
  const k = kopf.map(normKopf), out = {}, belegt = new Set();
  const nimm = (feld, i) => { if (i >= 0) { out[feld] = i; belegt.add(i); } };
  for (const [feld, namen] of Object.entries(syn)) nimm(feld, k.findIndex((x, i) => !belegt.has(i) && namen.includes(x)));
  for (const [feld, namen] of Object.entries(syn)) if (out[feld] === undefined) nimm(feld, k.findIndex((x, i) => !belegt.has(i) && namen.some((n) => n.length > 3 && x.startsWith(n))));
  return out;
}
/** Kunden aus Tabellenzeilen (erste Zeile = Überschriften). Doppelte (gleicher Name + PLZ) werden übersprungen. */
export function kundenAusTabelle(zeilen, vorhandene = []) {
  const [kopf = [], ...rest] = zeilen;
  const s = spaltenErkennen(kopf);
  if (s.name === undefined && s.firma === undefined) return { kunden: [], fehler: "Keine Spalte „Name“ oder „Firma“ gefunden.", spalten: s };
  const hole = (r, f) => (s[f] === undefined ? "" : String(r[s[f]] ?? "").trim());
  const schon = new Set(vorhandene.map((k) => normKopf((k.name || k.firma) + "|" + (k.plz || ""))));
  const kunden = [];
  let doppelt = 0;
  for (const r of rest) {
    const name = [hole(r, "vorname"), hole(r, "name")].filter(Boolean).join(" ");
    const firma = hole(r, "firma");
    if (!name && !firma) continue;
    const plz = hole(r, "plz").replace(/^(\d{4})$/, "0$1"); // Excel schneidet bei Zahlen die führende Null ab
    const schluessel = normKopf((name || firma) + "|" + plz);
    if (schon.has(schluessel)) { doppelt++; continue; }
    schon.add(schluessel);
    let anrede = hole(r, "anrede");
    if (anrede && !["Herr", "Frau"].includes(anrede)) anrede = /^h/i.test(anrede) ? "Herr" : /^f/i.test(anrede) ? "Frau" : "";
    kunden.push({ altNr: hole(r, "nr"), anrede, name, firma, strasse: hole(r, "strasse"), plz, ort: hole(r, "ort"), telefon: hole(r, "telefon"), email: hole(r, "email"), notiz: hole(r, "notiz") });
  }
  return { kunden, doppelt, spalten: s };
}

// ---------- Bestellen im Online-Shop des Lieferanten ----------
/**
 * Link zum Artikel im Shop aus der Vorlage des Lieferanten: {artnr} = Artikelnummer, {suche} = Artikelnummer
 * oder (ohne Nummer) die Bezeichnung. Ohne Vorlage oder ohne Platzhalter-Wert: Startseite des Shops.
 */
export function shopLink(lieferant, material) {
  const l = lieferant || {}, m = material || {};
  const vorlage = (l.shopArtikel || "").trim();
  const artnr = String(m.artnr || "").trim();
  const suche = artnr || String(m.name || "").trim();
  if (vorlage && (vorlage.includes("{artnr}") ? artnr : suche)) return vorlage.replaceAll("{artnr}", encodeURIComponent(artnr)).replaceAll("{suche}", encodeURIComponent(suche));
  return (l.shopUrl || "").trim();
}
/** Menge, wie sie im Shop bestellt wird: Platten als Stück, sonst die Menge in der Einheit des Materials. */
export const shopMenge = (z) => (z.platten ? z.platten : z.menge);
/** Liste für die Schnellerfassung im Shop: je Zeile Artikelnummer und Menge, durch Tabulator getrennt. */
export function schnellerfassung(zeilen) {
  return zeilen.filter((z) => z.material.artnr).map((z) => `${z.material.artnr}\t${String(shopMenge(z)).replace(".", ",")}`).join("\n");
}
