// Projektarten: Status über Schlüssel, Abläufe je Art, Reiter, Checklisten, Wartung. Dazu: Projekte ohne Art wie bisher.
import test from "node:test";
import assert from "node:assert/strict";
import { standard } from "../js/standard.js";
import * as R from "../js/rechnen.js";
import * as A from "../js/ablauf.js";
import * as AR from "../js/arten.js";
import * as H from "../js/hinweise.js";
import * as P from "../js/planung.js";

let n = 0;
const nid = () => "a" + ++n;
const k0 = { heute: "2026-12-09", bestellungen: [], rechnungen: [], aufgaben: [] };

test("Status: Namen und Schlüssel; die sechs alten Status bleiben, „Erledigt“ kommt dazu", () => {
  const db = standard();
  assert.deepEqual(db.status, ["Anfrage", "Angebot", "Auftrag", "Fertigung", "Montage", "Abgeschlossen"], "db.status bleibt unverändert (alte Geräte, Teamdatei)");
  assert.deepEqual(AR.PHASEN.map((k) => AR.statusName(db, k)), ["Anfrage", "Angebot", "Auftrag", "Fertigung", "Montage", "Erledigt", "Abgeschlossen"]);
  for (const k of AR.PHASEN) assert.equal(AR.statusKey(db, AR.statusName(db, k)), k);
  assert.equal(AR.statusKey(db, ""), "anfrage");
  assert.equal(AR.statusKey(db, "Gibt es nicht"), "anfrage");
  // umbenannte Status eines Betriebs werden weiter der Stelle nach gelesen
  db.status[3] = "Werkstatt";
  assert.equal(AR.statusKey(db, "Werkstatt"), "fertigung");
  assert.equal(AR.statusName(db, "fertigung"), "Werkstatt");
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(AR.phaseAusAlt), ["anfrage", "angebot", "auftrag", "fertigung", "montage", "abgeschlossen"]);
  assert.deepEqual([AR.phaseAusAlt("montage"), AR.phaseAusAlt(undefined), AR.phaseAusAlt(9)], ["montage", "", ""]);
});

test("Projekt ohne Art ist ein „Auftrag“: Phasen, Reiter und Checklisten genau wie bisher", () => {
  const db = standard(), p = { id: "p", status: "Fertigung", positionen: [] };
  assert.equal(AR.artVon(db, p).id, "auftrag");
  assert.equal(AR.artVon(db, { art: "gibt-es-nicht" }).id, "auftrag");
  assert.deepEqual(AR.statusListe(db, p), db.status);
  assert.deepEqual(AR.reiterVon(db, p), { haupt: AR.REITER, mehr: [] });
  assert.equal(AR.istKurz(db, p), false);
  assert.ok(db.checklisten.every((v) => AR.checklisteGilt(db, p, v.id)));
  assert.deepEqual([AR.laeuft(db, p), AR.abPhase(db, p, "auftrag"), AR.abPhase(db, p, "montage"), AR.istAbgeschlossen(db, p), AR.naechstePhase(db, p)], [true, true, false, false, "montage"]);
  // ein Datenstand ganz ohne die neue Einstellung (alter Stand vor dem Nachfüllen)
  delete db.regeln.projektarten;
  assert.deepEqual(AR.statusListe(db, p), db.status);
  assert.deepEqual(AR.alleStatus(db), db.status);
  assert.equal(A.naechsterSchritt(db, { ...p, status: "Fertigung" }, k0).aktion, "termin");
});

test("Startwerte: Kleinauftrag und Wartung haben den kurzen Ablauf, Wartung kehrt wieder", () => {
  const db = standard(), arten = AR.projektarten(db);
  assert.deepEqual(arten.map((a) => a.id), ["auftrag", "klein", "wartung"]);
  for (const id of ["klein", "wartung"]) {
    const p = { art: id, status: "Anfrage" };
    assert.deepEqual(AR.statusListe(db, p), ["Anfrage", "Auftrag", "Erledigt", "Abgeschlossen"]);
    assert.equal(AR.istKurz(db, p), true);
    assert.ok(AR.reiterVon(db, p).mehr.includes("aufmass") && AR.reiterVon(db, p).haupt.includes("akte"));
    assert.equal(db.checklisten.some((v) => AR.checklisteGilt(db, p, v.id)), false, "Checklisten des vollen Ablaufs lösen nicht aus");
  }
  assert.ok(arten.find((a) => a.id === "wartung").intervallMonate > 0);
  assert.deepEqual(AR.alleStatus(db), ["Anfrage", "Angebot", "Auftrag", "Fertigung", "Montage", "Erledigt", "Abgeschlossen"]);
  // verstellte Art: Anfang, Auftrag und Ende gibt es immer; der jetzige Status bleibt in der Leiste sichtbar
  db.regeln.projektarten.push({ id: "x", name: "Nur Montage", phasen: ["montage"], reiter: [] });
  assert.deepEqual(AR.phasenVon(db, { art: "x" }), ["anfrage", "auftrag", "montage", "abgeschlossen"]);
  assert.deepEqual(AR.statusListe(db, { art: "x", status: "Fertigung" }), ["Anfrage", "Auftrag", "Fertigung", "Montage", "Abgeschlossen"]);
  assert.deepEqual(AR.reiterVon(db, { art: "x" }).mehr, []);
});

test("Nächster Schritt: in keiner Art und keinem Zustand eine Sackgasse", () => {
  const db = standard();
  db.regeln.projektarten.push({ id: "ohneAbnahme", name: "Lieferung", phasen: ["anfrage", "angebot", "auftrag", "fertigung", "abgeschlossen"], reiter: ["kalkulation", "angebot", "rechnung"] },
    { id: "alles", name: "Alles", phasen: [...AR.PHASEN], reiter: [...AR.REITER] }, { id: "nurMontage", name: "Montage", phasen: ["montage"], reiter: ["zeiten"] });
  const pos = () => A.positionAusBaustein(db, db.bausteine[5], nid);
  const zustaende = [
    {}, { positionen: [pos()] }, { aufmass: [{ id: "a" }] }, { positionen: [{ ...pos(), wahl: "optional" }] },
    { positionen: [pos()], angebotInfo: { gesendet: "2026-11-01", wiedervorlage: "2026-11-10" } }, { positionen: [pos()], angebotInfo: { gesendet: "2026-12-08", wiedervorlage: "2026-12-20" } },
    { positionen: [pos()], angebotInfo: { ergebnis: "abgelehnt" } }, { positionen: [pos()], montageTermin: "2026-12-20" },
    { positionen: [pos()], abnahme: { unterschrieben: true, ergebnis: "ja" } }, { positionen: [pos()], abnahme: { unterschrieben: true, ergebnis: "nein" } }, { erledigt: { datum: "2026-12-08" } },
  ];
  const lagen = [{}, { zuBestellen: 2 }, { imLager: 1 }, { lieferQuote: { da: 1, gesamt: 2 } }, { bestellungen: [{ art: "Bestellung", status: "offen", nr: "BE-1" }] }, { aufgaben: [{ erledigt: false }] },
    { rechnungen: [{ art: "Abschlagsrechnung" }] }, { rechnungen: [{ art: "Rechnung" }] }, { rechnungen: [{ art: "Abschlagsrechnung" }, { art: "Schlussrechnung" }] }];
  const AKTIONEN = new Set(["tab", "status", "aufmassNeu", "aufmassKalk", "angebotSenden", "nachfassen", "beauftragt", "bestellen", "bestellungSenden", "entnehmen", "termin", "erledigt", "rechnungKurz"]);
  let geprueft = 0;
  for (const art of [undefined, ...AR.projektarten(db).map((a) => a.id)]) for (const key of AR.PHASEN) for (const zu of zustaende) for (const lage of lagen) {
    const p = { id: "p", nr: "1", titel: "T", status: AR.statusName(db, key), positionen: [], aufmass: [], ...zu };
    if (art) p.art = art;
    const s = A.naechsterSchritt(db, p, { ...k0, ...lage });
    const wo = `${art || "ohne Art"} / ${key} / ${JSON.stringify(Object.keys(zu))} / ${JSON.stringify(Object.keys(lage))}`;
    geprueft++;
    assert.ok(s && s.text && AKTIONEN.has(s.aktion), "Schritt mit bekannter Aktion: " + wo);
    if (s.aktion === "status") {
      // führt in eine Phase dieser Art, und zwar vorwärts
      assert.ok(AR.phasenVon(db, p).includes(AR.statusKey(db, s.status)) && AR.statusVor(db, p.status, s.status), "Status dieser Art, vorwärts: " + wo + " → " + s.status);
    }
    // ein Reiter-Ziel gibt es für das Projekt (in der Leiste oder unter „Mehr“)
    if (s.tab) assert.ok(AR.REITER.includes(s.tab), "Reiter gibt es: " + wo);
    // nur „wartet“ und „ruht“ dürfen ohne dringenden Schritt stehen bleiben; alles andere führt weiter
    if (key !== "abgeschlossen" && !s.ruht && !s.wartet) assert.ok(s.aktion !== "tab" || s.dringend || s.tab, "kein leerer Schritt: " + wo);
    // der kurze Ablauf kennt weder Angebot noch Abnahme
    if (art && AR.istKurz(db, p)) assert.ok(!["angebotSenden", "nachfassen", "beauftragt", "aufmassNeu", "aufmassKalk"].includes(s.aktion) && s.tab !== "abnahme" || lage.aufgaben, "kurz bleibt kurz: " + wo + " → " + s.text);
  }
  assert.ok(geprueft > 2000);
});

test("Kurzer Ablauf Schritt für Schritt: Auftrag erteilen → erledigt melden → Rechnung → abschließen", () => {
  const db = standard(), p = { id: "p", nr: "1", titel: "Tür richten", art: "klein", status: "Anfrage", positionen: [], aufmass: [] };
  let s = A.naechsterSchritt(db, p, k0);
  assert.deepEqual([s.text, s.aktion, s.status], ["Auftrag erteilen", "status", "Auftrag"]);
  p.status = "Auftrag";
  s = A.naechsterSchritt(db, p, k0);
  assert.deepEqual([s.text, s.aktion, s.status], ["Als erledigt melden", "erledigt", "Erledigt"]);
  db.werte.abschlagAb = 0;
  assert.equal(A.naechsterSchritt(db, { ...p, positionen: [{ id: "x", titel: "T", stueck: 1, preisManuell: 9000, zeilen: [] }] }, k0).aktion, "erledigt", "kein Abschlag im kurzen Ablauf");
  p.status = "Erledigt";
  s = A.naechsterSchritt(db, p, k0);
  assert.deepEqual([s.text, s.aktion, s.dringend], ["Rechnung stellen", "rechnungKurz", true]);
  s = A.naechsterSchritt(db, p, { ...k0, rechnungen: [{ art: "Rechnung" }] });
  assert.deepEqual([s.text, s.status], ["Auftrag abschließen", "Abgeschlossen"]);
  p.status = "Abgeschlossen";
  assert.equal(A.naechsterSchritt(db, p, k0).ruht, true);
});

test("Lager, Planung, Checklisten: „Erledigt“ zählt als laufender Auftrag, Checklisten nur für ihre Arten", () => {
  const db = standard();
  const pos = A.positionAusBaustein(db, db.bausteine.find((x) => x.id === "b-einbau-1m"), nid);
  const p = { id: "p1", nr: "1", titel: "T", art: "klein", status: "Erledigt", positionen: [pos], aufmass: [] };
  db.projekte.push(p);
  assert.equal(R.lagerZuteilung(db).je.has("p1"), true, "reserviert bis zum Abschluss");
  p.status = "Abgeschlossen";
  assert.equal(R.lagerZuteilung(db).je.has("p1"), false);
  // Checklisten-Auslöser: Vorlage des vollen Ablaufs löst beim Kleinauftrag nicht aus, beim Projekt ohne Art schon
  const v = db.checklisten.find((x) => x.ausloeser && x.ausloeser !== "hand") || db.checklisten[0];
  const voll = { id: "p2", status: v.ausloeser, positionen: [] }, klein = { id: "p3", art: "klein", status: v.ausloeser, positionen: [] };
  assert.ok(H.checklistenFaellig(db, voll, v.ausloeser).some((x) => x.id === v.id));
  assert.equal(H.checklistenFaellig(db, klein, v.ausloeser).some((x) => x.id === v.id), false);
  db.regeln.projektarten.find((a) => a.id === "klein").checklisten = [v.id];
  assert.ok(H.checklistenFaellig(db, klein, v.ausloeser).some((x) => x.id === v.id));
  // Werkstatt-Sicht: laufende Aufträge inklusive „Erledigt“
  assert.equal(typeof P.statusErlaubt, "function");
});

test("Wartung: nächster Termin, Vorschlag im Vorlauf, kein zweiter Vorschlag solange ein Projekt läuft, Fortschreiben", () => {
  const db = standard();
  db.kunden.push({ id: "k9", nr: "10009", name: "Hausverwaltung Beispiel" });
  const w = { id: "w1", kundeId: "k9", objekt: "Haustür", intervallMonate: "", preis: 120, beginn: "2026-01-31", letzte: "", naechste: "", aktiv: true };
  db.wartungen.push(w);
  const monate = db.regeln.projektarten.find((a) => a.id === "wartung").intervallMonate, vorlauf = db.regeln.wartungVorlaufTage;
  assert.equal(AR.wartungIntervall(db, w), monate);
  assert.equal(AR.wartungNaechste(db, w), AR.plusMonate("2026-01-31", monate));
  assert.equal(AR.plusMonate("2026-01-31", 1), "2026-02-28");
  assert.equal(AR.plusMonate("2026-11-15", 3), "2027-02-15");
  const am = AR.wartungNaechste(db, w), tagVor = (t, n) => A.plusTage(t, -n);
  assert.deepEqual(AR.wartungFaellig(db, tagVor(am, vorlauf + 1)), [], "vor dem Vorlauf noch nicht");
  let f = AR.wartungFaellig(db, tagVor(am, vorlauf));
  assert.deepEqual([f.length, f[0].am, f[0].ueberfaellig, f[0].kunde.id], [1, am, false, "k9"]);
  assert.equal(AR.wartungFaellig(db, A.plusTage(am, 3))[0].ueberfaellig, true);
  // Projekt angelegt: Vorschlag verschwindet; abgeschlossen: Vertrag schreibt fort, nächster Vorschlag ein Intervall später
  const p = { id: "pw", art: "wartung", wartungId: "w1", status: "Auftrag", positionen: [] };
  db.projekte.push(p);
  assert.deepEqual(AR.wartungFaellig(db, am), []);
  p.status = "Abgeschlossen";
  AR.wartungErledigt(db, w, "2027-02-03");
  assert.deepEqual([w.letzte, w.naechste], ["2027-02-03", AR.plusMonate("2027-02-03", monate)]);
  assert.deepEqual(AR.wartungFaellig(db, "2027-02-04"), []);
  assert.equal(AR.wartungFaellig(db, w.naechste).length, 1, "Folgevorschlag");
  w.aktiv = false;
  assert.deepEqual(AR.wartungFaellig(db, w.naechste), []);
  // eigenes Intervall am Vertrag geht vor
  assert.equal(AR.wartungIntervall(db, { intervallMonate: 6 }), 6);
});
