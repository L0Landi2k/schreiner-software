// Lager: Bestand, Reservierung, Entnahme je Auftrag, Lagerbuch, Inventur, Scan und Etiketten (QR).
// Reine Funktionen ohne Oberfläche (Tests: app/tests/lager.test.mjs). Die Verteilung des Bestands auf die Aufträge
// steht in rechnen.js (lagerZuteilung), weil der Materialbedarf sie braucht. Preise werden hier nur gerechnet,
// nie im Lagerbuch gespeichert (die Werkstatt bucht mit).
import { zahl, findeMaterial, plattenFlaeche, lagerZuteilung, reserviertMenge, materialBedarf, bedarfMengen, entnommenMenge } from "./rechnen.js";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
/** Datum (JJJJ-MM-TT) eines Zeitpunkts in Ortszeit. */
export function ortsTag(zeit) {
  const d = new Date(zeit);
  return isNaN(d) ? String(zeit || "").slice(0, 10) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ---------- Bestand, reserviert, frei verfügbar, unterwegs ----------
/** Bestellmenge runden wie überall: Platten auf ganze Platten, Stück auf ganze, sonst eine Nachkommastelle. */
export function bestellRunden(m, fehl) {
  const pf = plattenFlaeche(m);
  if (pf > 0) { const platten = Math.max(1, Math.ceil(fehl / pf - 1e-9)); return { menge: r2(platten * pf), platten }; }
  return { menge: m.einheit === "Stk" || m.einheit === "Set" ? Math.ceil(fehl - 1e-9) : Math.ceil(fehl * 10 - 1e-9) / 10, platten: null };
}
/**
 * Was fehlt, um das Lager wieder aufzufüllen: Liegt der frei verfügbare Bestand samt offener Lagerbestellung unter
 * dem Mindestbestand, wird auf `mindest × db.werte.nachbestellFaktor` aufgefüllt. 0 = nichts nachbestellen.
 */
export function mindestFehl(db, m, zuteilung) {
  const mindest = zahl(m.mindest);
  if (mindest <= 0) return 0;
  const da = Math.max(0, zahl(m.bestand) - reserviertMenge(zuteilung, m.id)) + (zuteilung.lagerKommt.get(m.id) || 0);
  return da < mindest ? Math.max(0, mindest * (zahl(db.werte?.nachbestellFaktor) || 1) - da) : 0;
}
/**
 * Lage eines Materials: Bestand, reserviert (mit Liste je Auftrag), frei verfügbar = Bestand − reserviert,
 * unterwegs (alle offenen Bestellungen), ob es unter dem Mindestbestand liegt und wie viel nachzubestellen wäre.
 */
export function materialLage(db, m, zuteilung = lagerZuteilung(db)) {
  const projekte = (zuteilung.reserviert.get(m.id) || []).map((x) => { const p = (db.projekte || []).find((y) => y.id === x.projektId); return { id: x.projektId, nr: p?.nr || "", titel: p?.titel || "", menge: x.menge }; });
  const bestand = zahl(m.bestand), reserviert = reserviertMenge(zuteilung, m.id), fehl = mindestFehl(db, m, zuteilung);
  return { material: m, bestand, reserviert, projekte, frei: r2(Math.max(0, bestand - reserviert)), unterwegs: r2(zuteilung.unterwegs.get(m.id) || 0), mindest: zahl(m.mindest), knapp: fehl > 0.001, nachbestellen: fehl > 0.001 ? bestellRunden(m, fehl) : null };
}
/** Lage aller Materialien: Map materialId → materialLage. */
export function lagerLage(db, zuteilung = lagerZuteilung(db)) {
  return new Map((db.materialien || []).map((m) => [m.id, materialLage(db, m, zuteilung)]));
}

// ---------- Buchen ----------
export const ARTEN = [["zugang", "Zugang"], ["entnahme", "Entnahme"], ["rueckgabe", "Rückgabe"], ["korrektur", "Korrektur"], ["inventur", "Inventur"]];
/** Art einer Buchung; Einträge von früher tragen nur einen Text. */
export function buchungArt(e) {
  if (e?.art) return e.art;
  const g = String(e?.grund || "");
  if (/^Inventur/i.test(g)) return "inventur";
  if (/^Korrektur/i.test(g)) return "korrektur";
  if (/^Rückgabe/i.test(g)) return "rueckgabe";
  if (/^Entnahme/i.test(g)) return "entnahme";
  if (/^(Lieferschein|Lieferung|Zugang)/i.test(g)) return "zugang";
  return zahl(e?.menge) < 0 ? "entnahme" : "zugang";
}
export const artName = (art) => ARTEN.find((a) => a[0] === art)?.[1] || art;
/**
 * Bestand ändern und im Lagerbuch festhalten: wer, wann, wofür, Menge, Bestand danach. Verändert `m` und
 * `db.lagerbuch`. Reicht der Bestand nicht, bleibt er bei 0 stehen und das Material bekommt den Vermerk
 * „Bestand prüfen“ (der Bestand stimmte offenbar nicht); Korrektur und Inventur nehmen den Vermerk wieder weg.
 * o = { art, grund, projekt, wer, benutzerId, zeit, id }. Liefert den Eintrag (oder null bei Menge 0).
 */
export function lagerBuchen(db, m, menge, o = {}) {
  menge = r2(zahl(menge));
  if (!m || !menge) return null;
  const zeit = o.zeit || new Date().toISOString();
  const soll = zahl(m.bestand) + menge;
  const e = { id: o.id || `lb${Date.parse(zeit).toString(36)}${Math.random().toString(36).slice(2, 7)}`, datum: zeit, materialId: m.id, name: m.name, menge, einheit: m.einheit, grund: o.grund || "", art: o.art || (menge < 0 ? "entnahme" : "zugang"), wer: o.wer || "" };
  if (o.benutzerId) e.benutzerId = o.benutzerId;
  if (o.projekt) { e.projektId = o.projekt.id; e.projektNr = o.projekt.nr || ""; }
  if (soll < -0.005) {
    e.fehl = r2(-soll);
    m.bestandPruefen = { zeit, wer: e.wer, text: `${e.grund || artName(e.art)}: ${String(e.fehl).replace(".", ",")} ${m.einheit} mehr gebucht, als im Bestand war` };
  } else if ((e.art === "korrektur" || e.art === "inventur") && m.bestandPruefen) m.bestandPruefen = "";
  m.bestand = Math.max(0, r2(soll));
  e.bestand = m.bestand;
  (db.lagerbuch ||= []).unshift(e);
  return e;
}
/**
 * Material für einen Auftrag entnehmen (Menge > 0) oder ins Lager zurückgeben (Menge < 0, höchstens das Entnommene).
 * Die Mengen stehen am Auftrag in `projekt.entnahme` (materialId → Menge, auch Material außerhalb der Kalkulation),
 * damit Entnommenes nie wieder als „noch nicht bestellt“ erscheint. Ältere Aufträge (`entnommen: true` ohne Mengen)
 * bekommen dabei ihre Mengen: der ganze kalkulierte Bedarf galt als entnommen. Liefert den Lagerbuch-Eintrag.
 */
export function entnahmeBuchen(db, p, m, menge, o = {}) {
  menge = r2(zahl(menge));
  if (!p || !m || !menge) return null;
  const entnahme = p.entnommen && !p.entnahme ? Object.fromEntries([...bedarfMengen(db, p)].map(([id, b]) => [id, r2(b.brutto)])) : { ...(p.entnahme || {}) };
  const bisher = p.entnommen ? zahl(entnahme[m.id]) : 0;
  if (menge < 0) menge = -Math.min(-menge, Math.max(0, bisher));
  if (!menge) return null;
  if (!p.entnommen) for (const k of Object.keys(entnahme)) delete entnahme[k]; // Mengen ohne „entnommen“ zählten nie
  entnahme[m.id] = r2(bisher + menge);
  p.entnahme = entnahme;
  p.entnommen = true;
  const grund = menge > 0 ? `Entnahme Projekt ${p.nr || ""}`.trim() : `Rückgabe Projekt ${p.nr || ""}`.trim() + (o.grund ? `: ${o.grund}` : "");
  return lagerBuchen(db, m, -menge, { ...o, art: menge > 0 ? "entnahme" : "rueckgabe", grund, projekt: p });
}
/**
 * Zeilen für „Material entnehmen“: kalkulierter Bedarf mit Soll, schon entnommen, Rest und Lagerbestand, danach
 * das zusätzlich entnommene Material (nicht in der Kalkulation, z. B. Schrauben).
 */
export function entnahmeZeilen(db, p, zuteilung = lagerZuteilung(db, p)) {
  const zeilen = materialBedarf(db, p, zuteilung).map((b) => {
    const entnommen = r2(entnommenMenge(p, b.material.id, b.bedarf));
    return { material: b.material, soll: b.bedarf, entnommen, rest: r2(Math.max(0, b.bedarf - entnommen)), bestand: b.bestand, bereit: r2(Math.min(b.ausLager, b.bestand)), zusatz: false };
  });
  const da = new Set(zeilen.map((z) => z.material.id));
  if (p.entnommen && p.entnahme) for (const [id, n] of Object.entries(p.entnahme)) {
    const m = findeMaterial(db, id);
    if (!m || da.has(id) || Math.abs(zahl(n)) < 0.005) continue;
    zeilen.push({ material: m, soll: 0, entnommen: r2(zahl(n)), rest: 0, bestand: zahl(m.bestand), bereit: 0, zusatz: true });
  }
  return zeilen;
}
/** Was beim Abschluss noch für den Auftrag im Lager liegt und nicht ausgebucht ist: [{ material, menge }]. */
export function nichtEntnommen(db, p, zuteilung = lagerZuteilung(db, p)) {
  return [...(zuteilung.je.get(p.id) || [])].filter(([, z]) => z.eigenLager + z.lager > 0.005).map(([id, z]) => ({ material: findeMaterial(db, id), menge: r2(z.eigenLager + z.lager) })).filter((x) => x.material);
}

// ---------- Lagerbuch ansehen ----------
/**
 * Bewegungen aus dem Lagerbuch, neueste zuerst. Filter f = { materialId, art, projektId, von, bis } (Tage JJJJ-MM-TT).
 * Jeder Eintrag bekommt seine Art und, wo es geht, das Projekt (alte Einträge nennen es nur im Text).
 */
export function bewegungen(db, f = {}) {
  const nachNr = new Map((db.projekte || []).filter((p) => p.nr).map((p) => [p.nr, p]));
  const aus = [];
  for (const e of db.lagerbuch || []) {
    if (!e || (f.materialId && e.materialId !== f.materialId)) continue;
    const art = buchungArt(e);
    if (f.art && art !== f.art) continue;
    const tag = ortsTag(e.datum);
    if ((f.von && tag < f.von) || (f.bis && tag > f.bis)) continue;
    let projektId = e.projektId || "";
    if (!projektId) { const nr = /Projekt (\S+)/.exec(String(e.grund || ""))?.[1]; if (nr && nachNr.has(nr)) projektId = nachNr.get(nr).id; }
    if (f.projektId && projektId !== f.projektId) continue;
    aus.push({ ...e, art, tag, projektId });
  }
  return aus.sort((a, b) => String(b.datum).localeCompare(String(a.datum)));
}

// ---------- Scan und Etikett ----------
/** Inhalt des Etiketts (QR): die Material-ID mit Kennung, damit ein Scan sie von EAN und Artikelnummer unterscheidet. */
export const etikettCode = (m) => "M:" + m.id;
const nurZeichen = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9äöüß]/g, "");
/**
 * Gescannter oder eingetippter Code → Materialien. Reihenfolge: Etikett (Material-ID), EAN, Artikelnummer
 * (ohne Leerzeichen und Trennstriche). Mehrere Treffer (gleiche Artikelnummer bei zwei Lieferanten) kommen alle zurück.
 */
export function scanTreffer(db, code) {
  const roh = String(code ?? "").trim();
  if (!roh) return [];
  const liste = db.materialien || [];
  const id = roh.replace(/^M:/i, "");
  const perId = liste.filter((m) => String(m.id) === id);
  if (perId.length || /^M:/i.test(roh)) return perId;
  const ziffern = roh.replace(/\D/g, "");
  if (ziffern.length >= 8 && ziffern.length === roh.replace(/\s/g, "").length) { const t = liste.filter((m) => m.ean && String(m.ean).replace(/\D/g, "") === ziffern); if (t.length) return t; }
  const n = nurZeichen(roh);
  return n ? liste.filter((m) => m.artnr && nurZeichen(m.artnr) === n) : [];
}

// ---------- Inventur ----------
/** Neue Inventur: gezählt wird je Material (`gezaehlt`: materialId → { menge, buch, wer, zeit }), so gleichen
 *  mehrere Geräte je Zeile ab. */
export const inventurNeu = ({ id, zeit, wer = "" }) => ({ id, start: zeit, von: wer, status: "laeuft", gezaehlt: {} });
export const laufendeInventur = (db) => [...(db.inventuren || [])].filter((i) => i.status === "laeuft").sort((a, b) => String(a.start).localeCompare(String(b.start)))[0] || null;
/** Was zu zählen ist: Lagermaterial und alles mit Bestand, sortiert nach Materialart und Name. */
export function inventurMaterial(db) {
  const rang = (m) => { const i = (db.materialarten || []).indexOf(m.art); return i < 0 ? 999 : i; };
  return (db.materialien || []).filter((m) => m.lager || zahl(m.bestand) > 0 || zahl(m.mindest) > 0)
    .sort((a, b) => rang(a) - rang(b) || String(a.name).localeCompare(String(b.name), "de"));
}
/**
 * Zählliste einer Inventur. Laufend: alles, was zu zählen ist. Abgeschlossen: das festgehaltene Ergebnis.
 * Je Zeile { material | name, art, einheit, gezaehlt (ja/nein), menge, buch, diff, wer }. `buch` ist der Bestand
 * in dem Moment, in dem gezählt wurde: Was danach entnommen wird, verfälscht die Differenz nicht.
 */
export function inventurZeilen(db, inv) {
  if (inv.status !== "laeuft") return (inv.ergebnis || []).map((z) => ({ ...z, material: findeMaterial(db, z.id), gezaehlt: true }));
  return inventurMaterial(db).map((m) => {
    const g = inv.gezaehlt?.[m.id];
    return { id: m.id, material: m, name: m.name, art: m.art, einheit: m.einheit, gezaehlt: !!g, menge: g ? zahl(g.menge) : null, buch: g ? zahl(g.buch) : zahl(m.bestand), diff: g ? r2(zahl(g.menge) - zahl(g.buch)) : 0, wer: g?.wer || "" };
  });
}
export function inventurFortschritt(db, inv) {
  const z = inventurZeilen(db, inv);
  return { gezaehlt: z.filter((x) => x.gezaehlt).length, gesamt: z.length };
}
/** Gezählte Menge eintragen (leer = Zeile wieder offen). Verändert `inv`. */
export function inventurZaehlen(inv, m, menge, { wer = "", zeit = new Date().toISOString() } = {}) {
  const g = { ...(inv.gezaehlt || {}) };
  if (menge === "" || menge === null || menge === undefined || !Number.isFinite(Number(menge)) || Number(menge) < 0) delete g[m.id];
  else g[m.id] = { menge: r2(Number(menge)), buch: zahl(m.bestand), wer, zeit };
  inv.gezaehlt = g;
  return inv;
}
/**
 * Inventur abschließen: Differenzen als „Inventur“ ins Lagerbuch buchen (als Änderung, nicht als fester Wert:
 * Entnahmen nach dem Zählen bleiben richtig), Ergebnis festhalten. Nicht Gezähltes bleibt, wie es ist.
 * Das Ergebnis trägt den Einkaufspreis des Tages (`preis`) für den Wert der Differenz; die Werkstatt bekommt ihn
 * nicht (rechte.PREIS_PFADE). Verändert `db` und `inv`.
 */
export function inventurAbschliessen(db, inv, { wer = "", benutzerId = "", zeit = new Date().toISOString() } = {}) {
  const zeilen = inventurZeilen(db, inv);
  const tag = ortsTag(zeit).split("-").reverse().join(".");
  inv.ergebnis = zeilen.filter((z) => z.gezaehlt).map((z) => {
    if (Math.abs(z.diff) > 0.004) lagerBuchen(db, z.material, z.diff, { art: "inventur", grund: `Inventur ${tag}`, wer, benutzerId, zeit });
    else if (z.material.bestandPruefen) z.material.bestandPruefen = "";
    return { id: z.id, name: z.name, art: z.art, einheit: z.einheit, buch: z.buch, menge: z.menge, diff: z.diff, preis: zahl(z.material.preis), wer: z.wer };
  });
  inv.offen = zeilen.filter((z) => !z.gezaehlt).length;
  inv.status = "abgeschlossen";
  inv.ende = zeit;
  inv.abschlussVon = wer;
  return inv;
}
/** Summen einer Inventur: Zahl der Differenzen und (für das Büro) ihr Wert zum Einkaufspreis. */
export function inventurSumme(db, inv) {
  const z = inventurZeilen(db, inv).filter((x) => x.gezaehlt);
  const preis = (x) => (inv.status === "laeuft" ? zahl(x.material?.preis) : zahl(x.preis));
  const diff = z.filter((x) => Math.abs(x.diff) > 0.004);
  return { gezaehlt: z.length, differenzen: diff.length, mehr: r2(diff.filter((x) => x.diff > 0).reduce((s, x) => s + x.diff * preis(x), 0)), weniger: r2(diff.filter((x) => x.diff < 0).reduce((s, x) => s + x.diff * preis(x), 0)), saldo: r2(diff.reduce((s, x) => s + x.diff * preis(x), 0)) };
}
/** Protokoll als Tabelle (für CSV): mit Preisen nur fürs Büro. */
export function inventurTabelle(db, inv, mitPreisen = false) {
  const de = (n) => String(n ?? "").replace(".", ",");
  const kopf = ["Material", "Art", "Einheit", "Buchbestand", "Gezählt", "Differenz", "Gezählt von", ...(mitPreisen ? ["Einkaufspreis", "Wert der Differenz"] : [])];
  const preis = (x) => (inv.status === "laeuft" ? zahl(x.material?.preis) : zahl(x.preis));
  return [kopf, ...inventurZeilen(db, inv).filter((z) => z.gezaehlt).map((z) => [z.name, z.art || "", z.einheit || "", de(z.buch), de(z.menge), de(z.diff), z.wer || "", ...(mitPreisen ? [de(preis(z)), de(r2(z.diff * preis(z)))] : [])])];
}

// ---------- Nachkalkulation: Material Soll und Ist ----------
/**
 * Material eines Auftrags, Soll und Ist zum Einkaufspreis. Soll = kalkulierter Bedarf mit Verschnitt. Ist je Material:
 * was aus dem Lager entnommen wurde (auch Zusatz-Material, Rückgaben abgezogen); ist nichts entnommen gebucht, zählt
 * die Lieferung auf den Auftrag (Bestellzeilen zum Bestellpreis, frei zugeordnete Lieferscheine); bei älteren
 * Aufträgen mit „entnommen“ ohne Mengen der kalkulierte Bedarf.
 * Liefert { zeilen: [{ id, name, einheit, soll, ist, sollWert, istWert, zusatz, quelle }], sollWert, istWert, erfasst }.
 */
export function materialSollIst(db, p) {
  const bedarf = bedarfMengen(db, p);
  const lief = new Map();
  const plus = (id, menge, wert) => { const e = lief.get(id) || lief.set(id, { menge: 0, wert: 0 }).get(id); e.menge += menge; e.wert += wert; };
  for (const b of db.bestellungen || []) if (b.projektId === p.id && b.art === "Bestellung") for (const z of b.zeilen || []) if (zahl(z.geliefert) > 0) plus(z.materialId, zahl(z.geliefert), zahl(z.geliefert) * zahl(z.preis));
  for (const l of db.lieferscheine || []) if (l.status === "zugeordnet") for (const z of l.zeilen || []) if (z.projektId === p.id && !z.zeileId && zahl(z.menge)) plus(z.materialId, zahl(z.menge), zahl(z.menge) * zahl(findeMaterial(db, z.materialId)?.preis));
  const mengen = p.entnommen && p.entnahme ? p.entnahme : null, alt = !!p.entnommen && !p.entnahme;
  const ids = new Set([...bedarf.keys(), ...lief.keys(), ...Object.keys(mengen || {}).filter((id) => Math.abs(zahl(mengen[id])) > 0.004)]);
  let erfasst = false;
  const zeilen = [];
  for (const id of ids) {
    const m = findeMaterial(db, id);
    if (!m) continue;
    const ek = zahl(m.preis), soll = bedarf.get(id)?.brutto || 0, l = lief.get(id), e = mengen ? zahl(mengen[id]) : 0;
    let ist = 0, istWert = 0, quelle = "";
    if (Math.abs(e) > 0.004) { ist = e; istWert = e * ek; quelle = "lager"; }
    else if (l) { ist = l.menge; istWert = l.wert; quelle = "lieferung"; }
    else if (alt && soll > 0) { ist = soll; istWert = soll * ek; quelle = "lager"; }
    if (quelle) erfasst = true;
    zeilen.push({ id, name: m.name, einheit: m.einheit, soll: r2(soll), ist: r2(ist), sollWert: r2(soll * ek), istWert: r2(istWert), zusatz: !bedarf.has(id), quelle });
  }
  zeilen.sort((a, b) => Number(a.zusatz) - Number(b.zusatz) || a.name.localeCompare(b.name, "de"));
  return { zeilen, sollWert: r2(zeilen.reduce((s, z) => s + z.sollWert, 0)), istWert: r2(zeilen.reduce((s, z) => s + z.istWert, 0)), erfasst };
}

// ---------- QR-Code (ISO/IEC 18004, Byte-Modus, Fehlerkorrektur M, Versionen 1 bis 6) ----------
// Für Etiketten mit kurzer Kennung. Tabelle je Version: Codewörter gesamt, Korrektur-Codewörter je Block, Blöcke.
const QR_VERSIONEN = [null, [26, 10, 1], [44, 16, 1], [70, 26, 1], [100, 18, 2], [134, 24, 2], [172, 16, 4]];
const GF_EXP = new Uint8Array(512), GF_LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
const gfMal = (a, b) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);
/** Reed-Solomon-Korrekturwörter zu Datenwörtern (Generatorpolynom vom Grad `anzahl`). */
export function qrKorrektur(daten, anzahl) {
  let gen = [1];
  for (let i = 0; i < anzahl; i++) { const neu = new Array(gen.length + 1).fill(0); for (let j = 0; j < gen.length; j++) { neu[j] ^= gfMal(gen[j], 1); neu[j + 1] ^= gfMal(gen[j], GF_EXP[i]); } gen = neu; }
  const rest = new Array(anzahl).fill(0);
  for (const b of daten) {
    const f = b ^ rest.shift();
    rest.push(0);
    for (let i = 0; i < anzahl; i++) rest[i] ^= gfMal(gen[i + 1], f);
  }
  return rest;
}
const QR_MASKEN = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
function qrStrafe(m) {
  const n = m.length;
  let s = 0, dunkel = 0;
  const lauf = (hole) => {
    for (let a = 0; a < n; a++) {
      let farbe = null, lang = 0;
      for (let b = 0; b < n; b++) {
        const f = hole(a, b);
        if (f === farbe) { lang++; if (lang === 5) s += 3; else if (lang > 5) s++; } else { farbe = f; lang = 1; }
      }
      // Muster wie ein Suchfeld (1:1:3:1:1 mit vier hellen Feldern davor oder dahinter)
      for (let b = 0; b + 10 < n; b++) {
        const t = (i) => hole(a, b + i);
        if (t(0) && !t(1) && t(2) && t(3) && t(4) && !t(5) && t(6) && !t(7) && !t(8) && !t(9) && !t(10)) s += 40;
        if (!t(0) && !t(1) && !t(2) && !t(3) && t(4) && !t(5) && t(6) && t(7) && t(8) && !t(9) && t(10)) s += 40;
      }
    }
  };
  lauf((y, x) => m[y][x]); lauf((x, y) => m[y][x]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (m[y][x]) dunkel++;
    if (y + 1 < n && x + 1 < n && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) s += 3;
  }
  return s + Math.floor(Math.abs((dunkel * 100) / (n * n) - 50) / 5) * 10;
}
/**
 * Text → QR-Matrix (Liste von Zeilen, true = dunkel), ohne Rand. `maske` (0–7) nur für Tests; sonst wird die
 * Maske mit der geringsten Strafe gewählt. Wirft, wenn der Text nicht in Version 6 passt (106 Bytes).
 */
export function qrMatrix(text, { maske = null } = {}) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let v = 1;
  const platz = (ver) => QR_VERSIONEN[ver][0] - QR_VERSIONEN[ver][1] * QR_VERSIONEN[ver][2];
  while (v < QR_VERSIONEN.length && bytes.length > platz(v) - 2) v++;
  if (v >= QR_VERSIONEN.length) throw new Error("Text zu lang für den QR-Code");
  const [gesamt, ec, bloecke] = QR_VERSIONEN[v], datenLaenge = platz(v);
  // Bitfolge: Modus „Byte“, Länge, Daten, Abschluss, Füllbytes
  const bits = [];
  const schieb = (wert, anzahl) => { for (let i = anzahl - 1; i >= 0; i--) bits.push((wert >>> i) & 1); };
  schieb(4, 4); schieb(bytes.length, 8);
  for (const b of bytes) schieb(b, 8);
  schieb(0, Math.min(4, datenLaenge * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const daten = [];
  for (let i = 0; i < bits.length; i += 8) daten.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let f = 0xec; daten.length < datenLaenge; f ^= 0xec ^ 0x11) daten.push(f);
  // Blöcke mit Korrekturwörtern, verschränkt
  const je = datenLaenge / bloecke, teile = [];
  for (let i = 0; i < bloecke; i++) { const d = daten.slice(i * je, (i + 1) * je); teile.push({ d, e: qrKorrektur(d, ec) }); }
  const folge = [];
  for (let i = 0; i < je; i++) for (const t of teile) folge.push(t.d[i]);
  for (let i = 0; i < ec; i++) for (const t of teile) folge.push(t.e[i]);
  if (folge.length !== gesamt) throw new Error("QR-Code: Länge stimmt nicht");
  // Feste Muster
  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => new Array(n).fill(false)), fest = Array.from({ length: n }, () => new Array(n).fill(false));
  const setze = (x, y, dunkel) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y][x] = dunkel; fest[y][x] = true; } };
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); setze(cx + dx, cy + dy, d !== 2 && d !== 4); }
  for (let i = 8; i < n - 8; i++) { setze(i, 6, i % 2 === 0); setze(6, i, i % 2 === 0); }
  if (v >= 2) { const c = 4 * v + 10; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setze(c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
  const format = (mk) => {
    const d = mk; // Fehlerkorrektur M = 00
    let rest = d;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const w = ((d << 10) | rest) ^ 0x5412, bit = (i) => ((w >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) setze(8, i, bit(i));
    setze(8, 7, bit(6)); setze(8, 8, bit(7)); setze(7, 8, bit(8));
    for (let i = 9; i < 15; i++) setze(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) setze(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setze(8, n - 15 + i, bit(i));
    setze(8, n - 8, true);
  };
  format(0);
  // Daten im Zickzack von rechts unten
  let i = 0;
  for (let rechts = n - 1; rechts >= 1; rechts -= 2) {
    if (rechts === 6) rechts = 5;
    for (let s = 0; s < n; s++) for (let j = 0; j < 2; j++) {
      const x = rechts - j, y = ((rechts + 1) & 2) === 0 ? n - 1 - s : s;
      if (fest[y][x]) continue;
      m[y][x] = i < folge.length * 8 && ((folge[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
      i++;
    }
  }
  const maskieren = (mk) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fest[y][x] && QR_MASKEN[mk](x, y)) m[y][x] = !m[y][x]; };
  let wahl = maske;
  if (wahl === null) {
    let beste = Infinity;
    for (let mk = 0; mk < 8; mk++) { maskieren(mk); format(mk); const s = qrStrafe(m); if (s < beste) { beste = s; wahl = mk; } maskieren(mk); }
  }
  maskieren(wahl); format(wahl);
  return m;
}
/** Matrix → SVG-Pfad (ein Quadrat je dunklem Feld, Felder einer Zeile zusammengefasst). `rand` = helle Felder ringsum. */
export function qrPfad(matrix, rand = 2) {
  let d = "";
  matrix.forEach((zeile, y) => {
    for (let x = 0; x < zeile.length; x++) {
      if (!zeile[x]) continue;
      let ende = x;
      while (ende + 1 < zeile.length && zeile[ende + 1]) ende++;
      d += `M${x + rand} ${y + rand}h${ende - x + 1}v1h-${ende - x + 1}z`;
      x = ende;
    }
  });
  return { d, groesse: matrix.length + 2 * rand };
}
