// Belege als PDF erzeugen und direkt versenden: über Outlook (Microsoft Graph, Recht Mail.Send),
// über das Postfach am Server (SMTP), als Entwurf, über „Teilen“ am Handy oder als fertige Mail-Datei (.eml).
// Text und Betreff kommen aus den Textbausteinen (textbausteine.js).
// Nur Methoden, keine Getter.
import { pdfAusPapier } from "./pdf.js";
import * as TB from "./textbausteine.js";

const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const bytesB64 = (b) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
function outlookBereitText(o, guid) {
  if (!o.clientId.trim() || !o.tenantId.trim()) return "Anwendungs-ID und Verzeichnis-ID fehlen noch (kommen von der IT).";
  if (!guid.test(o.clientId.trim())) return "Die Anwendungs-ID hat nicht das übliche Format (8-4-4-4-12 Zeichen).";
  return "Beide Kennungen sind eingetragen.";
}
const dateiname = (t) => t.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "_").slice(0, 80) + ".pdf";

export function versand() {
  let tbFeld = null; // zuletzt fokussiertes Feld im Baustein-Editor (kein reaktiver Zustand)
  return {
    pdfLaeuft: false,
    tbAktiv: "",
    // ---------- Textbausteine verwalten (Einstellungen) ----------
    tbWahl() { return this.db.textbausteine.find((b) => b.id === this.tbAktiv) || this.db.textbausteine[0] || null; },
    tbAnlaesse() { return TB.ANLAESSE; },
    tbAnlassName(a) { return TB.ANLAESSE.find((x) => x.id === a)?.name || "Allgemein"; },
    tbPlatzhalter() { return TB.PLATZHALTER; },
    tbFokus(el) { tbFeld = el; },
    tbNeu() {
      const b = { id: "tb-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), anlass: "allgemein", name: "Neuer Baustein", betreff: "{betreff}", text: "{anrede}\n\n\n\n{unterschrift}" };
      this.db.textbausteine.push(b);
      this.tbAktiv = b.id;
    },
    tbLoeschen(b) {
      if (!confirm(`Textbaustein „${b.name}“ löschen?`)) return;
      this.db.textbausteine = this.db.textbausteine.filter((x) => x.id !== b.id);
      this.tbAktiv = "";
    },
    tbStandardZurueck() {
      const da = new Set(this.db.textbausteine.map((b) => b.id));
      const fehlt = TB.textbausteineStandard().filter((b) => !da.has(b.id));
      this.db.textbausteine.push(...fehlt);
      this.melde(fehlt.length ? `${fehlt.length} Standard-Baustein${fehlt.length === 1 ? "" : "e"} ergänzt.` : "Alle Standard-Bausteine sind da. Eigene Änderungen bleiben unberührt.");
    },
    /** Platzhalter an der Cursorstelle im zuletzt benutzten Feld (Betreff oder Text) einfügen. */
    tbEinfuegen(b, ph) {
      const el = tbFeld && document.contains(tbFeld) ? tbFeld : document.querySelector(".tb-text");
      const feld = el?.tagName === "INPUT" ? "betreff" : "text";
      const wert = b[feld] || "", start = el?.selectionStart ?? wert.length, ende = el?.selectionEnd ?? wert.length;
      const einsatz = "{" + ph + "}";
      b[feld] = wert.slice(0, start) + einsatz + wert.slice(ende);
      this.$nextTick(() => { if (el) { el.focus(); el.setSelectionRange(start + einsatz.length, start + einsatz.length); } });
    },
    tbBeispiel() {
      const p = [...this.db.projekte].reverse().find((x) => x.kundeId && this.kunde(x.kundeId) && x.angebotNr);
      if (p) return { projekt: p, kunde: this.kunde(p.kundeId), betrag: this.rech(p).brutto, gueltigBis: this.gueltigBis(p), beleg: "Angebot " + p.angebotNr };
      return { kunde: { anrede: "Herr", name: "Thomas Müller" }, projekt: { id: "x", nr: "K-2026-001", titel: "Einbauschrank Flur", angebotNr: "A-2026-001", angebotDatum: heute() }, betrag: 4760, beleg: "Angebot A-2026-001", termin: { datum: heute(), zeit: "09:00", art: "Aufmaß" } };
    },
    tbBeispielName() { const x = this.tbBeispiel(); return (x.kunde?.name || x.kunde?.firma || "Beispielkunde") + (x.projekt?.titel ? ", " + x.projekt.titel : ""); },
    tbVorschau(b) {
      void this.dbStand;
      const x = this.tbBeispiel();
      return TB.bausteinFuellen(b, { db: this.db, ...x, benutzer: this.ich(), heute: heute() });
    },

    msTest: null,

    /** Was gerade in der Druckansicht steht: Art, Titel, Empfänger und Bezug für den Textbaustein. */
    belegInfo() {
      const d = this.druck || {};
      if (d.art === "angebot") {
        const p = this.druckProjekt, k = this.kunde(p?.kundeId);
        const titel = `${d.nachtrag ? "Nachtragsangebot" : "Angebot"} ${p.angebotNr}${d.nachtrag ? "-N" : ""}`;
        return { art: "angebot", anlass: "angebot", projekt: p, kunde: k, titel, an: k?.email || "", betrag: this.rech(p).brutto, gueltigBis: this.gueltigBis(p) };
      }
      if (d.art === "rechnung") {
        const r = this.druckRechnung(), p = this.db.projekte.find((x) => x.id === r.projektId), k = r.kunde || this.kunde(p?.kundeId);
        return { art: "rechnung", anlass: "rechnung", rechnung: r, projekt: p, kunde: k, titel: `${r.art} ${r.nr}`, an: k?.email || "" };
      }
      if (d.art === "abnahme") {
        const p = this.druckAbnahme(), k = this.kunde(p?.kundeId);
        return { art: "abnahme", anlass: "abnahme", projekt: p, kunde: k, titel: `Abnahmeprotokoll ${p.nr}`, an: k?.email || "" };
      }
      const b = this.druckBestellung;
      if (b) {
        const l = this.lieferant(b.lieferantId), f = this.db.firma;
        const titel = `${b.art === "Muster" ? "Musteranfrage" : "Bestellung"} ${b.nr}`;
        const text = (this.db.texte[b.art === "Muster" ? "muster" : "bestellung"] || "") + "\n\n" + this.db.texte.gruss + "\n" + (this.ich()?.name ? this.ich().name + "\n" : "") + f.name;
        return { art: "bestellung", bestellung: b, titel, an: l?.email || "", betreff: titel, text };
      }
      return { art: "", titel: "Beleg", an: "" };
    },
    /** Werte für die Platzhalter aus dem Vorgang. */
    mailKontext(info) {
      return { db: this.db, kunde: info.kunde || null, projekt: info.projekt || null, rechnung: info.rechnung || null, termin: info.termin || null, mail: info.mail || null, benutzer: this.ich(), beleg: info.titel && info.art !== "mail" ? info.titel : "", betrag: info.betrag, gueltigBis: info.gueltigBis || "", heute: heute() };
    },
    /** Baustein in den offenen Mail-Dialog übernehmen (ersetzt Betreff und Text). */
    mailBaustein(bid, fragen = true) {
      const d = this.dialog;
      if (!d || d.art !== "versand") return;
      const b = this.db.textbausteine.find((x) => x.id === bid);
      if (!b) return;
      if (fragen && d.geaendert && !confirm("Deinen geänderten Text durch den Baustein ersetzen?")) { d.bausteinId = d.bausteinIdVorher; return; }
      const m = TB.bausteinFuellen(b, this.mailKontext(d.info));
      Object.assign(d, { bausteinId: bid, bausteinIdVorher: bid, betreff: m.betreff, text: m.text, fehlt: m.fehlt, unbekannt: m.unbekannt, geaendert: false });
    },
    mailBausteine() { return TB.bausteineFuer(this.db.textbausteine, this.dialog?.info?.anlass || "allgemein"); },
    /**
     * Mail-Dialog öffnen. info: { art, anlass, titel, an, kunde, projekt, rechnung, termin, mail, betrag }
     * anhaenge: [{ name, blob }]. Bestellungen bringen ihren Text selbst mit (kein Kunden-Baustein).
     */
    mailOeffnen(info, anhaenge = []) {
      this.dialog = { art: "versand", info, an: info.an || "", betreff: info.betreff || "", text: info.text || "", anhaenge, bausteinId: "", bausteinIdVorher: "", fehlt: [], unbekannt: [], geaendert: false, laeuft: false, weg: "" };
      if (info.art !== "bestellung") {
        const b = TB.bausteinFuer(this.db.textbausteine, info.anlass || "allgemein");
        if (b) this.mailBaustein(b.id, false);
      }
    },
    /** PDF aus der gerade geöffneten Druckansicht. */
    async pdfAusDruck() {
      await this.$nextTick();
      const papier = document.querySelector(".druckansicht .papier");
      if (!papier) throw new Error("Druckansicht nicht bereit");
      await Promise.all([...papier.querySelectorAll("img")].map((i) => (i.complete ? null : i.decode().catch(() => null))));
      const info = this.belegInfo();
      const blob = await pdfAusPapier(papier, { titel: info.titel });
      return { blob, name: dateiname(info.titel), info };
    },
    async pdfHerunterladen(blob, name) {
      if (blob) return this.dateiLaden(blob, name);
      if (this.pdfLaeuft) return;
      this.pdfLaeuft = true;
      try {
        const x = await this.pdfAusDruck();
        this.dateiLaden(x.blob, x.name);
      } catch (e) { this.melde("PDF konnte nicht erzeugt werden: " + (e.message || e)); }
      finally { this.pdfLaeuft = false; }
    },
    dateiLaden(blob, name) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    },
    /** Versand-Dialog für den Beleg in der Druckansicht: fertige Mail mit Text aus dem Baustein und PDF im Anhang. */
    async versandStart() {
      if (this.pdfLaeuft) return;
      this.pdfLaeuft = true;
      try {
        const { blob, name, info } = await this.pdfAusDruck();
        this.mailOeffnen(info, [{ name, blob, beleg: true }]);
      } catch (e) { this.melde("PDF konnte nicht erzeugt werden: " + (e.message || e)); }
      finally { this.pdfLaeuft = false; }
    },
    /** Aus dem Projekt heraus: Angebot öffnen und gleich den Versand vorbereiten. */
    async angebotPerMail(p) { this.dialog = null; this.angebotZeigen(p); await this.versandStart(); },
    /** Mail an den Kunden ohne Beleg (Nachfassen, Auftragsbestätigung, Termin, frei). */
    kundeMailen({ kunde, projekt, anlass = "allgemein", termin = null } = {}) {
      const k = kunde || this.kunde(projekt?.kundeId);
      this.mailOeffnen({ art: anlass, anlass, kunde: k, projekt: projekt || null, termin, an: k?.email || "", titel: "E-Mail", betrag: projekt ? this.rech(projekt).brutto : undefined, gueltigBis: projekt?.angebotNr ? this.gueltigBis(projekt) : "" });
    },
    terminBestaetigen(t) {
      const p = this.db.projekte.find((x) => x.id === t.projektId);
      if (!p) return this.melde("Der Termin gehört zu keinem Projekt; ohne Kunde gibt es keine Bestätigung.");
      this.kundeMailen({ projekt: p, anlass: "termin", termin: t });
    },
    terminSpeichernBestaetigen() {
      const d = this.dialog, t = { ...d.daten, art: d.montage ? "Montage" : d.daten.art };
      this.terminSpeichern();
      if (!this.dialog) this.terminBestaetigen(t);
    },
    /** Antwort auf eine Mail im Posteingang. */
    mailAntworten(m) {
      const k = this.kunde(m.kundeId), p = this.db.projekte.find((x) => x.id === m.projektId) || null;
      const anlass = m.klasse === "reklamation" ? "reklamation" : m.klasse === "kundenanfrage" ? "anfrage" : "allgemein";
      this.mailOeffnen({ art: "mail", anlass, kunde: k || { name: m.vonName || "" }, projekt: p, mail: m, an: m.von || k?.email || "", titel: "Antwort" });
    },
    mailAnhangDazu(ev) {
      const d = this.dialog;
      for (const f of ev.target.files || []) d.anhaenge.push({ name: f.name, blob: f });
      ev.target.value = "";
    },
    mailGroesse() { return (this.dialog?.anhaenge || []).reduce((s, a) => s + (a.blob?.size || 0), 0); },
    kannOutlookSenden() { return this.outlookBereit() && !!this.db.outlook.senden; },
    kannPdfTeilen() {
      try { return typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([new Blob(["x"])], "x.pdf", { type: "application/pdf" })] }); } catch { return false; }
    },
    /** Postfach am Server, das senden kann (Server-Betrieb mit IMAP/SMTP). */
    sendePostfach() { return (this.srv?.aktiv && (this.srv.sendePostfaecher || [])[0]) || null; },
    /**
     * Wege, die hier gehen, der wichtigste zuerst:
     * outlook (Mail.Send), server (SMTP am Server), entwurf/serverEntwurf (im Postfach ablegen),
     * teilen (Handy), eml (Mail-Datei mit Anhang fürs Mail-Programm), mailto (nur Text).
     */
    mailWege() {
      const d = this.dialog, anh = (d?.anhaenge || []).length > 0, w = [];
      const pf = this.sendePostfach();
      if (this.kannOutlookSenden()) w.push({ id: "outlook", name: "Senden", hilfe: "über Outlook" });
      else if (pf) w.push({ id: "server", name: "Senden", hilfe: "über " + pf.name });
      if (this.outlookBereit() && this.db.outlook.entwuerfe) w.push({ id: "entwurf", name: "Als Entwurf in Outlook", hilfe: "liegt dann in Outlook unter Entwürfe" });
      else if (pf) w.push({ id: "serverEntwurf", name: "Als Entwurf ins Postfach", hilfe: "liegt dann im Postfach unter Entwürfe" });
      // Mit Anhang: am Handy „Teilen“ (Mail-App mit PDF), am PC eine fertige Mail-Datei (Outlook öffnet sie als neue Mail).
      // Ohne Anhang reicht mailto: das Mail-Programm öffnet sich mit Empfänger, Betreff und Text.
      if (anh && this.kannPdfTeilen()) w.push({ id: "teilen", name: "Teilen", hilfe: "Mail-App mit Anhang" });
      else if (anh) w.push({ id: "eml", name: "Im E-Mail-Programm öffnen", hilfe: "fertige Mail mit Anhang als Datei" });
      else w.push({ id: "mailto", name: "Im E-Mail-Programm öffnen", hilfe: "neue Mail mit Empfänger, Betreff und Text" });
      return w;
    },
    async mailAbschicken(weg) {
      const d = this.dialog;
      if (!d || d.art !== "versand" || d.laeuft) return;
      const { gueltig: an, ungueltig } = TB.adressenTeilen(d.an);
      if (ungueltig.length) return this.melde(`Diese Adresse stimmt nicht: ${ungueltig.join(", ")}`);
      if (["outlook", "server"].includes(weg) && !an.length) return this.melde("Bitte eine E-Mail-Adresse eintragen.");
      const rest = (d.unbekannt || []).filter((x) => d.text.includes(`{${x}}`) || d.betreff.includes(`{${x}}`));
      if (rest.length && !confirm(`Im Text steht noch ${rest.map((x) => "{" + x + "}").join(", ")}. Trotzdem weiter?`)) return;
      const groesse = this.mailGroesse();
      // Microsoft nimmt Anhänge auf diesem Weg nur bis etwa 3 MB an
      if (["outlook", "entwurf"].includes(weg) && groesse > 2.8e6) return this.melde("Die Anhänge sind für den direkten Weg zu groß (über 2,8 MB, meist wegen vieler Fotos). Bitte „Im E-Mail-Programm öffnen“ nehmen.");
      d.laeuft = true; d.weg = weg;
      const m = d.info.mail;
      try {
        const anhaenge = await Promise.all(d.anhaenge.map(async (a) => ({ name: a.name, typ: a.blob.type || "application/pdf", bytes: new Uint8Array(await a.blob.arrayBuffer()) })));
        let wie = "";
        if (weg === "outlook" || weg === "entwurf") {
          const rechte = this.msRechte() || [];
          const noetig = weg === "outlook" ? "Mail.Send" : "Mail.ReadWrite";
          if (!this.msToken("senden") && !rechte.includes(noetig)) { this.melde("Einmal bei Microsoft anmelden, danach erneut drücken."); return this.outlookAnmelden("senden"); }
          const nachricht = {
            subject: d.betreff, body: { contentType: "Text", content: d.text },
            toRecipients: an.map((a) => ({ emailAddress: { address: a } })),
            attachments: anhaenge.map((a) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: a.name, contentType: a.typ, contentBytes: bytesB64(a.bytes) })),
          };
          // Antwort auf eine Outlook-Mail ohne Anhang: echte Antwort im selben Verlauf (Outlook hängt das Zitat an)
          const echteAntwort = m && m.quelle === "Outlook" && m.id && !this.db.outlook.postfach.trim() && !anhaenge.length;
          const kopf = { headers: { Prefer: 'IdType="ImmutableId"' } };
          if (weg === "outlook") {
            if (echteAntwort) await this.graph(`me/messages/${encodeURIComponent(m.id)}/reply`, { method: "POST", ...kopf, body: JSON.stringify({ message: { toRecipients: nachricht.toRecipients }, comment: d.text }) });
            else await this.graph("me/sendMail", { method: "POST", body: JSON.stringify({ message: nachricht, saveToSentItems: true }) });
            wie = "per Outlook an " + an.join(", ");
            this.melde(`Gesendet an ${an.join(", ")}. Die Mail liegt in Outlook unter „Gesendete Elemente“.`);
          } else {
            let e;
            if (m && m.quelle === "Outlook" && m.id && !this.db.outlook.postfach.trim()) {
              e = await this.graph(`me/messages/${encodeURIComponent(m.id)}/createReply`, { method: "POST", ...kopf, body: JSON.stringify({ message: { toRecipients: nachricht.toRecipients }, comment: d.text }) });
              for (const a of nachricht.attachments) await this.graph(`me/messages/${encodeURIComponent(e.id)}/attachments`, { method: "POST", ...kopf, body: JSON.stringify(a) });
            } else e = await this.graph("me/messages", { method: "POST", body: JSON.stringify(nachricht) });
            if (e?.webLink) window.open(e.webLink, "_blank", "noopener");
            this.melde("Entwurf liegt in Outlook unter „Entwürfe“. Dort noch einmal ansehen und senden.");
            this.dialog = null;
            return;
          }
        } else if (weg === "server" || weg === "serverEntwurf") {
          const pf = this.sendePostfach();
          const r = await this.serverMailSenden({ postfach: pf.id, an, betreff: d.betreff, text: d.text, entwurf: weg === "serverEntwurf", inReplyTo: m?.mid || "", anhaenge: anhaenge.map((a) => ({ name: a.name, typ: a.typ, inhalt: bytesB64(a.bytes) })) });
          if (weg === "serverEntwurf") { this.melde(r.text || "Entwurf liegt im Postfach unter „Entwürfe“."); this.dialog = null; return; }
          wie = `über ${pf.name} an ${an.join(", ")}`;
          this.melde(r.text || `Gesendet an ${an.join(", ")}.`);
        } else if (weg === "teilen") {
          await navigator.share({ files: d.anhaenge.map((a) => new File([a.blob], a.name, { type: a.blob.type || "application/pdf" })), title: d.betreff, text: d.text });
          wie = "über Teilen";
        } else if (weg === "eml") {
          const ich = this.ich();
          const eml = TB.emlBauen({ von: this.db.outlook.postfach?.trim() || ich?.email || this.db.firma.email || "", vonName: this.db.firma.name, an, betreff: d.betreff, text: d.text, anhaenge, inReplyTo: m?.mid || "", entwurf: true });
          this.dateiLaden(new Blob([eml], { type: "message/rfc822" }), dateiname((d.betreff || "E-Mail").replace(/:\s*/g, " ")).replace(/\.pdf$/, ".eml"));
          this.melde("Die Mail-Datei ist heruntergeladen. Öffnen: Outlook zeigt sie als neue Mail mit Anhang, bereit zum Senden.");
          wie = "als Mail-Datei";
        } else {
          location.href = `mailto:${encodeURIComponent(an.join(","))}?subject=${encodeURIComponent(d.betreff)}&body=${encodeURIComponent(d.text)}`;
          wie = "per E-Mail-Programm";
        }
        this.versandVermerken(d.info, wie, weg);
      } catch (e) {
        if (e.name === "AbortError") return; // Teilen abgebrochen
        this.melde(e.status === 403 ? (weg === "entwurf" ? "Microsoft erlaubt keine Entwürfe. Die IT muss das Recht „Mail.ReadWrite“ freigeben." : "Microsoft erlaubt das Senden nicht. Die IT muss das Recht „Mail.Send“ freigeben.") : "Senden fehlgeschlagen: " + (e.message || e));
        if (e.anmelden) this.outlookAnmelden("senden");
      } finally { if (this.dialog === d) { d.laeuft = false; d.weg = ""; } }
    },
    versandAbschicken(weg) { return this.mailAbschicken(weg === "mail" ? "eml" : weg); },
    // ---------- Microsoft 365 selbst prüfen ----------
    async msPruefen() {
      const erg = [];
      const schritt = (name, ok, text) => erg.push({ name, ok, text });
      this.msTest = { laeuft: true, erg };
      const o = this.db.outlook, guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      try {
        schritt("Kennungen eingetragen", guid.test(o.clientId.trim()) && (guid.test(o.tenantId.trim()) || /\./.test(o.tenantId)), outlookBereitText(o, guid));
        if (!this.outlookBereit()) return;
        if (!this.msToken()) { schritt("Anmeldung bei Microsoft", false, "Noch nicht angemeldet. „Bei Microsoft anmelden“ drücken und den Test danach wiederholen."); return; }
        try { const me = await this.graph("me?$select=displayName,userPrincipalName"); schritt("Anmeldung bei Microsoft", true, `Angemeldet als ${me.displayName || ""} (${me.userPrincipalName || this.geraet.msKonto || ""}).`); }
        catch (e) { schritt("Anmeldung bei Microsoft", false, String(e.message || e)); return; }
        const rechte = this.msRechte();
        const noetig = [["Files.ReadWrite.All", "Teamdatei und Fotos"], [o.kategorien ? "Mail.ReadWrite" : "Mail.Read", "Posteingang"], ...(o.senden ? [["Mail.Send", "Mails direkt senden"]] : []), ...(o.entwuerfe && !o.kategorien ? [["Mail.ReadWrite", "Entwürfe in Outlook"]] : [])];
        if (rechte) for (const [r, wofuer] of noetig) schritt(`Recht ${r}`, rechte.includes(r) || (r === "Mail.Read" && rechte.includes("Mail.ReadWrite")), rechte.includes(r) ? `Freigegeben (${wofuer}).` : `Fehlt in dieser Anmeldung (${wofuer}). Entweder hat die IT es nicht freigegeben, oder dieses Gerät hat sich ohne diesen Zweck angemeldet: einmal die passende Funktion benutzen, dann wird es angefragt.`);
        else schritt("Rechte", null, "Die Rechte lassen sich aus der Anmeldung nicht auslesen; die folgenden Schritte zeigen, was geht.");
        try { const box = await this.graph(`${o.postfach.trim() ? "users/" + encodeURIComponent(o.postfach.trim()) + "/" : "me/"}mailFolders/inbox?$select=totalItemCount,unreadItemCount`); schritt("Posteingang lesen", true, `${box.totalItemCount} Mails, davon ${box.unreadItemCount} ungelesen.`); }
        catch (e) { schritt("Posteingang lesen", false, e.status === 403 ? "Kein Zugriff (Recht Mail.Read bzw. Zugriff aufs gemeinsame Postfach fehlt)." : String(e.message || e)); }
        const c = this.geraet.cloud;
        if (!c) schritt("Teamdatei", null, "Dieses Gerät ist noch mit keiner Teamdatei über Microsoft 365 verbunden (Einstellungen, Daten).");
        else {
          try {
            const m = await this.graph(`drives/${c.drive}/items/${c.id}?select=id,name,size,lastModifiedDateTime,@microsoft.graph.downloadUrl`);
            schritt("Teamdatei", true, `${m.name}, ${Math.round((m.size || 0) / 1024)} KB, zuletzt geändert ${new Date(m.lastModifiedDateTime).toLocaleString("de-DE")}.`);
            schritt("Download der Teamdatei", true, m["@microsoft.graph.downloadUrl"] ? "Über die kurzlebige Download-Adresse." : "Ohne Download-Adresse, über die Anmeldung (Ersatzweg).");
          } catch (e) { schritt("Teamdatei", false, e.status === 403 ? "Kein Zugriff auf die Teamdatei. Freigabe in OneDrive prüfen." : String(e.message || e)); }
          try {
            const ordner = await this.fotoOrdner();
            if (!ordner) schritt("Ordner für Fotos", false, "Der Ordner der Teamdatei ist nicht erreichbar. Im Büro den Ordner „Schreiner-Plattform“ statt nur der Datei teilen.");
            else { const f = await this.graph(`${ordner}/children?$select=name,folder&$top=50`); const fo = (f.value || []).find((x) => x.name === "Fotos"); schritt("Ordner für Fotos", true, fo ? `Ordner „Fotos“ mit ${fo.folder?.childCount ?? "?"} Fotos.` : "Erreichbar; der Ordner „Fotos“ entsteht beim ersten Foto."); }
          } catch (e) { schritt("Ordner für Fotos", false, e.status === 403 || e.status === 404 ? "Kein Zugriff auf den Ordner der Teamdatei. Im Büro den Ordner „Schreiner-Plattform“ (nicht nur die Datei) für den Betrieb freigeben und dieses Gerät über den neuen Link verbinden. Bis dahin bleiben Fotos nur auf diesem Gerät." : String(e.message || e)); }
          const offen = await this.fotosOffen().catch(() => 0);
          if (offen) schritt("Fotos dieses Geräts", null, `${offen} Foto${offen === 1 ? " wartet" : "s warten"} noch auf das Hochladen und ${offen === 1 ? "liegt" : "liegen"} bisher nur auf diesem Gerät.`);
        }
      } finally { this.msTest.laeuft = false; }
    },
    async msTestKopieren() {
      const t = (this.msTest?.erg || []).map((e) => `${e.ok === true ? "OK" : e.ok === false ? "FEHLER" : "HINWEIS"} – ${e.name}: ${e.text}`).join("\n");
      try { await navigator.clipboard.writeText("Verbindungstest Microsoft 365, " + new Date().toLocaleString("de-DE") + "\n" + t); this.melde("Ergebnis kopiert."); } catch { this.melde("Kopieren nicht möglich."); }
    },
    /** Nach dem Versand: Angebot → Wiedervorlage, Rechnung → versendet, Antwort → beantwortet, Verlauf im Projekt. */
    versandVermerken(info, wie, weg) {
      const p = info.projekt, sicher = ["outlook", "server"].includes(weg);
      this.dialog = null;
      if (info.art === "angebot" && p && !this.druck?.nachtrag) { this.druck = null; this.angebotAlsGesendet(p); return; }
      if (info.art === "nachfassen" && p?.angebotInfo) { this.nachgefasstVermerken(p, "per E-Mail"); return; }
      if (info.art === "rechnung" && info.rechnung && !info.rechnung.versendet) info.rechnung.versendet = heute();
      if (info.art === "mail" && info.mail) {
        const m = info.mail, zeit = new Date().toISOString();
        if (sicher) m.antwort = { ...(m.antwort || {}), am: m.antwort?.am || zeit, wie: "mail" };
        (m.nachweis ||= []).push({ zeit, wer: this.ich()?.name || "Gerät", was: sicher ? `beantwortet ${wie}` : `Antwort vorbereitet ${wie} (als beantwortet markieren, sobald sie raus ist)` });
      }
      if (p) this.verlauf(p, `${info.art === "mail" ? "Antwort" : info.titel === "E-Mail" ? (TB.ANLAESSE.find((a) => a.id === info.anlass)?.name || "E-Mail") : info.titel} ${sicher ? "gesendet" : "vorbereitet"} ${wie}`);
    },
  };
}
