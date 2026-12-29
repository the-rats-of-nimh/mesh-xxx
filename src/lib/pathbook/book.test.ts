import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyAttempt,
  commitPath,
  HALF_LIFE_MS,
  hopLine,
  PATH_LIMIT,
  pathIdFor,
  peekNext,
  rank,
  recordReturn,
  reliability,
  repeaterScore,
  resetAckStats,
  reviseAck,
  successRate,
  tryNext,
} from "./book.ts";
import { sampleBook, SCRIPTED_RETURNS } from "./sample.ts";
import type { Candidate, PathResult } from "./types.ts";

const NOW = 1_800_000_000_000;

function route(hops: number, acks: number, attempts: number, last: PathResult, lastTriedAt = NOW): Candidate {
  return {
    id: `path-${hops}-${acks}-${attempts}`,
    hops: Array.from({ length: hops }, (_, index) => ({ hash: `a${index}`, name: `A${index}` })),
    heardAt: 0,
    attempts,
    acks,
    lastResult: last,
    lastTriedAt: attempts === 0 ? null : lastTriedAt,
  };
}

describe("success rate", () => {
  const rate = (candidate: Candidate, now = NOW) => successRate(candidate, now);

  it("does not let one result outweigh a long record", () => {
    const proven = rate(route(2, 95, 100, "timeout"));
    const poor = rate(route(2, 1, 20, "acked"));
    const untried = rate(route(2, 0, 0, "untried"));
    assert.ok(proven > untried);
    assert.ok(untried > poor);
    assert.ok(rate(route(2, 8, 8, "acked")) > rate(route(2, 8, 100, "acked")));
  });

  it("prefers fewer hops only until results say otherwise", () => {
    assert.ok(rate(route(1, 0, 0, "untried")) > rate(route(3, 0, 0, "untried")));
    assert.ok(rate(route(4, 9, 10, "acked")) > rate(route(1, 4, 10, "acked")));
  });

  it("fades old results back to the starting guess", () => {
    const failed = route(1, 0, 6, "timeout");
    const guess = rate(route(1, 0, 0, "untried"));
    const later = [0, 1, 4, 20].map((lives) => rate(failed, NOW + lives * HALF_LIFE_MS));
    assert.deepEqual(later, [...later].sort((a, b) => a - b));
    assert.ok(later[0]! < guess / 2);
    assert.ok(Math.abs(later[3]! - guess) < 0.001);
  });

  it("weighs a new result above one from a half-life ago", () => {
    const start = { ...sampleBook(), candidates: [route(1, 0, 0, "untried")], queue: undefined };
    const id = start.candidates[0]!.id;
    const later = NOW + HALF_LIFE_MS;
    const recovered = applyAttempt(applyAttempt(start, id, "timeout", NOW), id, "acked", later).candidates[0]!;
    const declined = applyAttempt(applyAttempt(start, id, "acked", NOW), id, "timeout", later).candidates[0]!;
    assert.deepEqual(recovered.recent, { acks: 1, misses: 0.5, at: later });
    assert.ok(rate(recovered, later) > rate(declined, later));
    assert.deepEqual([recovered.acks, recovered.attempts], [1, 2]);
  });

  it("a revised miss scores the same as an ack", () => {
    const start = { ...sampleBook(), candidates: [route(1, 0, 0, "untried")], queue: undefined };
    const id = start.candidates[0]!.id;
    const revised = reviseAck(applyAttempt(start, id, "timeout", NOW), id, NOW).candidates[0]!;
    const acked = applyAttempt(start, id, "acked", NOW).candidates[0]!;
    assert.equal(rate(revised), rate(acked));
  });

  it("forgets faded results when the stats are reset", () => {
    const start = { ...sampleBook(), candidates: [route(1, 0, 0, "untried")], queue: undefined };
    const id = start.candidates[0]!.id;
    const cleared = resetAckStats(applyAttempt(start, id, "timeout", NOW), id).candidates[0]!;
    assert.equal(rate(cleared), rate(route(1, 0, 0, "untried")));
  });
});

describe("path book", () => {
  it("shows the success rate as a score from 1 to 100", () => {
    assert.equal(reliability(route(0, 0, 0, "untried"), NOW).score, 90);
    assert.equal(reliability(route(1, 0, 500, "timeout"), NOW).score, 1);
    assert.equal(reliability(route(1, 500, 500, "acked"), NOW).score, 100);
  });

  it("scores a repeater from its readings, and falls back when it has none", () => {
    const book = sampleBook();
    const quiet = repeaterScore("a4", { hash: "a4", name: "Black Ridge", regions: ["imw"], snr: 8, noiseFloor: -118, queueLen: 0, dutyLeft: 0.8 }, book.candidates);
    const loud = repeaterScore("77", { hash: "77", name: "Point", regions: ["imw"], snr: -8, noiseFloor: -96, queueLen: 4, dutyLeft: 0.15 }, book.candidates);
    const unknown = repeaterScore("ff", { hash: "ff", name: "Unknown", regions: ["imw"] }, []);
    assert.ok(quiet > loud);
    assert.ok(quiet >= 1 && loud <= 100);
    assert.equal(unknown, 50);
  });

  it("ranks an acked path first and a missed one last", () => {
    const book = sampleBook();
    const [first, second, third] = rank(book.candidates, Date.UTC(2026, 11, 7));
    assert.equal(first?.id, "path-a4-1c-90");
    assert.equal(second?.id, "path-a4-90-77");
    assert.equal(third?.id, "path-a4-1c-90-77");
  });

  it("starts with the latest return committed, and keeps the older paths", () => {
    const book = sampleBook();
    assert.equal(book.committedId, book.radioSlotId);
    assert.equal(book.candidates.length, 3);
    assert.equal(book.radioSlotId, "path-a4-90-77");
  });

  it("records a new return on the radio slot without changing the next send", () => {
    const book = { ...sampleBook(), committedId: "path-a4-1c-90-77" };
    const hops = SCRIPTED_RETURNS[0]!;
    const next = recordReturn(book, hops, 10);
    assert.equal(next.radioSlotId, pathIdFor(hops));
    assert.equal(next.committedId, "path-a4-1c-90-77");
    assert.equal(next.candidates.length, 4);
    assert.equal(next.candidates.find((c) => c.id === pathIdFor(hops))?.lastResult, "untried");
  });

  it("refreshes an existing return instead of duplicating it", () => {
    const book = sampleBook();
    const hops = book.candidates[0]!.hops;
    const next = recordReturn(book, hops, 99);
    assert.equal(next.candidates.length, book.candidates.length);
    assert.equal(next.radioSlotId, "path-a4-1c-90-77");
    assert.equal(next.candidates.find((c) => c.id === "path-a4-1c-90-77")?.heardAt, 99);
    assert.equal(next.committedId, book.committedId);
  });

  it("keeps a direct return as its own path", () => {
    const empty = { ...sampleBook(), candidates: [], committedId: null, radioSlotId: null };
    const next = recordReturn(empty, [], 5);
    assert.equal(next.committedId, "path-direct");
    assert.equal(next.candidates[0]?.hops.length, 0);
  });

  it("commits the first return when nothing is selected yet", () => {
    const empty = { ...sampleBook(), candidates: [], committedId: null, radioSlotId: null };
    const hops = SCRIPTED_RETURNS[0]!;
    const next = recordReturn(empty, hops, 5);
    assert.equal(next.committedId, pathIdFor(hops));
    assert.equal(next.radioSlotId, pathIdFor(hops));
  });

  it("keeps at most eight paths and drops the weakest", () => {
    const candidates = Array.from({ length: PATH_LIMIT }, (_, index) => {
      const lastResult: PathResult = index === PATH_LIMIT - 1 ? "timeout" : "untried";
      return {
        id: `path-old-${index}`,
        hops: [{ hash: index.toString(16).padStart(2, "0"), name: `Old ${index}` }],
        heardAt: 1,
        attempts: index === PATH_LIMIT - 1 ? 1 : 0,
        acks: 0,
        lastResult,
        lastTriedAt: null,
      };
    });
    const book = { ...sampleBook(), candidates, committedId: "path-old-0", radioSlotId: "path-old-0" };
    const next = recordReturn(book, [{ hash: "11", name: "New" }], 20);
    assert.equal(next.candidates.length, PATH_LIMIT);
    assert.equal(next.candidates.some((candidate) => candidate.id === "path-11"), true);
    assert.equal(next.candidates.some((candidate) => candidate.id === "path-old-0"), true);
    assert.equal(next.candidates.some((candidate) => candidate.id === `path-old-${PATH_LIMIT - 1}`), false);
  });

  it("try next walks the ranked list and wraps", () => {
    const book = sampleBook();
    const order = rank(book.candidates).map((c) => c.id);
    const first = tryNext(book);
    const start = order.indexOf(book.committedId!);
    assert.equal(first.committedId, order[(start + 1) % order.length]);
    const second = tryNext(first);
    assert.equal(second.committedId, order[(start + 2) % order.length]);
    const third = tryNext(second);
    assert.equal(third.committedId, book.committedId);
  });

  it("try next does nothing with a single candidate", () => {
    const book = sampleBook();
    const only = { ...book, candidates: [book.candidates[1]!], committedId: book.candidates[1]!.id };
    assert.equal(tryNext(only).committedId, only.committedId);
    assert.equal(peekNext(only), null);
  });

  it("commit ignores an unknown id", () => {
    const book = sampleBook();
    assert.equal(commitPath(book, "nope").committedId, book.committedId);
  });

  it("apply attempt counts acks and timeouts", () => {
    const book = sampleBook();
    const acked = applyAttempt(book, "path-a4-90-77", "acked", 50);
    const row = acked.candidates.find((c) => c.id === "path-a4-90-77");
    assert.equal(row?.attempts, 1);
    assert.equal(row?.acks, 1);
    assert.equal(row?.lastResult, "acked");
    const missed = applyAttempt(acked, "path-a4-90-77", "timeout", 60);
    const again = missed.candidates.find((c) => c.id === "path-a4-90-77");
    assert.equal(again?.attempts, 2);
    assert.equal(again?.acks, 1);
    assert.equal(again?.lastResult, "timeout");
  });

  it("turns a recorded miss into an ack when the reply arrives late", () => {
    const book = sampleBook();
    const missed = applyAttempt(book, "path-a4-90-77", "timeout", 50);
    const fixed = reviseAck(missed, "path-a4-90-77", 60);
    const row = fixed.candidates.find((candidate) => candidate.id === "path-a4-90-77");
    assert.equal(row?.attempts, 1);
    assert.equal(row?.acks, 1);
    assert.equal(row?.lastResult, "acked");
  });

  it("does not add an attempt when a late ack follows a newer success", () => {
    const missed = applyAttempt(sampleBook(), "path-a4-90-77", "timeout", 50);
    const newer = applyAttempt(missed, "path-a4-90-77", "acked", 60);
    const row = reviseAck(newer, "path-a4-90-77", 70).candidates.find((candidate) => candidate.id === "path-a4-90-77");
    assert.equal(row?.attempts, 2);
    assert.equal(row?.acks, 2);
  });

  it("formats a hop line without the endpoints", () => {
    assert.equal(hopLine(SCRIPTED_RETURNS[0]!), "Cedar Canyon – Nebo");
  });
});
