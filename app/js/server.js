// Server-Betrieb: Wird die Web-App vom Plattform-Server ausgeliefert (Mini-PC/NAS im Betrieb oder gehostet),
// meldet sich jede Person mit eigenem Zugang an und alle Geräte gleichen über den Server ab.
// Auf GitHub Pages gibt es keinen Server: dann bleibt alles wie bisher (Browser + Teamdatei).
// Nur Methoden (keine Getter), damit sie sich in die Alpine-Komponente einmischen lassen.
import { neueBasis, aenderungenFinden, uebernehmenVomServer, k, zuruecksetzen, nurVerwalter } from "./serverabgleich.js";
import { kanon, LISTEN } from "./abgleich.js";

const API = "api/v1/";

function csrf() { return (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || ""; }

// Was eine Rolle ohne Verwalter-/Preisrecht überhaupt schicken darf (der Server prüft ohnehin; das hier vermeidet
// nur sinnlose Versuche und Einträge im Protokoll)
const OHNE_PREISE = new Set(["projekte", "materialien", "bestellungen", "zeiten", "uhren", "feierabende", "termine", "aufgaben", "lieferscheine", "belege", "_lagerbuch", "kundenupdates", "inventuren", "abwesenheiten"]);
function darfSenden(ich, l, s, neu) {
  if (l === "_einstellung" && /^postStand\./.test(s)) return false; // Abrufstand führt der Server selbst
  if (!ich || ich.verwalter) return true;
  if (nurVerwalter(l, s)) return false; // wird beim Abgleich auf den Server-Stand zurückgesetzt (zuruecksetzen)
  if (l === "_nummer" && !ich.preise) return false;
  if (!ich.preise) {
    if (l === "_einstellung" && /^(postRegeln|datev|kiVerbrauch|ki)\./.test(s)) return false;
    if (l === "belege") return neu; // ohne Preisrecht nur neue Belege (Scan in der Werkstatt)
    return OHNE_PREISE.has(l) && (!neu || !["projekte", "materialien", "bestellungen", "inventuren"].includes(l));
  }
  return true;
}
const SICHERE_TYPEN = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

async function anfrage(pfad, { methode = "GET", daten, roh = false, sicht = "" } = {}) {
  const antwort = await fetch(API + pfad, {
    method: methode, credentials: "same-origin", cache: "no-store",
    headers: { ...(daten !== undefined ? { "content-type": "application/json" } : {}), ...(methode !== "GET" ? { "X-CSRFToken": csrf() } : {}), ...(sicht ? { "X-Sicht": sicht } : {}), "X-Geraet": navigator.userAgent.slice(0, 120) },
    body: daten !== undefined ? JSON.stringify(daten) : undefined,
  });
  if (roh) return antwort;
  const typ = antwort.headers.get("content-type") || "";
  const d = typ.includes("json") ? await antwort.json().catch(() => ({})) : {};
  if (!antwort.ok) throw Object.assign(new Error(d.fehler || `Server meldet Fehler ${antwort.status}`), { status: antwort.status, code: d.code, daten: d });
  return d;
}

export function server(SCHLUESSEL, startBasis = null) {
  const ICH = SCHLUESSEL + "-server-ich";
  let basis = null, gemerkteBasis = startBasis, laeuft = false, timer = null, nochmal = false;
  // Datenstand und Basis gehören zusammen: Beide werden in einer Transaktion in den Gerätespeicher geschrieben
  // (speicher.js), der Datenstand trägt dazu den Server-Stand als Marke. Weicht die Marke beim nächsten Start doch ab
  // (kleiner Speicher ohne IndexedDB, Abbruch mitten im Abgleich), baut das Gerät die Basis vom Server neu auf,
  // statt aus fehlenden Datensätzen auf Löschen zu schließen.
  let app = null;
  /** Liefert false, wenn das Gerät nicht speichern konnte: Der Abgleich gilt dann nicht als abgeschlossen. */
  const basisSpeichern = async () => {
    if (!basis || !app) return true;
    app.db.meta.serverStand = basis.stand;
    return app.standSichern({ server: JSON.stringify(basis) });
  };

  return {
    srv: {
      aktiv: false, ich: null, anmelden: false, sendePostfaecher: [], anbieter: [], fehler: "", laeuft: false, code: false,
      eingabe: { benutzername: "", passwort: "", code: "" },
      pw: { alt: "", neu: "", neu2: "" }, zf: null, zfCode: "",
      verw: { mitglieder: [], neu: null, start: null, protokoll: [], postfaecher: [], pf: null, test: null, lief: null, schluessel: [], zugaenge: [], betrieb: null, laden: false, filter: "" },
    },

    /** Prüft, ob ein Server da ist. Liefert true im Server-Betrieb (auch offline mit gemerkter Anmeldung). */
    async serverStart() {
      if (new URLSearchParams(location.search).has("profil") && !new URLSearchParams(location.search).has("server")) return false; // Tests der Browser-Variante
      let gemerkt = null;
      try { gemerkt = JSON.parse(localStorage.getItem(ICH) || "null"); } catch { gemerkt = null; }
      try {
        const antwort = await fetch(API + "ich", { credentials: "same-origin", cache: "no-store" });
        const d = (antwort.headers.get("content-type") || "").includes("json") ? await antwort.json().catch(() => null) : null;
        if (!d?.server) return false;
        this.srv.aktiv = true;
        this.srv.anbieter = d.anbieter || [];
        const fehler = new URLSearchParams(location.search).get("anmeldefehler");
        if (fehler) { this.srv.fehler = fehler; history.replaceState(null, "", location.pathname + location.hash); }
        // Zugang gesperrt oder entfernt: Datenstand dieses Geräts leeren (einmal; danach steht der Hinweis in der Adresse)
        if (!d.angemeldet && d.gesperrt && !fehler) { await this.serverGesperrt(); return true; }
        if (!d.angemeldet) { this.srv.anmelden = true; return true; }
        await this.serverAngemeldet(d);
      } catch {
        if (!gemerkt) return false;
        // Kein Netz: mit der gemerkten Anmeldung weiterarbeiten, Abgleich folgt
        this.srv.aktiv = true;
        this.serverAngemeldet(gemerkt, true);
      }
      return true;
    },

    async serverAngemeldet(ich, offline = false) {
      this.srv.ich = ich;
      this.srv.anmelden = false;
      app = this;
      try { localStorage.setItem(ICH, JSON.stringify(ich)); } catch { /* egal */ }
      if (!basis) { basis = gemerkteBasis; gemerkteBasis = null; }
      if (!basis || basis.konto !== ich.benutzername || (ich.sicht && basis.sicht && basis.sicht !== ich.sicht)) {
        // Anderer Zugang oder andere Rolle auf diesem Gerät: nichts vom vorigen behalten, alles neu vom Server
        if (basis) this.serverLeeren();
        basis = neueBasis(ich.benutzername);
        basis.erst = true;
      } else if (!basis.erst && (this.db.meta.serverStand ?? -1) !== basis.stand) {
        basis = { ...neueBasis(ich.benutzername), neuaufbau: true }; // Datenstand und Basis passen nicht zusammen
      }
      basis.sicht = ich.sicht || basis.sicht || "";
      // Die Rolle kommt vom Server: Person und Ansicht sind fest
      if (ich.personId) this.geraet.benutzerId = ich.personId;
      this.geraet.ansicht = ich.preise ? "buero" : "werkstatt";
      this.geraetSpeichern();
      Object.assign(this.team, { verbunden: true, art: "server", name: ich.betrieb?.name || "Server", brauchtFreigabe: false, anmelden: false });
      this.db.meta.eingerichtet = true;
      if (ich.preise && !offline) anfrage("mail/senden").then((d) => { this.srv.sendePostfaecher = d.postfaecher || []; }).catch(() => { this.srv.sendePostfaecher = []; });
      this.assistent = null;
      this.route();
      if (ich.passwortAendern || ich.zweiterFaktorNoetig) return;
      if (!this._srvTakt) {
        this._srvTakt = setInterval(() => { if (!document.hidden) this.serverAbgleich(); }, 15000);
        const wach = () => { if (!document.hidden) this.serverAbgleich(); };
        window.addEventListener("focus", wach);
        document.addEventListener("visibilitychange", wach);
        window.addEventListener("online", wach);
      }
      if (!offline) await this.serverAbgleich();
    },

    /** Datenstand des Geräts leeren: Listen leer (nicht die Startwerte, deren feste IDs am Server Gelöschtes wieder
     *  anlegen würden), Einstellungen auf Startwerte, bis der Server sie liefert. */
    serverLeeren() {
      const s = this.standardDaten();
      for (const key of Object.keys(this.db)) if (key !== "meta") delete this.db[key];
      for (const l of LISTEN) s[l] = [];
      s.lagerbuch = [];
      Object.assign(this.db, s, { meta: { ...(this.db.meta || {}), serverStand: 0 } });
      gemerkteBasis = null;
      this.standSichern({ server: null }); // geleerter Stand und „keine Basis“ zusammen
    },
    serverLaeuft() { return laeuft; },
    /** Ein anderes Fenster hat abgeglichen: dessen Basis gehört zum übernommenen Datenstand. */
    serverBasisSetzen(b) {
      if (!this.srv.aktiv || !this.srv.ich || !basis) { gemerkteBasis = b; return; }
      if (!b || b.konto !== basis.konto || (basis.sicht && b.sicht && b.sicht !== basis.sicht)) return; // passt nicht zu dieser Anmeldung: eigene behalten
      basis = !b.erst && (this.db.meta.serverStand ?? -1) !== b.stand ? { ...neueBasis(b.konto), sicht: b.sicht || basis.sicht, neuaufbau: true } : b;
    },

    async serverAnmelden() {
      const e = this.srv.eingabe;
      if (!e.benutzername.trim() || !e.passwort) { this.srv.fehler = "Bitte Benutzername und Passwort eingeben."; return; }
      this.srv.laeuft = true; this.srv.fehler = "";
      try {
        const d = await anfrage("anmelden", { methode: "POST", daten: { benutzername: e.benutzername.trim(), passwort: e.passwort, code: this.srv.code ? e.code : undefined } });
        if (d.zweiterFaktor && !d.angemeldet) { this.srv.code = true; this.$nextTick(() => document.getElementById("srv-code")?.focus()); return; }
        e.passwort = ""; e.code = ""; this.srv.code = false;
        await this.serverAngemeldet(d);
      } catch (x) { this.srv.fehler = x.message; if (x.daten?.zweiterFaktor) e.code = ""; }
      finally { this.srv.laeuft = false; }
    },
    serverAnbieter(a) { location.href = API + `oidc/${a.id}/start`; },
    async serverAbmelden() {
      if (!confirm("Abmelden? Nicht abgeglichene Änderungen dieses Geräts gehen dabei verloren, wenn kein Netz besteht.")) return;
      await this.serverAbgleich().catch(() => {});
      await anfrage("abmelden", { methode: "POST" }).catch(() => {});
      localStorage.removeItem(ICH);
      this.serverLeeren();
      basis = null;
      await this.standSichern({ server: null });
      this.gs.aus = true; // bis zum Neuladen nichts mehr schreiben
      try { for (const n of await caches.keys()) await caches.delete(n); } catch { /* ohne Zwischenspeicher */ }
      location.reload();
    },
    /** Der Server meldet: Dieser Zugang ist gesperrt oder entfernt. Alles, was dieses Gerät vom Betrieb hält, wird
     *  gelöscht (Datenstand, Basis, Fotos und Belegdateien, gemerkte Adressen, Zwischenspeicher). Nur dann – eine
     *  abgelaufene Sitzung oder fehlendes Netz löscht nichts (siehe _zugang_gesperrt in apps/plattform/views.py). */
    async serverGesperrt() {
      clearInterval(this._srvTakt); clearTimeout(timer);
      this.srv.ich = null; this.srv.anmelden = true;
      await anfrage("abmelden", { methode: "POST" }).catch(() => {});
      this.serverLeeren();
      basis = null; app = null;
      try { localStorage.removeItem(ICH); localStorage.removeItem(SCHLUESSEL + "-orte"); } catch { /* egal */ }
      // Gerätespeicher ganz leeren: Datenstand, Basis, Reserve vom Umzug und vom letzten Schließen (auch in localStorage)
      await this.gsLeeren();
      await this.fotosLeeren?.().catch(() => {});
      try { for (const n of await caches.keys()) await caches.delete(n); } catch { /* ohne Zwischenspeicher */ }
      const p = new URLSearchParams(location.search);
      p.set("anmeldefehler", "Dieser Zugang wurde gesperrt. Die Daten auf diesem Gerät wurden entfernt.");
      location.replace(`${location.pathname}?${p}${location.hash}`);
    },
    /** Im Server-Betrieb ohne Verwalter-Recht: Firmendaten, Kalkulationswerte, Benutzer und Rollen nur ansehen. */
    srvNurLesen() { return this.srv.aktiv && !!this.srv.ich && !this.srv.ich.verwalter; },
    async serverPasswort() {
      const p = this.srv.pw;
      if (p.neu.length < 10) { this.srv.fehler = "Das neue Passwort braucht mindestens 10 Zeichen."; return; }
      if (p.neu !== p.neu2) { this.srv.fehler = "Die beiden neuen Passwörter stimmen nicht überein."; return; }
      this.srv.laeuft = true; this.srv.fehler = "";
      try {
        const d = await anfrage("passwort", { methode: "POST", daten: { alt: p.alt, neu: p.neu } });
        this.srv.pw = { alt: "", neu: "", neu2: "" };
        this.melde("Passwort geändert. Andere Geräte sind abgemeldet.");
        await this.serverAngemeldet(d);
      } catch (x) { this.srv.fehler = x.message; } finally { this.srv.laeuft = false; }
    },
    async serverZfStart() {
      this.srv.fehler = "";
      try {
        const d = await anfrage("zweiter-faktor/start", { methode: "POST" });
        const { default: qrcode } = await import("../vendor/qrcode/qrcode.mjs");
        const q = qrcode(0, "M"); q.addData(d.uri); q.make();
        this.srv.zf = { ...d, qr: q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }) };
      } catch (x) { this.srv.fehler = x.message; }
    },
    async serverZfBestaetigen() {
      this.srv.laeuft = true; this.srv.fehler = "";
      try {
        const d = await anfrage("zweiter-faktor/bestaetigen", { methode: "POST", daten: { code: this.srv.zfCode } });
        this.srv.zf = null; this.srv.zfCode = "";
        this.melde("Zweiter Faktor eingerichtet.");
        await this.serverAngemeldet(d);
      } catch (x) { this.srv.fehler = x.message; } finally { this.srv.laeuft = false; }
    },
    /** Hindernis vor der Arbeit: Anmeldung, neues Passwort oder zweiter Faktor. */
    serverSperre() {
      if (!this.srv.aktiv) return "";
      if (this.srv.anmelden) return "anmelden";
      if (this.srv.ich?.passwortAendern) return "passwort";
      if (this.srv.ich?.zweiterFaktorNoetig) return "zweiterFaktor";
      return "";
    },

    serverAnstossen() { clearTimeout(timer); timer = setTimeout(() => this.serverAbgleich(), 800); },

    /** Änderungen schicken, dann alles Neue holen. */
    async serverAbgleich() {
      if (!this.srv.aktiv || !this.srv.ich || !basis || this.serverSperre()) return;
      if (laeuft) { nochmal = true; return; }
      laeuft = true;
      try {
        // Erster Abgleich: erst den Stand des Servers holen. Ist er leer und bin ich Verwalter, wird der Datenstand
        // dieses Geräts der Startbestand des Betriebs (Umzug vom Browser auf den Server).
        if (basis.erst) {
          // Hat der Server schon Daten? (erste Seite reicht)
          const probe = await anfrage("stand?seit=0");
          const leer = probe.leer ?? !probe.datensaetze.some((x) => !x.l.startsWith("_"));
          const sicht = probe.sicht || basis.sicht;
          if (!(leer && this.srv.ich.verwalter)) {
            // Server-Stand gilt; leerer Server ohne Verwalter-Recht: ebenfalls nichts vom Gerät übernehmen
            this.serverLeeren();
            basis = { ...neueBasis(this.srv.ich.benutzername), sicht };
            await this.serverHolen("leer"); // das Gerät hält nur Startwerte: alles vom Server gilt
          }
          // sonst: leerer Server, Verwalter: Der Datenstand dieses Geräts wird der Startbestand (Umzug vom Browser)
          basis.erst = false;
        }
        if (basis.neuaufbau) { await this.serverHolen(true); basis.neuaufbau = false; }
        const ich = this.srv.ich;
        // Mails werden nie vom Gerät aus gelöscht (auch nicht nach Verdichten oder Leeren)
        const aenderungen = aenderungenFinden(basis, this.db, Date.now(), (l, s, neu) => darfSenden(ich, l, s, neu)).filter((x) => !(x.l === "post" && x.d === null));
        for (let i = 0; i < aenderungen.length; i += 500) {
          const teil = aenderungen.slice(i, i + 500);
          const gesendet = new Map(teil.map((x) => [k(x.l, x.s), x.d]));
          const d = await anfrage("stand", { methode: "POST", daten: { aenderungen: teil }, sicht: basis.sicht });
          uebernehmenVomServer(basis, this.db, d.ergebnisse, gesendet);
          const abgelehnt = d.ergebnisse.filter((e) => e.status === "abgelehnt" || e.status === "verworfen");
          if (abgelehnt.length) this.melde(abgelehnt[0].grund || "Eine Änderung wurde vom Server nicht übernommen.");
        }
        await this.serverHolen();
        // Der Server ist die Wahrheit: was nur Verwalter ändern dürfen, gilt wieder so, wie es am Server steht
        if (!ich.verwalter && zuruecksetzen(basis, this.db).length) this.melde("Nur Verwalter können Firmendaten, Kalkulationswerte, Benutzer und Rollen ändern. Deine Änderung wurde zurückgenommen.");
        // Erst wenn Datenstand und Basis auf dem Gerät liegen, gilt der Abgleich als abgeschlossen
        if (!(await basisSpeichern())) throw Object.assign(new Error(this.gs.fehler || "Auf diesem Gerät nicht gespeichert."), { speicher: true });
        Object.assign(this.team, { zeit: new Date().toISOString(), status: "ok", fehler: "" });
        this.serverPostVerarbeiten?.();
        this.fotosAbgleichen?.(); // Fotos und Belegdateien nachreichen (auch offline aufgenommene), fehlende erneut holen
      } catch (e) {
        this.team.status = "fehler";
        this.team.fehler = String(e.message || e);
        if (e.status === 401 && e.code === "gesperrt") { await this.serverGesperrt(); return; }
        if (e.status === 401) { this.srv.anmelden = true; this.srv.ich = null; }
        else if (e.status === 409 && e.code === "sicht_geaendert") {
          // Rolle geändert: Gerät leeren und mit der neuen Sicht alles neu laden
          // (erst = true: der nächste Abgleich leert noch einmal und übernimmt alles vom Server, statt die Startwerte
          // der Einstellungen als eigene Änderungen zu schicken)
          this.serverLeeren();
          basis = { ...neueBasis(this.srv.ich.benutzername), sicht: e.daten.sicht, erst: true };
          this.srv.ich = { ...this.srv.ich, sicht: e.daten.sicht };
          this.melde("Deine Rolle wurde geändert. Die Daten werden neu geladen.");
          nochmal = true;
        }
        else if (e.status === 403 && e.code) { this.srv.ich = { ...this.srv.ich, passwortAendern: e.code === "passwort_aendern", zweiterFaktorNoetig: e.code === "zweiter_faktor_einrichten" }; }
      } finally {
        laeuft = false;
        if (nochmal) { nochmal = false; this.serverAnstossen(); }
      }
    },
    async serverHolen(neuaufbau = false) {
      for (let runde = 0; runde < 1000; runde++) {
        const d = await anfrage(`stand?seit=${basis.stand || 0}`);
        if (d.sicht && basis.sicht && d.sicht !== basis.sicht) throw Object.assign(new Error("Rolle geändert"), { status: 409, code: "sicht_geaendert", daten: { sicht: d.sicht } });
        basis.sicht ||= d.sicht || "";
        uebernehmenVomServer(basis, this.db, d.datensaetze.map((x) => ({ ...x, status: "ok" })), new Map(), neuaufbau);
        basis.stand = d.stand;
        if (!d.weiter) break;
      }
      await basisSpeichern();
    },

    // =============== Posteingang vom Server (IMAP) ===============
    /** Vom Server abgerufene Mails auf dem Gerät fertig lesen (gleicher Weg wie Outlook, siehe postfach.js). */
    async serverPostVerarbeiten() { return this.postServerMails?.(); },
    async serverDateiBytes(dateiId) {
      const antwort = await anfrage(`dateien/${encodeURIComponent(dateiId)}`, { roh: true });
      if (!antwort.ok) throw Object.assign(new Error(`Server meldet Fehler ${antwort.status}`), { status: antwort.status });
      return new Uint8Array(await antwort.arrayBuffer());
    },
    // =============== Fotos und Belegdateien am Server (apps/plattform/views.py: ablage) ===============
    /** Foto („foto“) oder Belegdatei („dok“) hochladen. true = liegt am Server; false = später erneut versuchen.
     *  Wirft mit .endgueltig = true, wenn der Server die Datei ablehnt (zu groß, falscher Typ). */
    async serverAblageHoch(art, id, blob) {
      const antwort = await fetch(`${API}ablage/${art}/${encodeURIComponent(id)}`, {
        method: "PUT", credentials: "same-origin", cache: "no-store", body: blob,
        headers: { "content-type": blob.type || "application/octet-stream", "X-CSRFToken": csrf(), "X-Geraet": navigator.userAgent.slice(0, 120) },
      });
      if (antwort.ok) return true;
      if ([400, 404, 413, 415].includes(antwort.status)) throw Object.assign(new Error((await antwort.json().catch(() => ({}))).fehler || `Server meldet Fehler ${antwort.status}`), { status: antwort.status, endgueltig: true });
      return false;
    },
    /** Foto oder Belegdatei vom Server holen (null = dort nicht vorhanden oder für diese Rolle nicht lesbar). */
    async serverAblageHolen(art, id) {
      const antwort = await anfrage(`ablage/${art}/${encodeURIComponent(id)}`, { roh: true });
      return antwort.ok ? antwort.blob() : null;
    },
    /** KI über den Server: Stand (bereit, Budget, Verbrauch) und Anfrage (der Server bucht den Verbrauch). */
    serverKiStand() { return anfrage("ki"); },
    serverKi(daten) { return anfrage("ki", { methode: "POST", daten }); },
    async serverDatei(a) {
      const antwort = await anfrage(`dateien/${a.dateiId}`, { roh: true });
      if (!antwort.ok) return this.melde("Anhang nicht verfügbar.");
      const typ = (antwort.headers.get("content-type") || "").split(";")[0];
      const blob = new Blob([await antwort.arrayBuffer()], { type: SICHERE_TYPEN.has(typ) ? typ : "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      if (SICHERE_TYPEN.has(typ)) window.open(url, "_blank", "noopener");
      else { const l = document.createElement("a"); l.href = url; l.download = a.name || "anhang"; l.click(); }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    },

    // =============== Verwaltung (nur Verwalter) ===============
    async verwLaden() {
      const v = this.srv.verw;
      v.laden = true;
      try {
        const [m, b, p, l] = await Promise.all([anfrage("verwaltung/mitglieder"), anfrage("verwaltung/betrieb"), anfrage("verwaltung/postfaecher"), anfrage("verwaltung/lieferanten")]);
        v.mitglieder = m.mitglieder; v.betrieb = b; v.postfaecher = p.postfaecher; v.schluessel = l.schluessel; v.zugaenge = l.zugaenge;
      } catch (e) { this.melde(e.message); } finally { v.laden = false; }
    },
    verwPerson(id) { return this.db.benutzer.find((b) => b.id === id) || null; },
    verwNeu(person) {
      const name = (person?.name || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "");
      this.srv.verw.neu = { personId: person?.id || "", name: person?.name || "", benutzername: name, email: person?.konto || "", verwalter: false };
      this.srv.verw.start = null;
    },
    async verwAnlegen() {
      try {
        const d = await anfrage("verwaltung/mitglieder", { methode: "POST", daten: this.srv.verw.neu });
        this.srv.verw.start = { name: d.mitglied.benutzername, passwort: d.startpasswort, person: this.srv.verw.neu?.name || "" };
        this.srv.verw.neu = null;
        await this.verwLaden();
      } catch (e) { this.melde(e.message); }
    },
    async verwAendern(m, daten, frage = "") {
      if (frage && !confirm(frage)) return;
      try {
        const d = await anfrage(`verwaltung/mitglieder/${m.id}`, { methode: "POST", daten });
        if (d.startpasswort) this.srv.verw.start = { name: m.benutzername, passwort: d.startpasswort, person: this.verwPerson(m.personId)?.name || "" };
        await this.verwLaden();
        this.melde("Gespeichert.");
      } catch (e) { this.melde(e.message); }
    },
    /** Zugangszettel zum Ausdrucken: Adresse mit QR-Code, Benutzername, Startpasswort, drei Schritte. Bleibt nur im Speicher. */
    verwZettel() {
      const st = this.srv.verw.start;
      if (!st) return;
      const adresse = location.origin + location.pathname.replace(/[^/]*$/, "");
      this.druck = { art: "zugang", benutzer: st.name, passwort: st.passwort, person: st.person || "", adresse };
    },
    async verwBetrieb(daten) {
      try { this.srv.verw.betrieb = await anfrage("verwaltung/betrieb", { methode: "POST", daten }); this.melde("Gespeichert."); } catch (e) { this.melde(e.message); }
    },
    async verwProtokoll(mehr = false) {
      const v = this.srv.verw;
      const vor = mehr && v.protokoll.length ? `&vor=${v.protokoll.at(-1).id}` : "";
      try {
        const d = await anfrage(`verwaltung/protokoll?liste=${encodeURIComponent(v.filter)}${vor}`);
        v.protokoll = mehr ? [...v.protokoll, ...d.eintraege] : d.eintraege;
      } catch (e) { this.melde(e.message); }
    },
    /** Zustand eines Server-Postfachs in einer Zeile: Fehler, letzter Abruf, erfasst seit, Zählprobe. */
    verwPostfachText(p) {
      const t = [];
      if (p.fehler) t.push("Fehler: " + p.fehler);
      if (p.senden) t.push("sendet auch");
      t.push(p.zuletzt ? "zuletzt abgerufen " + new Date(p.zuletzt).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "noch nicht abgerufen");
      if (p.seit) t.push("erfasst seit " + new Date(p.seit).toLocaleDateString("de-DE"));
      const g = p.gezaehlt;
      if (g && Number.isFinite(g.anbieter)) t.push(`Zählprobe: ${g.plattform ?? "?"} von ${g.anbieter} Mails${g.seit ? " seit " + new Date(g.seit).toLocaleDateString("de-DE") : ""}${g.rueckstand ? `, ${g.rueckstand} noch abzuholen` : ""}`);
      return t.join(" · ");
    },
    verwPostfachAbweichung(p) { const g = p.gezaehlt; return !!p.fehler || !!(g && Number.isFinite(g.anbieter) && (g.rueckstand || (g.plattform ?? g.anbieter) < g.anbieter)); },
    verwPostfachNeu() { this.srv.verw.pf = { name: "", server: "", port: 993, benutzername: "", passwort: "", ordner: "INBOX", aktiv: true, senden: true, smtpServer: "", smtpPort: null, absenderName: this.db.firma.name || "" }; this.srv.verw.test = null; },
    verwPostfachBearbeiten(p) {
      const { id, name, server, port, benutzername, ordner, aktiv, senden, smtpServer, smtpPort, absenderName } = p;
      this.srv.verw.pf = { id, name, server, port, benutzername, ordner, aktiv, senden: !!senden, smtpServer: smtpServer || "", smtpPort: smtpPort || null, absenderName: absenderName || "", passwort: "" };
      this.srv.verw.test = null;
    },
    verwServerVorschlag() {
      const pf = this.srv.verw.pf, dom = (pf.benutzername.split("@")[1] || "").toLowerCase();
      const vorschlag = { "gmail.com": "imap.gmail.com", "googlemail.com": "imap.gmail.com", "gmx.de": "imap.gmx.net", "gmx.net": "imap.gmx.net", "web.de": "imap.web.de", "zoho.com": "imap.zoho.eu", "zohomail.eu": "imap.zoho.eu", "t-online.de": "secureimap.t-online.de", "ionos.de": "imap.ionos.de", "strato.de": "imap.strato.de" }[dom];
      if (vorschlag && !pf.server) pf.server = vorschlag;
      if (!pf.name) pf.name = pf.benutzername;
    },
    async verwPostfachSpeichern(testen = true) {
      const v = this.srv.verw;
      try {
        const d = await anfrage("verwaltung/postfaecher", { methode: "POST", daten: { ...v.pf, testen } });
        v.test = d.test || null;
        if (d.test?.ok) v.pf = null;
        await this.verwLaden();
        anfrage("mail/senden").then((x) => { this.srv.sendePostfaecher = x.postfaecher || []; }).catch(() => {});
      } catch (e) { this.melde(e.message); }
    },
    /** Mail über das Postfach am Server senden oder als Entwurf ablegen (SMTP/IMAP am Server). */
    async serverMailSenden(daten) { return anfrage("mail/senden", { methode: "POST", daten }); },
    /** ZUGFeRD/Factur-X am Server: PDF und CII-XML hin, PDF/A-3 mit eingebetteter factur-x.xml zurück (Uint8Array). */
    async serverErechnungPdf(pdf, xml, titel = "") {
      const b64 = (b) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
      const r = await anfrage("erechnung/pdf", { methode: "POST", daten: { pdf: b64(pdf), xml, titel } });
      return Uint8Array.from(atob(r.pdf), (c) => c.charCodeAt(0));
    },
    async verwPostfachLoeschen(p) {
      if (!confirm(`Postfach ${p.name} entfernen? Bereits abgerufene Mails bleiben.`)) return;
      await anfrage("verwaltung/postfaecher", { methode: "POST", daten: { id: p.id, loeschen: true } }).catch((e) => this.melde(e.message));
      await this.verwLaden();
    },
    async verwSchluessel(lieferantId) {
      try {
        const d = await anfrage("verwaltung/lieferanten", { methode: "POST", daten: { lieferantId, name: this.lieferant(lieferantId)?.name || "" } });
        this.srv.verw.lief = { lieferantId, schluessel: d.schluessel, adresse: `${location.origin}${location.pathname.replace(/[^/]*$/, "")}${API}lieferanten/${lieferantId}/preise` };
        await this.verwLaden();
      } catch (e) { this.melde(e.message); }
    },
    async verwSchluesselSperren(z) {
      if (!confirm("Schlüssel sperren? Der Lieferant kann damit keine Preise mehr einspielen.")) return;
      await anfrage("verwaltung/lieferanten", { methode: "POST", daten: { sperren: z.id } }).catch((e) => this.melde(e.message));
      await this.verwLaden();
    },
    async verwZugang(z) {
      try { await anfrage("verwaltung/lieferanten", { methode: "POST", daten: { zugang: z } }); this.melde("Zugang gespeichert (verschlüsselt am Server)."); await this.verwLaden(); }
      catch (e) { this.melde(e.message); }
    },
    async verwEinspielen(datei) {
      if (!datei) return;
      try {
        const stand = JSON.parse(await datei.text());
        let d;
        try { d = await anfrage("verwaltung/einspielen", { methode: "POST", daten: { stand } }); }
        catch (e) {
          if (e.status !== 409 || !confirm(`Am Server liegen schon ${e.daten.vorhanden} Datensätze. Durch den Inhalt der Datei ersetzen? Zugänge bleiben erhalten.`)) throw e;
          d = await anfrage("verwaltung/einspielen", { methode: "POST", daten: { stand, ersetzen: true } });
        }
        this.melde(`${d.datensaetze} Datensätze eingespielt.`);
        await this.serverAbgleich();
      } catch (e) { this.melde(e.message || "Datei nicht lesbar."); }
    },
    serverKanon: kanon,
  };
}
