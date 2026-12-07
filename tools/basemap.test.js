// Tests for lib/basemap.js: the note over a map whose base tiles cannot be
// fetched. Leaflet, MapLibre and the DOM are stubbed with the few members the
// module touches, so the rules run without a browser.

import { test } from "node:test";
import assert from "node:assert/strict";

// Stubs, installed before the module is imported.
function stubs() {
  const gl = {
    handlers: {},
    on(type, fn) { (this.handlers[type] ||= []).push(fn); },
    fire(type, event) { for (const fn of this.handlers[type] || []) fn(event); }
  };
  const layer = { addTo() { return this; }, getMaplibreMap: () => gl, options: null };
  globalThis.L = { maplibreGL(options) { layer.options = options; return layer; } };
  const container = { children: [], appendChild(el) { this.children.push(el); } };
  globalThis.document = { createElement: () => ({ className: "", textContent: "", hidden: false }) };
  return { gl, layer, container };
}
const { gl, layer, container } = stubs();
const { BASEMAP_NOTE, BASEMAP_STYLE, addBaseMap, isRequestError } = await import("../lib/basemap.js");

// MapLibre's AJAXError, as fired for a request the browser or an extension blocked (status 0).
class AJAXError extends Error {
  constructor(status, statusText, url) { super(`AJAXError: ${statusText} (${status}): ${url}`); this.status = status; this.statusText = statusText; this.url = url; }
}

test("isRequestError recognises MapLibre's AJAXError and nothing else", () => {
  assert.ok(isRequestError(new AJAXError(0, "Failed to fetch", "https://tiles.openfreemap.org/planet")));
  assert.ok(isRequestError(new AJAXError(503, "Service Unavailable", "https://tiles.openfreemap.org/planet/x/7/68/40.pbf")));
  assert.ok(!isRequestError(new Error("layers[0]: missing required property \"type\"")), "a style validation error is not a fetch failure");
  assert.ok(!isRequestError(null));
  assert.ok(!isRequestError(undefined));
});

test("the note appears on a failed base-map request and goes away when a tile arrives", () => {
  const quiet = console.error;
  const logged = [];
  console.error = e => logged.push(e);
  try {
    const returned = addBaseMap({}, container);
    assert.equal(returned, layer, "the Leaflet layer is returned");
    assert.equal(layer.options.style, BASEMAP_STYLE);
    assert.equal(container.children.length, 1, "one note element added to the map container");
    const note = container.children[0];
    assert.equal(note.className, "map-note");
    assert.equal(note.textContent, BASEMAP_NOTE);
    assert.equal(note.textContent, "Kortet kunne ikke indlæses, måske på grund af en adblocker");
    assert.ok(note.hidden, "hidden until something fails");

    // A non-request error (bad style) does not count.
    gl.fire("error", { error: new Error("layers[0]: missing required property \"type\"") });
    assert.ok(note.hidden);
    assert.equal(logged.length, 1, "every MapLibre error is still logged, since MapLibre only logs the ones nobody listens to");

    // Brave Shields: the TileJSON request is blocked.
    gl.fire("error", { error: new AJAXError(0, "Failed to fetch", "https://tiles.openfreemap.org/planet") });
    assert.ok(!note.hidden, "shown");
    // Source metadata/idle events are not tiles.
    gl.fire("data", { dataType: "source", sourceDataType: "metadata", sourceId: "openmaptiles" });
    gl.fire("data", { dataType: "style" });
    assert.ok(!note.hidden, "still shown: no tile has arrived");
    // A tile arrives (flaky network rather than a blocker): the base map is loading after all.
    gl.fire("data", { dataType: "source", tile: {}, coord: {} });
    assert.ok(note.hidden, "hidden again");
    // And a later failure shows it again.
    gl.fire("error", { error: new AJAXError(503, "Service Unavailable", "https://tiles.openfreemap.org/planet/x/7/68/40.pbf") });
    assert.ok(!note.hidden);
    assert.equal(logged.length, 3);
  } finally {
    console.error = quiet;
  }
});
