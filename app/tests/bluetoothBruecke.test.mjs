// Web-Bluetooth-Ersatz der Store-App gegen ein nachgestelltes Plugin (@capacitor-community/bluetooth-le)
import { test } from "node:test";
import assert from "node:assert/strict";
import { bluetoothBruecke, uuidVoll, hexZuDataView, bytesZuHex } from "../js/bluetoothBruecke.js";
import { DIENSTE } from "../js/laser.js";

function nachgestellt({ ios = false, abbrechen = false } = {}) {
  const aufrufe = [], hoerer = new Map();
  const kurz = (u) => (ios ? u.replace(/^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/, "$1") : u);
  const plugin = {
    initialize: () => ({}),
    requestDevice: (o) => { if (abbrechen) throw new Error("requestDevice cancelled."); return { deviceId: "AA:BB", name: "GLM 100-25 C", o }; },
    connect: () => ({}),
    disconnect: () => { hoerer.get("disconnected|AA:BB")?.forEach((f) => f({})); return {}; },
    getServices: () => ({ services: [
      { uuid: DIENSTE.boschFde8, characteristics: [{ uuid: "02a6c0d1-0451-4000-b000-fb3210111989", properties: { notify: true, write: true } }] },
      { uuid: "0000180a-0000-1000-8000-00805f9b34fb", characteristics: [] },
    ] }),
    startNotifications: () => ({}),
    write: () => ({}),
    writeWithoutResponse: () => ({}),
  };
  return {
    aufrufe,
    aufruf: async (p, m, o) => { aufrufe.push([p, m, o]); if (!plugin[m]) throw new Error("unbekannt " + m); return plugin[m](o); },
    hoeren: async (p, e, f) => { if (!hoerer.has(e)) hoerer.set(e, []); hoerer.get(e).push(f); return { remove: async () => hoerer.set(e, hoerer.get(e).filter((x) => x !== f)) }; },
    melden: (dienst, merkmal, hex) => {
      const k = `notification|AA:BB|${kurz(dienst)}|${kurz(merkmal)}`;
      (hoerer.get(k) || []).forEach((f) => f({ value: hex }));
    },
  };
}

test("UUIDs und Umwandlung wie Web Bluetooth", () => {
  assert.equal(uuidVoll(0xfde8), "0000fde8-0000-1000-8000-00805f9b34fb");
  assert.equal(uuidVoll("FDE8"), "0000fde8-0000-1000-8000-00805f9b34fb");
  assert.equal(uuidVoll("3AB10100-F831-4395-B29D-570977D5BF94"), "3ab10100-f831-4395-b29d-570977d5bf94");
  assert.deepEqual([...new Uint8Array(hexZuDataView("c0 55 10").buffer)], [0xc0, 0x55, 0x10]);
  assert.equal(bytesZuHex(new Uint8Array([0xc0, 0x55, 0x02, 0x01])), "c0550201");
  assert.equal(bytesZuHex(new DataView(new Uint8Array([1, 2, 255]).buffer)), "0102ff");
});

for (const ios of [false, true]) {
  test(`Ablauf wie im Aufmaß (${ios ? "iOS" : "Android"})`, async () => {
    const n = nachgestellt({ ios });
    const bt = bluetoothBruecke(n);
    const g = await bt.requestDevice({ filters: [{ services: [DIENSTE.leica] }, { namePrefix: "GLM" }], optionalServices: Object.values(DIENSTE) });
    const anfrage = n.aufrufe.find((a) => a[1] === "requestDevice")[2];
    assert.ok(anfrage.optionalServices.includes(DIENSTE.boschNeu) && anfrage.optionalServices.includes(DIENSTE.leica));
    assert.equal(anfrage.services, undefined, "keine Filter: alle Geräte in der Nähe anbieten");
    assert.equal(g.name, "GLM 100-25 C");
    let getrennt = 0;
    g.addEventListener("gattserverdisconnected", () => getrennt++);
    const server = await g.gatt.connect();
    assert.equal(g.gatt.connected, true);
    const dienste = await server.getPrimaryServices();
    assert.deepEqual(dienste.map((d) => d.uuid), [DIENSTE.boschFde8, "0000180a-0000-1000-8000-00805f9b34fb"]);
    const [c] = await dienste[0].getCharacteristics();
    assert.equal(c.properties.notify, true);
    const empfangen = [];
    c.oncharacteristicvaluechanged = (ev) => empfangen.push([...new Uint8Array(ev.target.value.buffer)]);
    await c.startNotifications();
    n.melden(DIENSTE.boschFde8, c.uuid, "c0550201aa");
    assert.deepEqual(empfangen, [[0xc0, 0x55, 0x02, 0x01, 0xaa]]);
    await c.writeValueWithResponse(new Uint8Array([0xc0, 0x40, 0x00]));
    const w = n.aufrufe.find((a) => a[1] === "write")[2];
    assert.deepEqual(w, { deviceId: "AA:BB", service: DIENSTE.boschFde8, characteristic: c.uuid, value: "c04000" });
    // Neu verbinden: Hörer nicht doppelt
    await c.startNotifications();
    n.melden(DIENSTE.boschFde8, c.uuid, "01");
    assert.equal(empfangen.length, 2);
    g.gatt.disconnect();
    assert.equal(getrennt, 1);
    assert.equal(g.gatt.connected, false);
  });
}

test("Nach Trennen und Neuverbinden kommt jede Meldung genau einmal an", async () => {
  const n = nachgestellt();
  const bt = bluetoothBruecke(n);
  const zaehlen = { n: 0 };
  const anmelden = async (g) => {
    await g.gatt.connect();
    const [d] = await g.gatt.getPrimaryServices();
    const [c] = await d.getCharacteristics();
    c.oncharacteristicvaluechanged = () => zaehlen.n++;
    await c.startNotifications();
    return c;
  };
  const g = await bt.requestDevice({ acceptAllDevices: true });
  const c = await anmelden(g);
  g.gatt.disconnect();          // Laser aus, „laserGetrennt“ verbindet still neu
  await anmelden(g);
  n.melden(DIENSTE.boschFde8, c.uuid, "01");
  assert.equal(zaehlen.n, 1);
  const g2 = await bt.requestDevice({ acceptAllDevices: true }); // neu gekoppelt, gleiches Gerät
  await anmelden(g2);
  zaehlen.n = 0;
  n.melden(DIENSTE.boschFde8, c.uuid, "02");
  assert.equal(zaehlen.n, 1);
});

test("Abbruch der Geräteauswahl ergibt NotFoundError (Aufmaß zeigt dann keinen Fehler)", async () => {
  const bt = bluetoothBruecke(nachgestellt({ abbrechen: true }));
  await assert.rejects(bt.requestDevice({ acceptAllDevices: true }), (e) => e.name === "NotFoundError");
});
