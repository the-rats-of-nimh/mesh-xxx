import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lineUp, placePath, reflowBook, setLocked } from "./book.ts";
import type { Book, Candidate } from "./types.ts";

function path(id: string, scoreBias: number): Candidate {
  return {
    id,
    hops: [{ name: id, hash: id }],
    heardAt: 0,
    attempts: scoreBias,
    acks: scoreBias,
    lastResult: scoreBias > 0 ? "acked" : "timeout",
    lastTriedAt: 1,
  };
}

function book(ids: string[]): Book {
  return {
    candidates: ids.map((id, index) => path(id, ids.length - index)),
    committedId: null,
    radioSlotId: null,
    messages: [],
    returnsLogged: 0,
  };
}

describe("path order", () => {
  it("moves a path without locking it", () => {
    const moved = placePath(book(["a", "b", "c"]), "c", 1);
    assert.deepEqual(lineUp(moved.candidates, moved.queue).map((candidate) => candidate.id), ["c", "a", "b"]);
    assert.equal(moved.candidates.every((candidate) => !candidate.locked), true);
  });

  it("keeps a locked path in place while the others re-rank", () => {
    const pinned = setLocked(placePath(book(["a", "b", "c"]), "c", 1), "c", true);
    const worse = {
      ...pinned,
      candidates: pinned.candidates.map((candidate) =>
        candidate.id === "c" ? { ...candidate, acks: 0, attempts: 9, lastResult: "timeout" as const } : candidate,
      ),
    };
    const next = reflowBook(worse);
    assert.equal(lineUp(next.candidates, next.queue)[0]?.id, "c");
    assert.notEqual(lineUp(next.candidates, next.queue)[1]?.id, "c");
  });

  it("slots a new path after the last route that scores higher", () => {
    const row = (id: string, hops: number, acks: number, attempts: number, lastResult: Candidate["lastResult"]): Candidate => ({
      id,
      hops: Array.from({ length: hops }, (_, index) => ({ name: id, hash: `${id}${index}` })),
      heardAt: 0,
      attempts,
      acks,
      lastResult,
      lastTriedAt: lastResult === "untried" ? null : 1,
    });
    const kept = [row("a", 2, 3, 5, "timeout"), row("b", 2, 2, 5, "acked"), row("c", 2, 16, 47, "timeout"), row("d", 3, 3, 19, "timeout")];
    const arrived = row("e", 3, 0, 0, "untried");
    const lined = lineUp([...kept, arrived], kept.map((candidate) => candidate.id));
    assert.deepEqual(lined.map((candidate) => candidate.id), ["a", "b", "c", "e", "d"]);
  });

  it("drops an unlocked path back into rank after a result", () => {
    const moved = placePath(book(["a", "b", "c"]), "c", 1);
    const next = reflowBook(moved);
    assert.deepEqual(lineUp(next.candidates, next.queue).map((candidate) => candidate.id), ["a", "b", "c"]);
  });
});
