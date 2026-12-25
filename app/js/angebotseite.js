// Oberfläche zu „Angebot komfortabler“: Positionen sortieren und gliedern, Alternativ- und Bedarfspositionen,
// Auswahl beim Auftrag, Projekt kopieren, Positionen aus einem anderen Projekt, Favoriten in der Bibliothek,
// Vor- und Nachtext je Angebot. Nur Methoden (keine Getter). Logik in angebot.js und rechnen.js.
import * as R from "./rechnen.js";
import * as G from "./angebot.js";
import * as A from "./ablauf.js";
import * as AR from "./arten.js";

const heute = () => A.isoTag(new Date());
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function angebotseite() {
  return {
    agZieht: "", // ID der Position, die gerade gezogen wird
    agZiel: "",

    // ---------- Gliedern und sortieren ----------
    /** Was geleistet wird: Positionen ohne Abschnitte und ohne nicht beauftragte Alternativen/Optionen (Tagesplan, Abnahme). */
    agLeistungen(p) { return R.zaehlPositionen(p); },
    agIstAbschnitt(pos) { return R.istAbschnitt(pos); },
    /** Zeile der Gliederung zu einer Position oder einem Abschnitt (Nummer, Summe, Kennzeichnung). */
    agZeile(p, pos) { return this.rech(p).alle.find((z) => (z.typ === "abschnitt" ? z.id : z.position.id) === pos.id) || null; },
    agNr(p, pos) { return this.agZeile(p, pos)?.nr || ""; },
    agAbschnittNeu(p) {
      const a = G.neuerAbschnitt(id());
      p.positionen.push(a);
      this.$nextTick(() => document.querySelector(`[data-abschnitt="${a.id}"]`)?.focus());
    },
    agAbschnittWeg(p, pos) { p.positionen = p.positionen.filter((x) => x.id !== pos.id); },
    /** Eine Stelle nach oben (-1) oder unten (+1). Die Reihenfolge ändert keinen Preis und keinen Auftrag. */
    agSchieben(p, pos, richtung) {
      p.positionen = G.verschieben(p.positionen, pos.id, richtung);
      this.$nextTick(() => document.querySelector(`[data-pos="${pos.id}"] .pos-schieben button${richtung < 0 ? "" : ":last-child"}`)?.focus());
    },
    agErste(p, pos) { return p.positionen[0]?.id === pos.id; },
    agLetzte(p, pos) { return p.positionen.at(-1)?.id === pos.id; },
    agZiehStart(ev, pos) {
      this.agZieht = pos.id;
      ev.dataTransfer.effectAllowed = "move";
      ev.dataTransfer.setData("text/plain", pos.id);
      const karte = ev.target.closest(".position");
      if (karte) ev.dataTransfer.setDragImage(karte, 20, 20);
    },
    agZiehUeber(ev, pos) { if (!this.agZieht) return; ev.preventDefault(); this.agZiel = pos.id; },
    agZiehAb(ev, p, pos) {
      if (!this.agZieht) return;
      ev.preventDefault();
      const r = ev.currentTarget.getBoundingClientRect();
      p.positionen = G.einsortieren(p.positionen, this.agZieht, pos.id, ev.clientY > r.top + r.height / 2);
      this.agZieht = ""; this.agZiel = "";
    },
    agZiehEnde() { this.agZieht = ""; this.agZiel = ""; },

    // ---------- Alternativ- und Bedarfspositionen ----------
    agWahlWert(pos) { return pos.wahl === "alternativ" ? "alt:" + (pos.alternativZu || "") : pos.wahl === "optional" ? "optional" : pos.wahl === "entfallen" ? "entfallen" : ""; },
    agWahlZiele(p, pos) { return G.wahlZiele(p, pos).map((x) => ({ id: x.id, text: `Alternative zu Pos. ${this.agNr(p, x)} ${x.titel || ""}`.trim() })); },
    agWahlSetzen(p, pos, wert) {
      if (wert.startsWith("alt:")) G.wahlSetzen(pos, "alternativ", wert.slice(4));
      else G.wahlSetzen(pos, wert === "optional" ? "optional" : "");
    },
    /** Kurzer Vermerk an der Position („Alternativ zu Pos. 1.2“, „Optional“, „Entfällt“). */
    agWahlText(p, pos) {
      if (!pos.wahl) return "";
      const z = this.agZeile(p, pos);
      return pos.wahl === "alternativ" ? "Alternativ" + (z?.zuNr ? " zu Pos. " + z.zuNr : "") : G.WAHL_TEXT[pos.wahl] || "";
    },
    agWahlOffen(p) { return G.wahlOffen(p); },
    /** Vor dem Auftrag: Das Büro wählt, welche Alternativen und Bedarfspositionen der Kunde beauftragt hat. */
    agWahlDialog(p, status, extra = {}) { this.dialog = { art: "auftragWahl", projektId: p.id, status, gewaehlt: {}, ...extra }; },
    agWahlProjekt() { return this.db.projekte.find((x) => x.id === this.dialog?.projektId) || null; },
    /** Auftragssumme, wie sie mit der Auswahl im Fenster wäre (ohne das Projekt zu ändern). */
    agWahlSumme() {
      const p = this.agWahlProjekt();
      if (!p) return 0;
      const probe = JSON.parse(JSON.stringify(Alpine.raw(p)));
      G.wahlAnwenden(probe, Object.keys(this.dialog.gewaehlt).filter((k) => this.dialog.gewaehlt[k]));
      return R.projektRechnen(this.db, probe).netto;
    },
    agWahlBestaetigen() {
      const d = this.dialog, p = this.agWahlProjekt();
      if (!p) return (this.dialog = null);
      const r = G.wahlAnwenden(p, Object.keys(d.gewaehlt).filter((k) => d.gewaehlt[k]));
      const offen = G.wahlOffen(p).length;
      this.verlauf(p, `Beauftragt: ${r.gewaehlt.length ? r.gewaehlt.map((t) => "„" + t + "“").join(", ") : "keine Alternative oder Option"}${r.entfallen.length ? " (ersetzt " + r.entfallen.map((t) => "„" + t + "“").join(", ") + ")" : ""}${offen ? `, ${offen} nicht beauftragt` : ""}`);
      this.dialog = null;
      if (d.auftrag) return this.auftragErteilt(p, d.bestaetigen, true);
      if (this.statusSetzen(p, d.status, { bestaetigt: true })) this.melde(`${p.titel}: ${d.status}`);
    },

    // ---------- Projekt kopieren ----------
    agKopieDialog(p) { this.dialog = { art: "projektKopie", projektId: p.id, titel: (p.titel || "") + " (Kopie)", kundeId: p.kundeId || "", aufmass: false }; },
    async agKopieAnlegen() {
      const d = this.dialog, quelleId = d.projektId;
      if (this.nrLaeuft) return;
      if (!(await this.nummerVorbereiten("projekt"))) return;
      const quelle = this.db.projekte.find((x) => x.id === quelleId);
      if (!quelle) return;
      const neu = G.projektKopie(JSON.parse(JSON.stringify(Alpine.raw(quelle))), { id: id(), nr: this.nummer("projekt"), heute: heute(), zeit: new Date().toISOString(), status: AR.statusName(this.db, "anfrage"), titel: d.titel, kundeId: d.kundeId, aufmass: d.aufmass, neueId: id, wer: this.ich()?.name || "" });
      if (!neu.anfahrt) neu.anfahrt = this.anfahrtNeu();
      this.db.projekte.unshift(neu);
      const p = this.db.projekte[0];
      if (!p.anfahrt.adresse) this.anfahrtVomKunden(p);
      const pid = p.id;
      this.dialog = null;
      await this.nummerMelden("projekt");
      this.melde("Kopie angelegt. Die Preise sind mit den heutigen Werten neu gerechnet.");
      this.gehe("projekt", pid, "kalkulation");
    },

    // ---------- Positionen aus einem anderen Projekt ----------
    agUebernahmeDialog(p) { this.dialog = { art: "posUebernahme", projektId: p.id, suche: "", quelleId: "", gewaehlt: {} }; },
    agUebernahmeProjekte() {
      const d = this.dialog, w = (d?.suche || "").toLowerCase().split(/\s+/).filter(Boolean);
      return this.db.projekte.filter((p) => p.id !== d?.projektId && R.zaehlPositionen(p).length + G.wahlOffen(p).length > 0)
        .filter((p) => { const t = `${p.nr} ${p.titel} ${this.kundeName(p.kundeId)}`.toLowerCase(); return w.every((x) => t.includes(x)); }).slice(0, 30);
    },
    agUebernahmeQuelle() { return this.db.projekte.find((x) => x.id === this.dialog?.quelleId) || null; },
    agUebernahmePositionen() { return (this.agUebernahmeQuelle()?.positionen || []).filter((x) => !R.istAbschnitt(x) && x.wahl !== "entfallen" && !(x.nachtrag && !(x.zeilen || []).length)); },
    agUebernahmeZahl() { return Object.values(this.dialog?.gewaehlt || {}).filter(Boolean).length; },
    agUebernahmeAnwenden() {
      const d = this.dialog, p = this.db.projekte.find((x) => x.id === d.projektId), q = this.agUebernahmeQuelle();
      if (!p || !q) return;
      const neu = G.positionenUebernehmen(JSON.parse(JSON.stringify(Alpine.raw(q))), Object.keys(d.gewaehlt).filter((k) => d.gewaehlt[k]), id);
      if (!neu.length) return this.melde("Bitte mindestens eine Position ankreuzen.");
      for (const pos of neu) this.posHinzu(p, pos);
      this.verlauf(p, `${neu.length} Position${neu.length === 1 ? "" : "en"} aus Projekt ${q.nr} übernommen`);
      this.dialog = null;
      this.melde(`${neu.length} Position${neu.length === 1 ? "" : "en"} übernommen${p.auftragStand ? " (als Nachtrag)" : ""}. Preise mit heutigen Werten.`);
    },

    // ---------- Bibliothek: Favoriten, zuletzt verwendet ----------
    agBausteine() { const da = new Set(this.bausteineGefiltert().map((b) => b.id)); return G.bausteineSortiert(this.db.bausteine, this.geraet.bausteinZuletzt || []).filter((x) => da.has(x.b.id)); },
    agFavorit(b) { if (b.favorit) delete b.favorit; else b.favorit = true; },
    agBausteinGenutzt(b) { this.geraet.bausteinZuletzt = G.zuletztMerken(this.geraet.bausteinZuletzt, b.id); this.geraetSpeichern(); },

    // ---------- Vor- und Nachtext dieses Angebots ----------
    agTextBausteine(art) { return (this.db.texte.angebotBausteine || []).filter((b) => b.art === art && (b.text || "").trim()); },
    agTextSetzen(p, feld, wert) {
      const t = { ...(p.angebotTexte || {}) };
      if ((wert || "").trim()) t[feld] = wert; else delete t[feld];
      if (Object.keys(t).length) p.angebotTexte = t; else delete p.angebotTexte;
    },
    agTextBausteinNeu(art) { (this.db.texte.angebotBausteine ||= []).push({ id: "ab" + id(), art, name: "", text: "" }); },
    agTextBausteinWeg(b) { this.db.texte.angebotBausteine = this.db.texte.angebotBausteine.filter((x) => x.id !== b.id); },

    // ---------- Druck ----------
    /** Zeilen der Positionstabelle für Druckansicht und PDF (Abschnitte, Positionen, Zwischensummen). */
    druckZeilen(beleg) { return beleg ? G.belegZeilen(beleg) : []; },
    /** Rabatt steht seit dem Auftrag fest? */
    agRabattFest(p) { return this.rech(p).rabattFest; },
  };
}
