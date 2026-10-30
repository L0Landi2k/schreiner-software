/* Kleine Helfer für die ganze Plattform */
window.App = {
  toast(text, fehler = false) {
    const box = document.getElementById("toasts");
    if (!box) return;
    const el = document.createElement("div");
    el.className = "toast" + (fehler ? " error" : "");
    el.textContent = text;
    box.appendChild(el);
    setTimeout(() => el.remove(), 5000);
  },
  themaWechseln() {
    const root = document.documentElement;
    const dunkel = root.dataset.theme === "dark" || (!root.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
    root.dataset.theme = dunkel ? "light" : "dark";
    try { localStorage.setItem("thema", root.dataset.theme); } catch (e) {}
  },
  sucheNavigieren(richtung) {
    const treffer = [...document.querySelectorAll("#such-ergebnis .search-hit")];
    if (!treffer.length) return;
    let i = treffer.findIndex((t) => t.classList.contains("aktiv"));
    treffer.forEach((t) => t.classList.remove("aktiv"));
    i = (i + richtung + treffer.length) % treffer.length;
    treffer[i].classList.add("aktiv");
    treffer[i].scrollIntoView({ block: "nearest" });
  },
  sucheEnter(ev) {
    const aktiv = document.querySelector("#such-ergebnis .search-hit.aktiv");
    if (aktiv) { ev.preventDefault(); window.location = aktiv.href; }
  },
  zahl(text) {
    if (text === null || text === undefined) return 0;
    return parseFloat(String(text).replace(/\./g, "").replace(",", ".")) || 0;
  },
};

try {
  const t = localStorage.getItem("thema");
  if (t) document.documentElement.dataset.theme = t;
} catch (e) {}

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    const s = document.getElementById("globale-suche");
    if (s) { e.preventDefault(); s.focus(); s.select(); }
  }
});

document.addEventListener("scroll", () => {
  const bar = document.getElementById("topbar");
  if (bar) bar.classList.toggle("scrolled", window.scrollY > 4);
}, { passive: true });

document.addEventListener("htmx:responseError", (e) => {
  const status = e.detail.xhr.status;
  App.toast(status === 403 ? "Dafür fehlt die Berechtigung." : "Das hat nicht geklappt. Bitte erneut versuchen.", true);
});
document.addEventListener("htmx:sendError", () => App.toast("Keine Verbindung zum Server.", true));
document.body && document.body.addEventListener("toast", (e) => App.toast(e.detail.value || e.detail));
document.addEventListener("DOMContentLoaded", () => {
  document.body.addEventListener("toast", (e) => App.toast(e.detail.value || e.detail));
});

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
