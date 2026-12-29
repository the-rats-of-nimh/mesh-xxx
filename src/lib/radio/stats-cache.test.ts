import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyStatsRead, mergeStatsBook, readStatsBook, statsFor, type StatsSnapshot, type StoredHealth } from "./stats-cache.ts";

function health(batteryV: number): StoredHealth {
  return {
    batteryV,
    noiseDbm: -110,
    queue: 0,
    snr: 4,
    rssi: -90,
    uptimeSec: 3600,
    txAirSec: 12,
    rxAirSec: 40,
    sent: 10,
    recv: 20,
    sentFlood: 3,
    sentDirect: 7,
    recvFlood: 8,
    recvDirect: 12,
    floodDups: 1,
    directDups: 0,
    errors: 0,
    recvErrors: 0,
    sensors: [{ label: "Temperature", value: "21°C" }],
  };
}

const ridge: StatsSnapshot = { at: 1_700_000_000_000, health: health(3.9) };

describe("repeater stats", () => {
  it("keeps each repeater's last reading", () => {
    const canyon: StatsSnapshot = { at: ridge.at + 1000, health: health(4.1) };
    const book = mergeStatsBook(mergeStatsBook({}, "AA", ridge), "bb", canyon);
    assert.equal(statsFor(book, "aa")?.health.batteryV, 3.9);
    assert.equal(statsFor(book, "BB")?.health.batteryV, 4.1);
  });

  it("drops a corrupt reading and keeps a valid one", () => {
    const raw = JSON.stringify({
      aa: ridge,
      bad: { at: ridge.at, health: { batteryV: "full" } },
      empty: null,
    });
    const book = readStatsBook(raw);
    assert.equal(statsFor(book, "aa")?.health.batteryV, 3.9);
    assert.equal(statsFor(book, "bad"), null);
    assert.deepEqual(readStatsBook("not json"), {});
  });

  it("shows the last successful reading until the next one arrives", () => {
    const failed = applyStatsRead(ridge, null, ridge.at + 5000);
    assert.equal(failed, ridge);
    const next = applyStatsRead(ridge, health(3.7), ridge.at + 5000);
    assert.equal(next?.at, ridge.at + 5000);
    assert.equal(next?.health.batteryV, 3.7);
    assert.equal(next?.health.sensors[0]?.label, "Temperature");
  });
});
