// Anhänge und Mails lesen: je Anhang nach INHALT (Signatur), nicht nach Dateiendung. PDF → Text (+ eingebettete
// ZUGFeRD-XML), XML → E-Rechnung, ZIP → rekursiv, EML → rekursiv, Bild/Scan → KI (falls vorhanden), sonst Lesestand mit
// Grund. Werkzeuge mit Netz oder Bibliothek (PDF-Leser, KI) werden hereingereicht; dieses Modul selbst ist rein.
import { mimeLesen, dekodieren } from "./mime.js";
import { zipLesen, istZip } from "./zip.js";
import { erechnungLesen, istErechnung } from "./erechnung.js";

const MAX_TIEFE = 3; // ZIP/EML ineinander
const SCAN_ZEICHEN = 40; // weniger Text als das: Scan

/** SHA-256 als Hex über crypto.subtle (Browser und Node). */
export async function sha256(bytes) {
  const h = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha1(text) {
  const h = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Zeilen aus pdf.js-Textstücken wieder zusammensetzen (Stücke mit fast gleicher Höhe = eine Zeile, links nach rechts,
 * Stücke mit zwei Leerzeichen getrennt). `items` = getTextContent().items einer Seite oder Array von Seiten (Seiten durch „\f“ getrennt).
 */
export function zeilenAusTextstuecken(items) {
  // Seiten mit Seitenvorschub trennen (eingang.js teilt daran Sammel-PDFs mit mehreren Rechnungen)
  if (Array.isArray(items) && Array.isArray(items[0])) return items.map((s) => zeilenAusTextstuecken(s)).join("\n\f\n");
  const zeilen = [];
  for (const t of items || []) {
    if (!t || !t.str || !t.str.trim()) continue;
    const y = t.transform[5], x = t.transform[4];
    let z = zeilen.find((q) => Math.abs(q.y - y) < 3);
    if (!z) zeilen.push((z = { y, teile: [] }));
    z.teile.push({ x, s: t.str });
  }
  zeilen.sort((a, b) => b.y - a.y);
  return zeilen.map((z) => z.teile.sort((a, b) => a.x - b.x).map((t) => t.s).join("  ")).join("\n");
}

const kopfBytes = (b, n = 1024) => String.fromCharCode(...b.subarray(0, Math.min(n, b.length)));
/** Inhaltsart aus den ersten Bytes (Signatur): pdf, zip, office, ole, xml, html, eml, bild, programm, text, sonst. */
export function inhaltsart(bytes, typ = "", name = "") {
  const b = bytes || new Uint8Array(0);
  if (!b.length) return "leer";
  const k = kopfBytes(b);
  if (k.includes("%PDF-")) return "pdf";
  if (istZip(b)) return "zip";
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return "ole"; // .doc/.xls/.msg
  if (b[0] === 0x4d && b[1] === 0x5a) return "programm"; // MZ = Windows-Programm
  if (b[0] === 0x7f && k.startsWith("\x7fELF")) return "programm";
  if (b[0] === 0x89 && k.startsWith("\x89PNG")) return "bild";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "bild";
  if (k.startsWith("GIF8") || k.startsWith("II*\x00") || k.startsWith("MM\x00*") || (k.startsWith("RIFF") && k.slice(8, 12) === "WEBP") || /^....ftyp(heic|heix|mif1|avif)/.test(k)) return "bild";
  if (k.startsWith("BM") && b.length > 26) return /\.bmp$/i.test(name) ? "bild" : "sonst";
  if (k.startsWith("\x78\x9f\x3e\x22")) return "tnef"; // winmail.dat
  const t = k.replace(/^﻿|^\xEF\xBB\xBF/, "").trimStart().toLowerCase();
  if (/^<!doctype html|^<html|^<head|^<body|<script\b/.test(t.slice(0, 600))) return "html";
  if (t.startsWith("<?xml") || /^<[a-z][\w:-]*[\s>]/.test(t)) return /<svg[\s>]/.test(t) ? "html" : "xml";
  if (/^(received|return-path|from|message-id|mime-version|date|subject|to|delivered-to|x-[\w-]+|dkim-signature|arc-[\w-]+|authentication-results):/im.test(k.split(/\r?\n/)[0]) || /^message\/rfc822/.test(typ)) return "eml";
  if (k.startsWith("BEGIN:VCALENDAR") || k.startsWith("BEGIN:VCARD")) return "text";
  // Text: nur druckbare Zeichen
  const probe = b.subarray(0, Math.min(2048, b.length));
  let binaer = 0;
  for (const x of probe) if (x < 9 || (x > 13 && x < 32)) binaer++;
  return binaer === 0 ? "text" : "sonst";
}
const BILD_TYP = (b) => (b[0] === 0x89 ? "image/png" : b[0] === 0xff ? "image/jpeg" : kopfBytes(b, 4) === "GIF8" ? "image/gif" : kopfBytes(b, 12).slice(8, 12) === "WEBP" ? "image/webp" : "image/tiff");

/**
 * Einen Anhang lesen. anhang: { name, typ, groesse, inline, bytes, mail? }. werkzeuge: { pdf(bytes) → { text, anlagen },
 * ki?(bytes, typ) → text, maxBytes?, zip?: { maxEintraege, maxGesamt } }.
 * Ergebnis: { name, typ, groesse, inline, sha, stand, grund, art, text, erechnung, kinder[], mail?, verschluesselt? }.
 */
export async function anhangLesen(anhang, werkzeuge = {}, tiefe = 0) {
  const bytes = anhang.bytes instanceof Uint8Array ? anhang.bytes : anhang.bytes ? new Uint8Array(anhang.bytes) : null;
  const r = { name: anhang.name || "", typ: anhang.typ || "", groesse: anhang.groesse ?? bytes?.length ?? 0, inline: !!anhang.inline, sha: "", stand: "offen", grund: "", art: "", text: "", erechnung: null, kinder: [] };
  if (anhang.id) r.id = anhang.id;
  if (!bytes || !bytes.length) { r.stand = "ohne-inhalt"; r.grund = "Anhang ohne Inhalt geliefert"; return r; }
  r.sha = await sha256(bytes);
  r.groesse = bytes.length;
  const art = anhang.mail ? "eml" : inhaltsart(bytes, r.typ, r.name);
  r.art = art;
  if (r.inline && (art === "bild" || /^image\//.test(r.typ))) { r.stand = "ignoriert"; r.grund = "eingebettetes Bild (Logo/Signatur)"; return r; }
  if (werkzeuge.maxBytes && bytes.length > werkzeuge.maxBytes) { r.stand = "zu-gross"; r.grund = `größer als ${Math.round(werkzeuge.maxBytes / 1048576)} MB`; return r; }
  const fertig = (stand, grund = "") => { r.stand = stand; r.grund = grund; return r; };
  try {
    switch (art) {
      case "pdf": {
        if (!werkzeuge.pdf) return fertig("nicht-lesbar", "PDF-Leser nicht verfügbar");
        let p;
        try { p = await werkzeuge.pdf(bytes.slice()); } catch (e) { return fertig("nicht-lesbar", /password|passwort|encrypt/i.test(String(e?.message || e)) ? "PDF mit Passwort geschützt" : "PDF beschädigt oder nicht lesbar"); }
        r.text = String(p?.text || "");
        for (const a of p?.anlagen || []) {
          const k = await anhangLesen({ name: a.name, typ: a.typ || "", bytes: a.bytes }, werkzeuge, tiefe + 1);
          if (k.erechnung && !r.erechnung) { r.erechnung = { ...k.erechnung, format: k.erechnung.format === "xrechnung-ubl" ? "xrechnung-ubl" : "zugferd" }; k.stand = "gelesen"; }
          r.kinder.push(k);
        }
        if (r.erechnung) return fertig("gelesen");
        if (r.text.replace(/\s/g, "").length < SCAN_ZEICHEN) {
          if (werkzeuge.ki) { r.text = String((await werkzeuge.ki(bytes, "application/pdf")) || ""); return r.text.trim() ? fertig("ki", "Scan, von der KI gelesen") : fertig("nicht-lesbar", "Scan ohne Text, KI lieferte nichts"); }
          return fertig("nicht-lesbar", "Scan ohne Text – KI nicht verfügbar");
        }
        return fertig("gelesen");
      }
      case "xml": {
        const text = dekodieren(bytes, (kopfBytes(bytes, 200).match(/encoding=["']([\w-]+)/i) || [])[1] || "utf-8");
        if (istErechnung(text)) {
          const e = erechnungLesen(text);
          if (e) { r.erechnung = e; r.text = ""; return fertig("gelesen"); }
          return fertig("nicht-lesbar", "E-Rechnung nicht lesbar");
        }
        r.text = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 20000);
        return fertig("gelesen");
      }
      case "zip": {
        if (tiefe >= (werkzeuge.maxTiefe ?? MAX_TIEFE)) return fertig("nicht-lesbar", "Archiv zu tief verschachtelt");
        const z = await zipLesen(bytes, werkzeuge.zip || {});
        if (z.eintraege.some((e) => e.name === "[Content_Types].xml") || z.eintraege.some((e) => /^(word|xl|ppt)\//.test(e.name))) { r.art = "office"; return fertig("nicht-lesbar", "Office-Datei – Inhalt wird nicht gelesen"); }
        if (z.eintraege.some((e) => e.name === "mimetype") && z.eintraege.some((e) => e.name === "content.xml")) { r.art = "office"; return fertig("nicht-lesbar", "OpenDocument-Datei – Inhalt wird nicht gelesen"); }
        for (const e of z.eintraege) {
          if (e.verschluesselt) { r.verschluesselt = true; r.kinder.push({ name: e.name, typ: "", groesse: e.groesse, inline: false, sha: "", stand: "nicht-lesbar", grund: "verschlüsselt (Passwort nötig)", art: "verschluesselt", text: "", erechnung: null, kinder: [], verschluesselt: true }); continue; }
          if (e.fehler) { r.kinder.push({ name: e.name, typ: "", groesse: e.groesse, inline: false, sha: "", stand: e.zuGross ? "zu-gross" : "nicht-lesbar", grund: e.fehler, art: "", text: "", erechnung: null, kinder: [] }); continue; }
          r.kinder.push(await anhangLesen({ name: e.name, typ: "", bytes: e.bytes }, werkzeuge, tiefe + 1));
        }
        const schlecht = r.kinder.filter((k) => !["gelesen", "ki", "ignoriert"].includes(k.stand));
        if (z.fehler.length) return fertig("nicht-lesbar", "ZIP: " + z.fehler.join("; "));
        if (!r.kinder.length) return fertig("ohne-inhalt", "leeres Archiv");
        if (schlecht.length) return fertig("nicht-lesbar", `${schlecht.length} von ${r.kinder.length} Dateien im Archiv nicht lesbar: ${schlecht.map((k) => `${k.name} (${k.grund})`).join(", ")}`);
        return fertig("gelesen");
      }
      case "eml": {
        if (tiefe >= (werkzeuge.maxTiefe ?? MAX_TIEFE) + 1) return fertig("nicht-lesbar", "Mail zu tief verschachtelt");
        const m = anhang.mail || mimeLesen(bytes);
        r.mail = { von: m.von, vonName: m.vonName, betreff: m.betreff, datum: m.datum, mid: m.mid };
        r.text = [`Von: ${m.vonName ? m.vonName + " " : ""}<${m.von}>`, `Betreff: ${m.betreff}`, `Datum: ${m.datum}`, "", m.text].join("\n");
        for (const a of m.anhaenge) r.kinder.push(await anhangLesen(a, werkzeuge, tiefe + 1));
        const schlecht = r.kinder.filter((k) => !["gelesen", "ki", "ignoriert"].includes(k.stand));
        if (schlecht.length) return fertig("nicht-lesbar", `Anhang der weitergeleiteten Mail nicht lesbar: ${schlecht.map((k) => `${k.name} (${k.grund})`).join(", ")}`);
        return fertig("gelesen");
      }
      case "bild": {
        if (!werkzeuge.ki) return fertig("nicht-lesbar", "Bild/Scan – KI nicht verfügbar");
        r.text = String((await werkzeuge.ki(bytes, /^image\//.test(r.typ) ? r.typ : BILD_TYP(bytes))) || "");
        return r.text.trim() ? fertig("ki", "Bild, von der KI gelesen") : fertig("nicht-lesbar", "Bild ohne erkennbaren Text");
      }
      case "text": {
        r.text = dekodieren(bytes, "utf-8").slice(0, 50000);
        return fertig("gelesen");
      }
      case "html": return fertig("nicht-lesbar", "HTML-Datei – wird aus Sicherheitsgründen nicht geöffnet");
      case "programm": return fertig("nicht-lesbar", "Programmdatei – wird nicht geöffnet");
      case "ole": r.art = "office"; return fertig("nicht-lesbar", /\.msg$/i.test(r.name) ? "Outlook-Nachricht (.msg) – im Browser nicht lesbar" : "Office-Datei (altes Format) – Inhalt wird nicht gelesen");
      case "tnef": return fertig("nicht-lesbar", "winmail.dat (Outlook-Format) – nicht lesbar");
      default: return fertig("nicht-lesbar", "Unbekanntes Dateiformat");
    }
  } catch (e) {
    return fertig("nicht-lesbar", "Lesefehler: " + String(e?.message || e).slice(0, 120));
  }
}

/** Lesbare Dokumente flach (für die Erkennung): Anhänge, ZIP-Inhalte, Anhänge angehängter Mails. */
function dokumenteSammeln(anhaenge, wurzelId = "") {
  const out = [];
  const lauf = (liste, pfad) => {
    for (const a of liste) {
      const id = wurzelId || a.id || "";
      if ((a.text && a.art !== "eml") || a.erechnung) out.push({ anhangId: a.id || id, pfad: pfad + a.name, name: a.name, sha: a.sha, art: a.art, typ: a.typ, groesse: a.groesse, text: a.text, erechnung: a.erechnung });
      if (a.kinder?.length) lauf(a.kinder.filter((k) => !(a.art === "pdf" && k.erechnung)), pfad + a.name + "/");
    }
  };
  lauf(anhaenge, "");
  return out;
}
/** Ids für Kinder vergeben („a1.2“) und die Ergebnisse von Feldern befreien, die nicht in den Datensatz gehören. */
function idsVergeben(liste, praefix) {
  liste.forEach((a, i) => { a.id = a.id || `${praefix}${i + 1}`; if (a.kinder?.length) idsVergeben(a.kinder, a.id + "."); });
}

/**
 * Eine gelesene Mail (Ergebnis von mimeLesen, oder Graph-Mail mit `anhaenge[].bytes` und `text`) vollständig lesen.
 * Ergebnis = `gelesen` für eingang.klassifizieren/mailVerarbeiten: { text, kopf, anhaenge[], dokumente[], fehler[] }.
 */
export async function mailLesen(mail, werkzeuge = {}) {
  const anhaenge = [];
  for (const [i, a] of (mail.anhaenge || []).entries()) {
    const r = await anhangLesen(a, werkzeuge, 0);
    r.id = a.id || `a${i + 1}`;
    anhaenge.push(r);
  }
  idsVergeben(anhaenge, "a");
  // Kinder-Dokumente tragen die id des obersten Anhangs (dort hängt der Beleg)
  const dokumente = [];
  for (const a of anhaenge) for (const d of dokumenteSammeln([a])) dokumente.push({ ...d, anhangId: d.anhangId || a.id });
  const k = mail.kopf || {};
  // Text angehängter (weitergeleiteter) Mails gehört zum Inhalt der Mail
  const eingebettet = anhaenge.filter((a) => a.art === "eml" && a.text).map((a) => "\n\n---------- Angehängte Nachricht ----------\n" + a.text);
  return {
    text: String(mail.text || "") + eingebettet.join(""),
    kopf: { listUnsubscribe: k.listUnsubscribe || "", listId: k.listId || "", autoSubmitted: k.autoSubmitted || "", precedence: k.precedence || "", spamFlag: !!k.spamFlag, liste: !!k.liste, auto: !!k.auto, contentType: k.contentType || "" },
    anhaenge, dokumente, fehler: [...(mail.fehler || [])],
  };
}

/**
 * Datensatz für db.post aus einer gelesenen Mail (mimeLesen). opt: { quelle, postfach, id, roh (Bytes für die Datei-id), junk }.
 * id: vorgegeben, sonst "imap-<sha1(Message-ID)>" bzw. "datei-<sha256(Inhalt)>".
 */
export async function mailDatensatz(m, opt = {}) {
  const k = m.kopf || {};
  let id = opt.id || "";
  if (!id && m.mid) id = "imap-" + (await sha1(m.mid));
  if (!id) id = "datei-" + (opt.roh ? await sha256(opt.roh instanceof Uint8Array ? opt.roh : new TextEncoder().encode(String(opt.roh))) : await sha1(`${m.von}|${m.datum}|${m.betreff}`));
  const auto = !!(k.autoSubmitted && k.autoSubmitted !== "no") || /bulk|list|junk/.test(k.precedence || "");
  return {
    id, quelle: opt.quelle || "Datei", postfach: opt.postfach || "", mid: m.mid || "", konversation: (k.references || [])[0] || m.antwortAuf || m.mid || "",
    von: m.von || "", vonName: m.vonName || "", an: [...(m.an || []), ...(m.cc || [])], betreff: m.betreff || "(ohne Betreff)", datum: m.datum || "",
    vorschau: String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 180), link: "", junk: !!opt.junk,
    kopf: { liste: !!(k.listUnsubscribe || k.listId), auto, spam: !!k.spamFlag, autoSubmitted: k.autoSubmitted || "", precedence: k.precedence || "", contentType: k.contentType || "" },
    anhangZahl: (m.anhaenge || []).filter((a) => !a.inline).length,
    anhaenge: [],
  };
}
