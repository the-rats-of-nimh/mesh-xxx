import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeRadio, parseSelfFrame } from "./self.ts";

function frame(lat: number, lon: number, offset: number): Uint8Array {
  const bytes = new Uint8Array(80);
  bytes[0] = 5;
  const view = new DataView(bytes.buffer);
  view.setInt32(offset, Math.round(lat * 1_000_000), true);
  view.setInt32(offset + 4, Math.round(lon * 1_000_000), true);
  const name = new TextEncoder().encode("Pocket");
  bytes.set(name, 58);
  return bytes;
}

describe("self info", () => {
  it("reads the pinned advert position after the public key", () => {
    const self = parseSelfFrame(frame(37.0965, -113.5684, 36));
    assert.equal(self.answered, true);
    assert.equal(self.name, "Pocket");
    assert.ok(self.lat && Math.abs(self.lat - 37.0965) < 0.0001);
    assert.ok(self.lon && Math.abs(self.lon - -113.5684) < 0.0001);
  });

  it("does not mistake the frequency and bandwidth for a pin", () => {
    const bytes = frame(0, 0, 36);
    const view = new DataView(bytes.buffer);
    view.setUint32(48, 910_525, true);
    view.setUint32(52, 62_500, true);
    const self = parseSelfFrame(bytes);
    assert.equal(self.lat, null);
    assert.equal(self.lon, null);
  });

  it("reads the companion public key", () => {
    const bytes = frame(37.1, -113.5, 36);
    bytes[4] = 0xab;
    bytes[35] = 0xcd;
    const self = parseSelfFrame(bytes);
    assert.equal(self.publicKey?.slice(0, 2), "ab");
    assert.equal(self.publicKey?.slice(-2), "cd");
    assert.equal(self.publicKey?.length, 64);
  });

  it("flags a radio that is not on the US mesh preset", () => {
    assert.match(
      describeRadio({ name: "Pocket", lat: null, lon: null, radio: { freqHz: 869_525, bwHz: 62_500, sf: 8, cr: 5 } }),
      /Not the US mesh preset/,
    );
    assert.equal(
      describeRadio({ name: "Pocket", lat: null, lon: null, radio: { freqHz: 910_525, bwHz: 62_500, sf: 7, cr: 5 } }).includes("Not the US"),
      false,
    );
  });

  it("reports an answer with no pin when both fields are zero", () => {
    const self = parseSelfFrame(frame(0, 0, 36));
    assert.equal(self.answered, true);
    assert.equal(self.lat, null);
    assert.equal(self.lon, null);
  });
});
