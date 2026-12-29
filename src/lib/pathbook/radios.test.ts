import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeRadioDesk } from "./radios.ts";
import type { DeskFile } from "./types.ts";

function desk(publicKey: string, contactName: string | null): DeskFile {
  const id = contactName ? "pk-aabbccdd" : "";
  return {
    activeId: id,
    contacts: contactName ? [{ id, name: contactName, place: contactName, origin: "Pocket", publicKey: "aa".repeat(32) }] : [],
    books: contactName
      ? {
          [id]: {
            candidates: [],
            committedId: null,
            radioSlotId: null,
            messages: [{ id: "m", from: "me", text: "kept", at: 1, pathId: null, result: "acked" }],
            returnsLogged: 0,
          },
        }
      : {},
    repeaters: [],
    trafficRegion: "imw",
    hideOutside: false,
    source: "radio",
    self: { name: "Pocket", lat: null, lon: null, publicKey },
    traces: contactName ? [{ id: "t", name: "north", hops: [], result: null }] : [],
  };
}

describe("one desk per radio", () => {
  it("does not copy another radio's contacts onto a new one", () => {
    const incoming = desk("bb".repeat(32), null);
    const merged = mergeRadioDesk(null, incoming, { user: { name: "Blaine", lat: null, lon: null } });
    assert.equal(merged.contacts.length, 0);
    assert.equal(merged.traces?.length ?? 0, 0);
    assert.equal(merged.user?.name, "Blaine");
  });

  it("keeps the saved pathbook when the same radio connects again", () => {
    const key = "cc".repeat(32);
    const saved = desk(key, "Jordan");
    const incoming = desk(key, "Jordan");
    incoming.books[incoming.activeId] = {
      candidates: [],
      committedId: null,
      radioSlotId: null,
      messages: [],
      returnsLogged: 0,
    };
    const merged = mergeRadioDesk(saved, incoming, {});
    assert.equal(merged.books[merged.activeId]?.messages[0]?.text, "kept");
    assert.equal(merged.traces?.length, 1);
  });
});
