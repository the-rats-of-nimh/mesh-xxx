import { lineUp } from "./book.ts";
import type { Book, DeliveryStep } from "./types.ts";

export type { DeliveryStep } from "./types.ts";

/**
 * The attempt has two bits in every firmware, so a text gets four distinct packets. Three are direct.
 * The flood needs the fourth: repeating an attempt number repeats the packet, and every node that
 * already handled it drops it as a duplicate.
 */
export const DIRECT_BUDGET = 3;

/** Tries the book from the top. A region scope limits floods only, so it never rules out a stored path. Locked slots stay put. At most three tries, then one flood. */
export function deliveryPlan(book: Book, budget = DIRECT_BUDGET): DeliveryStep[] {
  const cap = Math.min(DIRECT_BUDGET, Math.max(0, Math.floor(budget)));
  const open = lineUp(book.candidates, book.queue);
  if (open.length === 0 || cap === 0) return [{ kind: "flood", attempt: 0 }];
  const directs: DeliveryStep[] = [];
  for (let attempt = 0; attempt < cap; attempt += 1) {
    const path = open[attempt % open.length];
    if (!path) break;
    directs.push({ kind: "direct", pathId: path.id, attempt });
  }
  return [...directs, { kind: "flood", attempt: directs.length }];
}