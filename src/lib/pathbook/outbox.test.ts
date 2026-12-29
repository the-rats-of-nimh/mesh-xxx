import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyAttempt, reflowBook } from "./book.ts";
import { IN_FLIGHT_CAP, ackTarget, afterMiss, findAcked, inFlightCount, markAccepted, markAcked, nextQueued, nextSenderTimestamp, planFor, planStep, settleStored } from "./outbox.ts";
import type { Book, ChatMessage, DeskFile, SentTry } from "./types.ts";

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

function sent(partial: Partial<SentTry>): SentTry {
  return { pathId: null, route: "direct", sentAt: 0, ...partial };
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

  it("walks the plan one transmission at a time", () => {
    const plan = planFor(text({ id: "m" }), book([]));
    assert.equal(planStep(plan, 0)?.step.kind, "direct");
    assert.equal(planStep(plan, 0)?.directNumber, 1);
    assert.equal(planStep(plan, 2)?.step.kind, "flood");
    assert.equal(planStep(plan, 3), null);
  });

  it("keeps the first plan while each miss re-ranks the book", () => {
    let page = reflowBook(book([], ["a", "b", "c"]));
    const message = text({ id: "m", plan: planFor(text({ id: "m" }), page) });
    const tried: string[] = [];
    for (let count = 0; ; count += 1) {
      const step = planStep(planFor(message, page), count)?.step;
      if (!step) break;
      tried.push(step.kind === "direct" ? step.pathId : "flood");
      if (step.kind === "direct") page = applyAttempt(page, step.pathId, "timeout", count);
    }
    assert.deepEqual(tried, ["a", "b", "flood"]);
  });

  it("puts a missed direct back on the tail and ends a flood", () => {
    const missed = afterMiss(text({ id: "m", route: "direct", pathId: "a", sentCount: 1, tries: [sent({ pathId: "a", ackCrc: 7 })] }), { kind: "direct", pathId: "b", attempt: 1 }, 90);
    assert.equal(missed.result, "queued");
    assert.equal(missed.queuedAt, 90);
    assert.deepEqual(missed.tries, [sent({ pathId: "a", ackCrc: 7, missed: true })]);
    const flooded = afterMiss(text({ id: "f", route: "flood", pathId: "a" }), null, 90);
    assert.equal(flooded.result, "flooded");
    const again = afterMiss(text({ id: "g", route: "flood", tries: [sent({ route: "flood", ackCrc: 8 })] }), { kind: "flood", attempt: 1 }, 90);
    assert.equal(again.result, "queued");
    assert.deepEqual(again.tries, [sent({ route: "flood", ackCrc: 8 })]);
    assert.equal(flooded.pathId, null);
    const stopped = afterMiss(text({ id: "r", route: "direct", pathId: "a", radioFlooded: true }), { kind: "flood", attempt: 2 }, 90);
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

  it("matches an ack to the try that sent it, even after a retry or a timeout", () => {
    const tries = [sent({ pathId: "a", ackCrc: 11, missed: true }), sent({ pathId: "b", ackCrc: 0xffffffff })];
    for (const result of ["queued", "pending", "timeout", "flooded"] as const) {
      const file = desk({ ada: book([text({ id: "m", result, tries })]) });
      assert.equal(findAcked(file, 11)?.tried.pathId, "a");
      assert.equal(findAcked(file, -1)?.tried.pathId, "b");
      assert.equal(findAcked(file, 12), null);
    }
    // A second try's ack still counts after delivery, but the same ack does not count twice.
    const done = desk({ ada: book([text({ id: "m", result: "acked", tries: markAcked(tries, 11, 50) })]) });
    assert.equal(findAcked(done, 11), null);
    assert.equal(findAcked(done, -1)?.tried.pathId, "b");
  });

  it("credits the path the acked try used, and revises it only if that try was scored as a miss", () => {
    assert.deepEqual(ackTarget(sent({ pathId: "a", missed: true }), "b"), { kind: "path", pathId: "a", revise: true });
    assert.deepEqual(ackTarget(sent({ pathId: "b" }), "a"), { kind: "path", pathId: "b", revise: false });
  });

  it("credits a flood only to the path it taught the radio, never to a direct try that missed", () => {
    assert.deepEqual(ackTarget(sent({ route: "flood" }), "learned"), { kind: "path", pathId: "learned", revise: false });
    assert.deepEqual(ackTarget(sent({ route: "flood" }), null), { kind: "none" });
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
      plan: [{ kind: "direct", pathId: "a", attempt: 0 }],
    });
    assert.deepEqual(accepted.tries, [sent({ pathId: "a", ackCrc: 9, sentAt: 10 })]);
    assert.equal(accepted.plan?.length, 1);
    assert.equal(accepted.result, "pending");
    assert.equal(accepted.ackCrc, 9);
    assert.equal(accepted.sentCount, 2);
    assert.equal(accepted.sending, undefined);
  });
});
