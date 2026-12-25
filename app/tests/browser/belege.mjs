// Browser-Test „Belege festschreiben“ (Playwright, Chromium). Aufruf: node app/tests/browser/belege.mjs
// 1. Angebot senden → Stundensatz, Materialpreise und Firmendaten ändern → gesendetes Angebot unverändert, Hinweis
//    im Reiter Angebot, neue Fassung, frühere Fassung bleibt.
// 2. Auftrag: Preise eingefroren; Stückzahl ändern → vor der Schlussrechnung klären, Nachtrag mit eigener Menge.
// 3. Rechnung: Nachdruck nach Bank- und Adresswechsel identisch, kein „undefined“; ohne IBAN keine Rechnung;
//    Abschlag ohne Leistungsdatum; Projekt mit Rechnung lässt sich nicht löschen; Eingabegrenzen.
// 4. Zwei Geräte an einer Teamdatei (?profil=…&opfs=…): keine doppelte Rechnungsnummer; doppelt vergebene Nummern
//    werden beim Zusammenführen gelöst (Projekt, Kunde) bzw. dem Büro gemeldet (Rechnung); ohne Verbindung Rückfrage.
// Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots nach $SCREENSHOTS (Standard /tmp/belege).
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/belege";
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
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.message}`));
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
const WERTE_AENDERN = "a.db.werte.stundensatz = Number(a.db.werte.stundensatz) + 8; a.db.werte.stundensatzMontage = Number(a.db.werte.stundensatzMontage) + 8; for (const m of a.db.materialien) m.preis = Math.round(m.preis * 120) / 100;";
const FIRMA_AENDERN = "Object.assign(a.db.firma, { name: 'Neue Firma GmbH', strasse: 'Neue Str. 9', plz: '80331', ort: 'München', bank: 'Andere Bank', iban: 'DE11 1111 1111 1111 1111 11', bic: 'NEUBIC' }); a.db.texte.rechnungSchluss = 'Neuer Schlusstext.'; a.db.texte.angebotSchluss = 'Neuer Angebotsschluss.'; a.db.werte.zahlungszielTage = 30;";

try {
  // ============ 1 bis 3: ein Gerät, Demo-Betrieb ============
  const { page } = await neueSeite("pc");
  await page.goto(`${BASIS}/index.html?demo=1&profil=belege${Date.now()}`);
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo);
  await page.waitForTimeout(600);
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");

  console.log("1. Angebot senden, Werte ändern");
  const tisch = await app(page, "return a.db.projekte.find(p => !p.angebotInfo?.gesendet && p.positionen.length && a.db.status.indexOf(p.status) < 2).id");
  await zu(page, `#/projekt/${tisch}/angebot`);
  await klick(page, "Angebot senden");
  await klick(page, "Schon verschickt");
  const f1 = await app(page, "const p = a.projekt; const f = a.angebotLetzte(p); return f && { n: p.angebotFassungen.length, brutto: f.brutto, live: a.rech(p).brutto, pos: f.positionen.length, firma: f.firma.name, text: f.texte.schluss, nr: f.nr };");
  pruefe(f1 && f1.n === 1 && f1.brutto === f1.live && f1.pos > 0 && !!f1.firma && !!f1.text && /^AN-/.test(f1.nr), "Beim Senden ist der Stand festgehalten (Positionen, Summen, Firma, Texte)");
  pruefe(/Gesendet am \d\d\.\d\d\.\d{4} über /.test(await page.locator("main .angebot-stand").innerText()), "Reiter Angebot: „Gesendet am … über … €“");
  pruefe(!(await page.locator("main .angebot-abweichung").count()), "Ohne Änderung kein Abweichungs-Hinweis");
  await klick(page, "Gesendetes Angebot ansehen und drucken");
  const a1 = await papier(page);
  pruefe(!/undefined|null/.test(a1) && a1.includes(f1.nr), "Angebots-Druck ohne „undefined“");
  await klick(page, "Zurück");
  await app(page, WERTE_AENDERN + FIRMA_AENDERN);
  await page.waitForTimeout(400);
  const ab = await app(page, "return { ...a.angebotAbweichung(a.projekt), live: a.rech(a.projekt).brutto, fest: a.angebotLetzte(a.projekt).brutto };");
  pruefe(ab.abweichend && ab.live > ab.fest && ab.fest === f1.brutto, `Kalkulation rechnet neu (${ab.live}), gesendetes Angebot bleibt (${ab.fest})`);
  const hinweis = await page.locator("main .angebot-abweichung").innerText();
  pruefe(/Die Kalkulation weicht vom gesendeten Angebot ab \(\+/.test(hinweis), "Hinweis „Die Kalkulation weicht vom gesendeten Angebot ab (+…)“");
  await bild(page, "angebot-abweichung");
  await klick(page, "Gesendetes Angebot ansehen", true);
  const a2 = await papier(page);
  pruefe(a2 === a1, "Gesendetes Angebot druckt nach Preis-, Text- und Firmenwechsel unverändert");
  const pdf = await app(page, "const x = await a.pdfAusDruck(); return x.blob.size;");
  pruefe(pdf > 3000, "PDF aus der festgehaltenen Fassung entsteht");
  await klick(page, "Zurück");
  await klick(page, "Aktuellen Stand ansehen");
  const a3 = await papier(page);
  pruefe(a3 !== a1 && a3.includes("Neue Firma GmbH") && a3.includes("Neuer Angebotsschluss."), "Der aktuelle Stand zeigt die neuen Werte");
  await klick(page, "Zurück");
  await klick(page, "Neue Fassung senden");
  await klick(page, "Schon verschickt");
  const f2 = await app(page, "const p = a.projekt; return { n: p.angebotFassungen.length, alt: p.angebotFassungen[0].brutto, neu: p.angebotFassungen[1].brutto, abw: a.angebotAbweichung(p).abweichend };");
  pruefe(f2.n === 2 && f2.alt === f1.brutto && f2.neu === ab.live && !f2.abw, "Neue Fassung festgehalten, die frühere bleibt erhalten");
  pruefe((await page.locator("main .fassungen .liste-zeile").count()) === 2, "Liste der gesendeten Fassungen");
  await bild(page, "angebot-fassungen");

  console.log("2. Auftrag eingefroren, Nachtrag");
  const kueche = await app(page, "return a.db.projekte.find(p => p.auftragStand?.fest && p.positionen.length > 2 && !a.rechnungenVon(p).length).id");
  await zu(page, `#/projekt/${kueche}/kalkulation`);
  const vor = await app(page, "const p = a.projekt; return { netto: a.rech(p).netto, auftrag: p.auftragStand.netto, offen: a.nachtrag(p).offen };");
  await app(page, WERTE_AENDERN); await page.waitForTimeout(300);
  const nach = await app(page, "const p = a.projekt; const x = a.rech(p).positionen[0]; return { netto: a.rech(p).netto, offen: a.nachtrag(p).offen, heute: x.heuteGesamt, gesamt: x.gesamt, kosten: a.rech(p).lohn };");
  pruefe(vor.netto === vor.auftrag && nach.netto === vor.netto && nach.offen === 0, `Auftrag bleibt bei ${vor.netto} € netto, auch nach Stundensatz und Materialpreis`);
  pruefe(nach.heute > nach.gesamt, "Mit heutigen Werten wäre die Position teurer (wird nur angezeigt)");
  await page.locator("main .pos-kopf").first().click(); await page.waitForTimeout(300);
  const festText = await page.locator("main .preis-fest").first().innerText();
  pruefe(/Preis laut Auftrag vom \d\d\.\d\d\.\d{4}; mit heutigen Werten wären es /.test(festText), "Rechenweg: „Preis laut Auftrag vom …; mit heutigen Werten wären es … €“");
  await bild(page, "kalkulation-preis-fest");
  const stueck = page.locator("main .pos-inhalt .feld").filter({ hasText: "Stück" }).locator("input").first();
  await stueck.fill("2.5"); await stueck.blur(); await page.waitForTimeout(200);
  pruefe(await app(page, "return a.projekt.positionen[0].stueck") === 3 && (await stueck.inputValue()) === "3", "Stückzahl 2,5 wird zur ganzen Zahl");
  const alt = await app(page, "const p = a.projekt, f = p.auftragStand.fest[p.positionen[0].id]; return { einzel: f.einzel, stueck: f.stueck, ohne: f.ohne };");
  await stueck.fill(String(alt.stueck + 1)); await stueck.blur(); await page.waitForTimeout(300);
  const np = await app(page, "const n = a.nachtrag(a.projekt); return { offen: n.offen, diff: n.differenz };");
  pruefe(np.offen === 1 && Math.abs(np.diff - alt.ohne) < 0.005, `Ein Stück mehr: Abweichung ${np.diff} € = beauftragter Stückpreis ohne Anfahrt`);
  await zu(page, `#/projekt/${kueche}/rechnung`);
  await klick(page, "Rechnung über alles stellen");
  pruefe(await app(page, "return a.dialog?.art") === "abweichung" && !(await app(page, "return a.rechnungenVon(a.projekt).length")), "Schlussrechnung: Abweichung muss erst geklärt werden");
  await bild(page, "rechnung-abweichung");
  await klick(page, "Als Nachtrag ausweisen"); await page.waitForTimeout(1200);
  const re = await app(page, "const r = a.rechnungenVon(a.db.projekte.find(p => p.id === arg))[0]; return r && { nr: r.nr, pos: r.positionen.slice(0, 2), netto: r.netto, firma: r.firma?.name, texte: r.texte, ld: r.leistungsdatum };", kueche);
  pruefe(re && re.pos[0].menge === alt.stueck && re.pos[0].einzel === alt.einzel && re.pos[0].gesamt === Math.round(alt.einzel * alt.stueck * 100) / 100, "Rechnung: Ursprungsposition mit Menge und Einzelpreis des Auftrags");
  pruefe(re && /^Nachtrag zu/.test(re.pos[1].titel) && re.pos[1].menge === 1 && re.pos[1].einzel === alt.ohne, "Rechnung: Nachtrag als eigene Position 1 × Stückpreis");
  pruefe(re && Math.abs(re.netto - (vor.netto + alt.ohne)) < 0.005, "Rechnungssumme = Auftrag + Nachtrag");

  console.log("3. Rechnung: Nachdruck, Pflichtangaben, Abschlag, Löschen, Grenzen");
  const r1 = await papier(page);
  pruefe(!/undefined|null/.test(r1) && r1.includes("Neue Firma GmbH") && r1.includes("IBAN DE11 1111"), "Rechnungsdruck ohne „undefined“, mit Bankverbindung");
  await bild(page, "rechnung-druck");
  await klick(page, "Zurück");
  await app(page, "Object.assign(a.db.firma, { name: 'Ganz andere Firma', strasse: 'Umzugsweg 1', bank: 'Dritte Bank', iban: 'DE22 2222 2222 2222 2222 22', steuernr: '999/999/99999' }); a.db.texte.rechnungSchluss = 'Noch ein anderer Text.'; a.db.texte.gruss = 'Servus'; a.db.werte.zahlungszielTage = 60;");
  await app(page, "a.rechnungDrucken(a.db.rechnungen.find(r => r.nr === arg));", re.nr);
  const r2 = await papier(page);
  pruefe(r2 === r1, "Nachdruck nach Bank-, Adress- und Textwechsel identisch");
  pruefe((await app(page, "const x = await a.pdfAusDruck(); return x.blob.size;")) > 3000, "Rechnungs-PDF entsteht");
  await klick(page, "Zurück");
  // alte Rechnung ohne festgehaltene Firma: wie bisher aus dem aktuellen Stand
  await app(page, "const r = JSON.parse(JSON.stringify(a.db.rechnungen.find(r => r.nr === arg))); delete r.firma; delete r.texte; r.id = 'alt1'; r.nr = 'RE-ALT-1'; r.storniert = true; a.db.rechnungen.push(r); a.rechnungDrucken(r);", re.nr);
  const r3 = await papier(page);
  pruefe(r3.includes("Ganz andere Firma") && r3.includes("Servus") && !/undefined|null/.test(r3), "Alte Rechnung ohne Snapshot druckt weiter aus dem aktuellen Stand");
  await klick(page, "Zurück");
  // ohne IBAN keine Rechnung
  const zwei = await app(page, "return a.db.projekte.find(p => p.auftragStand && p.kundeId && !a.rechnungenVon(p).length).id");
  await zu(page, `#/projekt/${zwei}/rechnung`);
  await app(page, "a.db.firma.iban = ''; delete a.db.firma.bic;"); await page.waitForTimeout(200);
  pruefe(/Noch keine Rechnung möglich.*IBAN/s.test(await page.locator("main").innerText()), "Reiter Rechnung nennt, was in den Firmendaten fehlt");
  const zahl = await app(page, "return a.db.rechnungen.length");
  await klick(page, "Abschlagsrechnung");
  pruefe(await app(page, "return a.dialog?.art === 'hinweis' && a.db.rechnungen.length === arg", zahl), "Ohne IBAN entsteht keine Rechnung, sondern ein klarer Hinweis");
  await bild(page, "rechnung-firma-fehlt");
  await klick(page, "Zu den Firmendaten");
  pruefe(page.url().endsWith("#/einstellungen") && await app(page, "return a.einstTab === 'firma'"), "Sprung zu Einstellungen › Firma");
  // Angebot ohne Bank und mit leeren Feldern: kein „undefined“, keine leeren Trenner
  await app(page, "Object.assign(a.db.firma, { telefon: '', fax: '', web: '', register: '', inhaber: '', zusatz: '' }); delete a.db.firma.email; a.druck = { art: 'angebot', id: arg };", zwei);
  const leer = await papier(page);
  pruefe(!/undefined|null|Tel\. *$|Tel\. (?=Fax|[A-Z]{2}\d)| · ·|IBAN *$/.test(leer) && !leer.includes("Tel. USt"), "Leere Firmenfelder: kein „undefined“, keine leeren Trenner");
  await klick(page, "Zurück");
  await app(page, "a.db.firma.iban = 'DE22 2222 2222 2222 2222 22';");
  await zu(page, `#/projekt/${zwei}/rechnung`);
  await klick(page, "Abschlagsrechnung"); await page.waitForTimeout(1000);
  const abschlag = await papier(page);
  pruefe(abschlag.includes("Abschlag auf noch zu erbringende Leistung") && !abschlag.includes("Leistungsdatum") && await app(page, "return a.druckRechnung().leistungsdatum === ''"), "Abschlag: kein Leistungsdatum, Hinweis auf noch zu erbringende Leistung");
  await klick(page, "Zurück");
  // „Bezahlt am“ vor dem Rechnungsdatum
  await app(page, "a.rechnungOeffnen(a.rechnungenVon(a.projekt)[0]);"); await page.waitForTimeout(300);
  const bez = page.locator(".dialog .feld").filter({ hasText: "Bezahlt am" }).locator("input");
  await bez.fill("2020-01-01"); await bez.blur(); await page.waitForTimeout(200);
  pruefe(await app(page, "return a.rechnungenVon(a.projekt)[0].bezahltAm") === "" && /vor dem Rechnungsdatum/.test(await app(page, "return a.meldung")), "„Bezahlt am“ vor dem Rechnungsdatum wird abgewiesen");
  await app(page, "a.dialog = null;");
  // Projekt mit Rechnung löschen
  await zu(page, `#/projekt/${zwei}/akte`);
  await klick(page, "Projekt löschen");
  pruefe(await app(page, "return a.db.projekte.some(p => p.id === arg) && a.dialog?.art === 'hinweis'", zwei), "Projekt mit Rechnung wird nicht gelöscht");
  await app(page, "a.dialog = null;");
  // Termin: Bis vor Datum; Zeit: negative Stunden
  await app(page, "a.terminNeu(); Object.assign(a.dialog.daten, { titel: 'Test', datum: '2026-12-10', bis: '2026-12-01' }); a.terminSpeichern();");
  pruefe(await app(page, "return a.dialog?.art === 'termin' && /Bis/.test(a.meldung)"), "Termin mit „Bis“ vor dem Datum wird abgewiesen");
  await app(page, "a.dialog = null; const n = a.db.zeiten.length; a.neueZeit.stunden = '-3'; a.zeitBuchen(a.projekt); a.neueZeit.stunden = ''; return n;");
  pruefe(/negativ/.test(await app(page, "return a.meldung")), "Negative Stunden werden nicht gebucht");
  await page.close();

  // ============ 4. Zwei Geräte an einer Teamdatei ============
  console.log("4. Zwei Geräte, eine Teamdatei");
  const { ctx } = await neueSeite("team");
  const datei = `belege${Date.now()}.json`, stempel = Date.now();
  const offen = async (profil) => {
    const p = await ctx.newPage();
    p.on("dialog", (d) => { fragen.push(d.message()); return ablehnen.an ? d.dismiss() : d.accept(); });
    p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) konsole.push(`[${profil}] ${m.text()}`); });
    p.on("pageerror", (e) => konsole.push(`[${profil}] ${e.message}`));
    await p.goto(`${BASIS}/index.html?profil=${profil}${stempel}&opfs=${datei}#/start`);
    await p.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.team?.status === "ok");
    await app(p, "a.dialog = null; a.assistent = null; a.tour = null; a.geraet.benutzerId = 'b1'; a.geraet.ansicht = 'buero';");
    return p;
  };
  const abgeglichen = async (...seiten) => { for (let i = 0; i < 3; i++) for (const s of seiten) { await app(s, "await a.abgleichen(true);"); await s.waitForTimeout(250); } };
  const A = await offen("ga");
  await app(A, `Object.assign(a.db.firma, { iban: 'DE00 0000 0000 0000 0000 00', bank: 'Testbank' }); a.db.meta.eingerichtet = true;
    for (const name of ['Kunde A', 'Kunde B']) { const k = { id: 'k' + name.slice(-1), nr: a.nummer('kunde'), anrede: '', name, firma: '', strasse: 'Weg 1', plz: '85540', ort: 'Haar', telefon: '', email: '', notiz: '' }; a.db.kunden.push(k); const p = a.projektAnlegen('Schrank ' + name); p.kundeId = k.id; a.spNeu(); a.posHinzu(p, a.spPosition()); }`);
  await abgeglichen(A);
  const Bp = await offen("gb");
  await abgeglichen(A, Bp);
  pruefe(await app(Bp, "return a.db.projekte.length === 2 && a.db.firma.iban.startsWith('DE00')"), "Zweites Gerät hat den Teamstand");
  const rechnung = "const p = a.db.projekte.find(p => a.kundeName(p.kundeId) === arg); await a.schlussErstellen(p); a.druck = null; return a.rechnungenVon(p)[0]?.nr;";
  const nrA = await app(A, rechnung, "Kunde A");
  const nrB = await app(Bp, rechnung, "Kunde B"); // sofort danach, ohne auf den Takt zu warten
  pruefe(/^RE-\d{4}-0001$/.test(nrA) && /^RE-\d{4}-0002$/.test(nrB), `Zwei Geräte nacheinander: ${nrA} und ${nrB}, keine doppelte Nummer`);
  await abgeglichen(A, Bp);
  // Beide ohne Verbindung (unterwegs): je eine Rechnung, ein Projekt, ein Kunde mit derselben Nummer
  const ohneNetz = `a.team.verbunden = false; const k = { id: 'kneu' + arg, nr: a.nummer('kunde'), anrede: '', name: 'Neu ' + arg, firma: '', strasse: '', plz: '', ort: '', telefon: '', email: '', notiz: '' }; a.db.kunden.push(k);
    const p = a.projektAnlegen('Unterwegs ' + arg); p.kundeId = k.id; const alt = a.db.projekte.find(p => a.kundeName(p.kundeId) === 'Kunde ' + arg);
    const r = a.rechnungAnlegen(alt, 'Abschlagsrechnung', { netto: 100, positionen: [{ titel: 'Abschlag', beschreibung: '', menge: 1, einzel: 100, gesamt: 100 }] }); return { re: r.nr, projekt: p.nr, kunde: k.nr };`;
  const uA = await app(A, ohneNetz, "A"); await A.waitForTimeout(30);
  const uB = await app(Bp, ohneNetz, "B");
  pruefe(uA.re === uB.re && uA.projekt === uB.projekt && uA.kunde === uB.kunde, `Ohne Verbindung vergeben beide dieselben Nummern (${uA.re}, ${uA.projekt}, ${uA.kunde})`);
  for (const s of [A, Bp]) await app(s, "a.team.verbunden = true;");
  await abgeglichen(A, Bp, A, Bp);
  const sicht = "return JSON.stringify({ p: a.db.projekte.map(p => [p.id, p.nr]).sort(), k: a.db.kunden.map(k => [k.id, k.nr]).sort(), r: a.db.rechnungen.map(r => r.nr).sort(), d: a.nummernDoppelt().map(d => d.art + ' ' + d.nr + ' ' + d.eintraege.map(e => e.kunde).join('/')) });";
  const sA = await app(A, sicht), sB = await app(Bp, sicht), s = JSON.parse(sA);
  pruefe(sA === sB, "Beide Geräte haben nach dem Abgleich denselben Stand");
  pruefe(new Set(s.p.map((x) => x[1])).size === s.p.length && new Set(s.k.map((x) => x[1])).size === s.k.length, "Projekt- und Kundennummern sind wieder eindeutig (später angelegter Datensatz neu nummeriert)");
  pruefe(s.p.find((x) => x[1] === uA.projekt) && s.k.find((x) => x[1] === uA.kunde), "Der früher angelegte Datensatz behält seine Nummer");
  pruefe(s.r.filter((n) => n === uA.re).length === 2 && s.d.length === 1 && s.d[0] === `rechnung ${uA.re} Kunde A/Kunde B`, "Doppelte Rechnungsnummer bleibt stehen und wird gemeldet");
  await zu(A, "#/start");
  const warnung = await A.locator("main .nr-doppelt").first().innerText();
  pruefe(new RegExp(`Rechnungsnummer ${uA.re} ist doppelt vergeben \\(Kunde A, Kunde B\\)\\. Eine der beiden stornieren und neu stellen\\.`).test(warnung), "Warnung auf „Heute“ nennt Nummer und beide Kunden");
  await bild(A, "heute-nummer-doppelt");
  await app(A, "await a.rechnungStornieren(a.db.rechnungen.find(r => r.nr === arg && r.kunde.name === 'Kunde A'));", uA.re);
  await A.waitForTimeout(500);
  pruefe(await app(A, "return a.nummernDoppelt().length") === 0 && !(await A.locator("main .nr-doppelt").count()), "Nach dem Storno einer der beiden ist die Warnung weg");
  await abgeglichen(A, Bp);
  // Teamdatei nicht erreichbar: Rückfrage, bei „Abbrechen“ keine Rechnung
  await Bp.evaluate(async (n) => { const w = await (await (await navigator.storage.getDirectory()).getFileHandle(n)).createWritable(); await w.write("{ halb"); await w.close(); }, datei);
  await app(Bp, "a.db.rechnungen.find(r => r.art === 'Rechnung' && r.kunde.name === 'Kunde B').storniert = true;"); // Platz für eine neue Rechnung
  const vorher = await app(Bp, "return a.db.rechnungen.length");
  fragen.length = 0;
  // erst kommt „… erstellen?“ (ja), dann die Rückfrage ohne Verbindung (nein)
  const wahl = (d) => { fragen.push(d.message()); return /Ohne Verbindung/.test(d.message()) ? d.dismiss() : d.accept(); };
  Bp.removeAllListeners("dialog"); Bp.on("dialog", wahl);
  await app(Bp, "const p = a.db.projekte.find(p => a.kundeName(p.kundeId) === 'Kunde B'); await a.schlussErstellen(p);");
  pruefe(fragen.some((t) => /Ohne Verbindung kann dieselbe Rechnungsnummer auf einem anderen Gerät vergeben werden\. Trotzdem erstellen\?/.test(t)) && await app(Bp, "return a.db.rechnungen.length") === vorher, "Teamdatei nicht erreichbar: deutliche Rückfrage, ohne Bestätigung keine Rechnung");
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
