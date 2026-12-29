/** Ask for every neighbour that fits in one reply. The repeater stops when its 130-byte results buffer is full. */
export const NEIGHBOUR_REQUEST_COUNT = 255;

/** 8-byte key prefix, then 4 bytes of age and 1 byte of SNR. Ten of these fill the results buffer. */
export const NEIGHBOUR_PREFIX_LEN = 8;

/** Repeater order_by value: strongest signal first. */
export const NEIGHBOUR_ORDER_STRONGEST = 2;

/** Stock repeater tables hold about 50 neighbours, which is five full pages. Stop well short of paging forever. */
export const NEIGHBOUR_MAX_PAGES = 8;

export type NeighbourPage<T extends { prefix: string }> = {
  total: number;
  neighbours: T[];
};

export type NeighbourCollect<T extends { prefix: string }> = {
  neighbours: T[];
  offset: number;
  pages: number;
};

/**
 * Fold one reply into the list. The next offset is null once the table is complete,
 * a page repeats neighbours we already have, or the page cap is reached.
 */
export function foldNeighbourPage<T extends { prefix: string }>(
  state: NeighbourCollect<T>,
  page: NeighbourPage<T>,
): { neighbours: T[]; total: number; offset: number | null; pages: number } {
  const seen = new Set(state.neighbours.map((row) => row.prefix));
  const neighbours = state.neighbours.slice();
  let added = 0;
  for (const row of page.neighbours) {
    if (!row.prefix || seen.has(row.prefix)) continue;
    seen.add(row.prefix);
    neighbours.push(row);
    added += 1;
  }
  const pages = state.pages + 1;
  const advanced = state.offset + page.neighbours.length;
  const stop =
    page.neighbours.length === 0 ||
    added === 0 ||
    neighbours.length >= page.total ||
    pages >= NEIGHBOUR_MAX_PAGES ||
    advanced <= state.offset;
  return { neighbours, total: page.total, offset: stop ? null : advanced, pages };
}
