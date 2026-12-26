// Aktueller Stand am Projekt (datierte Hinweise), freie Aufgaben, Checklisten, Abschlussprüfung und
// Verlauf mit Änderungsprotokoll. Reine Funktionen ohne Oberfläche (Tests: app/tests/hinweise.test.mjs).
// Oberfläche dazu: app/js/akte.js.

import * as AR from "./arten.js";
const zahl = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plusTage = (tag, n) => { const d = new Date(tag + "T12:00"); d.setDate(d.getDate() + n); return iso(d); };
const zwei = (n) => String(n).padStart(2, "0");

// ---------- Hinweise ----------
const nachZeit = (a, b) => String(b.zeit || "").localeCompare(String(a.zeit || ""));
/** Alle Hinweise eines Projekts, neueste zuerst. */
export const hinweiseVon = (p) => [...(p?.hinweise || [])].filter((h) => h && h.id).sort(nachZeit);
/** Wichtige Hinweise, die noch gelten (nicht aufgehoben), neueste zuerst: der erste ist „der oberste Zettel“. */
export const wichtigeHinweise = (p) => hinweiseVon(p).filter((h) => h.wichtig && !h.aufgehoben);
export const hinweisGelesen = (h, benutzerId) => !!(benutzerId && h?.gelesen && h.gelesen[benutzerId]);
/** Aufheben darf, wer den Hinweis angelegt hat, oder das Büro. */
export const hinweisDarfAufheben = (h, benutzerId, buero) => !!buero || (!!benutzerId && h?.benutzerId === benutzerId);
/** Wichtige Hinweise anderer in laufenden Projekten, die diese Person noch nicht bestätigt hat: [{ p, h }], neueste zuerst. */
export function ungeleseneHinweise(db, benutzerId) {
  if (!benutzerId) return [];
  const out = [];
  for (const p of db.projekte || []) {
    if (AR.istAbgeschlossen(db, p)) continue;
    for (const h of wichtigeHinweise(p)) if (h.benutzerId !== benutzerId && !hinweisGelesen(h, benutzerId)) out.push({ p, h });
  }
  return out.sort((a, b) => nachZeit(a.h, b.h));
}
/** Wer bestätigt hat (Namen in Reihenfolge der Bestätigung). */
export function gelesenVon(db, h) {
  return Object.entries(h?.gelesen || {}).filter(([, z]) => z).sort((a, b) => String(a[1]).localeCompare(String(b[1])))
    .map(([id]) => (db.benutzer || []).find((b) => b.id === id)?.name || "").filter(Boolean);
}
/** „heute 10:32“, „gestern 16:05“, sonst „12.01. 09:10“ (mit Jahr, wenn es nicht das laufende ist). */
export function wannText(zeit, jetzt = new Date()) {
  const d = new Date(zeit);
  if (!zeit || Number.isNaN(d.getTime())) return "";
  const uhr = `${zwei(d.getHours())}:${zwei(d.getMinutes())}`;
  const tag = iso(d), heute = iso(new Date(jetzt));
  if (tag === heute) return "heute " + uhr;
  if (tag === plusTage(heute, -1)) return "gestern " + uhr;
  return `${zwei(d.getDate())}.${zwei(d.getMonth() + 1)}.${d.getFullYear() === new Date(jetzt).getFullYear() ? "" : d.getFullYear()} ${uhr}`;
}
/** Letzte fachliche Änderung: gepflegtes Feld, sonst der neueste Eintrag aus Verlauf und Hinweisen. */
export function zuletztGeaendert(p) {
  const k = [p?.geaendert, (p?.verlauf || [])[0], hinweiseVon(p)[0]].filter((x) => x && x.zeit).sort(nachZeit)[0];
  return k ? { zeit: k.zeit, wer: k.wer || "" } : null;
}

// ---------- Aufgaben ----------
/** Alte Einträge (ohne Art oder „Mangel“) sind Mängel aus der Abnahme. */
export const istMangel = (a) => String(a?.art || "mangel").toLowerCase() !== "aufgabe";
/** Abhaken oder ändern: mit Preisrecht (Büro) alles, sonst eigene, zugewiesene, Aufgaben für alle und selbst angelegte (wie rechte.py). */
export const aufgabeDarf = (a, { name = "", benutzerId = "", buero = false } = {}) => buero || !a.person || a.person === name || (!!benutzerId && a.vonId === benutzerId);
/** Gilt die Aufgabe dieser Person? Ohne Person gilt sie allen. */
export const aufgabeMeine = (a, name) => !a.person || a.person === name;
export const ueberfaellig = (a, heute) => !a.erledigt && !!a.frist && a.frist < heute;
/**
 * Was die Karte „Aufgaben“ zeigt. name = angemeldete Person ("" = niemand gewählt: alles), alle = Büro sieht alle Personen.
 * offen: überfällige zuerst, dann nach Frist; erledigt: nur die letzten `tage` Tage, neueste zuerst.
 */
export function aufgabenSicht(aufgaben, { name = "", alle = false, heute, tage = 0 } = {}) {
  // Punkte einer Checkliste ohne Person stehen am Projekt und im Tagesplan; auf „Heute“ erst, wenn ihre Frist fällig ist
  const amProjekt = (a) => !!a.checkliste && !a.person && !(a.frist && a.frist <= heute);
  const sichtbar = (aufgaben || []).filter((a) => a && !amProjekt(a) && (alle || !name || aufgabeMeine(a, name)));
  const offen = sichtbar.filter((a) => !a.erledigt).sort((a, b) => Number(ueberfaellig(b, heute)) - Number(ueberfaellig(a, heute)) || (a.frist || "9").localeCompare(b.frist || "9") || String(a.erstellt || "").localeCompare(String(b.erstellt || "")));
  const ab = plusTage(heute, -zahl(tage));
  const erledigt = sichtbar.filter((a) => a.erledigt && zahl(tage) > 0 && (a.erledigtAm || heute) >= ab).sort((a, b) => String(b.erledigtAm || "").localeCompare(String(a.erledigtAm || "")));
  return { offen, erledigt };
}
/** Schnellwahl für die Frist: heute, morgen, Freitag dieser Woche (am Wochenende: heute). */
export function fristWahl(art, heute) {
  if (art === "morgen") return plusTage(heute, 1);
  if (art === "woche") { const wt = (new Date(heute + "T12:00").getDay() + 6) % 7; return wt <= 4 ? plusTage(heute, 4 - wt) : heute; }
  return art === "heute" ? heute : "";
}
/** Text unter einer Aufgabe: Projekt, Person, Frist. */
export function aufgabeUnter(a, { projekt = "", heute, datum = (x) => x, mitPerson = true } = {}) {
  const frist = !a.frist ? "" : a.erledigt ? "" : a.frist < heute ? "überfällig seit " + datum(a.frist) : a.frist === heute ? "heute" : "bis " + datum(a.frist);
  return [frist, projekt, mitPerson ? a.person || "alle" : "", a.erledigt ? "erledigt " + datum(a.erledigtAm) + (a.erledigtVon ? " von " + a.erledigtVon : "") : ""].filter(Boolean).join(" · ");
}

// ---------- Checklisten ----------
/** Vorlagen, die beim Wechsel in diesen Status fällig werden, für die Projektart gelten und am Projekt noch nie angelegt wurden. */
export function checklistenFaellig(db, p, status) {
  return (db.checklisten || []).filter((v) => v.ausloeser && v.ausloeser === status && AR.checklisteGilt(db, p, v.id) && !(p.checklisten || {})[v.id] && (v.punkte || []).some((x) => (x.text || "").trim()));
}
/**
 * Aufgaben aus einer Vorlage. Die IDs ergeben sich aus Projekt, Vorlage und Punkt: Legen zwei Geräte dieselbe
 * Checkliste gleichzeitig an, entsteht sie trotzdem nur einmal.
 */
export function checklisteAufgaben(vorlage, p, { heute, von = "", vonId = "" } = {}) {
  return (vorlage.punkte || []).filter((x) => (x.text || "").trim()).map((x, i) => ({
    id: `cl-${p.id}-${vorlage.id}-${x.id || i}`, projektId: p.id, art: "aufgabe", text: x.text.trim(), person: "", frist: "", foto: "", erledigt: false, erstellt: heute, von, vonId, checkliste: vorlage.id, checklisteName: vorlage.name || "Checkliste", nr: i, ...(x.buero ? { buero: true } : {}),
  }));
}
/** Checklisten eines Projekts mit Fortschritt: [{ id, name, punkte, erledigt, gesamt }]. */
export function checklistenStand(aufgaben, projektId) {
  const gruppen = new Map();
  for (const a of aufgaben || []) {
    if (a.projektId !== projektId || !a.checkliste) continue;
    (gruppen.get(a.checkliste) || gruppen.set(a.checkliste, { id: a.checkliste, name: a.checklisteName || "Checkliste", punkte: [] }).get(a.checkliste)).punkte.push(a);
  }
  return [...gruppen.values()].map((g) => { g.punkte.sort((a, b) => zahl(a.nr) - zahl(b.nr)); return { ...g, erledigt: g.punkte.filter((a) => a.erledigt).length, gesamt: g.punkte.length }; });
}

// ---------- Abschluss ----------
/**
 * Was vor „Abgeschlossen“ noch offen ist. k = { bestellungen, rechnungen (ohne Stornos), aufgaben } des Projekts.
 * Ergebnis: [{ art, text }] – leer heißt: nichts offen.
 */
export function abschlussOffen(k) {
  const out = [];
  for (const b of k.bestellungen || []) if (b.art === "Bestellung" && b.status !== "geliefert") out.push({ art: "bestellung", text: `Bestellung ${b.nr} ist noch nicht vollständig geliefert` });
  // Für den Auftrag im Lager, aber nie ausgebucht: Nach dem Abschluss gälte die Ware wieder als frei
  if ((k.lager || []).length) out.push({ art: "lager", text: `Material noch nicht aus dem Lager gebucht: ${k.lager.slice(0, 3).map((x) => x.material?.name || x.name).join(", ")}${k.lager.length > 3 ? ` und ${k.lager.length - 3} weitere` : ""}` });
  for (const a of k.aufgaben || []) if (!a.erledigt) out.push({ art: istMangel(a) ? "mangel" : "aufgabe", text: `${istMangel(a) ? "Mangel" : "Aufgabe"} offen: ${a.text}` });
  for (const r of k.rechnungen || []) if (!r.storniert && r.art !== "Stornorechnung" && !r.bezahltAm) out.push({ art: "rechnung", text: `${r.art || "Rechnung"} ${r.nr} ist noch nicht bezahlt` });
  return out;
}

// ---------- Verlauf ----------
export const VERLAUF_ARTEN = [["", "Alle"], ["hinweis", "Hinweise"], ["aenderung", "Änderungen"], ["beleg", "Belege"], ["zeit", "Zeiten"]];
/** Einträge mit Beträgen sieht nur, wer Preise sehen darf (Kennzeichen `nurBuero`, bei alten Einträgen das Eurozeichen). Wie in rechte.py. */
export const hatBetrag = (v) => v?.nurBuero === true || String(v?.text || "").includes("€");
/** Art eines Verlaufseintrags: gesetzt oder (alte Einträge) aus dem Text gelesen. */
export function verlaufArt(v) {
  if (v?.art) return v.art;
  const t = String(v?.text || "");
  if (/^Hinweis\b/.test(t)) return "hinweis";
  if (/Std\.|Nachkalkulation|Zeit (gestartet|gebucht)/.test(t)) return "zeit";
  if (/Angebot|Rechnung|Bestellung|Lieferschein|Preisanfrage|Muster|Abnahme|Aufmaß|Auftragsbestätigung|Kunden-Update|Foto für den Kunden|abgelegt|gesendet|eingegangen/.test(t)) return "beleg";
  return "aenderung";
}
export function verlaufGefiltert(verlauf, art = "", mitPreisen = true) {
  return (verlauf || []).filter((v) => v && (mitPreisen || !hatBetrag(v)) && (!art || verlaufArt(v) === art));
}

// ---------- Änderungsprotokoll ----------
/** Festhalten, was an einem Projekt protokolliert wird. preise = { PositionsId: Einzelpreis } oder null (ohne Preisrecht). */
export function projektBild(p, { preise = null, kunde = "" } = {}) {
  return {
    id: p.id, kundeId: p.kundeId || "", kunde, montageTermin: p.montageTermin || "", notizen: p.notizen || "",
    geaendert: p.geaendert?.zeit || "",
    positionen: (p.positionen || []).filter((x) => x.art !== "abschnitt").map((x, i) => ({ id: x.id, titel: (x.titel || "").trim() || "Position " + (i + 1), stueck: zahl(x.stueck) || 1, preis: preise && preise[x.id] !== undefined ? zahl(preise[x.id]) : null })),
  };
}
const VIELE = 3; // ab so vielen gleichartigen Änderungen ein zusammengefasster Eintrag
/**
 * Unterschied zweier Bilder als Verlaufstexte: [{ text, nurBuero? }]. Zusammengefasst, damit ein Arbeitsgang
 * (z. B. Kalkulation aus dem Aufmaß) nicht den Verlauf füllt. f = { euro, datum } zum Formatieren.
 */
export function aenderungen(alt, neu, f = {}) {
  const euro = f.euro || ((n) => n.toFixed(2).replace(".", ",") + " €"), datum = f.datum || ((x) => x);
  const out = [];
  if (alt.kundeId !== neu.kundeId) out.push({ text: `Kunde: ${alt.kunde || "ohne"} → ${neu.kunde || "ohne"}` });
  if (alt.montageTermin !== neu.montageTermin) out.push({ feld: "montage", text: !neu.montageTermin ? `Montagetermin entfernt (war ${datum(alt.montageTermin)})` : alt.montageTermin ? `Montagetermin: ${datum(alt.montageTermin)} → ${datum(neu.montageTermin)}` : `Montagetermin: ${datum(neu.montageTermin)}` });
  const am = new Map(alt.positionen.map((x) => [x.id, x])), nm = new Map(neu.positionen.map((x) => [x.id, x]));
  const dazu = neu.positionen.filter((x) => !am.has(x.id)), weg = alt.positionen.filter((x) => !nm.has(x.id));
  const liste = (xs) => xs.slice(0, VIELE).map((x) => x.titel).join(", ") + (xs.length > VIELE ? " …" : "");
  if (dazu.length > VIELE) out.push({ text: `${dazu.length} Positionen hinzugefügt: ${liste(dazu)}` });
  else for (const x of dazu) out.push({ text: `Position hinzugefügt: ${x.stueck > 1 ? x.stueck + " × " : ""}${x.titel}` });
  if (weg.length > VIELE) out.push({ text: `${weg.length} Positionen entfernt: ${liste(weg)}` });
  else for (const x of weg) out.push({ text: `Position entfernt: ${x.titel}` });
  const preise = [];
  for (const x of neu.positionen) {
    const a = am.get(x.id);
    if (!a) continue;
    if (a.stueck !== x.stueck) out.push({ text: `${x.titel}: Stückzahl ${a.stueck} → ${x.stueck}` });
    if (a.preis !== null && x.preis !== null && Math.abs(a.preis - x.preis) >= 0.005) preise.push({ text: `${x.titel}: Preis je Stück ${euro(a.preis)} → ${euro(x.preis)}`, nurBuero: true });
  }
  if (preise.length > VIELE) out.push({ text: `Preise von ${preise.length} Positionen geändert`, nurBuero: true });
  else out.push(...preise);
  if (alt.notizen !== neu.notizen) out.push({ text: "Notizen geändert" });
  return out;
}
