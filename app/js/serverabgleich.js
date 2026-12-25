// Abgleich mit dem Plattform-Server (apps/plattform). Reine Funktionen, ohne Oberfläche und ohne Netz.
// Der Datenstand wird in Datensätze (liste, schluessel) zerlegt, genau wie am Server (apps/plattform/mischen.py):
// Listen mit id → je Eintrag; Einstellungsobjekte feldweise als „_einstellung“; Nummernkreise als „_nummer“;
// Lagerbuch als „_lagerbuch“. Der Server führt zusammen und prüft Rechte, das Gerät merkt sich nur die Basis
// (letzter Server-Stand je Datensatz mit Version) und schickt, was sich seitdem geändert hat.
import { istStandardSaat } from "./textbausteine.js";
import { kanon, OBJEKTE, EINFACH } from "./abgleich.js";
import { bezahltNachziehen } from "./zahlungen.js";

export const EINSTELLUNG = "_einstellung", NUMMER = "_nummer", LAGERBUCH = "_lagerbuch";
const NIE = new Set(["pinHash", "geraet", "version", "geloescht", "stempel", "meta"]);
// Am Server zusätzlich „ki“ (Modell, Budget, Preise für die KI über den Server) – ohne den Schlüssel
export const SERVER_OBJEKTE = [...OBJEKTE, "ki"];
const GEHEIM = { ki: new Set(["schluessel"]) };
// Neue Einträge dieser Listen erscheinen oben (neueste zuerst), sonst unten
const OBEN = new Set(["projekte", "kunden", "rechnungen", "post", "lieferscheine", "belege", "zeiten", "bestellungen", "aufgaben", "preisabrufe"]);
const istObj = (x) => x && typeof x === "object" && !Array.isArray(x);
const tief = (x) => (x && typeof x === "object" ? JSON.parse(JSON.stringify(x)) : x);
export const k = (l, s) => l + "\u0001" + s;
export const teile = (key) => key.split("\u0001");
export const lagerSchluessel = (e) => e.id || `${e.datum}|${e.materialId}|${e.menge}`;

/** Datenstand → Map(key → daten). Entspricht zerlegen() in mischen.py.
 *  out.unvollstaendig = Listen mit Einträgen ohne id: aus ihnen wird nie auf Löschen geschlossen. */
export function zerlegen(db) {
  const out = new Map();
  out.unvollstaendig = new Set();
  for (const [name, v] of Object.entries(db)) {
    if (NIE.has(name) || name.startsWith("_")) continue;
    if (SERVER_OBJEKTE.includes(name) && istObj(v)) { for (const [f, w] of Object.entries(v)) if (w !== undefined && !GEHEIM[name]?.has(f)) out.set(k(EINSTELLUNG, `${name}.${f}`), { w }); }
    else if (EINFACH.includes(name)) { if (v !== undefined) out.set(k(EINSTELLUNG, name), { w: v }); }
    else if (name === "nummern" && istObj(v)) { for (const [n, w] of Object.entries(v)) out.set(k(NUMMER, n), { w }); }
    else if (name === "lagerbuch" && Array.isArray(v)) { for (const e of v) if (istObj(e)) out.set(k(LAGERBUCH, lagerSchluessel(e)), e); }
    else if (Array.isArray(v) && v.some((x) => istObj(x) && x.id != null)) {
      for (const x of v) {
        if (!istObj(x) || x.id == null) { out.unvollstaendig.add(name); continue; }
        const { _g, ...rest } = x; out.set(k(name, String(x.id)), rest);
      }
    }
  }
  return out;
}

const saat = (l, s, d, texte) => (l === EINSTELLUNG ? (s.startsWith("texte.") && istStandardSaat("texte", s.slice(6), d?.w)) || ((s === "regeln.arbeitszeit" || s === "regeln.kundenUpdates" || s === "regeln.dokumente" || s === "regeln.urlaub") && istStandardSaat("regeln", s.slice(7), d?.w)) : istStandardSaat(l, s, d, texte));
/** Zeitpunkt für Startwerte: älter als jede echte Änderung (der Server ersetzt 0 durch „jetzt“, darum 1). */
export const SAAT_ZEIT = 1;

/** Leere Basis. */
export const neueBasis = (konto = "") => ({ konto, stand: 0, v: {}, d: {}, abgelehnt: {} });

/**
 * Was hat sich auf dem Gerät seit der Basis geändert? Liefert Änderungen im Format des Servers.
 * Abgelehnte Änderungen werden nicht wiederholt, solange sich ihr Inhalt nicht ändert.
 */
export function aenderungenFinden(basis, db, jetzt = Date.now(), darf = () => true) {
  const jetztStand = zerlegen(db), aus = [];
  for (const [key, d] of jetztStand) {
    const text = kanon(d);
    if (basis.d[key] !== undefined && kanon(basis.d[key]) === text) continue;
    if (basis.abgelehnt[key] === text) continue;
    const [l, s] = teile(key);
    if (!darf(l, s, basis.d[key] === undefined || basis.d[key] === null)) continue;
    // Startwerte, die ein Update auf diesem Gerät angelegt hat, mit ältester Zeit schicken: Fehlen sie am Server,
    // werden sie angelegt; hat ein anderes Gerät sie schon angepasst oder gelöscht, gilt dessen Fassung.
    const alt = basis.d[key] === undefined && saat(l, s, d, db.texte);
    aus.push({ l, s, d, b: basis.v[key] || 0, z: alt ? SAAT_ZEIT : jetzt });
  }
  for (const key of Object.keys(basis.d)) {
    if (jetztStand.has(key) || basis.d[key] === null) continue;
    const [l, s] = teile(key);
    if (l === EINSTELLUNG || l === NUMMER || l === LAGERBUCH) continue; // nie durch Fehlen löschen (Lagerbuch wird am Gerät gekürzt)
    if (jetztStand.unvollstaendig.has(l) || !Array.isArray(db[l]) && l !== LAGERBUCH) continue; // Liste kaputt oder fehlt: nichts löschen
    if (!darf(l, s, false)) continue;
    if (basis.abgelehnt[key] === "null") continue;
    aus.push({ l, s, d: null, b: basis.v[key] || 0, z: jetzt });
  }
  return aus;
}

/** Inhalt eines Datensatzes auf dem Gerät (undefined = nicht vorhanden). */
export function lesen(db, l, s) {
  if (l === EINSTELLUNG) {
    const [o, f] = s.split(/\.(.*)/s);
    if (f !== undefined && SERVER_OBJEKTE.includes(o)) return GEHEIM[o]?.has(f) || db[o]?.[f] === undefined ? undefined : { w: db[o][f] };
    return db[s] === undefined ? undefined : { w: db[s] };
  }
  if (l === NUMMER) return db.nummern?.[s] === undefined ? undefined : { w: db.nummern[s] };
  if (l === LAGERBUCH) { const e = (db.lagerbuch || []).find((x) => lagerSchluessel(x) === s); return e; }
  const x = (db[l] || []).find((y) => String(y.id) === s);
  if (!x) return undefined;
  const { _g, ...rest } = x;
  return rest;
}

/** Datensatz in den Datenstand des Geräts schreiben (d = null: entfernen). Verändert db. */
export function einsetzen(db, l, s, d) {
  if (l === EINSTELLUNG) {
    const [o, f] = s.split(/\.(.*)/s);
    // Kopie: Der Wert gehört auch zur Basis. Sonst ändert eine Eingabe am Gerät die Basis mit und fällt nie auf.
    if (f !== undefined && SERVER_OBJEKTE.includes(o)) { if (GEHEIM[o]?.has(f)) return; db[o] ||= {}; if (d) db[o][f] = tief(d.w); return; }
    if (d) db[s] = tief(d.w);
    return;
  }
  if (l === NUMMER) { db.nummern ||= {}; if (d) db.nummern[s] = d.w; return; }
  if (l === LAGERBUCH) {
    const liste = (db.lagerbuch ||= []);
    const i = liste.findIndex((x) => lagerSchluessel(x) === s);
    if (!d) { if (i >= 0) liste.splice(i, 1); return; }
    if (i >= 0) liste[i] = d;
    else { liste.unshift(d); liste.sort((a, b) => String(b.datum).localeCompare(String(a.datum))); }
    return;
  }
  const liste = (db[l] ||= []);
  const i = liste.findIndex((x) => String(x.id) === s);
  if (!d) { if (i >= 0) liste.splice(i, 1); return; }
  const kopie = JSON.parse(JSON.stringify(d));
  if (i >= 0) liste[i] = kopie;
  else if (OBEN.has(l)) liste.unshift(kopie);
  else liste.push(kopie);
}

/**
 * Antwort des Servers übernehmen (Ergebnisse eines POST oder Datensätze eines GET).
 * gesendet: Map(key → Inhalt, der geschickt wurde). Hat das Gerät den Datensatz seitdem wieder geändert,
 * bleibt die lokale Fassung stehen; sie geht mit der neuen Basis-Version beim nächsten Mal an den Server.
 * neuaufbau: true = Basis neu aufbauen, der Stand des Geräts bleibt und wird zusammengeführt.
 *            "leer" = das Gerät wurde gerade geleert (erste Anmeldung, anderer Zugang, andere Rolle) und hält nur
 *            Startwerte: Der Server gilt für alles, was er liefert. Sonst blieben die Startwerte der Einstellungen
 *            stehen und ein Verwalter-Gerät würde sie über die Werte des Betriebs schreiben.
 * Liefert true, wenn sich am Datenstand etwas geändert hat.
 */
export function uebernehmenVomServer(basis, db, eintraege, gesendet = new Map(), neuaufbau = false) {
  let geaendert = false;
  const leer = neuaufbau === "leer";
  for (const e of eintraege) {
    const key = k(e.l, e.s);
    if (e.status === "fehler") continue;
    const vorher = basis.d[key];
    const lokal = lesen(db, e.l, e.s);
    const lokalText = lokal === undefined ? "null" : kanon(lokal);
    const erwartet = gesendet.has(key) ? kanon(gesendet.get(key)) : vorher === undefined || vorher === null ? "null" : kanon(vorher);
    if (e.status === "abgelehnt" || e.status === "verworfen") basis.abgelehnt[key] = gesendet.has(key) ? kanon(gesendet.get(key)) : lokalText;
    else delete basis.abgelehnt[key];
    basis.v[key] = e.v || 0;
    basis.d[key] = e.d === undefined ? null : e.d;
    const nurSaat = vorher === undefined && lokal !== undefined && saat(e.l, e.s, lokal, db.texte); // Startwert nach Update: Server gilt
    if (!leer && lokalText !== erwartet && lokalText !== kanon(e.d ?? null) && !nurSaat) continue; // inzwischen lokal geändert: lokale Fassung bleibt
    if (e.status === "abgelehnt" && e.d === null && lokal !== undefined && (e.l === EINSTELLUNG || e.l === NUMMER)) continue; // verborgene Einstellung: lokal lassen
    if (lokalText === kanon(e.d ?? null)) continue;
    if (neuaufbau === true && lokal !== undefined && !nurSaat) continue; // Neuaufbau der Basis: Stand des Geräts bleibt und wird zusammengeführt
    if (neuaufbau === true && e.d === null) continue;
    einsetzen(db, e.l, e.s, e.d);
    geaendert = true;
  }
  // „bezahlt am“ folgt aus den Zahlungen (zwei Geräte haben je eine Teilzahlung gebucht: erst zusammen ausgeglichen)
  if (geaendert) bezahltNachziehen(db);
  return geaendert;
}

// ---------- Was nur Verwalter ändern (wie NUR_VERWALTER_LISTEN / NUR_VERWALTER_EINSTELLUNG in apps/plattform/rechte.py) ----------
const NUR_VERWALTER_LISTEN = new Set(["benutzer", "rollen", "preisquellen", "checklisten"]);
const NUR_VERWALTER_EINSTELLUNG = /^(firma|werte|regeln|outlook|datev|ki)\./;
// Vom Gerät errechnete Werte in diesen Objekten (Lage der Firma für die Entfernung): nie zurücksetzen
const ABGELEITET = new Set(["firma.lage"]);
export const nurVerwalter = (l, s) => NUR_VERWALTER_LISTEN.has(l) || (l === EINSTELLUNG && NUR_VERWALTER_EINSTELLUNG.test(s));

/** Felder, die es nur am Gerät gibt (neuer Programmstand), in den Wert des Servers nachfüllen. */
function nachfuellen(ziel, lokal) {
  for (const [f, v] of Object.entries(lokal)) {
    if (ziel[f] === undefined || ziel[f] === null) ziel[f] = tief(v);
    else if (istObj(ziel[f]) && istObj(v)) nachfuellen(ziel[f], v);
  }
  return ziel;
}

/**
 * Der Server ist die Wahrheit: Was dieses Gerät nicht schicken darf (gesperrt(l, s) = true), aber abweichend vom
 * letzten Server-Stand hält, wird auf den Server-Stand zurückgesetzt. Sonst rechnet z. B. ein Büro-Zugang ohne
 * Verwalter-Recht still mit einem eigenen Stundensatz weiter.
 * - Einstellung, die der Server kennt: Wert des Servers (Unterfelder, die nur das Gerät kennt, bleiben).
 * - Einstellung, die der Server nicht kennt oder dieser Rolle nicht zeigt: bleibt (Startwert des Geräts).
 * - Listen (Benutzer, Rollen): geänderte Einträge zurück, am Gerät angelegte weg, gelöschte wieder da.
 *   Preisquellen bleiben außen vor: Ein Preisabruf im Büro schreibt dort seinen Stand, das ist kein Verstellen.
 * Nur aufrufen, wenn die Basis vollständig ist (nach dem Holen). Liefert die zurückgesetzten [{ l, s }]. Verändert db.
 */
export function zuruecksetzen(basis, db, gesperrt = (l, s) => l !== "preisquellen" && nurVerwalter(l, s)) {
  const jetzt = zerlegen(db), aus = [];
  for (const [key, d] of jetzt) {
    const [l, s] = teile(key);
    if (!gesperrt(l, s) || (l === EINSTELLUNG && ABGELEITET.has(s))) continue;
    const srv = basis.d[key];
    if (srv === undefined || srv === null) {
      if (l.startsWith("_") || jetzt.unvollstaendig.has(l)) continue;
      einsetzen(db, l, s, null);
      aus.push({ l, s });
      continue;
    }
    const ziel = l === EINSTELLUNG && istObj(srv.w) && istObj(d.w) ? { w: nachfuellen(tief(srv.w), d.w) } : srv;
    if (kanon(ziel) === kanon(d)) continue;
    einsetzen(db, l, s, ziel);
    aus.push({ l, s });
  }
  for (const key of Object.keys(basis.d)) {
    if (jetzt.has(key) || basis.d[key] === null) continue;
    const [l, s] = teile(key);
    if (l.startsWith("_") || !gesperrt(l, s) || jetzt.unvollstaendig.has(l)) continue;
    einsetzen(db, l, s, basis.d[key]);
    aus.push({ l, s });
  }
  return aus;
}
