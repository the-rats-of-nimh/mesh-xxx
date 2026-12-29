import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ackDeadline } from "./ack.ts";

describe("ack timing", () => {
  it("does not let a one-second estimate retire a two-hop path", () => {
    assert.equal(ackDeadline(200, 2), 9000);
  });

  it("gives a flood time for its reply to flood back", () => {
    assert.equal(ackDeadline(3800, 0, true), 10_000);
    assert.equal(ackDeadline(15000, 0, true), 16_000);
  });

  it("keeps a longer radio estimate", () => {
    assert.equal(ackDeadline(15000, 2), 16000);
  });
});
