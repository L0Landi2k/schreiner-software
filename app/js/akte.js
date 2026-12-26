// Oberfläche für „Aktueller Stand“ (Hinweise am Projekt), freie Aufgaben, Checklisten, Abschlussprüfung und
// das Änderungsprotokoll im Verlauf. Nur Methoden (keine Getter). Rechenlogik in hinweise.js.
import * as H from "./hinweise.js";
import * as A from "./ablauf.js";
import * as AR from "./arten.js";
import { checklistenStandard } from "./standard.js";

const heute = () => A.isoTag(new Date());
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const jetztIso = () => new Date().toISOString();
const PROTOKOLL_RUHE = 6000; // ms ohne Eingabe, bevor Änderungen zusammengefasst in den Verlauf gehen

export function akte() {
  // Bild des offenen Projekts vor der ersten Eingabe (nicht reaktiv, nur dieses Gerät)
  let bild = null, timer = null;

  return {
    aufgabenAlle: false,
    verlaufFilter: "",
    verlaufArten: H.VERLAUF_ARTEN,

    // ---------- Hinweise („Aktueller Stand“) ----------
    hinweisBand(p) { return H.wichtigeHinweise(p); },
    hinweiseAlle(p) { return H.hinweiseVon(p); },
    hinweisWann(h) { return H.wannText(h.zeit, new Date(this.jetzt)) + (h.wer ? " von " + h.wer : ""); },
    hinweisGelesen(h) { return H.hinweisGelesen(h, this.ich()?.id); },
    hinweisVonMir(h) { return !!this.ich() && h.benutzerId === this.ich().id; },
    hinweisDarfAufheben(h) { return H.hinweisDarfAufheben(h, this.ich()?.id, !this.werkstatt()); },
    hinweisUnter(h) {
      return [this.hinweisWann(h), h.wichtig ? (h.aufgehoben ? "" : "wichtig") : "", h.aufgehoben ? "erledigt " + H.wannText(h.aufgehoben.zeit, new Date(this.jetzt)) + (h.aufgehoben.wer ? " von " + h.aufgehoben.wer : "") : ""].filter(Boolean).join(" · ");
    },
    hinweisGelesenText(h) { const n = H.gelesenVon(this.db, h); return n.length ? "Gelesen: " + n.join(", ") : "Noch von niemandem bestätigt"; },
    /** Wichtige Hinweise anderer, die ich noch nicht bestätigt habe (ohne = Projekte, an deren Karte sie schon stehen). */
    hinweiseOffen(ohne = []) { const weg = new Set(ohne.map((x) => x.p.id)); return H.ungeleseneHinweise(this.db, this.ich()?.id).filter((x) => !weg.has(x.p.id)); },
    hinweisNeu(p) { this.dialog = { art: "pjHinweis", projektId: p.id, titel: p.titel, daten: { text: "", wichtig: true, foto: "" } }; },
    async hinweisFoto(ev) {
      const f = ev.target.files[0];
      ev.target.value = "";
      if (!f) return;
      try { const ref = await this.fotoAblegen(f); if (this.dialog?.daten) this.dialog.daten.foto = ref; } catch { this.melde("Foto konnte nicht gelesen werden."); }
    },
    hinweisSpeichern() {
      const d = this.dialog, p = this.db.projekte.find((x) => x.id === d.projektId);
      const text = d.daten.text.trim();
      if (!text && !d.daten.foto) return this.melde("Bitte kurz schreiben, was sich geändert hat.");
      if (!p) { this.dialog = null; return; }
      const ich = this.ich();
      (p.hinweise ||= []).push({ id: id(), text: text || "Foto", wer: ich?.name || "", benutzerId: ich?.id || "", zeit: jetztIso(), wichtig: !!d.daten.wichtig, foto: d.daten.foto || "", gelesen: {} });
      this.verlauf(p, (d.daten.wichtig ? "Hinweis (wichtig): " : "Hinweis: ") + (text || "Foto"), { art: "hinweis" });
      this.dialog = null;
      this.melde(d.daten.wichtig ? "Hinweis steht jetzt ganz oben im Projekt und im Tagesplan." : "Hinweis gespeichert.");
    },
    hinweisLesen(p, h) {
      const ich = this.ich();
      if (!ich) return this.melde("Bitte zuerst wählen, wer an diesem Gerät arbeitet.");
      const ziel = (p.hinweise || []).find((x) => x.id === h.id);
      if (ziel && !ziel.gelesen?.[ich.id]) ziel.gelesen = { ...(ziel.gelesen || {}), [ich.id]: jetztIso() };
    },
    hinweisAufheben(p, h) {
      const ziel = (p.hinweise || []).find((x) => x.id === h.id);
      if (!ziel || ziel.aufgehoben || !this.hinweisDarfAufheben(ziel)) return;
      if (ziel.wichtig && !confirm("Hinweis erledigt?\n\nEr steht dann nicht mehr oben im Projekt und im Tagesplan. In der Akte bleibt er nachlesbar.")) return;
      ziel.aufgehoben = { zeit: jetztIso(), wer: this.ich()?.name || "" };
      this.verlauf(p, "Hinweis erledigt: " + ziel.text, { art: "hinweis" });
    },
    zuletztText(p) {
      const z = H.zuletztGeaendert(p);
      return z ? "Zuletzt geändert " + H.wannText(z.zeit, new Date(this.jetzt)) + (z.wer ? " von " + z.wer : "") : "";
    },

    // ---------- Aufgaben ----------
    istMangel(a) { return H.istMangel(a); },
    maengelVon(p) { return this.db.aufgaben.filter((a) => a.projektId === p.id && H.istMangel(a)); },
    freieAufgabenVon(p) { return this.db.aufgaben.filter((a) => a.projektId === p.id && !H.istMangel(a) && !a.checkliste); },
    aufgabenKarte() {
      return H.aufgabenSicht(this.db.aufgaben, { name: this.ich()?.name || "", alle: !this.werkstatt() && this.aufgabenAlle, heute: heute(), tage: this.db.regeln.aufgabenErledigtTage });
    },
    aufgabeUeberfaellig(a) { return H.ueberfaellig(a, heute()); },
    aufgabeUnter(a, mitProjekt = true) {
      return H.aufgabeUnter(a, { projekt: mitProjekt ? this.aufgabenProjekt(a)?.titel || "" : "", heute: heute(), datum: (x) => this.datum(x), mitPerson: true });
    },
    /** Ohne Preisrecht nur eigene, zugewiesene und Aufgaben für alle abhaken oder ändern (wie der Server). */
    aufgabeDarf(a) { const ich = this.ich(); return H.aufgabeDarf(a, { name: ich?.name || "", benutzerId: ich?.id || "", buero: !this.werkstatt() }); },
    /** art „mangel“: Problem/Mangel am Auftrag (erscheint in der Abnahme und beim Büro), sonst eine Aufgabe. */
    aufgabeNeu(p = null, art = "aufgabe") {
      const ich = this.ich();
      this.dialog = { art: "aufgabe", neu: true, daten: { id: id(), art: art === "mangel" ? "mangel" : "aufgabe", text: "", person: art === "mangel" ? "" : ich?.name || "", frist: "", projektId: p?.id || "", foto: "", erledigt: false, erstellt: heute(), von: ich?.name || "", vonId: ich?.id || "" } };
    },
    aufgabeOeffnen(a) {
      if (!this.aufgabeDarf(a)) return this.melde("Diese Aufgabe gehört " + (a.person || "jemand anderem") + ".");
      this.dialog = { art: "aufgabe", neu: false, daten: JSON.parse(JSON.stringify(Alpine.raw(a))) };
    },
    /** Antippen auf „Heute“: Mangel → Abnahme, Punkt einer Checkliste → Akte des Projekts, sonst die Aufgabe selbst. */
    aufgabeAntippen(a) {
      if (a.projektId && H.istMangel(a)) return this.gehe("projekt", a.projektId, "abnahme");
      if (a.projektId && a.checkliste) return this.gehe("projekt", a.projektId, "akte");
      this.aufgabeOeffnen(a);
    },
    /** Projekte zur Auswahl: laufende und das schon gewählte. */
    aufgabeProjekte() { const da = this.dialog?.daten?.projektId; return this.db.projekte.filter((p) => !AR.istAbgeschlossen(this.db, p) || p.id === da); },
    aufgabeFrist(art) { this.dialog.daten.frist = H.fristWahl(art, heute()); },
    aufgabeFristIst(art) { return this.dialog.daten.frist === H.fristWahl(art, heute()); },
    async aufgabeFoto(ev) {
      const f = ev.target.files[0];
      ev.target.value = "";
      if (!f) return;
      try { const ref = await this.fotoAblegen(f); if (this.dialog?.daten) this.dialog.daten.foto = ref; } catch { this.melde("Foto konnte nicht gelesen werden."); }
    },
    aufgabeSpeichern() {
      const d = this.dialog, daten = d.daten;
      daten.text = daten.text.trim();
      const mangel = daten.art === "mangel";
      if (!daten.text) return this.melde(mangel ? "Bitte kurz beschreiben, was nicht stimmt." : "Bitte kurz schreiben, was zu tun ist.");
      const p = this.db.projekte.find((x) => x.id === daten.projektId);
      if (mangel && !p) return this.melde("Bitte das Projekt wählen, zu dem das Problem gehört.");
      if (d.neu) {
        this.db.aufgaben.push(daten);
        if (p) this.verlauf(p, `${mangel ? "Problem gemeldet" : "Aufgabe angelegt"}: ${daten.text}${daten.person ? " (" + daten.person + ")" : ""}`, { art: "aenderung" });
      } else {
        const ziel = this.db.aufgaben.find((a) => a.id === daten.id);
        if (ziel) Object.assign(ziel, daten);
      }
      this.dialog = null;
    },
    aufgabeLoeschen() {
      const d = this.dialog.daten;
      if (!this.aufgabeDarfLoeschen(d) || !confirm("Aufgabe löschen?")) return;
      this.db.aufgaben = this.db.aufgaben.filter((a) => a.id !== d.id);
      this.dialog = null;
    },
    /** Löschen darf das Büro, sonst nur, wer die Aufgabe angelegt hat (wie der Server). */
    aufgabeDarfLoeschen(a) { return !this.werkstatt() || (!!this.ich() && a.vonId === this.ich().id); },

    // ---------- Checklisten ----------
    checklistenVon(p) { return H.checklistenStand(this.db.aufgaben, p.id); },
    /** Eine Zeile für die zugeklappte Tagesplan-Karte am Handy: was drinsteckt, ohne Preise. */
    tagesplanKurz(p) {
      const n = this.agLeistungen(p).filter((pos) => pos.zeilen?.length || !pos.nachtrag).length;
      const offen = this.checklistenTagesplan(p).reduce((s, c) => s + c.gesamt - c.erledigt, 0);
      const aufmass = (p.aufmass || []).length;
      return [n ? (n === 1 ? "1 Position" : n + " Positionen") : "", offen ? (offen === 1 ? "1 Punkt" : offen + " Punkte") + " abzuhaken" : "", aufmass ? (aufmass === 1 ? "1 Aufmaß" : aufmass + " Aufmaße") : "", ].filter(Boolean).join(" · ") || "Material, Foto, Hinweis";
    },
    checklistenOffen(p) { return this.checklistenVon(p).filter((c) => c.erledigt < c.gesamt); },
    /** Für den Tagesplan: Werkstatt sieht keine Büro-Punkte (Material bestellt, Kundentermin …). Alte Punkte ohne
     *  Kennzeichen schlägt die Vorlage nach. */
    checklistenTagesplan(p) {
      if (!this.werkstatt()) return this.checklistenOffen(p);
      const buero = (a) => {
        if (a.buero) return true;
        const v = (this.db.checklisten || []).find((x) => x.id === a.checkliste);
        return !!v?.punkte?.some((x) => x.buero && `cl-${p.id}-${v.id}-${x.id}` === a.id);
      };
      return this.checklistenVon(p).map((c) => { const punkte = c.punkte.filter((a) => !buero(a)); return { ...c, punkte, erledigt: punkte.filter((a) => a.erledigt).length, gesamt: punkte.length }; }).filter((c) => c.gesamt && c.erledigt < c.gesamt);
    },
    checklistenWahl(p) { return (this.db.checklisten || []).filter((v) => !this.db.aufgaben.some((a) => a.projektId === p.id && a.checkliste === v.id)); },
    checklisteAnlegen(p, v) {
      if (!v) return;
      const ich = this.ich(), da = new Set(this.db.aufgaben.map((a) => a.id));
      const neu = H.checklisteAufgaben(v, p, { heute: heute(), von: ich?.name || "", vonId: ich?.id || "" }).filter((a) => !da.has(a.id));
      p.checklisten = { ...(p.checklisten || {}), [v.id]: jetztIso() };
      if (!neu.length) return;
      this.db.aufgaben.push(...neu);
      this.verlauf(p, `Checkliste „${v.name}“ angelegt (${neu.length} ${neu.length === 1 ? "Punkt" : "Punkte"})`, { art: "aenderung" });
    },
    /** Beim Statuswechsel: Vorlagen mit diesem Auslöser, je Projekt und Vorlage nur einmal. */
    checklistenAusloesen(p, status) { for (const v of H.checklistenFaellig(this.db, p, status)) this.checklisteAnlegen(p, v); },
    checklisteNeu() { this.db.checklisten.push({ id: "cl" + id(), name: "Neue Checkliste", ausloeser: "", punkte: [{ id: id(), text: "" }] }); },
    checklisteWeg(v) { if (confirm(`Checkliste „${v.name}“ löschen? Schon angelegte Aufgaben bleiben in den Projekten.`)) this.db.checklisten = this.db.checklisten.filter((x) => x.id !== v.id); },
    checklistePunktNeu(v) { (v.punkte ||= []).push({ id: id(), text: "" }); },
    checklistenStartwerte() {
      const da = new Set(this.db.checklisten.map((v) => v.id)), fehlt = checklistenStandard().filter((v) => !da.has(v.id));
      if (!fehlt.length) return this.melde("Die Vorschläge sind alle noch da.");
      this.db.checklisten.push(...fehlt);
    },

    // ---------- Abschluss ----------
    abschlussOffen(p) {
      return H.abschlussOffen({ bestellungen: this.projektBestellungen(p), rechnungen: this.werkstatt() ? [] : this.rechnungenVon(p), aufgaben: this.aufgabenVon(p), lager: this.lgNichtEntnommen(p) });
    },
    abschlussTrotzdem() {
      const d = this.dialog, p = this.db.projekte.find((x) => x.id === d.projektId);
      this.dialog = null;
      if (p) { this.statusSetzen(p, d.status, { bestaetigt: true }); this.melde(`${p.titel}: ${d.status}`); }
    },

    // ---------- Verlauf ----------
    verlaufSicht(p) { return H.verlaufGefiltert(p.verlauf, this.verlaufFilter, !this.werkstatt()); },

    // ---------- Änderungsprotokoll ----------
    // Vor der ersten Eingabe im Projekt wird ein Bild festgehalten; ist eine Weile Ruhe (oder wird die Seite
    // verlassen), geht der Unterschied zusammengefasst in den Verlauf. So erzeugt nicht jede Ziffer einen Eintrag.
    protokollBild(p) {
      const preise = this.werkstatt() ? null : Object.fromEntries(this.rech(p).positionen.map((x) => [x.position.id, x.einzel]));
      const k = this.db.kunden.find((x) => x.id === p.kundeId);
      return H.projektBild(Alpine.raw(p), { preise, kunde: k ? k.name || k.firma || "" : "" });
    },
    protokollStart() {
      const merken = () => {
        const p = this.seite === "projekt" ? this.projekt : null;
        if (!p) return;
        if (bild && bild.id !== p.id) this.protokollSchreiben();
        if (!bild) { try { bild = { ...this.protokollBild(p), seit: jetztIso() }; } catch { bild = null; } }
        clearTimeout(timer);
        timer = setTimeout(() => this.protokollSchreiben(), PROTOKOLL_RUHE);
      };
      document.addEventListener("pointerdown", merken, true);
      document.addEventListener("keydown", merken, true);
      window.addEventListener("hashchange", () => this.protokollSchreiben());
      document.addEventListener("visibilitychange", () => { if (document.hidden) this.protokollSchreiben(); });
    },
    protokollSchreiben() {
      clearTimeout(timer);
      const alt = bild;
      bild = null;
      if (!alt) return;
      const p = this.db.projekte.find((x) => x.id === alt.id);
      if (!p) return;
      // Inzwischen hat ein anderes Gerät dieses Projekt geändert (Teamabgleich): dessen Änderungen nicht als eigene buchen
      const ich = this.ich()?.name || "";
      if ((p.geaendert?.zeit || "") !== alt.geaendert && (p.geaendert?.wer || "") !== ich) return;
      let liste;
      try { liste = H.aenderungen(alt, this.protokollBild(p), { euro: (n) => this.euro(n), datum: (x) => this.datum(x) }); } catch { return; }
      // Der Montagetermin aus dem Termin-Fenster steht schon im Verlauf
      const schon = (p.verlauf || []).some((v) => v.zeit >= alt.seit && /^Montage geplant/.test(v.text || ""));
      for (const e of liste.reverse()) if (!(e.feld === "montage" && schon)) this.verlauf(p, e.text, { art: "aenderung", nurBuero: e.nurBuero });
    },
  };
}
