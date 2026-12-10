// Posteingang: Lieferscheine aus Dateien, Text oder Outlook lesen, Aufträgen zuordnen und buchen.
// Dazu Kundenordner, übergreifende Suche und Tags. Nur Methoden (keine Getter).
import * as R from "./rechnen.js";
import * as E from "./erkennen.js";

const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }; // Ortszeit, nicht UTC
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const vonB64 = (s) => Uint8Array.from(atob(s.replace(/\s+/g, "")), (c) => c.charCodeAt(0));
const b64url = (bytes) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Text aus einer PDF-Datei holen (Zeilen anhand der Position wieder zusammensetzen). */
async function pdfText(bytes) {
  const pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  const pdf = await pdfjs.getDocument({ data: bytes }).promise;
  const seiten = [];
  for (let s = 1; s <= pdf.numPages; s++) {
    const inhalt = await (await pdf.getPage(s)).getTextContent();
    const zeilen = [];
    for (const t of inhalt.items) {
      if (!t.str || !t.str.trim()) continue;
      const y = t.transform[5], x = t.transform[4];
      let z = zeilen.find((q) => Math.abs(q.y - y) < 3);
      if (!z) zeilen.push((z = { y, teile: [] }));
      z.teile.push({ x, s: t.str });
    }
    zeilen.sort((a, b) => b.y - a.y);
    seiten.push(zeilen.map((z) => z.teile.sort((a, b) => a.x - b.x).map((t) => t.s).join("  ")).join("\n"));
  }
  return seiten.join("\n");
}

/** Einfache Auswertung einer gespeicherten E-Mail (.eml): Betreff, Absender, Text und PDF-Anhänge. */
function emlLesen(roh) {
  const kopfEnde = roh.search(/\r?\n\r?\n/);
  const kopf = roh.slice(0, kopfEnde).replace(/\r?\n[ \t]+/g, " ");
  const wort = (s) => s.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, cs, art, t) => {
    try { const bytes = art.toUpperCase() === "B" ? vonB64(t) : Uint8Array.from(t.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), (c) => c.charCodeAt(0)); return new TextDecoder(cs).decode(bytes); } catch { return t; }
  });
  const feld = (name) => wort((kopf.match(new RegExp(`^${name}:\\s*(.*)$`, "im")) || [])[1] || "");
  const von = feld("From");
  const out = { betreff: feld("Subject"), absender: (von.match(/<([^>]+)>/) || [, von])[1].trim(), text: "", pdfs: [] };
  const teil = (k, koerper) => {
    k = k.replace(/\r?\n[ \t]+/g, " ");
    const typ = ((k.match(/^Content-Type:\s*([^;\s]+)/im) || [])[1] || "text/plain").toLowerCase();
    const grenze = (k.match(/boundary="?([^";\s]+)"?/i) || [])[1];
    const kodierung = ((k.match(/^Content-Transfer-Encoding:\s*(\S+)/im) || [])[1] || "").toLowerCase();
    if (grenze) {
      for (const stueck of koerper.split("--" + grenze).slice(1)) {
        if (stueck.startsWith("--")) break;
        const i = stueck.search(/\r?\n\r?\n/);
        if (i >= 0) teil(stueck.slice(0, i), stueck.slice(i).replace(/^\r?\n\r?\n/, ""));
      }
    } else if (typ === "application/pdf" || /name="?[^"\n]*\.pdf/i.test(k)) {
      if (kodierung === "base64") try { out.pdfs.push(vonB64(koerper)); } catch { /* beschädigter Anhang */ }
    } else if (typ === "text/plain" || (typ === "text/html" && !out.text)) {
      let t = koerper;
      const cs = (k.match(/charset="?([^";\s]+)/i) || [])[1] || "utf-8";
      try {
        if (kodierung === "base64") t = new TextDecoder(cs).decode(vonB64(t));
        else if (kodierung === "quoted-printable") t = new TextDecoder(cs).decode(Uint8Array.from(t.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), (c) => c.charCodeAt(0) & 255));
      } catch { /* Text bleibt roh */ }
      if (typ === "text/html") t = t.replace(/<(br|\/p|\/div|\/tr)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
      out.text += t + "\n";
    }
  };
  teil(kopf, roh.slice(kopfEnde));
  return out;
}

const LOGIN = "https://login.microsoftonline.com/", GRAPH = "https://graph.microsoft.com/v1.0/";

export function post(SCHLUESSEL) {
  const TOKEN = SCHLUESSEL + "-outlook", PKCE = "schreiner-plattform-outlook-pkce";
  const adresse = () => location.origin + location.pathname;
  const token = () => { try { return JSON.parse(sessionStorage.getItem(TOKEN)) || null; } catch { return null; } };

  return {
    // ---------- Lieferstand ----------
    lieferstand(p) { return E.lieferstand(this.db, p); },
    lieferQuote(p) { return E.lieferQuote(this.db, p); },
    lieferText(s) {
      const e = s.material.einheit;
      if (s.status === "teilweise") return `${this.fmt(s.geliefert)} von ${this.fmt(s.bestellt || s.bedarf)} ${e} da`;
      return { geliefert: "geliefert", bestellt: "bestellt, noch nicht da", offen: "noch nicht bestellt", "vorrätig": "im Lager" }[s.status];
    },
    lieferKlasse(s) { return { geliefert: "ok", teilweise: "warn", bestellt: "b-bestellt", offen: "", "vorrätig": "ok" }[s.status]; },
    wartetAufWare(p) { const i = this.db.status.indexOf(p.status); return i >= 2 && i < this.db.status.length - 1 && this.lieferQuote(p).gesamt > 0; },
    projektLieferscheine(p) { return this.db.lieferscheine.filter((l) => l.zeilen.some((z) => z.projektId === p.id)); },

    // ---------- Lieferscheine ----------
    lieferscheineSortiert() { return [...this.db.lieferscheine].sort((a, b) => Number(a.status !== "offen") - Number(b.status !== "offen") || String(b.eingang).localeCompare(String(a.eingang))); },
    lieferscheineOffen() { return this.db.lieferscheine.filter((l) => l.status === "offen").length; },
    lieferscheinProjekte(l) { return [...new Set(l.zeilen.map((z) => z.projektId).filter(Boolean))].map((pid) => this.db.projekte.find((p) => p.id === pid)).filter(Boolean); },
    lieferscheinZiel(l) {
      const ps = this.lieferscheinProjekte(l).map((p) => `${p.titel} (${this.kundeName(p.kundeId)})`);
      if (l.zeilen.some((z) => z.materialId && !z.projektId)) ps.push("Lager");
      return ps.join(", ") || "noch nicht zugeordnet";
    },
    /** Erkannten Text als Lieferschein anlegen; eindeutige Lieferscheine werden sofort gebucht. */
    pdfLesen(bytes) { return pdfText(bytes); },
    mailEinordnenFuer(mail) { return E.mailEinordnen(this.db, mail); },
    lieferscheinAusText(text, hinweis = {}) {
      const gelesen = E.lieferscheinLesen(this.db, text, hinweis);
      if (!gelesen.zeilen.length) return null;
      const doppelt = gelesen.nummer && this.db.lieferscheine.find((l) => l.nummer === gelesen.nummer && l.lieferantId === gelesen.lieferantId);
      if (doppelt) { this.melde(`Lieferschein ${gelesen.nummer} ist schon erfasst.`); return doppelt; }
      const l = { id: id(), nummer: gelesen.nummer, datum: gelesen.datum || heute(), lieferantId: gelesen.lieferantId, quelle: hinweis.quelle || "Datei", datei: hinweis.datei || "", betreff: hinweis.betreff || "", mailId: hinweis.mailId || "", eingang: new Date().toISOString(), status: "offen", zeilen: E.zuordnen(this.db, gelesen).map((z) => ({ id: id(), ...z })) };
      this.db.lieferscheine.unshift(l);
      const neu = this.db.lieferscheine[0];
      if (neu.zeilen.every((z) => z.sicher)) this.lieferscheinBuchen(neu, true);
      return neu;
    },
    /** Lieferschein buchen: Bestellzeilen als geliefert vermerken, Ware ins Lager, Verlauf im Projekt. */
    lieferscheinBuchen(l, still = false) {
      if (l.status === "zugeordnet") return;
      const name = `Lieferschein ${l.nummer || this.datum(l.datum)}`;
      const beruehrt = new Set();
      for (const z of l.zeilen) {
        const m = this.material(z.materialId);
        if (!m || !R.zahl(z.menge)) continue;
        let b = this.db.bestellungen.find((x) => x.id === z.bestellungId), bz = b?.zeilen.find((x) => x.id === z.zeileId);
        if (!bz || bz.materialId !== z.materialId || (b.projektId || "") !== (z.projektId || "")) {
          b = null; bz = null;
          for (const x of this.db.bestellungen) {
            if (x.art !== "Bestellung" || (x.projektId || "") !== (z.projektId || "")) continue;
            const q = x.zeilen.find((y) => y.materialId === z.materialId && R.zahl(y.menge) - R.zahl(y.geliefert) > 0.005);
            if (q) { b = x; bz = q; break; }
          }
        }
        z.bestellungId = b?.id || ""; z.zeileId = bz?.id || "";
        if (bz) {
          bz.geliefert = Math.round((R.zahl(bz.geliefert) + R.zahl(z.menge)) * 100) / 100;
          if (b.zeilen.every((y) => R.zahl(y.geliefert) >= R.zahl(y.menge) - 0.005)) { if (b.status !== "geliefert") { b.status = "geliefert"; const p = this.bestProjekt(b); if (p) this.verlauf(p, `Bestellung ${b.nr} vollständig geliefert`); } }
          else if (b.status === "offen") b.status = "bestellt";
        }
        this.buchen(m, R.zahl(z.menge), name);
        if (z.projektId) beruehrt.add(z.projektId);
      }
      l.status = "zugeordnet";
      for (const pid of beruehrt) { const p = this.db.projekte.find((x) => x.id === pid); if (p) this.verlauf(p, `${name} von ${this.lieferantName(l.lieferantId)} eingegangen`); }
      if (!still) this.melde("Lieferschein gebucht.");
    },
    /** Buchung zurücknehmen, damit der Lieferschein korrigiert werden kann. */
    lieferscheinZurueck(l) {
      if (l.status !== "zugeordnet") return;
      for (const z of l.zeilen) {
        const m = this.material(z.materialId);
        if (!m || !R.zahl(z.menge)) continue;
        const b = this.db.bestellungen.find((x) => x.id === z.bestellungId), bz = b?.zeilen.find((x) => x.id === z.zeileId);
        if (bz) { bz.geliefert = Math.max(0, Math.round((R.zahl(bz.geliefert) - R.zahl(z.menge)) * 100) / 100); if (b.status === "geliefert") b.status = "bestellt"; }
        this.buchen(m, -R.zahl(z.menge), `Korrektur Lieferschein ${l.nummer}`);
      }
      l.status = "offen";
    },
    lieferscheinOeffnen(l) { this.dialog = { art: "lieferschein", daten: l }; },
    lieferscheinLoeschen(l) {
      if (!confirm("Diesen Lieferschein löschen?" + (l.status === "zugeordnet" ? " Die Buchung wird zurückgenommen." : ""))) return;
      this.dialog = null;
      this.$nextTick(() => { this.lieferscheinZurueck(l); this.db.lieferscheine = this.db.lieferscheine.filter((x) => x.id !== l.id); });
    },
    lieferscheinZeileNeu(l) { l.zeilen.push({ id: id(), text: "", menge: 1, materialId: "", projektId: "", bestellungId: "", zeileId: "", sicher: false }); },
    lieferscheinProjektWahl(z) {
      // Aufträge, die dieses Material kalkuliert haben, zuerst
      const braucht = (p) => p.positionen.some((pos) => pos.zeilen.some((x) => x.typ === "material" && x.ref === z.materialId));
      const letzter = this.db.status.at(-1);
      return this.db.projekte.filter((p) => p.status !== letzter || p.id === z.projektId).sort((a, b) => Number(braucht(b)) - Number(braucht(a)));
    },

    // ---------- Dateien, Text, Foto ----------
    async postDateien(dateien) {
      this.postStatus.laeuft = true;
      let neu = 0, ohne = [];
      for (const datei of [...dateien]) {
        try {
          const name = datei.name || "Datei", klein = name.toLowerCase();
          let treffer = [];
          if (klein.endsWith(".pdf") || datei.type === "application/pdf") {
            const bytes = new Uint8Array(await datei.arrayBuffer());
            let text = await pdfText(bytes.slice());
            if (text.replace(/\s/g, "").length < 40) text = await this.kiLesen(bytes, "application/pdf");
            treffer = [this.lieferscheinAusText(text || "", { datei: name }) || this.belegAusText(text || "", name)];
          } else if (datei.type.startsWith("image/")) {
            treffer = [this.lieferscheinAusText((await this.kiLesen(new Uint8Array(await datei.arrayBuffer()), datei.type)) || "", { datei: name })];
          } else if (klein.endsWith(".msg")) {
            this.melde("Outlook-Dateien (.msg) lassen sich im Browser nicht lesen. Bitte den PDF-Anhang hineinziehen.");
            continue;
          } else {
            const roh = await datei.text();
            if (klein.endsWith(".eml")) {
              const mail = emlLesen(roh);
              const h = { datei: name, betreff: mail.betreff, absender: mail.absender };
              for (const pdf of mail.pdfs) treffer.push(this.lieferscheinAusText(await pdfText(pdf), h));
              if (!treffer.some(Boolean)) treffer = [this.lieferscheinAusText(mail.text, h)];
            } else treffer = [this.lieferscheinAusText(roh, { datei: name })];
          }
          const ok = treffer.filter(Boolean).length;
          neu += ok;
          if (!ok) ohne.push(name);
        } catch (e) { ohne.push(datei.name || "Datei"); console.warn(e); }
      }
      this.postStatus.laeuft = false;
      this.postMeldung(neu, ohne);
    },
    postMeldung(neu, ohne = []) {
      const offen = this.lieferscheineOffen();
      if (ohne.length) this.melde(`In ${ohne.join(", ")} wurde kein bekanntes Material erkannt.` + (this.db.ki.schluessel ? "" : " Für Scans und Fotos bitte einen KI-Schlüssel hinterlegen."));
      else if (neu) this.melde(offen ? `${neu} Lieferschein(e) gelesen, ${offen} bitte kurz prüfen.` : `${neu} Lieferschein(e) gelesen und automatisch zugeordnet.`);
    },
    postText() {
      const text = this.postStatus.text.trim();
      if (!text) return;
      const l = this.lieferscheinAusText(text, { quelle: "Text" });
      if (l) { this.postStatus.text = ""; this.postStatus.textOffen = false; }
      this.postMeldung(l ? 1 : 0, l ? [] : ["dem Text"]);
    },
    postBeispiel() {
      const p = this.db.projekte.find((x) => this.db.status.indexOf(x.status) >= 2 && x.status !== this.db.status.at(-1) && this.bedarf(x).some((b) => b.bestellen > 0));
      if (!p) return this.melde("Dafür braucht es ein Projekt im Status Auftrag mit Material in der Kalkulation.");
      const k = this.kunde(p.kundeId);
      const lid = this.bedarf(p).find((b) => b.bestellen > 0).material.lieferant;
      const zeilen = this.bedarf(p).filter((b) => b.bestellen > 0 && b.material.lieferant === lid).slice(0, 4).map((b, i) => `${i + 1}  ${b.material.artnr ? b.material.artnr + "  " : ""}${b.material.name}   ${b.platten ? b.platten + " Platten" : this.fmt(b.bestellen).replace(/\./g, "") + " " + (b.material.einheit === "m²" ? "m2" : b.material.einheit)}`);
      this.postStatus.text = [this.lieferantName(lid), `Lieferschein Nr. ${Math.floor(100000 + Math.random() * 899999)}   Datum ${this.datum(heute())}`, `Kommission: ${k ? (k.name || k.firma).split(" ").pop() : ""} ${p.titel}`, "Pos  Artikel   Menge", ...zeilen].join("\n");
      this.postStatus.textOffen = true;
    },
    /** Scan oder Foto mit dem eigenen KI-Schlüssel lesen (nur wenn hinterlegt). */
    async kiLesen(bytes, typ) {
      const ki = this.db.ki;
      if (!ki.schluessel) return "";
      const quelle = { type: "base64", media_type: typ, data: b64(bytes) };
      const antwort = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": ki.schluessel, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
        body: JSON.stringify({ model: ki.modell, max_tokens: 4000, messages: [{ role: "user", content: [typ === "application/pdf" ? { type: "document", source: quelle } : { type: "image", source: quelle }, { type: "text", text: "Dies ist ein Lieferschein. Schreibe den Text vollständig und wörtlich ab: Kopf mit Lieferant, Lieferscheinnummer, Datum, Kommission oder Bestellnummer, danach jede Artikelzeile in einer eigenen Zeile mit Artikelnummer, Bezeichnung, Menge und Einheit. Keine Erklärungen." }] }] }),
      });
      const daten = await antwort.json();
      if (!antwort.ok) throw new Error(daten?.error?.message || antwort.status);
      if (daten.stop_reason === "refusal") return "";
      return (daten.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    },

    // ---------- Microsoft 365 (Anmeldung im Browser, für Outlook und die Teamdatei) ----------
    outlookAdresse() { return adresse(); },
    outlookBereit() { return !!(this.db.outlook.clientId && this.db.outlook.tenantId); },
    /** Wofür dieses Gerät Microsoft braucht: "mail" (Posteingang) und/oder "datei" (Teamdatei). */
    msZwecke() { return this.geraet.ms?.length ? this.geraet.ms : ["mail"]; },
    /** Rechte (scp) der aktuellen Anmeldung; null, wenn sie sich nicht auslesen lassen. */
    msRechte() {
      try {
        const teil = token().zugriff.split(".")[1];
        return String(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(teil.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))).scp || "").split(" ");
      } catch { return null; }
    },
    msToken(zweck) { const t = token(); return !!t && (!zweck || (t.zwecke || ["mail"]).includes(zweck)); },
    outlookRechte(zwecke = this.msZwecke()) {
      const o = this.db.outlook, mail = o.kategorien ? "Mail.ReadWrite" : "Mail.Read";
      return ["openid", "profile", "offline_access", ...(zwecke.includes("mail") ? [mail, ...(o.postfach ? [mail + ".Shared"] : [])] : []), ...(zwecke.includes("datei") ? ["Files.ReadWrite.All"] : []), ...(o.senden && (zwecke.includes("mail") || zwecke.includes("senden")) ? ["Mail.Send"] : [])].join(" ");
    },
    /** still: ohne Rückfrage versuchen (klappt, solange das Gerät bei Microsoft noch angemeldet ist). */
    async outlookAnmelden(zweck = "mail", still = false) {
      const o = this.db.outlook;
      if (!this.outlookBereit()) { this.einstTab = "outlook"; return this.gehe("einstellungen"); }
      if (!(this.geraet.ms || []).includes(zweck)) { this.geraet.ms = [...new Set([...(this.geraet.ms || (token() ? ["mail"] : [])), zweck])]; this.geraetSpeichern(); }
      const pruef = b64url(crypto.getRandomValues(new Uint8Array(48))), status = b64url(crypto.getRandomValues(new Uint8Array(12)));
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pruef))));
      sessionStorage.setItem(PKCE, JSON.stringify({ pruef, status, suche: location.search, zweck, still, ziel: zweck === "mail" ? "#/posteingang" : location.hash }));
      const q = new URLSearchParams({ client_id: o.clientId.trim(), response_type: "code", redirect_uri: adresse(), response_mode: "query", scope: this.outlookRechte(), state: status, code_challenge: challenge, code_challenge_method: "S256" });
      const hinweis = this.geraet.msKonto || this.geraet.msHinweis;
      if (still) q.set("prompt", "none"); else if (!hinweis) q.set("prompt", "select_account");
      if (hinweis) q.set("login_hint", hinweis);
      location.href = `${LOGIN}${encodeURIComponent(o.tenantId.trim())}/oauth2/v2.0/authorize?${q}`;
    },
    async outlookToken(felder) {
      const o = this.db.outlook;
      const antwort = await fetch(`${LOGIN}${encodeURIComponent(o.tenantId.trim())}/oauth2/v2.0/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: o.clientId.trim(), scope: this.outlookRechte(), ...felder }) });
      const d = await antwort.json();
      if (!antwort.ok) throw new Error(d.error_description?.split("\n")[0] || d.error || antwort.status);
      sessionStorage.setItem(TOKEN, JSON.stringify({ zugriff: d.access_token, neu: d.refresh_token || token()?.neu || "", bis: Date.now() + (d.expires_in - 60) * 1000, zwecke: this.msZwecke() }));
      try { // Kontoname merken (nur auf diesem Gerät), damit die nächste Anmeldung ohne Auswahl klappt
        const konto = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(d.id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))).preferred_username;
        if (konto && (konto !== this.geraet.msKonto || this.geraet.msHinweis)) { this.geraet.msKonto = konto; delete this.geraet.msHinweis; this.geraetSpeichern(); }
        this.kontoUebernehmen?.(felder.grant_type === "authorization_code");
      } catch { /* ohne Kontoname geht es auch */ }
      this.postStatus.angemeldet = true;
    },
    /** Beim Start: Rückkehr von der Microsoft-Anmeldung abschließen. */
    async outlookStart() {
      this.postStatus.angemeldet = !!token();
      const q = new URLSearchParams(location.search);
      const merk = JSON.parse(sessionStorage.getItem(PKCE) || "null");
      if (!merk || !(q.get("code") || q.get("error")) || q.get("state") !== merk.status) return;
      // Test-Profile hängen als Parameter an der Adresse; Microsoft leitet ohne sie zurück
      if (merk.suche && !location.search.includes(merk.suche.slice(1))) { location.replace(`${location.pathname}${merk.suche}&${q}`); return new Promise(() => {}); }
      sessionStorage.removeItem(PKCE);
      history.replaceState(null, "", location.pathname + (merk.suche || "") + (merk.ziel || "#/posteingang"));
      this.route();
      const zeige = (text) => { this.postStatus.fehler = text; if (merk.zweck !== "mail" && !merk.still) this.melde("Anmeldung bei Microsoft fehlgeschlagen: " + text); };
      if (q.get("error")) { if (!merk.still) zeige(q.get("error_description")?.split("\n")[0] || q.get("error")); return; }
      try {
        await this.outlookToken({ grant_type: "authorization_code", code: q.get("code"), redirect_uri: adresse(), code_verifier: merk.pruef });
        this.postStatus.fehler = "";
        if (merk.zweck === "mail") await this.outlookAbrufen();
      } catch (e) { zeige(String(e.message || e)); }
    },
    outlookAbmelden() { sessionStorage.removeItem(TOKEN); this.postStatus.angemeldet = false; },
    /** Aufruf bei Microsoft Graph mit gültiger Anmeldung; liefert die rohe Antwort. */
    async graphAntwort(pfad, opt = {}) {
      const weg = (text) => Object.assign(new Error(text), { anmelden: true });
      let t = token();
      if (!t) throw weg("Bitte bei Microsoft anmelden.");
      if (Date.now() > t.bis) {
        if (!t.neu) { this.outlookAbmelden(); throw weg("Die Anmeldung ist abgelaufen. Bitte neu anmelden."); }
        try { await this.outlookToken({ grant_type: "refresh_token", refresh_token: t.neu }); }
        catch (e) { if (navigator.onLine === false || e instanceof TypeError) throw e; this.outlookAbmelden(); throw weg("Die Anmeldung ist abgelaufen. Bitte neu anmelden."); }
        t = token();
      }
      const antwort = await fetch(pfad.startsWith("http") ? pfad : GRAPH + pfad, { ...opt, headers: { authorization: "Bearer " + t.zugriff, ...(opt.body ? { "content-type": "application/json" } : {}), ...(opt.headers || {}) } });
      if (antwort.status === 401) { this.outlookAbmelden(); throw weg("Die Anmeldung ist abgelaufen. Bitte neu anmelden."); }
      return antwort;
    },
    async graph(pfad, opt = {}) {
      const antwort = await this.graphAntwort(pfad, opt);
      const d = antwort.status === 204 ? {} : await antwort.json().catch(() => ({}));
      if (!antwort.ok) throw Object.assign(new Error(d.error?.message || "Microsoft meldet Fehler " + antwort.status), { status: antwort.status, code: d.error?.code });
      return d;
    },
    /** Neue Mails holen, vorsortieren und Lieferscheine darin automatisch lesen. */
    async outlookAbrufen() {
      if (!this.msToken("mail")) return this.outlookAnmelden("mail");
      const o = this.db.outlook, s = this.postStatus;
      const basis = o.postfach.trim() ? `users/${encodeURIComponent(o.postfach.trim())}/` : "me/";
      s.laeuft = true; s.fehler = "";
      let neu = 0, scheine = 0;
      try {
        const d = await this.graph(`${basis}mailFolders/inbox/messages?$top=50&$orderby=receivedDateTime desc&$select=id,subject,from,receivedDateTime,bodyPreview,hasAttachments,webLink`);
        const bekannt = new Set(this.db.post.map((m) => m.id));
        for (const m of (d.value || []).reverse()) {
          if (bekannt.has(m.id)) continue;
          const mail = { id: m.id, von: m.from?.emailAddress?.address || "", vonName: m.from?.emailAddress?.name || "", betreff: m.subject || "(ohne Betreff)", datum: m.receivedDateTime, vorschau: (m.bodyPreview || "").slice(0, 180), anhang: !!m.hasAttachments, link: m.webLink || "", lieferscheinId: "" };
          Object.assign(mail, E.mailEinordnen(this.db, mail));
          if (mail.art === "Lieferschein" || (mail.lieferantId && mail.anhang && mail.art !== "Rechnung")) {
            const h = { quelle: "Outlook", betreff: mail.betreff, absender: mail.von, mailId: m.id };
            let l = null;
            try {
              if (mail.anhang) {
                const a = await this.graph(`${basis}messages/${m.id}/attachments`);
                for (const x of a.value || []) {
                  if (!x.contentBytes || !(/pdf/i.test(x.contentType || "") || /\.pdf$/i.test(x.name || ""))) continue;
                  const bytes = vonB64(x.contentBytes);
                  let text = await pdfText(bytes.slice());
                  if (text.replace(/\s/g, "").length < 40) text = await this.kiLesen(bytes, "application/pdf");
                  l = this.lieferscheinAusText(text, { ...h, datei: x.name }) || l;
                }
              }
              if (!l) { const voll = await this.graph(`${basis}messages/${m.id}?$select=body`, { headers: { Prefer: 'outlook.body-content-type="text"' } }); l = this.lieferscheinAusText(voll.body?.content || "", h); }
            } catch (e) { console.warn(e); }
            if (l) { mail.lieferscheinId = l.id; mail.art = "Lieferschein"; mail.projektId ||= l.zeilen.find((z) => z.projektId)?.projektId || ""; scheine++; }
          }
          if (o.kategorien) this.graph(`${basis}messages/${m.id}`, { method: "PATCH", body: JSON.stringify({ categories: [mail.art] }) }).catch(() => {});
          this.db.post.unshift(mail);
          neu++;
        }
        if (this.db.post.length > 300) this.db.post = this.db.post.slice(0, 300);
        s.zuletzt = new Date().toISOString();
        this.melde(neu ? `${neu} neue E-Mails sortiert${scheine ? `, ${scheine} Lieferschein(e) gelesen` : ""}.` : "Keine neuen E-Mails.");
      } catch (e) { s.fehler = String(e.message || e); }
      s.laeuft = false;
    },
    postArten() { return ["Lieferschein", "Auftragsbestätigung", "Rechnung", "Kunde", "Lieferant", "Sonstiges", "Werbung"].filter((a) => this.db.post.some((m) => m.art === a)); },
    postGefiltert() { const f = this.postStatus.filter; return this.db.post.filter((m) => (f ? m.art === f : m.art !== "Werbung")).slice(0, 100); },
    postZahl(art) { return this.db.post.filter((m) => m.art === art).length; },
    postBezug(m) {
      const p = this.db.projekte.find((x) => x.id === m.projektId), k = this.kunde(m.kundeId);
      return p ? { text: `${p.nr} ${p.titel}`, link: `#/projekt/${p.id}/akte` } : k ? { text: k.name || k.firma, link: `#/kunde/${k.id}` } : null;
    },

    // ---------- Kundenordner ----------
    kundeAkt() { return this.kunde(this.kundeId); },
    kundenordner(k) {
      const f = this.kundeFilter;
      const projekte = this.db.projekte.filter((p) => p.kundeId === k.id).sort((a, b) => String(b.erstellt).localeCompare(String(a.erstellt)));
      const ids = new Set(projekte.filter((p) => !f || p.id === f).map((p) => p.id));
      return {
        projekte,
        gezeigt: projekte.filter((p) => ids.has(p.id)),
        rechnungen: this.db.rechnungen.filter((r) => ids.has(r.projektId)),
        bestellungen: this.db.bestellungen.filter((b) => ids.has(b.projektId)),
        lieferscheine: this.db.lieferscheine.filter((l) => l.zeilen.some((z) => ids.has(z.projektId))),
        termine: this.alleTermine().filter((t) => ids.has(t.projektId)),
        mails: this.db.post.filter((m) => m.kundeId === k.id && (!f || m.projektId === f)),
      };
    },
    kundeUmsatz(k) { return this.db.projekte.filter((p) => p.kundeId === k.id && this.db.status.indexOf(p.status) >= 2).reduce((s, p) => s + this.rech(p).netto, 0); },
    projektFuerKunde(k) { const p = this.projektAnlegen("Neues Projekt"); p.kundeId = k.id; this.gehe("projekt", p.id); },

    // ---------- Suche, Tags, Verknüpfungen ----------
    sucheErgebnis() { return E.suchen(this.db, this.sucheText); },
    sucheStart() { if (this.seite !== "suche") this.gehe("suche"); },
    sucheBeispiel(k) { const p = this.db.projekte.find((x) => x.kundeId); const kd = p && this.kunde(p.kundeId); const n = kd ? (kd.name || kd.firma).split(" ").pop() : "Meier"; return [n, `${n} ${new Date().getFullYear()}`, p ? `${p.titel.split(" ")[0]} ${n}` : "Küche Meier"][k]; },
    typKlasse(typ) { return { Kunde: "users", Projekt: "folder", Rechnung: "receipt", Bestellung: "truck", Muster: "swatch", Lieferschein: "inbox", Beleg: "file", Termin: "calendar", Material: "package" }[typ] || "file"; },
    autoTags(p) { return E.autoTags(this.db, p); },
    tagNeu(p) {
      const t = this.neuerTag.trim().replace(/^#/, "");
      this.neuerTag = "";
      if (!t) return;
      if (!E.alleTags(this.db, p).some((x) => x.toLowerCase() === t.toLowerCase())) p.tags = [...(p.tags || []), t];
    },
    tagWeg(p, t) { p.tags = (p.tags || []).filter((x) => x !== t); },
    tagSuchen(t) { this.sucheText = t; this.gehe("suche"); },
    verknuepfungen(p) { return E.verknuepfungen(this.db, p); },
    verwendetIn(m) { return this.db.projekte.filter((p) => p.positionen.some((pos) => pos.zeilen.some((z) => z.typ === "material" && z.ref === m.id))); },
  };
}
