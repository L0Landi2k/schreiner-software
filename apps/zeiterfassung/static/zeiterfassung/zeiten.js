/* Zeiterfassung: Projektauswahl mit Suche, laufende Stoppuhr, Dauer-Vorschau */
(function () {
  function fmtDauer(sek) {
    sek = Math.max(0, Math.floor(sek));
    const h = Math.floor(sek / 3600);
    const m = Math.floor((sek % 3600) / 60);
    const s = sek % 60;
    return h + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }

  function minuten(text) {
    if (!text || text.indexOf(":") < 0) return null;
    const [h, m] = text.split(":").map((x) => parseInt(x, 10));
    if (isNaN(h) || isNaN(m)) return null;
    return h * 60 + m;
  }

  function stundenText(min) {
    const h = Math.floor(min / 60);
    const m = min % 60;
    const dez = (min / 60).toFixed(2).replace(".", ",").replace(/,?0+$/, "");
    return h + ":" + String(m).padStart(2, "0") + " h  (" + dez + " h)";
  }

  window.Zeiten = { fmtDauer, minuten, stundenText };

  document.addEventListener("alpine:init", () => {
    /* Projektauswahl: Suchfeld mit Trefferliste, schreibt die ID in ein verstecktes Feld */
    window.Alpine.data("projektwahl", (cfg = {}) => ({
      url: cfg.url,
      id: cfg.id ? String(cfg.id) : "",
      text: cfg.text || "",
      q: "",
      offen: false,
      treffer: [],
      aktiv: -1,
      laedt: false,
      _timer: null,
      _seq: 0,
      oeffnen() {
        this.offen = true;
        if (!this.treffer.length) this.suchen();
      },
      eingabe() {
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this.suchen(), 160);
      },
      async suchen() {
        const seq = ++this._seq;
        this.laedt = true;
        try {
          const r = await fetch(this.url + "?q=" + encodeURIComponent(this.q), { headers: { Accept: "application/json" }, credentials: "same-origin" });
          const d = await r.json();
          if (seq !== this._seq) return;
          this.treffer = d.ergebnisse || [];
          this.aktiv = this.treffer.length ? 0 : -1;
        } catch (e) {
          this.treffer = [];
        } finally {
          if (seq === this._seq) this.laedt = false;
        }
      },
      waehlen(t) {
        this.id = String(t.id);
        this.text = t.label;
        this.q = "";
        this.offen = false;
        this.$dispatch("projekt-gewaehlt", t);
      },
      leeren() {
        this.id = "";
        this.text = "";
        this.q = "";
        this.$dispatch("projekt-gewaehlt", null);
        this.$nextTick(() => this.$refs.suche && this.$refs.suche.focus());
      },
      taste(e) {
        if (!this.offen) return;
        if (e.key === "ArrowDown") { e.preventDefault(); this.aktiv = Math.min(this.aktiv + 1, this.treffer.length - 1); }
        else if (e.key === "ArrowUp") { e.preventDefault(); this.aktiv = Math.max(this.aktiv - 1, 0); }
        else if (e.key === "Enter") { if (this.treffer[this.aktiv]) { e.preventDefault(); this.waehlen(this.treffer[this.aktiv]); } }
        else if (e.key === "Escape") { this.offen = false; }
      },
    }));

    /* Laufende Stoppuhr: zählt sekundengenau hoch */
    window.Alpine.data("laufzeit", (startIso) => ({
      start: new Date(startIso).getTime(),
      anzeige: "0:00:00",
      _t: null,
      init() {
        const tick = () => { this.anzeige = fmtDauer((Date.now() - this.start) / 1000); };
        tick();
        this._t = setInterval(tick, 1000);
      },
      destroy() { clearInterval(this._t); },
    }));

    /* Zeit-Formular: Dauer live berechnen */
    window.Alpine.data("zeitformular", (cfg = {}) => ({
      modus: cfg.modus || "zeiten",
      beginn: cfg.beginn || "",
      ende: cfg.ende || "",
      pause: cfg.pause || 0,
      get dauerText() {
        const a = minuten(this.beginn);
        const b = minuten(this.ende);
        if (a === null || b === null) return "";
        let d = b - a;
        if (d < 0) d += 24 * 60;
        d -= parseInt(this.pause || 0, 10) || 0;
        if (d <= 0) return "Pause länger als Arbeitszeit";
        return stundenText(d);
      },
      get mitternacht() {
        const a = minuten(this.beginn);
        const b = minuten(this.ende);
        return a !== null && b !== null && b < a;
      },
      jetzt(feld) {
        const d = new Date();
        this[feld] = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
      },
    }));
  });

  /* Dialoge: Escape schließt */
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const d = document.querySelector("#dialog .overlay");
      if (d) d.remove();
    }
  });
})();
