import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ackCredit, ackDeadline, ackWasMiss } from "./ack.ts";

describe("ack timing", () => {
  it("does not let a one-second estimate retire a two-hop path", () => {
    assert.equal(ackDeadline(200, 2), 9000);
  });

  it("keeps a longer radio estimate", () => {
    assert.equal(ackDeadline(15000, 2), 16000);
  });

  it("credits the path the radio learned, not the one now in flight", () => {
    const credit = ackCredit(["path-a", "path-b"], "path-b", "path-a");
    assert.equal(credit, "path-a");
    assert.equal(ackWasMiss("path-a", ["path-a"]), true);
  });

  it("credits the path in flight when the radio learned nothing new", () => {
    assert.equal(ackCredit(["path-a"], "path-a", null), "path-a");
  });
});
