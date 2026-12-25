// Browser-Test Textbausteine und Mail-Versand (Playwright, Chromium). Aufruf: node app/tests/browser/textbausteine.mjs
// 1. Einstellungen › Textbausteine: Liste, Vorschau mit echten Daten, Platzhalter einfügen, eigene Grußformel.
// 2. Angebot senden: fertige Mail (Anrede, Angebotsnummer, Name des Benutzers), PDF hängt an, Baustein wechseln,
//    „Im E-Mail-Programm öffnen“ lädt eine .eml mit PDF (X-Unsent), Wiedervorlage wird gesetzt.
// 3. Outlook (Graph nachgestellt): Senden mit Anhang über sendMail, Antwort im Posteingang über /reply,
//    Entwurf über /messages. Rechnung, Termin- und Auftragsbestätigung, Kunde ohne Mail-Adresse.
// 4. Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots PC und Handy nach $SCREENSHOTS.
import { createRequire } from "node:module";
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mimeLesen } from "../../js/mime.js";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/textbausteine";
await mkdir(BILDER, { recursive: true });
const TYP = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".eml": "message/rfc822", ".png": "image/png", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon", ".pdf": "application/pdf" };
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
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (o) => `${b64url({ alg: "none", typ: "JWT" })}.${b64url(o)}.x`;
const graph = [];

const browser = await chromium.launch();
async function neueSeite(name, opt = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", acceptDownloads: true, deviceScaleFactor: 1, ...opt });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const url = m.location()?.url || "";
    if (/Failed to load resource/.test(m.text()) && /\/api\/v1\/ich$/.test(url)) return;
    konsole.push(`[${name}] ${m.text()} ${url}`);
  });
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.message}`));
  await ctx.route(/^https:\/\/(?!graph\.microsoft\.com)/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" }));
  await page.route("https://graph.microsoft.com/**", async (route) => {
    const u = new URL(route.request().url()), p = decodeURIComponent(u.pathname.replace(/^\/v1\.0\//, ""));
    const body = route.request().postData() ? JSON.parse(route.request().postData()) : null;
    graph.push({ p, body, prefer: route.request().headers().prefer || "" });
    const json = (d, status = 200) => route.fulfill({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(d) });
    if (p === "me/sendMail" || /\/reply$/.test(p)) return route.fulfill({ status: 202, body: "" });
    if (p === "me/messages" && route.request().method() === "POST") return json({ id: "ENTWURF-1", webLink: "https://outlook.office.com/mail/drafts/id/ENTWURF-1" }, 201);
    return json({ error: { code: "ErrorInvalidRequest", message: "Im Test nicht nachgestellt: " + p } }, 400);
  });
  return { ctx, page };
}
const app = (page, f, arg) => page.evaluate(([f, arg]) => new Function("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
async function bereit(page) {
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db?.meta?.demo);
  await page.waitForTimeout(300);
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");
}
async function bild(page, name) {
  await app(page, "a.meldung = '';");
  await page.waitForTimeout(700); // Einblenden abwarten
  await page.screenshot({ path: `${BILDER}/${name}.png` });
}
const mailDialog = (page) => app(page, "const d = a.dialog; return d?.art === 'versand' ? { an: d.an, betreff: d.betreff, text: d.text, anhaenge: d.anhaenge.map(x => x.name), baustein: d.bausteinId, fehlt: d.fehlt, wege: a.mailWege().map(w => w.id) } : null;");

try {
  console.log("1. Textbausteine in den Einstellungen");
  const { page } = await neueSeite("pc");
  await page.goto(`${BASIS}/index.html?demo=1&profil=tbtest${Date.now()}#/einstellungen`);
  await bereit(page);
  await app(page, "a.ich().gruss = 'Liebe Grüße'; const k = a.db.kunden.find(x => a.db.projekte.some(p => p.kundeId === x.id && p.angebotNr)); k.email = 'kunde@example.org'; k.anrede = 'Herr'; k.name = 'Thomas Müller';");
  await page.getByRole("button", { name: "Textbausteine", exact: true }).click();
  const zahl = await page.locator(".tb-liste .liste-zeile").count();
  pruefe(zahl === 14, `14 Standard-Bausteine in der Liste, mit Baufortschritt, Fertig und drei Mahnstufen (${zahl})`);
  const vorschau = await page.locator(".tb-vorschau").innerText();
  pruefe(/Sehr geehrter Herr Müller,/.test(vorschau) && /Liebe Grüße\s+Michael Berger/.test(vorschau), "Vorschau mit Anrede aus dem Kundenstamm und eigener Grußformel");
  await page.locator(".tb-text").click();
  await page.locator(".tb-text").press("Control+End");
  await page.getByRole("button", { name: "Kommission", exact: true }).click();
  const text = await app(page, "return a.tbWahl().text;");
  pruefe(text.endsWith("{unterschrift}{kommission}"), "Platzhalter an der Cursorstelle eingefügt");
  await app(page, "a.tbWahl().text = a.tbWahl().text.replace('{kommission}', '');");
  await bild(page, "pc-einstellungen-textbausteine");

  console.log("2. Angebot senden mit fertiger Mail und PDF");
  const pid = await app(page, "return a.db.projekte.find(p => p.angebotNr && a.kunde(p.kundeId)?.email === 'kunde@example.org').id;");
  await app(page, "const p = a.db.projekte.find(x => x.id === arg); p.angebotInfo = {}; a.gehe('projekt', p.id, 'angebot');", pid);
  await page.waitForTimeout(300);
  await app(page, "a.angebotSendenDialog(a.db.projekte.find(x => x.id === arg));", pid);
  await page.getByRole("button", { name: /Angebot als PDF per E-Mail senden/ }).click();
  await page.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "versand", null, { timeout: 60000 });
  let d = await mailDialog(page);
  const nr = await app(page, "return a.db.projekte.find(p => p.id === arg).angebotNr;", pid);
  pruefe(d.an === "kunde@example.org", "Empfänger aus dem Kundenstamm");
  pruefe(d.betreff.startsWith(`Ihr Angebot ${nr}:`), "Betreff mit Angebotsnummer: " + d.betreff);
  pruefe(/^Sehr geehrter Herr Müller,\n\nvielen Dank für Ihre Anfrage\. Im Anhang finden Sie unser Angebot/.test(d.text), "Text beginnt mit Anrede und Angebotssatz");
  pruefe(/Liebe Grüße\n\nMichael Berger\nSchreinerei Muster \(Demo\)/.test(d.text), "Unterschrift mit Name des Benutzers");
  pruefe(d.anhaenge.length === 1 && d.anhaenge[0].endsWith(".pdf"), "PDF hängt an: " + d.anhaenge.join(", "));
  pruefe(d.baustein === "tb-angebot" && d.fehlt.length === 0, "Baustein „Angebot senden“ gewählt, nichts offen");
  pruefe(d.wege[0] === "eml", "ohne Outlook ist „Im E-Mail-Programm öffnen“ der Hauptweg");
  await bild(page, "pc-angebot-senden");
  // Baustein wechseln und zurück, Text bleibt abwandelbar
  await page.locator(".mail-dialog select").selectOption("tb-kurz");
  d = await mailDialog(page);
  pruefe(d.baustein === "tb-kurz" && /^Sehr geehrter Herr Müller,\n\n+Liebe Grüße/.test(d.text), "Baustein gewechselt");
  await page.locator(".mail-dialog select").selectOption("tb-angebot");
  await page.locator(".mail-text").fill((await mailDialog(page)).text.replace("Ich hoffe, es sagt Ihnen zu.", "Ich hoffe, es sagt Ihnen zu. Die Glastüren haben wir wie besprochen eingeplant."));
  const [laden] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Im E-Mail-Programm öffnen" }).click()]);
  const eml = mimeLesen(new Uint8Array(readFileSync(await laden.path())));
  pruefe(laden.suggestedFilename().endsWith(".eml"), "Mail-Datei heruntergeladen: " + laden.suggestedFilename());
  pruefe(eml.kopf.alle["x-unsent"] === "1", "X-Unsent: Outlook öffnet sie als neue Mail");
  pruefe(eml.an[0] === "kunde@example.org" && eml.betreff.startsWith(`Ihr Angebot ${nr}`), "Empfänger und Betreff in der Datei");
  pruefe(eml.text.includes("Die Glastüren haben wir wie besprochen eingeplant.") && eml.text.includes("Michael Berger"), "geänderter Text in der Datei");
  pruefe(eml.anhaenge.length === 1 && eml.anhaenge[0].typ === "application/pdf" && new TextDecoder().decode(eml.anhaenge[0].bytes.slice(0, 5)) === "%PDF-", "PDF steckt als Anhang in der Datei");
  let st = await app(page, "const p = a.db.projekte.find(x => x.id === arg); return { gesendet: p.angebotInfo.gesendet, offen: !!a.dialog?.offen };", pid);
  pruefe(!st.gesendet && st.offen, "nach der Mail-Datei noch nicht als gesendet vermerkt, Rückfrage „Ist die Mail raus?“");
  await bild(page, "pc-ist-die-mail-raus");
  await page.getByRole("button", { name: "Ja, als gesendet vermerken" }).click();
  st = await app(page, "const p = a.db.projekte.find(x => x.id === arg); return { gesendet: p.angebotInfo.gesendet, wv: p.angebotInfo.wiedervorlage, dialog: a.dialog };", pid);
  pruefe(st.gesendet && st.wv && !st.dialog, "nach Bestätigung als gesendet vermerkt, Wiedervorlage gesetzt");

  console.log("3. Outlook nachgestellt: senden, antworten, Entwurf");
  await app(page, `Object.assign(a.db.outlook, { clientId: '11111111-2222-3333-4444-555555555555', tenantId: 'test-tenant', senden: true, entwuerfe: true });
`);
  await page.evaluate((t) => { for (const k of Object.keys(localStorage).map((x) => x.replace(/-ort$/, ""))) if (/^schreiner-plattform-v1-tbtest\d+$/.test(k)) sessionStorage.setItem(k + "-outlook", JSON.stringify({ zugriff: t, neu: "r", bis: Date.now() + 3600e3, zwecke: ["mail", "senden"] })); }, jwt({ scp: "Mail.Read Mail.Send Mail.ReadWrite" }));
  // Nachfassen: ohne Anhang, über Outlook
  await app(page, "const p = a.db.projekte.find(x => x.id === arg); a.nachfassMail(p);", pid);
  d = await mailDialog(page);
  pruefe(d.baustein === "tb-nachfassen" && d.wege[0] === "outlook" && d.wege.includes("entwurf"), "Nachfass-Mail mit Baustein, Hauptweg Outlook, Entwurf möglich");
  pruefe(/Absender: dein Outlook-Postfach/.test(await page.locator(".mail-dialog").innerText()), "Absender wird angezeigt");
  await page.getByRole("button", { name: "Cc hinzufügen" }).click();
  await page.locator(".mail-dialog input[placeholder^='z. B. kollege']").fill("chef@example.org");
  await page.locator(".mail-dialog .mail-fuss .btn.primary").click();
  await page.waitForFunction(() => !Alpine.$data(document.body).dialog);
  let g = graph.at(-1);
  pruefe(g.body.message.ccRecipients?.[0]?.emailAddress.address === "chef@example.org", "Cc kommt mit");
  pruefe(g.p === "me/sendMail" && g.body.message.toRecipients[0].emailAddress.address === "kunde@example.org" && g.body.message.attachments.length === 0, "Nachfass-Mail über sendMail");
  const nf = await app(page, "return (a.db.projekte.find(x => x.id === arg).angebotInfo.nachgefasst || []).length;", pid);
  pruefe(nf === 1, "Nachfassen vermerkt");
  // Rechnung mit PDF
  await app(page, "const p = a.db.projekte.find(x => x.id === arg); const r = a.rechnungAnlegen(p, 'Abschlagsrechnung', { netto: 1000, positionen: [] }); a.rechnungDrucken(r);", pid);
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Per E-Mail senden" }).click();
  await page.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "versand", null, { timeout: 60000 });
  d = await mailDialog(page);
  await app(page, "a.dialog.text += 'Zusatz vor der Anmeldung'; return a.mailMerken(a.dialog, true);");
  await app(page, "a.dialog = null; a.mailWiederherstellen();");
  const wieder = await mailDialog(page);
  pruefe(wieder && wieder.anhaenge.length === 1 && wieder.text.endsWith("Zusatz vor der Anmeldung") && await app(page, "return a.dialog.nochmal === true;"), "Dialog samt PDF und Änderungen übersteht die Microsoft-Anmeldung");
  pruefe(d.baustein === "tb-rechnung" && /Abschlagsrechnung R/.test(d.betreff) && /über 1\.190,00\s€/.test(d.text) && /bis zum \d\d\.\d\d\.\d{4}/.test(d.text), "Rechnungs-Mail mit Betrag und Fälligkeit: " + d.betreff);
  await page.locator(".mail-dialog .mail-fuss .btn.primary").click();
  await page.waitForFunction(() => !Alpine.$data(document.body).dialog);
  g = graph.at(-1);
  pruefe(g.p === "me/sendMail" && g.body.message.attachments[0].contentType === "application/pdf" && g.body.message.attachments[0].contentBytes.length > 1000, "Rechnung mit PDF über Outlook gesendet");
  pruefe(await app(page, "return !!a.db.rechnungen[0].versendet;"), "Rechnung als versendet markiert");
  await app(page, "a.druck = null;");
  // Antwort auf eine Kundenanfrage im Posteingang (Outlook-Mail)
  const mid = await app(page, `const m = a.db.post.find(x => x.klasse === 'kundenanfrage' && x.von) || a.db.post.find(x => x.von);
    m.quelle = 'Outlook'; m.id = m.id.startsWith('AAMk') ? m.id : m.id; m.antwort = { noetig: true, am: '', wie: '' }; m.erledigt = false; a.gehe('posteingang'); return m.id;`);
  await page.waitForTimeout(300);
  await app(page, "a.pf.aktiv = { typ: 'mail', id: arg }; a.pf.detail = true;", mid);
  await page.waitForTimeout(300);
  await bild(page, "pc-posteingang-antworten-knopf");
  await page.locator(".pf-detail-kopf").getByRole("button", { name: "Antworten" }).click();
  d = await mailDialog(page);
  const m0 = await app(page, "const m = a.db.post.find(x => x.id === arg); return { betreff: m.betreff, klasse: m.klasse, von: m.von };", mid);
  pruefe(d.an === m0.von && d.betreff === "AW: " + m0.betreff.replace(/^(AW|RE):\s*/i, ""), "Antwort an den Absender mit AW-Betreff");
  pruefe(d.baustein === (m0.klasse === "kundenanfrage" ? "tb-anfrage" : m0.klasse === "reklamation" ? "tb-reklamation" : "tb-kurz"), "passender Baustein zur Art der Mail: " + d.baustein);
  await bild(page, "pc-antwort-posteingang");
  await page.locator(".mail-dialog .mail-fuss .btn.primary").click();
  await page.waitForFunction(() => !Alpine.$data(document.body).dialog);
  g = graph.at(-1);
  pruefe(g.p === `me/messages/${mid}/reply` && /ImmutableId/.test(g.prefer) && g.body.comment.startsWith(d.text.split("\n")[0]) && g.body.comment.includes("<br><br>"), "echte Antwort im Outlook-Verlauf (/reply), Absätze als HTML");
  const ant = await app(page, "return a.db.post.find(x => x.id === arg).antwort;", mid);
  pruefe(ant.am && ant.wie === "mail", "Mail als beantwortet vermerkt");
  // Entwurf in Outlook
  await app(page, "a.kundeMailen({ projekt: a.db.projekte.find(x => x.id === arg), anlass: 'auftrag' });", pid);
  d = await mailDialog(page);
  pruefe(d.baustein === "tb-auftrag" && /Kommissionsnummer lautet/.test(d.text), "Auftragsbestätigung mit Kommission");
  await page.locator(".mail-dialog").getByRole("button", { name: "Als Entwurf in Outlook" }).click();
  await page.waitForFunction(() => Alpine.$data(document.body).dialog?.fertig);
  g = graph.at(-1);
  pruefe(g.p === "me/messages" && g.body.subject.startsWith("Auftragsbestätigung"), "Entwurf in Outlook angelegt");
  pruefe(await page.locator(".mail-erledigt a[href*='ENTWURF-1']").waitFor({ timeout: 5000 }).then(() => true, () => false), "Link „In Outlook öffnen“ zum Entwurf");
  await page.getByRole("button", { name: "Fertig" }).click();
  // Terminbestätigung aus dem Termin-Dialog
  await app(page, "a.terminNeu(a.db.projekte.find(x => x.id === arg)); Object.assign(a.dialog.daten, { titel: 'Montage Einbauschrank', art: 'Montage', datum: '2026-12-18', zeit: '07:30' });", pid);
  await page.getByRole("button", { name: "Speichern und bestätigen" }).click();
  d = await mailDialog(page);
  pruefe(d && d.betreff === "Terminbestätigung: Montage am 18.12.2026, 07:30 Uhr", "Terminbestätigung aus dem Termin: " + d?.betreff);
  await app(page, "a.dialog = null;");
  // Kunde ohne E-Mail: Hinweis statt Fehler beim Senden
  await app(page, "const k = a.db.kunden.find(x => !x.email) || a.db.kunden[0]; k.email = ''; a.kundeMailen({ kunde: k });");
  await page.locator(".mail-dialog .mail-fuss .btn.primary").click();
  const meldung = await app(page, "return a.meldung;");
  pruefe(meldung === "Bitte eine E-Mail-Adresse eintragen.", "ohne Empfänger klare Meldung: " + meldung);
  await app(page, "a.dialog = null;");

  console.log("4. Handy");
  const h = await neueSeite("handy", { ...require("playwright").devices["iPhone 13"], acceptDownloads: true });
  await h.page.goto(`${BASIS}/index.html?demo=1&profil=tbhandy${Date.now()}#/start`);
  await bereit(h.page);
  await app(h.page, "a.ich().gruss = 'Liebe Grüße'; const p = a.db.projekte.find(x => x.angebotNr && x.kundeId); const k = a.kunde(p.kundeId); Object.assign(k, { email: 'kunde@example.org', anrede: 'Herr', name: 'Thomas Müller' }); a.gehe('projekt', p.id, 'angebot');");
  await h.page.waitForTimeout(300);
  await app(h.page, "a.angebotPerMail(a.db.projekte.find(x => x.angebotNr && x.kundeId));");
  await h.page.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "versand", null, { timeout: 60000 });
  await h.page.waitForTimeout(300);
  const hd = await mailDialog(h.page);
  pruefe(hd.anhaenge.length === 1 && /Michael Berger/.test(hd.text), "Handy: fertige Mail mit PDF");
  await bild(h.page, "handy-angebot-senden");
  await h.page.locator(".mail-dialog .dialog-inhalt").evaluate((e) => e.scrollTo(0, e.scrollHeight));
  await bild(h.page, "handy-angebot-senden-unten");
  await app(h.page, "a.dialog = null; a.druck = null; a.einstTab = 'bausteine'; a.gehe('einstellungen');");
  await h.page.waitForTimeout(300);
  await bild(h.page, "handy-textbausteine");
  await h.page.locator(".tb-editor").scrollIntoViewIfNeeded();
  await bild(h.page, "handy-baustein-bearbeiten");
} catch (e) {
  fehler.push("Abbruch: " + (e.stack || e));
  console.log(e);
} finally {
  for (const k of konsole) { console.log("  KONSOLE  " + k); fehler.push(k); }
  await browser.close();
  server.close();
  console.log(fehler.length ? `\n${fehler.length} FEHLER` : "\nAlles grün.");
  process.exit(fehler.length ? 1 : 0);
}
