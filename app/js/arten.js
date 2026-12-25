// Projektarten und Phasen: Status werden über Schlüssel angesprochen, nie über ihre Stelle in einer Liste.
// Reine Funktionen ohne Oberfläche (Tests in app/tests/arten.test.mjs).
//
// - Phasen haben feste Schlüssel (PHASEN). Am Projekt steht weiter der Name (`projekt.status`, z. B. „Auftrag“);
//   die Zuordnung Name ↔ Schlüssel steht nur hier (statusName, statusKey).
// - Eine Projektart (db.regeln.projektarten) legt fest, welche Phasen ein Projekt durchläuft, welche Reiter es zeigt
//   und welche Checklisten-Vorlagen auslösen. Projekte ohne Art sind „Auftrag“ (voller Ablauf wie bisher).
// - Wartungsverträge (db.wartungen): nächster Termin aus letzter Wartung + Intervall, Vorschlag auf „Heute“.

/** Alle Phasen in ihrer Reihenfolge. „erledigt“ gibt es nur im kurzen Ablauf (Kleinauftrag, Wartung). */
export const PHASEN = ["anfrage", "angebot", "auftrag", "fertigung", "montage", "erledigt", "abgeschlossen"];
// Die frühere Liste db.status kannte sechs Namen in dieser Reihenfolge. Nur hier wird sie über die Stelle gelesen.
const ALT = ["anfrage", "angebot", "auftrag", "fertigung", "montage", "abgeschlossen"];
const NAMEN = { anfrage: "Anfrage", angebot: "Angebot", auftrag: "Auftrag", fertigung: "Fertigung", montage: "Montage", erledigt: "Erledigt", abgeschlossen: "Abgeschlossen" };
/** Reiter eines Projekts (Schlüssel wie in der Adresse `#/projekt/<id>/<reiter>`). */
export const REITER = ["aufmass", "kalkulation", "angebot", "material", "zeiten", "abnahme", "rechnung", "nachkalkulation", "dokumente", "akte"];
export const REITER_NAMEN = { aufmass: "Aufmaß", kalkulation: "Kalkulation", angebot: "Angebot", material: "Material", zeiten: "Zeiten", abnahme: "Abnahme", rechnung: "Rechnung", nachkalkulation: "Nachkalkulation", dokumente: "Dokumente", akte: "Akte" };
/** Reiter mit Preisen: Die Werkstatt-Ansicht kennt sie nicht. */
export const REITER_BUERO = ["kalkulation", "angebot", "rechnung", "nachkalkulation"];

const zahl = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };

/** Name eines Status zum Schlüssel (so steht er am Projekt und in der Oberfläche). */
export function statusName(db, key) {
  const i = ALT.indexOf(key), alt = db?.status;
  return (i >= 0 && Array.isArray(alt) && alt.length === ALT.length && alt[i]) || NAMEN[key] || "";
}
/** Schlüssel zum Namen eines Status; Unbekanntes und Leeres gilt als „anfrage“. */
export function statusKey(db, name) {
  if (!name) return "anfrage";
  for (const k of PHASEN) if (statusName(db, k) === name) return k;
  return PHASEN.includes(name) ? name : "anfrage";
}
/** Schlüssel der Phase eines Projekts. */
export const phaseVon = (db, p) => statusKey(db, p?.status);
const stelle = (key) => PHASEN.indexOf(key);
/** Ist das Projekt in genau dieser Phase? */
export const inPhase = (db, p, key) => phaseVon(db, p) === key;
/** Hat das Projekt diese Phase erreicht (oder eine spätere)? */
export const abPhase = (db, p, key) => stelle(phaseVon(db, p)) >= stelle(key);
export const istAbgeschlossen = (db, p) => phaseVon(db, p) === "abgeschlossen";
/** Beauftragt und noch nicht abgeschlossen. */
export const laeuft = (db, p) => abPhase(db, p, "auftrag") && !istAbgeschlossen(db, p);
/** Liegt Status `a` vor Status `b` (Namen)? */
export const statusVor = (db, a, b) => stelle(statusKey(db, a)) < stelle(statusKey(db, b));
/** Farbstufe der Status-Marke (CSS-Klassen s-0 … s-5). */
export const statusStufe = (db, name) => ({ anfrage: 0, angebot: 1, auftrag: 2, fertigung: 3, montage: 4, erledigt: 4, abgeschlossen: 5 })[statusKey(db, name)];
/** Frühere Angabe eines Status als Stelle (0 … 5, z. B. Etappen der Kunden-Updates) oder schon als Schlüssel. */
export const phaseAusAlt = (v) => (Number.isInteger(v) ? ALT[v] || "" : PHASEN.includes(v) ? v : "");

// ---------- Projektarten ----------
/**
 * Startwerte (Einstellungen › Projektarten). `phasen` = Ablauf, `reiter` = sichtbare Reiter (die übrigen unter „Mehr“),
 * `checklisten` = Vorlagen, die auslösen dürfen (null = alle), `intervallMonate` > 0 = wiederkehrend (Wartung).
 */
export function projektartenStandard() {
  const kurz = ["anfrage", "auftrag", "erledigt", "abgeschlossen"], reiter = ["kalkulation", "material", "zeiten", "rechnung", "akte"];
  return [
    { id: "auftrag", name: "Auftrag", phasen: [...ALT], reiter: [...REITER], checklisten: null, intervallMonate: 0 },
    { id: "klein", name: "Kleinauftrag / Reparatur", phasen: kurz, reiter, checklisten: [], intervallMonate: 0 },
    { id: "wartung", name: "Wartung", phasen: kurz, reiter, checklisten: [], intervallMonate: 12 },
  ];
}
const VOLL = { id: "auftrag", name: "Auftrag", phasen: [...ALT], reiter: [...REITER], checklisten: null, intervallMonate: 0 };
/** Alle Projektarten des Betriebs (ohne Einstellung: nur der volle Ablauf). */
export function projektarten(db) {
  const l = db?.regeln?.projektarten;
  return Array.isArray(l) && l.length ? l : [VOLL];
}
/** Art eines Projekts. Ohne Angabe oder mit unbekannter Art: „Auftrag“ (voller Ablauf). */
export function artVon(db, p) {
  const l = projektarten(db);
  return l.find((a) => a.id === (p?.art || "auftrag")) || l.find((a) => a.id === "auftrag") || VOLL;
}
/**
 * Phasen einer Art in fester Reihenfolge. Was jeder Ablauf braucht (Anfrage, Auftrag, Abgeschlossen), ist immer dabei:
 * So kann eine verstellte Einstellung keinen Ablauf ohne Anfang oder Ende ergeben.
 */
export function phasenDerArt(art) {
  const gewaehlt = new Set([...(Array.isArray(art?.phasen) ? art.phasen : ALT), "anfrage", "auftrag", "abgeschlossen"]);
  return PHASEN.filter((k) => gewaehlt.has(k));
}
export const phasenVon = (db, p) => phasenDerArt(artVon(db, p));
/** Kurzer Ablauf ohne Angebot (Kleinauftrag, Wartung): Rechnung nach Aufwand oder Festpreis. */
export const istKurz = (db, p) => !phasenVon(db, p).includes("angebot");
export const artIstKurz = (art) => !phasenDerArt(art).includes("angebot");
/** Die nächste Phase im Ablauf dieses Projekts (Schlüssel) oder null am Ende. */
export function naechstePhase(db, p) {
  const i = stelle(phaseVon(db, p));
  return phasenVon(db, p).find((k) => stelle(k) > i) || null;
}
/** Statusnamen in der Reihenfolge des Ablaufs dieses Projekts (für die Phasenleiste). Der jetzige Status ist immer dabei. */
export function statusListe(db, p) {
  const jetzt = phaseVon(db, p), keys = new Set([...phasenVon(db, p), jetzt]);
  return PHASEN.filter((k) => keys.has(k)).map((k) => statusName(db, k));
}
/** Alle Statusnamen, die in irgendeiner Projektart vorkommen (Filter der Projektliste, Auslöser). */
export function alleStatus(db) {
  const keys = new Set(projektarten(db).flatMap((a) => phasenDerArt(a)));
  return PHASEN.filter((k) => keys.has(k)).map((k) => statusName(db, k));
}
/** Reiter eines Projekts: `haupt` in der Leiste, `mehr` dahinter. Unbekannte Namen fallen weg, die Akte ist immer da. */
export function reiterVon(db, p) {
  const art = artVon(db, p), gewaehlt = new Set(Array.isArray(art.reiter) && art.reiter.length ? art.reiter : REITER);
  gewaehlt.add("akte");
  return { haupt: REITER.filter((r) => gewaehlt.has(r)), mehr: REITER.filter((r) => !gewaehlt.has(r)) };
}
/** Darf diese Checklisten-Vorlage bei einem Projekt dieser Art auslösen? */
export function checklisteGilt(db, p, vorlageId) {
  const l = artVon(db, p).checklisten;
  return !Array.isArray(l) || l.includes(vorlageId);
}

// ---------- Wartung ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Datum plus Monate (Monatsende bleibt Monatsende: 31.01. + 1 Monat = 28./29.02.). */
export function plusMonate(tag, monate) {
  const [j, m, t] = String(tag).slice(0, 10).split("-").map(Number);
  if (!j || !m || !t) return "";
  const ziel = new Date(j, m - 1 + Math.round(zahl(monate)), 1, 12);
  const letzter = new Date(ziel.getFullYear(), ziel.getMonth() + 1, 0).getDate();
  ziel.setDate(Math.min(t, letzter));
  return iso(ziel);
}
const plusTage = (tag, n) => { const d = new Date(tag + "T12:00:00"); d.setDate(d.getDate() + zahl(n)); return iso(d); };
/** Intervall eines Vertrags in Monaten: am Vertrag, sonst aus der Projektart „Wartung“. */
export function wartungIntervall(db, w) {
  return zahl(w?.intervallMonate) || zahl(projektarten(db).find((a) => a.id === (w?.artId || "wartung"))?.intervallMonate);
}
/** Nächste Wartung eines Vertrags: eingetragen, sonst letzte Wartung (oder Vertragsbeginn) plus Intervall. */
export function wartungNaechste(db, w) {
  if (w?.naechste) return w.naechste;
  const ab = w?.letzte || w?.beginn || "", n = wartungIntervall(db, w);
  return ab && n > 0 ? plusMonate(ab, n) : "";
}
/** Läuft für diesen Vertrag schon ein Projekt (noch nicht abgeschlossen)? */
export const wartungProjekt = (db, w) => (db.projekte || []).find((p) => p.wartungId === w.id && !istAbgeschlossen(db, p)) || null;
/**
 * Wartungen, die das Büro jetzt anlegen sollte: aktive Verträge, deren nächster Termin innerhalb des Vorlaufs
 * (db.regeln.wartungVorlaufTage) liegt oder überfällig ist und für die noch kein Projekt läuft. Älteste zuerst.
 */
export function wartungFaellig(db, heute) {
  const bis = plusTage(heute, zahl(db.regeln?.wartungVorlaufTage)), aus = [];
  for (const w of db.wartungen || []) {
    if (w.aktiv === false || w.geloescht) continue;
    const am = wartungNaechste(db, w);
    if (!am || am > bis || wartungProjekt(db, w)) continue;
    aus.push({ w, am, ueberfaellig: am < heute, kunde: (db.kunden || []).find((k) => k.id === w.kundeId) || null });
  }
  return aus.sort((a, b) => a.am.localeCompare(b.am));
}
/** Nach dem Abschluss einer Wartung: letzte und nächste Wartung am Vertrag fortschreiben. Verändert den Vertrag. */
export function wartungErledigt(db, w, am) {
  w.letzte = am;
  const n = wartungIntervall(db, w);
  w.naechste = n > 0 ? plusMonate(am, n) : "";
  return w;
}
