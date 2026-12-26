// Reine Funktionen für den Startbildschirm der App (Tests: mobil-app/tests/adresse.test.mjs)

/**
 * Macht aus dem, was jemand eintippt oder einfügt, die Adresse des Firmenservers.
 * Erlaubt: „plattform.firma.de“, „https://plattform.firma.de/“, einen kopierten Link mit Pfad, Abfrage oder #.
 * Nur https: Ohne Verschlüsselung würden Passwörter und Preise offen übertragen.
 */
export function adresseAuswerten(eingabe) {
  let s = String(eingabe || "").trim().replace(/\s+/g, "");
  if (!s) return { ok: false, fehler: "Bitte die Adresse eures Firmenservers eingeben." };
  if (/^http:\/\//i.test(s)) return { ok: false, fehler: "Die App verbindet sich nur verschlüsselt (https://). Bitte die https-Adresse verwenden." };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  let u;
  try { u = new URL(s); } catch { return { ok: false, fehler: "Das sieht nicht wie eine Adresse aus, z. B. plattform.eure-firma.de" }; }
  if (u.protocol !== "https:") return { ok: false, fehler: "Die App verbindet sich nur verschlüsselt (https://)." };
  const host = u.hostname.toLowerCase();
  if (!host || (!host.includes(".") && host !== "localhost") || /[^a-z0-9.\-[\]:]/.test(host)) return { ok: false, fehler: "Das sieht nicht wie eine Adresse aus, z. B. plattform.eure-firma.de" };
  if (u.username || u.password) return { ok: false, fehler: "Bitte die Adresse ohne Benutzername und Passwort eingeben." };
  // Die Plattform kann in einem Unterordner liegen; eine Datei wie index.html am Ende weglassen
  let pfad = /\/[^/]*\.[^/]*$/.test(u.pathname) ? u.pathname.replace(/[^/]*$/, "") : u.pathname;
  if (!pfad.endsWith("/")) pfad += "/";
  return { ok: true, adresse: `https://${u.host.toLowerCase()}${pfad}` };
}

/** Antwort von <adresse>api/v1/ich: Ist das wirklich eine Schreiner-Plattform? */
export function serverAntwortPruefen(status, daten) {
  let d = daten;
  if (typeof d === "string") { try { d = JSON.parse(d); } catch { d = null; } }
  if ((status === 200 || status === 401 || status === 403) && d && d.server === true) return { ok: true };
  if (status === 0 || status === undefined) return { ok: false, fehler: "Der Server antwortet nicht. Stimmt die Adresse, und hat das Gerät Internet?" };
  if (status === 404 || (status >= 200 && status < 300)) return { ok: false, fehler: "Unter dieser Adresse läuft keine Schreiner-Plattform. Bitte die Adresse prüfen." };
  return { ok: false, fehler: `Der Server meldet einen Fehler (${status}). Später noch einmal versuchen.` };
}
