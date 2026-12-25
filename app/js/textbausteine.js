// Textbausteine für E-Mails an Kunden: Vorlagen mit Platzhaltern, die aus Kundenstamm, Projekt, Beleg, Termin,
// beantworteter Mail und angemeldeter Person gefüllt werden. Dazu eine fertige Mail-Datei (.eml) mit Anhängen.
// Reine Funktionen ohne Oberfläche (Tests: app/tests/textbausteine.test.mjs).

/** Anlässe in fester Reihenfolge; „allgemein“ passt immer. */
import { arbeitszeitStandard, checklistenStandard, urlaubStandard } from "./standard.js";
import { projektartenStandard } from "./arten.js";
import { kundenUpdatesStandard } from "./kundeninfo.js";
import { dokumenteStandard } from "./dokumente.js";
import { zahlungStandard, mahnungStandard, erechnungStandard } from "./zahlungen.js";

export const ANLAESSE = [
  { id: "angebot", name: "Angebot senden" },
  { id: "nachfassen", name: "Nachfassen" },
  { id: "auftrag", name: "Auftragsbestätigung" },
  { id: "termin", name: "Terminbestätigung" },
  { id: "rechnung", name: "Rechnung senden" },
  { id: "mahnung", name: "Zahlungserinnerung, Mahnung" },
  { id: "abnahme", name: "Abnahmeprotokoll senden" },
  { id: "fortschritt", name: "Baufortschritt" },
  { id: "fertig", name: "Fertig, Montagetermin" },
  { id: "anfrage", name: "Antwort auf Anfrage" },
  { id: "reklamation", name: "Antwort auf Reklamation" },
  { id: "allgemein", name: "Allgemein" },
];

/** Platzhalter mit Erklärung (für die Hilfe in den Einstellungen und die Einfüge-Knöpfe). */
export const PLATZHALTER = [
  { id: "anrede", name: "Anrede", hilfe: "„Sehr geehrter Herr Müller,“ aus dem Kundenstamm (eigene Briefanrede hat Vorrang)" },
  { id: "kunde", name: "Kunde", hilfe: "Name bzw. Firma des Kunden" },
  { id: "vorname", name: "Vorname", hilfe: "Vorname des Kunden" },
  { id: "nachname", name: "Nachname", hilfe: "Nachname des Kunden" },
  { id: "betreff", name: "Bauvorhaben", hilfe: "Betreff bzw. Titel des Projekts" },
  { id: "kommission", name: "Kommission", hilfe: "Projektnummer (Kommission)" },
  { id: "angebot", name: "Angebotsnr.", hilfe: "Nummer des Angebots" },
  { id: "angebotDatum", name: "Angebotsdatum", hilfe: "Datum des Angebots" },
  { id: "gueltigBis", name: "Gültig bis", hilfe: "Bis wann das Angebot gilt" },
  { id: "rechnung", name: "Rechnungsnr.", hilfe: "Nummer der Rechnung" },
  { id: "betrag", name: "Betrag", hilfe: "Bruttobetrag von Rechnung bzw. Angebot" },
  { id: "faellig", name: "Fällig am", hilfe: "Fälligkeitsdatum der Rechnung" },
  { id: "rechnungDatum", name: "Rechnungsdatum", hilfe: "Datum der Rechnung" },
  { id: "offen", name: "Offener Betrag", hilfe: "Was auf der Rechnung noch offen ist, mit Mahngebühr (nur bei Mahnungen)" },
  { id: "frist", name: "Neue Frist", hilfe: "Bis wann jetzt zu zahlen ist (nur bei Mahnungen)" },
  { id: "mahnstufe", name: "Mahnstufe", hilfe: "Name der Stufe, z. B. Zahlungserinnerung (nur bei Mahnungen)" },
  { id: "mahngebuehr", name: "Mahngebühr", hilfe: "Gebühr dieser Mahnung, leer ohne Gebühr (nur bei Mahnungen)" },
  { id: "beleg", name: "Anhang", hilfe: "Name des angehängten Belegs, z. B. „Angebot A-2026-014“" },
  { id: "termin", name: "Termin", hilfe: "Datum und Uhrzeit des nächsten Termins im Projekt" },
  { id: "terminArt", name: "Terminart", hilfe: "Art des Termins, z. B. Aufmaß oder Montage" },
  { id: "fortschritt", name: "Baufortschritt", hilfe: "Text der Meldung an den Kunden (Etappe und Notiz aus der Werkstatt)" },
  { id: "etappe", name: "Etappe", hilfe: "Name der Etappe, z. B. Zuschnitt oder Oberfläche" },
  { id: "terminvorschlaege", name: "Montagetermin", hilfe: "Vereinbarter Montagetermin oder freie Tage zur Auswahl (nur bei „Fertig“)" },
  { id: "kundenseite", name: "Projektseite", hilfe: "Link zur Seite mit allen Bildern zum Auftrag (nur im Server-Betrieb)" },
  { id: "ihreNachricht", name: "Ihre Nachricht", hilfe: "Betreff der Mail, auf die geantwortet wird" },
  { id: "ihrDatum", name: "Ihr Datum", hilfe: "Datum der Mail, auf die geantwortet wird" },
  { id: "datum", name: "Heute", hilfe: "Heutiges Datum" },
  { id: "benutzer", name: "Mein Name", hilfe: "Name der angemeldeten Person" },
  { id: "gruss", name: "Grußformel", hilfe: "Eigene Grußformel der Person, sonst die des Betriebs" },
  { id: "firma", name: "Firmenname", hilfe: "Name des Betriebs" },
  { id: "telefon", name: "Telefon", hilfe: "Telefon der Person, sonst des Betriebs" },
  { id: "email", name: "E-Mail", hilfe: "E-Mail der Person, sonst des Betriebs" },
  { id: "web", name: "Website", hilfe: "Website des Betriebs" },
  { id: "unterschrift", name: "Unterschrift", hilfe: "Ganzer Gruß- und Unterschriftsblock (Einstellungen › Textbausteine › Unterschrift)" },
];
const BEKANNT = new Set(PLATZHALTER.map((p) => p.id));
// Dürfen leer bleiben, ohne dass der Mail-Dialog „Noch nicht ausgefüllt“ meldet (Zeile fällt dann weg)
const FREIWILLIG = new Set(["unterschrift", "kundenseite", "terminvorschlaege", "mahngebuehr"]);

/** Startwert für den Unterschriftsblock; Zeilen ohne Inhalt fallen weg (z. B. „Tel.“ ohne Nummer). */
export const SIGNATUR_STANDARD = "{gruss}\n\n{benutzer}\n{firma}\nTel. {telefon}\n{web}";

const T = (id, anlass, name, betreff, text) => ({ id, anlass, name, betreff, text });
/** Standard-Bausteine. Texte sind Vorschläge und in der App änderbar. */
export function textbausteineStandard() {
  return [
    T("tb-angebot", "angebot", "Angebot senden", "Ihr Angebot {angebot}: {betreff}",
      "{anrede}\n\nvielen Dank für Ihre Anfrage. Im Anhang finden Sie unser Angebot {angebot} für „{betreff}“. Ich hoffe, es sagt Ihnen zu.\n\nSollten Sie noch Fragen haben oder etwas ändern wollen, können Sie mich jederzeit kontaktieren.\n\n{unterschrift}"),
    T("tb-nachfassen", "nachfassen", "Nachfassen zum Angebot", "Unser Angebot {angebot}: {betreff}",
      "{anrede}\n\nvor einigen Tagen haben wir Ihnen unser Angebot {angebot} für „{betreff}“ geschickt. Passt alles für Sie, oder sollen wir noch etwas anpassen?\n\nGerne besprechen wir die Details auch persönlich oder bei einem Termin bei Ihnen vor Ort.\n\n{unterschrift}"),
    T("tb-auftrag", "auftrag", "Auftragsbestätigung", "Auftragsbestätigung {kommission}: {betreff}",
      "{anrede}\n\nvielen Dank für Ihren Auftrag! Hiermit bestätigen wir Ihnen „{betreff}“ auf Grundlage unseres Angebots {angebot} vom {angebotDatum}. Ihre Kommissionsnummer lautet {kommission}.\n\nWir bestellen jetzt das Material und melden uns rechtzeitig, um den Liefer- und Montagetermin mit Ihnen abzustimmen.\n\n{unterschrift}"),
    T("tb-termin", "termin", "Terminbestätigung", "Terminbestätigung: {terminArt} am {termin}",
      "{anrede}\n\nhiermit bestätigen wir Ihnen unseren Termin ({terminArt}) am {termin} für „{betreff}“.\n\nSollte der Termin bei Ihnen nicht passen, geben Sie uns bitte kurz Bescheid, dann finden wir einen neuen.\n\n{unterschrift}"),
    T("tb-rechnung", "rechnung", "Rechnung senden", "{beleg}: {betreff}",
      "{anrede}\n\nim Anhang erhalten Sie unsere {beleg} über {betrag} für „{betreff}“. Bitte überweisen Sie den Betrag bis zum {faellig}.\n\nVielen Dank für Ihren Auftrag und das entgegengebrachte Vertrauen.\n\n{unterschrift}"),
    T("tb-abnahme", "abnahme", "Abnahmeprotokoll senden", "{beleg}: {betreff}",
      "{anrede}\n\nim Anhang erhalten Sie das {beleg} zu „{betreff}“ für Ihre Unterlagen.\n\n{unterschrift}"),
    T("tb-fortschritt", "fortschritt", "Baufortschritt mit Foto", "Neues aus der Werkstatt: {betreff}",
      "{anrede}\n\n{fortschritt}\n\n{kundenseite}\n\n{unterschrift}"),
    T("tb-fertig", "fertig", "Fertig, Montagetermin", "Fertig: {betreff}",
      "{anrede}\n\n{fortschritt}\n\n{terminvorschlaege}\n\n{kundenseite}\n\n{unterschrift}"),
    T("tb-anfrage", "anfrage", "Eingangsbestätigung Anfrage", "Ihre Anfrage bei {firma}",
      "{anrede}\n\nvielen Dank für Ihre Anfrage und Ihr Interesse an unserer Arbeit. Wir haben Ihre Nachricht erhalten und melden uns in den nächsten Tagen bei Ihnen.\n\nDamit wir Ihnen schnell ein Angebot machen können, helfen uns ein paar Fotos, grobe Maße und Ihre Vorstellungen zu Material und Farbe. Gerne kommen wir auch zu einem Aufmaß bei Ihnen vorbei.\n\n{unterschrift}"),
    T("tb-reklamation", "reklamation", "Antwort auf Reklamation", "Ihre Nachricht zu {betreff}",
      "{anrede}\n\nvielen Dank für Ihre Nachricht, und es tut uns leid, dass nicht alles so ist, wie es sein soll. Wir kümmern uns darum.\n\nIch melde mich in Kürze bei Ihnen, um einen Termin zu vereinbaren, an dem wir uns das vor Ort ansehen und beheben. Falls möglich, schicken Sie uns gerne vorab ein Foto.\n\n{unterschrift}"),
    T("tb-mahnung-1", "mahnung", "Zahlungserinnerung", "Zahlungserinnerung zu Rechnung {rechnung}",
      "{anrede}\n\nsicher ist es Ihrer Aufmerksamkeit entgangen: Unsere Rechnung {rechnung} vom {rechnungDatum} für „{betreff}“ ist noch offen. Im Anhang finden Sie unsere Zahlungserinnerung.\n\nBitte überweisen Sie den offenen Betrag von {offen} bis zum {frist}. Sollten Sie inzwischen gezahlt haben, betrachten Sie diese Nachricht bitte als gegenstandslos.\n\n{unterschrift}"),
    T("tb-mahnung-2", "mahnung", "1. Mahnung", "{mahnstufe} zu Rechnung {rechnung}",
      "{anrede}\n\nzu unserer Rechnung {rechnung} vom {rechnungDatum} konnten wir trotz unserer Erinnerung noch keinen Zahlungseingang feststellen. Im Anhang erhalten Sie unsere Mahnung.\n\nBitte überweisen Sie den offenen Betrag von {offen} bis spätestens {frist}.\n\n{unterschrift}"),
    T("tb-mahnung-3", "mahnung", "2. Mahnung", "{mahnstufe} zu Rechnung {rechnung}",
      "{anrede}\n\nunsere Rechnung {rechnung} vom {rechnungDatum} ist trotz Erinnerung und Mahnung weiterhin offen. Im Anhang erhalten Sie unsere letzte Mahnung.\n\nWir fordern Sie auf, den offenen Betrag von {offen} bis spätestens {frist} zu überweisen.\n\n{unterschrift}"),
    T("tb-kurz", "allgemein", "Kurze Nachricht", "{betreff}",
      "{anrede}\n\n\n\n{unterschrift}"),
  ];
}

// Frühere Startwerte der Mail-Texte (bis 12/2026 unter db.texte). Hat ein Betrieb sie geändert, wird sein Text übernommen.
const ALT = {
  angebotMail: ["tb-angebot", "{anrede}\n\nanbei erhalten Sie unser Angebot {angebot} für „{betreff}“.\n\nWenn Sie Fragen haben oder etwas anpassen möchten, rufen Sie uns gerne an."],
  nachfassen: ["tb-nachfassen", "{anrede}\n\nvor einigen Tagen haben wir Ihnen unser Angebot {angebot} für „{betreff}“ geschickt. Passt alles für Sie, oder sollen wir noch etwas anpassen?\n\nGerne besprechen wir die Details auch persönlich oder bei einem Termin bei Ihnen vor Ort."],
  rechnungMail: ["tb-rechnung", "{anrede}\n\nanbei erhalten Sie unsere {beleg} als PDF.\n\nVielen Dank für Ihren Auftrag."],
  abnahmeMail: ["tb-abnahme", "{anrede}\n\nanbei erhalten Sie das {beleg} zu „{betreff}“ für Ihre Unterlagen."],
};
/** Bausteine bei bestehenden Nutzern anlegen; eigene alte Mail-Texte bleiben erhalten (mit Unterschrift dahinter). */
export function textbausteineErgaenzen(d) {
  d.texte ||= {};
  if (d.texte.signatur === undefined) d.texte.signatur = SIGNATUR_STANDARD; // bewusst geleert bleibt leer
  if (Array.isArray(d.textbausteine)) return d;
  const liste = textbausteineStandard();
  for (const [schluessel, [tbId, alt]] of Object.entries(ALT)) {
    const eigen = d.texte[schluessel];
    if (typeof eigen === "string" && eigen.trim() && eigen.trim() !== alt.trim()) {
      const b = liste.find((x) => x.id === tbId);
      b.text = eigen.trim() + "\n\n{unterschrift}";
    }
  }
  d.textbausteine = liste;
  return d;
}
/** Bausteine, die nach dem ersten Anlegen per Update dazukamen, einmalig nachtragen (gelöschte bleiben gelöscht). */
export const NACHGEREICHT = [["kuBausteine", ["tb-fortschritt", "tb-fertig"]], ["mahnBausteine", ["tb-mahnung-1", "tb-mahnung-2", "tb-mahnung-3"]]];
export function textbausteineNachreichen(d) {
  d.meta ||= {};
  if (!Array.isArray(d.textbausteine)) return d;
  for (const [merker, ids] of NACHGEREICHT) {
    if (d.meta[merker]) continue;
    const da = new Set(d.textbausteine.map((b) => b?.id));
    for (const b of textbausteineStandard()) if (ids.includes(b.id) && !da.has(b.id)) d.textbausteine.push(b);
    d.meta[merker] = true;
  }
  return d;
}

/** Bausteine für einen Anlass: passende zuerst, dann allgemeine, dann der Rest. */
export function bausteineFuer(liste, anlass) {
  const rang = (b) => (b.anlass === anlass ? 0 : b.anlass === "allgemein" ? 1 : 2);
  return [...(liste || [])].map((b, i) => [b, i]).sort((a, b) => rang(a[0]) - rang(b[0]) || a[1] - b[1]).map((x) => x[0]);
}
export function bausteinFuer(liste, anlass) { return bausteineFuer(liste, anlass)[0] || null; }

// ---------- Werte ----------
const datumDe = (d) => {
  if (!d) return "";
  const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  const x = new Date(d);
  return isNaN(x) ? "" : x.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
};
const euroDe = (n) => (n === undefined || n === null || n === "" || !isFinite(Number(n)) ? "" : new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(Number(n)));

// Titel und Namensteile, die zum Nachnamen gehören („Dr. Hans von der Heide“ → Herr Dr. von der Heide)
const TITEL = /^(dr\.?|prof\.?|dipl\.?-?\w*\.?|mag\.?|ing\.?)$/i;
const PARTIKEL = new Set(["von", "van", "de", "der", "den", "zu", "zur", "vom", "di", "da", "del", "la", "le", "ten", "ter"]);
/** Vor- und Nachname aus „Vorname Nachname“ (Kundenstamm hat ein Namensfeld). titel: „Dr.“ usw. */
export function nameTeilen(name) {
  const teile = String(name || "").trim().split(/\s+/).filter(Boolean);
  const titel = [];
  while (teile.length > 1 && TITEL.test(teile[0])) titel.push(teile.shift());
  if (teile.length < 2) return { vorname: "", nachname: teile[0] || "", titel: titel.join(" ") };
  let i = teile.length - 1;
  while (i > 1 && PARTIKEL.has(teile[i - 1].toLowerCase())) i--;
  return { vorname: teile.slice(0, i).join(" "), nachname: teile.slice(i).join(" "), titel: titel.join(" ") };
}

/** Briefanrede aus dem Kundenstamm. `kunde.briefanrede` (z. B. „Lieber Thomas,“) hat Vorrang. */
export function anredeText(k) {
  if (k?.briefanrede?.trim()) return k.briefanrede.trim();
  if (!k || !k.name?.trim()) return "Sehr geehrte Damen und Herren,";
  if (k.anrede !== "Herr" && k.anrede !== "Frau" && k.firma) return "Sehr geehrte Damen und Herren,";
  const { nachname, titel } = nameTeilen(k.name);
  const voll = [titel, nachname].filter(Boolean).join(" ");
  if (k.anrede === "Herr") return `Sehr geehrter Herr ${voll},`;
  if (k.anrede === "Frau") return `Sehr geehrte Frau ${voll},`;
  // Ohne Anrede (z. B. Paare „Anna und Tom Berg“): neutral statt eines falschen Geschlechts
  return /\bund\b|&/.test(k.name) ? "Sehr geehrte Damen und Herren," : `Guten Tag ${k.name.trim()},`;
}

/** Nächster Termin eines Projekts ab heute (sonst der letzte). */
export function naechsterTermin(termine, projektId, heute) {
  const eigene = (termine || []).filter((t) => t && t.projektId === projektId && t.datum).sort((a, b) => (a.datum + (a.zeit || "")).localeCompare(b.datum + (b.zeit || "")));
  return eigene.find((t) => t.datum >= heute) || eigene.at(-1) || null;
}

/**
 * Alle Platzhalter-Werte aus dem Vorgang.
 * kontext: { db, kunde, projekt, rechnung, termin, mail, benutzer, beleg (Titel des Anhangs), betrag, heute (JJJJ-MM-TT), gueltigBis }
 */
export function werteAus(kontext) {
  const { db = {}, projekt: p, rechnung: r, mail: m, benutzer: ich } = kontext;
  const k = kontext.kunde || r?.kunde || null;
  const f = db.firma || {};
  const heute = kontext.heute || new Date().toISOString().slice(0, 10);
  const termin = kontext.termin || (p ? naechsterTermin(db.termine, p.id, heute) : null);
  const { vorname, nachname } = nameTeilen(k?.name);
  const w = {
    anrede: anredeText(k),
    kunde: (k?.name || k?.firma || "").trim(),
    vorname, nachname,
    betreff: (r?.betreff || p?.betreff || p?.titel || "").trim(),
    kommission: p?.nr || r?.projektNr || "",
    angebot: p?.angebotNr || r?.angebotNr || "",
    angebotDatum: datumDe(p?.angebotDatum),
    gueltigBis: kontext.gueltigBis || "",
    rechnung: r?.nr || "",
    rechnungDatum: datumDe(r?.datum),
    betrag: euroDe(kontext.betrag ?? r?.brutto),
    faellig: datumDe(r?.faelligAm),
    beleg: kontext.beleg || "",
    termin: termin ? datumDe(termin.datum) + (termin.zeit ? `, ${termin.zeit} Uhr` : "") : "",
    terminArt: termin?.art || "",
    ihreNachricht: (m?.betreff || "").trim(),
    ihrDatum: datumDe(m?.datum),
    datum: datumDe(heute),
    benutzer: ich?.name || "",
    gruss: (ich?.gruss || "").trim() || db.texte?.gruss || "Mit freundlichen Grüßen",
    firma: f.name || "",
    telefon: ich?.telefon || f.telefon || "",
    email: ich?.email || f.email || "",
    web: f.web || "",
  };
  // Zusätzliche Werte des Vorgangs (z. B. Baufortschritt); sie dürfen selbst Platzhalter wie {betreff} enthalten
  for (const [k, v] of Object.entries(kontext.extra || {})) w[k] = typeof v === "string" ? ersetzen(v, w, { zeilenWeg: false }).text : v;
  w.unterschrift = ersetzen(db.texte?.signatur || SIGNATUR_STANDARD, w).text;
  return w;
}

const MUSTER = /\{([A-Za-zÄÖÜäöüß]+)\}/g;
/**
 * Platzhalter ersetzen. Eine Zeile, deren Platzhalter alle leer bleiben und die sonst kaum Text hat
 * (z. B. „Tel. {telefon}“), fällt weg. Liefert { text, leer: [ids ohne Wert], unbekannt: [ids] }.
 */
export function ersetzen(vorlage, werte, { zeilenWeg = true } = {}) {
  const leer = new Set(), unbekannt = new Set();
  const zeilen = [];
  for (const zeile of String(vorlage || "").split("\n")) {
    let ph = 0, gefuellt = 0;
    const neu = zeile.replace(MUSTER, (ganz, name) => {
      if (!BEKANNT.has(name) && !Object.hasOwn(werte, name)) { unbekannt.add(name); return ganz; }
      ph++;
      const v = werte[name];
      if (v === undefined || v === null || v === "") { leer.add(name); return ""; }
      gefuellt++;
      return String(v);
    });
    const rest = zeile.replace(MUSTER, "").replace(/[\s.:,;()„“"'–-]/g, "");
    if (zeilenWeg && ph && !gefuellt && rest.length <= 6) continue;
    // Nur wo ein Platzhalter leer blieb, Lücken glätten; eigener Text bleibt, wie er ist
    zeilen.push(ph > gefuellt ? neu.replace(/[ \t]+$/, "").replace(/ {2,}/g, " ").replace(/ ([,.])/g, "$1").replace(/„“/g, "") : neu);
  }
  return { text: zeilen.join("\n").replace(/\n{4,}/g, "\n\n\n"), leer: [...leer], unbekannt: [...unbekannt] };
}

/** Fertige Mail aus einem Baustein: { betreff, text, fehlt: [Namen], unbekannt: [ids] }. */
export function bausteinFuellen(baustein, kontext) {
  const werte = werteAus(kontext);
  const b = ersetzen(baustein?.betreff || "", werte, { zeilenWeg: false }), t = ersetzen(baustein?.text || "", werte);
  const name = (id) => PLATZHALTER.find((p) => p.id === id)?.name || id;
  const antwort = !!kontext.mail?.betreff; // bei Antworten gilt „AW: …“, Lücken im Baustein-Betreff zählen nicht
  const fehlt = [...new Set([...(antwort ? [] : b.leer), ...t.leer])].filter((x) => !FREIWILLIG.has(x)).map(name);
  let betreff = b.text.replace(/\s+/g, " ").replace(/^[\s:–-]+|[\s:–-]+$/g, "").trim();
  if (antwort) betreff = antwortBetreff(kontext.mail.betreff);
  return { betreff, text: t.text.trim() + "\n", fehlt, unbekannt: [...new Set([...b.unbekannt, ...t.unbekannt])] };
}

/** „AW: …“ ohne Doppelungen (AW/RE/Antw/WG bleiben einmal stehen). */
export function antwortBetreff(s) {
  const rein = String(s || "").replace(/^\s*((re|aw|antw|antwort)\s*(\[\d+\])?\s*:\s*)+/i, "").trim();
  return "AW: " + rein;
}

/** Adressen aus Eingabe „a@b.de; c@d.de“. Liefert { gueltig, ungueltig }. */
export function adressenTeilen(s) {
  // „Thomas Müller <t@m.de>“: nur die Adresse in spitzen Klammern zählt, der Anzeigename fällt weg
  const roh = String(s || "").replace(/[^;,<>]*<([^<>]+)>/g, " $1 ");
  const teile = roh.split(/[;,\s]+/).map((x) => x.trim().replace(/^<|>$/g, "")).filter(Boolean);
  const ok = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i;
  return { gueltig: teile.filter((x) => ok.test(x)), ungueltig: teile.filter((x) => !ok.test(x)) };
}

// ---------- Mail-Datei (.eml) ----------
const enc = new TextEncoder();
function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const zeilen76 = (s) => s.replace(/.{1,76}/g, "$&\r\n").replace(/\r\n$/, "");
const nurAscii = (s) => /^[\x20-\x7e]*$/.test(s);
/** RFC 2047: Kopfzeile mit Umlauten als UTF-8/Base64, in Stücken, die keine Zeichen zerschneiden. */
export function kopfKodieren(s) {
  s = String(s || "").replace(/[\r\n]+/g, " ");
  if (nurAscii(s)) return s;
  const teile = [];
  let stueck = "";
  for (const z of s) {
    if (enc.encode(stueck + z).length > 45) { teile.push(stueck); stueck = ""; }
    stueck += z;
  }
  if (stueck) teile.push(stueck);
  return teile.map((t) => `=?UTF-8?B?${b64(enc.encode(t))}?=`).join("\r\n ");
}
/** Anzeigename im Kopf: ASCII in Anführungszeichen (Komma, Punkt), sonst RFC 2047. */
const anzeigeName = (n) => { n = String(n).replace(/[\r\n]+/g, " ").trim(); return nurAscii(n) ? `"${n.replace(/["\\]/g, "\\$&")}"` : kopfKodieren(n); };
const adresse = (a) => String(a || "").replace(/[\r\n<>]/g, "").trim();
function dateinameKopf(name, p = "filename") {
  const n = String(name || "Anhang").replace(/[\r\n"\\]/g, "_");
  if (nurAscii(n)) return `${p}="${n}"`;
  const ascii = n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_");
  return `${p}="${ascii}"; ${p}*=UTF-8''${encodeURIComponent(n)}`;
}
const zufall = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
const datumRfc = (d) => {
  const t = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()], m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const z = (n) => String(n).padStart(2, "0");
  return `${t}, ${d.getUTCDate()} ${m} ${d.getUTCFullYear()} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}:${z(d.getUTCSeconds())} +0000`;
};

/**
 * Mail als .eml (RFC 5322/MIME). Mit `entwurf` steht „X-Unsent: 1“ darin: Outlook (klassisch) öffnet die Datei dann
 * als neue Mail zum Bearbeiten, mit Anhang.
 * mail: { von, vonName, an[], cc[], betreff, text, anhaenge: [{ name, typ, bytes: Uint8Array }], inReplyTo, references, entwurf, datum }
 */
export function emlBauen(mail) {
  const grenze = "----=_Teil_" + zufall();
  const k = [];
  if (mail.entwurf) k.push("X-Unsent: 1");
  if (mail.von) k.push(`From: ${mail.vonName ? anzeigeName(mail.vonName) + " " : ""}<${adresse(mail.von)}>`);
  k.push(`To: ${(mail.an || []).map(adresse).filter(Boolean).join(", ")}`);
  if ((mail.cc || []).length) k.push(`Cc: ${mail.cc.map(adresse).join(", ")}`);
  k.push(`Subject: ${kopfKodieren(mail.betreff || "")}`);
  k.push(`Date: ${datumRfc(mail.datum ? new Date(mail.datum) : new Date())}`);
  if (mail.inReplyTo) k.push(`In-Reply-To: ${adresse(mail.inReplyTo).replace(/^([^<].*)$/, "<$1>")}`);
  if (mail.references || mail.inReplyTo) k.push(`References: ${adresse(mail.references || mail.inReplyTo).replace(/^([^<].*)$/, "<$1>")}`);
  k.push("MIME-Version: 1.0");
  const textTeil = ["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", zeilen76(b64(enc.encode(String(mail.text || "").replace(/\r?\n/g, "\r\n"))))];
  const anh = mail.anhaenge || [];
  if (!anh.length) return [...k, ...textTeil, ""].join("\r\n");
  k.push(`Content-Type: multipart/mixed; boundary="${grenze}"`);
  const teile = [...k, "", "Dies ist eine Nachricht im MIME-Format.", "", "--" + grenze, ...textTeil];
  for (const a of anh) {
    teile.push("--" + grenze, `Content-Type: ${a.typ || "application/octet-stream"}; ${dateinameKopf(a.name, "name")}`, "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; ${dateinameKopf(a.name)}`, "", zeilen76(b64(a.bytes)));
  }
  teile.push("--" + grenze + "--", "");
  return teile.join("\r\n");
}

/** Text für das Feld `comment` einer Outlook-Antwort: Graph setzt es als HTML in die Antwort, also maskieren und
 *  Zeilenumbrüche als <br> (sonst kommen Anrede, Absätze und Unterschrift als ein Block an). */
export function htmlAbsatz(text) {
  return String(text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\r?\n/g, "<br>");
}

/**
 * Ist dieser Datensatz nur die automatische Erstbefüllung (Standard-Baustein, aus alten Mail-Texten übernommener
 * Baustein oder Standard-Unterschrift)? Jedes Gerät erzeugt nach dem Update dasselbe aus denselben Daten; das darf
 * beim Abgleich nicht als neue Änderung gelten, sonst überschreibt das zweite Gerät, was auf dem ersten angepasst wurde.
 * texte: db.texte des Geräts (für übernommene alte Mail-Texte).
 */
export function istStandardSaat(liste, schluessel, wert, texte = {}) {
  if (liste === "textbausteine") {
    if (!wert) return false;
    const saat = textbausteineErgaenzen({ texte: { ...(texte || {}) } }).textbausteine;
    const st = saat.find((b) => b.id === (schluessel ?? wert.id));
    return !!st && ["anlass", "name", "betreff", "text"].every((f) => wert[f] === st[f]);
  }
  // Checklisten-Vorlagen kamen per Update dazu: unveränderte Vorschläge überschreiben nichts, was der Betrieb schon angepasst hat
  if (liste === "checklisten") { const st = checklistenStandard().find((v) => v.id === (schluessel ?? wert?.id)); if (!wert || !st) return false; const { _g, ...kern } = wert; return JSON.stringify(kern) === JSON.stringify(st); }
  if (liste === "texte" && schluessel === "signatur") return wert === SIGNATUR_STANDARD;
  // Regelarbeitszeit kam per Update dazu: unveränderte Startwerte überschreiben keine im Büro gepflegten Zeiten
  if (liste === "regeln" && schluessel === "arbeitszeit") return JSON.stringify(wert) === JSON.stringify(arbeitszeitStandard());
  if (liste === "regeln" && schluessel === "urlaub") return JSON.stringify(wert) === JSON.stringify(urlaubStandard());
  if (liste === "regeln" && schluessel === "kundenUpdates") return JSON.stringify(wert) === JSON.stringify(kundenUpdatesStandard());
  if (liste === "regeln" && schluessel === "projektarten") return JSON.stringify(wert) === JSON.stringify(projektartenStandard());
  if (liste === "regeln" && schluessel === "dokumente") return JSON.stringify(wert) === JSON.stringify(dokumenteStandard());
  // Zahlungen, Mahnstufen, E-Rechnung kamen per Update dazu
  if (liste === "regeln" && schluessel === "zahlung") return JSON.stringify(wert) === JSON.stringify(zahlungStandard());
  if (liste === "regeln" && schluessel === "mahnung") return JSON.stringify(wert) === JSON.stringify(mahnungStandard());
  if (liste === "regeln" && schluessel === "erechnung") return JSON.stringify(wert) === JSON.stringify(erechnungStandard());
  return false;
}
