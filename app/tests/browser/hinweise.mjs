// Browser-Test „Aktueller Stand“ (Hinweise am Projekt), freie Aufgaben, Checklisten und Abschluss-Rückfrage
// (Playwright, Chromium). Aufruf: node app/tests/browser/hinweise.mjs   Bilder: SCREENSHOTS=/tmp/…
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/hinweise";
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

const A = "return a.db.projekte.find(p => p.titel.startsWith(arg))";
async function pc(ctx, profil, minuten, benutzer = "b2") {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  page.on("pageerror", (e) => konsole.push(`[pc] ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/api\/v1\/ich/.test(m.location()?.url || "")) konsole.push(`[pc] ${m.text()}`); });
  page.on("dialog", (d) => d.accept());
  await page.clock.install({ time: new Date(ZEIT.getTime() + minuten * 60000) });
  await page.goto(`${BASIS}/index.html?demo=1&profil=${profil}`);
  await bereit(page);
  await app(page, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === arg)); a.tour = null; a.heuteAnsicht = ''; a.gehe('start');", benutzer);
  await ruhe(page);
  return page;
}
async function handy(ctx, profil, minuten, benutzer = "b3") {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  page.on("pageerror", (e) => konsole.push(`[handy] ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/api\/v1\/ich/.test(m.location()?.url || "")) konsole.push(`[handy] ${m.text()}`); });
  page.on("dialog", (d) => d.accept());
  await page.clock.install({ time: new Date(ZEIT.getTime() + minuten * 60000) });
  await page.goto(`${BASIS}/index.html?demo=1&profil=${profil}`);
  await bereit(page);
  await app(page, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === arg)); a.tour = null; a.gehe('start');", benutzer);
  await ruhe(page);
  return page;
}
/** Seite schließen, nachdem der Stand im Gerätespeicher liegt. */
async function zu(page) { await page.clock.runFor(3000); await page.waitForTimeout(300); await app(page, "return a.standSichern && a.standSichern();"); await page.close(); }
const TEXT = "Kunde will die Fronten doch in Gelb statt Grün";

try {
  const profil = "hwtest" + Date.now();
  console.log("1. PC, Büro: wichtigen Hinweis anlegen");
  const { ctx, page: erste } = await neueSeite("start");
  await erste.close();
  let b = await pc(ctx, profil, 0);
  const tk = await app(b, A + ".id;", "Teeküche");
  pruefe(await app(b, "return a.db.checklisten.length === 2 && a.db.aufgaben.some(x => x.checkliste);"), "Demo: Checklisten-Vorlagen da, beim Statuswechsel sind Checklisten entstanden");
  await app(b, "a.gehe('projekt', arg, 'kalkulation');", tk);
  await ruhe(b);
  let klicks = 0;
  await b.locator(".projektkopf button", { hasText: "Hinweis" }).click(); klicks++;
  await ruhe(b);
  pruefe(await app(b, "return a.dialog?.art === 'pjHinweis' && a.dialog.daten.wichtig === true;"), "Knopf „Hinweis“ im Projektkopf öffnet das Fenster, „Wichtig für alle“ ist an");
  await b.locator(".dialog textarea").fill(TEXT);
  await b.locator(".dialog .btn.primary").click(); klicks++;
  await ruhe(b);
  pruefe(klicks === 2, "Hinweis in zwei Tipps angelegt (Knopf, Speichern)");
  const h1 = await app(b, "return JSON.parse(JSON.stringify(" + A.slice(7) + ".hinweise));", "Teeküche");
  pruefe(h1.length === 1 && h1[0].text === TEXT && h1[0].wichtig && h1[0].benutzerId === "b2" && h1[0].wer === "Michael Berger", "Hinweis gespeichert mit Person und Zeit");
  const band = b.locator(".seite > .stand .stand-band").first();
  pruefe(await band.isVisible() && (await band.innerText()).includes(TEXT), "Band steht oben im Projekt (Reiter Kalkulation)");
  pruefe(/heute 10:05 von Michael Berger/.test(await band.innerText()), "Band nennt „heute 10:05 von Michael Berger“ – " + (await band.innerText()).replace(/\n/g, " | ").slice(0, 140));
  for (const t of ["aufmass", "material", "akte"]) { await app(b, "a.gehe('projekt', arg[0], arg[1]);", [tk, t]); await ruhe(b); pruefe(await band.isVisible(), "Band auch im Reiter " + t); }
  pruefe(/Zuletzt geändert heute 10:05 von Michael Berger/.test(await b.locator(".projektkopf .zuletzt").innerText()), "Projektkopf: „Zuletzt geändert heute 10:05 von Michael Berger“");
  pruefe(await app(b, "const v = " + A.slice(7) + ".verlauf[0]; return v.art === 'hinweis' && v.text.startsWith('Hinweis (wichtig): ');", "Teeküche"), "Verlauf: Hinweis eingetragen");
  await bild(b, "1-pc-projekt-band");

  console.log("2. PC, Büro: Änderungen an Positionen landen zusammengefasst im Verlauf");
  await app(b, "a.gehe('projekt', arg, 'kalkulation');", tk);
  await ruhe(b);
  await b.locator(".projektkopf .zuletzt").click(); // erste Berührung: Bild vom Stand davor
  const vorher = await app(b, "return " + A.slice(7) + ".verlauf.length;", "Teeküche");
  await app(b, "const p = " + A.slice(7) + "; p.positionen[0].stueck = 2; p.positionen[0].stueck = 3; p.positionen[0].preisManuell = 4321;", "Teeküche");
  await b.clock.runFor(2000);
  pruefe((await app(b, "return " + A.slice(7) + ".verlauf.length;", "Teeküche")) === vorher, "Noch kein Eintrag während der Eingabe");
  await b.clock.runFor(7000);
  const neu = await app(b, "return JSON.parse(JSON.stringify(" + A.slice(7) + ".verlauf.slice(0, 4)));", "Teeküche");
  const stueck = neu.find((v) => /Stückzahl 1 → 3/.test(v.text)), preis = neu.find((v) => /Preis je Stück .*€ → .*€/.test(v.text));
  pruefe(!!stueck && stueck.art === "aenderung" && !stueck.nurBuero, "Ein Eintrag „Stückzahl 1 → 3“ (nicht je Ziffer) – " + neu.map((v) => v.text).join(" | ").slice(0, 200));
  pruefe(!!preis && preis.nurBuero === true, "Preisänderung mit altem → neuem Wert, gekennzeichnet nur fürs Büro");
  await app(b, "a.gehe('projekt', arg, 'akte');", tk);
  await ruhe(b);
  await b.locator(".verlauf-filter .chip", { hasText: "Hinweise" }).click();
  await ruhe(b);
  const nurHinweise = await b.locator(".verlauf > div:not(.leer) b").allInnerTexts();
  pruefe(nurHinweise.length === 1 && nurHinweise[0].startsWith("Hinweis"), "Verlauf-Filter „Hinweise“ zeigt nur den Hinweis – " + nurHinweise.length);
  await b.locator(".verlauf-filter .chip", { hasText: "Änderungen" }).click();
  await ruhe(b);
  pruefe((await b.locator(".verlauf > div:not(.leer) b").allInnerTexts()).some((t) => /Stückzahl 1 → 3/.test(t)), "Filter „Änderungen“ zeigt die Stückzahl");
  await bild(b, "2-pc-akte");
  await zu(b);

  console.log("3. Handy, Werkstatt: Band im Tagesplan und im Projekt, „Gelesen“");
  let h = await handy(ctx, profil, 20);
  pruefe(await app(h, "return a.werkstatt();"), "Felix arbeitet ohne Preise");
  const karte = h.locator(".card.tagesplan", { hasText: "Teeküche Praxis" });
  for (let i = 0; i < 50 && !(await karte.isVisible()) && !(await h.locator(".tp-weitere-knopf").isVisible()); i++) await h.waitForTimeout(100); // Tagesplan fertig aufbauen lassen
  if (!(await karte.isVisible()) && await h.locator(".tp-weitere-knopf").isVisible()) await h.locator(".tp-weitere-knopf").click(); // am Handy: weitere Aufträge aufklappen
  const bandH = karte.locator(".stand-band").first();
  await bandH.scrollIntoViewIfNeeded();
  pruefe(await bandH.isVisible() && (await bandH.innerText()).includes(TEXT), "Tagesplan: Band an der Karte der Teeküche");
  pruefe(/heute 10:05 von Michael Berger/.test(await bandH.innerText()), "Band nennt Zeit und Person");
  pruefe(!(await bandH.locator("button", { hasText: "Erledigt" }).isVisible()), "Werkstatt kann den Hinweis des Büros nicht aufheben");
  pruefe(/abzuhaken/.test(await karte.locator(".tp-mehr").innerText()), "Tagesplan am Handy zugeklappt, nennt offene Punkte");
  await karte.locator(".tp-mehr").click();
  pruefe(await karte.locator(".checkliste").count() >= 1, "Tagesplan: offene Checkliste an der Karte – " + (await karte.locator(".checkliste-kopf").first().innerText().catch(() => "")).replace(/\n/g, " "));
  const breit = await h.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  pruefe(breit, "Handy 390 px: nichts ragt seitlich heraus");
  await bild(h, "3-handy-tagesplan-band");
  await h.emulateMedia({ colorScheme: "dark" });
  await bild(h, "4-handy-tagesplan-band-dunkel");
  await h.emulateMedia({ colorScheme: "light" });
  pruefe((await app(h, "return a.heuteZahl();")) >= 1, "Zahl am Navigationspunkt zählt den ungelesenen Hinweis mit");
  await bandH.locator("button", { hasText: "Gelesen" }).click();
  await ruhe(h);
  pruefe(await app(h, "return !!" + A.slice(7) + ".hinweise[0].gelesen.b3;", "Teeküche"), "„Gelesen“ gespeichert für Felix");
  pruefe(await bandH.isVisible() && await bandH.locator(".stand-ok").isVisible(), "Band bleibt stehen, zeigt „gelesen“");
  await app(h, "a.gehe('projekt', arg, 'material');", tk);
  await ruhe(h);
  pruefe(await h.locator(".seite > .stand .stand-band").first().isVisible(), "Projekt am Handy: Band oben");
  pruefe(await h.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Projekt am Handy: nichts ragt heraus");
  await bild(h, "5-handy-projekt-band");
  await app(h, "a.gehe('projekt', arg, 'akte');", tk);
  await ruhe(h);
  const vTexte = await h.locator(".verlauf > div:not(.leer) b").allInnerTexts();
  pruefe(vTexte.length > 0 && !vTexte.some((t) => t.includes("€")), "Werkstatt sieht im Verlauf keine Einträge mit Beträgen (" + vTexte.length + " Einträge)");
  // Werkstatt legt selbst einen Hinweis an (vom Tagesplan aus)
  await app(h, "a.gehe('start');");
  await ruhe(h);
  if (!(await karte.locator("button", { hasText: "Hinweis" }).isVisible())) await karte.locator(".tp-mehr").click(); // am Handy unter „Mehr“
  await karte.locator("button", { hasText: "Hinweis" }).click();
  await ruhe(h);
  await h.locator(".dialog textarea").fill("Schlüssel liegt beim Nachbarn, Hausnummer 4");
  await h.locator(".dialog .btn.primary").click();
  await ruhe(h);
  pruefe(await app(h, "const x = " + A.slice(7) + ".hinweise; return x.length === 2 && x[1].benutzerId === 'b3';", "Teeküche"), "Werkstatt legt eigenen Hinweis an");
  pruefe(/\+1 weiterer/.test(await karte.locator(".stand-mehr").innerText()), "Ältere wichtige Hinweise eingeklappt: „+1 weiterer“");
  pruefe((await karte.locator(".stand-band").first().innerText()).includes("Schlüssel"), "Der neueste Hinweis steht oben");
  await zu(h);

  console.log("4. PC, Büro: sieht, wer gelesen hat; ungelesener Hinweis unter „Zu tun“; freie Aufgabe");
  b = await pc(ctx, profil, 40);
  const zeile = b.locator(".stand-todo", { hasText: "Schlüssel" });
  pruefe(await zeile.isVisible(), "Heute › Zu tun: Hinweis von Felix steht da, solange ungelesen");
  await app(b, "a.gehe('projekt', arg, 'akte');", tk);
  await ruhe(b);
  await b.locator(".seite > .stand .stand-mehr").click();
  await ruhe(b);
  const baender = await b.locator(".seite > .stand .stand-band").allInnerTexts();
  pruefe(baender.length === 2 && /Gelesen: Felix Wagner/.test(baender[1]), "Büro sieht am Band: „Gelesen: Felix Wagner“");
  await app(b, "a.gehe('start');");
  await ruhe(b);
  await zeile.locator("button", { hasText: "Gelesen" }).click();
  await ruhe(b);
  pruefe(!(await b.locator(".stand-todo").count()), "Nach „Gelesen“ ist die Zeile unter „Zu tun“ weg");
  // Büro hebt den eigenen Hinweis auf
  await app(b, "a.gehe('projekt', arg, 'akte');", tk);
  await ruhe(b);
  await b.locator(".hinweis-eintrag", { hasText: "Gelb statt Grün" }).locator("button", { hasText: "Erledigt" }).click();
  await ruhe(b);
  pruefe(await app(b, "const x = " + A.slice(7) + ".hinweise[0]; return !!x.aufgehoben && x.aufgehoben.wer === 'Michael Berger';", "Teeküche"), "Hinweis aufgehoben (mit Zeit und Person)");
  pruefe((await b.locator(".seite > .stand .stand-band").count()) === 1, "Band zeigt nur noch den geltenden Hinweis");
  // freie Aufgabe ohne Projekt
  await app(b, "a.gehe('start');");
  await ruhe(b);
  const ak = b.locator(".aufgaben-karte");
  await ak.locator("button", { hasText: "Aufgabe" }).click();
  await ruhe(b);
  pruefe(await app(b, "return a.dialog?.art === 'aufgabe' && a.dialog.daten.person === 'Michael Berger' && a.dialog.daten.projektId === '';"), "Neue Aufgabe: Standard „ich“, ohne Projekt");
  await b.locator(".dialog textarea").fill("Muster bei Klöpfer abholen");
  await b.locator(".dialog select").first().selectOption({ label: "Felix Wagner" });
  await b.locator(".dialog .chip", { hasText: "Morgen" }).click();
  await bild(b, "6-pc-aufgabe-dialog");
  await b.locator(".dialog .btn.primary").click();
  await ruhe(b);
  const auf = await app(b, "return JSON.parse(JSON.stringify(a.db.aufgaben.find(x => x.text.startsWith('Muster bei')) || null));");
  pruefe(auf && auf.art === "aufgabe" && auf.person === "Felix Wagner" && auf.frist === "2026-12-29" && !auf.projektId && auf.vonId === "b2", "Aufgabe gespeichert: Felix, morgen, ohne Projekt");
  pruefe(!(await ak.locator(".todo", { hasText: "Muster bei Klöpfer" }).count()), "Büro „Meine“: Aufgabe von Felix steht nicht da");
  await ak.locator(".umschalter button", { hasText: "Alle Personen" }).click();
  await ruhe(b);
  const az = ak.locator(".todo", { hasText: "Muster bei Klöpfer" });
  pruefe(await az.isVisible() && /Felix Wagner/.test(await az.innerText()), "Büro „Alle Personen“: Aufgabe mit Zuweisung sichtbar");
  pruefe(/Tür rechts oben/.test(await ak.innerText()), "Mangel aus der Abnahme steht weiter in der Karte");
  await app(b, "a.gehe('projekt', arg, 'abnahme');", await app(b, A + ".id;", "Einbauschrank"));
  await ruhe(b);
  pruefe(await app(b, "const p = " + A.slice(7) + "; return a.maengelVon(p).length === 1 && a.aufgabenVon(p).length > 1;", "Einbauschrank"), "Reiter Abnahme führt nur Mängel, nicht die Checklistenpunkte");
  await app(b, "a.sucheText = 'klöpfer'; a.gehe('suche');");
  await ruhe(b);
  pruefe(await app(b, "return a.sucheErgebnis().some(g => g.treffer.some(t => t.typ === 'Aufgabe' && t.titel.startsWith('Muster bei')));"), "Suche findet die Aufgabe");
  await zu(b);

  console.log("5. Handy, Werkstatt: Aufgabe sehen und mit einem Tipp erledigen");
  h = await handy(ctx, profil, 60);
  const akH = h.locator(".aufgaben-karte");
  const meine = akH.locator(".todo", { hasText: "Muster bei Klöpfer" });
  await meine.scrollIntoViewIfNeeded();
  pruefe(await meine.isVisible(), "Felix sieht seine Aufgabe auf „Heute“");
  pruefe(!(await akH.locator(".umschalter").isVisible()), "Werkstatt hat keinen Umschalter „Alle Personen“");
  await bild(h, "7-handy-aufgaben");
  await meine.locator(".haken").click();
  await ruhe(h);
  pruefe(await app(h, "const x = a.db.aufgaben.find(x => x.text.startsWith('Muster bei')); return x.erledigt && x.erledigtAm === '2026-12-28' && x.erledigtVon === 'Felix Wagner';"), "Mit einem Tipp erledigt");
  pruefe(/Erledigt \(1\)/.test(await akH.locator(".erledigt-klappe summary").innerText()), "Erledigte bleiben eingeklappt sichtbar: „Erledigt (1)“");
  pruefe(!(await akH.locator(".liste").first().locator(".todo", { hasText: "Muster bei Klöpfer" }).count()), "… und stehen nicht mehr bei den offenen");
  await zu(h);

  console.log("6. PC, Büro: Checkliste beim Statuswechsel genau einmal; Abschluss-Rückfrage");
  b = await pc(ctx, profil, 80);
  const et = await app(b, A + ".id;", "Empfangstheke");
  await app(b, "a.gehe('projekt', arg, 'akte');", et);
  await ruhe(b);
  const cl = "return a.db.aufgaben.filter(x => x.projektId === arg && x.checkliste === 'cl-auftrag').length;";
  pruefe((await app(b, cl, et)) === 0, "Projekt im Angebot: noch keine Checkliste");
  const phase = (name) => b.locator(".phasen .phase", { hasText: name });
  await phase("Auftrag").click();
  await ruhe(b);
  pruefe((await app(b, cl, et)) === 3, "Wechsel auf „Auftrag“: Checkliste „Auftrag starten“ mit 3 Punkten");
  await phase("Angebot").click(); await ruhe(b);
  await phase("Auftrag").click(); await ruhe(b);
  pruefe((await app(b, cl, et)) === 3, "Hin- und Herschalten: Checkliste bleibt einmal da");
  const cKarte = b.locator(".checkliste", { hasText: "Auftrag starten" }).first();
  pruefe(/0 von 3/.test(await cKarte.innerText()), "Akte: Fortschritt „0 von 3“");
  await cKarte.locator(".haken").first().click();
  await ruhe(b);
  pruefe(/1 von 3/.test(await cKarte.innerText()), "Abhaken: „1 von 3“");
  // von Hand hinzufügen
  await b.locator("select[aria-label='Checkliste hinzufügen']").selectOption({ label: "Montage vorbereiten" });
  await ruhe(b);
  pruefe((await app(b, "return a.db.aufgaben.filter(x => x.projektId === arg && x.checkliste === 'cl-montage').length;", et)) === 5, "„Checkliste hinzufügen“ von Hand: Montage vorbereiten mit 5 Punkten");
  await phase("Montage").click(); await ruhe(b);
  pruefe((await app(b, "return a.db.aufgaben.filter(x => x.projektId === arg && x.checkliste === 'cl-montage').length;", et)) === 5, "Später Status „Montage“: nicht doppelt");
  await bild(b, "8-pc-akte-checklisten");
  await phase("Abgeschlossen").click();
  await ruhe(b);
  pruefe(await app(b, "return a.dialog?.art === 'abschluss' && a.dialog.offen.length >= 2 && a.projekt.status === 'Montage';"), "„Abgeschlossen“: Rückfrage mit Liste, Status noch unverändert");
  const liste = await b.locator(".abschluss-liste li").allInnerTexts();
  pruefe(liste.some((t) => /Aufgabe offen: Werkstattzeichnung fertig/.test(t)), "Liste nennt offene Aufgaben – " + liste.slice(0, 3).join(" | "));
  await bild(b, "9-pc-abschluss-rueckfrage");
  await b.locator(".dialog button", { hasText: "Abbrechen" }).click();
  await ruhe(b);
  pruefe(await app(b, "return !a.dialog && a.projekt.status === 'Montage';"), "Abbrechen: Projekt bleibt in „Montage“");
  await phase("Abgeschlossen").click();
  await ruhe(b);
  await b.locator(".dialog button", { hasText: "Trotzdem abschließen" }).click();
  await ruhe(b);
  pruefe(await app(b, "return !a.dialog && a.projekt.status === 'Abgeschlossen';"), "„Trotzdem abschließen“: Projekt ist abgeschlossen");

  console.log("7. Einstellungen › Checklisten");
  await app(b, "a.einstTab = 'checklisten'; a.gehe('einstellungen');");
  await ruhe(b);
  pruefe((await b.locator(".checkliste-vorlage").count()) === 2, "Zwei Vorlagen als Vorschlag");
  await b.locator(".checkliste-vorlage").first().locator("button", { hasText: "Punkt" }).click();
  await ruhe(b);
  await b.locator(".checkliste-vorlage").first().locator("input[aria-label='Punkt']").last().fill("Farbmuster freigegeben");
  await ruhe(b);
  pruefe(await app(b, "return a.db.checklisten[0].punkte.length === 4 && a.db.checklisten[0].punkte[3].text === 'Farbmuster freigegeben';"), "Punkt in der Vorlage ergänzt");
  await bild(b, "10-pc-einstellungen-checklisten");
  await zu(b);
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
