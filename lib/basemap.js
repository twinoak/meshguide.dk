// basemap.js - the OpenFreeMap base layer shared by the two maps, plus a note
// over the map when it cannot be fetched.
//
// Markers and region outlines are drawn by Leaflet from data on meshguide.dk;
// only the base map (coastlines, roads, place names) comes from
// tiles.openfreemap.org. Brave Shields blocks that host's /planet path as a
// third-party request (the style JSON still loads, the TileJSON and the tiles
// do not), which leaves the markers floating on a black square with nothing
// to say why. MapLibre reports every failed request for the style, its
// TileJSON, sprites, glyphs or tiles as an "error" event whose error is an
// AJAXError (the request's url and status), so the note is shown on the first
// such error and hidden again if a tile does arrive later.

export const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/dark";
export const BASEMAP_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-bidragydere &copy; <a href="https://openfreemap.org/">OpenFreeMap</a>';
export const BASEMAP_NOTE = "Kortet kunne ikke indlæses, måske på grund af en adblocker";

// MapLibre's AJAXError: a request that failed (status 0 when the browser or
// an extension blocked it, otherwise the HTTP status). Other errors (style
// validation, WebGL) are not about fetching the map.
export function isRequestError(err) {
  return !!err && typeof err.url === "string" && typeof err.status === "number";
}

// Adds the base layer to a Leaflet map whose container is `container`, and
// the note element the container shows while the base map is missing.
export function addBaseMap(map, container) {
  const layer = L.maplibreGL({ style: BASEMAP_STYLE, attribution: BASEMAP_ATTRIBUTION }).addTo(map);
  const note = document.createElement("div");
  note.className = "map-note";
  note.textContent = BASEMAP_NOTE;
  note.hidden = true;
  container.appendChild(note);
  const gl = layer.getMaplibreMap();
  gl.on("error", e => {
    console.error(e.error); // MapLibre itself only logs errors nobody listens to
    if (isRequestError(e.error)) note.hidden = false;
  });
  gl.on("data", e => {
    if (e.dataType === "source" && e.tile) note.hidden = true; // a tile arrived: the base map is loading after all
  });
  return layer;
}
