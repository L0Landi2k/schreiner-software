import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import { teamStand, stempeln, zusammenfuehren, uebernehmen, kanon, mischen, vereinigung, lagerSchonGebucht } from "../js/abgleich.js";

const kopie = (x) => JSON.parse(JSON.stringify(x));
const neu = () => { const d = standard(); d.kunden = [{ id: "k1", name: "Anna" }, { id: "k2", name: "Bernd" }]; d.projekte = [{ id: "p1", titel: "Schrank", positionen: [] }]; return d; };
/** Ein Gerät: Datenbank + Stand des letzten Abgleichs. `sync` arbeitet wie die App. */
function geraet(db) {
  const g = { db, basis: null };
  g.sync = (datei, jetzt) => {
    const lokal = stempeln(g.basis, teamStand(g.db), jetzt);
    const ziel = datei.inhalt ? zusammenfuehren(lokal, kopie(datei.inhalt), g.basis) : lokal;
    uebernehmen(g.db, ziel);
    datei.inhalt = kopie(ziel);
    g.basis = kopie(ziel);
  };
  return g;
}
const namen = (g) => g.db.kunden.map((k) => k.name).sort();

test("Teamstand enthält weder KI-Schlüssel noch Geräte-Angaben", () => {
  const d = standard(); d.ki.schluessel = "sk-geheim";
  const t = JSON.stringify(teamStand(d));
  assert.ok(!t.includes("sk-geheim") && !t.includes('"meta"') && !t.includes('"ki"'));
});

test("Zwei Geräte: Änderungen an verschiedenen Datensätzen bleiben beide erhalten", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  assert.deepEqual(namen(b), ["Anna", "Bernd"]);
  a.db.kunden[0].name = "Anna Neu"; a.db.kunden.unshift({ id: "k3", name: "Clara" });
  b.db.kunden[1].name = "Bernd Neu"; b.db.projekte.unshift({ id: "p2", titel: "Küche", positionen: [] });
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220);
  assert.deepEqual(namen(a), ["Anna Neu", "Bernd Neu", "Clara"]);
  assert.deepEqual(namen(b), namen(a));
  assert.deepEqual(a.db.projekte.map((p) => p.id).sort(), ["p1", "p2"]);
});

test("Derselbe Datensatz auf beiden Geräten geändert: die spätere Änderung gilt", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.kunden[0].name = "Anna früh"; a.sync(datei, 200);
  b.db.kunden.find((k) => k.id === "k1").name = "Anna spät"; b.sync(datei, 300); a.sync(datei, 310);
  assert.equal(a.db.kunden.find((k) => k.id === "k1").name, "Anna spät");
});

test("Löschen wird übertragen; spätere Änderung auf dem anderen Gerät rettet den Datensatz", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.kunden = a.db.kunden.filter((k) => k.id !== "k1"); a.sync(datei, 200); b.sync(datei, 210);
  assert.deepEqual(namen(b), ["Bernd"]);
  a.db.kunden = []; a.sync(datei, 300);
  b.db.kunden[0].name = "Bernd lebt"; b.sync(datei, 400); a.sync(datei, 410);
  assert.deepEqual(namen(a), ["Bernd lebt"]);
});

test("Überschriebene, veraltete Teamdatei führt nicht zu Datenverlust", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  const alt = kopie(datei.inhalt); // B liest diesen Stand …
  a.db.projekte.unshift({ id: "p9", titel: "Neu von A", positionen: [] }); a.db.kunden[0].name = "Anna geändert"; a.db.werte.stundensatz = 88;
  a.sync(datei, 200);
  datei.inhalt = alt; // … und schreibt ihn später zurück (Wettlauf, z. B. durch OneDrive)
  a.sync(datei, 300); b.sync(datei, 310);
  for (const g of [a, b]) {
    assert.ok(g.db.projekte.some((p) => p.id === "p9"));
    assert.equal(g.db.kunden.find((k) => k.id === "k1").name, "Anna geändert");
    assert.equal(g.db.werte.stundensatz, 88);
  }
});

test("Einstellungen feldweise, Nummernkreise nie rückwärts", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.werte.stundensatz = 85; a.db.nummern.angebot = 4;
  b.db.werte.gewinn = 12; b.db.nummern.angebot = 7; b.db.personen.push("Neu");
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220);
  for (const g of [a, b]) {
    assert.equal(g.db.werte.stundensatz, 85); assert.equal(g.db.werte.gewinn, 12);
    assert.equal(g.db.nummern.angebot, 7); assert.ok(g.db.personen.includes("Neu"));
  }
});

test("Ohne Änderungen bleibt alles stabil und Objekte bleiben dieselben", () => {
  const datei = {}, a = geraet(neu());
  a.sync(datei, 100);
  const anna = a.db.kunden[0], vorher = kanon(datei.inhalt);
  a.sync(datei, 200); a.sync(datei, 300);
  assert.equal(kanon(datei.inhalt), vorher);
  assert.equal(a.db.kunden[0], anna);
});

test("Gleichzeitig im selben Projekt: Büro ändert Positionen, Handy erfasst Aufmaß – beides bleibt", () => {
  const datei = {}, buero = geraet(neu()), handy = geraet(standard());
  buero.db.projekte[0].positionen = [{ id: "a", titel: "Korpus", stueck: 1 }, { id: "b", titel: "Front", stueck: 2 }];
  buero.sync(datei, 100); handy.sync(datei, 110);
  buero.db.projekte[0].positionen[1].stueck = 3;
  buero.db.projekte[0].positionen.push({ id: "c", titel: "Sockel", stueck: 1 });
  buero.db.projekte[0].titel = "Schrank Diele";
  handy.db.projekte[0].aufmass = [{ id: "m1", raum: "Diele", breite: 1600, fotos: ["foto:1"] }];
  handy.db.projekte[0].positionen.splice(0, 1); // Handy löscht Korpus
  buero.sync(datei, 200); handy.sync(datei, 210); buero.sync(datei, 220);
  for (const g of [buero, handy]) {
    const p = g.db.projekte[0];
    assert.equal(p.titel, "Schrank Diele");
    assert.deepEqual(p.positionen.map((x) => x.id + x.stueck), ["b3", "c1"]);
    assert.equal(p.aufmass[0].raum, "Diele");
  }
});

test("Mischen: dasselbe Feld auf beiden Seiten – die neuere Seite gilt; Textlisten als Menge", () => {
  const b = { titel: "A", notiz: "x", fotos: ["1", "2"] };
  const l = { titel: "B", notiz: "x", fotos: ["1", "2", "3"] };
  const f = { titel: "C", notiz: "y", fotos: ["2", "4"] };
  assert.deepEqual(mischen(b, l, f, true), { titel: "B", notiz: "y", fotos: ["2", "3", "4"] });
  assert.equal(mischen(b, l, f, false).titel, "C");
  // Auf einer Seite gelöscht, auf der anderen geändert: bleibt erhalten
  const r = mischen([{ id: 1, t: "a" }], [{ id: 1, t: "geändert" }], [], true);
  assert.deepEqual(r, [{ id: 1, t: "geändert" }]);
});

// ---------- Mehrere Geräte, Uhren, veraltete Dateien ----------
/** Wie die App: nur schreiben, wenn sich die Datei ändern würde. Liefert, ob geschrieben wurde. */
function abgleich(g, datei, jetzt) {
  const lokal = stempeln(g.basis, teamStand(g.db), jetzt);
  const ziel = datei.inhalt ? zusammenfuehren(lokal, kopie(datei.inhalt), g.basis) : lokal;
  uebernehmen(g.db, ziel);
  const schreibt = !datei.inhalt || kanon(ziel) !== kanon(datei.inhalt);
  if (schreibt) datei.inhalt = kopie(ziel);
  g.basis = kopie(ziel);
  return schreibt;
}
const inhalt = (g) => { const { geloescht, stempel, ...rest } = teamStand(g.db); return kanon(JSON.parse(JSON.stringify(rest, (k, v) => (k === "_g" ? undefined : v)))); };
function dreiGeraete() {
  const datei = {}, a = geraet(neu()), b = geraet(standard()), c = geraet(standard());
  a.db.projekte[0].positionen = [{ id: "x", titel: "Korpus", stueck: 1 }, { id: "y", titel: "Front", stueck: 2 }];
  abgleich(a, datei, 100); abgleich(b, datei, 101); abgleich(c, datei, 102);
  return { datei, a, b, c };
}

test("Drei Geräte ändern dasselbe Projekt: jede Reihenfolge führt zum selben Stand, danach schreibt niemand mehr", () => {
  const folgen = [["a", "b", "c"], ["a", "c", "b"], ["b", "a", "c"], ["b", "c", "a"], ["c", "a", "b"], ["c", "b", "a"]];
  for (const folge of folgen) {
    const s = dreiGeraete();
    s.a.db.projekte[0].titel = "Schrank Diele";
    s.a.db.projekte[0].positionen[1].stueck = 5;
    s.b.db.projekte[0].aufmass = [{ id: "m1", raum: "Diele", fotos: ["foto:1"] }];
    s.b.db.projekte[0].positionen.push({ id: "z", titel: "Sockel", stueck: 1 });
    s.c.db.projekte[0].notiz = "Kunde ruft an";
    s.c.db.projekte[0].positionen.splice(0, 1);
    let t = 200;
    for (const n of folge) abgleich(s[n], s.datei, t += 10);
    for (const n of folge) abgleich(s[n], s.datei, t += 10);
    const p = s.a.db.projekte[0];
    assert.equal(p.titel, "Schrank Diele", folge.join());
    assert.equal(p.notiz, "Kunde ruft an", folge.join());
    assert.equal(p.aufmass[0].raum, "Diele", folge.join());
    assert.deepEqual(p.positionen.map((x) => x.id + x.stueck).sort(), ["y5", "z1"], folge.join());
    assert.ok(inhalt(s.b) === inhalt(s.a), "b weicht ab: " + folge.join());
    assert.ok(inhalt(s.c) === inhalt(s.a), "c weicht ab: " + folge.join());
    // Ruhe: keine weitere Runde schreibt (sonst gleichen die Geräte endlos gegeneinander ab)
    for (const n of [...folge, ...folge]) assert.equal(abgleich(s[n], s.datei, t += 10), false, "schreibt weiter: " + folge.join());
  }
});

test("Uhr eines Geräts geht vor: das zusammengeführte Ergebnis bleibt, kein Hin und Her", () => {
  const { datei, a, b, c } = dreiGeraete();
  b.db.projekte[0].notiz = "vom Handy";
  abgleich(b, datei, 9000); // Handy-Uhr geht weit vor
  a.db.projekte[0].titel = "Büro-Titel";
  abgleich(a, datei, 300); // Büro führt zusammen, eigene Uhr liegt hinter dem Stempel des Handys
  assert.equal(abgleich(b, datei, 9010), false, "Handy darf den zusammengeführten Stand nicht zurückschreiben");
  abgleich(c, datei, 310);
  for (const g of [a, b, c]) { assert.equal(g.db.projekte[0].titel, "Büro-Titel"); assert.equal(g.db.projekte[0].notiz, "vom Handy"); }
  for (const g of [a, b, c, a, b, c]) assert.equal(abgleich(g, datei, 400), false);
});

test("Uhr eines Geräts geht nach: Änderung und Löschung gehen trotzdem nicht verloren", () => {
  const { datei, a, b, c } = dreiGeraete();
  b.db.kunden[0].name = "Anna Vorlauf";
  abgleich(b, datei, 9000); abgleich(a, datei, 9001); abgleich(c, datei, 9002);
  a.db.kunden[0].name = "Anna Neu"; // Uhr von a steht auf 300, der Datensatz trägt 9000
  a.db.kunden = a.db.kunden.filter((k) => k.id !== "k2");
  abgleich(a, datei, 300); abgleich(b, datei, 9010); abgleich(c, datei, 9011); abgleich(a, datei, 310);
  for (const g of [a, b, c]) assert.deepEqual(namen(g), ["Anna Neu"]);
});

test("Gelöschtes kehrt nicht zurück, auch wenn ein drittes Gerät lange weg war", () => {
  const { datei, a, b, c } = dreiGeraete();
  a.db.kunden = a.db.kunden.filter((k) => k.id !== "k2");
  a.db.projekte[0].positionen.splice(0, 1);
  abgleich(a, datei, 200); abgleich(b, datei, 210);
  c.db.projekte[0].notiz = "war offline"; // c kennt Kunde und Position noch, hat sie aber nicht angefasst
  abgleich(c, datei, 5000); abgleich(a, datei, 5010); abgleich(b, datei, 5020);
  for (const g of [a, b, c]) {
    assert.deepEqual(namen(g), ["Anna"]);
    assert.deepEqual(g.db.projekte[0].positionen.map((x) => x.id), ["y"]);
    assert.equal(g.db.projekte[0].notiz, "war offline");
  }
});

test("Veraltete Teamdatei und eigene Änderung: Felder fallen nicht auf den alten Stand zurück", () => {
  const { datei, a, b } = dreiGeraete();
  const alt = kopie(datei.inhalt);
  b.db.projekte[0].notiz = "neu vom Handy";
  abgleich(b, datei, 200); abgleich(a, datei, 210);
  datei.inhalt = alt; // OneDrive stellt eine ältere Fassung zurück
  a.db.projekte[0].titel = "Büro-Titel";
  abgleich(a, datei, 300); abgleich(b, datei, 310);
  for (const g of [a, b]) { assert.equal(g.db.projekte[0].notiz, "neu vom Handy"); assert.equal(g.db.projekte[0].titel, "Büro-Titel"); }
});

test("Rechnungen werden nie feldweise gemischt (unveränderlich): ein Stand gilt ganz", () => {
  const { datei, a, b } = dreiGeraete();
  a.db.rechnungen = [{ id: "r1", nr: "RE-1", netto: 100, bezahltAm: "", versendet: "" }];
  abgleich(a, datei, 200); abgleich(b, datei, 210);
  a.db.rechnungen[0].versendet = "2026-01-02";
  b.db.rechnungen[0].bezahltAm = "2026-01-03";
  abgleich(a, datei, 300); abgleich(b, datei, 310); abgleich(a, datei, 320);
  for (const g of [a, b]) assert.deepEqual({ ...g.db.rechnungen[0], _g: 0 }, { id: "r1", nr: "RE-1", netto: 100, bezahltAm: "2026-01-03", versendet: "", _g: 0 });
});

test("Posteingang: nachweis und datev werden beim Zusammenführen vereinigt, nie überschrieben (wie mischen.py)", () => {
  const basis = { stand: "neu", nachweis: [{ zeit: "1", wer: "Server", was: "abgerufen" }], datev: [] };
  const a = { stand: "erkannt", nachweis: [...basis.nachweis, { zeit: "3", wer: "Anna", was: "erkannt" }], datev: [{ stapel: "S1", am: "5" }] };
  const b = { stand: "geprueft", nachweis: [...basis.nachweis, { zeit: "2", wer: "Chef", was: "geprüft" }], datev: [{ stapel: "S0", am: "4" }] };
  const m = mischen(basis, a, b, true);
  assert.deepEqual(m.nachweis.map((x) => x.was), ["abgerufen", "geprüft", "erkannt"]);
  assert.deepEqual(m.datev.map((x) => x.stapel), ["S0", "S1"]);
  assert.equal(m.stand, "erkannt");
  const m2 = mischen(undefined, b, a, false);
  assert.equal(kanon(m2.nachweis), kanon(m.nachweis));
  assert.deepEqual(vereinigung([{ zeit: "2", was: "x" }], [{ zeit: "2", was: "x" }, { zeit: "1", was: "y" }]), [{ zeit: "1", was: "y" }, { zeit: "2", was: "x" }]);
});

test("Posteingang über die Teamdatei: zwei Geräte, kein Nachweis- oder DATEV-Eintrag geht verloren", () => {
  const datei = {};
  const start = () => { const d = standard(); d.post = [{ id: "m1", stand: "neu", nachweis: [{ zeit: "1", wer: "Server", was: "abgerufen" }] }]; d.belege = [{ id: "b1", betrag: 5, datev: [] }]; return d; };
  const a = geraet(start()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.post[0].nachweis.push({ zeit: "2", wer: "Anna", was: "geprüft" }); a.db.post[0].stand = "geprueft";
  a.db.belege[0].datev.push({ stapel: "S1", am: "2026-12-01" });
  b.db.post[0].nachweis.push({ zeit: "3", wer: "Chef", was: "abgelegt" });
  b.db.belege[0].datev.push({ stapel: "S2", am: "2026-12-02" });
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220);
  for (const g of [a, b]) {
    assert.deepEqual(g.db.post[0].nachweis.map((x) => x.was), ["abgerufen", "geprüft", "abgelegt"]);
    assert.deepEqual(g.db.belege[0].datev.map((x) => x.stapel), ["S1", "S2"]);
  }
  // Ohne gemeinsame Basis (neues Gerät, beide geändert): trotzdem vereinigt
  const lokal = { post: [{ id: "m9", nachweis: [{ zeit: "1", was: "a" }], _g: 5 }] }, fern = { post: [{ id: "m9", nachweis: [{ zeit: "2", was: "b" }], _g: 9 }] };
  const z = zusammenfuehren(lokal, fern, null);
  assert.deepEqual(z.post[0].nachweis.map((x) => x.was), ["a", "b"]);
  assert.ok(z.post[0]._g > 9);
});

test("KI-Verbrauch sinkt beim Zusammenführen nie, neue Liste „ordner“ wird abgeglichen", () => {
  const datei = {}, a = geraet(standard()), b = geraet(standard());
  a.db.kiVerbrauch = { "2026-12": { eur: 3, aufrufe: 10 } };
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.kiVerbrauch["2026-12"] = { eur: 4, aufrufe: 12 };
  b.db.kiVerbrauch["2026-12"] = { eur: 3.5, aufrufe: 15 };
  b.db.ordner = [{ id: "o1", name: "Steuerberater", elternId: "eingangsrechnungen" }];
  a.sync(datei, 200); b.sync(datei, 300); a.sync(datei, 310);
  assert.deepEqual(a.db.kiVerbrauch["2026-12"], { eur: 4, aufrufe: 15 });
  assert.deepEqual(a.db.ordner.map(({ _g, ...x }) => x), [{ id: "o1", name: "Steuerberater", elternId: "eingangsrechnungen" }]);
});

test("Lager: Buchungen von zwei Geräten zählen beide, auch nach weiteren Abgleichen", () => {
  const start = () => { const d = neu(); d.materialien = [{ id: "m1", name: "Platte", bestand: 10 }]; return d; };
  const datei = {}, a = geraet(start()), b = geraet(start());
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.materialien[0].bestand = 15; // +5
  b.db.materialien[0].bestand = 7; // −3
  b.sync(datei, 200); a.sync(datei, 210); b.sync(datei, 220); a.sync(datei, 230);
  assert.equal(a.db.materialien[0].bestand, 12);
  assert.equal(b.db.materialien[0].bestand, 12);
});

test("Rechnung: Storno fällt nicht zurück, wenn ein anderes Gerät gleichzeitig die Zahlung einträgt", () => {
  const start = () => { const d = neu(); d.rechnungen = [{ id: "r1", nr: "RE-1", storniert: false, bezahltAm: "" }]; return d; };
  for (const zuerst of ["a", "b"]) {
    const datei = {}, a = geraet(start()), b = geraet(start());
    a.sync(datei, 100); b.sync(datei, 110);
    a.db.rechnungen[0].storniert = true;
    b.db.rechnungen[0].bezahltAm = "2026-12-20";
    if (zuerst === "a") { a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220); } else { b.sync(datei, 200); a.sync(datei, 210); b.sync(datei, 220); }
    for (const g of [a, b]) assert.deepEqual([g.db.rechnungen[0].storniert, g.db.rechnungen[0].bezahltAm], [true, "2026-12-20"]);
  }
});

test("Projektverlauf: Einträge von zwei Geräten bleiben beide, neueste zuerst", () => {
  const datei = {}, a = geraet(neu()), b = geraet(neu());
  a.db.projekte[0].verlauf = [{ zeit: "2026-12-01T08:00:00Z", text: "Projekt angelegt" }];
  b.db.projekte[0].verlauf = [{ zeit: "2026-12-01T08:00:00Z", text: "Projekt angelegt" }];
  a.sync(datei, 100); b.sync(datei, 110);
  a.db.projekte[0].verlauf.unshift({ zeit: "2026-12-02T08:00:00Z", text: "Status: Auftrag", wer: "Karl" });
  b.db.projekte[0].verlauf.unshift({ zeit: "2026-12-02T09:00:00Z", text: "Felix: 2 Std. gebucht", wer: "Felix" });
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220);
  for (const g of [a, b]) assert.deepEqual(g.db.projekte[0].verlauf.map((v) => v.text), ["Felix: 2 Std. gebucht", "Status: Auftrag", "Projekt angelegt"]);
});

// ---------- Doppelte Nummern ----------
import { nummernBereinigen, doppelteNummern } from "../js/abgleich.js";
const idZeit = (t, rest = "aaaaa") => t.toString(36) + rest; // IDs der App: Zeit zur Basis 36 + Zufall

test("Doppelte Nummern: später angelegte Projekte, Kunden und Bestellungen bekommen die nächste freie Nummer", () => {
  const t = Date.parse("2026-12-01T10:00:00Z");
  const stand = {
    nummern: { kunde: 10002, projekt: 4, bestellung: 7, angebot: 3, rechnung: 1 },
    kunden: [{ id: idZeit(t + 5000), nr: "10002", name: "Später" }, { id: idZeit(t), nr: "10002", name: "Früher" }, { id: "k1", nr: "10001", name: "Alt" }],
    projekte: [{ id: idZeit(t + 9000), nr: "2026-004", titel: "B", _g: 5 }, { id: idZeit(t + 1000), nr: "2026-004", titel: "A", _g: 9 }, { id: "p1", nr: "2026-003", titel: "C" }],
    bestellungen: [{ id: idZeit(t), nr: "BE-2026-0007", projektId: "x" }, { id: idZeit(t + 1), nr: "BE-2026-0007", projektId: "y" }],
    rechnungen: [],
  };
  const a = nummernBereinigen(stand);
  assert.deepEqual(a.map((x) => [x.liste, x.alt, x.neu]), [["kunden", "10002", "10003"], ["projekte", "2026-004", "2026-005"], ["bestellungen", "BE-2026-0007", "BE-2026-0008"]]);
  assert.deepEqual(stand.kunden.map((k) => [k.name, k.nr]), [["Später", "10003"], ["Früher", "10002"], ["Alt", "10001"]]);
  assert.deepEqual(stand.projekte.map((p) => [p.titel, p.nr, p._g]), [["B", "2026-005", 6], ["A", "2026-004", 9], ["C", "2026-003", undefined]]);
  assert.deepEqual(stand.nummern, { kunde: 10003, projekt: 5, bestellung: 8, angebot: 3, rechnung: 1 });
  assert.deepEqual(nummernBereinigen(stand), [], "danach ist nichts mehr zu tun");
});

test("Doppelte Nummern: Projekt mit Rechnung behält die Nummer; Rechnungen werden nie geändert, sondern gemeldet", () => {
  const t = Date.parse("2026-12-01T10:00:00Z");
  const frueh = idZeit(t), spaet = idZeit(t + 60000);
  const stand = {
    nummern: { projekt: 4, rechnung: 1, angebot: 2 },
    kunden: [{ id: "ka", nr: "1", name: "Kunde A" }, { id: "kb", nr: "2", name: "Kunde B" }],
    projekte: [{ id: frueh, nr: "2026-004", kundeId: "ka", titel: "ohne Rechnung", angebotNr: "AN-2026-0002" }, { id: spaet, nr: "2026-004", kundeId: "kb", titel: "mit Rechnung", angebotNr: "AN-2026-0002", angebotInfo: { gesendet: "2026-12-01" } }],
    rechnungen: [{ id: idZeit(t + 1), nr: "RE-2026-0001", projektId: spaet, projektNr: "2026-004", kunde: { name: "Kunde B" } }, { id: idZeit(t), nr: "RE-2026-0001", projektId: "anders", kunde: { name: "Kunde A" } }],
  };
  const vorher = JSON.stringify(stand.rechnungen);
  nummernBereinigen(stand);
  assert.deepEqual(stand.projekte.map((p) => [p.titel, p.nr, p.angebotNr]), [["ohne Rechnung", "2026-005", "AN-2026-0003"], ["mit Rechnung", "2026-004", "AN-2026-0002"]], "gedruckte Kommission und gesendetes Angebot bleiben");
  assert.equal(JSON.stringify(stand.rechnungen), vorher, "Rechnungen bleiben unverändert");
  assert.deepEqual(doppelteNummern(stand), [{ art: "rechnung", nr: "RE-2026-0001", eintraege: [{ id: idZeit(t), projektId: "anders", kunde: "Kunde A" }, { id: idZeit(t + 1), projektId: spaet, kunde: "Kunde B" }] }]);
  stand.rechnungen[0].storniert = true;
  assert.deepEqual(doppelteNummern(stand), [], "nach dem Storno einer der beiden ist es keine Doppelung mehr");
  // zwei gesendete Angebote mit derselben Nummer: nicht ändern, melden
  stand.projekte[0].angebotNr = "AN-2026-0002"; stand.projekte[0].angebotFassungen = [{ id: "f" }];
  assert.deepEqual(nummernBereinigen(stand), []);
  assert.deepEqual(doppelteNummern(stand).map((d) => [d.art, d.nr, d.eintraege.map((e) => e.kunde)]), [["angebot", "AN-2026-0002", ["Kunde A", "Kunde B"]]]);
});

test("Doppelte Nummern: zwei Geräte ohne Verbindung, nach dem Abgleich entscheiden beide gleich", () => {
  const a = geraet(neu()), b = geraet(neu()), datei = { inhalt: null };
  a.sync(datei, 1000); b.sync(datei, 1100);
  const t = Date.parse("2026-12-01T10:00:00Z");
  const anlegen = (g, zeit, name) => { const n = (g.db.nummern.projekt = (g.db.nummern.projekt || 0) + 1); g.db.projekte.push({ id: idZeit(zeit, name), nr: `2026-${String(n).padStart(3, "0")}`, titel: name, positionen: [] }); };
  anlegen(a, t, "vonaa"); anlegen(b, t + 500, "vonbb");
  assert.equal(a.db.projekte.at(-1).nr, b.db.projekte.at(-1).nr, "beide vergeben dieselbe Nummer");
  a.sync(datei, 2000); b.sync(datei, 2100); a.sync(datei, 2200); b.sync(datei, 2300);
  const nr = (g) => Object.fromEntries(g.db.projekte.map((p) => [p.titel, p.nr]));
  assert.deepEqual(nr(a), nr(b));
  assert.notEqual(nr(a).vonaa, nr(a).vonbb);
  assert.equal(nr(a).vonaa, "2026-001", "das früher angelegte Projekt behält die Nummer");
  assert.equal(nr(a).vonbb, "2026-002");
  assert.equal(a.db.nummern.projekt, 2);
  const ruhe = kanon(datei.inhalt);
  a.sync(datei, 3000); b.sync(datei, 3100);
  assert.equal(kanon(datei.inhalt), ruhe, "danach schreibt niemand mehr");
});

test("Hinweise am Projekt: zwei Geräte legen je einen an und bestätigen gleichzeitig „gelesen“ – alles bleibt", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard()), c = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110); c.sync(datei, 120);
  const P = (g) => g.db.projekte.find((p) => p.id === "p1");
  // Projekt kennt noch keine Hinweise: beide Geräte legen gleichzeitig einen an
  P(a).hinweise = [{ id: "h1", text: "Fronten gelb statt grün", wer: "Michael", benutzerId: "b1", zeit: "2026-12-25T09:00:00Z", wichtig: true, gelesen: {} }];
  P(b).hinweise = [{ id: "h2", text: "Schlüssel beim Nachbarn", wer: "Max", benutzerId: "b2", zeit: "2026-12-25T09:05:00Z", wichtig: false, gelesen: {} }];
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220); c.sync(datei, 230);
  for (const g of [a, b, c]) assert.deepEqual(P(g).hinweise.map((h) => h.id).sort(), ["h1", "h2"]);
  // zwei Handys bestätigen denselben Hinweis gleichzeitig, das Büro hebt währenddessen den anderen auf
  const H = (g, id) => P(g).hinweise.find((h) => h.id === id);
  H(b, "h1").gelesen = { ...H(b, "h1").gelesen, b2: "2026-12-25T10:00:00Z" };
  H(c, "h1").gelesen = { ...H(c, "h1").gelesen, b3: "2026-12-25T10:00:30Z" };
  H(a, "h2").aufgehoben = { zeit: "2026-12-25T10:01:00Z", wer: "Michael" };
  b.sync(datei, 300); c.sync(datei, 310); a.sync(datei, 320); b.sync(datei, 330); c.sync(datei, 340);
  for (const g of [a, b, c]) {
    assert.deepEqual(Object.keys(H(g, "h1").gelesen).sort(), ["b2", "b3"]);
    assert.equal(H(g, "h2").aufgehoben.wer, "Michael");
    assert.equal(P(g).hinweise.length, 2);
  }
  // danach ist Ruhe: niemand schreibt mehr
  const vorher = kanon(datei.inhalt);
  a.sync(datei, 400); b.sync(datei, 410); c.sync(datei, 420);
  assert.equal(kanon(datei.inhalt), vorher);
});

test("Checkliste auf zwei Geräten gleichzeitig angelegt: jede Aufgabe gibt es einmal; Vorlagen werden abgeglichen", () => {
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  const punkt = (g, erledigt) => { g.db.aufgaben.push({ id: "cl-p1-cl-auftrag-material", projektId: "p1", art: "aufgabe", text: "Material bestellt", checkliste: "cl-auftrag", erledigt }); g.db.projekte.find((p) => p.id === "p1").checklisten = { "cl-auftrag": "x" }; };
  punkt(a, false); punkt(b, false);
  a.db.checklisten.find((v) => v.id === "cl-montage").name = "Montage richten";
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220);
  for (const g of [a, b]) {
    assert.equal(g.db.aufgaben.filter((x) => x.id === "cl-p1-cl-auftrag-material").length, 1);
    assert.equal(g.db.checklisten.find((v) => v.id === "cl-montage").name, "Montage richten");
  }
});

test("Checklisten-Vorschläge nach einem Update überschreiben keine angepasste Vorlage", () => {
  const datei = {}, a = geraet(neu()), b = geraet(neu());
  delete a.db.checklisten; delete b.db.checklisten; // Stand vor dem Update
  a.sync(datei, 100); b.sync(datei, 110);
  for (const x of [a.basis, b.basis, datei.inhalt]) delete x.checklisten; // der alte Programmstand kannte die Liste nicht
  a.db.checklisten = standard().checklisten; a.db.checklisten[0].name = "Auftragsstart bei uns";
  a.sync(datei, 200);
  b.db.checklisten = standard().checklisten; // Gerät b bekommt das Update später, mit unveränderten Vorschlägen
  b.sync(datei, 300); a.sync(datei, 310);
  for (const g of [a, b]) assert.equal(g.db.checklisten.find((v) => v.id === "cl-auftrag").name, "Auftragsstart bei uns");
});

test("Dokumente am Projekt: zwei Geräte laden gleichzeitig hoch – beide bleiben; Löschen nur über den Vermerk", () => {
  const dok = (id, x = {}) => ({ id, name: id + ".pdf", art: "plan", typ: "application/pdf", groesse: 1000, wer: "Anna", benutzerId: "b1", zeit: "2026-12-25T08:00:00Z", datei: "pdok:" + id, nurBuero: false, quelle: "upload", ...x });
  const datei = {}, a = geraet(neu()), b = geraet(standard());
  a.sync(datei, 100); b.sync(datei, 110);
  const pa = () => a.db.projekte.find((p) => p.id === "p1"), pb = () => b.db.projekte.find((p) => p.id === "p1");
  // gleichzeitig: Büro legt den Plan ab, die Werkstatt ein Foto
  pa().dokumente = [dok("plan1")];
  pb().dokumente = [dok("foto1", { name: "foto1.jpg", art: "foto-baustelle", typ: "image/jpeg", wer: "Tom", benutzerId: "b3" })];
  a.sync(datei, 200); b.sync(datei, 210); a.sync(datei, 220);
  assert.deepEqual(pa().dokumente.map((d) => d.id).sort(), ["foto1", "plan1"]);
  assert.deepEqual(pb().dokumente.map((d) => d.id).sort(), ["foto1", "plan1"]);
  // gleichzeitig: A benennt den Plan um, B legt noch ein Foto dazu und ändert die Art des Plans
  pa().dokumente.find((d) => d.id === "plan1").name = "Grundriss.pdf";
  pb().dokumente.find((d) => d.id === "plan1").art = "sonstiges";
  pb().dokumente.push(dok("foto2"));
  a.sync(datei, 300); b.sync(datei, 310); a.sync(datei, 320);
  for (const p of [pa(), pb()]) {
    assert.equal(p.dokumente.length, 3);
    const plan = p.dokumente.find((d) => d.id === "plan1");
    assert.equal(plan.name, "Grundriss.pdf"); assert.equal(plan.art, "sonstiges");
  }
  // Ein Gerät, dem ein Eintrag einfach fehlt (z. B. älterer Stand): nichts wird gelöscht
  pb().dokumente = pb().dokumente.filter((d) => d.id !== "foto1");
  b.sync(datei, 400); a.sync(datei, 410); b.sync(datei, 420);
  assert.equal(pa().dokumente.length, 3); assert.equal(pb().dokumente.length, 3);
  // Löschen mit Vermerk kommt überall an, auch wenn das andere Gerät denselben Eintrag gerade umbenennt
  pa().dokumente = pa().dokumente.map((d) => (d.id === "foto2" ? { id: "foto2", name: d.name, geloescht: "2026-12-25T10:00:00Z", geloeschtVon: "Anna" } : d));
  pb().dokumente.find((d) => d.id === "foto2").name = "umbenannt.pdf";
  a.sync(datei, 500); b.sync(datei, 510); a.sync(datei, 520);
  for (const p of [pa(), pb()]) {
    assert.equal(p.dokumente.length, 3);
    const weg = p.dokumente.find((d) => d.id === "foto2");
    assert.equal(weg.geloescht, "2026-12-25T10:00:00Z"); assert.equal(weg.datei, undefined);
  }
});

// ---------- Lager: zwei Geräte buchen gleichzeitig ----------
import * as LG from "../js/lager.js";
function lagerStand() {
  const d = standard();
  d.materialien.push({ id: "tp", name: "Testplatte", art: "Platte", einheit: "Stk", preis: 10, bestand: 10, mindest: 0, lager: true });
  d.projekte = [{ id: "p1", nr: "2026-001", titel: "Regal", status: "Auftrag", positionen: [{ id: "x1", titel: "Regal", stueck: 1, eingabe: null, zeilen: [{ id: "z1", typ: "material", ref: "tp", menge: 8 }] }] }];
  return d;
}
const tpVon = (g) => g.db.materialien.find((m) => m.id === "tp");
const p1Von = (g) => g.db.projekte.find((p) => p.id === "p1");

test("Lager: zwei Handys entnehmen gleichzeitig – Bestand, Lagerbuch und Mengen am Auftrag stimmen", () => {
  const datei = { inhalt: null };
  const a = geraet(lagerStand()), b = geraet(lagerStand());
  a.sync(datei, 1000); b.sync(datei, 1100);
  LG.entnahmeBuchen(a.db, p1Von(a), tpVon(a), 3, { wer: "Felix", zeit: "2026-12-10T08:00:00.000Z" });
  LG.entnahmeBuchen(b.db, p1Von(b), tpVon(b), 2, { wer: "Jonas", zeit: "2026-12-10T08:00:30.000Z" });
  a.sync(datei, 2000); b.sync(datei, 2100); a.sync(datei, 2200);
  for (const g of [a, b]) {
    assert.equal(tpVon(g).bestand, 5); // 10 − 3 − 2, nicht „der Letzte gewinnt“
    assert.equal(p1Von(g).entnahme.tp, 5);
    assert.equal(p1Von(g).entnommen, true);
    assert.deepEqual(g.db.lagerbuch.map((e) => [e.wer, e.menge]).sort(), [["Felix", -3], ["Jonas", -2]]);
    assert.ok(!tpVon(g).bestandPruefen);
  }
  // danach bucht nur ein Gerät (Rückgabe): kein doppeltes Rechnen
  LG.entnahmeBuchen(a.db, p1Von(a), tpVon(a), -1, { wer: "Felix", grund: "übrig", zeit: "2026-12-11T08:00:00.000Z" });
  a.sync(datei, 3000); b.sync(datei, 3100);
  assert.equal(tpVon(b).bestand, 6);
  assert.equal(p1Von(b).entnahme.tp, 4);
  assert.equal(b.db.lagerbuch.length, 3);
});

test("Lager: gleichzeitig mehr entnommen, als da ist – Bestand 0 und Vermerk „Bestand prüfen“", () => {
  const datei = { inhalt: null };
  const a = geraet(lagerStand()), b = geraet(lagerStand());
  a.sync(datei, 1000); b.sync(datei, 1100);
  LG.entnahmeBuchen(a.db, p1Von(a), tpVon(a), 7, { wer: "Felix" });
  LG.entnahmeBuchen(b.db, p1Von(b), tpVon(b), 6, { wer: "Jonas" });
  a.sync(datei, 2000); b.sync(datei, 2100); a.sync(datei, 2200);
  for (const g of [a, b]) {
    assert.equal(tpVon(g).bestand, 0);
    assert.match(tpVon(g).bestandPruefen.text, /3 mehr entnommen/);
    assert.equal(p1Von(g).entnahme.tp, 13);
  }
});

test("Lager: alter Auftrag (entnommen ohne Mengen) wird auf zwei Geräten umgestellt, ohne doppelt zu zählen", () => {
  const datei = { inhalt: null };
  const start = () => { const d = lagerStand(); d.projekte[0].entnommen = true; return d; };
  const a = geraet(start()), b = geraet(start());
  a.sync(datei, 1000); b.sync(datei, 1100);
  const schr = (g) => g.db.materialien.find((m) => m.lager && m.id !== "tp");
  LG.entnahmeBuchen(a.db, p1Von(a), schr(a), 4, {});
  LG.entnahmeBuchen(b.db, p1Von(b), tpVon(b), -1, { grund: "übrig" });
  a.sync(datei, 2000); b.sync(datei, 2100); a.sync(datei, 2200);
  for (const g of [a, b]) {
    assert.equal(p1Von(g).entnommen, true);
    assert.equal(p1Von(g).entnahme.tp, 8); // ohne gemeinsamen Stand der Mengen: der größere Wert, nie die Summe
    assert.equal(p1Von(g).entnahme[schr(g).id], 4);
  }
});

test("Inventur: zwei Geräte zählen verschiedene Zeilen, beide Zählungen bleiben", () => {
  const datei = { inhalt: null };
  const start = () => { const d = lagerStand(); d.inventuren = [LG.inventurNeu({ id: "i1", zeit: "2026-12-20T07:00:00.000Z", wer: "Büro" })]; return d; };
  const a = geraet(start()), b = geraet(start());
  a.sync(datei, 1000); b.sync(datei, 1100);
  const anderes = (g) => g.db.materialien.find((m) => m.id !== "tp");
  LG.inventurZaehlen(a.db.inventuren[0], tpVon(a), 9, { wer: "Felix", zeit: "2026-12-20T08:00:00.000Z" });
  LG.inventurZaehlen(b.db.inventuren[0], anderes(b), 4, { wer: "Jonas", zeit: "2026-12-20T08:01:00.000Z" });
  a.sync(datei, 2000); b.sync(datei, 2100); a.sync(datei, 2200);
  for (const g of [a, b]) {
    const z = g.db.inventuren[0].gezaehlt;
    assert.equal(z.tp.menge, 9);
    assert.equal(z[anderes(g).id].menge, 4);
    assert.equal(g.db.inventuren[0].status, "laeuft");
  }
});

// ---------- Lager: Abgleich wird wiederholt (Teamdatei geschrieben, neuer gemeinsamer Stand nicht mehr gemerkt) ----------
test("Lager: unterbrochener Abgleich wird wiederholt – jede Buchung zählt genau einmal", () => {
  const datei = { inhalt: null };
  const a = geraet(lagerStand()), b = geraet(lagerStand());
  a.sync(datei, 1000); b.sync(datei, 1100);
  LG.entnahmeBuchen(a.db, p1Von(a), tpVon(a), 3, { wer: "Felix", zeit: "2026-12-10T08:00:00.000Z" });
  LG.entnahmeBuchen(b.db, p1Von(b), tpVon(b), 2, { wer: "Jonas", zeit: "2026-12-10T08:00:30.000Z" });
  b.sync(datei, 2000);
  // Felix: Die Teamdatei wird geschrieben, aber das Handy merkt sich weder Ergebnis noch Basis (Funkloch, App zu)
  const lokal = stempeln(a.basis, teamStand(a.db), 2100);
  datei.inhalt = kopie(zusammenfuehren(lokal, kopie(datei.inhalt), a.basis));
  assert.equal(datei.inhalt.materialien.find((m) => m.id === "tp").bestand, 5);
  // derselbe Abgleich noch einmal, mit der alten Basis
  a.sync(datei, 2200);
  assert.equal(tpVon(a).bestand, 5, "Bestand wurde beim Wiederholen noch einmal abgezogen");
  assert.equal(p1Von(a).entnahme.tp, 5, "Entnahme wurde beim Wiederholen doppelt gezählt");
  b.sync(datei, 2300);
  assert.equal(tpVon(b).bestand, 5);
  assert.equal(b.db.lagerbuch.length, 2);
});

test("Lager: wiederholter Abgleich mit einer neuen Buchung dazu – nur die neue zählt noch", () => {
  const datei = { inhalt: null };
  const a = geraet(lagerStand()), b = geraet(lagerStand());
  a.sync(datei, 1000); b.sync(datei, 1100);
  LG.entnahmeBuchen(a.db, p1Von(a), tpVon(a), 3, { wer: "Felix", zeit: "2026-12-10T08:00:00.000Z" });
  LG.entnahmeBuchen(b.db, p1Von(b), tpVon(b), 2, { wer: "Jonas", zeit: "2026-12-10T08:00:30.000Z" });
  b.sync(datei, 2000);
  datei.inhalt = kopie(zusammenfuehren(stempeln(a.basis, teamStand(a.db), 2100), kopie(datei.inhalt), a.basis));
  LG.entnahmeBuchen(a.db, p1Von(a), tpVon(a), 1, { wer: "Felix", zeit: "2026-12-10T09:00:00.000Z" });
  LG.entnahmeBuchen(b.db, p1Von(b), tpVon(b), 1, { wer: "Jonas", zeit: "2026-12-10T09:00:30.000Z" });
  b.sync(datei, 2150);
  a.sync(datei, 2200); b.sync(datei, 2300); a.sync(datei, 2400);
  for (const g of [a, b]) {
    assert.equal(tpVon(g).bestand, 3); // 10 − 3 − 2 − 1 − 1
    assert.equal(p1Von(g).entnahme.tp, 7);
    assert.equal(g.db.lagerbuch.length, 4);
  }
});

test("lagerSchonGebucht: nichts bekannt → null; sonst nur, was noch fehlt", () => {
  const e = (id, menge, art = "entnahme") => ({ id, materialId: "tp", projektId: "p1", menge, art });
  assert.equal(lagerSchonGebucht("materialien", "tp", [e("a", -3)], new Set()), null);
  assert.equal(lagerSchonGebucht("materialien", "tp", [e("a", -3), e("b", -1)], new Set(["a"])), -1);
  assert.deepEqual(lagerSchonGebucht("projekte", "p1", [e("a", -3), e("b", -1), e("c", 2, "zugang")], new Set(["a"])), { tp: 1 });
  assert.equal(lagerSchonGebucht("kunden", "k1", [e("a", -3)], new Set(["a"])), null);
});

// ---------- Abnahme: Zusammenspiel der neuen Strukturen ----------
test("Dokumente: beide Geräte laden hoch – die Geräte kommen zur Ruhe (kein Hin und Her mit immer neuem Stempel)", () => {
  const d = () => { const s = standard(); s.projekte = [{ id: "p1", nr: "2026-001", titel: "Küche", status: "Fertigung", positionen: [], verlauf: [], dokumente: [{ id: "d0", name: "Plan.pdf", nurBuero: false }] }]; return s; };
  const datei = { inhalt: null }, a = geraet(d()), b = geraet(d());
  a.sync(datei, 1000); b.sync(datei, 1100);
  a.db.projekte[0].dokumente.push({ id: "dA", name: "A.jpg", nurBuero: false });
  b.db.projekte[0].dokumente.push({ id: "dB", name: "B.pdf", nurBuero: true });
  b.db.projekte[0].dokumente[0] = { id: "d0", name: "Plan.pdf", geloescht: "2026-12-10T08:00:00Z" };
  a.sync(datei, 2000); b.sync(datei, 2100); a.sync(datei, 2200); b.sync(datei, 2300);
  const stempel = datei.inhalt.projekte[0]._g;
  a.sync(datei, 2400); b.sync(datei, 2500); a.sync(datei, 2600);
  assert.equal(datei.inhalt.projekte[0]._g, stempel, "Projekt wird bei jedem Abgleich neu geschrieben");
  assert.equal(kanon(a.db.projekte), kanon(b.db.projekte));
  assert.deepEqual(a.db.projekte[0].dokumente.map((x) => x.id + (x.geloescht ? "†" : "")).sort(), ["d0†", "dA", "dB"]);
});

test("Urlaub: Antrag wird geändert, während das Büro genehmigt – nie „genehmigt“ mit anderem Zeitraum", () => {
  const d = () => { const s = standard(); s.abwesenheiten = [{ id: "u1", benutzerId: "b3", person: "Werk", von: "2027-02-01", bis: "2027-02-05", art: "urlaub", status: "beantragt", notiz: "" }]; return s; };
  for (const zuerst of ["antrag", "buero"]) {
    const datei = { inhalt: null }, a = geraet(d()), b = geraet(d());
    a.sync(datei, 1000); b.sync(datei, 1100);
    a.db.abwesenheiten[0].bis = "2027-02-12";
    Object.assign(b.db.abwesenheiten[0], { status: "genehmigt", tage: 5, tageListe: [{ tag: "2027-02-01", wert: 1 }], entschiedenVon: "Büro" });
    if (zuerst === "antrag") { a.sync(datei, 2000); b.sync(datei, 2100); a.sync(datei, 2200); } else { b.sync(datei, 2000); a.sync(datei, 2100); b.sync(datei, 2200); }
    for (const g of [a, b]) assert.deepEqual([g.db.abwesenheiten[0].status, g.db.abwesenheiten[0].bis, g.db.abwesenheiten[0].tage], ["genehmigt", "2027-02-05", 5], zuerst);
  }
});
