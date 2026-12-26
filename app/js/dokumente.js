// Digitale Projektmappe: Dokumente, Pläne und Fotos am Projekt, Mails in der Akte.
// Reine Funktionen, ohne Oberfläche (die liegt in mappe.js). Die Dateien selbst liegen nicht im Datenstand,
// sondern im Gerätespeicher bzw. im Team (fotos.js, Verweis „pdok:<id>“); in `projekt.dokumente[]` steht nur
// der Eintrag: { id, name, art, typ, groesse, wer, benutzerId, zeit, datei, nurBuero, quelle, bezug }.
// Gelöscht wird mit Vermerk am Eintrag (`geloescht`), nie durch Entfernen: So schließt der Abgleich nie aus
// bloßem Fehlen auf Löschen (ein Gerät ohne Preisrecht bekommt „nur Büro“-Einträge gar nicht erst).

import * as AR from "./arten.js";
export const PDOK = "pdok:";
const MB = 1024 * 1024;
const BILD = /^image\/(jpeg|png|webp|gif)$/;
const ENDUNG_TYP = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif" };

/** Startwerte für `db.regeln.dokumente` (in der App unter Einstellungen pflegbar). */
export function dokumenteStandard() {
  return {
    maxMb: 20, // größte Datei, die angenommen wird
    geraetMb: 2, // größere Dateien bleiben nicht auf dem Gerät, sobald sie im Team bzw. am Server liegen
    arten: [
      { id: "plan", name: "Plan/Zeichnung", nurBuero: false },
      { id: "foto-baustelle", name: "Foto Baustelle", nurBuero: false },
      { id: "foto-fertig", name: "Foto fertig", nurBuero: false },
      { id: "angebot", name: "Angebot", nurBuero: true },
      { id: "rechnung", name: "Rechnung", nurBuero: true },
      { id: "lieferschein", name: "Lieferschein", nurBuero: false },
      { id: "vertrag", name: "Vertrag/Auftrag", nurBuero: true },
      { id: "abnahme", name: "Abnahmeprotokoll", nurBuero: false },
      { id: "sonstiges", name: "Sonstiges", nurBuero: false },
    ],
  };
}

const regelnVon = (regeln) => ({ ...dokumenteStandard(), ...(regeln?.dokumente || regeln || {}) });
export const arten = (regeln) => { const a = regelnVon(regeln).arten; return Array.isArray(a) ? a.filter((x) => x && x.id) : []; };
export const artVon = (regeln, id) => arten(regeln).find((a) => a.id === id) || null;
export const artName = (regeln, id) => artVon(regeln, id)?.name || "Sonstiges";
/** Arten zur Auswahl: Ohne Preisrecht gibt es die „nur Büro“-Arten nicht (die Werkstatt legt nichts Verborgenes an). */
export const artenWahl = (regeln, buero) => arten(regeln).filter((a) => buero || !a.nurBuero);
/** Ob eine Art von Haus aus nur das Büro sieht (Angebot, Rechnung, Vertrag …). */
export const nurBueroFuer = (regeln, id) => artVon(regeln, id)?.nurBuero === true;

/** MIME-Typ einer Datei; Handys liefern ihn bei manchen Dateien nicht, dann zählt die Endung. */
export function typVon(name, typ) {
  const t = String(typ || "").split(";")[0].trim().toLowerCase();
  if (t && t !== "application/octet-stream") return t;
  return ENDUNG_TYP[String(name || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1]] || t || "";
}
export const istBild = (d) => BILD.test(typVon(d?.name, d?.typ));
export const istPdf = (d) => typVon(d?.name, d?.typ) === "application/pdf";

/** „1,4 MB“, „310 KB“. */
export function groesseText(bytes) {
  const n = Number(bytes) || 0;
  if (n >= MB) return (n / MB).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " MB";
  return n ? Math.max(1, Math.round(n / 1024)) + " KB" : "";
}

/**
 * Darf diese Datei hochgeladen werden? Angenommen werden PDF und Bilder bis zur Größe aus den Regeln.
 * Bilder werden vor dem Ablegen verkleinert, bei ihnen zählt die Größe darum nicht.
 */
export function dateiPruefen(datei, regeln) {
  const typ = typVon(datei?.name, datei?.type ?? datei?.typ), name = String(datei?.name || "Datei");
  const bild = /^image\//.test(typ);
  if (!bild && typ !== "application/pdf") return { ok: false, grund: `„${name}“ ist weder PDF noch Bild und wird nicht angenommen.` };
  if (!(Number(datei?.size ?? datei?.groesse) > 0)) return { ok: false, grund: `„${name}“ ist leer.` };
  const max = Number(regelnVon(regeln).maxMb) || 0;
  if (!bild && max > 0 && Number(datei.size ?? datei.groesse) > max * MB) return { ok: false, grund: `„${name}“ ist zu groß (${groesseText(datei.size ?? datei.groesse)}, höchstens ${max} MB).` };
  return { ok: true, grund: "", typ, bild };
}

/** Vorschlag für die Art einer neuen Datei: PDF → Plan, Bild → Foto Baustelle (nur Arten, die es gibt). */
export function artVorschlag(regeln, datei, wunsch = "") {
  const da = (id) => !!artVon(regeln, id);
  if (wunsch && da(wunsch)) return wunsch;
  const typ = typVon(datei?.name, datei?.type ?? datei?.typ);
  // Am Namen erkennbare Belege nie als „Plan“ (frei für die Werkstatt) ablegen: Angebote, Rechnungen, Aufträge mit Preisen
  const name = String(datei?.name || "").toLowerCase().replace(/[_.-]+/g, " ");
  const ausName = /angebot|kostenvoranschlag|quotation/.test(name) ? "angebot"
    : /rechnung|invoice|gutschrift|mahnung|zahlungserinnerung/.test(name) ? "rechnung"
    : /auftragsbest|bestellbest|vertrag|(^|\s)ab\s?(nr\s?)?\d/.test(name) ? "vertrag"
    : /lieferschein/.test(name) ? "lieferschein"
    : /abnahme/.test(name) ? "abnahme" : "";
  if (ausName && da(ausName)) return ausName;
  const erste = /^image\//.test(typ) ? ["foto-baustelle", "foto-fertig"] : ["plan"];
  return [...erste, "sonstiges"].find(da) || arten(regeln)[0]?.id || "";
}

/** Dateiname mit passender Endung (Fotos vom Handy heißen oft nur „image“). */
export function dateiName(name, typ) {
  const n = String(name || "").trim().replace(/[\\/]+/g, "-").slice(0, 120);
  const e = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" }[typ] || "";
  if (!n) return "Dokument" + (e ? "." + e : "");
  return /\.[a-z0-9]{2,5}$/i.test(n) || !e ? n : n + "." + e;
}

/** Neuer Eintrag für `projekt.dokumente`. */
export function dokumentNeu(regeln, { id, name, typ, groesse, art, datei, wer = "", benutzerId = "", zeit, quelle = "upload", bezug = "", nurBuero }) {
  const a = art && artVon(regeln, art) ? art : artVorschlag(regeln, { name, typ });
  const d = { id, name: dateiName(name, typ), art: a, typ: typ || "", groesse: Number(groesse) || 0, wer, benutzerId, zeit, datei, nurBuero: nurBuero === undefined ? nurBueroFuer(regeln, a) : !!nurBuero, quelle };
  if (bezug) d.bezug = bezug;
  return d;
}

/** Dokumente, die diese Ansicht zeigt: ohne gelöschte, ohne Preisrecht auch ohne „nur Büro“. Neueste zuerst. */
export function sichtbareDokumente(p, { buero = true, art = "" } = {}) {
  return (Array.isArray(p?.dokumente) ? p.dokumente : [])
    .filter((d) => d && d.id != null && !d.geloescht && (buero || !d.nurBuero) && (!art || d.art === art))
    .sort((a, b) => String(b.zeit || "").localeCompare(String(a.zeit || "")));
}
/** Löschen und ändern: das Büro, sonst nur, wer das Dokument hochgeladen hat (wie der Server). */
export const darfAendern = (d, { buero = false, benutzerId = "" } = {}) => !!d && (buero || (!!benutzerId && d.benutzerId === benutzerId && !d.nurBuero));
/** Löschvermerk: Der Eintrag bleibt (ohne Dateiverweis), damit das Löschen auf jedem Gerät ankommt. */
export function loeschvermerk(d, { wer = "", zeit }) {
  return { id: d.id, name: d.name || "", art: d.art || "", nurBuero: !!d.nurBuero, benutzerId: d.benutzerId || "", zeit: d.zeit || "", geloescht: zeit, geloeschtVon: wer };
}
/** Art ändern: Arten mit Preisen ziehen „nur Büro“ nach (zurücknehmen kann es das Büro am Schalter). */
export function artSetzen(regeln, d, art) {
  d.art = art;
  if (nurBueroFuer(regeln, art)) d.nurBuero = true;
  return d;
}
/** Unterzeile in der Liste: Art · wer · wann · Größe. */
export function dokumentUnter(regeln, d, datum = (x) => x) {
  return [artName(regeln, d.art), d.wer, d.zeit ? datum(d.zeit) : "", groesseText(d.groesse)].filter(Boolean).join(" · ");
}

// ---------- Gesendete Belege ----------
const kurz = (x) => String(x || "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
/**
 * Ablage für einen gesendeten oder heruntergeladenen Beleg: { id, art, bezug, nurBuero, name } oder null, wenn der
 * Beleg (noch) nicht festgeschrieben ist. Die Kennung folgt aus dem Bezug: dieselbe Rechnung bzw. Angebotsfassung
 * ergibt auf jedem Gerät denselben Eintrag, erneutes Senden legt nichts doppelt ab.
 * info wie `belegInfo()` in versand.js; `fassungId` = festgehaltene Fassung des Angebots.
 */
export function belegAblage(info, { fassungId = "" } = {}) {
  if (!info?.projekt?.id) return null;
  let art = "", bezug = "", nurBuero = true;
  if (info.art === "rechnung" && info.rechnung?.nr) { art = "rechnung"; bezug = "rechnung:" + info.rechnung.nr; }
  // Mahnschreiben: je Rechnung und Stufe einmal, erst wenn die Mahnung vermerkt ist (nicht der Entwurf)
  else if (info.art === "mahnung" && info.rechnung?.nr && info.mahnung?.stufe && info.mahnung.id !== "entwurf") { art = "rechnung"; bezug = `mahnung:${info.rechnung.nr}:${info.mahnung.stufe}`; }
  else if (info.art === "angebot" && info.stand?.art === "Nachtragsangebot") { art = "angebot"; bezug = `nachtrag:${info.stand.nr}:${info.stand.datum || ""}:${Math.round((Number(info.stand.brutto) || 0) * 100)}`; }
  else if (info.art === "angebot" && (fassungId || info.fassungId)) { art = "angebot"; bezug = "angebot:" + (fassungId || info.fassungId); }
  else if (info.art === "abnahme" && info.projekt.abnahme?.unterschrieben) { art = "abnahme"; nurBuero = false; bezug = `abnahme:${info.projekt.id}:${info.projekt.abnahme.datum || ""}`; }
  else if (info.art === "auftrag") { art = "vertrag"; bezug = `auftrag:${info.projekt.id}:${info.projekt.auftragStand?.datum || ""}`; }
  if (!bezug) return null;
  return { id: "v-" + kurz(bezug), art, bezug, nurBuero, name: String(info.titel || "Beleg").trim() + ".pdf" };
}
/** Liegt dieser Beleg schon in der Mappe? (auch ein gelöschter zählt: Er wird nicht von selbst wieder angelegt) */
export const belegLiegtAb = (p, ablage) => (p?.dokumente || []).some((d) => d.id === ablage.id || (d.bezug && d.bezug === ablage.bezug));

// ---------- Fotos aus Aufmaß, Hinweisen, Aufgaben, Abnahme und Kunden-Updates (nur Verweise) ----------
/** Sammelansicht „Fotos“: [{ ref, woher, zeit }], jedes Foto einmal, neueste zuerst. */
export function fotoSammlung(db, p) {
  if (!p) return [];
  const aus = [], da = new Set();
  const add = (ref, woher, zeit = "") => { if (typeof ref !== "string" || !ref || da.has(ref)) return; da.add(ref); aus.push({ ref, woher, zeit: String(zeit || "") }); };
  for (const a of p.aufmass || []) for (const f of a.fotos || []) add(f, "Aufmaß" + (a.raum ? " " + a.raum : ""), a.datum);
  for (const h of p.hinweise || []) add(h.foto, "Hinweis" + (h.wer ? " von " + h.wer : ""), h.zeit);
  for (const f of p.abnahme?.fotos || []) add(f, "Abnahme", p.abnahme.datum);
  for (const f of p.fotos || []) add(f, "Projekt", "");
  for (const a of db?.aufgaben || []) if (a.projektId === p.id) add(a.foto, String(a.art || "mangel") === "aufgabe" ? "Aufgabe" : "Mangel", a.erstellt);
  for (const u of db?.kundenupdates || []) if (u.projektId === p.id && u.status !== "verworfen") for (const f of u.fotos || []) add(f, "Kunden-Update" + (u.von ? " von " + u.von : ""), u.zeit || u.erstellt || u.gesendet);
  return aus.sort((a, b) => b.zeit.slice(0, 10).localeCompare(a.zeit.slice(0, 10)));
}

// ---------- Mails in der Akte ----------
const OHNE = new Set(["spam", "werbung"]);
/** Mails zum Projekt: dem Projekt zugeordnet oder, ohne Projekt, dem Kunden des Projekts. Neueste zuerst. */
export function mailsFuer(db, p) {
  if (!p) return [];
  return (db?.post || [])
    .filter((m) => m && !OHNE.has(m.klasse) && (m.projektId === p.id || (!m.projektId && !!p.kundeId && m.kundeId === p.kundeId)))
    .map((m) => ({ id: m.id, datum: m.datum || "", von: m.vonName || m.von || "", betreff: m.betreff || "(ohne Betreff)", anhaenge: (m.anhaenge || []).filter((a) => !a.inline).length || (m.anhangZahl > 0 ? Number(m.anhangZahl) : 0), nurKunde: m.projektId !== p.id }))
    .sort((a, b) => String(b.datum).localeCompare(String(a.datum)));
}
/** Projekte zur Auswahl beim Zuordnen: Suche in Nummer, Titel und Kunde; Projekte des Kunden der Mail zuerst. */
export function projektWahl(db, text = "", kundeId = "") {
  const w = String(text || "").toLowerCase().split(/\s+/).filter(Boolean);
  const kunde = (id) => (db.kunden || []).find((k) => k.id === id);
  const fertig = (p) => AR.istAbgeschlossen(db, p);
  return (db.projekte || [])
    .map((p) => { const k = kunde(p.kundeId); return { p, kunde: k ? k.name || k.firma || "" : "", text: `${p.nr} ${p.titel} ${k ? `${k.name || ""} ${k.firma || ""} ${k.ort || ""}` : ""}`.toLowerCase() }; })
    .filter((x) => w.every((t) => x.text.includes(t)))
    .sort((a, b) => Number(b.p.kundeId === kundeId && !!kundeId) - Number(a.p.kundeId === kundeId && !!kundeId) || Number(fertig(a.p)) - Number(fertig(b.p)))
    .map((x) => ({ id: x.p.id, nr: x.p.nr, titel: x.p.titel || "Ohne Titel", kunde: x.kunde, kundeId: x.p.kundeId || "", status: x.p.status }));
}
/**
 * Mail von Hand einem Projekt zuordnen (projekt = null: Zuordnung aufheben). `zuordnungHand` hält fest, dass ein
 * erneutes Einlesen die Zuordnung nicht wieder überschreibt. Verändert die Mail.
 */
export function mailZuordnen(m, projekt, { wer = "", zeit } = {}) {
  if (projekt) {
    m.projektId = projekt.id;
    if (projekt.kundeId) m.kundeId = projekt.kundeId;
  } else m.projektId = "";
  m.zuordnungHand = true;
  (m.nachweis ||= []).push({ zeit, wer, was: projekt ? `Projekt ${projekt.nr || ""} von Hand zugeordnet`.replace(/\s+/g, " ") : "Zuordnung zum Projekt aufgehoben" });
  return m;
}
/** Art für einen Mail-Anhang, der zum Projekt abgelegt wird (aus der Klasse der Mail, sonst nach Dateityp). */
export function anhangArt(regeln, mail, anhang) {
  const k = { eingangsrechnung: "rechnung", lieferschein: "lieferschein", auftragsbestaetigung: "vertrag", lieferantenangebot: "angebot" }[mail?.klasse] || "";
  return artVorschlag(regeln, { name: anhang?.name, typ: anhang?.typ }, k);
}
