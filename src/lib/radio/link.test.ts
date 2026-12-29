import assert from "node:assert/strict";
import { after, beforeEach, describe, it, mock } from "node:test";
import * as mesh from "@liamcottle/meshcore.js";
import type { Hop } from "../pathbook/types.ts";

type Listed = { key: number; type: number; pathLen: number; path: number[] };

const saved = new Map<string, string>();
// The library leaves its long timeouts running after it gets an answer. Do not keep the process open for them.
const startTimer = globalThis.setTimeout;
globalThis.setTimeout = ((run: () => void, ms?: number) => {
  const timer = startTimer(run, ms);
  return (ms ?? 0) >= 1000 ? timer.unref() : timer;
}) as typeof globalThis.setTimeout;
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      removeItem: (key: string) => void saved.delete(key),
    },
    setTimeout: (run: () => void, ms: number) => globalThis.setTimeout(run, ms),
    clearTimeout: (timer: number) => globalThis.clearTimeout(timer),
    setInterval: () => 0,
    clearInterval: () => undefined,
  },
});
Object.defineProperty(globalThis, "navigator", { value: { serial: {} }, configurable: true });

const Base = (mesh as unknown as { Connection: new () => object }).Connection as new () => {
  onConnected: () => Promise<void>;
  onFrameReceived: (frame: Uint8Array) => void;
};

/** Answers in the companion's own frame layout, through the real library's parser. */
class FakeRadio extends Base {
  contacts: Listed[] = [];
  asked: number[] = [];
  singleReads = true;
  ignoresReset = false;

  async close() {}

  reply(...bytes: number[]) {
    queueMicrotask(() => this.onFrameReceived(new Uint8Array(bytes)));
  }

  frameOf(contact: Listed): number[] {
    const frame = new Array<number>(148).fill(0);
    frame[0] = 3;
    frame.fill(contact.key, 1, 33);
    frame[33] = contact.type;
    frame[35] = contact.pathLen;
    contact.path.forEach((byte, index) => (frame[36 + index] = byte));
    frame[100] = 65; // name "A"
    return frame;
  }

  async sendToRadioFrame(frame: Uint8Array) {
    const command = frame[0]!;
    this.asked.push(command);
    if (command === 4) {
      this.reply(2, this.contacts.length, 0, 0, 0);
      for (const contact of this.contacts) this.reply(...this.frameOf(contact));
      this.reply(4, 0, 0, 0, 0);
    } else if (command === 30) {
      const contact = this.contacts.find((item) => item.key === frame[1]);
      if (!this.singleReads) this.reply(1, 1);
      else if (contact) this.reply(...this.frameOf(contact));
      else this.reply(1, 2);
    } else if (command === 13) {
      const contact = this.contacts.find((item) => item.key === frame[1])!;
      if (!this.ignoresReset) contact.pathLen = 0xff;
      this.reply(0);
    } else if (command === 2) {
      const contact = this.contacts.find((item) => item.key === frame[7])!;
      this.reply(6, contact.pathLen === 0xff ? 1 : 0, 9, 0, 0, 0, 100, 0, 0, 0);
    } else if (command === 1) {
      // Self info. Left unanswered, connecting waits out two five-second timeouts.
      this.reply(5, 1, 22, 22, ...new Array<number>(32).fill(0xee), ...new Array<number>(22).fill(0), 65);
    } else if (command === 0x40) {
      this.reply(0x1c);
    } else {
      this.reply(1, 1);
    }
  }

  learn(key: number, path: number[]) {
    const contact = this.contacts.find((item) => item.key === key)!;
    contact.pathLen = path.length;
    contact.path = path;
    this.onFrameReceived(new Uint8Array([0x81, ...new Array<number>(32).fill(key)]));
  }
}

let radio: FakeRadio;
mock.module("@liamcottle/meshcore.js", {
  namedExports: {
    Constants: (mesh as unknown as { Constants: unknown }).Constants,
    WebSerialConnection: {
      open: async () => {
        const opened = radio;
        setTimeout(() => (opened as unknown as { emit: (event: string) => void }).emit("connected"), 0);
        return opened;
      },
    },
    WebBleConnection: {},
  },
});
const link = await import("./link.ts");

const pause = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));
const hex = (key: number) => key.toString(16).padStart(2, "0").repeat(32);
let returns: { key: string; path: string }[] = [];

describe("learning a path from the radio", () => {
  beforeEach(async () => {
    returns = [];
    radio = new FakeRadio();
    radio.contacts = [
      { key: 0xa1, type: 1, pathLen: 0xff, path: [] },
      { key: 0xb2, type: 1, pathLen: 0xff, path: [] },
    ];
    await link.openRadio("usb", {
      onDrop: () => undefined,
      onReturn: (key: string, hops: Hop[]) => void returns.push({ key, path: hops.map((hop) => hop.hash).join("-") }),
      onRegion: () => undefined,
      onText: () => undefined,
    });
    radio.asked = [];
  });
  after(() => link.closeRadio());

  it("asks for the one contact, not the whole list", async () => {
    radio.learn(0xa1, [0x21, 0x54]);
    await pause();
    assert.deepEqual(returns, [{ key: hex(0xa1), path: "21-54" }]);
    assert.deepEqual(radio.asked, [30]);
  });

  it("falls back to the list when the firmware cannot read one contact", async () => {
    radio.singleReads = false;
    radio.learn(0xa1, [0x21]);
    await pause();
    assert.deepEqual(returns, [{ key: hex(0xa1), path: "21" }]);
    assert.deepEqual(radio.asked, [30, 4]);
  });

  it("keeps every contact's update that arrives while the radio is busy", async () => {
    radio.learn(0xa1, [0x21]);
    radio.learn(0xb2, [0x43]);
    radio.learn(0xa1, [0x65]);
    await pause();
    assert.deepEqual(new Set(returns.map((item) => item.key)), new Set([hex(0xa1), hex(0xb2)]));
    assert.equal(returns.filter((item) => item.key === hex(0xa1)).at(-1)?.path, "65");
    assert.equal(returns.find((item) => item.key === hex(0xb2))?.path, "43");
  });

  it("really floods after the radio learns a path the app could not read", async () => {
    const all = radio.contacts;
    radio.learn(0xa1, [0x21]);
    radio.contacts = []; // the read finds nothing
    await pause();
    radio.contacts = all;
    assert.deepEqual(returns, []);
    const sent = await link.sendOnRadio(hex(0xa1), [], "hi", { mode: "flood", attempt: 0, timestamp: 1 });
    assert.equal(sent.status === "sent" && sent.flooded, true);
  });

  it("clears a path the app did not know the radio had", async () => {
    radio.contacts[0]!.pathLen = 0; // zero-hop, with no update sent to the app
    await link.clearContactPath(hex(0xa1));
    assert.equal(radio.contacts[0]!.pathLen, 0xff);
    assert.deepEqual(radio.asked, [13, 30]);
  });

  it("checks a clear through the list when the firmware cannot read one contact", async () => {
    radio.singleReads = false;
    await link.clearContactPath(hex(0xa1));
    assert.deepEqual(radio.asked, [13, 30, 4]);
  });

  it("does not claim a path is cleared when the radio still has it", async () => {
    radio.learn(0xa1, [0x21]);
    await pause();
    radio.ignoresReset = true;
    await assert.rejects(link.clearContactPath(hex(0xa1)), /still has a path/);
  });

  it("floods for a path even when the app did not know the radio had one", async () => {
    radio.contacts[0]!.pathLen = 0; // zero-hop, with no update sent to the app
    await link.floodContact(hex(0xa1));
    assert.deepEqual(radio.asked, [13, 2]);
    assert.equal(radio.contacts[0]!.pathLen, 0xff);
  });

  it("does not claim a flood when the radio sent the probe direct", async () => {
    radio.contacts[0]!.pathLen = 0;
    radio.ignoresReset = true;
    await assert.rejects(link.floodContact(hex(0xa1)), /instead of flooding/);
  });

  it("floods a message even when the app did not know the radio had a path", async () => {
    radio.contacts[0]!.pathLen = 0; // zero-hop, with no update sent to the app
    const sent = await link.sendOnRadio(hex(0xa1), [], "hi", { mode: "flood", attempt: 0, timestamp: 1 });
    assert.equal(sent.status === "sent" && sent.flooded, true);
    assert.deepEqual(radio.asked, [13, 2]);
  });
});
