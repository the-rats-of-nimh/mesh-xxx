import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { companionOf, mapScene, widestPath } from "./geo.ts";
import { sampleDesk } from "./sample.ts";

describe("map", () => {
  it("places the sample companion at the origin", () => {
    const self = companionOf(sampleDesk());
    assert.equal(self?.name, "St. George");
    assert.ok(self && Math.abs(self.lat - 37.1) < 0.1);
  });

  it("draws only the active path, from the companion to the contact", () => {
    const desk = sampleDesk();
    const book = desk.books.jordan!;
    const scene = mapScene(desk, book, desk.contacts[0], book.committedId);
    assert.equal(scene.lines.length, 1);
    assert.equal(scene.pins.some((pin) => pin.kind === "self"), true);
    assert.equal(scene.pins.some((pin) => pin.kind === "contact"), true);
    const line = scene.lines[0];
    assert.ok(line && line.latlngs.length >= 3);
    assert.equal(line?.latlngs[0]?.[0], scene.pins.find((pin) => pin.kind === "self")?.lat);
  });

  it("picks the stored path that covers the most ground", () => {
    const desk = sampleDesk();
    const widest = widestPath(desk, desk.books.jordan!, desk.contacts[0]);
    assert.equal(widest?.id, "path-a4-1c-90-77");
  });

  it("keeps a saved position when the radio pin is turned off", () => {
    const desk = sampleDesk();
    desk.useRadioLocation = false;
    desk.user = { name: "Blaine", lat: 37.1, lon: -113.5 };
    const self = companionOf(desk);
    assert.equal(self?.name, "Blaine");
    assert.equal(self?.lat, 37.1);
  });

  it("uses the radio pin when that switch is on, and keeps the saved pin unused", () => {
    const desk = sampleDesk();
    desk.useRadioLocation = true;
    desk.user = { name: "Blaine", lat: 40, lon: -111 };
    const self = companionOf(desk);
    assert.equal(self?.name, "St. George");
    assert.equal(desk.user.lat, 40);
  });
    it("has no companion pin until the radio reports one", () => {
    const desk = { ...sampleDesk(), source: "radio" as const, self: undefined };
    assert.equal(companionOf(desk), null);
  });
});
