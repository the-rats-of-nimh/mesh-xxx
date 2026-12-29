export type Place = { lat: number; lon: number };

export type ProfilePoint = { distanceM: number; elevationM: number };

const EARTH_M = 6_371_000;
const RADIO_RADIUS_M = EARTH_M * (4 / 3);

export function kmBetween(a: Place, b: Place): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function sampleLine(a: Place, b: Place, count: number): Array<Place & { distanceM: number }> {
  const total = kmBetween(a, b) * 1000;
  const points: Array<Place & { distanceM: number }> = [];
  const steps = Math.max(2, count);
  for (let index = 0; index < steps; index += 1) {
    const t = index / (steps - 1);
    points.push({
      lat: a.lat + (b.lat - a.lat) * t,
      lon: a.lon + (b.lon - a.lon) * t,
      distanceM: total * t,
    });
  }
  return points;
}

/** True when the ray between the two antennas clears the ground, including earth curvature. */
export function lineOfSight(profile: ProfilePoint[], heightA = 8, heightB = 8): { clear: boolean; clearanceM: number } {
  if (profile.length < 2) return { clear: false, clearanceM: -1 };
  const total = profile[profile.length - 1]?.distanceM ?? 0;
  if (total <= 0) return { clear: true, clearanceM: heightA };
  const start = (profile[0]?.elevationM ?? 0) + heightA;
  const end = (profile[profile.length - 1]?.elevationM ?? 0) + heightB;
  let worst = Infinity;
  for (let index = 1; index < profile.length - 1; index += 1) {
    const point = profile[index];
    if (!point) continue;
    const ray = start + (end - start) * (point.distanceM / total);
    const bulge = (point.distanceM * (total - point.distanceM)) / (2 * RADIO_RADIUS_M);
    worst = Math.min(worst, ray - (point.elevationM + bulge));
  }
  if (!Number.isFinite(worst)) return { clear: true, clearanceM: 0 };
  return { clear: worst > 0, clearanceM: worst };
}

export function pairKey(a: Place, b: Place): string {
  const left = `${a.lat.toFixed(4)},${a.lon.toFixed(4)}`;
  const right = `${b.lat.toFixed(4)},${b.lon.toFixed(4)}`;
  return left < right ? `${left}|${right}` : `${right}|${left}`;
}
