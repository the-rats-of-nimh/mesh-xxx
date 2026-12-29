import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { foldNeighbourPage, NEIGHBOUR_MAX_PAGES, type NeighbourCollect } from "./neighbor-pages.ts";

function row(prefix: string) {
  return { prefix, heardSecondsAgo: 1, snr: 1 };
}

function walk(total: number, pageSize: number) {
  let state: NeighbourCollect<ReturnType<typeof row>> = { neighbours: [], offset: 0, pages: 0 };
  const offsets: number[] = [];
  for (;;) {
    offsets.push(state.offset);
    const page = Array.from({ length: Math.min(pageSize, total - state.offset) }, (_, index) => row(`n${state.offset + index}`));
    const step = foldNeighbourPage(state, { total, neighbours: page });
    if (step.offset == null) return { offsets, neighbours: step.neighbours, pages: step.pages };
    state = { neighbours: step.neighbours, offset: step.offset, pages: step.pages };
  }
}

describe("neighbour pages", () => {
  it("walks the whole table, ten at a time", () => {
    const heard = walk(25, 10);
    assert.deepEqual(heard.offsets, [0, 10, 20]);
    assert.equal(heard.neighbours.length, 25);
    assert.equal(heard.pages, 3);
    assert.equal(heard.neighbours[0]?.prefix, "n0");
    assert.equal(heard.neighbours[24]?.prefix, "n24");
  });

  it("stops when a later page repeats the first", () => {
    const first = foldNeighbourPage({ neighbours: [], offset: 0, pages: 0 }, { total: 40, neighbours: [row("aa"), row("bb")] });
    const again = foldNeighbourPage(
      { neighbours: first.neighbours, offset: first.offset ?? 0, pages: first.pages },
      { total: 40, neighbours: [row("aa"), row("bb")] },
    );
    assert.equal(again.offset, null);
    assert.deepEqual(
      again.neighbours.map((item) => item.prefix),
      ["aa", "bb"],
    );
  });

  it("stops at the page cap", () => {
    let state: NeighbourCollect<ReturnType<typeof row>> = { neighbours: [], offset: 0, pages: 0 };
    let lastOffset: number | null = 0;
    for (let page = 0; page < NEIGHBOUR_MAX_PAGES + 2 && lastOffset != null; page++) {
      const step = foldNeighbourPage(state, {
        total: 1000,
        neighbours: [row(`p${page}`)],
      });
      lastOffset = step.offset;
      state = { neighbours: step.neighbours, offset: step.offset ?? state.offset, pages: step.pages };
    }
    assert.equal(state.pages, NEIGHBOUR_MAX_PAGES);
    assert.equal(state.neighbours.length, NEIGHBOUR_MAX_PAGES);
  });
});
