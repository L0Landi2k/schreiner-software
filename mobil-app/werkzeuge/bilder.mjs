// Erzeugt App-Symbol und Startbild für Android und iOS aus dem Plattform-Logo (app/img/icon.svg).
// Aufruf: node werkzeuge/bilder.mjs  (braucht Playwright mit Chromium; das Ergebnis ist im Repo eingecheckt)
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), "..");
const TINTE = "#1b1c1a", PAPIER = "#f3f1ec", EICHE = "#c99357";
// Zeichen aus icon.svg (Haus mit Tür, Eichen-Linie), Koordinaten auf 512 × 512
const ZEICHEN = `<g fill="none" stroke="${PAPIER}" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"><path d="M150 360h212"/><path d="M180 360V200l76-56 76 56v160"/><path d="M228 360v-78h56v78"/></g><path d="M118 404h276" stroke="${EICHE}" stroke-width="22" stroke-linecap="round"/>`;
const zeichen = (massstab) => `<g transform="translate(256 274) scale(${massstab}) translate(-256 -274)">${ZEICHEN}</g>`;

const BILDER = {
  // iOS: quadratisch, ohne Transparenz und ohne Rundung (rundet iOS selbst)
  ios: `<rect width="512" height="512" fill="${TINTE}"/>${zeichen(1.08)}`,
  // Android klassisch (vor Android 8) und rund
  quadrat: `<rect width="512" height="512" rx="112" fill="${TINTE}"/>${zeichen(1)}`,
  rund: `<circle cx="256" cy="256" r="256" fill="${TINTE}"/>${zeichen(.92)}`,
  // Android adaptiv: Vordergrund transparent, Zeichen in der sicheren Mitte (66 %)
  vorne: zeichen(.74),
  // Startbild: Papier mit kleinem Logo in der Mitte
  start: `<rect width="512" height="512" fill="${PAPIER}"/><g transform="translate(206 206) scale(.1953)"><rect width="512" height="512" rx="112" fill="${TINTE}"/>${ZEICHEN}</g>`,
};

const ANDROID = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const aufgaben = [{ bild: "ios", px: 1024, datei: "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png" }];
for (const [d, f] of Object.entries(ANDROID)) {
  const res = `android/app/src/main/res/mipmap-${d}`;
  aufgaben.push({ bild: "quadrat", px: 48 * f, datei: `${res}/ic_launcher.png`, durchsichtig: true });
  aufgaben.push({ bild: "rund", px: 48 * f, datei: `${res}/ic_launcher_round.png`, durchsichtig: true });
  aufgaben.push({ bild: "vorne", px: 108 * f, datei: `${res}/ic_launcher_foreground.png`, durchsichtig: true });
}
for (const n of ["splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"]) aufgaben.push({ bild: "start", px: 2732, datei: `ios/App/App/Assets.xcassets/Splash.imageset/${n}` });
aufgaben.push({ bild: "quadrat", px: 384, datei: "android/app/src/main/res/drawable/splash.png", durchsichtig: true });

const browser = await chromium.launch();
const seite = await browser.newPage();
for (const a of aufgaben) {
  const px = Math.round(a.px);
  await seite.setViewportSize({ width: px, height: px });
  await seite.setContent(`<html><body style="margin:0;background:transparent"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${px}" height="${px}" style="display:block">${BILDER[a.bild]}</svg></body></html>`);
  const ziel = join(WURZEL, a.datei);
  await mkdir(dirname(ziel), { recursive: true });
  await seite.screenshot({ path: ziel, omitBackground: !!a.durchsichtig, clip: { x: 0, y: 0, width: px, height: px } });
}
await browser.close();
console.log(`${aufgaben.length} Bilder geschrieben`);
