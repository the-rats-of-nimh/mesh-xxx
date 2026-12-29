import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodePath, isFavorite, packPath, pathHopCount, pathLenToInstall, refloodDirectMiss } from "./path.ts";

describe("contact path", () => {
  it("does not treat the 64-byte buffer as 64 hops", () => {
    const path = new Uint8Array(64);
    path.set([0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x3f, 0x70, 0x81, 0x90, 0xa1, 0xb2]);
    const hops = decodePath(0x40 + 6, path);
    assert.deepEqual(hops, ["1122", "3344", "5566", "3f70", "8190", "a1b2"]);
  });

  it("reads a one-byte path by its hop count", () => {
    const path = new Uint8Array(64);
    path.set([0xa4, 0x90, 0x77]);
    assert.deepEqual(decodePath(3, path), ["a4", "90", "77"]);
  });

  it("tells a direct path from no path", () => {
    assert.equal(pathHopCount(0), 0);
    assert.equal(pathHopCount(0xff), null);
    assert.equal(pathHopCount(-1), null);
    assert.equal(packPath([], true).len, 0);
    assert.equal(packPath([]).len, 0xff);
    assert.deepEqual(decodePath(-1, new Uint8Array(64)), []);
    assert.deepEqual(decodePath(0xff, new Uint8Array(64)), []);
    assert.deepEqual(decodePath(0, new Uint8Array(64)), []);
  });

  it("trims a padded buffer whose length was the whole 64 bytes", () => {
    const path = new Uint8Array(64);
    path.set([0xa4, 0x90]);
    assert.deepEqual(decodePath(64, path), ["a4", "90"]);
  });

  it("packs a path the radio can store", () => {
    const packed = packPath([
      { hash: "1122", name: "A" },
      { hash: "3344", name: "B" },
    ]);
    assert.equal(packed.len, 0x40 + 2);
    assert.equal(packed.bytes[0], 0x11);
    assert.equal(packed.bytes[3], 0x44);
    assert.equal(packed.bytes[4], 0);
  });

  it("does not turn an unknown repeater path into a direct send", () => {
    assert.equal(pathLenToInstall(null), packPath([]).len);
    assert.equal(pathLenToInstall(undefined), 0xff);
    assert.equal(pathLenToInstall(0xff), null);
    assert.equal(pathLenToInstall(-1), null);
    assert.equal(pathLenToInstall(0), null);
    assert.equal(pathLenToInstall(3), null);
    assert.equal(refloodDirectMiss(0), true);
    assert.equal(refloodDirectMiss(0xff), false);
    assert.equal(refloodDirectMiss(-1), false);
    assert.equal(refloodDirectMiss(2), false);
  });

  it("knows the favorite flag", () => {
    assert.equal(isFavorite(0x01), true);
    assert.equal(isFavorite(0x00), false);
    assert.equal(isFavorite(0x03), true);
  });
});
