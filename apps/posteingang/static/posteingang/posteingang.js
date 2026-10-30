/* Posteingang: Upload mit Fortschritt (Drag & Drop, Kamera) als Alpine-Komponente. */
document.addEventListener("alpine:init", () => {
  window.Alpine.data("hochladen", (ziel, weiter) => ({
    dateien: [],
    ueber: false,
    laedt: false,
    prozent: 0,
    fehler: "",
    waehlen(ev) {
      this.dateien = [...this.dateien, ...ev.target.files];
      ev.target.value = "";
      if (this.$el.dataset.sofort !== undefined && this.dateien.length) this.senden();
    },
    fallen(ev) {
      this.ueber = false;
      const erlaubt = [...ev.dataTransfer.files].filter((d) => d.type === "application/pdf" || d.type.startsWith("image/") || d.name.toLowerCase().endsWith(".pdf"));
      this.dateien = [...this.dateien, ...erlaubt];
      if (erlaubt.length < ev.dataTransfer.files.length) this.fehler = "Nur PDF- und Bilddateien werden übernommen.";
    },
    entfernen(i) { this.dateien.splice(i, 1); },
    groesse() {
      const b = this.dateien.reduce((s, d) => s + d.size, 0);
      return b > 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
    },
    senden() {
      if (!this.dateien.length || this.laedt) return;
      const form = this.$root.closest("form") || this.$root.querySelector("form");
      const daten = new FormData(form);
      daten.delete("dateien");
      this.dateien.forEach((d) => daten.append("dateien", d, d.name));
      const xhr = new XMLHttpRequest();
      this.laedt = true;
      this.fehler = "";
      xhr.open("POST", ziel);
      const token = document.querySelector("[name=csrfmiddlewaretoken]");
      if (token) xhr.setRequestHeader("X-CSRFToken", token.value);
      xhr.setRequestHeader("X-Requested-With", "XMLHttpRequest");
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) this.prozent = Math.round((e.loaded / e.total) * 100); };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 400) {
          let ziel2 = weiter;
          try { ziel2 = JSON.parse(xhr.responseText).weiter || weiter; } catch (e) {}
          window.location = ziel2;
        } else {
          this.laedt = false;
          this.fehler = xhr.status === 403 ? "Dafür fehlt die Berechtigung." : "Hochladen fehlgeschlagen. Bitte erneut versuchen.";
        }
      };
      xhr.onerror = () => { this.laedt = false; this.fehler = "Keine Verbindung zum Server."; };
      xhr.send(daten);
    },
  }));
});
