import { test } from "node:test";
import assert from "node:assert/strict";
import { adresseAuswerten, serverAntwortPruefen } from "../www/adresse.js";

test("Adresse aus Eingabe, Link oder Einladung", () => {
  const ok = (e, a) => assert.deepEqual(adresseAuswerten(e), { ok: true, adresse: a }, e);
  ok("plattform.schreinerei.de", "https://plattform.schreinerei.de/");
  ok("  Plattform.Schreinerei.DE  ", "https://plattform.schreinerei.de/");
  ok("https://plattform.schreinerei.de", "https://plattform.schreinerei.de/");
  ok("https://plattform.schreinerei.de/#/start", "https://plattform.schreinerei.de/");
  ok("https://plattform.schreinerei.de/?einladung=abc#/start", "https://plattform.schreinerei.de/");
  ok("https://firma.de/plattform/index.html", "https://firma.de/plattform/");
  ok("https://firma.de/plattform", "https://firma.de/plattform/");
  ok("firma.de/plattform/", "https://firma.de/plattform/");
  ok("firma.de:8443", "https://firma.de:8443/");
});

test("Unsichere oder falsche Eingaben werden abgelehnt", () => {
  for (const e of ["", "   ", "http://plattform.firma.de", "ftp://firma.de", "keine adresse", "https://nutzer:pw@firma.de", "plattform"]) {
    const r = adresseAuswerten(e);
    assert.equal(r.ok, false, e);
    assert.ok(r.fehler.length > 10, e);
  }
  assert.match(adresseAuswerten("http://firma.de").fehler, /https/);
});

test("Antwort des Servers prüfen", () => {
  assert.equal(serverAntwortPruefen(401, { angemeldet: false, server: true }).ok, true);
  assert.equal(serverAntwortPruefen(200, '{"server":true,"name":"x"}').ok, true);
  assert.match(serverAntwortPruefen(404, "<html>").fehler, /keine Schreiner-Plattform/);
  assert.match(serverAntwortPruefen(200, "<html>").fehler, /keine Schreiner-Plattform/);
  assert.match(serverAntwortPruefen(0, null).fehler, /antwortet nicht/);
  assert.match(serverAntwortPruefen(502, null).fehler, /502/);
});
