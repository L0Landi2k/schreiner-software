// Browser-Test Gerätespeicher (Playwright, Chromium). Aufruf: NODE_PATH=… node app/tests/browser/speicher.mjs
// 1. Umzug: alter Stand in localStorage (Demo-Stand, dazu Basis der Teamdatei und des Servers) → IndexedDB,
//    Daten vollständig, alter Schlüssel bleibt bis zum nächsten Start als Reserve und ist danach weg.
// 2. Neuladen erhält Eingaben – auch die der letzten Millisekunden (Reserve beim Verlassen der Seite).
// 3. Großer Datenstand (8 Mio. Zeichen) lässt sich speichern und wieder laden; Anzeige und Sicherung/Alles löschen.
// 4. Zwei Fenster desselben Profils überschreiben sich nicht, auch nicht bei gleichzeitigen Eingaben.
// 5. Speichern der Basis schlägt fehl → kein „abgeglichen“, und nach dem Neustart kein Rückschritt für den Kollegen.
// 6. Beschädigte Teamdatei → Angebot zum Neuschreiben nur im Büro; fehlende Datei (wie Netzfehler) → kein Angebot.
// 7. Ohne IndexedDB: weiter mit localStorage und deutlichem Hinweis; liegt der Stand schon in IndexedDB und der
//    Speicher ist nicht erreichbar, startet die Plattform nicht und überschreibt nichts.
import { createRequire } from "node:module";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const DEMO_STAND = readFileSync(new URL("../../../apps/plattform/tests/daten/demo_stand.json", import.meta.url), "utf8");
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
const LEER = `${BASIS}/manifest.webmanifest`; // Seite derselben Herkunft ohne die App (zum Vorbereiten des Speichers)

const fehler = [], konsole = [];
function pruefe(bedingung, text) {
  if (bedingung) console.log("  ok  " + text);
  else { console.log("  FEHLER  " + text); fehler.push(text); }
}
const browser = await chromium.launch();
const LAUF = Date.now().toString(36);
async function neuerKontext(name, { stillKonsole = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, timezoneId: "Europe/Berlin", locale: "de-DE", acceptDownloads: true });
  await ctx.route(/^https:\/\//, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" }));
  ctx.on("page", (page) => {
    page.on("console", (m) => {
      if (m.type() !== "error" || stillKonsole) return;
      const url = m.location()?.url || "";
      if (/Failed to load resource/.test(m.text()) && /\/api\/v1\/ich$/.test(url)) return;
      konsole.push(`[${name}] ${m.text()} ${url}`);
    });
    page.on("pageerror", (e) => { if (!stillKonsole) konsole.push(`[${name}] ${e.message}`); });
  });
  return ctx;
}
const app = (page, f, arg) => page.evaluate(([f, arg]) => new Function("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
const warteBis = (page, f, ms = 30000) => page.waitForFunction(new Function(`const a = window.Alpine && Alpine.$data(document.body); return !!(a && a.db && (${f}));`), null, { timeout: ms, polling: 100 });
async function bereit(page) {
  await warteBis(page, "true");
  // Gerät ohne gewählte Person startet mit der Benutzerwahl (ohne Preise): hier arbeitet das Büro
  await app(page, "if (a.personFehlt() && a.geraet.ansicht !== 'werkstatt') a.benutzerAnwenden(a.db.benutzer.find(b => a.rolle(b)?.preise));");
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");
}
const gespeichert = (page) => warteBis(page, "a.gespeichert && !a.gs.fehler");
/** Inhalt des Gerätespeichers (IndexedDB) eines Profils, unabhängig von der App gelesen. */
const idbLesen = (page, profil) => page.evaluate((name) => new Promise((ok, nein) => {
  const a = indexedDB.open(name, 1);
  a.onupgradeneeded = () => a.result.createObjectStore("kv");
  a.onerror = () => nein(a.error);
  a.onsuccess = () => {
    const t = a.result.transaction("kv"), s = t.objectStore("kv"), aus = {};
    for (const k of ["kopf", "stand", "basis", "server", "umzug"]) s.get(k).onsuccess = (e) => { aus[k] = e.target.result ?? null; };
    t.oncomplete = () => { a.result.close(); ok(aus); };
  };
}), "schreiner-stand-" + profil);
const opfsLesen = (page, name) => page.evaluate(async (n) => (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).text(), name);
const opfsSchreiben = (page, name, text) => page.evaluate(async ([n, t]) => { const w = await (await (await navigator.storage.getDirectory()).getFileHandle(n, { create: true })).createWritable(); await w.write(t); await w.close(); }, [name, text]);
const adresse = (profil, zusatz = "", hash = "#/start") => `${BASIS}/index.html?profil=${profil}${zusatz}${hash}`;

try {
  // ============================================================ 1. Umzug
  console.log("1. Umzug eines alten Stands aus localStorage");
  {
    const profil = "spum" + LAUF, S = "schreiner-plattform-v1-" + profil;
    const alt = JSON.parse(DEMO_STAND);
    const basisText = JSON.stringify({ version: 1, kunden: alt.kunden, geloescht: {}, stempel: {} });
    const serverText = JSON.stringify({ konto: "niemand", stand: 5, v: {}, d: {}, abgelehnt: {} });
    const ctx = await neuerKontext("umzug");
    const page = await ctx.newPage();
    await page.goto(LEER);
    await page.evaluate(([S, stand, basis, srv]) => { localStorage.setItem(S, stand); localStorage.setItem(S + "-basis", basis); localStorage.setItem(S + "-server", srv); }, [S, DEMO_STAND, basisText, serverText]);
    await page.goto(adresse(profil));
    await bereit(page);
    const db = await app(page, "return JSON.parse(JSON.stringify(a.db));");
    for (const l of ["kunden", "projekte", "bestellungen", "feierabende", "stundenabschluesse", "termine", "benutzer", "materialien", "leistungen", "aufgaben"]) pruefe(JSON.stringify(db[l]) === JSON.stringify(alt[l]), `Umzug: Liste „${l}“ unverändert (${alt[l].length})`);
    pruefe(JSON.stringify(db.firma) === JSON.stringify({ ...db.firma, ...alt.firma }) && db.nummern.projekt === alt.nummern.projekt, "Umzug: Firma und Nummernkreise übernommen");
    pruefe(await app(page, "return a.gs.art === 'idb' && !a.gs.fehler && !a.gs.hinweis;"), "Gerätespeicher ist IndexedDB, ohne Fehler");
    await gespeichert(page);
    let idb = await idbLesen(page, profil);
    pruefe(!!idb.stand && JSON.stringify(JSON.parse(idb.stand).kunden) === JSON.stringify(alt.kunden), "Stand liegt in IndexedDB");
    pruefe(idb.basis === basisText && idb.server === serverText, "Basis der Teamdatei und des Servers Zeichen für Zeichen übernommen");
    let ls = await page.evaluate((S) => ({ stand: localStorage.getItem(S), ort: JSON.parse(localStorage.getItem(S + "-ort") || "null") }), S);
    pruefe(ls.stand === DEMO_STAND && ls.ort?.ort === "idb" && ls.ort.reserve === true, "alter Stand bleibt bis zum nächsten Start als Reserve in localStorage");
    await app(page, "a.db.kunden[0].notiz = 'nach dem Umzug';");
    await gespeichert(page);
    // Ein noch offenes Fenster mit der alten Fassung speichert weiter nach localStorage (hier nachgestellt)
    await page.evaluate((S) => { const d = JSON.parse(localStorage.getItem(S)); d.kunden[5].notiz = "altes Fenster"; d.kunden.push({ id: "alt-neu", nr: "950", name: "Im alten Fenster angelegt" }); localStorage.setItem(S, JSON.stringify(d)); }, S);
    await page.reload();
    await bereit(page);
    pruefe(await app(page, "return a.db.kunden[5].notiz === 'altes Fenster' && a.db.kunden.some(k => k.id === 'alt-neu') && a.db.kunden[0].notiz === 'nach dem Umzug' && /älteren Fassung/.test(a.gs.hinweis);"), "Eingaben eines alten, noch offenen Fensters werden dazugeführt (mit Hinweis)");
    await app(page, "a.db.kunden = a.db.kunden.filter(k => k.id !== 'alt-neu'); a.db.kunden[5].notiz = '';");
    await gespeichert(page);
    pruefe((await idbLesen(page, profil)).umzug === null, "Kopie vom Umzug ist nach dem zweiten Start entfernt");
    ls = await page.evaluate((S) => ({ stand: localStorage.getItem(S), basis: localStorage.getItem(S + "-basis"), srv: localStorage.getItem(S + "-server"), ort: JSON.parse(localStorage.getItem(S + "-ort") || "null") }), S);
    pruefe(ls.stand === null && ls.basis === null && ls.srv === null && ls.ort?.ort === "idb" && !ls.ort.reserve, "nach dem zweiten Start ist der alte Schlüssel entfernt");
    pruefe(await app(page, "return a.db.kunden[0].notiz === 'nach dem Umzug' && a.db.kunden.length === arg;", alt.kunden.length), "Daten nach dem zweiten Start vollständig, Änderung erhalten");
    pruefe(JSON.stringify(await app(page, "return JSON.parse(JSON.stringify(a.db.projekte));")) === JSON.stringify(alt.projekte), "Projekte nach dem zweiten Start unverändert");
    idb = await idbLesen(page, profil);
    pruefe(idb.basis === basisText, "Basis bleibt nach normalem Speichern erhalten");

    // ============================================================ 2. Neuladen
    console.log("2. Neuladen erhält Eingaben");
    await app(page, "a.db.kunden[1].notiz = 'gewartet';");
    await gespeichert(page);
    await page.reload();
    await bereit(page);
    pruefe(await app(page, "return a.db.kunden[1].notiz === 'gewartet';"), "Eingabe nach Neuladen da");
    await gespeichert(page);
    await app(page, "a.db.kunden[2].notiz = 'sofort geschlossen';");
    await page.reload(); // ohne zu warten: Speichern beim Verlassen der Seite
    await bereit(page);
    pruefe(await app(page, "return a.db.kunden[2].notiz === 'sofort geschlossen';"), "Eingabe direkt vor dem Neuladen bleibt erhalten");
    await gespeichert(page);
    pruefe(await page.evaluate((S) => localStorage.getItem(S + "-rest") === null, S), "Reserve vom Schließen ist nach dem nächsten Speichern wieder weg");

    // ============================================================ 3. Großer Datenstand
    console.log("3. Großer Datenstand, Anzeige, Sicherung, Alles löschen");
    await app(page, "a.db.projekte[0].notizen = 'ä'.repeat(8e6);");
    await warteBis(page, "a.speicherZeichen > 8e6 && a.gespeichert && !a.gs.fehler", 60000);
    idb = await idbLesen(page, profil);
    pruefe(idb.stand.length > 8e6 && idb.kopf.zeichen.stand === idb.stand.length, `8 Mio. Zeichen gespeichert (${idb.stand.length})`);
    await page.reload();
    await bereit(page);
    pruefe(await app(page, "return a.db.projekte[0].notizen.length === 8e6 && a.db.kunden[2].notiz === 'sofort geschlossen';"), "großer Stand nach Neuladen vollständig");
    await app(page, "return a.gsMessen();");
    const anzeige = await app(page, "return { anteil: a.speicherAnteil(), zeichen: a.gs.zeichen, belegt: a.gs.belegt, kontingent: a.gs.kontingent, text: a.gsText(), knapp: a.speicherKnapp() };");
    pruefe(anzeige.zeichen > 8e6 && anzeige.belegt > 0 && anzeige.kontingent > anzeige.belegt && Number.isFinite(anzeige.anteil) && !anzeige.knapp, `Anzeige rechnet mit der echten Größe (${anzeige.text})`);
    await app(page, "a.db.projekte[0].notizen = '';");
    await gespeichert(page);
    await page.goto(adresse(profil, "", "#/einstellungen"));
    await app(page, "a.einstTab = 'daten';");
    pruefe(await page.getByText(/Gerätespeicher zu \d+ % belegt/).isVisible(), "Einstellungen › Daten zeigt die Belegung");
    pruefe(await page.locator(".badge", { hasText: /dauerhaft/i }).first().isVisible(), "Einstellungen zeigen, ob der Browser dauerhaft speichert");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Sicherung herunterladen" }).click()]);
    const sicherung = await download.path();
    pruefe(JSON.parse(readFileSync(sicherung, "utf8")).kunden.length === alt.kunden.length, "Sicherungsdatei enthält den Stand");
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Alle Daten löschen" }).click();
    await warteBis(page, "a.db.kunden.length === 0 && a.gespeichert");
    idb = await idbLesen(page, profil);
    pruefe(JSON.parse(idb.stand).kunden.length === 0 && JSON.parse(idb.stand).projekte.length === 0, "„Alle Daten löschen“ leert auch den Gerätespeicher");
    await page.goto(adresse(profil, "", "#/einstellungen"));
    await bereit(page);
    await app(page, "a.einstTab = 'daten';");
    page.once("dialog", (d) => d.accept());
    await page.locator('input[type=file][accept="application/json,.json"]').setInputFiles(sicherung);
    await warteBis(page, "a.db.kunden.length === " + alt.kunden.length);
    await gespeichert(page);
    await page.reload();
    await bereit(page);
    pruefe(await app(page, "return a.db.kunden.length === arg && a.db.kunden[2].notiz === 'sofort geschlossen';", alt.kunden.length), "Sicherung eingespielt und nach Neuladen da");

    // ============================================================ 4. Zwei Fenster
    console.log("4. Zwei Fenster desselben Profils");
    const zwei = await ctx.newPage();
    await zwei.goto(adresse(profil, "", "#/kunden"));
    await bereit(zwei);
    await app(page, "a.db.kunden[0].name = 'Aus Fenster 1';");
    await warteBis(zwei, "a.db.kunden[0].name === 'Aus Fenster 1'");
    pruefe(true, "Fenster 2 übernimmt die Änderung aus Fenster 1");
    // Fenster 2 hat einen Dialog offen und tippt; Fenster 1 ändert währenddessen etwas anderes
    await app(zwei, "a.kundeNeu(); a.dialog.daten.name = 'Im Dialog getippt';");
    await app(page, "a.db.kunden[1].name = 'Wieder Fenster 1';");
    await warteBis(zwei, "a.db.kunden[1].name === 'Wieder Fenster 1'");
    pruefe(await app(zwei, "return a.dialog?.art === 'kunde' && a.dialog.daten.name === 'Im Dialog getippt';"), "offener Dialog mit Eingabe bleibt beim Übernehmen stehen");
    await app(zwei, "a.dialog = null; a.db.kunden[3].name = 'Aus Fenster 2';");
    await warteBis(page, "a.db.kunden[3].name === 'Aus Fenster 2'");
    pruefe(await app(page, "return a.db.kunden[0].name === 'Aus Fenster 1' && a.db.kunden[1].name === 'Wieder Fenster 1';"), "Fenster 1 übernimmt Fenster 2, ohne Eigenes zu verlieren");
    // gleichzeitig: beide ändern, bevor einer gespeichert hat
    await Promise.all([app(page, "a.db.kunden[4].ort = 'Ort aus 1'; a.db.kunden.push({ id: 'neu1', nr: '901', name: 'Neu aus 1' });"), app(zwei, "a.db.kunden[5].ort = 'Ort aus 2'; a.db.kunden.push({ id: 'neu2', nr: '902', name: 'Neu aus 2' });")]);
    const beide = "a.db.kunden[4].ort === 'Ort aus 1' && a.db.kunden[5].ort === 'Ort aus 2' && a.db.kunden.some(k => k.id === 'neu1') && a.db.kunden.some(k => k.id === 'neu2') && a.gespeichert";
    await warteBis(page, beide); await warteBis(zwei, beide);
    pruefe(await app(page, "return !a.gs.fremd && !a.gs.fehler;") && await app(zwei, "return !a.gs.fremd && !a.gs.fehler;"), "gleichzeitige Eingaben in beiden Fenstern: beides erhalten, nichts gesperrt");
    await page.waitForTimeout(800);
    const stand = JSON.parse((await idbLesen(page, profil)).stand);
    pruefe(stand.kunden[0].name === "Aus Fenster 1" && stand.kunden[3].name === "Aus Fenster 2" && stand.kunden[4].ort === "Ort aus 1" && stand.kunden[5].ort === "Ort aus 2" && stand.kunden.filter((k) => /^neu[12]$/.test(k.id)).length === 2, "gespeicherter Stand enthält die Eingaben beider Fenster");
    pruefe(await app(page, "return JSON.stringify(a.db.kunden);") === await app(zwei, "return JSON.stringify(a.db.kunden);"), "beide Fenster zeigen denselben Stand");
    await ctx.close();
  }

  // ============================================================ 5. Basis lässt sich nicht speichern
  console.log("5. Speichern der Basis schlägt fehl");
  {
    const pa = "spba" + LAUF, pb = "spbb" + LAUF, datei = "spteam" + LAUF;
    const ctx = await neuerKontext("basis", { stillKonsole: true }); // der nachgestellte Speicherfehler steht absichtlich in der Konsole
    let a = await ctx.newPage();
    await a.goto(adresse(pa, "&opfs=" + datei));
    await bereit(a);
    await app(a, "a.db.kunden.push({ id: 'k1', nr: '1', anrede: '', name: 'Alt', firma: '', strasse: '', plz: '', ort: '', telefon: '', email: '', notiz: '' });");
    await warteBis(a, "a.team.status === 'ok' && a.gespeichert");
    await a.waitForFunction(async (n) => { try { return (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).text().then((t) => t.includes('"k1"')); } catch { return false; } }, datei, { polling: 200 });
    const b = await ctx.newPage();
    await b.goto(adresse(pb, "&opfs=" + datei));
    await bereit(b);
    await warteBis(b, "a.db.kunden.some(k => k.id === 'k1') && a.team.status === 'ok'");
    const basisVorher = JSON.parse((await idbLesen(a, pa)).basis);
    pruefe(basisVorher.kunden.some((k) => k.id === "k1" && k.name === "Alt"), "Gerät A: Basis liegt nach dem Abgleich im Gerätespeicher");
    // Gerät A kann die Basis nicht mehr speichern
    await a.evaluate(() => { const echt = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (v, k) { if (k === "basis") throw new DOMException("nachgestellt: Speicher voll", "QuotaExceededError"); return echt.call(this, v, k); }; });
    await app(b, "a.db.kunden.find(k => k.id === 'k1').name = 'B1';");
    await warteBis(a, "a.db.kunden.find(k => k.id === 'k1').name === 'B1' && a.gs.fehler");
    await a.waitForTimeout(2500); // mehrere weitere Abgleichsrunden
    const sicht = await app(a, "return { text: a.teamText(), status: a.team.status, fehler: a.gs.fehler, gespeichert: a.gespeichert };");
    pruefe(sicht.status === "fehler" && sicht.text === "Nicht gespeichert" && !/abgeglichen/i.test(sicht.text) && /NICHT gesichert/.test(sicht.fehler), `Gerät A: kein „abgeglichen“, sondern „${sicht.text}“`);
    pruefe(await a.locator(".speicher-band").getByText("Nicht gespeichert.").isVisible(), "Hinweis steht dauerhaft über der Seite");
    let idb = await idbLesen(a, pa);
    const st = JSON.parse(idb.stand).kunden.find((k) => k.id === "k1"), ba = JSON.parse(idb.basis).kunden.find((k) => k.id === "k1");
    pruefe(st.name === ba.name, `Gerät A: gespeicherter Stand und gespeicherte Basis passen zusammen (${st.name}/${ba.name})`);
    // Kollege ändert noch einmal, Gerät A startet neu (ohne den Fehler)
    await app(b, "a.db.kunden.find(k => k.id === 'k1').name = 'B2';");
    await b.waitForFunction(async (n) => (await (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).text()).includes('"B2"'), datei, { polling: 200 });
    await a.close();
    a = await ctx.newPage();
    await a.goto(adresse(pa, "&opfs=" + datei));
    await bereit(a);
    await warteBis(a, "a.team.status === 'ok' && a.gespeichert && !a.gs.fehler");
    await a.waitForTimeout(4000);
    pruefe(await app(a, "return a.db.kunden.find(k => k.id === 'k1').name;") === "B2", "Gerät A nach Neustart: neuere Änderung des Kollegen übernommen");
    pruefe(await app(b, "return a.db.kunden.find(k => k.id === 'k1').name;") === "B2" && JSON.parse(await opfsLesen(b, datei)).kunden.find((k) => k.id === "k1").name === "B2", "kein Rückschritt: Kollege und Teamdatei behalten die neuere Änderung");
    pruefe(await app(a, "return a.teamText();").then((t) => /^Team abgeglichen/.test(t)), "Gerät A gilt erst jetzt wieder als abgeglichen");
    await ctx.close();
  }

  // ============================================================ 6. Beschädigte Teamdatei
  console.log("6. Beschädigte Teamdatei");
  {
    const pBuero = "spdb" + LAUF, pWerk = "spdw" + LAUF, datei = "spdefekt" + LAUF;
    const ctx = await neuerKontext("defekt");
    const buero = await ctx.newPage();
    await buero.goto(adresse(pBuero, "&opfs=" + datei));
    await bereit(buero);
    await app(buero, "a.db.meta.eingerichtet = true; a.db.kunden.push({ id: 'k1', nr: '1', anrede: '', name: 'Bleibt', firma: '', strasse: '', plz: '', ort: '', telefon: '', email: '', notiz: '' });");
    await warteBis(buero, "a.team.status === 'ok' && a.gespeichert");
    await buero.waitForFunction(async (n) => { try { return (await (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).text()).includes('"k1"'); } catch { return false; } }, datei, { polling: 200 });
    const werk = await ctx.newPage();
    await werk.goto(LEER);
    await werk.evaluate((k) => localStorage.setItem(k, JSON.stringify({ ansicht: "werkstatt", assistent: false })), "schreiner-plattform-v1-" + pWerk + "-geraet");
    await werk.goto(adresse(pWerk, "&opfs=" + datei));
    await bereit(werk);
    await warteBis(werk, "a.db.kunden.some(k => k.id === 'k1') && a.team.status === 'ok' && a.werkstatt()");
    const heil = await opfsLesen(buero, datei);
    await opfsSchreiben(buero, datei, heil.slice(0, Math.floor(heil.length / 2))); // halb geschrieben
    await warteBis(buero, "a.team.defekt"); await warteBis(werk, "a.team.defekt");
    pruefe(await app(buero, "return a.teamText();") === "Teamdatei beschädigt", "Büro: Zustand „Teamdatei beschädigt“ nach wiederholtem Fehlversuch");
    const knopf = (p) => p.getByRole("button", { name: "Teamdatei aus diesem Gerät neu schreiben" });
    pruefe(await knopf(buero).first().isVisible(), "Büro: Angebot „Teamdatei aus diesem Gerät neu schreiben“");
    pruefe(!(await knopf(werk).first().isVisible()) && await werk.getByText("Bitte gib im Büro Bescheid").isVisible(), "Werkstatt: kein Angebot, nur der Hinweis ans Büro");
    await app(werk, "return a.teamNeuSchreiben();");
    await werk.waitForTimeout(500);
    let roh = await opfsLesen(buero, datei), kaputt = false;
    try { JSON.parse(roh); } catch { kaputt = true; }
    pruefe(kaputt, "Werkstatt kann die Datei auch per Aufruf nicht neu schreiben; nichts geschieht automatisch");
    // Rückfrage ablehnen: nichts passiert
    buero.once("dialog", (d) => d.dismiss());
    await knopf(buero).first().click();
    await buero.waitForTimeout(400);
    roh = await opfsLesen(buero, datei); kaputt = false;
    try { JSON.parse(roh); } catch { kaputt = true; }
    pruefe(kaputt && await app(buero, "return a.team.defekt;"), "Rückfrage abgelehnt: Datei bleibt unberührt");
    let frage = "";
    buero.once("dialog", (d) => { frage = d.message(); d.accept(); });
    await knopf(buero).first().click();
    await warteBis(buero, "!a.team.defekt && a.team.status === 'ok'");
    pruefe(/beschädigt/.test(frage) && /DIESES Geräts/.test(frage), "deutliche Rückfrage vor dem Neuschreiben");
    const neu = JSON.parse(await opfsLesen(buero, datei));
    pruefe(neu.kunden.some((k) => k.id === "k1" && k.name === "Bleibt"), "Teamdatei ist wieder gültig und enthält den Stand des Büros");
    await warteBis(werk, "!a.team.defekt && a.team.status === 'ok'");
    pruefe(await app(werk, "return a.db.kunden.some(k => k.id === 'k1');"), "Werkstatt gleicht danach wieder ab");
    // Datei nicht erreichbar (wie ein Netzfehler): Fehler, aber kein Angebot
    await werk.close();
    await buero.evaluate(async (n) => (await navigator.storage.getDirectory()).removeEntry(n), datei);
    await warteBis(buero, "a.team.status === 'fehler'");
    await buero.waitForTimeout(6000);
    pruefe(await app(buero, "return a.team.status === 'fehler' && !a.team.defekt;") && !(await knopf(buero).first().isVisible()), "nicht erreichbare Datei: kein Angebot zum Neuschreiben");
    await ctx.close();
  }

  // ============================================================ 7. Ohne IndexedDB
  console.log("7. Ohne IndexedDB und mit gesperrtem Speicher");
  {
    const profil = "spls" + LAUF, S = "schreiner-plattform-v1-" + profil;
    const ctx = await neuerKontext("ohne", { stillKonsole: true }); // Fotos brauchen IndexedDB und melden das in der Konsole
    await ctx.addInitScript(() => { if (sessionStorage.getItem("ohne-idb")) Object.defineProperty(window, "indexedDB", { get: () => undefined, configurable: true }); });
    const page = await ctx.newPage();
    await page.goto(LEER);
    await page.evaluate(([S, stand]) => { sessionStorage.setItem("ohne-idb", "1"); localStorage.setItem(S, stand); }, [S, DEMO_STAND]);
    await page.goto(adresse(profil));
    await bereit(page);
    pruefe(await app(page, "return a.gs.art === 'ls' && /kleinen Speicher/.test(a.gs.hinweis) && a.db.kunden.length === arg;", JSON.parse(DEMO_STAND).kunden.length), "ohne IndexedDB: weiter mit localStorage, Daten da");
    pruefe(await page.getByText(/keinen großen Gerätespeicher/).first().isVisible(), "deutlicher Hinweis auf „Heute“");
    await app(page, "a.db.kunden[0].notiz = 'im kleinen Speicher';");
    await gespeichert(page);
    pruefe(await page.evaluate((S) => JSON.parse(localStorage.getItem(S)).kunden[0].notiz === "im kleinen Speicher" && !localStorage.getItem(S + "-ort"), S), "Stand steht wie früher in localStorage");
    await page.reload();
    await bereit(page);
    pruefe(await app(page, "return a.db.kunden[0].notiz === 'im kleinen Speicher';"), "Neuladen im kleinen Speicher erhält die Eingabe");
    // Später ist IndexedDB da: Umzug mit dem aktuellen Stand
    await page.evaluate(() => sessionStorage.removeItem("ohne-idb"));
    await page.reload();
    await bereit(page);
    pruefe(await app(page, "return a.gs.art === 'idb' && a.db.kunden[0].notiz === 'im kleinen Speicher';"), "sobald IndexedDB da ist, zieht der Stand um");
    await app(page, "a.db.kunden[0].notiz = 'nur in IndexedDB';");
    await gespeichert(page);
    // Speicher nicht erreichbar, obwohl der Stand dort liegt: nicht starten, nichts schreiben
    await page.evaluate(() => sessionStorage.setItem("ohne-idb", "1"));
    await page.reload();
    await page.locator(".start-fehler").waitFor({ timeout: 15000 });
    const sperre = await page.evaluate(() => ({ text: document.querySelector(".start-fehler").innerText, wurzel: document.body.hasAttribute("x-data") }));
    pruefe(/kann gerade nicht starten/.test(sperre.text) && /nicht verloren/.test(sperre.text) && !sperre.wurzel, "Speicher nicht erreichbar: Sperrseite statt Startwerte");
    await page.evaluate(() => sessionStorage.removeItem("ohne-idb"));
    await page.reload();
    await bereit(page);
    pruefe(await app(page, "return a.db.kunden[0].notiz === 'nur in IndexedDB';"), "danach ist der Stand unverändert da");
    await ctx.close();
  }
} catch (e) {
  console.log("ABBRUCH", e);
  fehler.push("Abbruch: " + e.message);
}

await browser.close();
server.close();
if (konsole.length) { console.log("\nKonsolen-Fehler:"); for (const k of konsole) console.log("  " + k); }
console.log(fehler.length || konsole.length ? `\n${fehler.length} Prüfung(en) fehlgeschlagen, ${konsole.length} Konsolen-Fehler` : "\nAlle Prüfungen bestanden.");
process.exit(fehler.length || konsole.length ? 1 : 0);
