import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ackDeadline } from "./ack.ts";

describe("ack timing", () => {
  it("does not let a one-second estimate retire a two-hop path", () => {
    assert.equal(ackDeadline(200, 2), 9000);
  });

  it("keeps a longer radio estimate", () => {
    assert.equal(ackDeadline(15000, 2), 16000);
  });
});
