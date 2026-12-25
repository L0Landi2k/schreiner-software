// Rechenkern der Schreiner-Plattform.
// Reine Funktionen ohne Oberfläche: Jeder Preis wird aus den zentralen Werten
// (Sätze, Zuschläge, Leistungen, Materialpreise) abgeleitet. Hier steht keine einzige Zahl,
// die ein Betrieb pflegen müsste – die Startwerte liegen in standard.js und sind in der App änderbar.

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
  const menge = zahl(zeile.menge);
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
  const w = db.werte;
  const lohn = zahl(zeile.stunden) * zahl(w.stundensatz) * (menge || 1);
  const material = zahl(zeile.betrag) * (1 + pct(w.materialzuschlag)) * (menge || 1);
  return { ...leer, name: zeile.name || "Freie Zeile", einheit: zeile.einheit || "psch", lohn, material, minuten: zahl(zeile.stunden) * 60 * (menge || 1), summe: lohn + material };
}

export function runden(db, betrag) {
  const schritt = zahl(db.werte.rundung);
  if (schritt <= 0) return r2(betrag);
  return Math.ceil((betrag - 0.005) / schritt) * schritt;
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
  const stueck = Math.max(1, zahl(pos.stueck) || 1);
  const manuell = pos.preisManuell !== null && pos.preisManuell !== undefined && pos.preisManuell !== "";
  const anteil = manuell ? 0 : zahl(umlage);
  const berechnet = runden(db, selbstkosten + gewinn + anteil);
  const einzel = manuell ? zahl(pos.preisManuell) : berechnet;
  return { zeilen, material, kleinmaterial, lohn, fremd, minuten, stunden: minuten / 60, selbstkosten, gewinn, umlage: anteil, berechnet, manuell, einzel, stueck, gesamt: r2(einzel * stueck), stundenGesamt: (minuten / 60) * stueck };
}

/**
 * Ein ganzes Projekt (Kommission) ausrechnen. Die An- und Abfahrt (projekt.anfahrt) ist keine eigene
 * Angebotsposition: Ihr Preis wird anteilig nach Positionswert auf die berechneten Positionen umgelegt.
 * Ausgenommen sind Positionen mit Preis von Hand und Nachträge. Nach dem Auftrag gilt die beim Auftrag
 * festgehaltene Umlage (auftragStand.umlage), damit sich beauftragte Preise nicht still verschieben.
 */
export function projektRechnen(db, projekt) {
  const anfahrt = anfahrtRechnen(db, projekt.anfahrt);
  const roh = (projekt.positionen || []).map((p) => ({ p, r: positionRechnen(db, p) }));
  const fest = projekt.auftragStand ? projekt.auftragStand.umlage || {} : null;
  const umlage = new Map();
  if (fest) {
    for (const { p } of roh) if (zahl(fest[p.id])) umlage.set(p.id, zahl(fest[p.id]));
  } else if (anfahrt.preis > 0) {
    const empfaenger = roh.filter(({ p, r }) => !r.manuell && !p.nachtrag && r.berechnet > 0);
    const basis = empfaenger.reduce((s, { r }) => s + r.berechnet * r.stueck, 0);
    for (const { p, r } of empfaenger) umlage.set(p.id, (anfahrt.preis * ((r.berechnet * r.stueck) / basis)) / r.stueck);
  }
  const positionen = roh.map(({ p, r }) => ({ position: p, ...(umlage.has(p.id) ? positionRechnen(db, p, umlage.get(p.id)) : r) }));
  const summe = positionen.reduce((s, p) => s + p.gesamt, 0);
  const rabatt = r2(summe * Math.min(1, Math.max(0, pct(projekt.rabatt))));
  const netto = r2(summe - rabatt);
  const mwst = r2(netto * pct(db.werte.mwst));
  const k = (f) => positionen.reduce((s, p) => s + p[f] * p.stueck, 0);
  const verteilt = r2(k("umlage"));
  return {
    positionen, summe: r2(summe), rabatt, netto, mwst, brutto: r2(netto + mwst), stunden: k("stunden"), material: k("material"), lohn: k("lohn"), fremd: k("fremd"), selbstkosten: k("selbstkosten"),
    anfahrt: { ...anfahrt, verteilt, festgeschrieben: !!fest, nichtVerteilt: !fest && anfahrt.preis > 0 && verteilt === 0 && positionen.length > 0 },
  };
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

/** Materialbedarf eines Projekts: je Material summiert, mit Verschnitt, Platten auf ganze Stück. */
/**
 * Aus dem Lager für diesen Auftrag entnommene Menge eines Materials. `projekt.entnahme` hält die Mengen je Material;
 * ältere Aufträge kennen nur `entnommen: true`, dort gilt der ganze Bedarf als entnommen.
 */
export function entnommenMenge(projekt, materialId, bedarf) {
  if (!projekt?.entnommen) return 0;
  if (!projekt.entnahme) return zahl(bedarf);
  return zahl(projekt.entnahme[materialId]);
}
export function materialBedarf(db, projekt) {
  const map = new Map();
  for (const pos of projekt.positionen || []) {
    const stueck = Math.max(1, zahl(pos.stueck) || 1);
    for (const z of pos.zeilen || []) {
      if (z.typ !== "material") continue;
      const m = findeMaterial(db, z.ref);
      if (!m) continue;
      map.set(m.id, (map.get(m.id) || 0) + zahl(z.menge) * stueck);
    }
  }
  return [...map.entries()].map(([id, netto]) => {
    const m = findeMaterial(db, id);
    const brutto = netto * (1 + pct(m.verschnitt));
    const pf = plattenFlaeche(m);
    const bestand = zahl(m.bestand);
    // Was für diesen Auftrag schon aus dem Lager gebucht ist, fehlt im Bestand, ist aber da: nicht noch einmal bestellen.
    const entnommen = r2(Math.min(brutto, entnommenMenge(projekt, id, brutto)));
    const rest = brutto - entnommen < 0.005 ? 0 : brutto - entnommen; // Rundungsreste zählen nicht als Bedarf
    let bestellen, platten = null;
    if (pf > 0) {
      const fehl = Math.max(0, rest - bestand);
      platten = Math.ceil(fehl / pf - 1e-9) + 0;
      bestellen = r2(platten * pf);
    } else {
      const fehl = Math.max(0, rest - bestand);
      bestellen = m.einheit === "Stk" || m.einheit === "Set" ? Math.ceil(fehl - 1e-9) + 0 : Math.ceil(fehl * 10 - 1e-9) / 10 + 0;
    }
    return { material: m, netto: r2(netto), bedarf: r2(brutto), bestand, entnommen, ausLager: r2(Math.min(bestand, rest)), bestellen, platten, wert: r2(bestellen * zahl(m.preis)) };
  }).sort((a, b) => a.material.name.localeCompare(b.material.name, "de"));
}

/** Zahlen und Beträge deutsch formatieren. */
export const euro = (n) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(zahl(n));
export const euro0 = (n) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(zahl(n));
export const fmt = (n, stellen = 2) => new Intl.NumberFormat("de-DE", { minimumFractionDigits: 0, maximumFractionDigits: stellen }).format(zahl(n));
