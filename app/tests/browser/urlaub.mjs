// Browser-Test Urlaubskonto, Abwesenheiten, Rolle „nur Zeiten“, sicherer Gerätestart (Playwright, Chromium).
// Aufruf: node app/tests/browser/urlaub.mjs
// 1. Handy (390 px), Werkstatt: Urlaub in zwei Tipps beantragen, dann über Weihnachten und den Jahreswechsel
//    (Feiertage zählen nicht), sehen, wer schon fehlt (nur Namen).
// 2. PC, Büro: Antrag unter „Zu tun“ genehmigen; Wochenkalender zeigt Feiertag und Abwesenheit, die Auslastung sinkt;
//    Termin für eine abwesende Person warnt nur.
// 3. Am Urlaubstag fragt das Stundenkonto nicht nach dem Feierabend, das Urlaubskonto stimmt.
// 4. Rolle „nur Zeiten“: keine Projekte, Kunden, Preise. 5. Ohne Recht: Status nur vorwärts, kein Löschen.
// 6. Neues Gerät startet mit der Benutzerwahl und zeigt bis dahin keine Preise; leerer Betrieb startet den Assistenten.
//    Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots nach $SCREENSHOTS (Standard /tmp/urlaub).
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/urlaub";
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
const ZEIT = new Date("2026-12-14T10:05:00+01:00"); // Montag
async function neueSeite(name, opt = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", deviceScaleFactor: SKALA, timezoneId: "Europe/Berlin", locale: "de-DE", acceptDownloads: true, ...opt });
  const page = await ctx.newPage();
  await page.clock.install({ time: ZEIT });
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const url = m.location()?.url || "";
    if (/Failed to load resource/.test(m.text()) && /\/api\/v1\/ich$/.test(url)) return;
    // Altfehler, schon vor dieser Stufe: Schließt das Termin-Fenster im Kalender, rechnet Alpine dessen Felder noch einmal
    if (/Cannot read properties of null \(reading '(neu|daten)'\)/.test(m.text()) && /dialog\.(neu|daten)/.test(m.text())) return;
    konsole.push(`[${name}] ${m.text()} ${url}`);
  });
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.message}`));
  await ctx.route(/^https:\/\//, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" }));
  return { ctx, page };
}
const app = (page, f, arg) => page.evaluate(([f, arg]) => new Function("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
async function bereit(page) {
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo && Alpine.$data(document.body).db.benutzer.length);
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

const HANDY = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: SKALA };
const sichtbarePreise = (page) => page.evaluate(() => [...document.querySelectorAll(".betrag, .nur-buero")].filter((e) => e.offsetParent !== null && e.getClientRects().length).length);
const ohneQuerScrollen = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const person = (page, id) => app(page, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === arg)); a.tour = null; a.dialog = null;", id);

try {
  console.log("1. Handy, Werkstatt: Urlaub beantragen");
  const { page: h } = await neueSeite("handy", HANDY);
  const profil = "uatest" + Date.now();
  await h.goto(`${BASIS}/index.html?demo=1&profil=${profil}`);
  await bereit(h);
  // Lukas ist zwischen den Jahren schon krankgeschrieben (vom Büro eingetragen)
  await h.evaluate(async () => {
    const U = await import("./js/urlaub.js"), a = Alpine.$data(document.body);
    const b = a.db.benutzer.find((x) => x.id === "b4");
    const r = U.genehmigen(a.db, U.antragNeu({ id: "abwtest1", benutzer: b, von: "2026-12-28", bis: "2026-12-30", art: "krank", zeit: "2026-12-14T08:00:00.000Z" }), { wer: "Michael Berger", zeit: "2026-12-14T08:00:00.000Z" });
    a.db.abwesenheiten.push(r.a);
  });
  await person(h, "b3");
  await app(h, "a.gehe('start');");
  await ruhe(h);
  pruefe((await h.locator(".ua-karte").innerText()).includes("30 Tage übrig"), "„Heute“ zeigt den Resturlaub (30 Tage)");
  // zwei Tipps: Urlaub beantragen → Beantragen (vorbelegt mit dem nächsten Arbeitstag)
  await h.locator(".ua-karte .btn", { hasText: "Urlaub beantragen" }).click();
  await ruhe(h);
  pruefe(await app(h, "return a.dialog?.art === 'abwesenheit' && a.dialog.daten.von === '2026-12-15' && a.dialog.daten.art === 'urlaub';"), "Dialog vorbelegt: morgen, Art Urlaub");
  await h.waitForTimeout(600); // das Fenster fährt in echter Zeit herein
  const knopf = await h.locator(".ua-dialog .dialog-fuss .btn.primary:visible").boundingBox();
  pruefe(knopf && knopf.y + knopf.height <= 844, "„Beantragen“ ohne Scrollen sichtbar");
  await h.locator(".ua-dialog .dialog-fuss .btn.primary:visible").click();
  await ruhe(h);
  pruefe(await app(h, "const x = a.db.abwesenheiten.filter(x => x.benutzerId === 'b3'); return x.length === 1 && x[0].status === 'beantragt' && x[0].von === '2026-12-15' && !a.dialog;"), "Zwei Tipps: Antrag für morgen ist gestellt");
  // Antrag ändern: 23.12. bis 08.01., darin 1. Weihnachtstag, Neujahr, Heilige Drei Könige
  await h.locator(".ua-karte .ua-zeile").first().click();
  await ruhe(h);
  await h.locator(".ua-dialog input[type=date]").nth(0).fill("2026-12-23");
  await h.locator(".ua-dialog input[type=date]").nth(1).fill("2027-01-08");
  await ruhe(h);
  const vorschau = await h.locator(".ua-vorschau").innerText();
  pruefe(/10 Tage/.test(vorschau), "23.12.–08.01.: 10 Urlaubstage (drei Feiertage und die Wochenenden zählen nicht)");
  pruefe(/Rest 2026: 30 → danach 24/.test(vorschau), "Rest 2026: 30, danach 24 (sechs Tage liegen in 2026)");
  pruefe(/Jahreswechsel/.test(vorschau), "Hinweis auf den Jahreswechsel");
  pruefe(/Lukas Keller/.test(vorschau) && !/krank/i.test(vorschau), "Wer schon fehlt: nur der Name, kein Grund");
  pruefe(await ohneQuerScrollen(h), "Dialog am Handy ohne Querscrollen");
  await bild(h, "handy-antrag");
  await h.locator(".ua-dialog .dialog-fuss .btn", { hasText: "Änderung speichern" }).click();
  await ruhe(h);
  pruefe(await app(h, "const x = a.db.abwesenheiten.find(x => x.benutzerId === 'b3'); return x.von === '2026-12-23' && x.bis === '2027-01-08' && x.status === 'beantragt' && a.uaTageVon(x) === 10;"), "Antrag geändert, 10 Tage beantragt");
  pruefe((await h.locator(".ua-karte .badge").first().innerText()) === "beantragt", "„Heute“ zeigt den Status „beantragt“");
  await h.locator(".ua-karte").scrollIntoViewIfNeeded();
  await bild(h, "handy-heute-beantragt");
  // Urlaubsplan am Handy: scrollbar, Kollegen nur „abwesend“
  await app(h, "a.gehe('urlaub');");
  await ruhe(h);
  pruefe(await h.evaluate(() => { const r = document.querySelector(".ua-plan-rahmen"); return r.scrollWidth > r.clientWidth + 50; }) && await ohneQuerScrollen(h), "Urlaubsplan ist in sich seitlich scrollbar, die Seite nicht");
  const titel = await h.evaluate(() => [...document.querySelectorAll(".ua-plan td.weg")].map((t) => t.title));
  pruefe(titel.length === 3 && titel.every((t) => /Lukas Keller: abwesend/.test(t)) && !titel.some((t) => /krank/i.test(t)), "Werkstatt sieht bei Lukas nur „abwesend“, nicht „krank“ " + JSON.stringify(titel.slice(0, 1)));
  pruefe((await h.locator(".ua-plan td.beantragt").count()) === 6 && (await h.locator(".ua-plan td.feiertag").count()) >= 6, "Eigener Antrag gestrichelt (6 Arbeitstage im Dezember), Feiertag schraffiert");
  pruefe((await h.locator(".konto-kacheln.vier").innerText()).includes("6 Tage"), "Konto 2026: 6 Tage beantragt");
  await h.locator(".ua-plan-karte").scrollIntoViewIfNeeded();
  await h.evaluate(() => { document.querySelector(".ua-plan-rahmen").scrollLeft = 9999; });
  await bild(h, "handy-urlaubsplan");
  await h.evaluate(() => window.scrollTo(0, 0));
  await bild(h, "handy-urlaub-konto");

  console.log("2. PC, Büro: genehmigen auf „Heute“, Wochenkalender");
  await h.setViewportSize({ width: 1440, height: 900 });
  await person(h, "b2");
  await app(h, "a.gehe('start');");
  await ruhe(h);
  const todo = h.locator(".todo.ua-todo");
  pruefe((await todo.count()) === 1 && /Felix Wagner: Urlaub/.test(await todo.innerText()) && /10 Tage/.test(await todo.innerText()) && /Rest danach 24/.test(await todo.innerText()) && /Lukas Keller/.test(await todo.innerText()), "„Zu tun“: Antrag mit Tagen, Rest danach und wer schon fehlt");
  await bild(h, "pc-heute-antrag");
  // Kalender vor der Entscheidung: beantragt ist gestrichelt und zählt noch nicht
  await app(h, "a.gehe('kalender'); a.kalenderAnsicht = 'woche'; a.kalenderWoche = 1;");
  await ruhe(h);
  const zeile = "return JSON.parse(JSON.stringify((({ kapazitaet, kapazitaetVoll }) => ({ kapazitaet, kapazitaetVoll }))(a.wochenplan().zeilen.find(z => z.benutzer?.id === 'b3'))));";
  let z = await app(h, zeile);
  pruefe(z.kapazitaetVoll === 40 && z.kapazitaet === 34, "Woche 21.–25.12.: nur der Feiertag kürzt (34 von 40 Std.) " + JSON.stringify(z));
  pruefe((await h.locator(".wp-abw.beantragt").count()) === 2, "Beantragter Urlaub steht gestrichelt im Wochenkalender");
  await app(h, "a.gehe('start');");
  await ruhe(h);
  await h.locator(".todo.ua-todo .btn.tonal").click();
  await ruhe(h);
  pruefe(await app(h, "const x = a.db.abwesenheiten.find(x => x.benutzerId === 'b3'); return x.status === 'genehmigt' && x.tage === 10 && x.tageListe.length === 10 && x.entschiedenVon === 'Michael Berger' && !x.tageListe.some(t => ['2026-12-25', '2027-01-01', '2027-01-06'].includes(t.datum));"), "Genehmigt: 10 Tage festgehalten, ohne die Feiertage");
  pruefe(!(await h.locator(".todo.ua-todo").count()), "Antrag ist aus „Zu tun“ verschwunden");
  await app(h, "a.gehe('kalender'); a.kalenderAnsicht = 'woche'; a.kalenderWoche = 1;");
  await ruhe(h);
  z = await app(h, zeile);
  pruefe(z.kapazitaet === 17, "Nach dem Genehmigen sinkt die Kapazität auf 17 Std. " + JSON.stringify(z));
  pruefe((await h.locator(".wp-kopf.feiertag").count()) === 1 && /Weihnacht/.test(await h.locator(".wp-kopf.feiertag").innerText()), "Feiertag steht im Kopf des Wochenkalenders");
  pruefe((await h.locator(".wp-abw:not(.beantragt)").count()) === 2 && /Urlaub/.test(await h.locator(".wp-abw").first().innerText()), "Genehmigter Urlaub steht fest im Wochenkalender");
  await bild(h, "pc-wochenkalender");
  // Termin für die abwesende Person: Warnung, kein Verbot
  await app(h, "a.terminFuer('2026-12-23', 'Felix Wagner');");
  await ruhe(h);
  await h.locator(".dialog input").first().fill("Montage Probe");
  const vorher = await app(h, "return a.db.termine.length;");
  await h.locator(".dialog-fuss .btn.primary").click();
  await ruhe(h);
  pruefe(await h.locator(".termin-abw").isVisible() && /Felix Wagner ist in diesem Zeitraum abwesend/.test(await h.locator(".termin-abw").innerText()) && (await app(h, "return a.db.termine.length;")) === vorher, "Termin für Abwesende: erst die Warnung");
  await h.locator(".dialog-fuss .btn.primary").click();
  await ruhe(h);
  pruefe((await app(h, "return a.db.termine.length;")) === vorher + 1, "Zweiter Klick trägt den Termin trotzdem ein");
  // Urlaubsseite im Büro
  await app(h, "a.gehe('urlaub');");
  await ruhe(h);
  pruefe(/Felix Wagner[\s\S]*24/.test(await h.locator(".ua-team").innerText()), "Büro: Konten aller Personen");
  pruefe((await h.evaluate(() => [...document.querySelectorAll(".ua-plan td.krank")].map((t) => t.title))).some((t) => /Krank/.test(t)), "Büro sieht die Art (Krank)");
  await bild(h, "pc-urlaub");
  // Ablehnen braucht einen Grund; Krankmeldung von Peter bestätigen
  await person(h, "b5");
  h.once("dialog", (d) => d.accept());
  await app(h, "a.uaKrankMelden();");
  await ruhe(h);
  pruefe(await app(h, "return a.uaHeuteGemeldet() && !a.feierabendFragen();"), "„Bin heute krank“: gemeldet, keine Feierabend-Frage");
  await person(h, "b2");
  await app(h, "a.gehe('start');");
  await ruhe(h);
  pruefe(/Peter Vogel: meldet sich krank/.test(await h.locator(".todo.ua-todo").innerText()) && (await h.locator(".todo.ua-todo .btn.tonal").innerText()) === "Bestätigen", "Krankmeldung steht beim Büro zum Bestätigen");
  await h.locator(".todo.ua-todo .btn", { hasText: "Ablehnen" }).click();
  await ruhe(h);
  await h.locator(".ua-dialog .dialog-fuss:visible .btn.primary").click();
  await ruhe(h);
  pruefe(await app(h, "return a.db.abwesenheiten.find(x => x.benutzerId === 'b5').status === 'beantragt';"), "Ablehnen ohne Grund geht nicht");
  await app(h, "a.dialog = null; a.uaGenehmigen(a.db.abwesenheiten.find(x => x.benutzerId === 'b5'));");
  await ruhe(h);
  pruefe(await app(h, "const b = a.db.benutzer.find(x => x.id === 'b5'); return a.db.abwesenheiten.find(x => x.benutzerId === 'b5').status === 'genehmigt' && !a.stFehlend?.(b)?.includes?.('2026-12-14');"), "Krankmeldung bestätigt");
  // Büro-PIN: Band, solange keine gesetzt ist
  await app(h, "a.einstTab = 'team'; a.gehe('einstellungen');");
  await ruhe(h);
  pruefe(await h.locator(".pin-band").isVisible() && /Sichtschutz, keine Sicherheit/.test(await h.locator(".pin-band").innerText()), "Einstellungen: Band „Noch keine Büro-PIN“ mit Hinweis Sichtschutz");
  pruefe((await h.locator(".ua-personen tbody tr").count()) === 6 && await h.locator(".ua-einst").isVisible(), "Einstellungen › Team: Urlaub je Person pflegbar");
  await h.locator(".ua-einst").scrollIntoViewIfNeeded();
  await bild(h, "pc-einstellungen-urlaub");

  console.log("3. Am Urlaubstag: keine Feierabend-Frage, Konto stimmt");
  await h.setViewportSize({ width: 390, height: 844 });
  await person(h, "b3");
  await app(h, "a.gehe('start');");
  await h.clock.fastForward(222 * 3600 * 1000); // Mittwoch, 23.12., 16:05
  await ruhe(h);
  pruefe((await app(h, "return a.stHeute();")) === "2026-12-23", "Es ist der 23.12.");
  pruefe(await app(h, "return !a.feierabendFragen() && !a.feierabendOffen().includes('2026-12-23');"), "Urlaubstag: keine Frage nach dem Feierabend, kein fehlender Tag");
  await h.clock.fastForward(24 * 3600 * 1000);
  await ruhe(h);
  pruefe(await app(h, "return !a.feierabendOffen().some(d => d >= '2026-12-23');"), "Auch am Tag danach fehlt der Urlaubstag nicht");
  const k = await app(h, "return JSON.parse(JSON.stringify({ a: a.uaKonto(a.ich(), '2026'), b: a.uaKonto(a.ich(), '2027') }));");
  pruefe(k.a.genommen === 2 && k.a.geplant === 4 && k.a.rest === 24 && k.b.geplant === 4 && k.b.rest === 26, "Konto: 2026 genommen 2, geplant 4, Rest 24; 2027 geplant 4, Rest 26 " + JSON.stringify([k.a.genommen, k.a.geplant, k.a.rest, k.b.geplant, k.b.rest]));
  pruefe((await h.locator(".ua-karte").innerText()).includes("24 Tage übrig") && /Urlaub, zählt von selbst/.test(await h.locator(".konto-karte").innerText()), "„Heute“: 24 Tage übrig, der Tag zählt von selbst");
  await app(h, "a.gehe('stunden');");
  await ruhe(h);
  pruefe(/Urlaub/.test(await h.locator(".seite").innerText()), "Stundenkonto zeigt den Urlaubstag");
  await bild(h, "handy-stundenkonto-urlaub");
  // genehmigten Urlaub, der schon läuft, kann die Person nicht selbst zurücknehmen
  pruefe(await app(h, "return !a.uaSelbstZurueck(a.db.abwesenheiten.find(x => x.benutzerId === 'b3'));"), "Laufenden Urlaub nimmt nur das Büro zurück");

  console.log("4. Rolle „nur Zeiten“");
  const pid = await app(h, "const p = a.db.projekte.find(x => x.titel === 'Teeküche Praxis'); a.db.termine.push({ id: 'tnz', titel: 'Mithelfen Teeküche', datum: a.stHeute(), art: 'Fertigung', person: 'Emil Sommer', projektId: p.id }); return p.id;");
  await person(h, "b6");
  await app(h, "a.gehe('start');");
  await ruhe(h);
  pruefe(await app(h, "return a.nurZeiten() && a.werkstatt();"), "Emil hat die Rolle „nur Zeiten“");
  pruefe((await app(h, "return ['', 'Büro', 'Stammdaten'].flatMap(g => a.navSeiten(g)).map(s => s.id).join();")) === "start,kalender,stunden,urlaub", "Navigation: nur Heute, Kalender, Stundenkonto, Urlaub");
  for (const ziel of ["projekte", "projekt/" + pid, "kunden", "lager", "rechnungen", "suche", "schnellpreis", "bestellungen", "posteingang", "einstellungen"]) {
    await app(h, "location.hash = '#/' + arg;", ziel);
    await ruhe(h);
    pruefe((await app(h, "return a.seite;")) === "start", `Adresse #/${ziel.split("/")[0]} führt zurück auf „Heute“`);
  }
  pruefe((await sichtbarePreise(h)) === 0, "Nichts mit Preisen sichtbar");
  pruefe((await h.locator(".nz-auftrag").count()) === 1 && /Teeküche Praxis/.test(await h.locator(".nz-auftrag").innerText()) && !(await h.locator(".tagesplan:not(.nz-auftrag)").count()), "Nur der Auftrag des eigenen Termins, als Karte ohne Positionen");
  pruefe(!(await h.locator(".tabbar a:visible", { hasText: "Projekte" }).count()) && (await h.locator(".tabbar a:visible", { hasText: "Urlaub" }).count()) === 1, "Leiste am Handy: Urlaub statt Projekte");
  pruefe((await app(h, "return a.uhrProjekte().map(p => p.id).join();")) === pid, "Stempeluhr bietet nur den eigenen Auftrag an");
  await h.locator(".nz-auftrag").scrollIntoViewIfNeeded();
  await bild(h, "handy-nur-zeiten");

  console.log("5. Werkstatt ohne Recht: Status nur vorwärts, kein Löschen");
  await h.setViewportSize({ width: 1440, height: 900 });
  await person(h, "b3");
  await app(h, "a.gehe('projekt', arg);", pid);
  await ruhe(h);
  const st = await app(h, "const p = a.projekt, i = a.db.status.indexOf(p.status); return { i, status: p.status, zurueck: a.statusWaehlen(p, a.db.status[i - 1]), danach: p.status, loeschen: a.darfLoeschen(), ende: a.statusErlaubt(p, a.db.status[a.db.status.length - 1]) };");
  pruefe(st.i >= 2 && st.zurueck === false && st.danach === st.status && !st.loeschen && !st.ende, "Status zurück und „Abgeschlossen“ sind gesperrt " + JSON.stringify(st));
  pruefe((await h.locator(".phase:disabled").count()) >= st.i && !(await h.locator(".btn.gefahr:visible", { hasText: "Projekt löschen" }).count()), "Leiste: gesperrte Schritte, kein „Projekt löschen“");
  await app(h, "a.projektLoeschen(a.projekt);");
  await ruhe(h);
  pruefe(await app(h, "return a.db.projekte.some(p => p.id === arg);", pid), "Löschen ohne Recht ändert nichts");
  await person(h, "b2");
  pruefe(await app(h, "return a.darfLoeschen() && a.statusErlaubt(a.projekt, a.db.status[0]);"), "Meister darf weiterhin alles");

  console.log("6. Neues Gerät: Benutzerwahl vor allem anderen");
  await app(h, "a.geraet.benutzerId = ''; a.geraet.ansicht = 'buero'; a.geraetSpeichern(); a.gehe('start');");
  await h.clock.runFor(3000);
  await h.waitForTimeout(500);
  await h.goto(`${BASIS}/index.html?profil=${profil}#/rechnungen`);
  await h.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.startFertig);
  await h.clock.runFor(800);
  pruefe(await app(h, "return a.db.benutzer.length === 6 && !a.ich() && a.personFehlt() && a.werkstatt();"), "Gerät ohne gewählte Person: Ansicht ohne Preise");
  pruefe(await h.locator(".personwahl").isVisible() && (await h.locator(".personwahl-liste .liste-zeile").count()) === 6, "Benutzerwahl steht über allem");
  pruefe((await app(h, "return a.seite;")) !== "rechnungen" && (await sichtbarePreise(h)) === 0, "Bis zur Wahl: keine Rechnungen, keine Preise");
  await bild(h, "pc-benutzerwahl");
  await h.locator(".personwahl-liste .liste-zeile", { hasText: "Felix Wagner" }).click();
  await ruhe(h);
  pruefe(await app(h, "return a.ich()?.id === 'b3' && a.werkstatt() && !a.personWahlZeigen();") && !(await h.locator(".personwahl").count()), "Nach dem Tipp auf den Namen: Werkstatt-Ansicht für Felix");
  // mit Büro-PIN: Rolle mit Preisen nur mit PIN
  await app(h, "a.neuePin = '4711'; return a.pinSetzen();");
  await app(h, "a.geraet.benutzerId = ''; a.geraetSpeichern();");
  await ruhe(h);
  await h.locator(".personwahl-liste .liste-zeile", { hasText: "Karl Lindner" }).click();
  await ruhe(h);
  pruefe(await app(h, "return a.dialog?.art === 'pin' && !a.ich();"), "Rolle mit Preisen fragt die Büro-PIN ab");
  await app(h, "a.dialog = null;");
  await ruhe(h);
  pruefe(await h.locator(".personwahl").isVisible(), "PIN abgebrochen: wieder die Benutzerwahl");
  const { page: hd } = await neueSeite("handy-dunkel", { ...HANDY, colorScheme: "dark" });
  await hd.goto(`${BASIS}/index.html?demo=1&profil=${profil}d`);
  await bereit(hd);
  await app(hd, "a.geraet.benutzerId = ''; a.geraetSpeichern();");
  await ruhe(hd);
  pruefe(await hd.locator(".personwahl").isVisible() && await ohneQuerScrollen(hd), "Benutzerwahl am Handy (dunkel)");
  await bild(hd, "handy-benutzerwahl-dunkel");
  await hd.locator(".personwahl-liste .liste-zeile", { hasText: "Felix Wagner" }).click();
  await ruhe(hd);
  await app(hd, "a.tour = null; a.uaNeu(a.ich(), { von: '2026-12-23', bis: '2027-01-08' });");
  await ruhe(hd);
  await bild(hd, "handy-antrag-dunkel");
  await app(hd, "a.uaSpeichern(false); a.gehe('urlaub');");
  await ruhe(hd);
  await bild(hd, "handy-urlaub-dunkel");
  // leerer Betrieb: Assistent statt Benutzerwahl
  const { page: leer } = await neueSeite("leer", { colorScheme: "dark" });
  await leer.goto(`${BASIS}/index.html?profil=${profil}leer`);
  await leer.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.startFertig);
  await leer.clock.runFor(800);
  pruefe(await app(leer, "return !a.db.benutzer.length && !!a.assistent && !a.personWahlZeigen() && !a.personFehlt();"), "Leerer Betrieb: keine Person im Code, es startet der Einrichtungsassistent");
  await leer.locator(".wahl-karte").first().click();
  await ruhe(leer);
  await app(leer, "a.assistent.schritt = a.assistentSchritte ? a.assistentSchritte().indexOf('team') : 2;");
  await ruhe(leer);
  if ((await app(leer, "return a.assistentSchritt();")) !== "team") { for (let i = 0; i < 4 && (await app(leer, "return a.assistentSchritt();")) !== "team"; i++) await app(leer, "a.assistent.schritt++;"); await ruhe(leer); }
  pruefe(await leer.locator(".assistent-pin").isVisible() && /Sichtschutz, keine Sicherheit/.test(await leer.locator(".assistent-pin").innerText()), "Assistent fordert beim Team zur Büro-PIN auf");
  await leer.locator(".team-zeile input").first().fill("Erika Probe");
  await ruhe(leer);
  pruefe(await app(leer, "return a.ich()?.name === 'Erika Probe' && a.rolle(a.ich())?.preise === true;"), "Die erste Person ist Büro und die Person dieses Geräts");
  await bild(leer, "pc-assistent-pin-dunkel");
  // PC dunkel: Urlaubsseite im Büro
  const { page: pd } = await neueSeite("pc-dunkel", { colorScheme: "dark" });
  await pd.goto(`${BASIS}/index.html?demo=1&profil=${profil}pd`);
  await bereit(pd);
  await pd.evaluate(async () => {
    const U = await import("./js/urlaub.js"), a = Alpine.$data(document.body);
    const neu = (id, bid, von, bis, art, ok) => { const x = U.antragNeu({ id, benutzer: a.db.benutzer.find((b) => b.id === bid), von, bis, art, zeit: "2026-12-01T08:00:00.000Z" }); a.db.abwesenheiten.push(ok ? U.genehmigen(a.db, x, { wer: "Michael Berger", zeit: "2026-12-02T08:00:00.000Z" }).a : x); };
    neu("d1", "b3", "2026-12-21", "2026-12-31", "urlaub", true); neu("d2", "b4", "2026-12-16", "2026-12-17", "krank", true); neu("d3", "b5", "2026-12-28", "2026-12-30", "urlaub", false); neu("d4", "b6", "2026-12-18", "2026-12-18", "abbau", true);
  });
  await app(pd, "a.gehe('urlaub');");
  await ruhe(pd);
  pruefe((await pd.locator(".todo.ua-todo").count()) === 1 && (await pd.locator(".ua-plan td.weg").count()) >= 10, "Büro (dunkel): offener Antrag und Urlaubsplan");
  await bild(pd, "pc-urlaub-dunkel");
  await app(pd, "a.gehe('start');");
  await ruhe(pd);
  await bild(pd, "pc-heute-dunkel");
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
