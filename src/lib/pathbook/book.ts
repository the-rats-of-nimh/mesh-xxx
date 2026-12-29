import type { Book, Candidate, Hop, PathResult, Repeater } from "./types.ts";

export function signature(hops: Hop[]): string {
  return hops.map((hop) => hop.hash.toLowerCase()).join("-");
}

export function pathIdFor(hops: Hop[]): string {
  if (hops.length === 0) return "path-direct";
  return `path-${signature(hops)}`;
}

export function rank(candidates: Candidate[], now = Date.now()): Candidate[] {
  const scores = new Map(candidates.map((candidate) => [candidate.id, successRate(candidate, now)]));
  return [...candidates].sort((a, b) => {
    const delta = scores.get(b.id)! - scores.get(a.id)!;
    if (delta !== 0) return delta;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

/** A result counts half as much after this long, because the mesh and your position change. */
export const HALF_LIFE_MS = 3 * 24 * 60 * 60 * 1000;

/** Starting guess for each link before a route has results: one per hop, plus the last leg to the contact. */
const LINK_GUESS = 0.9;

/** How many results the starting guess is worth. */
const GUESS_WEIGHT = 2;

function guess(candidate: Candidate): number {
  return LINK_GUESS ** (candidate.hops.length + 1);
}

/** Acks and misses, faded to now. Books saved before fading existed start from their totals. */
function recentResults(candidate: Candidate, now: number): { acks: number; misses: number; at: number } {
  const saved = candidate.recent ?? {
    acks: candidate.acks,
    misses: Math.max(0, candidate.attempts - candidate.acks),
    at: candidate.lastTriedAt ?? now,
  };
  const keep = 0.5 ** (Math.max(0, now - saved.at) / HALF_LIFE_MS);
  return { acks: saved.acks * keep, misses: saved.misses * keep, at: Math.max(now, saved.at) };
}

/** Estimated chance that a send on this path is acked, from 0 to 1. */
export function successRate(candidate: Candidate, now = Date.now()): number {
  const { acks, misses } = recentResults(candidate, now);
  return (acks + guess(candidate) * GUESS_WEIGHT) / (acks + misses + GUESS_WEIGHT);
}

export type Reliability = {
  score: number;
  factors: { label: string; detail: string }[];
};

/** The success rate as 1–100, and what it was worked out from. */
export function reliability(candidate: Candidate, now = Date.now()): Reliability {
  const { acks, misses } = recentResults(candidate, now);
  const hops = candidate.hops.length;
  return {
    score: hold(successRate(candidate, now) * 100),
    factors: [
      {
        label: "Recent acks",
        detail:
          candidate.attempts === 0
            ? "Not tried yet, so the score is only the starting guess."
            : `Counts as ${acks.toFixed(1)} acked and ${misses.toFixed(1)} missed. A result loses half its weight every 3 days. In total, ${candidate.acks} of ${candidate.attempts} were acked.`,
      },
      {
        label: "Starting guess",
        detail: `${Math.round(guess(candidate) * 100)}% for ${hops === 0 ? "a direct path" : `${hops} ${hops === 1 ? "hop" : "hops"}`}. It counts as ${GUESS_WEIGHT} results, so real ones soon outweigh it.`,
      },
    ],
  };
}

function hold(value: number): number {
  return Math.max(1, Math.min(100, Math.round(value)));
}

function snrPoints(snr: number): number {
  return hold(((snr + 15) / 25) * 100);
}

function noisePoints(dbm: number): number {
  return hold(((-dbm - 80) / 40) * 100);
}

function queuePoints(len: number): number {
  if (len <= 0) return 90;
  if (len === 1) return 60;
  if (len <= 3) return 35;
  return 12;
}

function dutyPoints(left: number): number {
  return hold(left * 100);
}

function observedPoints(hash: string, candidates: Candidate[]): number | null {
  const tried = candidates.filter(
    (candidate) => candidate.attempts > 0 && candidate.hops.some((hop) => hop.hash.toLowerCase() === hash.toLowerCase()),
  );
  if (tried.length === 0) return null;
  const acks = tried.reduce((total, candidate) => total + candidate.acks, 0);
  const attempts = tried.reduce((total, candidate) => total + candidate.attempts, 0);
  return hold(20 + (acks / attempts) * 70);
}

/** 1–100 from the repeater readings we actually have. Path results are the fallback when a repeater has sent nothing. */
export function repeaterScore(hash: string, repeater: Repeater | undefined, candidates: Candidate[]): number {
  const readings: number[] = [];
  if (repeater?.snr != null) readings.push(snrPoints(repeater.snr));
  if (repeater?.noiseFloor != null) readings.push(noisePoints(repeater.noiseFloor));
  if (repeater?.queueLen != null) readings.push(queuePoints(repeater.queueLen));
  if (repeater?.dutyLeft != null) readings.push(dutyPoints(repeater.dutyLeft));
  if (readings.length > 0) {
    return hold(readings.reduce((total, value) => total + value, 0) / readings.length);
  }
  return observedPoints(hash, candidates) ?? 50;
}

export function hopLine(hops: Hop[]): string {
  return hops.map((hop) => hop.name).join(" – ");
}

export const PATH_LIMIT = 8;

export function findCandidate(book: Book, id: string | null): Candidate | null {
  if (!id) return null;
  return book.candidates.find((candidate) => candidate.id === id) ?? null;
}

function withinLimit(candidates: Candidate[], keep: Set<string>, now: number): Candidate[] {
  let next = candidates;
  while (next.length > PATH_LIMIT) {
    const drop = rank(next, now).reverse().find((candidate) => !keep.has(candidate.id));
    if (!drop) break;
    next = next.filter((candidate) => candidate.id !== drop.id);
  }
  return next;
}

/**
 * A path return updates the radio's single slot and the book.
 * It does not replace the path the next send will use, once one is committed.
 * At most PATH_LIMIT paths are kept. A new one past the cap drops the weakest
 * path that is neither the new return nor the next send.
 */
export function recordReturn(book: Book, hops: Hop[], heardAt: number): Book {
  const id = pathIdFor(hops);
  const existing = book.candidates.find((candidate) => candidate.id === id);
  const added = existing
    ? book.candidates.map((candidate) =>
        candidate.id === id ? { ...candidate, hops, heardAt } : candidate,
      )
    : [
        ...book.candidates,
        {
          id,
          hops,
          heardAt,
          attempts: 0,
          acks: 0,
          lastResult: "untried" as PathResult,
          lastTriedAt: null,
        },
      ];
  const keep = new Set([id, book.committedId].filter((value): value is string => Boolean(value)));
  const candidates = withinLimit(added, keep, heardAt);
  return {
    ...book,
    candidates,
    queue: book.queue ? lineUp(candidates, book.queue, heardAt).map((candidate) => candidate.id) : book.queue,
    radioSlotId: id,
    committedId: book.committedId ?? id,
    returnsLogged: book.returnsLogged + 1,
  };
}

/** Drop the path the radio is currently holding. Other learned candidates stay. */
export function dropRadioPath(book: Book): Book {
  if (!book.radioSlotId) return book;
  const removed = book.radioSlotId;
  const candidates = book.candidates.filter((candidate) => candidate.id !== removed);
  return {
    ...book,
    candidates,
    radioSlotId: null,
    committedId: book.committedId === removed ? (candidates[0]?.id ?? null) : book.committedId,
  };
}

/** Delete one path and its results. If a later flood finds it again, it starts as new. */
export function removePath(book: Book, id: string): Book {
  if (!book.candidates.some((candidate) => candidate.id === id)) return book;
  const candidates = book.candidates.filter((candidate) => candidate.id !== id);
  const queue = book.queue?.filter((item) => item !== id);
  return {
    ...book,
    candidates,
    queue,
    radioSlotId: book.radioSlotId === id ? null : book.radioSlotId,
    committedId: book.committedId === id ? (lineUp(candidates, queue)[0]?.id ?? null) : book.committedId,
  };
}

export function commitPath(book: Book, id: string): Book {
  if (!book.candidates.some((candidate) => candidate.id === id)) return book;
  if (book.committedId === id) return book;
  return { ...book, committedId: id };
}

/** Advance one step down the ranked list, wrapping. Does nothing with fewer than two candidates. */
export function tryNext(book: Book): Book {
  const order = rank(book.candidates);
  if (order.length < 2) return book;
  const index = order.findIndex((candidate) => candidate.id === book.committedId);
  const start = index < 0 ? 0 : index;
  const next = order[(start + 1) % order.length];
  if (!next || next.id === book.committedId) return book;
  return { ...book, committedId: next.id };
}

export function peekNext(book: Book): Candidate | null {
  const drafted = tryNext(book);
  if (drafted.committedId === book.committedId) return null;
  return findCandidate(drafted, drafted.committedId);
}

function insertByScore(order: Candidate[], newbie: Candidate, now: number): Candidate[] {
  const rate = successRate(newbie, now);
  let at = 0;
  for (let index = 0; index < order.length; index += 1) {
    if (successRate(order[index]!, now) >= rate) at = index + 1;
  }
  while (order[at]?.locked) at += 1;
  const next = order.slice();
  next.splice(at, 0, newbie);
  return next;
}

export function lineUp(candidates: Candidate[], queue?: string[], now = Date.now()): Candidate[] {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  if (!queue) return rank(candidates, now);
  const listed = queue.filter((id) => byId.has(id));
  let order = listed.map((id) => byId.get(id)!);
  for (const candidate of rank(candidates, now)) {
    if (listed.includes(candidate.id)) continue;
    order = insertByScore(order, candidate, now);
  }
  return order;
}

/** The path a send tries first. */
export function firstTry(book: Book): Candidate | null {
  return lineUp(book.candidates, book.queue)[0] ?? null;
}

/** Locked paths keep their slot. Everyone else fills the gaps by score. */
export function reflowBook(book: Book, now = Date.now()): Book {
  const current = lineUp(book.candidates, book.queue, now);
  const slots: Array<Candidate | undefined> = new Array(current.length);
  for (let index = 0; index < current.length; index += 1) {
    const candidate = current[index];
    if (candidate?.locked) slots[index] = candidate;
  }
  const unlocked = rank(current.filter((candidate) => !candidate.locked), now);
  let cursor = 0;
  for (let index = 0; index < slots.length; index += 1) {
    if (slots[index]) continue;
    slots[index] = unlocked[cursor];
    cursor += 1;
  }
  const queue = slots.map((candidate) => candidate!.id);
  if (book.queue && book.queue.length === queue.length && book.queue.every((id, index) => id === queue[index])) return book;
  return { ...book, queue };
}

/** Move a path to a 1-based position. It is not locked. */
export function placePath(book: Book, id: string, position: number): Book {
  const current = lineUp(book.candidates, book.queue);
  const from = current.findIndex((candidate) => candidate.id === id);
  if (from < 0) return book;
  const to = Math.max(0, Math.min(current.length - 1, Math.round(position) - 1));
  if (from === to) return { ...book, queue: current.map((candidate) => candidate.id) };
  const next = [...current];
  const [moved] = next.splice(from, 1);
  if (!moved) return book;
  next.splice(to, 0, moved);
  return { ...book, queue: next.map((candidate) => candidate.id) };
}

export function setLocked(book: Book, id: string, locked: boolean): Book {
  if (!book.candidates.some((candidate) => candidate.id === id)) return book;
  const candidates = book.candidates.map((candidate) => (candidate.id === id ? { ...candidate, locked } : candidate));
  const queued = lineUp(candidates, book.queue).map((candidate) => candidate.id);
  if (locked) return { ...book, candidates, queue: queued };
  return reflowBook({ ...book, candidates, queue: queued });
}

export function resetAckStats(book: Book, id: string): Book {
  if (!book.candidates.some((candidate) => candidate.id === id)) return book;
  return reflowBook({
    ...book,
    candidates: book.candidates.map((candidate) =>
      candidate.id === id
        ? { ...candidate, attempts: 0, acks: 0, lastResult: "untried" as const, lastTriedAt: null, recent: undefined }
        : candidate,
    ),
  });
}

export function applyAttempt(
  book: Book,
  pathId: string,
  result: Exclude<PathResult, "untried">,
  at: number,
): Book {
  if (!book.candidates.some((candidate) => candidate.id === pathId)) return book;
  const acked = result === "acked" ? 1 : 0;
  const candidates = book.candidates.map((candidate) => {
    if (candidate.id !== pathId) return candidate;
    const recent = recentResults(candidate, at);
    return {
      ...candidate,
      attempts: candidate.attempts + 1,
      acks: candidate.acks + acked,
      lastResult: result,
      lastTriedAt: at,
      recent: { ...recent, acks: recent.acks + acked, misses: recent.misses + 1 - acked },
    };
  });
  return reflowBook({ ...book, candidates }, at);
}

/** The send was counted as a miss, then the ack showed up. Correct that try instead of adding another. */
export function reviseAck(book: Book, pathId: string, at: number): Book {
  const candidate = book.candidates.find((item) => item.id === pathId);
  if (!candidate || candidate.acks >= candidate.attempts) return applyAttempt(book, pathId, "acked", at);
  const recent = recentResults(candidate, at);
  const moved = Math.min(1, recent.misses);
  const revised: Candidate = {
    ...candidate,
    acks: candidate.acks + 1,
    lastResult: "acked",
    lastTriedAt: at,
    recent: { ...recent, acks: recent.acks + moved, misses: recent.misses - moved },
  };
  return reflowBook({ ...book, candidates: book.candidates.map((item) => (item.id === pathId ? revised : item)) }, at);
}
