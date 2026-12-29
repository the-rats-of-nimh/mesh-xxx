import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyNeighborRead,
  mergeNeighborBook,
  neighborsFor,
  nextRefreshAt,
  readNeighborBook,
  REPEATER_REFRESH_MS,
  type NeighborSnapshot,
} from "./neighbor-cache.ts";

const ridge: NeighborSnapshot = {
  at: 1_700_000_000_000,
  total: 2,
  neighbours: [
    { prefix: "aa11", heardSecondsAgo: 30, snr: 6.5 },
    { prefix: "bb22", heardSecondsAgo: 90, snr: -2 },
  ],
};

describe("repeater neighbors", () => {
  it("keeps each repeater's last list", () => {
    const first = mergeNeighborBook({}, "AA", ridge);
    const canyon: NeighborSnapshot = {
      at: ridge.at + 1000,
      total: 1,
      neighbours: [{ prefix: "cc33", heardSecondsAgo: 10, snr: 1 }],
    };
    const book = mergeNeighborBook(first, "bb", canyon);
    assert.deepEqual(neighborsFor(book, "aa"), ridge);
    assert.deepEqual(neighborsFor(book, "BB"), canyon);
  });

  it("drops a corrupt saved list and keeps a valid one", () => {
    const raw = JSON.stringify({
      aa: ridge,
      bad: { at: "yesterday", total: 1, neighbours: [] },
      empty: null,
    });
    const book = readNeighborBook(raw);
    assert.deepEqual(neighborsFor(book, "aa"), ridge);
    assert.equal(neighborsFor(book, "bad"), null);
    assert.deepEqual(readNeighborBook("not json"), {});
  });

  it("shows the last successful list until the next one arrives", () => {
    const failed = applyNeighborRead(ridge, null, ridge.at + 5000);
    assert.equal(failed, ridge);
    const heard = applyNeighborRead(ridge, { total: 1, neighbours: [{ prefix: "dd44", heardSecondsAgo: 4, snr: 3 }] }, ridge.at + 5000);
    assert.equal(heard?.at, ridge.at + 5000);
    assert.deepEqual(heard?.neighbours.map((row) => row.prefix), ["dd44"]);
    const none = applyNeighborRead(ridge, { total: 0, neighbours: [] }, ridge.at + 9000);
    assert.equal(none?.at, ridge.at + 9000);
    assert.deepEqual(none?.neighbours, []);
  });

  it("keeps a longer list when a later page does not arrive", () => {
    const stored: NeighborSnapshot = {
      at: ridge.at,
      total: 3,
      neighbours: [
        { prefix: "aa11", heardSecondsAgo: 1, snr: 4 },
        { prefix: "bb22", heardSecondsAgo: 2, snr: 3 },
        { prefix: "cc33", heardSecondsAgo: 3, snr: 2 },
      ],
    };
    const short = applyNeighborRead(stored, { total: 5, neighbours: [{ prefix: "aa11", heardSecondsAgo: 1, snr: 9 }] }, stored.at + 1000);
    assert.equal(short, stored);
    const longer = applyNeighborRead(ridge, { total: 5, neighbours: stored.neighbours }, ridge.at + 1000);
    assert.equal(longer?.neighbours.length, 3);
    assert.equal(longer?.total, 5);
  });

  it("schedules the next refresh fifteen minutes out", () => {
    const now = 1_800_000_000_000;
    assert.equal(REPEATER_REFRESH_MS, 15 * 60 * 1000);
    assert.equal(nextRefreshAt(now), now + 15 * 60 * 1000);
  });
});
