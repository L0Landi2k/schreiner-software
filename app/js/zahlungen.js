// Zahlungen, offene Posten, Mahnwesen und Rechnungsausgangsbuch.
// Reine Funktionen ohne Oberfläche (Tests: app/tests/zahlungen.test.mjs). Die Rechnung selbst bleibt unverändert
// (Snapshot, siehe belege.js); nachträglich kommen nur dazu:
//   rechnung.zahlungen[]  { id, datum, betrag, art, notiz, wer, zeit }   gelöscht wird mit Vermerk { id, geloescht, geloeschtVon }
//   rechnung.mahnungen[]  { id, stufe, name, datum, frist, gebuehr, offen, text, wer, zeit }
//   rechnung.mahnsperre   { grund, wer, zeit } oder leer;  kunde.mahnsperre = Grund (Text) oder leer
// `bezahltAm` folgt aus den Zahlungen (bezahltAmVon); Rechnungen von früher mit `bezahltAm` ohne Zahlungen gelten als
// ganz bezahlt. Alle Zahlen (Fristen, Gebühren, Skonto, Toleranz) kommen aus db.regeln.zahlung / db.regeln.mahnung.

const zahl = (x) => { const n = typeof x === "number" ? x : parseFloat(String(x ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
/** In Cent rechnen, kaufmännisch gerundet. */
const cent = (x) => { const n = zahl(x); return Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-7); };
const r2 = (x) => cent(x) / 100;
const sauber = (v) => (v === undefined || v === null ? "" : String(v).trim());
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const tagPlus = (iso, tage) => { const d = new Date(String(iso).slice(0, 10) + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + Math.round(zahl(tage))); return d.toISOString().slice(0, 10); };
/** Ganze Tage von a bis b (b − a). */
export const tageZwischen = (a, b) => (ISO.test(String(a).slice(0, 10)) && ISO.test(String(b).slice(0, 10)) ? Math.round((Date.parse(String(b).slice(0, 10) + "T12:00:00Z") - Date.parse(String(a).slice(0, 10) + "T12:00:00Z")) / 864e5) : 0);
const tagDeutsch = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join(".") : "");
const euroDe = (n) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(zahl(n));

export const SKONTO = "Skonto"; // Zahlungsart, die als Nachlass und nicht als Geldeingang zählt

// ---------- Startwerte (Platzhalter, in der App unter Einstellungen › Zahlungen änderbar) ----------
export function zahlungStandard() {
  return {
    arten: ["Überweisung", "Bar", "Karte", SKONTO, "Sonstiges"],
    toleranz: 0.02, // bis zu diesem Restbetrag in € gilt eine Rechnung als ausgeglichen (Rundung)
    skontoProzent: 0, // 0 = kein Skonto; gilt für neue Rechnungen und steht dann an der Rechnung
    skontoTage: 10, // Skontofrist ab Rechnungsdatum
  };
}
export function mahnungStandard() {
  const S = (id, name, nachTagen, fristTage, gebuehr, baustein, text) => ({ id, name, nachTagen, fristTage, gebuehr, baustein, text });
  return {
    // nachTagen: erste Stufe = Tage nach Fälligkeit, weitere Stufen = Tage nach Ablauf der zuletzt gesetzten Frist
    stufen: [
      S("erinnerung", "Zahlungserinnerung", 7, 7, 0, "tb-mahnung-1", "sicher ist es Ihrer Aufmerksamkeit entgangen: Unsere Rechnung {rechnung} vom {rechnungDatum} war am {faellig} fällig. Wir bitten Sie, den offenen Betrag von {offen} bis zum {frist} zu überweisen.\n\nSollten Sie inzwischen gezahlt haben, betrachten Sie dieses Schreiben bitte als gegenstandslos."),
      S("mahnung1", "1. Mahnung", 3, 7, 0, "tb-mahnung-2", "leider konnten wir zu unserer Rechnung {rechnung} vom {rechnungDatum} trotz unserer Zahlungserinnerung noch keinen Zahlungseingang feststellen. Wir bitten Sie, den offenen Betrag von {offen} nun bis spätestens {frist} zu überweisen."),
      S("mahnung2", "2. Mahnung", 3, 5, 5, "tb-mahnung-3", "unsere Rechnung {rechnung} vom {rechnungDatum} ist trotz Erinnerung und Mahnung weiterhin offen. Wir fordern Sie auf, den offenen Betrag von {offen} einschließlich der Mahngebühr bis spätestens {frist} zu überweisen. Nach Ablauf dieser Frist müssen wir die Forderung ohne weitere Ankündigung in fremde Hände geben."),
    ],
    verzugAb: 2, // ab dieser Stufe steht der Hinweis auf Verzugszinsen im Schreiben (0 = nie)
    verzug: "Sie befinden sich mit der Zahlung in Verzug. Wir behalten uns vor, Verzugszinsen in gesetzlicher Höhe (§ 288 BGB) zu berechnen.",
  };
}
/** Startwert „E-Rechnung je Kundenart“ (Einstellungen › Zahlungen › E-Rechnung). */
export function erechnungStandard() {
  return { geschaeft: "zugferd", privat: "aus" }; // aus | zugferd | xrechnung
}
const zRegeln = (regeln) => ({ ...zahlungStandard(), ...(regeln?.zahlung || {}) });
const mRegeln = (regeln) => { const m = { ...mahnungStandard(), ...(regeln?.mahnung || {}) }; if (!Array.isArray(m.stufen)) m.stufen = []; return m; };
export const zahlungsarten = (regeln) => { const a = zRegeln(regeln).arten; return (Array.isArray(a) ? a : []).map(sauber).filter(Boolean); };
export const mahnstufen = (regeln) => mRegeln(regeln).stufen.filter((s) => s && sauber(s.name));

// ---------- Stand einer Rechnung ----------
const lebt = (x) => x && typeof x === "object" && !x.geloescht;
const nachZeit = (a, b) => String(a.datum || "").localeCompare(String(b.datum || "")) || String(a.zeit || "").localeCompare(String(b.zeit || "")) || String(a.id).localeCompare(String(b.id));
/** Gebuchte Zahlungen (ohne gelöschte), älteste zuerst. */
export const zahlungenVon = (r) => (Array.isArray(r?.zahlungen) ? r.zahlungen.filter(lebt) : []).sort(nachZeit);
/** Mahnungen in ihrer Reihenfolge. */
export const mahnungenVon = (r) => (Array.isArray(r?.mahnungen) ? r.mahnungen.filter(lebt) : []).sort((a, b) => zahl(a.stufe) - zahl(b.stufe) || nachZeit(a, b));
/** Rechnung von früher: „bezahlt am“ ohne einzelne Zahlungen = ganz bezahlt. */
export const altBezahlt = (r) => !!sauber(r?.bezahltAm) && !(Array.isArray(r?.zahlungen) && r.zahlungen.length);
export const zaehlt = (r) => !!r && r.art !== "Stornorechnung" && !r.storniert;

/**
 * Wo eine Rechnung steht. `kunde` = aktueller Kundendatensatz (für die Mahnsperre je Kunde), darf fehlen.
 * Liefert { zaehlt, brutto, gezahlt (Geldeingang), skonto, gebuehren, forderung, offen, ausgeglichen, bezahltAm,
 *           guthaben (Zahlungen auf eine stornierte Rechnung), status, faelligAm, tageUeber, mahnstufe, letzteMahnung,
 *           sperre (Grund oder ""), teil }.
 */
export function rechnungStand(r, regeln, heute, kunde = null) {
  const zr = zRegeln(regeln), tol = Math.max(0, zahl(zr.toleranz));
  const zl = zahlungenVon(r), ml = mahnungenVon(r), alt = altBezahlt(r);
  const brutto = r2(r?.brutto);
  let gezahltC = 0, skontoC = 0;
  for (const z of zl) { if (z.art === SKONTO) skontoC += cent(z.betrag); else gezahltC += cent(z.betrag); }
  if (alt) gezahltC = cent(brutto);
  const gebuehren = r2(ml.reduce((s, m) => s + cent(m.gebuehr), 0) / 100);
  const gilt = zaehlt(r);
  const forderung = gilt ? r2(brutto + gebuehren) : 0;
  const offen = gilt ? r2((cent(forderung) - gezahltC - skontoC) / 100) : 0;
  const ausgeglichen = !gilt || alt || offen <= tol + 1e-9;
  const letzte = zl.length ? zl.reduce((m, z) => (String(z.datum) > String(m.datum) ? z : m)) : null;
  const bezahltAm = !gilt ? "" : alt ? sauber(r.bezahltAm) : ausgeglichen && letzte ? letzte.datum : "";
  const faelligAm = sauber(r?.faelligAm);
  const tageUeber = gilt && !ausgeglichen && faelligAm && heute ? Math.max(0, tageZwischen(faelligAm, heute)) : 0;
  const letzteMahnung = ml.length ? ml[ml.length - 1] : null;
  const sperre = sauber(r?.mahnsperre?.grund) || (r?.mahnsperre ? "Mahnsperre" : "") || (sauber(kunde?.mahnsperre) ? "Kunde: " + sauber(kunde.mahnsperre) : "");
  const status = r?.art === "Stornorechnung" ? "Storno" : r?.storniert ? "storniert" : ausgeglichen ? "bezahlt" : tageUeber > 0 ? "überfällig" : "offen";
  return {
    zaehlt: gilt, brutto, gezahlt: gezahltC / 100, skonto: skontoC / 100, gebuehren, forderung, offen: ausgeglichen ? 0 : offen, rest: offen, ausgeglichen, bezahltAm,
    guthaben: !gilt && r?.storniert ? r2((gezahltC) / 100) : offen < -tol ? r2(-offen) : 0,
    status, faelligAm, tageUeber, mahnstufe: letzteMahnung ? zahl(letzteMahnung.stufe) : 0, letzteMahnung, sperre, teil: !ausgeglichen && gezahltC + skontoC > 0,
  };
}
/** `bezahltAm`, wie es aus den Zahlungen folgt (Rechnungen ohne Zahlungsliste behalten ihren Wert). */
export function bezahltAmVon(r, regeln) {
  if (!(Array.isArray(r?.zahlungen) && r.zahlungen.length)) return sauber(r?.bezahltAm);
  return rechnungStand(r, regeln, "").bezahltAm;
}
/** Nach Buchen, Löschen oder Abgleich: `bezahltAm` aller Rechnungen mit Zahlungsliste nachziehen. Liefert die Anzahl Änderungen. */
export function bezahltNachziehen(db) {
  let n = 0;
  for (const r of db?.rechnungen || []) {
    if (!(Array.isArray(r.zahlungen) && r.zahlungen.length)) continue;
    const soll = bezahltAmVon(r, db.regeln);
    if (sauber(r.bezahltAm) !== soll) { r.bezahltAm = soll; n++; }
  }
  return n;
}

// ---------- Zahlung buchen ----------
/** Prüft eine neue Zahlung. Liefert die Meldung oder "". */
export function zahlungFehler(r, z, regeln, heute) {
  const s = rechnungStand(r, regeln, heute), tol = zahl(zRegeln(regeln).toleranz);
  if (!s.zaehlt) return "Auf eine stornierte Rechnung wird nichts gebucht.";
  if (s.ausgeglichen) return "Diese Rechnung ist schon ausgeglichen.";
  if (!(zahl(z?.betrag) > 0)) return "Bitte einen Betrag über 0 eintragen.";
  if (!ISO.test(sauber(z?.datum))) return "Bitte das Datum der Zahlung eintragen.";
  if (r?.datum && z.datum < r.datum) return `Das Datum liegt vor dem Rechnungsdatum (${tagDeutsch(r.datum)}).`;
  if (heute && z.datum > heute) return "Das Datum liegt in der Zukunft.";
  if (cent(z.betrag) > cent(s.offen) + cent(tol)) return `Der Betrag ist höher als der offene Betrag (${euroDe(s.offen)}).`;
  return "";
}
/** Zahlung als Datensatz. k: { id, datum, betrag, art, notiz, wer, zeit } */
export function zahlungBauen(k) {
  return { id: k.id, datum: sauber(k.datum), betrag: r2(k.betrag), art: sauber(k.art) || "Überweisung", notiz: sauber(k.notiz), wer: sauber(k.wer), zeit: sauber(k.zeit) };
}
/** Zahlung an die Rechnung hängen und `bezahltAm` nachziehen. Eine frühere „bezahlt am“-Angabe ohne Liste bleibt unberührt. */
export function zahlungBuchen(r, z, regeln) {
  r.zahlungen = [...(Array.isArray(r.zahlungen) ? r.zahlungen : []), z];
  r.bezahltAm = bezahltAmVon(r, regeln);
  return r;
}
/** Zahlung löschen: Der Eintrag bleibt als Vermerk, damit das Löschen auf jedem Gerät ankommt. */
export function zahlungLoeschen(r, zahlungId, { wer = "", zeit }, regeln) {
  r.zahlungen = (r.zahlungen || []).map((z) => (z.id === zahlungId && !z.geloescht ? { id: z.id, geloescht: zeit, geloeschtVon: wer } : z));
  r.bezahltAm = bezahltAmVon(r, regeln);
  return r;
}
/** „Bezahlt“ einer Rechnung von früher (ohne Zahlungsliste) zurücknehmen: als gelöschte Zahlung vermerken. */
export function altZuruecknehmen(r, { wer = "", zeit }) {
  if (!altBezahlt(r)) return r;
  r.zahlungen = [{ id: "alt", geloescht: zeit, geloeschtVon: wer }];
  r.bezahltAm = "";
  return r;
}
/**
 * Darf der Rest als Skonto ausgebucht werden? Satz und Frist stehen an der Rechnung (`r.skonto`), sonst gelten die
 * Regeln. Bedingung: es ist schon Geld eingegangen, die letzte Zahlung liegt in der Frist, der Rest ist höchstens
 * der Skontobetrag und es wurde noch nicht gemahnt. Liefert { betrag, prozent, bis } oder null.
 */
export function skontoMoeglich(r, regeln, heute) {
  const zr = zRegeln(regeln), s = rechnungStand(r, regeln, heute);
  const prozent = zahl(r?.skonto?.prozent ?? zr.skontoProzent), tage = zahl(r?.skonto?.tage ?? zr.skontoTage);
  if (!(prozent > 0) || !s.zaehlt || s.ausgeglichen || !(s.gezahlt > 0) || s.gebuehren > 0 || s.skonto > 0 || !r?.datum) return null;
  const bis = tagPlus(r.datum, tage);
  const letzte = zahlungenVon(r).filter((z) => z.art !== SKONTO).reduce((m, z) => (String(z.datum) > m ? String(z.datum) : m), "");
  if (!letzte || letzte > bis) return null;
  const max = r2((s.brutto * prozent) / 100);
  if (cent(s.offen) > cent(max) + cent(zr.toleranz)) return null;
  return { betrag: s.offen, prozent, bis };
}
/** Skonto-Bedingung für neue Rechnungen aus den Regeln ({ prozent, tage } oder null). */
export function skontoFuerRechnung(regeln) {
  const zr = zRegeln(regeln);
  return zahl(zr.skontoProzent) > 0 ? { prozent: zahl(zr.skontoProzent), tage: Math.max(0, Math.round(zahl(zr.skontoTage))) } : null;
}
/** Satz für die Rechnung: „Bei Zahlung bis zum … gewähren wir 2 % Skonto (… €).“ oder "". */
export function skontoZeile(r) {
  if (!(zahl(r?.skonto?.prozent) > 0) || !zaehlt({ ...r, storniert: false }) || !r.datum) return "";
  const betrag = r2((zahl(r.brutto) * zahl(r.skonto.prozent)) / 100);
  return `Bei Zahlung bis zum ${tagDeutsch(tagPlus(r.datum, r.skonto.tage))} gewähren wir ${String(zahl(r.skonto.prozent)).replace(".", ",")} % Skonto (${euroDe(betrag)}).`;
}

// ---------- Mahnwesen ----------
/**
 * Nächste Mahnstufe einer Rechnung: { stufe (1 …), id, name, ab (ab diesem Tag fällig), faellig, frist (Vorschlag),
 * gebuehr, baustein } oder null, wenn nichts mehr offen ist oder die letzte Stufe erreicht wurde.
 */
export function mahnVorschlag(r, regeln, heute, kunde = null) {
  const s = rechnungStand(r, regeln, heute, kunde);
  if (!s.zaehlt || s.ausgeglichen || !s.faelligAm) return null;
  const stufen = mahnstufen(regeln), n = s.mahnstufe;
  const st = stufen[n];
  if (!st) return null;
  const basis = n === 0 ? s.faelligAm : sauber(s.letzteMahnung?.frist) || sauber(s.letzteMahnung?.datum) || s.faelligAm;
  const ab = tagPlus(basis, st.nachTagen);
  return { stufe: n + 1, id: st.id, name: st.name, ab, faellig: !!heute && heute > ab && !s.sperre, gesperrt: s.sperre, frist: heute ? tagPlus(heute, st.fristTage) : "", gebuehr: r2(st.gebuehr), baustein: sauber(st.baustein), letzte: n + 1 >= stufen.length };
}
/** Platzhalter im Text des Mahnschreibens füllen. */
export function mahnText(vorlage, w) {
  return sauber(vorlage).replace(/\{(rechnung|rechnungDatum|faellig|offen|frist|gebuehr|stufe)\}/g, (_, k) => sauber(w[k]));
}
/**
 * Mahnung als Datensatz (mit dem Text, wie er im Schreiben steht, und dem Betrag, der danach offen ist).
 * k: { id, heute, frist, gebuehr, wer, zeit }. Liefert null, wenn nichts zu mahnen ist.
 */
export function mahnungBauen(r, regeln, k, kunde = null) {
  const v = mahnVorschlag(r, regeln, k.heute, kunde);
  if (!v) return null;
  const st = mahnstufen(regeln)[v.stufe - 1], m = mRegeln(regeln);
  const gebuehr = r2(k.gebuehr ?? v.gebuehr), frist = sauber(k.frist) || v.frist;
  const offen = r2(rechnungStand(r, regeln, k.heute).offen + gebuehr);
  const werte = { rechnung: r.nr, rechnungDatum: tagDeutsch(r.datum), faellig: tagDeutsch(r.faelligAm), offen: euroDe(offen), frist: tagDeutsch(frist), gebuehr: gebuehr ? euroDe(gebuehr) : "", stufe: st.name };
  const verzug = zahl(m.verzugAb) > 0 && v.stufe >= zahl(m.verzugAb) ? sauber(m.verzug) : "";
  return { id: k.id, stufe: v.stufe, name: st.name, datum: k.heute, frist, gebuehr, offen, text: mahnText(st.text, werte), verzug, baustein: v.baustein, wer: sauber(k.wer), zeit: sauber(k.zeit) };
}
/** Mahnung an der Rechnung vermerken (die Gebühr erhöht ab jetzt den offenen Betrag). */
export function mahnungVermerken(r, m) {
  if ((r.mahnungen || []).some((x) => x.id === m.id || (lebt(x) && zahl(x.stufe) === zahl(m.stufe)))) return false;
  r.mahnungen = [...(Array.isArray(r.mahnungen) ? r.mahnungen : []), m];
  return true;
}
/**
 * Was im Mahnschreiben steht: Zeilen der Aufstellung (Rechnungsbetrag, Zahlungen, Gebühren) und der offene Betrag.
 * `m` = Mahnung (vermerkt oder Entwurf aus mahnungBauen). Gerechnet wird mit dem Stand vom Tag der Mahnung.
 */
export function mahnSicht(r, m) {
  const zeilen = [{ text: `${r.art} ${r.nr} vom ${tagDeutsch(r.datum)}, fällig am ${tagDeutsch(r.faelligAm)}`, betrag: r2(r.brutto) }];
  for (const z of zahlungenVon(r)) if (String(z.datum) <= String(m.datum)) zeilen.push({ text: `abzgl. ${z.art === SKONTO ? "Skonto" : "Zahlung"} vom ${tagDeutsch(z.datum)}`, betrag: -r2(z.betrag) });
  for (const x of mahnungenVon(r)) if (zahl(x.stufe) < zahl(m.stufe) && zahl(x.gebuehr)) zeilen.push({ text: `Mahngebühr ${x.name} vom ${tagDeutsch(x.datum)}`, betrag: r2(x.gebuehr) });
  if (zahl(m.gebuehr)) zeilen.push({ text: `Mahngebühr ${m.name}`, betrag: r2(m.gebuehr) });
  return { zeilen, offen: r2(zeilen.reduce((s, z) => s + cent(z.betrag), 0) / 100), titel: `${m.name} zu Rechnung ${r.nr}` };
}

// ---------- Offene Posten ----------
const kundeName = (k) => sauber(k?.firma) || sauber(k?.name) || "ohne Kunde";
export const OP_FILTER = [["alle", "Alle"], ["faellig", "Fällig"], ["ueberfaellig", "Überfällig"], ["gemahnt", "Gemahnt"]];
/**
 * Alle nicht ausgeglichenen Rechnungen. filter: alle | faellig (Fälligkeit erreicht) | ueberfaellig | gemahnt;
 * sort: faellig (älteste zuerst) | offen (größter Betrag zuerst) | kunde | nr.
 */
export function offenePosten(db, heute, { filter = "alle", sort = "faellig" } = {}) {
  const kunden = new Map((db.kunden || []).map((k) => [k.id, k]));
  let liste = [];
  for (const r of db.rechnungen || []) {
    const k = kunden.get(r.kunde?.id) || null, s = rechnungStand(r, db.regeln, heute, k);
    if (!s.zaehlt || s.ausgeglichen) continue;
    liste.push({ id: r.id, r, nr: r.nr, art: r.art, kunde: kundeName(r.kunde), kundeId: r.kunde?.id || "", projektId: r.projektId || "", projektNr: sauber(r.projektNr), betreff: sauber(r.betreff), datum: r.datum, faelligAm: s.faelligAm, tageUeber: s.tageUeber, brutto: s.brutto, gezahlt: r2(s.gezahlt + s.skonto), gebuehren: s.gebuehren, offen: s.offen, mahnstufe: s.mahnstufe, mahnName: s.letzteMahnung?.name || "", gemahntAm: s.letzteMahnung?.datum || "", frist: s.letzteMahnung?.frist || "", sperre: s.sperre, vorschlag: mahnVorschlag(r, db.regeln, heute, k) });
  }
  if (filter === "faellig") liste = liste.filter((x) => x.faelligAm && x.faelligAm <= heute);
  else if (filter === "ueberfaellig") liste = liste.filter((x) => x.tageUeber > 0);
  else if (filter === "gemahnt") liste = liste.filter((x) => x.mahnstufe > 0);
  const nr = (a, b) => String(a.nr).localeCompare(String(b.nr), "de", { numeric: true });
  const vgl = { faellig: (a, b) => String(a.faelligAm).localeCompare(String(b.faelligAm)) || nr(a, b), offen: (a, b) => b.offen - a.offen || nr(a, b), kunde: (a, b) => a.kunde.localeCompare(b.kunde, "de") || nr(a, b), nr }[sort] || nr;
  return liste.sort(vgl);
}
/** Summen über eine Liste offener Posten. */
export function opSummen(liste) {
  const ueber = liste.filter((x) => x.tageUeber > 0);
  const summe = (l) => r2(l.reduce((s, x) => s + cent(x.offen), 0) / 100);
  return { anzahl: liste.length, offen: summe(liste), anzahlUeber: ueber.length, ueberfaellig: summe(ueber), mahnen: liste.filter((x) => x.vorschlag?.faellig).length };
}

// ---------- Rechnungsausgangsbuch ----------
/** Zeitraum aus „2026-12“ (Monat), „2026-Q4“ (Quartal), „2026“ (Jahr) → { von, bis } (leer = alles). */
export function zeitraumVon(wert) {
  const t = sauber(wert);
  const ende = (j, m) => `${j}-${String(m).padStart(2, "0")}-${String(new Date(Date.UTC(j, m, 0)).getUTCDate()).padStart(2, "0")}`;
  let m = t.match(/^(\d{4})-(\d{2})$/);
  if (m) return { von: `${t}-01`, bis: ende(+m[1], +m[2]) };
  m = t.match(/^(\d{4})-Q([1-4])$/);
  if (m) { const m1 = (+m[2] - 1) * 3 + 1; return { von: `${m[1]}-${String(m1).padStart(2, "0")}-01`, bis: ende(+m[1], m1 + 2) }; }
  m = t.match(/^(\d{4})$/);
  if (m) return { von: `${t}-01-01`, bis: `${t}-12-31` };
  return { von: "", bis: "" };
}
/**
 * Alle Rechnungen und Stornos nach Nummer mit Netto, USt, Brutto, „bezahlt am“ und offenem Betrag.
 * Eine stornierte Rechnung und ihr Storno stehen beide im Buch und heben sich in den Summen auf.
 */
export function ausgangsbuch(db, { von = "", bis = "" } = {}, heute = "") {
  const zeilen = [];
  for (const r of db.rechnungen || []) {
    if (!r.datum || (von && r.datum < von) || (bis && r.datum > bis)) continue;
    const s = rechnungStand(r, db.regeln, heute);
    zeilen.push({ id: r.id, r, nr: r.nr, art: r.art, datum: r.datum, kunde: kundeName(r.kunde), projektNr: sauber(r.projektNr), netto: r2(r.restNetto ?? r.netto), ust: r2(r.mwst), satz: zahl(r.mwstSatz), brutto: r2(r.brutto), bezahltAm: s.bezahltAm, offen: s.zaehlt && !s.ausgeglichen ? s.offen : 0, storniert: !!r.storniert, stornoVon: sauber(r.stornoVon), status: s.status });
  }
  zeilen.sort((a, b) => String(a.nr).localeCompare(String(b.nr), "de", { numeric: true }));
  const su = (f) => r2(zeilen.reduce((s, z) => s + cent(z[f]), 0) / 100);
  return { zeilen, summen: { anzahl: zeilen.length, netto: su("netto"), ust: su("ust"), brutto: su("brutto"), offen: su("offen") }, von, bis };
}

// ---------- CSV (Semikolon, Dezimalkomma; für Excel) ----------
const zelle = (v) => {
  if (typeof v === "number") return v.toFixed(2).replace(".", ",");
  let t = sauber(v);
  if (/^[=+@\t\r-]/.test(t)) t = "'" + t; // Excel soll Text nie als Formel lesen
  return /[";\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
};
export const csvText = (zeilen) => zeilen.map((z) => z.map(zelle).join(";")).join("\r\n") + "\r\n";
export function opCsv(liste, heute = "") {
  const kopf = ["Rechnung", "Art", "Kunde", "Projekt", "Rechnungsdatum", "Fällig am", "Tage überfällig", "Rechnungsbetrag", "Bezahlt", "Mahngebühren", "Offen", "Mahnstufe", "Gemahnt am", "Mahnsperre"];
  const s = opSummen(liste);
  return csvText([kopf, ...liste.map((x) => [x.nr, x.art, x.kunde, [x.projektNr, x.betreff].filter(Boolean).join(" "), tagDeutsch(x.datum), tagDeutsch(x.faelligAm), String(x.tageUeber), x.brutto, x.gezahlt, x.gebuehren, x.offen, x.mahnName, tagDeutsch(x.gemahntAm), x.sperre]),
    ["Summe" + (heute ? " am " + tagDeutsch(heute) : ""), "", "", "", "", "", "", "", "", "", s.offen, "", "", ""], ["davon überfällig", "", "", "", "", "", "", "", "", "", s.ueberfaellig, "", "", ""]]);
}
export function ausgangsbuchCsv(buch) {
  const kopf = ["Rechnung", "Art", "Datum", "Kunde", "Projekt", "Netto", "USt-Satz %", "USt", "Brutto", "Bezahlt am", "Offen", "Hinweis"];
  const s = buch.summen;
  return csvText([kopf, ...buch.zeilen.map((z) => [z.nr, z.art, tagDeutsch(z.datum), z.kunde, z.projektNr, z.netto, String(z.satz).replace(".", ","), z.ust, z.brutto, tagDeutsch(z.bezahltAm), z.offen, z.stornoVon ? "Storno zu " + z.stornoVon : z.storniert ? "storniert" : ""]),
    ["Summe", "", "", "", "", s.netto, "", s.ust, s.brutto, "", s.offen, ""]]);
}
