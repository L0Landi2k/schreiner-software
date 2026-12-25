// Oberfläche „Kunden über den Baufortschritt informieren“ (Rechenkern: kundeninfo.js).
// Werkstatt: im Tagesplan „Foto für Kunden“ → Etappe tippen, Foto machen, ans Büro geben.
// Büro: auf „Heute“ erscheint jede Meldung zur Freigabe; „Ansehen und senden“ öffnet den bekannten Mail-Dialog
// mit Foto im Anhang und dem passenden Textbaustein. Ohne Freigabe im Büro geht nichts raus.
// Nur Methoden, keine Getter. Über await hinweg nur IDs halten (der Teamabgleich ersetzt Datensätze).
import * as K from "./kundeninfo.js";
import * as TB from "./textbausteine.js";

const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const neueId = () => "ku" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function kundenupdates() {
  return {
    // ---------- Einstellungen und Schalter ----------
    kuRegeln() { return K.einstellung(this.db); },
    kuAktiv() { return K.einstellung(this.db).aktiv; },
    kuAn(p) { return K.projektAn(this.db, p); },
    kuSchalten(p, an) {
      p.kundenInfo = { ...(p.kundenInfo || {}), an };
      this.verlauf(p, an ? "Kunden-Updates eingeschaltet" : "Kunden-Updates ausgeschaltet");
    },
    kuEtappen() { return K.einstellung(this.db).etappen; },
    kuEtappe(id) { return K.etappe(this.db, id); },
    kuFotoTipps() { return K.FOTO_TIPPS; },
    /** Etappen-Liste in den Einstellungen bearbeiten: beim ersten Ändern die Startliste als eigene übernehmen. */
    kuEtappenEigen() {
      const r = this.db.regeln.kundenUpdates ||= {};
      if (!Array.isArray(r.etappen) || !r.etappen.length) r.etappen = JSON.parse(JSON.stringify(K.kundenUpdatesStandard().etappen));
      return r.etappen;
    },
    kuEtappeNeu() {
      const l = this.kuEtappenEigen(), fertig = l.findIndex((e) => e.fertig);
      const e = { id: "e" + Date.now().toString(36), name: "Neue Etappe", foto: true, text: "ein kurzer Blick in unsere Werkstatt: " };
      l.splice(fertig < 0 ? l.length : fertig, 0, e);
    },
    kuEtappeWeg(i) {
      const l = this.kuEtappenEigen();
      if (l[i]?.fertig) return this.melde("Die Fertig-Meldung bleibt, sie fragt den Montagetermin an.");
      if (!confirm(`Etappe „${l[i]?.name}“ entfernen?`)) return;
      l.splice(i, 1);
    },
    kuEtappenZurueck() {
      if (!confirm("Etappen und Texte auf die Startwerte zurücksetzen?")) return;
      this.db.regeln.kundenUpdates = { ...this.db.regeln.kundenUpdates, etappen: JSON.parse(JSON.stringify(K.kundenUpdatesStandard().etappen)) };
    },

    // ---------- Listen ----------
    kuVon(p) { return K.updatesVon(this.db, p.id); },
    kuGesendetVon(p) { return K.updatesVon(this.db, p.id).filter((u) => u.status === "gesendet"); },
    /** Für „Heute“ im Büro: Fotos aus der Werkstatt und erreichte Etappen. */
    kuFaellig() { return this.werkstatt() ? [] : K.faellig(this.db, new Date().toISOString()); },
    /** Eigene Vorschläge, die noch beim Büro liegen (für die Werkstatt). */
    kuMeineOffen(p) { const ich = this.ich(); return K.updatesVon(this.db, p.id).filter((u) => u.status === "vorschlag" && (!ich || u.benutzerId === ich.id)); },
    kuText(p, text) {
      const w = TB.werteAus({ db: this.db, projekt: p, kunde: this.kunde(p.kundeId), benutzer: this.ich(), heute: heute() });
      return TB.ersetzen(text || "", w, { zeilenWeg: false }).text;
    },
    kuStatusText(u) {
      if (u.status === "gesendet") return "gesendet " + this.datum(u.gesendet?.am || u.am);
      if (u.status === "verworfen") return "nicht gesendet";
      return "wartet auf Freigabe";
    },

    // ---------- Werkstatt: Foto für den Kunden ----------
    kuFotoStart(p) {
      if (!this.kuAn(p)) return this.melde("Für dieses Projekt sind Kunden-Updates ausgeschaltet.");
      this.dialog = { art: "kuFoto", projektId: p.id, etappe: K.naechsteEtappe(this.db, p)?.id || "", fotos: [], notiz: "", laeuft: false };
    },
    async kuFotoDazu(ev) {
      const d = this.dialog, dateien = [...(ev.target.files || [])];
      ev.target.value = "";
      if (!d || !dateien.length) return;
      d.laeuft = true;
      try { for (const f of dateien) { const ref = await this.fotoAblegen(f); if (this.dialog === d) d.fotos.push(ref); } }
      catch (e) { this.melde("Foto konnte nicht gespeichert werden: " + (e.message || e)); }
      finally { d.laeuft = false; }
    },
    kuFotoAbgeben() {
      const d = this.dialog, p = this.db.projekte.find((x) => x.id === d?.projektId);
      if (!d || !p) return;
      const e = K.etappe(this.db, d.etappe);
      if (!e) return this.melde("Bitte eine Etappe wählen.");
      if (e.foto !== false && !d.fotos.length) return this.melde("Bitte zuerst ein Foto machen.");
      const ich = this.ich();
      const u = K.meldungNeu({ id: neueId(), projektId: p.id, etappeId: e.id, text: K.meldungText(this.db, e.id, d.notiz), fotos: d.fotos, von: ich?.name || "", benutzerId: ich?.id || "", jetzt: new Date().toISOString() });
      this.db.kundenupdates.push(u);
      this.verlauf(p, `Foto für den Kunden: ${e.name}${ich ? " (" + ich.name + ")" : ""}`);
      this.dialog = null;
      // Im Büro direkt weiter zur Freigabe; die Werkstatt ist fertig
      if (this.werkstatt()) this.melde("Danke! Das Büro schaut drüber und schickt es dem Kunden.");
      else this.kuPruefen(u.id);
    },
    kuVorschlagZurueck(u) {
      if (!confirm("Foto zurückziehen? Es geht dann nicht an den Kunden.")) return;
      this.db.kundenupdates = this.db.kundenupdates.filter((x) => x.id !== u.id);
    },

    // ---------- Büro: ansehen, Text anpassen, senden ----------
    /** Meldung zur Freigabe öffnen. id = vorhandene Meldung; sonst neue zu Projekt und Etappe (ohne Foto möglich). */
    kuPruefen(id, projektId = "", etappeId = "") {
      const u = id ? this.db.kundenupdates.find((x) => x.id === id) : null;
      const p = this.db.projekte.find((x) => x.id === (u?.projektId || projektId));
      if (!p) return;
      const et = u?.etappe || etappeId || K.naechsteEtappe(this.db, p)?.id || "";
      this.dialog = { art: "kuPruefen", id: u?.id || "", projektId: p.id, etappe: et, text: this.kuText(p, u?.text || K.meldungText(this.db, et)), fotos: [...(u?.fotos || [])], weg: [], von: u?.von || "", am: u?.am || "", laeuft: false, geaendert: false };
    },
    kuPruefenEtappe(id) {
      const d = this.dialog, p = this.db.projekte.find((x) => x.id === d?.projektId);
      if (!d || !p) return;
      if (d.geaendert && !confirm("Deinen geänderten Text durch den Text der Etappe ersetzen?")) return;
      d.etappe = id;
      const notiz = (this.db.kundenupdates.find((x) => x.id === d.id)?.text || "").split("\n\n").slice(1).join("\n\n");
      d.text = this.kuText(p, K.meldungText(this.db, id, notiz));
      d.geaendert = false;
    },
    kuFotoUmschalten(ref) { const d = this.dialog; d.weg = d.weg.includes(ref) ? d.weg.filter((x) => x !== ref) : [...d.weg, ref]; },
    async kuPruefenFotoDazu(ev) { return this.kuFotoDazu(ev); },
    /** Meldung festhalten (bleibt „wartet“, bis die Mail raus ist) und den Mail-Dialog mit Foto öffnen. */
    async kuSenden() {
      const d = this.dialog;
      if (!d || d.art !== "kuPruefen" || d.laeuft) return;
      const p = this.db.projekte.find((x) => x.id === d.projektId), k = p && this.kunde(p.kundeId);
      if (!p || !k) return this.melde("Dem Projekt ist noch kein Kunde zugeordnet.");
      const e = K.etappe(this.db, d.etappe);
      if (!e) return this.melde("Bitte eine Etappe wählen.");
      const fotos = d.fotos.filter((f) => !d.weg.includes(f));
      const ich = this.ich(), jetzt = new Date().toISOString();
      let u = this.db.kundenupdates.find((x) => x.id === d.id);
      if (!u) { u = K.meldungNeu({ id: neueId(), projektId: p.id, etappeId: e.id, von: ich?.name || "", benutzerId: ich?.id || "", jetzt }); this.db.kundenupdates.push(u); u = this.db.kundenupdates.at(-1); }
      Object.assign(u, { etappe: e.id, text: d.text.trim(), fotos });
      const uid = u.id, pid = p.id;
      // Projektseite für den Kunden nur im Server-Betrieb (der Server zeigt sie unter /fortschritt/<Kennung>)
      let link = "";
      if (this.srv?.aktiv) {
        if (!p.kundenInfo?.token) p.kundenInfo = { ...(p.kundenInfo || {}), token: K.neuesToken() };
        link = K.kundenseiteLink(new URL(".", location.href).href.replace(/\/app\/?$/, ""), p.kundenInfo.token);
      }
      d.laeuft = true;
      try {
        const anh = [];
        for (const [i, f] of fotos.entries()) {
          const blob = await this.fotoBlob(f).catch(() => null);
          if (blob) anh.push({ name: K.fotoName(this.db, e.id, i), blob });
        }
        if (anh.length < fotos.length) this.melde(`${fotos.length - anh.length} Foto${fotos.length - anh.length === 1 ? " ist" : "s sind"} auf diesem Gerät noch nicht da und ${fotos.length - anh.length === 1 ? "fehlt" : "fehlen"} im Anhang.`);
        const p2 = this.db.projekte.find((x) => x.id === pid), k2 = this.kunde(p2.kundeId);
        const u2 = this.db.kundenupdates.find((x) => x.id === uid);
        const extra = K.mailWerte(this.db, p2, u2, heute(), { link });
        this.mailOeffnen({ art: "fortschritt", anlass: e.fertig ? "fertig" : "fortschritt", kunde: k2, projekt: p2, an: k2?.email || "", titel: "E-Mail", extra, kundenUpdateId: uid }, anh);
      } finally { if (this.dialog === d) d.laeuft = false; }
    },
    /** Nach dem Versand (aus versandVermerken): Meldung als gesendet vermerken. */
    kuGesendet(id, wie) {
      const u = this.db.kundenupdates.find((x) => x.id === id);
      if (!u) return;
      Object.assign(u, { status: "gesendet", gesendet: { am: new Date().toISOString(), wie, von: this.ich()?.name || "" } });
      if (this.srv?.aktiv && (u.fotos || []).length) this.kuFotosHoch(id);
    },
    /** Server-Betrieb: Fotos für die Projektseite des Kunden hochladen (erst abgleichen, damit der Server das Update kennt). */
    async kuFotosHoch(id) {
      try {
        await this.serverAbgleich();
        const fotos = [...(this.db.kundenupdates.find((x) => x.id === id)?.fotos || [])];
        for (const [nr, f] of fotos.entries()) {
          const blob = await this.fotoBlob(f).catch(() => null);
          if (!blob) continue;
          const b = new Uint8Array(await blob.arrayBuffer());
          let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
          // Läuft gerade schon ein Abgleich, kennt der Server das Update evtl. noch nicht (409): kurz warten, nochmal
          for (let versuch = 0; ; versuch++) {
            try { await this.serverKundenFoto({ updateId: id, nr, inhalt: btoa(s) }); break; }
            catch (e) { if (e.status !== 409 || versuch >= 3) throw e; await new Promise((ok) => setTimeout(ok, 3000)); await this.serverAbgleich(); }
          }
        }
      } catch (e) { this.melde("Die Fotos für die Projektseite des Kunden sind noch nicht am Server: " + (e.message || e)); }
    },
    /** Nicht senden: Meldung bleibt als „nicht gesendet“ stehen, damit derselbe Vorschlag nicht wiederkommt. */
    kuVerwerfen(id, projektId = "", etappeId = "") {
      let u = id && this.db.kundenupdates.find((x) => x.id === id);
      if (!u) {
        if (!projektId || !etappeId) return;
        u = K.meldungNeu({ id: neueId(), projektId, etappeId, von: this.ich()?.name || "", benutzerId: this.ich()?.id || "", jetzt: new Date().toISOString() });
        this.db.kundenupdates.push(u);
        u = this.db.kundenupdates.at(-1);
      }
      u.status = "verworfen";
      if (this.dialog?.art === "kuPruefen") this.dialog = null;
      this.melde("Wird nicht gesendet.");
    },
  };
}
