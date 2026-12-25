// An- und Abfahrt: Oberfläche zum Rechenkern (anfahrtRechnen in rechnen.js).
// Entfernung automatisch über zwei kostenlose Dienste ohne Schlüssel (in db.regeln.entfernung abschaltbar/umstellbar):
//  1. Adresse → Koordinaten: Photon (OpenStreetMap-Daten), Antwort im Gerät zwischengespeichert, nie beim Tippen.
//  2. Koordinaten → Straßen-km und Fahrzeit: OSRM-Server der FOSSGIS (routing.openstreetmap.de).
// Fällt der Routendienst aus, gilt Luftlinie × Umwegfaktor. Ohne Netz: km von Hand. Gesendet wird nur die
// Adresse (Straße, PLZ, Ort), kein Kundenname.
import * as R from "./rechnen.js";
import { einsatzAdresse } from "./kundenpflege.js";

const ZEIT = 9000; // ms je Anfrage

async function holen(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ZEIT);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally { clearTimeout(t); }
}

export function anfahrt(SCHLUESSEL) {
  const ORTE = SCHLUESSEL + "-orte";
  const cache = () => { try { return JSON.parse(localStorage.getItem(ORTE) || "{}"); } catch { return {}; } };
  const schluessel = (text) => String(text || "").toLowerCase().replace(/\s+/g, " ").replace(/str\./g, "straße").trim();

  return {
    fahrtLaeuft: false,

    /** Neue An- und Abfahrt für ein Projekt: Pauschale aus dem Schnellpreis, Adresse leer (oder vom Kunden). */
    anfahrtNeu(adresse = "") {
      return { adresse, km: "", minuten: "", quelle: "", ziel: "", stand: "", aus: false, fahrten: R.fahrtenSchnell(this.db) };
    },
    firmaAdresse() { const f = this.db.firma; return [f.strasse, [f.plz, f.ort].filter(Boolean).join(" ")].filter(Boolean).join(", "); },
    /** Adresse, zu der gefahren wird: die Baustelle des Projekts, sonst die des Kunden (kundenpflege.js). */
    kundeAdresse(p) { return einsatzAdresse(p, this.kunde(p?.kundeId)); },
    anfahrtRech(a) { return R.anfahrtRechnen(this.db, a); },
    fahrtQuelle(e) {
      return { route: "Route berechnet", luftlinie: "Luftlinie × Umwegfaktor", hand: "von Hand eingetragen", richtwert: "Richtwert, bis eine Adresse eingetragen ist" }[e.quelle] || "";
    },

    async ortSuchen(text) {
      const k = schluessel(text);
      const c = cache();
      if (c[k]) return c[k];
      const e = this.db.regeln.entfernung || {};
      const url = new URL(e.adressdienst);
      const lage = this.db.firma.lage;
      if (/photon/i.test(url.hostname) || url.pathname.endsWith("/api/")) {
        url.searchParams.set("q", text); url.searchParams.set("limit", "1"); url.searchParams.set("lang", "de");
        if (lage) { url.searchParams.set("lat", lage.lat); url.searchParams.set("lon", lage.lon); } // Treffer in der Nähe bevorzugen
      } else { // Nominatim-kompatibel
        url.searchParams.set("q", text); url.searchParams.set("format", "jsonv2"); url.searchParams.set("limit", "1"); url.searchParams.set("countrycodes", "de,at,ch");
      }
      const ort = R.ortAuswerten(await holen(url.toString()));
      if (ort) {
        c[k] = ort;
        const schl = Object.keys(c); // höchstens 300 Adressen merken, älteste zuerst vergessen
        for (const alt of schl.slice(0, Math.max(0, schl.length - 300))) delete c[alt];
        try { localStorage.setItem(ORTE, JSON.stringify(c)); } catch {}
      }
      return ort;
    },
    async firmaOrt() {
      const adr = this.firmaAdresse();
      const l = this.db.firma.lage;
      if (l && l.adresse === adr) return l;
      const ort = await this.ortSuchen(adr);
      if (ort) this.db.firma.lage = { adresse: adr, lat: ort.lat, lon: ort.lon };
      return ort;
    },

    /** Entfernung für eine Anfahrt (sp.anfahrt oder projekt.anfahrt) ermitteln. Trägt km, Minuten und Quelle ein. */
    async entfernungBerechnen(a, still = false) {
      if (!a || this.fahrtLaeuft) return;
      const sag = (t) => { if (!still) this.melde(t); }; // still: von selbst angestoßen, Fehlschläge stören nicht
      const adresse = (a.adresse || "").trim();
      if (!adresse) { sag("Bitte zuerst die Adresse des Kunden eintragen."); return; }
      const e = this.db.regeln.entfernung || {};
      if (!e.aktiv || !e.adressdienst) { sag("Die automatische Entfernung ist ausgeschaltet. Bitte die km von Hand eintragen."); return; }
      if (navigator.onLine === false) { sag("Keine Internetverbindung. Bitte die km von Hand eintragen."); return; }
      this.fahrtLaeuft = true;
      a.geaendert = false;
      try {
        let start, ziel;
        try {
          start = await this.firmaOrt();
          ziel = await this.ortSuchen(adresse);
        } catch { sag("Der Adressdienst ist gerade nicht erreichbar. Bitte die km von Hand eintragen."); return; }
        if (!start) { sag("Die Firmenadresse wurde nicht gefunden. Bitte unter Einstellungen › Firma prüfen."); return; }
        if (!ziel) { sag("Adresse nicht gefunden. Bitte mit Straße, PLZ und Ort eintragen oder die km von Hand."); return; }
        let route = null;
        if (e.routendienst) {
          try { route = R.routeAuswerten(await holen(`${e.routendienst}${start.lon},${start.lat};${ziel.lon},${ziel.lat}?overview=false`)); } catch { route = null; }
        }
        if (route) Object.assign(a, { km: route.km, minuten: route.minuten, quelle: "route" });
        else Object.assign(a, { km: R.strasseAusLuftlinie(this.db, start, ziel), minuten: "", quelle: "luftlinie" });
        a.ziel = ziel.name || adresse;
        a.stand = new Date().toISOString().slice(0, 10);
        sag(route ? `Entfernung: ${this.fmt(a.km, 1)} km, ${a.minuten} Min. einfach.` : `Routendienst nicht erreichbar: ${this.fmt(a.km, 1)} km geschätzt (Luftlinie × ${this.fmt(this.db.werte.fahrtUmweg)}).`);
      } finally { this.fahrtLaeuft = false; }
    },
    /**
     * Adresse des Kunden in die Anfahrt übernehmen, solange dort nichts von Hand steht, und die Entfernung einmal
     * von selbst holen (ein Abruf je Adresse, nie beim Tippen). `a` ist projekt.anfahrt oder sp.anfahrt.
     */
    anfahrtVomKunden(p, a = p?.anfahrt) {
      if (!p || !a || a.aus || a.geaendert || p.auftragStand || (a.adresse || "").trim() || R.zahl(a.km) > 0) return;
      const adr = this.kundeAdresse(p);
      if (!adr) return;
      a.adresse = adr;
      if (this.db.regeln.entfernung?.aktiv && navigator.onLine !== false) this.entfernungBerechnen(a, true);
    },
    kmVonHand(a) { a.quelle = "hand"; a.minuten = ""; },

    // Fahrten in der Detailkalkulation
    fahrtHinzu(p, artId) {
      const t = (this.db.regeln.fahrtarten || []).find((x) => x.id === artId);
      if (!p.anfahrt) p.anfahrt = this.anfahrtNeu(this.kundeAdresse(p));
      p.anfahrt.fahrten.push({ art: t ? t.name : "Fahrt", anzahl: 1, fahrzeuge: t ? t.fahrzeuge : this.db.werte.fahrtFahrzeuge, personen: t ? t.personen : this.db.werte.fahrtPersonen });
    },
    fahrtLoeschen(p, f) { p.anfahrt.fahrten = p.anfahrt.fahrten.filter((x) => x !== f); },
    /** Altes Projekt auf die Anfahrts-Kalkulation umstellen: alte Anfahrt-Zeilen aus den Positionen nehmen. */
    anfahrtEinrichten(p) {
      if (p.auftragStand) return;
      const alt = new Set(["anfahrt", this.db.regeln.leistungAnfahrt].filter(Boolean));
      let n = 0;
      for (const pos of p.positionen || []) {
        const vorher = (pos.zeilen || []).length;
        pos.zeilen = (pos.zeilen || []).filter((z) => !(z.typ === "leistung" && alt.has(z.ref)));
        n += vorher - pos.zeilen.length;
      }
      p.anfahrt = this.anfahrtNeu(this.kundeAdresse(p));
      this.melde(n ? `Anfahrt eingerichtet. ${n === 1 ? "Die alte Anfahrt-Zeile wurde" : n + " alte Anfahrt-Zeilen wurden"} entfernt, damit nichts doppelt zählt.` : "Anfahrt eingerichtet.");
    },
    adresseGeaendert(a) { a.geaendert = true; if (a.ziel || a.quelle === "route" || a.quelle === "luftlinie") { a.ziel = ""; a.quelle = R.zahl(a.km) > 0 ? "hand" : ""; } },
    // Karte auf/zu, je Gerät gemerkt. Zu: eine Zeile mit Zusammenfassung.
    fahrtOffen() { return !!this.geraet.anfahrtOffen; },
    fahrtUmschalten() { this.geraet.anfahrtOffen = !this.geraet.anfahrtOffen; this.geraetSpeichern(); },
    fahrtKurz(a, e) {
      if (a.aus) return "nicht eingerechnet";
      const n = (e.zeilen || []).reduce((s, z) => s + z.anzahl, 0);
      const fahrten = n === 1 ? "1 Fahrt" : `${this.fmt(n)} Fahrten`;
      if (e.richtwert) return `noch keine Adresse · Richtwert ${this.fmt(e.km)} km · ${fahrten}`;
      return `${this.fmt(e.km, 1)} km · ${fahrten}${a.ziel ? " · " + a.ziel.split(",").pop().trim() : ""}`;
    },
  };
}
