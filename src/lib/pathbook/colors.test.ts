import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hopDelays, routeColorIndex, segmentCount } from "./colors.ts";
import { sampleBook } from "./sample.ts";

describe("route colors", () => {
  it("assigns color from stored order, not from a reordered list", () => {
    const ids = sampleBook().candidates.map((candidate) => candidate.id);
    assert.equal(routeColorIndex(ids, ids[0]!), 0);
    assert.equal(routeColorIndex(ids, ids[2]!), 2);
    assert.equal(routeColorIndex([...ids].reverse(), ids[0]!), 2);
  });

  it("counts the legs from origin through the last hop to the contact", () => {
    assert.equal(segmentCount(3), 4);
    assert.deepEqual(hopDelays(4, false), [420, 840, 1260, 1680]);
    assert.deepEqual(hopDelays(4, true), [0]);
  });
});
