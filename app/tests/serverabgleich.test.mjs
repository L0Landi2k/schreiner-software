import { test } from "node:test";
import assert from "node:assert/strict";
import { standard, demoBenutzer } from "../js/standard.js";
import { zerlegen, neueBasis, aenderungenFinden, uebernehmenVomServer, lesen, k, zuruecksetzen, nurVerwalter } from "../js/serverabgleich.js";

const db0 = () => { const d = standard(); d.benutzer = demoBenutzer(); d.projekte = [{ id: "p1", titel: "Küche", status: "Anfrage", verlauf: [] }]; d.lagerbuch = [{ datum: "2026-12-01", materialId: "sp-weiss", menge: 2 }]; d.pinHash = "x"; return d; };
/** Server im Kleinen: nimmt alles an, vergibt Versionen. */
function server(basis, db) {
  const a = aenderungenFinden(basis, db);
  let v = basis.stand;
  const erg = a.map((x) => ({ l: x.l, s: x.s, d: x.d, v: ++v, status: "ok" }));
  basis.stand = v;
  return { a, erg };
}

test("zerlegen entspricht dem Server: Einstellungen feldweise, Nummern, Lagerbuch, ohne PIN und KI", () => {
  const t = zerlegen(db0());
  assert.deepEqual(t.get(k("_einstellung", "werte.stundensatz")), { w: 80 });
  assert.ok(t.has(k("_lagerbuch", "2026-12-01|sp-weiss|2")));
  assert.ok(t.has(k("projekte", "p1")) && t.has(k("materialien", "sp-weiss")));
  assert.ok(![...t.keys()].some((x) => x.includes("pinHash") || x.startsWith("ki")));
});

test("erster Abgleich schickt alles, danach nur Geändertes und Gelöschtes", () => {
  const db = db0(), b = neueBasis("anna");
  const { a, erg } = server(b, db);
  assert.ok(a.length > 50);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  assert.equal(aenderungenFinden(b, db).length, 0);
  db.projekte[0].status = "Auftrag";
  db.kunden.push({ id: "k1", name: "Meier" });
  db.lagerbuch = []; // Lagerbuch wird nie durch Fehlen gelöscht (eigener Test unten)
  const n = aenderungenFinden(b, db);
  assert.deepEqual(n.map((x) => [x.l, x.s, x.d === null]).sort(), [["kunden", "k1", false], ["projekte", "p1", false]]);
  assert.ok(n.find((x) => x.l === "projekte").b > 0);
});

test("Server-Änderungen werden übernommen, lokale Eingaben aus der Wartezeit bleiben", () => {
  const db = db0(), b = neueBasis();
  const { a, erg } = server(b, db);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  const vom = { l: "projekte", s: "p1", v: 999, d: { id: "p1", titel: "Küche Meier", status: "Anfrage", verlauf: [] } };
  assert.equal(uebernehmenVomServer(b, db, [vom]), true);
  assert.equal(db.projekte[0].titel, "Küche Meier");
  db.projekte[0].titel = "Lokal getippt";
  uebernehmenVomServer(b, db, [{ ...vom, v: 1000, d: { ...vom.d, status: "Auftrag" } }]);
  assert.equal(db.projekte[0].titel, "Lokal getippt");
  const n = aenderungenFinden(b, db);
  assert.equal(n.length, 1);
  assert.equal(n[0].b, 1000);
  uebernehmenVomServer(b, db, [{ l: "kunden", s: "neu", v: 1001, d: { id: "neu", name: "Neu" } }, { l: "projekte", s: "p1", v: 1002, d: null }]);
  assert.equal(db.kunden[0].id, "neu");
});

test("Abgelehnte Änderung wird zurückgesetzt und nicht ständig wiederholt", () => {
  const db = db0(), b = neueBasis();
  const { a, erg } = server(b, db);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  db.projekte[0].titel = "Werkstatt ändert Titel";
  const [x] = aenderungenFinden(b, db);
  uebernehmenVomServer(b, db, [{ l: x.l, s: x.s, v: 5000, d: { ...x.d, titel: "Küche" }, status: "abgelehnt" }], new Map([[k(x.l, x.s), x.d]]));
  assert.equal(db.projekte[0].titel, "Küche");
  assert.equal(aenderungenFinden(b, db).length, 0);
  // verborgene Kalkulationswerte (Rolle ohne Preise): lokal bleiben, nicht erneut schicken
  const b2 = neueBasis(), db2 = db0();
  const alle = aenderungenFinden(b2, db2);
  const sw = alle.find((y) => y.s === "werte.stundensatz");
  uebernehmenVomServer(b2, db2, [{ l: sw.l, s: sw.s, v: 0, d: null, status: "abgelehnt" }], new Map([[k(sw.l, sw.s), sw.d]]));
  assert.deepEqual(lesen(db2, "_einstellung", "werte.stundensatz"), { w: 80 });
  assert.ok(!aenderungenFinden(b2, db2).some((y) => y.s === "werte.stundensatz"));
});

test("Liste mit kaputtem Eintrag (ohne id) löscht nichts am Server", () => {
  const db = db0(), b = neueBasis();
  const { a, erg } = server(b, db);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  db.projekte.push({ titel: "ohne id" });
  db.kunden = undefined;
  assert.deepEqual(aenderungenFinden(b, db).filter((x) => x.d === null), []);
});

test("Rechte-Filter: nicht erlaubte Datensätze werden gar nicht erst geschickt", () => {
  const db = db0(), b = neueBasis();
  const nur = aenderungenFinden(b, db, 1, (l) => l === "projekte");
  assert.deepEqual(nur.map((x) => x.l), ["projekte"]);
});

test("gekürztes Lagerbuch am Gerät löscht nichts am Server", () => {
  const db = db0(), b = neueBasis("anna");
  const { a, erg } = server(b, db);
  uebernehmenVomServer(b, db, erg, new Map(a.map((x) => [k(x.l, x.s), x.d])));
  db.lagerbuch = [];
  assert.equal(aenderungenFinden(b, db).filter((x) => x.l === "_lagerbuch").length, 0);
});

test("Posteingang: ki am Server ohne Schlüssel, Posteingang-Einstellungen feldweise, eigene Ordner als Liste", () => {
  const db = db0();
  db.ki.schluessel = "sk-ant-geheim";
  db.postRegeln = { anhangMaxMb: 25, erstabrufTage: 30 };
  db.kiVerbrauch = { "2026-12": { eur: 1.5, aufrufe: 3 } };
  db.ordner = [{ id: "o1", name: "Steuer", elternId: "pruefen" }];
  const t = zerlegen(db);
  assert.deepEqual(t.get(k("_einstellung", "ki.modell")), { w: db.ki.modell });
  assert.ok(!t.has(k("_einstellung", "ki.schluessel")) && ![...t.values()].some((x) => JSON.stringify(x).includes("sk-ant")));
  assert.deepEqual(t.get(k("_einstellung", "postRegeln.anhangMaxMb")), { w: 25 });
  assert.deepEqual(t.get(k("_einstellung", "kiVerbrauch.2026-12")), { w: { eur: 1.5, aufrufe: 3 } });
  assert.ok(t.has(k("ordner", "o1")));
  // Vom Server kommendes ki-Feld wird übernommen, der Schlüssel auf dem Gerät bleibt
  const b = neueBasis();
  b.d[k("_einstellung", "ki.budgetMonat")] = { w: db.ki.budgetMonat }; b.v[k("_einstellung", "ki.budgetMonat")] = 4;
  uebernehmenVomServer(b, db, [{ l: "_einstellung", s: "ki.budgetMonat", v: 5, d: { w: 99 }, status: "ok" }, { l: "_einstellung", s: "ki.schluessel", v: 6, d: { w: "fremd" }, status: "ok" }]);
  assert.equal(db.ki.budgetMonat, 99);
  assert.equal(db.ki.schluessel, "sk-ant-geheim");
  assert.equal(lesen(db, "_einstellung", "ki.schluessel"), undefined);
});

/** Gerät mit dem Stand des Servers: Basis = alles, was der Server geliefert hat. */
function abgeglichen(db) {
  const b = neueBasis("meister");
  const { a, erg } = server(b, db);
  uebernehmenVomServer(b, db, JSON.parse(JSON.stringify(erg)), new Map(a.map((x) => [k(x.l, x.s), x.d]))); // wie übers Netz
  return b;
}

test("ohne Verwalter-Recht: geänderte Kalkulationswerte, Benutzer und Rollen gehen auf den Server-Stand zurück", () => {
  const db = db0(), b = abgeglichen(db);
  const rollen = db.rollen.length, benutzer = db.benutzer.length;
  db.werte.stundensatz = 95;                       // Einstellung geändert
  db.firma.name = "Meine eigene Firma";
  db.rollen[db.rollen.length - 1].preise = true;   // Rolle geändert
  db.rollen.push({ id: "neu", name: "Erfunden", preise: true, kalender: "alle" }); // am Gerät angelegt
  const weg = db.benutzer.pop();                   // am Gerät gelöscht
  db.projekte[0].status = "Auftrag";               // darf das Büro: bleibt
  db.texte.gruss = "Servus";                       // darf das Büro: bleibt
  const zurueck = zuruecksetzen(b, db);
  assert.equal(db.werte.stundensatz, 80);
  assert.equal(db.firma.name, standard().firma.name);
  assert.equal(db.rollen.length, rollen);
  assert.ok(!db.rollen.some((r) => r.id === "neu"));
  assert.equal(db.rollen.at(-1).preise, standard().rollen.at(-1).preise);
  assert.equal(db.benutzer.length, benutzer);
  assert.ok(db.benutzer.some((x) => x.id === weg.id));
  assert.equal(db.projekte[0].status, "Auftrag");
  assert.equal(db.texte.gruss, "Servus");
  assert.deepEqual(zurueck.map((x) => x.s).sort(), ["firma.name", "neu", db.rollen.at(-1).id, weg.id, "werte.stundensatz"].sort());
  // danach ist nichts mehr offen, was nicht geschickt werden dürfte, und ein zweiter Lauf ändert nichts
  const offen = aenderungenFinden(b, db).filter((x) => nurVerwalter(x.l, x.s));
  assert.deepEqual(offen, []);
  assert.deepEqual(zuruecksetzen(b, db), []);
});

test("zurücksetzen lässt stehen, was der Server nicht kennt oder nicht zeigt, und Unterfelder eines neuen Programmstands", () => {
  const db = db0(), b = abgeglichen(db);
  // Werkstatt: Kalkulationswerte kommen gar nicht an (Basis kennt sie nicht) → Startwert des Geräts bleibt
  delete b.d[k("_einstellung", "werte.stundensatz")];
  db.werte.stundensatz = 77;
  // Neuer Programmstand: neues Unterfeld und ganz neue Einstellung, die der Server noch nicht hat
  db.regeln.skizze.ganzNeu = 5;
  db.regeln.nochNieGesehen = { a: 1 };
  // Verstellt wurde aber ein vorhandenes Unterfeld
  const alt = db.regeln.skizze.winkelToleranz;
  db.regeln.skizze.winkelToleranz = alt + 3;
  // vom Gerät errechnet
  db.firma.lage = { adresse: "Werkstattweg 1", lat: 48, lon: 11 };
  const zurueck = zuruecksetzen(b, db);
  assert.equal(db.werte.stundensatz, 77);
  assert.equal(db.regeln.skizze.ganzNeu, 5);
  assert.deepEqual(db.regeln.nochNieGesehen, { a: 1 });
  assert.equal(db.regeln.skizze.winkelToleranz, alt);
  assert.equal(db.firma.lage.lat, 48);
  assert.deepEqual(zurueck, [{ l: "_einstellung", s: "regeln.skizze" }]);
  // Liste mit Einträgen ohne id: nichts anfassen
  db.rollen.push({ name: "ohne id" });
  assert.deepEqual(zuruecksetzen(b, db), []);
});

test("vom Server übernommene Einstellung teilt kein Objekt mit der Basis: spätere Eingabe wird erkannt", () => {
  const db = db0(), b = abgeglichen(db);
  const neu = { ...db.regeln.skizze, winkelToleranz: 11 };
  uebernehmenVomServer(b, db, [{ l: "_einstellung", s: "regeln.skizze", v: 999, d: { w: neu }, status: "ok" }]);
  assert.equal(db.regeln.skizze.winkelToleranz, 11);
  db.regeln.skizze.winkelToleranz = 12;
  assert.equal(b.d[k("_einstellung", "regeln.skizze")].w.winkelToleranz, 11);
  assert.deepEqual(aenderungenFinden(b, db).map((x) => x.s), ["regeln.skizze"]);
});

test("geleertes Gerät (erste Anmeldung): Einstellungen des Servers gelten, Startwerte überschreiben nichts", () => {
  // Server: der Betrieb rechnet mit 92 € und heißt anders als die Startwerte
  const srv = db0(); srv.werte.stundensatz = 92; srv.firma.name = "Schreinerei Beispiel"; srv.regeln.skizze.winkelToleranz = 3;
  const vomServer = [...zerlegen(srv)].map(([key, d], i) => { const [l, s] = key.split("\u0001"); return { l, s, v: i + 1, d: JSON.parse(JSON.stringify(d)), status: "ok" }; });
  // Gerät nach serverLeeren: Listen leer, Einstellungen auf Startwerten
  const geraet = () => { const d = standard(); for (const [n, v] of Object.entries(d)) if (Array.isArray(v) && v.some((x) => x && x.id != null)) d[n] = []; return d; };
  const db = geraet(), b = neueBasis("chef");
  uebernehmenVomServer(b, db, vomServer, new Map(), "leer");
  assert.equal(db.werte.stundensatz, 92);
  assert.equal(db.firma.name, "Schreinerei Beispiel");
  assert.equal(db.regeln.skizze.winkelToleranz, 3);
  assert.equal(db.projekte.length, 1);
  // nichts davon geht als „Änderung“ zurück an den Server (auch nicht vom Verwalter-Gerät)
  assert.deepEqual(aenderungenFinden(b, db).filter((x) => x.l === "_einstellung" && /^(werte|firma|regeln)\./.test(x.s)), []);
  assert.deepEqual(zuruecksetzen(b, db), []);
  // Ohne den Hinweis „leer“ (laufender Betrieb) bleibt eine abweichende lokale Fassung stehen: sie gilt als eigene Änderung
  const db2 = geraet(), b2 = neueBasis("chef");
  uebernehmenVomServer(b2, db2, vomServer);
  assert.equal(db2.werte.stundensatz, 80);
});
