// Überstundenkonto: Feierabend-Knopf, Nachtrag vergessener Tage, eigenes Konto, Büro-Übersicht mit monatlicher
// Bestätigung. Rechenkern in stunden.js. Nur Methoden und einfacher Zustand (keine Getter).
import * as S from "./stunden.js";

const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const WT = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

export function stundenkonto() {
  return {
    stk: { monat: "", personId: "" },

    // ---------- Grundlagen ----------
    azR() { return S.regeln(this.db); },
    /** Heutiges Datum aus this.jetzt (tickt jede halbe Minute), damit Frage und Erinnerung den Tageswechsel bemerken. */
    stHeute() { return S.lokalDatum(this.jetzt || Date.now()); },
    /** Büro = Gerät in der Büro-Ansicht (Rolle mit Preisen). Am Server prüft das zusätzlich der Server. */
    stBuero() { return !this.werkstatt() && (!this.srv?.aktiv || !!(this.srv.ich?.verwalter || this.srv.ich?.preise)); },
    kontoAktiv(b = this.ich()) { return S.nimmtTeil(b); },
    stText(x) { return S.stdText(x); },
    stDauer(x) { return S.dauerText(x); },
    stWochentag(datum) { return WT[S.wochentag(datum)]; },
    stTagKurz(datum) {
      if (datum === this.stHeute()) return "Heute";
      if (datum === S.plusTage(this.stHeute(), -1)) return "Gestern";
      const d = new Date(datum + "T12:00");
      return d.toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "numeric" });
    },
    stTagLang(datum) {
      const d = new Date(datum + "T12:00"), t = d.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });
      return datum === this.stHeute() ? "Heute, " + t : datum === S.plusTage(this.stHeute(), -1) ? "Gestern, " + t : t;
    },
    stSoll(datum) { return S.sollTag(this.azR(), datum); },
    stProjektName(pid) { const p = this.db.projekte.find((x) => x.id === pid); return p ? `${p.nr} ${p.titel}` : ""; },

    // ---------- Startseite ----------
    meinFeierabend(datum = this.stHeute()) { const b = this.ich(); return b ? this.db.feierabende.find((e) => e.id === S.eintragId(b.id, datum)) || null : null; },
    feierabendOffen() { const b = this.ich(); return b && this.kontoAktiv(b) ? S.offeneTage(this.db, b, this.stHeute()) : []; },
    /** Heute ist Arbeitstag, noch kein Eintrag und der reguläre Feierabend ist nah (Einstellung fragenAb). */
    feierabendFragen() {
      const b = this.ich();
      if (!b || !this.kontoAktiv(b) || this.meinFeierabend() || this.uaHeuteGemeldet()) return false;
      const R = this.azR(), h = this.stHeute();
      if (S.freiGrund(this.db, R, b, h)) return false;
      const ende = S.minuten(S.sollTag(R, h).ende), jetzt = new Date(this.jetzt || Date.now());
      return jetzt.getHours() * 60 + jetzt.getMinutes() >= ende - Number(R.fragenAb || 0);
    },
    meinSaldo() { const b = this.ich(); return b ? S.saldo(this.db, b) : 0; },
    meinMonatSumme() { const b = this.ich(); return b ? S.monat(this.db, b, S.monatVon(this.stHeute()), this.stHeute()).summe : 0; },
    feierabendKurz(e) {
      if (!e) return "";
      if (e.art !== "arbeit") return S.eintragName(e);
      return `Feierabend ${e.ende}${e.mittagAusgelassen ? ", Mittag ausgelassen" : ""}`;
    },
    stDiff(e) { return S.tagRechnen(e).diff; },

    // ---------- Feierabend eintragen ----------
    /** Dialog für einen Tag. Ohne Eintrag mit Vorschlag (Regelzeit, Kommission aus der Stempeluhr). */
    feierabendOeffnen(datum = this.stHeute(), b = this.ich()) {
      if (!b) { this.melde("Bitte zuerst auswählen, wer an diesem Gerät arbeitet."); return this.benutzerWahl(); }
      const alt = this.db.feierabende.find((e) => e.id === S.eintragId(b.id, datum));
      const daten = alt ? JSON.parse(JSON.stringify(alt)) : S.vorschlag(this.db, b, datum);
      const eigen = b.id === this.ich()?.id;
      const gesperrt = S.gesperrt(this.db, b.id, datum);
      const darf = !gesperrt && (this.stBuero() || (eigen && S.selbstAenderbar(this.db, b.id, datum, this.stHeute())));
      this.dialog = { art: "feierabend", daten, neu: !alt, eigen, darf, gesperrt, beginnOffen: daten.beginn !== this.stSoll(datum).beginn && daten.art === "arbeit" };
    },
    /** Ein Tipp: regulärer Feierabend, keine Überstunden. */
    feierabendPuenktlich(datum = this.stHeute()) {
      const b = this.ich();
      if (!b) return this.benutzerWahl();
      if (!S.selbstAenderbar(this.db, b.id, datum, this.stHeute()) && !this.stBuero()) return this.melde("Dieser Tag ist schon abgeschlossen. Bitte im Büro melden.");
      const e = S.vorschlag(this.db, b, datum);
      this.feierabendAblegen(e, b);
      this.melde(`${this.stTagKurz(datum)}: pünktlich Schluss um ${e.ende} eingetragen.`);
    },
    fbZeit(delta) {
      const d = this.dialog?.daten;
      if (!d) return;
      const m = S.minuten(d.ende) ?? S.minuten(this.stSoll(d.datum).ende) ?? 975;
      const schritt = Number(this.azR().schritt) || 15;
      const neu = delta ? Math.round((m + delta) / schritt) * schritt : m;
      d.ende = S.uhrzeit(Math.max((S.minuten(d.beginn) ?? 0) + schritt, Math.min(23 * 60 + 45, neu)));
    },
    fbVorschlaege() {
      const d = this.dialog?.daten;
      if (!d) return [];
      const e = S.minuten(this.stSoll(d.datum).ende);
      if (e === null) return [];
      return [0, 30, 45, 60].map((x) => ({ zeit: S.uhrzeit(e + x), text: x === 0 ? "pünktlich" : (x > 0 ? "+" : "−") + S.dauerText(Math.abs(x) / 60) }));
    },
    fbMittagMoeglich() { return this.dialog?.daten?.art === "arbeit" && S.mittagMoeglich(this.azR(), this.dialog.daten); },
    fbMittagMinuten() { return this.dialog?.daten ? S.mittagMinuten(this.azR(), this.dialog.daten) : 0; },
    /** Ergebnis im Dialog, mit der Pause, wie sie gespeichert würde. */
    fbErgebnis() {
      const d = this.dialog?.daten;
      if (!d) return { diff: 0, ist: 0, soll: 0 };
      return S.tagRechnen({ ...d, pause: S.pauseVon(this.azR(), d) });
    },
    fbSaldoDanach() {
      const d = this.dialog?.daten;
      if (!d) return 0;
      const b = this.db.benutzer.find((x) => x.id === d.benutzerId);
      if (!b) return 0;
      const alt = this.db.feierabende.find((e) => e.id === d.id);
      return S.saldo(this.db, b) - (alt ? S.tagRechnen(alt).diff : 0) + this.fbErgebnis().diff;
    },
    feierabendSpeichern() {
      const d = this.dialog?.daten;
      if (!d || !this.dialog.darf) return;
      const b = this.db.benutzer.find((x) => x.id === d.benutzerId);
      if (!b) return;
      if (d.datum > this.stHeute()) return this.melde("Für die Zukunft kann noch nichts eingetragen werden.");
      if (d.art === "arbeit") {
        const bg = S.minuten(d.beginn), en = S.minuten(d.ende);
        if (bg === null || en === null) return this.melde("Bitte die Uhrzeit eintragen.");
        if (en <= bg) return this.melde("Der Feierabend liegt vor dem Arbeitsbeginn. Bitte die Uhrzeit prüfen.");
        if ((en - bg) / 60 > 14) return this.melde("Mehr als 14 Stunden? Bitte die Uhrzeit prüfen.");
      }
      const e = { ...d, pause: d.art === "arbeit" ? S.pauseVon(this.azR(), d) : 0 };
      if (e.art !== "arbeit") e.mittagAusgelassen = false;
      this.feierabendAblegen(e, b);
      const r = S.tagRechnen(e);
      this.dialog = null;
      this.melde(r.diff ? `${this.stText(r.diff)} Std. eingetragen. Konto jetzt ${this.stText(S.saldo(this.db, b))} Std.` : `Eingetragen. Konto ${this.stText(S.saldo(this.db, b))} Std.`);
    },
    /** Eintrag speichern (ersetzen, gleiche id je Person und Tag) und eine laufende Stempeluhr des Tages beenden. */
    feierabendAblegen(e, b) {
      const ich = this.ich();
      e = { ...e, person: b.name, erfasst: new Date().toISOString(), von: ich?.name || "" };
      delete e._g;
      const i = this.db.feierabende.findIndex((x) => x.id === e.id);
      if (i >= 0) this.db.feierabende.splice(i, 1, { ...this.db.feierabende[i], ...e });
      else this.db.feierabende.unshift(e);
      // Vergessen auszustempeln? Die Uhr dieser Person endet mit dem eingetragenen Feierabend.
      // Liegt der Feierabend noch in der Zukunft (Frage kommt vor Schluss), läuft die Uhr bis dahin weiter und endet dann
      // von selbst (uhrenFeierabend), damit keine Projektzeit verloren geht.
      const u = this.db.uhren.find((x) => x.benutzerId === b.id && S.lokalDatum(x.start) === e.datum);
      if (u && e.art === "arbeit") {
        const bis = new Date(`${e.datum}T${e.ende}`).getTime();
        if (bis <= new Date(u.start).getTime()) return;
        if (bis > Date.now()) u.endetUm = new Date(bis).toISOString();
        else this.uhrStop(u, true, bis);
      } else if (u && e.art !== "arbeit") delete u.endetUm;
    },
    /** Uhren beenden, deren eingetragener Feierabend erreicht ist (läuft mit dem Takt der App). */
    uhrenFeierabend() {
      const jetzt = Date.now();
      // nur die Uhr der Person an diesem Gerät (fremde beendet deren Gerät; feste id verhindert Doppelbuchung)
      for (const u of this.db.uhren.filter((x) => x.benutzerId === this.geraet.benutzerId && x.endetUm && new Date(x.endetUm).getTime() <= jetzt)) this.uhrStop(u, true, new Date(u.endetUm).getTime());
    },
    feierabendLoeschen() {
      const d = this.dialog?.daten;
      if (!d || !this.dialog.darf || this.dialog.neu) return;
      if (!confirm(`Eintrag vom ${this.datum(d.datum)} löschen?`)) return;
      this.db.feierabende = this.db.feierabende.filter((x) => x.id !== d.id);
      for (const u of this.db.uhren.filter((x) => x.benutzerId === d.benutzerId && x.endetUm)) delete u.endetUm;
      this.dialog = null;
    },

    // ---------- Seite Stundenkonto ----------
    stMonat() { return this.stk.monat || S.monatVon(this.stHeute()); },
    stMonatWechseln(n) {
      const [j, m] = this.stMonat().split("-").map(Number), d = new Date(j, m - 1 + n, 1);
      const neu = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (neu > S.monatVon(this.stHeute())) return;
      this.stk.monat = neu;
    },
    stMonatName(m = this.stMonat()) { return new Date(m + "-15T12:00").toLocaleDateString("de-DE", { month: "long", year: "numeric" }); },
    stAktuellerMonat() { return this.stMonat() === S.monatVon(this.stHeute()); },
    /** Wessen Konto gezeigt wird: Büro wählt eine Person (leer = Team-Übersicht), sonst immer das eigene. */
    stPerson() {
      if (this.stBuero()) return this.stk.personId ? this.db.benutzer.find((b) => b.id === this.stk.personId) || null : null;
      return this.ich();
    },
    stPersonWahl(b) { this.stk.personId = b ? b.id : ""; window.scrollTo?.({ top: 0 }); },
    stTeam() { return S.teamMonat(this.db, this.stMonat(), this.stHeute()); },
    stMonatBild(b) { return S.monat(this.db, b, this.stMonat(), this.stHeute()); },
    stSaldo(b) { return S.saldo(this.db, b); },
    stOffene(b) { return S.offeneTage(this.db, b, this.stHeute()); },
    stTagOeffnen(b, t) {
      if (t.eintrag?.art === "korrektur") return this.stKorrekturOeffnen(b, t.eintrag);
      // Tag aus einer genehmigten Abwesenheit: dort ansehen (und zurücknehmen), nicht als Feierabend überschreiben
      if (t.eintrag?.virtuell) { const a = this.db.abwesenheiten.find((x) => x.id === t.eintrag.abwesenheitId); return a ? this.uaOeffnen(a) : null; }
      this.feierabendOeffnen(t.datum, b);
    },
    stAndererTag(b, datum) {
      if (!datum) return;
      if (datum > this.stHeute()) return this.melde("Für die Zukunft kann noch nichts eingetragen werden.");
      if (!this.stDarfEintragen(b, datum)) return this.melde(S.gesperrt(this.db, b.id, datum) ? "Dieser Monat ist schon bestätigt." : "So weit zurück trägt das Büro nach.");
      this.feierabendOeffnen(datum, b);
    },
    stDarfEintragen(b, datum) { return this.stBuero() ? !S.gesperrt(this.db, b.id, datum) : b.id === this.ich()?.id && S.selbstAenderbar(this.db, b.id, datum, this.stHeute()); },
    stBestaetigen(b) {
      if (!this.stBuero()) return;
      const m = this.stMonatBild(b);
      if (m.fehlt && !confirm(`Bei ${b.name} fehlen im ${this.stMonatName()} noch ${m.fehlt} Tage. Trotzdem bestätigen? Fehlende Tage zählen dann mit 0 Std.`)) return;
      const a = S.abschlussBauen(this.db, b, this.stMonat(), this.stHeute(), this.ich()?.name || "Büro", new Date().toISOString());
      this.db.stundenabschluesse = [...this.db.stundenabschluesse.filter((x) => x.id !== a.id), a];
      this.melde(`${b.name}: ${this.stMonatName()} bestätigt. Saldo ${this.stText(a.saldo)} Std.`);
    },
    stAlleBestaetigen() {
      const offen = this.stTeam().filter((p) => !p.abschluss && (p.eingetragen || p.fehlt));
      if (!offen.length) return;
      const fehlt = offen.filter((p) => p.fehlt);
      if (!confirm(`${this.stMonatName()} für ${offen.length} Personen bestätigen?${fehlt.length ? ` Bei ${fehlt.map((p) => p.benutzer.name.split(" ")[0]).join(", ")} fehlen noch Tage, sie zählen mit 0 Std.` : ""}`)) return;
      const jetzt = new Date().toISOString(), von = this.ich()?.name || "Büro";
      const neu = offen.map((p) => S.abschlussBauen(this.db, p.benutzer, this.stMonat(), this.stHeute(), von, jetzt));
      const ids = new Set(neu.map((a) => a.id));
      this.db.stundenabschluesse = [...this.db.stundenabschluesse.filter((x) => !ids.has(x.id)), ...neu];
      this.melde(`${this.stMonatName()} für ${neu.length} Personen bestätigt.`);
    },
    stAufheben(b) {
      if (!this.stBuero()) return;
      if (!confirm(`Bestätigung für ${b.name} im ${this.stMonatName()} aufheben? Danach kann der Monat wieder geändert werden.`)) return;
      const aid = S.abschlussId(b.id, this.stMonat());
      this.db.stundenabschluesse = this.db.stundenabschluesse.filter((x) => x.id !== aid);
    },
    stKorrekturOeffnen(b, e = null) {
      if (!this.stBuero()) return;
      const datum = e?.datum || (this.stAktuellerMonat() ? this.stHeute() : this.stMonat() + "-" + String(new Date(...this.stMonat().split("-").map(Number), 0).getDate()).padStart(2, "0"));
      this.dialog = { art: "stKorrektur", benutzer: b, neu: !e, gesperrt: S.gesperrt(this.db, b.id, datum),
        daten: e ? { ...e, betrag: Math.abs(Number(e.stunden) || 0), richtung: Number(e.stunden) < 0 ? "ab" : "zu" } : { id: "k" + id(), benutzerId: b.id, person: b.name, datum, art: "korrektur", betrag: "", richtung: "ab", notiz: "" } };
    },
    stKorrekturSpeichern() {
      const d = this.dialog?.daten;
      if (!d || this.dialog.gesperrt) return;
      const n = Math.abs(parseFloat(String(d.betrag).replace(",", "."))) || 0;
      if (!n) return this.melde("Bitte die Stunden eintragen.");
      if (!d.datum || d.datum > this.stHeute()) return this.melde("Das Datum darf nicht in der Zukunft liegen.");
      if (S.gesperrt(this.db, d.benutzerId, d.datum)) return this.melde("Dieser Monat ist schon bestätigt.");
      const { betrag, richtung, ...rest } = d;
      const e = { ...rest, stunden: richtung === "ab" ? -n : n, erfasst: new Date().toISOString(), von: this.ich()?.name || "Büro" };
      this.db.feierabende = [e, ...this.db.feierabende.filter((x) => x.id !== e.id)];
      this.dialog = null;
      this.melde(`Korrektur ${this.stText(e.stunden)} Std. gebucht.`);
    },
    stKorrekturLoeschen() {
      const d = this.dialog?.daten;
      if (!d || this.dialog.neu || this.dialog.gesperrt || !confirm("Korrektur löschen?")) return;
      this.db.feierabende = this.db.feierabende.filter((x) => x.id !== d.id);
      this.dialog = null;
    },
    stCsv() {
      const text = S.monatCsv(this.db, this.stMonat(), this.stHeute(), (pid) => this.stProjektName(pid));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
      a.download = `stundenkonto_${this.stMonat()}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    },

    // ---------- Einstellungen ----------
    azFreierTagNeu() { this.db.regeln.arbeitszeit.freieTage.push({ id: id(), datum: this.stHeute(), bis: "", name: "Betriebsurlaub" }); },
    azFreierTagWeg(t) { this.db.regeln.arbeitszeit.freieTage = this.db.regeln.arbeitszeit.freieTage.filter((x) => x.id !== t.id); },
    azFeiertagUmschalten(name) {
      const az = this.db.regeln.arbeitszeit, aus = new Set(az.feiertageAus || []);
      aus.has(name) ? aus.delete(name) : aus.add(name);
      az.feiertageAus = [...aus];
    },
    azFeiertageJahr() { return [...S.feiertage(new Date().getFullYear(), this.azR().feiertage, []).entries()].map(([datum, name]) => ({ datum, name })); },
    azTagPause(i) { return this.stSoll(S.plusTage("2026-12-07", i)).pause; },
    azPauseNeu() { (this.db.regeln.arbeitszeit.pausen ??= []).push({ id: id(), name: "Pause", um: "15:00", min: 10, mittag: false, tage: [0, 1, 2, 3, 4] }); },
    azPauseWeg(p) { this.db.regeln.arbeitszeit.pausen = this.db.regeln.arbeitszeit.pausen.filter((x) => x.id !== p.id); },
    azPauseTag(p, wi) { const t = new Set(p.tage || []); t.has(wi) ? t.delete(wi) : t.add(wi); p.tage = [...t].sort(); },
    azTagSoll(i) { return S.sollTag(this.azR(), S.plusTage("2026-12-07", i)).stunden; },
    azWochenSoll() { return S.wochenSoll(this.azR()); },
    azWochentag(i) { return WT[i]; },
  };
}
