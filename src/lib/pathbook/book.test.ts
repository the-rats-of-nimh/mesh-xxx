import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyAttempt,
  commitPath,
  hopLine,
  PATH_LIMIT,
  pathIdFor,
  peekNext,
  rank,
  recordReturn,
  reliability,
  repeaterScore,
  reviseAck,
  tryNext,
} from "./book.ts";
import { sampleBook, SCRIPTED_RETURNS } from "./sample.ts";
import type { PathResult } from "./types.ts";

describe("path book", () => {
  it("scores reliability from 1 to 100 and leaves trace factors out", () => {
    const book = sampleBook();
    const acked = book.candidates.find((candidate) => candidate.lastResult === "acked");
    const fresh = book.candidates.find((candidate) => candidate.lastResult === "untried");
    assert.ok(acked && fresh);
    const high = reliability(acked);
    const low = reliability(fresh);
    assert.ok(high.score > low.score);
    assert.ok(high.score >= 1 && high.score <= 100);
    assert.equal(high.pending.length, 5);
    assert.equal(high.pending.every((factor) => factor.points === null), true);
    assert.equal(
      high.score,
      Math.max(1, Math.min(100, high.counted.reduce((total, factor) => total + (factor.points ?? 0), 0))),
    );
  });

  it("lowers a route score when a trace shows a weak hop", () => {
    const book = sampleBook();
    const acked = book.candidates.find((candidate) => candidate.lastResult === "acked");
    assert.ok(acked);
    const plain = reliability(acked).score;
    const weak = reliability({ ...acked, trace: { at: 1, snrs: [-12, -14] } }).score;
    const strong = reliability({ ...acked, trace: { at: 1, snrs: [8, 6] } }).score;
    assert.ok(weak < plain);
    assert.ok(strong >= plain);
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

  it("ranks an acked path above an untried one, and fewer hops above more inside a tier", () => {
    const book = sampleBook();
    const [first, second, third] = rank(book.candidates);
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
