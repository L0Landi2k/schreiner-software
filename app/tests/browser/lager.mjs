// Browser-Test Lager (Playwright, Chromium). Aufruf: node app/tests/browser/lager.mjs
// Zwei Aufträge teilen sich eine Lagerware: Reservierung, frei verfügbar und Bestellvorschlag; die Werkstatt entnimmt
// am Handy (390 px) in Teilen, den Rest, Zusatz-Material, gibt zurück und bucht per Scan (Eingabe statt Kamera: die
// Kamera lässt sich hier nicht prüfen); Lagerbuch, Korrektur mit Grund, Inventur mit Differenz, Nachkalkulation mit
// Ist-Material, doppelter Lieferschein ohne Nummer, Etiketten mit QR.
// Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots nach $SCREENSHOTS (Standard /tmp/lager).
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/lager";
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

const fehler = [], konsole = [], fragen = [];
let antwort = true; // Antwort auf Rückfragen (confirm)
function pruefe(bedingung, text) {
  if (bedingung) console.log("  ok  " + text);
  else { console.log("  FEHLER  " + text); fehler.push(text); }
}
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", deviceScaleFactor: SKALA, timezoneId: "Europe/Berlin", locale: "de-DE", acceptDownloads: true });
await ctx.route(/^https:\/\//, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" }));
const page = await ctx.newPage();
page.on("console", (m) => {
  if (m.type() !== "error") return;
  const url = m.location()?.url || "";
  if (/Failed to load resource/.test(m.text()) && /\/api\/v1\/ich$/.test(url)) return;
  konsole.push(`${m.text()} ${url}`);
});
page.on("pageerror", (e) => konsole.push(e.message));
page.on("dialog", (d) => { fragen.push(d.message()); return antwort ? d.accept() : d.dismiss(); });
const app = (f, arg) => page.evaluate(([f, arg]) => new Function("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
async function klick(name, exakt = false, wurzel = page) {
  const l = wurzel.getByRole("button", { name, exact: exakt });
  for (let i = 0, n = await l.count(); i < n; i++) if (await l.nth(i).isVisible()) { await l.nth(i).click(); await page.waitForTimeout(250); return; }
  throw new Error("Knopf nicht sichtbar: " + name);
}
async function bild(name) { await app("a.meldung = '';"); await page.waitForTimeout(400); await page.screenshot({ path: `${BILDER}/${name}.png` }); }
const gehe = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(350); };
const zeile = (id) => page.locator(`.dialog [data-lg="${id}"]`);
const mat = (id) => app("const m = a.db.materialien.find(x => x.id === arg); return { bestand: m.bestand, pruefen: !!m.bestandPruefen, lage: (({ bestand, reserviert, frei, unterwegs, knapp }) => ({ bestand, reserviert, frei, unterwegs, knapp }))(a.lgLage(m)) }", id);

try {
  await page.goto(`${BASIS}/index.html?demo=1&profil=lager${Date.now()}`);
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo);
  await page.waitForTimeout(600);
  await app("a.dialog = null; a.assistent = null; a.tour = null;");

  console.log("1. Zwei Aufträge, eine Lagerware: reserviert, frei verfügbar, Bestellvorschlag");
  await app(`
    const M = (id, name, extra) => ({ id, name, art: "Beschlag", einheit: "Stk", preis: 12.5, verschnitt: 0, lieferant: "wuerth", artnr: "", formatL: 0, formatB: 0, bestand: 0, mindest: 0, lager: true, ...extra });
    a.db.materialien.push(M("lg-platte", "Testplatte Eiche 19 mm", { artnr: "TP-19", ean: "4001234567890" }), M("lg-schraube", "Spanplattenschraube 4 x 40", { artnr: "SCHR-4x40", preis: 0.05 }));
    a.buchen(a.material("lg-platte"), 10, "Anfangsbestand", { art: "korrektur" });
    a.buchen(a.material("lg-schraube"), 100, "Anfangsbestand", { art: "korrektur" });
    for (const [titel, tag] of [["Regal Probe A", "2026-01-10"], ["Regal Probe B", "2026-01-12"]]) {
      const p = a.projektAnlegen(titel);
      p.positionen.push({ id: "pos" + p.id, titel, beschreibung: "", stueck: 1, preisManuell: 900, eingabe: null, zeilen: [{ id: "z" + p.id, typ: "material", ref: "lg-platte", menge: 6 }] });
      p.angebotInfo = { ergebnis: "angenommen", angenommen: tag };
    }
  `);
  const ids = await app("return { a: a.db.projekte.find(p => p.titel === 'Regal Probe A').id, b: a.db.projekte.find(p => p.titel === 'Regal Probe B').id }");
  let m = await mat("lg-platte");
  pruefe(m.lage.bestand === 10 && m.lage.reserviert === 0 && m.lage.frei === 10, "Vor dem Auftrag ist nichts reserviert");
  await app("a.statusSetzen(a.lgProjekt(arg), a.db.status[2])", ids.a);
  m = await mat("lg-platte");
  pruefe(m.lage.reserviert === 6 && m.lage.frei === 4, "Auftrag A reserviert 6 von 10, frei verfügbar 4");
  await app("a.statusSetzen(a.lgProjekt(arg), a.db.status[2])", ids.b);
  const standB = await app("const s = a.lieferstand(a.lgProjekt(arg)).find(x => x.material.id === 'lg-platte'); return { ausLager: s.ausLager, bestellen: s.bestellen, status: s.status }", ids.b);
  pruefe(standB.ausLager === 4 && standB.bestellen === 2 && standB.status === "offen", "Auftrag B sieht nur die freien 4 und muss 2 bestellen – " + JSON.stringify(standB));
  const vor = await app("return a.bestellVorschlag().flatMap(g => g.zeilen).filter(z => z.material.id === 'lg-platte').map(z => ({ menge: z.menge, projekte: z.projekte.map(x => x.titel) }))");
  pruefe(vor.length === 1 && vor[0].menge === 2 && vor[0].projekte.join() === "Regal Probe B", "Bestellvorschlag: 2 Stück, nur für Auftrag B – " + JSON.stringify(vor));
  await gehe("#/lager");
  await page.locator(".suchfeld input").first().fill("Testplatte");
  await page.waitForTimeout(300);
  const reihe = (await page.locator("main table.tabelle tbody tr").first().innerText()).replace(/\s+/g, " ");
  pruefe(/10 Stk/.test(reihe) && /0 Stk/.test(reihe), "Lagerseite zeigt Bestand 10 und frei 0 – " + reihe);
  await bild("pc-lager-reserviert");
  await gehe(`#/projekt/${ids.b}/material`);
  pruefe((await page.locator("main .naechster b").first().innerText()).trim() === "Material bestellen", "Nächster Schritt für B: Material bestellen");
  await klick("Bestellungen anlegen");
  m = await mat("lg-platte");
  pruefe(m.lage.unterwegs === 2, "Bestellt: 2 Stück unterwegs");
  pruefe(await app("return !a.bestellVorschlag().flatMap(g => g.zeilen).some(z => z.material.id === 'lg-platte') && a.zuBestellen(a.lgProjekt(arg)) === 0", ids.b), "Nichts wird doppelt nachbestellt");
  await bild("pc-projekt-material");

  console.log("2. Werkstatt am Handy: Teilentnahme, Rest, Zusatz, Rückgabe");
  await app("a.statusSetzen(a.lgProjekt(arg), a.db.status[3]); a.geraet.benutzerId = a.db.benutzer.find(b => a.rolle(b)?.preise === false)?.id || a.geraet.benutzerId; a.ansichtWerkstatt();", ids.a);
  await page.setViewportSize({ width: 390, height: 844 });
  await gehe("#/start");
  pruefe(await app("return a.werkstatt()"), "Werkstatt-Ansicht ohne Preise");
  const karte = page.locator(".card.tagesplan").filter({ hasText: "Regal Probe A" });
  for (let i = 0; i < 50 && !(await karte.isVisible()) && !(await page.locator(".tp-weitere-knopf").isVisible()); i++) await page.waitForTimeout(100); // Tagesplan fertig aufbauen lassen
  if (!(await karte.isVisible()) && await page.locator(".tp-weitere-knopf").isVisible()) await page.locator(".tp-weitere-knopf").click(); // am Handy: weitere Aufträge aufklappen
  await karte.locator(".tp-mehr").waitFor({ timeout: 3000 }).catch(() => {});
  if (await karte.locator(".tp-mehr").isVisible().catch(() => false) && !(await karte.locator(".tp-details").isVisible())) { await karte.locator(".tp-mehr").click(); await karte.locator(".tp-details").waitFor(); } // Details der Karte aufklappen
  if (!(await karte.getByRole("button", { name: "Material entnehmen" }).isVisible())) await karte.locator(".tp-mehr").click(); // am Handy unter „Mehr“
  await karte.getByRole("button", { name: "Material entnehmen" }).click(); await page.waitForTimeout(300);
  pruefe(/Soll 6 · entnommen 0 · Lager 10 Stk/.test(await zeile("lg-platte").innerText()), "Fenster zeigt Soll, entnommen und Lagerbestand");
  await zeile("lg-platte").getByRole("button", { name: "mehr" }).click(); await zeile("lg-platte").getByRole("button", { name: "mehr" }).click();
  const knopf = await zeile("lg-platte").getByRole("button", { name: "mehr" }).boundingBox();
  pruefe(knopf.width >= 44 && knopf.height >= 44, "Plus-Taste ist groß genug für den Daumen (" + Math.round(knopf.width) + " px)");
  await bild("handy-entnahme");
  await klick("Entnehmen (1)");
  let st = await app("const p = a.lgProjekt(arg); return { entnahme: p.entnahme, bestand: a.material('lg-platte').bestand, buch: a.db.lagerbuch.find((b) => b.materialId === 'lg-platte'), verlauf: p.verlauf[0] }", ids.a); // nicht [0]: im Demo bucht der Posteingang nebenher Lieferscheine
  pruefe(st.entnahme["lg-platte"] === 2 && st.bestand === 8, "2 Stück entnommen, Bestand 8");
  pruefe(st.buch.art === "entnahme" && st.buch.menge === -2 && st.buch.bestand === 8 && st.buch.projektId === ids.a && !!st.buch.wer && !("preis" in st.buch), "Lagerbuch: wer, Projekt, Menge, Bestand danach, kein Preis – " + JSON.stringify(st.buch));
  pruefe(/Aus dem Lager entnommen: 2 Stk Testplatte/.test(st.verlauf.text) && !st.verlauf.nurBuero && !st.verlauf.text.includes("€"), "Verlauf am Projekt ohne Beträge: " + st.verlauf.text);
  m = await mat("lg-platte");
  pruefe(m.lage.reserviert === 8 && m.lage.frei === 0, "Nach der Teilentnahme: A hält noch 4, B 4 – frei 0");
  await karte.getByRole("button", { name: "Material entnehmen" }).click(); await page.waitForTimeout(300);
  await zeile("lg-platte").getByRole("button", { name: "Rest 4" }).click();
  await klick("Entnehmen (1)");
  st = await app("const p = a.lgProjekt(arg); return { entnahme: p.entnahme, bestand: a.material('lg-platte').bestand, status: a.lieferstand(p)[0].status }", ids.a);
  pruefe(st.entnahme["lg-platte"] === 6 && st.bestand === 4 && st.status === "entnommen", "Rest entnommen: 6 von 6, Bestand 4, Status „aus Lager genommen“");
  // Zusatz-Material über die Suche
  await karte.getByRole("button", { name: "Material entnehmen" }).click(); await page.waitForTimeout(300);
  await page.locator(".dialog input[type=search]").fill("Spanplattenschr"); await page.waitForTimeout(250);
  await page.locator(".dialog .liste-zeile", { hasText: "Spanplattenschraube" }).click(); await page.waitForTimeout(200);
  await zeile("lg-schraube").locator("input").fill("20"); await zeile("lg-schraube").locator("input").dispatchEvent("change");
  await bild("handy-entnahme-zusatz");
  await klick("Entnehmen (1)");
  st = await app("const p = a.lgProjekt(arg); return { entnahme: p.entnahme, bestand: a.material('lg-schraube').bestand, bedarf: a.bedarf(p).length }", ids.a);
  pruefe(st.entnahme["lg-schraube"] === 20 && st.bestand === 80 && st.bedarf === 1, "Zusatz-Material (Schrauben) entnommen, ohne die Kalkulation zu ändern");
  // Rückgabe mit Grund
  await karte.getByRole("button", { name: "Material entnehmen" }).click(); await page.waitForTimeout(300);
  await page.getByRole("radio", { name: "Zurück ins Lager" }).check();
  await zeile("lg-platte").getByRole("button", { name: "mehr" }).click();
  await klick("Zurückbuchen (1)");
  pruefe(await app("return a.dialog?.art === 'lgEntnahme'"), "Rückgabe ohne Grund wird nicht gebucht");
  await page.locator(".dialog .feld", { hasText: "Grund" }).locator("input").fill("Rest übrig");
  await klick("Zurückbuchen (1)");
  await page.waitForFunction(() => !Alpine.$data(document.body).dialog, null, { timeout: 3000 }).catch(() => {}); // Buchung abwarten
  st = await app("const p = a.lgProjekt(arg); return { entnahme: p.entnahme, bestand: a.material('lg-platte').bestand, buch: a.db.lagerbuch.find((b) => b.materialId === 'lg-platte'), verlauf: p.verlauf[0].text }", ids.a); // nicht [0]: im Demo bucht der Posteingang nebenher Lieferscheine
  pruefe(st.entnahme["lg-platte"] === 5 && st.bestand === 5 && st.buch.art === "rueckgabe" && st.buch.menge === 1 && /Rest übrig/.test(st.buch.grund), "Rückgabe: 1 Stück zurück, Bestand 5, Grund im Lagerbuch");
  pruefe(await app("return a.zuBestellen(a.lgProjekt(arg)) === 0 || a.lieferstand(a.lgProjekt(arg))[0].ausLager > 0", ids.a), "Zurückgegebenes liegt wieder für den Auftrag bereit, nichts wird bestellt");

  console.log("3. Scan (Eingabe statt Kamera) und Entnahme über den Bestand hinaus");
  await gehe("#/lager");
  await klick("Scannen");
  pruefe(await page.locator(".lg-scan input").isVisible(), "Scan-Fenster mit Eingabefeld (Rückfall ohne Kamera)");
  await page.locator(".lg-scan input").fill("0000");
  await klick("Suchen");
  pruefe(/Kein Material/.test(await page.locator(".lg-scan .hinweis-zeile").innerText()), "Unbekannter Code: klare Meldung");
  await bild("handy-scan");
  await page.locator(".lg-scan input").fill("4001234567890");
  await klick("Suchen");
  pruefe(await app("return a.dialog?.art === 'lgSchnell' && a.dialog.materialId === 'lg-platte' && !a.lgScan"), "EAN gefunden: Material mit Mengenfeld");
  pruefe(await app("return a.dialog.projektId === arg", ids.a), "Zuletzt gewählter Auftrag ist vorbelegt");
  await app("a.dialog = null");
  await klick("Scannen");
  await page.locator(".lg-scan input").fill("schr 4x40");
  await klick("Suchen");
  pruefe(await app("return a.dialog?.materialId === 'lg-schraube'"), "Artikelnummer gefunden (ohne Trennzeichen)");
  await page.locator(".dialog .lg-menge input").fill("200");
  await klick("Entnehmen", true);
  pruefe(await app("return a.dialog?.warnung === true && a.material('lg-schraube').bestand === 80"), "Mehr als im Bestand: Warnung, noch nichts gebucht");
  await bild("handy-warnung");
  await klick("Trotzdem buchen");
  m = await mat("lg-schraube");
  pruefe(m.bestand === 0 && m.pruefen, "Trotzdem gebucht: Bestand 0 und Vermerk „Bestand prüfen“");
  await gehe("#/lager");
  await bild("handy-lager");
  await page.emulateMedia({ colorScheme: "dark" });
  await bild("handy-lager-dunkel");
  await karteOeffnen();
  await bild("handy-entnahme-dunkel");
  await app("a.dialog = null");
  await page.emulateMedia({ colorScheme: "light" });
  pruefe((await page.locator("main").innerText()).indexOf("€") < 0, "Werkstatt sieht im Lager keine Preise");

  console.log("4. Büro: Bewegungen, Korrektur nur mit Grund");
  await page.setViewportSize({ width: 1440, height: 900 });
  await app("a.geraet.benutzerId = 'b2'; a.geraet.ansicht = 'buero'; a.geraetSpeichern(); a.route();");
  pruefe(!(await app("return a.werkstatt()")), "Zurück im Büro");
  await gehe("#/lager");
  await page.locator("main .tabs .tab", { hasText: "Bewegungen" }).click(); await page.waitForTimeout(300);
  await page.locator(".lg-filter .feld", { hasText: "Projekt" }).locator("select").selectOption({ value: ids.a });
  await page.waitForTimeout(250);
  let zeilen = await page.locator("main table.lg-buch tbody tr").allInnerTexts();
  pruefe(zeilen.length === 5 && zeilen.filter((z) => /Entnahme/.test(z)).length === 4 && zeilen.filter((z) => /Rückgabe/.test(z)).length === 1, "Bewegungen für Auftrag A: 4 Entnahmen, 1 Rückgabe – " + zeilen.length);
  await page.locator(".lg-filter .feld", { hasText: "Art" }).locator("select").selectOption("rueckgabe"); await page.waitForTimeout(250);
  zeilen = await page.locator("main table.lg-buch tbody tr").allInnerTexts();
  pruefe(zeilen.length === 1 && /\+1 Stk/.test(zeilen[0].replace(/\s+/g, " ")) && /Regal Probe A/.test(zeilen[0]), "Filter nach Art: nur die Rückgabe mit Menge und Projekt");
  await page.locator(".lg-filter .feld", { hasText: "Art" }).locator("select").selectOption(""); await page.locator(".lg-filter .feld", { hasText: "Projekt" }).locator("select").selectOption("");
  await bild("pc-bewegungen");
  await page.locator("main .tabs .tab", { hasText: "Bestand" }).click();
  await page.locator(".suchfeld input").first().fill("Spanplattenschraube"); await page.waitForTimeout(300);
  pruefe(/Bestand prüfen/.test(await page.locator("main table.tabelle tbody tr").first().innerText()), "Liste zeigt „Bestand prüfen“");
  await klick("Lager: Spanplattenschraube 4 x 40");
  pruefe(/mehr gebucht, als im Bestand war/.test(await page.locator(".dialog .hinweis-zeile").first().innerText()), "Material-Fenster nennt den Grund des Vermerks");
  await klick("Bestand korrigieren");
  await page.getByLabel("Richtiger Bestand").fill("75");
  await klick("Korrektur buchen");
  pruefe(await app("return a.material('lg-schraube').bestand === 0"), "Korrektur ohne Grund wird nicht gebucht");
  await page.getByLabel("Grund der Korrektur").fill("nachgezählt");
  await klick("Korrektur buchen");
  st = await app("return { m: a.material('lg-schraube'), buch: a.db.lagerbuch.find((b) => b.materialId === 'lg-schraube') }");
  pruefe(st.m.bestand === 75 && !st.m.bestandPruefen && st.buch.art === "korrektur" && /nachgezählt/.test(st.buch.grund) && st.buch.bestand === 75, "Korrektur mit Grund: Bestand 75, Vermerk weg, im Lagerbuch");
  await bild("pc-material-bewegungen");
  await klick("Fertig", true);

  console.log("5. Inventur mit Differenz");
  await page.locator(".suchfeld input").first().fill("");
  await page.locator("main .tabs .tab", { hasText: "Inventur" }).click(); await page.waitForTimeout(250);
  await klick("Inventur starten");
  const inv = (id) => page.locator(`[data-inv="${id}"]`);
  await inv("lg-platte").locator("input").fill("4"); await inv("lg-platte").locator("input").dispatchEvent("change");
  await inv("lg-schraube").getByRole("button", { name: "stimmt" }).click();
  // per Scan zur Zeile (Eingabe-Rückfall)
  await klick("Scannen");
  await page.locator(".lg-scan input").fill("M:band");
  await klick("Suchen"); await page.waitForTimeout(300);
  pruefe(await page.evaluate(() => document.activeElement?.closest("[data-inv]")?.dataset.inv === "band"), "Scan in der Inventur springt zur Zählzeile");
  const bandVorher = await app("return a.material('band').bestand");
  await inv("band").locator("input").fill(String(bandVorher)); await inv("band").locator("input").dispatchEvent("change");
  pruefe(await app("const s = a.lgInvStand(); return s.gezaehlt === 3 && s.gesamt > 3"), "Fortschritt: 3 gezählt, Rest offen (unterbrechbar)");
  await bild("pc-inventur");
  // Entnahme nach dem Zählen darf die Differenz nicht verfälschen
  await app("a.lgEntnahmeBuchen(a.lgProjekt(arg), [{ material: a.material('lg-platte'), menge: 1 }])", ids.b);
  await page.reload(); await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.inventuren?.length);
  await page.waitForTimeout(500); await app("a.dialog = null; a.assistent = null; a.tour = null; a.lg.ansicht = 'inventur'"); await gehe("#/lager");
  pruefe(await app("const i = a.lgInv(); return !!i && Object.keys(i.gezaehlt).length === 3"), "Nach dem Neuladen läuft die Inventur weiter");
  await klick("Abschließen");
  const diff = (await page.locator(".dialog table tbody tr").allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
  pruefe(diff.length === 1 && /Testplatte/.test(diff[0]) && /-1/.test(diff[0]) && /12,50/.test(diff[0]), "Abschluss zeigt eine Differenz (−1) mit Wert fürs Büro – " + diff.join(" | "));
  await bild("pc-inventur-abschluss");
  await klick("Differenzen buchen und abschließen");
  st = await app("const i = a.db.inventuren.at(-1); return { status: i.status, ergebnis: i.ergebnis.length, bestand: a.material('lg-platte').bestand, buch: a.db.lagerbuch.find((b) => b.materialId === 'lg-platte') }");
  pruefe(st.status === "abgeschlossen" && st.ergebnis === 3 && st.bestand === 3 && st.buch.art === "inventur" && st.buch.menge === -1, "Differenz als „Inventur“ gebucht: Bestand 5 − 1 (Entnahme danach) − 1 (Differenz) = 3");
  const laden = page.waitForEvent("download");
  await klick("CSV");
  const csv = await (await laden).path().then((p) => readFile(p, "utf8"));
  pruefe(/Testplatte Eiche 19 mm";"Beschlag";"Stk";"5";"4";"-1"/.test(csv) && /Wert der Differenz/.test(csv), "Protokoll als CSV mit Buchbestand, gezählt, Differenz");
  await klick("Protokoll drucken");
  pruefe(/Inventurprotokoll/.test(await page.locator(".papier h1").innerText()) && (await page.locator(".papier .brief-tabelle tbody tr").count()) === 3, "Protokoll druckbar: drei gezählte Materialien");
  await bild("pc-inventur-protokoll");
  await klick("Zurück");

  console.log("6. Nachkalkulation mit Ist-Material");
  await gehe(`#/projekt/${ids.a}/nachkalkulation`);
  const nk = (await page.locator("main .card", { hasText: "Material Soll / Ist" }).locator("tbody tr").allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
  pruefe(nk.length === 2 && /Testplatte.*6 Stk 5 Stk/.test(nk[0]) && /Spanplattenschraube.*nicht kalkuliert/.test(nk[1]), "Soll/Ist je Material: Platte 6 → 5, Schrauben als Zusatz – " + nk.join(" | "));
  const n = await app("const n = a.nachkalk(a.lgProjekt(arg)); return { ist: n.materialIst, erfasst: n.materialErfasst }", ids.a);
  pruefe(n.erfasst && Math.abs(n.ist - (5 * 12.5 + 220 * 0.05)) < 0.011, "Ist-Material = Entnahmen zum Einkaufspreis (inkl. Zusatz, Rückgabe abgezogen): " + n.ist);
  await bild("pc-nachkalkulation");

  console.log("7. Lieferschein ohne Nummer zweimal: Rückfrage statt Doppelbuchung");
  const text = "Würth\\nLieferschein   Datum 03.02.2026\\nPos Artikel Menge\\n1  TP-19  Testplatte Eiche 19 mm   2 Stk";
  const vorher = await app("return a.material('lg-platte').bestand");
  const erster = await app(`const l = a.lieferscheinAusText("${text}", { quelle: "Text" }); if (l && l.status === "offen") a.lieferscheinBuchen(l, true); return l ? { status: l.status, nummer: l.nummer, zeilen: l.zeilen.length } : null`);
  pruefe(erster && erster.status === "zugeordnet" && !erster.nummer, "Erster Lieferschein ohne Nummer gebucht – " + JSON.stringify(erster));
  pruefe(await app("return a.material('lg-platte').bestand === arg + 2", vorher), "Zugang im Bestand");
  const zweiter = await app(`const l = a.lieferscheinAusText("${text}", { quelle: "Foto" }); return l ? { id: l.id, status: l.status, doppeltVon: !!l.doppeltVon } : null`);
  pruefe(zweiter && zweiter.status === "offen" && zweiter.doppeltVon && await app("return a.material('lg-platte').bestand === arg + 2", vorher), "Derselbe Lieferschein noch einmal: nicht gebucht, als doppelt vermerkt");
  await app("a.lieferscheinOeffnen(a.db.lieferscheine.find(l => l.id === arg))", zweiter.id);
  await page.waitForTimeout(300);
  pruefe(/wahrscheinlich schon erfasst/.test(await page.locator(".dialog .hinweis-zeile").first().innerText()), "Fenster weist auf den doppelten Lieferschein hin");
  await bild("pc-lieferschein-doppelt");
  antwort = false; fragen.length = 0;
  await klick("Zuordnen und buchen");
  pruefe(fragen.length === 1 && /schon gebucht/.test(fragen[0]), "Rückfrage vor dem Buchen: " + (fragen[0] || ""));
  pruefe(await app("return a.material('lg-platte').bestand === arg + 2 && a.db.lieferscheine.find(l => l.status === 'offen') !== undefined", vorher), "Verneint: nichts doppelt gebucht");
  antwort = true;

  console.log("8. Etiketten mit QR");
  await gehe("#/lager");
  await page.locator("main .tabs .tab", { hasText: "Bestand" }).click();
  await page.locator(".suchfeld input").first().fill("Testplatte"); await page.waitForTimeout(300);
  await klick("Etiketten drucken");
  const etikett = await page.evaluate(() => { const e = document.querySelectorAll(".papier.etiketten .etikett"); return { zahl: e.length, pfad: e[0]?.querySelector("path")?.getAttribute("d").length || 0, name: e[0]?.querySelector("b")?.textContent, box: e[0]?.querySelector("svg")?.getAttribute("viewBox") }; });
  pruefe(etikett.zahl === 1 && etikett.pfad > 500 && etikett.name === "Testplatte Eiche 19 mm" && etikett.box === "0 0 25 25", "Etikett mit QR (21 × 21 Felder plus Rand) und Name – " + JSON.stringify(etikett));
  await bild("pc-etiketten");
  await klick("Zurück");
  await app("a.lgEtiketten(a.db.materialien.filter(m => m.lager))"); await page.waitForTimeout(300);
  await bild("pc-etiketten-bogen");
} catch (f) {
  console.log("ABBRUCH", f);
  fehler.push(String(f));
} finally {
  await browser.close();
  server.close();
}
async function karteOeffnen() {
  await gehe("#/start");
  const karte = page.locator(".card.tagesplan").filter({ hasText: "Regal Probe A" });
  for (let i = 0; i < 50 && !(await karte.isVisible()) && !(await page.locator(".tp-weitere-knopf").isVisible()); i++) await page.waitForTimeout(100); // Tagesplan fertig aufbauen lassen
  if (!(await karte.isVisible()) && await page.locator(".tp-weitere-knopf").isVisible()) await page.locator(".tp-weitere-knopf").click(); // am Handy: weitere Aufträge aufklappen
  await karte.locator(".tp-mehr").waitFor({ timeout: 3000 }).catch(() => {});
  if (await karte.locator(".tp-mehr").isVisible().catch(() => false) && !(await karte.locator(".tp-details").isVisible())) { await karte.locator(".tp-mehr").click(); await karte.locator(".tp-details").waitFor(); } // Details der Karte aufklappen
  if (!(await karte.getByRole("button", { name: "Material entnehmen" }).isVisible())) await karte.locator(".tp-mehr").click();
  await karte.getByRole("button", { name: "Material entnehmen" }).click();
  await page.waitForTimeout(300);
}
for (const k of konsole) { console.log("  KONSOLE  " + k); fehler.push(k); }
console.log(fehler.length ? `\n${fehler.length} Fehler` : "\nAlles in Ordnung.");
process.exit(fehler.length ? 1 : 0);
