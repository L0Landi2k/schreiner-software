// Teamdatei über Microsoft 365 (OneDrive/SharePoint, Microsoft Graph): gemeinsamer Datenstand auch für Handys.
// Die Datei ist dieselbe Teamdatei wie beim Abgleich am PC; zusammengeführt wird in erweitert.js / abgleich.js.
// Anmeldung und Graph-Aufrufe kommen aus post.js (PKCE, Token nur in sessionStorage). Nur Methoden, keine Getter.
import { teamStand } from "./abgleich.js";

const ORDNER = "Schreiner-Plattform", DATEI = "schreiner-plattform-team.json";
const b64url = (text) => { let s = ""; for (const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const b64text = (code) => new TextDecoder().decode(Uint8Array.from(atob(code.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

/** Einladung (Einrichtungslink oder nur der Code darin) lesen. Liefert { c, t, l } oder null. Reine Funktion. */
export function einladungLesen(text) {
  try {
    let code = String(text || "").trim();
    const m = code.match(/[?&]team=([A-Za-z0-9_-]+)/);
    if (m) code = m[1];
    if (!/^[A-Za-z0-9_-]{40,}$/.test(code)) return null;
    const e = JSON.parse(b64text(code));
    const kennung = /^[A-Za-z0-9.-]{3,80}$/;
    if (!kennung.test(e.c) || !kennung.test(e.t) || !/^https:\/\/[^\s]+$/.test(e.l)) return null;
    return { c: e.c, t: e.t, l: e.l };
  } catch { return null; }
}
export function einladungCode(clientId, tenantId, link) { return b64url(JSON.stringify({ c: clientId.trim(), t: tenantId.trim(), l: link.trim() })); }

export function cloud() {
  const DANACH = "schreiner-plattform-cloud-danach", STILL = "schreiner-plattform-cloud-still";

  return {
    cloudLinkText: "",
    cloudLaeuft: false,
    einladungText: "",
    qr: "",

    /** Ablage für den Abgleich: eine Datei in OneDrive oder SharePoint. */
    cloudAblage(c) {
      const pfad = `drives/${c.drive}/items/${c.id}`;
      let m = null, konflikte = 0;
      const marke = async () => { m = await this.graph(`${pfad}?select=id,name,size,eTag,cTag,@microsoft.graph.downloadUrl`); return m.cTag || m.eTag; };
      return {
        art: "cloud", name: c.name, takt: 30000, marke,
        lesen: async () => {
          if (!m) await marke();
          if (m.size === 0) return "";
          // Im Browser geht der Abruf über die kurzlebige Download-Adresse; fehlt sie, direkt mit Anmeldung.
          const url = m["@microsoft.graph.downloadUrl"];
          const antwort = url ? await fetch(url) : await this.graphAntwort(`${pfad}/content`);
          if (!antwort.ok) throw new Error("Die Teamdatei ließ sich nicht laden (" + antwort.status + ").");
          return antwort.text();
        },
        schreiben: async (text) => {
          try {
            // If-Match: nur schreiben, wenn seit dem Lesen niemand anderes geschrieben hat
            const d = await this.graph(`${pfad}/content`, { method: "PUT", body: text, headers: m?.eTag && konflikte < 2 ? { "if-match": m.eTag } : {} });
            konflikte = 0; m = d;
            return d.cTag || d.eTag;
          } catch (e) {
            if (e.status === 412 || e.status === 409) { konflikte++; m = null; throw Object.assign(new Error("Konflikt"), { konflikt: true }); }
            if (e.status === 423) throw new Error("Die Teamdatei ist gerade gesperrt. Der Abgleich wird gleich wiederholt.");
            throw e;
          }
        },
      };
    },

    /** Beim Start, nach outlookStart(): offene Einladung annehmen, begonnene Aktion fortsetzen oder weiter abgleichen. */
    async cloudStart() {
      const danach = JSON.parse(sessionStorage.getItem(DANACH) || "null");
      sessionStorage.removeItem(DANACH);
      const angemeldet = this.msToken("datei");
      if (danach && angemeldet) {
        if (danach.art === "neu") return this.cloudNeu();
        if (danach.art === "link") return this.cloudLink(danach.link);
      }
      const c = this.geraet.cloud;
      if (!c) {
        if (this.geraet.einladung) {
          if (angemeldet) return this.cloudLink(this.geraet.einladung.l, true);
          if (!this.geraet.assistent) this.assistentBei("teamdatei");
        }
        return;
      }
      Object.assign(this.team, { art: "cloud", name: c.name });
      if (angemeldet) return this.teamFortsetzen(this.cloudAblage(c));
      // Einmal je Sitzung ohne Rückfrage anmelden; klappt, solange das Gerät Microsoft noch kennt.
      if (this.outlookBereit() && !sessionStorage.getItem(STILL) && navigator.onLine !== false) { sessionStorage.setItem(STILL, "1"); return this.outlookAnmelden("datei", true); }
      this.team.anmelden = true;
    },
    /** Erst anmelden, dann die Aktion ausführen (die Anmeldung lädt die Seite neu). */
    cloudMit(aktion) {
      if (!this.outlookBereit()) { this.einstTab = "outlook"; return this.melde("Bitte zuerst die beiden Kennungen von Microsoft 365 eintragen."); }
      if (this.msToken("datei")) return aktion.art === "neu" ? this.cloudNeu() : this.cloudLink(aktion.link);
      sessionStorage.setItem(DANACH, JSON.stringify(aktion));
      this.outlookAnmelden("datei");
    },
    cloudAnmelden() { sessionStorage.setItem(STILL, "1"); this.outlookAnmelden("datei"); },

    /** Neue Teamdatei im eigenen OneDrive anlegen und für den Betrieb freigeben. */
    async cloudNeu() {
      if (this.cloudLaeuft) return;
      this.cloudLaeuft = true;
      try {
        const ort = `me/drive/root:/${ORDNER}/${DATEI}:`;
        let d;
        try { d = await this.graph(`${ort}/content?@microsoft.graph.conflictBehavior=fail`, { method: "PUT", body: JSON.stringify(teamStand(this.db)) }); }
        catch (e) { if (e.status !== 409) throw e; d = await this.graph(`${ort}?select=id,name,parentReference`); } // gibt es schon: verbinden
        const c = { drive: d.parentReference.driveId, id: d.id, name: d.name, ordner: d.parentReference.id };
        if (!(await this.teamVerbinden(this.cloudAblage(c)))) return;
        this.geraet.cloud = c; this.geraetSpeichern();
        await this.cloudFreigeben();
      } catch (e) { this.melde("Teamdatei konnte nicht angelegt werden: " + (e.message || e)); }
      finally { this.cloudLaeuft = false; }
    },
    /** Link „für alle im Betrieb, mit Bearbeiten“ erzeugen; darüber kommen die anderen Geräte an die Datei. */
    async cloudFreigeben() {
      const c = this.geraet.cloud;
      if (!c) return;
      try {
        // Den Ordner freigeben, nicht nur die Datei: darin liegen auch die Fotos (Unterordner „Fotos“)
        const d = await this.graph(`drives/${c.drive}/items/${c.ordner || c.id}/createLink`, { method: "POST", body: JSON.stringify({ type: "edit", scope: "organization" }) });
        if (d.link?.webUrl) this.db.outlook.teamLink = d.link.webUrl;
      } catch (e) { this.melde("Die Freigabe für den Betrieb hat nicht geklappt. Bitte die Datei in OneDrive teilen und den Link unten einfügen."); }
    },
    /** Über einen Freigabe-Link (Datei oder Ordner) verbinden. */
    async cloudLink(link, einladung = false) {
      link = String(link || "").trim();
      if (!/^https:\/\//.test(link)) return this.melde("Bitte den Link zur Teamdatei aus OneDrive oder SharePoint einfügen.");
      if (this.cloudLaeuft) return;
      this.cloudLaeuft = true;
      try {
        let d = await this.graph(`shares/u!${b64url(link)}/driveItem?select=id,name,folder,parentReference`, { headers: { Prefer: "redeemSharingLink" } });
        const drive = d.parentReference?.driveId;
        let ordner = d.parentReference?.id;
        if (d.folder) {
          ordner = d.id;
          const kinder = await this.graph(`drives/${drive}/items/${d.id}/children?select=id,name,file&top=200`);
          d = (kinder.value || []).find((k) => k.name === DATEI) || (kinder.value || []).find((k) => /team.*\.json$/i.test(k.name));
          if (!d) return this.melde("In diesem Ordner liegt keine Teamdatei (" + DATEI + ").");
        } else if (!/\.json$/i.test(d.name || "")) return this.melde("Der Link zeigt nicht auf eine Teamdatei (.json).");
        const c = { drive, id: d.id, name: d.name, ordner };
        if (!(await this.teamVerbinden(this.cloudAblage(c)))) return;
        this.geraet.cloud = c;
        delete this.geraet.einladung;
        this.geraetSpeichern();
        this.cloudLinkText = "";
        if (!this.db.outlook.teamLink) this.db.outlook.teamLink = link;
        this.kontoUebernehmen(); // die Benutzerliste des Teams ist jetzt da
        if (einladung) { this.db.meta.eingerichtet = true; if (!this.ich()) this.assistentBei("ich"); }
      } catch (e) {
        const text = e.status === 403 || e.code === "accessDenied" ? "Dein Microsoft-Konto hat keinen Zugriff auf die Teamdatei. Bitte im Büro nachfragen." : e.status === 404 ? "Die Teamdatei wurde unter diesem Link nicht gefunden." : String(e.message || e);
        this.team.fehler = text;
        this.melde(text);
        if (e.anmelden) this.team.anmelden = true;
        if (einladung && !this.geraet.assistent) this.assistentBei("teamdatei");
      } finally { this.cloudLaeuft = false; }
    },

    // ---------- Einladung für Handys und weitere Geräte ----------
    cloudEinladung() {
      const o = this.db.outlook;
      if (!o.teamLink || !this.outlookBereit()) return "";
      return this.outlookAdresse() + "?team=" + einladungCode(o.clientId, o.tenantId, o.teamLink);
    },
    /** Beim Start: Einrichtungslink aus der Adresse übernehmen und die Adresse bereinigen. */
    einladungStart() {
      const q = new URLSearchParams(location.search);
      if (!q.has("team")) return;
      const code = q.get("team");
      q.delete("team");
      history.replaceState(null, "", location.pathname + (q.size ? "?" + q : "") + location.hash);
      if (this.einladungAnnehmen(code) === true) { this.geraet.assistent = false; this.geraetSpeichern(); }
    },
    einladungAnnehmen(text) {
      const e = einladungLesen(text);
      if (!e) return this.melde("Dieser Einrichtungslink ist unvollständig. Bitte im Büro einen neuen holen.");
      if (this.team.verbunden || this.geraet.cloud) return this.melde("Dieses Gerät ist schon mit einer Teamdatei verbunden.");
      const o = this.db.outlook;
      if (o.clientId !== e.c) o.clientId = e.c;
      if (o.tenantId !== e.t) o.tenantId = e.t;
      this.geraet.einladung = { l: e.l };
      this.geraetSpeichern();
      this.einladungText = "";
      return true;
    },
    async einladungKopieren() {
      try { await navigator.clipboard.writeText(this.cloudEinladung()); this.melde("Einrichtungslink kopiert."); }
      catch { this.melde("Kopieren nicht möglich. Bitte den Link markieren und kopieren."); }
    },
    kannTeilen() { return typeof navigator.share === "function"; },
    einladungTeilen() { navigator.share({ title: "Schreiner-Plattform einrichten", text: "Öffne diesen Link am Handy und melde dich mit deinem Microsoft-Konto an:", url: this.cloudEinladung() }).catch(() => {}); },
    /** QR-Code der Einladung als SVG (zum Abscannen vom Bildschirm). */
    async qrZeigen() {
      if (this.qr) { this.qr = ""; return; }
      try {
        const { default: qrcode } = await import("../vendor/qrcode/qrcode.mjs");
        const q = qrcode(0, "L");
        q.addData(this.cloudEinladung());
        q.make();
        this.qr = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
      } catch { this.melde("Der QR-Code ließ sich nicht erzeugen. Bitte den Link verschicken."); }
    },
  };
}
