// „Als Programm installieren“: Die Plattform bekommt am Laptop ein eigenes Fenster mit Symbol in Startmenü und
// Taskleiste, am Handy ein Symbol auf dem Startbildschirm. Kein App-Store, kein Download: Edge/Chrome installieren
// die Web-App selbst (beforeinstallprompt); Safari am iPhone/iPad kann das nur über „Teilen › Zum Home-Bildschirm“,
// dafür zeigt die App eine Anleitung. Nur Methoden (keine Getter), damit sie sich in die Alpine-Komponente einmischen.

let angebot = null; // gemerktes beforeinstallprompt-Ereignis
const hoerer = new Set();
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); angebot = e; hoerer.forEach((f) => f()); });
addEventListener("appinstalled", () => { angebot = null; hoerer.forEach((f) => f(true)); });

export function geraetArt(ua = navigator.userAgent, maxTouch = navigator.maxTouchPoints || 0) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouch > 1); // iPadOS meldet sich als Mac
  const android = /Android/.test(ua);
  const safari = ios && !/CriOS|FxiOS|EdgiOS/.test(ua);
  return { ios, android, safari, handy: ios || android, desktop: !ios && !android };
}

export function installieren() {
  return {
    inst: { moeglich: !!angebot, fertig: false },

    instInit() {
      hoerer.add((fertig) => { this.inst.moeglich = !!angebot; if (fertig) this.inst.fertig = true; });
      this.inst.moeglich = !!angebot;
    },
    /** Läuft die Plattform schon als installiertes Programm (eigenes Fenster/Startbildschirm)? */
    instLaeuftAlsApp() {
      return matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: window-controls-overlay)").matches || navigator.standalone === true || !!window.Capacitor?.isNativePlatform?.();
    },
    /** Hinweis auf „Heute“ zeigen? Nicht in der Demo, nicht wenn installiert oder weggeklickt. */
    instHinweis() {
      if (this.instLaeuftAlsApp() || this.inst.fertig || this.geraet.instWeg || this.istDemo?.()) return false;
      if (this.personFehlt?.()) return false;
      return this.inst.moeglich || geraetArt().ios;
    },
    instText() {
      const g = geraetArt();
      if (g.desktop) return "Mit eigenem Symbol auf dem Desktop und in der Taskleiste, startet in einem eigenen Fenster wie ein Programm.";
      return "Mit eigenem Symbol auf dem Startbildschirm, öffnet sich ohne Browserleiste wie eine App.";
    },
    async instStarten() {
      if (angebot) {
        const e = angebot;
        e.prompt();
        const { outcome } = await e.userChoice.catch(() => ({ outcome: "dismissed" }));
        if (outcome === "accepted") { angebot = null; this.inst.moeglich = false; this.inst.fertig = true; }
        return;
      }
      this.dialog = { art: "installieren" }; // Safari am iPhone/iPad oder Browser ohne Installation: Schritte zeigen
    },
    instWegklicken() { this.geraet.instWeg = true; this.geraetSpeichern(); },
    instAnleitung() {
      const g = geraetArt();
      if (g.ios && !g.safari) return ["Diese Seite in Safari öffnen (Installieren geht am iPhone nur dort).", "Unten auf „Teilen“ tippen (Viereck mit Pfeil nach oben).", "„Zum Home-Bildschirm“ wählen und „Hinzufügen“ tippen."];
      if (g.ios) return ["Unten (am iPad oben) auf „Teilen“ tippen: das Viereck mit dem Pfeil nach oben.", "Nach unten wischen und „Zum Home-Bildschirm“ wählen.", "Oben rechts „Hinzufügen“ tippen. Ab jetzt die Plattform über das Symbol öffnen."];
      if (g.android) return ["Oben rechts auf die drei Punkte tippen.", "„App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.", "Bestätigen. Ab jetzt die Plattform über das Symbol öffnen."];
      return ["Die Plattform in Microsoft Edge oder Google Chrome öffnen (Firefox kann keine Programme installieren).", "In der Adressleiste rechts auf das Symbol „App verfügbar“ (Bildschirm mit Pfeil) klicken, in Edge auch: Menü „…“ › Apps › „Diese Website als App installieren“.", "„Installieren“ klicken. Die Plattform liegt danach im Startmenü und auf Wunsch in der Taskleiste und auf dem Desktop."];
    },
  };
}
