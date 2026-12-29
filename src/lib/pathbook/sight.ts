import { lineOfSight, pairKey, sampleLine, type Place } from "./los.ts";
import { readElevations } from "./terrain.ts";

/** Line of sight for each pair. Null means the elevation service did not answer, so the hop is still allowed. */
export async function loadSight(self: Place, pairs: Array<{ a: Place; b: Place }>): Promise<Map<string, boolean | null>> {
  const sight = new Map<string, boolean | null>();
  if (pairs.length === 0) return sight;
  const samples = pairs.map((pair) => sampleLine(pair.a, pair.b, 9));
  let elevations: Array<number | null>;
  try {
    elevations = await readElevations({ data: samples.flat().map((point) => ({ lat: point.lat, lon: point.lon })) });
  } catch {
    return sight;
  }
  let cursor = 0;
  pairs.forEach((pair, index) => {
    const line = samples[index] ?? [];
    const slice = elevations.slice(cursor, cursor + line.length);
    cursor += line.length;
    if (slice.length !== line.length || slice.some((value) => value == null)) {
      sight.set(pairKey(pair.a, pair.b), null);
      return;
    }
    const profile = line.map((point, pointIndex) => ({
      distanceM: point.distanceM,
      elevationM: slice[pointIndex] ?? 0,
    }));
    const height = (point: Place) =>
      Math.abs(point.lat - self.lat) < 1e-4 && Math.abs(point.lon - self.lon) < 1e-4 ? 2 : 8;
    const result = lineOfSight(profile, height(pair.a), height(pair.b));
    sight.set(pairKey(pair.a, pair.b), result.clear);
  });
  return sight;
}
