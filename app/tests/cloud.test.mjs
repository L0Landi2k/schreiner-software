import test from "node:test";
import assert from "node:assert/strict";
import { einladungLesen, einladungCode } from "../js/cloud.js";
import { stempeln, zusammenfuehren, teamStand } from "../js/abgleich.js";
import { standard } from "../js/standard.js";

test("Einladung: Code und ganzer Link werden gelesen, Unsinn wird abgelehnt", () => {
  const code = einladungCode(" 11111111-2222-3333-4444-555555555555 ", "firma.onmicrosoft.com", "https://firma-my.sharepoint.com/:u:/g/personal/x/Eabc?e=1&ü=ö");
  const e = einladungLesen(code);
  assert.deepEqual(e, { c: "11111111-2222-3333-4444-555555555555", t: "firma.onmicrosoft.com", l: "https://firma-my.sharepoint.com/:u:/g/personal/x/Eabc?e=1&ü=ö" });
  assert.deepEqual(einladungLesen("https://beispiel.github.io/app/?profil=x&team=" + code + "#/start"), e);
  assert.equal(einladungLesen(""), null);
  assert.equal(einladungLesen("https://beispiel.github.io/app/"), null);
  assert.equal(einladungLesen(einladungCode("a b", "t-1", "https://x.example/y")), null, "Leerzeichen in der Kennung");
  assert.equal(einladungLesen(einladungCode("11111111-2222", "tenant", "http://unsicher.example/datei.json")), null, "nur https");
});

test("Gerät ohne gemerkten Abgleichsstand überschreibt die Teamdatei nicht, behält aber Neues", () => {
  const team = stempeln(null, teamStand(standard()), 0);
  team.kunden = [{ id: "k1", name: "Meier neu", _g: 500 }];
  team.werte.stundensatz = 91; team.stempel["werte.stundensatz"] = 500;
  const geraet = teamStand(standard());
  geraet.kunden = [{ id: "k1", name: "Meier alt" }];
  geraet.zeiten = [{ id: "z1", stunden: 2 }];
  const lokal = stempeln(null, geraet, 0); // so stempelt abgleichen(), wenn die Basis fehlt
  const ziel = zusammenfuehren(lokal, team);
  assert.equal(ziel.kunden[0].name, "Meier neu");
  assert.equal(ziel.werte.stundensatz, 91);
  assert.equal(ziel.zeiten.length, 1, "am Gerät gestempelte Zeit bleibt");
});
