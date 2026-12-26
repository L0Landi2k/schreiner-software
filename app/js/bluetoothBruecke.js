// Web-Bluetooth-Ersatz für die Store-App: Die WebView in der Android- und iPhone-App kennt kein navigator.bluetooth.
// Diese Brücke bildet genau den Teil der Web-Bluetooth-Schnittstelle nach, den das Aufmaß für den Laser braucht
// (requestDevice, gatt.connect, Dienste/Merkmale, Benachrichtigungen, Schreiben, Trennen) und reicht ihn an das
// native Plugin @capacitor-community/bluetooth-le weiter. Reine Funktionen ohne Capacitor-Abhängigkeit:
// `aufruf(plugin, methode, optionen)` und `hoeren(plugin, ereignis, rueckruf)` kommen von außen (Tests: nachgestellt).

const BASIS = "-0000-1000-8000-00805f9b34fb";
const PLUGIN = "BluetoothLe";

/** UUID wie Web Bluetooth: klein, volle 128 Bit (Zahlen und 4/8-stellige Kurzformen werden erweitert). */
export function uuidVoll(u) {
  if (typeof u === "number") return `0000${u.toString(16).padStart(4, "0")}${BASIS}`;
  const s = String(u || "").toLowerCase();
  if (/^[0-9a-f]{4}$/.test(s)) return `0000${s}${BASIS}`;
  if (/^[0-9a-f]{8}$/.test(s)) return `${s}${BASIS}`;
  return s;
}

/** iOS meldet 16-Bit-UUIDs in den Ereignisnamen in Kurzform („fde8“), Android in voller Länge. */
function uuidFormen(u) {
  const v = uuidVoll(u);
  const m = v.match(/^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/);
  return m ? [v, m[1]] : [v];
}

export function hexZuDataView(hex) {
  const s = String(hex || "").replace(/[^0-9a-f]/gi, "");
  const b = new Uint8Array(Math.floor(s.length / 2));
  for (let i = 0; i < b.length; i++) b[i] = parseInt(s.substr(i * 2, 2), 16);
  return new DataView(b.buffer);
}

export function bytesZuHex(wert) {
  const b = wert instanceof DataView ? new Uint8Array(wert.buffer, wert.byteOffset, wert.byteLength)
    : ArrayBuffer.isView(wert) ? new Uint8Array(wert.buffer, wert.byteOffset, wert.byteLength)
    : new Uint8Array(wert || []);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Fehler wie im Browser: Abbruch der Geräteauswahl ergibt NotFoundError (das Aufmaß zeigt dann nichts an). */
function fehler(f) {
  const text = String(f?.message || f || "Bluetooth-Fehler");
  const e = new Error(text);
  e.name = /cancel|abgebrochen|no device|not found|kein gerät/i.test(text) ? "NotFoundError" : /permission|berechtigung|denied/i.test(text) ? "NotAllowedError" : "NetworkError";
  return e;
}

export function bluetoothBruecke({ aufruf, hoeren }) {
  let bereit = null;
  const geraete = new Map(); // deviceId → Abmelden der Hörer des zuletzt gewählten Geräte-Objekts
  const start = () => (bereit ||= aufruf(PLUGIN, "initialize", { androidNeverForLocation: true }).catch((f) => { bereit = null; throw fehler(f); }));
  const versuch = async (methode, optionen) => { try { return await aufruf(PLUGIN, methode, optionen); } catch (f) { throw fehler(f); } };

  function merkmal(deviceId, dienstUuid, c, sammeln) {
    const m = new EventTarget();
    let hoerer = null;
    const props = c.properties || {};
    const opt = (wert) => ({ deviceId, service: dienstUuid, characteristic: m.uuid, ...(wert !== undefined ? { value: bytesZuHex(wert) } : {}) });
    Object.assign(m, {
      uuid: uuidVoll(c.uuid),
      properties: { read: !!props.read, write: !!props.write, writeWithoutResponse: !!props.writeWithoutResponse, notify: !!props.notify, indicate: !!props.indicate },
      value: null,
      oncharacteristicvaluechanged: null,
      async startNotifications() {
        if (!hoerer) {
          const melden = (d) => {
            m.value = hexZuDataView(d?.value);
            const ev = { type: "characteristicvaluechanged", target: m };
            m.dispatchEvent(Object.assign(new Event("characteristicvaluechanged"), { wert: m.value }));
            if (typeof m.oncharacteristicvaluechanged === "function") m.oncharacteristicvaluechanged(ev);
          };
          hoerer = [];
          for (const s of uuidFormen(dienstUuid)) for (const k of uuidFormen(m.uuid)) hoerer.push(await hoeren(PLUGIN, `notification|${deviceId}|${s}|${k}`, melden));
          sammeln(() => { for (const h of hoerer || []) h?.remove?.(); hoerer = null; });
        }
        await versuch("startNotifications", opt());
        return m;
      },
      async stopNotifications() {
        for (const h of hoerer || []) await h?.remove?.();
        hoerer = null;
        await versuch("stopNotifications", opt()).catch(() => {});
        return m;
      },
      async readValue() { const r = await versuch("read", opt()); m.value = hexZuDataView(r?.value); return m.value; },
      async writeValueWithResponse(wert) { await versuch("write", opt(wert)); },
      async writeValueWithoutResponse(wert) { await versuch("writeWithoutResponse", opt(wert)); },
      async writeValue(wert) { await versuch(props.write || !props.writeWithoutResponse ? "write" : "writeWithoutResponse", opt(wert)); },
    });
    return m;
  }

  function dienst(deviceId, s, sammeln) {
    const uuid = uuidVoll(s.uuid);
    const liste = (s.characteristics || []).map((c) => merkmal(deviceId, uuid, c, sammeln));
    return {
      uuid, isPrimary: true,
      async getCharacteristics(u) { return u ? liste.filter((c) => c.uuid === uuidVoll(u)) : liste; },
      async getCharacteristic(u) {
        const c = liste.find((x) => x.uuid === uuidVoll(u));
        if (!c) throw Object.assign(new Error("Merkmal nicht gefunden"), { name: "NotFoundError" });
        return c;
      },
    };
  }

  function geraet(d) {
    const g = new EventTarget();
    const id = d.deviceId;
    let verbunden = false, trennHoerer = null, dienste = null;
    // Benachrichtigungs-Hörer der Merkmale: beim Trennen und vor neuem Verbinden abmelden, sonst kämen Messwerte
    // nach dem Neuverbinden mehrfach an (Bosch setzt Rahmen aus mehreren Meldungen zusammen)
    let aufraeumen = [];
    const abmelden = () => { for (const f of aufraeumen) f(); aufraeumen = []; dienste = null; };
    const gatt = {
      device: g,
      get connected() { return verbunden; },
      async connect() {
        abmelden();
        trennHoerer ||= await hoeren(PLUGIN, `disconnected|${id}`, () => {
          verbunden = false; abmelden();
          g.dispatchEvent(new Event("gattserverdisconnected"));
        });
        await versuch("connect", { deviceId: id });
        verbunden = true;
        return gatt;
      },
      disconnect() {
        if (!verbunden) return;
        aufruf(PLUGIN, "disconnect", { deviceId: id }).catch(() => {});
      },
      async getPrimaryServices(u) {
        dienste ||= ((await versuch("getServices", { deviceId: id }))?.services || []).map((s) => dienst(id, s, (f) => aufraeumen.push(f)));
        return u ? dienste.filter((s) => s.uuid === uuidVoll(u)) : dienste;
      },
      async getPrimaryService(u) {
        const s = (await gatt.getPrimaryServices(u))[0];
        if (!s) throw Object.assign(new Error("Dienst nicht gefunden"), { name: "NotFoundError" });
        return s;
      },
    };
    geraete.get(id)?.();             // dasselbe Gerät neu gewählt: Hörer des alten Objekts abmelden
    geraete.set(id, abmelden);
    return Object.assign(g, { id, name: d.name || "", gatt });
  }

  return {
    async getAvailability() { try { await start(); return true; } catch { return false; } },
    async requestDevice(opt = {}) {
      await start();
      // Die native Auswahl kann Dienst- und Namensfilter nicht mit „oder“ verknüpfen, und manche Laser melden ihre
      // Dienste erst nach dem Verbinden: deshalb alle Geräte in der Nähe anbieten, die Dienste aber freigeben.
      const optionalServices = [...new Set([...(opt.optionalServices || []), ...(opt.filters || []).flatMap((f) => f.services || [])].map(uuidVoll))];
      const d = await versuch("requestDevice", { optionalServices });
      if (!d?.deviceId) throw Object.assign(new Error("Kein Gerät gewählt"), { name: "NotFoundError" });
      return geraet(d);
    },
  };
}
