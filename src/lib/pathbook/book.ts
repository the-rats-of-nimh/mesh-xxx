import type { Book, Candidate, Hop, PathResult, Repeater } from "./types.ts";

export function signature(hops: Hop[]): string {
  return hops.map((hop) => hop.hash.toLowerCase()).join("-");
}

export function pathIdFor(hops: Hop[]): string {
  if (hops.length === 0) return "path-direct";
  return `path-${signature(hops)}`;
}

/** Higher is preferred. Acked beats untried beats a recent timeout. Fewer hops win ties inside a tier. */
export function score(candidate: Candidate): number {
  const hopPenalty = candidate.hops.length * 10;
  if (candidate.lastResult === "acked") {
    return 300 - hopPenalty + Math.min(candidate.acks, 9);
  }
  if (candidate.lastResult === "untried") {
    return 200 - hopPenalty;
  }
  return 100 - hopPenalty + Math.min(candidate.acks, 5);
}

export function rank(candidates: Candidate[]): Candidate[] {
  return [...candidates].sort((a, b) => {
    const delta = reliability(b).score - reliability(a).score;
    if (delta !== 0) return delta;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

export type ScoreFactor = {
  label: string;
  detail: string;
  points: number | null;
};

export type Reliability = {
  score: number;
  counted: ScoreFactor[];
  pending: ScoreFactor[];
};

const TRACE_FACTORS: ScoreFactor[] = [
  {
    label: "Weakest hop SNR",
    detail: "A trace reports the SNR of each hop. Below the spreading-factor floor, that hop never hears the packet.",
    points: null,
  },
  {
    label: "Margin over the floor",
    detail: "SF7 needs about −7.5 dB. Under 3 dB of margin is a weak hop.",
    points: null,
  },
  {
    label: "Noise floor",
    detail: "A trace does not carry this. Worse than about −100 dBm means the repeater is going deaf.",
    points: null,
  },
  {
    label: "Transmit queue",
    detail: "A trace does not carry this. A full queue drops the newest packet instead of sending it.",
    points: null,
  },
  {
    label: "Duty cycle left",
    detail: "A trace does not carry this. A spent transmit budget means the repeater stays quiet.",
    points: null,
  },
];

function tracePoints(snrs: number[] | undefined): ScoreFactor[] {
  if (!snrs || snrs.length === 0) return [];
  const weakest = Math.min(...snrs);
  const margin = weakest + 7.5;
  const snr = weakest >= 5 ? 8 : weakest >= 0 ? 4 : weakest >= -5 ? 0 : weakest >= -8 ? -8 : -16;
  const marginPoints = margin >= 10 ? 6 : margin >= 3 ? 2 : margin >= 0 ? -4 : -10;
  return [
    {
      label: "Weakest hop SNR",
      detail: `${weakest.toFixed(1)} dB, the worst hop on the last trace.`,
      points: snr,
    },
    {
      label: "Margin over the floor",
      detail: `${margin.toFixed(1)} dB above the SF7 floor of −7.5 dB.`,
      points: marginPoints,
    },
  ];
}

/** 1–100. ACK history and hop count are always counted. A trace adds SNR and margin, and can lower the score. */
export function reliability(candidate: Candidate): Reliability {
  const history = (candidate.lastResult === "acked" ? 58 : candidate.lastResult === "untried" ? 36 : 16) + Math.min(candidate.acks, 8) * 2;
  const hopPoints = Math.max(0, 34 - candidate.hops.length * 6);
  const historyDetail =
    candidate.attempts === 0
      ? "Not tried yet."
      : `${candidate.acks} of ${candidate.attempts} acked. Last result ${candidate.lastResult}.`;
  const fromTrace = tracePoints(candidate.trace?.snrs);
  const counted: ScoreFactor[] = [
    { label: "ACK history", detail: historyDetail, points: history },
    {
      label: "Hop count",
      detail:
        candidate.hops.length === 0
          ? "Direct. The other radio is in range, with no repeater in between."
          : `${candidate.hops.length} ${candidate.hops.length === 1 ? "hop" : "hops"}. Each hop is another chance to miss.`,
      points: hopPoints,
    },
    ...fromTrace,
  ];
  const used = new Set(fromTrace.map((factor) => factor.label));
  const sum = counted.reduce((total, factor) => total + (factor.points ?? 0), 0);
  return {
    score: Math.max(1, Math.min(100, sum)),
    counted,
    pending: TRACE_FACTORS.filter((factor) => !used.has(factor.label)),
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

function withinLimit(candidates: Candidate[], keep: Set<string>): Candidate[] {
  let next = candidates;
  while (next.length > PATH_LIMIT) {
    const drop = [...rank(next)].reverse().find((candidate) => !keep.has(candidate.id));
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
  const candidates = withinLimit(added, keep);
  return {
    ...book,
    candidates,
    queue: book.queue ? lineUp(candidates, book.queue).map((candidate) => candidate.id) : book.queue,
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

function insertByScore(order: Candidate[], newbie: Candidate): Candidate[] {
  const score = reliability(newbie).score;
  let at = 0;
  for (let index = 0; index < order.length; index += 1) {
    if (reliability(order[index]!).score >= score) at = index + 1;
  }
  while (order[at]?.locked) at += 1;
  const next = order.slice();
  next.splice(at, 0, newbie);
  return next;
}

export function lineUp(candidates: Candidate[], queue?: string[]): Candidate[] {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  if (!queue) return rank(candidates);
  const listed = queue.filter((id) => byId.has(id));
  let order = listed.map((id) => byId.get(id)!);
  for (const candidate of rank(candidates)) {
    if (listed.includes(candidate.id)) continue;
    order = insertByScore(order, candidate);
  }
  return order;
}

/** Locked paths keep their slot. Everyone else fills the gaps by score. */
export function reflowBook(book: Book): Book {
  const current = lineUp(book.candidates, book.queue);
  const slots: Array<Candidate | undefined> = new Array(current.length);
  for (let index = 0; index < current.length; index += 1) {
    const candidate = current[index];
    if (candidate?.locked) slots[index] = candidate;
  }
  const unlocked = rank(current.filter((candidate) => !candidate.locked));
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
        ? { ...candidate, attempts: 0, acks: 0, lastResult: "untried" as const, lastTriedAt: null }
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
  return reflowBook({
    ...book,
    candidates: book.candidates.map((candidate) =>
      candidate.id === pathId
        ? {
            ...candidate,
            attempts: candidate.attempts + 1,
            acks: candidate.acks + (result === "acked" ? 1 : 0),
            lastResult: result,
            lastTriedAt: at,
          }
        : candidate,
    ),
  });
}

/** The send was counted as a miss, then the ack showed up. Correct that try instead of adding another. */
export function reviseAck(book: Book, pathId: string, at: number): Book {
  const candidate = book.candidates.find((item) => item.id === pathId);
  if (!candidate || candidate.lastResult !== "timeout") return applyAttempt(book, pathId, "acked", at);
  return reflowBook({
    ...book,
    candidates: book.candidates.map((item) =>
      item.id === pathId ? { ...item, acks: item.acks + 1, lastResult: "acked" as const, lastTriedAt: at } : item,
    ),
  });
}
