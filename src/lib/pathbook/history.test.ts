import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { unionMessages } from "./history.ts";
import type { ChatMessage } from "./types.ts";

function message(id: string, text: string, at: number): ChatMessage {
  return { id, from: "me", text, at, pathId: null, result: "acked" };
}

describe("message history", () => {
  it("keeps older messages when a later radio desk has an empty thread", () => {
    const saved = [message("m-1", "On my way", 10), message("m-2", "Copy", 20)];
    const current: ChatMessage[] = [];
    const merged = unionMessages(saved, current);
    assert.deepEqual(
      merged.map((item) => item.text),
      ["On my way", "Copy"],
    );
  });

  it("adds a new message without duplicating ones already saved", () => {
    const saved = [message("m-1", "On my way", 10)];
    const current = [message("m-1", "On my way", 10), message("m-3", "Arrived", 30)];
    const merged = unionMessages(saved, current);
    assert.deepEqual(
      merged.map((item) => item.id),
      ["m-1", "m-3"],
    );
  });
});
