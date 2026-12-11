// Browser-Test Posteingang (Playwright, Chromium). Aufruf: node app/tests/browser/posteingang.mjs
// 1. Testlauf mit den Beispielmails (tests/daten/post) im Browser, Zahlen gegen erwartet.json.
// 2. Outlook/Microsoft Graph nachgestellt (page.route): Anmeldung, Sonderordner, 125 Mails auf 3 Seiten mit
//    @odata.nextLink, eine Drosselung (429, Retry-After), Anhänge inkl. itemAttachment/referenceAttachment,
//    Junk-Ordner, Gesendete Elemente, $count. Geprüft: alle 120 erfasst, kein Doppel beim zweiten Abruf, Marke rückt
//    vor, Zählprobe grün, kaputte Mail in der Prüfliste.
// 3. Hauptabläufe per Klick: Ordner anlegen, Rechnung in anderen Monat, Ziehen auf Ordner, Klasse mit Absenderregel,
//    bezahlt, DATEV-Vorschau und Downloads, Werkstatt-Ansicht.
// 4. Jede Konsolen-Fehlermeldung lässt den Test scheitern. Screenshots nach /tmp (PC und Handy, hell und dunkel).
// Gegen einen echten Microsoft-Mandanten ist das nicht geprüft.
import { createRequire } from "node:module";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pdfErzeugen } from "../hilfe/pdf.mjs";
import { rechnungZeilen } from "../hilfe/post.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const APP = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const BILDER = process.env.SCREENSHOTS || "/tmp/posteingang";
const TYP = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".eml": "message/rfc822", ".png": "image/png", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };

// ---------------------------------------------------------------- kleiner Dateiserver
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

// ---------------------------------------------------------------- Prüfen
const fehler = [], konsole = [];
let schritte = 0;
function pruefe(bedingung, text) {
  schritte++;
  if (bedingung) console.log("  ok  " + text);
  else { console.log("  FEHLER  " + text); fehler.push(text); }
}

// ---------------------------------------------------------------- Microsoft Graph nachstellen
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (o) => `${b64url({ alg: "none", typ: "JWT" })}.${b64url(o)}.x`;
const ORDNER = { sentitems: "F-SENT", drafts: "F-DRAFTS", deleteditems: "F-DEL", junkemail: "F-JUNK", outbox: "F-OUT" };
const jetzt = Date.now();
const zeitVon = (i) => new Date(jetzt - 10 * 864e5 + i * 3600e3).toISOString().replace(/\.\d{3}Z$/, "Z");
const KAPUTT = 9, ITEM = 7, VERWEIS = 13, GROSS = 17, INLINE = 19;
function graphMails() {
  const mails = [], anh = new Map();
  const mail = (i, f) => ({ id: `AAMk-${i}`, subject: f.subject, from: { emailAddress: { address: f.von, name: f.name } }, toRecipients: [{ emailAddress: { address: "kontakt@schreinerei-test.de" } }], ccRecipients: [], receivedDateTime: zeitVon(i), bodyPreview: f.text.slice(0, 100), body: { contentType: "text", content: f.text }, hasAttachments: !!f.anhaenge?.some((a) => !a.isInline), webLink: `https://outlook.office.com/mail/id/AAMk-${i}`, internetMessageId: `<m${i}@test.example>`, conversationId: `c${i}`, parentFolderId: f.ordner || "F-INBOX", internetMessageHeaders: f.kopf || [] });
  for (let i = 1; i <= 125; i++) {
    let f;
    if (i === 40 || i === 80 || i === 110) f = { subject: `AW: Anfrage ${i}`, von: "kontakt@schreinerei-test.de", name: "Büro", text: "Gesendete Mail", ordner: "F-SENT" };
    else if (i === 55 || i === 95) f = { subject: "Entwurf", von: "kontakt@schreinerei-test.de", name: "Büro", text: "Entwurf", ordner: "F-DRAFTS" };
    else if (i === KAPUTT) f = { subject: "Ihre Rechnung", von: "rechnung@kloepfer.de", name: "Klöpfer Holz", text: "Anbei erhalten Sie Ihre Rechnung.", anhaenge: [{ id: "x1", name: "Rechnung-kaputt.pdf", contentType: "application/pdf", bytes: Buffer.from("%PDF-1.7\nkaputt kaputt kaputt") }] };
    else if (i === ITEM) {
      const innen = ["From: Petra Meier <petra.meier@gmx.de>", "To: kontakt@schreinerei-test.de", "Subject: Anfrage Kleiderschrank", "Date: Mon, 30 Nov 2026 10:00:00 +0100", "Message-ID: <innen7@test.example>", "Content-Type: text/plain; charset=utf-8", "", "Guten Tag, ich bitte um ein Angebot für einen Kleiderschrank nach Maß.", ""].join("\r\n");
      f = { subject: "WG: Anfrage Kleiderschrank", von: "kollege@schreinerei-test.de", name: "Kollege", text: "Zur Info, bitte beantworten.", anhaenge: [{ id: "x1", name: "Anfrage Kleiderschrank", contentType: null, typ: "#microsoft.graph.itemAttachment", bytes: Buffer.from(innen) }] };
    } else if (i === VERWEIS) f = { subject: "Pläne für die Küche", von: "architekt@buero-beispiel.de", name: "Architekturbüro", text: "Die Pläne liegen in der Cloud.", anhaenge: [{ id: "x1", name: "Plaene.pdf", contentType: "application/pdf", typ: "#microsoft.graph.referenceAttachment", size: 1200 }] };
    else if (i === GROSS) f = { subject: "Fotos Baustelle", von: "info@huber-bau.de", name: "Huber Bau", text: "Anbei die Fotos.", anhaenge: [{ id: "x1", name: "fotos.zip", contentType: "application/zip", size: 40 * 1024 * 1024 }] };
    else if (i === INLINE) f = { subject: "Termin Aufmaß", von: "petra.meier@gmx.de", name: "Petra Meier", text: "Passt Ihnen Dienstag zum Aufmaß?", kopf: [{ name: "Content-Type", value: 'multipart/related; boundary="b1"' }], anhaenge: [{ id: "x1", name: "logo.png", contentType: "image/png", isInline: true, size: 800 }] };
    else if (i % 10 === 1) f = { subject: `Ihre Rechnung RE-2026-${1000 + i}`, von: "rechnung@kloepfer.de", name: "Klöpfer Holz", text: "Sehr geehrte Damen und Herren,\nanbei erhalten Sie Ihre Rechnung.", anhaenge: [{ id: "x1", name: `RE-2026-${1000 + i}.pdf`, contentType: "application/pdf", bytes: Buffer.from(pdfErzeugen(rechnungZeilen({ nummer: `RE-2026-${1000 + i}`, datum: "02.12.2026" }))) }] };
    else if (i % 10 === 2) f = { subject: `Anfrage Einbauschrank ${i}`, von: `kunde${i}@gmx.de`, name: `Kunde ${i}`, text: "Guten Tag,\nich bitte um ein Angebot für einen Einbauschrank nach Maß im Flur.\nViele Grüße" };
    else if (i % 10 === 3) f = { subject: `Newsletter ${i}: Angebote der Woche`, von: "news@shop-beispiel.de", name: "Shop", text: "Jetzt sparen! Newsletter abbestellen: hier klicken.", kopf: [{ name: "List-Unsubscribe", value: "<mailto:abmelden@shop-beispiel.de>" }, { name: "Precedence", value: "bulk" }] };
    else f = { subject: `Rückfrage zum Auftrag ${i}`, von: i % 2 ? "info@seefelder.net" : "buchhaltung@versicherung-beispiel.de", name: i % 2 ? "Seefelder" : "Versicherung", text: "Kurze Rückfrage zu Ihrem Vorgang. Bitte melden Sie sich." };
    if (i % 25 === 0 && !f.ordner) f.ordner = "F-JUNK";
    const m = mail(i, f);
    mails.push(m);
    anh.set(m.id, (f.anhaenge || []).map((a) => ({ id: a.id, name: a.name, contentType: a.contentType, size: a.size ?? a.bytes?.length ?? 0, isInline: !!a.isInline, "@odata.type": a.typ || "#microsoft.graph.fileAttachment", bytes: a.bytes })));
  }
  return { mails, anh };
}
const G = graphMails();
const zaehler = { drossel: 0, seiten: 0, wert: 0, gesendet: 0, zaehlen: 0, unbekannt: [] };

async function graphNachstellen(page) {
  await page.route("https://login.microsoftonline.com/**", async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.endsWith("/authorize")) {
      const ziel = new URL(u.searchParams.get("redirect_uri"));
      ziel.searchParams.set("code", "test-code"); ziel.searchParams.set("state", u.searchParams.get("state"));
      return route.fulfill({ status: 302, headers: { location: ziel.href } });
    }
    if (u.pathname.endsWith("/token")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ access_token: jwt({ scp: "Mail.Read openid profile offline_access" }), refresh_token: "r", expires_in: 3600, id_token: jwt({ preferred_username: "buero@schreinerei-test.de" }) }) });
    return route.fulfill({ status: 404, body: "" });
  });
  await page.route("https://graph.microsoft.com/**", async (route) => {
    const u = new URL(route.request().url());
    const p = decodeURIComponent(u.pathname.replace(/^\/v1\.0\//, ""));
    const json = (d, status = 200, headers = {}) => route.fulfill({ status, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(d) });
    let m;
    if ((m = p.match(/^me\/mailFolders\/(\w+)$/)) && ORDNER[m[1]]) return json({ id: ORDNER[m[1]] });
    if (p === "me/messages" && u.searchParams.get("$count") === "true") { zaehler.zaehlen++; return json({ "@odata.count": G.mails.length, value: [] }); }
    if ((m = p.match(/^me\/mailFolders\/(F-\w+)\/messages$/)) && u.searchParams.get("$count") === "true") return json({ "@odata.count": G.mails.filter((x) => x.parentFolderId === m[1]).length, value: [] });
    if (p === "me/mailFolders/sentitems/messages") { zaehler.gesendet++; return json({ value: [{ conversationId: "c2", internetMessageId: "<antwort2@test.example>", sentDateTime: zeitVon(30), toRecipients: [{ emailAddress: { address: "kunde2@gmx.de" } }] }] }); }
    if (p === "me/messages") {
      const seite = Number(u.searchParams.get("$skiptoken") || 1);
      if (seite === 2 && zaehler.drossel === 0) { zaehler.drossel++; return json({ error: { code: "TooManyRequests", message: "Zu viele Anfragen" } }, 429, { "retry-after": "1" }); }
      zaehler.seiten++;
      const teil = G.mails.slice((seite - 1) * 50, seite * 50).map((x) => {
        const k = { ...x };
        if (!u.searchParams.get("$select")?.includes("internetMessageHeaders")) delete k.internetMessageHeaders;
        return k;
      });
      const weiter = seite * 50 < G.mails.length ? `https://graph.microsoft.com/v1.0/me/messages?$skiptoken=${seite + 1}` : undefined;
      return json({ value: teil, ...(weiter ? { "@odata.nextLink": weiter } : {}) });
    }
    if ((m = p.match(/^me\/messages\/([^/]+)\/attachments$/))) return json({ value: (G.anh.get(m[1]) || []).map(({ bytes, ...a }) => a) });
    if ((m = p.match(/^me\/messages\/([^/]+)\/attachments\/([^/]+)\/\$value$/))) {
      zaehler.wert++;
      const a = (G.anh.get(m[1]) || []).find((x) => x.id === m[2]);
      if (!a?.bytes) return json({ error: { code: "ErrorItemNotFound", message: "nicht gefunden" } }, 404);
      return route.fulfill({ status: 200, headers: { "content-type": a.contentType || "application/octet-stream" }, body: a.bytes });
    }
    zaehler.unbekannt.push(p);
    return json({ error: { code: "ErrorInvalidRequest", message: "Im Test nicht nachgestellt: " + p } }, 400);
  });
}

// ---------------------------------------------------------------- Browser
const browser = await chromium.launch();
async function neueSeite(name, viewport = { width: 1440, height: 900 }, farbe = "light") {
  const ctx = await browser.newContext({ viewport, colorScheme: farbe, acceptDownloads: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const url = m.location()?.url || "";
    // erwartet: Serverprobe ohne Plattform-Server und die im Test gewollte Drosselung (429)
    if (/Failed to load resource/.test(m.text()) && (/\/api\/v1\/ich$/.test(url) || (/status of 429/.test(m.text()) && url.startsWith("https://graph.microsoft.com/")))) return;
    konsole.push(`[${name}] ${m.text()} ${url}`);
  });
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.message}`));
  // externe Adressen (Logo der Firma) nicht aus dem Netz laden
  await page.route(/^https:\/\/(?!login\.microsoftonline\.com|graph\.microsoft\.com)/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" }));
  return { ctx, page };
}
const app = (page, f, arg) => page.evaluate(([f, arg]) => new Function("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
async function bereit(page) {
  await page.waitForFunction(() => window.Alpine && Alpine.$data(document.body)?.db);
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null; a.db.meta.eingerichtet = true;");
}
const warteBis = (page, f, ms = 120000) => page.waitForFunction(new Function(`const a = Alpine.$data(document.body); return (${f});`), null, { timeout: ms, polling: 200 });

try {
  // ============================================================ 1. Testlauf
  console.log("1. Testlauf mit Beispielmails");
  const erwartet = JSON.parse(readFileSync(new URL("../daten/post/erwartet.json", import.meta.url), "utf8"));
  const t = await neueSeite("testlauf");
  await t.page.goto(`${BASIS}/index.html?profil=pwtest${Date.now()}&opfs=datei#/einstellungen`);
  await bereit(t.page);
  await t.page.getByRole("button", { name: "Posteingang", exact: true }).click();
  await t.page.getByRole("button", { name: "Testlauf starten" }).click();
  await warteBis(t.page, "a.pf.testlauf && !a.pf.testlauf.laeuft", 240000);
  const tl = await app(t.page, "return JSON.parse(JSON.stringify(a.pf.testlauf));");
  console.log(`  Testlauf: ${tl.gelesen} gelesen, ${tl.auto} automatisch, ${tl.pruefen} zur Prüfung, ${tl.belege} Belege, ${tl.hart} falsch abgelegt, ${tl.abw?.length} Abweichungen, Kontrolle ${tl.kontrolle}`);
  pruefe(!tl.fehler, "Testlauf ohne Fehler " + (tl.fehler || ""));
  pruefe(tl.gelesen === erwartet.mails.length, `alle ${erwartet.mails.length} Beispielmails gelesen (${tl.gelesen})`);
  pruefe(tl.auto + tl.pruefen === tl.gelesen, "jede Mail ist automatisch eingeordnet oder in der Prüfliste");
  pruefe(tl.hart === 0, "keine Mail automatisch falsch abgelegt");
  const autoSoll = erwartet.mails.filter((m) => m.automatisch && m.ohneKi !== false).length;
  pruefe(tl.auto >= autoSoll, `mindestens ${autoSoll} automatisch eingeordnet (${tl.auto})`);
  pruefe(tl.kontrolle === 0, "Kontrolle ohne offene Punkte");
  pruefe((await t.page.locator('[data-test="gelesen"]').textContent()).trim() === String(tl.gelesen), "Protokoll in der Oberfläche zeigt die Zahl");
  const belegeSoll = erwartet.mails.reduce((s, m) => s + (m.belege?.length || 0), 0);
  pruefe(tl.belege >= belegeSoll * 0.9, `Belege angelegt (${tl.belege}, erwartet etwa ${belegeSoll})`);
  const daten = await app(t.page, "return { post: a.db.post.length, ids: new Set(a.db.post.map(m => m.id)).size, ohneStand: a.db.post.filter(m => !['erkannt','pruefen','geprueft','abgelegt'].includes(m.stand)).length };");
  pruefe(daten.post === tl.gelesen && daten.ids === daten.post && daten.ohneStand === 0, "Datensätze vollständig, eindeutig, jeder mit Stand");

  // ============================================================ 3. Hauptabläufe (im Testlauf-Profil)
  console.log("3. Hauptabläufe");
  const p = t.page;
  await p.goto(p.url().replace(/#.*$/, "#/posteingang"));
  await bereit(p);
  // Ordner anlegen
  await p.getByRole("button", { name: "Neuer Ordner" }).click();
  await p.getByPlaceholder("z. B. Versicherung").fill("Versicherung");
  await p.getByRole("button", { name: "Anlegen" }).click();
  await p.waitForTimeout(200);
  pruefe(await app(p, "return a.db.ordner.some(o => o.name === 'Versicherung');"), "Ordner „Versicherung“ angelegt");
  pruefe(await p.locator(".pf-baum .pf-knoten", { hasText: "Versicherung" }).count() === 1, "Ordner steht im Baum");
  // Rechnung in anderen Monat
  await p.locator(".pf-baum .pf-knoten", { hasText: "November 2026" }).click();
  await p.locator(".pf-zeile").first().click();
  const beleg = await app(p, "return a.pf.aktiv;");
  const vorher = await app(p, "const b = a.db.belege.find(x => x.id === arg.id) || a.db.belege.find(x => (a.db.post.find(m => m.id === arg.id)?.belegIds || []).includes(x.id)); return b && { id: b.id, periode: b.periode };", beleg);
  pruefe(!!vorher && vorher.periode === "2026-11", "Rechnung aus November gewählt");
  const monat = p.locator(".pf-rechnung input[type=month]").first();
  await monat.fill("2026-10");
  await monat.dispatchEvent("change");
  await p.waitForTimeout(300);
  const nachher = await app(p, "const b = a.db.belege.find(x => x.id === arg); return { periode: b.periode, quelle: b.periodeQuelle };", vorher?.id);
  pruefe(nachher.periode === "2026-10" && nachher.quelle === "hand", `Ablagemonat geändert (${nachher.periode}, ${nachher.quelle})`);
  pruefe(await p.locator(".pf-baum .pf-knoten", { hasText: "Oktober 2026" }).count() === 1, "Monatsordner Oktober 2026 erscheint");
  // Ziehen auf einen Ordner
  await p.locator(".pf-baum .pf-knoten", { hasText: "Sonstiges" }).click();
  const gezogen = await p.locator(".pf-zeile").first().getAttribute("data-pf");
  await p.locator(".pf-zeile").first().dragTo(p.locator(".pf-baum .pf-knoten", { hasText: "Versicherung" }));
  await p.waitForTimeout(300);
  const ordnerId = await app(p, "return a.db.ordner.find(o => o.name === 'Versicherung').id;");
  pruefe(await app(p, "const [typ, id] = [arg.split(':')[0], arg.slice(arg.indexOf(':') + 1)]; return (typ === 'mail' ? a.db.post : a.db.belege).find(x => x.id === id)?.ordnerId;", gezogen) === ordnerId, "per Ziehen in den eigenen Ordner gelegt");
  // Klasse ändern mit Absenderregel
  await p.locator(".pf-baum .pf-knoten", { hasText: "Werbung" }).click();
  await p.locator(".pf-zeile").first().click();
  const werbung = await app(p, "return a.pf.aktiv.id;");
  await p.getByLabel(/Künftig immer so/).check();
  await p.getByLabel("Art der Mail").selectOption("sonstiges");
  await p.waitForTimeout(200);
  const regel = await app(p, "const m = a.db.post.find(x => x.id === arg); return { klasse: m.klasse, stufe: m.stufe, regel: a.db.postRegeln.absender.some(r => r.klasse === 'sonstiges') };", werbung);
  pruefe(regel.klasse === "sonstiges" && regel.regel, "Klasse geändert und Absenderregel gemerkt");
  // Als bezahlt markieren
  await p.locator(".pf-sichten .pf-knoten", { hasText: "Noch zu bezahlen" }).click();
  const offenVorher = await app(p, "return a.pfZahlen().summe.anzahl;");
  await p.locator(".pf-zeile").first().click();
  await p.getByRole("button", { name: "Als bezahlt markieren" }).click();
  await p.waitForTimeout(300);
  const offenNachher = await app(p, "return a.pfZahlen().summe.anzahl;");
  pruefe(offenNachher === offenVorher - 1, `bezahlt markiert (${offenVorher} → ${offenNachher} offen)`);
  // „Stimmt so“ in der Prüfliste
  await p.locator(".pf-baum .pf-knoten", { hasText: "Prüfliste" }).click();
  const pruefVorher = await app(p, "return a.pfListe().length;");
  await p.locator(".pf-zeile").first().click();
  const stimmtAktiv = await app(p, "return a.pf.aktiv;");
  await p.getByRole("button", { name: "Stimmt so" }).click();
  await p.waitForTimeout(300);
  const pruefNach = await app(p, "return a.pfListe().length;");
  const aktivWeg = await app(p, "return !a.pfListe().some(x => x.typ === arg.typ && x.id === arg.id);", stimmtAktiv);
  pruefe(aktivWeg && pruefNach < pruefVorher, `„Stimmt so“ nimmt den Eintrag aus der Prüfliste (${pruefVorher} → ${pruefNach})`);
  if (!aktivWeg) console.log(await app(p, "return JSON.stringify({ aktiv: a.pf.aktiv, ordner: a.pf.ordner, l: a.pfListe().slice(0, 3).map(x => [x.typ, x.id, x.eintrag?.stand, x.eintrag?.pruefen, x.gruende]) });"));
  // DATEV
  await app(p, "Object.assign(a.db.datev, { beraternummer: '1001', mandantennummer: '1' });");
  await p.locator(".pf-baum .pf-knoten", { hasText: "Eingangsrechnungen" }).click();
  await p.locator(".pf-liste-kopf").getByRole("button", { name: "DATEV" }).first().click();
  await p.locator(".dialog input[type=month]").fill("2026-11");
  await p.locator(".dialog input[type=month]").dispatchEvent("change");
  await p.waitForTimeout(300);
  const vs = await app(p, "return JSON.parse(JSON.stringify(a.dialog.vorschau));");
  console.log(`  DATEV-Vorschau: ${vs.belege} Belege, ${vs.zeilen} Zeilen, ${vs.fehler.length} Fehler, ${vs.warnungen.length} Hinweise`);
  pruefe(vs.belege > 0 && vs.zeilen > 0, "DATEV-Vorschau zeigt Belege und Buchungen");
  await p.screenshot({ path: `${BILDER}/pc-hell-datev.png` });
  const [stapel] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Buchungsstapel" }).click()]);
  pruefe(/^EXTF_Buchungsstapel_Eingang_20261101-20261130\.csv$/.test(stapel.suggestedFilename()), "Buchungsstapel heruntergeladen: " + stapel.suggestedFilename());
  pruefe(await app(p, "return a.db.belege.some(b => (b.datev || []).length);"), "Export an den Belegen vermerkt");
  const [paket] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Belegpaket" }).click()]);
  pruefe(/^Belegpaket_Eingang_.*\.zip$/.test(paket.suggestedFilename()), "Belegpaket heruntergeladen: " + paket.suggestedFilename());
  const fehlend = await app(p, "return a.dialog.fehlend.length;");
  console.log(`  Belegpaket: ${fehlend} Datei(en) fehlen`);
  await p.keyboard.press("Escape");
  // Screenshots PC hell
  await p.locator(".pf-sichten .pf-knoten", { hasText: "Zu erledigen" }).click();
  await p.locator(".pf-zeile").first().click();
  await p.screenshot({ path: `${BILDER}/pc-hell-posteingang.png` });
  await p.goto(p.url().replace(/#.*$/, "#/start")); await bereit(p);
  await p.screenshot({ path: `${BILDER}/pc-hell-heute.png` });
  // Werkstatt: nur Scannen
  await app(p, "a.geraet.ansicht = 'werkstatt';");
  await p.goto(p.url().replace(/#.*$/, "#/posteingang")); await bereit(p);
  await p.waitForTimeout(200);
  pruefe(await p.locator(".pf-zeile").count() === 0 && await p.getByText("Foto aufnehmen").isVisible(), "Werkstatt sieht nur das Scannen, keine Mails");
  pruefe(await p.locator(".betrag:visible").count() === 0, "Werkstatt sieht keine Beträge");
  await app(p, "a.geraet.ansicht = 'buero';");
  // Dunkel
  // Dunkel (gleiche Seite, gleiche Daten)
  await p.emulateMedia({ colorScheme: "dark" });
  await p.reload(); await bereit(p);
  await p.goto(p.url().replace(/#.*$/, "#/posteingang")); await bereit(p);
  await p.locator(".pf-baum .pf-knoten", { hasText: "November 2026" }).click();
  await p.locator(".pf-zeile").first().click();
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${BILDER}/pc-dunkel-posteingang.png` });
  // Handy hell und dunkel
  await p.setViewportSize({ width: 390, height: 844 });
  for (const farbe of ["light", "dark"]) {
    const n = farbe === "light" ? "hell" : "dunkel";
    await p.emulateMedia({ colorScheme: farbe });
    await p.goto(p.url().replace(/#.*$/, "#/start")); await p.reload(); await bereit(p);
    await p.goto(p.url().replace(/#.*$/, "#/posteingang")); await bereit(p);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${BILDER}/handy-${n}-liste.png` });
    await p.locator(".pf-ordnerwahl select").selectOption("pruefen");
    await p.locator(".pf-zeile").first().click();
    await p.waitForTimeout(400);
    pruefe(await p.locator(".pf-detail.auf").isVisible(), `Handy (${farbe}): Detail öffnet als Blatt`);
    await p.screenshot({ path: `${BILDER}/handy-${n}-detail.png` });
    const breit = await p.evaluate(() => document.documentElement.scrollWidth);
    pruefe(breit <= 390, `Handy (${farbe}): nichts läuft seitlich über (${breit}px)`);
    await p.goto(p.url().replace(/#.*$/, "#/start")); await bereit(p);
    await p.screenshot({ path: `${BILDER}/handy-${n}-heute.png` });
  }
  await t.ctx.close();

  // ============================================================ 2. Outlook über Graph (nachgestellt)
  console.log("2. Outlook über Microsoft Graph (nachgestellt)");
  const g = await neueSeite("graph");
  await graphNachstellen(g.page);
  await g.page.goto(`${BASIS}/index.html?profil=pwgraph${Date.now()}&opfs=datei#/posteingang`);
  await bereit(g.page);
  await app(g.page, "Object.assign(a.db.outlook, { clientId: 'test-client', tenantId: 'test-tenant' }); Object.assign(a.db.lieferanten.find(l => l.id === 'kloepfer'), { email: 'rechnung@kloepfer.de', emails: ['kloepfer.de'], iban: 'DE89370400440532013000' }); Object.assign(a.db.firma, { email: 'kontakt@schreinerei-test.de' }); a.jetztSpeichern();");
  await g.page.getByRole("button", { name: "Bei Outlook anmelden" }).click();
  await g.page.waitForURL(/#\/posteingang/, { timeout: 30000 });
  await bereit(g.page);
  await warteBis(g.page, "a.db.postStand?.Outlook?.zuletzt && !a.pf.laeuft", 180000);
  const r1 = await app(g.page, `const p = a.db.post.filter(m => m.quelle === 'Outlook');
    const st = a.db.postStand.Outlook;
    const m = (i) => a.db.post.find(x => x.id === 'AAMk-' + i);
    return { n: p.length, ids: new Set(p.map(x => x.id)).size, mids: new Set(p.map(x => x.mid)).size, marke: st.marke, gezaehlt: st.gezaehlt, fehler: st.fehler,
      kaputt: m(${KAPUTT})?.stand, kaputtGrund: (m(${KAPUTT})?.pruefGruende || []).join('; '), item: m(${ITEM})?.anhaenge?.[0], verweis: m(${VERWEIS})?.anhaenge?.[0], gross: m(${GROSS})?.anhaenge?.[0], inline: m(${INLINE})?.anhaenge?.[0],
      junk: m(25)?.junk, antwort: m(2)?.antwort, gesendet: p.some(x => x.betreff.startsWith('AW: Anfrage')), entwurf: p.some(x => x.betreff === 'Entwurf'),
      rechnungen: a.db.belege.filter(b => b.mailId?.startsWith('AAMk-')).length, links: p.every(x => x.link.startsWith('https://outlook.office.com/')),
      ohneStand: p.filter(x => !['erkannt','pruefen','geprueft','abgelegt'].includes(x.stand)).length };`);
  console.log(`  Abruf: ${r1.n} Mails, Marke ${r1.marke}, Zählprobe ${JSON.stringify(r1.gezaehlt)}, ${r1.rechnungen} Rechnungen; Seiten ${zaehler.seiten}, 429 ${zaehler.drossel}x, Anhänge geladen ${zaehler.wert}`);
  pruefe(!r1.fehler, "Abruf ohne Fehler " + (r1.fehler || ""));
  pruefe(r1.n === 120, `alle 120 Mails erfasst (${r1.n}), Gesendet/Entwürfe ausgelassen`);
  pruefe(!r1.gesendet && !r1.entwurf, "Gesendete Elemente und Entwürfe nicht im Posteingang");
  pruefe(r1.ids === r1.n && r1.mids === r1.n, "keine Doppel (id und Message-ID)");
  pruefe(r1.ohneStand === 0, "jede Mail hat einen Stand");
  pruefe(zaehler.drossel === 1 && zaehler.seiten >= 3, "Drosselung (429 mit Retry-After) abgewartet, alle 3 Seiten geholt");
  pruefe(r1.marke === new Date(G.mails.at(-1).receivedDateTime).toISOString(), "Marke steht auf der letzten Mail");
  pruefe(r1.gezaehlt?.anbieter === 120 && r1.gezaehlt?.plattform === 120, "Zählprobe: 120 von 120");
  const kopfOk = await g.page.getByText(/Alles erfasst: 120 von 120 Mails/).isVisible();
  pruefe(kopfOk, "Kopf zeigt „Alles erfasst: 120 von 120“");
  if (!kopfOk) console.log("    lage:", await g.page.locator(".pf-lage").innerText(), await app(g.page, "return JSON.stringify([a.pfStand(), Object.keys(a.db.postStand)]);"));
  pruefe(r1.kaputt === "pruefen" && /beschädigt|nicht lesbar/i.test(r1.kaputtGrund + JSON.stringify(await app(g.page, `return a.db.post.find(x => x.id === 'AAMk-${KAPUTT}').anhaenge;`))), "kaputte Rechnung landet in der Prüfliste: " + r1.kaputtGrund);
  pruefe(r1.item?.art === "eml" && r1.item?.stand === "gelesen", "angehängte Mail (itemAttachment) gelesen");
  pruefe(r1.verweis?.stand === "nicht-lesbar" && /Cloud/.test(r1.verweis?.grund), "Cloud-Anhang (referenceAttachment) mit Grund registriert");
  pruefe(r1.gross?.stand === "zu-gross", "zu großer Anhang nicht geladen, Stand „zu-gross“");
  pruefe(r1.inline?.stand === "ignoriert", "eingebettetes Logo übergangen (mit Grund)");
  if (r1.inline?.stand !== "ignoriert") console.log("    inline:", JSON.stringify(r1.inline));
  pruefe(r1.junk === true, "Mail im Junk-Ordner als Junk markiert");
  pruefe(!!r1.antwort?.am && r1.antwort?.wie === "mail", "Antwort über Gesendete Elemente erkannt");
  pruefe(r1.rechnungen >= 10 && r1.links, `Rechnungen als Belege (${r1.rechnungen}), Outlook-Links gesetzt`);
  await g.page.screenshot({ path: `${BILDER}/pc-hell-outlook.png` });
  // zweiter Abruf
  const seitenVorher = zaehler.seiten;
  await g.page.getByRole("button", { name: "Abrufen", exact: true }).click();
  await g.page.waitForTimeout(300);
  await warteBis(g.page, "!a.pf.laeuft", 120000);
  const r2 = await app(g.page, "const p = a.db.post.filter(m => m.quelle === 'Outlook'); return { n: p.length, ids: new Set(p.map(x => x.id)).size, marke: a.db.postStand.Outlook.marke, belege: a.db.belege.length, fehler: a.db.postStand.Outlook.fehler };");
  pruefe(zaehler.seiten > seitenVorher, "zweiter Abruf hat Graph erneut gefragt");
  pruefe(r2.n === 120 && r2.ids === 120 && !r2.fehler, "zweiter Abruf: kein Doppel, keine neue Mail");
  pruefe(r2.marke >= r1.marke, "Marke bleibt bzw. rückt vor");
  pruefe(zaehler.unbekannt.length === 0, "keine unerwarteten Graph-Aufrufe " + zaehler.unbekannt.join(", "));
  await g.ctx.close();
} catch (e) {
  fehler.push("Abbruch: " + (e.stack || e.message || e));
  console.log(e);
} finally {
  await browser.close();
  server.close();
}

// ============================================================ 4. Konsole
console.log("4. Konsole");
pruefe(konsole.length === 0, "keine Fehlermeldungen in der Konsole" + (konsole.length ? ":\n    " + konsole.slice(0, 10).join("\n    ") : ""));
console.log(`\n${schritte - fehler.length} von ${schritte} Prüfungen bestanden. Screenshots: ${BILDER}`);
if (fehler.length) { console.log("FEHLGESCHLAGEN:\n- " + fehler.join("\n- ")); process.exit(1); }
