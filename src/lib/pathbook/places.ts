/** Approximate sample positions along the I-15 corridor. Not surveyed repeater sites. */
export const PLACES: Record<string, { lat: number; lon: number }> = {
  "St. George": { lat: 37.0965, lon: -113.5684 },
  "Black Ridge": { lat: 37.32, lon: -113.45 },
  "Cedar Canyon": { lat: 37.68, lon: -113.05 },
  "Beaver Ridge": { lat: 38.28, lon: -112.64 },
  "Scipio": { lat: 39.25, lon: -112.1 },
  Nebo: { lat: 39.82, lon: -111.76 },
  "Point of the Mountain": { lat: 40.45, lon: -111.9 },
  "Salt Lake City": { lat: 40.7608, lon: -111.891 },
  Malad: { lat: 42.1916, lon: -112.2502 },
  Pocatello: { lat: 42.8713, lon: -112.4455 },
};

export function placeOf(name: string): { lat: number; lon: number } | null {
  return PLACES[name] ?? null;
}
