// Fotos (Aufmaß, Abnahme, Mängel) liegen nicht im Datenstand, sondern im Gerätespeicher (IndexedDB)
// und – mit Teamdatei über Microsoft 365 – als Datei im Ordner „Fotos“ neben der Teamdatei.
// Im Server-Betrieb (app/js/server.js) liegen sie stattdessen am Plattform-Server (api/v1/ablage/foto|dok/<id>):
// jedes Gerät lädt hoch, was es aufgenommen hat (auch später, wenn es offline war), und holt, was ihm fehlt.
// Im Datenstand steht nur ein Verweis „foto:<id>“. Ältere Fotos als data:-Adresse werden beim Start umgezogen.
// Belegdateien aus dem Posteingang (PDF, XML, Bild) liegen genauso im Gerätespeicher und im Ordner „Belege“;
// Verweis „dok:d<sha256 gekürzt>“ – gleicher Inhalt ergibt auf jedem Gerät dieselbe Kennung.
// Nur Methoden, keine Getter.

export const FOTO = "foto:";
export const DOK = "dok:";
const endungVon = (name, typ) => (String(name || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1]) || ({ "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "application/xml": "xml", "text/xml": "xml" }[String(typ || "").split(";")[0]] || "bin");
/** Pfad einer Datei im Team-Ordner (neben der Teamdatei). */
const teamPfad = (id, r) => (r?.dok ? `Belege/${id}.${r.endung || "bin"}` : `Fotos/${id}.jpg`);
const LEER = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
const FEHLT = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="#eee"/><text x="80" y="58" font-family="sans-serif" font-size="11" text-anchor="middle" fill="#888">Foto noch nicht</text><text x="80" y="74" font-family="sans-serif" font-size="11" text-anchor="middle" fill="#888">auf diesem Gerät</text></svg>');
const fid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
/** Kennung aus dem Inhalt: dasselbe alte Foto bekommt auf jedem Gerät dieselbe Kennung (sonst entstehen beim Umzug Doppel). */
async function inhaltId(text) {
  try {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
    return "u" + [...h.subarray(0, 12)].map((x) => x.toString(16).padStart(2, "0")).join("");
  } catch { return fid(); }
}

/** Alle Fotoverweise und alten data:-Fotos in Projekten, Aufgaben und Kunden-Updates finden. Reine Funktion. */
export function fotoStellen(db) {
  const stellen = [];
  const lauf = (x) => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(lauf);
    for (const [k, v] of Object.entries(x)) {
      if (k === "fotos" && Array.isArray(v)) v.forEach((f, i) => typeof f === "string" && stellen.push({ obj: v, key: i, wert: f }));
      else if (k === "foto" && typeof v === "string" && v) stellen.push({ obj: x, key: k, wert: v });
      else if (v && typeof v === "object") lauf(v);
    }
  };
  lauf(db.projekte); lauf(db.aufgaben); lauf(db.kundenupdates);
  return stellen;
}

function speicher(profil) {
  let offen = null;
  const db = () => offen ||= new Promise((ok, fehler) => {
    const a = indexedDB.open("schreiner-fotos" + profil, 1);
    a.onupgradeneeded = () => a.result.createObjectStore("fotos");
    a.onsuccess = () => ok(a.result);
    a.onerror = () => fehler(a.error);
  });
  const schritt = async (art, f) => { const d = await db(); return new Promise((ok, fehler) => { const t = d.transaction("fotos", art); const q = f(t.objectStore("fotos")); t.oncomplete = () => ok(q?.result); t.onerror = () => fehler(t.error); }); };
  return {
    holen: (id) => schritt("readonly", (s) => s.get(id)),
    setzen: (id, v) => schritt("readwrite", (s) => s.put(v, id)),
    schluessel: () => schritt("readonly", (s) => s.getAllKeys()),
    leeren: () => schritt("readwrite", (s) => s.clear()),
  };
}

async function verkleinern(quelle, max = 1600, qualitaet = 0.72) {
  const bild = await createImageBitmap(quelle);
  const f = Math.min(1, max / Math.max(bild.width, bild.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bild.width * f); c.height = Math.round(bild.height * f);
  c.getContext("2d").drawImage(bild, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, "image/jpeg", qualitaet));
}
const blobAus = async (dataUrl) => (await fetch(dataUrl)).blob();
const alsDataUrl = (blob) => new Promise((ok, f) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = f; r.readAsDataURL(blob); });

const uniqEndungen = (e) => [...new Set([e, "pdf", "xml", "jpg", "png"].filter(Boolean))];

export function fotos(PROFIL) {
  const ablage = speicher(PROFIL);
  const laedt = new Set();
  let hochLaeuft = false, umzugLaeuft = false;

  return {
    fotoUrls: {},

    /** Foto (Datei oder Blob) verkleinern, auf dem Gerät ablegen und im Hintergrund ins Team hochladen. */
    async fotoAblegen(quelle) {
      const blob = await verkleinern(quelle);
      const id = fid();
      await ablage.setzen(id, { blob, hoch: false });
      navigator.storage?.persist?.().catch(() => {}); // Browser soll den Gerätespeicher nicht von sich aus leeren
      this.fotoUrls[FOTO + id] = URL.createObjectURL(blob);
      this.fotosHochladen();
      return FOTO + id;
    },
    /** Anzeige-Adresse eines Fotos; lädt bei Bedarf nach (Gerät, dann Microsoft 365). */
    fotoSrc(ref) {
      if (!ref) return "";
      if (!ref.startsWith(FOTO)) return ref;
      const u = this.fotoUrls[ref];
      if (u) return u === "fehlt" ? FEHLT : u;
      this.fotoLaden(ref);
      return LEER;
    },
    async fotoBlob(ref) {
      if (!ref) return null;
      if (!ref.startsWith(FOTO)) return blobAus(ref);
      const r = await ablage.holen(ref.slice(FOTO.length)).catch(() => null);
      if (r?.blob) return r.blob;
      await this.fotoLaden(ref, true);
      return (await ablage.holen(ref.slice(FOTO.length)).catch(() => null))?.blob || null;
    },
    async fotoLaden(ref, nochmal = false) {
      if (laedt.has(ref) && !nochmal) return;
      laedt.add(ref);
      const id = ref.slice(FOTO.length);
      try {
        let r = await ablage.holen(id);
        if (!r?.blob) {
          const blob = await this.fotoAusTeam(id);
          if (blob) { r = { blob, hoch: true }; await ablage.setzen(id, r); }
        }
        this.fotoUrls[ref] = r?.blob ? URL.createObjectURL(r.blob) : "fehlt";
      } catch { this.fotoUrls[ref] = "fehlt"; }
    },
    /** Nach einem Abgleich: fehlende Fotos erneut versuchen, eigene hochladen. */
    fotosAbgleichen() {
      for (const [ref, u] of Object.entries(this.fotoUrls)) if (u === "fehlt") { delete this.fotoUrls[ref]; laedt.delete(ref); }
      // Geräte mit älterem Programmstand liefern noch data:-Fotos: gleich umziehen (lädt danach auch hoch)
      if (fotoStellen(this.db).some((s) => s.wert.startsWith("data:image/"))) this.fotosUmziehen();
      else this.fotosHochladen();
    },

    // ---------- Microsoft 365: Ordner „Fotos“ neben der Teamdatei ----------
    async fotoOrdner() {
      const c = this.geraet.cloud;
      if (!c || !this.msToken?.("datei")) return null;
      if (!c.ordner) {
        const d = await this.graph(`drives/${c.drive}/items/${c.id}?select=id,parentReference`);
        if (!d.parentReference?.id) return null;
        c.ordner = d.parentReference.id; this.geraetSpeichern();
      }
      return `drives/${c.drive}/items/${c.ordner}`;
    },
    async fotoAusTeam(id, pfad = `Fotos/${id}.jpg`) {
      if (this.srv?.aktiv) return this.srv.ich ? this.serverAblageHolen(pfad.startsWith("Belege/") ? "dok" : "foto", id).catch(() => null) : null;
      const ordner = await this.fotoOrdner().catch(() => null);
      if (!ordner) return null;
      try {
        const m = await this.graph(`${ordner}:/${pfad}?select=id,@microsoft.graph.downloadUrl`);
        const url = m["@microsoft.graph.downloadUrl"];
        const a = url ? await fetch(url) : await this.graphAntwort(`${ordner}:/${pfad}:/content`);
        return a.ok ? await a.blob() : null;
      } catch { return null; }
    },

    // ---------- Belegdateien (Posteingang) ----------
    /** Datei ablegen (einmal je Inhalt) und im Hintergrund ins Team hochladen. Liefert den Verweis „dok:…“. */
    async dokAblegen(bytes, { name = "", typ = "", sha = "" } = {}) {
      if (!sha) { const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)); sha = [...h].map((x) => x.toString(16).padStart(2, "0")).join(""); }
      const id = "d" + sha.slice(0, 40);
      const da = await ablage.holen(id).catch(() => null);
      if (!da?.blob) {
        await ablage.setzen(id, { blob: new Blob([bytes], { type: typ || "application/octet-stream" }), hoch: false, dok: true, name, typ, endung: endungVon(name, typ) });
        navigator.storage?.persist?.().catch(() => {});
        this.fotosHochladen();
      }
      return DOK + id;
    },
    /** Belegdatei als Blob: Gerät, sonst aus dem Team-Ordner „Belege“ (Endung wird dort gesucht). */
    async dokBlob(ref, endung = "") {
      if (!ref?.startsWith(DOK)) return null;
      const id = ref.slice(DOK.length);
      const r = await ablage.holen(id).catch(() => null);
      if (r?.blob) return r.blob;
      for (const e of uniqEndungen(endung)) {
        const blob = await this.fotoAusTeam(id, `Belege/${id}.${e}`);
        if (blob) { await ablage.setzen(id, { blob, hoch: true, dok: true, endung: e }).catch(() => {}); return blob; }
        if (this.srv?.aktiv) break; // am Server zählt nur die Kennung, nicht die Endung
      }
      return null;
    },
    /** Server-Betrieb: alles, was noch nicht am Server liegt, hochladen. Bricht beim ersten Netzfehler ab; der
     *  nächste Abgleich macht weiter. Was der Server endgültig ablehnt, wird nicht wieder versucht. */
    async fotosZumServer() {
      for (const id of await ablage.schluessel()) {
        const r = await ablage.holen(id);
        if (!r?.blob || r.hoch || r.abgelehnt) continue;
        try {
          if (!(await this.serverAblageHoch(r.dok ? "dok" : "foto", id, r.blob))) return;
          await ablage.setzen(id, { ...r, hoch: true });
        } catch (e) {
          if (!e.endgueltig) return;
          await ablage.setzen(id, { ...r, abgelehnt: String(e.message || e) });
          this.melde?.(`${r.dok ? "Eine Belegdatei" : "Ein Foto"} wurde vom Server nicht angenommen: ${e.message}`);
        }
      }
    },
    async fotosHochladen() {
      if (hochLaeuft) return;
      if (this.srv?.aktiv) {
        if (!this.srv.ich || this.serverSperre?.()) return;
        hochLaeuft = true;
        try { await this.fotosZumServer(); } catch { /* nächster Abgleich versucht es wieder */ } finally { hochLaeuft = false; }
        return;
      }
      if (!this.geraet.cloud || !this.msToken?.("datei")) return;
      hochLaeuft = true;
      try {
        const ordner = await this.fotoOrdner();
        if (!ordner) return;
        for (const id of await ablage.schluessel()) {
          const r = await ablage.holen(id);
          if (!r || r.hoch) continue;
          const hoch = () => this.graph(`${ordner}:/${teamPfad(id, r)}:/content`, { method: "PUT", body: r.blob, headers: { "content-type": r.dok ? r.typ || "application/octet-stream" : "image/jpeg" } });
          try { await hoch(); }
          catch (e) {
            if (e.status !== 404 && e.status !== 409) throw e;
            await this.graph(`${ordner}/children`, { method: "POST", body: JSON.stringify({ name: r.dok ? "Belege" : "Fotos", folder: {}, "@microsoft.graph.conflictBehavior": "fail" }) }).catch(() => {});
            await hoch();
          }
          await ablage.setzen(id, { ...r, hoch: true });
        }
      } catch { /* nächster Abgleich versucht es wieder */ }
      finally { hochLaeuft = false; }
    },

    // ---------- Umzug alter Fotos, Sicherung ----------
    /** Fotos, die noch als data:-Adresse im Datenstand stehen, in den Gerätespeicher umziehen. */
    async fotosUmziehen() {
      if (typeof indexedDB === "undefined" || umzugLaeuft) return;
      umzugLaeuft = true;
      let n = 0;
      try {
        // Zwei Durchgänge: ein Abgleich kann währenddessen Datensätze ersetzt haben
        for (let lauf = 0; lauf < 2; lauf++) {
          const alt = fotoStellen(this.db).filter((s) => s.wert.startsWith("data:image/"));
          if (!alt.length) break;
          for (const s of alt) {
            try {
              const id = await inhaltId(s.wert);
              if (!(await ablage.holen(id))?.blob) await ablage.setzen(id, { blob: await blobAus(s.wert), hoch: false });
              if (s.obj[s.key] === s.wert) { s.obj[s.key] = FOTO + id; n++; }
            } catch { /* bleibt als data:-Foto */ }
          }
        }
      } finally { umzugLaeuft = false; }
      if (n) this.fotosHochladen();
    },
    /** Gerätespeicher der Fotos und Belegdateien leeren (Zugang am Server gesperrt). */
    async fotosLeeren() {
      for (const u of Object.values(this.fotoUrls)) if (String(u).startsWith("blob:")) URL.revokeObjectURL(u);
      this.fotoUrls = {};
      laedt.clear();
      await ablage.leeren();
    },
    /** Wie viele Fotos dieses Geräts noch nicht in Microsoft 365 bzw. am Server liegen. */
    async fotosOffen() {
      let n = 0;
      for (const id of await ablage.schluessel()) if (!(await ablage.holen(id))?.hoch) n++;
      return n;
    },
    /** Für die Sicherungsdatei: alle verwendeten Fotos als data:-Adressen. */
    async fotosFuerSicherung(db) {
      const out = {};
      for (const s of fotoStellen(db)) {
        if (!s.wert.startsWith(FOTO) || out[s.wert]) continue;
        const b = await this.fotoBlob(s.wert).catch(() => null);
        if (b) out[s.wert] = await alsDataUrl(b);
      }
      return out;
    },
    /** Für die Sicherungsdatei: Belegdateien des Posteingangs als data:-Adressen. */
    async doksFuerSicherung(db) {
      const out = {};
      for (const b of db.belege || []) {
        if (!b.dok?.startsWith(DOK) || out[b.dok]) continue;
        const blob = await this.dokBlob(b.dok).catch(() => null);
        if (blob) out[b.dok] = { url: await alsDataUrl(blob), name: b.datei?.name || "", typ: b.datei?.typ || blob.type || "" };
      }
      return out;
    },
    async doksAusSicherung(map) {
      for (const [ref, x] of Object.entries(map || {})) {
        if (!ref.startsWith(DOK)) continue;
        try { const blob = await blobAus(x.url); await ablage.setzen(ref.slice(DOK.length), { blob, hoch: false, dok: true, name: x.name, typ: x.typ, endung: endungVon(x.name, x.typ) }); } catch { /* übergehen */ }
      }
      this.fotosHochladen();
    },
    async fotosAusSicherung(map) {
      for (const [ref, url] of Object.entries(map || {})) {
        if (!ref.startsWith(FOTO)) continue;
        try { await ablage.setzen(ref.slice(FOTO.length), { blob: await blobAus(url), hoch: false }); delete this.fotoUrls[ref]; laedt.delete(ref); } catch { /* übergehen */ }
      }
      this.fotosHochladen();
    },
  };
}
