// Tests for the Bluetooth setup rules (lib/ble.js), the error hints (lib/flow.js)
// and MeshCoreBle.connect() against a stubbed Web Bluetooth device.

import { test } from "node:test";
import assert from "node:assert/strict";
import { BRAVE_BLE_FLAG, MeshCoreBle, bluetoothSetup } from "../lib/ble.js";
import { bleErrorHint } from "../lib/flow.js";

const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const nav = (userAgent, { brave = false, bluetooth = false } = {}) => ({ userAgent, ...(brave ? { brave: {} } : {}), ...(bluetooth ? { bluetooth: {} } : {}) });

test("the switches each browser needs before Bluetooth works", () => {
  const flags = (ua, o) => bluetoothSetup(nav(ua, o)).flags;
  // Brave on Linux needs both. Once the API is there, the Linux switch is on; Brave's own cannot be seen.
  assert.deepEqual(flags(LINUX, { brave: true }), ["brave://flags/#brave-web-bluetooth-api", "brave://flags/#enable-web-bluetooth"]);
  assert.deepEqual(flags(LINUX, { brave: true, bluetooth: true }), [BRAVE_BLE_FLAG]);
  assert.deepEqual(flags(LINUX), ["chrome://flags/#enable-web-bluetooth"]);
  assert.deepEqual(flags(LINUX, { bluetooth: true }), []);
  assert.deepEqual(flags(LINUX + " Edg/159.0.0.0"), ["edge://flags/#enable-web-bluetooth"]);
  // Elsewhere only Brave has something to turn on.
  assert.deepEqual(flags(WINDOWS, { bluetooth: true }), []);
  assert.deepEqual(flags(WINDOWS, { brave: true, bluetooth: true }), [BRAVE_BLE_FLAG]);
  // Firefox has no such switch.
  const ff = bluetoothSetup(nav("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"));
  assert.deepEqual(ff, { linux: true, chromium: false, brave: false, flags: [] });
});

test("only desktop Linux counts as Linux", () => {
  assert.ok(bluetoothSetup(nav(LINUX)).linux);
  assert.ok(!bluetoothSetup(nav(WINDOWS)).linux);
  assert.ok(!bluetoothSetup(nav("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36")).linux);
  assert.ok(!bluetoothSetup(nav("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36")).linux);
});

test("a failed connection on Linux points at the pairing, whatever the browser called the error", () => {
  for (const msg of ["GATT operation not permitted.", "GATT Server is disconnected. Cannot perform GATT operations. (Re)connect first with `device.gatt.connect`.", "Authentication canceled."]) {
    assert.match(bleErrorHint(msg, true), /parret i Linux/);
    assert.match(bleErrorHint(msg, true), /remove/);
    assert.doesNotMatch(bleErrorHint(msg, false), /Linux/);
  }
  assert.match(bleErrorHint("Bluetooth adapter not available.", true), /slået til på computeren.*systemctl status bluetooth/);
  assert.doesNotMatch(bleErrorHint("Bluetooth adapter not available.", false), /systemctl/);
});

// A companion as the browser sees it. notify / write: what the two protected accesses do.
function stubDevice({ notify = async () => {}, write = async () => {} } = {}) {
  const log = [];
  const tx = { addEventListener(_, fn) { this.fn = fn; }, startNotifications: notify, stopNotifications: async () => { log.push("stopNotifications"); } };
  const rx = { properties: { write: true }, async writeValueWithResponse(p) { log.push("write " + p[0]); await write(p); tx.fn({ target: { value: new DataView(Uint8Array.from([13, 14]).buffer) } }); } };
  const gatt = { connected: false, async connect() { this.connected = true; return { getPrimaryService: async () => ({ getCharacteristic: async id => id.includes("0002") ? rx : tx }) }; }, disconnect() { this.connected = false; log.push("disconnect"); } };
  const device = { name: "MeshCore-Test", gatt, addEventListener() {} };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { bluetooth: { requestDevice: async () => device } } });
  return { device, log };
}

test("connect() makes the first protected write itself, so an unpaired companion never counts as connected", async () => {
  const { device, log } = stubDevice();
  const link = new MeshCoreBle();
  await link.connect();
  assert.ok(link.connected && device.gatt.connected);
  assert.deepEqual(log, ["write 22"], "CMD_DEVICE_QUERY");
});

test("a failed connect lets go of the device: nRF52 refuses the notifications, ESP32 the write", async () => {
  const refuse = async () => { throw new Error("GATT operation not permitted."); };
  for (const [board, opts] of [["nRF52", { notify: refuse }], ["ESP32", { write: refuse }]]) {
    const { device, log } = stubDevice(opts);
    const link = new MeshCoreBle();
    await assert.rejects(link.connect(), /not permitted/, board);
    assert.ok(!link.connected, board);
    assert.ok(!device.gatt.connected, board + ": the companion is free again");
    assert.equal(log.at(-1), "disconnect", board);
  }
});
