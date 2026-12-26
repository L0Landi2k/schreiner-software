// Browser-Test Projektmappe: Dokumente am Projekt, „Unterlagen“ im Tagesplan der Werkstatt, gesendetes Angebot als
// Dokument, Mail von Hand zuordnen und in der Akte sehen
// (Playwright, Chromium). Aufruf: node app/tests/browser/dokumente.mjs   Bilder: SCREENSHOTS=/tmp/…
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/dokumente";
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

const fehler = [], konsole = [], konsoleOffen = [];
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
    // Vollständig ausgeben: Wird ein Objekt oder Fehler gemeldet, steht in m.text() nur „Object“/„JSHandle@error“
    const stelle = `${url}${m.location()?.lineNumber ? ":" + m.location().lineNumber : ""}`;
    konsoleOffen.push(Promise.all(m.args().map((a) => a.evaluate((v) => {
      if (v instanceof Error) return v.stack || `${v.name}: ${v.message}`;
      if (v && typeof v === "object") { try { return JSON.stringify(v, Object.getOwnPropertyNames(v)); } catch { return String(v); } }
      return String(v);
    }).catch(() => String(a))))
      .then((teile) => konsole.push(`[${name}] ${teile.join(" ") || m.text()} ${stelle}`), () => konsole.push(`[${name}] ${m.text()} ${stelle}`)));
  });
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.stack || e.message}`));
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

/** Kein Element ragt seitlich aus dem Fenster (Überlauf am Handy). */
async function ohneUeberlauf(page, text) {
  const breit = await page.evaluate(() => {
    const w = document.documentElement.clientWidth, aus = [];
    for (const el of document.querySelectorAll("main *, .dialog *, .dialog")) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height && (r.right > w + 1 || r.left < -1) && !el.closest(".tabs, .chips, .phasen, .pf-tabs, [hidden]") && getComputedStyle(el).position !== "fixed") aus.push(el.className || el.tagName);
    }
    return { seite: document.documentElement.scrollWidth > w + 1, aus: aus.slice(0, 4) };
  });
  pruefe(!breit.seite && !breit.aus.length, text + (breit.seite || breit.aus.length ? " – ragt hinaus: " + JSON.stringify(breit) : ""));
}
const PDF = (text = "Plan", fuell = 0) => Buffer.concat([Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\n% ${text}\n`), Buffer.alloc(fuell, 0x25), Buffer.from("\ntrailer<</Root 1 0 R>>\n%%EOF\n")]);
/** Klick öffnet einen neuen Tab mit dem PDF. Chromium ohne Oberfläche hat keinen PDF-Betrachter und lädt die
 *  Datei im neuen Tab herunter: Beides zählt, geprüft wird der Inhalt. */
async function pdfTab(ctx, klick) {
  // Lauscher vor dem Klick setzen: der Download kann beginnen, bevor der neue Tab hier ankommt
  let tab = null, download = null;
  const neu = (p) => { tab = p; p.on("download", (d) => { download = d; }); };
  ctx.on("page", neu);
  try {
    await klick();
    for (let i = 0; i < 60 && !download && !/^blob:/.test(tab?.url() || ""); i++) await new Promise((ok) => setTimeout(ok, 150));
  } finally { ctx.off("page", neu); }
  let gut = /^blob:/.test(tab?.url() || "");
  if (download) { const pfad = await download.path().catch(() => null); gut = !!pfad && (await readFile(pfad)).subarray(0, 5).toString() === "%PDF-"; }
  await tab?.close().catch(() => {});
  return gut;
}
const P = "a.db.projekte.find(p => p.id === arg)";
const dok = (page, pid) => app(page, `return JSON.parse(JSON.stringify(${P}.dokumente || []));`, pid);

try {
  const profil = "doktest" + Date.now();
  console.log("1. PC, Büro: Plan (PDF) und Foto hochladen");
  const { ctx, page: erste } = await neueSeite("start");
  await erste.close();
  let b = await pc(ctx, profil, 0);
  // Auftrag, den die Werkstatt heute im Tagesplan hat
  await app(b, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === 'b3'));");
  const pid = await app(b, "return a.tagesplanProjekte().find(x => !x.montage)?.p.id || a.tagesplanProjekte()[0]?.p.id || '';");
  await app(b, "a.benutzerAnwenden(a.db.benutzer.find(x => x.id === 'b2')); a.tour = null;");
  pruefe(!!pid, "Demo: ein Auftrag steht im Tagesplan der Werkstatt");
  const titel = await app(b, `return ${P}.titel;`, pid);
  const jpg = Buffer.from((await b.evaluate(() => { const c = document.createElement("canvas"); c.width = 2400; c.height = 1800; const x = c.getContext("2d"); x.fillStyle = "#c8a36a"; x.fillRect(0, 0, 2400, 1800); x.fillStyle = "#3a2a18"; x.fillRect(300, 300, 1800, 1200); return c.toDataURL("image/png"); })).split(",")[1], "base64");
  await app(b, "a.gehe('projekt', arg, 'dokumente');", pid);
  await ruhe(b);
  pruefe(await b.locator(".tabs .tab", { hasText: "Dokumente" }).isVisible() && (await b.locator(".tabs .tab.an").innerText()).startsWith("Dokumente"), "Reiter „Dokumente“ im Projekt");
  pruefe(/Noch keine Dokumente/.test(await b.locator("main .leer:visible").first().innerText()), "Leere Mappe erklärt, wofür sie da ist");
  await b.locator("input[data-dok-upload]").setInputFiles([{ name: "Grundriss Küche.pdf", mimeType: "application/pdf", buffer: PDF("Grundriss") }, { name: "Baustelle Flur.png", mimeType: "image/png", buffer: jpg }]);
  await b.waitForFunction((id) => (Alpine.$data(document.body).db.projekte.find((p) => p.id === id).dokumente || []).length === 2 && !Alpine.$data(document.body).dokLaeuft, pid);
  await ruhe(b);
  let d = await dok(b, pid);
  const plan = d.find((x) => x.typ === "application/pdf"), foto = d.find((x) => x.typ === "image/jpeg");
  pruefe(!!plan && plan.name === "Grundriss Küche.pdf" && plan.art === "plan" && plan.nurBuero === false && plan.wer === "Michael Berger" && plan.benutzerId === "b2" && plan.quelle === "upload" && /^pdok:/.test(plan.datei), "Plan abgelegt: Art Plan/Zeichnung, für alle, mit Person und Zeit – " + JSON.stringify(plan).slice(0, 160));
  pruefe(!!foto && foto.name === "Baustelle Flur.jpg" && foto.art === "foto-baustelle" && foto.groesse > 0 && foto.groesse < jpg.length * 4, "Foto abgelegt und verkleinert (JPEG, Art „Foto Baustelle“) – " + foto?.name + ", " + foto?.groesse + " Bytes");
  pruefe((await b.locator(".tabs .tab", { hasText: "Dokumente" }).locator(".tab-zahl:visible").innerText()) === "2", "Reiter zeigt die Zahl 2");
  pruefe(await app(b, `const v = ${P}.verlauf[0]; return v.text === '2 Dokumente abgelegt' && v.art === 'beleg' && !v.nurBuero;`, pid), "Verlauf: „2 Dokumente abgelegt“");
  const zeilen = b.locator("main .dok-zeile:visible");
  pruefe((await zeilen.count()) === 2 && /Plan\/Zeichnung · Michael Berger · 28\.12\.2026 · \d+ KB/.test(await zeilen.filter({ hasText: "Grundriss" }).innerText()), "Liste: Name, Art, wer, wann, Größe – " + (await zeilen.filter({ hasText: "Grundriss" }).innerText()).replace(/\n/g, " | "));
  await b.waitForFunction(() => [...document.querySelectorAll("main .dok-zeile img")].some((i) => i.offsetParent && i.naturalWidth > 1));
  pruefe(true, "Vorschau-Daumen für das Bild");
  // Öffnen: Bild groß, PDF in neuem Tab
  await zeilen.filter({ hasText: "Baustelle" }).locator(".dok-text").click();
  await ruhe(b);
  pruefe(await b.locator(".foto-gross img").isVisible(), "Bild öffnet groß");
  await b.locator(".foto-gross").click();
  pruefe(await pdfTab(ctx, () => zeilen.filter({ hasText: "Grundriss" }).locator(".dok-text").click()), "PDF öffnet in neuem Tab");

  console.log("2. Zu groß, falscher Typ, umbenennen, Art ändern, löschen");
  const max = await app(b, "const m = a.db.regeln.dokumente.maxMb; a.db.regeln.dokumente.maxMb = 1; return m;");
  pruefe(max === 20, "Startwert: höchstens 20 MB je Datei (aus db.regeln.dokumente)");
  await b.locator("input[data-dok-upload]").setInputFiles([{ name: "Riesenplan.pdf", mimeType: "application/pdf", buffer: PDF("gross", 1500000) }, { name: "Liste.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]);
  await b.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "hinweis");
  const grund = await b.locator(".dialog p").innerText();
  pruefe(/Riesenplan\.pdf“ ist zu groß \(1,4 MB, höchstens 1 MB\)/.test(grund) && /Liste\.txt“ ist weder PDF noch Bild/.test(grund), "Verständliche Meldung – " + grund);
  pruefe((await dok(b, pid)).length === 2, "Nichts davon wurde abgelegt");
  await app(b, "a.dialog = null; a.db.regeln.dokumente.maxMb = arg;", max);
  await ruhe(b);
  await zeilen.filter({ hasText: "Grundriss" }).locator("button[aria-label^='Umbenennen']").click();
  await ruhe(b);
  await b.locator(".dialog input").first().fill("Grundriss Küche Stand 12");
  await b.locator(".dialog select").selectOption({ label: "Vertrag/Auftrag" });
  await ruhe(b);
  pruefe(await b.locator(".dialog .schalter input").isChecked(), "Art mit Preisen stellt „Nur Büro“ von selbst an");
  await b.locator(".dialog select").selectOption({ label: "Plan/Zeichnung" });
  await b.locator(".dialog .schalter i").click();
  await b.locator(".dialog .btn.primary").click();
  await ruhe(b);
  d = await dok(b, pid);
  pruefe(d.find((x) => x.id === plan.id).name === "Grundriss Küche Stand 12.pdf" && d.find((x) => x.id === plan.id).nurBuero === false, "Umbenannt (Endung bleibt), wieder für alle");
  // drittes Dokument anlegen und löschen: bleibt als Vermerk, verschwindet aus der Liste
  await b.locator("input[data-dok-upload]").setInputFiles([{ name: "Irrtum.pdf", mimeType: "application/pdf", buffer: PDF("Irrtum") }]);
  await b.waitForFunction((id) => (Alpine.$data(document.body).db.projekte.find((p) => p.id === id).dokumente || []).length === 3 && !Alpine.$data(document.body).dokLaeuft, pid);
  await ruhe(b);
  await zeilen.filter({ hasText: "Irrtum" }).locator("button[aria-label^='Umbenennen']").click();
  await ruhe(b);
  await b.locator(".dialog .btn.gefahr").click(); // Rückfrage wird bestätigt (dialog-Handler)
  await ruhe(b);
  d = await dok(b, pid);
  const weg = d.find((x) => x.name === "Irrtum.pdf");
  pruefe(d.length === 3 && !!weg.geloescht && weg.geloeschtVon === "Michael Berger" && !weg.datei && (await zeilen.count()) === 2, "Gelöscht mit Vermerk (Eintrag bleibt für den Abgleich), aus der Liste verschwunden");

  console.log("3. Angebot senden legt genau dieses PDF einmal ab");
  await app(b, `a.gehe('projekt', arg, 'angebot');`, pid);
  await ruhe(b);
  const fassungenVorher = await app(b, `return (${P}.angebotFassungen || []).length;`, pid);
  await app(b, `return a.angebotPerMail(${P});`, pid);
  await b.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "versand");
  const anhang = await app(b, "const x = a.dialog.anhaenge[0]; return { name: x.name, groesse: x.blob.size, beleg: x.beleg };");
  const [laden] = await Promise.all([b.waitForEvent("download"), app(b, "a.mailAbschicken('eml');")]);
  await laden.cancel().catch(() => {});
  await b.waitForFunction(() => Alpine.$data(document.body).dialog?.offen);
  await app(b, "a.mailIstRaus();");
  await b.waitForFunction((id) => (Alpine.$data(document.body).db.projekte.find((p) => p.id === id).dokumente || []).some((x) => x.quelle === "versand"), pid);
  d = await dok(b, pid);
  const an = d.filter((x) => x.quelle === "versand");
  const fassung = await app(b, `const f = ${P}.angebotFassungen; return { n: f.length, id: f.at(-1).id };`, pid);
  pruefe(fassung.n === fassungenVorher + 1 && an.length === 1 && an[0].art === "angebot" && an[0].nurBuero === true && an[0].bezug === "angebot:" + fassung.id && an[0].groesse === anhang.groesse && /^Angebot .*\.pdf$/.test(an[0].name), "Gesendetes Angebot liegt als Dokument am Projekt: nur Büro, Bezug auf die Fassung, dieselbe Datei – " + JSON.stringify(an[0]).slice(0, 200));
  // dieselbe Fassung noch einmal senden: kein zweites Dokument
  await app(b, `a.fassungZeigen(${P}); return a.versandStart();`, pid);
  await b.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "versand");
  const [laden2] = await Promise.all([b.waitForEvent("download"), app(b, "a.mailAbschicken('eml');")]);
  await laden2.cancel().catch(() => {});
  await b.waitForFunction(() => Alpine.$data(document.body).dialog?.offen);
  await app(b, "a.mailIstRaus();");
  await b.clock.runFor(1500); await b.waitForTimeout(400);
  d = await dok(b, pid);
  pruefe(d.filter((x) => x.quelle === "versand").length === 1 && (await app(b, `return ${P}.angebotFassungen.length;`, pid)) === fassung.n, "Erneut gesendet: weiter genau ein Angebot-Dokument");
  // Herunterladen der gesendeten Fassung legt ebenfalls nichts doppelt ab
  await app(b, `a.fassungZeigen(${P});`, pid);
  await ruhe(b);
  const [laden3] = await Promise.all([b.waitForEvent("download"), app(b, "return a.pdfHerunterladen();")]);
  await laden3.cancel().catch(() => {});
  await b.clock.runFor(1000); await b.waitForTimeout(300);
  pruefe((await dok(b, pid)).filter((x) => x.quelle === "versand").length === 1, "PDF der Fassung heruntergeladen: weiter genau ein Dokument");
  await app(b, "a.druck = null; a.dialog = null; a.gehe('projekt', arg, 'dokumente');", pid);
  await ruhe(b);
  pruefe((await zeilen.count()) === 3 && /nur Büro/.test(await zeilen.filter({ hasText: "Angebot" }).innerText()), "Liste im Büro: drei Dokumente, das Angebot mit „nur Büro“");
  pruefe((await b.locator("main .chips:visible .chip").allInnerTexts()).join("|").includes("Angebot 1"), "Filter nach Art – " + (await b.locator("main .chips:visible .chip").allInnerTexts()).join(" | "));
  await bild(b, "1-pc-dokumente");
  const hatFotos = await app(b, `return a.dokFotos(${P}).length;`, pid);
  if (hatFotos) {
    await b.locator("main .chips:visible .chip", { hasText: "Fotos aus dem Projekt" }).click();
    await ruhe(b);
    pruefe((await b.locator("main .dok-foto:visible").count()) === hatFotos, `Sammelansicht „Fotos aus dem Projekt“ zeigt ${hatFotos} Foto(s) aus Aufmaß, Hinweisen und Co. (nur Verweise)`);
    await bild(b, "2-pc-fotos-sammlung");
    await b.locator("main .chips:visible .chip").first().click();
  } else {
    // Demo ohne Fotos an diesem Auftrag: ein Hinweis mit Foto, dann muss es in der Sammelansicht stehen
    await app(b, `const p = ${P}; return a.fotoAblegen(new Blob([Uint8Array.from(atob(arg[1]), c => c.charCodeAt(0))], { type: 'image/png' })).then(ref => { a.db.projekte.find(x => x.id === arg[0]).hinweise = [...(a.db.projekte.find(x => x.id === arg[0]).hinweise || []), { id: 'hf1', text: 'Wand schief', wer: 'Michael Berger', benutzerId: 'b2', zeit: new Date().toISOString(), wichtig: false, foto: ref, gelesen: {} }]; });`.replace("arg)", "arg[0])"), [pid, jpg.toString("base64")]);
    await ruhe(b);
    await b.locator("main .chips:visible .chip", { hasText: "Fotos aus dem Projekt" }).click();
    await ruhe(b);
    pruefe((await b.locator("main .dok-foto:visible").count()) === 1 && /Hinweis von Michael Berger/.test(await b.locator("main .dok-foto:visible").innerText()), "Sammelansicht „Fotos aus dem Projekt“: Foto aus dem Hinweis erscheint als Verweis");
    pruefe((await dok(b, pid)).length === 4, "… ohne dass es als Dokument kopiert wird");
    await bild(b, "2-pc-fotos-sammlung");
    await b.locator("main .chips:visible .chip").first().click();
  }

  console.log("4. Posteingang: Mail von Hand zuordnen, erscheint in der Akte");
  await b.waitForFunction(() => Alpine.$data(document.body).db.post.length > 3, null, { timeout: 60000 }).catch(() => {});
  const mail = await app(b, "const m = a.db.post.find(x => !x.projektId && !['spam', 'werbung'].includes(x.klasse) && x.betreff); return m ? { id: m.id, betreff: m.betreff, kundeId: m.kundeId || '' } : null;");
  pruefe(!!mail, "Demo: Mail ohne Projekt im Posteingang – " + mail?.betreff);
  pruefe((await app(b, `return a.dokMails(${P}).some(m => m.id === arg[1]);`.replace("arg)", "arg[0])"), [pid, mail.id])) === false || !!mail.kundeId, "Die Mail steht noch nicht in der Akte des Auftrags");
  await app(b, "a.pfMailZeigen(arg);", mail.id);
  await ruhe(b);
  await b.locator(".pf-links .btn", { hasText: "Projekt zuordnen" }).click();
  await ruhe(b);
  pruefe(await app(b, "return a.dialog?.art === 'mailProjekt';"), "„Projekt zuordnen“ öffnet die Auswahl");
  await b.locator(".dialog input[type=search]").fill(titel.split(" ")[0]);
  await ruhe(b);
  await bild(b, "3-pc-mail-zuordnen");
  await b.locator(".dialog .liste-zeile", { hasText: titel }).first().click();
  await ruhe(b);
  const m2 = await app(b, "const m = a.db.post.find(x => x.id === arg); return { projektId: m.projektId, kundeId: m.kundeId, hand: m.zuordnungHand, was: m.nachweis.at(-1).was };", mail.id);
  pruefe(m2.projektId === pid && m2.hand === true && /von Hand zugeordnet/.test(m2.was) && m2.kundeId === (await app(b, `return ${P}.kundeId;`, pid)), "Mail gehört jetzt zum Projekt (und dessen Kunden), Vermerk im Nachweis – " + m2.was);
  pruefe(/Projekt ändern/.test(await b.locator(".pf-links").innerText()), "Knopf heißt danach „Projekt ändern“");
  await app(b, "a.gehe('projekt', arg, 'akte');", pid);
  await ruhe(b);
  const karte = b.locator("main .card", { has: b.locator("h2", { hasText: /^Mails$/ }) });
  pruefe(await karte.isVisible() && (await karte.locator(".akte-mail").filter({ hasText: mail.betreff }).count()) === 1, "Akte: Karte „Mails“ zeigt die Mail mit Datum und Absender – " + (await karte.locator(".akte-mail").first().innerText()).replace(/\n/g, " | ").slice(0, 120));
  await karte.scrollIntoViewIfNeeded();
  await bild(b, "4-pc-akte-mails");
  await karte.locator(".akte-mail").filter({ hasText: mail.betreff }).click();
  await ruhe(b);
  await b.waitForFunction(() => Alpine.$data(document.body).seite === "posteingang", null, { timeout: 5000 }).catch(() => {});
  const offen = await app(b, "return { seite: a.seite, aktiv: a.pf.aktiv?.id || '', detail: a.pf.detail };");
  pruefe(offen.seite === "posteingang" && offen.aktiv === mail.id && offen.detail === true, "Tipp auf die Mail öffnet sie im Posteingang – " + JSON.stringify(offen));
  // Anhang einer Mail mit einem Tipp zum Projekt ablegen (Mail mit PDF, deren Datei auf dem Gerät liegt)
  const mitAnhang = await app(b, "for (const m of a.db.post) for (const x of m.anhaenge || []) if (a.anhangAblegbar(x) && /\\.pdf$/i.test(x.name)) return { id: m.id, anhang: x.id, name: x.name }; return null;");
  if (mitAnhang) {
    await app(b, "const m = a.db.post.find(x => x.id === arg[0]); a.mailProjektDialog(m); a.mailProjektSetzen(arg[1]); a.pfMailZeigen(arg[0]);", [mitAnhang.id, pid]);
    await ruhe(b);
    const vor = (await dok(b, pid)).length;
    // Die Demo-Mails bringen ihre Anhänge nicht mit: den Inhalt für diesen einen Tipp nachstellen
    await app(b, "a.anhangBytes = async () => new TextEncoder().encode(arg);", PDF("Anhang").toString("latin1"));
    await b.locator(".pf-anhang", { hasText: mitAnhang.name }).first().locator("button[aria-label^='Zum Projekt ablegen']").click();
    await b.waitForFunction(([id, n]) => (Alpine.$data(document.body).db.projekte.find((p) => p.id === id).dokumente || []).length > n || /nicht/.test(Alpine.$data(document.body).meldung || ""), [pid, vor]);
    d = await dok(b, pid);
    const ausMail = d.find((x) => x.quelle === "mail");
    if (ausMail) {
      pruefe(ausMail.bezug === `mail:${mitAnhang.id}:${mitAnhang.anhang}`, "Anhang mit einem Tipp als Dokument abgelegt – " + ausMail.name + " (" + ausMail.art + (ausMail.nurBuero ? ", nur Büro" : "") + ")");
      await ruhe(b);
      pruefe((await b.locator(".pf-anhang", { hasText: mitAnhang.name }).first().locator(".badge", { hasText: "am Projekt" }).count()) === 1, "Der Anhang zeigt danach „am Projekt“ statt des Knopfs");
    } else pruefe(false, "Anhang als Dokument abgelegt – " + (await app(b, "return a.meldung;")));
  } else console.log("  --  Demo ohne ablegbaren Anhang: „Zum Projekt ablegen“ hier nicht durchgespielt");
  const sichtbarBuero = (await dok(b, pid)).filter((x) => !x.geloescht);
  const frei = sichtbarBuero.filter((x) => !x.nurBuero).length;
  // Suche findet das Dokument über den Namen
  pruefe(await app(b, "return a.db.projekte.length && (() => { a.sucheText = 'Grundriss Stand'; return a.sucheErgebnis().flatMap(g => g.treffer).some(t => t.typ === 'Dokument' && t.titel.startsWith('Grundriss')); })();"), "Suche findet „Grundriss …“ als Dokument");
  await app(b, "a.sucheText = '';");
  await app(b, "a.gehe('einstellungen'); a.einstTab = 'dokumente';");
  await ruhe(b);
  pruefe((await b.locator("main .dok-art:visible").count()) === 9, "Einstellungen › Dokumente: Arten pflegbar");
  await bild(b, "5-pc-einstellungen-dokumente");
  await zu(b);

  console.log("5. Handy, Werkstatt (390 px): Unterlagen im Tagesplan");
  let w = await handy(ctx, profil, 30);
  pruefe(await app(w, "return a.werkstatt() === true;"), "Werkstatt-Ansicht ohne Preise");
  const tkarte = w.locator(".card.tagesplan", { hasText: titel });
  // Tagesplan erst fertig aufbauen lassen: entweder die Karte oder der Knopf für weitere Aufträge erscheint
  for (let i = 0; i < 50 && !(await tkarte.isVisible()) && !(await w.locator(".tp-weitere-knopf").isVisible()); i++) await w.waitForTimeout(100);
  if (!(await tkarte.isVisible()) && await w.locator(".tp-weitere-knopf").isVisible()) await w.locator(".tp-weitere-knopf").click(); // am Handy: weitere Aufträge aufklappen
  await tkarte.locator(".tp-mehr").waitFor({ timeout: 3000 }).catch(() => {});
  if (await tkarte.locator(".tp-mehr").isVisible().catch(() => false) && !(await tkarte.locator(".tp-details").isVisible())) { await tkarte.locator(".tp-mehr").click(); await tkarte.locator(".tp-details").waitFor(); } // Details der Karte aufklappen
  pruefe(await tkarte.isVisible(), "Auftrag steht im Tagesplan");
  const knopf = tkarte.locator(".btn", { hasText: "Unterlagen" });
  pruefe((await knopf.locator(".dok-zahl").innerText()) === String(frei), `Knopf „Unterlagen“ mit Zahl ${frei} (ohne das Angebot)`);
  pruefe(await tkarte.locator("label.btn", { hasText: /^Foto$/ }).isVisible(), "Knopf „Foto“ zum schnellen Hochladen");
  await knopf.scrollIntoViewIfNeeded();
  await ohneUeberlauf(w, "Tagesplan am Handy ohne Überlauf");
  await bild(w, "6-handy-tagesplan");
  await knopf.click();
  await ruhe(w);
  const liste = w.locator(".dialog .dok-zeile");
  const namen = await liste.locator("b").allInnerTexts();
  pruefe(namen.some((n) => n.startsWith("Grundriss")) && namen.some((n) => n.startsWith("Baustelle")), "Fenster „Unterlagen“ zeigt Plan und Foto – " + namen.join(" | "));
  pruefe(!namen.some((n) => /Angebot/.test(n)) && !(await w.locator(".dialog").innerText()).includes("Angebot AN"), "… nicht aber das abgelegte Angebot");
  pruefe((await liste.locator("button[aria-label^='Umbenennen']:visible").count()) === 0, "Fremde Dokumente kann die Werkstatt nicht ändern oder löschen");
  await w.waitForFunction(() => [...document.querySelectorAll(".dialog .dok-zeile img")].some((i) => i.offsetParent && i.naturalWidth > 1));
  await ohneUeberlauf(w, "Fenster „Unterlagen“ am Handy ohne Überlauf");
  await bild(w, "7-handy-unterlagen");
  // Plan öffnen
  pruefe(await pdfTab(ctx, () => liste.filter({ hasText: "Grundriss" }).locator(".dok-text").click()), "Monteur öffnet den Plan selbst (PDF in neuem Tab)");
  // Foto aus dem Fenster heraus ablegen
  await w.locator(".dialog-fuss input[type=file]").setInputFiles([{ name: "image.png", mimeType: "image/png", buffer: jpg }]);
  await w.waitForFunction(([id, n]) => (Alpine.$data(document.body).db.projekte.find((p) => p.id === id).dokumente || []).filter((x) => !x.geloescht && !x.nurBuero).length === n + 1 && !Alpine.$data(document.body).dokLaeuft, [pid, frei]);
  await ruhe(w);
  const neu = (await dok(w, pid)).at(-1);
  pruefe(neu.benutzerId === "b3" && neu.wer && neu.nurBuero === false && neu.art === "foto-baustelle" && neu.name === "image.jpg", "Werkstatt legt ein Foto ab: unter eigenem Namen, für alle – " + neu.wer);
  pruefe((await liste.count()) === frei + 1 && (await liste.filter({ hasText: "image.jpg" }).locator("button[aria-label^='Umbenennen']").count()) === 1, "Eigenes Foto steht sofort in der Liste und ist änderbar");
  await app(w, "a.dialog = null; a.gehe('projekt', arg, 'dokumente');", pid);
  await ruhe(w);
  pruefe((await w.locator("main .dok-zeile:visible").count()) === frei + 1 && !(await w.locator("main").innerText()).includes("Angebot AN"), "Reiter „Dokumente“ am Handy: gleiche Sicht, ohne Angebot");
  pruefe(await w.locator(".tabs .tab", { hasText: "Dokumente" }).isVisible(), "Reiter „Dokumente“ ist in der Werkstatt-Ansicht da");
  pruefe(!(await w.locator("main select option", { hasText: "Rechnung" }).count()), "Keine „nur Büro“-Arten zur Auswahl");
  pruefe(await w.locator(".tabs .tab.an").evaluate((t) => { const r = t.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }), "Der offene Reiter „Dokumente“ ist am Handy ganz im Bild");
  await ohneUeberlauf(w, "Reiter „Dokumente“ am Handy ohne Überlauf");
  await w.locator(".tabs").evaluate((t) => scrollTo(0, t.getBoundingClientRect().top + scrollY - 70));
  await bild(w, "8-handy-dokumente-hell");
  await app(w, "a.gehe('projekt', arg, 'akte');", pid);
  await ruhe(w);
  pruefe(!(await w.locator("main .card:visible", { has: w.locator("h2", { hasText: /^Mails$/ }) }).count()), "Werkstatt sieht die Karte „Mails“ nicht");
  pruefe(await app(w, "a.sucheText = 'Angebot'; const t = a.sucheErgebnis().flatMap(g => g.treffer).filter(t => t.typ === 'Dokument'); a.sucheText = ''; return t.length === 0;"), "Suche der Werkstatt findet das Angebot-Dokument nicht");
  await zu(w);

  console.log("6. Handy dunkel");
  const dunkel = await neueSeite("dunkel", { colorScheme: "dark", viewport: { width: 390, height: 844 } });
  await dunkel.page.close();
  w = await handy(dunkel.ctx, profil, 40);
  // eigener Kontext = eigener Gerätespeicher: Stand für das Bild übernehmen wir nicht, darum hier nur das Aussehen mit Demo-Daten
  const pid2 = await app(w, "return a.tagesplanProjekte()[0]?.p.id || a.db.projekte[0].id;");
  await app(w, "a.gehe('projekt', arg, 'dokumente');", pid2);
  await ruhe(w);
  await w.locator("input[data-dok-upload]").setInputFiles([{ name: "Ansicht Schrankwand.pdf", mimeType: "application/pdf", buffer: PDF("Ansicht") }, { name: "Baustelle.png", mimeType: "image/png", buffer: jpg }]);
  await w.waitForFunction((id) => (Alpine.$data(document.body).db.projekte.find((p) => p.id === id).dokumente || []).length === 2 && !Alpine.$data(document.body).dokLaeuft, pid2);
  await w.waitForFunction(() => [...document.querySelectorAll("main .dok-zeile img")].some((i) => i.offsetParent && i.naturalWidth > 1));
  await ohneUeberlauf(w, "Dunkel am Handy ohne Überlauf");
  await w.locator(".tabs").evaluate((t) => scrollTo(0, t.getBoundingClientRect().top + scrollY - 70));
  await bild(w, "9-handy-dokumente-dunkel");
  await app(w, "a.gehe('start');");
  await ruhe(w);
  await w.locator(".card.tagesplan .btn", { hasText: "Unterlagen" }).first().click();
  await ruhe(w);
  await bild(w, "10-handy-unterlagen-dunkel");
  await zu(w);
} catch (e) {
  console.log("  ABBRUCH  " + (e.stack || e));
  fehler.push(String(e.message || e));
} finally {
  await Promise.allSettled(konsoleOffen); // erst auslesen, dann schließen (sonst sind die Objekte weg)
  await browser.close();
  server.close();
}
for (const k of konsole) { console.log("  KONSOLE  " + k); fehler.push(k); }
console.log(fehler.length ? `\n${fehler.length} Fehler` : "\nAlles grün.");
process.exit(fehler.length ? 1 : 0);
