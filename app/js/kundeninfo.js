// Kunden über den Baufortschritt informieren: reine Funktionen (ohne Oberfläche, ohne Browser).
// Die Werkstatt macht ein Foto zu einer Etappe (Zuschnitt, Verleimen, Oberfläche …), das Büro sieht es auf „Heute“
// und schickt es mit einem Tipp als Mail an den Kunden. Ohne Freigabe im Büro geht nichts raus.
// Daten: db.kundenupdates (je Meldung ein Datensatz), Etappen und Regeln in db.regeln.kundenUpdates,
// am Projekt nur der Schalter p.kundenInfo = { an, token }.
import { feiertage } from "./stunden.js";
import * as AR from "./arten.js";

/** Startwerte (in Einstellungen › Kunden-Updates änderbar). `bei` = Phase (Schlüssel aus arten.js; ältere Daten: Stelle 0 … 5), ab der die Etappe von selbst vorgeschlagen wird. */
export function kundenUpdatesStandard() {
  return {
    aktiv: true,
    standardAn: true, // neue und bestehende Projekte bekommen Updates, solange am Projekt nicht abgeschaltet
    vorschlagTage: 14, // Statuswechsel, die länger her sind, lösen keinen Vorschlag mehr aus (kein Schwall nach dem Update)
    terminVorlaufTage: 5, // frühester Montagetermin, den die Fertig-Meldung vorschlägt (Werktage ab heute)
    terminAnzahl: 3,
    etappen: [
      { id: "start", name: "Fertigung beginnt", foto: false, bei: "fertigung", text: "gute Nachrichten: Die Fertigung für „{betreff}“ hat begonnen. Das Material ist da, und wir legen in unserer Werkstatt los." },
      { id: "zuschnitt", name: "Zuschnitt", foto: true, text: "ein kurzer Blick in unsere Werkstatt: Die Teile für „{betreff}“ werden gerade zugeschnitten." },
      { id: "zusammenbau", name: "Verleimen und Zusammenbau", foto: true, text: "Ihr Auftrag „{betreff}“ nimmt Form an: Gerade wird verleimt und zusammengebaut." },
      { id: "oberflaeche", name: "Oberfläche", foto: true, text: "fast geschafft: Bei „{betreff}“ ist jetzt die Oberfläche dran." },
      { id: "fertig", name: "Fertig", foto: true, bei: "montage", fertig: true, text: "Ihr Auftrag „{betreff}“ ist in unserer Werkstatt fertig geworden." },
    ],
  };
}

/** Tipps für die Werkstatt, damit das Foto beim Kunden gut ankommt. */
export const FOTO_TIPPS = [
  "Helle Stelle, Teil im Mittelpunkt",
  "Hintergrund kurz aufräumen",
  "Keine Kollegen von vorne ohne deren Okay",
];

/** Einstellungen mit Startwerten aufgefüllt (Etappen gelten als ein Wert: eigene Liste ersetzt die Startliste). */
export function einstellung(db) {
  const s = kundenUpdatesStandard(), e = db?.regeln?.kundenUpdates || {};
  return { ...s, ...e, etappen: Array.isArray(e.etappen) && e.etappen.length ? e.etappen : s.etappen };
}

export const etappe = (db, id) => einstellung(db).etappen.find((e) => e.id === id) || null;

/** Bekommt der Kunde dieses Projekts Updates? Schalter am Projekt hat Vorrang, sonst die Betriebsregel. */
export function projektAn(db, p) {
  const e = einstellung(db);
  if (!e.aktiv || !p) return false;
  if (typeof p.kundenInfo?.an === "boolean") return p.kundenInfo.an;
  return !!e.standardAn;
}

/** Meldungen eines Projekts, neueste zuerst. */
export function updatesVon(db, projektId) {
  return (db?.kundenupdates || []).filter((u) => u && u.projektId === projektId).sort((a, b) => String(b.am || "").localeCompare(String(a.am || "")));
}

/** Etappen, die beim Projekt schon erledigt sind (gesendet, im Büro wartend oder bewusst übersprungen). */
function erledigt(db, projektId) {
  return new Set(updatesVon(db, projektId).map((u) => u.etappe));
}

/**
 * Vorschlag für die nächste Etappe (für den Foto-Knopf in der Werkstatt): die erste Etappe hinter der zuletzt
 * gemeldeten. „Fertigung beginnt“ ohne Foto wird übersprungen, weil die Werkstatt dafür kein Foto braucht.
 */
export function naechsteEtappe(db, p) {
  const et = einstellung(db).etappen, fertig = erledigt(db, p?.id);
  let letzte = -1;
  et.forEach((e, i) => { if (fertig.has(e.id)) letzte = i; });
  return et.slice(letzte + 1).find((e) => e.foto !== false) || et.filter((e) => e.foto !== false).at(-1) || et[0] || null;
}

/** Zeitpunkt, an dem ein Projekt den Status `name` bekommen hat (aus dem Verlauf), sonst "". */
function statusSeit(p, name) {
  const v = (p.verlauf || []).find((x) => x && x.text === `Status: ${name}`);
  return v?.zeit || "";
}

/**
 * Was das Büro heute zu Kunden-Updates tun sollte:
 *  - { art: "vorschlag", u, p }: Foto aus der Werkstatt wartet auf Freigabe
 *  - { art: "etappe", p, etappe }: Projekt hat eine Etappe mit `bei` erreicht (z. B. Status „Fertigung“), noch nicht gemeldet
 * jetzt = ISO-Zeit. Nur Projekte mit Updates; abgeschlossene Projekte schlagen nichts mehr vor.
 */
export function faellig(db, jetzt) {
  const e = einstellung(db);
  if (!e.aktiv) return [];
  const aus = [];
  const projekte = new Map((db.projekte || []).map((p) => [p.id, p]));
  for (const u of db.kundenupdates || []) {
    const p = projekte.get(u?.projektId);
    // Kunde will keine Updates (mehr) oder Projekt ohne Kunde: wartende Fotos nicht anbieten
    if (u?.status === "vorschlag" && p && p.kundeId && projektAn(db, p)) aus.push({ art: "vorschlag", u, p, am: u.am || "" });
  }
  const grenze = new Date(new Date(jetzt).getTime() - (Number(e.vorschlagTage) || 14) * 864e5).toISOString();
  for (const p of db.projekte || []) {
    if (!projektAn(db, p) || !p.kundeId) continue;
    if (AR.istAbgeschlossen(db, p)) continue;
    const fertig = erledigt(db, p.id);
    const idx = e.etappen.map((x) => x.id);
    const spaeteste = Math.max(-1, ...[...fertig].map((id) => idx.indexOf(id)));
    // die höchste erreichte Etappe zählt (Fertigung und Montage am selben Tag: nur „fertig“ vorschlagen)
    const kandidaten = e.etappen.filter((x, i) => AR.phaseAusAlt(x.bei) && AR.abPhase(db, p, AR.phaseAusAlt(x.bei)) && i > spaeteste && !fertig.has(x.id));
    const x = kandidaten.at(-1);
    if (!x) continue;
    const seit = statusSeit(p, AR.statusName(db, AR.phaseAusAlt(x.bei)));
    if (!seit || seit < grenze) continue; // Status nicht (mehr) frisch: kein nachträglicher Schwall
    aus.push({ art: "etappe", p, etappe: x, am: seit });
  }
  return aus.sort((a, b) => String(a.am).localeCompare(String(b.am)));
}

const isoTag = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plus = (tag, n) => { const d = new Date(tag + "T12:00:00"); d.setDate(d.getDate() + n); return isoTag(d); };

/**
 * Freie Werktage für einen Montagetermin: Montag bis Freitag ab `vorlauf` Werktagen, ohne Feiertage (Bayern)
 * und ohne Tage, an denen schon eine Montage im Kalender steht. Liefert JJJJ-MM-TT.
 */
export function terminVorschlaege(db, heute, { vorlauf, anzahl } = {}) {
  const e = einstellung(db);
  const zahl = (x, std) => (x !== undefined && x !== null && x !== "" && Number.isFinite(+x) ? Math.max(0, +x) : std);
  vorlauf = zahl(vorlauf, zahl(e.terminVorlaufTage, 5));
  anzahl = zahl(anzahl, zahl(e.terminAnzahl, 3));
  const belegt = new Set();
  for (const t of db.termine || []) {
    if (!t?.datum || !/montage/i.test(t.art || "")) continue;
    for (let d = t.datum, i = 0; d <= (t.bis || t.datum) && i < 60; d = plus(d, 1), i++) belegt.add(d);
  }
  for (const p of db.projekte || []) if (p.montageTermin) belegt.add(p.montageTermin);
  const ft = new Map();
  const werktag = (d) => {
    const j = +d.slice(0, 4);
    if (!ft.has(j)) ft.set(j, feiertage(j, "BY"));
    const w = new Date(d + "T12:00:00").getDay();
    return w >= 1 && w <= 5 && !ft.get(j).has(d);
  };
  let tag = heute, n = 0;
  while (n < vorlauf) { tag = plus(tag, 1); if (werktag(tag)) n++; }
  const aus = [];
  for (let i = 0; aus.length < anzahl && i < 120; i++) {
    tag = plus(tag, 1);
    if (werktag(tag) && !belegt.has(tag)) aus.push(tag);
  }
  return aus;
}

const TAGE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
/** „Dienstag, 12. Januar“ */
export function datumLang(iso) {
  if (!iso) return "";
  const d = new Date(iso.slice(0, 10) + "T12:00:00");
  return `${TAGE[d.getDay()]}, ${d.getDate()}. ${MONATE[d.getMonth()]}`;
}

/** Nächster vereinbarter Montagetermin des Projekts ab heute (Kalender oder Feld am Projekt) oder null. */
export function montageTermin(db, p, heute) {
  const t = (db.termine || []).filter((x) => x?.projektId === p.id && x.datum >= heute && /montage/i.test(x.art || "")).sort((a, b) => (a.datum + (a.zeit || "")).localeCompare(b.datum + (b.zeit || "")))[0];
  if (t) return { datum: t.datum, zeit: t.zeit || "" };
  if (p.montageTermin && p.montageTermin >= heute) return { datum: p.montageTermin, zeit: "" };
  return null;
}

/** Absatz zum Montagetermin für die Fertig-Meldung: vereinbarten Termin nennen oder freie Tage vorschlagen. */
export function terminText(db, p, heute, vorschlaege) {
  const t = montageTermin(db, p, heute);
  if (t) return `Wie vereinbart kommen wir am ${datumLang(t.datum)}${t.zeit ? " um " + t.zeit + " Uhr" : ""} zur Montage zu Ihnen.`;
  const v = vorschlaege ?? terminVorschlaege(db, heute);
  if (!v.length) return "Jetzt fehlt nur noch der Montagetermin. Wann passt es Ihnen? Antworten Sie einfach auf diese Mail oder rufen Sie uns an.";
  return "Jetzt fehlt nur noch der Montagetermin. Passt Ihnen einer dieser Tage?\n" + v.map((d) => "– " + datumLang(d)).join("\n") + "\nAntworten Sie einfach auf diese Mail oder rufen Sie uns an.";
}

/** Text der Meldung: Etappen-Text, darunter die Notiz der Werkstatt bzw. des Büros. */
export function meldungText(db, etappeId, notiz = "") {
  const e = etappe(db, etappeId);
  return [e?.text || "", String(notiz || "").trim()].filter(Boolean).join("\n\n");
}

/** Link zur Projektseite für den Kunden (nur im Server-Betrieb mit Adresse). */
export function kundenseiteLink(basis, token) {
  if (!basis || !token) return "";
  return String(basis).replace(/\/+$/, "") + "/fortschritt/" + encodeURIComponent(token);
}

/**
 * Zusätzliche Platzhalter für die Mail: {fortschritt}, {etappe}, {terminvorschlaege}, {kundenseite}.
 * u = Meldung (oder { etappe, text }), link = Projektseite oder "".
 */
export function mailWerte(db, p, u, heute, { link = "", vorschlaege } = {}) {
  const e = etappe(db, u?.etappe);
  return {
    fortschritt: u?.text || meldungText(db, u?.etappe),
    etappe: e?.name || "",
    terminvorschlaege: e?.fertig ? terminText(db, p, heute, vorschlaege) : "",
    kundenseite: link ? "Alle Bilder zu Ihrem Auftrag finden Sie jederzeit hier:\n" + link : "",
  };
}

/** Dateiname für ein Foto im Anhang, z. B. „Zuschnitt-1.jpg“. */
export function fotoName(db, etappeId, i) {
  const n = (etappe(db, etappeId)?.name || "Foto").replace(/[^A-Za-z0-9ÄÖÜäöüß]+/g, "-").replace(/^-+|-+$/g, "");
  return `${n || "Foto"}-${i + 1}.jpg`;
}

/** Zufällige, nicht erratbare Kennung für die Kundenseite (128 Bit, URL-tauglich). */
export function neuesToken(zufall = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  return [...zufall(16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Neue Meldung (Datensatz für db.kundenupdates). */
export function meldungNeu({ id, projektId, etappeId, etappeName = "", text, notiz = "", fotos = [], von = "", benutzerId = "", jetzt, status = "vorschlag" }) {
  // etappeName bleibt am Datensatz, damit Akte und Kundenseite ihn auch nach dem Umbenennen/Löschen der Etappe zeigen
  return { id, projektId, etappe: etappeId, etappeName, text: text || "", notiz: String(notiz || "").trim(), fotos: [...fotos], von, benutzerId, am: jetzt, status };
}
