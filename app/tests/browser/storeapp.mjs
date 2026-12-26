// Browser-Test Store-App (Playwright, Chromium). Aufruf: node app/tests/browser/storeapp.mjs
// Die native Seite von Capacitor ist nachgestellt (window.Capacitor mit nativePromise/addListener); geprüft wird, was
// die Web-Seiten daraus machen. Echte Geräte prüft das nicht (siehe mobil-app/README.md).
// 1. Startbildschirm der App (mobil-app/www): falsche Adressen, Prüfung beim Server, Adresse wird gespeichert.
// 2. Beispielbetrieb in der App (www/plattform): Herunterladen → Teilen, Drucken → Druckdialog, Laser-Brücke, Weg zurück.
// 3. Plattform vom Firmenserver in der App: „Anderen Firmenserver wählen“ auf der Anmeldung, kein Google-Knopf.
// Vorher: node mobil-app/werkzeuge/plattform-kopieren.mjs. Bilder nach $SCREENSHOTS (Standard /tmp/storeapp).
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const REPO = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/storeapp";
const SKALA = Number(process.env.SKALA || 1);
await mkdir(BILDER, { recursive: true });
try { await access(path.join(REPO, "mobil-app/www/plattform/index.html")); } catch {
  console.log("Zuerst: node mobil-app/werkzeuge/plattform-kopieren.mjs"); process.exit(1);
}
const TYP = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".webmanifest": "application/manifest+json" };
function dienen(wurzel, extra) {
  const s = http.createServer(async (q, r) => {
    const pfad = decodeURIComponent(new URL(q.url, "http://x").pathname);
    if (extra && extra(pfad, r)) return;
    try {
      let p = path.normalize(path.join(wurzel, pfad));
      if (!p.startsWith(wurzel)) { r.writeHead(403); return r.end(); }
      if (p.endsWith(path.sep)) p += "index.html";
      const d = await readFile(p);
      r.writeHead(200, { "content-type": TYP[path.extname(p)] || "application/octet-stream" });
      r.end(d);
    } catch { r.writeHead(404); r.end(); }
  });
  return new Promise((ok) => s.listen(0, "127.0.0.1", () => ok({ s, basis: `http://127.0.0.1:${s.address().port}` })));
}
const www = await dienen(path.join(REPO, "mobil-app/www"));
www.basis = www.basis.replace("127.0.0.1", "localhost"); // wie in der App (https://localhost bzw. capacitor://localhost)
// „Firmenserver“: liefert die Plattform aus app/ und meldet bei api/v1/ich „nicht angemeldet“
const firma = await dienen(path.join(REPO, "app"), (p, r) => {
  if (p === "/api/v1/ich") { r.writeHead(401, { "content-type": "application/json" }); r.end(JSON.stringify({ angemeldet: false, server: true, anbieter: [{ id: "microsoft", name: "Microsoft" }, { id: "google", name: "Google" }] })); return true; }
  return false;
});

const fehler = [], konsole = [];
function pruefe(bedingung, text) {
  if (bedingung) console.log("  ok  " + text);
  else { console.log("  FEHLER  " + text); fehler.push(text); }
}

// Nachgestellte Capacitor-Brücke; jede native Anfrage landet in window.__nativ
const BRUECKE = () => {
  window.__nativ = [];
  window.__hoerer = {};
  const antworten = {
    "CapacitorHttp.request": (o) => (/gibtsnicht/.test(o.url) ? { status: 404, data: "<html>" } : { status: 401, data: { angemeldet: false, server: true } }),
    "SchreinerApp.lesen": () => ({ adresse: "", plattform: "android", version: "1.0" }),
    "Filesystem.writeFile": (o) => ({ uri: "file:///cache/" + o.path }),
    "BluetoothLe.requestDevice": () => ({ deviceId: "AA", name: "GLM 50-27 CG" }),
    "BluetoothLe.getServices": () => ({ services: [] }),
  };
  window.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    nativePromise: async (p, m, o) => { window.__nativ.push({ p, m, o }); const f = antworten[`${p}.${m}`]; return f ? f(o || {}) : {}; },
    addListener: (p, e, f) => { (window.__hoerer[e] ||= []).push(f); return { remove: async () => {} }; },
  };
};

const browser = await chromium.launch();
async function seite(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SKALA, isMobile: true, hasTouch: true, locale: "de-DE", timezoneId: "Europe/Berlin", colorScheme: "light" });
  await ctx.addInitScript(BRUECKE);
  await ctx.route(/^https:\/\//, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg'/>" }));
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) konsole.push(`[${name}] ${m.text()}`); });
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.stack || e.message}`));
  page.on("dialog", (d) => d.accept());
  return { ctx, page };
}
const nativ = (page) => page.evaluate(() => window.__nativ.map((x) => ({ ...x })));
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------- 1. Startbildschirm ----------
console.log("Startbildschirm der App");
{
  const { ctx, page } = await seite("start");
  await page.goto(www.basis + "/index.html");
  await page.screenshot({ path: path.join(BILDER, "1-startbildschirm.png") });
  await page.fill("#adresse", "http://plattform.firma.de");
  await page.click("#verbinden");
  pruefe(/https/.test(await page.textContent("#fehler")), "http:// wird abgelehnt (nur verschlüsselt)");
  await page.fill("#adresse", "gibtsnicht.firma.de");
  await page.click("#verbinden");
  await page.waitForFunction(() => document.querySelector("#fehler").textContent.length > 0);
  pruefe(/keine Schreiner-Plattform/.test(await page.textContent("#fehler")), "falscher Server: verständliche Meldung");
  await page.screenshot({ path: path.join(BILDER, "2-falsche-adresse.png") });
  await page.fill("#adresse", "Plattform.Schreinerei-Beispiel.de/#/start");
  await page.click("#verbinden");
  await page.waitForFunction(() => window.__nativ.some((x) => x.m === "setzen"));
  const n = await nativ(page);
  pruefe(n.some((x) => x.p === "CapacitorHttp" && x.o.url === "https://plattform.schreinerei-beispiel.de/api/v1/ich"), "Server wird vorher geprüft (api/v1/ich)");
  pruefe(n.find((x) => x.m === "setzen")?.o.adresse === "https://plattform.schreinerei-beispiel.de/", "Adresse gespeichert: https://plattform.schreinerei-beispiel.de/");
  await ctx.close();
}

// ---------- 2. Beispielbetrieb in der App ----------
console.log("Beispielbetrieb in der App");
{
  const { ctx, page } = await seite("demo");
  await page.goto(www.basis + "/index.html");
  await page.click("#demo");
  await page.waitForFunction(() => window.Alpine && document.body._x_dataStack && Alpine.$data(document.body).db?.projekte?.length > 0, null, { timeout: 20000 });
  await warte(800);
  pruefe(await page.evaluate(() => document.documentElement.classList.contains("store-app")), "Plattform erkennt die App");
  pruefe(await page.evaluate(() => Alpine.$data(document.body).inStoreApp()), "inStoreApp() für die Oberfläche");
  pruefe(await page.isVisible(".store-app-zurueck"), "Knopf „Beispiel beenden“ sichtbar");
  await page.screenshot({ path: path.join(BILDER, "3-beispielbetrieb.png") });
  // Herunterladen wie herunterladen() in app.js
  await page.evaluate(() => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["a;b\n1;2"], { type: "text/csv" })); a.download = "stundenkonto_2027-01.csv"; document.body.appendChild(a); a.click(); a.remove(); });
  await page.waitForFunction(() => window.__nativ.some((x) => x.p === "Share"));
  let n = await nativ(page);
  const schreiben = n.find((x) => x.m === "writeFile");
  pruefe(schreiben && schreiben.o.directory === "CACHE" && /stundenkonto_2027-01\.csv$/.test(schreiben.o.path) && atob(schreiben.o.data) === "a;b\n1;2", "Datei landet im App-Zwischenspeicher (Inhalt stimmt)");
  pruefe(n.find((x) => x.p === "Share")?.o.files?.[0]?.endsWith("stundenkonto_2027-01.csv"), "Teilen-Menü mit der Datei geöffnet");
  // PDF-Ansicht per window.open(blob:)
  await page.evaluate(() => window.open(URL.createObjectURL(new Blob(["%PDF-1.4"], { type: "application/pdf" })), "_blank", "noopener"));
  await page.waitForFunction(() => window.__nativ.filter((x) => x.p === "Share").length === 2);
  n = await nativ(page);
  pruefe(n.filter((x) => x.m === "writeFile")[1]?.o.path.endsWith("Dokument.pdf"), "PDF-Fenster wird zur teilbaren PDF-Datei");
  // Teilen mit Dateien (Mail-Dialog „Teilen“)
  await page.evaluate(() => navigator.share({ title: "Angebot A-1", text: "Hallo", files: [new File(["%PDF"], "Angebot A-1.pdf", { type: "application/pdf" })] }));
  n = await nativ(page);
  pruefe(n.filter((x) => x.p === "Share")[2]?.o.files?.[0]?.endsWith("Angebot A-1.pdf"), "navigator.share mit Datei geht über das native Teilen");
  // Drucken
  await page.evaluate(() => Alpine.$data(document.body).drucken());
  await page.waitForFunction(() => window.__nativ.some((x) => x.m === "drucken"));
  await warte(200);
  pruefe(!(await page.evaluate(() => document.body.classList.contains("druckt"))), "Drucken: Druckdialog der App, danach normale Ansicht");
  // Laser-Brücke
  const laser = await page.evaluate(async () => { const g = await navigator.bluetooth.requestDevice({ acceptAllDevices: true }); return g.name; });
  pruefe(laser === "GLM 50-27 CG", "navigator.bluetooth in der App vorhanden (Laser über natives Bluetooth)");
  pruefe(await page.evaluate(() => (window.__nativ.find((x) => x.m === "initialize") || {}).o?.androidNeverForLocation === true), "Bluetooth ohne Standort-Abfrage");
  await page.click(".store-app-zurueck");
  await page.waitForURL(/\/index\.html$/);
  pruefe(await page.isVisible("#adresse"), "„Beispiel beenden“ führt zurück zum Startbildschirm");
  await ctx.close();
}

// ---------- 3. Plattform vom Firmenserver ----------
console.log("Plattform vom Firmenserver in der App");
{
  const { ctx, page } = await seite("server");
  await page.goto(firma.basis + "/");
  await page.waitForSelector(".anmeldung form", { timeout: 20000 });
  await warte(400);
  const knoepfe = await page.$$eval(".anmeldung button", (b) => b.map((x) => x.textContent.trim()));
  pruefe(knoepfe.includes("Mit Microsoft anmelden"), "Microsoft-Anmeldung angeboten (bleibt in der App)");
  pruefe(!knoepfe.includes("Mit Google anmelden"), "keine Google-Anmeldung (Google sperrt Anmeldungen in Apps)");
  pruefe(await page.isVisible("text=Anderen Firmenserver wählen"), "„Anderen Firmenserver wählen“ auf der Anmeldung");
  await page.screenshot({ path: path.join(BILDER, "4-anmeldung-in-der-app.png") });
  await page.click("text=Anderen Firmenserver wählen");
  await page.waitForFunction(() => window.__nativ.some((x) => x.m === "vergessen"));
  pruefe(true, "Wechsel ruft die App auf (Adresse vergessen, Startbildschirm)");
  await ctx.close();
}
{
  // Gegenprobe im normalen Browser: nichts davon sichtbar
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(firma.basis + "/");
  await page.waitForSelector(".anmeldung form", { timeout: 20000 });
  pruefe(!(await page.isVisible("text=Anderen Firmenserver wählen")), "im Browser kein App-Knopf");
  pruefe(await page.isVisible("text=Mit Google anmelden"), "im Browser bleibt Google");
  pruefe(!(await page.evaluate(() => document.documentElement.classList.contains("store-app"))), "im Browser keine App-Erkennung");
  await ctx.close();
}

await browser.close();
www.s.close(); firma.s.close();
for (const k of konsole) console.log("  KONSOLE  " + k);
if (konsole.length) fehler.push(`${konsole.length} Konsolenfehler`);
console.log(fehler.length ? `\n${fehler.length} Fehler` : "\nAlles bestanden");
process.exit(fehler.length ? 1 : 0);
