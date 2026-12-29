// Tests for the suggested repeater name (lib/placename.js). The address objects are
// real Nominatim answers, cut down to the fields that are used.

import { test } from "node:test";
import assert from "node:assert/strict";
import { lookupAddress, suggestName } from "../lib/placename.js";
import { NAME_MAX_BYTES, nameProblem } from "../lib/checks.js";

const dk = a => ({ country_code: "dk", ...a });

test("DK_<postnr>_<stednavn> from the nearest road", () => {
  assert.deepEqual(suggestName(dk({ postcode: "8240", road: "Violvej", suburb: "Risskov", city: "Aarhus" })), { name: "DK_8240_Violvej", place: "Violvej" });
  assert.equal(suggestName(dk({ postcode: "8000", road: "Nørre Allé" })).name, "DK_8000_Nørre_Allé");
});

test("without a road: the smallest named place, then only the postal code to continue from", () => {
  assert.equal(suggestName(dk({ postcode: "7620", hamlet: "Trans", town: "Lemvig" })).name, "DK_7620_Trans");
  assert.equal(suggestName(dk({ postcode: "9990", town: "Skagen" })).name, "DK_9990_Skagen");
  assert.deepEqual(suggestName(dk({ postcode: "8680" })), { name: "DK_8680_", place: "" }); // Himmelbjerget
});

test("no suggestion outside Denmark or without a postal code", () => {
  assert.equal(suggestName({ country_code: "se", postcode: "211 20", road: "Storgatan" }), null);
  assert.equal(suggestName(dk({ road: "Violvej" })), null);
  assert.equal(suggestName(null), null);
});

test("a suggestion is always a name the firmware accepts", () => {
  // Too long: whole words go first, then characters; æ, ø and å count double.
  assert.equal(suggestName(dk({ postcode: "5000", road: "Christian den Fjerdes Allé" })).name, "DK_5000_Christian_den_Fjerdes");
  for (const road of ["Christian den Fjerdes Allé", "Ærøskøbingkøbmandsgårdsvængestræde", "Vej [nord], ved: søen?", "H.C. Andersens Boulevard", "Å"]) {
    const { name } = suggestName(dk({ postcode: "5000", road }));
    assert.equal(nameProblem(name), null, name);
    assert.ok(new TextEncoder().encode(name).length <= NAME_MAX_BYTES, name);
  }
});

test("one request per position, and errors are not remembered", async () => {
  const urls = [];
  let answer = { ok: true, json: async () => ({ address: dk({ postcode: "8240", road: "Violvej" }) }) };
  globalThis.fetch = async url => { urls.push(String(url)); return answer; };
  assert.equal((await lookupAddress(56.19586479824499, 10.243261802408343)).road, "Violvej");
  await lookupAddress(56.195864, 10.243262);
  assert.equal(urls.length, 1, "the same position is answered from memory");
  const q = new URL(urls[0]);
  assert.equal(q.host, "nominatim.openstreetmap.org");
  assert.deepEqual([q.searchParams.get("lat"), q.searchParams.get("lon"), q.searchParams.get("zoom")], ["56.19586", "10.24326", "18"]);
  // At sea Nominatim answers 200 with { error: "Unable to geocode" }.
  answer = { ok: true, json: async () => ({ error: "Unable to geocode" }) };
  assert.equal(await lookupAddress(56, 7), null);
  answer = { ok: false, status: 429 };
  await assert.rejects(lookupAddress(55, 9), /429/);
  answer = { ok: true, json: async () => ({ address: dk({ postcode: "7000" }) }) };
  assert.equal((await lookupAddress(55, 9)).postcode, "7000");
});
