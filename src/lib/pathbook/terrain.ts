import { createServerFn } from "@tanstack/react-start";

type Point = { lat: number; lon: number };

const cache = new Map<string, number | null>();

function cacheKey(point: Point): string {
  return `${point.lat.toFixed(3)},${point.lon.toFixed(3)}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function lookup(points: Point[]): Promise<void> {
  const missing = points.filter((point) => !cache.has(cacheKey(point)));
  for (let start = 0; start < missing.length; start += 80) {
    if (start > 0) await sleep(1100);
    const batch = missing.slice(start, start + 80);
    const locations = batch.map((point) => `${point.lat.toFixed(5)},${point.lon.toFixed(5)}`).join("|");
    try {
      const response = await fetch(`https://api.opentopodata.org/v1/srtm30m?locations=${encodeURIComponent(locations)}`);
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { results?: Array<{ elevation?: number | null }> };
      batch.forEach((point, index) => {
        const elevation = body.results?.[index]?.elevation;
        cache.set(cacheKey(point), typeof elevation === "number" ? elevation : null);
      });
    } catch {
      for (const point of batch) cache.set(cacheKey(point), null);
    }
  }
}

export const readElevations = createServerFn({ method: "POST" })
  .validator((input: Point[]) => {
    if (!Array.isArray(input) || input.length === 0 || input.length > 400) throw new Error("bad elevation request");
    return input.map((point) => ({ lat: Number(point.lat), lon: Number(point.lon) }));
  })
  .handler(async ({ data }): Promise<Array<number | null>> => {
    await lookup(data);
    return data.map((point) => cache.get(cacheKey(point)) ?? null);
  });
