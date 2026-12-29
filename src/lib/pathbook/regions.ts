import { findCandidate, lineUp, rank } from "./book.ts";
import type { Book, Candidate, Hop } from "./types.ts";
import type { Repeater } from "./types.ts";

export function blockedBy(hops: Hop[], repeaters: Repeater[], region: string): string | null {
  if (!region) return null;
  const known = new Map(repeaters.map((repeater) => [repeater.hash.toLowerCase(), repeater]));
  for (const hop of hops) {
    const repeater = known.get(hop.hash.toLowerCase());
    if (!repeater) continue;
    if (!repeater.regions.includes(region)) return repeater.name;
  }
  return null;
}

export function acceptsTraffic(repeater: Repeater, region: string): boolean {
  return repeater.regions.includes(region);
}

export function isOpen(candidate: Candidate, repeaters: Repeater[], region: string): boolean {
  return blockedBy(candidate.hops, repeaters, region) === null;
}

/** The path a send tries first. Ranked order, skipping routes the region refuses. */
export function firstTry(book: Book, repeaters: Repeater[], region: string): Candidate | null {
  return lineUp(book.candidates, book.queue).find((candidate) => isOpen(candidate, repeaters, region)) ?? null;
}

/** If the next send uses a repeater that refuses the region, move it to the best path that does not. */
export function releaseBlocked(book: Book, repeaters: Repeater[], region: string): Book {
  const current = findCandidate(book, book.committedId);
  if (!current || isOpen(current, repeaters, region)) return book;
  const next = rank(book.candidates).find((candidate) => isOpen(candidate, repeaters, region));
  return { ...book, committedId: next?.id ?? null };
}

export function tryNextOpen(book: Book, repeaters: Repeater[], region: string): Book {
  const order = rank(book.candidates).filter((candidate) => isOpen(candidate, repeaters, region));
  if (order.length < 2) return book;
  const index = order.findIndex((candidate) => candidate.id === book.committedId);
  const start = index < 0 ? 0 : index;
  const next = order[(start + 1) % order.length];
  if (!next || next.id === book.committedId) return book;
  return { ...book, committedId: next.id };
}

export function peekOpen(book: Book, repeaters: Repeater[], region: string): Candidate | null {
  const drafted = tryNextOpen(book, repeaters, region);
  if (drafted.committedId === book.committedId) return null;
  return findCandidate(drafted, drafted.committedId);
}
