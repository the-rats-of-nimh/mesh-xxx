import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { outboundSnrs, probeOrder, proposePaths, roundTrip, snrDb } from "./trace.ts";

describe("trace", () => {
  it("builds a return leg and reads outbound SNR only", () => {
    assert.deepEqual(roundTrip(["aa", "bb", "cc"]), ["aa", "bb", "cc", "bb", "aa"]);
    assert.deepEqual(roundTrip(["aa"]), ["aa"]);
    assert.equal(snrDb(0xfc), -1);
    assert.deepEqual(outboundSnrs(2, [40, 20, 8]), [10, 5]);
  });

  it("probes a timed-out path from the first hop instead of repeating the whole thing", () => {
    const order = probeOrder(
      [["aa", "bb", "dd"]],
      ["aa-bb-cc-dd", "ee-ff-dd"],
      ["aa"],
    );
    assert.deepEqual(order, [
      ["ee"],
      ["aa", "bb"],
      ["ee", "ff"],
      ["aa", "bb", "dd"],
      ["aa", "bb", "cc"],
    ]);
  });

  it("keeps the first segment inside one hop and remembers what was already traced", () => {
    const self = { lat: 37.1, lon: -113.58 };
    const pin = { lat: 41.06, lon: -111.97 };
    const nodes = [
      { hash: "aa", name: "Sunset", lat: 37.12, lon: -113.55 },
      { hash: "bb", name: "Dixie", lat: 37.08, lon: -113.68 },
      { hash: "cc", name: "Toquerville", lat: 37.25, lon: -113.28 },
      { hash: "dd", name: "Enoch", lat: 37.67, lon: -113.04 },
      { hash: "ff", name: "Frisco", lat: 38.46, lon: -113.27 },
      { hash: "gg", name: "Beaver", lat: 38.28, lon: -112.64 },
      { hash: "ee", name: "Layton", lat: 41.06, lon: -111.97 },
    ];
    const id = (place: { lat: number }) => nodes.find((node) => Math.abs(node.lat - place.lat) < 0.02)?.hash ?? "self";
    const blocked = new Set(["self-dd", "aa-dd", "bb-dd"]);
    const sees = (a: { lat: number }, b: { lat: number }) => {
      const key = [id(a), id(b)].sort().join("-");
      return blocked.has(key) ? false : true;
    };
    const first = proposePaths(self, pin, nodes, {}, sees);
    assert.equal(first.paths.some((path) => path.includes("ff") || path.includes("ee") || path.includes("gg")), false);
    const chain = first.paths.find((path) => path.includes("cc") && path.at(-1) === "dd");
    assert.ok(chain);
    assert.equal(chain[0] === "aa" || chain[0] === "bb", true);
    assert.match(first.note, /Enoch/);

    const again = proposePaths(self, pin, nodes, { reached: first.paths }, sees);
    assert.equal(again.paths.some((path) => path.at(-1) === "gg"), true);
    assert.equal(again.paths.every((path) => path[0] === "aa" || path[0] === "bb"), true);
    const retried = proposePaths(self, pin, nodes, { missed: first.paths.map((path) => path.join("-")) }, sees);
    assert.equal(retried.paths.some((path) => first.paths.some((known) => known.join("-") === path.join("-"))), false);
  });
});
