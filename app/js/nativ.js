// Store-App (Android/iPhone, Capacitor): Die App lädt die Plattform vom Firmenserver in eine WebView. Dort fehlen
// einige Browser-Fähigkeiten, die die Plattform nutzt. Diese Datei ergänzt sie, nur wenn die Plattform in der App läuft:
// - Dateien „herunterladen“ (PDF, CSV, ZIP, Anhänge): in der App über das Teilen-Menü speichern oder weitergeben
// - navigator.share mit Dateien (Android-WebView kann es gar nicht)
// - window.print (Druckdialog des Geräts)
// - navigator.bluetooth für den Laser im Aufmaß (über bluetoothBruecke.js)
// Im Browser und am PC passiert hier nichts. Die nativen Plugins werden über die Brücke von Capacitor angesprochen,
// die die App in jede Seite einsetzt (window.Capacitor.nativePromise); ein Build-Schritt ist dafür nicht nötig.
import { bluetoothBruecke } from "./bluetoothBruecke.js";

const cap = () => globalThis.Capacitor;

/** Läuft die Plattform gerade in der Store-App? */
export function inStoreApp() {
  try { return !!cap()?.isNativePlatform?.(); } catch { return false; }
}

const aufruf = (plugin, methode, optionen = {}) => cap().nativePromise(plugin, methode, optionen);
const hoeren = async (plugin, ereignis, rueckruf) => cap().addListener(plugin, ereignis, (d) => rueckruf(d));

function base64(blob) {
  return new Promise((ok, nein) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => nein(r.error);
    r.readAsDataURL(blob);
  });
}

const ENDUNG = { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "text/csv": ".csv", "application/zip": ".zip", "text/plain": ".txt", "message/rfc822": ".eml", "application/xml": ".xml", "text/xml": ".xml" };
const abgebrochen = (f) => /cancel|abgebrochen|abort/i.test(String(f?.message || f));
const dateiname = (name) => String(name || "datei").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 120) || "datei";

/** Datei in den Zwischenspeicher der App schreiben und das Teilen-Menü öffnen (Speichern in „Dateien“, Mail, WhatsApp …). */
export async function dateiTeilen(blob, name, { titel = "", text = "" } = {}) {
  const pfad = `teilen/${Date.now().toString(36)}/${dateiname(name)}`;
  const { uri } = await aufruf("Filesystem", "writeFile", { path: pfad, data: await base64(blob), directory: "CACHE", recursive: true });
  try {
    await aufruf("Share", "share", { title: titel || name, text: text || undefined, files: [uri], dialogTitle: titel || name });
  } catch (f) {
    if (!abgebrochen(f)) throw f;
  }
}

async function blobAusAdresse(href) {
  const antwort = await fetch(href);
  return antwort.blob();
}

let eingerichtet = false;

/** Einmal beim Start aufrufen. Ohne Store-App: nichts. */
export function nativEinrichten(melden = (t) => console.warn(t)) {
  if (eingerichtet || !inStoreApp()) return false;
  eingerichtet = true;
  document.documentElement.classList.add("store-app");
  // Dateien, die beim letzten Mal zum Teilen abgelegt wurden, wegräumen
  aufruf("Filesystem", "rmdir", { path: "teilen", directory: "CACHE", recursive: true }).catch(() => {});
  const fehler = (f) => melden("Teilen nicht möglich: " + (f?.message || f));

  // a.download mit blob:/data: (herunterladen() in app.js, Belegpaket, CSV, Anhänge …)
  const klickAlt = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const href = this.getAttribute("href") || "";
    if (this.hasAttribute("download") && /^(blob|data):/.test(href)) {
      blobAusAdresse(this.href).then((b) => dateiTeilen(b, this.getAttribute("download") || "datei")).catch(fehler);
      return;
    }
    return klickAlt.call(this);
  };
  // Auch echte Klicks auf Download-Links (im Markup)
  document.addEventListener("click", (e) => {
    const a = e.target?.closest?.("a[download]");
    if (!a || !/^(blob|data):/.test(a.getAttribute("href") || "")) return;
    e.preventDefault();
    blobAusAdresse(a.href).then((b) => dateiTeilen(b, a.getAttribute("download") || "datei")).catch(fehler);
  }, true);

  // window.open: Blob-Fenster (PDF-Ansicht) → Teilen; fremde Seiten (Shop, Hilfe) → Browser des Geräts; eigene → hier
  const oeffnenAlt = window.open.bind(window);
  window.open = (adresse, ziel, merkmale) => {
    const s = String(adresse || "");
    if (!s || s === "about:blank") return null; // leeres Fenster (z. B. vor einem Download) gibt es in der App nicht
    if (/^(blob|data):/.test(s)) {
      blobAusAdresse(s).then((b) => dateiTeilen(b, "Dokument" + (ENDUNG[(b.type || "").split(";")[0]] || ""))).catch(fehler);
      return null;
    }
    try {
      const u = new URL(s, location.href);
      if (u.origin === location.origin) { location.assign(u.href); return null; }
      if (/^https?:$/.test(u.protocol)) { location.assign(u.href); return null; } // die App öffnet fremde Seiten im Browser
    } catch { /* ungültig: wie bisher */ }
    return oeffnenAlt(adresse, ziel, merkmale);
  };

  // Teilen mit Dateien (Mail-Dialog „Teilen“, Einladung)
  const teilenAlt = typeof navigator.share === "function" ? navigator.share.bind(navigator) : null;
  navigator.share = async (d = {}) => {
    const dateien = Array.from(d.files || []);
    if (dateien.length) {
      const uris = [];
      for (const f of dateien) {
        const { uri } = await aufruf("Filesystem", "writeFile", { path: `teilen/${Date.now().toString(36)}/${dateiname(f.name)}`, data: await base64(f), directory: "CACHE", recursive: true });
        uris.push(uri);
      }
      try { return await aufruf("Share", "share", { title: d.title, text: d.text, files: uris, dialogTitle: d.title }); }
      catch (f) { throw abgebrochen(f) ? new DOMException("Teilen abgebrochen", "AbortError") : f; }
    }
    if (teilenAlt) return teilenAlt(d);
    try { return await aufruf("Share", "share", { title: d.title, text: d.text, url: d.url, dialogTitle: d.title }); }
    catch (f) { throw abgebrochen(f) ? new DOMException("Teilen abgebrochen", "AbortError") : f; }
  };
  navigator.canShare = () => true;

  // Drucken: Druckdialog des Geräts (Druckansicht der Plattform über @media print)
  window.print = () => {
    aufruf("SchreinerApp", "drucken", { titel: document.title })
      .catch((f) => melden("Drucken nicht möglich: " + (f?.message || f)))
      .finally(() => window.dispatchEvent(new Event("afterprint")));
  };

  // Beispielbetrieb, der in der App mitgeliefert wird (ohne Server): Weg zurück zum Startbildschirm
  if (location.hostname === "localhost" && /\/plattform\/(index\.html)?$/.test(location.pathname)) {
    const k = document.createElement("a");
    k.href = "../index.html"; k.className = "store-app-zurueck"; k.textContent = "Beispiel beenden";
    k.style.cssText = "position:fixed;z-index:9999;right:12px;bottom:calc(88px + env(safe-area-inset-bottom));padding:8px 13px;border-radius:999px;background:#1a1b19;color:#fff;font:600 14px system-ui;text-decoration:none;box-shadow:0 6px 20px rgba(0,0,0,.25)";
    document.body.appendChild(k);
  }

  // Laser im Aufmaß
  if (!navigator.bluetooth) {
    try { Object.defineProperty(navigator, "bluetooth", { value: bluetoothBruecke({ aufruf, hoeren }), configurable: true }); } catch { /* bleibt ohne Laser */ }
  }
  return true;
}

/** Für die Oberfläche (Alpine): Store-App erkennen, Firmenserver anzeigen und wechseln. */
export function nativ() {
  return {
    inStoreApp() { return inStoreApp(); },
    async appInfo() {
      if (!inStoreApp()) return null;
      try { return await aufruf("SchreinerApp", "lesen"); } catch { return null; }
    },
    async appServerWechseln() {
      if (!inStoreApp()) return;
      if (!confirm("Mit einem anderen Firmenserver verbinden? Die App zeigt dann wieder den Startbildschirm. Nicht abgeglichene Änderungen auf diesem Gerät vorher abgleichen.")) return;
      await aufruf("SchreinerApp", "vergessen");
    },
  };
}
