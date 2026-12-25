// Gerätespeicher für den Datenstand und die Abgleichs-Basis (Teamdatei, Server).
// Beides liegt in IndexedDB (eigene Datenbank je Profil, getrennt von Fotos/Belegen), nicht mehr in localStorage:
// dort ist bei rund 5 Mio. Zeichen Schluss, und Datenstand + Basis teilten sich diesen Platz.
//
// Was hier gilt:
//  - Datenstand und Basis werden in EINER Transaktion geschrieben: entweder beides oder nichts. Eine veraltete Basis
//    neben einem neueren Datenstand kann so nicht entstehen (sie würde fremde Änderungen als eigene stempeln).
//  - Jeder Schreibvorgang prüft in derselben Transaktion die Fassung (rev): Hat ein anderes Fenster inzwischen
//    geschrieben, wird nichts überschrieben, sondern dessen Stand übernommen (siehe gsFremd).
//  - Umzug: Ein alter Stand aus localStorage wird übernommen, zurückgelesen und Zeichen für Zeichen verglichen.
//    Er bleibt als Reserve in localStorage, bis ein späterer Start den Stand aus IndexedDB gelesen hat (erst das
//    beweist, dass der neue Speicher einen Neustart übersteht), und wird dann entfernt.
//  - Ohne IndexedDB (privates Fenster, alter Browser) läuft alles wie früher über localStorage.
//  - Kleine Geräte-Einstellungen (geraet, Orte, Anmeldung) bleiben in localStorage/sessionStorage.
import { mischen, kanon } from "./abgleich.js";

const STORE = "kv";
const TEILE = ["basis", "server"]; // Abgleichs-Basis der Teamdatei und des Servers
export const datenbankName = (profil) => "schreiner-stand" + (profil ? "-" + profil : "");
const istVoll = (e) => !!e && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22 || e.code === 1014);

/**
 * Einen Stand in die laufende Datenbank einsetzen (anderes Fenster, Zusammenführung). Inhaltlich unveränderte Teile
 * und Listeneinträge bleiben dieselben Objekte, damit offene Ansichten und Dialoge nicht unnötig neu aufbauen.
 * Reine Funktion (verändert `db`), liefert true, wenn sich etwas geändert hat.
 */
export function einsetzen(db, neu, roh = db) {
  let geaendert = false;
  const mitId = (a) => Array.isArray(a) && a.length > 0 && a.every((x) => x && typeof x === "object" && !Array.isArray(x) && x.id != null);
  for (const k of Object.keys(roh)) if (!(k in neu)) { delete db[k]; geaendert = true; }
  for (const [k, v] of Object.entries(neu)) {
    const alt = roh[k]; // gelesen wird am rohen Stand, geschrieben über `db` (bei Alpine der reaktive Stellvertreter)
    if (alt !== undefined && kanon(alt) === kanon(v)) continue;
    if (mitId(alt) && mitId(v)) {
      const m = new Map(alt.map((x) => [x.id, x]));
      db[k] = v.map((x) => { const a = m.get(x.id); return a && kanon(a) === kanon(x) ? a : x; });
    } else db[k] = v;
    geaendert = true;
  }
  return geaendert;
}

/** Reserve „Text mit Zeit“ in einem Stück: `<zeit>|<text>` (kein zweites JSON um einen großen Text). */
export const restBauen = (zeit, text) => `${zeit}|${text}`;
export function restLesen(roh) {
  const i = typeof roh === "string" ? roh.indexOf("|") : -1;
  const zeit = i > 0 ? Number(roh.slice(0, i)) : NaN;
  return Number.isFinite(zeit) ? { zeit, text: roh.slice(i + 1) } : null;
}

function idbOeffnen(name, frist = 5000) {
  return new Promise((ok, fehler) => {
    let fertig = false, a;
    const uhr = setTimeout(() => { if (!fertig) { fertig = true; fehler(new Error("IndexedDB antwortet nicht")); } }, frist);
    const aus = (e) => { clearTimeout(uhr); if (!fertig) { fertig = true; fehler(e || new Error("IndexedDB nicht verfügbar")); } };
    try { a = indexedDB.open(name, 1); } catch (e) { return aus(e); }
    a.onupgradeneeded = () => a.result.createObjectStore(STORE);
    a.onerror = () => aus(a.error);
    a.onblocked = () => aus(new Error("IndexedDB blockiert"));
    a.onsuccess = () => {
      clearTimeout(uhr);
      if (fertig) return a.result.close();
      fertig = true;
      ok(a.result);
    };
  });
}

/** Ablage in IndexedDB: Schlüssel „kopf“ { rev, zeit, tab, zeichen }, „stand“, „basis“, „server“ (jeweils JSON-Text). */
function idbAblage(name, tab) {
  let offen = null;
  const verbindung = () => offen ||= idbOeffnen(name).then((d) => {
    d.onversionchange = () => { d.close(); offen = null; };
    d.onclose = () => { offen = null; };
    return d;
  }, (e) => { offen = null; throw e; });
  const tx = async (art, f) => {
    let d = await verbindung(), t;
    try { t = d.transaction(STORE, art, art === "readwrite" ? { durability: "strict" } : undefined); }
    catch { offen = null; d = await verbindung(); t = d.transaction(STORE, art); } // Verbindung war geschlossen: einmal neu öffnen
    return new Promise((ok, fehler) => {
      const aus = {};
      t.oncomplete = () => ok(aus.wert);
      // Ein gescheiterter Schritt bricht die ganze Transaktion ab; gemeldet wird einmal, beim Abbruch
      t.onabort = () => fehler(aus.fehler || t.error || new Error("Speichern abgebrochen"));
      try { f(t.objectStore(STORE), aus); } catch (e) { try { t.abort(); } catch { /* schon beendet */ } fehler(e); }
    });
  };
  return {
    art: "idb",
    /** Alles in einem Zug lesen (in sich stimmig, weil auch in einem Zug geschrieben wird). */
    lesen: () => tx("readonly", (s, aus) => {
      aus.wert = { rev: 0, zeit: 0, zeichen: {} };
      s.get("kopf").onsuccess = (e) => { const k = e.target.result; if (k) Object.assign(aus.wert, { rev: k.rev || 0, zeit: k.zeit || 0, zeichen: k.zeichen || {} }); };
      s.get("stand").onsuccess = (e) => { aus.wert.text = e.target.result ?? null; };
      for (const k of [...TEILE, "umzug"]) s.get(k).onsuccess = (e) => { aus.wert[k] = e.target.result ?? null; };
    }),
    kopf: () => tx("readonly", (s, aus) => { aus.wert = { rev: 0, zeit: 0, zeichen: {} }; s.get("kopf").onsuccess = (e) => { if (e.target.result) aus.wert = e.target.result; }; }),
    /** Schreiben, wenn die Fassung noch `erwartet` ist; sonst { konflikt: true } und nichts geändert. */
    schreiben: ({ text, basis, server, umzug, erwartet, zeit }) => tx("readwrite", (s, aus) => {
      s.get("kopf").onsuccess = (e) => {
        try {
          const kopf = e.target.result || { rev: 0, zeichen: {} };
          if ((kopf.rev || 0) !== erwartet) { aus.wert = { ok: false, konflikt: true, rev: kopf.rev || 0 }; return; }
          const zeichen = { ...(kopf.zeichen || {}) };
          if (text !== undefined) { s.put(text, "stand"); zeichen.stand = text.length; }
          for (const [k, v] of [["basis", basis], ["server", server]]) {
            if (v === undefined) continue;
            if (v === null) { s.delete(k); zeichen[k] = 0; } else { s.put(v, k); zeichen[k] = v.length; }
          }
          if (umzug === null) s.delete("umzug"); else if (umzug !== undefined) s.put(umzug, "umzug");
          s.put({ rev: (kopf.rev || 0) + 1, zeit, tab, zeichen }, "kopf");
          aus.wert = { ok: true, rev: (kopf.rev || 0) + 1, zeichen };
        } catch (x) { aus.fehler = x; s.transaction.abort(); } // alles oder nichts
      };
    }),
    leeren: () => tx("readwrite", (s) => { s.clear(); }),
  };
}

/** Ablage in localStorage (wie früher): Stand unter dem Schlüssel, Basis unter „-basis“/„-server“. */
function lsAblage(S) {
  const ls = localStorage, REV = S + "-rev";
  const laenge = (k) => (ls.getItem(k) || "").length;
  const zeichen = () => ({ stand: laenge(S), basis: laenge(S + "-basis"), server: laenge(S + "-server") });
  return {
    art: "ls",
    async lesen() { return { rev: Number(ls.getItem(REV)) || 0, zeit: 0, zeichen: zeichen(), text: ls.getItem(S), basis: ls.getItem(S + "-basis"), server: ls.getItem(S + "-server") }; },
    async kopf() { return { rev: Number(ls.getItem(REV)) || 0, zeit: 0, zeichen: zeichen() }; },
    async schreiben({ text, basis, server, erwartet }) {
      const rev = Number(ls.getItem(REV)) || 0;
      if (rev !== erwartet) return { ok: false, konflikt: true, rev };
      if (text !== undefined) ls.setItem(S, text); // voll: wirft, nichts weiter geändert (alter Stand und alte Basis passen zusammen)
      let basisFehler = false;
      for (const [k, v] of [["basis", basis], ["server", server]]) {
        if (v === undefined) continue;
        // Passt die Basis nicht mehr hinein, darf keine ältere liegen bleiben: lieber ohne Basis weiter
        try { if (v === null) ls.removeItem(S + "-" + k); else ls.setItem(S + "-" + k, v); } catch { ls.removeItem(S + "-" + k); basisFehler = true; }
      }
      try { ls.setItem(REV, String(rev + 1)); } catch { return { ok: true, rev, zeichen: zeichen(), basisFehler }; }
      return { ok: true, rev: rev + 1, zeichen: zeichen(), basisFehler };
    },
    async leeren() { for (const k of [S, S + "-basis", S + "-server", REV]) ls.removeItem(k); },
  };
}

const lsHolen = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSetzen = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const lsWeg = (k) => { try { localStorage.removeItem(k); } catch { /* ohne localStorage */ } };
const json = (t) => { if (!t) return null; try { return JSON.parse(t); } catch { return null; } };

/**
 * Gerätespeicher öffnen und den Stand laden. Liefert immer ein Ergebnis:
 *  - { gesperrt, rohtext? }: Start nicht möglich, ohne den echten Stand zu gefährden (nichts anzeigen, nichts schreiben)
 *  - sonst { ablage, art, rev, text, daten, basis, server, hinweis, umzug, ausReserve }
 */
export async function speicherOeffnen(S, PROFIL, versuch = 0) {
  const ORT = S + "-ort", REST = S + "-rest";
  const tab = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const ort = json(lsHolen(ORT));
  const altText = lsHolen(S);
  const aus = { art: "idb", rev: 0, text: null, daten: null, basis: null, server: null, hinweis: "", umzug: false, ausReserve: false, tab, schluessel: { ORT, REST } };

  const mitLs = (hinweis) => {
    const a = lsAblage(S);
    const rev = Number(lsHolen(S + "-rev")) || 0;
    if (altText) { const d = json(altText); if (!d) return { gesperrt: "Der gespeicherte Datenstand dieses Geräts ist nicht lesbar.", rohtext: altText }; aus.daten = d; }
    return { ...aus, ablage: a, art: "ls", rev, text: altText, basis: json(lsHolen(S + "-basis")), server: json(lsHolen(S + "-server")), hinweis };
  };
  const OHNE = "Dieser Browser bietet gerade keinen großen Gerätespeicher (privates Fenster oder älterer Browser). Die Plattform arbeitet mit dem kleinen Speicher weiter: Er reicht nur für wenige MB. Bitte regelmäßig sichern.";

  let a, snap;
  try {
    if (typeof indexedDB === "undefined" || !indexedDB) throw new Error("kein IndexedDB");
    a = idbAblage(datenbankName(PROFIL), tab);
    snap = await a.lesen();
  } catch (e) {
    console.warn("Gerätespeicher (IndexedDB) nicht verfügbar", e);
    // Liegt der Stand schon in IndexedDB, darf jetzt nicht mit leeren Startwerten oder einer alten Reserve gearbeitet werden
    if (ort?.ort === "idb") return { gesperrt: "Der Gerätespeicher ist gerade nicht erreichbar. Deine Daten sind nicht verloren – bitte die Seite neu laden. Hilft das nicht, den Browser ganz schließen und wieder öffnen." };
    return mitLs(OHNE);
  }

  // Stand in beiden Speichern, aber kein Merker: Ein früherer Umzug wurde nie bestätigt – localStorage gilt, noch einmal umziehen
  if (snap.text && !(altText && !ort)) {
    const d = json(snap.text);
    if (!d) {
      // Stand in IndexedDB beschädigt: die Reserve vom Umzug nehmen, wenn es sie noch gibt
      const r = ort?.reserve ? json(altText) : null;
      if (!r) return { gesperrt: "Der gespeicherte Datenstand dieses Geräts ist nicht lesbar.", rohtext: snap.text };
      Object.assign(aus, { daten: r, text: null, rev: snap.rev, ausReserve: true, hinweis: "Der Gerätespeicher war nicht lesbar. Geladen wurde der Stand vom Umzug des Speichers" + (ort.seit ? " (" + new Date(ort.seit).toLocaleDateString("de-DE") + ")" : "") + "; spätere Änderungen fehlen. Bitte prüfen und eine Sicherung herunterladen." });
      return { ...aus, ablage: a };
    }
    Object.assign(aus, { rev: snap.rev, text: snap.text, daten: d, basis: json(snap.basis), server: json(snap.server), zeichen: snap.zeichen, umzugWeg: snap.umzug != null });
    if (altText) {
      // Neben dem Stand in IndexedDB liegt (noch) einer in localStorage. Ist es die unveränderte Reserve vom Umzug,
      // wird sie jetzt entfernt: Der Stand hat einen Neustart in IndexedDB überstanden. Hat sie sich geändert, hat ein
      // noch offenes Fenster mit der alten Fassung dorthin gespeichert: dessen Eingaben dazuführen statt sie zu verwerfen
      // (mit dem Stand vom Umzug als gemeinsamem Ausgangspunkt; später ohne – dann geht nichts verloren, aber dort
      // Gelöschtes kann wieder auftauchen, und bei gleichem Feld gilt der Stand aus IndexedDB).
      const ausgang = ort?.reserve ? snap.umzug : null;
      if (!(ort?.reserve && (ausgang == null || ausgang === altText))) {
        try {
          const f = json(altText);
          if (f && typeof f === "object" && !Array.isArray(f)) {
            aus.daten = mischen(ausgang ? JSON.parse(ausgang) : undefined, d, f, true);
            aus.ausReserve = true;
            aus.hinweis = "Ein noch offenes Fenster mit der älteren Fassung der Plattform hat nach der Umstellung des Speichers weiter gespeichert. Seine Eingaben wurden dazugeführt. Bitte alle anderen Fenster der Plattform schließen oder neu laden und die letzten Eingaben prüfen.";
          }
        } catch (e) { console.warn("Stand des alten Fensters nicht zusammengeführt", e); }
      }
      for (const k of [S, S + "-basis", S + "-server"]) lsWeg(k);
    }
    if (ort?.reserve) lsSetzen(ORT, JSON.stringify({ ort: "idb", seit: ort.seit }));
    else if (!ort) lsSetzen(ORT, JSON.stringify({ ort: "idb", seit: new Date().toISOString() }));
    // Synchrone Reserve vom letzten Schließen: nur wenn IndexedDB seither nicht mehr geschrieben wurde
    const rest = restLesen(lsHolen(REST));
    if (rest && rest.zeit > snap.zeit && rest.text !== snap.text && !aus.ausReserve) { const r = json(rest.text); if (r) { aus.daten = r; aus.ausReserve = true; } }
    return { ...aus, ablage: a };
  }

  if (altText) {
    // Umzug: alten Stand aus localStorage übernehmen (auch die Basis der Teamdatei und des Servers)
    const d = json(altText);
    if (!d) return { gesperrt: "Der gespeicherte Datenstand dieses Geräts ist nicht lesbar.", rohtext: altText };
    const basis = lsHolen(S + "-basis"), server = lsHolen(S + "-server");
    try {
      // „umzug“ = Kopie des übernommenen Stands, nur bis zum nächsten Start (Ausgangspunkt, falls ein altes Fenster weiterschreibt)
      const r = await a.schreiben({ text: altText, umzug: altText, basis: json(basis) ? basis : null, server: json(server) ? server : null, erwartet: snap.rev, zeit: Date.now() });
      if (!r.ok) {
        // Ein zweites Fenster zieht im selben Augenblick um: kurz warten und dessen Ergebnis lesen, nichts anfassen
        if (versuch >= 3) return { gesperrt: "Der Gerätespeicher wird gerade von einem anderen Fenster eingerichtet. Bitte die Seite neu laden." };
        await new Promise((ok) => setTimeout(ok, 300));
        return speicherOeffnen(S, PROFIL, versuch + 1);
      }
      const zurueck = await a.lesen();
      if (zurueck.text !== altText || (json(basis) && zurueck.basis !== basis) || (json(server) && zurueck.server !== server)) throw new Error("zurückgelesener Stand weicht ab");
      if (!lsSetzen(ORT, JSON.stringify({ ort: "idb", seit: new Date().toISOString(), reserve: true }))) throw new Error("Merker nicht speicherbar");
      return { ...aus, ablage: a, rev: zurueck.rev, text: altText, daten: d, basis: json(basis), server: json(server), zeichen: zurueck.zeichen, umzug: true };
    } catch (e) {
      console.warn("Umzug in den Gerätespeicher nicht gelungen, weiter mit localStorage", e);
      try { const k = await a.kopf(); if (!json(lsHolen(ORT)) && k.rev) await a.leeren(); } catch { /* bleibt */ }
      return mitLs(OHNE);
    }
  }

  // Kein Stand: neues Gerät – oder der Browser hat den Speicher geleert
  if (ort?.ort === "idb" && !PROFIL) aus.hinweis = "Auf diesem Gerät wurde kein gespeicherter Datenstand mehr gefunden (der Browser hat den Speicher geleert). Bitte die Teamdatei verbinden oder eine Sicherung einspielen.";
  lsSetzen(ORT, JSON.stringify({ ort: "idb", seit: new Date().toISOString() }));
  return { ...aus, ablage: a, rev: snap.rev };
}

const MB = (zeichen) => (zeichen >= 1e9 ? (zeichen / 1e9).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " GB" : (zeichen / 1e6).toLocaleString("de-DE", { maximumFractionDigits: zeichen < 1e7 ? 1 : 0 }) + " MB");
const WARNEN_AB = 80; // Prozent des Gerätespeichers

/**
 * Oberfläche zum Gerätespeicher (nur Methoden, keine Getter). `start` = Ergebnis von speicherOeffnen,
 * `ergaenzen` füllt fehlende Felder nach, `verdichten` schafft Platz, wenn der Speicher voll ist.
 */
export function geraetespeicher(start, S, { ergaenzen, verdichten }) {
  const ablage = start.ablage, { ORT, REST } = start.schluessel;
  let rev = start.rev, letzterText = start.text, kette = Promise.resolve(true);
  let timer = null, offenText = null, unterwegs = null, aenderung = 0, halten = false, nachHalten = false, restGesetzt = !!lsHolen(REST);
  let fremdTimer = null, gemessen = 0, kanal = null;
  // Basis, deren Sichern gescheitert ist: Sie geht mit jedem weiteren Schreibvorgang mit, bis es klappt. Sonst läge
  // nach dem nächsten einfachen Speichern ein Datenstand mit Teamstand neben der älteren Basis.
  let offenerZusatz = null, paarOffen = 0;
  const VOLL = "Der Speicher dieses Geräts ist voll: Die letzten Änderungen sind NICHT gesichert. Bitte sofort eine Sicherung herunterladen und alte Fotos entfernen.";

  return {
    gs: { art: start.art, fehler: "", fremd: false, hinweis: start.hinweis || "", belegt: 0, kontingent: 0, zeichen: 0, dauerhaft: null, aus: false },

    /** Beim Start: Signale anderer Fenster, Speichern beim Verlassen, Speicherstand messen. */
    gsStart() {
      try { kanal = new BroadcastChannel(S); kanal.onmessage = (e) => { if (e.data?.rev !== rev) this.gsFremd(); }; } catch { kanal = null; }
      window.addEventListener("storage", (e) => { if (ablage.art === "ls" && e.key === S + "-rev") this.gsFremd(); });
      const pruefen = async () => { if (document.hidden || this.gs.aus) return; try { if ((await ablage.kopf()).rev !== rev) this.gsFremd(); } catch { /* nächster Anlass */ } };
      window.addEventListener("focus", pruefen);
      document.addEventListener("visibilitychange", () => { if (document.hidden) this.gsSofort(); else pruefen(); });
      window.addEventListener("pagehide", () => this.gsSofort());
      this.gsMessen();
      if (start.umzugWeg) this.standSichern({ umzug: null }); // Kopie vom Umzug wird nach dem zweiten Start nicht mehr gebraucht
      // Dauerhaften Speicher erst anfragen, wenn echte Daten da sind (manche Browser fragen nach)
      if (!this.db.meta.demo && (this.db.meta.eingerichtet || this.db.projekte.length)) this.gsDauerhaft(true);
    },

    /** Vom Speicher-Effekt bei jeder Änderung gerufen: entprellt schreiben. Liest keinen reaktiven Zustand. */
    gsGeaendert(text) {
      aenderung++;
      if (text === letzterText && !timer && !unterwegs) { this.gespeichert = true; return; }
      this.gespeichert = false;
      offenText = text;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (halten) { nachHalten = true; return; } // der laufende Abgleich schreibt Stand und Basis gleich zusammen
        this.standSichern(null, text).then((ok) => { if (ok) this.teamAnstossen(); });
      }, 250);
    },

    /**
     * Datenstand jetzt schreiben; `zusatz` = { basis } oder { server } (Text oder null) wird in derselben Transaktion
     * mitgeschrieben. Liefert ein Versprechen auf true/false. Bei false steht der Grund dauerhaft in `gs.fehler`.
     */
    standSichern(zusatz = null, text) {
      if (this.gs.aus) return Promise.resolve(false);
      // Läuft gerade ein Abgleich zwischen „übernommen“ und „Basis gesichert“, schreibt er gleich selbst (mit diesem Stand)
      if (halten && !zusatz) { nachHalten = true; return Promise.resolve(true); }
      let anstossen = false;
      if (zusatz) { halten = false; clearTimeout(timer); timer = null; anstossen = nachHalten; nachHalten = false; }
      if (offenerZusatz) { zusatz = { ...offenerZusatz, ...(zusatz || {}) }; text = undefined; }
      const auftrag = { zusatz, text: text ?? JSON.stringify(this.db), nr: aenderung, zeit: Date.now() };
      if (zusatz) paarOffen++;
      const lauf = kette.then(() => this._gsSchreiben(auftrag)).finally(() => { if (zusatz) paarOffen--; });
      kette = lauf.catch((e) => { console.warn("Speichern", e); return false; });
      if (anstossen) kette.then((ok) => { if (ok) this.teamAnstossen(); }); // Eingaben aus der Zeit des Abgleichs nachreichen
      return kette;
    },
    /** Früherer Name; bleibt für die Aufrufer im Posteingang. */
    jetztSpeichern(text) { return this.standSichern(null, text); },
    /** Zwischen „Teamstand übernommen“ und „Basis gesichert“ nicht einzeln schreiben (Stand und Basis gehören zusammen). */
    gsHalten(an = true) { halten = an; if (!an && nachHalten) { nachHalten = false; this.standSichern().then((ok) => { if (ok) this.teamAnstossen(); }); } },

    async _gsSchreiben(auftrag, versuch = 0) {
      if (this.gs.aus || this.gs.fremd) return false;
      const { zusatz } = auftrag;
      if (!zusatz && auftrag.text === letzterText) { if (auftrag.nr === aenderung) this.gespeichert = true; return true; }
      const teile = () => ({ text: auftrag.text === letzterText ? undefined : auftrag.text, ...(zusatz || {}), erwartet: rev, zeit: auftrag.zeit });
      let r = null;
      unterwegs = auftrag.text;
      try {
        try { r = await ablage.schreiben(teile()); }
        catch (e) {
          if (!istVoll(e)) throw e;
          // voll: einmal verdichten (alte Werbung/Mails auf Kopfdaten) und erneut versuchen
          if (verdichten(this.db) > 0) { auftrag.text = JSON.stringify(this.db); r = await ablage.schreiben(teile()); } else throw e;
        }
      } catch (e) {
        unterwegs = null;
        this.gespeichert = false;
        if (zusatz) offenerZusatz = { ...(offenerZusatz || {}), ...zusatz };
        const t = istVoll(e) ? VOLL : "Der Datenstand konnte auf diesem Gerät NICHT gespeichert werden (" + String(e?.message || e?.name || e).slice(0, 120) + "). Bitte eine Sicherung herunterladen und die Seite neu laden.";
        if (this.gs.fehler !== t) this.melde(t);
        this.gs.fehler = t; this.pf.speicherFehler = t;
        return false;
      }
      unterwegs = null;
      if (r.konflikt) {
        // Ein anderes Fenster hat inzwischen geschrieben: dessen Stand übernehmen statt ihn zu überschreiben.
        // Mit Basis im Gepäck (laufender Abgleich) bleibt die eigene Basis gültig: zusammenführen und noch einmal schreiben.
        const paar = !!zusatz && ("basis" in zusatz || "server" in zusatz);
        await this.gsFremd(paar);
        if (!zusatz || versuch >= 2 || this.gs.fremd) return false;
        auftrag.text = JSON.stringify(this.db); auftrag.nr = aenderung;
        return this._gsSchreiben(auftrag, versuch + 1);
      }
      rev = r.rev; letzterText = auftrag.text;
      if (zusatz && offenerZusatz) { for (const k of Object.keys(zusatz)) if (offenerZusatz[k] === zusatz[k]) delete offenerZusatz[k]; if (!Object.keys(offenerZusatz).length) offenerZusatz = null; }
      if (r.zeichen) this.gs.zeichen = (r.zeichen.stand || 0) + (r.zeichen.basis || 0) + (r.zeichen.server || 0);
      if (restGesetzt) { lsWeg(REST); restGesetzt = false; }
      try { kanal?.postMessage({ rev }); } catch { /* ohne Signal: die anderen Fenster prüfen beim Hinsehen */ }
      if (r.basisFehler) {
        const t = "Der Abgleichsstand konnte auf diesem Gerät nicht gespeichert werden (Speicher voll). Der Abgleich gilt nicht als abgeschlossen; bitte eine Sicherung herunterladen und Platz schaffen.";
        if (this.gs.fehler !== t) this.melde(t);
        this.gs.fehler = t;
        return false;
      }
      if (auftrag.nr === aenderung && !timer) this.gespeichert = true;
      this.gs.fehler = ""; this.pf.speicherFehler = "";
      if (Date.now() - gemessen > 30000) this.gsMessen();
      return true;
    },

    /**
     * Seite wird verlassen oder verdeckt: sofort schreiben. Ein Schreibvorgang in IndexedDB ist beim Schließen nicht
     * garantiert; darum zusätzlich eine synchrone Reserve in localStorage (klappt, solange der Stand dort hineinpasst).
     * Der nächste Start nimmt sie nur, wenn IndexedDB danach nicht mehr geschrieben wurde.
     */
    gsSofort() {
      if (this.gs.aus || this.gs.fremd || halten) return;
      const text = timer ? offenText : unterwegs;
      if (!text) return;
      // Keine Reserve, solange ein Abgleich Stand und Basis zusammen schreibt: Der Stand allein passte nicht zur alten Basis
      if (ablage.art === "idb" && !paarOffen) restGesetzt = lsSetzen(REST, restBauen(Date.now(), text)) || (lsWeg(REST), false);
      if (!timer) return;
      clearTimeout(timer); timer = null;
      this.standSichern(null, text).then((ok) => { if (ok) this.teamAnstossen(); });
    },

    /**
     * Ein anderes Fenster desselben Profils hat geschrieben: dessen Stand übernehmen. Eigene, noch nicht gespeicherte
     * Eingaben werden feldweise dazugeführt (bei gleichem Feld gilt die Eingabe dieses Fensters). Gelingt das nicht,
     * wird nichts überschrieben: Hinweis „neu laden“, und dieses Fenster speichert nicht mehr.
     * behalten = true: die eigene Abgleichs-Basis bleibt (Aufruf aus dem laufenden Abgleich).
     */
    /** Vor dem Vergeben einer Belegnummer: Hat ein anderes Fenster dieses Geräts geschrieben, erst dessen Stand holen. */
    async gsFrisch() {
      if (this.gs.aus || this.gs.fremd) return;
      try { if ((await ablage.kopf()).rev !== rev) await this.gsFremd(); } catch { /* nächster Anlass */ }
    },
    async gsFremd(behalten = false) {
      if (this.gs.aus || this.gs.fremd) return;
      const beschaeftigt = () => !behalten && (halten || this.teamLaeuft?.() || this.serverLaeuft?.());
      const spaeter = () => { clearTimeout(fremdTimer); fremdTimer = setTimeout(() => this.gsFremd(), 400); };
      if (beschaeftigt()) return spaeter();
      let snap;
      try { snap = await ablage.lesen(); } catch { return spaeter(); }
      if (snap.rev === rev) return;
      if (beschaeftigt()) return spaeter();
      // ab hier ohne Pause
      try {
        if (!snap.text) { rev = snap.rev; letzterText = null; return; } // dort geleert: beim nächsten Schreiben neu anlegen
        const fremd = JSON.parse(snap.text);
        const aktuell = JSON.stringify(this.db);
        let ziel = fremd, gemischt = false;
        if (letzterText !== null && aktuell !== letzterText) { ziel = mischen(JSON.parse(letzterText), JSON.parse(aktuell), fremd, true); gemischt = true; }
        einsetzen(this.db, ergaenzen(ziel), window.Alpine?.raw ? window.Alpine.raw(this.db) : this.db);
        rev = snap.rev; letzterText = snap.text;
        if (!behalten) { this.teamBasisSetzen?.(json(snap.basis)); this.serverBasisSetzen?.(json(snap.server)); }
        if (gemischt && !behalten) this.melde("In einem anderen Fenster wurde geändert. Beides ist zusammengeführt.");
      } catch (e) {
        console.warn("Stand des anderen Fensters nicht übernommen", e);
        this.gs.fremd = true;
        clearTimeout(timer); timer = null;
      }
    },

    /** Gerätespeicher dieses Profils leeren (Demo zurücksetzen, gesperrter Zugang); danach schreibt dieses Fenster nicht mehr. */
    async gsLeeren() {
      this.gs.aus = true;
      clearTimeout(timer); timer = null;
      await kette.catch(() => {});
      for (const k of [S, S + "-basis", S + "-server", S + "-rev", REST, ORT]) lsWeg(k);
      try { await ablage.leeren(); } catch (e) { console.warn("Gerätespeicher leeren", e); }
      try { kanal?.postMessage({ rev: -1 }); } catch { /* egal */ }
    },

    // ---------- Anzeige ----------
    /** Belegung messen: tatsächliche Größe von Datenstand + Basis, dazu die Auskunft des Browsers über den ganzen Speicher. */
    async gsMessen() {
      gemessen = Date.now();
      try {
        const k = await ablage.kopf();
        this.gs.zeichen = (k.zeichen?.stand || 0) + (k.zeichen?.basis || 0) + (k.zeichen?.server || 0);
        if (ablage.art === "ls") {
          let alle = 0;
          for (let i = 0; i < localStorage.length; i++) { const n = localStorage.key(i); alle += n.length + (localStorage.getItem(n) || "").length; }
          Object.assign(this.gs, { belegt: alle, kontingent: 5e6 }); // localStorage: rund 5 Mio. Zeichen je Adresse
        } else if (navigator.storage?.estimate) {
          const e = await navigator.storage.estimate();
          Object.assign(this.gs, { belegt: e.usage || 0, kontingent: e.quota || 0 });
        }
        if (navigator.storage?.persisted) this.gs.dauerhaft = await navigator.storage.persisted();
      } catch { /* Anzeige bleibt beim letzten Wert */ }
    },
    /** Den Browser bitten, diesen Speicher nicht von sich aus zu räumen (wichtig v. a. auf iPhone/iPad). */
    async gsDauerhaft(still = false) {
      try {
        if (!navigator.storage?.persist) { if (!still) this.melde("Dieser Browser kennt keinen dauerhaften Speicher."); return; }
        if (!(await navigator.storage.persisted())) await navigator.storage.persist();
        this.gs.dauerhaft = await navigator.storage.persisted();
        if (!still) this.melde(this.gs.dauerhaft ? "Der Browser hält die Daten dauerhaft." : "Der Browser hat das nicht zugesagt. Am Handy hilft es, die Plattform zum Startbildschirm hinzuzufügen.");
      } catch { /* ohne Zusage */ }
    },
    /** Belegter Anteil des Gerätespeichers in Prozent (Datenstand, Basis, Fotos und Belege zusammen). */
    speicherAnteil() { return this.gs.kontingent ? Math.min(100, Math.round((this.gs.belegt / this.gs.kontingent) * 100)) : 0; },
    speicherKnapp() { return this.speicherAnteil() >= WARNEN_AB; },
    gsText() {
      const g = this.gs, t = [];
      t.push("Datenstand " + MB(this.speicherZeichen) + (g.zeichen > this.speicherZeichen * 1.05 ? ", mit Abgleichsstand " + MB(g.zeichen) : ""));
      if (g.kontingent) t.push(g.art === "ls" ? `Speicher zu ${this.speicherAnteil()} % belegt (kleiner Speicher, rund 5 MB)` : `Gerätespeicher zu ${this.speicherAnteil()} % belegt (${MB(g.belegt)} von ${MB(g.kontingent)}, mit Fotos und Belegen)`);
      return t.join(" · ");
    },
  };
}
