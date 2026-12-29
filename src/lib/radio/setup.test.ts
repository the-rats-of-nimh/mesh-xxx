import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { US_MESH, cleanSetup, setupVerdict, type SetupDraft } from "./setup.ts";

const draft: SetupDraft = {
  name: "Blaine",
  region: "imw",
  mhz: "910.525",
  bwKhz: "62.5",
  sf: "7",
  cr: "5",
  txPower: "22",
  writePin: false,
  lat: null,
  lon: null,
  maxTxPower: 22,
};

describe("radio setup", () => {
  it("turns the US preset into the radio's units", () => {
    const cleaned = cleanSetup(draft);
    assert.equal(cleaned.ok, true);
    if (!cleaned.ok) return;
    assert.equal(cleaned.setup.freqHz, US_MESH.freqKhz);
    assert.equal(cleaned.setup.bwHz, US_MESH.bwHz);
    assert.equal(cleaned.setup.sf, 7);
    assert.equal(cleaned.setup.cr, 5);
  });

  it("rejects a power the radio cannot transmit", () => {
    const cleaned = cleanSetup({ ...draft, txPower: "30" });
    assert.equal(cleaned.ok, false);
  });

  it("is ready only when the read-back matches", () => {
    const cleaned = cleanSetup(draft);
    if (!cleaned.ok) return;
    const self = {
      name: "Blaine",
      lat: null,
      lon: null,
      radio: { freqHz: US_MESH.freqKhz, bwHz: US_MESH.bwHz, sf: 7, cr: 5 },
    };
    assert.match(setupVerdict(self, "imw", cleaned.setup), /^Ready\./);
    assert.match(setupVerdict(self, "ut", cleaned.setup), /not imw/);
    assert.match(setupVerdict({ ...self, radio: { ...self.radio, freqHz: 869_525 } }, "imw", cleaned.setup), /Not the US mesh preset/);
  });
});
