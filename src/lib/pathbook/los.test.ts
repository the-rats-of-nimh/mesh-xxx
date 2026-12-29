import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lineOfSight } from "./los.ts";

describe("line of sight", () => {
  it("is blocked by a ridge and clear when the ground stays under the ray", () => {
    const blocked = lineOfSight(
      [
        { distanceM: 0, elevationM: 800 },
        { distanceM: 20_000, elevationM: 2200 },
        { distanceM: 40_000, elevationM: 1800 },
      ],
      8,
      8,
    );
    const clear = lineOfSight(
      [
        { distanceM: 0, elevationM: 1500 },
        { distanceM: 10_000, elevationM: 1400 },
        { distanceM: 20_000, elevationM: 1600 },
      ],
      10,
      10,
    );
    assert.equal(blocked.clear, false);
    assert.equal(clear.clear, true);
  });
});
