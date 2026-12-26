// Rechenkern der Schreiner-Plattform.
// Reine Funktionen ohne Oberfläche: Jeder Preis wird aus den zentralen Werten
// (Sätze, Zuschläge, Leistungen, Materialpreise) abgeleitet. Hier steht keine einzige Zahl,
// die ein Betrieb pflegen müsste – die Startwerte liegen in standard.js und sind in der App änderbar.

import { laeuft } from "./arten.js";

export const zahl = (v) => {
  if (typeof v === "string") {
    v = v.replace(/[\s€%]/g, "");
    v = v.includes(",") ? v.replace(/\./g, "").replace(",", ".") : v; // „1.234,56“: Punkt ist Tausendertrennung
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const pct = (v) => zahl(v) / 100;

/** Stückzahl einer Position: ganze Stück, mindestens 1 (eine Regel für Kalkulation, Material und Nachkalkulation). */
export const stueckZahl = (v) => Math.max(1, Math.round(zahl(v)) || 1);
/** Menge einer Kalkulationszeile: nie negativ. */
const mengeVon = (v) => Math.max(0, zahl(v));

/** Titel/Abschnitt in der Positionsliste („Küche“, „Garderobe“): gliedert nur, keine Leistung, kein Preis. */
export const istAbschnitt = (pos) => pos?.art === "abschnitt";
/**
 * Zählt die Position mit (Summe, Anfahrt, Material, Stunden, Rechnung)? Nicht: Abschnitte, Alternativ- und
 * Bedarfspositionen (`wahl` = "alternativ" | "optional") und Positionen, die eine gewählte Alternative ersetzt hat
 * (`wahl` = "entfallen"). Sie stehen im Angebot, aber außerhalb jeder Rechnung.
 */
export const zaehlt = (pos) => !!pos && !istAbschnitt(pos) && !pos.wahl;
/** Die Positionen eines Projekts, die mitzählen. */
export const zaehlPositionen = (projekt) => (projekt?.positionen || []).filter(zaehlt);

export function findeMaterial(db, id) {
  return db.materialien.find((m) => m.id === id) || null;
}
export function findeLeistung(db, id) {
  return db.leistungen.find((l) => l.id === id) || null;
}

/** Fläche einer ganzen Platte in m² (0, wenn kein Plattenformat hinterlegt ist). */
export function plattenFlaeche(material) {
  if (!material) return 0;
  return (zahl(material.formatL) * zahl(material.formatB)) / 1e6;
}

/** Preis je Einheit einer Leistung: Zeit × Stundensatz + Material + Verschleiß (+ Fremdleistung). */
export function leistungsPreis(db, leistung) {
  if (!leistung) return { lohn: 0, material: 0, fremd: 0, preis: 0, minuten: 0 };
  const w = db.werte;
  const satz = leistung.gruppe === "Montage" ? zahl(w.stundensatzMontage) : zahl(w.stundensatz);
  const lohn = (zahl(leistung.minuten) / 60) * satz;
  const material = (zahl(leistung.material) + zahl(leistung.verschleiss)) * (1 + pct(w.materialzuschlag));
  const fremd = zahl(leistung.fremd) * (1 + pct(w.fremdzuschlag));
  return { lohn, material, fremd, preis: lohn + material + fremd, minuten: zahl(leistung.minuten) };
}

/** Verkaufspreis je Einheit eines Materials: Einkauf + Verschnitt + Materialzuschlag. */
export function materialPreis(db, material) {
  if (!material) return 0;
  return zahl(material.preis) * (1 + pct(material.verschnitt)) * (1 + pct(db.werte.materialzuschlag));
}

/** Eine Kalkulationszeile ausrechnen. Liefert Anteile für Material, Lohn, Fremdleistung und Minuten. */
export function zeileRechnen(db, zeile) {
  const menge = mengeVon(zeile.menge);
  const leer = { name: zeile.name || "", einheit: zeile.einheit || "", material: 0, lohn: 0, fremd: 0, minuten: 0, summe: 0, fehlt: false };
  if (zeile.typ === "material") {
    const m = findeMaterial(db, zeile.ref);
    if (!m) return { ...leer, name: zeile.name || "Material fehlt", fehlt: true };
    const material = menge * materialPreis(db, m);
    return { ...leer, name: m.name, einheit: m.einheit, material, summe: material };
  }
  if (zeile.typ === "leistung") {
    const l = findeLeistung(db, zeile.ref);
    if (!l) return { ...leer, name: zeile.name || "Leistung fehlt", fehlt: true };
    const p = leistungsPreis(db, l);
    const out = { ...leer, name: l.name, einheit: l.einheit, lohn: p.lohn * menge, material: p.material * menge, fremd: p.fremd * menge, minuten: p.minuten * menge };
    out.summe = out.lohn + out.material + out.fremd;
    return out;
  }
  // freie Zeile: Stunden und/oder Materialbetrag (Einkauf) von Hand
  // Ohne Angabe gilt Menge 1; eine eingetragene 0 zählt als 0. Negative Stunden gibt es nicht.
  const w = db.werte, n = freieMenge(zeile), stunden = Math.max(0, zahl(zeile.stunden));
  const lohn = stunden * zahl(w.stundensatz) * n;
  const material = zahl(zeile.betrag) * (1 + pct(w.materialzuschlag)) * n;
  return { ...leer, name: zeile.name || "Freie Zeile", einheit: zeile.einheit || "psch", lohn, material, minuten: stunden * 60 * n, summe: lohn + material };
}

/** Menge einer freien Zeile: leer = 1, sonst die eingetragene Menge (0 bleibt 0). */
export function freieMenge(zeile) {
  const m = zeile?.menge;
  return m === undefined || m === null || m === "" ? 1 : mengeVon(m);
}

export function runden(db, betrag) {
  const schritt = zahl(db.werte.rundung);
  if (schritt <= 0) return r2(betrag);
  return r2(Math.ceil((betrag - 0.005) / schritt) * schritt); // r2: Schritte wie 0,05 hinterlassen sonst Gleitkomma-Reste
}

/**
 * Eine Position (ein Möbel) ausrechnen. `umlage` = Anteil der An- und Abfahrt je Stück (fertiger Preis inkl.
 * Wagnis und Gewinn); er steckt im Stückpreis, wird mitgerundet und erscheint nicht als eigene Zeile.
 */
export function positionRechnen(db, pos, umlage = 0) {
  const w = db.werte;
  const zeilen = (pos.zeilen || []).map((z) => ({ zeile: z, ...zeileRechnen(db, z) }));
  const sum = (k) => zeilen.reduce((s, z) => s + z[k], 0);
  const materialRoh = sum("material");
  const kleinmaterial = zeilen.filter((z) => z.zeile.typ === "material").reduce((s, z) => s + z.material, 0) * pct(w.kleinmaterial);
  const material = materialRoh + kleinmaterial;
  const lohn = sum("lohn");
  const fremd = sum("fremd");
  const minuten = sum("minuten");
  const selbstkosten = material + lohn + fremd;
  const gewinnBasis = w.gewinnImStundensatz ? material + fremd : selbstkosten;
  const gewinn = gewinnBasis * pct(w.gewinn);
  const stueck = stueckZahl(pos.stueck);
  const manuell = pos.preisManuell !== null && pos.preisManuell !== undefined && pos.preisManuell !== "";
  const anteil = manuell ? 0 : zahl(umlage);
  const berechnet = runden(db, selbstkosten + gewinn + anteil);
  const einzel = manuell ? r2(zahl(pos.preisManuell)) : berechnet; // Preis von Hand auf Cent: Gesamt = Einzel × Menge
  return { zeilen, material, kleinmaterial, lohn, fremd, minuten, stunden: minuten / 60, selbstkosten, gewinn, umlage: anteil, berechnet, manuell, einzel, stueck, gesamt: r2(einzel * stueck), stundenGesamt: (minuten / 60) * stueck };
}

/**
 * Prüfwert für den Inhalt einer Position, soweit er den Preis bestimmt: Zeilen (Art, Verweis, Menge, Stunden,
 * Betrag) und Preis von Hand, ohne Stückzahl, Texte und Maße. Ändern sich nur Stundensatz, Zuschläge, Leistungen
 * oder Materialpreise, bleibt er gleich: So erkennt der Auftrag, ob die Position selbst geändert wurde.
 */
export function positionPruef(pos) {
  const manuell = pos.preisManuell !== null && pos.preisManuell !== undefined && pos.preisManuell !== "";
  const text = JSON.stringify([manuell ? r2(zahl(pos.preisManuell)) : null, (pos.zeilen || []).map((z) => (z.typ === "material" || z.typ === "leistung" ? [z.typ, z.ref || "", mengeVon(z.menge)] : ["frei", freieMenge(z), Math.max(0, zahl(z.stunden)), zahl(z.betrag)]))]);
  let a = 0x811c9dc5, b = 0x1b873593; // zwei einfache 32-Bit-Prüfsummen (FNV-1a und eine zweite mit anderem Faktor)
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b) + i; }
  return (a >>> 0).toString(36) + "-" + (b >>> 0).toString(36);
}

/**
 * Ein ganzes Projekt (Kommission) ausrechnen. Die An- und Abfahrt (projekt.anfahrt) ist keine eigene
 * Angebotsposition: Ihr Preis wird anteilig nach Positionswert auf die berechneten Positionen umgelegt.
 * Ausgenommen sind Positionen mit Preis von Hand und Nachträge.
 *
 * Nach dem Auftrag steht der Verkaufspreis fest (auftragStand.fest, je Position Einzelpreis, Stückzahl, Preis ohne
 * Anfahrt und Prüfwert des Inhalts): Geänderte Stundensätze, Zuschläge, Leistungen oder Materialpreise ändern ihn
 * nicht mehr. Erst wenn die Position selbst geändert wird (Zeilen, Preis von Hand, Stückzahl), weicht ihr Preis
 * vom Auftrag ab und wird als Nachtrag gemeldet. Kosten, Stunden und Material rechnen immer mit dem heutigen Stand.
 * Je Position zusätzlich: `menge` (Menge im Beleg), `fest` (Preis laut Auftrag), `heuteGesamt` (mit heutigen Werten),
 * `umlageBetrag` (An- und Abfahrt, die wirklich im Preis steckt), `mengeDelta` (nur die Stückzahl wurde geändert).
 * Aufträge von vor dieser Regel (ohne `fest`) rechnen wie bisher mit der festgehaltenen Umlage je Stück.
 */
export function projektRechnen(db, projekt) {
  const anfahrt = anfahrtRechnen(db, projekt.anfahrt);
  const roh = zaehlPositionen(projekt).map((p) => ({ p, r: positionRechnen(db, p) }));
  const st = projekt.auftragStand || null;
  const fest = st ? st.umlage || {} : null, laut = st?.fest || null;
  const umlage = new Map();
  if (fest) {
    for (const { p, r } of roh) {
      const u = zahl(fest[p.id]), f = laut?.[p.id];
      // Die Anfahrt eines Auftrags ist ein fester Betrag je Position: Mehr Stück vervielfachen sie nicht.
      if (u) umlage.set(p.id, f ? (u * stueckZahl(f.stueck)) / r.stueck : u);
    }
  } else if (anfahrt.preis > 0) {
    const empfaenger = roh.filter(({ p, r }) => !r.manuell && !p.nachtrag && r.berechnet > 0);
    const basis = empfaenger.reduce((s, { r }) => s + r.berechnet * r.stueck, 0);
    for (const { p, r } of empfaenger) umlage.set(p.id, (anfahrt.preis * ((r.berechnet * r.stueck) / basis)) / r.stueck);
  }
  const positionen = roh.map(({ p, r }) => {
    const mit = umlage.has(p.id) ? positionRechnen(db, p, umlage.get(p.id)) : r;
    const x = { position: p, ...mit, menge: mit.stueck, ohneUmlage: r.einzel, fest: false, heuteGesamt: mit.gesamt, umlageBetrag: r2(mit.gesamt - r.gesamt), mengeDelta: 0 };
    const f = laut?.[p.id];
    if (!f || p.nachtrag) return x;
    const fStueck = stueckZahl(f.stueck), auftrag = r2(zahl(f.einzel) * fStueck), pruef = positionPruef(p), la = p.lautAuftrag;
    const festUmlage = r2((zahl(f.einzel) - zahl(f.ohne)) * fStueck);
    if (la) {
      // Als Nachtrag ausgewiesen (oder Änderung nicht berechnet): Die Position steht im Beleg wie beauftragt.
      // Wird sie danach noch einmal geändert, zählt nur der Unterschied zum damals anerkannten Stand.
      const gleich = stueckZahl(la.stueck) === mit.stueck && la.pruef === pruef;
      const nurMenge = !gleich && la.pruef === pruef && pruef === f.pruef;
      const delta = gleich ? 0 : nurMenge ? (mit.stueck - stueckZahl(la.stueck)) * zahl(f.ohne) : mit.gesamt - zahl(la.wert);
      const gesamt = r2(auftrag + delta);
      return { ...x, fest: true, menge: fStueck, einzel: gleich ? r2(zahl(f.einzel)) : r2(gesamt / fStueck), gesamt, ohneUmlage: zahl(f.ohne), umlageBetrag: festUmlage, mengeDelta: nurMenge ? mit.stueck - stueckZahl(la.stueck) : 0 };
    }
    if (pruef !== f.pruef) return x; // Position selbst geändert: heutige Werte, Anfahrt bleibt der Betrag vom Auftrag
    if (mit.stueck === fStueck) return { ...x, fest: true, einzel: r2(zahl(f.einzel)), gesamt: auftrag, ohneUmlage: zahl(f.ohne), umlageBetrag: festUmlage };
    // Nur die Stückzahl geändert: jedes Stück mehr oder weniger zum beauftragten Stückpreis ohne Anfahrt
    const gesamt = r2(auftrag + (mit.stueck - fStueck) * zahl(f.ohne));
    return { ...x, fest: true, einzel: r2(gesamt / mit.stueck), gesamt, ohneUmlage: zahl(f.ohne), umlageBetrag: festUmlage, mengeDelta: mit.stueck - fStueck };
  });
  const summe = positionen.reduce((s, p) => s + p.gesamt, 0);
  // Der Nachlass steht seit dem Auftrag fest (auftragStand.rabatt); Aufträge von davor nehmen den laufenden Wert
  const rabattFest = !!st && st.rabatt !== undefined && st.rabatt !== null;
  const rabattProzent = Math.min(100, Math.max(0, zahl(rabattFest ? st.rabatt : projekt.rabatt)));
  const rabatt = r2(summe * pct(rabattProzent));
  const { alle, abschnitte } = gliederung(db, projekt, positionen);
  const netto = r2(summe - rabatt);
  const mwst = r2(netto * pct(db.werte.mwst));
  const k = (f) => positionen.reduce((s, p) => s + p[f] * p.stueck, 0);
  // „verteilt“ ist, was nach der Preisrundung wirklich in den Positionspreisen steckt (nicht der gerechnete Anteil)
  const verteilt = r2(positionen.reduce((s, p) => s + p.umlageBetrag, 0));
  return {
    positionen, alle, abschnitte, summe: r2(summe), rabatt, rabattProzent, rabattFest, netto, mwst, brutto: r2(netto + mwst), stunden: k("stunden"), material: k("material"), lohn: k("lohn"), fremd: k("fremd"), selbstkosten: k("selbstkosten"),
    anfahrt: { ...anfahrt, verteilt, festgeschrieben: !!fest, nichtVerteilt: !fest && anfahrt.preis > 0 && umlage.size === 0 && positionen.length > 0 },
  };
}

/**
 * Gliederung und Positionsnummern. Ohne Abschnitte: 1, 2, 3 … Mit Abschnitten zählen Abschnitte und Positionen davor
 * auf der ersten Ebene, Positionen im Abschnitt darunter (1.1, 1.2 …). `alle` = jede Zeile in der Reihenfolge des
 * Projekts: { typ: "abschnitt", id, nr, titel, summe } oder { typ: "position", nr, kenn, zuNr, …Rechenwerte }.
 * `kenn` = "" (zählt), "alternativ", "optional" oder "entfallen"; solche Positionen sind ohne Anfahrt gerechnet und
 * stehen in keiner Summe. Jede zählende Position in `gerechnet` bekommt ihre Nummer (`nr`).
 */
function gliederung(db, projekt, gerechnet) {
  const je = new Map(gerechnet.map((x) => [x.position.id, x]));
  const alle = [], abschnitte = [];
  let oben = 0, unter = 0, abschnitt = null;
  for (const p of projekt.positionen || []) {
    if (istAbschnitt(p)) {
      abschnitt = { typ: "abschnitt", id: p.id, nr: String(++oben), titel: p.titel || "", summe: 0 };
      unter = 0;
      alle.push(abschnitt); abschnitte.push(abschnitt);
      continue;
    }
    const nr = abschnitt ? `${abschnitt.nr}.${++unter}` : String(++oben);
    const x = je.get(p.id);
    if (x) { x.nr = nr; if (abschnitt) abschnitt.summe = r2(abschnitt.summe + x.gesamt); alle.push({ typ: "position", kenn: "", zuNr: "", ...x }); }
    else { const r = positionRechnen(db, p); alle.push({ typ: "position", nr, kenn: p.wahl || "", zuId: p.alternativZu || "", zuNr: "", position: p, ...r, menge: r.stueck }); }
  }
  const nrVon = new Map(alle.filter((z) => z.typ === "position").map((z) => [z.position.id, z.nr]));
  for (const z of alle) if (z.zuId) z.zuNr = nrVon.get(z.zuId) || "";
  return { alle, abschnitte };
}

// ---------- An- und Abfahrt ----------
const r1 = (n) => Math.round(n * 10) / 10;

/** Luftlinie zwischen zwei Punkten { lat, lon } in km (Haversine). */
export function luftlinieKm(a, b) {
  if (!a || !b) return 0;
  const rad = (g) => (zahl(g) * Math.PI) / 180;
  const dLat = rad(b.lat) - rad(a.lat), dLon = rad(b.lon) - rad(a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Straßen-km aus der Luftlinie schätzen (Umwegfaktor aus den Kalkulationswerten). */
export function strasseAusLuftlinie(db, a, b) {
  return r1(luftlinieKm(a, b) * zahl(db.werte.fahrtUmweg));
}

/** Antwort eines Adress-Dienstes lesen: Photon (GeoJSON) oder Nominatim (Liste). Liefert { lat, lon, name } oder null. */
export function ortAuswerten(json) {
  const f = json?.features?.[0];
  if (f?.geometry?.coordinates?.length === 2) {
    const [lon, lat] = f.geometry.coordinates, q = f.properties || {};
    const strasse = [q.street || (q.housenumber ? "" : q.name), q.housenumber].filter(Boolean).join(" ");
    const name = [strasse, [q.postcode, q.city || q.town || q.village || q.district].filter(Boolean).join(" ")].filter(Boolean).join(", ") || q.name || "";
    return { lat: zahl(lat), lon: zahl(lon), name };
  }
  const n = Array.isArray(json) ? json[0] : null;
  if (n && n.lat !== undefined && n.lon !== undefined) return { lat: zahl(n.lat), lon: zahl(n.lon), name: n.display_name || "" };
  return null;
}

/** Antwort eines OSRM-Routers lesen: { km, minuten } der schnellsten Route (einfache Strecke) oder null. */
export function routeAuswerten(json) {
  const r = json?.code === "Ok" ? json.routes?.[0] : null;
  if (!r || !(zahl(r.distance) > 0)) return null;
  return { km: r1(zahl(r.distance) / 1000), minuten: Math.round(zahl(r.duration) / 60) };
}

/** Die pauschalen Fahrten des Schnellpreises: Fahrten je Auftrag × Fahrzeuge × Personen aus den Kalkulationswerten. */
export function fahrtenSchnell(db) {
  return [{ art: "Montage", anzahl: zahl(db.regeln.fahrtenJeAuftrag), fahrzeuge: zahl(db.werte.fahrtFahrzeuge), personen: zahl(db.werte.fahrtPersonen) }];
}

/**
 * Kosten der An- und Abfahrt.
 * anfahrt: { km, minuten (einfache Strecke), quelle: route | luftlinie | hand, aus, fahrten: [{ art, anzahl, fahrzeuge, personen }] }
 * Je Fahrt: Hin- und Rückweg × Fahrzeuge × km-Satz (Kraftstoff und Verschleiß) und
 * Fahrzeit hin und zurück plus Rüstzeit × Fahrzeuge × Personen je Fahrzeug × Stundensatz Montage.
 * Ohne Entfernung rechnet sie mit der Richtwert-Entfernung, damit die Fahrt nicht vergessen wird.
 */
export function anfahrtRechnen(db, anfahrt) {
  const leer = { aktiv: false, km: 0, minuten: 0, quelle: "", richtwert: false, zeilen: [], kmGesamt: 0, stunden: 0, fahrtkosten: 0, lohn: 0, selbstkosten: 0, gewinn: 0, preis: 0 };
  if (!anfahrt || anfahrt.aus) return leer;
  const w = db.werte;
  let km = zahl(anfahrt.km), quelle = anfahrt.quelle || "hand", richtwert = false;
  if (km <= 0) { km = zahl(w.fahrtStandardKm); quelle = "richtwert"; richtwert = true; }
  const schnitt = zahl(w.fahrtSchnitt);
  let minuten;
  if (!richtwert && zahl(anfahrt.minuten) > 0) minuten = zahl(anfahrt.minuten) * (quelle === "route" ? 1 + pct(w.fahrtVerkehr) : 1);
  else minuten = schnitt > 0 ? (km / schnitt) * 60 : 0;
  const satz = zahl(w.stundensatzMontage);
  const zeilen = (anfahrt.fahrten || []).map((f) => {
    const anzahl = Math.max(0, zahl(f.anzahl)), fahrzeuge = Math.max(0, zahl(f.fahrzeuge)), personen = Math.max(0, zahl(f.personen));
    const kmGesamt = 2 * km * anzahl * fahrzeuge;
    const stunden = (anzahl * fahrzeuge * personen * (2 * minuten + zahl(w.fahrtRuesten))) / 60;
    const fahrtkosten = kmGesamt * zahl(w.fahrtKmPreis);
    const lohn = stunden * satz;
    return { art: f.art || "Fahrt", anzahl, fahrzeuge, personen, kmGesamt, stunden, fahrtkosten, lohn, summe: fahrtkosten + lohn };
  });
  const s = (k) => zeilen.reduce((n, z) => n + z[k], 0);
  const fahrtkosten = s("fahrtkosten"), lohn = s("lohn"), selbstkosten = fahrtkosten + lohn;
  const gewinn = (w.gewinnImStundensatz ? fahrtkosten : selbstkosten) * pct(w.gewinn);
  return { aktiv: true, km, minuten: Math.round(minuten), quelle, richtwert, zeilen, kmGesamt: s("kmGesamt"), stunden: s("stunden"), fahrtkosten: r2(fahrtkosten), lohn: r2(lohn), selbstkosten: r2(selbstkosten), gewinn: r2(gewinn), preis: r2(selbstkosten + gewinn) };
}

/** Anzahl Bänder je Tür aus der Regel „bis Höhe … mm → Anzahl“. */
export function baenderJeTuer(db, hoeheMm) {
  const regeln = [...(db.regeln.baender || [])].sort((a, b) => zahl(a.bis) - zahl(b.bis));
  for (const r of regeln) if (hoeheMm <= zahl(r.bis)) return zahl(r.anzahl);
  return regeln.length ? zahl(regeln[regeln.length - 1].anzahl) : 2;
}

/** Vorschlagswerte für ein Möbel aus den Maßen (Türen, Fachböden, Tiefe). */
export function vorschlag(db, typ, breite, hoehe) {
  if (!typ || typ.art !== "korpus") return { korpusse: 1, tueren: 0, fachboeden: 0 };
  const b = zahl(breite), h = zahl(hoehe);
  const korpusse = Math.max(1, Math.ceil(b / Math.max(1, zahl(typ.korpusMax))));
  const tueren = typ.fronten ? Math.max(1, Math.ceil(b / Math.max(1, zahl(typ.tuerMax)))) : 0;
  const jeKorpus = zahl(typ.fachbodenAbstand) > 0 ? Math.max(0, Math.floor(h / zahl(typ.fachbodenAbstand)) - 1) : 0;
  return { korpusse, tueren, fachboeden: jeKorpus * korpusse };
}

const neueZeile = (typ, ref, menge, extra = {}) => ({ typ, ref, menge: r2(menge), ...extra });

/**
 * Aus den Schnellpreis-Angaben die Kalkulationszeilen eines Möbels erzeugen.
 * eingabe: { typId, breite, hoehe, tiefe, korpusMat, frontMat, oberflaeche, oberflaecheUmfang,
 *            tueren, schubkaesten, fachboeden, grifflos, montage, planung }
 */
export function moebelZeilen(db, eingabe) {
  const typ = db.moebeltypen.find((t) => t.id === eingabe.typId);
  if (!typ) return [];
  const R = db.regeln;
  const b = zahl(eingabe.breite), h = zahl(eingabe.hoehe), t = zahl(eingabe.tiefe) || zahl(typ.tiefe);
  const zeilen = [];
  const mat = (id, menge) => { if (id && menge > 0 && findeMaterial(db, id)) zeilen.push(neueZeile("material", id, menge)); };
  const lst = (id, menge) => { if (id && menge > 0 && findeLeistung(db, id)) zeilen.push(neueZeile("leistung", id, menge)); };
  const platten = (id, flaeche) => {
    const m = findeMaterial(db, id);
    const pf = plattenFlaeche(m);
    if (!m || flaeche <= 0) return 0;
    return pf > 0 ? Math.ceil((flaeche * (1 + pct(m.verschnitt))) / pf - 1e-9) : 1;
  };

  if (typ.art === "stueck") {
    for (const v of typ.vorlage || []) (v.typ === "material" ? mat : lst)(v.ref, zahl(v.menge));
  } else if (typ.art === "platte") {
    const flaeche = (b * t) / 1e6;
    mat(eingabe.korpusMat, flaeche);
    lst(R.leistungMassiv, flaeche);
    if (eingabe.oberflaeche) lst(eingabe.oberflaeche, flaeche * zahl(R.oberflaecheSeiten));
    for (const v of typ.vorlage || []) (v.typ === "material" ? mat : lst)(v.ref, zahl(v.menge));
  } else {
    const n = Math.max(1, Math.ceil(b / Math.max(1, zahl(typ.korpusMax))));
    const kb = b / n;
    const tueren = typ.fronten ? zahl(eingabe.tueren) : 0;
    const schub = zahl(eingabe.schubkaesten);
    const boeden = zahl(eingabe.fachboeden);
    const korpusFl = (n * 2 * h * t + n * 2 * kb * t + boeden * kb * t) / 1e6;
    const rueckFl = typ.rueckwand ? (b * h) / 1e6 : 0;
    const hatFront = typ.fronten && tueren + schub > 0;
    const frontFl = hatFront ? (b * h) / 1e6 : 0;
    const frontMat = eingabe.frontMat || eingabe.korpusMat;
    // Material
    if (hatFront && frontMat === eingabe.korpusMat) mat(eingabe.korpusMat, korpusFl + frontFl);
    else { mat(eingabe.korpusMat, korpusFl); if (hatFront) mat(frontMat, frontFl); }
    mat(R.rueckwand, rueckFl);
    // Kanten: Vorderkanten Korpus und Böden, Fronten umlaufend
    const schubH = zahl(R.schubkastenHoehe);
    const tuerH = Math.max(0, h - (schub > 0 ? Math.ceil(schub / n) * schubH : 0));
    const tuerB = tueren > 0 ? b / tueren : 0;
    let kante = (n * 2 * h + (n * 2 + boeden) * kb) / 1000;
    kante += (tueren * 2 * (tuerB + tuerH) + schub * 2 * (kb + schubH)) / 1000;
    mat(findeMaterial(db, eingabe.korpusMat)?.kante || R.kante, kante); // passende Kante zur Platte, sonst Standardkante
    // Beschläge
    mat(R.band, tueren * baenderJeTuer(db, tuerH));
    mat(eingabe.grifflos ? R.tipOn : R.griff, (tueren + schub) * zahl(R.griffJeFront));
    mat(R.schubkasten, schub);
    mat(R.bodentraeger, boeden * zahl(R.bodentraegerJeBoden));
    if (typ.sockel) mat(R.sockelfuss, n * zahl(R.sockelJeKorpus));
    // Werkstatt
    const nPlatten = hatFront && frontMat === eingabe.korpusMat
      ? platten(eingabe.korpusMat, korpusFl + frontFl)
      : platten(eingabe.korpusMat, korpusFl) + (hatFront ? platten(frontMat, frontFl) : 0);
    lst(R.leistungZuschnitt, nPlatten + platten(R.rueckwand, rueckFl));
    lst(R.leistungBekanten, kante);
    lst(R.leistungBohren, n * 4 + boeden + (typ.rueckwand ? n : 0) + tueren + schub);
    lst(R.leistungKorpus, n);
    lst(R.leistungFront, tueren);
    lst(R.leistungSchubkasten, schub);
    if (eingabe.oberflaeche) {
      const fl = eingabe.oberflaecheUmfang === "alles" ? frontFl + korpusFl : frontFl || korpusFl;
      lst(eingabe.oberflaeche, fl * zahl(R.oberflaecheSeiten));
    }
    if (eingabe.montage) lst(R.leistungMontage, n);
  }
  if (eingabe.planung) lst(R.leistungPlanung, 1);
  // Die Fahrt selbst steckt nicht mehr in den Zeilen, sondern in der An- und Abfahrt des Projekts (anfahrtRechnen).
  if (eingabe.montage && typ.art !== "stueck") lst(R.leistungVerpacken, 1);
  return zeilen;
}

/**
 * Aus dem Lager für diesen Auftrag entnommene Menge eines Materials. `projekt.entnahme` hält die Mengen je Material;
 * ältere Aufträge kennen nur `entnommen: true`, dort gilt der ganze Bedarf als entnommen.
 */
export function entnommenMenge(projekt, materialId, bedarf) {
  if (!projekt?.entnommen) return 0;
  if (!projekt.entnahme) return zahl(bedarf);
  return zahl(projekt.entnahme[materialId]);
}
/** Kalkulierter Materialbedarf eines Projekts: Map materialId → { netto, brutto } (brutto = mit Verschnitt). */
export function bedarfMengen(db, projekt) {
  const map = new Map();
  for (const pos of zaehlPositionen(projekt)) {
    const stueck = stueckZahl(pos.stueck);
    for (const z of pos.zeilen || []) {
      if (z.typ !== "material") continue;
      const m = findeMaterial(db, z.ref);
      if (!m) continue;
      const e = map.get(m.id) || map.set(m.id, { netto: 0, brutto: 0 }).get(m.id);
      const n = mengeVon(z.menge) * stueck;
      e.netto += n; e.brutto += n * (1 + pct(m.verschnitt));
    }
  }
  return map;
}
/** Beauftragt und noch nicht abgeschlossen: Der Auftrag hält Lagerware für sich fest. */
export function reserviertLager(db, projekt) {
  return !!projekt && laeuft(db, projekt);
}
const klein = (x) => (x < 0.005 ? 0 : x);
/**
 * Lagerware auf die beauftragten Aufträge verteilen, damit zwei Aufträge nicht dieselbe Platte verplanen.
 * Je Auftrag und Material: `offen` (Bedarf minus schon Entnommenes), `eigen` (für diesen Auftrag bestellt und
 * geliefert; `eigenLager` = was davon im Bestand liegt), `unterwegs` (für ihn bestellt, noch nicht da), `lager` (aus dem freien Bestand zugeteilt),
 * `kommt` (deckt eine offene Lagerbestellung), `fehlt` (muss noch bestellt werden). Der freie Bestand geht der Reihe
 * nach an die Aufträge: zuerst, wer früher beauftragt wurde. Reserviert = eigenLager + lager.
 * `projekt` (optional): dieses Objekt zählt anstelle des gleichnamigen in `db.projekte` (Kopien, Entwürfe).
 * Liefert { je: Map(projektId → Map(materialId → …)), reserviert: Map(materialId → [{ projektId, menge }]),
 * unterwegs: Map(materialId → Menge aller offenen Bestellungen), lagerKommt: Map(materialId → offene Lagerbestellung,
 * die kein Auftrag braucht), lieferung(projektId, materialId) }.
 */
export function lagerZuteilung(db, projekt = null) {
  if (geteilt && geteilt.db === db && (!projekt || geteilt.projekte.has(projekt))) return geteilt.zuteilung;
  return zuteilungRechnen(db, projekt);
}
let geteilt = null;
/**
 * Eine Zuteilung für viele Aufträge: Solange `fn` läuft (synchron, nur lesend – z. B. die Liste „Zu tun“ über alle
 * laufenden Aufträge), liefert `lagerZuteilung(db, …)` für die Projekte aus `db.projekte` dieselbe, einmal gerechnete
 * Zuteilung, statt sie je Auftrag neu zu rechnen (sonst wächst die Rechenzeit mit dem Quadrat der Aufträge).
 * Kopien und Entwürfe (nicht dasselbe Objekt wie in `db.projekte`) rechnen weiter für sich.
 */
export function mitZuteilung(db, fn) {
  if (geteilt) return fn();
  geteilt = { db, projekte: new Set(db.projekte || []), zuteilung: zuteilungRechnen(db, null) };
  try { return fn(); } finally { geteilt = null; }
}
function zuteilungRechnen(db, projekt) {
  const lief = new Map(), lagerKommt = new Map(), unterwegs = new Map();
  const hol = (pid, mid) => { const k = pid + "\u0001" + mid; return lief.get(k) || lief.set(k, { bestellt: 0, geliefert: 0, unterwegs: 0 }).get(k); };
  const plus = (map, k, n) => map.set(k, (map.get(k) || 0) + n);
  for (const b of db.bestellungen || []) {
    if (b.art !== "Bestellung") continue;
    for (const z of b.zeilen || []) {
      const menge = zahl(z.menge), da = b.status === "geliefert" ? Math.max(zahl(z.geliefert), menge) : zahl(z.geliefert);
      const weg = Math.max(0, menge - da);
      if (b.projektId) { const e = hol(b.projektId, z.materialId); e.bestellt += menge; e.geliefert += da; e.unterwegs += weg; }
      else if (weg > 0) plus(lagerKommt, z.materialId, weg);
      if (weg > 0) plus(unterwegs, z.materialId, weg);
    }
  }
  for (const l of db.lieferscheine || []) if (l.status === "zugeordnet") for (const z of l.zeilen || []) if (z.projektId && !z.zeileId) hol(z.projektId, z.materialId).geliefert += zahl(z.menge);
  const lieferung = (pid, mid) => lief.get(pid + "\u0001" + mid) || { bestellt: 0, geliefert: 0, unterwegs: 0 };
  const alle = (db.projekte || []).map((p) => (projekt && p.id === projekt.id ? projekt : p)).filter((p) => reserviertLager(db, p));
  const rang = (p) => String(p.angebotInfo?.angenommen || p.erstellt || "") + "\u0001" + String(p.nr || "") + "\u0001" + String(p.id);
  alle.sort((a, b) => (rang(a) < rang(b) ? -1 : rang(a) > rang(b) ? 1 : 0));
  const pool = new Map((db.materialien || []).map((m) => [m.id, Math.max(0, zahl(m.bestand))]));
  const je = new Map(), reserviert = new Map();
  for (const p of alle) {
    const zeilen = new Map();
    for (const [mid, b] of bedarfMengen(db, p)) {
      const entnommen = Math.min(b.brutto, entnommenMenge(p, mid, b.brutto));
      const offen = klein(b.brutto - entnommen), l = lieferung(p.id, mid);
      // Für den Auftrag Geliefertes gilt als da (nie noch einmal bestellen), auch wenn der Bestand es nicht mehr
      // hergibt; reserviert und entnehmbar ist davon nur, was wirklich im Lager liegt (`eigenLager`).
      const eigen = Math.min(offen, l.geliefert), eigenLager = Math.min(eigen, pool.get(mid) || 0);
      pool.set(mid, (pool.get(mid) || 0) - eigenLager);
      const weg = Math.min(klein(offen - eigen), l.unterwegs);
      zeilen.set(mid, { bedarf: b.brutto, netto: b.netto, entnommen, offen, eigen, eigenLager, unterwegs: weg, lager: 0, kommt: 0, fehlt: klein(offen - eigen - weg), bestellt: l.bestellt, geliefert: l.geliefert });
    }
    je.set(p.id, zeilen);
  }
  for (const p of alle) for (const [mid, z] of je.get(p.id)) {
    z.lager = Math.min(z.fehlt, pool.get(mid) || 0);
    pool.set(mid, (pool.get(mid) || 0) - z.lager);
    z.fehlt = klein(z.fehlt - z.lager);
    z.kommt = Math.min(z.fehlt, lagerKommt.get(mid) || 0);
    if (z.kommt > 0) lagerKommt.set(mid, lagerKommt.get(mid) - z.kommt);
    z.fehlt = klein(z.fehlt - z.kommt);
    if (z.eigenLager + z.lager > 0.005) (reserviert.get(mid) || reserviert.set(mid, []).get(mid)).push({ projektId: p.id, menge: r2(z.eigenLager + z.lager) });
  }
  return { je, reserviert, unterwegs, lagerKommt, lieferung };
}
/** Für alle Aufträge zusammen reservierte Menge eines Materials. */
export const reserviertMenge = (zuteilung, materialId) => r2((zuteilung.reserviert.get(materialId) || []).reduce((s, x) => s + x.menge, 0));

/**
 * Materialbedarf eines Projekts: je Material summiert, mit Verschnitt, Platten auf ganze Stück.
 * `ausLager` = liegt für diesen Auftrag im Lager (reserviert, sobald beauftragt; davor der freie Bestand),
 * `bestellen` = fehlt noch: weder entnommen noch im Lager noch bestellt (siehe lagerZuteilung).
 */
export function materialBedarf(db, projekt, zuteilung = lagerZuteilung(db, projekt)) {
  const fest = zuteilung.je.get(projekt.id);
  return [...bedarfMengen(db, projekt).entries()].map(([id, b]) => {
    const m = findeMaterial(db, id);
    const brutto = b.brutto, pf = plattenFlaeche(m), bestand = zahl(m.bestand);
    let z = fest?.get(id);
    if (!z) {
      // noch nicht beauftragt (oder abgeschlossen): Es gilt, was die laufenden Aufträge übrig lassen
      const entnommen = Math.min(brutto, entnommenMenge(projekt, id, brutto)), offen = klein(brutto - entnommen);
      const l = zuteilung.lieferung(projekt.id, id), weg = Math.min(offen, l.unterwegs);
      const frei = Math.max(0, bestand - reserviertMenge(zuteilung, id));
      const lager = Math.min(klein(offen - weg), frei);
      z = { entnommen, offen, eigen: 0, eigenLager: 0, lager, unterwegs: weg, kommt: 0, fehlt: klein(offen - weg - lager) };
    }
    // Was für diesen Auftrag schon aus dem Lager gebucht ist, fehlt im Bestand, ist aber da: nicht noch einmal bestellen.
    let bestellen, platten = null;
    if (pf > 0) {
      platten = Math.ceil(z.fehlt / pf - 1e-9) + 0;
      bestellen = r2(platten * pf);
    } else bestellen = m.einheit === "Stk" || m.einheit === "Set" ? Math.ceil(z.fehlt - 1e-9) + 0 : Math.ceil(z.fehlt * 10 - 1e-9) / 10 + 0;
    return { material: m, netto: r2(b.netto), bedarf: r2(brutto), bestand, entnommen: r2(z.entnommen), ausLager: r2(z.eigenLager + z.lager), unterwegs: r2(z.unterwegs + z.kommt), bestellen, platten, wert: r2(bestellen * zahl(m.preis)) };
  }).sort((a, b) => a.material.name.localeCompare(b.material.name, "de"));
}

/** Zahlen und Beträge deutsch formatieren. */
export const euro = (n) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(zahl(n));
export const euro0 = (n) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(zahl(n));
export const fmt = (n, stellen = 2) => new Intl.NumberFormat("de-DE", { minimumFractionDigits: 0, maximumFractionDigits: stellen }).format(zahl(n));
