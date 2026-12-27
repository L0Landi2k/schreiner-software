// Oberfläche der Schreiner-Plattform (Alpine.js). Alle Daten liegen im Browser (Gerätespeicher: IndexedDB,
// siehe speicher.js) und werden über „Einstellungen → Daten“ als Datei gesichert oder auf ein anderes Gerät übertragen.
import { standard, postRegelnStandard, lieferantZusatz } from "./standard.js";
import { datevStandard } from "./datev.js";
import { textbausteineErgaenzen, textbausteineNachreichen, anredeText } from "./textbausteine.js";
import { postfach } from "./postfach.js";
import * as EG from "./eingang.js";
import * as R from "./rechnen.js";
import * as AR from "./arten.js";
import { erweiterung } from "./erweitert.js";
import { post } from "./post.js";
import { team } from "./team.js";
import { cloud } from "./cloud.js";
import { vorgang, zeichnen } from "./vorgang.js";
import { csvLesen } from "./tabelle.js";
import { fotos } from "./fotos.js";
import { versand } from "./versand.js";
import { lieferpreise } from "./lieferpreise.js";
import { server } from "./server.js";
import { anfahrt } from "./anfahrt.js";
import { aufmassWerkzeug } from "./aufmass.js";
import { stundenkonto } from "./stundenkonto.js";
import { nativ, nativEinrichten } from "./nativ.js";
import { speicherOeffnen, geraetespeicher } from "./speicher.js";
import { kundenupdates } from "./kundenupdates.js";
import { akte } from "./akte.js";
import { mappe } from "./mappe.js";
import * as B from "./belege.js";
import * as L from "./lager.js";
import { lagerseite } from "./lagerseite.js";
import { zahlungsseite } from "./zahlungsseite.js";
import { bezahltNachziehen } from "./zahlungen.js";
import { urlaubsseite } from "./urlaubsseite.js";
import { angebotseite } from "./angebotseite.js";
import { artenseite } from "./artenseite.js";
import { auswertungsseite } from "./auswertungsseite.js";
import { installieren } from "./installieren.js";
import { effekteEinrichten } from "./effekte.js";

const PARAM = new URLSearchParams(location.search);
const DEMO = PARAM.has("demo");
const PROFIL = (PARAM.get("profil") || (DEMO ? "demo" : "")).replace(/[^a-z0-9]/gi, "");
const SCHLUESSEL = "schreiner-plattform-v1" + (PROFIL ? "-" + PROFIL : "");
const GERAET = SCHLUESSEL + "-geraet";
const TEIL_OBJEKTE = ["firma", "werte", "texte", "regeln", "nummern", "meta", "ki", "outlook"];

function ergaenzen(d) {
  const s = standard();
  const anfahrtUmstellen = !d.meta?.anfahrtUmgestellt; // vor dem Auffüllen prüfen, sonst setzt der Standard den Merker
  textbausteineErgaenzen(d); // vor dem Auffüllen, damit eigene alte Mail-Texte übernommen werden
  for (const k of Object.keys(s)) if (d[k] === undefined || d[k] === null) d[k] = s[k];
  for (const k of TEIL_OBJEKTE) d[k] = { ...s[k], ...d[k] };
  d.regeln.skizze = { ...s.regeln.skizze, ...(d.regeln.skizze || {}) };
  d.regeln.arbeitszeit = { ...s.regeln.arbeitszeit, ...(d.regeln.arbeitszeit || {}) };
  d.regeln.kundenUpdates = { ...s.regeln.kundenUpdates, ...(d.regeln.kundenUpdates || {}) };
  d.regeln.urlaub = { ...s.regeln.urlaub, ...(d.regeln.urlaub || {}) };
  d.regeln.dokumente = { ...s.regeln.dokumente, ...(d.regeln.dokumente || {}) };
  d.regeln.kleinauftrag = { ...s.regeln.kleinauftrag, ...(d.regeln.kleinauftrag || {}) };
  for (const k of ["zahlung", "mahnung", "erechnung"]) d.regeln[k] = { ...s.regeln[k], ...(d.regeln[k] || {}) };
  textbausteineNachreichen(d); // z. B. Baufortschritt und Fertig-Meldung (12/2026)
  // Shop-Adressen der Standard-Lieferanten bei bestehenden Nutzern nachtragen (nur wenn noch nie gesetzt)
  for (const l of d.lieferanten || []) {
    const st = s.lieferanten.find((x) => x.id === l.id);
    if (l.shopUrl === undefined) { l.shopUrl = st?.shopUrl || ""; l.shopArtikel = st?.shopArtikel || ""; }
  }
  // Seit der An- und Abfahrts-Kalkulation (12/2026) steckt die Fahrt nicht mehr als Zeile in Bausteinen:
  // einmalig die alte Anfahrt-Zeile aus der Bibliothek nehmen, sonst zählt die Fahrt doppelt.
  if (anfahrtUmstellen) {
    const alt = new Set(["anfahrt", d.regeln?.leistungAnfahrt].filter(Boolean));
    for (const b of d.bausteine || []) {
      if (!Array.isArray(b.zeilen)) continue;
      const vorher = b.zeilen.length;
      b.zeilen = b.zeilen.filter((z) => !(z.typ === "leistung" && alt.has(z.ref)));
      if (b.id === "b-anfahrt" && b.zeilen.length < vorher) Object.assign(b, { name: "Verpacken und Lieferung", titel: "Verpacken und Lieferung", beschreibung: "Verpacken, Verladen und Lieferung." });
    }
    d.meta.anfahrtUmgestellt = true;
  }
  postErgaenzen(d, s);
  // frühere Namensliste in Benutzer mit Rolle überführen
  if (Array.isArray(d.personen) && d.personen.length) {
    const namen = d.personen.filter((n) => n && n.trim());
    d.benutzer = namen.map((name, i) => s.benutzer.find((b) => b.name === name) || { id: "p" + i + Date.now().toString(36), name, rolle: "werkstatt", wochenstunden: 40 });
    d.personen = [];
  }
  bezahltNachziehen(d); // „bezahlt am“ folgt aus den Zahlungen (zahlungen.js)
  return d;
}
/** Fehlende Felder tief nachfüllen, ohne Werte des Nutzers zu überschreiben (Listen gelten als Wert). */
function tiefFuellen(ziel, vorlage) {
  for (const [k, v] of Object.entries(vorlage)) {
    if (ziel[k] === undefined || ziel[k] === null) ziel[k] = JSON.parse(JSON.stringify(v));
    else if (v && typeof v === "object" && !Array.isArray(v) && ziel[k] && typeof ziel[k] === "object" && !Array.isArray(ziel[k])) tiefFuellen(ziel[k], v);
  }
  return ziel;
}
/** Posteingang bei bestehenden Nutzern nachrüsten; alte Mails (Feld „art“) einmalig übernehmen. */
function postErgaenzen(d, s) {
  d.postRegeln = tiefFuellen(d.postRegeln && typeof d.postRegeln === "object" ? d.postRegeln : {}, postRegelnStandard());
  for (const k of ["ordner"]) if (!Array.isArray(d[k])) d[k] = [];
  for (const k of ["kiVerbrauch", "postStand"]) if (!d[k] || typeof d[k] !== "object" || Array.isArray(d[k])) d[k] = {};
  d.datev = tiefFuellen(d.datev && typeof d.datev === "object" ? d.datev : {}, datevStandard());
  d.ki = tiefFuellen(d.ki, { budgetMonat: s.ki.budgetMonat, modellPost: s.ki.modellPost, preise: s.ki.preise });
  for (const l of d.lieferanten || []) tiefFuellen(l, lieferantZusatz());
  if (!Array.isArray(d.post)) d.post = [];
  if (!Array.isArray(d.belege)) d.belege = [];
  const zeit = new Date().toISOString();
  const KLASSE = { Lieferschein: "lieferschein", "Auftragsbestätigung": "auftragsbestaetigung", Rechnung: "eingangsrechnung", Kunde: "kunde", Lieferant: "lieferant", Sonstiges: "sonstiges", Werbung: "werbung" };
  for (const m of d.post) {
    if (!m || m.klasse || !m.art) continue;
    const klasse = KLASSE[m.art] || "sonstiges";
    const pruefen = klasse === "eingangsrechnung" || m.art === "Sonstiges" || !KLASSE[m.art];
    Object.assign(m, { klasse, quelle: m.quelle || "Outlook", sicherheit: 0, stufe: "regel", grund: `aus alter Version übernommen (${m.art})`, pruefGruende: pruefen ? ["aus alter Version übernommen"] : [], prio: d.postRegeln.klassen[klasse]?.prio || 3, anhaenge: Array.isArray(m.anhaenge) ? m.anhaenge.map((a, i) => ({ id: a.id || `a${i + 1}`, name: a.name || "Anhang", typ: a.typ || "", groesse: a.groesse || 0, sha: a.sha || "", inline: false, ...(a.dateiId ? { dateiId: a.dateiId } : {}), stand: a.stand && a.stand !== "offen" ? a.stand : "nicht-lesbar", grund: a.grund || "aus alter Version, nicht gelesen" })) : [], anhangZahl: Array.isArray(m.anhaenge) ? m.anhaenge.length : m.anhang ? 1 : 0, belegIds: [], erledigt: true, antwort: { noetig: false, am: "", wie: "" }, nachweis: [{ zeit, wer: "Umstellung", was: `aus alter Version übernommen (${m.art})` }] });
    if (m.anhang && !m.anhaenge.length) m.pruefGruende = [...m.pruefGruende, "Anhang aus alter Version nicht gelesen"];
    m.stand = m.pruefGruende.length ? "pruefen" : "abgelegt";
    delete m.art;
  }
}
// Der Datenstand wird asynchron aus dem Gerätespeicher geladen. Bis dahin startet die Oberfläche nicht: Es wird
// nichts angezeigt und nichts gespeichert, was den echten Stand überschreiben könnte (siehe Start am Dateiende).
let START = null;
const startBereit = speicherOeffnen(SCHLUESSEL, PROFIL).catch((e) => ({ gesperrt: "Der Gerätespeicher ließ sich nicht öffnen (" + String(e?.message || e).slice(0, 100) + "). Bitte die Seite neu laden." }));
function neuerStand() {
  const d = standard();
  d.meta.erstellt = new Date().toISOString();
  return d;
}
/** Start nicht möglich: nichts von der Plattform zeigen, nichts speichern. Ohne Alpine, mit einfachen Mitteln. */
function startFehler(sp) {
  const el = (art, text, klasse = "") => { const e = document.createElement(art); e.textContent = text; e.className = klasse; return e; };
  const knopf = (text, klasse, f) => { const b = el("button", text, "btn " + klasse); b.onclick = f; return b; };
  const reihe = el("div", "", "reihe");
  reihe.append(knopf("Seite neu laden", "primary", () => location.reload()));
  const innen = el("div", "", "card-body stapel");
  innen.append(el("h1", "Die Plattform kann gerade nicht starten"), el("p", sp.gesperrt));
  if (sp.rohtext) {
    innen.append(el("p", "Es wurde nichts überschrieben. Du kannst die gespeicherten Daten als Datei sichern und an den Betreuer der Plattform geben."));
    reihe.append(knopf("Gespeicherte Daten als Datei sichern", "", () => herunterladen(`schreiner-plattform_rohdaten_${heute()}.json`, sp.rohtext, "application/json")));
  }
  innen.append(reihe);
  const karte = el("div", "", "card"), h = el("div", "", "start-fehler");
  karte.append(innen); h.append(karte); h.setAttribute("role", "alert");
  document.body.append(h);
  document.body.classList.add("start-gesperrt");
}
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }; // Ortszeit, nicht UTC
let letzteSicherungsDatei = null; // für „Noch einmal herunterladen“, nur im Speicher
const herunterladen = (name, inhalt, typ) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([inhalt], { type: typ }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

const SEITEN = [
  { id: "start", name: "Heute", icon: "home", zeiten: true },
  { id: "schnellpreis", name: "Schnellpreis", icon: "zap", schritt: 1, buero: true },
  { id: "projekte", name: "Projekte", icon: "folder", schritt: 2 },
  { id: "lager", name: "Material & Lager", kurz: "Lager", icon: "package", schritt: 3 },
  { id: "bestellungen", name: "Bestellungen", icon: "truck", schritt: 4 },
  { id: "posteingang", name: "Posteingang", icon: "inbox", gruppe: "Büro" },
  { id: "kalender", name: "Kalender", icon: "calendar", gruppe: "Büro", zeiten: true },
  { id: "stunden", name: "Stundenkonto", icon: "clock", gruppe: "Büro", zeiten: true },
  { id: "urlaub", name: "Urlaub", icon: "sonne", gruppe: "Büro", zeiten: true },
  { id: "rechnungen", name: "Rechnungen", icon: "receipt", gruppe: "Büro", buero: true },
  { id: "auswertung", name: "Auswertung", icon: "chart", gruppe: "Büro", buero: true },
  { id: "kunden", name: "Kunden", icon: "users", gruppe: "Büro" },
  { id: "werte", name: "Kalkulationswerte", icon: "sliders", gruppe: "Stammdaten", buero: true },
  { id: "einstellungen", name: "Einstellungen", icon: "settings", gruppe: "Stammdaten", buero: true },
];

document.addEventListener("alpine:init", () => {
  // Alpine startet, bevor der Stand geladen ist: die Wurzel so lange herausnehmen und erst danach aufbauen.
  const wurzel = document.body.getAttribute("x-data") || "app";
  document.body.removeAttribute("x-data");
  startBereit.then((sp) => {
    if (!sp.gesperrt) {
      try { sp.db = sp.daten ? ergaenzen(sp.daten) : neuerStand(); sp.daten = null; }
      catch (e) { console.warn("Gespeicherte Daten nicht lesbar", e); sp = { gesperrt: "Der gespeicherte Datenstand dieses Geräts ist nicht lesbar.", rohtext: sp.text || "" }; }
    }
    if (sp.gesperrt) return startFehler(sp);
    START = sp;
    Alpine.mutateDom(() => document.body.setAttribute("x-data", wurzel));
    Alpine.initTree(document.body);
  });
  effekteEinrichten(Alpine);
  Alpine.data("zeichnen", zeichnen);
  Alpine.data("app", () => ({
    ...geraetespeicher(START, SCHLUESSEL, { ergaenzen, verdichten: (db) => EG.verdichten(db, heute()) }),
    ...erweiterung(SCHLUESSEL, PROFIL, START.basis),
    ...post(SCHLUESSEL),
    ...postfach(SCHLUESSEL, PROFIL),
    ...team(),
    ...cloud(),
    ...vorgang(),
    ...fotos(PROFIL),
    ...versand(),
    ...lieferpreise(),
    ...server(SCHLUESSEL, START.server),
    ...anfahrt(SCHLUESSEL),
    ...aufmassWerkzeug(),
    ...stundenkonto(),
    ...nativ(),
    ...kundenupdates(),
    ...akte(),
    ...mappe(),
    ...lagerseite(),
    ...zahlungsseite(),
    ...urlaubsseite(),
    ...angebotseite(),
    ...artenseite(),
    ...auswertungsseite(),
    ...installieren(),
    speicherSchluessel: SCHLUESSEL,
    jetzt: Date.now(),
    uhr: { projektId: "", gruppe: "" },
    tpWeitere: false,
    assistent: null,
    tour: null,
    kalenderAnsicht: innerWidth < 860 ? "liste" : "woche",
    kalenderWoche: 0,
    postStatus: { laeuft: false, zieht: false, text: "", textOffen: false, filter: "", angemeldet: false, fehler: "", zuletzt: "" },
    kundeId: null,
    kundeFilter: "",
    sucheText: "",
    neuerTag: "",
    db: START.db,
    geraet: (() => { try { return { ansicht: "buero", ...JSON.parse(localStorage.getItem(GERAET) || "{}") }; } catch { return { ansicht: "buero" }; } })(),
    team: { unterstuetzt: false, verbunden: false, brauchtFreigabe: false, anmelden: false, art: "", name: "", zeit: null, status: "", fehler: "", defekt: false },
    neueRechnung: { prozent: 40, leistungsdatum: "" },
    kalenderAlle: false,
    logoOk: false,
    druckLogoOk: false,
    nrLaeuft: "", // "rechnung" | "angebot": vor dem Vergeben der Nummer wird gerade abgeglichen
    neuePin: "",
    seiten: SEITEN,
    seite: "start",
    projektId: null,
    tab: "kalkulation",
    menuOffen: false,
    meldung: "",
    _meldungTimer: null,
    gespeichert: true,
    speicherZeichen: 0,
    dbStand: 0,
    // Ansichts-Zustände
    sp: null,
    spZiel: "",
    spRechenweg: false,
    suche: { projekte: "", lager: "", kunden: "" },
    filter: { status: "", art: "", nurKnapp: false },
    offen: {},
    dialog: null, // { art, daten }
    druck: null, // { art, id }
    werteTab: "saetze",
    einstTab: "firma",
    neueZeit: { datum: heute(), person: "", stunden: "", taetigkeit: "", gruppe: "" },
    musterWahl: {},
    musterSuche: "",
    kiLaeuft: false,
    kiEingabe: "",

    init() {
      this.instInit();
      this.spNeu();
      if (DEMO && !this.db.meta.demo && !this.db.projekte.length) { this.geraet.benutzerId ||= "b2"; this.geraetSpeichern(); this.demoLaden(); }
      else if (DEMO && this.db.meta.demo && !this.db.feierabende.length) this.demoStunden(); // Demo von vor dem Stundenkonto
      // Demo: Posteingang mit den Beispielmails füllen (gleicher Weg wie echte Mails)
      if (DEMO && !this.db.post.length) setTimeout(() => this.postTestlauf({ still: true }), 400);
      this.route();
      window.addEventListener("hashchange", () => this.route());
      this.gsStart();
      // Zurück-Taste (vor allem am Handy): ein offenes Fenster schließt sich, die Seite bleibt stehen.
      // Dazu bekommt jedes Fenster einen eigenen Verlaufseintrag mit derselben Adresse.
      let fensterOffen = false;
      let selbstZurueck = 0; // eigene history.back(): der folgende popstate darf nichts schließen (sonst ginge die Druckansicht darunter mit zu)
      this.$watch("dialog", (d) => {
        const offen = !!d;
        if (offen === fensterOffen) return;
        fensterOffen = offen;
        if (offen) history.pushState({ fenster: true }, "");
        else if (history.state?.fenster) { selbstZurueck++; history.back(); } // per Knopf geschlossen und nicht weitergegangen: Eintrag wieder wegnehmen
      });
      // Die Druckansicht (Angebot, Rechnung, Protokoll) deckt alles zu: auch sie schließt die Zurück-Taste
      let druckOffen = false;
      this.$watch("druck", (d) => {
        const offen = !!d;
        if (offen === druckOffen) return;
        druckOffen = offen;
        if (offen) history.pushState({ druck: true }, "");
        else if (history.state?.druck) history.replaceState({ alt: true }, ""); // per Knopf geschlossen: nicht zurückspringen (danach öffnet oft gleich ein Fenster), Eintrag nur als erledigt markieren
      });
      window.addEventListener("popstate", (ev) => {
        if (selbstZurueck > 0) { selbstZurueck--; return; }
        if (this.dialog) { fensterOffen = false; this.dialogSchliessen(); if (this.dialog) { fensterOffen = true; history.pushState({ fenster: true }, ""); } } // Rückfrage verneint: Fenster bleibt
        else if (this.druck) { druckOffen = false; this.druck = null; }
        else if (ev.state?.fenster || ev.state?.druck || ev.state?.alt) history.back(); // liegengebliebener Eintrag eines längst geschlossenen Fensters
      });
      Alpine.effect(() => {
        const text = JSON.stringify(this.db);
        this.dbStand++; // Zähler für Ansichten, die mit dem rohen Datenstand rechnen (Posteingang)
        this.speicherZeichen = text.length;
        this.gsGeaendert(text); // entprellt in den Gerätespeicher, danach Teamabgleich anstoßen (speicher.js)
      });
      window.addEventListener("afterprint", () => document.body.classList.remove("druckt"));
      nativEinrichten((t) => this.melde(t)); // nur in der Store-App: Teilen statt Herunterladen, Drucken, Laser
      this.protokollStart(); // Änderungen an Positionen, Kunde und Montagetermin zusammengefasst in den Verlauf (akte.js)
      this.neueRechnung.prozent = this.db.werte.abschlagProzent;
      this.fotosUmziehen();
      // Vom Plattform-Server ausgeliefert: Anmeldung und Abgleich über den Server, sonst Teamdatei wie bisher
      this.serverStart().then((amServer) => {
        this.startFertig = true; // ab jetzt steht fest, ob ein Server da ist: sonst gilt die Benutzerwahl (personFehlt)
        if (amServer) this.route(); // die Ansicht kommt vom Server, die Adresse neu auswerten
        if (!amServer) { this.einladungStart(); this.teamStart(); this.assistentPruefen(); }
        this.outlookStart().finally(() => { if (amServer) return; this.kontoUebernehmen(); this.cloudStart(); this.postAutoStart(); });
      });
      setInterval(() => { if (this.db.uhren.length) this.jetzt = Date.now(); }, 1000);
      // Takt für Feierabend-Frage, Tageswechsel und Uhren mit eingetragenem Feierabend, auch ohne laufende Uhr
      const takt = () => { this.jetzt = Date.now(); this.uhrenFeierabend(); };
      setInterval(takt, 30000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) takt(); });
      setTimeout(takt, 1500);
      Alpine.effect(() => {
        const quelle = this.logoQuelle();
        this.logoOk = false;
        if (!quelle) return;
        const bild = new Image();
        bild.onload = () => { if (this.logoQuelle() === quelle) this.logoOk = true; };
        bild.src = quelle;
      });
      // Logo der Druckansicht: bei festgehaltenen Belegen das Logo von damals (siehe druckLogo)
      Alpine.effect(() => {
        const quelle = this.druck ? this.druckLogo() : "";
        this.druckLogoOk = false;
        if (!quelle) return;
        const bild = new Image();
        bild.onload = () => { if (this.druck && this.druckLogo() === quelle) this.druckLogoOk = true; };
        bild.src = quelle;
      });
    },

    // ---------- Navigation ----------
    route() {
      const [, seite = "start", a, b] = location.hash.split("/");
      const w = this.werkstatt(), nz = this.nurZeiten(); // „nur Zeiten“: keine Projekt-, Kunden- und Suchseiten
      const frei = (s) => !(w && s.buero) && (!nz || s.zeiten);
      if (seite !== "posteingang" && this.pf) this.pf.detail = false; // Blatt am Handy nicht offen stehen lassen
      if (nz && !SEITEN.some((s) => s.id === seite && s.zeiten)) this.seite = "start";
      else if (seite === "projekt" && this.db.projekte.some((p) => p.id === a)) {
        this.seite = "projekt"; this.projektId = a;
        // ohne Angabe öffnet der Reiter, in dem der nächste Schritt liegt
        this.tab = b || this.schritt(this.db.projekte.find((p) => p.id === a)).tab || (w ? "material" : "kalkulation");
        if (w && ["kalkulation", "angebot", "rechnung", "nachkalkulation"].includes(this.tab)) this.tab = "material";
        // Am Handy passt die Reiterleiste nicht ganz aufs Display: den offenen Reiter in Sicht schieben (nur waagrecht)
        this.$nextTick(() => {
          const t = document.querySelector(".seite > .tabs .tab.an"), leiste = t?.parentElement;
          if (!leiste || leiste.scrollWidth <= leiste.clientWidth) return;
          const r = t.getBoundingClientRect(), l = leiste.getBoundingClientRect();
          leiste.scrollLeft += r.left - l.left - (l.width - r.width) / 2;
        });
      } else if (seite === "kunde" && this.db.kunden.some((k) => k.id === a)) {
        if (this.kundeId !== a) this.kundeFilter = "";
        this.seite = "kunde"; this.kundeId = a;
      } else if (seite === "suche") this.seite = "suche";
      else if (SEITEN.some((s) => s.id === seite && frei(s))) { this.seite = seite; if (seite === "rechnungen") this.zl.ansicht = ["offen", "buch"].includes(a) ? a : "alle"; if (seite === "auswertung") this.auswStart(); }
      else this.seite = "start";
      this.menuOffen = false;
      this.dialog = null;
      window.scrollTo(0, 0);
    },
    gehe(seite, a, b) { location.hash = "#/" + [seite, a, b].filter(Boolean).join("/"); },
    geraetSpeichern() { localStorage.setItem(GERAET, JSON.stringify(this.geraet)); },
    navSeiten(gruppe) { const nz = this.nurZeiten(); return SEITEN.filter((s) => (s.gruppe || "") === gruppe && !(this.werkstatt() && s.buero) && (!nz || s.zeiten)); },
    aktiv(s) { return this.seite === s.id || (s.id === "projekte" && this.seite === "projekt") || (s.id === "kunden" && this.seite === "kunde"); },
    melde(text) { this.meldung = text; clearTimeout(this._meldungTimer); this._meldungTimer = setTimeout(() => (this.meldung = ""), 3200); },

    // ---------- Format ----------
    euro: R.euro, euro0: R.euro0, fmt: R.fmt,
    datum(d) { if (!d) return ""; const x = new Date(d); return isNaN(x) ? "" : x.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }); },
    standardDaten() { return standard(); },
    nummer(art) {
      const jahr = new Date().getFullYear();
      const n = (this.db.nummern[art] = R.zahl(this.db.nummern[art]) + 1);
      if (art === "kunde") return String(n);
      if (art === "projekt") return `${jahr}-${String(n).padStart(3, "0")}`;
      return `${{ angebot: "AN", bestellung: "BE", rechnung: "RE" }[art]}-${jahr}-${String(n).padStart(4, "0")}`;
    },

    // ---------- Nachschlagen ----------
    material(mid) { return R.findeMaterial(this.db, mid); },
    leistung(lid) { return R.findeLeistung(this.db, lid); },
    lieferant(lid) { return this.db.lieferanten.find((l) => l.id === lid) || null; },
    lieferantName(lid) { return this.lieferant(lid)?.name || "ohne Lieferant"; },
    // Nach dem Zusammenführen zweier Kunden zeigen alte Verweise (z. B. an Rechnungen) auf den verbleibenden Kunden
    kunde(kid) { return !kid ? null : this.db.kunden.find((k) => k.id === kid) || this.db.kunden.find((k) => (k.zusammengefuehrt || []).includes(kid)) || null; },
    kundeName(kid) { const k = this.kunde(kid); return k ? k.name || k.firma : "Kein Kunde"; },
    get projekt() { return this.db.projekte.find((p) => p.id === this.projektId) || null; },
    materialNachArt() {
      return this.db.materialarten.map((art) => ({ art, liste: this.db.materialien.filter((m) => m.art === art) })).filter((g) => g.liste.length);
    },
    leistungNachGruppe() {
      return this.db.leistungsgruppen.map((gruppe) => ({ gruppe, liste: this.db.leistungen.filter((l) => l.gruppe === gruppe) })).filter((g) => g.liste.length);
    },
    lPreis(l) { return R.leistungsPreis(this.db, l); },
    mPreis(m) { return R.materialPreis(this.db, m); },

    // ---------- Schnellpreis ----------
    spNeu() {
      const typ = this.db.moebeltypen[0];
      this.sp = { typId: "", titel: "", breite: 2000, hoehe: 2400, tiefe: 600, korpusMat: this.db.regeln.standardKorpus, frontMat: "", oberflaeche: "", oberflaecheUmfang: "fronten", tueren: 0, schubkaesten: 0, fachboeden: 0, auto: true, grifflos: false, montage: true, planung: true, stueck: 1, anfahrt: { adresse: "", km: "", minuten: "", quelle: "", ziel: "", stand: "", aus: false } };
      if (typ) this.spTyp(typ.id);
    },
    get spTypObj() { return this.db.moebeltypen.find((t) => t.id === this.sp.typId) || null; },
    spTyp(tid) {
      const t = this.db.moebeltypen.find((x) => x.id === tid);
      if (!t) return;
      const sp = this.sp;
      sp.typId = tid;
      sp.auto = true;
      // Oberfläche, die der vorige Möbeltyp von selbst gesetzt hat (z. B. Tisch geölt), geht nicht auf den nächsten über
      if (sp.oberflaecheAuto && sp.oberflaeche === sp.oberflaecheAuto) sp.oberflaeche = "";
      sp.oberflaecheAuto = "";
      if (t.tiefe) sp.tiefe = t.tiefe;
      if (t.art === "platte") { sp.korpusMat = t.material || sp.korpusMat; sp.oberflaeche = t.oberflaeche || ""; sp.oberflaecheAuto = sp.oberflaeche; sp.frontMat = ""; }
      else if (t.art === "korpus") {
        const m = this.material(sp.korpusMat);
        if (!m || m.art !== "Platte") sp.korpusMat = this.db.regeln.standardKorpus;
        if (!this.leistung(sp.oberflaeche)) sp.oberflaeche = "";
      }
      sp.planung = t.art !== "stueck";
      sp.schubkaesten = 0;
      this.spAuto();
    },
    spAuto() {
      if (!this.sp.auto) return;
      const v = R.vorschlag(this.db, this.spTypObj, this.sp.breite, this.sp.hoehe);
      this.sp.tueren = v.tueren;
      this.sp.fachboeden = v.fachboeden;
    },
    spSchritt(feld, d) { this.sp.auto = false; this.sp[feld] = Math.max(0, R.zahl(this.sp[feld]) + d); },
    get spZeilen() { return R.moebelZeilen(this.db, this.sp); },
    spAnfahrt() { return { ...this.sp.anfahrt, fahrten: R.fahrtenSchnell(this.db) }; },
    get spErg() {
      const r = R.projektRechnen(this.db, { positionen: [{ id: "sp", stueck: this.sp.stueck, zeilen: this.spZeilen }], anfahrt: this.spAnfahrt() });
      return { ...r.positionen[0], anfahrt: r.anfahrt };
    },
    spTitel() {
      const t = this.spTypObj;
      if (this.sp.titel) return this.sp.titel;
      if (!t) return "Position";
      if (t.art === "stueck") return t.name;
      const masse = t.art === "platte" ? `${this.fmt(this.sp.breite)} × ${this.fmt(this.sp.tiefe)} mm` : `${this.fmt(this.sp.breite)} × ${this.fmt(this.sp.hoehe)} × ${this.fmt(this.sp.tiefe)} mm`;
      return `${t.name} ${masse}`;
    },
    spBeschreibung() {
      const t = this.spTypObj, sp = this.sp, teile = [];
      if (!t) return "";
      if (t.text) teile.push(t.text);
      if (t.art !== "stueck") {
        const k = this.material(sp.korpusMat), f = this.material(sp.frontMat), o = this.leistung(sp.oberflaeche);
        if (k) teile.push((t.art === "korpus" ? "Korpus: " : "Material: ") + k.name + ".");
        if (t.art === "korpus" && f) teile.push("Fronten: " + f.name + ".");
        if (o) teile.push("Oberfläche: " + o.name + ".");
      }
      if (t.art === "korpus") {
        const a = [];
        if (R.zahl(sp.tueren) > 0) a.push(`${sp.tueren} Türen`);
        if (R.zahl(sp.schubkaesten) > 0) a.push(`${sp.schubkaesten} Schubkästen`);
        if (R.zahl(sp.fachboeden) > 0) a.push(`${sp.fachboeden} Fachböden`);
        if (a.length) teile.push(a.join(", ") + (sp.grifflos ? ", grifflos (Tip-On)." : "."));
      }
      if (sp.montage) teile.push("Inklusive Lieferung und Montage.");
      return teile.join(" ");
    },
    spPosition() {
      const eingabe = JSON.parse(JSON.stringify(this.sp));
      delete eingabe.anfahrt; // gehört zum Projekt, nicht zur Position
      return { id: id(), titel: this.spTitel(), beschreibung: this.spBeschreibung(), stueck: R.stueckZahl(this.sp.stueck), preisManuell: null, eingabe, zeilen: this.spZeilen.map((z) => ({ id: id(), ...z })) };
    },
    spUebernehmen() {
      // Doppelklick: Der zweite Klick käme nach dem Zurücksetzen und würde ein zweites Projekt anlegen
      if (Date.now() - (this._spKlick || 0) < 1200) return;
      this._spKlick = Date.now();
      let p = this.db.projekte.find((x) => x.id === this.spZiel);
      const neu = !p;
      if (!p) {
        p = this.projektAnlegen(this.spTitel());
      }
      // Anfahrt aus dem Schnellpreis übernehmen, wenn das Projekt noch keine Entfernung kennt. Ältere Projekte
      // ohne Anfahrt (Fahrt steckt dort noch als Zeile in den Positionen) bleiben unberührt.
      if (!p.auftragStand && (neu || p.anfahrt) && !p.anfahrt?.aus && !R.zahl(p.anfahrt?.km)) p.anfahrt = { ...JSON.parse(JSON.stringify(this.sp.anfahrt)), fahrten: p.anfahrt?.fahrten?.length ? p.anfahrt.fahrten : R.fahrtenSchnell(this.db) };
      const pos = this.posHinzu(p, this.spPosition());
      this.melde(`Position in Kommission ${p.nr} übernommen${pos.nachtrag ? " (als Nachtrag)" : ""}.`);
      this.spZiel = "";
      const pid = p.id;
      this.spNeu();
      this.gehe("projekt", pid, "kalkulation");
    },

    // ---------- Projekte ----------
    projektAnlegen(titel = "") {
      const p = { id: id(), nr: this.nummer("projekt"), titel, kundeId: "", status: AR.statusName(this.db, "anfrage"), erstellt: heute(), rabatt: 0, positionen: [], notizen: "", montageTermin: "", angebotNr: "", angebotDatum: "", betreff: "", entnommen: false, tags: [], anfahrt: this.anfahrtNeu(), verlauf: [{ zeit: new Date().toISOString(), text: "Projekt angelegt" }] };
      this.db.projekte.unshift(p);
      return this.db.projekte[0];
    },
    /** Neue Anfrage: ein Fenster für „Was?“ und „Für wen?“, danach steht das Projekt mit Kunde und Titel. */
    projektNeu(kunde = null) { this.dialog = { art: "anfrage", artId: "auftrag", alsAuftrag: true, klein: { stunden: "", material: "", festpreis: "" }, titel: "", kundeText: kunde ? this.kundeEtikett(kunde) : "", k: { anrede: "", telefon: "", email: "", strasse: "", plz: "", ort: "" } }; },
    kundeEtikett(k) { return (k.name || k.firma || "") + (k.ort ? ", " + k.ort : ""); },
    /** Der bestehende Kunde zum eingetippten Text: genau die Auswahl aus der Liste oder ein eindeutiger Name. */
    anfrageKunde() {
      const t = (this.dialog?.kundeText || "").trim().toLowerCase();
      if (!t) return null;
      const genau = this.db.kunden.find((k) => this.kundeEtikett(k).toLowerCase() === t);
      if (genau) return genau;
      const gleich = this.db.kunden.filter((k) => [k.name, k.firma].some((n) => (n || "").trim().toLowerCase() === t));
      return gleich.length === 1 ? gleich[0] : null;
    },
    anfrageAnlegen() {
      const d = this.dialog, titel = d.titel.trim(), name = d.kundeText.trim();
      if (!titel) return this.melde("Bitte kurz eintragen, worum es geht, z. B. „Einbauschrank Flur“.");
      let k = this.anfrageKunde();
      if (!k && name) {
        k = { id: id(), nr: this.nummer("kunde"), anrede: d.k.anrede, name, firma: "", strasse: d.k.strasse.trim(), plz: d.k.plz.trim(), ort: d.k.ort.trim(), telefon: d.k.telefon.trim(), email: d.k.email.trim(), notiz: "" };
        this.db.kunden.unshift(k);
      }
      const p = this.projektAnlegen(titel);
      if (k) { p.kundeId = k.id; this.anfahrtVomKunden(p); }
      const kurz = this.anfrageKleinFertig(p, d); // Projektart; Kleinauftrag: die eine Zeile, auf Wunsch gleich als Auftrag
      this.dialog = null;
      this.gehe("projekt", p.id, kurz ? "" : "aufmass");
    },
    projektLoeschen(p) {
      if (!this.darfLoeschen()) return this.melde("Projekte löscht das Büro.");
      // Rechnungen (auch stornierte) müssen ihr Projekt behalten: nicht löschen, sondern abschließen
      const re = this.db.rechnungen.filter((r) => r.projektId === p.id);
      if (re.length) { this.melde(`Zu diesem Projekt gibt es ${re.length === 1 ? "eine Rechnung" : re.length + " Rechnungen"} (${re.map((r) => r.nr).slice(0, 3).join(", ")}${re.length > 3 ? " …" : ""}). Es kann nicht gelöscht werden, nur abgeschlossen.`); this.dialog = { art: "hinweis", titel: "Projekt bleibt erhalten", text: `Zu Projekt ${p.nr} „${p.titel}“ gibt es ${re.length === 1 ? "eine Rechnung" : re.length + " Rechnungen"} (${re.map((r) => r.nr).join(", ")}). Rechnungen müssen aufbewahrt werden und brauchen ihr Projekt. Du kannst das Projekt abschließen; löschen geht nicht.` }; return; }
      const zeiten = this.db.zeiten.filter((z) => z.projektId === p.id).length;
      if (!confirm(`Projekt ${p.nr} „${p.titel}“ wirklich löschen?${zeiten ? `\n\nDie ${zeiten} gebuchten Zeiten dieses Projekts werden mit gelöscht.` : ""}`)) return;
      this.db.projekte = this.db.projekte.filter((x) => x.id !== p.id);
      this.db.zeiten = this.db.zeiten.filter((z) => z.projektId !== p.id);
      this.gehe("projekte");
    },
    rech(p) { return R.projektRechnen(this.db, p); },
    posRech(pos, p) { return (p && this.rech(p).positionen.find((x) => x.position.id === pos.id)) || R.positionRechnen(this.db, pos); },
    zRech(z) { return R.zeileRechnen(this.db, z); },
    projekteGefiltert() {
      const q = this.suche.projekte.trim().toLowerCase().split(/\s+/).filter(Boolean);
      return this.db.projekte.filter((p) => {
        if (this.filter.status && p.status !== this.filter.status) return false;
        const text = [p.nr, p.titel, this.kundeName(p.kundeId), ...(p.tags || []), ...this.autoTags(p)].join(" ").toLowerCase();
        return q.every((w) => text.includes(w));
      });
    },
    statusZahl(s) { return this.db.projekte.filter((p) => p.status === s).length; },
    statusSumme(s) { return this.db.projekte.filter((p) => p.status === s).reduce((n, p) => n + this.rech(p).netto, 0); },
    posNeu(p) { const pos = this.posHinzu(p, { id: id(), titel: "Neue Position", beschreibung: "", stueck: 1, preisManuell: null, eingabe: null, zeilen: [] }); this.offen[pos.id] = true; },
    posKopie(p, pos) { const k = JSON.parse(JSON.stringify(pos)); k.id = id(); k.titel += " (Kopie)"; k.zeilen.forEach((z) => (z.id = id())); delete k.nachtrag; if (p.auftragStand) k.nachtrag = heute(); p.positionen.splice(p.positionen.indexOf(pos) + 1, 0, k); },
    posLoeschen(p, pos) { if (confirm(`Position „${pos.titel}“ löschen?`)) p.positionen = p.positionen.filter((x) => x.id !== pos.id); },
    zeileNeu(pos, wert) {
      if (!wert) return;
      const [typ, ref] = wert.split(":");
      if (typ === "frei") pos.zeilen.push({ id: id(), typ: "frei", name: "", menge: 1, stunden: 0, betrag: 0 });
      else pos.zeilen.push({ id: id(), typ, ref, menge: 1 });
    },
    zeileLoeschen(pos, z) { pos.zeilen = pos.zeilen.filter((x) => x.id !== z.id); },
    zeilenVon(pos, art) { return pos.zeilen.filter((z) => (art === "material" ? z.typ === "material" : z.typ !== "material")); },
    posAusSchnellpreis(p) { this.spZiel = p.id; this.spAnfahrtVon(p); this.gehe("schnellpreis"); },
    /** Schnellpreis für ein bestehendes Projekt: dessen Anfahrt (oder die Kundenadresse) gilt, nicht der Richtwert. */
    spAnfahrtVon(p) {
      const pa = p.anfahrt;
      if (pa && !pa.aus && R.zahl(pa.km) > 0) Object.assign(this.sp.anfahrt, { adresse: pa.adresse, km: pa.km, minuten: pa.minuten, quelle: pa.quelle, ziel: pa.ziel, stand: pa.stand });
      else this.anfahrtVomKunden(p, this.sp.anfahrt);
    },

    // ---------- Angebot ----------
    angebotErstellen(p) {
      if (!p.angebotNr) { p.angebotNr = this.nummer("angebot"); p.angebotDatum = heute(); this.verlauf(p, `Angebot ${p.angebotNr} erstellt`); }
      if (!p.betreff) p.betreff = p.titel;
      if (AR.inPhase(this.db, p, "anfrage") && AR.phasenVon(this.db, p).includes("angebot")) this.statusSetzen(p, AR.statusName(this.db, "angebot"));
    },
    /** Angebotsnummer vergeben, falls noch keine da ist (vorher abgleichen). Liefert das frische Projekt oder null. */
    async angebotBereit(p) {
      if (!p.angebotNr) {
        if (this.nrLaeuft) return null;
        const id0 = p.id;
        if (!(await this.nummerVorbereiten("angebot"))) return null;
        p = this.db.projekte.find((x) => x.id === id0);
        if (!p) return null;
      }
      const neu = !p.angebotNr, pid = p.id;
      this.angebotErstellen(p);
      if (neu) { await this.nummerMelden("angebot"); p = this.db.projekte.find((x) => x.id === pid) || null; }
      return p;
    },
    async angebotZeigen(p) { p = await this.angebotBereit(p); if (p) this.druck = { art: "angebot", id: p.id }; },
    // ----- Festgehaltene Fassungen des Angebots (belege.js) -----
    angebotJetzt(p, nachtrag = false) { return B.angebotFassung(this.db, p, this.kunde(p.kundeId), { heute: heute(), nachtrag }); },
    angebotLetzte(p) { return B.letzteFassung(p); },
    angebotAbweichung(p) { const f = B.letzteFassung(p); return f ? B.angebotAbweichung(f, this.angebotJetzt(p)) : { abweichend: false, betrag: 0 }; },
    fassungZeigen(p, f = B.letzteFassung(p)) { if (f) this.druck = { art: "angebot", id: p.id, fassung: f.id }; },
    /** Was die Druckansicht als Angebot zeigt: die gewählte festgehaltene Fassung oder den Stand von jetzt. */
    druckAngebot() {
      const p = this.druckProjekt;
      if (!p) return null;
      const f = this.druck.fassung && (p.angebotFassungen || []).find((x) => x.id === this.druck.fassung);
      return f || this.angebotJetzt(p, !!this.druck.nachtrag);
    },
    /** Firma des Belegs in der Druckansicht: bei Rechnungen und gesendeten Angeboten der Stand von damals. */
    druckFirma() {
      const r = this.druckRechnung() || this.druckMahnung()?.r;
      if (r) return B.rechnungSicht(this.db, r).firma;
      const p = this.druck?.fassung ? this.druckProjekt : null;
      const f = p && (p.angebotFassungen || []).find((x) => x.id === this.druck.fassung);
      return f?.firma || B.firmaStand(this.db.firma);
    },
    druckFirmaZeilen() { return B.firmaZeilen(this.druckFirma()); },
    druckLogo() { return B.logoZuStand(this.druckFirma(), this.db.firma); },
    druckRechnungSicht() { const r = this.druckRechnung(); return r ? B.rechnungSicht(this.db, r) : null; },
    // ----- Eingaben begrenzen -----
    stueckSetzen(pos, el) {
      const n = R.stueckZahl(el.value);
      if (String(n) !== String(el.value).trim()) this.melde("Stückzahl: nur ganze Stück ab 1.");
      pos.stueck = n; el.value = n;
    },
    /** Menge oder Stunden einer Zeile: nie negativ. */
    mengeSetzen(z, feld, el) {
      let n = R.zahl(el.value);
      if (n < 0) { n = 0; this.melde(feld === "stunden" ? "Stunden können nicht negativ sein." : "Die Menge kann nicht negativ sein."); }
      z[feld] = n; el.value = n;
    },
    preisHandSetzen(pos, el) {
      if (String(el.value).trim() === "") { pos.preisManuell = null; return; }
      const n = Math.round((R.zahl(el.value) + Number.EPSILON) * 100) / 100;
      if (n !== R.zahl(el.value)) this.melde("Preis von Hand auf ganze Cent gerundet.");
      pos.preisManuell = n; el.value = n;
    },
    /** Hinweis in der Kalkulation, wenn der Preis einer Position seit dem Auftrag feststeht. */
    festText(pos, p) {
      const x = this.posRech(pos, p);
      if (!x.fest) return "";
      let t = "Preis laut Auftrag vom " + this.datum(p.auftragStand?.datum);
      if (pos.lautAuftrag) return t + ". Was danach geändert wurde, steht im Nachtrag oder wird nicht berechnet.";
      if (x.mengeDelta) return t + `; ${Math.abs(x.mengeDelta)} Stück ${x.mengeDelta > 0 ? "mehr" : "weniger"} zum beauftragten Stückpreis.`;
      if (Math.abs(x.heuteGesamt - x.gesamt) >= 0.01) t += `; mit heutigen Werten wären es ${this.euro(x.heuteGesamt)}`;
      return t + ".";
    },
    gueltigBis(p) { const d = new Date(p.angebotDatum || heute()); d.setDate(d.getDate() + R.zahl(this.db.werte.angebotGueltigTage)); return this.datum(d); },
    text(schluessel) {
      return (this.db.texte[schluessel] || "").replaceAll("{zahlungsziel}", this.db.werte.zahlungszielTage).replaceAll("{gueltig}", this.db.werte.angebotGueltigTage).replaceAll("{faellig}", this.datum(this.druckRechnung()?.faelligAm));
    },
    anrede(p, kunde) { return anredeText(kunde || this.kunde(p?.kundeId)); },
    drucken() { document.body.classList.add("druckt"); setTimeout(() => window.print(), 50); },
    get druckProjekt() { return this.druck?.art === "angebot" ? this.db.projekte.find((p) => p.id === this.druck.id) : null; },
    get druckBestellung() { return this.druck?.art === "bestellung" ? this.db.bestellungen.find((b) => b.id === this.druck.id) : null; },
    logoQuelle() { return this.db.firma.logo || this.db.firma.logoUrl || ""; },

    // ---------- Material, Lager ----------
    bedarf(p) { return R.materialBedarf(this.db, p); },
    lagerGefiltert() {
      const q = this.suche.lager.trim().toLowerCase();
      return this.db.materialien.filter((m) => (!this.filter.art || m.art === this.filter.art) && (!this.filter.nurKnapp || this.knapp(m)) && (!q || [m.name, m.artnr, this.lieferantName(m.lieferant)].join(" ").toLowerCase().includes(q)));
    },
    /** Unter Mindestbestand: frei verfügbar (Bestand − reserviert) samt offener Lagerbestellung reicht nicht. */
    knapp(m) { return this.lgLage(m).knapp; },
    knappe() { return this.db.materialien.filter((m) => this.knapp(m)); },
    lagerwert() { return this.db.materialien.reduce((s, m) => s + R.zahl(m.bestand) * R.zahl(m.preis), 0); },
    /** Bestand ändern, immer mit Eintrag im Lagerbuch (wer, wann, wofür, Bestand danach). extra = { art, projekt }. */
    buchen(m, menge, grund, extra = {}) {
      const ich = this.ich?.();
      const e = L.lagerBuchen(this.db, m, menge, { grund, wer: ich?.name || "", benutzerId: ich?.id || "", id: "lb" + id(), ...extra });
      if (!this.srv?.aktiv && this.db.lagerbuch.length > 500) this.db.lagerbuch.length = 500; // Server-Betrieb: Server hält alles
      return e;
    },
    matNeu() {
      const m = { id: id(), name: "", art: this.filter.art || this.db.materialarten[0], einheit: "Stk", preis: 0, verschnitt: 0, lieferant: "", artnr: "", formatL: 0, formatB: 0, bestand: 0, mindest: 0, lager: false };
      this.dialog = { art: "material", neu: true, daten: m, buchung: "" };
    },
    matBearbeiten(m) { this.dialog = { art: "material", neu: false, daten: m, buchung: "", preisVorher: m.preis }; },
    matSpeichern() {
      const d = this.dialog;
      if (!d.daten.name.trim()) return this.melde("Bitte eine Bezeichnung eintragen.");
      if (d.neu) {
        // Anfangsbestand als Buchung, damit das Lagerbuch von Anfang an stimmt
        const start = R.zahl(d.daten.bestand);
        d.daten.bestand = 0;
        this.db.materialien.push(d.daten);
        if (start > 0) this.buchen(this.db.materialien.at(-1), start, "Anfangsbestand", { art: "korrektur" });
      }
      else this.preisVonHand(d.daten, d.preisVorher);
      this.dialog = null;
    },
    matLoeschen(m) {
      if (!this.darfLoeschen()) return this.melde("Material löscht das Büro.");
      if (!confirm(`„${m.name}“ löschen? Bestehende Kalkulationen zeigen die Zeile dann als fehlend.`)) return;
      this.db.materialien = this.db.materialien.filter((x) => x.id !== m.id);
      this.dialog = null;
    },
    /**
     * „Alles entnehmen“ in einem Schritt: was für den Auftrag im Lager liegt, ausbuchen. Die Mengen stehen danach am
     * Auftrag (`entnahme`), damit sie nicht noch einmal bestellt werden. Einzelne Mengen, Zusatz-Material und
     * Rückgaben: Fenster „Material entnehmen“ (lagerseite.js).
     */
    entnehmen(p, ohneFrage = false) {
      const liste = L.entnahmeZeilen(this.db, p).filter((z) => z.bereit > 0);
      if (!liste.length) return this.melde("Für dieses Projekt liegt nichts im Lager.");
      if (!ohneFrage && !confirm(`${liste.length} ${liste.length === 1 ? "Material" : "Materialien"} für Projekt ${p.nr} aus dem Lager ausbuchen?`)) return;
      this.lgEntnahmeBuchen(p, liste.map((z) => ({ material: z.material, menge: z.bereit })));
    },

    // ---------- Bestellungen ----------
    bestellungAnlegen(lieferantId, zeilen, art = "Bestellung", projekt = null) {
      const b = { id: id(), nr: this.nummer("bestellung"), art, lieferantId, projektId: projekt?.id || "", datum: heute(), status: "offen", notiz: "", zeilen };
      this.db.bestellungen.unshift(b);
      if (projekt) this.verlauf(projekt, `${art} ${b.nr} an ${this.lieferantName(lieferantId)} angelegt`);
      return b;
    },
    bestellungenAusBedarf(p) {
      const liste = this.bedarf(p).filter((b) => b.bestellen > 0);
      if (!liste.length) return this.melde("Alles Material ist im Lager vorhanden.");
      const schon = this.projektBestellungen(p).filter((b) => b.art === "Bestellung").length;
      if (schon && !confirm(`Für dieses Projekt gibt es schon ${schon} Bestellung(en). Trotzdem neue anlegen?`)) return;
      const gruppen = {};
      for (const b of liste) (gruppen[b.material.lieferant || ""] ||= []).push(this.bestellZeile(b.material, b.bestellen, b.platten));
      for (const [lid, zeilen] of Object.entries(gruppen)) this.bestellungAnlegen(lid, zeilen, "Bestellung", p);
      this.melde(`${Object.keys(gruppen).length} Bestellung(en) angelegt.`);
    },
    bestellZeile(m, menge, platten = null) {
      return { id: id(), materialId: m.id, name: m.name, artnr: m.artnr || "", menge, einheit: m.einheit, preis: R.zahl(m.preis), hinweis: platten ? `${platten} Platte${platten === 1 ? "" : "n"} ${m.formatL} × ${m.formatB} mm` : "" };
    },
    nachbestellen() {
      const gruppen = {};
      // auffüllen, was frei verfügbar und fürs Lager unterwegs ist (nicht doppelt nachbestellen)
      for (const m of this.knappe()) { const n = this.lgLage(m).nachbestellen; (gruppen[m.lieferant || ""] ||= []).push(this.bestellZeile(m, n.menge, n.platten)); }
      const n = Object.keys(gruppen).length;
      if (!n) return this.melde("Kein Material unter Mindestbestand.");
      for (const [lid, zeilen] of Object.entries(gruppen)) this.bestellungAnlegen(lid, zeilen);
      this.melde(`${n} Nachbestellung(en) angelegt.`);
      this.gehe("bestellungen");
    },
    bestWert(b) { return b.zeilen.reduce((s, z) => s + R.zahl(z.menge) * R.zahl(z.preis), 0); },
    bestProjekt(b) { return this.db.projekte.find((p) => p.id === b.projektId) || null; },
    bestOeffnen(b) { this.dialog = { art: "bestellung", daten: b }; },
    bestWeiter(b) {
      if (b.status === "offen") b.status = "bestellt";
      else if (b.status === "bestellt") {
        b.status = "geliefert";
        if (b.art === "Bestellung") {
          // nur buchen, was nicht schon über einen Lieferschein eingegangen ist
          for (const z of b.zeilen) { const m = this.material(z.materialId); const rest = Math.max(0, R.zahl(z.menge) - R.zahl(z.geliefert)); if (m) this.buchen(m, rest, `Lieferung ${b.nr}`, { art: "zugang", projekt: this.bestProjekt(b) }); z.geliefert = R.zahl(z.menge); }
          this.melde("Lieferung ins Lager gebucht.");
        }
        const p = this.bestProjekt(b);
        if (p) this.verlauf(p, `${b.art} ${b.nr} geliefert`);
      }
    },
    bestLoeschen(b) { if (!this.darfLoeschen()) return this.melde("Bestellungen löscht das Büro."); if (confirm(`${b.art} ${b.nr} löschen?`)) { this.db.bestellungen = this.db.bestellungen.filter((x) => x.id !== b.id); this.dialog = null; } },
    bestText(b) {
      const f = this.db.firma, l = this.lieferant(b.lieferantId), p = this.bestProjekt(b);
      const zeilen = b.zeilen.map((z, i) => `${i + 1}. ${this.fmt(z.menge)} ${z.einheit}  ${z.name}${z.artnr ? "  (Art.-Nr. " + z.artnr + ")" : ""}${z.hinweis ? "  – " + z.hinweis : ""}`);
      return [this.db.texte[b.art === "Muster" ? "muster" : "bestellung"], "", ...zeilen, "", p ? `Kommission: ${p.nr} ${p.titel}` : null, l?.kundennr ? `Unsere Kundennummer: ${l.kundennr}` : null, b.notiz || null, "", this.db.texte.gruss, f.name, `${f.strasse}, ${f.plz} ${f.ort}`, f.telefon ? `Tel. ${f.telefon}` : null].filter((x) => x !== null).join("\n");
    },
    bestMail(b) {
      const l = this.lieferant(b.lieferantId);
      const betreff = `${b.art === "Muster" ? "Musteranfrage" : "Bestellung"} ${b.nr}`;
      location.href = `mailto:${encodeURIComponent(l?.email || "")}?subject=${encodeURIComponent(betreff)}&body=${encodeURIComponent(this.bestText(b))}`;
    },
    async bestKopieren(b) {
      try { await navigator.clipboard.writeText(this.bestText(b)); this.melde("Text in die Zwischenablage kopiert."); }
      catch { this.melde("Kopieren nicht möglich – bitte E-Mail oder CSV nutzen."); }
    },
    bestCsv(b) {
      const q = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
      const kopf = ["Pos", "Artikelnummer", "Bezeichnung", "Menge", "Einheit", "Hinweis", "Einzelpreis netto"];
      const rows = b.zeilen.map((z, i) => [i + 1, z.artnr, z.name, String(z.menge).replace(".", ","), z.einheit, z.hinweis, String(z.preis).replace(".", ",")]);
      herunterladen(`${b.nr}_${this.lieferantName(b.lieferantId).replace(/\s+/g, "-")}.csv`, "﻿" + [kopf, ...rows].map((r) => r.map(q).join(";")).join("\r\n"), "text/csv;charset=utf-8");
    },
    bestDruck(b) { this.dialog = null; this.druck = { art: "bestellung", id: b.id }; },
    musterOeffnen() { this.musterWahl = {}; this.musterSuche = ""; this.dialog = { art: "muster" }; },
    musterListe() { const q = this.musterSuche.trim().toLowerCase(); return this.db.materialien.filter((m) => !q || m.name.toLowerCase().includes(q)); },
    musterAnzahl() { return Object.values(this.musterWahl).filter(Boolean).length; },
    musterAnlegen() {
      const gruppen = {};
      for (const m of this.db.materialien) if (this.musterWahl[m.id]) (gruppen[m.lieferant || ""] ||= []).push({ ...this.bestellZeile(m, 1), einheit: "Muster", preis: 0 });
      if (!Object.keys(gruppen).length) return this.melde("Bitte mindestens ein Material auswählen.");
      for (const [lid, zeilen] of Object.entries(gruppen)) this.bestellungAnlegen(lid, zeilen, "Muster", this.seite === "projekt" ? this.projekt : null);
      this.dialog = null;
      this.melde("Musteranfrage angelegt.");
      if (this.seite !== "projekt") this.gehe("bestellungen");
    },
    projektBestellungen(p) { return this.db.bestellungen.filter((b) => b.projektId === p.id); },
    offeneBestellungen() { return this.db.bestellungen.filter((b) => b.status !== "geliefert"); },

    // ---------- Kunden ----------
    kundenGefiltert() {
      const q = this.suche.kunden.trim().toLowerCase();
      return this.db.kunden.filter((k) => !q || [k.nr, k.name, k.firma, k.ort, k.email].join(" ").toLowerCase().includes(q));
    },
    kundeNeu(fuerProjekt = null) {
      this.dialog = { art: "kunde", neu: true, fuerProjekt, daten: { id: id(), nr: "", anrede: "", name: "", firma: "", strasse: "", plz: "", ort: "", telefon: "", email: "", notiz: "" } };
    },
    kundeBearbeiten(k) { this.dialog = { art: "kunde", neu: false, daten: k }; },
    kundeSpeichern() {
      const d = this.dialog;
      if (!d.daten.name.trim() && !d.daten.firma.trim()) return this.melde("Bitte Name oder Firma eintragen.");
      if (d.neu) { d.daten.nr = this.nummer("kunde"); this.db.kunden.unshift(d.daten); if (d.fuerProjekt) { d.fuerProjekt.kundeId = d.daten.id; this.anfahrtVomKunden(d.fuerProjekt); } }
      this.dialog = null;
    },
    kundeLoeschen(k) {
      if (!this.darfLoeschen()) return this.melde("Kunden löscht das Büro.");
      if (this.db.projekte.some((p) => p.kundeId === k.id)) return this.melde("Der Kunde hat Projekte und kann nicht gelöscht werden.");
      if (confirm(`Kunde „${k.name || k.firma}“ löschen?`)) { this.dialog = null; if (this.seite === "kunde") this.gehe("kunden"); this.$nextTick(() => (this.db.kunden = this.db.kunden.filter((x) => x.id !== k.id))); }
    },
    kundenProjekte(k) { return this.db.projekte.filter((p) => p.kundeId === k.id); },

    // ---------- Zeiten ----------
    zeitenVon(p) { return this.db.zeiten.filter((z) => z.projektId === p.id); },
    istStunden(p) { return this.zeitenVon(p).reduce((s, z) => s + R.zahl(z.stunden), 0); },
    zeitBuchen(p) {
      const z = this.neueZeit;
      if (!R.zahl(z.stunden)) return this.melde("Bitte Stunden eintragen.");
      if (R.zahl(z.stunden) < 0) return this.melde("Stunden können nicht negativ sein. Eine falsche Buchung bitte löschen.");
      this.db.zeiten.unshift({ id: id(), projektId: p.id, datum: z.datum || heute(), person: z.person || this.ich()?.name || "", stunden: R.zahl(z.stunden), taetigkeit: z.taetigkeit || z.gruppe, gruppe: z.gruppe });
      this.neueZeit = { datum: z.datum, person: z.person, stunden: "", taetigkeit: "", gruppe: z.gruppe };
    },
    zeitLoeschen(z) { this.db.zeiten = this.db.zeiten.filter((x) => x.id !== z.id); },
    anteil(ist, soll) { return soll > 0 ? Math.min(100, Math.round((ist / soll) * 100)) : 0; },

    // ---------- Start ----------
    termine() {
      return this.db.projekte.filter((p) => p.montageTermin && !AR.istAbgeschlossen(this.db, p)).sort((a, b) => a.montageTermin.localeCompare(b.montageTermin)).slice(0, 5);
    },
    sicherungFaellig() {
      if (this.team.verbunden) return false;
      const hatDaten = this.db.projekte.length + this.db.kunden.length > 0;
      const l = this.db.meta.letzteSicherung || this.db.meta.erstellt;
      return hatDaten && (!l || Date.now() - new Date(l).getTime() > 7 * 864e5);
    },
    ersteSchritte() { return !this.db.meta.eingerichtet; },
    geraetBenutzer(bid) { const b = this.db.benutzer.find((x) => x.id === bid); if (b) this.benutzerSetzen(b); else { this.geraet.benutzerId = ""; this.geraetSpeichern(); } },

    // ---------- Stammdaten-Tabellen ----------
    leistungNeu(gruppe) { this.db.leistungen.push({ id: id(), gruppe, name: "Neue Leistung", einheit: gruppe === "Oberfläche" ? "m²" : "Stk", minuten: 0, material: 0, verschleiss: 0, fremd: 0 }); },
    leistungLoeschen(l) {
      if (Object.values(this.db.regeln).includes(l.id)) return this.melde("Diese Leistung wird vom Schnellpreis automatisch verwendet und bleibt erhalten.");
      if (confirm(`Leistung „${l.name}“ löschen?`)) this.db.leistungen = this.db.leistungen.filter((x) => x.id !== l.id);
    },
    lieferantNeu() { this.db.lieferanten.push({ id: id(), name: "Neuer Lieferant", sortiment: "", email: "", telefon: "", kundennr: "", shopUrl: "", shopArtikel: "" }); },
    lieferantLoeschen(l) {
      if (!confirm(`Lieferant „${l.name}“ löschen?`)) return;
      this.db.materialien.forEach((m) => { if (m.lieferant === l.id) m.lieferant = ""; });
      this.db.lieferanten = this.db.lieferanten.filter((x) => x.id !== l.id);
      this.db.preisquellen = this.db.preisquellen.filter((q) => q.lieferantId !== l.id);
    },
    moebeltypNeu() { this.db.moebeltypen.push({ id: id(), name: "Neuer Möbeltyp", art: "korpus", tiefe: 500, fachbodenAbstand: 350, korpusMax: 1000, tuerMax: 600, rueckwand: true, fronten: true, sockel: false, text: "" }); },
    moebeltypLoeschen(t) { if (confirm(`Möbeltyp „${t.name}“ löschen?`)) { this.db.moebeltypen = this.db.moebeltypen.filter((x) => x.id !== t.id); if (this.sp.typId === t.id) this.spNeu(); } },
    beispielPreis(l) { return this.euro(this.lPreis(l).preis); },

    // ---------- Materialliste als CSV ----------
    materialCsv() {
      const q = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
      const de = (n) => String(R.zahl(n)).replace(".", ",");
      const kopf = ["Bezeichnung", "Art", "Einheit", "Preis", "Verschnitt", "Lieferant", "Artikelnummer", "Bestand", "Mindestbestand"];
      const rows = this.db.materialien.map((m) => [m.name, m.art, m.einheit, de(m.preis), de(m.verschnitt), this.lieferant(m.lieferant)?.name || "", m.artnr, de(m.bestand), de(m.mindest)]);
      herunterladen(`materialliste_${heute()}.csv`, "\ufeff" + [kopf, ...rows].map((r) => r.map(q).join(";")).join("\r\n"), "text/csv;charset=utf-8");
    },
    async materialCsvLesen(ev) {
      const datei = ev.target.files[0];
      ev.target.value = "";
      if (!datei) return;
      this.materialZeilenLesen(csvLesen(await datei.text()));
    },
    materialZeilenLesen(zeilen) {
      const kopf = (zeilen.shift() || []).map((k) => k.trim().toLowerCase());
      const spalte = (name) => kopf.findIndex((k) => k.startsWith(name));
      const iName = spalte("bezeichnung"), iPreis = spalte("preis");
      if (iName < 0 || iPreis < 0) return this.melde("Die CSV braucht mindestens die Spalten Bezeichnung und Preis.");
      const hole = (r, name) => { const i = spalte(name); return i >= 0 ? (r[i] || "").trim() : ""; };
      let neu = 0, geaendert = 0;
      for (const r of zeilen) {
        const name = (r[iName] || "").trim();
        if (!name) continue;
        const artnr = hole(r, "artikelnummer");
        let m = this.db.materialien.find((x) => (artnr && x.artnr === artnr) || x.name.toLowerCase() === name.toLowerCase());
        if (!m) {
          m = { id: id(), name, art: this.db.materialarten.includes(hole(r, "art")) ? hole(r, "art") : "Sonstiges", einheit: hole(r, "einheit") || "Stk", preis: 0, verschnitt: 0, lieferant: "", artnr, formatL: 0, formatB: 0, bestand: 0, mindest: 0, lager: false };
          this.db.materialien.push(m);
          m = this.db.materialien.at(-1);
          neu++;
        } else geaendert++;
        m.preis = R.zahl(r[iPreis]);
        for (const [feld, sp] of [["verschnitt", "verschnitt"], ["mindest", "mindestbestand"]]) if (hole(r, sp) !== "") m[feld] = R.zahl(hole(r, sp));
        if (hole(r, "bestand") !== "") this.buchen(m, R.zahl(hole(r, "bestand")) - R.zahl(m.bestand), "Korrektur: Materialliste eingelesen", { art: "korrektur" });
        const lief = this.db.lieferanten.find((l) => l.name.toLowerCase() === hole(r, "lieferant").toLowerCase());
        if (lief) m.lieferant = lief.id;
        if (artnr) m.artnr = artnr;
      }
      this.melde(`${geaendert} Preise aktualisiert, ${neu} Materialien neu angelegt.`);
    },

    // ---------- KI-Texte (optional, mit eigenem Schlüssel) ----------
    async kiText(pos) {
      const ki = this.db.ki;
      if (!ki.schluessel) return this.melde("Bitte zuerst unter Einstellungen einen API-Schlüssel eintragen.");
      this.kiLaeuft = pos.id;
      const zeilen = this.posRech(pos).zeilen.filter((z) => z.zeile.typ === "material" || z.zeile.typ === "leistung").map((z) => `- ${z.name}`).join("\n");
      try {
        const antwort = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": ki.schluessel, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
          body: JSON.stringify({ model: ki.modell, max_tokens: 400, system: ki.stil, messages: [{ role: "user", content: `Formuliere die Leistungsbeschreibung für diese Angebotsposition einer Schreinerei.\n\nTitel: ${pos.titel}\nBisherige Stichworte: ${pos.beschreibung}\nMaterial und Arbeitsgänge:\n${zeilen}\n\nGib nur den fertigen Beschreibungstext aus, ohne Preise und ohne Überschrift.` }] }),
        });
        const daten = await antwort.json();
        if (!antwort.ok) throw new Error(daten?.error?.message || antwort.status);
        const text = (daten.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
        if (text) { pos.beschreibung = text; this.melde("Beschreibung formuliert."); }
      } catch (e) { this.melde("KI nicht erreichbar: " + String(e.message || e).slice(0, 90)); }
      this.kiLaeuft = false;
    },

    // ---------- Firma, Daten ----------
    logoLaden(ev) {
      const datei = ev.target.files[0];
      if (!datei) return;
      const leser = new FileReader();
      leser.onload = () => {
        if (datei.type === "image/svg+xml") { this.db.firma.logo = leser.result; return; }
        const bild = new Image();
        bild.onload = () => {
          const f = Math.min(1, 800 / bild.width);
          const c = document.createElement("canvas");
          c.width = Math.round(bild.width * f); c.height = Math.round(bild.height * f);
          c.getContext("2d").drawImage(bild, 0, 0, c.width, c.height);
          this.db.firma.logo = c.toDataURL("image/png");
        };
        bild.src = leser.result;
      };
      leser.readAsDataURL(datei);
      ev.target.value = "";
    },
    /** report(0…100) meldet den echten Fortschritt (gelesene Fotos/Dateien) an den Knopf in den Einstellungen. */
    async sichern(report) {
      const kopie = JSON.parse(JSON.stringify(this.db));
      const gesamt = this.sicherungDateienZahl(kopie);
      let fertig = 0;
      const schritt = () => { fertig++; if (report && gesamt) report(Math.min(99, (fertig / gesamt) * 100)); };
      kopie.fotoDateien = await this.fotosFuerSicherung(kopie, schritt); // Fotos liegen im Gerätespeicher, nicht im Datenstand
      kopie.ki.schluessel = ""; // Geheimnisse gehören nicht in Dateien
      kopie.dokDateien = await this.doksFuerSicherung(kopie, schritt); // Belegdateien des Posteingangs (Gerätespeicher)
      const zeit = new Date().toISOString();
      kopie.meta.letzteSicherung = zeit;
      letzteSicherungsDatei = { name: `schreiner-plattform_sicherung_${heute()}.json`, inhalt: JSON.stringify(kopie, null, 1) };
      herunterladen(letzteSicherungsDatei.name, letzteSicherungsDatei.inhalt, "application/json");
      this.db.meta.letzteSicherung = zeit;
      this.melde("Sicherung heruntergeladen.");
    },
    /** Fertiger Sicherungs-Knopf: dieselbe Datei noch einmal (falls der Browser den Download verschluckt hat). */
    sicherungErneut() {
      if (letzteSicherungsDatei) herunterladen(letzteSicherungsDatei.name, letzteSicherungsDatei.inhalt, "application/json");
    },
    async wiederherstellen(ev) {
      const datei = ev.target.files[0];
      ev.target.value = "";
      if (!datei) return;
      if (this.team.verbunden || this.team.brauchtFreigabe) return this.melde("Bitte zuerst die Teamdatei trennen, sonst wird die Sicherung ins ganze Team übertragen.");
      try {
        const d = JSON.parse(await datei.text());
        if (!d || !Array.isArray(d.materialien) || !d.werte) throw new Error("Format");
        if (!confirm("Alle Daten auf diesem Gerät durch die Sicherung ersetzen?")) return;
        const schluessel = this.db.ki.schluessel;
        await this.fotosAusSicherung(d.fotoDateien);
        await this.doksAusSicherung(d.dokDateien);
        delete d.fotoDateien; delete d.dokDateien;
        this.db = ergaenzen(d);
        if (!this.db.ki.schluessel) this.db.ki.schluessel = schluessel;
        this.spNeu();
        this.fotosUmziehen(); // ältere Sicherungen enthalten Fotos noch im Datenstand
        this.melde("Sicherung eingespielt.");
      } catch { this.melde("Diese Datei ist keine gültige Sicherung."); }
    },
    werteZuruecksetzen() {
      if (!confirm("Alle Kalkulationswerte, Leistungen und Möbeltypen auf die Startwerte zurücksetzen? Material, Kunden und Projekte bleiben erhalten.")) return;
      const s = standard();
      Object.assign(this.db, { werte: s.werte, leistungen: s.leistungen, moebeltypen: s.moebeltypen, regeln: s.regeln });
      this.spNeu();
      this.melde("Kalkulationswerte zurückgesetzt.");
    },
    allesLoeschen() {
      if (this.team.verbunden || this.team.brauchtFreigabe) return this.melde("Bitte zuerst die Teamdatei trennen, sonst wird im ganzen Team gelöscht.");
      if (!confirm("Wirklich ALLE Daten auf diesem Gerät löschen und neu beginnen?")) return;
      this.db = standard();
      this.db.meta.erstellt = new Date().toISOString();
      this.spNeu();
      this.gehe("start");
    },
    beispielLaden() {
      const k1 = { id: id(), nr: this.nummer("kunde"), anrede: "Frau", name: "Julia Beispiel", firma: "", strasse: "Musterweg 4", plz: "85540", ort: "Haar", telefon: "089 123456", email: "julia@example.org", notiz: "Beispielkunde" };
      const k2 = { id: id(), nr: this.nummer("kunde"), anrede: "Herr", name: "Martin Muster", firma: "Praxis Muster", strasse: "Bahnhofstr. 12", plz: "85598", ort: "Baldham", telefon: "", email: "praxis@example.org", notiz: "Beispielkunde" };
      this.db.kunden.unshift(k1, k2);
      const merke = JSON.stringify(this.sp);
      const bau = (titel, kunde, status, eingaben, termin = "") => {
        const p = this.projektAnlegen(titel);
        p.kundeId = kunde.id; p.montageTermin = termin; p.anfahrt.adresse = this.kundeAdresse(p);
        for (const e of eingaben) { this.spNeu(); this.spTyp(e.typId); Object.assign(this.sp, e, { auto: false }); p.positionen.push(this.spPosition()); }
        if (status !== AR.statusName(this.db, "anfrage")) this.angebotErstellen(p);
        this.statusSetzen(p, status);
        return p;
      };
      const in14 = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
      bau("Einbauschrank Schlafzimmer", k1, "Auftrag", [{ typId: "einbauschrank", breite: 3000, hoehe: 2500, tiefe: 600, frontMat: "mdf-lack", oberflaeche: "farbe3", tueren: 5, fachboeden: 15 }], in14);
      bau("Empfangstheke und Sideboard", k2, "Angebot", [{ typId: "sideboard", breite: 1800, hoehe: 750, tiefe: 450, korpusMat: "sp-eiche", tueren: 2, schubkaesten: 3, fachboeden: 2 }, { typId: "regal", breite: 1200, hoehe: 2000, tiefe: 350, fachboeden: 4 }]);
      bau("Esstisch Eiche", k1, "Anfrage", [{ typId: "tisch", breite: 2200, tiefe: 950 }]);
      this.sp = JSON.parse(merke);
      this.melde("Beispieldaten angelegt.");
    },
  }));
});

if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
