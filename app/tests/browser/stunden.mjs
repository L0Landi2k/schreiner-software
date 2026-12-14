// Browser-Test Überstundenkonto (Playwright, Chromium). Aufruf: node app/tests/browser/stunden.mjs
// 1. Handy, Werkstatt, Montag 16:05: Frage „Bis wann warst du da?“, Dialog mit − / +, Mittag ausgelassen, Kommission
//    aus der laufenden Stempeluhr; Speichern beendet die Uhr.
// 2. Vergessene Tage: Hinweis mit „Pünktlich“ je Tag, eigenes Konto, bestätigter Vormonat ist gesperrt.
// 3. PC, Büro: Team-Übersicht, Person, Korrektur, Monat bestätigen, Tabelle für den Lohn, Einstellungen.
//    Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots nach $SCREENSHOTS (Standard /tmp/stunden).
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/stunden";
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
const ZEIT = new Date("2026-12-14T16:05:00+01:00"); // Montag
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
  await page.waitForTimeout(700); // Einblenden der Seite läuft in echter Zeit
  await page.screenshot({ path: `${BILDER}/${name}.png` });
}
const ruhe = (page) => page.clock.runFor(300);

try {
  console.log("1. Handy: Feierabend mit Überstunden, Mittag ausgelassen, Stempeluhr endet");
  const { page: h } = await neueSeite("handy", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: SKALA * 2 });
  const profil = "sttest" + Date.now();
  await h.goto(`${BASIS}/index.html?demo=1&profil=${profil}`);
  await bereit(h);
  // Tobias (Werkstatt) an diesem Gerät, heute noch kein Eintrag, Uhr läuft seit 13:00 auf der Teeküche
  const pid = await app(h, `const b = a.db.benutzer.find(x => x.id === 'b3'); a.benutzerAnwenden(b); a.tour = null; a.db.feierabende = a.db.feierabende.filter(e => !(e.benutzerId === 'b3' && e.datum >= '2026-12-11'));
    a.db.feierabende.push({ ...a.db.feierabende.find(e => e.benutzerId === 'b3' && e.art === 'arbeit'), id: 'b3-2026-12-11', datum: '2026-12-11', beginn: '07:00', ende: '13:15', pause: 15, pauseRegel: 15, soll: 6, mittagAusgelassen: false });
    const p = a.db.projekte.find(x => x.titel === 'Teeküche Praxis');
    a.db.uhren.push({ id: 'u1', benutzerId: 'b3', person: b.name, projektId: p.id, gruppe: 'Werkstatt', start: new Date('2026-12-14T13:00:00+01:00').toISOString(), pauseMs: 0, pauseSeit: null }); return p.id;`);
  await app(h, "a.gehe('start');");
  await ruhe(h);
  pruefe(await h.locator(".fa-frage:not(.warn)").isVisible(), "Frage „Bis wann warst du heute da?“ erscheint kurz vor Feierabend");
  pruefe(/Pünktlich Schluss · 16:15/.test(await h.locator(".fa-frage .btn.primary").innerText()), "Knopf „Pünktlich Schluss · 16:15“");
  const knopf = await h.locator(".fa-frage .btn.primary").boundingBox();
  pruefe(knopf.height >= 48, "Knopf mindestens 48 px hoch (Daumen)");
  await bild(h, "handy-heute-frage");
  await h.locator(".fa-frage .btn", { hasText: "Andere Zeit" }).click();
  await ruhe(h);
  pruefe(await app(h, "return a.dialog?.art === 'feierabend' && a.dialog.daten.ende === '16:15' && a.dialog.daten.projektId === arg;", pid), "Dialog vorbelegt: 16:15, Kommission aus der laufenden Uhr");
  for (let i = 0; i < 3; i++) await h.locator(".fa-pm").nth(1).click();
  await ruhe(h);
  pruefe((await h.locator(".fa-ergebnis b").innerText()).includes("+0,75"), "Bis 17:00 = +0,75 Std.");
  await h.locator(".fa-mittag").click();
  await ruhe(h);
  pruefe((await h.locator(".fa-ergebnis b").innerText()).includes("+1,25"), "Mittag ausgelassen = +1,25 Std.");
  await bild(h, "handy-feierabend-dialog");
  const fuss = await h.locator(".fa-speichern").boundingBox();
  pruefe(fuss.y + fuss.height <= 844, "Speichern ohne Scrollen sichtbar");
  await h.locator(".fa-speichern").click();
  await ruhe(h);
  const e = await app(h, "return JSON.parse(JSON.stringify(a.db.feierabende.find(e => e.id === 'b3-2026-12-14')));");
  pruefe(e && e.ende === "17:00" && e.pause === 15 && e.mittagAusgelassen && e.soll === 8.5 && e.projektId === pid, "Eintrag gespeichert: 17:00, Pause 15 Min., Soll 8,5, Kommission");
  pruefe(await app(h, "return a.db.uhren.length === 1 && a.db.uhren[0].endetUm === new Date('2026-12-14T17:00:00+01:00').toISOString();"), "Feierabend liegt noch vor uns: Uhr läuft bis 17:00 weiter");
  await h.clock.fastForward("56:00");
  await ruhe(h);
  pruefe(await app(h, "return !a.db.uhren.length && a.db.zeiten.some(z => z.benutzerId === 'b3' && z.projektId === arg && z.stunden === 4);", pid), "Um 17:00 endet die Uhr von selbst: 4 Std. (13:00–17:00) auf den Auftrag gebucht");
  pruefe(!(await h.locator(".fa-frage").count()), "Frage verschwindet nach dem Eintrag");
  pruefe((await h.locator(".konto-karte").innerText()).includes("+1,25"), "Startseite zeigt heute +1,25");
  await h.locator(".konto-karte").scrollIntoViewIfNeeded();
  await bild(h, "handy-heute-konto");

  console.log("2. Vergessene Tage und eigenes Konto");
  await app(h, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === 'b4')); a.tour = null; a.gehe('start');");
  await ruhe(h);
  const offen = await app(h, "return a.feierabendOffen();");
  pruefe(offen.join() === "2026-12-10,2026-12-11", "Raphael: Do und Fr vergessen, Wochenende zählt nicht " + JSON.stringify(offen));
  await h.evaluate(() => window.scrollTo(0, 0));
  await bild(h, "handy-nachtragen");
  await h.locator(".fa-tag").first().locator(".btn.tonal").click();
  await ruhe(h);
  pruefe((await app(h, "return a.feierabendOffen().length;")) === 1, "Ein Tipp auf „Pünktlich“ trägt den Tag ein");
  await app(h, "a.gehe('stunden');");
  await ruhe(h);
  pruefe((await h.locator(".st-tag.fehlt").count()) === 1, "Konto zeigt den noch fehlenden Tag");
  await bild(h, "handy-mein-konto");
  await app(h, "a.stMonatWechseln(-1);");
  await ruhe(h);
  pruefe((await h.locator(".st-schloss").first().isVisible()), "Vormonat bestätigt: Schloss an den Tagen");
  await h.locator(".st-tag:not(:disabled)").first().click();
  await ruhe(h);
  pruefe(await app(h, "return a.dialog?.art === 'feierabend' && a.dialog.darf === false && a.dialog.gesperrt;"), "Bestätigter Tag lässt sich nicht ändern");
  await app(h, "a.dialog = null; a.stMonatWechseln(1);");
  // Werkstatt sieht nur das eigene Konto
  pruefe(await app(h, "return !a.stBuero() && a.stPerson()?.id === 'b4';"), "Werkstatt-Ansicht: nur das eigene Konto");

  console.log("3. PC, Büro: Übersicht, Korrektur, Bestätigen, Tabelle, Einstellungen");
  const { page } = await neueSeite("pc");
  await page.goto(`${BASIS}/index.html?demo=1&profil=${profil}pc`);
  await bereit(page);
  await app(page, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === 'b1')); a.tour = null; a.gehe('stunden');");
  await ruhe(page);
  const zeilen = await page.locator(".st-team tbody tr").count();
  pruefe(zeilen === 5, "Team-Übersicht mit allen fünf Personen");
  pruefe((await page.locator(".st-team tbody tr", { hasText: "Raphael" }).innerText()).includes("Tag"), "Fehlende Tage bei Raphael sichtbar");
  await bild(page, "pc-team-uebersicht");
  const vorher = await app(page, "return a.stSaldo(a.db.benutzer.find(x => x.id === 'b3'));");
  await page.locator(".st-team tbody tr", { hasText: "Tobias" }).click();
  await ruhe(page);
  await bild(page, "pc-person");
  await page.locator(".btn", { hasText: "Korrektur oder Auszahlung" }).click();
  await ruhe(page);
  await page.locator(".dialog input[type=number]").fill("5");
  await page.locator(".dialog input[placeholder^='z. B. 10']").fill("Ausgezahlt Dezember");
  await page.locator(".dialog .btn.primary", { hasText: "Buchen" }).click();
  await ruhe(page);
  const nachher = await app(page, "return a.stSaldo(a.db.benutzer.find(x => x.id === 'b3'));");
  pruefe(Math.abs(vorher - 5 - nachher) < 0.001, `Korrektur −5 Std. (${vorher} → ${nachher})`);
  page.once("dialog", (d) => d.accept());
  await page.locator(".btn.primary", { hasText: "Dezember bestätigen" }).click();
  await ruhe(page);
  pruefe(await app(page, "return !!a.db.stundenabschluesse.find(x => x.id === 'b3-2026-12');"), "Monat für Tobias bestätigt");
  await app(page, "a.feierabendOeffnen('2026-12-10', a.db.benutzer.find(x => x.id === 'b3'));");
  pruefe(await app(page, "return a.dialog.darf === false;"), "Nach der Bestätigung ist der Tag auch fürs Büro gesperrt");
  await app(page, "a.dialog = null; a.stPersonWahl(null);");
  await ruhe(page);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator(".btn", { hasText: "Tabelle für den Lohn" }).click()]);
  const csv = await (await import("node:fs/promises")).readFile(await dl.path(), "utf8");
  pruefe(/Person;Datum;Art;Beginn;Feierabend/.test(csv) && /Raphael Frohnhöfer;2026-12-11;fehlt/.test(csv) && /Korrektur/.test(csv), "Tabelle für den Lohn mit Tagen, Lücken und Korrektur");
  await app(page, "a.gehe('einstellungen'); a.einstTab = 'team';");
  await ruhe(page);
  await page.locator(".card", { hasText: "Arbeitszeit und Stundenkonto" }).scrollIntoViewIfNeeded();
  await bild(page, "pc-einstellungen-arbeitszeit");
  pruefe((await page.locator(".card", { hasText: "Arbeitszeit und Stundenkonto" }).locator(".badge").first().innerText()).includes("40"), "Regelarbeitszeit 40 Std./Woche");
  await app(page, "a.db.regeln.arbeitszeit.tage[4].ende = '13:00';");
  await ruhe(page);
  pruefe((await app(page, "return a.azWochenSoll();")) === 39.75, "Freitag bis 13:00 → 39,75 Std./Woche");
  pruefe(await app(page, "const e = a.db.feierabende.find(x => x.benutzerId === 'b2' && x.datum === '2026-12-04'); return !e || a.stDiff(e) === (e.art === 'arbeit' ? Math.round((((+e.ende.slice(0,2))*60 + (+e.ende.slice(3)) - 420 - e.pause)/60 - e.soll) * 100) / 100 : a.stDiff(e));"), "Alte Einträge rechnen mit ihrem eigenen Soll weiter");
  await app(page, "a.db.regeln.arbeitszeit.tage[4].ende = '13:15';");
  // Büro-Startseite am PC
  await app(page, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === 'b2')); a.tour = null; a.gehe('start');");
  await ruhe(page);
  await bild(page, "pc-heute-buero");
  // Dunkel
  const { page: d } = await neueSeite("dunkel", { colorScheme: "dark", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: SKALA * 2 });
  await d.goto(`${BASIS}/index.html?demo=1&profil=${profil}d`);
  await bereit(d);
  await app(d, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === 'b5')); a.tour = null; a.gehe('start');");
  await ruhe(d);
  await d.clock.fastForward("02:00");
  pruefe(await app(d, "return !a.db.uhren.length;") && await d.locator(".fa-frage").first().isVisible(), "Frage erscheint auch ohne laufende Stempeluhr");
  await app(d, "a.feierabendOeffnen();");
  await ruhe(d);
  await app(d, "a.dialog.daten.ende = '16:00';");
  await bild(d, "handy-dialog-dunkel-minus");
  pruefe((await d.locator(".fa-ergebnis b").innerText()).includes("−0,25"), "Früher gegangen = Minusstunden");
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
