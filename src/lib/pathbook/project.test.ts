import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCorridor, offsetRoute, project } from "./project.ts";
import { PLACES } from "./places.ts";
import { sampleBook, sampleDesk, SCRIPTED_RETURNS, IDAHO_RETURNS } from "./sample.ts";

const slc = { origin: "St. George", place: "Salt Lake City" };

describe("corridor projection", () => {
  const bounds = {
    minLon: -114,
    maxLon: -111,
    minLat: 37,
    maxLat: 41,
  };

  it("puts Salt Lake north of St. George", () => {
    const south = project(PLACES["St. George"]!, bounds);
    const north = project(PLACES["Salt Lake City"]!, bounds);
    assert.ok(north.y < south.y);
  });

  it("offsets a vertical line sideways", () => {
    const shifted = offsetRoute(
      [
        { x: 10, y: 0 },
        { x: 10, y: 40 },
      ],
      8,
    );
    assert.ok(Math.abs(shifted[0]!.x - 10) > 4);
    assert.ok(Math.abs(shifted[1]!.x - 10) > 4);
  });

  it("draws one route per stored candidate, longer where there are more hops", () => {
    const corridor = buildCorridor(sampleBook(), slc);
    assert.ok(corridor);
    assert.equal(corridor!.routes.length, 3);
    assert.equal(corridor!.routes.filter((route) => route.committed).length, 1);
    assert.equal(corridor!.routes.filter((route) => route.radio).length, 1);
    const lengths = corridor!.routes.map((route) => route.points.length).sort((a, b) => a - b);
    // Origin and destination plus the hops. Two routes have 3 hops, one has 4.
    assert.deepEqual(lengths, [5, 5, 6]);
    assert.ok(corridor!.nodes.some((node) => node.name === "Nebo"));
  });

  it("has a position for every sample hop", () => {
    const names = new Set<string>(["St. George", "Salt Lake City"]);
    for (const candidate of sampleBook().candidates) {
      for (const hop of candidate.hops) names.add(hop.name);
    }
    for (const hops of SCRIPTED_RETURNS) {
      for (const hop of hops) names.add(hop.name);
    }
    for (const hops of IDAHO_RETURNS) {
      for (const hop of hops) names.add(hop.name);
    }
    for (const candidate of sampleDesk().books.casey!.candidates) {
      for (const hop of candidate.hops) names.add(hop.name);
    }
    names.add("Pocatello");
    names.add("Malad");
    for (const name of names) assert.ok(PLACES[name], name);
  });

  it("frames Pocatello without the Salt Lake repeaters", () => {
    const desk = sampleDesk();
    const contact = desk.contacts.find((item) => item.id === "casey");
    const corridor = buildCorridor(desk.books.casey!, contact!);
    assert.ok(corridor);
    const names = corridor!.nodes.map((node) => node.name);
    assert.ok(names.includes("Pocatello"));
    assert.ok(names.includes("Malad"));
    assert.equal(names.includes("Salt Lake City"), false);
    assert.equal(names.includes("Point of the Mountain"), false);
  });
});
