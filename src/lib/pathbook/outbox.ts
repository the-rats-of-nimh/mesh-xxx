import { deliveryPlan } from "./delivery.ts";
import type { Book, ChatMessage, DeliveryStep, DeskFile, SentTry } from "./types.ts";

/** The companion keeps eight expected acks. A ninth send overwrites the oldest. */
export const IN_FLIGHT_CAP = 8;

export const TABLE_FULL_WAIT_MS = 2000;

export type Outbound = { contactId: string; message: ChatMessage };

export type AckTarget =
  | { kind: "path"; pathId: string; revise: boolean }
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

/** The routes for this text. Fixed once the radio has accepted it, so scoring a miss cannot reorder the rest. */
export function planFor(message: ChatMessage, book: Book): DeliveryStep[] {
  return message.plan ?? deliveryPlan(book);
}

export function planStep(
  plan: DeliveryStep[],
  sentCount: number,
): { step: DeliveryStep; directs: number; directNumber: number } | null {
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
    plan: DeliveryStep[];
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
    plan: patch.plan,
    tries: [
      ...(message.tries ?? []),
      {
        ackCrc: patch.ackCrc,
        pathId: patch.radioFlooded ? null : patch.pathId,
        route: patch.radioFlooded ? "flood" : patch.route,
        sentAt: patch.sentAt,
      },
    ],
  };
}

/** The latest try was scored as a miss. */
export function markMissed(tries: SentTry[] | undefined): SentTry[] | undefined {
  return tries?.map((item, index) => (index === tries.length - 1 ? { ...item, missed: true } : item));
}

/** A miss either waits at the tail for the next step of its plan, or the text is finished. */
export function afterMiss(message: ChatMessage, next: DeliveryStep | null, now: number): ChatMessage {
  const stop = message.radioFlooded === true || next == null;
  if (!stop) {
    return {
      ...message,
      result: "queued",
      queuedAt: now,
      tries: message.route === "direct" ? markMissed(message.tries) : message.tries,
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

/** The text and the exact try an ack answers. Earlier tries still count after a retry, a timeout, or another try's ack. */
export function findAcked(desk: DeskFile, crc: number): { contactId: string; message: ChatMessage; tried: SentTry } | null {
  const want = crc >>> 0;
  for (const [contactId, book] of Object.entries(desk.books)) {
    for (const message of book.messages) {
      if (message.from !== "me") continue;
      const tried = message.tries?.find((item) => item.ackedAt == null && item.ackCrc != null && item.ackCrc >>> 0 === want);
      if (tried) return { contactId, message, tried };
    }
  }
  return null;
}

/** Note when a try's ack arrived. */
export function markAcked(tries: SentTry[] | undefined, crc: number | undefined, at: number): SentTry[] | undefined {
  return tries?.map((item) => (item.ackCrc === crc && item.ackedAt == null ? { ...item, ackedAt: at } : item));
}

/** A direct ack credits the path that try used. A flood ack credits only the path the radio learned from it. */
export function ackTarget(tried: SentTry, learnedId: string | null): AckTarget {
  if (tried.route === "direct") {
    return tried.pathId ? { kind: "path", pathId: tried.pathId, revise: tried.missed === true } : { kind: "none" };
  }
  return learnedId ? { kind: "path", pathId: learnedId, revise: false } : { kind: "none" };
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
