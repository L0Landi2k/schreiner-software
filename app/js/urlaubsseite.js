// Urlaubskonto und Abwesenheiten: Antrag am Handy, Genehmigen auf „Heute“, Team-Urlaubsplan, Krankmeldung,
// Einstellungen. Rechenkern in urlaub.js. Dazu die Rollen-Kennzeichen „nur Zeiten“ und „Status zurücksetzen und
// löschen“ sowie der sichere Gerätestart (Benutzerwahl vor allem anderen). Nur Methoden (keine Getter).
import * as U from "./urlaub.js";
import * as S from "./stunden.js";
import * as P from "./planung.js";

const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const jetzt = () => new Date().toISOString();

export function urlaubsseite() {
  return {
    ua: { jahr: "", monat: "", personId: "" },
    startFertig: false, // erst danach steht fest, ob ein Server da ist (siehe personFehlt)

    // ---------- Rollen-Kennzeichen ----------
    /** Darf Urlaub genehmigen und Krankmeldungen eintragen, sieht die Art jeder Abwesenheit. Am Server prüft das der Server. */
    uaDarf() {
      if (this.srv?.aktiv) return !!(this.srv.ich?.verwalter || this.srv.ich?.urlaub);
      if (this.personFehlt()) return false;
      const r = this.rolle(this.ich());
      return r ? P.kennzeichen(r).urlaubGenehmigen : !this.werkstatt();
    },
    /** Rolle „nur Zeiten“: nur Heute, Kalender (eigene Termine), Stundenkonto, Urlaub. */
    nurZeiten() { return this.srv?.aktiv && this.srv.ich?.nurZeiten ? true : P.kennzeichen(this.rolle(this.ich())).nurZeiten; },
    /** Status frei setzen (auch zurück) und Projekte, Kunden, Bestellungen löschen. */
    darfLoeschen() {
      if (this.personFehlt()) return false;
      const r = this.rolle(this.ich());
      return r ? P.darfLoeschen(r) : !this.werkstatt();
    },
    statusErlaubt(p, s) { return this.darfLoeschen() || P.statusErlaubt(this.db, null, p.status, s); },
    /**
     * Sicherer Gerätestart: Es gibt Personen im Betrieb, aber an diesem Gerät ist noch niemand gewählt. Bis dahin
     * zeigt das Gerät nichts mit Preisen (werkstatt() ist wahr) und die Benutzerwahl steht über allem.
     * Ein leerer Betrieb (noch keine Person angelegt) startet wie bisher mit dem Einrichtungsassistenten.
     */
    personFehlt() { return !this.srv?.aktiv && !this.ich() && this.db.benutzer.some((b) => b.name && String(b.name).trim()); },
    personWahlZeigen() { return this.startFertig && this.personFehlt() && !this.assistent && !this.dialog; },
    /** Rollen mit Preisen sind ohne PIN von jedem Gerät aus wählbar (nur ohne Server von Belang). */
    pinFehlt() { return !this.srv?.aktiv && !this.db.pinHash && this.db.rollen.some((r) => r.preise) && this.db.benutzer.some((b) => b.name); },
    /** Projekte, die eine Person mit „nur Zeiten“ auf „Heute“ sieht (eigene Termine heute und morgen, laufende Uhr). */
    nzProjekte() {
      const ids = P.eigeneProjektIds(this.db, this.ich(), this.stHeute());
      return this.db.projekte.filter((p) => ids.has(p.id));
    },
    nzAdresse(p) { const k = this.kunde(p.kundeId); return k ? [k.name || k.firma, [k.strasse, [k.plz, k.ort].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(" · ") : ""; },

    // ---------- Grundlagen ----------
    uaRegeln() { return U.regeln(this.db); },
    uaJahr() { return this.ua.jahr || this.stHeute().slice(0, 4); },
    uaJahrWechseln(n) { this.ua.jahr = String(Number(this.uaJahr()) + n); },
    uaMonat() { return this.ua.monat || S.monatVon(this.stHeute()); },
    uaMonatWechseln(n) {
      const [j, m] = this.uaMonat().split("-").map(Number), d = new Date(j, m - 1 + n, 1);
      this.ua.monat = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    },
    uaMonatName() { return new Date(this.uaMonat() + "-15T12:00").toLocaleDateString("de-DE", { month: "long", year: "numeric" }); },
    uaTage(n) { return U.tageText(n); },
    uaZahl(n) { return (Math.round(n * 100) / 100).toLocaleString("de-DE"); },
    uaArtName(a) { return U.artName(this.db, a); },
    uaZeitraum(a) { return U.zeitraumText(a) + (a.halb ? " (halber Tag)" : ""); },
    uaTageVon(a) { return U.tageZahl(this.db, a); },
    uaStatus(a) { return U.STATUS_TEXT[a.status] || a.status; },
    uaStatusKlasse(a) { return { genehmigt: "ok", beantragt: "warn", abgelehnt: "ua-nein", storniert: "" }[a.status] || ""; },
    uaWer() { return { ichId: this.ich()?.id || "", alles: this.uaDarf() }; },
    uaPerson(bid) { return this.db.benutzer.find((b) => b.id === bid) || null; },
    /** Kurzzeile für Listen: was die Person sehen darf (Art nur Büro und die Person selbst). */
    uaZeile(a) {
      const eigen = a.benutzerId === this.ich()?.id;
      return `${this.uaDarf() || eigen ? this.uaArtName(a) : "Abwesend"} · ${this.uaZeitraum(a)}`;
    },

    // ---------- Konto ----------
    uaKonto(b = this.ich(), jahr = this.uaJahr()) { return b ? U.konto(this.db, b, jahr, this.stHeute()) : null; },
    uaMeinRest() { const k = this.uaKonto(this.ich(), this.stHeute().slice(0, 4)); return k ? k.rest : 0; },
    uaTeam() { return this.db.benutzer.filter((b) => b.name && S.imBetrieb(b, this.stHeute() < this.uaJahr() + "-12-31" ? this.stHeute() : this.uaJahr() + "-12-31")).map((b) => ({ benutzer: b, ...U.konto(this.db, b, this.uaJahr(), this.stHeute()) })); },
    uaMeine() { const b = this.ich(); return b ? U.meineAktuellen(this.db, b.id, this.stHeute()) : []; },
    /** Wessen Liste die Seite zeigt: Büro wählt eine Person, sonst die eigene. */
    uaListePerson() { return this.uaDarf() && this.ua.personId ? this.uaPerson(this.ua.personId) : this.ich(); },
    uaListe() { const b = this.uaListePerson(); return b ? U.imJahr(this.db, b.id, this.uaJahr()) : []; },
    uaOffene() { return this.uaDarf() ? U.offeneAntraege(this.db) : []; },
    /** Für „Zu tun“: eine Zeile je offenem Antrag mit dem, was zur Entscheidung nötig ist. */
    uaZuTun() {
      return this.uaOffene().map((a) => {
        const b = this.uaPerson(a.benutzerId), art = U.artVon(this.db, a.art), tage = U.tageZahl(this.db, a);
        const k = b && art?.urlaub ? U.konto(this.db, b, U.jahrVon(a.von), this.stHeute()) : null;
        const fehlt = U.werFehlt(this.db, a.von, a.bis, a.benutzerId);
        return { a, b, krank: !!art?.krank, titel: `${a.person || b?.name || "?"}: ${art?.krank ? "meldet sich krank" : (art?.name || a.art)}`, unter: [this.uaZeitraum(a), this.uaTage(tage), k ? `Rest danach ${this.uaZahl(k.restFrei)}` : "", fehlt.length ? `es fehlt schon: ${fehlt.join(", ")}` : "", a.notiz].filter(Boolean).join(" · ") };
      });
    },
    uaPlan() {
      const p = U.plan(this.db, this.uaMonat(), this.uaWer()), unter = new Set(p.unter), h = this.stHeute();
      return { ...p, tage: p.tage.map((t) => ({ ...t, unter: unter.has(t.datum), heute: t.datum === h, kurz: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"][t.wt] })) };
    },
    uaZelleKlasse(c) {
      if (c.frei) return "ua-frei";
      if (c.feiertag) return "feiertag";
      if (!c.a) return c.datum === this.stHeute() ? "heute" : "";
      return (c.a.status === "beantragt" ? "beantragt" : "weg") + (c.a.halb ? " halb" : "") + (c.a.krank ? " krank" : "");
    },
    uaZelleTitel(z, c) { return c.feiertag ? c.feiertag : c.a ? `${z.benutzer.name}: ${c.a.text}${c.a.status === "beantragt" ? " (beantragt)" : ""}${c.a.halb ? ", halber Tag" : ""}` : ""; },
    uaPlanTippen(z, c) {
      const a = c.a ? this.db.abwesenheiten.find((x) => x.id === c.a.id) : null;
      if (a && (this.uaDarf() || a.benutzerId === this.ich()?.id)) return this.uaOeffnen(a);
      if (!a && !c.frei && !c.feiertag && (this.uaDarf() || z.benutzer.id === this.ich()?.id)) this.uaNeu(z.benutzer, { von: c.datum });
    },

    // ---------- Antrag ----------
    /** Nächster Arbeitstag der Person ab morgen (Vorbelegung im Antrag). */
    uaNaechsterTag(b) {
      const R = S.regeln(this.db);
      let d = S.plusTage(this.stHeute(), 1);
      for (let n = 0; n < 14 && S.freiGrund(this.db, R, b, d); n++) d = S.plusTage(d, 1);
      return d;
    },
    /** Neuer Antrag. Das Büro kann für jede Person eintragen (dann gleich genehmigt), auch Krank. */
    uaNeu(b = this.ich(), vor = {}) {
      if (!b) { this.melde("Bitte zuerst auswählen, wer an diesem Gerät arbeitet."); return this.benutzerWahl(); }
      const von = vor.von || this.uaNaechsterTag(b);
      this.dialog = { art: "abwesenheit", neu: true, buero: this.uaDarf(), daten: { id: "abw" + id(), benutzerId: b.id, von, bis: vor.bis || von, halb: false, art: vor.art || U.antragArten(this.db)[0]?.id || "", notiz: "" } };
    },
    uaOeffnen(a) { this.dialog = { art: "abwesenheit", neu: false, buero: this.uaDarf(), ablehnen: false, grund: "", daten: JSON.parse(JSON.stringify(a)) }; },
    /** Felder im Dialog änderbar: neuer Eintrag oder der eigene, noch offene Antrag. */
    uaDialogOffen() { const d = this.dialog?.daten; return !!this.dialog?.neu || (!!d && d.status === "beantragt" && d.benutzerId === this.ich()?.id); },
    uaDialogEigen() { return this.dialog?.daten?.benutzerId === this.ich()?.id; },
    /** Büro trägt eine Krankmeldung ein (ab heute, Person im Dialog wählbar). */
    uaKrankEintragen() {
      const b = this.uaListePerson() || this.ich() || this.db.benutzer.find((x) => x.name);
      if (!b) return this.melde("Bitte zuerst das Team anlegen.");
      this.uaNeu(b, { von: this.stHeute(), art: U.krankArt(this.db)?.id });
    },
    uaEintragen() { const b = this.uaListePerson() || this.ich() || (this.uaDarf() ? this.db.benutzer.find((x) => x.name) : null); this.uaNeu(b || undefined); },
    uaDialogArten() { return this.dialog?.buero ? this.uaRegeln().arten : U.antragArten(this.db); },
    uaDialogPerson() { return this.uaPerson(this.dialog?.daten?.benutzerId); },
    uaVon(wert) { const d = this.dialog.daten; d.von = wert; if (!d.bis || d.bis < wert) d.bis = wert; if (d.bis !== d.von) d.halb = false; },
    uaBis(wert) { const d = this.dialog.daten; d.bis = wert && wert >= d.von ? wert : d.von; if (d.bis !== d.von) d.halb = false; },
    /** Was der Antrag kostet und was danach übrig ist; wer fehlt; Mindestbesetzung. */
    uaVorschau() {
      const d = this.dialog?.daten, b = this.uaDialogPerson();
      if (!d || !b || !d.von) return null;
      const bis = d.bis || d.von, art = U.artVon(this.db, d.art);
      const tage = d.status === "genehmigt" ? U.tageZahl(this.db, d) : U.tageSumme(U.zaehltage(this.db, b, d.von, bis, d.halb));
      const k = U.konto(this.db, b, U.jahrVon(d.von), this.stHeute());
      // Rest danach: ein schon gespeicherter Antrag steckt in „beantragt“ bereits drin
      const gespeichert = this.db.abwesenheiten.find((x) => x.id === d.id);
      const schonDrin = gespeichert && gespeichert.status !== "abgelehnt" && gespeichert.status !== "storniert" && U.artVon(this.db, gespeichert.art)?.urlaub ? U.tageSumme(U.tageVon(this.db, gespeichert).filter((t) => U.jahrVon(t.datum) === U.jahrVon(d.von))) : 0;
      const imJahr = U.tageSumme(U.zaehltage(this.db, b, d.von, bis, d.halb).filter((t) => U.jahrVon(t.datum) === U.jahrVon(d.von)));
      return {
        tage, urlaub: !!art?.urlaub, rest: k.restFrei + schonDrin, danach: k.restFrei + schonDrin - (art?.urlaub ? imJahr : 0), jahr: U.jahrVon(d.von), ueberJahr: U.jahrVon(bis) !== U.jahrVon(d.von),
        fehlt: U.werFehlt(this.db, d.von, bis, b.id), unter: U.unterbesetzt(this.db, d.von, bis, b.id), min: this.uaRegeln().mindestbesetzung,
      };
    },
    uaUnterText(v) { return v.unter.length === 1 ? `Am ${U.datumText(v.unter[0].datum).slice(0, 6)} wären nur ${v.unter[0].da} von mindestens ${v.min} Personen da.` : `An ${v.unter.length} Tagen wären weniger als ${v.min} Personen da.`; },
    uaAblegen(a) {
      const i = this.db.abwesenheiten.findIndex((x) => x.id === a.id);
      if (i >= 0) this.db.abwesenheiten.splice(i, 1, a); else this.db.abwesenheiten.push(a);
    },
    /** Antrag stellen (Person) oder eintragen und gleich genehmigen (Büro). */
    uaSpeichern(genehmigen = false) {
      const d = this.dialog?.daten, b = this.uaDialogPerson();
      if (!d || !b) return;
      const alt = this.db.abwesenheiten.find((x) => x.id === d.id);
      if (alt && alt.status !== "beantragt") return;
      const a = { ...(alt || {}), ...U.antragNeu({ id: d.id, benutzer: b, von: d.von, bis: d.bis, halb: d.halb, art: d.art, notiz: (d.notiz || "").trim(), zeit: alt?.zeit || jetzt(), wer: this.ich()?.name || "" }) };
      const fehler = U.antragFehler(this.db, a);
      if (fehler) return this.melde(fehler);
      if (genehmigen && this.uaDarf()) {
        const r = U.genehmigen(this.db, a, { wer: this.ich()?.name || "Büro", zeit: jetzt() });
        if (r.fehler) return this.melde(r.fehler);
        this.uaAblegen(r.a);
        this.dialog = null;
        return this.melde(`${b.name}: ${r.a.artName} eingetragen (${this.uaTage(r.a.tage)}).`);
      }
      this.uaAblegen(a);
      this.dialog = null;
      this.melde(`Antrag gestellt: ${this.uaTage(U.tageZahl(this.db, a))}. Das Büro entscheidet.`);
    },
    uaGenehmigen(a) {
      if (!this.uaDarf()) return;
      const r = U.genehmigen(this.db, this.db.abwesenheiten.find((x) => x.id === a.id) || a, { wer: this.ich()?.name || "Büro", zeit: jetzt() });
      if (r.fehler) return this.melde(r.fehler);
      this.uaAblegen(r.a);
      if (this.dialog?.art === "abwesenheit") this.dialog = null;
      this.melde(`${r.a.person}: ${r.a.artName} genehmigt (${this.uaTage(r.a.tage)}).`);
    },
    uaAblehnen(a, grund = "") {
      if (!this.uaDarf()) return;
      if (!String(grund).trim()) return this.melde("Bitte kurz den Grund nennen, die Person sieht ihn auf „Heute“.");
      this.uaAblegen(U.ablehnen(this.db.abwesenheiten.find((x) => x.id === a.id) || a, { wer: this.ich()?.name || "Büro", zeit: jetzt(), grund: String(grund).trim() }));
      this.dialog = null;
      this.melde("Antrag abgelehnt.");
    },
    uaSelbstZurueck(a) { return a.benutzerId === this.ich()?.id && U.selbstZuruecknehmbar(a, this.stHeute()); },
    uaZurueck(a) {
      const buero = this.uaDarf(), eigen = a.benutzerId === this.ich()?.id;
      if (!buero && !eigen) return;
      const frage = a.status === "beantragt" ? "Antrag zurückziehen?" : buero ? `${this.uaArtName(a)} von ${a.person} (${this.uaZeitraum(a)}) zurücknehmen? Die Tage zählen dann wieder als Arbeitstage.` : "Genehmigten Urlaub zurücknehmen? Er wird wieder ein Antrag, den du ändern oder ganz zurückziehen kannst.";
      if (!confirm(frage)) return;
      const r = U.zuruecknehmen(this.db, this.db.abwesenheiten.find((x) => x.id === a.id) || a, { buero, heute: this.stHeute(), wer: this.ich()?.name || "", zeit: jetzt() });
      if (r.fehler) return this.melde(r.fehler);
      this.uaAblegen(r.a);
      this.dialog = null;
      this.melde(r.a.status === "beantragt" ? "Zurückgenommen. Der Urlaub steht wieder als Antrag da." : "Zurückgenommen.");
    },
    // ---------- Krank ----------
    /** „Bin heute krank“: Meldung für heute, das Büro bestätigt sie. */
    uaKrankMelden() {
      const b = this.ich(), art = U.krankArt(this.db);
      if (!b) return this.benutzerWahl();
      if (!art) return this.melde("Die Art „Krank“ fehlt in den Einstellungen.");
      const h = this.stHeute();
      const a = U.antragNeu({ id: "abw" + id(), benutzer: b, von: h, bis: h, art: art.id, zeit: jetzt() });
      const fehler = U.antragFehler(this.db, a);
      if (fehler) return this.melde(fehler);
      if (!confirm("Für heute krank melden? Das Büro bekommt die Meldung und bestätigt sie.")) return;
      this.uaAblegen(a);
      this.melde("Krankmeldung ist beim Büro. Gute Besserung!");
    },
    /** Heute ganztägig genehmigt abwesend (Urlaub, Krank …): der Tag zählt von selbst. */
    uaHeuteAbwesend() { const b = this.ich(); const a = b ? U.abwesendAm(this.db, b, this.stHeute(), { ichId: b.id }) : null; return a && a.status === "genehmigt" && !a.halb ? a : null; },
    uaIstKrank(a) { return !!U.artVon(this.db, a?.art)?.krank; },
    /** Heute schon krank gemeldet (noch nicht bestätigt): keine Feierabend-Frage. */
    uaHeuteGemeldet() { const b = this.ich(), h = this.stHeute(); return !!b && this.db.abwesenheiten.some((a) => a.benutzerId === b.id && a.status === "beantragt" && a.von <= h && a.bis >= h && !a.halb); },

    // ---------- Einstellungen ----------
    /** Verfallstag des Übertrags (Regel „MM-TT“) als „TT.MM.“ zeigen und setzen; leer = verfällt nicht. */
    uaVerfallText() { const v = this.uaRegeln().verfall || ""; return v ? `${v.slice(3, 5)}.${v.slice(0, 2)}.` : ""; },
    uaVerfallSetzen(text) {
      const m = String(text || "").trim().match(/^(\d{1,2})\.\s*(\d{1,2})\.?$/);
      if (!String(text || "").trim()) { this.db.regeln.urlaub.verfall = ""; return; }
      if (!m || +m[1] < 1 || +m[1] > 31 || +m[2] < 1 || +m[2] > 12) return this.melde("Bitte als Tag und Monat eintragen, z. B. 31.03.");
      this.db.regeln.urlaub.verfall = `${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    },
    uaPersonUrlaub(b) { return (b.urlaub ||= { anspruch: "", jahre: {} }); },
    uaJahrWert(b, feld) { return b.urlaub?.jahre?.[this.uaJahr()]?.[feld] ?? ""; },
    uaJahrSetzen(b, feld, wert) {
      const u = this.uaPersonUrlaub(b);
      const j = { ...(u.jahre?.[this.uaJahr()] || {}) };
      if (wert === "" || wert === null || (typeof wert === "number" && isNaN(wert))) delete j[feld]; else j[feld] = wert;
      u.jahre = { ...(u.jahre || {}), [this.uaJahr()]: j };
    },
    uaAnspruchSetzen(b, wert) { const u = this.uaPersonUrlaub(b); u.anspruch = wert === "" || isNaN(wert) ? "" : wert; },
    uaVorjahrRest(b) { return U.restFuerUebertrag(this.db, b, Number(this.uaJahr()) - 1, this.stHeute()); },
    uaVorjahrBekannt(b) { const v = String(Number(this.uaJahr()) - 1); return this.db.abwesenheiten.some((a) => a.benutzerId === b.id && U.jahrVon(a.von) === v) || !!b.urlaub?.jahre?.[v]; },
    uaArbeitstag(b, wi) { return !Array.isArray(b.arbeitstage) || !b.arbeitstage.length || b.arbeitstage.includes(wi); },
    /** Arbeitstage je Person (Teilzeit): alle Regel-Arbeitstage gewählt = kein eigener Wert. */
    uaArbeitstagUmschalten(b, wi) {
      const regel = this.db.regeln.arbeitszeit.tage.map((t, i) => (t.an ? i : -1)).filter((i) => i >= 0);
      const t = new Set(Array.isArray(b.arbeitstage) && b.arbeitstage.length ? b.arbeitstage : regel);
      t.has(wi) ? t.delete(wi) : t.add(wi);
      const neu = [...t].sort();
      if (!neu.length) return this.melde("Mindestens ein Arbeitstag.");
      if (neu.join() === regel.join()) delete b.arbeitstage; else b.arbeitstage = neu;
    },
    uaRegelTage() { return this.db.regeln.arbeitszeit.tage.map((t, i) => ({ i, an: t.an, kurz: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"][i] })).filter((t) => t.an); },
    rolleKennzeichen(r) { return P.kennzeichen(r); },
    /** Startrolle „nur Zeiten“ für Betriebe, die vor dem Urlaubskonto eingerichtet wurden. */
    rolleNurZeitenNeu() { this.db.rollen.push({ id: id(), name: "Nur Zeiten (Azubi, Aushilfe)", preise: false, kalender: "eigene", urlaubGenehmigen: false, loeschen: false, nurZeiten: true }); },
    uaArtNeu() { this.db.regeln.urlaub.arten.push({ id: "art" + id(), name: "Neue Art", urlaub: false, stunden: "soll", antrag: true }); },
    uaArtWeg(art) {
      if (art.krank) return;
      if (this.db.abwesenheiten.some((a) => a.art === art.id && a.status === "beantragt")) return this.melde("Zu dieser Art gibt es noch offene Anträge.");
      this.db.regeln.urlaub.arten = this.db.regeln.urlaub.arten.filter((x) => x.id !== art.id);
    },
  };
}
