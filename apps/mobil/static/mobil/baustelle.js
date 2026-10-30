/* Baustellen-Ansicht: Erfassen mit Offline-Warteschlange, Bilder verkleinern, Stoppuhr, Statusanzeige */
(function () {
  "use strict";
  const K = window.SyncKern;
  const MAX_PX = 2000;
  const QUALITAET = 0.85;

  function toast(text, fehler) {
    if (window.App && App.toast) App.toast(text, fehler);
  }

  /* ---------- Bilder verkleinern (max. 2000 px, JPEG 0,85) ---------- */
  async function bildLaden(datei) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(datei, { imageOrientation: "from-image" }); } catch (e) { /* Fallback */ }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(datei);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }

  async function verkleinern(datei, maxPx = MAX_PX, qualitaet = QUALITAET) {
    if (!datei || !/^image\/(jpeg|png|webp|heic|heif)/i.test(datei.type || "")) return datei;
    try {
      const bild = await bildLaden(datei);
      const b = bild.width, h = bild.height;
      const faktor = Math.min(1, maxPx / Math.max(b, h));
      if (faktor === 1 && datei.type === "image/jpeg" && datei.size < 1.5 * 1024 * 1024) return datei;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(b * faktor);
      canvas.height = Math.round(h * faktor);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bild, 0, 0, canvas.width, canvas.height);
      if (bild.close) bild.close();
      const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", qualitaet));
      if (!blob) return datei;
      const name = (datei.name || "foto").replace(/\.[^.]+$/, "") + ".jpg";
      return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
    } catch (e) {
      return datei;
    }
  }

  /* ---------- Erfassen: sofort senden, sonst in die Warteschlange ---------- */
  async function erfassen({ url, felder, art, titel, still }) {
    const eintrag = await K.hinzufuegen({ url, felder, art, titel });
    hintergrundSyncAnmelden();
    if (navigator.onLine) {
      const r = await K.alleSenden();
      const meins = (r.ergebnisse || []).find((x) => x.id === eintrag.id);
      if (meins) {
        if (!still) toast((meins.daten && meins.daten.text) || "Gespeichert");
        return { status: "gesendet", daten: meins.daten };
      }
      const liste = await K.alle();
      const noch = liste.find((x) => x.id === eintrag.id);
      if (noch && noch.status === "fehler") {
        toast(noch.fehler || "Konnte nicht gespeichert werden", true);
        return { status: "fehler", meldung: noch.fehler };
      }
      if (r.stopp === "anmeldung") {
        toast("Bitte neu anmelden – der Eintrag ist sicher gespeichert und wird danach gesendet.", true);
        return { status: "wartet" };
      }
    }
    if (!still) toast("Offline gespeichert – wird automatisch gesendet, sobald wieder Netz da ist.");
    return { status: "wartet" };
  }

  function hintergrundSyncAnmelden() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.ready.then((reg) => {
      if (reg.sync && reg.sync.register) return reg.sync.register("baustelle-sync").catch(() => {});
    }).catch(() => {});
  }

  function formularFelder(form) {
    const felder = [];
    new FormData(form).forEach((wert, name) => {
      if (name === "csrfmiddlewaretoken") return;
      if (wert instanceof File) {
        if (wert.size) felder.push([name, wert, wert.name]);
      } else {
        felder.push([name, wert]);
      }
    });
    return felder;
  }

  let sendetGerade = false;
  async function jetztSenden() {
    if (!navigator.onLine || sendetGerade) return;
    sendetGerade = true;
    try {
      const r = await K.alleSenden();
      if (r.gesendet) toast(r.gesendet === 1 ? "1 Eintrag hochgeladen" : r.gesendet + " Einträge hochgeladen");
      if (r.gesendet && (r.ergebnisse || []).some((e) => e.art === "stoppuhr")) uhrNeuLaden();
    } finally {
      sendetGerade = false;
    }
  }

  async function uhrNeuLaden() {
    try {
      const r = await fetch("/m/api/status/", { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!r.ok) return;
      const d = await r.json();
      window.dispatchEvent(new CustomEvent("uhr-status", { detail: d.uhr }));
    } catch (e) { /* offline */ }
  }

  window.Baustelle = { erfassen, verkleinern, formularFelder, jetztSenden, toast };

  /* ---------- Automatisch senden ---------- */
  window.addEventListener("online", () => { document.documentElement.classList.remove("ist-offline"); jetztSenden(); });
  window.addEventListener("offline", () => document.documentElement.classList.add("ist-offline"));
  if (!navigator.onLine) document.documentElement.classList.add("ist-offline");
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") jetztSenden(); });
  window.addEventListener("load", () => { K.token().catch(() => {}); setTimeout(jetztSenden, 400); });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (ev) => {
      if (ev.data && ev.data.typ === "sync-geaendert") {
        window.dispatchEvent(new CustomEvent("sync-geaendert", { detail: ev.data }));
        if (ev.data.gesendet && (ev.data.ergebnisse || []).some((e) => e.art === "stoppuhr")) uhrNeuLaden();
      }
    });
  }
  setInterval(() => { if (navigator.onLine) jetztSenden(); }, 60000);

  /* ---------- Seiten für offline vormerken ---------- */
  window.Baustelle.vormerken = function (urls) {
    if (!("caches" in window) || !urls || !urls.length || !navigator.onLine) return;
    const los = () => caches.open("mobil-seiten-v1").then(async (cache) => {
      for (const u of urls) {
        try {
          const r = await fetch(u, { credentials: "same-origin", redirect: "manual" });
          if (r.ok && r.type === "basic") await cache.put(u, r);
        } catch (e) { /* egal */ }
      }
    }).catch(() => {});
    (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(los);
  };

  window.Baustelle.merkeProjekt = function (url, titel) {
    try {
      const liste = JSON.parse(localStorage.getItem("mobil_projekte") || "[]").filter((p) => p.url !== url);
      liste.unshift({ url, titel, zeit: Date.now() });
      localStorage.setItem("mobil_projekte", JSON.stringify(liste.slice(0, 12)));
    } catch (e) { /* privat */ }
  };

  /* ---------- Alpine-Bausteine ---------- */
  document.addEventListener("alpine:init", () => {
    const Alpine = window.Alpine;

    /* Statusleiste: "3 Einträge warten auf Upload" */
    Alpine.data("syncStatus", () => ({
      wartend: 0,
      fehler: 0,
      sendet: false,
      offline: !navigator.onLine,
      offen: false,
      liste: [],
      async init() {
        await this.zaehlen();
        window.addEventListener("sync-geaendert", (e) => {
          if (e.detail && typeof e.detail.sendet === "boolean") this.sendet = e.detail.sendet;
          this.zaehlen();
        });
        window.addEventListener("online", () => { this.offline = false; });
        window.addEventListener("offline", () => { this.offline = true; });
      },
      async zaehlen() {
        try {
          const z = await K.zaehlen();
          this.wartend = z.wartend;
          this.fehler = z.fehler;
          if (this.offen) this.liste = await K.alle();
        } catch (e) { /* IndexedDB nicht verfügbar */ }
      },
      get text() {
        if (this.sendet && this.wartend) return this.wartend === 1 ? "1 Eintrag wird hochgeladen …" : this.wartend + " Einträge werden hochgeladen …";
        if (this.wartend) return (this.wartend === 1 ? "1 Eintrag wartet" : this.wartend + " Einträge warten") + " auf Upload";
        if (this.fehler) return this.fehler === 1 ? "1 Eintrag konnte nicht gespeichert werden" : this.fehler + " Einträge konnten nicht gespeichert werden";
        return "";
      },
      async oeffnen() { this.liste = await K.alle(); this.offen = true; },
      async verwerfen(id) { await K.entfernen(id); await this.zaehlen(); this.liste = await K.alle(); },
      async nochmal(id) { await K.wiederholen(id); await jetztSenden(); this.liste = await K.alle(); },
      senden() { jetztSenden(); },
      icon(art) { return { notiz: "sticky-note", foto: "camera", skizze: "pen-tool", aufmass: "ruler", bon: "receipt", zeit: "clock", stoppuhr: "timer" }[art] || "upload"; },
      zeit(ts) { const d = new Date(ts); return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" }) + " " + d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }); },
    }));

    /* Stoppuhr (groß, mit Offline-Gedächtnis) */
    Alpine.data("stoppuhr", (cfg) => ({
      laeuft: !!(cfg.uhr && cfg.uhr.laeuft),
      start: cfg.uhr && cfg.uhr.start ? new Date(cfg.uhr.start).getTime() : null,
      label: (cfg.uhr && cfg.uhr.label) || "",
      projekt: cfg.projekt || "",
      projektLabel: cfg.projektLabel || "",
      bereich: cfg.bereich || "montage",
      anzeige: "0:00:00",
      beschaeftigt: false,
      stand: cfg.stand || 0,
      _t: null,
      init() {
        try {
          const lokal = JSON.parse(localStorage.getItem("mobil_uhr") || "null");
          if (lokal && lokal.seit > this.stand) {
            this.laeuft = lokal.laeuft;
            this.start = lokal.start;
            this.label = lokal.label;
          }
        } catch (e) { /* egal */ }
        this.tick();
        this._t = setInterval(() => this.tick(), 1000);
        window.addEventListener("uhr-status", (e) => this.uebernehmen(e.detail));
      },
      destroy() { clearInterval(this._t); },
      uebernehmen(uhr) {
        if (!uhr) return;
        this.laeuft = !!uhr.laeuft;
        this.start = uhr.start ? new Date(uhr.start).getTime() : null;
        this.label = uhr.label || "";
        this.merken();
      },
      merken() {
        try { localStorage.setItem("mobil_uhr", JSON.stringify({ laeuft: this.laeuft, start: this.start, label: this.label, seit: Date.now() })); } catch (e) { /* privat */ }
      },
      tick() {
        if (!this.laeuft || !this.start) { this.anzeige = "0:00:00"; return; }
        const s = Math.max(0, Math.floor((Date.now() - this.start) / 1000));
        this.anzeige = Math.floor(s / 3600) + ":" + String(Math.floor((s % 3600) / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
      },
      waehlen(id, label) { this.projekt = String(id); this.projektLabel = label; },
      async starten() {
        if (this.beschaeftigt) return;
        this.beschaeftigt = true;
        const jetzt = new Date();
        const felder = [["aktion", "start"], ["bereich", this.bereich], ["erfasst_am", jetzt.toISOString()]];
        if (this.projekt) felder.push(["projekt", this.projekt]);
        this.laeuft = true;
        this.start = jetzt.getTime();
        this.label = this.projektLabel || "Ohne Projekt";
        this.merken();
        if (navigator.vibrate) navigator.vibrate(20);
        const r = await erfassen({ url: "/m/api/stoppuhr/", felder, art: "stoppuhr", titel: "Stoppuhr gestartet · " + this.label });
        if (r.status === "gesendet" && r.daten && r.daten.uhr) this.uebernehmen(r.daten.uhr);
        if (r.status === "fehler") { this.laeuft = false; this.merken(); }
        this.beschaeftigt = false;
      },
      async stoppen() {
        if (this.beschaeftigt) return;
        this.beschaeftigt = true;
        const felder = [["aktion", "stopp"], ["erfasst_am", new Date().toISOString()]];
        const vorher = this.label;
        this.laeuft = false;
        this.merken();
        if (navigator.vibrate) navigator.vibrate([20, 40, 20]);
        await erfassen({ url: "/m/api/stoppuhr/", felder, art: "stoppuhr", titel: "Stoppuhr gestoppt · " + vorher });
        this.beschaeftigt = false;
        if (navigator.onLine) setTimeout(() => { if (!document.querySelector(".sheet-offen")) location.reload(); }, 900);
      },
    }));

    /* Formular in einem Bottom-Sheet: Notiz, Zeit, Bon */
    Alpine.data("erfassungsform", (cfg) => ({
      url: cfg.url,
      art: cfg.art,
      titel: cfg.titel || "Erfassung",
      beschaeftigt: false,
      vorschau: "",
      async dateiGewaehlt(ev) {
        const f = ev.target.files && ev.target.files[0];
        this.vorschau = f ? URL.createObjectURL(f) : "";
      },
      async absenden(form) {
        if (this.beschaeftigt) return;
        if (!form.reportValidity()) return;
        this.beschaeftigt = true;
        try {
          const felder = [];
          for (const [name, wert, dateiname] of formularFelder(form)) {
            if (wert instanceof File) {
              const klein = await verkleinern(wert);
              felder.push([name, klein, klein.name || dateiname]);
            } else felder.push([name, wert]);
          }
          const r = await erfassen({ url: this.url, felder, art: this.art, titel: this.titel });
          if (r.status !== "fehler") {
            form.reset();
            this.vorschau = "";
            this.$dispatch("erfasst", { art: this.art, status: r.status });
          }
        } finally {
          this.beschaeftigt = false;
        }
      },
    }));

    /* Fotos: direkt nach der Aufnahme verkleinern und hochladen */
    Alpine.data("fotoUpload", (cfg) => ({
      projekt: cfg.projekt,
      bilder: [],
      async gewaehlt(ev) {
        const dateien = [...(ev.target.files || [])];
        ev.target.value = "";
        for (const datei of dateien) {
          this.bilder.unshift({ id: Math.random().toString(36).slice(2), url: "", status: "verkleinert" });
          const eintrag = this.bilder[0]; // reaktiver Proxy
          const klein = await verkleinern(datei);
          eintrag.url = URL.createObjectURL(klein);
          eintrag.status = "sendet";
          const r = await erfassen({
            url: "/m/api/foto/",
            felder: [["projekt", this.projekt], ["datei", klein, klein.name || "foto.jpg"]],
            art: "foto",
            titel: "Foto",
            still: true,
          });
          eintrag.status = r.status;
        }
        const ok = this.bilder.filter((b) => b.status === "gesendet").length;
        const wartet = this.bilder.filter((b) => b.status === "wartet").length;
        if (dateien.length) {
          if (wartet) toast(wartet === 1 ? "Foto offline gespeichert – wird später hochgeladen" : wartet + " Fotos offline gespeichert – werden später hochgeladen");
          else if (ok) toast(dateien.length === 1 ? "Foto hochgeladen" : dateien.length + " Fotos hochgeladen");
        }
      },
    }));

    /* Aufmaß: Positionen mit Breite/Höhe/Tiefe/Anzahl (mm), Entwurf bleibt lokal erhalten */
    Alpine.data("aufmass", (cfg) => ({
      projekt: cfg.projekt,
      titel: "Aufmaß",
      raum: "",
      notizen: "",
      zeilen: [],
      beschaeftigt: false,
      _schluessel: "mobil_aufmass_" + cfg.projekt,
      init() {
        try {
          const e = JSON.parse(localStorage.getItem(this._schluessel) || "null");
          if (e && e.zeilen && e.zeilen.length) Object.assign(this, { titel: e.titel, raum: e.raum, notizen: e.notizen, zeilen: e.zeilen });
        } catch (e) { /* egal */ }
        if (!this.zeilen.length) this.hinzufuegen(false);
        this.$watch("zeilen", () => this.entwurf());
        this.$watch("raum", () => this.entwurf());
        this.$watch("notizen", () => this.entwurf());
      },
      entwurf() {
        try { localStorage.setItem(this._schluessel, JSON.stringify({ titel: this.titel, raum: this.raum, notizen: this.notizen, zeilen: this.zeilen })); } catch (e) { /* privat */ }
      },
      neueZeile() { return { id: Math.random().toString(36).slice(2), bezeichnung: "", breite: "", hoehe: "", tiefe: "", anzahl: "1", notiz: "" }; },
      hinzufuegen(fokus = true) {
        this.zeilen.push(this.neueZeile());
        if (fokus) this.$nextTick(() => { const f = this.$root.querySelectorAll(".mass-karte input.bez"); if (f.length) f[f.length - 1].focus(); });
      },
      entfernen(i) { this.zeilen.splice(i, 1); },
      weiter(ev) {
        const felder = [...this.$root.querySelectorAll(".mass-karte input")];
        const i = felder.indexOf(ev.target);
        if (i >= 0 && i < felder.length - 1) felder[i + 1].focus();
        else this.hinzufuegen();
      },
      get gefuellt() { return this.zeilen.filter((z) => z.bezeichnung || z.breite || z.hoehe || z.tiefe).length; },
      async speichern() {
        if (this.beschaeftigt) return;
        const masse = this.zeilen.filter((z) => z.bezeichnung || z.breite || z.hoehe || z.tiefe)
          .map(({ bezeichnung, breite, hoehe, tiefe, anzahl, notiz }) => ({ bezeichnung, breite, hoehe, tiefe, anzahl, notiz }));
        if (!masse.length) { toast("Bitte mindestens ein Maß eintragen.", true); return; }
        this.beschaeftigt = true;
        try {
          const r = await erfassen({
            url: "/m/api/aufmass/",
            felder: [["projekt", this.projekt], ["titel", this.titel || "Aufmaß"], ["raum", this.raum], ["notizen", this.notizen], ["masse", JSON.stringify(masse)]],
            art: "aufmass",
            titel: "Aufmaß · " + (cfg.nummer || "") + (this.raum ? " · " + this.raum : ""),
          });
          if (r.status !== "fehler") {
            try { localStorage.removeItem(this._schluessel); } catch (e) { /* egal */ }
            setTimeout(() => { location.href = cfg.zurueck; }, 600);
          }
        } finally {
          this.beschaeftigt = false;
        }
      },
    }));

    /* Bottom-Sheets */
    Alpine.data("sheets", () => ({
      offen: "",
      auf(name) { this.offen = name; document.documentElement.classList.add("sheet-offen"); this.$nextTick(() => { const f = document.querySelector(".sheet[data-name='" + name + "'] [autofocus]"); if (f) f.focus(); }); },
      zu() { this.offen = ""; document.documentElement.classList.remove("sheet-offen"); },
    }));
  });
})();
