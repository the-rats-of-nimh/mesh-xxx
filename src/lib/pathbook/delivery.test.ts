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
  it("retries the only path four times, then floods", () => {
    assert.deepEqual(labels(deliveryPlan(book(["only"]), [], "imw")), [
      "0:only",
      "1:only",
      "2:only",
      "3:only",
      "flood:0",
    ]);
  });

  it("round-robins a budget of four across the ranked paths", () => {
    assert.deepEqual(labels(deliveryPlan(book(["a", "b", "c"]), [], "imw")), [
      "0:a",
      "1:b",
      "2:c",
      "3:a",
      "flood:0",
    ]);
  });

  it("does not spend more than four attempts when more paths or retries are asked for", () => {
    assert.deepEqual(labels(deliveryPlan(book(["a", "b", "c", "d", "e", "f"]), [], "imw", 8)), [
      "0:a",
      "1:b",
      "2:c",
      "3:d",
      "flood:0",
    ]);
  });

  it("floods once when nothing is stored", () => {
    assert.deepEqual(deliveryPlan(book([]), [], "imw"), [{ kind: "flood", attempt: 0 }]);
  });
});