// Browser-Test Kunden-Updates zum Baufortschritt (Playwright, Chromium). Aufruf: node app/tests/browser/kundenupdates.mjs
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/kundenupdates";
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


const browser = await chromium.launch();
const ZEIT = new Date("2026-12-28T10:05:00+01:00"); // Montag
async function neueSeite(name, opt = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", deviceScaleFactor: SKALA, timezoneId: "Europe/Berlin", locale: "de-DE", acceptDownloads: true, ...opt });
  const page = await ctx.newPage();
  await page.clock.install({ time: ZEIT });
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const url = m.location()?.url || "";
    if (/Failed to load resource/.test(m.text()) && /\/api\/v1\/ich$/.test(url)) return;
    konsole.push(`[${name}] ${m.text()} ${url}`);
  });
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.message}`));
  await ctx.route(/^https:\/\//, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" }));
  return { ctx, page };
}
const app = (page, f, arg) => page.evaluate(([f, arg]) => new Function("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
async function bereit(page) {
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo && Alpine.$data(document.body).db.feierabende.length);
  await page.clock.runFor(800);
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");
}
async function bild(page, name) {
  await app(page, "a.meldung = '';");
  await page.clock.runFor(400);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${BILDER}/${name}.png` });
}
const ruhe = (page) => page.clock.runFor(300);
const FOTO = process.env.FOTO || "/tmp/kutest/werkstatt.jpg";

try {
  // Ein Profil, zwei Geräte: dasselbe Browser-Profil (localStorage) für Handy (Werkstatt) und PC (Büro)
  const profil = "kutest" + Date.now();
  console.log("1. Handy, Werkstatt: Foto für den Kunden");
  // ohne isMobile, damit dasselbe Profil am „PC“ Dateien herunterladen kann
  const { ctx, page: h } = await neueSeite("handy", { viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: SKALA * 2 });
  await h.goto(`${BASIS}/index.html?demo=1&profil=${profil}`);
  await bereit(h);
  await app(h, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === 'b3')); a.tour = null; a.gehe('start');");
  await ruhe(h);
  const karte = h.locator(".card.tagesplan", { hasText: "Teeküche Praxis" });
  for (let i = 0; i < 50 && !(await karte.isVisible()) && !(await h.locator(".tp-weitere-knopf").isVisible()); i++) await h.waitForTimeout(100); // Tagesplan fertig aufbauen lassen
  if (!(await karte.isVisible()) && await h.locator(".tp-weitere-knopf").isVisible()) await h.locator(".tp-weitere-knopf").click(); // am Handy: weitere Aufträge aufklappen
  await karte.locator(".tp-mehr").waitFor({ timeout: 3000 }).catch(() => {});
  if (await karte.locator(".tp-mehr").isVisible().catch(() => false) && !(await karte.locator(".tp-details").isVisible())) { await karte.locator(".tp-mehr").click(); await karte.locator(".tp-details").waitFor(); } // Details der Karte aufklappen
  pruefe(await karte.locator("button", { hasText: "Foto für Kunden" }).isVisible(), "Tagesplan: „Foto für Kunden“ an der Teeküche (Fertigung)");
  pruefe(!(await h.locator(".card.tagesplan", { hasText: "Einbauschrank" }).locator("button", { hasText: "Foto für Kunden" }).count()) || !(await h.locator(".card.tagesplan", { hasText: "Einbauschrank" }).locator("button", { hasText: "Foto für Kunden" }).isVisible()), "Kein Foto-Knopf bei Montage");
  await karte.locator("button", { hasText: "Foto für Kunden" }).click();
  await ruhe(h);
  pruefe(await app(h, "return a.dialog?.art === 'kuFoto' && a.dialog.etappe === 'zuschnitt';"), "Dialog öffnet mit „Zuschnitt“ vorgewählt");
  pruefe(await h.locator(".ku-dialog .btn.primary").isDisabled(), "Ohne Foto geht „Ans Büro geben“ nicht");
  await bild(h, "1-handy-foto-dialog");
  await h.locator(".ku-kamera input").setInputFiles(FOTO);
  await h.waitForFunction(() => Alpine.$data(document.body).dialog?.fotos?.length === 1);
  await h.locator(".ku-dialog input[placeholder^='z. B.']").fill("Die Fronten sind aus Eiche, schön gemasert.");
  await ruhe(h);
  await bild(h, "2-handy-foto-gemacht");
  await h.locator(".ku-dialog .btn.primary").click();
  await ruhe(h);
  const u = await app(h, "return JSON.parse(JSON.stringify(a.db.kundenupdates.at(-1) || null));");
  pruefe(u && u.status === "vorschlag" && u.etappe === "zuschnitt" && u.fotos.length === 1 && u.benutzerId === "b3" && /Eiche/.test(u.text), "Vorschlag gespeichert: Zuschnitt, Foto, Notiz, Person");
  pruefe(!(await app(h, "return a.dialog;")), "Dialog zu, Werkstatt ist fertig");
  pruefe(await karte.locator(".tab-zahl").isVisible(), "Knopf zeigt: 1 Foto liegt beim Büro");
  await bild(h, "3-handy-tagesplan-danach");
  await h.close();

  console.log("2. PC, Büro: Heute, ansehen, senden");
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  page.on("pageerror", (e) => konsole.push(`[pc] ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/api\/v1\/ich/.test(m.location()?.url || "")) konsole.push(`[pc] ${m.text()}`); });
  await page.clock.install({ time: new Date(ZEIT.getTime() + 15 * 60000) });
  await page.goto(`${BASIS}/index.html?demo=1&profil=${profil}`);
  await bereit(page);
  await app(page, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === 'b2')); a.tour = null; a.heuteAnsicht = ''; a.gehe('start');");
  await ruhe(page);
  const zeilen = page.locator(".ku-todo");
  pruefe((await zeilen.count()) === 2, "Heute: zwei Kunden-Updates (Foto Teeküche, Einbauschrank fertig) – " + (await zeilen.count()));
  pruefe(/Kunden-Update: Zuschnitt/.test(await zeilen.first().innerText()) || /Kunden-Update: Zuschnitt/.test(await zeilen.nth(1).innerText()), "Zeile „Kunden-Update: Zuschnitt“ mit Foto von Felix");
  await page.locator(".ku-todo").first().scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 200));
  await bild(page, "4-pc-heute");
  await page.locator(".ku-todo", { hasText: "Zuschnitt" }).locator(".btn.tonal").click();
  await ruhe(page);
  pruefe(await app(page, "return a.dialog?.art === 'kuPruefen' && a.dialog.fotos.length === 1 && /Teeküche Praxis/.test(a.dialog.text);"), "Freigabe-Dialog: Foto groß, Text mit Projekttitel statt Platzhalter");
  await page.waitForTimeout(300);
  await bild(page, "5-pc-freigabe");
  await page.locator(".ku-dialog .btn.primary").click();
  await page.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "versand");
  await ruhe(page);
  const m = await app(page, "const d = a.dialog; return { betreff: d.betreff, text: d.text, anh: d.anhaenge.map(x => x.name + ':' + x.blob.size), fehlt: d.fehlt, an: d.an, baustein: d.bausteinId };");
  pruefe(m.baustein === "tb-fortschritt" && m.betreff === "Neues aus der Werkstatt: Teeküche Praxis", "Mail: Baustein „Baufortschritt“, Betreff " + m.betreff);
  pruefe(/Teile für „Teeküche Praxis“ werden gerade zugeschnitten/.test(m.text) && /Eiche/.test(m.text) && !/\{/.test(m.text), "Mail-Text mit Etappe und Notiz, keine offenen Platzhalter");
  pruefe(m.anh.length === 1 && /^Zuschnitt-1\.jpg:\d{4,}/.test(m.anh[0]), "Foto hängt an: " + m.anh.join());
  pruefe(!m.fehlt.length && /@/.test(m.an), "Empfänger aus dem Kundenstamm, nichts fehlt");
  await bild(page, "6-pc-mail");
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator(".mail-fuss .btn.primary").click()]);
  pruefe(/\.eml$/.test(download.suggestedFilename()), "Ohne Outlook: fertige Mail-Datei mit Foto – " + download.suggestedFilename());
  await ruhe(page);
  await page.locator(".mail-erledigt .btn.primary", { hasText: "gesendet vermerken" }).click();
  await ruhe(page);
  const u2 = await app(page, "const u = a.db.kundenupdates.find(x => x.id === arg); const p = a.db.projekte.find(x => x.id === u.projektId); return { status: u.status, wie: u.gesendet?.wie, verlauf: p.verlauf[0]?.text };", u.id);
  pruefe(u2.status === "gesendet" && u2.wie, "Nach „Ja, als gesendet vermerken“: Update gesendet (" + u2.wie + ")");
  pruefe(/Baufortschritt gesendet/.test(u2.verlauf), "Verlauf im Projekt: " + u2.verlauf);
  pruefe((await page.locator(".ku-todo").count()) === 1, "Zeile verschwindet von Heute");

  console.log("3. Fertig-Meldung mit Montagetermin");
  await page.locator(".ku-todo").locator(".btn.tonal").click();
  await ruhe(page);
  pruefe(await app(page, "return a.dialog?.art === 'kuPruefen' && a.dialog.etappe === 'fertig' && !a.dialog.id;"), "Einbauschrank: Fertig-Meldung ohne Foto vorbereitet");
  await page.locator(".ku-dialog .btn.primary").click();
  await page.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "versand");
  const f = await app(page, "return { b: a.dialog.bausteinId, t: a.dialog.text, betreff: a.dialog.betreff };");
  pruefe(f.b === "tb-fertig" && /^Fertig: /.test(f.betreff), "Baustein „Fertig, Montagetermin“");
  pruefe(/fertig geworden/.test(f.t) && /Wie vereinbart kommen wir am Montag, 28\. Dezember zur Montage/.test(f.t), "Vereinbarter Montagetermin wird genannt");
  await bild(page, "7-pc-mail-fertig");
  // Ohne Termin: freie Tage vorschlagen
  await app(page, "a.dialog = null; const p = a.db.projekte.find(x => x.titel.startsWith('Einbauschrank')); p.montageTermin = ''; a.db.termine = a.db.termine.filter(t => t.projektId !== p.id); a.kuPruefen('', p.id, 'fertig');");
  await ruhe(page);
  await page.locator(".ku-dialog .btn.primary").click();
  await page.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "versand");
  const f2 = await app(page, "return a.dialog.text;");
  pruefe(/Passt Ihnen einer dieser Tage\?\n– Donnerstag, 7\. Januar\n– Freitag, 8\. Januar/.test(f2), "Ohne Termin: freie Werktage nach 5 Werktagen Vorlauf, ohne Neujahr und Heilige Drei Könige");
  pruefe(!/Mittwoch, 6\. Januar/.test(f2), "Heilige Drei Könige wird nicht vorgeschlagen");
  await app(page, "a.dialog = null;");

  console.log("4. Projekt-Akte und Einstellungen");
  await app(page, "a.gehe('projekt', a.db.projekte.find(x => x.titel === 'Teeküche Praxis').id, 'akte');");
  await ruhe(page);
  pruefe(/Zuschnitt/.test(await page.locator(".ku-karte").innerText()) && /gesendet/.test(await page.locator(".ku-karte").innerText()), "Akte: Liste der Updates mit Stand");
  await bild(page, "8-pc-akte");
  await page.locator(".ku-karte .schalter").click();
  await ruhe(page);
  pruefe(await app(page, "const p = a.db.projekte.find(x => x.titel === 'Teeküche Praxis'); return p.kundenInfo?.an === false;"), "Schalter am Projekt schaltet Updates ab");
  await app(page, "a.einstTab = 'kundenupdates'; a.gehe('einstellungen');");
  await ruhe(page);
  pruefe((await page.locator(".ku-etappe").count()) === 5, "Einstellungen: fünf Etappen bearbeitbar");
  await page.locator(".ku-etappe-name").nth(1).fill("Zuschnitt und Kanten");
  await ruhe(page);
  pruefe(await app(page, "return a.db.regeln.kundenUpdates.etappen[1].name === 'Zuschnitt und Kanten' && a.db.regeln.kundenUpdates.etappen.length === 5;"), "Umbenennen übernimmt die Startliste als eigene");
  await bild(page, "9-pc-einstellungen");

  console.log("5. Handy dunkel: Freigabe am Handy");
  const { page: d } = await neueSeite("handy-dunkel", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: SKALA * 2, colorScheme: "dark" });
  await d.goto(`${BASIS}/index.html?demo=1&profil=${profil}d`);
  await bereit(d);
  await app(d, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === 'b2')); a.tour = null; a.heuteAnsicht = ''; a.gehe('start');");
  await ruhe(d);
  pruefe((await d.locator(".ku-todo").count()) === 2, "Handy Büro: Kunden-Updates auf Heute");
  await d.locator(".ku-todo").first().scrollIntoViewIfNeeded();
  await bild(d, "10-handy-heute-buero");
} catch (e) {
  console.log("  ABBRUCH  " + (e.stack || e));
  fehler.push(String(e.message || e));
} finally {
  await browser.close();
  server.close();
}
for (const k of konsole) { console.log("  KONSOLE  " + k); fehler.push(k); }
console.log(fehler.length ? `\n${fehler.length} Fehler` : "\nAlles grün.");
process.exit(fehler.length ? 1 : 0);
