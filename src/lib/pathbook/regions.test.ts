import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lineUp } from "./book.ts";
import { blockedBy, firstTry, releaseBlocked, tryNextOpen } from "./regions.ts";
import { sampleDesk } from "./sample.ts";

describe("region refusals", () => {
  it("does not filter paths when the radio is unscoped", () => {
    const desk = sampleDesk();
    const short = desk.books.casey!.candidates.find((candidate) => candidate.id === "path-3b-2e");
    assert.equal(blockedBy(short!.hops, desk.repeaters, ""), null);
  });

  it("blocks a path through a repeater that does not accept imw", () => {
    const desk = sampleDesk();
    const short = desk.books.casey!.candidates.find((candidate) => candidate.id === "path-3b-2e");
    assert.ok(short);
    assert.equal(blockedBy(short!.hops, desk.repeaters, "imw"), "Cedar Canyon");
    const latest = desk.books.casey!.candidates.find((candidate) => candidate.id === "path-1c-2e");
    assert.equal(blockedBy(latest!.hops, desk.repeaters, "imw"), null);
  });

  it("moves the next send off a path the region refusal just killed", () => {
    const desk = sampleDesk();
    const book = { ...desk.books.casey!, committedId: "path-3b-2e" };
    const released = releaseBlocked(book, desk.repeaters, "imw");
    assert.notEqual(released.committedId, "path-3b-2e");
    assert.ok(released.committedId);
  });

  it("does not offer a refused path as the next candidate", () => {
    const desk = sampleDesk();
    const book = desk.books.casey!;
    const repeaters = desk.repeaters.map((repeater) => {
      if (repeater.hash === "3b") return { ...repeater, regions: ["imw", "ut"] };
      if (repeater.hash === "52") return { ...repeater, regions: ["ut"] };
      return repeater;
    });
    const stepped = tryNextOpen(book, repeaters, "imw");
    assert.equal(stepped.committedId, "path-3b-2e");
    const chosen = stepped.candidates.find((candidate) => candidate.id === stepped.committedId);
    assert.equal(blockedBy(chosen!.hops, repeaters, "imw"), null);
  });

  it("starts a send on the first path the region still accepts", () => {
    const desk = sampleDesk();
    const book = desk.books.jordan!;
    const repeaters = desk.repeaters.map((repeater) =>
      repeater.hash === "1c" ? { ...repeater, regions: ["ut"] } : repeater,
    );
    assert.equal(lineUp(book.candidates, book.queue)[0]?.id, "path-a4-1c-90");
    const first = firstTry(book, repeaters, "imw");
    assert.equal(first?.id, "path-a4-90-77");
    assert.equal(blockedBy(first!.hops, repeaters, "imw"), null);
  });
});
