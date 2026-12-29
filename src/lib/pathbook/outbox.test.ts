import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IN_FLIGHT_CAP, ackTarget, afterMiss, inFlightCount, markAccepted, nextQueued, nextSenderTimestamp, planStep, settleStored } from "./outbox.ts";
import type { Book, ChatMessage, DeskFile } from "./types.ts";

function text(partial: Partial<ChatMessage> & Pick<ChatMessage, "id">): ChatMessage {
  return {
    from: "me",
    text: partial.id,
    at: 0,
    pathId: null,
    result: "queued",
    ...partial,
  };
}

function book(messages: ChatMessage[], ids: string[] = ["a", "b"]): Book {
  return {
    candidates: ids.map((id) => ({
      id,
      hops: [{ name: id, hash: id }],
      heardAt: 0,
      attempts: 0,
      acks: 0,
      lastResult: "untried" as const,
      lastTriedAt: null,
    })),
    committedId: null,
    radioSlotId: null,
    messages,
    returnsLogged: 0,
  };
}

function desk(books: Record<string, Book>): DeskFile {
  return {
    activeId: Object.keys(books)[0] ?? "",
    contacts: [],
    books,
    repeaters: [],
    trafficRegion: "imw",
    hideOutside: false,
    source: "radio",
  };
}

describe("outbound queue", () => {
  it("sends the oldest queued text first, and a retry waits behind a newer one", () => {
    const file = desk({
      ada: book([
        text({ id: "old", at: 1, queuedAt: 1 }),
        text({ id: "retry", at: 2, queuedAt: 50 }),
      ]),
      bee: book([text({ id: "newer", at: 3, queuedAt: 20 })]),
    });
    assert.equal(nextQueued(file, new Set())?.message.id, "old");
    assert.equal(nextQueued(file, new Set(["old"]))?.message.id, "newer");
    assert.equal(nextQueued(file, new Set(["old", "newer"]))?.message.id, "retry");
  });

  it("holds the ninth text while eight acks are still out", () => {
    const pending = Array.from({ length: IN_FLIGHT_CAP }, (_, index) => text({ id: `p${index}`, result: "pending", ackCrc: index }));
    const file = desk({ ada: book([...pending, text({ id: "wait", queuedAt: 1 })]) });
    assert.equal(inFlightCount(file), 8);
    assert.equal(nextQueued(file, new Set()), null);
  });

  it("gives two texts in the same second different timestamps", () => {
    const now = Date.UTC(2026, 11, 16, 18, 35, 0);
    const first = nextSenderTimestamp(now, []);
    const second = nextSenderTimestamp(now + 100, [text({ id: "a", senderTimestamp: first })]);
    assert.equal(second, first + 1);
  });

  it("walks the book one transmission at a time", () => {
    const page = book([]);
    assert.equal(planStep(page, [], "imw", 0)?.step.kind, "direct");
    assert.equal(planStep(page, [], "imw", 0)?.step.kind === "direct" && planStep(page, [], "imw", 0)?.directNumber, 1);
    assert.equal(planStep(page, [], "imw", 4)?.step.kind, "flood");
    assert.equal(planStep(page, [], "imw", 5), null);
  });

  it("puts a missed direct back on the tail and ends a flood", () => {
    const missed = afterMiss(text({ id: "m", route: "direct", pathId: "a", sentCount: 1 }), { kind: "direct", pathId: "b", attempt: 1 }, 90);
    assert.equal(missed.result, "queued");
    assert.equal(missed.queuedAt, 90);
    assert.deepEqual(missed.missedPaths, ["a"]);
    const flooded = afterMiss(text({ id: "f", route: "flood", pathId: "a" }), null, 90);
    assert.equal(flooded.result, "flooded");
    assert.equal(flooded.pathId, null);
    const stopped = afterMiss(text({ id: "r", route: "direct", pathId: "a", radioFlooded: true }), { kind: "flood", attempt: 0 }, 90);
    assert.equal(stopped.result, "flooded");
    assert.equal(stopped.pathId, "a");
  });

  it("keeps a live ack across a reload and drops a finished wait", () => {
    const live = settleStored(text({ id: "live", result: "pending", ackCrc: 4, ackUntil: 500, sending: true }), 100);
    assert.equal(live.result, "pending");
    assert.equal(live.sending, undefined);
    const done = settleStored(text({ id: "done", result: "pending", ackCrc: 4, ackUntil: 50 }), 100);
    assert.equal(done.result, "timeout");
    const queued = settleStored(text({ id: "q", result: "queued", sending: true }), 100);
    assert.equal(queued.result, "queued");
    assert.equal(queued.sending, undefined);
  });

  it("credits the path the radio learned on a flood, and revises a direct that already missed", () => {
    const direct = ackTarget(text({ id: "d", route: "direct", pathId: "b", missedPaths: ["a"] }), "a", 2);
    assert.deepEqual(direct, { kind: "path", pathId: "a", revise: true });
    const flood = ackTarget(text({ id: "f", route: "flood", missedPaths: ["a"] }), "learned", 2);
    assert.deepEqual(flood, { kind: "path", pathId: "learned", revise: false });
    const fresh = ackTarget(text({ id: "n", route: "flood" }), null, 0);
    assert.deepEqual(fresh, { kind: "new-direct" });
  });

  it("records the ack hash on the accepted text and advances the try count", () => {
    const accepted = markAccepted(text({ id: "s", sentCount: 1 }), {
      pathId: "a",
      attempt: 1,
      route: "direct",
      ackCrc: 9,
      ackUntil: 40,
      sentAt: 10,
      radioFlooded: false,
    });
    assert.equal(accepted.result, "pending");
    assert.equal(accepted.ackCrc, 9);
    assert.equal(accepted.sentCount, 2);
    assert.equal(accepted.sending, undefined);
  });
});
