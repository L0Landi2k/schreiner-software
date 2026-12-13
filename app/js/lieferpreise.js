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

// DOS-Codepage 850 (ältere DATANORM-Dateien); Browser kennen dafür kein TextDecoder-Label.
const CP850 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ";
const cp850 = (bytes) => { let s = ""; for (const b of bytes) s += b < 128 ? String.fromCharCode(b) : CP850[b - 128]; return s; };

/** Datei als Text lesen: UTF-8, sonst Windows-1252 oder DOS-Codepage 850 (je nachdem, was mehr Umlaute und weniger Rahmenzeichen ergibt). */
export function textDekodieren(bytes) {
  const utf = new TextDecoder("utf-8").decode(bytes);
  if (!utf.includes("�")) return utf;
  const win = new TextDecoder("windows-1252").decode(bytes), dos = cp850(bytes);
  const note = (t) => (t.match(/[äöüÄÖÜß²]/g) || []).length - 3 * (t.match(/[░▒▓│┤╣║╗╝┐└┴┬├─┼╚╔╩╦╠═╬┘┌█▄▀■]/g) || []).length;
  return note(dos) > note(win) ? dos : win;
}

export function lieferpreise() {
  return {
    preisImport: null, // Prüfdialog: { quelleId, lieferantId, datei, format, version, zeilen, auswahl, zuordnung, signatur, bestaetigt, … }

    preisquelle(lieferantId) { return this.db.preisquellen.find((q) => q.lieferantId === lieferantId) || null; },
    preisquelleSicher(lieferantId) {
      let q = this.preisquelle(lieferantId);
      if (!q) {
        // feste id je Lieferant: zwei Geräte legen sonst je eine eigene Quelle an
        this.db.preisquellen.push({ id: "pq-" + lieferantId, lieferantId, format: "auto", url: "", rhythmusTage: 7, preisart: "netto", rabatt: 0, rabattgruppen: {}, zuordnung: {}, datanormVersion: 0, letzterAbruf: "", geprueft: "", aktiv: true, hinweis: "" });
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
    rabattgruppenText(q) { return P.rabattgruppenText(q?.rabattgruppen); },
    rabattgruppenSetzen(q, text) { q.rabattgruppen = P.rabattgruppenLesen(text); },

    async preisDatei(lieferantId, ev) {
      const datei = ev.target.files[0];
      ev.target.value = "";
      if (!datei) return;
      try {
        const bytes = new Uint8Array(await datei.arrayBuffer());
        if (bytes[0] === 0x50 && bytes[1] === 0x4b) this.preisLesen(lieferantId, { zeilen: await tabelleLesen(datei), dateiname: datei.name });
        else this.preisLesen(lieferantId, { text: textDekodieren(bytes), dateiname: datei.name });
      } catch (e) { this.melde("Datei nicht lesbar: " + String(e.message || e).slice(0, 100)); }
    },
    async preisVonLink(lieferantId) {
      const q = this.preisquelle(lieferantId);
      if (!q?.url) return this.melde("Für diesen Lieferanten ist noch kein Link zur Preisdatei eingetragen.");
      let antwort;
      try {
        antwort = await fetch(q.url, { cache: "no-store" });
        if (!antwort.ok) throw new Error("HTTP " + antwort.status);
      } catch {
        // Fast alle Lieferanten sperren den Abruf aus fremden Webseiten (CORS) oder verlangen eine Anmeldung.
        this.melde("Der Lieferant lässt den Abruf direkt aus dem Browser nicht zu. Die Datei öffnet sich im neuen Fenster: herunterladen und hier einlesen.");
        window.open(q.url, "_blank", "noopener");
        return;
      }
      try {
        const bytes = new Uint8Array(await antwort.arrayBuffer());
        if (bytes[0] === 0x50 && bytes[1] === 0x4b) this.preisLesen(lieferantId, { zeilen: await tabelleLesen(new File([bytes], "preise.xlsx")), dateiname: q.url });
        else this.preisLesen(lieferantId, { text: textDekodieren(bytes), dateiname: q.url });
      } catch (e) { this.melde("Die Datei vom Link ist nicht lesbar: " + String(e.message || e).slice(0, 100)); }
    },

    /** Datei/Antwort lesen, abgleichen und den Prüfdialog öffnen. */
    preisLesen(lieferantId, { text = "", zeilen = null, dateiname = "" }) {
      const q = this.preisquelleSicher(lieferantId);
      const excel = !!zeilen;
      const liste = P.preislisteLesen({ text, zeilen, dateiname, format: excel ? "csv" : q.format || "auto", quelle: q, excel });
      KATALOG = { liste, text, zeilen, excel, dateiname };
      this.preisImport = { quelleId: q.id, lieferantId, datei: String(dateiname).split(/[\\/]/).pop().slice(0, 80), suche: "", art: this.db.materialarten[0] || "", zuordnung: { ...(q.zuordnung || {}) }, bestaetigt: false, ...this.preisAuswerten(lieferantId, liste) };
      this.dialog = { art: "preisimport" };
    },
    preisAuswerten(lieferantId, liste) {
      const q = this.preisquelle(lieferantId) || {};
      const ab = P.preisabgleich(this.db, lieferantId, liste, q, P.wert(this.db.werte.preisPruefenAb, 15));
      const auswahl = {};
      for (const z of ab.zeilen) auswahl[z.materialId] = z.status === "geaendert";
      const signatur = P.quelleSignatur(liste);
      const reihenfolge = ["pruefen", "geaendert", "geloescht", "gleich"];
      const warnungen = [...liste.fehler.slice(0, 5)];
      if (!liste.artikel.length) warnungen.push("In der Datei wurden keine Artikel gefunden. Stimmt das Format?");
      else if (!ab.zeilen.length) warnungen.push("Kein Material dieses Lieferanten passt zu einer Artikelnummer in der Datei.");
      if (liste.format === "csv" && liste.mehrerePreisspalten) warnungen.push("Die Datei hat mehrere Preisspalten. Bitte oben prüfen, welche euer Einkaufspreis ist.");
      if (liste.format === "datanorm" && !liste.versionErkannt) warnungen.push("DATANORM-Version nicht erkannt, gelesen als Version " + liste.version + ". Bitte Preise mit dem Shop vergleichen oder die Version unter „Einstellen“ festlegen.");
      return {
        format: liste.format, version: liste.version, ersteller: liste.ersteller, fehler: warnungen,
        kopf: liste.kopf || [], spalten: liste.spalten || {}, signatur, neueQuelle: q.geprueft !== signatur,
        zeilen: ab.zeilen.sort((a, b) => reihenfolge.indexOf(a.status) - reihenfolge.indexOf(b.status)),
        ohneMaterial: ab.ohneMaterial.length, fehlend: ab.fehlend.map((m) => ({ id: m.id, name: m.name, artnr: m.artnr })), artikelAnzahl: ab.artikelAnzahl, auswahl,
        fehlerfrei: !liste.fehler.length && liste.artikel.length > 0,
      };
    },
    /** Spaltenzuordnung (CSV/Excel) im Dialog geändert: neu lesen und abgleichen (gespeichert wird erst beim Übernehmen). */
    preisSpalte(feld, ueberschrift) {
      const pi = this.preisImport, q = this.preisquelle(pi.lieferantId);
      if (!KATALOG || !q) return;
      pi.zuordnung = { ...pi.zuordnung, [feld]: ueberschrift };
      const liste = P.preislisteLesen({ text: KATALOG.text, zeilen: KATALOG.zeilen, format: "csv", quelle: { ...q, zuordnung: pi.zuordnung }, excel: KATALOG.excel });
      KATALOG.liste = liste;
      Object.assign(pi, this.preisAuswerten(pi.lieferantId, liste), { bestaetigt: false });
    },
    preisZeilen(status) { return (this.preisImport?.zeilen || []).filter((z) => !status || z.status === status); },
    preisGewaehlt() { const pi = this.preisImport; return pi ? pi.zeilen.filter((z) => pi.auswahl[z.materialId] && z.neu !== null && z.status !== "gleich").length : 0; },
    /** „Alle“ wählt nur unauffällige Änderungen; Prüffälle werden einzeln angehakt. */
    preisAlleWaehlen(an) { for (const z of this.preisImport.zeilen) if (z.status === "geaendert") this.preisImport.auswahl[z.materialId] = an; },
    preisDarfUebernehmen() { const pi = this.preisImport; return !!pi && (!pi.neueQuelle || pi.bestaetigt || !pi.zeilen.length); },

    preisUebernehmen() {
      const pi = this.preisImport, q = this.preisquelle(pi.lieferantId);
      if (!this.preisDarfUebernehmen()) return this.melde("Bitte zuerst bestätigen, dass die Preise zur Datei passen.");
      const gewaehlt = pi.zeilen.filter((z) => pi.auswahl[z.materialId] && z.neu !== null && z.status !== "gleich");
      const quelleText = `${{ datanorm: "DATANORM", bmecat: "BMEcat", csv: "Preisliste", json: "Schnittstelle" }[pi.format] || "Preisliste"} ${this.lieferantName(pi.lieferantId)}`.trim();
      const fertig = P.preiseUebernehmen(this.db, gewaehlt, { datum: heute(), quelle: quelleText, verlaufMax: P.wert(this.db.werte.preisVerlaufAnzahl, 12) });
      const prot = P.abrufProtokoll({ id: id(), quelle: q, lieferantId: pi.lieferantId, datum: new Date().toISOString(), person: this.ich()?.name, datei: pi.datei, abgleich: { zeilen: pi.zeilen, ohneMaterial: { length: pi.ohneMaterial }, artikelAnzahl: pi.artikelAnzahl }, uebernommen: fertig });
      this.db.preisabrufe.push(prot);
      const behalten = P.wert(this.db.werte.preisProtokollAnzahl, 30);
      if (this.db.preisabrufe.length > behalten) this.db.preisabrufe.splice(0, this.db.preisabrufe.length - behalten);
      if (q) {
        if (pi.format === "csv") q.zuordnung = { ...pi.zuordnung, ...Object.fromEntries(Object.entries(pi.spalten).filter(([f]) => pi.zuordnung[f] === undefined)) };
        if (pi.bestaetigt || !pi.neueQuelle) q.geprueft = pi.signatur; // ab jetzt darf der Server diese Datei-Art ohne Rückfrage lesen
        if (pi.fehlerfrei && pi.zeilen.length) q.letzterAbruf = heute(); // nur ein brauchbarer Abgleich zählt als aktualisiert
      }
      this.preisAbbrechen();
      this.melde(fertig.length ? `${fertig.length} ${fertig.length === 1 ? "Preis" : "Preise"} übernommen.` : "Preisstand bestätigt, keine Preise geändert.");
    },
    preisAbbrechen() { if (this.dialog?.art === "preisimport") this.dialog = null; this.preisImport = null; KATALOG = null; },
    dialogSchliessen() { if (this.aw) return this.awSchliessen(); if (this.dialog?.art === "aufmass") return this.aufmassAbbrechen(); if (this.dialog?.art === "preisimport") this.preisAbbrechen(); else this.dialog = null; },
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
      pi.ohneMaterial = Math.max(0, pi.ohneMaterial - 1);
      this.melde(m.preis ? `„${m.name}“ als Material angelegt. Verschnitt und Plattenformat im Lager ergänzen.` : `„${m.name}“ angelegt, Preis bitte im Lager prüfen (${a.pruefen || "Einheit oder Rabatt unklar"}).`);
    },
    preisEinheit(a) { return (a.preiseinheit > 1 ? a.preiseinheit + " " : "") + (a.einheit || ""); },
    /** Preisänderung von Hand im Material-Dialog: alten Preis in den Verlauf. */
    preisVonHand(m, vorher) {
      if (Math.abs((Number(m.preis) || 0) - (Number(vorher) || 0)) < 0.00005) return;
      P.preisSetzen(m, Number(m.preis) || 0, { datum: heute(), quelle: "von Hand", verlaufMax: P.wert(this.db.werte.preisVerlaufAnzahl, 12), alt: vorher });
    },
  };
}
