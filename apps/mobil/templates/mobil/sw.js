/* Service Worker der Schreiner-Plattform (Scope „/“) – Version {{ version }}
   - App-Shell und statische Dateien: Cache zuerst (Version wechselt mit den Dateien)
   - Seiten: Netz zuerst, bei Funkloch aus dem Cache, sonst Offline-Seite
   - Erfassungen aus der Warteschlange (IndexedDB) per Background Sync senden */
"use strict";
const VERSION = "{{ version|escapejs }}";
const SHELL = "shell-" + VERSION;
const SEITEN = "mobil-seiten-v1";
const MEDIEN = "mobil-medien-v1";
const SHELL_URLS = {{ shell_urls|safe }};
const OFFLINE_URL = "/offline/";
const MAX_SEITEN = 60;
const MAX_MEDIEN = 120;

importScripts("{{ sync_kern|escapejs }}");

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // einzeln laden: eine fehlende Datei soll die Installation nicht verhindern
    await Promise.all(SHELL_URLS.map(async (url) => {
      try {
        const r = await fetch(url, { credentials: "same-origin", cache: "reload" });
        if (r.ok && !r.redirected) await cache.put(url, r);
      } catch (e) { /* später erneut */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const namen = await caches.keys();
    await Promise.all(namen.filter((n) => n.startsWith("shell-") && n !== SHELL).map((n) => caches.delete(n)));
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.enable(); } catch (e) { /* egal */ }
    }
    await self.clients.claim();
  })());
});

async function begrenzen(name, max) {
  const cache = await caches.open(name);
  const schluessel = await cache.keys();
  for (let i = 0; i < schluessel.length - max; i++) await cache.delete(schluessel[i]);
}

function istStatisch(url) {
  return url.pathname.startsWith("/static/");
}

const MEDIEN_PRAEFIX = "{{ media_url|escapejs }}"; // settings.MEDIA_URL

function istMedium(url) {
  return url.pathname.startsWith(MEDIEN_PRAEFIX);
}

function seitenSchluessel(url) {
  // Seiten ohne Suchparameter cachen (außer Woche/Ansicht), damit /m/?quelle=app den Cache trifft
  const u = new URL(url.href);
  u.searchParams.delete("quelle");
  return u.pathname + u.search;
}

async function cacheZuerst(request) {
  const treffer = await caches.match(request, { ignoreSearch: false });
  if (treffer) return treffer;
  try {
    const antwort = await fetch(request);
    if (antwort.ok && antwort.type === "basic") {
      const cache = await caches.open(SHELL);
      cache.put(request, antwort.clone());
    }
    return antwort;
  } catch (e) {
    const ohne = await caches.match(request, { ignoreSearch: true });
    if (ohne) return ohne;
    throw e;
  }
}

async function netzZuerst(event, url) {
  const schluessel = seitenSchluessel(url);
  try {
    const vorab = event.preloadResponse ? await event.preloadResponse : null;
    const antwort = vorab || await fetch(event.request);
    // nur echte Seiten merken – keine Weiterleitungen zum Login
    if (antwort.ok && !antwort.redirected && antwort.type === "basic" && url.pathname.startsWith("/m/")) {
      const cache = await caches.open(SEITEN);
      await cache.put(schluessel, antwort.clone());
      begrenzen(SEITEN, MAX_SEITEN);
    }
    return antwort;
  } catch (e) {
    const cache = await caches.open(SEITEN);
    const treffer = (await cache.match(schluessel)) || (await cache.match(url.pathname)) || (await caches.match(event.request));
    if (treffer) return treffer;
    const offline = await caches.match(OFFLINE_URL);
    return offline || new Response("<h1>Offline</h1><p>Keine Verbindung.</p>", { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}

async function medienAusCache(request) {
  // Pläne und Fotos: Netz zuerst, damit sie vor Ort auch ohne Netz sichtbar bleiben
  try {
    const antwort = await fetch(request);
    if (antwort.ok && antwort.type === "basic") {
      const cache = await caches.open(MEDIEN);
      await cache.put(request, antwort.clone());
      begrenzen(MEDIEN, MAX_MEDIEN);
    }
    return antwort;
  } catch (e) {
    const treffer = await caches.match(request);
    if (treffer) return treffer;
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js" || url.pathname.startsWith("/m/api/") || url.pathname.startsWith("/kalender/ics/")) return;
  if (request.headers.get("HX-Request")) {
    // HTMX-Teilstücke: Netz, offline leer statt Fehlerseite
    event.respondWith(fetch(request).catch(() => new Response("", { status: 204 })));
    return;
  }
  if (istStatisch(url)) {
    event.respondWith(cacheZuerst(request));
    return;
  }
  if (istMedium(url)) {
    event.respondWith(medienAusCache(request));
    return;
  }
  if (request.mode === "navigate" || url.pathname === OFFLINE_URL) {
    event.respondWith(netzZuerst(event, url));
  }
});

/* Background Sync: Warteschlange senden, sobald wieder Netz da ist */
self.addEventListener("sync", (event) => {
  if (event.tag === "baustelle-sync") {
    event.waitUntil(SyncKern.alleSenden().then((r) => {
      if (r.stopp === "netz") throw new Error("noch offline"); // Browser versucht es später erneut
    }));
  }
});

self.addEventListener("message", (event) => {
  const d = event.data || {};
  if (d.typ === "senden") event.waitUntil(SyncKern.alleSenden());
  if (d.typ === "csrf" && d.token) event.waitUntil(SyncKern.metaSetzen("csrf", d.token));
  if (d.typ === "vormerken" && Array.isArray(d.urls)) {
    event.waitUntil(caches.open(SEITEN).then(async (cache) => {
      for (const u of d.urls) {
        try {
          const r = await fetch(u, { credentials: "same-origin" });
          if (r.ok && !r.redirected) await cache.put(u, r);
        } catch (e) { /* egal */ }
      }
    }));
  }
});
