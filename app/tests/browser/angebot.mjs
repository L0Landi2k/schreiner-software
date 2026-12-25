// Browser-Test Angebot (Playwright, Chromium). Aufruf: node app/tests/browser/angebot.mjs
// 1. Projekt als neues Projekt kopieren (anderer Kunde, neue Nummer, keine Belege). 2. Gliedern: Abschnitt mit
//    Zwischensumme, Nummern 1.1/1.2, Hoch/Runter und Ziehen; Druckansicht. 3. Position aus anderem Projekt als
//    Alternative: mit Preis im Angebot, nicht in der Summe; beim Auftrag gewählt, steht sie in der Rechnung.
// 4. Umsortieren und Gliedern nach dem Auftrag ändert den festgeschriebenen Auftrag nicht. 5. Favoriten.
// Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots nach $SCREENSHOTS (Standard /tmp/angebot).
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/angebot";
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
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.stack || e.message}`));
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

const ohneQuer = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const ruhe = (page, ms = 350) => page.waitForTimeout(ms);
const r2 = (n) => Math.round(n * 100) / 100;

try {
  const { page } = await neueSeite("pc");
  await page.goto(`${BASIS}/index.html?demo=1&profil=angebot${Date.now()}`);
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo);
  await ruhe(page, 600);
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");
  const quelle = await app(page, "const p = a.db.projekte.find(p => p.titel === 'Empfangstheke und Sideboard'); return { id: p.id, nr: p.nr, kunde: p.kundeId, pos: p.positionen.map(x => x.id), fassungen: p.angebotFassungen.length, netto: a.rech(p).netto, projekte: a.db.projekte.length }");
  const stand = () => app(page, "const p = a.projekt, e = a.rech(p); return { id: p.id, nr: p.nr, status: p.status, netto: e.netto, brutto: e.brutto, ids: p.positionen.map(x => x.id), nrn: e.alle.map(z => z.nr), abschnitte: e.abschnitte.map(x => [x.nr, x.titel, x.summe]), zaehlt: e.positionen.map(x => x.position.id), preise: e.positionen.map(x => [x.position.id, x.gesamt]).sort() }");

  console.log("1. Als neues Projekt kopieren");
  await app(page, "a.gehe('projekt', arg, 'kalkulation')", quelle.id);
  await ruhe(page, 500);
  await klick(page, "Als neues Projekt kopieren");
  pruefe(/heutigen Werten neu gerechnet/.test(await page.locator(".dialog").innerText()), "Fenster weist darauf hin: Preise werden mit heutigen Werten neu gerechnet");
  const anderer = await app(page, "const k = a.db.kunden.find(k => k.id !== arg); return { id: k.id, etikett: a.kundeEtikett(k) }", quelle.kunde);
  await feld(page, "Titel", "Theke Zweitpraxis");
  await feld(page, "Kunde", anderer.etikett);
  await bild(page, "pc-kopie-fenster");
  await klick(page, "Kopie anlegen");
  await ruhe(page, 700);
  let s = await stand();
  const kopieId = s.id;
  const k = await app(page, "const p = a.projekt; return { titel: p.titel, kunde: p.kundeId, kopieVon: p.kopieVon, fassungen: (p.angebotFassungen || []).length, angebotNr: p.angebotNr, auftrag: !!p.auftragStand, zeiten: a.zeitenVon(p).length, doks: (p.dokumente || []).length, hinweise: (p.hinweise || []).length, projekte: a.db.projekte.length, doppelt: a.db.projekte.filter(x => x.nr === p.nr).length, verlauf: p.verlauf[0].text }");
  pruefe(s.id !== quelle.id && k.titel === "Theke Zweitpraxis" && k.kunde === anderer.id && k.kopieVon === quelle.id && k.projekte === quelle.projekte + 1, "Neues Projekt für den gewählten Kunden");
  pruefe(s.nr !== quelle.nr && k.doppelt === 1 && s.status === "Anfrage", "Eigene, freie Nummer " + s.nr + ", Status Anfrage");
  pruefe(s.ids.length === quelle.pos.length && !s.ids.some((id) => quelle.pos.includes(id)), "Positionen kopiert, mit eigenen IDs");
  pruefe(!k.fassungen && !k.angebotNr && !k.auftrag && !k.zeiten && !k.doks && !k.hinweise, "Keine Belege, Fassungen, Zeiten, Hinweise, Dokumente übernommen");
  pruefe(/Kopiert aus Projekt/.test(k.verlauf) && (await app(page, "const p = a.db.projekte.find(p => p.id === arg); return p.angebotFassungen.length", quelle.id)) === quelle.fassungen, "Im Verlauf vermerkt; das alte Projekt ist unberührt");
  const nettoStart = s.netto;

  console.log("2. Gliedern und sortieren");
  await klick(page, "Abschnitt", true);
  await page.locator(".abschnitt-titel").last().fill("Empfang");
  for (let i = 0; i < s.ids.length; i++) { await page.getByRole("button", { name: "Abschnitt nach oben" }).last().click(); await ruhe(page, 150); }
  s = await stand();
  pruefe(s.nrn.join(" ") === "1 1.1 1.2" && s.abschnitte.length === 1 && s.abschnitte[0][1] === "Empfang", "Abschnitt steht oben, Positionen heißen 1.1 und 1.2");
  pruefe(s.abschnitte[0][2] === r2(s.netto) && s.netto === nettoStart, "Zwischensumme = Summe des Abschnitts, die Angebotssumme ist unverändert");
  pruefe((await page.locator(".position.abschnitt .betrag").innerText()).trim() === (await app(page, "return a.euro(arg)", s.abschnitte[0][2])), "Zwischensumme steht am Abschnitt");
  // Hoch/Runter mit der Tastatur erreichbar: Knopf fokussieren, Enter
  const ersteNr = s.ids[1];
  await page.locator(`[data-pos="${ersteNr}"] .pos-schieben button`).nth(1).focus();
  await page.keyboard.press("Enter");
  await ruhe(page);
  s = await stand();
  pruefe(s.ids[2] === ersteNr && s.netto === nettoStart, "Runter-Knopf (per Tastatur) tauscht die Positionen, Summe bleibt");
  // Ziehen mit der Maus zurück an die erste Stelle
  await page.locator(`[data-pos="${ersteNr}"] .pos-griff`).dragTo(page.locator(`[data-pos="${s.ids[1]}"]`), { targetPosition: { x: 200, y: 8 } });
  await ruhe(page);
  s = await stand();
  pruefe(s.ids[1] === ersteNr, "Ziehen am Griff sortiert die Position wieder nach vorn");
  await bild(page, "pc-kalkulation-gliederung");

  console.log("3. Alternative aus einem anderen Projekt");
  await klick(page, "Aus anderem Projekt");
  await page.locator(".dialog input[type=search]").fill("Teeküche");
  await ruhe(page);
  await page.locator(".dialog .liste-zeile").filter({ hasText: "Teeküche Praxis" }).click();
  await ruhe(page);
  await page.locator(".dialog .wahl-zeile").first().click();
  await bild(page, "pc-uebernahme");
  await klick(page, "1 übernehmen");
  s = await stand();
  const altId = s.ids.at(-1), grundId = s.ids[1];
  pruefe(s.ids.length === 4 && s.zaehlt.includes(altId) && s.netto > nettoStart, "Position übernommen (zählt zunächst normal mit)");
  await page.locator(`[data-pos="${altId}"] .pos-kopf`).click();
  await ruhe(page);
  await page.locator(`[data-pos="${altId}"] select[aria-label^="Normale Position"]`).selectOption("alt:" + grundId);
  await ruhe(page);
  s = await stand();
  pruefe(!s.zaehlt.includes(altId) && s.netto === nettoStart, "Als Alternative zählt sie nicht mehr: Angebotssumme wie vorher");
  pruefe(/Alternativ zu Pos\. 1\.1/.test(await page.locator(`[data-pos="${altId}"] .badge.wahl`).innerText()), "Kennzeichnung „Alternativ zu Pos. 1.1“");
  const altPreis = await app(page, "return a.rech(a.projekt).alle.find(z => z.position?.id === arg).gesamt", altId);
  await bild(page, "pc-kalkulation-alternative");
  await page.setViewportSize({ width: 390, height: 844 });
  await ruhe(page);
  pruefe(await ohneQuer(page), "Handy: Kalkulation mit Abschnitt und Alternative ohne Querscrollen");
  await bild(page, "handy-kalkulation");
  await page.emulateMedia({ colorScheme: "dark" }); await bild(page, "handy-kalkulation-dunkel"); await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  // Druckansicht des Angebots
  await app(page, "a.gehe('projekt', arg, 'angebot')", kopieId);
  await ruhe(page, 400);
  await app(page, "a.angebotZeigen(a.projekt)");
  await ruhe(page, 900);
  const papier = await page.locator(".papier").innerText();
  const euro = (n) => app(page, "return a.euro(arg)", n);
  pruefe(/Zwischensumme Empfang/.test(papier) && papier.includes(await euro(s.abschnitte[0][2])), "Druck: Abschnitt mit Zwischensumme");
  pruefe(/Alternativ zu Pos\. 1\.1 – nicht in der Summe enthalten/.test(papier) && papier.includes((await euro(altPreis)).replace(" €", "")), "Druck: Alternative mit Preis und Hinweis");
  pruefe(papier.includes(await euro(s.brutto)) && (await page.locator(".papier tr.z-wahl").count()) === 1 && (await page.locator(".papier tr.z-zwischensumme").count()) === 1, "Druck: Gesamtbetrag ohne die Alternative");
  await bild(page, "pc-angebot-druck");
  await page.emulateMedia({ colorScheme: "dark" }); await bild(page, "pc-angebot-druck-dunkel"); await page.emulateMedia({ colorScheme: "light" });
  await app(page, "a.druck = null");
  await ruhe(page);

  console.log("4. Auftrag: Das Büro wählt die Alternative, sie steht in der Rechnung");
  await page.locator(".phasen .phase").filter({ hasText: "Auftrag" }).click();
  await ruhe(page, 500);
  pruefe(await app(page, "return a.dialog?.art === 'auftragWahl' && a.projekt.status !== 'Auftrag'"), "Vor dem Auftrag fragt ein Fenster, was beauftragt ist");
  const summeOhne = await app(page, "return a.agWahlSumme()");
  await page.locator(".dialog .wahl-zeile").first().click();
  await ruhe(page);
  const summeMit = await app(page, "return a.agWahlSumme()");
  pruefe(summeOhne === nettoStart && summeMit !== summeOhne, "Die Auftragssumme im Fenster rechnet mit der Auswahl: " + summeOhne + " → " + summeMit);
  await bild(page, "pc-auftrag-wahl");
  await page.locator(".dialog .dialog-fuss .btn.primary").click();
  await ruhe(page, 700);
  s = await stand();
  const a4 = await app(page, "const p = a.projekt; return { grund: p.positionen.find(x => x.id === arg.g).wahl, alt: p.positionen.find(x => x.id === arg.a).wahl || '', fest: Object.keys(p.auftragStand?.fest || {}), nachtrag: a.nachtrag(p).offen, auftragNetto: p.auftragStand?.netto }", { g: grundId, a: altId });
  pruefe(s.status === "Auftrag" && a4.grund === "entfallen" && a4.alt === "" && s.zaehlt.includes(altId) && !s.zaehlt.includes(grundId), "Auftrag erteilt: Alternative zählt, die Grundposition ist entfallen");
  pruefe(s.netto === summeMit && a4.auftragNetto === summeMit && a4.fest.includes(altId) && !a4.fest.includes(grundId) && !a4.nachtrag, "Festgehalten ist genau die Auswahl, kein Nachtrag offen");
  const auftrag = s;

  console.log("5. Nach dem Auftrag: Umsortieren und Gliedern ändert nichts am festgeschriebenen Auftrag");
  await app(page, "a.gehe('projekt', arg, 'kalkulation')", kopieId);
  await ruhe(page, 500);
  await page.locator(`[data-pos="${altId}"] .pos-schieben button`).first().click();
  await ruhe(page, 200);
  await page.locator(`[data-pos="${altId}"] .pos-schieben button`).first().click();
  await klick(page, "Abschnitt", true);
  await page.locator(".abschnitt-titel").last().fill("Nachgereicht");
  await ruhe(page, 1200);
  s = await stand();
  const n5 = await app(page, "const p = a.projekt, n = a.nachtrag(p); return { offen: n.offen, diff: n.differenz, fest: a.rech(p).positionen.every(x => x.fest), warn: !!document.querySelector('.card.hinweis.warn b')?.innerText.includes('Seit dem Auftrag geändert') }");
  pruefe(s.ids.join() !== auftrag.ids.join() && s.abschnitte.length === 2, "Reihenfolge und Gliederung sind geändert");
  pruefe(s.netto === auftrag.netto && JSON.stringify(s.preise) === JSON.stringify(auftrag.preise) && n5.fest, "Auftragssumme und jeder Positionspreis wie beauftragt");
  pruefe(!n5.offen && !n5.diff && !n5.warn, "Kein Nachtrag, keine Warnung „Seit dem Auftrag geändert“");
  pruefe(await page.locator("dt", { hasText: "Rabatt" }).locator("input").isDisabled(), "Nachlass ist seit dem Auftrag fest");
  await bild(page, "pc-kalkulation-nach-auftrag");
  // Rechnung über alles
  await app(page, "a.gehe('projekt', arg, 'rechnung')", kopieId);
  await ruhe(page, 500);
  await klick(page, "Rechnung über alles stellen");
  await ruhe(page, 900);
  if (await app(page, "return !!a.dialog")) console.log("   Fenster offen: " + (await app(page, "return a.dialog.art")));
  const re = await app(page, "const r = a.db.rechnungen.find(r => r.projektId === arg.p); const p = a.db.projekte.find(p => p.id === arg.p); return r && { netto: r.netto, titel: r.positionen.map(x => x.titel), alt: p.positionen.find(x => x.id === arg.a).titel, grund: p.positionen.find(x => x.id === arg.g).titel, abschnitte: (r.abschnitte || []).length, nrn: r.positionen.map(x => x.nr) }", { p: kopieId, a: altId, g: grundId });
  pruefe(re && re.netto === auftrag.netto && re.titel.includes(re.alt) && !re.titel.includes(re.grund), "Rechnung: die gewählte Alternative steht drin, die ersetzte Position nicht");
  pruefe(re && re.abschnitte >= 1 && re.nrn.every(Boolean), "Rechnung übernimmt Abschnitte und Nummern: " + re?.nrn.join(", "));
  const rp = await page.locator(".papier").innerText();
  pruefe(/Zwischensumme/.test(rp) && !/nicht in der Summe/.test(rp), "Druckansicht der Rechnung: Zwischensumme, keine Alternativ-Hinweise");
  await bild(page, "pc-rechnung-druck");
  await app(page, "a.druck = null");

  console.log("6. Bibliothek: Favorit und „zuletzt verwendet“ stehen oben");
  await app(page, "a.gehe('projekt', arg, 'kalkulation')", quelle.id);
  await ruhe(page, 500);
  await klick(page, "Aus der Bibliothek");
  await ruhe(page);
  const namen = async () => (await page.locator(".dialog .liste-zeile.baustein .wachsen > b").allInnerTexts()).map((t) => t.trim());
  const vorher = await namen();
  await page.locator(".dialog .liste-zeile.baustein").nth(4).locator(".stern").click();
  await ruhe(page);
  let jetzt = await namen();
  pruefe(jetzt[0] === vorher[4] && (await page.locator(".dialog .liste-zeile.baustein .stern.an").count()) === 1, "Stern setzt den Baustein an die erste Stelle: " + jetzt[0]);
  await bild(page, "pc-bibliothek-favorit");
  const eingefuegt = jetzt[6];
  await page.locator(".dialog .liste-zeile.baustein").nth(6).getByRole("button").last().click();
  await ruhe(page, 500);
  await app(page, "a.dialog = null");
  await klick(page, "Aus der Bibliothek");
  await ruhe(page);
  jetzt = await namen();
  pruefe(jetzt[0] === vorher[4] && jetzt[1] === eingefuegt, "Der zuletzt eingefügte Baustein folgt direkt nach dem Favoriten: " + jetzt[1]);
  pruefe(/zuletzt verwendet/.test(await page.locator(".dialog .liste-zeile.baustein").nth(1).innerText()), "… und ist als „zuletzt verwendet“ gekennzeichnet");
  await app(page, "a.dialog = null");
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
