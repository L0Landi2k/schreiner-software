// Setzt App-ID, App-Name, Apple-Team und Versionsnummern in die nativen Projekte, bevor in der Cloud gebaut wird.
// Werte kommen aus den GitHub-Variablen (APP_ID, APP_NAME, APPLE_TEAM_ID) und dem Arbeitsablauf (VERSION, BUILD).
// Ohne APP_ID bleibt die Platzhalter-ID: Das ergibt nur eine Probe-App, die nirgends hochgeladen werden kann.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLATZHALTER = "de.platzhalter.schreinerplattform";
const env = process.env;
const appId = (env.APP_ID || "").trim() || PLATZHALTER;
const name = (env.APP_NAME || "").trim() || "Schreiner-Plattform";
const team = (env.APPLE_TEAM_ID || "").trim();
const version = (env.VERSION || "").trim();
const build = (env.BUILD || "").trim();

if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(appId)) throw new Error(`APP_ID „${appId}“ ist ungültig. Beispiel: de.schreinerrauscher.plattform (nur Kleinbuchstaben, Ziffern, Punkte)`);
if (name.length > 30 || /[<>&"'\\@?]/.test(name)) throw new Error("APP_NAME: höchstens 30 Zeichen, ohne < > & \" ' \\ @ ?");
if (team && !/^[A-Z0-9]{10}$/.test(team)) throw new Error("APPLE_TEAM_ID: 10 Zeichen (Großbuchstaben/Ziffern), siehe developer.apple.com › Account › Mitgliedschaft");
if (build && !/^\d+$/.test(build)) throw new Error("BUILD muss eine Zahl sein");

async function aendern(datei, fn) {
  const p = join(WURZEL, datei);
  const alt = await readFile(p, "utf8");
  const neu = fn(alt);
  if (neu !== alt) await writeFile(p, neu);
}

await aendern("capacitor.config.json", (s) => { const c = JSON.parse(s); c.appId = appId; c.appName = name; return JSON.stringify(c, null, 2) + "\n"; });
await aendern("android/app/src/main/res/values/strings.xml", (s) => s
  .replace(/(<string name="app_name">)[^<]*(<\/string>)/, `$1${name}$2`)
  .replace(/(<string name="title_activity_main">)[^<]*(<\/string>)/, `$1${name}$2`));
await aendern("ios/App/App/Info.plist", (s) => s.replace(/(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/, `$1${name}$2`));
await aendern("ios/App/App.xcodeproj/project.pbxproj", (s) => {
  s = s.replace(/PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/g, `PRODUCT_BUNDLE_IDENTIFIER = ${appId};`);
  if (version) s = s.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`);
  if (build) s = s.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${build};`);
  if (team) s = s.replace(/(CODE_SIGN_STYLE = Automatic;)/g, `$1\n\t\t\t\tDEVELOPMENT_TEAM = ${team};`).replace(/(DEVELOPMENT_TEAM = [A-Z0-9]+;\n\t\t\t\t)+DEVELOPMENT_TEAM/g, "DEVELOPMENT_TEAM");
  return s;
});
console.log(`App-ID ${appId}${appId === PLATZHALTER ? " (Platzhalter, nur Probe)" : ""} · Name ${name}${team ? ` · Team ${team}` : ""}${version ? ` · Version ${version}` : ""}${build ? ` (${build})` : ""}`);
