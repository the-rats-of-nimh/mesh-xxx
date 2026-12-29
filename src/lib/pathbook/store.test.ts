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
let clearFails = false;
let floodsGoDirect = false;
let chimes = 0;
/** What the app last wrote as the contact's path on the radio. Null means no path. */
let onRadio: string | null | undefined;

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
mock.module(new URL("./chime.ts", import.meta.url).href, { namedExports: { playChime: async () => void (chimes += 1) } });
mock.module(new URL("../radio/link.ts", import.meta.url).href, {
  namedExports: {
    clearContactPath: async () => {
      if (clearFails) throw new Error("The radio did not clear its path.");
      onRadio = null;
    },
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
    // Each attempt gets its own ack hash, as on the radio: 100, 101, 102.
    sendOnRadio: async (_key: string, hops: { hash: string }[], _text: string, options: { attempt: number; mode: string }): Promise<SendAccept> => {
      sends.push({ hops: hops.map((hop) => hop.hash).join("-"), attempt: options.attempt, mode: options.mode });
      return { status: "sent", flooded: options.mode === "flood" && !floodsGoDirect, ackCrc: 100 + options.attempt, estTimeout: 1000 };
    },
    setRadioRegion: async (name: string) => name,
    applyRadioSetup: nothing,
    stageContactPath: async (_key: string, hops: { hash: string }[]) => void (onRadio = hops.map((hop) => hop.hash).join("-")),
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
    clearFails = false;
    floodsGoDirect = false;
    chimes = 0;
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

  it("tries the best two paths, then floods as a packet nobody has seen", async () => {
    for (let round = 0; round < 4; round += 1) await wait(20_000);
    assert.deepEqual(sends, [
      { hops: "a1", attempt: 0, mode: "path" },
      { hops: "b2", attempt: 1, mode: "path" },
      { hops: "", attempt: 2, mode: "flood" },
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

  it("counts a late ack for one path after another path delivered the message", async () => {
    await wait(20_000);
    events.onAck?.(101);
    await settle();
    assert.equal(message().pathId, "path-b2");
    await wait(500);
    events.onAck?.(100);
    events.onAck?.(100);
    await settle();
    assert.deepEqual([path("path-a1").attempts, path("path-a1").acks], [1, 1]);
    assert.deepEqual([path("path-b2").attempts, path("path-b2").acks], [1, 1]);
    assert.equal(message().pathId, "path-b2");
    assert.equal(message().tries![0]!.ackedAt, Date.now());
  });

  it("re-ranks a saved order on load, but leaves a locked path in place", () => {
    for (const locked of [false, true]) {
      const desk = radioDesk(["a1", "b2"]);
      const [a, b] = desk.books.ada!.candidates;
      Object.assign(a!, { attempts: 9, lastResult: "timeout", lastTriedAt: Date.now(), locked });
      desk.books.ada!.queue = [a!.id, b!.id];
      saved.set("pathbook.v2", JSON.stringify(desk));
      useDesk.setState({ ready: false });
      useDesk.getState().hydrate();
      assert.deepEqual(book().queue, locked ? ["path-a1", "path-b2"] : ["path-b2", "path-a1"]);
    }
  });

  it("deletes a route, and clears the radio's copy with the last one", async () => {
    useDesk.getState().togglePathLock("path-a1");
    useDesk.getState().deletePath("path-a1");
    assert.deepEqual(book().queue, ["path-b2", "path-c3"]);
    assert.equal(onRadio, "b2");
    useDesk.getState().deletePath("path-b2");
    useDesk.getState().deletePath("path-c3");
    assert.deepEqual(book().candidates, []);
    assert.equal(onRadio, null);
    assert.equal(message().text, "hello");
    // An ack for a deleted route still delivers the message, but does not bring the route back.
    events.onAck?.(100);
    await settle();
    assert.equal(message().result, "acked");
    assert.deepEqual(book().candidates, []);
  });

  it("clears the radio's path, keeps other routes, and says so", async () => {
    events.onReturn(KEY, [{ hash: "d4", name: "d4" }]);
    useDesk.getState().clearPath();
    await settle();
    assert.equal(onRadio, null);
    assert.equal(book().radioSlotId, null);
    assert.deepEqual(book().candidates.map((candidate) => candidate.id).sort(), ["path-a1", "path-b2", "path-c3"]);
    assert.equal(useDesk.getState().radio.message, "Path cleared for Ada. 3 saved routes are still tried first.");
  });

  it("keeps the route and reports the error when the radio does not clear it", async () => {
    events.onReturn(KEY, [{ hash: "d4", name: "d4" }]);
    clearFails = true;
    useDesk.getState().clearPath();
    await settle();
    assert.equal(book().radioSlotId, "path-d4");
    assert.ok(path("path-d4"));
    assert.equal(useDesk.getState().radio.message, "The radio did not clear its path.");
  });

  it("does not invent a direct route when a flood is acked before its path is known", async () => {
    for (const id of ["path-a1", "path-b2", "path-c3"]) useDesk.getState().deletePath(id);
    await wait(20_000);
    assert.equal(sends.at(-1)?.mode, "flood");
    events.onAck?.(102);
    await settle();
    await wait(1000);
    assert.equal(message().result, "acked");
    assert.deepEqual(book().candidates, []);
    events.onReturn(KEY, [{ hash: "d4", name: "d4" }]);
    assert.deepEqual(book().candidates.map((candidate) => candidate.id), ["path-d4"]);
  });

  it("floods a second time when no route is stored", async () => {
    for (const id of ["path-a1", "path-b2", "path-c3"]) useDesk.getState().deletePath(id);
    for (let round = 0; round < 4; round += 1) await wait(20_000);
    sends = [];
    useDesk.getState().send("again");
    await settle();
    await wait(9_000);
    assert.equal(sends.length, 1);
    await wait(1_000);
    assert.deepEqual(sends.map((item) => `${item.mode}:${item.attempt}`), ["flood:0", "flood:1"]);
    for (let round = 0; round < 4; round += 1) await wait(20_000);
    assert.equal(sends.length, 2);
    assert.equal(book().messages[1]!.result, "flooded");
  });

  it("says so when the radio sends a flood along a stored path", async () => {
    floodsGoDirect = true;
    for (let round = 0; round < 2; round += 1) await wait(20_000);
    assert.equal(sends.at(-1)?.mode, "flood");
    assert.match(useDesk.getState().radio.message, /instead of flooding/);
  });

  describe("an inbound message", () => {
    const bo = "bb".repeat(32);
    beforeEach(() => {
      const desk = useDesk.getState().desk;
      const [ada] = desk.contacts;
      useDesk.setState({
        desk: {
          ...desk,
          contacts: [
            { ...ada!, favorite: true },
            { ...ada!, id: "bo", name: "Bo", publicKey: bo, favorite: true },
            { ...ada!, id: "cy", name: "Cy", publicKey: "cc".repeat(32), favorite: false },
          ],
          books: { ...desk.books, bo: { ...book(), messages: [] }, cy: { ...book(), messages: [] } },
        },
      });
    });
    afterEach(() => void Reflect.deleteProperty(globalThis, "document"));
    const alerts = () => ({ chimes, unread: useDesk.getState().unread });

    it("chimes and flashes a favorite that is not open, until it is opened", () => {
      events.onText(bo.slice(0, 12), "hi", 1);
      assert.deepEqual(alerts(), { chimes: 1, unread: ["bo"] });
      assert.equal(useDesk.getState().radio.message, "New message from Bo.");
      events.onText(bo.slice(0, 12), "again", 2);
      assert.deepEqual(alerts(), { chimes: 2, unread: ["bo"] });
      useDesk.getState().select("bo");
      assert.deepEqual(alerts(), { chimes: 2, unread: [] });
    });

    it("stays quiet for the open favorite and for contacts that are not favorites", () => {
      events.onText(KEY.slice(0, 12), "hi", 1);
      events.onText("cc".repeat(6), "hi", 1);
      assert.deepEqual(alerts(), { chimes: 0, unread: [] });
    });

    it("alerts for the selected favorite while another view hides it", () => {
      useDesk.getState().setMode("traces");
      events.onText(KEY.slice(0, 12), "hi", 1);
      assert.deepEqual(alerts(), { chimes: 1, unread: ["ada"] });
      useDesk.getState().setMode("contacts");
      assert.deepEqual(alerts(), { chimes: 1, unread: [] });
    });

    it("chimes for the open favorite when the page is in the background", () => {
      Object.defineProperty(globalThis, "document", { value: { hidden: true }, configurable: true });
      events.onText(KEY.slice(0, 12), "hi", 1);
      assert.deepEqual(alerts(), { chimes: 1, unread: [] });
    });
  });

  it("skips a planned path that has since been removed", async () => {
    const desk = useDesk.getState().desk;
    const kept = book().candidates.filter((candidate) => candidate.id !== "path-b2");
    useDesk.setState({ desk: { ...desk, books: { ada: { ...book(), candidates: kept, queue: undefined } } } });
    await wait(20_000);
    assert.deepEqual(sends.map((item) => `${item.hops}:${item.attempt}`), ["a1:0", ":2"]);
  });

  it("restores a saved desk that contains a direct path", () => {
    saved.set("pathbook.v2", JSON.stringify(radioDesk(["", "a1"])));
    useDesk.setState({ ready: false });
    useDesk.getState().hydrate();
    assert.deepEqual(book().candidates.map((candidate) => candidate.id), ["path-direct", "path-a1"]);
  });
});
