// Ende-zu-Ende-Probe des Server-Betriebs gegen einen ECHTEN Plattform-Server (Django + PostgreSQL), mehrere Geräte.
// Aufruf: SERVER=http://127.0.0.1:8765 node app/tests/browser/serverbetrieb.mjs   (Bilder: SCREENSHOTS=/tmp/…)
// Voraussetzung: frische Datenbank mit dem Demo-Stand und vier Zugängen mit dem Passwort $PASSWORT
// (Standard „probe-passwort-1“), zweiter Faktor für den Betrieb aus:
//   python manage.py migrate && python manage.py betrieb_anlegen "Probe" --kurz probe --verwalter chef
//   python manage.py datenstand_einspielen apps/plattform/tests/daten/demo_stand.json
//   chef = Verwalter (Person b1), meister = Büro ohne Verwalter-Recht (b2), werk und werk2 = Werkstatt (b3, b4)
// Der Lauf verändert die Daten (Aufgaben, Fotos, Termin, werk2 wird gesperrt): danach die Datenbank neu aufsetzen.
// 1. Foto: Werkstatt (Handy) erfasst einen Mangel mit Foto → erscheint im Büro; ebenso ein offline aufgenommenes.
// 1b. Projektmappe: Plan für alle, Angebot nur fürs Büro (auch nicht per direkter Adresse), Foto der Werkstatt.
// 2. Büro ohne Verwalter-Recht: Kalkulationswerte gesperrt, verstellter Stundensatz geht auf den Server-Stand zurück.
// 3. Termin ohne Person erreicht die Werkstatt; fremde Kontostände nicht.
// 4. Abgelaufene Sitzung behält die Daten am Gerät, ein gesperrter Zugang leert es.
// Dazu: Ein frisch angemeldetes Gerät (auch des Verwalters) übernimmt die Einstellungen des Betriebs und überschreibt
// sie nicht mit seinen Startwerten.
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
/** Datenstand und Server-Basis im Gerätespeicher (IndexedDB, siehe app/js/speicher.js), unabhängig von der App gelesen. */
const gespeichert = (page) => page.evaluate(() => new Promise((ok) => {
  const a = indexedDB.open("schreiner-stand", 1);
  a.onupgradeneeded = () => a.result.createObjectStore("kv");
  a.onerror = () => ok({ stand: {}, server: null });
  a.onsuccess = () => {
    const t = a.result.transaction("kv"), s = t.objectStore("kv"), aus = {};
    for (const k of ["stand", "server"]) s.get(k).onsuccess = (e) => { aus[k] = e.target.result ?? null; };
    t.oncomplete = () => { a.result.close(); ok({ stand: JSON.parse(aus.stand || "{}"), server: aus.server }); };
  };
}));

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
async function mangelMitFoto(g, text, farbe) {
  await app(g.page, "a.mangelNeu(a.db.projekte[0])");
  await g.page.waitForSelector(".dialog textarea, .dialog input");
  await g.page.locator(".dialog input[type=file]").first().setInputFiles({ name: "foto.jpg", mimeType: "image/jpeg", buffer: await jpeg(g.page, farbe) });
  await g.page.waitForFunction(() => Alpine.$data(document.body).dialog?.daten?.foto);
  await app(g.page, "a.dialog.daten.text = arg", text);
  await g.page.getByRole("button", { name: "Speichern" }).click();
  return app(g.page, "return a.db.aufgaben.find((x) => x.text === arg)?.foto", text);
}
/** Wartet, bis das Foto zur Aufgabe auf diesem Gerät als Bild geladen ist (über den Server geholt). */
async function fotoDa(g, text) {
  for (let i = 0; i < 20; i++) {
    await abgleich(g);
    const stand = await g.page.evaluate(async (text) => {
      const a = Alpine.$data(document.body), auf = a.db.aufgaben.find((x) => x.text === text);
      if (!auf?.foto) return "keine Aufgabe";
      a.fotoSrc(auf.foto);
      await new Promise((ok) => setTimeout(ok, 400));
      const u = a.fotoUrls[auf.foto];
      if (!u || u === "fehlt") return "fehlt";
      const img = new Image(); img.src = u;
      await img.decode().catch(() => {});
      return img.naturalWidth > 0 ? `bild ${img.naturalWidth}x${img.naturalHeight}` : "kein Bild";
    }, text);
    if (stand.startsWith("bild")) return stand;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  return "nicht angekommen";
}

try {
  // ---------- 1. Foto von der Werkstatt ins Büro ----------
  console.log("1. Foto: Werkstatt → Büro");
  const werk = await geraet("werk", "werk", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const chef = await geraet("chef", "chef");
  pruefe(await app(werk.page, "return a.werkstatt()"), "Werkstatt-Gerät läuft in der Werkstatt-Ansicht");
  await abgleich(werk);
  pruefe(!(await werk.page.getByText("Nur Verwalter können Firmendaten").isVisible().catch(() => false)), "Werkstatt: Startwerte des Geräts lösen kein Zurücksetzen aus");
  const ref = await mangelMitFoto(werk, "Probe: Kante ausgebrochen", "#a0522d");
  pruefe(/^foto:/.test(ref || ""), "Mangel mit Foto am Handy gespeichert (" + ref + ")");
  await abgleich(werk);
  const da = await fotoDa(chef, "Probe: Kante ausgebrochen");
  pruefe(da.startsWith("bild"), "Foto erscheint im Büro auf dem zweiten Gerät: " + da);
  await app(chef.page, "a.gehe('projekt', a.db.projekte[0].id)");
  await chef.page.waitForTimeout(600);
  await bild(chef.page, "1-buero-foto");
  // offline aufgenommen, später nachgereicht
  await werk.ctx.setOffline(true);
  const ref2 = await mangelMitFoto(werk, "Probe: offline fotografiert", "#2e6b4f");
  pruefe(/^foto:/.test(ref2 || ""), "Mangel mit Foto ohne Netz gespeichert");
  await abgleich(werk).catch(() => {});
  pruefe((await app(werk.page, "return a.fotosOffen()")) >= 1, "Foto wartet am Handy auf das Hochladen");
  await abgleich(chef);
  pruefe(!(await app(chef.page, "return a.db.aufgaben.some((x) => x.text === 'Probe: offline fotografiert')")), "ohne Netz kommt im Büro noch nichts an");
  await werk.ctx.setOffline(false);
  await abgleich(werk);
  for (let i = 0; i < 30 && (await app(werk.page, "return a.fotosOffen()")) > 0; i++) await werk.page.waitForTimeout(300);
  pruefe((await app(werk.page, "return a.fotosOffen()")) === 0, "wieder online: Foto nachgereicht");
  const da2 = await fotoDa(chef, "Probe: offline fotografiert");
  pruefe(da2.startsWith("bild"), "offline aufgenommenes Foto erscheint im Büro: " + da2);

  // ---------- 1b. Projektmappe: Dokumente am Projekt ----------
  console.log("1b. Projektmappe: Plan für alle, Angebot nur fürs Büro");
  const pdf = (text, fuell = 0) => "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n% " + text + "\n" + "%".repeat(fuell) + "\ntrailer<<>>\n%%EOF\n";
  const ablegen = (g, name, inhalt, art) => app(g.page, "return a.dokDateienAblegen(a.db.projekte[0].id, [new File([arg[1]], arg[0], { type: 'application/pdf' })], { art: arg[2] });", [name, inhalt, art]);
  const dokus = (g) => app(g.page, "return JSON.parse(JSON.stringify((a.db.projekte[0].dokumente || []).filter((d) => !d.geloescht)));");
  const hochgeladen = async (g) => { await abgleich(g); for (let i = 0; i < 30 && (await app(g.page, "return a.fotosOffen()")) > 0; i++) { await g.page.waitForTimeout(300); await app(g.page, "return a.fotosHochladen()"); } await abgleich(g); };
  // Verwalter stellt ein: ab 1 KB bleibt eine Datei nach dem Hochladen nicht auf dem Gerät
  await app(chef.page, "a.db.regeln.dokumente.geraetMb = 0.001;");
  pruefe((await ablegen(chef, "Probe Grundriss.pdf", pdf("Grundriss", 4000), "plan")) === 1 && (await ablegen(chef, "Probe Angebot.pdf", pdf("Angebot mit Preisen"), "angebot")) === 1, "Büro legt Plan und Angebot am Projekt ab");
  await hochgeladen(chef);
  const imBuero = await dokus(chef);
  const planDok = imBuero.find((d) => d.name === "Probe Grundriss.pdf"), anDok = imBuero.find((d) => d.name === "Probe Angebot.pdf");
  pruefe(planDok?.nurBuero === false && anDok?.nurBuero === true, "Plan für alle, Angebot nur Büro");
  const amGeraet = await chef.page.evaluate((id) => new Promise((ok) => { const a = indexedDB.open("schreiner-fotos", 1); a.onsuccess = () => { const q = a.result.transaction("fotos").objectStore("fotos").get(id); q.onsuccess = () => ok({ hoch: !!q.result?.hoch, blob: !!q.result?.blob, ausgelagert: !!q.result?.ausgelagert }); }; a.onerror = () => ok(null); }), planDok.datei.slice(5));
  pruefe(amGeraet?.hoch && !amGeraet.blob && amGeraet.ausgelagert, "große Datei liegt nach dem Hochladen nicht mehr auf dem Gerät – " + JSON.stringify(amGeraet));
  pruefe((await app(chef.page, "return a.pdokBlob(arg).then((b) => b ? b.size : 0)", planDok.datei)) > 4000, "… und wird beim Öffnen vom Server geholt");
  await abgleich(werk);
  const inWerkstatt = await dokus(werk);
  pruefe(inWerkstatt.some((d) => d.id === planDok.id) && !inWerkstatt.some((d) => d.id === anDok.id) && !JSON.stringify(inWerkstatt).includes("Probe Angebot"), "Werkstatt bekommt den Plan, das Angebot kommt bei ihr nicht an");
  pruefe((await app(werk.page, "return a.pdokBlob(arg).then((b) => b ? b.size : 0)", planDok.datei)) > 4000, "Werkstatt holt den Plan vom Server");
  const direkt = (g, ref) => g.page.evaluate((id) => fetch("api/v1/ablage/pdok/" + id, { credentials: "same-origin" }).then((r) => r.status), ref.slice(5));
  pruefe((await direkt(werk, anDok.datei)) === 404 && (await direkt(chef, anDok.datei)) === 200, "Angebot-Datei mit bekannter Kennung: Werkstatt 404, Büro 200");
  // Werkstatt legt ein Foto ab und schreibt das Projekt zurück: das Angebot bleibt am Server erhalten
  const b64 = (await jpeg(werk.page, "#7a5c3a")).toString("base64");
  pruefe((await app(werk.page, "return a.dokDateienAblegen(a.db.projekte[0].id, [new File([Uint8Array.from(atob(arg), (c) => c.charCodeAt(0))], 'baustelle.jpg', { type: 'image/jpeg' })]);", b64)) === 1, "Werkstatt legt ein Foto am Projekt ab");
  await hochgeladen(werk);
  await abgleich(chef);
  const danach = await dokus(chef);
  const fotoDok = danach.find((d) => d.name === "baustelle.jpg");
  pruefe(danach.length === imBuero.length + 1 && danach.some((d) => d.id === anDok.id && d.nurBuero === true) && fotoDok?.nurBuero === false && fotoDok.benutzerId === "b3", "Büro sieht das Foto der Werkstatt; das Angebot ist noch da");
  pruefe((await app(chef.page, "return a.pdokBlob(arg, 'jpg').then((b) => b ? b.size : 0)", fotoDok.datei)) > 500, "Foto der Werkstatt ist im Büro zu öffnen");
  // Büro stellt den Plan auf „nur Büro“: verschwindet bei der Werkstatt und ist dort nicht mehr zu holen
  await app(chef.page, "a.db.projekte[0].dokumente.find((d) => d.id === arg).nurBuero = true;", planDok.id);
  await abgleich(chef); await abgleich(werk);
  pruefe(!(await dokus(werk)).some((d) => d.id === planDok.id) && (await direkt(werk, planDok.datei)) === 404, "Plan auf „nur Büro“ gestellt: bei der Werkstatt weg, Datei 404");
  await app(chef.page, "a.db.regeln.dokumente.geraetMb = 2;");
  await abgleich(chef);

  // ---------- 2. Büro ohne Verwalter-Recht ----------
  console.log("2. Büro ohne Verwalter-Recht: Kalkulationswerte");
  const meister = await geraet("meister", "meister");
  pruefe(!(await app(meister.page, "return a.werkstatt()")) && (await app(meister.page, "return a.srvNurLesen()")), "Meister: Büro-Ansicht, kein Verwalter");
  const satz = await app(chef.page, "return a.db.werte.stundensatz");
  await app(meister.page, "a.gehe('werte')");
  const feld = meister.page.locator('input[x-model\\.number="db.werte.stundensatz"]').first();
  await feld.waitFor({ state: "visible" });
  pruefe(await feld.evaluate((e) => !!e.closest("[inert]")), "Feld „Stundensatz“ ist gesperrt (inert)");
  pruefe(await meister.page.getByText("Nur Verwalter können sie ändern").isVisible(), "Hinweis „Nur Verwalter können sie ändern“ steht da");
  await feld.click({ timeout: 1500, force: true }).catch(() => {});
  await meister.page.keyboard.type("95");
  pruefe((await app(meister.page, "return a.db.werte.stundensatz")) === satz, "Tippen ändert nichts");
  await bild(meister.page, "2-meister-werte");
  // am Feld vorbei verstellt (z. B. alter Stand im Gerät): der Abgleich setzt zurück
  await app(meister.page, "a.db.werte.stundensatz = 95; a.db.rollen.at(-1).preise = true;");
  await abgleich(meister);
  pruefe((await app(meister.page, "return a.db.werte.stundensatz")) === satz, `verstellter Stundensatz steht nach dem Abgleich wieder auf ${satz}`);
  pruefe((await app(meister.page, "return a.db.rollen.at(-1).preise")) === (await app(chef.page, "return a.db.rollen.at(-1).preise")), "verstellte Rolle ist zurückgesetzt");
  pruefe(await meister.page.getByText("Nur Verwalter können Firmendaten").isVisible().catch(() => false), "Meldung „Nur Verwalter können … ändern“ erscheint");
  await meister.page.waitForTimeout(600);
  await meister.page.reload();
  await meister.page.waitForFunction(() => Alpine.$data(document.body).srv?.ich && Alpine.$data(document.body).team.status === "ok");
  pruefe((await app(meister.page, "return a.db.werte.stundensatz")) === satz, "auch nach Neuladen gilt der Wert des Servers");
  await meister.page.waitForTimeout(4500); // alte Meldung ist weg
  await abgleich(meister);
  pruefe(!(await meister.page.getByText("Nur Verwalter können Firmendaten").isVisible().catch(() => false)), "ohne eigene Änderung setzt der Abgleich nichts zurück (keine Meldung nach dem Neuladen)");
  await abgleich(chef);
  pruefe((await app(chef.page, "return a.db.werte.stundensatz")) === satz, "am Server hat sich nichts geändert");
  // Verwalter ändert: kommt beim Meister an
  await app(chef.page, "a.db.werte.stundensatz = arg", satz + 2);
  await chef.page.waitForTimeout(400);
  await abgleich(chef); await abgleich(meister);
  pruefe((await app(meister.page, "return a.db.werte.stundensatz")) === satz + 2, "Änderung des Verwalters kommt beim Meister an");
  pruefe(!(await app(chef.page, "return a.srvNurLesen()")), "Verwalter ist nicht gesperrt");
  await app(chef.page, "a.db.werte.stundensatz = arg", satz);
  await chef.page.waitForTimeout(400);
  await abgleich(chef);
  // Verwalter meldet sich an einem weiteren, frischen Gerät an: dessen Startwerte dürfen nichts überschreiben
  await app(chef.page, "a.db.werte.stundensatz = arg", satz + 7);
  await chef.page.waitForTimeout(400);
  await abgleich(chef);
  const chef2 = await geraet("chef2", "chef");
  await abgleich(chef2); await abgleich(chef); await abgleich(meister);
  const sicht = async (g) => app(g.page, "return [a.db.firma.name, a.db.werte.stundensatz]");
  pruefe(JSON.stringify(await sicht(chef2)) === JSON.stringify(["Schreinerei Muster (Demo)", satz + 7]), "frisches Verwalter-Gerät zeigt Firmenname und Stundensatz des Betriebs: " + JSON.stringify(await sicht(chef2)));
  pruefe(JSON.stringify(await sicht(chef)) === JSON.stringify(await sicht(chef2)) && JSON.stringify(await sicht(meister)) === JSON.stringify(await sicht(chef2)), "und hat am Server nichts mit Startwerten überschrieben (alle Geräte gleich)");
  await chef2.ctx.close();
  await app(chef.page, "a.db.werte.stundensatz = arg", satz);
  await chef.page.waitForTimeout(400);
  await abgleich(chef);
  // Einstellungen › Team beim Meister
  await app(meister.page, "a.einstTab = 'team'; a.gehe('einstellungen')");
  await meister.page.waitForTimeout(400);
  pruefe(await meister.page.locator('input[aria-label="Wochenstunden"]').first().evaluate((e) => !!e.closest("[inert]")), "Benutzer-Tabelle ist für den Meister gesperrt");
  pruefe(await meister.page.getByRole("button", { name: "Kurze Einführung zeigen" }).evaluate((e) => !e.closest("[inert]")), "eigene Aktionen (Einführung) bleiben bedienbar");
  await bild(meister.page, "2-meister-team");

  // ---------- 3. Betriebstermin und Kontostände ----------
  console.log("3. Termin ohne Person, fremde Kontostände");
  await app(chef.page, "a.db.termine.push({ id: 'probe-betrieb', datum: '2026-12-28', zeit: '', titel: 'Probe: Betriebsversammlung', art: '', person: '', bis: '', stunden: '', projektId: '', notiz: '' })");
  await chef.page.waitForTimeout(400);
  await abgleich(chef); await abgleich(werk);
  pruefe(await app(werk.page, "return a.db.termine.some((t) => t.id === 'probe-betrieb')"), "Termin ohne Person kommt in der Werkstatt an");
  const konten = await app(werk.page, "return a.db.benutzer.map((b) => [b.id, b.kontoStart !== undefined, b.wochenstunden !== undefined])");
  pruefe(konten.find((x) => x[0] === "b3")?.[1] === true, "Werkstatt sieht den eigenen Übertrag im Stundenkonto");
  pruefe(konten.filter((x) => x[0] !== "b3").every((x) => !x[1] && !x[2]), "Übertrag und Wochenstunden der Kollegen kommen nicht an");
  const roh = await werk.page.evaluate(async () => (await fetch("api/v1/stand?seit=0")).text());
  pruefe(roh.includes("werte.mwst") && !/stundensatz|"preis"|auftragStand|kontoStart": (?!3\.25)/.test(roh), "der Server liefert der Werkstatt weder Stundensatz noch Preise noch fremde Kontostände");

  // ---------- 4. Abgelaufene Sitzung, dann Sperre ----------
  console.log("4. Sitzung abgelaufen / Zugang gesperrt");
  const werk2 = await geraet("werk2", "werk2", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const kunden = (await gespeichert(werk2.page)).stand.kunden.length;
  pruefe(kunden > 0, `Gerät hält den Datenstand (${kunden} Kunden)`);
  const cookies = await werk2.ctx.cookies();
  await werk2.ctx.clearCookies();
  await abgleich(werk2);
  pruefe(await app(werk2.page, "return a.srv.anmelden"), "Sitzung weg: Anmeldemaske");
  pruefe(((await gespeichert(werk2.page)).stand.kunden.length) === kunden, "abgelaufene Sitzung löscht nichts am Gerät");
  await werk2.ctx.setOffline(true);
  await werk2.page.reload().catch(() => {});
  await werk2.ctx.setOffline(false);
  await werk2.ctx.addCookies(cookies);
  await werk2.page.goto(SERVER + "/");
  await werk2.page.waitForFunction(() => window.Alpine && Alpine.$data(document.body).srv?.ich && Alpine.$data(document.body).team.status === "ok");
  pruefe(((await gespeichert(werk2.page)).stand.kunden.length) === kunden, "wieder angemeldet, Daten noch da");
  // Foto im Gerätespeicher, damit auch der geleert wird
  await mangelMitFoto(werk2, "Probe: vor der Sperre", "#334");
  await abgleich(werk2);
  // Verwalter sperrt den Zugang
  const gesperrt = await chef.page.evaluate(async () => {
    const csrf = (document.cookie.match(/csrftoken=([^;]+)/) || [])[1];
    const m = (await (await fetch("api/v1/verwaltung/mitglieder")).json()).mitglieder.find((x) => x.benutzername === "werk2");
    const r = await fetch(`api/v1/verwaltung/mitglieder/${m.id}`, { method: "POST", headers: { "content-type": "application/json", "X-CSRFToken": csrf }, body: JSON.stringify({ aktiv: false }) });
    return r.status;
  });
  pruefe(gesperrt === 200, "Verwalter sperrt den Zugang werk2");
  await Promise.all([werk2.page.waitForURL(/anmeldefehler|\/$/, { timeout: 20000 }).catch(() => {}), abgleich(werk2).catch(() => {})]);
  await werk2.page.waitForFunction(() => window.Alpine && Alpine.$data(document.body).srv?.anmelden === true, null, { timeout: 20000 });
  const rest = await werk2.page.evaluate(async (k) => {
    const fotos = await new Promise((ok) => { const a = indexedDB.open("schreiner-fotos", 1); a.onupgradeneeded = () => a.result.createObjectStore("fotos"); a.onsuccess = () => { const q = a.result.transaction("fotos").objectStore("fotos").count(); q.onsuccess = () => ok(q.result); }; a.onerror = () => ok(-1); });
    return { alt: localStorage.getItem(k), basis: localStorage.getItem(k + "-server"), rest: localStorage.getItem(k + "-rest"), ich: localStorage.getItem(k + "-server-ich"), fotos };
  }, SCHLUESSEL);
  const g = await gespeichert(werk2.page);
  Object.assign(rest, { kunden: (g.stand.kunden || []).length, projekte: (g.stand.projekte || []).length, aufgaben: (g.stand.aufgaben || []).length, post: (g.stand.post || []).length });
  pruefe(rest.kunden === 0 && rest.projekte === 0 && rest.aufgaben === 0 && rest.post === 0, `gesperrt: Datenstand am Gerät ist leer (${JSON.stringify(rest)})`);
  pruefe(rest.basis === null && g.server === null && rest.alt === null && rest.rest === null && rest.ich === null && rest.fotos === 0, "Basis, gemerkte Anmeldung und Fotos sind entfernt");
  pruefe(await werk2.page.getByText("Dieser Zugang wurde gesperrt").isVisible(), "Hinweis „Dieser Zugang wurde gesperrt“ an der Anmeldemaske");
  await bild(werk2.page, "4-gesperrt");
  await werk2.page.fill('input[autocomplete="username"]', "werk2");
  await werk2.page.fill('input[autocomplete="current-password"]', PASSWORT);
  await werk2.page.keyboard.press("Enter");
  await werk2.page.waitForTimeout(1500);
  pruefe(await werk2.page.getByText("Benutzername oder Passwort stimmt nicht").isVisible(), "erneute Anmeldung wird wie ein falsches Passwort abgewiesen");
  await werk2.page.reload();
  await werk2.page.waitForFunction(() => window.Alpine && Alpine.$data(document.body).srv?.anmelden === true);
  pruefe(!/anmeldefehler/.test(werk2.page.url()), "kein weiteres Neuladen (keine Schleife)");
} catch (e) {
  fehler.push("Abbruch: " + (e.stack || e));
  console.log("  ABBRUCH  " + (e.stack || e));
} finally {
  await browser.close();
}
for (const k of konsole) { console.log("  KONSOLE  " + k); fehler.push("Konsole: " + k); }
console.log(fehler.length ? `\n${fehler.length} Fehler` : "\nAlles in Ordnung");
process.exit(fehler.length ? 1 : 0);
