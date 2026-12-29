// placename.js - a suggested repeater name from its position: DK_<postnr>_<stednavn>,
// e.g. DK_8240_Violvej. Only ever a suggestion: lib/flow.js puts it in the rename
// field, where the user edits it, saves it or cancels.
//
// The postal code and the road come from Nominatim, OpenStreetMap's address lookup.
// (The site's own postal polygons cover Fyn and Sjælland only, and DAWA, the obvious
// Danish source, closed on 1 October 2026.) Its usage policy applies -
// https://operations.osmfoundation.org/policies/nominatim/ - and shapes this file:
// - at most 1 request per second for the whole site, all users together, so there is
//   no lookup before the user clicks, one per click, and an answer is remembered;
// - OpenStreetMap is credited where the suggestion is shown (PLACE_ATTRIBUTION);
// - it must be easy to turn off: PLACE_LOOKUP = false removes the button.

import { NAME_MAX_BYTES } from "./checks.js";

export const PLACE_LOOKUP = true;
export const PLACE_ATTRIBUTION = 'Data: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";

const byteLength = s => new TextEncoder().encode(s).length;

// Shortens to `max` bytes: whole words from the end first, then single characters.
function fit(text, max) {
  let s = text;
  while (byteLength(s) > max && s.includes("_")) s = s.slice(0, s.lastIndexOf("_"));
  while (byteLength(s) > max) s = [...s].slice(0, -1).join("");
  return s;
}

// address: the "address" object of a Nominatim answer. Returns { name, place }, or
// null when it is not a Danish address with a postal code. The place is the nearest
// road, else the smallest named place around it; with neither, `place` is "" and the
// name ends with the "_" the user continues from. Spaces become "_", and what the
// firmware refuses in names (see nameProblem in checks.js) is left out.
export function suggestName(address) {
  if (!address || address.country_code !== "dk" || !/^\d{4}$/.test(address.postcode || "")) return null;
  const prefix = "DK_" + address.postcode + "_";
  const raw = address.road || address.hamlet || address.isolated_dwelling || address.village || address.suburb || address.town || address.city || "";
  const clean = raw.replace(/[\[\]\\:,?*]/g, "").trim().replace(/\s+/g, "_");
  const place = fit(clean, NAME_MAX_BYTES - byteLength(prefix));
  return { name: prefix + place, place };
}

const answers = new Map(); // "lat,lon" -> address | null

// The address nearest to the position, or null when there is none (e.g. at sea).
// Throws when the service cannot be reached or refuses.
export async function lookupAddress(lat, lon) {
  const key = Number(lat).toFixed(5) + "," + Number(lon).toFixed(5); // about 1 m
  if (answers.has(key)) return answers.get(key);
  const [la, lo] = key.split(",");
  const r = await fetch(REVERSE_URL + "?" + new URLSearchParams({ format: "jsonv2", layer: "address", zoom: "18", "accept-language": "da", lat: la, lon: lo }));
  if (!r.ok) throw new Error("HTTP " + r.status);
  const address = (await r.json()).address || null;
  answers.set(key, address);
  return address;
}
