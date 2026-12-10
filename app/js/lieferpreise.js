// Oberfläche für Preisdaten der Lieferanten: je Lieferant eine Preisquelle (Datei oder Link, Format,
// Rhythmus), Prüfen vor dem Übernehmen, Protokoll, Preisverlauf und „aus dem Katalog als Material anlegen“.
// Nur Methoden (keine Getter). Regeln und Formate in preise.js.
import * as P from "./preise.js";
import { isoTag } from "./ablauf.js";
import { tabelleLesen } from "./tabelle.js";

const heute = () => isoTag(new Date());
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// Der eingelesene Katalog kann zehntausende Artikel haben: bewusst außerhalb der reaktiven Daten halten.
let KATALOG = null;

/** Datei als Text lesen; Datanorm und ältere CSV kommen oft als Windows-1252 oder DOS-Codepage 850. */
async function dateiText(datei) {
  const bytes = new Uint8Array(await datei.arrayBuffer());
  const utf = new TextDecoder("utf-8").decode(bytes);
  if (!utf.includes("�")) return utf;
  try { const cp = new TextDecoder("ibm850").decode(bytes); if (/[äöüÄÖÜß]/.test(cp) && !/[ÃÂ]/.test(cp)) return cp; } catch { /* Codepage nicht verfügbar */ }
  return new TextDecoder("windows-1252").decode(bytes);
}

export function lieferpreise() {
  return {
    preisImport: null, // { quelleId, lieferantId, datei, format, version, ersteller, zeilen, ohneMaterial, fehlend, artikelAnzahl, auswahl, suche, kopf, spalten, fehler, art }

    preisquelle(lieferantId) { return this.db.preisquellen.find((q) => q.lieferantId === lieferantId) || null; },
    preisquelleSicher(lieferantId) {
      let q = this.preisquelle(lieferantId);
      if (!q) {
        this.db.preisquellen.push({ id: id(), lieferantId, format: "auto", url: "", rhythmusTage: 7, preisart: "netto", rabatt: 0, rabattgruppen: {}, zuordnung: {}, datanormVersion: 0, letzterAbruf: "", aktiv: true, hinweis: "" });
        q = this.db.preisquellen.at(-1);
      }
      return q;
    },
    preiseFaellig() {
      const h = heute();
      // nur Lieferanten, bei denen Material mit Artikelnummer gepflegt ist – sonst gibt es nichts abzugleichen
      return this.db.preisquellen.filter((q) => P.preisquelleFaellig(q, h) && this.lieferant(q.lieferantId) && this.preisMitNummer(q.lieferantId) > 0);
    },
    preisAlter(q) {
      if (!q?.letzterAbruf) return "noch nie aktualisiert";
      const tage = Math.round((new Date(heute() + "T12:00:00") - new Date(q.letzterAbruf.slice(0, 10) + "T12:00:00")) / 864e5);
      return tage <= 0 ? "heute aktualisiert" : tage === 1 ? "gestern aktualisiert" : `vor ${tage} Tagen aktualisiert`;
    },
    preisMaterialAnzahl(lieferantId) { return this.db.materialien.filter((m) => m.lieferant === lieferantId).length; },
    preisMitNummer(lieferantId) { return this.db.materialien.filter((m) => m.lieferant === lieferantId && (m.artnr || m.ean)).length; },
    preiseOeffnen() { this.einstTab = "lieferanten"; this.gehe("einstellungen"); },

    async preisDatei(lieferantId, ev) {
      const datei = ev.target.files[0];
      ev.target.value = "";
      if (!datei) return;
      try {
        const bytes = new Uint8Array(await datei.slice(0, 2).arrayBuffer());
        if (bytes[0] === 0x50 && bytes[1] === 0x4b) this.preisLesen(lieferantId, { zeilen: await tabelleLesen(datei), dateiname: datei.name });
        else this.preisLesen(lieferantId, { text: await dateiText(datei), dateiname: datei.name });
      } catch (e) { this.melde("Datei nicht lesbar: " + String(e.message || e).slice(0, 100)); }
    },
    async preisVonLink(lieferantId) {
      const q = this.preisquelle(lieferantId);
      if (!q?.url) return this.melde("Für diesen Lieferanten ist noch kein Link zur Preisdatei eingetragen.");
      try {
        const antwort = await fetch(q.url, { cache: "no-store" });
        if (!antwort.ok) throw new Error("HTTP " + antwort.status);
        const typ = antwort.headers.get("content-type") || "";
        if (/spreadsheet|zip/.test(typ)) this.preisLesen(lieferantId, { zeilen: await tabelleLesen(new File([await antwort.blob()], "preise.xlsx")), dateiname: q.url });
        else this.preisLesen(lieferantId, { text: await antwort.text(), dateiname: q.url });
      } catch {
        // Fast alle Lieferanten sperren den Abruf aus fremden Webseiten (CORS) oder verlangen eine Anmeldung.
        this.melde("Der Lieferant lässt den Abruf direkt aus dem Browser nicht zu. Die Datei öffnet sich im neuen Fenster: herunterladen und hier einlesen. Automatisch geht es mit der Server-Version.");
        window.open(q.url, "_blank", "noopener");
      }
    },

    /** Datei/Antwort lesen, abgleichen und den Prüfdialog öffnen. */
    preisLesen(lieferantId, { text = "", zeilen = null, dateiname = "" }) {
      const q = this.preisquelleSicher(lieferantId);
      const liste = P.preislisteLesen({ text, zeilen, dateiname, format: "auto", quelle: q }); // Format am Inhalt erkennen
      KATALOG = { liste, text, zeilen }; // CSV wird bei geänderter Spaltenzuordnung aus Text bzw. Zeilen neu gelesen
      this.preisImport = { quelleId: q.id, lieferantId, datei: String(dateiname).split(/[\\/]/).pop().slice(0, 80), suche: "", art: this.db.materialarten[0] || "", ...this.preisAuswerten(lieferantId, liste) };
      this.dialog = { art: "preisimport" };
    },
    preisAuswerten(lieferantId, liste) {
      const q = this.preisquelle(lieferantId) || {};
      const ab = P.preisabgleich(this.db, lieferantId, liste, q, Number(this.db.werte.preisPruefenAb) || 15);
      const auswahl = {};
      for (const z of ab.zeilen) auswahl[z.materialId] = z.status === "geaendert";
      return {
        format: liste.format, version: liste.version, ersteller: liste.ersteller, fehler: liste.fehler.slice(0, 5),
        kopf: liste.kopf || [], spalten: liste.spalten || {},
        zeilen: ab.zeilen.sort((a, b) => ["pruefen", "geaendert", "geloescht", "gleich"].indexOf(a.status) - ["pruefen", "geaendert", "geloescht", "gleich"].indexOf(b.status)),
        ohneMaterial: ab.ohneMaterial.length, fehlend: ab.fehlend.map((m) => ({ id: m.id, name: m.name, artnr: m.artnr })), artikelAnzahl: ab.artikelAnzahl, auswahl,
      };
    },
    /** Spaltenzuordnung (CSV/Excel) im Dialog geändert: neu lesen und abgleichen. */
    preisSpalte(feld, ueberschrift) {
      const pi = this.preisImport, q = this.preisquelle(pi.lieferantId);
      if (!KATALOG || !q) return;
      q.zuordnung = { ...(q.zuordnung || {}), [feld]: ueberschrift };
      const liste = P.preislisteLesen({ text: KATALOG.text, zeilen: KATALOG.zeilen, format: "csv", quelle: q });
      KATALOG.liste = liste;
      Object.assign(pi, this.preisAuswerten(pi.lieferantId, liste));
    },
    preisNeuRechnen() {
      const pi = this.preisImport;
      if (pi && KATALOG) Object.assign(pi, this.preisAuswerten(pi.lieferantId, KATALOG.liste));
    },
    preisZeilen(status) { return (this.preisImport?.zeilen || []).filter((z) => !status || z.status === status); },
    preisGewaehlt() { const pi = this.preisImport; return pi ? pi.zeilen.filter((z) => pi.auswahl[z.materialId] && z.neu !== null).length : 0; },
    preisAlleWaehlen(an) { for (const z of this.preisImport.zeilen) if (z.neu !== null && z.status !== "gleich") this.preisImport.auswahl[z.materialId] = an; },

    preisUebernehmen() {
      const pi = this.preisImport, q = this.preisquelle(pi.lieferantId);
      const gewaehlt = pi.zeilen.filter((z) => pi.auswahl[z.materialId] && z.neu !== null && z.status !== "gleich");
      const quelleText = `${{ datanorm: "Datanorm", bmecat: "BMEcat", csv: "Preisliste", json: "Schnittstelle" }[pi.format] || "Preisliste"} ${this.lieferantName(pi.lieferantId)}`.trim();
      const fertig = P.preiseUebernehmen(this.db, gewaehlt, { datum: heute(), quelle: quelleText, verlaufMax: Number(this.db.werte.preisVerlaufAnzahl) || 12 });
      const prot = P.abrufProtokoll({ id: id(), quelle: q, lieferantId: pi.lieferantId, datum: new Date().toISOString(), person: this.ich()?.name, datei: pi.datei, abgleich: { zeilen: pi.zeilen, ohneMaterial: { length: pi.ohneMaterial }, artikelAnzahl: pi.artikelAnzahl }, uebernommen: fertig });
      this.db.preisabrufe.push(prot);
      const behalten = Number(this.db.werte.preisProtokollAnzahl) || 30;
      if (this.db.preisabrufe.length > behalten) this.db.preisabrufe.splice(0, this.db.preisabrufe.length - behalten);
      if (q) { q.letzterAbruf = heute(); if (pi.format === "csv") q.zuordnung = { ...pi.spalten, ...q.zuordnung }; }
      this.dialog = null;
      this.preisImport = null;
      KATALOG = null;
      this.melde(fertig.length ? `${fertig.length} Preise übernommen.` : "Preisstand bestätigt, keine Preise geändert.");
    },
    preisAbbrechen() { this.dialog = null; this.preisImport = null; KATALOG = null; },
    preisProtokoll(lieferantId) { return this.db.preisabrufe.filter((a) => !lieferantId || a.lieferantId === lieferantId).slice().reverse(); },

    // Katalog durchsuchen und Artikel als Material anlegen (Preis, Artikelnummer und Lieferant gleich richtig)
    preisKatalog() {
      if (!KATALOG || !this.preisImport) return [];
      const vorhanden = new Set(this.db.materialien.filter((m) => m.lieferant === this.preisImport.lieferantId).map((m) => String(m.artnr).toUpperCase()));
      return P.katalogSuchen(KATALOG.liste.artikel.filter((a) => !vorhanden.has(String(a.artnr).toUpperCase())), this.preisImport.suche, 25);
    },
    preisMaterialAnlegen(a) {
      const pi = this.preisImport;
      const m = P.materialAusArtikel(a, pi.lieferantId, pi.art || this.db.materialarten.at(-1), id, this.preisquelle(pi.lieferantId) || {});
      m.preisStand = heute();
      m.preisQuelle = "Katalog " + this.lieferantName(pi.lieferantId);
      this.db.materialien.push(m);
      this.melde(`„${m.name}“ als Material angelegt. Verschnitt und Plattenformat im Lager ergänzen.`);
    },
    preisEinheit(a) { return (a.preiseinheit > 1 ? a.preiseinheit + " " : "") + (a.einheit || ""); },
  };
}
