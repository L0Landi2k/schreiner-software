// Server-Betrieb: Wird die Web-App vom Plattform-Server ausgeliefert (Mini-PC/NAS im Betrieb oder gehostet),
// meldet sich jede Person mit eigenem Zugang an und alle Geräte gleichen über den Server ab.
// Auf GitHub Pages gibt es keinen Server: dann bleibt alles wie bisher (Browser + Teamdatei).
// Nur Methoden (keine Getter), damit sie sich in die Alpine-Komponente einmischen lassen.
import { neueBasis, aenderungenFinden, uebernehmenVomServer, k } from "./serverabgleich.js";
import { kanon } from "./abgleich.js";

const API = "api/v1/";

function csrf() { return (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || ""; }

async function anfrage(pfad, { methode = "GET", daten, roh = false } = {}) {
  const antwort = await fetch(API + pfad, {
    method: methode, credentials: "same-origin", cache: "no-store",
    headers: { ...(daten !== undefined ? { "content-type": "application/json" } : {}), ...(methode !== "GET" ? { "X-CSRFToken": csrf() } : {}), "X-Geraet": navigator.userAgent.slice(0, 120) },
    body: daten !== undefined ? JSON.stringify(daten) : undefined,
  });
  if (roh) return antwort;
  const typ = antwort.headers.get("content-type") || "";
  const d = typ.includes("json") ? await antwort.json().catch(() => ({})) : {};
  if (!antwort.ok) throw Object.assign(new Error(d.fehler || `Server meldet Fehler ${antwort.status}`), { status: antwort.status, code: d.code, daten: d });
  return d;
}

export function server(SCHLUESSEL) {
  const BASIS = SCHLUESSEL + "-server", ICH = SCHLUESSEL + "-server-ich";
  let basis = null, laeuft = false, timer = null, nochmal = false;
  const basisSpeichern = () => { try { localStorage.setItem(BASIS, JSON.stringify(basis)); } catch { /* voll: Basis nur im Arbeitsspeicher */ } };

  return {
    srv: {
      aktiv: false, ich: null, anmelden: false, anbieter: [], fehler: "", laeuft: false, code: false,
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
      try { localStorage.setItem(ICH, JSON.stringify(ich)); } catch { /* egal */ }
      try { basis = JSON.parse(localStorage.getItem(BASIS) || "null"); } catch { basis = null; }
      if (!basis || basis.konto !== ich.benutzername) {
        // Anderer Zugang auf diesem Gerät: nichts vom vorigen behalten
        if (basis) this.serverLeeren();
        basis = neueBasis(ich.benutzername);
        basis.erst = true;
        basisSpeichern();
      }
      // Die Rolle kommt vom Server: Person und Ansicht sind fest
      if (ich.personId) this.geraet.benutzerId = ich.personId;
      this.geraet.ansicht = ich.preise ? "buero" : "werkstatt";
      this.geraetSpeichern();
      Object.assign(this.team, { verbunden: true, art: "server", name: ich.betrieb?.name || "Server", brauchtFreigabe: false, anmelden: false });
      this.db.meta.eingerichtet = true;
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

    serverLeeren() {
      const s = this.standardDaten();
      for (const key of Object.keys(this.db)) if (!["meta"].includes(key)) delete this.db[key];
      Object.assign(this.db, s, { meta: this.db.meta || {} });
      localStorage.removeItem(BASIS);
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
      location.reload();
    },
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
          await this.serverHolen();
          const leer = !Object.keys(basis.d).some((key) => !key.startsWith("_"));
          if (leer && this.srv.ich.verwalter && (this.db.projekte.length || this.db.kunden.length || this.db.materialien.length)) {
            // alles dieses Geräts geht als neuer Stand an den Server
          } else if (leer) {
            basis.erst = false; basisSpeichern(); return;
          } else {
            // Server hat Daten: die Daten dieses Geräts werden durch den Server-Stand ersetzt
            this.serverLeeren();
            basis = neueBasis(this.srv.ich.benutzername);
            await this.serverHolen();
          }
          basis.erst = false;
        }
        const aenderungen = aenderungenFinden(basis, this.db);
        for (let i = 0; i < aenderungen.length; i += 500) {
          const teil = aenderungen.slice(i, i + 500);
          const gesendet = new Map(teil.map((x) => [k(x.l, x.s), x.d]));
          const d = await anfrage("stand", { methode: "POST", daten: { aenderungen: teil } });
          uebernehmenVomServer(basis, this.db, d.ergebnisse, gesendet);
          const abgelehnt = d.ergebnisse.filter((e) => e.status === "abgelehnt");
          if (abgelehnt.length && !this.werkstatt()) this.melde(abgelehnt[0].grund || "Eine Änderung wurde vom Server abgelehnt.");
        }
        await this.serverHolen();
        basisSpeichern();
        Object.assign(this.team, { zeit: new Date().toISOString(), status: "ok", fehler: "" });
        this.serverPostVerarbeiten?.();
      } catch (e) {
        this.team.status = "fehler";
        this.team.fehler = String(e.message || e);
        if (e.status === 401) { this.srv.anmelden = true; this.srv.ich = null; }
        else if (e.status === 403 && e.code) { this.srv.ich = { ...this.srv.ich, passwortAendern: e.code === "passwort_aendern", zweiterFaktorNoetig: e.code === "zweiter_faktor_einrichten" }; }
      } finally {
        laeuft = false;
        if (nochmal) { nochmal = false; this.serverAnstossen(); }
      }
    },
    async serverHolen() {
      for (let runde = 0; runde < 1000; runde++) {
        const d = await anfrage(`stand?seit=${basis.stand || 0}`);
        uebernehmenVomServer(basis, this.db, d.datensaetze.map((x) => ({ ...x, status: "ok" })));
        basis.stand = d.stand;
        if (!d.weiter) break;
      }
      basisSpeichern();
    },

    // =============== Posteingang vom Server (IMAP) ===============
    async serverPostVerarbeiten() {
      if (this.werkstatt() || this._postLaeuft) return;
      const neu = this.db.post.filter((m) => m.neu);
      if (!neu.length) return;
      this._postLaeuft = true;
      try {
        for (const mail of neu) {
          Object.assign(mail, this.mailEinordnenFuer(mail));
          let l = null;
          if (mail.art === "Lieferschein" || (mail.lieferantId && mail.anhang && mail.art !== "Rechnung")) {
            const h = { quelle: mail.postfach || "Postfach", betreff: mail.betreff, absender: mail.von, mailId: mail.id };
            for (const a of mail.anhaenge || []) {
              if (!/pdf/i.test(a.typ || "") && !/\.pdf$/i.test(a.name || "")) continue;
              try {
                const bytes = new Uint8Array(await (await anfrage(`dateien/${a.dateiId}`, { roh: true })).arrayBuffer());
                l = this.lieferscheinAusText(await this.pdfLesen(bytes), { ...h, datei: a.name }) || l;
              } catch (e) { console.warn(e); }
            }
            if (!l && mail.text) l = this.lieferscheinAusText(mail.text, h);
            if (l) { mail.lieferscheinId = l.id; mail.art = "Lieferschein"; mail.projektId ||= l.zeilen.find((z) => z.projektId)?.projektId || ""; }
          }
          delete mail.neu;
          delete mail.text; // nur zum Erkennen gebraucht
        }
      } finally { this._postLaeuft = false; }
    },
    async serverDatei(a) {
      const blob = await (await anfrage(`dateien/${a.dateiId}`, { roh: true })).blob();
      window.open(URL.createObjectURL(blob), "_blank");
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
        this.srv.verw.start = { name: d.mitglied.benutzername, passwort: d.startpasswort };
        this.srv.verw.neu = null;
        await this.verwLaden();
      } catch (e) { this.melde(e.message); }
    },
    async verwAendern(m, daten, frage = "") {
      if (frage && !confirm(frage)) return;
      try {
        const d = await anfrage(`verwaltung/mitglieder/${m.id}`, { methode: "POST", daten });
        if (d.startpasswort) this.srv.verw.start = { name: m.benutzername, passwort: d.startpasswort };
        await this.verwLaden();
        this.melde("Gespeichert.");
      } catch (e) { this.melde(e.message); }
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
    verwPostfachNeu() { this.srv.verw.pf = { name: "", server: "", port: 993, benutzername: "", passwort: "", ordner: "INBOX", aktiv: true }; this.srv.verw.test = null; },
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
      } catch (e) { this.melde(e.message); }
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
