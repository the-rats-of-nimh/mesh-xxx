import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_BUBBLE, bubbleInk, bubblePaint, normalizeBubble } from "./bubble.ts";

describe("bubble color", () => {
  it("keeps the current blue when nothing is saved", () => {
    const paint = bubblePaint(undefined);
    assert.equal(paint.fill, DEFAULT_BUBBLE);
    assert.equal(paint.ink, "#10110f");
    assert.notEqual(paint.flood, paint.fill);
  });

  it("picks the ink with more contrast", () => {
    assert.equal(bubbleInk("#ffffff"), "#10110f");
    assert.equal(bubbleInk("#000000"), "#ffffff");
    assert.equal(bubbleInk("#10110f"), "#ffffff");
  });

  it("treats the default and bad values as no override", () => {
    assert.equal(normalizeBubble(undefined), null);
    assert.equal(normalizeBubble(DEFAULT_BUBBLE), null);
    assert.equal(normalizeBubble("blue"), null);
    assert.equal(normalizeBubble("#C47D8A"), "#c47d8a");
  });

  it("derives a darker flood from the chosen color", () => {
    const paint = bubblePaint("#c47d8a");
    assert.equal(paint.fill, "#c47d8a");
    assert.equal(paint.flood.startsWith("#"), true);
    assert.notEqual(paint.flood, paint.fill);
  });
});
