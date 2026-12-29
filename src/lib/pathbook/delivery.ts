import { lineUp } from "./book.ts";
import { isOpen } from "./regions.ts";
import type { Book, Repeater } from "./types.ts";

/** The air format stores the attempt in two bits, so a fifth try is not a new packet. */
export const RETRY_BUDGET = 4;

export type DeliveryStep = { kind: "direct"; pathId: string; attempt: number } | { kind: "flood"; attempt: number };

/** Tries the book from the top. Locked slots stay put. At most four tries, then one flood. */
export function deliveryPlan(book: Book, repeaters: Repeater[], region: string, budget = RETRY_BUDGET): DeliveryStep[] {
  const cap = Math.min(RETRY_BUDGET, Math.max(0, Math.floor(budget)));
  const open = lineUp(book.candidates, book.queue).filter((candidate) => isOpen(candidate, repeaters, region));
  if (open.length === 0 || cap === 0) return [{ kind: "flood", attempt: 0 }];
  const directs: DeliveryStep[] = [];
  for (let attempt = 0; attempt < cap; attempt += 1) {
    const path = open[attempt % open.length];
    if (!path) break;
    directs.push({ kind: "direct", pathId: path.id, attempt });
  }
  return [...directs, { kind: "flood", attempt: cap < RETRY_BUDGET ? cap : 0 }];
}