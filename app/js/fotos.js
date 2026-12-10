// Fotos (Aufmaß, Abnahme, Mängel) liegen nicht im Datenstand, sondern im Gerätespeicher (IndexedDB)
// und – mit Teamdatei über Microsoft 365 – als Datei im Ordner „Fotos“ neben der Teamdatei.
// Im Datenstand steht nur ein Verweis „foto:<id>“. Ältere Fotos als data:-Adresse werden beim Start umgezogen.
// Nur Methoden, keine Getter.

export const FOTO = "foto:";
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

/** Alle Fotoverweise und alten data:-Fotos in Projekten und Aufgaben finden. Reine Funktion. */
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
  lauf(db.projekte); lauf(db.aufgaben);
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
    async fotoAusTeam(id) {
      const ordner = await this.fotoOrdner().catch(() => null);
      if (!ordner) return null;
      try {
        const m = await this.graph(`${ordner}:/Fotos/${id}.jpg?select=id,@microsoft.graph.downloadUrl`);
        const url = m["@microsoft.graph.downloadUrl"];
        const a = url ? await fetch(url) : await this.graphAntwort(`${ordner}:/Fotos/${id}.jpg:/content`);
        return a.ok ? await a.blob() : null;
      } catch { return null; }
    },
    async fotosHochladen() {
      if (hochLaeuft || !this.geraet.cloud || !this.msToken?.("datei")) return;
      hochLaeuft = true;
      try {
        const ordner = await this.fotoOrdner();
        if (!ordner) return;
        for (const id of await ablage.schluessel()) {
          const r = await ablage.holen(id);
          if (!r || r.hoch) continue;
          const hoch = () => this.graph(`${ordner}:/Fotos/${id}.jpg:/content`, { method: "PUT", body: r.blob, headers: { "content-type": "image/jpeg" } });
          try { await hoch(); }
          catch (e) {
            if (e.status !== 404 && e.status !== 409) throw e;
            await this.graph(`${ordner}/children`, { method: "POST", body: JSON.stringify({ name: "Fotos", folder: {}, "@microsoft.graph.conflictBehavior": "fail" }) }).catch(() => {});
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
    /** Wie viele Fotos dieses Geräts noch nicht in Microsoft 365 liegen. */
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
    async fotosAusSicherung(map) {
      for (const [ref, url] of Object.entries(map || {})) {
        if (!ref.startsWith(FOTO)) continue;
        try { await ablage.setzen(ref.slice(FOTO.length), { blob: await blobAus(url), hoch: false }); delete this.fotoUrls[ref]; laedt.delete(ref); } catch { /* übergehen */ }
      }
      this.fotosHochladen();
    },
  };
}
