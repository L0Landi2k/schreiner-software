// Lädt immer die neueste Version aus dem Netz; der Zwischenspeicher dient nur als Reserve ohne Empfang.
const CACHE = "schreiner-plattform";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/api/")) return; // Daten vom Server nie zwischenspeichern (Anmeldung, Preise, Anhänge)
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((antwort) => {
        if (antwort.ok) { const kopie = antwort.clone(); caches.open(CACHE).then((c) => c.put(e.request, kopie)); }
        return antwort;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("./")))
  );
});
