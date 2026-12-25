// PDF aus der Druckansicht: liest den Brief (.papier) aus der Seite und setzt ihn mit jsPDF als echtes Text-PDF
// (durchsuchbar, klein, mit Seitenumbruch, Fußzeile und Seitenzahl auf jeder Seite). So enthält das PDF genau das,
// was auch gedruckt würde, und es gibt nur eine Stelle für Inhalte: index.html.

const MM = { links: 24, rechts: 20, oben: 18, fuss: 24 };
const BREITE = 210, HOEHE = 297;
// Farben und Linien wie in der Druckansicht (app.css, Abschnitt „Briefbogen“)
const FARBE = { text: [27, 28, 26], grau: [85, 87, 79], hell: [122, 124, 116], kopf: [109, 112, 104], linie: [217, 212, 200], dunkel: [27, 28, 26], band: [243, 240, 233], marke: [196, 192, 181] };

let schriften = null;
async function schriftenLaden() {
  if (schriften) return schriften;
  const laden = async (datei) => {
    const b = new Uint8Array(await (await fetch(new URL("../vendor/fonts/" + datei, import.meta.url))).arrayBuffer());
    let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  };
  schriften = Promise.all([laden("Inter_400Regular.ttf"), laden("Inter_600SemiBold.ttf")]).catch((e) => { schriften = null; throw e; });
  return schriften;
}

const sichtbar = (el) => el && el.nodeType === 1 && el.tagName !== "TEMPLATE" && getComputedStyle(el).display !== "none";
const text = (el) => (el?.innerText ?? el?.textContent ?? "").replace(/ /g, " ").trim();
const kinder = (el) => [...(el?.children || [])].filter(sichtbar);

/** Bild-Element als JPEG/PNG-Datenadresse (fremde Logos ohne Freigabe lassen sich nicht lesen: dann null). */
function bildDaten(img, png = false) {
  try {
    if (!img?.naturalWidth) return null;
    const c = document.createElement("canvas");
    const f = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
    c.width = Math.round(img.naturalWidth * f); c.height = Math.round(img.naturalHeight * f);
    const g = c.getContext("2d");
    if (!png) { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }
    g.drawImage(img, 0, 0, c.width, c.height);
    return { url: c.toDataURL(png ? "image/png" : "image/jpeg", 0.85), b: c.width, h: c.height };
  } catch { return null; }
}

export async function pdfAusPapier(papier, { titel = "" } = {}) {
  const [{ jsPDF }, [normal, fett]] = await Promise.all([import("../vendor/jspdf/jspdf.mjs"), schriftenLaden()]);
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.addFileToVFS("Inter-Regular.ttf", normal); doc.addFont("Inter-Regular.ttf", "Inter", "normal");
  doc.addFileToVFS("Inter-SemiBold.ttf", fett); doc.addFont("Inter-SemiBold.ttf", "Inter", "bold");
  doc.setProperties({ title: titel, creator: "Schreiner-Plattform" });
  doc.setLineHeightFactor(1.35);

  const innen = BREITE - MM.links - MM.rechts;
  const unten = HOEHE - MM.fuss;
  let y = MM.oben;
  const schrift = (pt, art = "normal", farbe = FARBE.text) => { doc.setFont("Inter", art); doc.setFontSize(pt); doc.setTextColor(...farbe); };
  const zeilenHoehe = (pt) => pt * 0.3528 * 1.35;
  const neueSeite = () => { doc.addPage(); y = MM.oben + 4; };
  const platz = (h) => { if (y + h > unten) { neueSeite(); return true; } return false; };
  /** Absatz mit Umbruch; liefert die Höhe. */
  const absatz = (t, { pt = 10.5, art = "normal", farbe = FARBE.text, x = MM.links, breite = innen, abstand = 3.5, vorformatiert = false } = {}) => {
    if (!t) return;
    schrift(pt, art, farbe);
    const zeilen = vorformatiert ? t.split("\n").flatMap((z) => doc.splitTextToSize(z || " ", breite)) : doc.splitTextToSize(t.replace(/\s*\n\s*/g, "\n"), breite);
    const zh = zeilenHoehe(pt);
    for (const z of zeilen) { platz(zh); doc.text(z, x, y + zh * 0.75); y += zh; }
    y += abstand;
  };

  // ---------- Briefkopf ----------
  const kopf = papier.querySelector(".brief-kopf");
  if (kopf) {
    const img = kopf.querySelector(".brief-logo img");
    const logo = sichtbar(img) ? bildDaten(img, true) : null;
    if (logo) {
      const h = Math.min(20, 66 * logo.h / logo.b), b = h * logo.b / logo.h;
      doc.addImage(logo.url, "PNG", MM.links, y, b, h);
    } else absatz(text(kopf.querySelector(".brief-logo b")), { pt: 15, art: "bold", breite: 90, abstand: 0 });
    let fy = MM.oben;
    for (const s of kinder(kopf.querySelector(".brief-firma"))) {
      const t = text(s); if (!t) continue;
      schrift(s.tagName === "B" ? 9.5 : 8.5, s.tagName === "B" ? "bold" : "normal", s.tagName === "B" ? FARBE.text : FARBE.grau);
      doc.text(t, BREITE - MM.rechts, fy + 3, { align: "right" }); fy += 3.9;
    }
    y = Math.max(y + 22, fy) + 4;
    doc.setDrawColor(...FARBE.linie); doc.setLineWidth(0.18); doc.line(MM.links, y, MM.links + innen, y);
    y += 2;
  }

  // ---------- Inhalt (ein Block je Belegart) ----------
  const inhalt = [...papier.children].find((el) => sichtbar(el) && !el.matches(".brief-kopf, .brief-fuss"));
  for (const el of kinder(inhalt)) {
    if (el.matches(".brief-oben")) {
      const start = y + 4;
      y = start;
      const adr = el.querySelector("address");
      const absender = text(adr?.querySelector("small"));
      if (absender) { schrift(7, "normal", FARBE.hell); doc.text(absender, MM.links, y + 2.5); doc.setDrawColor(187); doc.setLineWidth(0.1); doc.line(MM.links, y + 3.6, MM.links + 85, y + 3.6); y += 7; }
      for (const s of adr?.querySelectorAll("div > span") || []) { const t = text(s); if (t) { schrift(10.5); doc.text(t, MM.links, y + 3.6); y += 5; } }
      let dy = start;
      for (const d of el.querySelectorAll(".brief-daten > div")) {
        if (!sichtbar(d)) continue;
        schrift(9.5, "normal", FARBE.grau); doc.text(text(d.querySelector("dt")), 128, dy + 3.4);
        schrift(9.5, "bold"); doc.text(text(d.querySelector("dd")), BREITE - MM.rechts, dy + 3.4, { align: "right" });
        dy += 5;
      }
      y = Math.max(y, dy, start + 34) + 3;
    } else if (el.tagName === "H1") {
      platz(14); absatz(text(el), { pt: 15, art: "bold", abstand: 4 });
    } else if (el.tagName === "P") {
      const nurFett = el.children.length === 1 && el.firstElementChild.tagName === "B" && text(el) === text(el.firstElementChild);
      if (el.classList.contains("gruss")) { platz(17); absatz(text(el), { vorformatiert: true, abstand: 4 }); }
      else absatz(text(el), { art: nurFett ? "bold" : "normal", vorformatiert: el.classList.contains("vorformatiert") });
    } else if (el.tagName === "UL") {
      for (const li of el.querySelectorAll("li")) { const vor = y; absatz(text(li), { x: MM.links + 5, breite: innen - 5, abstand: 0.8 }); schrift(10.5); doc.text("•", MM.links + 1, vor + 3.6); }
      y += 2.5;
    } else if (el.matches("table")) {
      tabelle(el);
    } else if (el.matches(".brief-summe")) {
      const zeilen = kinder(el);
      platz(zeilen.length * 5.5 + 6);
      const x0 = BREITE - MM.rechts - 96;
      for (const d of zeilen) {
        const gesamt = d.classList.contains("gesamt");
        if (gesamt) {
          y += 1.4;
          doc.setFillColor(...FARBE.band); doc.rect(x0 - 3, y, 96 + 6, 8.4, "F");
          doc.setDrawColor(...FARBE.dunkel); doc.setLineWidth(0.3); doc.line(x0 - 3, y, BREITE - MM.rechts + 3, y); y += 1.9;
        }
        schrift(gesamt ? 12 : 10.5, gesamt ? "bold" : "normal");
        doc.text(text(d.querySelector("dt")), x0, y + 3.8);
        doc.text(text(d.querySelector("dd")), BREITE - MM.rechts, y + 3.8, { align: "right" });
        y += gesamt ? 7.5 : 5.2;
      }
      y += 6;
    } else if (el.matches(".brief-daten")) {
      for (const d of kinder(el)) {
        schrift(9.5, "normal", FARBE.grau); doc.text(text(d.querySelector("dt")), MM.links, y + 3.4);
        const vor = y; absatz(text(d.querySelector("dd")), { pt: 9.5, art: "bold", x: MM.links + 42, breite: innen - 42, abstand: 1 }); y = Math.max(y, vor + 5);
      }
      y += 4;
    } else if (el.matches(".druck-blatt")) {
      // Aufmaß-Zeichnung: ein Bild über die volle Breite, höchstens etwas mehr als eine halbe Seite hoch
      const d = bildDaten(el.querySelector("img"));
      if (d) {
        let bb = innen, hh = bb * d.h / d.b;
        const maxH = (HOEHE - MM.oben - MM.fuss) * 0.6;
        if (hh > maxH) { hh = maxH; bb = hh * d.b / d.h; }
        platz(hh + 4);
        doc.addImage(d.url, "JPEG", MM.links + (innen - bb) / 2, y, bb, hh);
        y += hh + 6;
      }
    } else if (el.matches(".druck-fotos")) {
      const bilder = [...el.querySelectorAll("img")].map((i) => bildDaten(i)).filter(Boolean);
      const b = (innen - 8) / 3;
      bilder.forEach((d, i) => {
        const h = b * d.h / d.b;
        if (i % 3 === 0) { if (i) y += b * 0.75 + 4; platz(b * 0.75 + 2); }
        const hh = Math.min(h, b * 0.75), bb = hh * d.b / d.h;
        doc.addImage(d.url, "JPEG", MM.links + (i % 3) * (b + 4), y, bb, hh);
      });
      if (bilder.length) y += b * 0.75 + 6;
    } else if (el.matches(".druck-unterschriften")) {
      platz(36);
      const felder = kinder(el), b = (innen - 12) / 2;
      felder.forEach((f, i) => {
        const x = MM.links + i * (b + 12);
        const d = f.querySelector("path")?.getAttribute("d") || "";
        doc.setDrawColor(17); doc.setLineWidth(0.45); doc.setLineCap("round"); doc.setLineJoin("round");
        const s = 22 / 300; // Zeichenfläche 1000 × 300
        for (const strich of d.split("M").filter(Boolean)) {
          const z = strich.replace(/l0\.1 0\.1/, "").split("L").map((p) => p.trim().split(/\s+/).map(Number));
          if (!z.length || z[0].length < 2) continue;
          const wege = z.slice(1).map((p, k) => [(p[0] - z[k][0]) * s * (b / (1000 * s)), (p[1] - z[k][1]) * s]);
          const sx = b / 1000;
          doc.lines(z.slice(1).map((p, k) => [(p[0] - z[k][0]) * sx, (p[1] - z[k][1]) * s]), x + z[0][0] * sx, y + z[0][1] * s, [1, 1], "S", false);
          if (!wege.length) doc.circle(x + z[0][0] * sx, y + z[0][1] * s, 0.2, "F");
        }
        doc.setDrawColor(51); doc.setLineWidth(0.2); doc.line(x, y + 23, x + b, y + 23);
        schrift(8.5, "normal", FARBE.grau); doc.text(doc.splitTextToSize(text(f.querySelector("span")), b), x, y + 27);
      });
      y += 34;
    } else if (text(el)) absatz(text(el));
  }

  function tabelle(t) {
    const kopfZellen = [...t.querySelectorAll("thead th")];
    const rechts = kopfZellen.map((th) => th.classList.contains("r"));
    const n = kopfZellen.length;
    // Spaltenbreiten: Nr. schmal, Zahlen fest, der Rest teilt sich den Platz
    const fest = kopfZellen.map((th, i) => (i === 0 && /^(pos|nr)/i.test(text(th)) ? 11 : rechts[i] ? (n >= 5 ? 25 : 28) : 0));
    const frei = innen - fest.reduce((a, b) => a + b, 0);
    const flex = fest.filter((w) => !w).length || 1;
    const breiten = fest.map((w) => w || frei / flex);
    const xs = breiten.map((_, i) => MM.links + breiten.slice(0, i).reduce((a, b) => a + b, 0));
    const kopfZeichnen = () => {
      schrift(8, "bold", FARBE.kopf);
      kopfZellen.forEach((th, i) => doc.text(text(th), rechts[i] ? xs[i] + breiten[i] - 1.5 : xs[i] + 1.5, y + 4, rechts[i] ? { align: "right" } : {}));
      y += 6; doc.setDrawColor(...FARBE.dunkel); doc.setLineWidth(0.3); doc.line(MM.links, y, MM.links + innen, y); y += 1;
    };
    platz(18); y += 2; kopfZeichnen();
    for (const tr of t.querySelectorAll("tbody tr")) {
      if (!sichtbar(tr)) continue;
      // Gliederung wie in der Druckansicht: Zwischensumme fett, Alternativ-/Bedarfspositionen grau, Abschnitt ohne Linie
      const art = tr.classList.contains("z-zwischensumme") ? "summe" : tr.classList.contains("z-abschnitt") ? "abschnitt" : tr.classList.contains("z-wahl") ? "wahl" : "";
      const zellen = [...tr.children].map((td, i) => {
        const b = td.querySelector(":scope > b"), sp = td.querySelector(":scope > span");
        const breite = breiten[i] - 3;
        if (b) { schrift(10, "bold"); const t1 = doc.splitTextToSize(text(b), breite); schrift(9, "normal"); const t2 = text(sp) ? doc.splitTextToSize(text(sp), breite) : []; return { t1, t2 }; }
        schrift(10); return { t1: [], t2: [], t: rechts[i] ? [text(td)] : doc.splitTextToSize(text(td), breite) };
      });
      const hoehe = Math.max(...zellen.map((z) => (z.t ? z.t.length * zeilenHoehe(10) : z.t1.length * zeilenHoehe(10) + z.t2.length * zeilenHoehe(9)))) + 4;
      if (platz(hoehe)) kopfZeichnen();
      zellen.forEach((z, i) => {
        let zy = y + 2;
        const x = rechts[i] ? xs[i] + breiten[i] - 1.5 : xs[i] + 1.5, opt = rechts[i] ? { align: "right" } : {};
        if (z.t) { schrift(10, art === "summe" ? "bold" : "normal", (i === 0 && fest[0]) || art === "wahl" ? FARBE.kopf : FARBE.text); for (const l of z.t) { doc.text(l, x, zy + 3.5, opt); zy += zeilenHoehe(10); } return; }
        schrift(10, "bold", art === "wahl" ? FARBE.kopf : FARBE.text); for (const l of z.t1) { doc.text(l, x, zy + 3.5, opt); zy += zeilenHoehe(10); }
        schrift(9, "normal", [68, 70, 63]); for (const l of z.t2) { doc.text(l, x, zy + 3.3, opt); zy += zeilenHoehe(9); }
      });
      y += hoehe;
      if (art === "abschnitt") continue;
      doc.setDrawColor(...FARBE.linie); doc.setLineWidth(0.1); doc.line(MM.links, y, MM.links + innen, y);
    }
    y += 5;
  }

  // ---------- Fußzeile und Seitenzahl auf jeder Seite ----------
  const fuss = papier.querySelector(".brief-fuss");
  const spalten = kinder(fuss).map((d) => [...d.children].filter(sichtbar).map((s) => ({ t: text(s), fett: s.tagName === "B" })).filter((s) => s.t));
  const seiten = doc.getNumberOfPages();
  for (let s = 1; s <= seiten; s++) {
    doc.setPage(s);
    const fy = HOEHE - MM.fuss + 4;
    doc.setDrawColor(...FARBE.linie); doc.setLineWidth(0.18); doc.line(MM.links, fy, MM.links + innen, fy);
    const sb = (innen - 12) / 3;
    spalten.forEach((sp, i) => sp.forEach((z, k) => { schrift(7.5, z.fett ? "bold" : "normal", z.fett ? [59, 61, 56] : [109, 112, 104]); doc.text(doc.splitTextToSize(z.t, sb)[0], MM.links + i * (sb + 6), fy + 4 + k * 3.4); }));
    // Falz- und Lochmarken (DIN 5008) nur auf dem ersten Blatt
    if (s === 1) { doc.setDrawColor(...FARBE.marke); doc.setLineWidth(0.1); doc.line(4, 105, 8, 105); doc.line(4, 148.5, 10, 148.5); doc.line(4, 210, 8, 210); }
    if (seiten > 1) { schrift(7.5, "normal", FARBE.hell); doc.text(`Seite ${s} von ${seiten}`, BREITE - MM.rechts, MM.oben - 8, { align: "right" }); }
  }
  return doc.output("blob");
}
