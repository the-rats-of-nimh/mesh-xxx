import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { absorbNodes, deskFromRadio, type HeardNode } from "./adopt.ts";

const repeater: HeardNode = {
  publicKeyHex: "a4aa",
  type: 2,
  name: "Black Ridge",
  favorite: false,
  hops: [],
  lat: 37.32,
  lon: -113.45,
};

describe("radio contacts", () => {
  it("keeps the radio path and only lists favorites", () => {
    const desk = deskFromRadio(
      [
        repeater,
        {
          publicKeyHex: "bb001122",
          type: 1,
          name: "Jordan Hale",
          favorite: true,
          hops: ["a4", "90"],
          lat: 40.76,
          lon: -111.89,
        },
        {
          publicKeyHex: "cc001122",
          type: 1,
          name: "Not Favorite",
          favorite: false,
          hops: ["a4"],
          lat: null,
          lon: null,
        },
      ],
      "Pocket",
    );
    assert.equal(desk.source, "radio");
    assert.equal(desk.contacts.length, 2);
    assert.equal(desk.contacts.find((contact) => contact.favorite)?.name, "Jordan Hale");
    assert.equal(desk.books["pk-cc001122"]?.candidates.length, 1);
    const book = desk.books[desk.activeId];
    assert.equal(book?.committedId, "path-a4-90");
    assert.equal(book?.candidates[0]?.hops[0]?.name, "Black Ridge");
    assert.equal(desk.repeaters[0]?.favorite, false);
  });

  it("marks a starred repeater as a favorite", () => {
    const desk = deskFromRadio([{ ...repeater, favorite: true, name: "Echelon Black" }], "Pocket");
    assert.equal(desk.repeaters[0]?.favorite, true);
    assert.equal(desk.repeaters[0]?.name, "Echelon Black");
  });

  it("stores a favorite with no path as an empty book", () => {
    const desk = deskFromRadio(
      [{ publicKeyHex: "cc001122", type: 1, name: "Casey Brennan", favorite: true, hops: [], lat: null, lon: null }],
      "Pocket",
    );
    assert.equal(desk.books[desk.activeId]?.candidates.length, 0);
    assert.equal(desk.books[desk.activeId]?.committedId, null);
  });

  it("keeps a heard repeater out of the favorites", () => {
    const desk = deskFromRadio([], "Pocket");
    const next = absorbNodes(desk, [repeater, { publicKeyHex: "dd0011223344", type: 1, name: "Lily", favorite: false, hops: [], lat: null, lon: null }]);
    assert.deepEqual(next.added, ["Black Ridge", "Lily"]);
    assert.equal(next.desk.repeaters[0]?.favorite, false);
    assert.equal(next.desk.contacts[0]?.favorite, false);
    const again = absorbNodes(next.desk, [repeater]);
    assert.deepEqual(again.added, []);
    assert.equal(again.desk.repeaters.length, 1);
  });
});
