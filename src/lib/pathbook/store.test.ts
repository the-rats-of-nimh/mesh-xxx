import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { RadioEvents, SendAccept } from "../radio/link.ts";
import type { Book, DeskFile } from "./types.ts";

type Sent = { hops: string; attempt: number; mode: string };

const KEY = "aa".repeat(32);
const saved = new Map<string, string>();
let events: RadioEvents;
let sends: Sent[] = [];
let open = false;

const localStorage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
  removeItem: (key: string) => void saved.delete(key),
};
// Timers are looked up at call time so the mocked clock applies.
Object.assign(globalThis, {
  window: {
    localStorage,
    setTimeout: (run: () => void, ms: number) => globalThis.setTimeout(run, ms),
    clearTimeout: (timer: number) => globalThis.clearTimeout(timer),
    matchMedia: () => ({ matches: true }),
  },
});

const nothing = async () => undefined;
mock.module(new URL("./sight.ts", import.meta.url).href, { namedExports: { loadSight: async () => new Map() } });
mock.module(new URL("../radio/link.ts", import.meta.url).href, {
  namedExports: {
    clearContactPath: nothing,
    closeRadio: nothing,
    floodContact: nothing,
    forgetRadio: () => undefined,
    openRadio: async (_via: string, handlers: RadioEvents) => {
      events = handlers;
      open = true;
      return radioDesk();
    },
    radioIsOpen: () => open,
    refreshRadioSelf: nothing,
    releaseInbox: () => undefined,
    rememberedRadio: () => null,
    saveContactOnRadio: nothing,
    sendFloodAdvert: nothing,
    // Each attempt gets its own ack hash, as on the radio: 100, 101, 102, 103.
    sendOnRadio: async (_key: string, hops: { hash: string }[], _text: string, options: { attempt: number; mode: string }): Promise<SendAccept> => {
      sends.push({ hops: hops.map((hop) => hop.hash).join("-"), attempt: options.attempt, mode: options.mode });
      return { status: "sent", flooded: options.mode === "flood", ackCrc: 100 + options.attempt, estTimeout: 1000 };
    },
    setRadioRegion: async (name: string) => name,
    applyRadioSetup: nothing,
    stageContactPath: nothing,
    traceRoute: nothing,
    whenRadioIdle: nothing,
  },
});
const { useDesk } = await import("./store.ts");

function radioDesk(paths = ["a1", "b2", "c3"]): DeskFile {
  const book: Book = {
    candidates: paths.map((hash) => ({
      id: hash ? `path-${hash}` : "path-direct",
      hops: hash ? [{ hash, name: hash }] : [],
      heardAt: 0,
      attempts: 0,
      acks: 0,
      lastResult: "untried",
      lastTriedAt: null,
    })),
    committedId: null,
    radioSlotId: null,
    messages: [],
    returnsLogged: 0,
  };
  return {
    activeId: "ada",
    contacts: [{ id: "ada", name: "Ada", place: "", origin: "", publicKey: KEY }],
    books: { ada: book },
    // Known repeaters labelled with a region other than the radio's.
    repeaters: paths.filter(Boolean).map((hash) => ({ hash, name: hash, regions: ["imw"] })),
    trafficRegion: "ut",
    hideOutside: false,
    source: "radio",
  };
}

async function settle() {
  for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
}

async function wait(ms: number) {
  mock.timers.tick(ms);
  await settle();
}

const book = () => useDesk.getState().desk.books.ada!;
const message = () => book().messages[0]!;
const path = (id: string) => book().candidates.find((candidate) => candidate.id === id)!;

describe("sending through the store", () => {
  beforeEach(async () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_800_000_000_000 });
    saved.clear();
    sends = [];
    useDesk.getState().reset();
    useDesk.setState({ ready: true });
    useDesk.getState().connect("usb");
    await settle();
    assert.equal(useDesk.getState().send("hello"), true);
    await settle();
  });
  afterEach(() => {
    // Drop the store's timers while the clock that issued them still exists.
    useDesk.getState().reset();
    mock.timers.reset();
  });

  it("tries each ranked path once, then floods as a packet nobody has seen", async () => {
    for (let round = 0; round < 4; round += 1) await wait(20_000);
    assert.deepEqual(sends, [
      { hops: "a1", attempt: 0, mode: "path" },
      { hops: "b2", attempt: 1, mode: "path" },
      { hops: "c3", attempt: 2, mode: "path" },
      { hops: "", attempt: 3, mode: "flood" },
    ]);
    assert.equal(message().result, "flooded");
  });

  it("does not call a message delivered because the contact's path changed", async () => {
    // A path update also follows the contact messaging us. The link once passed it on as a delivery hint.
    (events as RadioEvents & { onPathHint?: (key: string) => void }).onPathHint?.(KEY);
    events.onReturn(KEY, [{ hash: "d4", name: "d4" }]);
    await wait(1000);
    assert.equal(message().result, "pending");
  });

  it("credits a late ack to the path that earned it and stops retrying", async () => {
    await wait(20_000);
    assert.equal(sends.length, 2);
    assert.equal(path("path-a1").acks, 0);
    events.onAck?.(100);
    await settle();
    assert.equal(message().result, "acked");
    assert.equal(message().pathId, "path-a1");
    assert.deepEqual([path("path-a1").attempts, path("path-a1").acks], [1, 1]);
    assert.deepEqual([path("path-b2").attempts, path("path-b2").acks], [0, 0]);
    for (let round = 0; round < 4; round += 1) await wait(20_000);
    assert.equal(sends.length, 2);
  });

  it("accepts an ack that arrives after the message gave up", async () => {
    for (let round = 0; round < 4; round += 1) await wait(20_000);
    events.onAck?.(101);
    await settle();
    assert.equal(message().result, "acked");
    assert.equal(message().pathId, "path-b2");
  });

  it("skips a planned path that has since been removed", async () => {
    const desk = useDesk.getState().desk;
    const kept = book().candidates.filter((candidate) => candidate.id !== "path-b2");
    useDesk.setState({ desk: { ...desk, books: { ada: { ...book(), candidates: kept, queue: undefined } } } });
    await wait(20_000);
    assert.deepEqual(sends.map((item) => `${item.hops}:${item.attempt}`), ["a1:0", "c3:2"]);
  });

  it("restores a saved desk that contains a direct path", () => {
    saved.set("pathbook.v2", JSON.stringify(radioDesk(["", "a1"])));
    useDesk.setState({ ready: false });
    useDesk.getState().hydrate();
    assert.deepEqual(book().candidates.map((candidate) => candidate.id), ["path-direct", "path-a1"]);
  });
});
