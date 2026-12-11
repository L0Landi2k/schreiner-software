// E-Mail-Dateien (.eml, RFC 5322/MIME) lesen. Reine Funktionen, kein DOM, läuft im Browser und in Node.
// Liefert Kopfzeilen, Text (text/plain vor HTML) und ALLE Anhänge mit Bytes; angehängte Mails werden rekursiv gelesen.

const MAX_TIEFE = 12; // verschachtelte multipart/message-Teile

// ---------- Bytes und Zeichensätze ----------
/** Uint8Array → „Binär-String“ (ein Zeichen je Byte, 0..255). */
export function binaer(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return s;
}
/** Binär-String → Uint8Array. */
export function bytesAus(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255;
  return b;
}
function alsBinaer(roh) {
  if (roh instanceof Uint8Array) return binaer(roh);
  if (roh instanceof ArrayBuffer) return binaer(new Uint8Array(roh));
  const s = String(roh ?? "");
  // schon dekodierter Text (z. B. aus datei.text()): Zeichen über 255 als UTF-8 zurück in Bytes
  return /[^\x00-\xff]/.test(s) ? binaer(new TextEncoder().encode(s)) : s;
}
const ZS_ALIAS = { "utf8": "utf-8", "latin1": "iso-8859-1", "latin-1": "iso-8859-1", "ascii": "us-ascii", "cp1252": "windows-1252", "ansi_x3.4-1968": "us-ascii", "x-unknown": "utf-8", "unknown-8bit": "utf-8" };
/** Bytes im angegebenen Zeichensatz dekodieren; unbekannte Zeichensätze fallen auf UTF-8 bzw. Windows-1252 zurück. */
export function dekodieren(bytes, zs = "utf-8") {
  let label = String(zs || "utf-8").trim().toLowerCase().replace(/^["']|["']$/g, "").replace(/\*.*$/, "");
  label = ZS_ALIAS[label] || label;
  if (label === "us-ascii") label = "utf-8"; // 8-Bit-Zeichen trotz „ascii“ kommen vor
  try {
    if (label === "utf-8") return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return new TextDecoder(label).decode(bytes);
  } catch {
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
  }
}
export function base64Bytes(s) {
  const t = String(s).replace(/[^A-Za-z0-9+/]/g, "");
  const out = new Uint8Array(Math.floor((t.length * 3) / 4));
  const W = (c) => { const k = c.charCodeAt(0); return k >= 65 && k <= 90 ? k - 65 : k >= 97 && k <= 122 ? k - 71 : k >= 48 && k <= 57 ? k + 4 : c === "+" ? 62 : 63; };
  let j = 0, puffer = 0, bits = 0;
  for (const c of t) {
    puffer = (puffer << 6) | W(c); bits += 6;
    if (bits >= 8) { bits -= 8; out[j++] = (puffer >> bits) & 255; }
  }
  return out.subarray(0, j);
}
export function qpBytes(s, kopf = false) {
  let t = String(s);
  if (kopf) t = t.replace(/_/g, " ");
  t = t.replace(/=\r?\n/g, "");
  const out = [];
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "=" && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) { out.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(t.charCodeAt(i) & 255);
  }
  return Uint8Array.from(out);
}

// ---------- Kopfzeilen ----------
/** RFC 2047: =?zs?B|Q?text?= – benachbarte kodierte Wörter werden ohne Leerraum verbunden. */
export function woerterDekodieren(s) {
  if (!s) return "";
  const t = String(s).replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?)/g, "$1");
  // gleichen Zeichensatz zusammenhängend dekodieren (Mehrbyte-Zeichen über Wortgrenzen)
  return t.replace(/(?:=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=)+/g, (block) => {
    const teile = [...block.matchAll(/=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g)];
    let out = "", zs = null, puffer = [];
    const flush = () => { if (puffer.length) { const n = puffer.reduce((a, b) => a + b.length, 0), all = new Uint8Array(n); let o = 0; for (const p of puffer) { all.set(p, o); o += p.length; } out += dekodieren(all, zs); puffer = []; } };
    for (const [, cs, art, text] of teile) {
      if (zs !== null && cs.toLowerCase() !== zs) flush();
      zs = cs.toLowerCase();
      puffer.push(art.toUpperCase() === "B" ? base64Bytes(text) : qpBytes(text, true));
    }
    flush();
    return out;
  });
}
/** Rohe Kopfzeile (Binär-String) → Text: 8-Bit-UTF-8 (RFC 6532) erlaubt, dann RFC 2047. */
function kopfText(roh) {
  const s = /[\x80-\xff]/.test(roh) ? dekodieren(bytesAus(roh), "utf-8") : roh;
  return woerterDekodieren(s).trim();
}
/** Kopf und Körper trennen; Kopfzeilen entfalten. Liefert { felder: Map(name → [roh…]), koerper }. */
function teilen(s) {
  const m = /\r?\n\r?\n/.exec(s);
  const kopfRoh = m ? s.slice(0, m.index) : s, koerper = m ? s.slice(m.index + m[0].length) : "";
  const felder = new Map();
  let aktuell = null;
  for (const zeile of kopfRoh.split(/\r?\n/)) {
    if (/^[ \t]/.test(zeile) && aktuell) { aktuell.wert += " " + zeile.trim(); continue; }
    const i = zeile.indexOf(":");
    if (i <= 0 || !/^[\x21-\x39\x3b-\x7e]+\s*$/.test(zeile.slice(0, i))) { aktuell = null; continue; }
    aktuell = { name: zeile.slice(0, i).trim().toLowerCase(), wert: zeile.slice(i + 1).trim() };
    if (!felder.has(aktuell.name)) felder.set(aktuell.name, []);
    felder.get(aktuell.name).push(aktuell);
  }
  const f = new Map([...felder].map(([k, v]) => [k, v.map((x) => x.wert)]));
  return { felder: f, koerper };
}
const erstes = (felder, name) => (felder.get(name) || [])[0] || "";

/** Parameter einer Kopfzeile (Content-Type, Content-Disposition) inkl. RFC 2231 (name*=, name*0*=). */
export function parameterLesen(wert) {
  const s = String(wert || "");
  const teile = [];
  let i = 0, akt = "", inQ = false;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '"' && s[i - 1] !== "\\") inQ = !inQ;
    if (c === ";" && !inQ) { teile.push(akt); akt = ""; } else akt += c;
  }
  teile.push(akt);
  const wertTeil = teile.shift().trim().toLowerCase();
  const roh = {}, fortsetzung = {};
  for (const t of teile) {
    const j = t.indexOf("=");
    if (j < 0) continue;
    const name = t.slice(0, j).trim().toLowerCase();
    let v = t.slice(j + 1).trim();
    if (v.startsWith('"')) v = v.slice(1, v.endsWith('"') ? -1 : undefined).replace(/\\(.)/g, "$1");
    const m = name.match(/^([^*]+)\*(\d+)(\*?)$/);
    if (m) (fortsetzung[m[1]] ||= []).push({ n: Number(m[2]), v, kodiert: !!m[3] });
    else roh[name] = v;
  }
  const rfc2231 = (v, mitZs) => {
    if (!mitZs) return v;
    const m = v.match(/^([^']*)'[^']*'(.*)$/s);
    const zs = m ? m[1] || "utf-8" : "utf-8", text = m ? m[2] : v;
    return dekodieren(Uint8Array.from(text.replace(/%([0-9A-Fa-f]{2})|[\s\S]/g, (x, h) => (h ? String.fromCharCode(parseInt(h, 16)) : x)), (c) => c.charCodeAt(0) & 255), zs);
  };
  const params = {};
  for (const [k, v] of Object.entries(roh)) {
    if (k.endsWith("*")) params[k.slice(0, -1)] = rfc2231(v, true);
    else if (!(k in params)) params[k] = kopfText(v);
  }
  for (const [k, liste] of Object.entries(fortsetzung)) {
    liste.sort((a, b) => a.n - b.n);
    // erster Teil trägt den Zeichensatz; kodierte Folgeteile nur %-dekodieren
    const erst = liste[0];
    const m = erst.kodiert ? erst.v.match(/^([^']*)'[^']*'(.*)$/s) : null;
    const zs = m ? m[1] || "utf-8" : null;
    const prozent = (x) => x.replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    let bin = "";
    liste.forEach((x, i) => { const v = i === 0 && m ? m[2] : x.v; bin += x.kodiert ? prozent(v) : v; });
    params[k] = zs ? dekodieren(bytesAus(bin), zs) : kopfText(bin);
  }
  return { wert: wertTeil, params };
}

/** Adressliste lesen: „Name <a@b>“, „a@b (Name)“, Gruppen, Anführungszeichen. */
export function adressenLesen(wert) {
  const s = String(wert || "");
  const teile = [];
  let akt = "", inQ = false, inW = 0, inK = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' && s[i - 1] !== "\\") inQ = !inQ;
    else if (!inQ && c === "<") inW++;
    else if (!inQ && c === ">") inW = Math.max(0, inW - 1);
    else if (!inQ && c === "(") inK++;
    else if (!inQ && c === ")") inK = Math.max(0, inK - 1);
    if (!inQ && !inW && !inK && (c === "," || c === ";")) { teile.push(akt); akt = ""; } else akt += c;
  }
  teile.push(akt);
  const out = [];
  for (let t of teile) {
    t = t.replace(/^[^"<]*:\s*/, (x) => (/@/.test(x) ? x : "")).trim(); // Gruppenname „Team: “
    if (!t) continue;
    let adresse = "", name = "";
    const w = t.match(/<([^>]*)>/);
    if (w) { adresse = w[1]; name = t.replace(/<[^>]*>/, ""); }
    else { const k = t.match(/\(([^)]*)\)/); adresse = t.replace(/\([^)]*\)/, ""); name = k ? k[1] : ""; }
    adresse = adresse.trim().replace(/^mailto:/i, "").toLowerCase();
    name = kopfText(name.trim().replace(/^"|"$/g, "").replace(/\\(.)/g, "$1")).trim();
    if (!/@/.test(adresse) && !name) continue;
    out.push({ name, adresse });
  }
  return out;
}
const ids = (s) => [...String(s || "").matchAll(/<([^<>\s]+)>/g)].map((m) => m[1]);
/** RFC-2822-Datum → ISO (UTC); leer, wenn unlesbar. */
export function datumLesen(s) {
  const t = String(s || "").replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  let d = new Date(t);
  if (isNaN(d)) d = new Date(t.replace(/^[A-Za-z]{2,4},?\s*/, ""));
  if (isNaN(d)) {
    // „03.12.2026 10:15“ (manche Programme)
    const m = t.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (m) d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)));
  }
  return isNaN(d) ? "" : d.toISOString();
}

// ---------- HTML → Text ----------
const ENT = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", euro: "€", eacute: "é", egrave: "è", agrave: "à", ndash: "–", mdash: "—", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", sbquo: "‚", hellip: "…", copy: "©", reg: "®", trade: "™", middot: "·", bull: "•", deg: "°", sect: "§", shy: "", zwnj: "", zwj: "", laquo: "«", raquo: "»", times: "×", para: "¶" };
export function entitaeten(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (x, e) => {
    if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return n ? String.fromCodePoint(n) : x; } catch { return x; } }
    return e in ENT ? ENT[e] : x;
  });
}
/** HTML sauber zu lesbarem Text: Kopf, Stile, Skripte und Kommentare weg; Blöcke werden Zeilen, Zellen getrennt. */
export function htmlZuText(html) {
  let s = String(html || "");
  s = s.replace(/<!--[\s\S]*?-->/g, "").replace(/<(head|style|script|title|xml|noscript)\b[\s\S]*?<\/\1\s*>/gi, "");
  s = s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote|section|article|header|footer|ul|ol)\s*>/gi, "\n").replace(/<(p|div|tr|h[1-6]|table|blockquote)\b[^>]*>/gi, "\n").replace(/<li\b[^>]*>/gi, "\n• ");
  s = s.replace(/<\/t[dh]\s*>/gi, "  ").replace(/<hr\b[^>]*>/gi, "\n");
  s = s.replace(/<[^>]+>/g, "");
  s = entitaeten(s).replace(/[   ]/g, " ");
  return s.split(/\r?\n/).map((z) => z.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n").trim();
}

// ---------- Körper ----------
function koerperBytes(koerper, kodierung) {
  const k = String(kodierung || "").toLowerCase().trim();
  if (k === "base64") return base64Bytes(koerper);
  if (k === "quoted-printable") return qpBytes(koerper);
  return bytesAus(koerper);
}
function teileTrennen(koerper, grenze) {
  const out = [];
  const lines = koerper.split(/(\r?\n)/);
  // Zeilenweise: Trennzeile beginnt mit --grenze, Ende mit --grenze--
  let akt = null, ende = false;
  const start = "--" + grenze;
  let puffer = [];
  for (let i = 0; i < lines.length; i += 2) {
    const zeile = lines[i], nl = lines[i + 1] || "";
    if (zeile.startsWith(start)) {
      const rest = zeile.slice(start.length);
      if (akt !== null) out.push(puffer.join("").replace(/\r?\n$/, ""));
      puffer = [];
      if (rest.startsWith("--")) { ende = true; akt = null; break; }
      akt = true;
      continue;
    }
    if (akt !== null) puffer.push(zeile + nl);
  }
  if (!ende && akt !== null) out.push(puffer.join("").replace(/\r?\n$/, ""));
  return { teile: out, vollstaendig: ende };
}

/**
 * Mail lesen. `roh` ist Uint8Array, ArrayBuffer oder String.
 * Ergebnis: { kopf, von, vonName, an[], cc[], betreff, datum, mid, antwortAuf, bezug[], text, html, anhaenge[], fehler[] }
 * Anhang: { name, typ, groesse, inline, bytes, contentId, mail? (angehängte Mail, rekursiv gelesen) }
 */
export function mimeLesen(roh, tiefe = 0) {
  const s = alsBinaer(roh);
  const { felder, koerper } = teilen(s);
  const fehler = [];
  const k = (n) => kopfText(erstes(felder, n));
  const von = adressenLesen(kopfText(erstes(felder, "from")))[0] || adressenLesen(kopfText(erstes(felder, "sender")))[0] || { name: "", adresse: "" };
  const kopf = {
    from: k("from"), to: k("to"), cc: k("cc"), subject: k("subject"), date: k("date"),
    messageId: ids(erstes(felder, "message-id"))[0] || erstes(felder, "message-id").trim(),
    inReplyTo: ids(erstes(felder, "in-reply-to"))[0] || "",
    references: ids(erstes(felder, "references")),
    listUnsubscribe: k("list-unsubscribe"), listId: k("list-id"), autoSubmitted: k("auto-submitted").toLowerCase(),
    precedence: k("precedence").toLowerCase(), spamFlag: /^\s*yes/i.test(k("x-spam-flag")), spamStatus: k("x-spam-status"),
    autoResponse: k("x-auto-response-suppress"), contentType: parameterLesen(erstes(felder, "content-type")).wert || "", replyTo: k("reply-to"), returnPath: k("return-path"),
    alle: Object.fromEntries([...felder].map(([n, w]) => [n, kopfText(w[0])])),
  };
  const out = {
    kopf, von: von.adresse, vonName: von.name,
    an: adressenLesen(kopf.to).map((a) => a.adresse), cc: adressenLesen(kopf.cc).map((a) => a.adresse),
    betreff: kopf.subject, datum: datumLesen(kopf.date), mid: kopf.messageId,
    antwortAuf: kopf.inReplyTo, bezug: [...new Set([...kopf.references, ...(kopf.inReplyTo ? [kopf.inReplyTo] : [])])],
    text: "", html: "", anhaenge: [], fehler,
  };
  if (!felder.size) fehler.push("Keine Kopfzeilen gefunden");
  const texte = [], htmls = [];
  const teil = (fld, body, ebene, inAlternative, imDigest) => {
    if (ebene > MAX_TIEFE) { fehler.push("Zu tief verschachtelt"); return; }
    const ctRoh = erstes(fld, "content-type");
    const ct = parameterLesen(ctRoh || (imDigest ? "message/rfc822" : "text/plain"));
    const typ = ct.wert || "text/plain";
    const cd = parameterLesen(erstes(fld, "content-disposition"));
    const kod = erstes(fld, "content-transfer-encoding");
    const cid = (ids(erstes(fld, "content-id"))[0] || erstes(fld, "content-id").replace(/[<>]/g, "")).trim();
    const name = cd.params.filename || ct.params.name || "";
    if (typ.startsWith("multipart/")) {
      const grenze = ct.params.boundary;
      if (!grenze) { fehler.push("multipart ohne Grenze"); texte.push(dekodieren(bytesAus(body))); return; }
      const { teile, vollstaendig } = teileTrennen(body, grenze);
      if (!vollstaendig) fehler.push("Mail unvollständig (Endmarke fehlt)");
      const alt = typ === "multipart/alternative";
      if (alt) {
        // nur die beste Textform: text/plain vor html; Anhänge in Alternativen trotzdem aufnehmen
        const gelesen = teile.map((t) => teilen(t));
        const plain = gelesen.find((g) => /^text\/plain/i.test(parameterLesen(erstes(g.felder, "content-type") || "text/plain").wert) && !/attachment/i.test(erstes(g.felder, "content-disposition")));
        for (const g of gelesen) {
          const w = parameterLesen(erstes(g.felder, "content-type") || "text/plain").wert;
          if (plain && g !== plain && w === "text/html") continue;
          teil(g.felder, g.koerper, ebene + 1, true, false);
        }
        return;
      }
      for (const t of teile) { const g = teilen(t); teil(g.felder, g.koerper, ebene + 1, inAlternative, typ === "multipart/digest"); }
      return;
    }
    const istAnhang = /^attachment/i.test(cd.wert) || !!name || !(/^text\/(plain|html)$/.test(typ));
    if (!istAnhang) {
      const bytes = koerperBytes(body, kod);
      const text = dekodieren(bytes, ct.params.charset || "utf-8");
      if (typ === "text/html") htmls.push(text); else texte.push(text);
      return;
    }
    const bytes = typ === "message/rfc822" && !/base64|quoted/i.test(kod) ? bytesAus(body) : koerperBytes(body, kod);
    // technische Teile ohne Dateinamen (Kalenderform in multipart/alternative, Zustellbericht) zählen nicht als Anhang
    const technisch = !name && !/^attachment/i.test(cd.wert) && (inAlternative || /^(message\/(delivery-status|disposition-notification|feedback-report)|text\/rfc822-headers)$/.test(typ));
    const anhang = { name: name || "", typ, groesse: bytes.length, inline: technisch || (!!cid && !/^attachment/i.test(cd.wert)), bytes, contentId: cid };
    if (technisch) anhang.technisch = true;
    if (/^message\/(rfc822|global)$/.test(typ)) {
      try {
        anhang.mail = mimeLesen(bytes, tiefe + 1);
        if (!anhang.name) anhang.name = (anhang.mail.betreff || "Weitergeleitete Mail").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80) + ".eml";
      } catch (e) { fehler.push("Angehängte Mail nicht lesbar: " + (e.message || e)); }
      anhang.inline = false;
    }
    if (!anhang.name) anhang.name = "anhang" + (out.anhaenge.length + 1) + endungFuer(typ);
    out.anhaenge.push(anhang);
  };
  if (tiefe > MAX_TIEFE) fehler.push("Zu tief verschachtelt");
  else teil(felder, koerper, 0, false, false);
  out.text = texte.join("\n").replace(/\r\n/g, "\n").trim();
  out.html = htmls.join("\n");
  if (!out.text && out.html) out.text = htmlZuText(out.html);
  return out;
}
function endungFuer(typ) {
  return { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "text/calendar": ".ics", "text/xml": ".xml", "application/xml": ".xml", "application/zip": ".zip", "text/html": ".html", "text/plain": ".txt", "application/ms-tnef": ".dat" }[typ] || "";
}
