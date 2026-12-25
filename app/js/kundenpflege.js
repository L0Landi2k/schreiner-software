// Kunden pflegen: wahrscheinliche Dubletten erkennen, zwei Kunden zusammenführen, Baustellenadresse am Projekt.
// Reine Funktionen ohne Oberfläche (Tests in app/tests/kundenpflege.test.mjs).

const sauber = (v) => (v === undefined || v === null ? "" : String(v).trim());
const FUELL = new Set(["herr", "frau", "familie", "fam", "dr", "prof", "und", "u", "gmbh", "co", "kg", "ag", "ohg", "gbr", "ug", "mbh", "ev"]);
/** Name ohne Anrede, Titel, Rechtsform und Satzzeichen, Umlaute aufgelöst: sortierte Wörter. */
export function namensWoerter(name) {
  return sauber(name).toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w && !FUELL.has(w)).sort();
}
function abstand(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  let vor = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const jetzt = [i];
    for (let j = 1; j <= n; j++) jetzt[j] = Math.min(vor[j] + 1, jetzt[j - 1] + 1, vor[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    vor = jetzt;
  }
  return vor[n];
}
/** Zwei Wörter gelten als gleich bei höchstens einem Tippfehler (ab fünf Buchstaben) oder als Anfangsbuchstabe („M.“ = „Maria“). */
const wortGleich = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && abstand(a, b) <= 1) || ((a.length === 1 || b.length === 1) && a[0] === b[0]);
/**
 * Sind zwei Namen ähnlich? Jedes Wort des kürzeren Namens findet sich im längeren („Huber, Maria“ = „Maria Huber“ =
 * „Fam. Huber“), mindestens ein Wort mit drei oder mehr Buchstaben stimmt überein.
 */
export function namenAehnlich(a, b) {
  let x = namensWoerter(a), y = namensWoerter(b);
  if (!x.length || !y.length) return false;
  if (x.length > y.length) [x, y] = [y, x];
  const frei = [...y];
  let lang = false;
  for (const w of x) {
    const i = frei.findIndex((v) => wortGleich(w, v));
    if (i < 0) return false;
    if (w.length >= 3 && frei[i].length >= 3) lang = true;
    frei.splice(i, 1);
  }
  return lang;
}
/** Telefonnummer zum Vergleichen: nur Ziffern, ohne Ländervorwahl und führende Null. */
export const telefonKern = (t) => sauber(t).replace(/[^0-9+]/g, "").replace(/^(\+49|0049)/, "").replace(/^\+/, "").replace(/^0+/, "");
const mailKern = (m) => sauber(m).toLowerCase();
/**
 * Wahrscheinliche Dubletten zu einem (neuen) Kunden: Name ähnlich und dazu gleiche PLZ, gleiches Telefon oder gleiche
 * Mail-Adresse. Gleiche Mail-Adresse oder gleiches Telefon reichen auch bei abweichendem Namen nicht allein.
 * Liefert [{ kunde, gruende: ["PLZ", "Telefon", "E-Mail"] }], die sicherste zuerst.
 */
export function dubletten(kunden, neu, ausserId = "") {
  const tel = telefonKern(neu?.telefon), mail = mailKern(neu?.email), plz = sauber(neu?.plz);
  const namen = [neu?.name, neu?.firma].map(sauber).filter(Boolean);
  if (!namen.length) return [];
  const aus = [];
  for (const k of kunden || []) {
    if (!k || k.id === ausserId || k.id === neu?.id) continue;
    if (!namen.some((n) => [k.name, k.firma].some((m) => sauber(m) && namenAehnlich(n, m)))) continue;
    const gruende = [];
    if (plz && sauber(k.plz) === plz) gruende.push("PLZ");
    if (tel.length >= 6 && telefonKern(k.telefon) === tel) gruende.push("Telefon");
    if (mail && mailKern(k.email) === mail) gruende.push("E-Mail");
    if (gruende.length) aus.push({ kunde: k, gruende });
  }
  return aus.sort((a, b) => b.gruende.length - a.gruende.length);
}

/** Alle IDs, unter denen ein Kunde bekannt ist (nach dem Zusammenführen auch die des aufgelösten Datensatzes). */
export const kundeIds = (k) => (k ? [k.id, ...(k.zusammengefuehrt || [])] : []);
/** Gehört dieser Verweis (z. B. `rechnung.kunde.id`) zu diesem Kunden? */
export const istKunde = (k, id) => !!id && kundeIds(k).includes(id);
const FELDER = ["anrede", "name", "firma", "strasse", "plz", "ort", "telefon", "email", "erechnung", "leitwegId"];
/**
 * Zwei Kunden zusammenführen: Projekte, Mails und Wartungsverträge von `weg` hängen danach an `bleibt`; leere Felder
 * von `bleibt` werden aus `weg` gefüllt, Notizen aneinandergehängt. Rechnungen bleiben unverändert (ihr Kunde ist
 * festgeschrieben): `bleibt.zusammengefuehrt` merkt sich die aufgelöste ID, damit sie weiter gefunden werden.
 * Verändert db. Liefert { projekte, mails, wartungen, rechnungen } (Anzahl) oder null, wenn etwas nicht passt.
 */
export function zusammenfuehren(db, bleibtId, wegId) {
  const bleibt = (db.kunden || []).find((k) => k.id === bleibtId), weg = (db.kunden || []).find((k) => k.id === wegId);
  if (!bleibt || !weg || bleibt === weg) return null;
  const n = { projekte: 0, mails: 0, wartungen: 0, rechnungen: 0 };
  for (const p of db.projekte || []) if (p.kundeId === wegId) { p.kundeId = bleibtId; n.projekte++; }
  for (const m of db.post || []) if (m.kundeId === wegId) { m.kundeId = bleibtId; n.mails++; }
  for (const w of db.wartungen || []) if (w.kundeId === wegId) { w.kundeId = bleibtId; n.wartungen++; }
  const alte = new Set(kundeIds(weg));
  n.rechnungen = (db.rechnungen || []).filter((r) => alte.has(r.kunde?.id)).length;
  for (const f of FELDER) if (!sauber(bleibt[f]) && sauber(weg[f])) bleibt[f] = weg[f];
  const notiz = [sauber(bleibt.notiz), sauber(weg.notiz), weg.nr ? `Zusammengeführt mit Kundennr. ${weg.nr}` : ""].filter(Boolean);
  bleibt.notiz = [...new Set(notiz)].join(" · ");
  bleibt.zusammengefuehrt = [...new Set([...(bleibt.zusammengefuehrt || []), ...alte])];
  db.kunden = db.kunden.filter((k) => k.id !== wegId);
  return n;
}

// ---------- Baustellenadresse ----------
const zeile = (a) => [sauber(a?.strasse), [sauber(a?.plz), sauber(a?.ort)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
/** Hat das Projekt eine eigene Baustellenadresse (abweichend vom Kunden)? */
export const hatBaustelle = (p) => !!zeile(p?.baustelle);
/** Adresse, an der gearbeitet wird: die Baustelle des Projekts, sonst die des Kunden. Die Rechnung geht immer an den Kunden. */
export const einsatzAdresse = (p, kunde) => zeile(p?.baustelle) || zeile(kunde);
/** Einsatzort mit Zusatz („bei Müller, 2. OG“), für Tagesplan und Abnahme. */
export const einsatzText = (p, kunde) => [sauber(p?.baustelle?.zusatz), einsatzAdresse(p, kunde)].filter(Boolean).join(", ");
