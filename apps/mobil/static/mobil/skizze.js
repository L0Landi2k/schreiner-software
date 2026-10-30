/* Skizze: Zeichnen mit Finger oder Stift (Pointer Events), Farben, Stärken, Radierer, Rückgängig.
   Gespeichert wird ein PNG mit weißem Hintergrund – über die Warteschlange, also auch offline. */
document.addEventListener("alpine:init", () => {
  window.Alpine.data("skizze", (cfg) => ({
    projekt: cfg.projekt,
    zurueck: cfg.zurueck,
    farben: ["#1f2328", "#c0392b", "#1f6fd1", "#2e7d4f", "#b26a00"],
    staerken: [2, 4, 8],
    farbe: "#1f2328",
    staerke: 4,
    radierer: false,
    raster: true,
    striche: [],
    aktuell: null,
    titel: "",
    beschaeftigt: false,
    _ctx: null,
    _dpr: 1,
    _b: 0,
    _h: 0,

    init() {
      this.titel = "Skizze " + new Date().toLocaleDateString("de-DE") + " " + new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      this.$nextTick(() => this.groesse());
      let t = null;
      window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => this.groesse(), 150); });
      window.addEventListener("beforeunload", (e) => {
        if (this.striche.length && !this._gespeichert) { e.preventDefault(); e.returnValue = ""; }
      });
    },

    groesse() {
      const c = this.$refs.leinwand;
      const b = this.$refs.rahmen.clientWidth;
      const frei = window.innerHeight - c.getBoundingClientRect().top - window.scrollY * 0 - 210;
      const h = Math.max(320, Math.min(Math.round(b * 1.25), frei > 320 ? frei : 420));
      this._dpr = Math.min(window.devicePixelRatio || 1, 3);
      this._b = b;
      this._h = h;
      c.width = Math.round(b * this._dpr);
      c.height = Math.round(h * this._dpr);
      c.style.height = h + "px";
      this._ctx = c.getContext("2d");
      this._ctx.setTransform(this._dpr, 0, 0, this._dpr, 0, 0);
      this.neuZeichnen();
    },

    punkt(ev) {
      const r = this.$refs.leinwand.getBoundingClientRect();
      const druck = ev.pointerType === "pen" && ev.pressure > 0 ? ev.pressure : 0.5;
      // relativ zur Breite speichern, damit eine Größenänderung die Zeichnung nicht verschiebt
      return [(ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height, druck];
    },

    druck(ev) {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      ev.preventDefault();
      this.$refs.leinwand.setPointerCapture(ev.pointerId);
      this.aktuell = { farbe: this.radierer ? "#ffffff" : this.farbe, staerke: this.radierer ? 22 : this.staerke, radierer: this.radierer, punkte: [this.punkt(ev)] };
      this.zeichneStrich(this.aktuell);
    },

    zug(ev) {
      if (!this.aktuell) return;
      ev.preventDefault();
      const ereignisse = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
      for (const e of ereignisse.length ? ereignisse : [ev]) this.aktuell.punkte.push(this.punkt(e));
      this.zeichneStrich(this.aktuell, true);
    },

    los() {
      if (!this.aktuell) return;
      this.striche.push(this.aktuell);
      this.aktuell = null;
    },

    zeichneStrich(s, nurEnde) {
      const ctx = this._ctx;
      if (!ctx) return;
      const pts = s.punkte;
      const b = this._b, h = this._h;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = s.farbe;
      ctx.fillStyle = s.farbe;
      ctx.globalCompositeOperation = s.radierer ? "destination-out" : "source-over";
      if (pts.length === 1) {
        const [x, y, p] = pts[0];
        ctx.beginPath();
        ctx.arc(x * b, y * h, (s.staerke * (0.5 + p)) / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }
      const start = nurEnde ? Math.max(1, pts.length - 4) : 1;
      for (let i = start; i < pts.length; i++) {
        const [x0, y0, p0] = pts[i - 1];
        const [x1, y1, p1] = pts[i];
        ctx.lineWidth = s.staerke * (0.5 + (p0 + p1) / 2);
        ctx.beginPath();
        ctx.moveTo(x0 * b, y0 * h);
        ctx.lineTo(x1 * b, y1 * h);
        ctx.stroke();
      }
      ctx.restore();
    },

    neuZeichnen() {
      const ctx = this._ctx;
      if (!ctx) return;
      ctx.clearRect(0, 0, this._b, this._h);
      for (const s of this.striche) this.zeichneStrich(s);
    },

    rueckgaengig() {
      this.striche.pop();
      this.neuZeichnen();
    },

    leeren() {
      if (!this.striche.length || !confirm("Ganze Skizze löschen?")) return;
      this.striche = [];
      this.neuZeichnen();
    },

    async speichern() {
      if (this.beschaeftigt || !this.striche.length) return;
      this.beschaeftigt = true;
      try {
        // Export: weißer Hintergrund, feines Raster, Zeichnung darüber
        const quelle = this.$refs.leinwand;
        const out = document.createElement("canvas");
        out.width = quelle.width;
        out.height = quelle.height;
        const ctx = out.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, out.width, out.height);
        if (this.raster) {
          ctx.strokeStyle = "#e9eef2";
          ctx.lineWidth = 1;
          const schritt = 20 * this._dpr;
          for (let x = schritt; x < out.width; x += schritt) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, out.height); ctx.stroke(); }
          for (let y = schritt; y < out.height; y += schritt) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(out.width, y + 0.5); ctx.stroke(); }
        }
        ctx.drawImage(quelle, 0, 0);
        const blob = await new Promise((r) => out.toBlob(r, "image/png"));
        if (!blob) throw new Error("Export fehlgeschlagen");
        const r = await Baustelle.erfassen({
          url: "/m/api/skizze/",
          felder: [["projekt", this.projekt], ["titel", this.titel || "Skizze"], ["datei", blob, "skizze.png"]],
          art: "skizze",
          titel: "Skizze · " + (cfg.nummer || ""),
        });
        if (r.status !== "fehler") {
          this._gespeichert = true;
          setTimeout(() => { location.href = this.zurueck; }, 600);
        }
      } catch (e) {
        Baustelle.toast("Skizze konnte nicht gespeichert werden.", true);
      } finally {
        this.beschaeftigt = false;
      }
    },
  }));
});
