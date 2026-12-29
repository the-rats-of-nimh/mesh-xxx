export type HeardNeighbor = {
  prefix: string;
  heardSecondsAgo: number;
  snr: number;
};

export type NeighborSnapshot = {
  at: number;
  total: number;
  neighbours: HeardNeighbor[];
};

const BOOK_KEY = "pathbook.neighbors";

/** Stats and neighbors are asked together on this cadence. */
export const REPEATER_REFRESH_MS = 15 * 60 * 1000;

export function nextRefreshAt(now: number): number {
  return now + REPEATER_REFRESH_MS;
}

function isNeighbor(value: unknown): value is HeardNeighbor {
  if (!value || typeof value !== "object") return false;
  const row = value as HeardNeighbor;
  return typeof row.prefix === "string" && row.prefix.length > 0 && Number.isFinite(row.heardSecondsAgo) && Number.isFinite(row.snr);
}

function asSnapshot(value: unknown): NeighborSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const snapshot = value as NeighborSnapshot;
  if (!Number.isFinite(snapshot.at) || !Number.isFinite(snapshot.total) || !Array.isArray(snapshot.neighbours)) return null;
  if (!snapshot.neighbours.every(isNeighbor)) return null;
  return {
    at: snapshot.at,
    total: snapshot.total,
    neighbours: snapshot.neighbours.map((row) => ({
      prefix: row.prefix,
      heardSecondsAgo: row.heardSecondsAgo,
      snr: row.snr,
    })),
  };
}

export function readNeighborBook(raw: string | null): Record<string, NeighborSnapshot> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const book: Record<string, NeighborSnapshot> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const snapshot = asSnapshot(value);
      if (!snapshot) continue;
      book[key.toLowerCase()] = snapshot;
    }
    return book;
  } catch {
    return {};
  }
}

export function mergeNeighborBook(
  book: Record<string, NeighborSnapshot>,
  publicKey: string,
  snapshot: NeighborSnapshot,
): Record<string, NeighborSnapshot> {
  return { ...book, [publicKey.toLowerCase()]: snapshot };
}

export function neighborsFor(book: Record<string, NeighborSnapshot>, publicKey: string): NeighborSnapshot | null {
  return book[publicKey.toLowerCase()] ?? null;
}

/**
 * A failed read keeps the previous list. A complete read, including an empty one, replaces it.
 * A short page must not wipe a longer list already stored.
 */
export function applyNeighborRead(
  current: NeighborSnapshot | null,
  result: { total: number; neighbours: HeardNeighbor[] } | null,
  at: number,
): NeighborSnapshot | null {
  if (!result) return current;
  const neighbours = result.neighbours.filter(isNeighbor);
  const incomplete = neighbours.length < result.total;
  if (current && incomplete && neighbours.length < current.neighbours.length) return current;
  return { at, total: result.total, neighbours };
}

export function loadNeighborSnapshot(publicKey: string): NeighborSnapshot | null {
  if (typeof window === "undefined" || !publicKey) return null;
  try {
    return neighborsFor(readNeighborBook(window.localStorage.getItem(BOOK_KEY)), publicKey);
  } catch {
    return null;
  }
}

export function saveNeighborSnapshot(publicKey: string, snapshot: NeighborSnapshot): void {
  if (typeof window === "undefined" || !publicKey) return;
  try {
    const book = readNeighborBook(window.localStorage.getItem(BOOK_KEY));
    window.localStorage.setItem(BOOK_KEY, JSON.stringify(mergeNeighborBook(book, publicKey, snapshot)));
  } catch {
    // The list still shows for this visit.
  }
}
