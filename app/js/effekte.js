// Bedien-Effekte aus der gemeinsamen Vorlage (gleich in allen Projekten von Andreas).
// fxGlide und fxProgress sind unverändert übernommen (nur „export“ davor); anpassen nur über
// Texte, Optionen und die Variablen --fx-… in app.css. Einbindung in Alpine: effekteEinrichten unten.

// Startet alle Leisten in root. Rückgabe: Funktion zum Aufräumen (für React, Vue usw.).
export function fxGlide(root = document) {
  const stops = [...root.querySelectorAll('.fx-glide:not([data-fx])')].map((group) => {
    group.dataset.fx = '1';
    let last = null;
    const place = () => {
      const label = group.querySelector('input:checked')?.closest('label');
      if (!label || !label.offsetWidth) return; // nichts gewählt oder gerade unsichtbar
      const g = group.getBoundingClientRect(); // genaue Maße, offsetLeft rundet auf ganze Pixel
      const l = label.getBoundingClientRect();
      const left = l.left - g.left + group.scrollLeft;
      if (last !== null && Math.abs(left - last) > 1) group.classList.toggle('to-left', left < last);
      last = left;
      group.style.setProperty('--l', left + 'px');
      group.style.setProperty('--r', g.width - left - l.width + 'px');
      if (!group.classList.contains('is-ready')) {
        group.offsetWidth; // Startlage festschreiben, damit die Fläche beim Laden nicht hereinfliegt
        requestAnimationFrame(() => group.classList.add('is-ready'));
      }
      // Lange Leiste am Handy: gewählte Option in den sichtbaren Bereich holen
      if (left < group.scrollLeft + 4 || left + label.offsetWidth > group.scrollLeft + group.clientWidth - 4) {
        const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
        group.scrollTo({ left: left - (group.clientWidth - label.offsetWidth) / 2, behavior: calm ? 'auto' : 'smooth' });
      }
    };
    const onReset = (e) => { if (e.target.contains(group)) setTimeout(place); };
    const watch = new ResizeObserver(place);
    group.addEventListener('change', place);
    document.addEventListener('reset', onReset);
    watch.observe(group);
    group.querySelectorAll('label').forEach((l) => watch.observe(l));
    place();
    return () => {
      watch.disconnect();
      group.removeEventListener('change', place);
      document.removeEventListener('reset', onReset);
      delete group.dataset.fx;
    };
  });
  return () => stops.forEach((stop) => stop());
}

// job(report) erledigt die Arbeit: report(0 bis 100) = echter Fortschritt, report(null) = Dauer unbekannt.
// Wirft job einen Fehler, bietet der Knopf einen neuen Versuch an.
export function fxProgress(root, { job, onDone, texts = {} }) {
  const t = { busy: 'Wird hochgeladen', wait: 'Wird verarbeitet …', done: 'Datei öffnen', ready: 'Fertig', retry: 'Noch einmal versuchen', failed: 'Das hat nicht geklappt', ...texts };
  const btn = root.querySelector('.fx-progress-btn');
  const label = root.querySelector('.fx-progress-label');
  const num = root.querySelector('.fx-progress-num');
  const live = root.querySelector('.fx-progress-sr');
  const first = label.textContent;
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  let state = 'idle';

  const report = (value) => {
    if (state !== 'busy') return;
    root.classList.toggle('is-endless', value === null);
    if (value === null) { num.textContent = t.wait; return; }
    const p = Math.max(0, Math.min(100, Math.round(value)));
    root.style.setProperty('--p', p);
    num.textContent = p + ' %';
  };
  const shrink = () => {
    btn.style.width = btn.offsetWidth + 'px';
    btn.offsetWidth; // Startbreite festschreiben, sonst springt der Knopf
    root.classList.add('is-busy');
    btn.style.width = root.clientWidth + 'px';
  };
  const grow = async (text) => {
    label.textContent = text;
    // Zielbreite des neuen Knopfs messen, ohne dass man es sieht
    const from = btn.offsetWidth;
    btn.style.transition = 'none';
    root.classList.remove('is-busy');
    btn.style.width = 'auto';
    const to = btn.offsetWidth;
    root.classList.add('is-busy');
    btn.style.width = from + 'px';
    btn.offsetWidth;
    btn.style.transition = '';
    root.classList.remove('is-busy', 'is-endless');
    btn.style.width = to + 'px';
    await wait(calm() ? 0 : 300);
    btn.style.width = '';
  };
  const onClick = async () => {
    if (state === 'busy') return; // Doppelklick
    if (state === 'done') { onDone?.(); return; }
    state = 'busy';
    btn.setAttribute('aria-disabled', 'true');
    live.textContent = t.busy;
    report(0);
    shrink();
    let ok = true;
    try {
      await Promise.all([job(report), wait(calm() ? 0 : 400)]); // sehr kurze Vorgänge flackern sonst
      report(100);
      await wait(calm() ? 0 : 250);
    } catch (error) {
      ok = false;
      console.error(error);
    }
    await grow(ok ? t.done : t.retry);
    state = ok ? 'done' : 'idle';
    live.textContent = ok ? t.ready : t.failed;
    btn.removeAttribute('aria-disabled');
  };
  btn.addEventListener('click', onClick);
  return {
    reset() { if (state !== 'busy') { state = 'idle'; label.textContent = first; live.textContent = ''; } },
    destroy() { btn.removeEventListener('click', onClick); },
  };
}

/**
 * Alpine-Anbindung.
 * x-fx-glide="wert"  auf der .fx-glide-Leiste: startet sie und rückt die Fläche nach, wenn sich der
 *                    Wert per Code ändert (z. B. beim Öffnen eines Fensters), nicht nur per Klick.
 * x-fx-progress="{ job, onDone, texts }"  auf dem .fx-progress-Kasten.
 * Beides räumt auf, wenn Alpine das Element entfernt (Fenster in x-if).
 */
export function effekteEinrichten(Alpine) {
  Alpine.directive("fx-glide", (el, { expression }, { effect, evaluateLater, cleanup }) => {
    let stop = null;
    Alpine.nextTick(() => {
      if (!el.isConnected) return;
      // fxGlide startet die Leisten unterhalb von root; in einer Hülle starten, damit nur diese gemeint ist
      stop = fxGlide({ querySelectorAll: (s) => (el.matches(s) ? [el] : []) });
    });
    const nachziehen = () => el.dispatchEvent(new Event("change"));
    if (expression) {
      const lesen = evaluateLater(expression);
      effect(() => lesen(() => Alpine.nextTick(nachziehen)));
    }
    // Fenster wachsen beim Öffnen leicht (scale): danach einmal nachmessen, sonst sitzt die Fläche um Bruchteile daneben
    const fenster = el.closest(".dialog");
    fenster?.addEventListener("animationend", nachziehen);
    cleanup(() => { stop?.(); fenster?.removeEventListener("animationend", nachziehen); });
  });
  Alpine.directive("fx-progress", (el, { expression }, { evaluate, cleanup }) => {
    const knopf = fxProgress(el, evaluate(expression));
    cleanup(() => knopf.destroy());
  });
}
