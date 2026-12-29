import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { normalizeRegion, parseScopeFrame, regionTransportKey, scopeCommand } from "./scope.ts";

function named(name: string): Uint8Array {
  const frame = new Uint8Array(48);
  frame[0] = 0x1c;
  frame.set(new TextEncoder().encode(name), 1);
  return frame;
}

describe("radio region", () => {
  it("reads the name the radio stored", () => {
    const parsed = parseScopeFrame(named("#IMW"));
    assert.equal(parsed.handled, true);
    if (parsed.handled) assert.equal(parsed.name, "IMW");
  });

  it("treats a short frame as no region", () => {
    const parsed = parseScopeFrame(new Uint8Array([0x1c]));
    assert.equal(parsed.handled, true);
    if (parsed.handled) assert.equal(parsed.name, null);
  });

  it("ignores other frames", () => {
    assert.equal(parseScopeFrame(new Uint8Array([0x00])).handled, false);
  });

  it("builds a set command whose key is the first 16 bytes of the region hash", async () => {
    assert.equal(normalizeRegion("  #imw "), "imw");
    const key = await regionTransportKey("imw");
    assert.equal(key.length, 16);
    const again = await regionTransportKey("#imw");
    assert.deepEqual(key, again);
    assert.deepEqual([...key], [...createHash("sha256").update("#imw").digest().subarray(0, 16)]);
    // The firmware hashes the name as written, so case picks a different region.
    assert.notDeepEqual(await regionTransportKey("IMW"), key);
    const command = scopeCommand("imw", key);
    assert.equal(command[0], 0x3f);
    assert.equal(command[1], "i".charCodeAt(0));
    assert.equal(command[32], key[0]);
    assert.equal(command.length, 48);
  });
});
