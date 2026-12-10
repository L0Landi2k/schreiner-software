// Belege als PDF erzeugen und direkt versenden: über Outlook (Microsoft Graph, Recht Mail.Send),
// über „Teilen“ am Handy (PDF als Anhang in der Mail-App) oder als Download plus E-Mail-Programm.
// Nur Methoden, keine Getter.
import { pdfAusPapier } from "./pdf.js";

const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const b64 = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
function outlookBereitText(o, guid) {
  if (!o.clientId.trim() || !o.tenantId.trim()) return "Anwendungs-ID und Verzeichnis-ID fehlen noch (kommen von der IT).";
  if (!guid.test(o.clientId.trim())) return "Die Anwendungs-ID hat nicht das übliche Format (8-4-4-4-12 Zeichen).";
  return "Beide Kennungen sind eingetragen.";
}
const dateiname = (t) => t.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "_").slice(0, 80) + ".pdf";

export function versand() {
  return {
    pdfLaeuft: false,
    msTest: null,

    /** Was gerade in der Druckansicht steht: Art, Name, Empfänger, Betreff, Text. */
    belegInfo() {
      const d = this.druck || {};
      const firma = this.db.firma;
      if (d.art === "angebot") {
        const p = this.druckProjekt, k = this.kunde(p?.kundeId);
        const titel = `${d.nachtrag ? "Nachtragsangebot" : "Angebot"} ${p.angebotNr}${d.nachtrag ? "-N" : ""}`;
        return { art: "angebot", projekt: p, titel, an: k?.email || "", betreff: `${titel}: ${p.betreff || p.titel}`, text: this.versandText("angebotMail", p, k, titel) };
      }
      if (d.art === "rechnung") {
        const r = this.druckRechnung(), p = this.db.projekte.find((x) => x.id === r.projektId), k = r.kunde || this.kunde(p?.kundeId);
        const titel = `${r.art} ${r.nr}`;
        return { art: "rechnung", rechnung: r, projekt: p, titel, an: k?.email || "", betreff: `${titel}: ${r.betreff || p?.titel || ""}`.replace(/:\s*$/, ""), text: this.versandText("rechnungMail", p, k, titel) };
      }
      if (d.art === "abnahme") {
        const p = this.druckAbnahme(), k = this.kunde(p?.kundeId);
        const titel = `Abnahmeprotokoll ${p.nr}`;
        return { art: "abnahme", projekt: p, titel, an: k?.email || "", betreff: `${titel}: ${p.titel}`, text: this.versandText("abnahmeMail", p, k, titel) };
      }
      const b = this.druckBestellung;
      if (b) {
        const l = this.lieferant(b.lieferantId);
        const titel = `${b.art === "Muster" ? "Musteranfrage" : "Bestellung"} ${b.nr}`;
        return { art: "bestellung", bestellung: b, titel, an: l?.email || "", betreff: titel, text: (this.db.texte[b.art === "Muster" ? "muster" : "bestellung"] || "") + "\n\n" + this.db.texte.gruss + "\n" + firma.name };
      }
      return { art: "", titel: "Beleg", an: "", betreff: "", text: "" };
    },
    versandText(schluessel, p, k, titel) {
      const vorlage = this.db.texte[schluessel] || "{anrede}\n\nanbei erhalten Sie {beleg}.";
      return vorlage.replaceAll("{anrede}", this.anrede(p, k || {})).replaceAll("{angebot}", p?.angebotNr || "").replaceAll("{betreff}", p?.betreff || p?.titel || "").replaceAll("{beleg}", titel)
        + "\n\n" + this.db.texte.gruss + "\n" + (this.ich()?.name ? this.ich().name + "\n" : "") + this.db.firma.name + (this.db.firma.telefon ? "\nTel. " + this.db.firma.telefon : "");
    },
    /** PDF aus der gerade geöffneten Druckansicht. */
    async pdfAusDruck() {
      await this.$nextTick();
      const papier = document.querySelector(".druckansicht .papier");
      if (!papier) throw new Error("Druckansicht nicht bereit");
      await Promise.all([...papier.querySelectorAll("img")].map((i) => (i.complete ? null : i.decode().catch(() => null))));
      const info = this.belegInfo();
      const blob = await pdfAusPapier(papier, { titel: info.titel });
      return { blob, name: dateiname(info.titel), info };
    },
    async pdfHerunterladen() {
      if (this.pdfLaeuft) return;
      this.pdfLaeuft = true;
      try {
        const { blob, name } = await this.pdfAusDruck();
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (e) { this.melde("PDF konnte nicht erzeugt werden: " + (e.message || e)); }
      finally { this.pdfLaeuft = false; }
    },
    /** Versand-Dialog für den Beleg in der Druckansicht. */
    async versandStart() {
      if (this.pdfLaeuft) return;
      this.pdfLaeuft = true;
      try {
        const { blob, name, info } = await this.pdfAusDruck();
        this.dialog = { art: "versand", blob, name, groesse: blob.size, info, an: info.an, betreff: info.betreff, text: info.text, laeuft: false };
      } catch (e) { this.melde("PDF konnte nicht erzeugt werden: " + (e.message || e)); }
      finally { this.pdfLaeuft = false; }
    },
    /** Aus dem Projekt heraus: Angebot öffnen und gleich den Versand vorbereiten. */
    async angebotPerMail(p) { this.dialog = null; this.angebotZeigen(p); await this.versandStart(); },
    kannOutlookSenden() { return this.outlookBereit() && !!this.db.outlook.senden; },
    kannPdfTeilen() {
      try { return typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([new Blob(["x"])], "x.pdf", { type: "application/pdf" })] }); } catch { return false; }
    },
    async versandAbschicken(weg) {
      const d = this.dialog;
      if (!d || d.art !== "versand" || d.laeuft) return;
      const an = d.an.split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean);
      if (weg === "outlook" && !an.length) return this.melde("Bitte eine E-Mail-Adresse eintragen.");
      // Microsoft nimmt Anhänge auf diesem Weg nur bis etwa 3 MB an
      if (weg === "outlook" && d.blob.size > 2.8e6) return this.melde("Das PDF ist für den direkten Versand zu groß (über 2,8 MB, meist wegen vieler Fotos). Bitte „E-Mail-Programm“ nehmen und das PDF anhängen.");
      d.laeuft = true;
      try {
        if (weg === "outlook") {
          if (!this.msToken("senden") && !(this.msRechte() || []).includes("Mail.Send")) { this.melde("Einmal bei Microsoft anmelden (Recht zum Senden), danach den Beleg erneut senden."); return this.outlookAnmelden("senden"); }
          await this.graph("me/sendMail", { method: "POST", body: JSON.stringify({ message: {
            subject: d.betreff, body: { contentType: "Text", content: d.text },
            toRecipients: an.map((a) => ({ emailAddress: { address: a } })),
            attachments: [{ "@odata.type": "#microsoft.graph.fileAttachment", name: d.name, contentType: "application/pdf", contentBytes: await b64(d.blob) }],
          }, saveToSentItems: true }) });
          this.melde(`Gesendet an ${an.join(", ")}. Die Mail liegt in Outlook unter „Gesendete Elemente“.`);
        } else if (weg === "teilen") {
          await navigator.share({ files: [new File([d.blob], d.name, { type: "application/pdf" })], title: d.betreff, text: d.text });
        } else {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(d.blob); a.download = d.name; a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
          location.href = `mailto:${encodeURIComponent(an.join(","))}?subject=${encodeURIComponent(d.betreff)}&body=${encodeURIComponent(d.text + "\n\n[Bitte das heruntergeladene PDF " + d.name + " anhängen.]")}`;
        }
        this.versandVermerken(d.info, weg === "outlook" ? "per Outlook an " + an.join(", ") : weg === "teilen" ? "über Teilen" : "per E-Mail-Programm");
      } catch (e) {
        if (e.name === "AbortError") return; // Teilen abgebrochen
        this.melde(e.status === 403 ? "Microsoft erlaubt das Senden nicht. Die IT muss das Recht „Mail.Send“ freigeben." : "Senden fehlgeschlagen: " + (e.message || e));
        if (e.anmelden) this.outlookAnmelden("senden");
      } finally { if (this.dialog === d) d.laeuft = false; }
    },
    // ---------- Microsoft 365 selbst prüfen ----------
    async msPruefen() {
      const erg = [];
      const schritt = (name, ok, text) => erg.push({ name, ok, text });
      this.msTest = { laeuft: true, erg };
      const o = this.db.outlook, guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      try {
        schritt("Kennungen eingetragen", guid.test(o.clientId.trim()) && (guid.test(o.tenantId.trim()) || /\./.test(o.tenantId)), outlookBereitText(o, guid));
        if (!this.outlookBereit()) return;
        if (!this.msToken()) { schritt("Anmeldung bei Microsoft", false, "Noch nicht angemeldet. „Bei Microsoft anmelden“ drücken und den Test danach wiederholen."); return; }
        try { const me = await this.graph("me?$select=displayName,userPrincipalName"); schritt("Anmeldung bei Microsoft", true, `Angemeldet als ${me.displayName || ""} (${me.userPrincipalName || this.geraet.msKonto || ""}).`); }
        catch (e) { schritt("Anmeldung bei Microsoft", false, String(e.message || e)); return; }
        const rechte = this.msRechte();
        const noetig = [["Files.ReadWrite.All", "Teamdatei und Fotos"], [o.kategorien ? "Mail.ReadWrite" : "Mail.Read", "Posteingang"], ...(o.senden ? [["Mail.Send", "Belege direkt senden"]] : [])];
        if (rechte) for (const [r, wofuer] of noetig) schritt(`Recht ${r}`, rechte.includes(r) || (r === "Mail.Read" && rechte.includes("Mail.ReadWrite")), rechte.includes(r) ? `Freigegeben (${wofuer}).` : `Fehlt in dieser Anmeldung (${wofuer}). Entweder hat die IT es nicht freigegeben, oder dieses Gerät hat sich ohne diesen Zweck angemeldet: einmal die passende Funktion benutzen, dann wird es angefragt.`);
        else schritt("Rechte", null, "Die Rechte lassen sich aus der Anmeldung nicht auslesen; die folgenden Schritte zeigen, was geht.");
        try { const box = await this.graph(`${o.postfach.trim() ? "users/" + encodeURIComponent(o.postfach.trim()) + "/" : "me/"}mailFolders/inbox?$select=totalItemCount,unreadItemCount`); schritt("Posteingang lesen", true, `${box.totalItemCount} Mails, davon ${box.unreadItemCount} ungelesen.`); }
        catch (e) { schritt("Posteingang lesen", false, e.status === 403 ? "Kein Zugriff (Recht Mail.Read bzw. Zugriff aufs gemeinsame Postfach fehlt)." : String(e.message || e)); }
        const c = this.geraet.cloud;
        if (!c) schritt("Teamdatei", null, "Dieses Gerät ist noch mit keiner Teamdatei über Microsoft 365 verbunden (Einstellungen, Daten).");
        else {
          try {
            const m = await this.graph(`drives/${c.drive}/items/${c.id}?select=id,name,size,lastModifiedDateTime,@microsoft.graph.downloadUrl`);
            schritt("Teamdatei", true, `${m.name}, ${Math.round((m.size || 0) / 1024)} KB, zuletzt geändert ${new Date(m.lastModifiedDateTime).toLocaleString("de-DE")}.`);
            schritt("Download der Teamdatei", true, m["@microsoft.graph.downloadUrl"] ? "Über die kurzlebige Download-Adresse." : "Ohne Download-Adresse, über die Anmeldung (Ersatzweg).");
          } catch (e) { schritt("Teamdatei", false, e.status === 403 ? "Kein Zugriff auf die Teamdatei. Freigabe in OneDrive prüfen." : String(e.message || e)); }
          try {
            const ordner = await this.fotoOrdner();
            if (!ordner) schritt("Ordner für Fotos", false, "Der Ordner der Teamdatei ist nicht erreichbar. Im Büro den Ordner „Schreiner-Plattform“ statt nur der Datei teilen.");
            else { const f = await this.graph(`${ordner}/children?$select=name,folder&$top=50`); const fo = (f.value || []).find((x) => x.name === "Fotos"); schritt("Ordner für Fotos", true, fo ? `Ordner „Fotos“ mit ${fo.folder?.childCount ?? "?"} Fotos.` : "Erreichbar; der Ordner „Fotos“ entsteht beim ersten Foto."); }
          } catch (e) { schritt("Ordner für Fotos", false, e.status === 403 || e.status === 404 ? "Kein Zugriff auf den Ordner der Teamdatei. Im Büro den Ordner „Schreiner-Plattform“ (nicht nur die Datei) für den Betrieb freigeben und dieses Gerät über den neuen Link verbinden. Bis dahin bleiben Fotos nur auf diesem Gerät." : String(e.message || e)); }
          const offen = await this.fotosOffen().catch(() => 0);
          if (offen) schritt("Fotos dieses Geräts", null, `${offen} Foto${offen === 1 ? " wartet" : "s warten"} noch auf das Hochladen und ${offen === 1 ? "liegt" : "liegen"} bisher nur auf diesem Gerät.`);
        }
      } finally { this.msTest.laeuft = false; }
    },
    async msTestKopieren() {
      const t = (this.msTest?.erg || []).map((e) => `${e.ok === true ? "OK" : e.ok === false ? "FEHLER" : "HINWEIS"} – ${e.name}: ${e.text}`).join("\n");
      try { await navigator.clipboard.writeText("Verbindungstest Microsoft 365, " + new Date().toLocaleString("de-DE") + "\n" + t); this.melde("Ergebnis kopiert."); } catch { this.melde("Kopieren nicht möglich."); }
    },
    versandVermerken(info, wie) {
      const p = info.projekt;
      if (info.art === "angebot" && p && !this.druck?.nachtrag) { this.dialog = null; this.druck = null; this.angebotAlsGesendet(p); return; }
      if (info.art === "rechnung" && info.rechnung && !info.rechnung.versendet) info.rechnung.versendet = heute();
      if (p) this.verlauf(p, `${info.titel} gesendet ${wie}`);
      this.dialog = null;
    },
  };
}
