// Browser-Test Arbeitsablauf (Playwright, Chromium). Aufruf: node app/tests/browser/ablauf.mjs
// Ein Auftrag von der Anfrage bis zum Abschluss, so wie ihn das Büro durchklickt: Neue Anfrage (ein Fenster),
// Aufmaß, Kalkulation, Angebot per Mail, Auftrag, Material aus dem Lager, Einplanen, Zeiten, Abnahme, Rechnung.
// Geprüft wird, dass der „Nächste Schritt“ nie in eine Sackgasse führt, und die Zahl der Klicks.
// Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots nach $SCREENSHOTS (Standard /tmp/ablauf).
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/ablauf";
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
async function neueSeite(name, opt = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", deviceScaleFactor: SKALA, timezoneId: "Europe/Berlin", locale: "de-DE", acceptDownloads: true, ...opt });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const url = m.location()?.url || "";
    if (/Failed to load resource/.test(m.text()) && /\/api\/v1\/ich$/.test(url)) return;
    konsole.push(`[${name}] ${m.text()} ${url}`);
  });
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.message}`));
  page.on("dialog", (d) => d.accept());
  // Adress- und Routendienst nachgestellt: Wasserburger Landstraße, 6,4 km, 11 Minuten
  await ctx.route(/^https:\/\//, (r) => {
    const u = r.request().url();
    if (/photon/.test(u)) return r.fulfill({ json: { features: [{ geometry: { coordinates: [11.69, 48.11] }, properties: { name: "Ziel", city: "München", countrycode: "DE" } }] } });
    if (/route\/v1/.test(u)) return r.fulfill({ json: { code: "Ok", routes: [{ distance: 6400, duration: 660 }] } });
    return r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" });
  });
  return { ctx, page };
}
const app = (page, f, arg) => page.evaluate(([f, arg]) => new Function("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
let klicks = 0;
/** Sichtbaren Knopf mit diesem Text drücken (und mitzählen: Der Ablauf soll kurz bleiben). */
async function klick(page, name, exakt = false) {
  const l = page.getByRole("button", { name, exact: exakt });
  for (let i = 0, n = await l.count(); i < n; i++) if (await l.nth(i).isVisible()) { await l.nth(i).click(); klicks++; await page.waitForTimeout(300); return; }
  throw new Error("Knopf nicht sichtbar: " + name);
}
async function feld(page, label, wert, wurzel = ".dialog") {
  const l = page.locator(wurzel + " .feld").filter({ hasText: label }).locator("input,select,textarea").first();
  if ((await l.evaluate((e) => e.tagName)) === "SELECT") await l.selectOption({ label: wert }); else await l.fill(wert);
}
const schritt = async (page) => (await page.locator("main .naechster b").first().innerText()).trim();
async function bild(page, name) { await app(page, "a.meldung = '';"); await page.waitForTimeout(500); await page.screenshot({ path: `${BILDER}/${name}.png` }); }

try {
  const { page } = await neueSeite("pc");
  await page.goto(`${BASIS}/index.html?demo=1&profil=ablauf${Date.now()}`);
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo);
  await page.waitForTimeout(600);
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");

  console.log("1. Neue Anfrage: ein Fenster für Titel und Kunde");
  await klick(page, "Neue Anfrage");
  await page.locator(".dialog input").nth(0).fill("Einbauschrank Flur");
  await page.locator(".dialog input").nth(1).fill("Karin Huber");
  await feld(page, "Anrede", "Frau"); await feld(page, "E-Mail", "karin.huber@example.org"); await feld(page, "Straße", "Wasserburger Landstr. 200"); await feld(page, "PLZ", "81827"); await feld(page, "Ort", "München");
  await bild(page, "pc-neue-anfrage");
  await klick(page, "Anfrage anlegen");
  pruefe(await app(page, "return a.projekt.titel === 'Einbauschrank Flur' && a.kundeName(a.projekt.kundeId) === 'Karin Huber'"), "Projekt hat Titel und neuen Kunden");
  pruefe(await app(page, "return a.projekt.anfahrt.adresse.includes('Wasserburger')"), "Anfahrt kennt die Adresse des Kunden");
  pruefe((await schritt(page)) === "Aufmaß erfassen", "Nächster Schritt: Aufmaß erfassen");
  await klick(page, "Aufmaß erfassen");
  await page.locator(".dialog input").first().fill("Einbauschrank Flur");
  await feld(page, "Möbel", "Einbauschrank"); await feld(page, "Breite", "2400"); await feld(page, "Höhe", "2500"); await feld(page, "Tiefe", "600");
  await klick(page, "Speichern");

  console.log("2. Kalkulieren und Angebot senden");
  await klick(page, "Kalkulieren");
  pruefe(await app(page, "return a.sp.titel") === "Einbauschrank Flur", "Titel der Position ohne Doppelung");
  await page.waitForTimeout(400);
  pruefe(await app(page, "return Number(a.sp.anfahrt.km) > 0 || Number(a.projekt?.anfahrt?.km) > 0 || Number(a.db.projekte[0].anfahrt.km) > 0"), "Entfernung von selbst ermittelt");
  await klick(page, "Zum Projekt hinzufügen");
  await klick(page, "Zum Projekt hinzufügen").catch(() => {}); // Doppelklick
  pruefe(await app(page, "return a.db.projekte.filter(p => p.titel.includes('Einbauschrank Flur')).length === 1 && a.projekt.positionen.length === 1"), "Doppelklick legt nichts doppelt an");
  await klick(page, "Angebot senden");
  await bild(page, "pc-angebot-senden");
  await klick(page, "Angebot als PDF per E-Mail senden"); await page.waitForTimeout(1500);
  await klick(page, "Im E-Mail-Programm öffnen"); await page.waitForTimeout(800);
  await klick(page, "Ja, als gesendet vermerken");
  pruefe((await schritt(page)) === "Auf Antwort des Kunden warten", "Nach dem Senden: auf Antwort warten");

  console.log("3. Auftrag, Material aus dem Lager, Fertigung");
  // Der Bestand der Demo ist für die laufenden Aufträge reserviert. Damit dieser Auftrag ganz aus dem Lager kommt,
  // liegt vorher genug frei verfügbare Ware da (Wareneingang, im Lagerbuch).
  await app(page, "for (const b of a.bedarf(a.projekt)) if (b.bestellen > 0) a.buchen(b.material, b.bestellen, 'Wareneingang');");
  await klick(page, "Antwort eintragen");
  await klick(page, "Kunde hat beauftragt", true);
  pruefe((await schritt(page)) === "Material aus dem Lager nehmen", "Lagerware: ein Schritt, kein Widerspruch zur Tabelle");
  await klick(page, "Aus dem Lager ausbuchen");
  await bild(page, "pc-material-entnommen");
  pruefe(await app(page, "return a.lieferstand(a.projekt).every(x => x.status === 'entnommen')"), "Entnommenes Material steht als „aus Lager genommen“ da");
  pruefe(await app(page, "return a.zuBestellen(a.projekt) === 0 && a.bestellVorschlag().flatMap(g => g.zeilen).every(z => !z.projekte.some(x => x.id === a.projekt.id))"), "Nichts davon wird noch einmal bestellt");
  pruefe((await schritt(page)) === "Fertigung starten", "Weiter zur Fertigung");
  await klick(page, "Weiter: Fertigung");
  pruefe((await schritt(page)) === "Montage einplanen", "In der Fertigung fehlt keine Ware");

  console.log("4. Leute einplanen, Zeiten buchen");
  await klick(page, "Einplanen");
  pruefe((await page.locator(".dialog .feld").filter({ hasText: "Titel" }).locator("input").inputValue()) === "Fertigung: Einbauschrank Flur", "Termin-Titel steht schon da");
  await klick(page, "Raphael Frohnhöfer", true); await klick(page, "Gerhard Schlemmer", true);
  await bild(page, "pc-einplanen");
  await klick(page, "Anlegen", true);
  pruefe(await app(page, "return a.db.termine.filter(t => t.projektId === a.projekt.id).length") === 2, "Zwei Personen, zwei Termine");
  await klick(page, "Termin eintragen");
  await klick(page, "Tobias Esser", true);
  await klick(page, "Anlegen", true);
  pruefe((await schritt(page)) === "Zur Montage", "Montage ist geplant");
  await page.locator("a.tab", { hasText: "Zeiten" }).click(); klicks++;
  await feld(page, "Wer", "Raphael Frohnhöfer", "main"); await feld(page, "Bereich", "Werkstatt", "main"); await feld(page, "Stunden", "30", "main");
  await klick(page, "Buchen");
  pruefe(await app(page, "return a.istStunden(a.projekt)") === 30, "Zeit gebucht");

  console.log("5. Abnahme, Rechnung, Abschluss");
  await klick(page, "Weiter: Montage");
  await klick(page, "Zur Abnahme");
  pruefe((await page.locator("main .unterschrift-leer").first().isVisible()), "Unterschriftsfeld sagt, was zu tun ist");
  for (const i of [0, 1]) {
    const f = page.locator("main svg.zeichenflaeche").nth(i);
    await f.scrollIntoViewIfNeeded();
    const b = await f.boundingBox();
    await page.mouse.move(b.x + 30, b.y + 60); await page.mouse.down(); await page.mouse.move(b.x + 120, b.y + 30, { steps: 5 }); await page.mouse.move(b.x + 200, b.y + 70, { steps: 5 }); await page.mouse.up(); klicks++;
  }
  await klick(page, "Abnahme abschließen");
  pruefe((await schritt(page)) === "Rechnung stellen", "Nach der Abnahme: Rechnung stellen");
  await klick(page, "Rechnung stellen");
  pruefe((await page.locator("main .feld").filter({ hasText: "Leistungsdatum" }).locator("input").inputValue()) === await app(page, "return a.projekt.abnahme.datum"), "Leistungsdatum = Tag der Abnahme");
  await klick(page, "Rechnung über alles stellen"); klicks++; await page.waitForTimeout(800);
  await klick(page, "Zurück");
  await bild(page, "pc-rechnung-gestellt");
  pruefe((await schritt(page)) === "Auftrag abschließen", "Nach der Rechnung: abschließen, keine zweite Rechnung");
  pruefe(!(await page.getByRole("button", { name: "Rechnung über alles stellen" }).isVisible()), "Formular für eine zweite Rechnung ist weg");
  await klick(page, "Abschließen");
  // Die Rechnung ist noch nicht bezahlt und die Checklisten sind nicht abgehakt: Die Plattform fragt nach, statt still abzuschließen
  const offen = await app(page, "return a.dialog?.art === 'abschluss' ? a.dialog.offen.map(o => o.art) : null");
  pruefe(!!offen && offen.includes("rechnung") && offen.includes("aufgabe") && !offen.includes("bestellung"), "Abschluss fragt nach: Rechnung unbezahlt, Checklisten offen – " + JSON.stringify(offen));
  pruefe(await app(page, "return a.projekt.status !== a.db.status.at(-1)"), "Bis zur Antwort bleibt der Auftrag offen");
  await klick(page, "Trotzdem abschließen");
  pruefe(await app(page, "return !a.dialog && a.projekt.status === a.db.status.at(-1)"), "Auftrag abgeschlossen");
  console.log(`   ${klicks} Klicks von der Anfrage bis zum Abschluss`);
  pruefe(klicks <= 40, "Ablauf bleibt kurz (höchstens 40 Klicks)");

  console.log("6. Steuerberater und Zurück-Taste");
  await page.goto(page.url().split("#")[0] + "#/rechnungen"); await page.waitForTimeout(400);
  await klick(page, "Für den Steuerberater");
  pruefe((await page.locator(".dialog h2").first().innerText()) === "DATEV-Export", "Export für den Steuerberater von der Rechnungsseite aus");
  await page.goBack(); await page.waitForTimeout(400);
  pruefe(page.url().endsWith("#/rechnungen") && !(await app(page, "return !!a.dialog")), "Zurück schließt das Fenster, die Seite bleibt");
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
