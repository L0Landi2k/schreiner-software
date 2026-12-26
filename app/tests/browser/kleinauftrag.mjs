// Browser-Test Kleinauftrag, Wartung, Auswertung (Playwright, Chromium). Aufruf: node app/tests/browser/kleinauftrag.mjs
// 1. Eine Reparatur vom Anruf bis zur Rechnung: Neue Anfrage mit Art (Dubletten-Warnung, vorhandenen Kunden nehmen),
//    gleich als Auftrag, Monteur am Handy (Stempeluhr, Entnahme, erledigt melden), Büro stellt die Rechnung nach
//    Aufwand. Die Klicks werden gezählt. 2. Wartungsvertrag: Vorschlag auf „Heute“, Rechnung zur Pauschale, nach dem
//    Abschluss der Folgevorschlag ein Intervall später. 3. Die Auswertung zeigt die Summen dieser Rechnungen.
// Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots nach $SCREENSHOTS (Standard /tmp/kleinauftrag).
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/kleinauftrag";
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

/** Hauptknopf im offenen Fenster (zählt als Klick). */
async function dialogKnopf(page, name) { await page.locator(".dialog .dialog-fuss").getByRole("button", { name, exact: true }).click(); klicks++; await page.waitForTimeout(300); }
const ohneQuer = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const ruhe = (page, ms = 350) => page.waitForTimeout(ms);
const START = new Date("2026-12-28T08:00:00+01:00"); // Montag

try {
  const { page } = await neueSeite("pc");
  await page.clock.install({ time: START });
  await page.goto(`${BASIS}/index.html?demo=1&profil=klein${Date.now()}`);
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo);
  await ruhe(page, 600);
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");
  const buero = await app(page, "return a.geraet.benutzerId");

  console.log("1. Anruf: Neue Anfrage als Kleinauftrag, Kunde gibt es schon");
  const kunde = await app(page, "const k = a.db.kunden.find(k => k.plz && k.name); return { id: k.id, name: k.name, plz: k.plz, zahl: a.db.kunden.length }");
  await klick(page, "Neue Anfrage");
  await klick(page, "Kleinauftrag / Reparatur");
  await page.locator(".dialog input").nth(0).fill("Fenstergriff tauschen");
  await page.locator(".dialog input").nth(1).fill(kunde.name.split(" ").reverse().join(", "));
  await feld(page, "PLZ", kunde.plz);
  await ruhe(page);
  pruefe((await page.locator(".dialog .dublette").count()) === 1 && (await page.locator(".dialog .dublette").innerText()).includes(kunde.name), "Warnung: Diesen Kunden gibt es wohl schon (Name gedreht, gleiche PLZ)");
  await bild(page, "pc-anfrage-klein");
  await klick(page, "Vorhandenen verwenden");
  pruefe(!(await page.locator(".dialog .dublette").count()), "„Vorhandenen verwenden“ nimmt den Kunden, die Warnung ist weg");
  await klick(page, "Auftrag anlegen");
  let st = await app(page, "const p = a.projekt; return { id: p.id, art: p.art, status: p.status, kunde: p.kundeId, kunden: a.db.kunden.length, reiter: a.reiterHaupt(p).map(r => r.id || r), phasen: a.statusNamen(p), fest: !!p.auftragStand }");
  const pid = st.id;
  pruefe(st.art === "klein" && st.status === "Auftrag" && st.kunde === kunde.id && st.kunden === kunde.zahl, "Projekt der Art Kleinauftrag, gleich im Status Auftrag, kein zweiter Kunde angelegt");
  pruefe(st.phasen.join(">") === "Anfrage>Auftrag>Erledigt>Abgeschlossen" && !st.reiter.includes("aufmass") && !st.reiter.includes("angebot"), "Kurzer Ablauf und nur die nötigen Reiter: " + st.reiter.join(", "));
  pruefe((await schritt(page)) === "Als erledigt melden", "Nächster Schritt: Als erledigt melden");
  pruefe((await page.locator("select.tab-mehr").count()) === 1, "Die übrigen Reiter liegen unter „Mehr“");
  await bild(page, "pc-kleinauftrag");

  console.log("2. Monteur am Handy (390 px): Zeit stempeln, Material entnehmen, erledigt melden");
  await page.setViewportSize({ width: 390, height: 844 });
  await app(page, "a.geraet.benutzerId = 'b3'; a.geraetSpeichern(); a.gehe('start');");
  await ruhe(page, 500);
  await app(page, "a.dialog = null; a.tour = null;");
  pruefe(await app(page, "return a.werkstatt()"), "Werkstatt-Ansicht ohne Preise");
  const karte = page.locator(".card.tagesplan").filter({ hasText: "Fenstergriff tauschen" });
  for (let i = 0; i < 50 && !(await karte.isVisible()) && !(await page.locator(".tp-weitere-knopf").isVisible()); i++) await page.waitForTimeout(100); // Tagesplan fertig aufbauen lassen
  if (!(await karte.isVisible()) && await page.locator(".tp-weitere-knopf").isVisible()) await page.locator(".tp-weitere-knopf").click(); // am Handy: weitere Aufträge aufklappen
  await karte.locator(".tp-mehr").waitFor({ timeout: 3000 }).catch(() => {});
  if (await karte.locator(".tp-mehr").isVisible().catch(() => false) && !(await karte.locator(".tp-details").isVisible())) { await karte.locator(".tp-mehr").click(); await karte.locator(".tp-details").waitFor(); } // Details der Karte aufklappen
  pruefe((await karte.count()) === 1, "Der Kleinauftrag steht im Tagesplan des Monteurs");
  await karte.getByRole("button", { name: "Zeit starten" }).click(); klicks++;
  await ruhe(page);
  await page.clock.fastForward("00:50:00");
  await ruhe(page);
  const mat = await app(page, "const m = a.db.materialien.find(m => m.lager && m.bestand > 5 && m.preis > 0); a.lgEntnahmeBuchen(a.db.projekte.find(p => p.id === arg), [{ material: m, menge: 2 }]); return { id: m.id, name: m.name, preis: m.preis, einheit: m.einheit }", pid);
  await karte.getByRole("button", { name: "Erledigt melden" }).click(); klicks++;
  await ruhe(page);
  pruefe((await page.locator(".dialog").innerText()).includes(mat.name), "Fenster zeigt das entnommene Material");
  pruefe(!/€/.test(await page.locator(".dialog").innerText()), "Kein Preis im Fenster der Werkstatt");
  await page.locator(".dialog textarea").fill("Griff getauscht, Fenster eingestellt.");
  pruefe(await ohneQuer(page), "Handy: Fenster „Erledigt melden“ ohne Querscrollen");
  await bild(page, "handy-erledigt-melden");
  await page.emulateMedia({ colorScheme: "dark" }); await bild(page, "handy-erledigt-melden-dunkel"); await page.emulateMedia({ colorScheme: "light" });
  await dialogKnopf(page, "Erledigt");
  st = await app(page, "const p = a.db.projekte.find(p => p.id === arg); return { status: p.status, erledigt: p.erledigt, uhr: !!a.meineUhr(), std: a.istStunden(p), zeiten: a.zeitenVon(p).length }", pid);
  pruefe(st.status === "Erledigt" && st.erledigt?.wer === "Felix Wagner" && st.erledigt.notiz.startsWith("Griff"), "Status Erledigt, mit Name und Notiz");
  pruefe(!st.uhr && st.zeiten === 1 && st.std > 0.7 && st.std < 1, "Die laufende Uhr ist beendet, 50 Minuten sind gebucht: " + st.std);
  pruefe(!(await karte.count()), "Aus dem Tagesplan verschwunden");

  console.log("3. Büro: „Heute“ schlägt die Rechnung vor (Zeit × Stundensatz, Material mit Aufschlag, Anfahrt)");
  await page.setViewportSize({ width: 1440, height: 900 });
  await app(page, "a.geraet.benutzerId = arg; a.geraetSpeichern(); a.gehe('start');", buero);
  await ruhe(page, 500);
  const todo = page.locator(".todo").filter({ hasText: "Fenstergriff tauschen" });
  pruefe((await todo.count()) === 1 && /Rechnung stellen/.test(await todo.innerText()), "„Zu tun“: Rechnung stellen für den Kleinauftrag");
  await bild(page, "pc-heute-rechnung");
  await todo.getByRole("button", { name: "Rechnung vorbereiten" }).click(); klicks++;
  await ruhe(page);
  const soll = await app(page, "const w = a.db.werte, m = a.material(arg.mat), p = a.db.projekte.find(p => p.id === arg.pid); return { satz: w.stundensatzMontage, zuschlag: w.materialzuschlag, fahrt: a.anfahrtRech(p.anfahrt).preis, zeilen: a.dialog.zeilen.map(z => [z.titel, +z.menge, +z.einzel]), netto: a.kaRechnungNetto(), raster: a.db.regeln.kleinauftrag.rundungMinuten }", { pid, mat: mat.id });
  const r2 = (n) => Math.round(n * 100) / 100;
  const zeit = soll.zeilen.find((z) => /Arbeitszeit/.test(z[0])), material = soll.zeilen.find((z) => z[0] === mat.name), fahrt = soll.zeilen.find((z) => z[0] === "An- und Abfahrt");
  pruefe(zeit && zeit[1] === 1 && zeit[2] > 0, `Arbeitszeit: 50 Min. auf ${soll.raster} Min. aufgerundet = 1 Std. zum Stundensatz`);
  pruefe(material && material[1] === 2 && material[2] === r2(mat.preis * (1 + soll.zuschlag / 100)), "Material: 2 × Einkaufspreis mit Materialzuschlag");
  pruefe(fahrt && fahrt[2] === soll.fahrt && soll.fahrt > 0, "An- und Abfahrt als eigene Zeile");
  const erwartet = r2(soll.zeilen.reduce((s, z) => s + r2(z[1] * z[2]), 0));
  pruefe(soll.zeilen.length === 3 && soll.netto === erwartet, "Drei Zeilen, Netto stimmt: " + soll.netto);
  await bild(page, "pc-rechnung-vorschlag");
  await klick(page, "Rechnung erstellen");
  await ruhe(page, 600);
  const re = await app(page, "const r = a.db.rechnungen.find(r => r.projektId === arg); return r && { nr: r.nr, art: r.art, netto: r.netto, pos: r.positionen.length, einheit: r.positionen[0].einheit, leistung: r.leistungsdatum, druck: a.druck?.art, kunde: r.kunde?.id }", pid);
  pruefe(re && re.art === "Rechnung" && re.netto === erwartet && re.pos === 3 && re.druck === "rechnung" && re.kunde === kunde.id, "Rechnung " + re?.nr + " ist gestellt und steht in der Druckansicht");
  pruefe(re?.leistung === "2026-12-28" && re?.einheit === "Std.", "Leistungsdatum = Tag der Erledigung, Stunden als Einheit");
  pruefe(/Arbeitszeit/.test(await page.locator(".papier").innerText()) && (await page.locator(".papier").innerText()).includes(mat.name), "Druckansicht zeigt Arbeitszeit und Material");
  await bild(page, "pc-rechnung-druck");
  const klicksKlein = klicks;
  console.log(`   ${klicksKlein} Klicks vom Anruf bis zur Rechnung (Büro 6 mit „Vorhandenen verwenden“, Monteur 3; die Entnahme hat der Test über die Funktion gebucht)`);
  pruefe(klicksKlein <= 10, "Kleinauftrag bleibt kurz (höchstens 10 Klicks)");
  await app(page, "a.druck = null; a.gehe('projekt', arg);", pid);
  await ruhe(page);
  pruefe((await schritt(page)) === "Auftrag abschließen", "Nächster Schritt: Auftrag abschließen");
  await klick(page, "Abschließen");
  await ruhe(page);
  if (await app(page, "return a.dialog?.art === 'abschluss'")) { await page.locator(".dialog .dialog-fuss .btn.primary").click(); await ruhe(page); }
  pruefe(await app(page, "return a.db.projekte.find(p => p.id === arg).status === 'Abgeschlossen'", pid), "Kleinauftrag ist abgeschlossen");

  console.log("4. Wartungsvertrag: Vorschlag auf „Heute“, Pauschale, Folgevorschlag nach dem Abschluss");
  await app(page, "a.dialog = null; a.gehe('start');");
  await ruhe(page, 500);
  const wt = page.locator(".todo.wartung-todo");
  const vertrag = await app(page, "const w = a.db.wartungen[0]; return { id: w.id, objekt: w.objekt, preis: w.preis, monate: a.wartungIntervall(w), naechste: a.wartungNaechste(w) }");
  pruefe((await wt.count()) === 1 && (await wt.innerText()).includes(vertrag.objekt), "„Zu tun“: Wartung fällig – " + vertrag.objekt);
  await wt.getByRole("button", { name: "Wartung anlegen" }).click();
  await ruhe(page, 500);
  st = await app(page, "const p = a.projekt; return { id: p.id, art: p.art, status: p.status, w: p.wartungId, netto: a.rech(p).netto, faellig: a.wartungFaellig().length }");
  const wid = st.id;
  pruefe(st.art === "wartung" && st.status === "Auftrag" && st.w === vertrag.id && st.netto === vertrag.preis, "Projekt der Art Wartung zur Pauschale von " + vertrag.preis + " €");
  pruefe(st.faellig === 0, "Solange das Projekt läuft, kein zweiter Vorschlag");
  await klick(page, "Erledigt melden");
  await dialogKnopf(page, "Erledigt");
  pruefe((await schritt(page)) === "Rechnung stellen", "Nächster Schritt: Rechnung stellen");
  await klick(page, "Rechnung vorbereiten");
  pruefe(await app(page, "return a.dialog?.weg === 'festpreis' && a.dialog.zeilen.length === 1 && a.kaRechnungNetto() === arg", vertrag.preis), "Vorschlag zum Festpreis: eine Zeile, die Pauschale");
  await klick(page, "Rechnung erstellen");
  await ruhe(page, 600);
  await app(page, "a.druck = null; a.gehe('projekt', arg);", wid);
  await ruhe(page);
  await klick(page, "Abschließen");
  await ruhe(page);
  if (await app(page, "return a.dialog?.art === 'abschluss'")) { await page.locator(".dialog .dialog-fuss .btn.primary").click(); await ruhe(page); }
  const nach = await app(page, "const w = a.db.wartungen[0], p = a.db.projekte.find(p => p.id === arg); return { status: p.status, letzte: w.letzte, naechste: w.naechste, faellig: a.wartungFaellig().length }", wid);
  const folge = await app(page, "return import('./js/arten.js').then(m => m.plusMonate('2026-12-28', arg))", vertrag.monate);
  pruefe(nach.status === "Abgeschlossen" && nach.letzte === "2026-12-28" && nach.naechste === folge && nach.faellig === 0, `Vertrag fortgeschrieben: letzte 28.12.2026, nächste ${nach.naechste}, heute kein Vorschlag`);
  await app(page, "a.gehe('kunde', a.db.wartungen[0].kundeId);");
  await ruhe(page, 500);
  pruefe((await page.locator(".wartung-karte").innerText()).includes(vertrag.objekt), "Kundenordner zeigt den Wartungsvertrag");
  await bild(page, "pc-kunde-wartung");

  console.log("5. Auswertung: Summen der beiden Rechnungen");
  await app(page, "a.gehe('auswertung');");
  await ruhe(page, 500);
  await page.getByRole("button", { name: "Dieser Monat" }).click();
  await ruhe(page);
  const summe = r2(erwartet + vertrag.preis);
  const euro = (n) => app(page, "return a.euro(arg)", n);
  const kz = async (k) => (await page.locator(`.ausw-kacheln [data-kz="${k}"] b`).innerText()).trim();
  pruefe((await kz("umsatz")) === (await euro(summe)), "Umsatz netto im Dezember: " + (await kz("umsatz")));
  pruefe((await page.locator('.ausw-kacheln [data-kz="umsatz"] small').innerText()).startsWith("2 Rechnungen"), "Zwei Rechnungen");
  const brutto = await app(page, "return a.db.rechnungen.reduce((s, r) => s + r.brutto, 0)");
  pruefe((await kz("offen")) === (await euro(r2(brutto))) && (await kz("eingang")) === (await euro(0)), "Offene Posten = beide Rechnungen brutto, noch kein Zahlungseingang");
  const arten = await page.locator('[data-liste="arten"] .ausw-zeile').allInnerTexts();
  pruefe(arten.length === 2 && arten.some((t) => /Kleinauftrag/.test(t)) && arten.some((t) => /Wartung/.test(t)), "Umsatz nach Projektart: Kleinauftrag und Wartung");
  pruefe((await page.locator('[data-liste="kunden"] .ausw-zeile').count()) >= 1 && (await page.locator(".ausw-svg rect").count()) === 1, "Kundenliste und Monatsbalken sind da");
  pruefe(/Felix Wagner/.test(await page.locator('[data-liste="stunden"]').innerText()), "Stunden je Person: der Monteur steht drin");
  pruefe((await page.locator('[data-liste="ergebnis"] tbody tr').count()) === 2, "Zwei abgeschlossene Projekte mit Ergebnis");
  pruefe((await kz("durchlauf")) === "0 Tage", "Durchlaufzeit: am selben Tag berechnet");
  await bild(page, "pc-auswertung");
  const laden = page.waitForEvent("download");
  await klick(page, "CSV");
  const datei = await (await laden).path();
  const csv = await readFile(datei, "utf8");
  pruefe(csv.includes("Umsatz netto;" + String(summe.toFixed(2)).replace(".", ",") + ";2") && /Kleinauftrag \/ Reparatur;/.test(csv), "CSV enthält Umsatz und Projektarten");
  await page.emulateMedia({ colorScheme: "dark" }); await bild(page, "pc-auswertung-dunkel"); await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await ruhe(page);
  pruefe(await ohneQuer(page), "Handy: Auswertung ohne Querscrollen");
  await bild(page, "handy-auswertung");
  await page.setViewportSize({ width: 1440, height: 900 });
  // Werkstatt sieht die Seite nicht
  await app(page, "a.geraet.benutzerId = 'b3'; a.geraetSpeichern();");
  await ruhe(page);
  pruefe(!(await page.locator(".ausw-kacheln").count()) && !/€/.test(await page.locator("main").innerText()), "Werkstatt: keine Auswertung, kein Betrag");
  pruefe(!(await page.locator('nav a[href="#/auswertung"]:visible').count()), "Werkstatt: kein Menüpunkt Auswertung");
  await app(page, "a.geraet.benutzerId = arg; a.geraetSpeichern();", buero);

  console.log("6. Ein Intervall später: Die nächste Wartung wird wieder vorgeschlagen");
  await page.clock.setFixedTime(new Date(nach.naechste + "T08:00:00+01:00"));
  await page.goto(page.url().split("#")[0] + "#/start");
  await page.reload();
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo);
  await ruhe(page, 700);
  await app(page, "a.dialog = null; a.tour = null;");
  pruefe((await page.locator(".todo.wartung-todo").count()) === 1 && (await page.locator(".todo.wartung-todo").innerText()).includes(vertrag.objekt), "Folgevorschlag steht auf „Heute“");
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
