// Tests für Hinweise („Aktueller Stand“), Aufgaben, Checklisten, Abschlussprüfung und Verlauf.
import test from "node:test";
import assert from "node:assert/strict";
import * as H from "../js/hinweise.js";
import { standard, checklistenStandard } from "../js/standard.js";
import { fotoStellen } from "../js/fotos.js";
import { suchen } from "../js/erkennen.js";

const hinweis = (id, zeit, extra = {}) => ({ id, text: "Text " + id, wer: "Andreas", benutzerId: "b1", zeit, wichtig: true, gelesen: {}, ...extra });

test("wichtigster Hinweis: der neueste wichtige, nicht aufgehobene steht oben", () => {
  const p = { hinweise: [hinweis("a", "2026-12-01T08:00:00Z"), hinweis("b", "2026-12-03T08:00:00Z", { wichtig: false }), hinweis("c", "2026-12-02T08:00:00Z"), hinweis("d", "2026-12-04T08:00:00Z", { aufgehoben: { zeit: "2026-12-05T08:00:00Z", wer: "Andreas" } })] };
  assert.deepEqual(H.wichtigeHinweise(p).map((h) => h.id), ["c", "a"]);
  assert.deepEqual(H.hinweiseVon(p).map((h) => h.id), ["d", "b", "c", "a"]);
  assert.deepEqual(H.wichtigeHinweise({}), []);
});

test("ungelesene Hinweise: nur von anderen, nur laufende Projekte, bis zur Bestätigung", () => {
  const db = { status: ["Anfrage", "Abgeschlossen"], projekte: [
    { id: "p1", status: "Anfrage", hinweise: [hinweis("a", "2026-12-01T08:00:00Z"), hinweis("b", "2026-12-02T08:00:00Z", { benutzerId: "b2" }), hinweis("c", "2026-12-03T08:00:00Z", { gelesen: { b2: "2026-12-03T09:00:00Z" } })] },
    { id: "p2", status: "Abgeschlossen", hinweise: [hinweis("z", "2026-12-04T08:00:00Z")] },
  ] };
  assert.deepEqual(H.ungeleseneHinweise(db, "b2").map((x) => x.h.id), ["a"]);
  assert.deepEqual(H.ungeleseneHinweise(db, "b1").map((x) => x.h.id), ["b"]);
  assert.deepEqual(H.ungeleseneHinweise(db, ""), []);
  assert.equal(H.hinweisGelesen(db.projekte[0].hinweise[2], "b2"), true);
});

test("aufheben darf, wer angelegt hat, oder das Büro; gelesen von wem", () => {
  const h = hinweis("a", "2026-12-01T08:00:00Z", { gelesen: { b3: "2026-12-01T10:00:00Z", b2: "2026-12-01T09:00:00Z" } });
  assert.equal(H.hinweisDarfAufheben(h, "b1", false), true);
  assert.equal(H.hinweisDarfAufheben(h, "b2", false), false);
  assert.equal(H.hinweisDarfAufheben(h, "b2", true), true);
  assert.deepEqual(H.gelesenVon({ benutzer: [{ id: "b2", name: "Max" }, { id: "b3", name: "Tom" }] }, h), ["Max", "Tom"]);
});

test("wann: heute, gestern, Datum", () => {
  const jetzt = new Date(2026, 11, 25, 12, 0);
  assert.equal(H.wannText(new Date(2026, 11, 25, 10, 32).toISOString(), jetzt), "heute 10:32");
  assert.equal(H.wannText(new Date(2026, 11, 24, 16, 5).toISOString(), jetzt), "gestern 16:05");
  assert.equal(H.wannText(new Date(2026, 0, 12, 9, 10).toISOString(), jetzt), "12.01. 09:10");
  assert.equal(H.wannText(new Date(2025, 0, 12, 9, 10).toISOString(), jetzt), "12.01.2025 09:10");
  assert.equal(H.wannText("", jetzt), "");
});

test("zuletzt geändert: gepflegtes Feld, sonst Verlauf oder Hinweis", () => {
  assert.equal(H.zuletztGeaendert({}), null);
  assert.deepEqual(H.zuletztGeaendert({ verlauf: [{ zeit: "2026-12-02T08:00:00Z", text: "x", wer: "Max" }] }), { zeit: "2026-12-02T08:00:00Z", wer: "Max" });
  assert.deepEqual(H.zuletztGeaendert({ geaendert: { zeit: "2026-12-03T08:00:00Z", wer: "Andreas" }, verlauf: [{ zeit: "2026-12-02T08:00:00Z", text: "x", wer: "Max" }] }), { zeit: "2026-12-03T08:00:00Z", wer: "Andreas" });
});

test("Aufgaben: alte Einträge sind Mängel", () => {
  assert.equal(H.istMangel({ art: "Mangel" }), true);
  assert.equal(H.istMangel({}), true);
  assert.equal(H.istMangel({ art: "mangel" }), true);
  assert.equal(H.istMangel({ art: "aufgabe" }), false);
});

test("Sicht auf Aufgaben: eigene und für alle, Büro alle; überfällige oben; erledigte nur 14 Tage", () => {
  const heute = "2026-12-25";
  const a = [
    { id: "1", text: "meine", person: "Max", frist: "2026-12-30" },
    { id: "2", text: "fremd", person: "Tom", frist: "2026-12-20" },
    { id: "3", text: "alle", person: "" },
    { id: "4", text: "überfällig", person: "Max", frist: "2026-12-24" },
    { id: "5", text: "erledigt neu", person: "Max", erledigt: true, erledigtAm: "2026-12-20" },
    { id: "6", text: "erledigt alt", person: "Max", erledigt: true, erledigtAm: "2026-12-01" },
    { id: "7", text: "Checkliste am Projekt", person: "", checkliste: "cl", projektId: "p" },
    { id: "8", text: "Checkliste fällig", person: "", checkliste: "cl", projektId: "p", frist: "2026-12-25" },
  ];
  const max = H.aufgabenSicht(a, { name: "Max", heute, tage: 14 });
  assert.deepEqual(max.offen.map((x) => x.id), ["4", "8", "1", "3"]);
  assert.deepEqual(max.erledigt.map((x) => x.id), ["5"]);
  const buero = H.aufgabenSicht(a, { name: "Andreas", alle: true, heute, tage: 14 });
  assert.deepEqual(buero.offen.map((x) => x.id), ["2", "4", "8", "1", "3"]);
  assert.deepEqual(H.aufgabenSicht(a, { name: "Andreas", heute, tage: 14 }).offen.map((x) => x.id), ["8", "3"]);
  assert.equal(H.aufgabenSicht(a, { name: "", heute, tage: 14 }).offen.length, 5); // niemand gewählt: alles
  assert.equal(H.ueberfaellig(a[3], heute), true);
  assert.equal(H.ueberfaellig(a[0], heute), false);
});

test("wer eine Aufgabe abhaken darf", () => {
  const max = { name: "Max", benutzerId: "b2" };
  assert.equal(H.aufgabeDarf({ person: "Max" }, max), true);
  assert.equal(H.aufgabeDarf({ person: "" }, max), true);
  assert.equal(H.aufgabeDarf({ person: "Tom" }, max), false);
  assert.equal(H.aufgabeDarf({ person: "Tom", vonId: "b2" }, max), true);
  assert.equal(H.aufgabeDarf({ person: "Tom" }, { ...max, buero: true }), true);
});

test("Schnellwahl der Frist", () => {
  assert.equal(H.fristWahl("heute", "2026-12-23"), "2026-12-23"); // Mittwoch
  assert.equal(H.fristWahl("morgen", "2026-12-31"), "2027-01-01");
  assert.equal(H.fristWahl("woche", "2026-12-23"), "2026-12-25");
  assert.equal(H.fristWahl("woche", "2026-12-26"), "2026-12-26"); // Samstag
  assert.equal(H.fristWahl("", "2026-12-23"), "");
});

test("Text unter der Aufgabe", () => {
  const f = { heute: "2026-12-25", datum: (x) => x.split("-").reverse().join("."), projekt: "Küche Meier" };
  assert.equal(H.aufgabeUnter({ frist: "2026-12-24", person: "Max" }, f), "überfällig seit 24.12.2026 · Küche Meier · Max");
  assert.equal(H.aufgabeUnter({ frist: "2026-12-25", person: "" }, { ...f, projekt: "" }), "heute · alle");
  assert.equal(H.aufgabeUnter({ erledigt: true, erledigtAm: "2026-12-25", erledigtVon: "Max", person: "Max" }, { ...f, projekt: "" }), "Max · erledigt 25.12.2026 von Max");
});

test("Checkliste → Aufgaben: einmal je Projekt und Vorlage, feste IDs", () => {
  const db = standard();
  const p = { id: "p1", status: "Angebot" };
  const faellig = H.checklistenFaellig(db, p, "Auftrag");
  assert.deepEqual(faellig.map((v) => v.id), ["cl-auftrag"]);
  const aufgaben = H.checklisteAufgaben(faellig[0], p, { heute: "2026-12-25", von: "Andreas", vonId: "b1" });
  assert.equal(aufgaben.length, 3);
  assert.deepEqual(aufgaben.map((a) => a.id), ["cl-p1-cl-auftrag-material", "cl-p1-cl-auftrag-zeichnung", "cl-p1-cl-auftrag-liefertermine"]);
  assert.ok(aufgaben.every((a) => a.art === "aufgabe" && a.projektId === "p1" && a.checkliste === "cl-auftrag" && !a.erledigt && a.person === ""));
  // zweites Gerät legt dieselbe Checkliste an: gleiche IDs
  assert.deepEqual(H.checklisteAufgaben(faellig[0], p, { heute: "2026-12-26" }).map((a) => a.id), aufgaben.map((a) => a.id));
  // angelegt vermerkt: beim Hin- und Herschalten nicht noch einmal
  p.checklisten = { "cl-auftrag": "2026-12-25T10:00:00Z" };
  assert.deepEqual(H.checklistenFaellig(db, p, "Auftrag"), []);
  assert.deepEqual(H.checklistenFaellig(db, p, "Montage").map((v) => v.id), ["cl-montage"]);
  assert.deepEqual(H.checklistenFaellig(db, p, ""), []);
  // leere Punkte zählen nicht, Vorlage ohne Punkte entsteht nicht
  assert.deepEqual(H.checklistenFaellig({ checklisten: [{ id: "x", name: "leer", ausloeser: "Auftrag", punkte: [{ id: "1", text: " " }] }] }, { id: "p" }, "Auftrag"), []);
  const stand = H.checklistenStand([...aufgaben, { id: "frei", projektId: "p1" }, { ...aufgaben[0], id: "anderes", projektId: "p2" }], "p1");
  assert.equal(stand.length, 1);
  assert.deepEqual([stand[0].name, stand[0].erledigt, stand[0].gesamt], ["Auftrag starten", 0, 3]);
  aufgaben[1].erledigt = true;
  assert.equal(H.checklistenStand(aufgaben, "p1")[0].erledigt, 1);
});

test("Startwerte der Checklisten haben eindeutige IDs", () => {
  const v = checklistenStandard();
  assert.equal(new Set(v.map((x) => x.id)).size, v.length);
  for (const x of v) assert.equal(new Set(x.punkte.map((y) => y.id)).size, x.punkte.length);
  assert.ok(v.every((x) => standard().status.includes(x.ausloeser)));
});

test("Abschlussprüfung: offene Bestellung, Mangel, Aufgabe, unbezahlte Rechnung", () => {
  assert.deepEqual(H.abschlussOffen({}), []);
  const offen = H.abschlussOffen({
    bestellungen: [{ art: "Bestellung", nr: "B-1", status: "bestellt" }, { art: "Bestellung", nr: "B-2", status: "geliefert" }, { art: "Preisanfrage", nr: "A-1", status: "offen" }],
    aufgaben: [{ text: "Tür nachstellen", art: "Mangel" }, { text: "Muster zurück", art: "aufgabe" }, { text: "fertig", art: "aufgabe", erledigt: true }],
    rechnungen: [{ nr: "R-1", art: "Schlussrechnung" }, { nr: "R-2", art: "Abschlagsrechnung", bezahltAm: "2026-12-01" }, { nr: "R-3", art: "Rechnung", storniert: true }, { nr: "S-1", art: "Stornorechnung" }],
  });
  assert.deepEqual(offen.map((o) => o.art), ["bestellung", "mangel", "aufgabe", "rechnung"]);
  assert.match(offen[0].text, /B-1/);
  assert.match(offen[3].text, /Schlussrechnung R-1/);
});

test("Verlauf: Art gesetzt oder aus dem Text, Filter, Beträge nur fürs Büro", () => {
  const v = [
    { zeit: "5", text: "Hinweis (wichtig): gelb statt grün", art: "hinweis" },
    { zeit: "4", text: "Schrank: Preis je Stück 100,00 € → 120,00 €", art: "aenderung", nurBuero: true },
    { zeit: "3", text: "Angebot AN-1 über 1.200,00 € gesendet, Wiedervorlage 01.01.2027" },
    { zeit: "2", text: "Max: 2,5 Std. Werkstatt gebucht" },
    { zeit: "1", text: "Status: Auftrag" },
    { zeit: "0", text: "Bestellung B-1 an Händler angelegt" },
  ];
  assert.deepEqual(v.map(H.verlaufArt), ["hinweis", "aenderung", "beleg", "zeit", "aenderung", "beleg"]);
  assert.equal(H.verlaufGefiltert(v, "", true).length, 6);
  assert.deepEqual(H.verlaufGefiltert(v, "", false).map((x) => x.zeit), ["5", "2", "1", "0"]);
  assert.deepEqual(H.verlaufGefiltert(v, "beleg", true).map((x) => x.zeit), ["3", "0"]);
  assert.deepEqual(H.verlaufGefiltert(v, "beleg", false).map((x) => x.zeit), ["0"]);
  assert.deepEqual(H.verlaufGefiltert(null, "zeit"), []);
  assert.deepEqual(H.VERLAUF_ARTEN.map((a) => a[1]), ["Alle", "Hinweise", "Änderungen", "Belege", "Zeiten"]);
});

test("Änderungsprotokoll: alt → neu, zusammengefasst, Preise gekennzeichnet", () => {
  const pos = (id, titel, stueck = 1) => ({ id, titel, stueck });
  const p = { id: "p", kundeId: "k1", montageTermin: "2026-12-10", notizen: "", positionen: [pos("a", "Schrank"), pos("b", "Regal", 2)] };
  const alt = H.projektBild(p, { preise: { a: 100, b: 50 }, kunde: "Meier" });
  assert.deepEqual(H.aenderungen(alt, alt), []);
  const p2 = { ...p, kundeId: "k2", montageTermin: "2026-12-12", notizen: "neu", positionen: [pos("a", "Schrank", 3), pos("c", "Tisch")] };
  const neu = H.projektBild(p2, { preise: { a: 120, c: 10 }, kunde: "Huber" });
  const liste = H.aenderungen(alt, neu);
  assert.deepEqual(liste.map((e) => e.text), [
    "Kunde: Meier → Huber", "Montagetermin: 2026-12-10 → 2026-12-12", "Position hinzugefügt: Tisch", "Position entfernt: Regal",
    "Schrank: Stückzahl 1 → 3", "Schrank: Preis je Stück 100,00 € → 120,00 €", "Notizen geändert",
  ]);
  assert.deepEqual(liste.filter((e) => e.nurBuero).map((e) => e.text), ["Schrank: Preis je Stück 100,00 € → 120,00 €"]);
  // ohne Preisrecht kein Preis im Bild, also auch kein Eintrag mit Betrag
  const ohne = H.aenderungen(H.projektBild(p), H.projektBild(p2));
  assert.ok(ohne.every((e) => !e.nurBuero && !e.text.includes("€")));
  // viele gleichartige Änderungen ergeben einen Eintrag
  const viele = { ...p, positionen: [...p.positionen, ...[1, 2, 3, 4, 5].map((i) => pos("n" + i, "Neu " + i))] };
  const z = H.aenderungen(alt, H.projektBild(viele, { preise: { a: 100, b: 50 } }));
  assert.equal(z.length, 1);
  assert.match(z[0].text, /^5 Positionen hinzugefügt: Neu 1, Neu 2, Neu 3 …$/);
  assert.match(H.aenderungen(alt, H.projektBild({ ...p, montageTermin: "" }, { preise: { a: 100, b: 50 }, kunde: "Meier" }))[0].text, /Montagetermin entfernt/);
});

test("Fotos an Hinweisen und Aufgaben gehören zur Foto-Ablage", () => {
  const db = { projekte: [{ id: "p", hinweise: [{ id: "h", foto: "foto:abc" }, { id: "h2", foto: "" }] }], aufgaben: [{ id: "a", foto: "foto:def" }], kundenupdates: [] };
  assert.deepEqual(fotoStellen(db).map((s) => s.wert).sort(), ["foto:abc", "foto:def"]);
});

test("Aufgaben sind über die Suche findbar, auch ohne Projekt", () => {
  const db = standard();
  db.aufgaben.push({ id: "a1", art: "aufgabe", text: "Muster bei Klöpfer abholen", person: "Max", frist: "2026-12-28", projektId: "" });
  const t = suchen(db, "klöpfer muster").flatMap((g) => g.treffer);
  assert.equal(t.length, 1);
  assert.deepEqual([t[0].typ, t[0].titel, t[0].link], ["Aufgabe", "Muster bei Klöpfer abholen", "#/start"]);
});
