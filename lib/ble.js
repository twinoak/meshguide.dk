// ble.js - talks to a MeshCore companion over Web Bluetooth, like the phone app.
//
// The companion's BLE build (companion_radio_ble) exposes a Nordic UART Service
// (src/helpers/esp32/SerialBLEInterface.cpp and nrf52/SerialBLEInterface.cpp):
//
// - service 6E400001-B5A3-F393-E0A9-E50E24DCCA9E, advertised, device name
//   "MeshCore-<node name>";
// - RX 6E400002-… (write): one GATT write = one companion frame (no '<'/length
//   header as on USB);
// - TX 6E400003-… (notify): one notification = one frame;
// - both require an encrypted, MITM-protected link, so the first access needs a
//   pairing with the device's PIN (random and shown on the display for boards
//   that have one and no PIN set, else 123456 or the PIN set in the app). On
//   Windows, macOS and ChromeOS a pairing dialog appears by itself; on Linux
//   see bluetoothSetup() below;
// - MTU is negotiated to the 176-byte frame size, so frames are never split.
//
// Repeaters and room servers have no BLE interface at all - this transport is
// for companions only. Web Bluetooth exists in Chromium browsers (Chrome, Edge,
// Brave), not in Firefox or Safari.

import { CMD_DEVICE_QUERY, CompanionLink, RESP_CODE_DEVICE_INFO } from "./serial.js";

export const NUS_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
export const NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
export const NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
export const BLE_NAME_PREFIX = "MeshCore-";

export function bluetoothSupported() {
  return typeof navigator !== "undefined" && !!navigator.bluetooth;
}

// Pages are not allowed to link to browser-internal URLs (chrome://, brave://, edge://) -
// the navigation is blocked - so these addresses are shown with a copy button instead.
export const BRAVE_BLE_FLAG = "brave://flags/#brave-web-bluetooth-api";

// What has to be set up before Bluetooth works in this browser:
//   linux     the system has to be paired with the companion first (see below)
//   chromium  false in Firefox and the like, which have no Web Bluetooth at all
//   flags     the switches to turn on, as addresses for the address bar
//
// Two switches exist, and Brave on Linux needs both:
// - Chromium hides the API on Linux ("platforms without official support"):
//   navigator.bluetooth is missing until #enable-web-bluetooth is on. So once it
//   is there, that switch is on and is left out of the list.
// - Brave blocks the API on every platform until #brave-web-bluetooth-api is on.
//   navigator.bluetooth is there either way - only requestDevice() tells (with
//   BLE_DISABLED_MESSAGE, lib/flow.js) - so it is always in the list for Brave.
//
// Pairing on Linux: Chromium does not support entering a passkey there
// (WebBluetoothPairingManagerImpl::RequestPasskey cancels the pairing), and
// BlueZ asks the desktop instead. KDE answers at any time, GNOME only while its
// Bluetooth settings are open. A companion that is already paired in the system
// works everywhere, so that is what the page tells Linux users to do first.
// Trying to connect before that can leave a bond without the PIN behind: the system
// says "paired", the companion still refuses, and a new pairing is answered with
// org.bluez.Error.AlreadyExists until the device has been removed (seen in the field).
export function bluetoothSetup(nav = navigator) {
  const ua = nav.userAgent || "";
  const linux = /\bLinux\b/.test(ua) && !/\bAndroid\b/.test(ua); // ChromeOS says "CrOS"
  const chromium = /\bChrome\/\d/.test(ua);
  const brave = "brave" in nav; // Brave's user agent is Chrome's
  const flags = [];
  if (brave) flags.push(BRAVE_BLE_FLAG);
  if (linux && chromium && !nav.bluetooth) flags.push((brave ? "brave" : /\bEdg\//.test(ua) ? "edge" : "chrome") + "://flags/#enable-web-bluetooth");
  return { linux, chromium, brave, flags };
}

export class MeshCoreBle extends CompanionLink {
  constructor(opts = {}) {
    super(opts);
    this.kind = "ble";
    this.device = null;
    this.rx = null;
    this.tx = null;
  }

  // Opens the browser's device picker (must be called from a user gesture),
  // connects, subscribes to notifications and sends the first frame. One of the
  // last two triggers the pairing: the nRF52 firmware protects both, the ESP32
  // firmware only the write. Doing both here means that a missing pairing always
  // fails here, and never after the page has said "connected".
  async connect() {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [NUS_SERVICE] }, { namePrefix: BLE_NAME_PREFIX }],
      optionalServices: [NUS_SERVICE]
    });
    this.device = device;
    this.onLog("info", "Forbinder til " + (device.name || "BLE-enhed") + " …");
    device.addEventListener("gattserverdisconnected", () => {
      this.connected = false;
      this.onLog("info", "Bluetooth-forbindelsen blev afbrudt.");
    });
    try {
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(NUS_SERVICE);
      this.rx = await service.getCharacteristic(NUS_RX);
      this.tx = await service.getCharacteristic(NUS_TX);
      this.tx.addEventListener("characteristicvaluechanged", e => {
        const v = e.target.value;
        this.receiveFrame(new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice());
      });
      await this.tx.startNotifications();
      this.connected = true;
      await this.companionCommand(Uint8Array.from([CMD_DEVICE_QUERY, 1]), "CMD_DEVICE_QUERY", { expect: [RESP_CODE_DEVICE_INFO] });
    } catch (e) {
      // Let go of the device: a companion has one connection, and while this page
      // holds it neither the phone nor the system's pairing can find it.
      await this.disconnect();
      throw e;
    }
    this.onLog("info", "Forbundet via Bluetooth til " + (device.name || "BLE-enhed"));
  }

  async disconnect() {
    this.connected = false;
    try { if (this.tx) await this.tx.stopNotifications(); } catch (e) { /* ignore */ }
    try { if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); } catch (e) { /* ignore */ }
    this.device = null;
    this.rx = null;
    this.tx = null;
  }

  // --- companion frames over GATT: one write = one frame ---
  async sendFrame(payload) {
    if (this.rx.properties.write && this.rx.writeValueWithResponse) return this.rx.writeValueWithResponse(payload);
    if (this.rx.writeValueWithoutResponse) return this.rx.writeValueWithoutResponse(payload);
    return this.rx.writeValue(payload);
  }

  // Over Bluetooth there is only the companion protocol.
  async identify() {
    const companion = await this.companionQuery();
    return companion ? { kind: "companion", ...companion } : { kind: "unknown" };
  }

  async command(cmd) {
    throw new Error("Bluetooth-forbindelsen har ingen tekst-CLI (" + cmd + ")");
  }
}
