// Schreibt den Datenstand des Demo-Betriebs (?demo=1) nach apps/plattform/tests/daten/demo_stand.json.
// Der Server-Test „kein Preis erreicht die Werkstatt“ (apps/plattform/tests/test_preisleck.py) schickt ihn durch die
// Rechte-Filterung. Nach Änderungen am Datenmodell (neue Felder an Projekt, Bestellung …) neu erzeugen:
//   NODE_PATH=/opt/node-tools/node_modules node app/tests/browser/demo_stand.mjs
// Nur erfundene Demo-Daten. Feierabende und Mails werden gekürzt, damit die Datei klein bleibt.
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const ZIEL = path.resolve(APP, "../apps/plattform/tests/daten/demo_stand.json");
const TYP = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ttf": "font/ttf" };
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
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ timezoneId: "Europe/Berlin", locale: "de-DE" });
  await ctx.route(/^https:\/\//, (r) => r.abort());
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date("2026-12-14T10:00:00+01:00") });
  await page.goto(`http://127.0.0.1:${server.address().port}/?demo=1&profil=demostand#/start`);
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo && Alpine.$data(document.body).db.feierabende.length);
  await page.clock.runFor(5000); // Posteingang-Testlauf der Demo
  await page.waitForFunction(() => Alpine.$data(document.body).db.post.length > 0, null, { timeout: 60000 }).catch(() => {});
  const db = await page.evaluate(() => {
    const a = Alpine.$data(document.body);
    const d = JSON.parse(JSON.stringify(a.db));
    const jePerson = new Map();
    d.feierabende = d.feierabende.filter((f) => { const n = (jePerson.get(f.benutzerId) || 0) + 1; jePerson.set(f.benutzerId, n); return n <= 3 || f.art === "korrektur"; });
    d.post = d.post.slice(0, 6).map((m) => ({ ...m, text: String(m.text || "").slice(0, 200) }));
    return d;
  });
  await mkdir(path.dirname(ZIEL), { recursive: true });
  await writeFile(ZIEL, JSON.stringify(db, null, 1) + "\n");
  console.log(`${ZIEL}: ${Object.entries(db).filter(([, v]) => Array.isArray(v)).map(([k, v]) => `${k} ${v.length}`).join(", ")}`);
} finally { await browser.close(); server.close(); }
