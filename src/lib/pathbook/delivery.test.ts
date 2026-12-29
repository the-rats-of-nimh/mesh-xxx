import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deliveryPlan } from "./delivery.ts";
import type { Book, Candidate } from "./types.ts";

function path(id: string): Candidate {
  return {
    id,
    hops: [{ name: id, hash: id.slice(-2) }],
    heardAt: 0,
    attempts: 0,
    acks: 0,
    lastResult: "untried",
    lastTriedAt: null,
  };
}

function book(ids: string[]): Book {
  return { candidates: ids.map(path), committedId: null, radioSlotId: null, messages: [], returnsLogged: 0 };
}

function labels(steps: ReturnType<typeof deliveryPlan>): string[] {
  return steps.map((step) => (step.kind === "direct" ? `${step.attempt}:${step.pathId}` : `flood:${step.attempt}`));
}

describe("delivery plan", () => {
  it("retries the only path twice, then floods", () => {
    assert.deepEqual(labels(deliveryPlan(book(["only"]))), ["0:only", "1:only", "flood:2"]);
  });

  it("tries the best two paths once each", () => {
    assert.deepEqual(labels(deliveryPlan(book(["a", "b", "c"]))), ["0:a", "1:b", "flood:2"]);
  });

  it("does not spend more than two direct tries when more are asked for", () => {
    assert.deepEqual(labels(deliveryPlan(book(["a", "b", "c", "d", "e", "f"]), 8)), ["0:a", "1:b", "flood:2"]);
  });

  it("never repeats an attempt number, because a repeat is dropped as a duplicate packet", () => {
    for (const count of [0, 1, 2, 3, 8]) {
      for (const budget of [0, 1, 2, 3, 9]) {
        const ids = Array.from({ length: count }, (_, index) => `p${index}`);
        const attempts = deliveryPlan(book(ids), budget).map((step) => step.attempt);
        assert.equal(new Set(attempts).size, attempts.length);
        // Two bits on the air. A larger number would alias an earlier attempt's ack.
        assert.ok(attempts.every((attempt) => attempt >= 0 && attempt <= 3));
      }
    }
  });

  it("floods twice when nothing is stored", () => {
    assert.deepEqual(deliveryPlan(book([])), [
      { kind: "flood", attempt: 0 },
      { kind: "flood", attempt: 1 },
    ]);
  });
});
