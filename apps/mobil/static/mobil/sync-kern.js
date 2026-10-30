/* Offline-Warteschlange für Erfassungen von der Baustelle.
   Läuft im Browserfenster und im Service Worker (importScripts). Speichert in IndexedDB,
   sendet der Reihe nach, sobald Verbindung besteht. Jede Erfassung hat eine Client-UUID –
   der Server legt Wiederholungen nicht doppelt an. */
(function (global) {
  "use strict";
  const DB_NAME = "baustelle-sync";
  const DB_VERSION = 1;
  const WS = "warteschlange";
  const META = "meta";
  let dbPromise = null;
  let laeuft = false;

  function oeffnen() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(WS)) {
          const s = db.createObjectStore(WS, { keyPath: "id" });
          s.createIndex("erstellt", "erstellt");
        }
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
  }

  async function mitStore(name, modus, fn) {
    const db = await oeffnen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(name, modus);
      const store = tx.objectStore(name);
      let ergebnis;
      Promise.resolve(fn(store)).then((r) => { ergebnis = r; });
      tx.oncomplete = () => resolve(ergebnis);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  function req2promise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function uuid() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    const b = new Uint8Array(16);
    global.crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
  }

  async function alle() {
    const liste = await mitStore(WS, "readonly", (s) => req2promise(s.getAll()));
    return (liste || []).sort((a, b) => a.erstellt - b.erstellt);
  }

  async function zaehlen() {
    const liste = await alle();
    return {
      wartend: liste.filter((e) => e.status !== "fehler").length,
      fehler: liste.filter((e) => e.status === "fehler").length,
      gesamt: liste.length,
    };
  }

  function speichern(eintrag) {
    return mitStore(WS, "readwrite", (s) => req2promise(s.put(eintrag)));
  }

  function entfernen(id) {
    return mitStore(WS, "readwrite", (s) => req2promise(s.delete(id)));
  }

  function metaSetzen(schluessel, wert) {
    return mitStore(META, "readwrite", (s) => req2promise(s.put(wert, schluessel)));
  }

  function metaLesen(schluessel) {
    return mitStore(META, "readonly", (s) => req2promise(s.get(schluessel)));
  }

  /* Eintrag: { url, felder: [[name, wert, dateiname?], …], art, titel } */
  async function hinzufuegen(daten) {
    const eintrag = {
      id: daten.id || uuid(),
      url: daten.url,
      felder: daten.felder || [],
      art: daten.art || "erfassung",
      titel: daten.titel || "Erfassung",
      erstellt: Date.now(),
      erfasst_am: new Date().toISOString(),
      versuche: 0,
      status: "wartet",
      fehler: "",
    };
    await speichern(eintrag);
    melden();
    return eintrag;
  }

  function melden(extra) {
    const nachricht = Object.assign({ typ: "sync-geaendert" }, extra || {});
    if (typeof global.dispatchEvent === "function" && typeof global.CustomEvent === "function" && global.document) {
      global.dispatchEvent(new CustomEvent("sync-geaendert", { detail: nachricht }));
    }
    if (global.clients && global.clients.matchAll) {
      global.clients.matchAll({ includeUncontrolled: true, type: "window" }).then((cs) => cs.forEach((c) => c.postMessage(nachricht)));
    }
  }

  async function token() {
    if (global.document) {
      const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
      if (m) {
        const t = decodeURIComponent(m[1]);
        metaSetzen("csrf", t).catch(() => {});
        return t;
      }
    }
    return (await metaLesen("csrf")) || "";
  }

  /* Ergebnis: "ok" | "anmeldung" | "netz" | "fehler" */
  async function senden(eintrag) {
    const fd = new FormData();
    for (const [name, wert, dateiname] of eintrag.felder) {
      if (wert instanceof Blob) fd.append(name, wert, dateiname || "datei");
      else if (wert !== null && wert !== undefined) fd.append(name, String(wert));
    }
    fd.append("client_uuid", eintrag.id);
    if (!eintrag.felder.some((f) => f[0] === "erfasst_am")) fd.append("erfasst_am", eintrag.erfasst_am);
    let antwort;
    try {
      antwort = await fetch(eintrag.url, {
        method: "POST",
        body: fd,
        credentials: "same-origin",
        redirect: "manual",
        headers: { "X-CSRFToken": await token(), Accept: "application/json", "X-Requested-With": "fetch" },
      });
    } catch (e) {
      return { status: "netz" };
    }
    if (antwort.type === "opaqueredirect" || antwort.status === 401 || (antwort.status >= 300 && antwort.status < 400)) {
      return { status: "anmeldung" };
    }
    const typ = antwort.headers.get("content-type") || "";
    let daten = null;
    if (typ.indexOf("json") >= 0) {
      try { daten = await antwort.json(); } catch (e) { daten = null; }
    }
    if (antwort.ok && daten) return { status: "ok", daten };
    if (antwort.status === 403 && !daten) return { status: "anmeldung", meldung: "Sitzung abgelaufen oder Sicherheits-Token veraltet." };
    if (antwort.status >= 400 && antwort.status < 500 && daten) return { status: "fehler", meldung: daten.fehler || "Abgelehnt" };
    return { status: "netz" };
  }

  /* Sendet alle wartenden Einträge der Reihe nach. */
  async function alleSenden() {
    if (laeuft) return { gesendet: 0, offen: (await zaehlen()).wartend, laeuft: true };
    laeuft = true;
    let gesendet = 0;
    let stopp = null;
    const ergebnisse = [];
    try {
      melden({ sendet: true });
      const liste = await alle();
      for (const e of liste) {
        if (e.status === "fehler") continue;
        const r = await senden(e);
        if (r.status === "ok") {
          await entfernen(e.id);
          gesendet += 1;
          ergebnisse.push({ id: e.id, art: e.art, titel: e.titel, daten: r.daten });
        } else if (r.status === "fehler") {
          e.status = "fehler";
          e.fehler = r.meldung || "Abgelehnt";
          e.versuche += 1;
          await speichern(e);
        } else {
          e.versuche += 1;
          e.letzterVersuch = Date.now();
          await speichern(e);
          stopp = r.status;
          break;
        }
      }
    } finally {
      laeuft = false;
    }
    const z = await zaehlen();
    melden({ sendet: false, gesendet, stopp, ergebnisse, offen: z.wartend, fehler: z.fehler });
    return { gesendet, offen: z.wartend, fehler: z.fehler, stopp, ergebnisse };
  }

  async function wiederholen(id) {
    const liste = await alle();
    const e = liste.find((x) => x.id === id);
    if (!e) return;
    e.status = "wartet";
    e.fehler = "";
    await speichern(e);
    melden();
  }

  global.SyncKern = { oeffnen, alle, zaehlen, hinzufuegen, entfernen, alleSenden, senden, wiederholen, uuid, token, metaSetzen, metaLesen, melden };
})(typeof self !== "undefined" ? self : window);
