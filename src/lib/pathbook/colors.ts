export const ROUTE_HEX = ["#6eb0c4", "#d08a5a", "#8eae6a", "#7f96d4", "#c47d8a"] as const;

export const ROUTE_STROKE = [
  "stroke-route-0",
  "stroke-route-1",
  "stroke-route-2",
  "stroke-route-3",
  "stroke-route-4",
] as const;

export const ROUTE_SWATCH = [
  "bg-route-0",
  "bg-route-1",
  "bg-route-2",
  "bg-route-3",
  "bg-route-4",
] as const;

export function routeColorIndex(ids: readonly string[], id: string): number {
  const index = ids.indexOf(id);
  if (index < 0) return 0;
  return index % ROUTE_STROKE.length;
}

export const HOP_MS = 420;

export function segmentCount(hops: number): number {
  return hops + 1;
}

/** Delays, in ms, at which each segment becomes lit. Reduced motion lights the whole path at once. */
export function hopDelays(segments: number, reduceMotion: boolean): number[] {
  if (segments <= 0) return [];
  if (reduceMotion) return [0];
  return Array.from({ length: segments }, (_, index) => (index + 1) * HOP_MS);
}
