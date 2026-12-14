// Browser-Test Aufmaß-Werkzeug (Playwright, Chromium). Aufruf: node app/tests/browser/aufmass.mjs
// 1. Vollbild öffnen, Raum freihand zeichnen → vier gerade Wände, Maße von Hand, Weiter springt zur nächsten Wand.
// 2. Laser (Web Bluetooth nachgestellt als Bosch GLM): verbinden, Autosync wird gesendet, Messrahmen füllen
//    Wand für Wand, dann Maßfelder B/H/T. Diagnose zeigt die rohen Rahmen.
// 3. Stift, Farben, Text, Maßlinie im Foto, Radierer, Rückgängig/Wiederholen, Zoomen und Verschieben.
// 4. Handschrift-Notiz mit nachgestellter KI → Text. Alte Skizze wird ohne Änderung angezeigt.
// 5. Druck/PDF des Aufmaßes mit Zeichnung. Jede Konsolen-Fehlermeldung lässt den Test scheitern.
//    Screenshots PC und Handy nach $SCREENSHOTS (Standard /tmp/aufmass).
// 8. Nachträglich bearbeiten (Vorbild Skizzen-Apps): Nachziehen ersetzt, Endpunkte ziehen, Rechtwinklig,
//    Einrasten aus, eingerastet/frei/Freihand, Kreis/Bogen erkennen, Stift halten, Handschrift direkt + Pfeil.
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/aufmass";
const SKALA = Number(process.env.SKALA || 1);
await mkdir(BILDER, { recursive: true });
const TYP = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ttf": "font/ttf", ".png": "image/png", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };
const server = http.createServer(async (q, r) => {
  try {
    let p = path.normalize(path.join(APP, decodeURIComponent(new URL(q.url, "http://x").pathname)));
    if (!p.startsWith(APP)) { r.writeHead(403); return r.end(); }
    if (p.endsWith(path.sep)) p += "index.html";
    const d = await readFile(p);
    r.writeHead(200, { "content-type": TYP[path.extname(p)] || "application/octet-stream" });
    r.end(d);
  } catch { r.writeHead(404); r.end(); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const BASIS = `http://127.0.0.1:${server.address().port}`;

const fehler = [], konsole = [];
function pruefe(bedingung, text) {
  if (bedingung) console.log("  ok  " + text);
  else { console.log("  FEHLER  " + text); fehler.push(text); }
}

// Web Bluetooth nachgestellt: ein Bosch GLM mit Dienst 02a6c0d0-… und einer Characteristic (notify + write)
const BLUETOOTH = () => {
  const ch = { uuid: "02a6c0d1-0451-4000-b000-fb3210111989", properties: { notify: true, writeWithoutResponse: true }, hoerer: [],
    addEventListener(t, f) { this.hoerer.push(f); }, async startNotifications() { return this; },
    async writeValueWithoutResponse(b) { window.__geschrieben.push([...new Uint8Array(b.buffer || b)].map((x) => x.toString(16).padStart(2, "0")).join(" ")); } };
  const dienst = { uuid: "02a6c0d0-0451-4000-b000-fb3210111989", async getCharacteristics() { return [ch]; } };
  const geraet = { name: "GLM 100-25 C", gatt: { connected: false, async connect() { this.connected = true; return { async getPrimaryServices() { return [dienst]; } }; }, disconnect() { this.connected = false; } }, addEventListener() {} };
  window.__geschrieben = [];
  window.__messen = (hex) => { const b = new Uint8Array(hex.split(" ").map((x) => parseInt(x, 16))); const ev = { target: { value: new DataView(b.buffer) } }; for (const f of ch.hoerer) f(ev); ch.oncharacteristicvaluechanged?.(ev); };
  Object.defineProperty(navigator, "bluetooth", { value: { async requestDevice(o) { window.__anfrage = o; return geraet; } } });
};

const browser = await chromium.launch();
async function neueSeite(name, opt = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", deviceScaleFactor: SKALA, ...opt });
  await ctx.addInitScript(BLUETOOTH);
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const url = m.location()?.url || "";
    if (/Failed to load resource/.test(m.text()) && /\/api\/v1\/ich$/.test(url)) return;
    konsole.push(`[${name}] ${m.text()} ${url}`);
  });
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.message}`));
  await ctx.route("https://api.anthropic.com/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 900, output_tokens: 20 }, content: [{ type: "text", text: "Wasser kalt/warm bei 450 mm\nAbfluss mittig 550 mm" }] }) }));
  await ctx.route(/^https:\/\/(?!api\.anthropic\.com)/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" }));
  return { ctx, page };
}
const app = (page, f, arg) => page.evaluate(([f, arg]) => new Function("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
async function bereit(page) {
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo);
  await page.waitForTimeout(300);
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");
}
async function bild(page, name) {
  await app(page, "a.meldung = '';");
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${BILDER}/${name}.png` });
}
/** Freihand-Strich mit Zittern über die Fläche ziehen (Bildschirmkoordinaten relativ zur Fläche). */
async function ziehen(page, ecken, { schritte = 14, zittern = 3 } = {}) {
  const r = await page.locator(".aw-flaeche").boundingBox();
  await page.mouse.move(r.x + ecken[0][0], r.y + ecken[0][1]);
  await page.mouse.down();
  let k = 0;
  for (let i = 0; i + 1 < ecken.length; i++) {
    for (let s = 1; s <= schritte; s++) {
      const t = s / schritte, z = ((k++ * 7919) % 13) / 13 - 0.5;
      await page.mouse.move(r.x + ecken[i][0] + (ecken[i + 1][0] - ecken[i][0]) * t + z * zittern, r.y + ecken[i][1] + (ecken[i + 1][1] - ecken[i][1]) * t - z * zittern);
    }
  }
  await page.mouse.up();
}
async function tippen(page, x, y) { const r = await page.locator(".aw-flaeche").boundingBox(); await page.mouse.click(r.x + x, r.y + y); }
const blatt = (page) => app(page, "return JSON.parse(JSON.stringify(a.dialog.daten.blatt?.elemente || []));");
const AD50C = "C0 55 10 06 00 08 00 E8 D9 83 40 00 00 00 00 00 00 00 00 76"; // 4,120 m
// Bosch-Rahmen mit beliebiger Entfernung (CRC-8, Polynom 0xA6, Startwert 0xAA)
function rahmen(meter, zaehler = 1) {
  const f = new DataView(new ArrayBuffer(4)); f.setFloat32(0, meter, true);
  const b = [0xc0, 0x55, 0x10, 0x06, 0x00, zaehler & 0xff, 0x00, ...new Uint8Array(f.buffer), 0, 0, 0, 0, 0, 0, 0, 0];
  let c = 0xaa; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0xa6) & 0xff : (c << 1) & 0xff; }
  return [...b, c].map((x) => x.toString(16).padStart(2, "0")).join(" ");
}

try {
  console.log("1. Raum zeichnen, Wände werden gerade, Maße von Hand");
  const { page } = await neueSeite("pc");
  await page.goto(`${BASIS}/index.html?demo=1&profil=awtest${Date.now()}`);
  await bereit(page);
  const pid = await app(page, "const p = a.db.projekte.find(x => (x.aufmass || []).length); a.gehe('projekt', p.id, 'aufmass'); return p.id;");
  await page.waitForTimeout(300);
  const vorschau = await page.locator(".aufmass-karte .blatt-vorschau").first().innerHTML();
  pruefe(/schild/.test(vorschau) && /2\.400/.test(vorschau), "Karte zeigt die Zeichnung mit Maßen aus dem Demo-Aufmaß");
  await page.getByRole("button", { name: "Neues Aufmaß" }).click();
  await page.locator(".dialog input").first().fill("Bad OG, Waschtisch");
  await page.locator(".blatt-oeffnen").click();
  await page.waitForTimeout(300);
  pruefe(await page.locator(".aw").isVisible(), "Vollbild-Werkzeug offen");
  pruefe(await page.locator(".aw-hilfe").isVisible(), "Kurzanleitung beim ersten Öffnen");
  await bild(page, "pc-werkzeug-anleitung");
  await page.getByRole("button", { name: "Verstanden" }).click();
  await ziehen(page, [[300, 150], [900, 160], [895, 520], [305, 512], [302, 158]]);
  let el = await blatt(page);
  const waende = el.filter((e) => e.art === "wand");
  pruefe(waende.length === 4, `freihand gezogenes Rechteck ergibt 4 Wände (${waende.length})`);
  pruefe(waende.every((w) => w.p[0] === w.p[2] || w.p[1] === w.p[3]), "alle Wände waagrecht oder senkrecht");
  pruefe(waende[0].p[0] === waende[3].p[2] && waende[0].p[1] === waende[3].p[3], "Raum ist geschlossen");
  pruefe(await app(page, "return a.messZiel === a.dialog.daten.blatt.elemente.find(e => e.art === 'wand').id;"), "erste neue Wand wartet auf ihr Maß");
  await page.locator(".aw-mass input").fill("2850");
  await page.locator(".aw-mass input").press("Enter");
  el = await blatt(page);
  pruefe(el.find((e) => e.art === "wand").mm === 2850, "Maß von Hand eingetragen");
  pruefe(await app(page, "return a.messZiel === a.dialog.daten.blatt.elemente.filter(e => e.art === 'wand')[1].id;"), "Enter springt zur nächsten Wand");

  // getipptes Maß bleibt, auch wenn man ohne Enter die nächste Wand antippt
  await page.locator(".aw-mass input").fill("4100");
  const w3 = await app(page, "const e = a.dialog.daten.blatt.elemente.filter(e => e.art === 'wand')[2], v = a.aw.ansicht; return [((e.p[0] + e.p[2]) / 2 - v.x) * v.z, ((e.p[1] + e.p[3]) / 2 - v.y) * v.z];");
  await tippen(page, w3[0], w3[1]);
  el = await blatt(page);
  pruefe(el.filter((e) => e.art === "wand")[1].mm === 4100, "getipptes Maß bleibt beim Antippen der nächsten Wand");
  await app(page, "const e = a.dialog.daten.blatt.elemente.filter(e => e.art === 'wand')[1]; e.mm = null; a.awWaehlen(e);");

  console.log("2. Laser per Bluetooth (nachgestellt)");
  await page.locator(".laser-knopf").click();
  await page.waitForFunction(() => Alpine.$data(document.body).laser.stand === "verbunden");
  pruefe(await page.evaluate(() => window.__geschrieben.includes("c0 55 02 01 00 1a")), "Autosync-Befehl C0 55 02 01 00 1A gesendet");
  pruefe(await page.evaluate(() => window.__anfrage.optionalServices.includes("02a6c0d0-0451-4000-b000-fb3210111989")), "Bosch- und Leica-Dienste beim Koppeln freigegeben");
  pruefe((await page.locator(".laser-knopf").innerText()).includes("GLM 100-25 C"), "Gerätename im Kopf");
  // erneut koppeln darf keine doppelten Hörer hinterlassen
  await app(page, "return a.laserVerbinden(true);");
  await page.waitForFunction(() => Alpine.$data(document.body).laser.stand === "verbunden");
  await page.evaluate((h) => window.__messen(h), AD50C);
  el = await blatt(page);
  let w = el.filter((e) => e.art === "wand");
  pruefe(w[1].mm === 4120, `Messrahmen 4,120 m landet in Wand 2 (${w[1].mm})`);
  // geteilter Rahmen (zwei Benachrichtigungen)
  const r3 = rahmen(2.85, 9);
  await page.evaluate((h) => { const t = h.split(" "); window.__messen(t.slice(0, 8).join(" ")); window.__messen(t.slice(8).join(" ")); }, r3);
  await page.evaluate((h) => window.__messen(h), rahmen(4.1204, 10));
  el = await blatt(page);
  w = el.filter((e) => e.art === "wand");
  pruefe(w[2].mm === 2850 && w[3].mm === 4120, `geteilter Rahmen und nächster Wert füllen Wand 3 und 4 (${w[2].mm}, ${w[3].mm})`);
  pruefe(await app(page, "return a.messZiel === '';"), "alle Wände gemessen: kein offenes Ziel mehr");
  // Rahmen unbekannten Typs: erst nachfragen
  await app(page, "a.awWaehlen(a.dialog.daten.blatt.elemente.filter(e => e.art === 'wand')[0]);");
  await page.evaluate(() => window.__messen("C0 55 10 0A 08 6A 00 DC D7 C1 3F 4E D1 C1 3F C6 DC C1 3F 3C"));
  await page.waitForTimeout(150);
  pruefe(await page.locator(".aw .laser-frage").isVisible() && (await blatt(page)).filter((e) => e.art === "wand")[0].mm === 2850, "unbekannter Rahmentyp wird nicht still eingetragen, sondern erfragt");
  await page.locator(".aw .laser-frage").getByRole("button", { name: "Verwerfen" }).click();
  await app(page, "a.awWaehlen(null); a.messZiel = '';");
  await page.waitForTimeout(200);
  await bild(page, "pc-raum-mit-laser");

  console.log("3. Stift, Text, Foto mit Maßlinien, Radierer, Rückgängig, Zoom");
  await page.getByRole("button", { name: "Stift" }).click();
  await page.getByRole("button", { name: "Blau" }).click();
  await ziehen(page, [[400, 300], [450, 260], [500, 320], [560, 280]], { schritte: 6, zittern: 0 });
  el = await blatt(page);
  pruefe(el.some((e) => e.art === "strich" && e.f === "#1565c0" && e.p.length > 8), "Freihand-Strich in Blau bleibt Freihand");
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await tippen(page, 420, 400);
  await page.locator(".aw-text textarea").fill("Fenster 1200 breit");
  el = await blatt(page);
  pruefe(el.some((e) => e.art === "text" && e.t === "Fenster 1200 breit"), "Text auf dem Blatt");
  await app(page, "a.awWaehlen(null); a.messZiel = '';");
  // Foto: Fliesenwand mit Anschlüssen erzeugen und über die echte Ablage aufs Blatt legen
  await page.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 1200; c.height = 900; const g = c.getContext("2d");
    g.fillStyle = "#e9e6df"; g.fillRect(0, 0, 1200, 900); g.strokeStyle = "#cfcabe"; g.lineWidth = 3;
    for (let x = 0; x <= 1200; x += 150) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 900); g.stroke(); }
    for (let y = 0; y <= 900; y += 150) { g.beginPath(); g.moveTo(0, y); g.lineTo(1200, y); g.stroke(); }
    g.fillStyle = "#8d8d8d"; for (const [x, y] of [[480, 470], [720, 470]]) { g.beginPath(); g.arc(x, y, 26, 0, 7); g.fill(); g.fillStyle = "#5d5d5d"; }
    g.fillStyle = "#6b6b6b"; g.beginPath(); g.arc(600, 640, 40, 0, 7); g.fill(); g.fillStyle = "#b0aaa0"; g.fillRect(0, 860, 1200, 40);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.9));
    const a = Alpine.$data(document.body);
    a.aw.ansicht = { x: a.aw.ansicht.x + 900, y: a.aw.ansicht.y, z: a.aw.ansicht.z };
    await a.awFotoAufsBlatt(await a.fotoAblegen(blob));
  });
  el = await blatt(page);
  const foto = el.find((e) => e.art === "foto");
  pruefe(foto && foto.foto.startsWith("foto:"), "Foto liegt auf dem Blatt (Gerätespeicher)");
  pruefe(await app(page, "return a.aw.werkzeug === 'mass';"), "nach dem Foto ist das Maß-Werkzeug aktiv");
  const fb = await app(page, "const e = a.dialog.daten.blatt.elemente.find(x => x.art === 'foto'), v = a.aw.ansicht; return { x: (e.x - v.x) * v.z, y: (e.y - v.y) * v.z, b: e.b * v.z, h: e.h * v.z };");
  await ziehen(page, [[fb.x + fb.b * 0.4, fb.y + fb.h * 0.42], [fb.x + fb.b * 0.6, fb.y + fb.h * 0.43]], { schritte: 5, zittern: 0 });
  await page.evaluate((h) => window.__messen(h), rahmen(0.24, 11));
  await ziehen(page, [[fb.x + fb.b * 0.5, fb.y + fb.h * 0.71], [fb.x + fb.b * 0.5, fb.y + fb.h * 0.96]], { schritte: 5, zittern: 0 });
  await page.locator(".aw-mass input").fill("550");
  await page.locator(".aw-mass input").press("Enter");
  el = await blatt(page);
  const masse = el.filter((e) => e.art === "mass");
  pruefe(masse.length === 2 && masse[0].mm === 240 && masse[1].mm === 550, `zwei Maßlinien im Foto, eine per Laser (${masse.map((m) => m.mm)})`);
  pruefe(masse[0].p[1] === masse[0].p[3] && masse[1].p[0] === masse[1].p[2], "Maßlinien sind waagrecht bzw. senkrecht eingerastet");
  await app(page, "a.awWaehlen(null); a.messZiel = '';");
  await bild(page, "pc-foto-bemasst");
  const vorher = (await blatt(page)).length;
  await page.getByRole("button", { name: "Radierer" }).click();
  await app(page, "a.awEinpassen();");
  const s = await app(page, "const e = a.dialog.daten.blatt.elemente.find(x => x.art === 'strich'), v = a.aw.ansicht; return [(e.p[0] - v.x) * v.z, (e.p[1] - v.y) * v.z];");
  await ziehen(page, [[s[0] - 3, s[1] - 3], [s[0] + 3, s[1] + 3]], { schritte: 3, zittern: 0 });
  pruefe((await blatt(page)).length === vorher - 1 && !(await blatt(page)).some((e) => e.art === "strich"), "Radierer entfernt den Strich, Foto bleibt");
  await page.getByRole("button", { name: "Rückgängig" }).click();
  pruefe((await blatt(page)).length === vorher, "Rückgängig holt ihn zurück");
  await page.getByRole("button", { name: "Wiederholen" }).click();
  pruefe((await blatt(page)).length === vorher - 1, "Wiederholen entfernt ihn wieder");
  const z0 = await app(page, "return a.aw.ansicht.z;");
  const rr = await page.locator(".aw-flaeche").boundingBox();
  await page.mouse.move(rr.x + 400, rr.y + 300);
  await page.mouse.wheel(0, -100);
  pruefe((await app(page, "return a.aw.ansicht.z;")) > z0, "Mausrad zoomt");

  // Stift zeichnet, aufliegender Handballen (Touch) stört nicht
  await app(page, "a.awWerkzeug('stift');");
  const cdp = await page.context().newCDPSession(page);
  const fr = await page.locator(".aw-flaeche").boundingBox();
  const vorStift = (await blatt(page)).length;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: fr.x + 900, y: fr.y + 600 }] }).catch(() => {});
  await page.evaluate(([x, y]) => {
    const f = document.querySelector(".aw-flaeche"), e = (t, dx) => f.dispatchEvent(new PointerEvent(t, { pointerId: 7, pointerType: "pen", clientX: x + dx, clientY: y + dx / 3, bubbles: true, buttons: 1, isPrimary: true }));
    e("pointerdown", 0); for (let i = 1; i < 12; i++) e("pointermove", i * 8);
    f.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 8, pointerType: "touch", clientX: x + 300, clientY: y + 200, bubbles: true }));
    e("pointermove", 100); e("pointerup", 100);
    f.dispatchEvent(new PointerEvent("pointerup", { pointerId: 8, pointerType: "touch", clientX: x + 300, clientY: y + 200, bubbles: true }));
  }, [fr.x + 200, fr.y + 200]);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }).catch(() => {});
  pruefe((await blatt(page)).length === vorStift + 1, "Stiftstrich bleibt trotz Handballen erhalten");
  pruefe(await app(page, "return a.aw.stiftDa;"), "Stift erkannt: Finger verschiebt jetzt das Blatt");

  // Teamabgleich ersetzt das Projekt, während gezeichnet wird: Striche landen trotzdem im Projekt
  await app(page, "a.dialog.neu = false; const p = a.db.projekte.find(x => x.id === arg); p.aufmass.push(a.dialog.daten);", pid);
  await app(page, "const i = a.db.projekte.findIndex(x => x.id === arg); a.db.projekte[i] = JSON.parse(JSON.stringify(a.db.projekte[i]));", pid);
  await ziehen(page, [[100, 600], [180, 640]], { schritte: 4, zittern: 0 });
  const nachAbgleich = await app(page, "const p = a.db.projekte.find(x => x.id === arg); return p.aufmass.at(-1).blatt.elemente.length;", pid);
  pruefe(nachAbgleich === vorStift + 2, `nach dem Ersetzen des Projekts landet der Strich im aktuellen Projekt (${nachAbgleich})`);

  console.log("4. Handschrift-Notiz, KI wandelt in Text");
  await app(page, "a.db.ki.schluessel = 'sk-test';");
  await page.getByRole("button", { name: "Notiz", exact: true }).click();
  await app(page, "a.awNotizNeu([200, 120]);"); // Schreibfeld (für ältere Notizen weiter da)
  const nf = await page.locator(".aw-notiz-flaeche").boundingBox();
  for (const [x1, y1, x2, y2] of [[0.1, 0.3, 0.3, 0.3], [0.35, 0.2, 0.35, 0.45], [0.4, 0.3, 0.7, 0.35]]) {
    await page.mouse.move(nf.x + nf.width * x1, nf.y + nf.height * y1); await page.mouse.down();
    await page.mouse.move(nf.x + nf.width * x2, nf.y + nf.height * y2, { steps: 6 }); await page.mouse.up();
  }
  await page.getByRole("button", { name: "In Text umwandeln" }).click();
  await page.waitForFunction(() => Alpine.$data(document.body).aw.notiz?.text);
  pruefe((await app(page, "return a.aw.notiz.text;")).startsWith("Wasser kalt/warm"), "KI-Text erscheint im Feld");
  await bild(page, "pc-notiz-handschrift");
  await page.getByRole("button", { name: "Aufs Blatt" }).click();
  el = await blatt(page);
  pruefe(el.some((e) => e.art === "notiz" && e.t.includes("Abfluss") && e.s.length === 3), "Notiz mit Text und Handschrift auf dem Blatt");
  pruefe(await app(page, "return (a.db.kiVerbrauch?.[new Date().toISOString().slice(0, 7)]?.eur || 0) > 0;"), "KI-Kosten ins Monatsbudget gebucht");
  await app(page, "a.awEinpassen(); a.awWaehlen(null);");
  await bild(page, "pc-blatt-komplett");

  console.log("5. Speichern, Maßfelder per Laser, Druck mit Zeichnung");
  await page.getByRole("button", { name: "Fertig", exact: true }).click();
  await page.locator(".masse-eingabe input").first().focus();
  await page.evaluate((h) => window.__messen(h), rahmen(0.9, 12));
  await page.evaluate((h) => window.__messen(h), rahmen(0.85, 13));
  const f = await app(page, "return [a.dialog.daten.breite, a.dialog.daten.hoehe, a.messZiel];");
  pruefe(f[0] === 900 && f[1] === 850 && f[2] === "feld:tiefe", `Laser füllt Breite, dann Höhe, dann ist Tiefe dran (${f})`);
  await bild(page, "pc-dialog");
  await page.getByRole("button", { name: "Speichern" }).click();
  const gespeichert = await app(page, "const p = a.db.projekte.find(x => x.id === arg); return p.aufmass.at(-1);", pid);
  pruefe(gespeichert.raum === "Bad OG, Waschtisch" && gespeichert.blatt.elemente.length >= 10 && (await app(page, "return a.db.projekte.find(x => x.id === arg).aufmass.filter(x => x.raum === 'Bad OG, Waschtisch').length;", pid)) === 1, "Aufmaß mit Blatt einmal im Projekt gespeichert");
  await app(page, "const p = a.db.projekte.find(x => x.id === arg); a.aufmassDrucken(p, p.aufmass.at(-1));", pid);
  await page.waitForFunction(() => Alpine.$data(document.body).aufmassBild, null, { timeout: 15000 });
  await page.waitForTimeout(400);
  const druck = await page.locator(".papier").innerText();
  pruefe(/Aufmaß: Bad OG, Waschtisch/.test(druck) && /W2\s+Wand 2\s+4\.120/.test(druck) && /Abfluss mittig/.test(druck), "Druck mit Titel, Maßtabelle und Notiztext");
  const bildGr = await page.locator(".druck-blatt img").evaluate((i) => [i.naturalWidth, i.naturalHeight]);
  pruefe(bildGr[0] > 800, "Zeichnung als Bild im Druck (" + bildGr.join("×") + ")");
  await bild(page, "pc-druck");
  const pdf = await page.evaluate(async () => { const { pdfAusPapier } = await import("./js/pdf.js"); const b = await pdfAusPapier(document.querySelector(".druckansicht .papier"), { titel: "Aufmaß" }); return b.size; });
  pruefe(pdf > 30000, `PDF mit Zeichnung erzeugt (${Math.round(pdf / 1024)} KB)`);
  await app(page, "a.druck = null;");

  console.log("6. Alte Skizze bleibt lesbar, wird erst beim Zeichnen übernommen");
  const alt = await app(page, `const p = a.db.projekte.find(x => x.id === arg);
    p.aufmass.push({ id: 'alt1', raum: 'Alt', fotos: [], skizze: { striche: [[100, 100, 400, 100, 400, 300]] }, datum: '2026-12-01' });
    a.aufmassBearbeiten(p, p.aufmass.at(-1));
    return { leer: a.blattLeer(p.aufmass.at(-1)), blatt: !!p.aufmass.at(-1).blatt };`, pid);
  pruefe(!alt.leer && !alt.blatt, "alte Skizze wird angezeigt, ohne das Aufmaß zu ändern");
  await app(page, "a.awOeffnen('stift');");
  await page.waitForTimeout(200);
  await ziehen(page, [[200, 200], [260, 240]], { schritte: 4, zittern: 0 });
  const migr = await app(page, "return a.dialog.daten.blatt.elemente.map(e => e.art);");
  pruefe(migr.length === 2 && migr[0] === "strich", "beim ersten Strich wird die alte Skizze ins Blatt übernommen");
  await app(page, `const p = a.db.projekte.find(x => x.id === arg);
    p.aufmass.push({ id: 'alt2', raum: 'Alt 2', fotos: [], skizze: { striche: [[100, 100, 400, 100]], linien: [{ id: 'l1', p: [100, 200, 400, 200], mm: null }] }, datum: '2026-12-01' });
    a.awSchliessen(); a.aufmassBearbeiten(p, p.aufmass.at(-1)); a.awOeffnen('hand');`, pid);
  await page.waitForTimeout(200);
  await app(page, "a.awWaehlen(a.awBlatt().elemente[0]); a.awFarbe('#c62828'); a.awWaehlen(a.awBlatt().elemente[1]); a.awMassSetzen(a.awBlatt().elemente[1], '4000');");
  const alt2 = await app(page, "return a.dialog.daten.blatt.elemente.map(e => e.f + '/' + (e.mm ?? ''));");
  pruefe(alt2[0] === "#c62828/" && alt2[1].endsWith("/4000"), "erste Änderungen an alten Daten bleiben erhalten (" + alt2 + ")");
  await app(page, "a.awSchliessen(); a.dialog = null;");


  console.log("8. Nachträglich bearbeiten, Formen, Handschrift direkt auf dem Blatt");
  await app(page, "const p = a.db.projekte.find(x => x.id === arg); a.aufmassNeu(p); a.dialog.daten.raum = 'Küche'; a.geraet.awFang = true; a.awOeffnen('gerade');", pid);
  await page.waitForTimeout(300);
  const zuBild = (x, y) => app(page, "const v = a.aw.ansicht; return [(arg[0] - v.x) * v.z, (arg[1] - v.y) * v.z];", [x, y]);
  const wd = async () => (await blatt(page)).filter((e) => e.art === "wand");
  // a) Nachziehen: Wand ziehen, Maß eintragen, dann leicht schräg nachziehen → ersetzt (gleiche ID, Maß bleibt), nicht doppelt
  await ziehen(page, [[300, 200], [800, 204]], { schritte: 10, zittern: 2 });
  let ww = await wd();
  const w1 = ww[0];
  await app(page, "a.awMassSetzen(a.awBlatt().elemente[0], '3000');");
  await ziehen(page, [[290, 214], [860, 208]], { schritte: 10, zittern: 2 });
  ww = await wd();
  pruefe(ww.length === 1 && ww[0].id === w1.id && ww[0].mm === 3000, `Nachziehen ersetzt die Wand, Maß bleibt (${ww.length} Wände, ${ww[0]?.mm})`);
  pruefe(ww[0].p[1] === ww[0].p[3] && Math.abs(ww[0].p[2] - ww[0].p[0]) > 520, "nachgezogene Wand ist waagrecht und so lang wie neu gezogen");
  // b) Ecke daran anschließen, dann Endpunkt ziehen: die angeschlossene Wand geht mit
  const ende = await zuBild(ww[0].p[2], ww[0].p[3]);
  await ziehen(page, [[ende[0] + 4, ende[1] + 3], [ende[0] + 8, ende[1] + 260]], { schritte: 10, zittern: 2 });
  ww = await wd();
  pruefe(ww.length === 2 && ww[1].p[0] === ww[0].p[2] && ww[1].p[1] === ww[0].p[3], "neue Wand hängt an der Ecke");
  // kurzer Strich auf der Wand (Fenster) ersetzt sie nicht
  const mitte = await zuBild((ww[0].p[0] + ww[0].p[2]) / 2, ww[0].p[1]);
  await app(page, "a.awWerkzeug('stift'); a.awWerkzeug('gerade');");
  await ziehen(page, [[mitte[0] - 60, mitte[1] + 2], [mitte[0] + 60, mitte[1] + 1]], { schritte: 6, zittern: 1 });
  const nachFenster = await wd();
  await app(page, "a.awZurueck();");
  const wo = await zuBild(ww[0].p[0], ww[0].p[1]), we = await zuBild(ww[0].p[2], ww[0].p[3]);
  await ziehen(page, [[wo[0] + 5, wo[1] + 32], [we[0] - 5, we[1] + 32]], { schritte: 8, zittern: 1 });
  const nachParallel = await wd();
  pruefe(nachParallel.length === 3 && nachParallel[0].p.join() === ww[0].p.join(), "parallele Linie 32 px daneben (außerhalb des Fangbereichs) ersetzt die Wand nicht");
  pruefe(nachFenster.length === 3 && nachFenster[0].p.join() === ww[0].p.join(), "kurzer Strich auf der Wand ersetzt sie nicht");
  await app(page, "a.awZurueck();");
  await app(page, "a.awWaehlen(a.awBlatt().elemente[0]);");
  await page.waitForTimeout(150);
  pruefe(await page.locator(".aw-flaeche .griff").count() === 0, "mit Zeichenwerkzeug: keine Griffe, man kann an der Ecke weiterzeichnen");
  await page.getByRole("button", { name: "Enden ziehen" }).click();
  await page.waitForTimeout(150);
  pruefe(await page.locator(".aw-flaeche .griff").count() === 2, "„Enden ziehen“ zeigt zwei Griffe");
  await bild(page, "pc-griffe");
  const g2 = await zuBild(ww[0].p[2], ww[0].p[3]);
  await ziehen(page, [[g2[0], g2[1]], [g2[0] + 120, g2[1] + 9]], { schritte: 8, zittern: 0 });
  ww = await wd();
  pruefe(ww[0].p[1] === ww[0].p[3], "Endpunkt gezogen, Wand bleibt waagrecht (eingerastet)");
  pruefe(ww[1].p[0] === ww[0].p[2] && ww[1].p[1] === ww[0].p[3], "angeschlossene Wand geht mit");
  // c) Einrasten aus: schräg gezeichneter Raum bleibt schräg, „Rechtwinklig machen“ richtet ihn aus
  await app(page, "a.awWerkzeug('gerade'); a.awFangUm(); a.aw.auswahl = '';");
  pruefe(await page.locator(".aw-fang").getAttribute("aria-pressed") === "false", "Einrasten-Schalter aus");
  await ziehen(page, [[250, 420], [560, 440], [545, 640], [238, 622], [251, 424]], { schritte: 10, zittern: 2 });
  let alle = await blatt(page);
  const raum = alle.filter((e) => e.art === "wand").slice(2);
  pruefe(raum.length === 4 && !raum.every((r) => r.p[0] === r.p[2] || r.p[1] === r.p[3]), "ohne Einrasten behalten die Wände ihren Winkel");
  // d) Zug als Freihand zurück, dann wieder begradigen (Einrasten noch aus: Winkel wie gezeichnet)
  await app(page, "a.awWaehlen(a.awBlatt().elemente.find(e => e.id === arg));", raum[0].id);
  await page.getByRole("button", { name: "Freihand", exact: true }).click();
  alle = await blatt(page);
  pruefe(alle.filter((e) => raum.some((r) => r.id === e.id)).length === 0 && alle.some((e) => e.art === "strich" && e.roh), "„Freihand“ macht aus den Wänden wieder den gezeichneten Strich");
  await page.getByRole("button", { name: "Begradigen / Form erkennen" }).click();
  alle = await blatt(page);
  const raumNeu = alle.filter((e) => e.art === "wand").slice(2);
  pruefe(raumNeu.length === 4, "„Begradigen“ macht wieder vier Wände daraus");
  // „Rechtwinklig machen“ richtet den schrägen Raum aus
  await app(page, "a.awFangUm(); a.awWaehlen(a.awBlatt().elemente.find(e => e.id === arg));", raumNeu[1].id);
  await page.getByRole("button", { name: "Rechtwinklig machen" }).click();
  alle = await blatt(page);
  const raum2 = alle.filter((e) => raumNeu.some((r) => r.id === e.id));
  pruefe(raum2.length === 4 && raum2.every((r) => r.p[0] === r.p[2] || r.p[1] === r.p[3]), "„Rechtwinklig machen“ richtet alle vier Wände aus");
  pruefe(raum2[0].p[0] === raum2[3].p[2] && raum2[0].p[1] === raum2[3].p[3], "Raum bleibt geschlossen");
  pruefe(!raum2.some((r) => r.zug || r.roh), "nach dem Ausrichten gilt der alte Strich nicht mehr (kein Zurückspringen)");
  await app(page, "a.awWaehlen(null);");
  // d2) Raum Wand für Wand: die letzte Wand trifft die Anfangsecke, der Raum ist geschlossen
  await app(page, "a.awAendern(el => { el.length = 0; }); a.awSetzeAnsicht({ x: 0, y: 0, z: 1 });");
  await ziehen(page, [[200, 150], [500, 152]], { schritte: 8, zittern: 1 });
  await ziehen(page, [[502, 153], [503, 400]], { schritte: 8, zittern: 1 });
  await ziehen(page, [[501, 401], [200, 404]], { schritte: 8, zittern: 1 });
  await ziehen(page, [[201, 404], [212, 156]], { schritte: 8, zittern: 1 });
  let rw = await wd();
  pruefe(rw.length === 4 && rw.every((r) => r.p[0] === r.p[2] || r.p[1] === r.p[3]), "Wand für Wand: alle rechtwinklig");
  pruefe(rw[3].p[2] === rw[0].p[0] && rw[3].p[3] === rw[0].p[1], `letzte Wand schließt den Raum (${rw[3].p} → ${rw[0].p.slice(0, 2)})`);
  const kt = await app(page, "return a.awBlatt().elemente.filter(e => e.art === 'wand').length;");
  await app(page, "a.awWaehlen(a.awBlatt().elemente[1]);");
  await page.getByRole("button", { name: "Rechtwinklig machen" }).click();
  pruefe(await app(page, "return a.meldung;").then((m) => /4 zusammenhängende/.test(m || "")), "„Rechtwinklig machen“ erfasst den ganzen Raum");
  // Kettenmaß: zweite Maßlinie direkt am Ende der ersten
  await app(page, "a.awPanelZu(); a.awWerkzeug('mass');");
  await ziehen(page, [[200, 500], [400, 500]], { schritte: 6, zittern: 0 });
  await ziehen(page, [[400, 500], [600, 500]], { schritte: 6, zittern: 0 });
  const ms = (await blatt(page)).filter((e) => e.art === "mass");
  pruefe(ms.length === 2 && Math.abs(ms[0].p[2] - ms[0].p[0] - 200) < 3, "Kettenmaß: zweite Maßlinie setzt am Ende der ersten an, die erste bleibt");
  await app(page, "a.awPanelZu(); a.awWerkzeug('gerade');");
  // e) Kreis und Bogen mit dem Wände-Werkzeug
  const kreis = []; for (let i = 0; i <= 36; i++) { const t = (i / 36) * 2 * Math.PI * 0.98; kreis.push([1000 + 90 * Math.cos(t) + (i % 3), 300 + 90 * Math.sin(t) - (i % 2)]); }
  await ziehen(page, kreis, { schritte: 2, zittern: 1 });
  alle = await blatt(page);
  const k = alle.find((e) => e.art === "kreis");
  pruefe(k && k.rx === k.ry && Math.abs(k.rx * (await app(page, "return a.aw.ansicht.z;")) - 90) < 12, `freihand gezogener Kreis wird ein echter Kreis (${k?.rx})`);
  pruefe(await app(page, "return a.messZiel;") === k?.id, "Kreis wartet auf seinen Durchmesser");
  await page.locator(".aw-mass input").fill("600");
  await page.locator(".aw-mass input").press("Enter");
  pruefe((await blatt(page)).find((e) => e.art === "kreis").mm === 600, "Durchmesser eingetragen");
  await app(page, "a.awPanelZu();");
  const bogen = []; for (let i = 0; i <= 24; i++) { const t = Math.PI * (i / 24); bogen.push([1180 - 110 * Math.cos(t), 560 - 80 * Math.sin(t)]); }
  await ziehen(page, bogen, { schritte: 2, zittern: 1 });
  pruefe((await blatt(page)).some((e) => e.art === "bogen"), "gekrümmter Strich wird ein glatter Bogen");
  pruefe(await page.locator(".aw-flaeche path.bogen").getAttribute("d").then((d) => /A/.test(d)), "Bogen als echter Kreisbogen gezeichnet");
  // f) Stift: kurz halten macht eine gerade Linie
  await app(page, "a.awWerkzeug('stift');");
  const fl = await page.locator(".aw-flaeche").boundingBox();
  await page.mouse.move(fl.x + 300, fl.y + 720); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(fl.x + 300 + i * 30, fl.y + 720 + (i % 2) * 4);
  await page.waitForTimeout(800);
  await page.mouse.up();
  const st = (await blatt(page)).filter((e) => e.art === "strich").at(-1);
  pruefe(st && st.p.length === 4 && st.p[1] === st.p[3], `Stift halten: Strich wird gerade Linie (${st?.p})`);
  // g) Handschrift direkt aufs Blatt, Pfeil, in Text umwandeln, Liste im Aufmaß
  await app(page, "a.awWerkzeug('notiz');");
  const schreib = async (x, y, b) => { await page.mouse.move(fl.x + x, fl.y + y); await page.mouse.down(); for (let i = 1; i <= 6; i++) await page.mouse.move(fl.x + x + b * i / 6, fl.y + y + (i % 2 ? -10 : 10)); await page.mouse.up(); };
  await schreib(620, 470, 60); await schreib(690, 470, 50); await schreib(620, 500, 90);
  alle = await blatt(page);
  const notizen = alle.filter((e) => e.art === "notiz" && e.sk);
  pruefe(notizen.length === 1 && notizen[0].sk.length === 3, `drei Schriftzüge ergeben eine Notiz auf dem Blatt (${notizen.length}/${notizen[0]?.sk.length})`);
  pruefe(await page.locator(".aw-notiz").count() === 0, "dabei öffnet sich kein Extra-Fenster");
  await app(page, "a.awWerkzeug('pfeil');");
  await ziehen(page, [[610, 485], [520, 420]], { schritte: 5, zittern: 0 });
  pruefe((await blatt(page)).some((e) => e.art === "pfeil"), "Pfeil von der Notiz zur Zeichnung");
  // Notiz antippen (mit Notiz-Werkzeug, nach der Schreibpause) wählt sie aus
  await app(page, "a.db.ki.schluessel = 'sk-test'; a.awWerkzeug('notiz'); a.aw.notizZug = null;");
  const nb = await zuBild(notizen[0].x + notizen[0].b / 2, notizen[0].y + notizen[0].h / 2);
  await tippen(page, nb[0], nb[1]);
  pruefe(await app(page, "return a.aw.auswahl;") === notizen[0].id && (await blatt(page)).find((e) => e.id === notizen[0].id).sk.length === 3, "Tipp auf die Notiz wählt sie aus, ohne Punkt hinzuzufügen");
  await page.route("https://api.anthropic.com/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 900, output_tokens: 20 }, content: [{ type: "text", text: "Fr. Maier 089 1234567\nMuster Eiche 4711" }] }) }));
  await page.getByRole("button", { name: "In Text umwandeln" }).click();
  await page.waitForFunction((i) => Alpine.$data(document.body).dialog.daten.blatt.elemente.find((e) => e.id === i)?.t, notizen[0].id);
  alle = await blatt(page);
  const n1 = alle.find((e) => e.id === notizen[0].id);
  pruefe(n1.t.includes("4711") && n1.sk.length === 3 && n1.zeige !== "text", "Text erkannt, Handschrift bleibt stehen");
  await bild(page, "pc-notiz-direkt");
  await app(page, "a.awEinpassen(); a.awWaehlen(null);");
  await bild(page, "pc-formen-und-notiz");
  await page.getByRole("button", { name: "Fertig", exact: true }).click();
  await page.waitForTimeout(200);
  const liste = await page.locator(".notizen-aus-blatt").innerText();
  pruefe(/Muster Eiche 4711/.test(liste), "Notiz-Text steht im Aufmaß unter „Notizen aus der Zeichnung“");
  pruefe(await page.locator('.notizen-aus-blatt a[href="tel:0891234567"]').count() === 1, "Telefonnummer ist antippbar");
  await bild(page, "pc-dialog-notizen");
  await app(page, "a.aufmassAbbrechen ? (a.dialog = null) : null;");

  console.log("7. Handy: Werkzeug mit Daumenleiste");
  const { page: h } = await neueSeite("handy", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: SKALA > 1 ? 3 : 1 });
  await h.goto(`${BASIS}/index.html?demo=1&profil=awhandy${Date.now()}`);
  await bereit(h);
  await app(h, "const p = a.db.projekte.find(x => (x.aufmass || []).length); a.gehe('projekt', p.id, 'aufmass'); a.geraet.awHilfeGesehen = true;");
  await h.waitForTimeout(400);
  await app(h, "const p = a.db.projekte.find(x => (x.aufmass || []).length); a.aufmassBearbeiten(p, p.aufmass[0]);");
  await h.waitForTimeout(300);
  await bild(h, "handy-dialog");
  await app(h, "a.awOeffnen('gerade');");
  await h.waitForTimeout(300);
  const breite = await h.evaluate(() => Math.max(document.querySelector(".aw").scrollWidth, document.documentElement.scrollWidth));
  pruefe(breite <= 390, `Handy: nichts ragt über den Rand (${breite} px)`);
  const fuss = await h.locator(".aw-fuss").boundingBox();
  pruefe(fuss.y + fuss.height <= 844 && fuss.y > 600, "Werkzeugleiste unten im Daumenbereich");
  await app(h, "a.laserKnopf();");
  await h.waitForFunction(() => Alpine.$data(document.body).laser.stand === "verbunden");
  await app(h, "a.awWaehlen(a.dialog.daten.blatt.elemente.find(e => e.id === 'dw2')); a.dialog.daten.blatt.elemente.find(e => e.id === 'dw2').mm = null;");
  await h.waitForTimeout(200);
  await bild(h, "handy-werkzeug-laser");
  await h.evaluate((x) => window.__messen(x), rahmen(1.612, 3));
  pruefe(await app(h, "return a.dialog.daten.blatt.elemente.find(e => e.id === 'dw2').mm === 1612;"), "Handy: Messwert landet in der gewählten Wand");
  await app(h, "a.awSchliessen(); a.aufmassAbbrechen();");
} catch (f) {
  console.log("ABBRUCH", f);
  fehler.push(String(f));
} finally {
  await browser.close();
  server.close();
}
for (const k of konsole) { console.log("  KONSOLE  " + k); fehler.push(k); }
console.log(fehler.length ? `\n${fehler.length} Fehler` : "\nAlles in Ordnung.");
process.exit(fehler.length ? 1 : 0);
