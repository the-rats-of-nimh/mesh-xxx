import { deliveryPlan, type DeliveryStep } from "./delivery.ts";
import type { Book, ChatMessage, DeskFile, Repeater } from "./types.ts";
import { ackCredit, ackWasMiss } from "../radio/ack.ts";

/** The companion keeps eight expected acks. A ninth send overwrites the oldest. */
export const IN_FLIGHT_CAP = 8;

export const TABLE_FULL_WAIT_MS = 2000;

export type Outbound = { contactId: string; message: ChatMessage };

export type AckTarget =
  | { kind: "path"; pathId: string; revise: boolean }
  | { kind: "new-direct" }
  | { kind: "none" };

/** One timestamp per text. The ack hash is the timestamp, the attempt, and the text. */
export function nextSenderTimestamp(nowMs: number, messages: readonly ChatMessage[]): number {
  const now = Math.floor(nowMs / 1000);
  let max = now - 1;
  for (const message of messages) {
    if (typeof message.senderTimestamp === "number" && Number.isFinite(message.senderTimestamp) && message.senderTimestamp > max) {
      max = message.senderTimestamp;
    }
  }
  return Math.max(now, max + 1);
}

export function inFlightCount(desk: DeskFile): number {
  let count = 0;
  for (const book of Object.values(desk.books)) {
    for (const message of book.messages) {
      if (message.from === "me" && message.result === "pending") count += 1;
    }
  }
  return count;
}

/** Oldest queued text that is not already on the serial link. Nothing, once eight acks are outstanding. */
export function nextQueued(desk: DeskFile, busy: ReadonlySet<string>): Outbound | null {
  if (inFlightCount(desk) >= IN_FLIGHT_CAP) return null;
  const queued: Outbound[] = [];
  for (const [contactId, book] of Object.entries(desk.books)) {
    for (const message of book.messages) {
      if (message.from !== "me" || message.result !== "queued" || busy.has(message.id)) continue;
      queued.push({ contactId, message });
    }
  }
  queued.sort((a, b) => {
    const left = a.message.queuedAt ?? a.message.at;
    const right = b.message.queuedAt ?? b.message.at;
    if (left !== right) return left - right;
    if (a.message.at !== b.message.at) return a.message.at - b.message.at;
    return a.message.id < b.message.id ? -1 : a.message.id > b.message.id ? 1 : 0;
  });
  return queued[0] ?? null;
}

export function planStep(
  book: Book,
  repeaters: Repeater[],
  region: string,
  sentCount: number,
): { step: DeliveryStep; directs: number; directNumber: number } | null {
  const plan = deliveryPlan(book, repeaters, region);
  const step = plan[sentCount];
  if (!step) return null;
  const directs = plan.filter((item) => item.kind === "direct").length;
  const directNumber = plan.slice(0, sentCount + 1).filter((item) => item.kind === "direct").length;
  return { step, directs, directNumber };
}

export function markAccepted(
  message: ChatMessage,
  patch: {
    pathId: string | null;
    attempt: number;
    route: "direct" | "flood";
    ackCrc: number | undefined;
    ackUntil: number;
    sentAt: number;
    radioFlooded: boolean;
  },
): ChatMessage {
  return {
    ...message,
    result: "pending",
    sending: undefined,
    pathId: patch.pathId,
    attempt: patch.attempt,
    route: patch.route,
    ackCrc: patch.ackCrc,
    ackUntil: patch.ackUntil,
    sentAt: patch.sentAt,
    radioFlooded: patch.radioFlooded || undefined,
    sentCount: (message.sentCount ?? 0) + 1,
  };
}

/** A miss either waits at the tail for another route, or the text is finished. */
export function afterMiss(message: ChatMessage, next: DeliveryStep | null, now: number): ChatMessage {
  const stop = message.route === "flood" || message.radioFlooded === true || next == null;
  if (!stop && message.route === "direct") {
    const missed = message.pathId ? [...new Set([...(message.missedPaths ?? []), message.pathId])] : [...(message.missedPaths ?? [])];
    return {
      ...message,
      result: "queued",
      queuedAt: now,
      missedPaths: missed,
      ackCrc: undefined,
      ackUntil: undefined,
      radioFlooded: undefined,
      sending: undefined,
    };
  }
  if (message.route === "flood") {
    return { ...message, result: "flooded", pathId: null, ackCrc: undefined, ackUntil: undefined, sending: undefined };
  }
  return {
    ...message,
    result: message.radioFlooded ? "flooded" : "timeout",
    ackCrc: undefined,
    ackUntil: undefined,
    sending: undefined,
  };
}

export function ackTarget(message: ChatMessage, learnedId: string | null, candidateCount: number): AckTarget {
  const missed = message.missedPaths ?? [];
  const tried = message.pathId ? [...missed, message.pathId] : [...missed];
  if (message.route !== "flood") {
    const pathId = ackCredit(tried, message.pathId, learnedId);
    if (!pathId) return { kind: "none" };
    return { kind: "path", pathId, revise: ackWasMiss(pathId, missed) };
  }
  if (learnedId) return { kind: "path", pathId: learnedId, revise: missed.includes(learnedId) };
  if (missed.length === 0 && candidateCount === 0) return { kind: "new-direct" };
  const last = missed.at(-1);
  if (last) return { kind: "path", pathId: last, revise: true };
  return { kind: "none" };
}

/** A reload can still match an ack the radio has not pushed yet. Anything else pending is over. */
export function settleStored(message: ChatMessage, now: number): ChatMessage {
  if (message.sending) {
    if (message.result === "queued") return { ...message, sending: undefined };
  }
  if (message.result !== "pending") return message;
  if (typeof message.ackCrc === "number" && typeof message.ackUntil === "number" && message.ackUntil > now) {
    return { ...message, sending: undefined };
  }
  return { ...message, result: "timeout", ackCrc: undefined, ackUntil: undefined, sending: undefined };
}
