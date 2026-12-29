import { lineUp } from "./book.ts";
import type { Book, DeliveryStep } from "./types.ts";

export type { DeliveryStep } from "./types.ts";

/**
 * The attempt has two bits in every firmware, so a text gets at most four distinct packets.
 * Repeating a number repeats the packet, and every node that already handled it drops it as a duplicate.
 * Two are direct. An ack returns over the contact's own path to us, and only a flood repairs that path,
 * so more direct tries would mostly delay the repair.
 */
export const DIRECT_BUDGET = 2;

/** Tries the book from the top. A region scope limits floods only, so it never rules out a stored path. Locked slots stay put. At most two tries, then one flood. An empty book floods up to twice. */
export function deliveryPlan(book: Book, budget = DIRECT_BUDGET): DeliveryStep[] {
  const cap = Math.min(DIRECT_BUDGET, Math.max(0, Math.floor(budget)));
  const open = lineUp(book.candidates, book.queue);
  // With nothing stored, a lost flood or a lost reply would otherwise end the message after one try.
  if (open.length === 0) return [{ kind: "flood", attempt: 0 }, { kind: "flood", attempt: 1 }];
  if (cap === 0) return [{ kind: "flood", attempt: 0 }];
  const directs: DeliveryStep[] = [];
  for (let attempt = 0; attempt < cap; attempt += 1) {
    const path = open[attempt % open.length];
    if (!path) break;
    directs.push({ kind: "direct", pathId: path.id, attempt });
  }
  return [...directs, { kind: "flood", attempt: directs.length }];
}