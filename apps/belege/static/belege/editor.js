/* Beleg-Editor: wachsende Textfelder, Sortieren per Ziehen, KI-Vorschläge übernehmen */
window.Belege = {
  zahl(text) {
    let t = String(text ?? "").replace(/[\s€%]/g, "").replace("−", "-");
    if (!t) return null;
    if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
    else if ((t.match(/\./g) || []).length > 1) t = t.replace(/\./g, "");
    const n = parseFloat(t);
    return Number.isFinite(n) ? n : null;
  },
  format(n, stellen = 2) {
    return n.toLocaleString("de-DE", { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
  },
  wachsen(el) {
    el.style.height = "auto";
    el.style.height = el.scrollHeight + 2 + "px";
  },
  alleWachsen(wurzel = document) {
    wurzel.querySelectorAll("textarea.wachsend").forEach((el) => Belege.wachsen(el));
  },
  setzen(zielId, text, anhaengen = false) {
    const ziel = document.getElementById(zielId);
    if (!ziel) return;
    ziel.value = anhaengen && ziel.value.trim() ? ziel.value.trimEnd() + "\n\n" + text : text;
    Belege.wachsen(ziel);
    ziel.dispatchEvent(new Event("change", { bubbles: true }));
    ziel.focus();
  },
  uebernehmen(zielId, vorschlagId) {
    const quelle = document.querySelector(`#${vorschlagId} [data-vorschlag]`);
    if (quelle) Belege.setzen(zielId, quelle.value);
    Belege.verwerfen(vorschlagId);
  },
  einfuegen(zielId, text) {
    const el = document.getElementById(zielId);
    if (!el) return;
    const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, a) + text + el.value.slice(b);
    el.focus();
    el.selectionStart = el.selectionEnd = a + text.length;
    Belege.wachsen(el);
  },
  verwerfen(vorschlagId) {
    const box = document.getElementById(vorschlagId);
    if (box) box.innerHTML = "";
  },
  kopieren(id, knopf) {
    const el = document.getElementById(id);
    if (!el) return;
    const fertig = () => {
      if (knopf) { const alt = knopf.innerHTML; knopf.textContent = "Kopiert ✓"; setTimeout(() => (knopf.innerHTML = alt), 1600); }
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(el.value).then(fertig);
    else { el.select(); document.execCommand("copy"); fertig(); }
  },
  sortierbar(liste) {
    if (!liste || liste.dataset.sortierbar) return;
    liste.dataset.sortierbar = "1";
    let gezogen = null;
    liste.addEventListener("mousedown", (e) => {
      const griff = e.target.closest(".pos-griff");
      const zeile = e.target.closest(".pos-row");
      if (zeile) zeile.draggable = !!griff;
    });
    liste.addEventListener("dragstart", (e) => {
      gezogen = e.target.closest(".pos-row");
      if (!gezogen) return;
      gezogen.classList.add("zieht");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", gezogen.dataset.id);
    });
    const aufraeumen = () => liste.querySelectorAll(".ziel-oben, .ziel-unten").forEach((z) => z.classList.remove("ziel-oben", "ziel-unten"));
    liste.addEventListener("dragover", (e) => {
      const zeile = e.target.closest(".pos-row");
      if (!gezogen || !zeile || zeile === gezogen) return;
      e.preventDefault();
      aufraeumen();
      const r = zeile.getBoundingClientRect();
      zeile.classList.add(e.clientY < r.top + r.height / 2 ? "ziel-oben" : "ziel-unten");
    });
    liste.addEventListener("drop", (e) => {
      const zeile = e.target.closest(".pos-row");
      if (!gezogen || !zeile || zeile === gezogen) return;
      e.preventDefault();
      const r = zeile.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) zeile.before(gezogen); else zeile.after(gezogen);
      aufraeumen();
      const ids = [...liste.querySelectorAll(".pos-row[data-id]")].map((z) => z.dataset.id);
      htmx.ajax("POST", liste.dataset.sortUrl, { target: "#positionen", swap: "innerHTML", values: { id: ids } });
    });
    liste.addEventListener("dragend", () => {
      if (gezogen) { gezogen.classList.remove("zieht"); gezogen.draggable = false; }
      gezogen = null;
      aufraeumen();
    });
  },
  init(wurzel = document) {
    Belege.alleWachsen(wurzel);
    Belege.sortierbar(document.getElementById("positionen"));
  },
};

document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches("textarea[data-einzeilig]")) {
    e.preventDefault();
    e.target.blur();
  }
});
document.addEventListener("input", (e) => {
  if (e.target.matches("textarea.wachsend")) Belege.wachsen(e.target);
});
document.addEventListener("change", (e) => {
  const el = e.target;
  if (el.matches("input[data-betrag]")) {
    const n = Belege.zahl(el.value);
    if (n !== null) el.value = Belege.format(n, Number(el.dataset.betrag || 2));
  }
  if (el.matches("input[data-menge]")) {
    const n = Belege.zahl(el.value);
    if (n !== null) el.value = n.toLocaleString("de-DE", { maximumFractionDigits: 3 });
  }
}, true);
document.addEventListener("DOMContentLoaded", () => Belege.init());
document.addEventListener("htmx:afterSettle", (e) => Belege.init(e.target));
document.addEventListener("positionFokus", (e) => {
  const zeile = document.getElementById(e.detail.value || e.detail);
  const feld = zeile && zeile.querySelector(".pos-bez, .pos-lang");
  if (feld) { feld.focus(); zeile.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
});
window.addEventListener("resize", () => Belege.alleWachsen());
