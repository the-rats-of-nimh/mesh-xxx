import { rank } from "./book.ts";
import { placeOf } from "./places.ts";
import type { Book, Contact, Hop } from "./types.ts";

export const MAP_WIDTH = 520;
export const MAP_HEIGHT = 640;

const PAD = { left: 36, right: 156, top: 36, bottom: 28 };

export type MapPoint = { x: number; y: number };

export type MapNode = {
  name: string;
  hash: string | null;
  x: number;
  y: number;
  end: boolean;
};

export type MapRoute = {
  id: string;
  points: MapPoint[];
  committed: boolean;
  radio: boolean;
};

export type Corridor = {
  width: number;
  height: number;
  nodes: MapNode[];
  routes: MapRoute[];
};

type LonLat = { lon: number; lat: number };

export function project(place: LonLat, bounds: { minLon: number; maxLon: number; minLat: number; maxLat: number }): MapPoint {
  const lonSpan = bounds.maxLon - bounds.minLon || 1;
  const latSpan = bounds.maxLat - bounds.minLat || 1;
  const innerW = MAP_WIDTH - PAD.left - PAD.right;
  const innerH = MAP_HEIGHT - PAD.top - PAD.bottom;
  const scale = Math.min(innerW / lonSpan, innerH / latSpan);
  const usedW = lonSpan * scale;
  const usedH = latSpan * scale;
  const originX = PAD.left + (innerW - usedW) / 2;
  const originY = PAD.top + (innerH - usedH) / 2;
  return {
    x: originX + (place.lon - bounds.minLon) * scale,
    y: originY + (bounds.maxLat - place.lat) * scale,
  };
}

function boundsOf(places: LonLat[]) {
  const lons = places.map((place) => place.lon);
  const lats = places.map((place) => place.lat);
  return {
    minLon: Math.min(...lons),
    maxLon: Math.max(...lons),
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
  };
}

function normal(a: MapPoint, b: MapPoint): MapPoint {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: -dy / length, y: dx / length };
}

export function offsetRoute(points: MapPoint[], amount: number): MapPoint[] {
  if (amount === 0 || points.length === 0) return points;
  return points.map((point, index) => {
    const prev = points[index - 1];
    const next = points[index + 1];
    const first = prev ? normal(prev, point) : null;
    const second = next ? normal(point, next) : null;
    const nx = (first?.x ?? 0) + (second?.x ?? 0);
    const ny = (first?.y ?? 0) + (second?.y ?? 0);
    const length = Math.hypot(nx, ny) || 1;
    return { x: point.x + (nx / length) * amount, y: point.y + (ny / length) * amount };
  });
}

function chain(hops: Hop[], ends: Pick<Contact, "origin" | "place">): Array<{ name: string; hash: string | null; end: boolean }> {
  return [
    { name: ends.origin, hash: null, end: true },
    ...hops.map((hop) => ({ name: hop.name, hash: hop.hash, end: false })),
    { name: ends.place, hash: null, end: true },
  ];
}

export function buildCorridor(
  book: Book,
  ends: Pick<Contact, "origin" | "place">,
  overlay?: Record<string, { lat: number; lon: number }>,
): Corridor | null {
  const ordered = rank(book.candidates);
  if (ordered.length === 0) return null;

  const located = ordered.map((candidate) => {
    const stops = chain(candidate.hops, ends)
      .map((stop) => {
        const place = overlay?.[stop.name] ?? placeOf(stop.name);
        return place ? { ...stop, place } : null;
      })
      .filter((stop) => stop !== null);
    return { candidate, stops };
  });

  const places = located.flatMap((route) => route.stops.map((stop) => stop.place));
  if (places.length === 0) return null;
  const bounds = boundsOf(places);
  const routes: MapRoute[] = located.map((route) => {
    const spine = route.stops.map((stop) => project(stop.place, bounds));
    return {
      id: route.candidate.id,
      points: spine,
      committed: route.candidate.id === book.committedId,
      radio: route.candidate.id === book.radioSlotId,
    };
  });

  const nodes = new Map<string, MapNode>();
  for (const route of located) {
    for (const stop of route.stops) {
      if (nodes.has(stop.name)) continue;
      const point = project(stop.place, bounds);
      nodes.set(stop.name, { name: stop.name, hash: stop.hash, x: point.x, y: point.y, end: stop.end });
    }
  }

  return { width: MAP_WIDTH, height: MAP_HEIGHT, nodes: [...nodes.values()], routes };
}
