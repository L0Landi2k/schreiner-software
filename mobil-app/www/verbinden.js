import { adresseAuswerten, serverAntwortPruefen } from "./adresse.js";

const $ = (id) => document.getElementById(id);
const cap = globalThis.Capacitor;
const nativ = (plugin, methode, opt = {}) => cap.nativePromise(plugin, methode, opt);

async function pruefen(adresse) {
  try {
    // Natives HTTP: Die Startseite liegt in der App, der Server ist eine andere Herkunft (kein CORS nötig)
    const r = await nativ("CapacitorHttp", "request", { url: adresse + "api/v1/ich", method: "GET", headers: { accept: "application/json" }, connectTimeout: 10000, readTimeout: 10000 });
    return serverAntwortPruefen(r.status, r.data);
  } catch {
    return serverAntwortPruefen(0, null);
  }
}

$("formular").addEventListener("submit", async (e) => {
  e.preventDefault();
  const knopf = $("verbinden");
  $("fehler").textContent = "";
  const a = adresseAuswerten($("adresse").value);
  if (!a.ok) { $("fehler").textContent = a.fehler; return; }
  knopf.disabled = true; knopf.textContent = "Wird geprüft …";
  const p = cap ? await pruefen(a.adresse) : { ok: false, fehler: "Nur in der App möglich." };
  if (!p.ok) { $("fehler").textContent = p.fehler; knopf.disabled = false; knopf.textContent = "Verbinden"; return; }
  knopf.textContent = "Verbinde …";
  try { await nativ("SchreinerApp", "setzen", { adresse: a.adresse }); }
  catch (f) { $("fehler").textContent = f?.message || String(f); knopf.disabled = false; knopf.textContent = "Verbinden"; }
});

$("demo").addEventListener("click", () => { location.href = "plattform/index.html?demo=1&profil=demo#/start"; });

// Zuletzt verwendete Adresse vorschlagen (nach „Anderen Firmenserver wählen“)
const zuletzt = localStorage.getItem("zuletzt-adresse");
if (zuletzt) $("adresse").value = zuletzt.replace(/^https:\/\//, "").replace(/\/$/, "");
$("formular").addEventListener("submit", () => { const a = adresseAuswerten($("adresse").value); if (a.ok) localStorage.setItem("zuletzt-adresse", a.adresse); });

if (cap) nativ("SchreinerApp", "lesen").then((i) => { $("version").textContent = `App-Version ${i.version || "?"}`; }).catch(() => {});
