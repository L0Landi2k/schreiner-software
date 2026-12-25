// Oberfläche der digitalen Projektmappe: Reiter „Dokumente“, „Unterlagen“ im Tagesplan, abgelegte Belege aus dem
// Versand, Mails in der Akte und „Projekt zuordnen“ im Posteingang. Nur Methoden (keine Getter).
// Rechenlogik in dokumente.js, Dateien über fotos.js (Verweis „pdok:<id>“).
import * as D from "./dokumente.js";

const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const jetztIso = () => new Date().toISOString();
// Bilder werden als JPEG abgelegt: die Endung des Namens zieht mit
const bildName = (name) => D.dateiName(String(name || "Foto").replace(/\.(png|webp|gif|heic|heif|jpe?g|bmp|tiff?)$/i, ""), "image/jpeg");

export function mappe() {
  const laeuft = new Set(); // Belege, die gerade abgelegt werden (zweimal Tippen legt nichts doppelt ab)

  return {
    dokFilter: "", // "" = alle, "@fotos" = Sammelansicht, sonst Art
    dokLaeuft: false,

    // ---------- Liste ----------
    dokBuero() { return !this.werkstatt(); },
    dokArten() { return D.artenWahl(this.db.regeln, this.dokBuero()); },
    dokArtName(a) { return D.artName(this.db.regeln, a); },
    dokAlle(p) { return D.sichtbareDokumente(p, { buero: this.dokBuero() }); },
    dokListe(p) { return D.sichtbareDokumente(p, { buero: this.dokBuero(), art: this.dokFilter.startsWith("@") ? "" : this.dokFilter }); },
    dokFotos(p) { return D.fotoSammlung(this.db, p); },
    /** Chips über der Liste: Alle, je Art mit Einträgen, Fotos aus Aufmaß und Hinweisen. */
    dokFilterWahl(p) {
      const alle = this.dokAlle(p), fotos = this.dokFotos(p).length;
      const w = [{ id: "", name: "Alle", zahl: alle.length }];
      for (const a of D.arten(this.db.regeln)) { const n = alle.filter((d) => d.art === a.id).length; if (n) w.push({ id: a.id, name: a.name, zahl: n }); }
      if (fotos) w.push({ id: "@fotos", name: "Fotos aus dem Projekt", zahl: fotos });
      return w;
    },
    dokIstBild(d) { return D.istBild(d); },
    dokUnter(d) { return D.dokumentUnter(this.db.regeln, d, (z) => this.datum(z)); },
    dokDarf(d) { return D.darfAendern(d, { buero: this.dokBuero(), benutzerId: this.ich()?.id || "" }); },
    dokMaxText() { const mb = Number(this.db.regeln.dokumente?.maxMb) || 0; return "PDF und Bilder" + (mb ? `, je Datei bis ${mb} MB` : ""); },

    // ---------- Hochladen ----------
    /** Dateien aus einem Dateifeld ablegen (auch mehrere; am Handy direkt aus der Kamera). */
    async dokHochladen(p, ev, opt = {}) {
      const dateien = [...(ev.target.files || [])];
      ev.target.value = "";
      if (dateien.length) await this.dokDateienAblegen(p.id, dateien, opt);
    },
    async dokDateienAblegen(projektId, dateien, { art = "", quelle = "upload" } = {}) {
      if (this.dokLaeuft) return 0;
      this.dokLaeuft = true;
      const ich = this.ich(), buero = this.dokBuero(), fehler = [], namen = [];
      let verborgen = false;
      try {
        for (const f of dateien) {
          const pr = D.dateiPruefen(f, this.db.regeln);
          if (!pr.ok) { fehler.push(pr.grund); continue; }
          try {
            const x = await this.pdokAblegen(f, { name: f.name, typ: pr.typ, bild: pr.bild });
            // Nach dem Warten neu holen: der Teamabgleich kann das Projekt ersetzt haben
            const p = this.db.projekte.find((y) => y.id === projektId);
            if (!p) { await this.pdokEntfernen(x.ref); break; }
            let a = art || D.artVorschlag(this.db.regeln, f);
            if (!buero && D.nurBueroFuer(this.db.regeln, a)) a = D.artVorschlag(this.db.regeln, f);
            const d = D.dokumentNeu(this.db.regeln, { id: id(), name: pr.bild ? bildName(f.name) : f.name, typ: x.typ, groesse: x.groesse, art: a, datei: x.ref, wer: ich?.name || "", benutzerId: ich?.id || "", zeit: jetztIso(), quelle, nurBuero: buero ? undefined : false });
            if (!Array.isArray(p.dokumente)) p.dokumente = [];
            p.dokumente.push(d);
            namen.push(d.name); verborgen ||= d.nurBuero;
          } catch (e) { console.warn("Dokument", e); fehler.push(`„${f.name}“ konnte nicht gelesen werden.`); }
        }
      } finally { this.dokLaeuft = false; }
      const p = this.db.projekte.find((y) => y.id === projektId);
      if (p && namen.length) this.verlauf(p, namen.length === 1 ? `Dokument abgelegt: ${namen[0]}` : `${namen.length} Dokumente abgelegt`, { art: "beleg", nurBuero: verborgen });
      if (fehler.length) this.dialog = { art: "hinweis", titel: namen.length ? "Nicht alles wurde abgelegt" : "Nicht abgelegt", text: fehler.join(" ") };
      else if (namen.length) this.melde(namen.length === 1 ? "Abgelegt. Alle am Projekt sehen es jetzt." : `${namen.length} Dateien abgelegt.`);
      return namen.length;
    },

    // ---------- Öffnen, ändern, löschen ----------
    /** Bild groß zeigen, PDF in neuem Tab (Fenster sofort öffnen, sonst sperrt es der Browser nach dem Laden). */
    async dokOeffnen(d) {
      if (D.istBild(d)) return this.fotoZeigen(d.datei);
      const fenster = window.open("", "_blank");
      const blob = await this.pdokBlob(d.datei, String(d.name || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1] || "pdf").catch(() => null);
      if (!blob) { fenster?.close(); return this.melde("Diese Datei liegt nicht auf diesem Gerät und ist gerade nicht erreichbar. Mit Netz noch einmal versuchen."); }
      const url = URL.createObjectURL(new Blob([blob], { type: D.istPdf(d) ? "application/pdf" : "application/octet-stream" }));
      if (fenster && D.istPdf(d)) fenster.location.href = url;
      else { fenster?.close(); const l = document.createElement("a"); l.href = url; l.download = d.name || "Dokument"; document.body.appendChild(l); l.click(); l.remove(); }
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    },
    dokBearbeiten(p, d) {
      if (!this.dokDarf(d)) return this.melde("Dieses Dokument hat " + (d.wer || "jemand anderes") + " abgelegt. Ändern kann es das Büro.");
      this.dialog = { art: "dokument", projektId: p.id, daten: { id: d.id, name: d.name, art: d.art, nurBuero: !!d.nurBuero }, wer: d.wer, zeit: d.zeit, groesse: d.groesse };
    },
    dokDialogArt(art) { const d = this.dialog.daten; d.art = art; if (D.nurBueroFuer(this.db.regeln, art)) d.nurBuero = true; },
    dokZiel() {
      const p = this.db.projekte.find((x) => x.id === this.dialog?.projektId);
      return { p, d: (p?.dokumente || []).find((x) => x.id === this.dialog?.daten?.id) };
    },
    dokSpeichern() {
      const neu = this.dialog.daten, { p, d } = this.dokZiel();
      const name = String(neu.name || "").trim();
      if (!name) return this.melde("Bitte einen Namen eintragen.");
      if (p && d && this.dokDarf(d)) {
        d.name = D.dateiName(name, d.typ); d.art = neu.art;
        if (this.dokBuero()) d.nurBuero = !!neu.nurBuero;
        p.geaendert = { zeit: jetztIso(), wer: this.ich()?.name || "" };
      }
      this.dialog = null;
    },
    dokLoeschen() {
      const { p, d } = this.dokZiel();
      if (!p || !d || !this.dokDarf(d)) { this.dialog = null; return; }
      if (!confirm(`„${d.name}“ löschen?\n\nDas Dokument verschwindet bei allen aus der Projektmappe.`)) return;
      const ref = d.datei;
      p.dokumente = p.dokumente.map((x) => (x.id === d.id ? D.loeschvermerk(x, { wer: this.ich()?.name || "", zeit: jetztIso() }) : x));
      this.verlauf(p, `Dokument gelöscht: ${d.name}`, { art: "beleg", nurBuero: !!d.nurBuero });
      this.pdokEntfernen(ref);
      this.dialog = null;
    },
    /** Tagesplan: die sichtbaren Unterlagen eines Auftrags in einem Fenster. */
    dokUnterlagen(p) { this.dialog = { art: "unterlagen", projektId: p.id }; },
    dokUnterlagenProjekt() { return this.db.projekte.find((x) => x.id === this.dialog?.projektId) || null; },

    // ---------- Gesendete Belege ----------
    /**
     * PDF eines gesendeten (oder heruntergeladenen) Belegs als Dokument am Projekt ablegen: genau diese Datei,
     * je Rechnung bzw. Angebotsfassung einmal. Stört den Versand nie (Fehler nur in der Konsole).
     */
    async dokBelegAblegen(info, blob, fassungId = "") {
      try {
        const ab = D.belegAblage(info, { fassungId }), pid = info?.projekt?.id;
        if (!ab || !blob || laeuft.has(ab.id)) return false;
        if (D.belegLiegtAb(this.db.projekte.find((x) => x.id === pid), ab)) return false;
        laeuft.add(ab.id);
        try {
          const ich = this.ich();
          const x = await this.pdokAblegen(blob, { name: ab.name, typ: "application/pdf" });
          const p = this.db.projekte.find((y) => y.id === pid);
          if (!p || D.belegLiegtAb(p, ab)) { await this.pdokEntfernen(x.ref); return false; }
          if (!Array.isArray(p.dokumente)) p.dokumente = [];
          p.dokumente.push(D.dokumentNeu(this.db.regeln, { id: ab.id, name: ab.name, typ: x.typ, groesse: x.groesse, art: ab.art, datei: x.ref, wer: ich?.name || "", benutzerId: ich?.id || "", zeit: jetztIso(), quelle: "versand", bezug: ab.bezug, nurBuero: ab.nurBuero }));
          return true;
        } finally { laeuft.delete(ab.id); }
      } catch (e) { console.warn("Beleg ablegen", e); return false; }
    },

    // ---------- Mails in der Akte, Zuordnen im Posteingang ----------
    dokMails(p) { return this.werkstatt() ? [] : D.mailsFuer(this.pfDb ? this.pfDb() : this.db, p); },
    mailProjektDialog(m) { this.dialog = { art: "mailProjekt", mailId: m.id, betreff: m.betreff || "", suche: "", ablegen: "" }; },
    mailProjektMail() { return this.db.post.find((x) => x.id === this.dialog?.mailId) || null; },
    mailProjektWahl() { return D.projektWahl(this.db, this.dialog?.suche || "", this.mailProjektMail()?.kundeId || "").slice(0, 40); },
    mailProjektSetzen(projektId) {
      const d = this.dialog, m = this.mailProjektMail();
      const p = projektId ? this.db.projekte.find((x) => x.id === projektId) : null;
      this.dialog = null;
      if (!m || (projektId && !p)) return;
      D.mailZuordnen(m, p, { wer: this.pfWer(), zeit: jetztIso() });
      this.melde(p ? `Zugeordnet: ${p.nr} ${p.titel}. Die Mail steht jetzt in der Akte.` : "Zuordnung aufgehoben.");
      // Kam die Frage vom Knopf „Zum Projekt ablegen“: gleich weitermachen
      const a = p && d.ablegen ? (m.anhaenge || []).find((x) => x.id === d.ablegen) : null;
      if (a) this.anhangZumProjekt(m, a);
    },
    /** Ob dieser Anhang als Dokument taugt (PDF oder Bild, nicht eingebettet). */
    anhangAblegbar(a) { const t = D.typVon(a?.name, a?.typ); return !!a && !a.inline && (t === "application/pdf" || /^image\/(jpeg|png|webp|gif)$/.test(t)); },
    anhangAbgelegt(m, a) { const p = this.db.projekte.find((x) => x.id === m.projektId); return !!p && (p.dokumente || []).some((d) => d.bezug === `mail:${m.id}:${a.id}` && !d.geloescht); },
    /** Anhang einer Mail mit einem Tipp als Dokument zum Projekt der Mail legen (ohne Projekt: erst zuordnen). */
    async anhangZumProjekt(m, a) {
      const mailId = m.id, projektId = m.projektId, bezug = `mail:${m.id}:${a.id}`;
      if (!projektId || !this.db.projekte.some((x) => x.id === projektId)) { this.mailProjektDialog(m); this.dialog.ablegen = a.id; return; }
      if (laeuft.has(bezug)) return;
      const typ = D.typVon(a.name, a.typ), bild = /^image\//.test(typ);
      laeuft.add(bezug);
      try {
        const bytes = await this.anhangBytes(m, a).catch(() => null);
        if (!bytes) return this.melde(m.quelle === "Outlook" ? "Anhang nicht verfügbar. Bitte bei Microsoft anmelden." : "Dieser Anhang liegt nicht auf diesem Gerät.");
        const pr = D.dateiPruefen({ name: a.name, typ, size: bytes.length }, this.db.regeln);
        if (!pr.ok) return this.melde(pr.grund);
        const x = await this.pdokAblegen(new Blob([bytes], { type: typ }), { name: a.name, typ, bild });
        const p = this.db.projekte.find((y) => y.id === projektId), ich = this.ich();
        if (!p || (p.dokumente || []).some((d) => d.bezug === bezug)) { await this.pdokEntfernen(x.ref); return; }
        const mail = this.db.post.find((y) => y.id === mailId);
        const d = D.dokumentNeu(this.db.regeln, { id: id(), name: bild ? bildName(a.name) : a.name, typ: x.typ, groesse: x.groesse, art: D.anhangArt(this.db.regeln, mail, a), datei: x.ref, wer: ich?.name || "", benutzerId: ich?.id || "", zeit: jetztIso(), quelle: "mail", bezug });
        if (!Array.isArray(p.dokumente)) p.dokumente = [];
        p.dokumente.push(d);
        this.verlauf(p, `Dokument aus Mail abgelegt: ${d.name}`, { art: "beleg", nurBuero: d.nurBuero });
        if (mail) (mail.nachweis ||= []).push({ zeit: jetztIso(), wer: this.pfWer(), was: `Anhang „${a.name}“ zum Projekt ${p.nr} abgelegt` });
        this.melde(`Abgelegt bei ${p.nr} ${p.titel}${d.nurBuero ? " (nur Büro)" : ""}.`);
      } catch (e) { console.warn("Anhang ablegen", e); this.melde("Der Anhang konnte nicht abgelegt werden."); }
      finally { laeuft.delete(bezug); }
    },

    // ---------- Einstellungen ----------
    dokArtNeu() { const r = this.db.regeln.dokumente; r.arten = [...(r.arten || []), { id: "art-" + id(), name: "Neue Art", nurBuero: false }]; },
    dokArtWeg(a) {
      const n = this.db.projekte.reduce((s, p) => s + (p.dokumente || []).filter((d) => d.art === a.id && !d.geloescht).length, 0);
      if (!confirm(`Art „${a.name}“ entfernen?` + (n ? `\n\n${n} ${n === 1 ? "Dokument steht" : "Dokumente stehen"} danach unter „Sonstiges“.` : ""))) return;
      const r = this.db.regeln.dokumente;
      r.arten = r.arten.filter((x) => x.id !== a.id);
    },
    dokArtenStartwerte() {
      const r = this.db.regeln.dokumente, da = new Set((r.arten || []).map((a) => a.id));
      const fehlt = D.dokumenteStandard().arten.filter((a) => !da.has(a.id));
      if (!fehlt.length) return this.melde("Die Vorschläge sind alle noch da.");
      r.arten = [...(r.arten || []), ...fehlt];
    },
  };
}
