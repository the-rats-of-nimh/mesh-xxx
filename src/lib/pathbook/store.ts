import { create } from "zustand";
import { clearContactPath, closeRadio, floodContact, forgetRadio, openRadio, radioIsOpen, refreshRadioSelf, releaseInbox, rememberedRadio, saveContactOnRadio, sendFloodAdvert, sendOnRadio, setRadioRegion, applyRadioSetup, stageContactPath, traceRoute, whenRadioIdle, type RadioVia } from "../radio/link.ts";
import { forgetHistory, rememberHistory, restoreHistory } from "./history.ts";
import { companionOf, findRepeater, repeaterKey } from "./geo.ts";
import { paintRepeaters, storeTrace, type SnrReading } from "./trace.ts";
import { pairKey, type Place } from "./los.ts";
import { loadSight } from "./sight.ts";
import { ackDeadline } from "../radio/ack.ts";
import { playChime } from "./chime.ts";
import { applyAttempt, commitPath, dropRadioPath, findCandidate, firstTry, PATH_LIMIT, pathIdFor, placePath, rank, recordReturn, reflowBook, removePath, resetAckStats, reviseAck, setLocked, tryNext } from "./book.ts";
import { hopDelays, segmentCount } from "./colors.ts";
import { ackTarget, afterMiss, findAcked, markAccepted, markAcked, markMissed, nextQueued, nextSenderTimestamp, planFor, planStep, settleStored, TABLE_FULL_WAIT_MS } from "./outbox.ts";
import { archiveRadio, clearVault, mergeRadioDesk, storedRadio } from "./radios.ts";
import { absorbNodes } from "../radio/adopt.ts";
import { describeRadio } from "../radio/self.ts";
import { cleanSetup, setupVerdict, type RadioSetup, type SetupDraft } from "../radio/setup.ts";
import type { NodeFocus } from "./geo.ts";
import type { Book, ChatMessage, Contact, DeskFile, Hop, Repeater, RouteTrace, SentTry, TraceAttempt, TraceHop } from "./types.ts";

export type RadioStatus = {
  phase: "idle" | "opening" | "linked" | "failed";
  via: RadioVia | null;
  message: string;
};

const idleRadio: RadioStatus = { phase: "idle", via: null, message: "Radio not linked" };

let pendingSetup: RadioSetup | null = null;
let rebooting = false;
let rebootTimer = 0;

const STORAGE_KEY = "pathbook.v2";

export type Playback = {
  messageId: string;
  pathId: string | null;
  lit: number;
  total: number;
  step: number;
  steps: number;
  phase: "direct" | "flood";
};

function isBook(value: unknown): value is Book {
  if (!value || typeof value !== "object") return false;
  const book = value as Book;
  if (!Array.isArray(book.candidates) || !Array.isArray(book.messages)) return false;
  if (typeof book.returnsLogged !== "number") return false;
  return book.candidates.every(
    (candidate) =>
      candidate &&
      typeof candidate.id === "string" &&
      Array.isArray(candidate.hops),
  );
}

function isDesk(value: unknown): value is DeskFile {
  if (!value || typeof value !== "object") return false;
  const desk = value as DeskFile;
  if (typeof desk.activeId !== "string" || !Array.isArray(desk.contacts)) return false;
  if (!desk.books || typeof desk.books !== "object") return false;
  return desk.contacts.every(
    (contact) =>
      contact &&
      typeof contact.id === "string" &&
      typeof contact.name === "string" &&
      typeof contact.place === "string" &&
      typeof contact.origin === "string" &&
      isBook(desk.books[contact.id]),
  );
}

function settlePending(book: Book, now = Date.now()): Book {
  return { ...book, messages: book.messages.map((message) => settleStored(message, now)) };
}

function settleDesk(desk: DeskFile): DeskFile {
  const books: Record<string, Book> = {};
  for (const [id, book] of Object.entries(desk.books)) books[id] = settlePending(book);
  const activeId = books[desk.activeId] ? desk.activeId : desk.contacts[0]?.id ?? desk.activeId;
  return { ...desk, activeId, books };
}

function keptSelf(self: DeskFile["self"]): DeskFile["self"] {
  if (!self || typeof self !== "object" || typeof self.name !== "string") return undefined;
  const lat = typeof self.lat === "number" ? self.lat : null;
  const lon = typeof self.lon === "number" ? self.lon : null;
  const publicKey = typeof self.publicKey === "string" && /^[0-9a-f]{64}$/i.test(self.publicKey) ? self.publicKey.toLowerCase() : undefined;
  const radio = self.radio;
  const keptRadio =
    radio && typeof radio.freqHz === "number" && typeof radio.bwHz === "number" && typeof radio.sf === "number" && typeof radio.cr === "number"
      ? {
          freqHz: radio.freqHz,
          bwHz: radio.bwHz,
          sf: radio.sf,
          cr: radio.cr,
          txPower: typeof radio.txPower === "number" ? radio.txPower : undefined,
          maxTxPower: typeof radio.maxTxPower === "number" ? radio.maxTxPower : undefined,
        }
      : undefined;
  return { name: self.name, lat, lon, answered: self.answered === true, publicKey, radio: keptRadio };
}

function emptyDesk(): DeskFile {
  return {
    activeId: "",
    contacts: [],
    books: {},
    repeaters: [],
    trafficRegion: "imw",
    hideOutside: false,
    source: "radio",
    revision: 2,
  };
}

function normalize(desk: DeskFile): DeskFile {
  if (desk.source !== "radio") return emptyDesk();
  return {
    ...desk,
    source: "radio",
    revision: 2,
    trafficRegion: typeof desk.trafficRegion === "string" ? desk.trafficRegion : "imw",
    hideOutside: Boolean(desk.hideOutside),
    repeaters: Array.isArray(desk.repeaters) ? desk.repeaters : [],
    self: keptSelf(desk.self),
  };
}

function backfillLog(desk: DeskFile): DeskFile {
  const books: Record<string, Book> = {};
  for (const [id, book] of Object.entries(desk.books)) {
    if (book.log && book.log.length > 0) {
      books[id] = book;
      continue;
    }
    const log: TraceAttempt[] = [];
    for (const candidate of book.candidates) {
      if (!candidate.trace) continue;
      log.push({
        id: `logged-${candidate.id}`,
        hops: candidate.hops,
        at: candidate.trace.at,
        result: "answered",
        snr: candidate.trace.snrs.at(-1) ?? null,
      });
    }
    log.sort((a, b) => a.at - b.at);
    for (const key of book.misses ?? []) {
      const hashes = key.split("-").filter(Boolean);
      if (hashes.length === 0 || log.some((item) => item.hops.map((hop) => hop.hash).join("-") === hashes.join("-"))) continue;
      log.push({
        id: `miss-${key}`,
        hops: hashes.map((hash) => ({
          hash,
          name: desk.repeaters.find((repeater) => repeater.hash.toLowerCase().startsWith(hash))?.name ?? hash,
        })),
        at: 0,
        result: "timeout",
        snr: null,
      });
    }
    books[id] = log.length > 0 ? { ...book, log } : book;
  }
  return { ...desk, books };
}

function keptDesk(desk: DeskFile): DeskFile {
  const contacts = desk.contacts;
  const activeId = contacts.some((contact) => contact.id === desk.activeId) ? desk.activeId : (contacts[0]?.id ?? "");
  const traces = (desk.traces ?? []).filter(
    (trace) => trace && typeof trace.id === "string" && typeof trace.name === "string" && Array.isArray(trace.hops),
  );
  const activeTraceId = traces.some((trace) => trace.id === desk.activeTraceId) ? (desk.activeTraceId ?? null) : (traces[0]?.id ?? null);
  return {
    ...desk,
    contacts,
    activeId,
    mode: desk.mode === "traces" || desk.mode === "repeaters" ? desk.mode : "contacts",
    traces,
    activeTraceId,
  };
}

/** Scores fade while the app is closed, so a saved order can be out of date. Locked paths keep their place. */
function rerank(desk: DeskFile): DeskFile {
  const books = Object.fromEntries(Object.entries(desk.books).map(([id, book]) => [id, reflowBook(book)]));
  return { ...desk, books };
}

function readDesk(): DeskFile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isDesk(parsed)) return null;
    return rerank(normalize(keptDesk(backfillLog(restoreHistory(settleDesk(parsed))))));
  } catch {
    return null;
  }
}

function writeDesk(desk: DeskFile) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(desk));
  rememberHistory(desk);
  archiveRadio(desk);
}

function withActive(desk: DeskFile, book: Book): DeskFile {
  return { ...desk, books: { ...desk.books, [desk.activeId]: book } };
}

function writeTrace(
  set: (partial: Partial<DeskState>) => void,
  get: () => DeskState,
  trace: RouteTrace,
) {
  const desk = get().desk;
  set({
    desk: {
      ...desk,
      traces: (desk.traces ?? []).map((item) => (item.id === trace.id ? trace : item)),
    },
  });
}

function repeaterPlace(repeaters: Repeater[], hop: TraceHop): Place | null {
  const match = findRepeater(repeaters, hop);
  if (match?.lat == null || match.lon == null) return null;
  return { lat: match.lat, lon: match.lon };
}

function scheduleSight(get: () => DeskState, set: (partial: Partial<DeskState>) => void) {
  const desk = get().desk;
  const trace = (desk.traces ?? []).find((item) => item.id === desk.activeTraceId);
  const self = companionOf(desk);
  if (!trace) return;
  const id = trace.id;
  const signature = trace.hops.map((hop) => hop.hash).join("-");
  const pairs: Array<{ key: string; a: Place; b: Place }> = [];
  trace.hops.forEach((hop, index) => {
    const previous = index === 0 ? self : repeaterPlace(desk.repeaters, trace.hops[index - 1] as TraceHop);
    const here = repeaterPlace(desk.repeaters, hop);
    if (!previous || !here) return;
    pairs.push({ key: hop.publicKey || hop.hash, a: previous, b: here });
  });
  const heightOrigin = self ?? pairs[0]?.a;
  if (!heightOrigin || pairs.length === 0) return;
  void loadSight(heightOrigin, pairs.map((pair) => ({ a: pair.a, b: pair.b }))).then((sight) => {
    const live = get().desk;
    const current = (live.traces ?? []).find((item) => item.id === id);
    if (!current || current.hops.map((hop) => hop.hash).join("-") !== signature) return;
    const hops = current.hops.map((hop) => {
      const pair = pairs.find((item) => item.key === (hop.publicKey || hop.hash));
      if (!pair) return { ...hop, sight: "unknown" as const };
      const value = sight.get(pairKey(pair.a, pair.b));
      const next = value === false ? ("blocked" as const) : value === true ? ("clear" as const) : ("unknown" as const);
      return { ...hop, sight: next };
    });
    writeTrace(set, get, { ...current, hops });
  });
}

function withNext(book: Book): Book {
  if (book.committedId) return book;
  const next = rank(book.candidates)[0];
  return next ? { ...book, committedId: next.id } : book;
}

type DeskState = {
  desk: DeskFile;
  playback: Playback | null;
  viewedId: string | null;
  focus: NodeFocus | null;
  fitToken: number;
  placing: "you" | "contact" | null;
  tracing: boolean;
  radio: RadioStatus;
  /** Favorites with a message that has not been opened. */
  unread: string[];
  ready: boolean;
  generation: number;
  hydrate: () => void;
  select: (id: string) => void;
  selectPath: (id: string) => void;
  placeCandidate: (id: string, position: number) => void;
  togglePathLock: (id: string) => void;
  resetPathStats: (id: string) => void;
  deletePath: (id: string) => void;
  setMode: (mode: "contacts" | "traces" | "repeaters") => void;
  selectRepeater: (id: string) => void;
  addManual: (kind: "contact" | "repeater", rawKey: string, favorite: boolean) => boolean;
  setFavorite: (kind: "contact" | "repeater", id: string, favorite: boolean) => void;
  createTrace: () => void;
  selectRoute: (id: string) => void;
  renameTrace: (name: string) => void;
  deleteTrace: () => void;
  toggleHop: (hash: string) => void;
  removeHop: (index: number) => void;
  moveHop: (from: number, to: number) => void;
  runBuiltTrace: () => void;
  showNode: (focus: NodeFocus) => void;
  setUser: (patch: { name?: string; lat?: number | null; lon?: number | null; bubble?: string | null }) => void;
  setUseRadioLocation: (on: boolean) => void;
  setContactManual: (id: string, patch: { name?: string; place?: string; lat?: number | null; lon?: number | null }) => void;
  beginPlace: (which: "you" | "contact") => void;
  placeAt: (lat: number, lon: number) => void;
  readRadioPin: () => void;
  send: (text: string) => boolean;
  cancel: (messageId: string) => void;
  tryNextPath: () => void;
  commit: (id: string) => void;
  toggleOutside: () => void;
  setRegion: (name: string) => void;
  clearPath: () => void;
  flood: () => void;
  advert: () => void;
  configureRadio: (draft: SetupDraft) => string | null;
  assignBook: (fromId: string, toId: string) => void;
  connect: (via: RadioVia, opts?: { restore?: boolean; reboot?: boolean; attempt?: number; manual?: boolean }) => void;
  disconnect: () => void;
  reset: () => void;
};

const timers = new Set<number>();
const ackTimers = new Map<string, number>();
const claimed = new Set<string>();
const settling = new Set<string>();
let linkEpoch = 0;
let pumping = false;
let pumpAgain = false;
let fullTimer = 0;
let playToken = 0;

function clearVisuals() {
  playToken += 1;
  for (const timer of timers) window.clearTimeout(timer);
  timers.clear();
}

function stopOutbound() {
  linkEpoch += 1;
  claimed.clear();
  settling.clear();
  for (const timer of ackTimers.values()) window.clearTimeout(timer);
  ackTimers.clear();
  if (fullTimer) {
    window.clearTimeout(fullTimer);
    fullTimer = 0;
  }
}

function later(ms: number, run: () => void) {
  const timer = window.setTimeout(() => {
    timers.delete(timer);
    run();
  }, ms);
  timers.add(timer);
}

function stampReturn(book: Book, hops: Hop[], at: number): Book {
  const next = recordReturn(book, hops, at);
  const id = pathIdFor(hops);
  const index = [...next.messages]
    .reverse()
    .findIndex((message) => !message.pathId && at - message.at <= 180_000 && message.at - at <= 5_000);
  if (index < 0) return next;
  const target = next.messages.length - 1 - index;
  return {
    ...next,
    messages: next.messages.map((message, messageIndex) => (messageIndex === target ? { ...message, pathId: id } : message)),
  };
}

function arm(get: () => DeskState, set: (partial: Partial<DeskState>) => void, playback: Playback) {
  const token = ++playToken;
  const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const delays = hopDelays(playback.total, reduce);
  set({ playback: { ...playback, lit: reduce ? playback.total : 0 } });
  for (const [index, delay] of delays.entries()) {
    const lit = reduce ? playback.total : index + 1;
    later(delay, () => {
      if (token !== playToken) return;
      const current = get().playback;
      if (!current || current.messageId !== playback.messageId || current.pathId !== playback.pathId) return;
      set({ playback: { ...current, lit } });
    });
  }
}

/** Whether this contact's messages are the ones on screen. */
function threadOpen(desk: DeskFile, contactId: string): boolean {
  return (desk.mode ?? "contacts") === "contacts" && desk.activeId === contactId;
}

function syncLead(get: () => DeskState) {
  const desk = get().desk;
  if (!radioIsOpen() || desk.source !== "radio") return;
  const person = desk.contacts.find((item) => item.id === desk.activeId);
  const book = person ? desk.books[person.id] : null;
  if (!person?.publicKey || !book) return;
  const lead = firstTry(book);
  if (!lead) return;
  void stageContactPath(person.publicKey, lead.hops).catch(() => undefined);
}

function everyMessage(desk: DeskFile): ChatMessage[] {
  return Object.values(desk.books).flatMap((book) => book.messages);
}

function learnedSince(book: Book, sentAt: number | undefined): string | null {
  const id = book.radioSlotId;
  if (!id || sentAt == null) return null;
  const candidate = book.candidates.find((item) => item.id === id);
  if (!candidate || candidate.heardAt < sentAt) return null;
  return id;
}

function putMessage(
  get: () => DeskState,
  set: (partial: Partial<DeskState>) => void,
  contactId: string,
  messageId: string,
  change: (message: ChatMessage, book: Book) => { message: ChatMessage | null; book?: Book },
): ChatMessage | null {
  const book = get().desk.books[contactId];
  const current = book?.messages.find((message) => message.id === messageId);
  if (!book || !current) return null;
  const changed = change(current, book);
  const base = changed.book ?? book;
  const messages = base.messages.flatMap((message) => {
    if (message.id !== messageId) return [message];
    return changed.message ? [changed.message] : [];
  });
  const desk = get().desk;
  set({ desk: { ...desk, books: { ...desk.books, [contactId]: { ...base, messages } } } });
  return changed.message;
}

function restoreContact(get: () => DeskState, contactId: string) {
  const desk = get().desk;
  if (!radioIsOpen() || desk.source !== "radio") return;
  const person = desk.contacts.find((item) => item.id === contactId);
  const book = person ? desk.books[person.id] : null;
  if (!person?.publicKey || !book) return;
  if (book.messages.some((message) => message.from === "me" && message.result === "queued")) return;
  const lead = firstTry(book);
  if (!lead) return;
  void stageContactPath(person.publicKey, lead.hops).catch(() => undefined);
}

function armAck(get: () => DeskState, set: (partial: Partial<DeskState>) => void, contactId: string, messageId: string, until: number, epoch: number) {
  const previous = ackTimers.get(messageId);
  if (previous) window.clearTimeout(previous);
  const timer = window.setTimeout(() => {
    ackTimers.delete(messageId);
    if (epoch !== linkEpoch) return;
    miss(get, set, contactId, messageId);
  }, Math.max(0, until - Date.now()));
  ackTimers.set(messageId, timer);
}

function armAllPending(get: () => DeskState, set: (partial: Partial<DeskState>) => void) {
  const epoch = linkEpoch;
  for (const [contactId, book] of Object.entries(get().desk.books)) {
    for (const message of book.messages) {
      if (message.result !== "pending" || typeof message.ackUntil !== "number") continue;
      armAck(get, set, contactId, message.id, message.ackUntil, epoch);
    }
  }
}

function dropInFlight(get: () => DeskState, set: (partial: Partial<DeskState>) => void) {
  stopOutbound();
  const desk = get().desk;
  const books: Record<string, Book> = { ...desk.books };
  let changed = false;
  for (const [contactId, book] of Object.entries(books)) {
    let next = book;
    let bookChanged = false;
    const messages = book.messages.map((message) => {
      if (message.sending && message.result === "queued") {
        bookChanged = true;
        return { ...message, sending: undefined };
      }
      if (message.result !== "pending") return message;
      bookChanged = true;
      const scored = message.route === "direct" && message.pathId != null && !message.radioFlooded;
      if (scored && message.pathId) next = applyAttempt(next, message.pathId, "timeout", Date.now());
      return { ...message, tries: scored ? markMissed(message.tries) : message.tries, result: "timeout" as const, ackCrc: undefined, ackUntil: undefined, sending: undefined };
    });
    if (!bookChanged) continue;
    books[contactId] = { ...next, messages };
    changed = true;
  }
  if (changed) set({ desk: { ...get().desk, books }, playback: null });
}

function scoreMiss(book: Book, message: ChatMessage, next: ChatMessage): Book {
  let scored = book;
  if (message.route === "direct" && message.pathId && !message.radioFlooded && next.result === "queued") {
    scored = applyAttempt(book, message.pathId, "timeout", Date.now());
  }
  if (next.result === "flooded" && message.route === "flood") {
    const best = rank(scored.candidates)[0];
    scored = { ...scored, committedId: best?.id ?? null };
  }
  return scored;
}

function miss(get: () => DeskState, set: (partial: Partial<DeskState>) => void, contactId: string, messageId: string) {
  if (settling.has(messageId)) return;
  const desk = get().desk;
  const book = desk.books[contactId];
  const message = book?.messages.find((item) => item.id === messageId);
  if (!book || !message || message.result !== "pending") return;
  const planned = planStep(planFor(message, book), message.sentCount ?? 0);
  const now = Date.now();
  const finished = afterMiss(message, radioIsOpen() ? (planned?.step ?? null) : null, now);
  putMessage(get, set, contactId, messageId, () => ({
    message: finished,
    book: scoreMiss(book, message, finished),
  }));
  if (message.radioFlooded && finished.result === "flooded") {
    const radio = get().radio;
    if (radio.phase === "linked") set({ radio: { ...radio, message: "The radio flooded this instead of using the stored path." } });
  }
  const playback = get().playback;
  if (playback?.messageId === messageId) set({ playback: null });
  restoreContact(get, contactId);
  if (finished.result === "queued") pump(get, set);
}

function waitForPath(): Promise<void> {
  return Promise.race([
    (async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      await whenRadioIdle();
    })(),
    new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
  ]);
}

function credit(book: Book, message: ChatMessage, tried: SentTry, learnedId: string | null, now: number, commit = true): { book: Book; pathId: string | null } {
  const target = ackTarget(tried, learnedId);
  if (target.kind === "path") {
    const scored = target.revise ? reviseAck(book, target.pathId, now) : applyAttempt(book, target.pathId, "acked", now);
    return { book: commit ? commitPath(scored, target.pathId) : scored, pathId: target.pathId };
  }
  return { book, pathId: tried.route === "direct" ? tried.pathId : message.route === "flood" ? message.pathId : null };
}

function beginAck(get: () => DeskState, set: (partial: Partial<DeskState>) => void, contactId: string, message: ChatMessage, tried: SentTry) {
  if (message.result === "acked" || settling.has(message.id)) return;
  settling.add(message.id);
  const timer = ackTimers.get(message.id);
  if (timer) {
    window.clearTimeout(timer);
    ackTimers.delete(message.id);
  }
  const epoch = linkEpoch;
  const ackedAt = Date.now();
  void (async () => {
    // Only a flood ack arrives with a new path to read back.
    if (tried.route === "flood") await waitForPath();
    if (epoch !== linkEpoch) {
      settling.delete(message.id);
      return;
    }
    const book = get().desk.books[contactId];
    const live = book?.messages.find((item) => item.id === message.id);
    if (!book || !live || live.result === "acked") {
      settling.delete(message.id);
      return;
    }
    const now = Date.now();
    const credited = credit(book, live, tried, learnedSince(book, tried.sentAt), now);
    putMessage(get, set, contactId, message.id, () => ({
      message: { ...live, result: "acked", tries: markAcked(live.tries, tried.ackCrc, ackedAt), pathId: credited.pathId, ackCrc: undefined, ackUntil: undefined, sending: undefined },
      book: credited.book,
    }));
    if (get().playback?.messageId === message.id) set({ playback: null });
    if (credited.pathId && get().desk.activeId === contactId) set({ viewedId: credited.pathId });
    settling.delete(message.id);
    restoreContact(get, contactId);
    pump(get, set);
  })();
}

function onAck(get: () => DeskState, set: (partial: Partial<DeskState>) => void, crc: number) {
  const hit = findAcked(get().desk, crc);
  if (!hit) return;
  const { contactId, message, tried } = hit;
  if (message.result !== "acked") {
    beginAck(get, set, contactId, message, tried);
    return;
  }
  // Another try already delivered this text. The ack still shows that this try's path works.
  const now = Date.now();
  putMessage(get, set, contactId, message.id, (live, book) => ({
    message: { ...live, tries: markAcked(live.tries, tried.ackCrc, now) },
    book: tried.route === "direct" ? credit(book, live, tried, null, now, false).book : book,
  }));
}

function pauseForRoom(get: () => DeskState, set: (partial: Partial<DeskState>) => void) {
  if (fullTimer) return;
  fullTimer = window.setTimeout(() => {
    fullTimer = 0;
    pump(get, set);
  }, TABLE_FULL_WAIT_MS);
}

async function sendOne(
  get: () => DeskState,
  set: (partial: Partial<DeskState>) => void,
  contactId: string,
  messageId: string,
  epoch: number,
): Promise<"pause" | "next"> {
  const desk = get().desk;
  const person = desk.contacts.find((item) => item.id === contactId);
  const book = desk.books[contactId];
  const message = book?.messages.find((item) => item.id === messageId);
  if (!person?.publicKey || !book || !message || message.result !== "queued") return "next";
  const plan = planFor(message, book);
  const planned = planStep(plan, message.sentCount ?? 0);
  if (!planned) {
    putMessage(get, set, contactId, messageId, () => ({ message: { ...message, result: "timeout", sending: undefined } }));
    return "next";
  }
  const pathId = planned.step.kind === "direct" ? planned.step.pathId : null;
  // The plan can outlive a route that has since been removed. That step is skipped.
  const path = findCandidate(book, pathId);
  if (planned.step.kind === "direct" && !path) {
    putMessage(get, set, contactId, messageId, () => ({
      message: { ...message, sentCount: (message.sentCount ?? 0) + 1, sending: undefined },
    }));
    return "next";
  }
  putMessage(get, set, contactId, messageId, () => ({ message: { ...message, sending: true } }));
  if (desk.activeId === contactId) {
    if (planned.step.kind === "direct" && path) set({ viewedId: path.id });
    arm(get, set, {
      messageId,
      pathId: path?.id ?? null,
      lit: 0,
      total: planned.step.kind === "flood" ? 1 : segmentCount(path?.hops.length ?? 0),
      step: planned.directNumber,
      steps: planned.directs,
      phase: planned.step.kind,
    });
  }
  let accepted: Awaited<ReturnType<typeof sendOnRadio>>;
  try {
    accepted = await sendOnRadio(person.publicKey, path?.hops ?? [], message.text, {
      attempt: planned.step.attempt,
      timestamp: message.senderTimestamp,
      mode: planned.step.kind === "flood" ? "flood" : "path",
    });
  } catch {
    if (epoch !== linkEpoch) return "next";
    putMessage(get, set, contactId, messageId, (live) => ({
      message: live.result === "queued" ? { ...live, result: "timeout", sending: undefined } : live,
    }));
    if (radioIsOpen()) set({ radio: { ...get().radio, message: "The send did not leave the radio." } });
    return "next";
  }
  if (epoch !== linkEpoch) {
    if (accepted.status === "sent") {
      putMessage(get, set, contactId, messageId, (live) => ({
        message: live.result === "queued" ? { ...live, result: "timeout", sending: undefined } : live,
      }));
    }
    return "next";
  }
  const liveBook = get().desk.books[contactId];
  const live = liveBook?.messages.find((item) => item.id === messageId);
  if (!live || live.result !== "queued") return "next";
  if (accepted.status === "full") {
    putMessage(get, set, contactId, messageId, () => ({ message: { ...live, sending: undefined } }));
    pauseForRoom(get, set);
    return "pause" as const;
  }
  if (accepted.status === "rejected") {
    putMessage(get, set, contactId, messageId, () => ({ message: { ...live, result: "timeout", sending: undefined } }));
    if (radioIsOpen()) set({ radio: { ...get().radio, message: "The send did not leave the radio." } });
    return "next";
  }
  const sentAt = Date.now();
  const route = planned.step.kind;
  const radioFlooded = accepted.flooded && route === "direct";
  const pending = markAccepted(live, {
    pathId: route === "direct" ? (path?.id ?? null) : null,
    attempt: planned.step.attempt,
    route,
    ackCrc: accepted.ackCrc ?? undefined,
    ackUntil: sentAt + ackDeadline(accepted.estTimeout, path?.hops.length ?? 0, accepted.flooded || route === "flood"),
    sentAt,
    radioFlooded,
    plan,
  });
  putMessage(get, set, contactId, messageId, () => ({ message: pending }));
  if (route === "flood" && !accepted.flooded) {
    set({ radio: { ...get().radio, message: "The radio sent this along a stored path instead of flooding." } });
  }
  if (typeof pending.ackUntil === "number") armAck(get, set, contactId, messageId, pending.ackUntil, epoch);
  restoreContact(get, contactId);
  return "next";
}

function pump(get: () => DeskState, set: (partial: Partial<DeskState>) => void) {
  if (pumping) {
    pumpAgain = true;
    return;
  }
  pumping = true;
  const epoch = linkEpoch;
  void (async () => {
    try {
      while (epoch === linkEpoch && radioIsOpen()) {
        const job = nextQueued(get().desk, claimed);
        if (!job) break;
        claimed.add(job.message.id);
        let pace: "pause" | "next" = "next";
        try {
          pace = await sendOne(get, set, job.contactId, job.message.id, epoch);
        } finally {
          claimed.delete(job.message.id);
        }
        if (pace === "pause") break;
      }
    } finally {
      pumping = false;
      if (pumpAgain && epoch === linkEpoch) {
        pumpAgain = false;
        pump(get, set);
      } else {
        pumpAgain = false;
      }
    }
  })();
}

export const useDesk = create<DeskState>((set, get) => ({
  desk: emptyDesk(),
  playback: null,
  viewedId: null,
  focus: null,
  fitToken: 0,
  placing: null,
  tracing: false,
  unread: [],
  radio: idleRadio,
  ready: false,
  generation: 0,
  hydrate: () => {
    if (get().ready) return;
    const saved = readDesk();
    set({ desk: saved ?? get().desk, ready: true });
    armAllPending(get, set);
    const memory = rememberedRadio();
    if (memory) get().connect(memory.via, { restore: true });
  },
  select: (id: string) => {
    const { desk } = get();
    if (id === desk.activeId || !desk.books[id]) return;
    clearVisuals();
    const books = { ...desk.books };
    const next = books[id];
    if (next) books[id] = withNext(next);
    set({
      playback: null,
      viewedId: null,
      focus: null,
      fitToken: get().fitToken + 1,
      desk: {
        ...desk,
        activeId: id,
        books,
      },
    });
    syncLead(get);
  },
  send: (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const desk = get().desk;
    const person = desk.contacts.find((item) => item.id === desk.activeId);
    const linked = radioIsOpen() && desk.source === "radio" && Boolean(person?.publicKey);
    if (desk.source !== "radio" || !linked) {
      set({
        radio: {
          phase: "failed",
          via: get().radio.via,
          message: "The radio is not linked. Nothing was sent.",
        },
      });
      return false;
    }
    const now = Date.now();
    const book = desk.books[desk.activeId] ?? { candidates: [], committedId: null, radioSlotId: null, messages: [], returnsLogged: 0 };
    const message: ChatMessage = {
      id: `m-${now.toString(36)}-${book.messages.length.toString(36)}`,
      from: "me",
      text: trimmed,
      at: now,
      pathId: null,
      result: "queued",
      senderTimestamp: nextSenderTimestamp(now, everyMessage(desk)),
      sentCount: 0,
      queuedAt: now,
    };
    set({ desk: withActive(desk, { ...book, messages: [...book.messages, message] }) });
    pump(get, set);
    return true;
  },
  cancel: (messageId: string) => {
    if (claimed.has(messageId)) return;
    const desk = get().desk;
    const book = desk.books[desk.activeId];
    const message = book?.messages.find((item) => item.id === messageId);
    if (!book || !message || message.result !== "queued" || message.sending) return;
    set({
      desk: {
        ...desk,
        books: { ...desk.books, [desk.activeId]: { ...book, messages: book.messages.filter((item) => item.id !== messageId) } },
      },
    });
  },
  tryNextPath: () => {
    const { desk } = get();
    const book = desk.books[desk.activeId];
    if (!book) return;
    set({
      viewedId: null,
      focus: null,
      fitToken: get().fitToken + 1,
      desk: withActive(desk, tryNext(book)),
    });
  },
  selectPath: (id: string) => {
    const { desk } = get();
    const book = desk.books[desk.activeId];
    if (!book?.candidates.some((candidate) => candidate.id === id)) return;
    set({ viewedId: id, focus: null, fitToken: get().fitToken + 1 });
  },
  placeCandidate: (id, position) => {
    const desk = get().desk;
    const book = desk.books[desk.activeId];
    if (!book) return;
    set({ desk: withActive(desk, placePath(book, id, position)) });
    syncLead(get);
  },
  togglePathLock: (id) => {
    const desk = get().desk;
    const book = desk.books[desk.activeId];
    const candidate = book?.candidates.find((item) => item.id === id);
    if (!book || !candidate) return;
    set({ desk: withActive(desk, setLocked(book, id, !candidate.locked)) });
    syncLead(get);
  },
  resetPathStats: (id) => {
    const desk = get().desk;
    const book = desk.books[desk.activeId];
    if (!book?.candidates.some((candidate) => candidate.id === id)) return;
    set({ desk: withActive(desk, resetAckStats(book, id)) });
    syncLead(get);
  },
  deletePath: (id) => {
    const desk = get().desk;
    const book = desk.books[desk.activeId];
    if (!book?.candidates.some((candidate) => candidate.id === id)) return;
    const next = removePath(book, id);
    set({ desk: withActive(desk, next), viewedId: get().viewedId === id ? null : get().viewedId });
    if (next.candidates.length > 0) {
      syncLead(get);
      return;
    }
    // The radio keeps its own copy of the last path, and would hand it back on the next link.
    const person = desk.contacts.find((item) => item.id === desk.activeId);
    if (!person?.publicKey || !radioIsOpen()) return;
    void clearContactPath(person.publicKey).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "The radio kept its path.";
      set({ radio: { ...get().radio, message } });
    });
  },
  setMode: (mode) => {
    const desk = get().desk;
    if (mode !== "repeaters") {
      set({ desk: { ...desk, mode } });
      return;
    }
    const favorites = desk.repeaters.filter((repeater) => repeater.favorite && repeater.publicKey);
    const stillThere = desk.repeaters.some((repeater) => repeater.publicKey === desk.activeRepeaterId);
    const current = stillThere ? desk.activeRepeaterId : (favorites[0]?.publicKey ?? null);
    const chosen = desk.repeaters.find((repeater) => repeater.publicKey === current);
    const focus = chosen?.lat != null && chosen.lon != null ? { id: current ?? chosen.hash, lat: chosen.lat, lon: chosen.lon } : get().focus;
    set({ focus, desk: { ...desk, mode, activeRepeaterId: current } });
  },
  selectRepeater: (id) => {
    const desk = get().desk;
    const chosen = desk.repeaters.find((repeater) => repeater.publicKey === id);
    const focus = chosen?.lat != null && chosen.lon != null ? { id, lat: chosen.lat, lon: chosen.lon } : get().focus;
    set({ focus, desk: { ...desk, activeRepeaterId: id } });
  },
  addManual: (kind, rawKey, favorite) => {
    const key = rawKey.trim().toLowerCase().replace(/^0x/, "").replace(/\s+/g, "");
    if (!/^[0-9a-f]{64}$/.test(key)) return false;
    const desk = get().desk;
    const label = key.slice(0, 8);
    if (kind === "repeater") {
      const existing = desk.repeaters.find((repeater) => repeater.publicKey?.toLowerCase() === key);
      const repeater: Repeater = existing
        ? { ...existing, favorite, local: existing.local === true }
        : {
            hash: key.slice(0, 2),
            publicKey: key,
            name: label,
            regions: [desk.trafficRegion || "imw"],
            favorite,
            local: true,
          };
      const repeaters = existing
        ? desk.repeaters.map((item) => (item.publicKey?.toLowerCase() === key ? repeater : item))
        : [...desk.repeaters, repeater];
      set({
        desk: { ...desk, repeaters, activeRepeaterId: repeater.publicKey ?? key },
        radio: { ...get().radio, message: radioIsOpen() ? "Saving the repeater on the radio…" : "Saved here. Link the radio to copy it over." },
      });
    } else {
      const existing = desk.contacts.find((contact) => contact.publicKey?.toLowerCase() === key);
      const id = existing?.id ?? `pk-${label}`;
      const contact: Contact = existing
        ? { ...existing, favorite, local: existing.local === true }
        : { id, name: label, place: "", origin: "Manual", publicKey: key, local: true, favorite };
      const book: Book = desk.books[id] ?? { candidates: [], committedId: null, radioSlotId: null, messages: [], returnsLogged: 0 };
      set({
        desk: {
          ...desk,
          contacts: existing ? desk.contacts.map((item) => (item.publicKey?.toLowerCase() === key ? contact : item)) : [...desk.contacts, contact],
          books: { ...desk.books, [id]: book },
          activeId: id,
        },
        radio: { ...get().radio, message: radioIsOpen() ? "Saving the contact on the radio…" : "Saved here. Link the radio to copy it over." },
      });
    }
    if (!radioIsOpen()) return true;
    const name = (kind === "repeater"
      ? get().desk.repeaters.find((item) => item.publicKey?.toLowerCase() === key)?.name
      : get().desk.contacts.find((item) => item.publicKey?.toLowerCase() === key)?.name) ?? label;
    void saveContactOnRadio(key, kind, name, favorite)
      .then(() => {
        const current = get().desk;
        set({
          desk:
            kind === "repeater"
              ? {
                  ...current,
                  repeaters: current.repeaters.map((item) =>
                    item.publicKey?.toLowerCase() === key ? { ...item, local: false, favorite } : item,
                  ),
                }
              : {
                  ...current,
                  contacts: current.contacts.map((item) =>
                    item.publicKey?.toLowerCase() === key ? { ...item, local: false, favorite } : item,
                  ),
                },
          radio: { ...get().radio, message: favorite ? "Saved on the radio and starred." : "Saved on the radio." },
        });
      })
      .catch(() => {
        set({ radio: { ...get().radio, message: "The radio did not store that contact." } });
      });
    return true;
  },
  setFavorite: (kind, id, favorite) => {
    const desk = get().desk;
    const contact = kind === "contact" ? desk.contacts.find((item) => item.id === id) : null;
    const repeater = kind === "repeater" ? desk.repeaters.find((item) => item.publicKey === id) : null;
    const key = contact?.publicKey ?? repeater?.publicKey;
    const name = contact ? contact.manualName || contact.name : repeater?.name;
    if (!key || !name) {
      set({ radio: { ...get().radio, message: "This node has no public key." } });
      return;
    }
    if (!radioIsOpen()) {
      set({ radio: { ...get().radio, message: "Link the radio to change its favorites." } });
      return;
    }
    const previous = (contact ?? repeater)?.favorite === true;
    const paint = (listFavorite: boolean) =>
      kind === "contact"
        ? {
            ...get().desk,
            contacts: get().desk.contacts.map((item) => (item.id === id ? { ...item, favorite: listFavorite, local: listFavorite === favorite ? false : item.local } : item)),
          }
        : {
            ...get().desk,
            repeaters: get().desk.repeaters.map((item) =>
              item.publicKey === id ? { ...item, favorite: listFavorite, local: listFavorite === favorite ? false : item.local } : item,
            ),
          };
    set({
      desk:
        kind === "contact"
          ? { ...desk, contacts: desk.contacts.map((item) => (item.id === id ? { ...item, favorite } : item)) }
          : { ...desk, repeaters: desk.repeaters.map((item) => (item.publicKey === id ? { ...item, favorite } : item)) },
      radio: { ...get().radio, message: favorite ? "Starring on the radio…" : "Removing the star…" },
    });
    void saveContactOnRadio(key, kind, name, favorite)
      .then(() => {
        set({
          desk: paint(favorite),
          radio: { ...get().radio, message: favorite ? "Starred on the radio." : "Removed from the radio's favorites." },
        });
      })
      .catch(() => {
        set({
          desk: paint(previous),
          radio: { ...get().radio, message: "The radio did not change that favorite." },
        });
      });
  },
  createTrace: () => {
    const desk = get().desk;
    const traces = desk.traces ?? [];
    const trace: RouteTrace = {
      id: `trace-${Date.now().toString(36)}`,
      name: `t-${traces.length + 1}`,
      hops: [],
      result: null,
    };
    set({ desk: { ...desk, mode: "traces", traces: [...traces, trace], activeTraceId: trace.id } });
  },
  selectRoute: (id) => {
    const traces = get().desk.traces ?? [];
    if (!traces.some((trace) => trace.id === id)) return;
    set({ desk: { ...get().desk, mode: "traces", activeTraceId: id }, focus: null });
  },
  deleteTrace: () => {
    const desk = get().desk;
    const traces = (desk.traces ?? []).filter((trace) => trace.id !== desk.activeTraceId);
    set({ desk: { ...desk, traces, activeTraceId: traces[0]?.id ?? null } });
  },
  renameTrace: (name) => {
    const desk = get().desk;
    const trimmed = name.trim();
    if (!trimmed) return;
    set({
      desk: {
        ...desk,
        traces: (desk.traces ?? []).map((trace) => (trace.id === desk.activeTraceId ? { ...trace, name: trimmed } : trace)),
      },
    });
  },
  toggleHop: (key) => {
    const desk = get().desk;
    const current = (desk.traces ?? []).find((trace) => trace.id === desk.activeTraceId);
    const repeater = desk.repeaters.find((item) => repeaterKey(item) === key.toLowerCase());
    if (!current || !repeater) return;
    const id = repeaterKey(repeater);
    const hops = current.hops.some((hop) => (hop.publicKey || hop.hash).toLowerCase() === id)
      ? current.hops.filter((hop) => (hop.publicKey || hop.hash).toLowerCase() !== id)
      : [...current.hops, { name: repeater.name, hash: repeater.hash, publicKey: repeater.publicKey, sight: "unknown" as const }];
    writeTrace(set, get, { ...current, hops, result: null });
    scheduleSight(get, set);
  },
  removeHop: (index) => {
    const desk = get().desk;
    const current = (desk.traces ?? []).find((trace) => trace.id === desk.activeTraceId);
    if (!current || index < 0 || index >= current.hops.length) return;
    const hops = current.hops.filter((_, hopIndex) => hopIndex !== index);
    writeTrace(set, get, { ...current, hops, result: null });
    scheduleSight(get, set);
  },
  moveHop: (from, to) => {
    const desk = get().desk;
    const current = (desk.traces ?? []).find((trace) => trace.id === desk.activeTraceId);
    if (!current || from === to || from < 0 || to < 0 || from >= current.hops.length || to >= current.hops.length) return;
    const hops = [...current.hops];
    const [moved] = hops.splice(from, 1);
    if (!moved) return;
    hops.splice(to, 0, moved);
    writeTrace(set, get, { ...current, hops, result: null });
    scheduleSight(get, set);
  },
  runBuiltTrace: () => {
    if (get().tracing) return;
    const desk = get().desk;
    const current = (desk.traces ?? []).find((trace) => trace.id === desk.activeTraceId);
    if (!current || current.hops.length === 0) return;
    if (!radioIsOpen()) {
      set({ radio: { ...get().radio, message: "Link the radio before tracing." } });
      return;
    }
    const id = current.id;
    const hashes = current.hops.map((hop) => hop.hash);
    const name = current.hops.map((hop) => hop.name).join(" → ");
    writeTrace(set, get, { ...current, result: { at: Date.now(), status: "pending", snrs: [] } });
    set({ tracing: true, radio: { ...get().radio, message: `Tracing ${name}.` } });
    void traceRoute(hashes).then((result) => {
      const live = (get().desk.traces ?? []).find((trace) => trace.id === id);
      if (!live) {
        set({ tracing: false });
        return;
      }
      if (!result.ok) {
        writeTrace(set, get, { ...live, result: { at: Date.now(), status: "timeout", snrs: [] } });
        set({ tracing: false, radio: { ...get().radio, message: "Trace finished." } });
        return;
      }
      const repeaters = paintRepeaters(get().desk.repeaters, result.readings);
      writeTrace(set, get, { ...live, result: { at: Date.now(), status: "answered", snrs: result.snrs } });
      set({
        tracing: false,
        radio: { ...get().radio, message: "Trace finished." },
        desk: { ...get().desk, repeaters },
      });
    });
  },
  showNode: (focus: NodeFocus) => set({ focus }),
  setUser: (patch) => {
    const user = get().desk.user ?? { name: "Me", lat: null, lon: null };
    const next = {
      name: patch.name ?? user.name,
      lat: patch.lat === undefined ? user.lat : patch.lat,
      lon: patch.lon === undefined ? user.lon : patch.lon,
      bubble: patch.bubble === undefined ? user.bubble : patch.bubble || undefined,
    };
    const moved = next.lat !== user.lat || next.lon !== user.lon;
    set({
      fitToken: moved ? get().fitToken + 1 : get().fitToken,
      desk: { ...get().desk, user: next },
    });
  },
  setUseRadioLocation: (on) => set({ fitToken: get().fitToken + 1, desk: { ...get().desk, useRadioLocation: on } }),
  setContactManual: (id, patch) => {
    const desk = get().desk;
    set({
      fitToken: get().fitToken + 1,
      desk: {
        ...desk,
        contacts: desk.contacts.map((contact) => {
          if (contact.id !== id) return contact;
          const manualName = patch.name === undefined ? contact.manualName : patch.name || undefined;
          const manualPlace = patch.place === undefined ? contact.manualPlace : patch.place || undefined;
          return {
            ...contact,
            manualName,
            manualPlace,
            manualLat: patch.lat === undefined ? contact.manualLat : patch.lat,
            manualLon: patch.lon === undefined ? contact.manualLon : patch.lon,
            name: manualName || contact.name,
            place: manualPlace || contact.place,
          };
        }),
      },
    });
  },
  beginPlace: (which) => set({ placing: which }),
  placeAt: (lat, lon) => {
    const { placing } = get();
    if (placing === "you") get().setUser({ lat, lon });
    if (placing === "contact") {
      const id = get().desk.activeId;
      if (id) get().setContactManual(id, { lat, lon });
    }
    if (placing) set({ placing: null });
  },
  readRadioPin: () => {
    if (!radioIsOpen()) return;
    void refreshRadioSelf()
      .then((self) => {
        const desk = get().desk;
        const located = self.lat != null && self.lon != null;
        set({
          fitToken: located ? get().fitToken + 1 : get().fitToken,
          desk: { ...desk, self },
          radio: {
            ...get().radio,
            message: located ? `Radio pin ${self.lat!.toFixed(4)}, ${self.lon!.toFixed(4)}` : "The radio answered with no pinned location.",
          },
        });
      })
      .catch(() => {
        set({ radio: { ...get().radio, message: "The radio did not answer the position request." } });
      });
  },
  commit: (id: string) => {
    const { desk } = get();
    const book = desk.books[desk.activeId];
    if (!book) return;
    set({ desk: withActive(desk, commitPath(book, id)) });
  },
  toggleOutside: () => {
    const { desk } = get();
    set({ desk: { ...desk, hideOutside: !desk.hideOutside } });
  },
  setRegion: (name: string) => {
    void setRadioRegion(name)
      .then((region) => {
        const current = get();
        set({
          desk: { ...current.desk, trafficRegion: region },
          radio: { ...current.radio, message: `Region is ${region}.` },
        });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "The radio did not accept that region.";
        set({ radio: { ...get().radio, message } });
      });
  },
  clearPath: () => {
    const desk = get().desk;
    const person = desk.contacts.find((item) => item.id === desk.activeId);
    const book = desk.books[desk.activeId];
    if (!book) return;
    if (!person?.publicKey || !radioIsOpen()) {
      set({
        desk: withActive(desk, dropRadioPath(book)),
        radio: { ...get().radio, message: "Path removed here. The radio is not linked, so it keeps its copy." },
      });
      return;
    }
    const slot = book.radioSlotId;
    set({ radio: { ...get().radio, message: "Clearing the radio's path." } });
    void clearContactPath(person.publicKey)
      .then(() => {
        const now = get().desk;
        const live = now.books[person.id];
        // A path that came back while clearing is new, so it stays.
        const books = live && live.radioSlotId === slot ? { ...now.books, [person.id]: dropRadioPath(live) } : now.books;
        const kept = books[person.id]?.candidates.length ?? 0;
        const rest = kept === 0 ? "The next message floods." : `${kept} saved route${kept === 1 ? " is" : "s are"} still tried first.`;
        set({ desk: { ...now, books }, radio: { ...get().radio, message: `Path cleared for ${person.name}. ${rest}` } });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "The radio kept its path.";
        set({ radio: { ...get().radio, message } });
      });
  },
  flood: () => {
    const desk = get().desk;
    const person = desk.contacts.find((item) => item.id === desk.activeId);
    if (!person?.publicKey || !radioIsOpen()) return;
    const before = desk.books[desk.activeId]?.candidates.length ?? 0;
    set({ radio: { ...get().radio, message: "Flooding. A reply can take a new route." } });
    void floodContact(person.publicKey)
      .then(() => {
        const count = get().desk.books[person.id]?.candidates.length ?? 0;
        if (count !== before) return;
        set({ radio: { ...get().radio, message: "Flood sent. Waiting for a route." } });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "The radio did not send the flood.";
        set({ radio: { ...get().radio, message } });
      });
  },
  advert: () => {
    if (!radioIsOpen()) return;
    set({ radio: { ...get().radio, message: "Sending a flood advert…" } });
    void sendFloodAdvert()
      .then(() => {
        set({ radio: { ...get().radio, message: "Flood advert sent. Listening for nodes." } });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "The radio did not send the advert.";
        set({ radio: { ...get().radio, message } });
      });
  },
  assignBook: (fromId, toId) => {
    const desk = get().desk;
    const source = desk.books[fromId];
    const target = desk.books[toId];
    const person = desk.contacts.find((item) => item.id === toId);
    if (!source || !target || !person || person.local) return;
    let next: Book = {
      ...target,
      misses: [...new Set([...(target.misses ?? []), ...(source.misses ?? [])])],
      log: [...(target.log ?? []), ...(source.log ?? [])].slice(-80),
    };
    for (const candidate of source.candidates) {
      next = candidate.trace
        ? storeTrace(next, desk.repeaters, candidate.hops.map((hop) => hop.hash), candidate.trace.snrs, candidate.trace.at)
        : recordReturn(next, candidate.hops, candidate.heardAt);
    }
    set({
      desk: { ...desk, activeId: toId, books: { ...desk.books, [toId]: next } },
      radio: { ...get().radio, message: `Copied ${source.candidates.length} paths to ${person.name}.` },
    });
  },
  connect: (via: RadioVia, opts) => {
    if (get().radio.phase === "opening" && !opts?.reboot && !opts?.manual) return;
    if (opts?.manual) {
      rebooting = false;
      pendingSetup = null;
      window.clearTimeout(rebootTimer);
    }
    const restore = opts?.restore === true;
    set({
      radio: {
        phase: "opening",
        via,
        message: opts?.reboot ? "Rebooting. Waiting for the radio…" : restore ? "Reconnecting the radio…" : "Choose the Pocket in the browser prompt.",
      },
    });
    void openRadio(via, {
      onDrop: () => {
        dropInFlight(get, set);
        if (rebooting) return;
        set({ radio: { phase: "idle", via: null, message: "The radio disconnected." } });
      },
      onAck: (crc) => onAck(get, set, crc),
      onReturn: (publicKey, hops) => {
        set((state) => {
          const desk = state.desk;
          const contact = desk.contacts.find((item) => item.publicKey === publicKey);
          const book = contact ? desk.books[contact.id] : null;
          if (!contact || !book) return state;
          const next = stampReturn(book, hops, Date.now());
          const count = next.candidates.length;
          return {
            desk: { ...desk, books: { ...desk.books, [contact.id]: next } },
            radio:
              contact.id === desk.activeId
                ? {
                    ...state.radio,
                    message:
                      count >= PATH_LIMIT
                        ? `${PATH_LIMIT} paths stored.`
                        : `${count} path${count === 1 ? "" : "s"} stored. Flood again for another.`,
                  }
                : state.radio,
          };
        });
      },
      onRegion: (name) => {
        const desk = get().desk;
        const next = name ?? "";
        if (desk.trafficRegion === next) return;
        set({ desk: { ...desk, trafficRegion: next } });
      },
      onText: (prefix, text, at) => {
        const desk = get().desk;
        const key = prefix.toLowerCase();
        const contact = desk.contacts.find((item) => item.publicKey?.toLowerCase().startsWith(key));
        const book = contact ? desk.books[contact.id] : null;
        if (!contact || !book) return;
        const recent = book.candidates.find((candidate) => candidate.id === book.radioSlotId && Date.now() - candidate.heardAt < 60_000);
        const message: ChatMessage = {
          id: `in-${(at ?? Date.now()).toString(36)}-${text.length}`,
          from: "them",
          text,
          at: at ?? Date.now(),
          pathId: recent?.id ?? null,
          result: null,
        };
        set({
          desk: {
            ...desk,
            books: { ...desk.books, [contact.id]: { ...book, messages: [...book.messages, message].sort((a, b) => a.at - b.at) } },
          },
        });
        if (contact.favorite !== true) return;
        const open = threadOpen(get().desk, contact.id);
        if (open && (typeof document === "undefined" || !document.hidden)) return;
        const unread = get().unread;
        set({
          unread: open || unread.includes(contact.id) ? unread : [...unread, contact.id],
          radio: { ...get().radio, message: `New message from ${contact.manualName || contact.name}.` },
        });
        void playChime();
      },
      onTrace: (readings: SnrReading[]) => {
        if (readings.length === 0) return;
        const desk = get().desk;
        set({ desk: { ...desk, repeaters: paintRepeaters(desk.repeaters, readings) } });
      },
      onHeard: (nodes) => {
        const heard = absorbNodes(get().desk, nodes);
        if (heard.added.length === 0) {
          if (heard.desk.repeaters !== get().desk.repeaters || heard.desk.contacts !== get().desk.contacts) set({ desk: heard.desk });
          return;
        }
        const names = heard.added.slice(0, 3).join(", ");
        set({
          desk: heard.desk,
          radio: { ...get().radio, message: `Heard ${heard.added.length}: ${names}${heard.added.length > 3 ? "…" : ""}` },
        });
      },
    }, restore)
      .then((incoming) => {
        const leaving = get().desk;
        if (leaving.source === "radio") archiveRadio(leaving);
        const key = incoming.self?.publicKey;
        const saved = key ? storedRadio(key) : null;
        const desk = rerank(
          restoreHistory(
            mergeRadioDesk(saved, incoming, {
              user: leaving.user ?? saved?.user,
              useRadioLocation: leaving.useRadioLocation,
            }),
          ),
        );
        const expected = pendingSetup;
        pendingSetup = null;
        rebooting = false;
        const settings = describeRadio(desk.self);
        const linked = via === "usb" ? "Pocket linked over USB." : "Pocket linked over Bluetooth.";
        set({
          desk,
          playback: null,
          radio: {
            phase: "linked",
            via,
            message: expected ? setupVerdict(desk.self, desk.trafficRegion, expected) : settings ? `${linked} ${settings}` : linked,
          },
        });
        armAllPending(get, set);
        pump(get, set);
        releaseInbox();
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Could not open the radio.";
        const attempt = opts?.attempt ?? 0;
        if (opts?.reboot && attempt < 5) {
          set({ radio: { phase: "opening", via, message: "Rebooting. Waiting for the radio…" } });
          window.clearTimeout(rebootTimer);
          rebootTimer = window.setTimeout(() => get().connect(via, { restore: true, reboot: true, attempt: attempt + 1 }), 2000);
          return;
        }
        pendingSetup = null;
        rebooting = false;
        if (opts?.reboot) {
          set({ radio: { phase: "failed", via, message: "The radio did not come back. Connect it again." } });
          return;
        }
        if (message === "No radio selected" || message === "No granted radio") {
          set({ radio: idleRadio });
          return;
        }
        set({ radio: { phase: "failed", via, message } });
      });
  },
  configureRadio: (draft) => {
    const via = get().radio.via;
    if (!radioIsOpen() || !via) return "Link the radio first.";
    const cleaned = cleanSetup(draft);
    if (!cleaned.ok) return cleaned.error;
    pendingSetup = cleaned.setup;
    rebooting = true;
    set({ radio: { phase: "opening", via, message: "Writing the radio…" } });
    void applyRadioSetup(cleaned.setup)
      .then(() => {
        set({ radio: { phase: "opening", via, message: "Rebooting. Waiting for the radio…" } });
        window.clearTimeout(rebootTimer);
        rebootTimer = window.setTimeout(() => get().connect(via, { restore: true, reboot: true }), 4000);
      })
      .catch((error: unknown) => {
        pendingSetup = null;
        rebooting = false;
        const message = error instanceof Error ? error.message : "The radio did not take the setup.";
        set({ radio: { phase: radioIsOpen() ? "linked" : "failed", via, message } });
      });
    return null;
  },
  disconnect: () => {
    dropInFlight(get, set);
    void closeRadio();
    set({ radio: idleRadio, playback: null });
  },
  reset: () => {
    stopOutbound();
    clearVisuals();
    void closeRadio();
    if (typeof window !== "undefined") window.localStorage.removeItem(STORAGE_KEY);
    clearVault();
    forgetHistory();
    forgetRadio();
    set({ desk: emptyDesk(), playback: null, unread: [], radio: idleRadio, generation: get().generation + 1 });
  },
}));

const emptyBook: Book = { candidates: [], committedId: null, radioSlotId: null, messages: [], returnsLogged: 0 };

export function useActiveBook(): Book {
  return useDesk((state) => state.desk.books[state.desk.activeId] ?? emptyBook);
}

useDesk.subscribe((state, previous) => {
  if (!state.ready) return;
  if (state.desk !== previous.desk) writeDesk(state.desk);
});

// However a contact comes to be open, its messages are now read.
useDesk.subscribe((state) => {
  if (!state.unread.some((id) => threadOpen(state.desk, id))) return;
  useDesk.setState({ unread: state.unread.filter((id) => !threadOpen(state.desk, id)) });
});
