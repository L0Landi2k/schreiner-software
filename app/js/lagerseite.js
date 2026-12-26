// Oberfläche fürs Lager: Material entnehmen und zurückgeben (im Projekt, im Tagesplan, per Scan), Lage je Material
// (Bestand, reserviert, frei, unterwegs), Lagerbuch, Bestandskorrektur mit Grund, Inventur, Etiketten mit QR.
// Nur Methoden (keine Getter). Rechenlogik in lager.js und rechnen.js (lagerZuteilung).
import * as R from "./rechnen.js";
import * as L from "./lager.js";

const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const heute = () => L.ortsTag(new Date());
const herunterladen = (name, inhalt, typ) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([inhalt], { type: typ }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

export function lagerseite() {
  // Lage aller Materialien je Datenstand einmal rechnen (die Tabelle fragt je Zeile); nach jeder Buchung neu
  let merk = null;
  let kamera = null; // { stream, takt }
  const qr = new Map();

  return {
    lg: { ansicht: "material", filter: { von: "", bis: "", art: "", projektId: "" } },
    lgScan: null, // { ziel, code, fehler, treffer, kamera }

    // ---------- Lage ----------
    lgLagen() {
      const stand = this.dbStand, roh = window.Alpine?.raw ? window.Alpine.raw(this.db) : this.db;
      if (!merk || merk.stand !== stand || merk.db !== roh || merk.buch !== roh.lagerbuch?.[0]) merk = { stand, db: roh, buch: roh.lagerbuch?.[0], lagen: L.lagerLage(roh) };
      return merk.lagen;
    },
    lgLage(m) { return this.lgLagen().get(m.id) || L.materialLage(this.db, m); },
    lgNichtEntnommen(p) { return R.reserviertLager(this.db, p) ? L.nichtEntnommen(this.db, p) : []; },
    /** Für den Auftrag entnommenes Material, das nicht in der Kalkulation steht. */
    lgZusatzVon(p) { return p?.entnommen && p.entnahme ? L.entnahmeZeilen(this.db, p).filter((z) => z.zusatz) : []; },
    lgMengeText(n, m) { return this.fmt(n) + " " + (m?.einheit || ""); },
    lgProjekt(pid) { return this.db.projekte.find((p) => p.id === pid) || null; },
    /** Aufträge, auf die gebucht werden kann: beauftragt und nicht abgeschlossen, zuletzt gewählter zuerst. */
    lgProjekte() {
      const zuletzt = this.geraet.lgProjekt;
      return this.db.projekte.filter((p) => R.reserviertLager(this.db, p)).sort((a, b) => Number(b.id === zuletzt) - Number(a.id === zuletzt) || String(b.nr).localeCompare(String(a.nr)));
    },

    // ---------- Material entnehmen / zurückgeben ----------
    lgEntnahmeOeffnen(p, modus = "entnahme") {
      this.geraet.lgProjekt = p.id; this.geraetSpeichern();
      this.dialog = { art: "lgEntnahme", projektId: p.id, modus, mengen: {}, zusatz: [], suche: "", grund: "", warnung: null };
    },
    lgZeilen() {
      const d = this.dialog, p = this.lgProjekt(d?.projektId);
      if (!p) return [];
      const zeilen = L.entnahmeZeilen(this.db, p);
      if (d.modus === "rueckgabe") return zeilen.filter((z) => z.entnommen > 0);
      const da = new Set(zeilen.map((z) => z.material.id));
      for (const mid of d.zusatz) { const m = this.material(mid); if (m && !da.has(mid)) zeilen.push({ material: m, soll: 0, entnommen: 0, rest: 0, bestand: R.zahl(m.bestand), bereit: 0, zusatz: true }); }
      return zeilen;
    },
    lgZeileText(z) {
      const e = z.material.einheit;
      if (this.dialog?.modus === "rueckgabe") return `entnommen ${this.fmt(z.entnommen)} ${e}`;
      return (z.zusatz ? "Zusatz" + (z.entnommen ? ` · schon ${this.fmt(z.entnommen)}` : "") : `Soll ${this.fmt(z.soll)} · entnommen ${this.fmt(z.entnommen)}`) + ` · Lager ${this.fmt(z.bestand)} ${e}`;
    },
    lgMenge(z) { return R.zahl(this.dialog.mengen[z.material.id]); },
    lgMengeSetzen(z, wert) {
      let n = Math.max(0, Math.round(R.zahl(wert) * 100) / 100);
      if (this.dialog.modus === "rueckgabe") n = Math.min(n, z.entnommen);
      this.dialog.mengen[z.material.id] = n;
      this.dialog.warnung = null;
    },
    lgSchritt(z, richtung) { this.lgMengeSetzen(z, this.lgMenge(z) + richtung); },
    lgRestSetzen(z) { this.lgMengeSetzen(z, this.dialog.modus === "rueckgabe" ? z.entnommen : z.rest); },
    lgGewaehlt() { return this.lgZeilen().filter((z) => this.lgMenge(z) > 0); },
    lgRestZahl() { return this.lgZeilen().filter((z) => !z.zusatz && Math.min(z.rest, z.bestand) > 0).length; },
    /** Alles, was noch fehlt und im Lager liegt, in einem Schritt ausbuchen. */
    lgAllesRestliche() {
      const p = this.lgProjekt(this.dialog.projektId);
      const posten = this.lgZeilen().filter((z) => !z.zusatz && Math.min(z.rest, z.bestand) > 0).map((z) => ({ material: z.material, menge: Math.round(Math.min(z.rest, z.bestand) * 100) / 100 }));
      if (!posten.length) return this.melde("Im Lager liegt nichts mehr für diesen Auftrag.");
      this.dialog = null;
      this.lgEntnahmeBuchen(p, posten);
    },
    lgZusatzTreffer() {
      const q = (this.dialog?.suche || "").trim().toLowerCase();
      if (q.length < 2) return [];
      const da = new Set(this.lgZeilen().map((z) => z.material.id));
      return this.db.materialien.filter((m) => !da.has(m.id) && [m.name, m.artnr, m.ean].join(" ").toLowerCase().includes(q)).slice(0, 6);
    },
    lgZusatzHinzu(m, menge = 1) {
      const d = this.dialog;
      if (!d.zusatz.includes(m.id)) d.zusatz.push(m.id);
      d.mengen[m.id] = R.zahl(d.mengen[m.id]) + menge;
      d.suche = "";
    },
    /** Knopf „Buchen“: Reicht der Bestand nicht, erst warnen; „Trotzdem buchen“ vermerkt „Bestand prüfen“ am Material. */
    lgBuchenKlick(trotzdem = false) {
      const d = this.dialog, p = this.lgProjekt(d.projektId), rueck = d.modus === "rueckgabe";
      const posten = this.lgGewaehlt().map((z) => ({ material: z.material, menge: this.lgMenge(z), bestand: z.bestand }));
      if (!p || !posten.length) return this.melde(rueck ? "Bitte eine Menge eintragen, die zurück ins Lager geht." : "Bitte eine Menge eintragen.");
      if (rueck && !d.grund.trim()) return this.melde("Bitte kurz den Grund der Rückgabe eintragen.");
      const knapp = rueck ? [] : posten.filter((x) => x.menge > x.bestand + 0.004);
      if (knapp.length && !trotzdem) { d.warnung = knapp.map((x) => ({ name: x.material.name, text: `${this.fmt(x.menge)} ${x.material.einheit} gewählt, im Bestand ${this.fmt(x.bestand)} ${x.material.einheit}` })); return; }
      this.dialog = null;
      this.lgEntnahmeBuchen(p, posten, { rueckgabe: rueck, grund: d.grund.trim() });
    },
    /**
     * Posten [{ material, menge }] für einen Auftrag buchen: Lagerbuch je Material, Mengen am Auftrag, ein Eintrag im
     * Verlauf (ohne Beträge, die Werkstatt sieht ihn).
     */
    lgEntnahmeBuchen(p, posten, { rueckgabe = false, grund = "" } = {}) {
      const ich = this.ich?.(), teile = [];
      let pruefen = 0;
      for (const x of posten) {
        const e = L.entnahmeBuchen(this.db, p, x.material, rueckgabe ? -x.menge : x.menge, { grund, wer: ich?.name || "", benutzerId: ich?.id || "", id: "lb" + id() });
        if (!e) continue;
        if (e.fehl) pruefen++;
        teile.push(`${this.fmt(Math.abs(e.menge))} ${x.material.einheit} ${x.material.name}`);
      }
      merk = null;
      if (!teile.length) return;
      if (!this.srv?.aktiv && this.db.lagerbuch.length > 500) this.db.lagerbuch.length = 500;
      const liste = teile.slice(0, 4).join(", ") + (teile.length > 4 ? ` und ${teile.length - 4} weitere` : "");
      this.verlauf(p, rueckgabe ? `Ins Lager zurückgegeben${grund ? ` (${grund})` : ""}: ${liste}` : `Aus dem Lager entnommen: ${liste}`);
      this.geraet.lgProjekt = p.id; this.geraetSpeichern();
      this.melde(`${teile.length} ${teile.length === 1 ? "Material" : "Materialien"} ${rueckgabe ? "zurück ins Lager gebucht" : "aus dem Lager ausgebucht"}.` + (pruefen ? " Der Bestand stimmte nicht: bitte prüfen." : ""));
    },

    // ---------- Scannen (Kamera, wo der Browser Codes lesen kann, sonst Eingabe) ----------
    lgKameraKann() { return "BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia; },
    /** ziel: "lager" (Entnahme auf einen Auftrag), "entnahme" (Zeile im offenen Fenster), "inventur" (Zählzeile). */
    lgScanStart(ziel = "lager") {
      this.lgScan = { ziel, code: "", fehler: "", treffer: [], kamera: false };
      this.$nextTick(() => { this.lgKameraStart(); document.querySelector(".lg-scan input")?.focus(); });
    },
    async lgKameraStart() {
      if (!this.lgKameraKann() || kamera) return;
      try {
        const kann = await window.BarcodeDetector.getSupportedFormats();
        const formate = ["qr_code", "ean_13", "ean_8", "code_128", "code_39", "upc_a", "itf"].filter((f) => kann.includes(f));
        if (!formate.length) return;
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        const video = document.querySelector(".lg-scan video");
        if (!this.lgScan || !video) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = stream;
        await video.play().catch(() => {});
        const leser = new window.BarcodeDetector({ formats: formate });
        let beschaeftigt = false, zuletzt = "";
        const takt = setInterval(async () => {
          if (beschaeftigt || !this.lgScan || video.readyState < 2) return;
          beschaeftigt = true;
          try { const c = (await leser.detect(video))[0]?.rawValue; if (c && c !== zuletzt) { zuletzt = c; this.lgScanSuchen(c); } } catch { /* Bild noch nicht bereit */ }
          beschaeftigt = false;
        }, 300);
        kamera = { stream, takt };
        this.lgScan.kamera = true;
      } catch { if (this.lgScan) this.lgScan.fehler = "Kamera nicht verfügbar. Bitte die Nummer eintippen."; }
    },
    lgScanStop() {
      if (kamera) { clearInterval(kamera.takt); kamera.stream.getTracks().forEach((t) => t.stop()); kamera = null; }
      this.lgScan = null;
    },
    lgScanSuchen(code = this.lgScan?.code) {
      const s = this.lgScan;
      if (!s || !String(code || "").trim()) return;
      const treffer = L.scanTreffer(this.db, code);
      s.treffer = []; s.fehler = "";
      if (!treffer.length) { s.fehler = `Kein Material mit „${String(code).trim().slice(0, 40)}“ gefunden (Etikett, EAN oder Artikelnummer).`; return; }
      if (treffer.length > 1) { s.treffer = treffer; return; }
      this.lgScanGefunden(treffer[0]);
    },
    lgScanGefunden(m) {
      const ziel = this.lgScan?.ziel;
      this.lgScanStop();
      if (ziel === "entnahme" && this.dialog?.art === "lgEntnahme") {
        const z = this.lgZeilen().find((x) => x.material.id === m.id);
        if (z) this.lgSchritt(z, 1); else this.lgZusatzHinzu(m);
        return this.$nextTick(() => document.querySelector(`.dialog [data-lg="${CSS.escape(m.id)}"] input`)?.focus());
      }
      if (ziel === "inventur") {
        if (!L.inventurMaterial(this.db).some((x) => x.id === m.id)) return this.melde(`„${m.name}“ steht nicht auf der Zählliste (kein Lagermaterial).`);
        return this.$nextTick(() => { const el = document.querySelector(`[data-inv="${CSS.escape(m.id)}"] input`); el?.scrollIntoView({ block: "center" }); el?.focus(); el?.select(); });
      }
      const pid = this.lgProjekte()[0]?.id === this.geraet.lgProjekt ? this.geraet.lgProjekt : "";
      this.dialog = { art: "lgSchnell", materialId: m.id, menge: 1, projektId: pid, warnung: false };
    },
    lgSchnellMaterial() { return this.material(this.dialog?.materialId); },
    lgSchnellBuchen(trotzdem = false) {
      const d = this.dialog, m = this.lgSchnellMaterial(), p = this.lgProjekt(d.projektId), menge = Math.round(R.zahl(d.menge) * 100) / 100;
      if (!m || menge <= 0) return this.melde("Bitte eine Menge eintragen.");
      if (!p) return this.melde("Bitte den Auftrag wählen.");
      if (menge > R.zahl(m.bestand) + 0.004 && !trotzdem) { d.warnung = true; return; }
      this.dialog = null;
      this.lgEntnahmeBuchen(p, [{ material: m, menge }]);
    },

    // ---------- Material im Lager: Lage, Bewegungen, Korrektur ----------
    lgMaterialOeffnen(m) { this.dialog = { art: "lgMaterial", materialId: m.id, korr: null }; },
    lgMaterial() { return this.material(this.dialog?.materialId); },
    lgBewegungen(materialId) { void this.dbStand; return L.bewegungen(this.db, { materialId }).slice(0, 60); },
    lgBuch() { void this.dbStand; return L.bewegungen(this.db, this.lg.filter).slice(0, 400); },
    lgBuchProjekte() { const ids = new Set(L.bewegungen(this.db).map((e) => e.projektId).filter(Boolean)); return this.db.projekte.filter((p) => ids.has(p.id)); },
    lgArten() { return L.ARTEN; },
    lgArtName(a) { return L.artName(a); },
    lgArtKlasse(a) { return { zugang: "ok", entnahme: "info", rueckgabe: "ok", korrektur: "warn", inventur: "warn" }[a] || ""; },
    lgBezug(e) { const p = this.lgProjekt(e.projektId); return p ? `${p.nr} ${p.titel}` : (e.grund || ""); },
    lgZeit(e) { const d = new Date(e.datum); return isNaN(d) ? "" : d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }) + (String(e.datum).length > 10 ? ", " + d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : ""); },
    lgKorrekturStart() { const m = this.lgMaterial(); this.dialog.korr = { neu: R.zahl(m.bestand), grund: "" }; },
    /** Bestand von Hand richtigstellen: nur mit Grund, als „Korrektur“ im Lagerbuch. */
    lgKorrigieren() {
      const d = this.dialog, m = this.lgMaterial(), k = d.korr;
      if (this.werkstatt()) return this.melde("Den Bestand korrigiert das Büro.");
      const neu = Math.round(R.zahl(k.neu) * 100) / 100;
      if (k.neu === "" || neu < 0) return this.melde("Bitte den richtigen Bestand eintragen.");
      if (!k.grund.trim()) return this.melde("Bitte den Grund der Korrektur eintragen.");
      if (neu === R.zahl(m.bestand)) { if (m.bestandPruefen) m.bestandPruefen = ""; d.korr = null; return this.melde("Bestand bestätigt."); }
      this.buchen(m, neu - R.zahl(m.bestand), "Korrektur: " + k.grund.trim(), { art: "korrektur" });
      merk = null;
      d.korr = null;
      this.melde(`Bestand korrigiert auf ${this.fmt(m.bestand)} ${m.einheit}.`);
    },

    // ---------- Inventur ----------
    lgInv() { return L.laufendeInventur(this.db); },
    lgInvAlt() { return this.db.inventuren.filter((i) => i.status !== "laeuft").sort((a, b) => String(b.ende || b.start).localeCompare(String(a.ende || a.start))); },
    lgInvStart() {
      if (this.werkstatt()) return this.melde("Die Inventur startet das Büro.");
      if (this.lgInv()) return;
      this.db.inventuren.push(L.inventurNeu({ id: id(), zeit: new Date().toISOString(), wer: this.ich()?.name || "" }));
      this.lg.ansicht = "inventur";
      this.melde("Inventur gestartet. Gezählt werden kann auf allen Geräten gleichzeitig.");
    },
    lgInvZeilen(inv = this.lgInv()) { return inv ? L.inventurZeilen(this.db, inv) : []; },
    /** Zählliste in Gruppen nach Materialart. */
    lgInvGruppen() {
      const g = new Map();
      for (const z of this.lgInvZeilen()) (g.get(z.art || "Sonstiges") || g.set(z.art || "Sonstiges", []).get(z.art || "Sonstiges")).push(z);
      return [...g.entries()].map(([art, zeilen]) => ({ art, zeilen }));
    },
    lgInvStand() { const inv = this.lgInv(); return inv ? L.inventurFortschritt(this.db, inv) : { gezaehlt: 0, gesamt: 0 }; },
    lgInvSetzen(z, wert) { const inv = this.lgInv(); if (inv) L.inventurZaehlen(inv, z.material, wert === "" ? "" : R.zahl(wert), { wer: this.ich()?.name || "" }); },
    lgInvSchritt(z, richtung) { this.lgInvSetzen(z, Math.max(0, (z.gezaehlt ? z.menge : z.buch) + richtung)); },
    lgInvWieBestand(z) { this.lgInvSetzen(z, z.buch); },
    lgInvPruefen() { const inv = this.lgInv(); if (inv) this.dialog = { art: "lgInventur", id: inv.id }; },
    lgInvDialog() { return this.db.inventuren.find((i) => i.id === this.dialog?.id) || null; },
    lgInvDiff(inv) { return inv ? L.inventurZeilen(this.db, inv).filter((z) => z.gezaehlt && Math.abs(z.diff) > 0.004) : []; },
    lgInvSumme(inv) { return inv ? L.inventurSumme(this.db, inv) : { gezaehlt: 0, differenzen: 0, saldo: 0, mehr: 0, weniger: 0 }; },
    lgInvPreis(inv, z) { return inv.status === "laeuft" ? R.zahl(z.material?.preis) : R.zahl(z.preis); },
    lgInvAbschliessen() {
      const inv = this.lgInvDialog();
      if (!inv || inv.status !== "laeuft") return;
      if (this.werkstatt()) return this.melde("Die Inventur schließt das Büro ab.");
      const ich = this.ich();
      L.inventurAbschliessen(this.db, inv, { wer: ich?.name || "", benutzerId: ich?.id || "" });
      merk = null;
      if (!this.srv?.aktiv && this.db.lagerbuch.length > 500) this.db.lagerbuch.length = 500;
      const s = this.lgInvSumme(inv);
      this.melde(`Inventur abgeschlossen: ${s.differenzen} ${s.differenzen === 1 ? "Differenz" : "Differenzen"} gebucht.`);
    },
    lgInvVerwerfen() {
      const inv = this.lgInv();
      if (!inv || this.werkstatt() || !confirm("Laufende Inventur verwerfen? Die gezählten Mengen gehen verloren, der Bestand bleibt unverändert.")) return;
      this.db.inventuren = this.db.inventuren.filter((i) => i.id !== inv.id);
    },
    lgInvZeigen(inv) { this.dialog = { art: "lgInventur", id: inv.id }; },
    lgInvDruck(inv) { this.dialog = null; this.druck = { art: "inventur", id: inv.id }; },
    lgInvCsv(inv) {
      const q = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
      herunterladen(`inventur_${L.ortsTag(inv.ende || inv.start)}.csv`, "\ufeff" + L.inventurTabelle(this.db, inv, !this.werkstatt()).map((r) => r.map(q).join(";")).join("\r\n"), "text/csv;charset=utf-8");
    },
    druckInventur() { return this.druck?.art === "inventur" ? this.db.inventuren.find((i) => i.id === this.druck.id) || null : null; },

    // ---------- Etiketten ----------
    lgEtiketten(liste) {
      const ids = liste.map((m) => m.id);
      if (!ids.length) return this.melde("Kein Material gewählt.");
      this.dialog = null;
      this.druck = { art: "etiketten", ids };
    },
    druckEtiketten() { return this.druck?.art === "etiketten" ? this.druck.ids.map((i) => this.material(i)).filter(Boolean) : []; },
    /** Druckansichten des Lagers: ohne Briefkopf, ohne PDF und Mail. */
    // Druckansichten ohne PDF/Mail-Knöpfe (nur Drucken): Etiketten, Inventur, Zugangszettel
    lgDruck() { return ["etiketten", "inventur", "zugang"].includes(this.druck?.art); },
    qrText(text) { // QR-Code als SVG-Pfad für beliebigen Text (z. B. Server-Adresse auf dem Zugangszettel)
      if (!qr.has(text)) { try { qr.set(text, L.qrPfad(L.qrMatrix(text))); } catch { qr.set(text, { d: "", groesse: 1 }); } }
      return qr.get(text);
    },
    lgQr(m) {
      const code = L.etikettCode(m);
      if (!qr.has(code)) { try { qr.set(code, L.qrPfad(L.qrMatrix(code))); } catch { qr.set(code, { d: "", groesse: 1 }); } }
      return qr.get(code);
    },
    lgHeute() { return heute(); },
  };
}
