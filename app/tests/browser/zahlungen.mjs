// Browser-Test „Zahlungen, Mahnwesen, Offene Posten, Ausgangsbuch, E-Rechnung“ (Playwright, Chromium).
// Aufruf: node app/tests/browser/zahlungen.mjs
// 1. Abschlagsrechnung → Teilzahlung → offen stimmt → „Heute bezahlt“ gleicht aus; Zahlung löschen öffnet sie wieder.
// 2. Schlussrechnung, Datum zurückgesetzt → „Heute“ meldet sie überfällig, Mahnvorschlag → Mahnschreiben als PDF am
//    Projekt, Stufe an der Rechnung; zweite Stufe per Mail mit Mahngebühr; Mahnsperre.
// 3. Offene Posten und Rechnungsausgangsbuch mit Summen und CSV.
// 4. E-Rechnung: XML herunterladen und lesen (auch mit erechnung.js aus dem Posteingang), Format am Kunden,
//    Anhänge beim Senden (PDF mit eingebetteter XML und XML als eigene Datei).
// Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots nach $SCREENSHOTS (Standard /tmp/zahlungen).
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/zahlungen";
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

const fehler = [], konsole = [], fragen = [], ablehnen = { an: false };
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
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.message}${process.env.STAPEL ? " " + e.stack : ""}`));
  page.on("dialog", (d) => { fragen.push(d.message()); return ablehnen.an ? d.dismiss() : d.accept(); });
  // Adress- und Routendienst nachgestellt: Wasserburger Landstraße, 6,4 km, 11 Minuten
  await ctx.route(/^https:\/\//, (r) => {
    const u = r.request().url();
    if (/photon/.test(u)) return r.fulfill({ json: { features: [{ geometry: { coordinates: [11.69, 48.11] }, properties: { name: "Ziel", city: "München", countrycode: "DE" } }] } });
    if (/route\/v1/.test(u)) return r.fulfill({ json: { code: "Ok", routes: [{ distance: 6400, duration: 660 }] } });
    return r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" });
  });
  return { ctx, page };
}
const app = (page, f, arg) => page.evaluate(([f, arg]) => new (Object.getPrototypeOf(async function () {}).constructor)("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
async function klick(page, name, exakt = false) {
  const l = page.getByRole("button", { name, exact: exakt });
  for (let i = 0, n = await l.count(); i < n; i++) if (await l.nth(i).isVisible()) { await l.nth(i).click(); await page.waitForTimeout(350); return; }
  throw new Error("Knopf nicht sichtbar: " + name);
}
const sichtbar = async (page, name) => { const l = page.getByRole("button", { name }); for (let i = 0, n = await l.count(); i < n; i++) if (await l.nth(i).isVisible()) return true; return false; };
const papier = async (page) => { await page.waitForSelector(".druckansicht .papier"); await page.waitForTimeout(300); return (await page.locator(".druckansicht .papier").innerText()).replace(/\s+/g, " ").trim(); };
async function bild(page, name) { await app(page, "a.meldung = '';"); await page.waitForTimeout(300); await page.screenshot({ path: `${BILDER}/${name}.png` }); }
const zu = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash).then(() => page.waitForTimeout(350));

const dklick = async (page, name) => { await page.locator(".dialog").getByRole("button", { name }).first().click(); await page.waitForTimeout(350); };
const eu = async (page, n) => (await app(page, "return a.euro(arg)", n)).replace(/\s+/g, " ");
const cent = (n) => Math.round(Number(n) * 100);
const tagVor = (n) => { const d = new Date(Date.now() - n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const HEUTE = tagVor(0);
const stand = (page, id) => app(page, "const r = a.db.rechnungen.find(r => r.id === arg), s = a.zlStand(r); return { ...s, letzteMahnung: null, zahlungen: a.zlZahlungen(r).length, mahnungen: a.zlMahnungen(r).map(m => ({ stufe: m.stufe, name: m.name, gebuehr: m.gebuehr, frist: m.frist, offen: m.offen, wie: m.wie })), bezahltAm: r.bezahltAm || '', brutto: r.brutto, nr: r.nr, anzahlRoh: (r.zahlungen || []).length };", id);
async function ladeDatei(page, ausloesen) {
  const [d] = await Promise.all([page.waitForEvent("download"), ausloesen()]);
  const s = await d.createReadStream(); const teile = [];
  for await (const t of s) teile.push(t);
  return { name: d.suggestedFilename(), daten: Buffer.concat(teile) };
}

try {
  const { page } = await neueSeite("pc");
  await page.goto(`${BASIS}/index.html?demo=1&profil=zahlungen${Date.now()}`);
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo);
  await page.waitForTimeout(600);
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");

  console.log("1. Teilzahlung und „Heute bezahlt“");
  const pid = await app(page, "return a.db.projekte.find(p => a.db.status.indexOf(p.status) >= 3 && p.status !== 'Abgeschlossen' && a.kunde(p.kundeId)?.firma && p.positionen.length && !a.rechnungenVon(p).length).id");
  await zu(page, `#/projekt/${pid}/rechnung`);
  await page.locator("main .abschlag input").fill("40");
  await klick(page, "Abschlagsrechnung"); await page.waitForTimeout(1200);
  await app(page, "a.druck = null; a.dialog = null;");
  const r1 = await app(page, "return a.rechnungenVon(a.projekt)[0]?.id");
  let s = await stand(page, r1);
  pruefe(!!r1 && s.offen === s.brutto && s.status === "offen", `Abschlagsrechnung ${s.nr} ist offen mit ${s.brutto} €`);
  const zeile = page.locator("main .zl-zeile").filter({ hasText: s.nr });
  await zeile.getByRole("button", { name: "Heute bezahlt" }).waitFor({ state: "visible" });
  pruefe(await zeile.getByRole("button", { name: "Heute bezahlt" }).isVisible() && await zeile.getByRole("button", { name: "Teilzahlung" }).isVisible(), "Im Projekt stehen „Heute bezahlt“ und „Teilzahlung …“ an der offenen Rechnung");
  await zeile.getByRole("button", { name: "Teilzahlung" }).click(); await page.waitForTimeout(300);
  await page.locator(".dialog .zl-teil input[type=number]").fill("500");
  await page.locator(".dialog .zl-teil .feld").filter({ hasText: "Notiz" }).locator("input").fill("Kontoauszug 12");
  await bild(page, "teilzahlung-eingeben");
  await klick(page, "Zahlung buchen");
  s = await stand(page, r1);
  pruefe(s.zahlungen === 1 && cent(s.offen) === cent(s.brutto) - 50000 && s.status === "offen" && s.bezahltAm === "", `Nach 500 € Teilzahlung sind ${s.offen} € offen, die Rechnung bleibt offen`);
  const offenText = await page.locator(".dialog .zl-offen-zeile dd").innerText();
  pruefe(offenText.replace(/\s+/g, " ") === await eu(page, s.offen), `Fenster zeigt „Offen ${offenText}“`);
  pruefe(/Kontoauszug 12/.test(await page.locator(".dialog .zl-zahlung").first().innerText()), "Die Zahlung steht mit Datum, Art und Notiz in der Liste");
  await bild(page, "rechnung-teilbezahlt");
  // zu hoher Betrag und Datum vor der Rechnung werden abgewiesen
  await dklick(page, "Teilzahlung");
  await page.locator(".dialog .zl-teil input[type=number]").fill(String(s.brutto * 2));
  await klick(page, "Zahlung buchen");
  pruefe((await stand(page, r1)).zahlungen === 1 && /offen/i.test(await app(page, "return a.meldung")), "Mehr als der offene Betrag wird abgewiesen: " + await app(page, "return a.meldung"));
  await app(page, "a.dialog = null;"); await page.waitForTimeout(200);
  pruefe(/offen .*€/.test(await zeile.innerText()), "Liste im Projekt zeigt den offenen Rest: " + (await zeile.locator("small").first().innerText()));
  await zeile.getByRole("button", { name: "Heute bezahlt" }).click(); await page.waitForTimeout(300);
  s = await stand(page, r1);
  pruefe(s.ausgeglichen && s.offen === 0 && s.bezahltAm === HEUTE && s.status === "bezahlt" && s.zahlungen === 2, "„Heute bezahlt“ gleicht den Rest aus, „bezahlt am“ ist heute");
  pruefe(!(await zeile.getByRole("button", { name: "Heute bezahlt" }).isVisible()) && /bezahlt/.test(await zeile.locator(".badge").innerText()), "Bezahlte Rechnung hat keinen Knopf mehr, Marke „bezahlt“");
  const verlauf = await app(page, "return (a.projekt.verlauf || []).filter(v => /Zahlung/.test(v.text)).map(v => ({ t: v.text, b: !!v.nurBuero }))");
  pruefe(verlauf.length === 2 && verlauf.every((v) => v.b), "Zwei Verlaufseinträge, beide nur fürs Büro");
  const fest = await app(page, "const r = a.db.rechnungen.find(r => r.id === arg); return JSON.stringify([r.brutto, r.netto, r.positionen, r.firma, r.texte]);", r1);
  // löschen mit Rückfrage
  await zeile.locator(".liste-zeile").click(); await page.waitForTimeout(300);
  fragen.length = 0;
  await page.locator(".dialog .zl-zahlung").nth(1).getByRole("button", { name: "Zahlung löschen" }).click(); await page.waitForTimeout(300);
  s = await stand(page, r1);
  pruefe(fragen.some((t) => /löschen\?/.test(t)) && s.zahlungen === 1 && s.anzahlRoh === 2 && !s.ausgeglichen && s.bezahltAm === "" && cent(s.offen) === cent(s.brutto) - 50000, "Zahlung löschen fragt nach; die Rechnung ist wieder offen (Löschvermerk bleibt für den Abgleich)");
  await dklick(page, "Heute bezahlt");
  pruefe((await stand(page, r1)).ausgeglichen, "Wieder ausgeglichen");
  pruefe(fest === await app(page, "const r = a.db.rechnungen.find(r => r.id === arg); return JSON.stringify([r.brutto, r.netto, r.positionen, r.firma, r.texte]);", r1), "Die Rechnung selbst ist unverändert");
  await app(page, "a.dialog = null;");

  console.log("2. Überfällig, Mahnvorschlag, Mahnschreiben");
  await zu(page, `#/projekt/${pid}/rechnung`);
  await klick(page, "Schlussrechnung stellen"); await page.waitForTimeout(1200);
  if (await app(page, "return a.dialog?.art") === "abweichung") { await klick(page, "Als Nachtrag ausweisen"); await page.waitForTimeout(1200); }
  await app(page, "a.druck = null; a.dialog = null;");
  const r2 = await app(page, "return a.rechnungenVon(a.projekt).find(r => r.art !== 'Abschlagsrechnung')?.id");
  s = await stand(page, r2);
  const abzug = await app(page, "const r = a.db.rechnungen.find(r => r.id === arg); return { ab: (r.abzuege || []).length, rest: r.restNetto, netto: r.netto };", r2);
  pruefe(!!r2 && abzug.ab === 1 && abzug.rest < abzug.netto && s.offen === s.brutto, `Schlussrechnung ${s.nr} zieht den Abschlag ab, offen ${s.brutto} €`);
  // Rechnung „altern“: Datum 40 Tage zurück, vor 26 Tagen fällig (nur im Test; in der App ist die Rechnung fest)
  await app(page, "const r = a.db.rechnungen.find(r => r.id === arg[0]); r.datum = arg[1]; r.faelligAm = arg[2];", [r2, tagVor(40), tagVor(26)]);
  await zu(page, "#/heute"); await page.waitForTimeout(400);
  const heuteZeile = page.locator("main .zl-heute");
  const heuteText = (await heuteZeile.innerText()).replace(/\s+/g, " ");
  pruefe(heuteText.includes("1 Rechnung überfällig") && heuteText.includes(await eu(page, s.brutto)) && await heuteZeile.locator(".betrag").count() === 1, "„Heute“: " + heuteText);
  const vorschlagZeile = page.locator("main .zl-todo").filter({ hasText: s.nr });
  pruefe(/Zahlungserinnerung fällig/.test(await vorschlagZeile.innerText()), "„Heute“ schlägt die Zahlungserinnerung vor (gesendet wird nichts von allein)");
  await heuteZeile.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await bild(page, "heute-ueberfaellig");
  await heuteZeile.getByRole("button", { name: "Offene Posten" }).click(); await page.waitForTimeout(400);
  pruefe(/#\/rechnungen\/offen$/.test(page.url()) && await app(page, "return a.zl.filter") === "ueberfaellig", "Die Zeile führt zu den offenen Posten, Filter „Überfällig“");
  const opZeile = page.locator("main .zl-tabelle tbody tr").filter({ hasText: s.nr });
  const opText = (await opZeile.innerText()).replace(/\s+/g, " ");
  pruefe(opText.includes("26") && opText.includes(await app(page, "const k = a.db.rechnungen.find(r => r.id === arg).kunde; return k.firma || k.name", r2)) && opText.includes(await eu(page, s.brutto)), "Offene Posten: Kunde, 26 Tage überfällig, offener Betrag – " + opText);
  await bild(page, "offene-posten");
  await opZeile.getByRole("button", { name: "Zahlungserinnerung" }).click();
  const m1 = await papier(page);
  pruefe(m1.includes("Zahlungserinnerung zu Rechnung " + s.nr) && m1.includes("Offener Betrag") && !/undefined|null|\{\w+\}/.test(m1) && m1.includes(await eu(page, s.brutto)), "Mahnschreiben: Titel, offener Betrag, keine offenen Platzhalter");
  pruefe(m1.includes(await app(page, "return a.db.rechnungen.find(r => r.id === arg).firma.iban", r2)), "Mahnschreiben trägt die Bankverbindung der festgeschriebenen Rechnung");
  pruefe((await stand(page, r2)).mahnungen.length === 0, "Ansehen allein vermerkt nichts");
  await bild(page, "mahnschreiben");
  fragen.length = 0;
  await klick(page, "Per Post verschickt"); await page.waitForTimeout(2500);
  s = await stand(page, r2);
  pruefe(s.mahnungen.length === 1 && s.mahnungen[0].stufe === 1 && s.mahnungen[0].wie === "per Post" && s.mahnstufe === 1 && fragen.length === 1, "Stufe 1 ist an der Rechnung vermerkt (nach Rückfrage)");
  const dok = await app(page, "const p = a.db.projekte.find(p => p.id === arg); const d = (p.dokumente || []).filter(d => /^mahnung:/.test(d.bezug || '')); return d.map(d => ({ name: d.name, b: !!d.nurBuero, g: d.groesse, typ: d.typ, bezug: d.bezug }));", pid);
  pruefe(dok.length === 1 && dok[0].b && dok[0].g > 2000 && /pdf/.test(dok[0].typ), "Mahnschreiben liegt als PDF am Projekt (nur Büro): " + (dok[0]?.name || "–"));
  pruefe(await app(page, "return (a.db.projekte.find(p => p.id === arg).verlauf || []).some(v => /Zahlungserinnerung zu .* verschickt per Post/.test(v.text) && v.nurBuero)", pid), "Verlaufseintrag zur Mahnung (nur Büro)");
  pruefe(await app(page, "const r = a.db.rechnungen.find(r => r.id === arg); return a.zlVorschlag(r).stufe === 2 && !a.zlVorschlag(r).faellig", r2), "Nächste Stufe wird erst nach Ablauf der neuen Frist vorgeschlagen");
  // Frist der ersten Mahnung verstreichen lassen
  await app(page, "const r = a.db.rechnungen.find(r => r.id === arg[0]); r.mahnungen[0].datum = arg[1]; r.mahnungen[0].frist = arg[2];", [r2, tagVor(15), tagVor(8)]);
  await zu(page, "#/rechnungen/offen"); await app(page, "a.zl.filter = 'gemahnt'"); await page.waitForTimeout(300);
  pruefe(/Zahlungserinnerung/.test(await opZeile.locator("td").nth(7).innerText()), "Offene Posten zeigen die Mahnstufe");
  await opZeile.getByRole("button", { name: "1. Mahnung" }).click();
  await page.waitForSelector(".zl-mahnleiste");
  await page.locator(".zl-mahnleiste input[type=number]").fill("7.5"); await page.waitForTimeout(300);
  const m2 = await papier(page);
  const offen2 = Math.round((s.brutto + 7.5) * 100) / 100;
  if (process.env.STAPEL) console.log(m2);
  pruefe(m2.includes("1. Mahnung zu Rechnung") && m2.includes("Mahngebühr 1. Mahnung") && m2.includes(await eu(page, offen2)), "Mahngebühr steht als eigene Zeile und erhöht den offenen Betrag");
  await klick(page, "Per E-Mail senden"); await page.waitForTimeout(2500);
  const mail = await app(page, "const d = a.dialog; return d && { art: d.art, baustein: d.bausteinId, betreff: d.betreff, text: d.text, anh: (d.anhaenge || []).map(x => [x.name, x.blob.size, !!x.beleg]) };");
  pruefe(mail?.art === "versand" && mail.baustein === "tb-mahnung-2" && mail.anh.length === 1 && mail.anh[0][2], "Mail-Fenster mit dem Baustein der Stufe und dem Schreiben im Anhang");
  pruefe(mail.text.includes(s.nr) && mail.text.replace(/\s+/g, " ").includes(await eu(page, offen2)) && !/\{\w+\}/.test(mail.text + mail.betreff) && /Sie|Ihre/.test(mail.text), "Mailtext nennt Rechnungsnummer, offenen Betrag und Frist, ohne offene Platzhalter");
  await bild(page, "mahnung-mail");
  const eml = await ladeDatei(page, () => app(page, "a.mailAbschicken('eml')"));
  pruefe(/\.eml$/.test(eml.name) && eml.daten.includes("application/pdf"), "Mail-Datei mit PDF-Anhang: " + eml.name);
  await page.waitForTimeout(300);
  pruefe((await stand(page, r2)).mahnungen.length === 1, "Vor der Bestätigung ist nichts vermerkt");
  await klick(page, "Ja, als gesendet vermerken"); await page.waitForTimeout(1500);
  s = await stand(page, r2);
  pruefe(s.mahnungen.length === 2 && s.mahnungen[1].gebuehr === 7.5 && cent(s.offen) === cent(offen2) && s.gebuehren === 7.5, `Stufe 2 vermerkt, offen jetzt ${s.offen} € (mit Mahngebühr)`);
  pruefe(await app(page, "return (a.db.projekte.find(p => p.id === arg).dokumente || []).filter(d => /^mahnung:/.test(d.bezug || '')).length", pid) === 2, "Zweites Mahnschreiben am Projekt abgelegt");
  // Mahnsperre
  await app(page, "const r = a.db.rechnungen.find(r => r.id === arg[0]); r.mahnungen[1].datum = arg[1]; r.mahnungen[1].frist = arg[2];", [r2, tagVor(9), tagVor(4)]);
  pruefe(await app(page, "return a.zlVorschlag(a.db.rechnungen.find(r => r.id === arg)).faellig", r2), "Dritte Stufe wäre fällig");
  await zu(page, "#/rechnungen/offen"); await app(page, "a.zl.filter = 'alle'"); await page.waitForTimeout(300);
  await opZeile.locator(".zl-nr button").click(); await page.waitForTimeout(300);
  await bild(page, "rechnung-gemahnt");
  await page.locator(".dialog .schalter").filter({ hasText: "nicht mahnen" }).click(); await page.waitForTimeout(200);
  const grund = page.locator(".dialog .feld").filter({ hasText: "Grund" }).locator("input");
  await grund.fill("Reklamation offen"); await grund.blur(); await page.waitForTimeout(200);
  pruefe(await app(page, "const v = a.zlVorschlag(a.db.rechnungen.find(r => r.id === arg)); return !v.faellig && v.gesperrt === 'Reklamation offen'", r2), "Mahnsperre mit Grund: kein Vorschlag mehr");
  await app(page, "a.dialog = null;"); await page.waitForTimeout(200);
  pruefe(/Nicht mahnen: Reklamation offen/.test(await opZeile.innerText()) && !(await opZeile.getByRole("button", { name: "2. Mahnung" }).count() && await opZeile.getByRole("button", { name: "2. Mahnung" }).isVisible()), "Offene Posten zeigen die Sperre statt des Mahn-Knopfs");
  // Sperre am Kunden
  await app(page, "const r = a.db.rechnungen.find(r => r.id === arg); r.mahnsperre = null; a.kunde(r.kunde.id).mahnsperre = 'Stammkunde, ruft an';", r2);
  pruefe(await app(page, "return a.zlVorschlag(a.db.rechnungen.find(r => r.id === arg)).gesperrt", r2) === "Kunde: Stammkunde, ruft an", "Mahnsperre am Kunden gilt für seine Rechnungen");
  await app(page, "a.kunde(a.db.rechnungen.find(r => r.id === arg).kunde.id).mahnsperre = '';", r2);

  console.log("3. Offene Posten und Ausgangsbuch");
  // zweite, noch nicht fällige Rechnung bei einem anderen Kunden
  const pid2 = await app(page, "return a.db.projekte.find(p => a.db.status.indexOf(p.status) >= 3 && p.status !== 'Abgeschlossen' && p.positionen.length && !a.rechnungenVon(p).length && p.id !== arg).id", pid);
  await app(page, "const p = a.db.projekte.find(p => p.id === arg); await a.schlussErstellen(p); if (a.dialog?.art === 'abweichung') { await a.nachtragAlle?.(p); } a.druck = null;", pid2);
  await page.waitForTimeout(600);
  if (await app(page, "return a.dialog?.art") === "abweichung") { await klick(page, "Als Nachtrag ausweisen"); await page.waitForTimeout(1200); }
  await app(page, "a.druck = null; a.dialog = null;");
  const alle = await app(page, "return a.db.rechnungen.map(r => ({ nr: r.nr, brutto: r.brutto, netto: r.restNetto ?? r.netto, mwst: r.mwst, offen: a.zlStand(r).offen }))");
  pruefe(alle.length === 3, "Drei Rechnungen im Bestand");
  await zu(page, "#/rechnungen/offen"); await page.waitForTimeout(300);
  const summeOffen = alle.reduce((x, r) => x + cent(r.offen), 0) / 100;
  const kz = (await page.locator("main .kennzahlen").innerText()).replace(/\s+/g, " ");
  pruefe(kz.includes(await eu(page, summeOffen)) && kz.includes("2 Rechnungen") && kz.includes("1 Rechnung"), "Kennzahlen: offen gesamt und davon überfällig – " + kz);
  pruefe(await page.locator("main .zl-tabelle tbody tr").count() === 2 && (await page.locator("main .zl-tabelle tfoot").innerText()).replace(/\s+/g, " ").includes(await eu(page, summeOffen)), "Tabelle: zwei offene Posten, Summe stimmt");
  await page.locator("main .chip").filter({ hasText: "Überfällig" }).click(); await page.waitForTimeout(200);
  pruefe(await page.locator("main .zl-tabelle tbody tr").count() === 1, "Filter „Überfällig“ zeigt eine Rechnung");
  await page.locator("main .chip").filter({ hasText: "Alle" }).click();
  await page.locator("main .zl-sort select").selectOption("offen"); await page.waitForTimeout(200);
  const erste = await page.locator("main .zl-tabelle tbody tr").first().locator(".zl-nr b").innerText();
  pruefe(erste === [...alle].sort((x, y) => y.offen - x.offen)[0].nr, "Sortierung nach Betrag");
  const csv1 = await ladeDatei(page, () => klick(page, "CSV"));
  const z1 = csv1.daten.toString("utf8").replace(/^\ufeff/, "").trim().split("\r\n");
  pruefe(/^Offene_Posten_.*\.csv$/.test(csv1.name) && z1.length === 5 && /^Summe/.test(z1[3]) && z1[0].split(";").length >= 8 && /Mahnstufe/.test(z1[0]), "CSV der offenen Posten: Kopf, zwei Zeilen, Summen");
  await zu(page, "#/rechnungen/buch"); await page.waitForTimeout(300);
  const fuss = (await page.locator("main .zl-buch tfoot").innerText()).replace(/\s+/g, " ");
  const su = (f) => alle.reduce((x, r) => x + cent(r[f]), 0) / 100;
  pruefe(await page.locator("main .zl-buch tbody tr").count() === 3 && fuss.includes(await eu(page, su("netto"))) && fuss.includes(await eu(page, su("mwst"))) && fuss.includes(await eu(page, su("brutto"))), "Ausgangsbuch: drei Rechnungen, Summen netto/USt/brutto stimmen – " + fuss);
  const nummern = await page.locator("main .zl-buch tbody .zl-nr b").allInnerTexts();
  pruefe(nummern.join() === [...nummern].sort((x, y) => x.localeCompare(y, "de", { numeric: true })).join(), "Ausgangsbuch ist nach Nummer sortiert");
  await bild(page, "ausgangsbuch");
  await page.locator("main .zl-sort select").selectOption(tagVor(40).slice(0, 7)); await page.waitForTimeout(200);
  pruefe(await page.locator("main .zl-buch tbody tr").count() === 1, "Zeitraum „Monat“ filtert (die zurückdatierte Rechnung)");
  await page.locator("main .zl-sort select").selectOption("alle"); await page.waitForTimeout(200);
  const csv2 = await ladeDatei(page, () => klick(page, "CSV"));
  const z2 = csv2.daten.toString("utf8").replace(/^\ufeff/, "").trim().split("\r\n");
  pruefe(z2.length === 5 && /Summe/.test(z2[4]) && /Bezahlt am/.test(z2[0]), "CSV des Ausgangsbuchs: Kopf, drei Zeilen, Summe");
  await zu(page, "#/rechnungen"); await page.waitForTimeout(300);
  pruefe(await page.locator("main .zl-zeile").count() === 3 && await page.locator("main .zl-zeile .zl-aktion:visible").count() === 2, "Liste „Alle“: Knöpfe an den zwei offenen Rechnungen");
  await bild(page, "rechnungen-alle");
  // DATEV-Ausgang: klarer Hinweis und Lösung, wenn der Debitor fehlt
  // Auslieferungszustand nachstellen: Kundennummern liegen unter dem Debitorenbereich
  await app(page, "a.db.datev.debitorStart = 20000; a.db.datev.sammeldebitor = ''; a.db.datev.beraternummer = '1001'; a.db.datev.mandantennummer = '1';");
  await klick(page, "Für den Steuerberater"); await page.waitForTimeout(600);
  await app(page, "a.dialog.opt.zeitraum = 'frei'; a.dialog.opt.von = arg; a.dialog.opt.bis = a.db.rechnungen.map(r => r.datum).sort().at(-1); a.datevVorschau();", tagVor(60)); await page.waitForTimeout(500);
  const dv = await app(page, "return { fehler: a.dialog.vorschau.fehler.map(f => f.grund), fehlt: a.zlDebitorFehlt().length }");
  if (dv.fehlt) {
    pruefe(dv.fehler.some((t) => /Kein Debitor/.test(t)) && await page.locator(".dialog .zl-debitor").isVisible(), "DATEV: Hinweis „Kunden ohne Debitorennummer“ mit Lösungsweg");
    await bild(page, "datev-debitor");
    await klick(page, "Debitorennummern vergeben"); await page.waitForTimeout(500);
    const dn = await app(page, "return { fehler: a.dialog.vorschau.fehler.map(f => f.grund), nr: a.db.rechnungen.map(r => a.kunde(r.kunde.id)?.debitor), start: a.db.datev.debitorStart }");
    pruefe(!dn.fehler.some((t) => /Kein Debitor/.test(t)) && dn.nr.every((n) => Number(n) >= dn.start), "Nach „Debitorennummern vergeben“ ist der Fehler weg: " + [...new Set(dn.nr)].join(", "));
  } else pruefe(!dv.fehler.some((t) => /Kein Debitor/.test(t)), "DATEV: Demo-Kunden haben schon Debitoren");
  await app(page, "a.dialog = null;");

  console.log("4. E-Rechnung");
  const kid = await app(page, "return a.db.rechnungen.find(r => r.id === arg).kunde.id", r2);
  pruefe(await app(page, "return a.erFormat(a.db.rechnungen.find(r => r.id === arg))", r2) === "zugferd", "Geschäftskunde bekommt nach dem Standard ZUGFeRD");
  await app(page, "a.rechnungOeffnen(a.db.rechnungen.find(r => r.id === arg))", r2); await page.waitForTimeout(300);
  const xmlDatei = await ladeDatei(page, () => klick(page, "E-Rechnung (XML)"));
  const xml = xmlDatei.daten.toString("utf8");
  const gelesen = await page.evaluate(async (xml) => {
    const d = new DOMParser().parseFromString(xml, "application/xml");
    const t = (n) => d.getElementsByTagNameNS("*", n)[0]?.textContent.trim() || "";
    const mod = await import("./js/erechnung.js");
    const lesen = mod.erechnungLesen || mod.lesen;
    let rund = null; try { rund = lesen(xml); } catch (e) { rund = { fehler: String(e) }; }
    return { fehler: d.getElementsByTagName("parsererror").length, wurzel: d.documentElement.localName, kennung: d.getElementsByTagNameNS("*", "GuidelineSpecifiedDocumentContextParameter")[0]?.textContent.trim(), typ: t("TypeCode"), brutto: t("GrandTotalAmount"), zahl: t("DuePayableAmount"), abzug: t("AllowanceTotalAmount"), iban: t("IBANID"), rund };
  }, xml);
  s = await stand(page, r2);
  pruefe(/\.xml$/.test(xmlDatei.name) && !gelesen.fehler && gelesen.wurzel === "CrossIndustryInvoice" && gelesen.kennung === "urn:cen.eu:en16931:2017" && gelesen.typ === "380", "E-Rechnung (XML) heruntergeladen: CII, EN 16931 – " + xmlDatei.name);
  pruefe(cent(gelesen.brutto) === cent(s.brutto) && cent(gelesen.zahl) === cent(s.brutto) && cent(gelesen.abzug) > 0 && xml.includes(s.nr), `XML: Brutto ${gelesen.brutto}, Abschlag als Abzug ${gelesen.abzug}, Zahlbetrag ${gelesen.zahl}`);
  pruefe(gelesen.rund && !gelesen.rund.fehler?.length && gelesen.rund.nummer === s.nr && cent(gelesen.rund.brutto ?? gelesen.rund.summen?.brutto) === cent(s.brutto), "Rundlauf: der Posteingang (erechnung.js) liest die eigene E-Rechnung mit demselben Brutto" + (process.env.STAPEL ? JSON.stringify(gelesen.rund) : ""));
  await app(page, "a.dialog = null;");
  // PDF-Knopf der Rechnung: bei einem ZUGFeRD-Kunden steckt die XML im heruntergeladenen PDF
  await app(page, "a.rechnungDrucken(a.db.rechnungen.find(r => r.id === arg))", r2);
  await papier(page);
  pruefe(!/Skonto/.test(await papier(page)), "Ohne eingestelltes Skonto steht keins auf der Rechnung");
  const pdfDatei = await ladeDatei(page, () => klick(page, "PDF", true));
  await writeFile(`${BILDER}/rechnung-zugferd.pdf`, pdfDatei.daten);
  const drin = await page.evaluate(async (b64) => { const m = await import("./js/pdfAnhang.js"); const g = m.pdfAnhangLesen(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))); return g ? g.text : ""; }, pdfDatei.daten.toString("base64"));
  pruefe(pdfDatei.daten.subarray(0, 5).toString() === "%PDF-" && drin === xml, "PDF-Knopf: die heruntergeladene Rechnung enthält dieselbe XML (" + pdfDatei.name + ")");
  await page.waitForTimeout(800);
  await app(page, "a.druck = null;");
  // Format am Kunden: XRechnung braucht die Leitweg-ID
  await app(page, "a.kundeBearbeiten ? a.kundeBearbeiten(a.kunde(arg)) : (a.dialog = { art: 'kunde', daten: a.kunde(arg) })", kid); await page.waitForTimeout(300);
  const wahl = page.locator(".dialog .feld").filter({ hasText: "Rechnung als E-Rechnung" }).locator("select");
  pruefe(await wahl.isVisible() && /Standard \(ZUGFeRD/.test(await wahl.locator("option").first().innerText()), "Am Kunden: „Rechnung als E-Rechnung“ mit dem Standard");
  await wahl.selectOption("xrechnung"); await page.waitForTimeout(200);
  await bild(page, "kunde-erechnung");
  await klick(page, "Fertig");
  let xr = await app(page, "const e = a.erBauen(a.db.rechnungen.find(r => r.id === arg)); return { f: e.format, fehler: e.fehler, n: e.xml.length };", r2);
  pruefe(xr.f === "xrechnung" && xr.fehler.some((t) => /Leitweg/.test(t)) && xr.n === 0, "XRechnung ohne Leitweg-ID wird verständlich gemeldet: " + xr.fehler.join("; "));
  await app(page, "a.kunde(arg).leitwegId = '09-123456-12'; if (!a.kunde(arg).email) a.kunde(arg).email = 'einkauf@example.org';", kid);
  xr = await app(page, "const e = a.erBauen(a.db.rechnungen.find(r => r.id === arg)); return { fehler: e.fehler, ok: e.xml.includes('xrechnung_3.0') && e.xml.includes('09-123456-12'), name: e.name };", r2);
  pruefe(!xr.fehler.length && xr.ok, "Mit Leitweg-ID entsteht die XRechnung: " + xr.name + (xr.fehler.length ? " – " + xr.fehler.join("; ") : ""));
  // Senden: Sichtkopie (PDF mit eingebetteter XML) und XML als eigene Datei
  await app(page, "a.rechnungDrucken(a.db.rechnungen.find(r => r.id === arg))", r2);
  await papier(page);
  await klick(page, "Per E-Mail senden"); await page.waitForTimeout(2500);
  const anh = await app(page, "const d = a.dialog; if (d?.art !== 'versand') return null; const m = await import('./js/pdfAnhang.js'); const aus = []; for (const x of d.anhaenge) { const b = new Uint8Array(await x.blob.arrayBuffer()); let drin = ''; if (/pdf$/.test(x.name)) { const g = m.pdfAnhangLesen(b); drin = g ? g.name + ':' + (g.text || new TextDecoder().decode(g.bytes || new Uint8Array())).includes('CrossIndustryInvoice') : ''; } aus.push({ name: x.name, n: b.length, beleg: !!x.beleg, fest: !!x.fest, hinweis: x.hinweis || '', drin, kopf: new TextDecoder().decode(b.slice(0, 5)) }); } return aus;");
  pruefe(anh?.length === 2 && anh[0].kopf === "%PDF-" && anh[0].beleg && /\.xml$/.test(anh[1].name) && anh[1].fest, "Beim Senden hängen PDF und XML an: " + (anh || []).map((x) => x.name).join(", "));
  pruefe(anh?.[0].drin === "factur-x.xml:true", "Im PDF steckt die XML zusätzlich (Sichtkopie, kein geprüftes PDF/A-3)");
  pruefe(await page.locator(".dialog .anhang").nth(1).locator("button[aria-label='Anhang entfernen']").isHidden(), "Die XML lässt sich im Mail-Fenster nicht versehentlich entfernen");
  await bild(page, "rechnung-senden-xrechnung");
  await app(page, "a.dialog = null; a.druck = null;");

  console.log("5. Werkstatt, Handy, Dunkel");
  await zu(page, "#/heute");
  const rolle = await app(page, "const r = a.db.rollen.find(r => !r.preise); const b = r && a.db.benutzer.find(b => b.rolle === r.id); if (!b) return ''; const vor = a.geraet.benutzerId; a.geraet.benutzerId = b.id; await new Promise(ok => setTimeout(ok, 300)); const aus = { w: a.werkstatt(), heute: a.zlHeute(), liste: a.zlHeuteListe().length, sicht: document.querySelectorAll('main .zl-heute, main .zl-todo').length && [...document.querySelectorAll('main .zl-heute, main .zl-todo')].some(e => e.offsetParent) }; a.geraet.benutzerId = vor; await new Promise(ok => setTimeout(ok, 300)); return aus;");
  if (rolle) pruefe(rolle.w && rolle.heute === null && rolle.liste === 0 && !rolle.sicht, "Werkstatt-Ansicht: keine überfälligen Rechnungen, keine Beträge");
  for (const [name, breite, hoehe] of [["pc", 1440, 900], ["handy", 390, 844]]) {
    await page.setViewportSize({ width: breite, height: hoehe });
    for (const farbe of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: farbe });
      const z = `${name}-${farbe === "dark" ? "dunkel" : "hell"}`;
      await zu(page, "#/heute"); await page.locator("main .zl-heute").evaluate((e) => e.scrollIntoView({ block: "center" })); await bild(page, `${z}-heute`);
      await app(page, "a.zl.filter = 'alle'"); await zu(page, "#/rechnungen/offen"); await bild(page, `${z}-offene-posten`);
      if (name === "pc") pruefe(await page.locator("main .tabelle-rahmen").first().evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `${z}: die Tabelle der offenen Posten passt ohne Schieben`);
      await zu(page, "#/rechnungen/buch"); await bild(page, `${z}-ausgangsbuch`);
      await zu(page, "#/rechnungen"); await bild(page, `${z}-rechnungen`);
      await app(page, "a.rechnungOeffnen(a.db.rechnungen.find(r => r.id === arg)); a.zlTeilAuf();", r2); await page.waitForTimeout(300); await bild(page, `${z}-rechnung`);
      await app(page, "a.dialog = null; a.einstTab = 'zahlungen';"); await zu(page, "#/einstellungen"); await page.waitForTimeout(200);
      await app(page, "a.meldung = '';"); await page.screenshot({ path: `${BILDER}/${z}-einstellungen.png`, fullPage: true });
      await app(page, "a.kunde(arg[1]).mahnsperre = ''; a.db.rechnungen.find(r => r.id === arg[0]).mahnsperre = null; a.zlMahnen(a.db.rechnungen.find(r => r.id === arg[0]));", [r2, kid]);
      await papier(page); await bild(page, `${z}-mahnschreiben`);
      await app(page, "a.druck = null;");
      const breit = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      pruefe(breit <= 1, `${z}: nichts ragt seitlich hinaus`);
    }
  }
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
