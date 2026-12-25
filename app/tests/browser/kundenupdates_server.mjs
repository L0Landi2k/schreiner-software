// Ende-zu-Ende-Probe Kunden-Updates gegen einen ECHTEN Plattform-Server (Voraussetzungen wie serverbetrieb.mjs).
// Aufruf: SERVER=http://127.0.0.1:8765 node app/tests/browser/kundenupdates_server.mjs
// 1. Werkstatt (Handy, ohne Preisrecht) gibt ein Foto zur Teeküche ab; der Server nimmt den Vorschlag an,
//    „gesendet“ setzen darf sie nicht.
// 2. Büro sieht den Vorschlag auf „Heute“ samt Foto (vom Server geholt), sendet, Mail enthält den Link zur Projektseite.
// 3. Projektseite /fortschritt/<Kennung> zeigt Text und Foto ohne Anmeldung, Vorschläge und fremde Fotos nicht.
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const SERVER = process.env.SERVER || "http://127.0.0.1:8765";
const PASSWORT = process.env.PASSWORT || "probe-passwort-1";
const BILDER = process.env.SCREENSHOTS || "";
if (BILDER) await mkdir(BILDER, { recursive: true });

const fehler = [], konsole = [];
function pruefe(bedingung, text) {
  if (bedingung) console.log("  ok  " + text);
  else { console.log("  FEHLER  " + text); fehler.push(text); }
}
const browser = await chromium.launch();
const app = (page, f, arg) => page.evaluate(([f, arg]) => new Function("a", "arg", f)(Alpine.$data(document.body), arg), [f, arg]);
const bild = async (page, name) => { if (BILDER) await page.screenshot({ path: `${BILDER}/${name}.png` }); };
const SCHLUESSEL = "schreiner-plattform-v1";

async function geraet(name, benutzer, opt = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, timezoneId: "Europe/Berlin", locale: "de-DE", ...opt });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    // erwartet: 401 vor der Anmeldung bzw. nach Sperre, 404 für ein Foto, das noch nicht hochgeladen ist
    if (/Failed to load resource/.test(m.text()) && /\/api\/v1\/(ich|stand|ablage\/|abmelden|anmelden)/.test(m.location()?.url || "")) return;
    konsole.push(`[${name}] ${m.text()} ${m.location()?.url || ""}`);
  });
  page.on("pageerror", (e) => konsole.push(`[${name}] ${e.message}`));
  await ctx.route(/^https:\/\//, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>" }));
  await page.goto(SERVER + "/");
  await page.waitForSelector('input[autocomplete="username"]', { state: "visible" });
  await page.fill('input[autocomplete="username"]', benutzer);
  await page.fill('input[autocomplete="current-password"]', PASSWORT);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => { const a = Alpine.$data(document.body); return a.srv.ich && !a.srv.anmelden && a.team.status === "ok" && a.db.projekte.length > 0; }, null, { timeout: 30000 });
  await app(page, "a.dialog = null; a.assistent = null; a.tour = null;");
  return { ctx, page, name };
}
const abgleich = (g) => app(g.page, "return a.serverAbgleich()");
/** Ein kleines echtes JPEG (im Browser gemalt). */
async function jpeg(page, farbe) {
  const b64 = await page.evaluate((farbe) => { const c = document.createElement("canvas"); c.width = 320; c.height = 240; const x = c.getContext("2d"); x.fillStyle = farbe; x.fillRect(0, 0, 320, 240); x.fillStyle = "#fff"; x.font = "40px sans-serif"; x.fillText("Mangel", 60, 130); return c.toDataURL("image/jpeg", 0.8).split(",")[1]; }, farbe);
  return Buffer.from(b64, "base64");
}

try {
  console.log("1. Werkstatt gibt Foto ab");
  const werk = await geraet("werk", "werk", { viewport: { width: 390, height: 844 }, hasTouch: true });
  const pid = await app(werk.page, "const p = a.db.projekte.find(x => x.titel === 'Teeküche Praxis'); p && a.kuFotoStart(p); return p?.id;");
  pruefe(!!pid && await app(werk.page, "return a.dialog?.art === 'kuFoto';"), "Foto-Dialog an der Teeküche");
  await werk.page.locator(".ku-kamera input").setInputFiles({ name: "foto.jpg", mimeType: "image/jpeg", buffer: await jpeg(werk.page, "#a0703a") });
  await werk.page.waitForFunction(() => Alpine.$data(document.body).dialog?.fotos?.length === 1);
  await werk.page.locator(".ku-dialog .btn.primary").click();
  const uid = await app(werk.page, "return a.db.kundenupdates.at(-1)?.id;");
  await abgleich(werk); await werk.page.waitForTimeout(1500); await abgleich(werk);
  // Versuch, selbst zu „senden“: Server lehnt ab und stellt zurück
  await app(werk.page, "const u = a.db.kundenupdates.find(x => x.id === arg); u.status = 'gesendet';", uid);
  await abgleich(werk); await abgleich(werk);
  pruefe(await app(werk.page, "return a.db.kundenupdates.find(x => x.id === arg)?.status;", uid) === "vorschlag", "Werkstatt kann nicht selbst senden (Server stellt auf Vorschlag zurück)");

  console.log("2. Büro gibt frei und sendet");
  const buero = await geraet("meister", "meister");
  let zeile = false;
  for (let i = 0; i < 10 && !zeile; i++) { await abgleich(buero); zeile = await app(buero.page, "return a.kuFaellig().some(x => x.u?.id === arg);", uid); if (!zeile) await buero.page.waitForTimeout(500); }
  pruefe(zeile, "Vorschlag steht im Büro auf „Heute“");
  let blob = 0;
  for (let i = 0; i < 20 && !blob; i++) { blob = await buero.page.evaluate(async (uid) => { const a = Alpine.$data(document.body); const u = a.db.kundenupdates.find(x => x.id === uid); const b = await a.fotoBlob(u.fotos[0]).catch(() => null); return b?.size || 0; }, uid); if (!blob) { await abgleich(werk); await buero.page.waitForTimeout(500); } }
  pruefe(blob > 1000, "Foto der Werkstatt kommt über den Server im Büro an (" + blob + " Bytes)");
  await app(buero.page, "a.kuPruefen(arg)", uid);
  await buero.page.locator(".ku-dialog .btn.primary").click();
  await buero.page.waitForFunction(() => Alpine.$data(document.body).dialog?.art === "versand");
  const mail = await app(buero.page, "return { text: a.dialog.text, anh: a.dialog.anhaenge.length };");
  const link = (mail.text.match(/https?:\/\/\S+\/fortschritt\/[0-9a-f]{32}/) || [])[0];
  pruefe(!!link && mail.anh === 1, "Mail mit Foto und Link zur Projektseite: " + link);
  await app(buero.page, "a.dialog.offen = { wie: 'als Mail-Datei', text: '' };");
  await buero.page.locator(".mail-erledigt .btn.primary", { hasText: "gesendet vermerken" }).click();
  await abgleich(buero); await abgleich(buero);
  pruefe(await app(buero.page, "return a.db.kundenupdates.find(x => x.id === arg)?.status;", uid) === "gesendet", "Update gesendet und abgeglichen");

  console.log("3. Projektseite für den Kunden");
  const kunde = await browser.newContext();
  const r = await kunde.request.get(link);
  const html = await r.text();
  pruefe(r.status() === 200 && html.includes("Teeküche Praxis") && html.includes("zugeschnitten"), "Seite ohne Anmeldung erreichbar, mit Projekt und Text");
  const src = (html.match(/src="([^"]+\/foto\/[^"]+)"/) || [])[1];
  const bildAntwort = src ? await kunde.request.get(new URL(src, link).href) : null;
  pruefe(bildAntwort && bildAntwort.status() === 200 && /image\//.test(bildAntwort.headers()["content-type"]), "Foto auf der Seite lädt (" + src + ")");
  pruefe(!/€|Preis|Straße/.test(html), "Keine Preise, keine Kundenadresse");
  const p2 = await kunde.newPage(); await p2.goto(link); await p2.waitForTimeout(500);
  if (BILDER) await p2.screenshot({ path: `${BILDER}/kundenseite.png`, fullPage: true });
  pruefe((await kunde.request.get(link.replace(/[0-9a-f]{32}$/, "0".repeat(32)))).status() === 404, "Falsche Kennung: 404");
  await app(buero.page, "const p = a.db.projekte.find(x => x.id === arg); a.kuSchalten(p, false);", pid);
  await abgleich(buero);
  pruefe((await kunde.request.get(link)).status() === 404, "Am Projekt abgeschaltet: Seite ist weg");
  await app(buero.page, "const p = a.db.projekte.find(x => x.id === arg); a.kuSchalten(p, true);", pid); // für den nächsten Lauf
  await abgleich(buero);
} catch (e) {
  console.log("  ABBRUCH  " + (e.stack || e));
  fehler.push(String(e.message || e));
} finally {
  await browser.close();
}
for (const k of konsole) { console.log("  KONSOLE  " + k); fehler.push(k); }
console.log(fehler.length ? `\n${fehler.length} Fehler` : "\nAlles grün.");
process.exit(fehler.length ? 1 : 0);
