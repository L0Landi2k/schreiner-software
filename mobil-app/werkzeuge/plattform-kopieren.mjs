// Legt eine Kopie der Web-App (app/) als Beispielbetrieb in die App (www/plattform), ohne Tests.
// So funktioniert „Ohne Zugang ansehen“ auch ohne Server und ohne Internet.
import { cp, rm } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), "..");
const QUELLE = join(WURZEL, "..", "app");
const ZIEL = join(WURZEL, "www", "plattform");
await rm(ZIEL, { recursive: true, force: true });
await cp(QUELLE, ZIEL, {
  recursive: true,
  filter: (p) => { const r = relative(QUELLE, p); return !(r === "tests" || r.startsWith("tests" + sep) || r === "package.json"); },
});
console.log("Plattform nach www/plattform kopiert");
