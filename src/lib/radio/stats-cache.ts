export type StoredHealth = {
  batteryV: number | null;
  noiseDbm: number | null;
  queue: number | null;
  snr: number | null;
  rssi: number | null;
  uptimeSec: number | null;
  txAirSec: number | null;
  rxAirSec: number | null;
  sent: number | null;
  recv: number | null;
  sentFlood: number | null;
  sentDirect: number | null;
  recvFlood: number | null;
  recvDirect: number | null;
  floodDups: number | null;
  directDups: number | null;
  errors: number | null;
  recvErrors: number | null;
  sensors: { label: string; value: string }[];
};

export type StatsSnapshot = {
  at: number;
  health: StoredHealth;
};

const BOOK_KEY = "pathbook.stats";

const FIELDS = [
  "batteryV",
  "noiseDbm",
  "queue",
  "snr",
  "rssi",
  "uptimeSec",
  "txAirSec",
  "rxAirSec",
  "sent",
  "recv",
  "sentFlood",
  "sentDirect",
  "recvFlood",
  "recvDirect",
  "floodDups",
  "directDups",
  "errors",
  "recvErrors",
] as const;

function finiteOrNull(value: unknown): number | null | undefined {
  if (value == null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return undefined;
}

function asHealth(value: unknown): StoredHealth | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const health = {} as StoredHealth;
  for (const field of FIELDS) {
    const number = finiteOrNull(raw[field]);
    if (number === undefined) return null;
    health[field] = number;
  }
  if (raw.sensors == null) {
    health.sensors = [];
    return health;
  }
  if (!Array.isArray(raw.sensors)) return null;
  const sensors: { label: string; value: string }[] = [];
  for (const item of raw.sensors) {
    if (!item || typeof item !== "object") return null;
    const sensor = item as { label?: unknown; value?: unknown };
    if (typeof sensor.label !== "string" || typeof sensor.value !== "string") return null;
    sensors.push({ label: sensor.label, value: sensor.value });
  }
  health.sensors = sensors;
  return health;
}

function asSnapshot(value: unknown): StatsSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const snapshot = value as { at?: unknown; health?: unknown };
  if (!Number.isFinite(snapshot.at)) return null;
  const health = asHealth(snapshot.health);
  if (!health) return null;
  return { at: snapshot.at as number, health };
}

export function readStatsBook(raw: string | null): Record<string, StatsSnapshot> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const book: Record<string, StatsSnapshot> = {};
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

export function mergeStatsBook(
  book: Record<string, StatsSnapshot>,
  publicKey: string,
  snapshot: StatsSnapshot,
): Record<string, StatsSnapshot> {
  return { ...book, [publicKey.toLowerCase()]: snapshot };
}

export function statsFor(book: Record<string, StatsSnapshot>, publicKey: string): StatsSnapshot | null {
  return book[publicKey.toLowerCase()] ?? null;
}

/** A failed read keeps the previous stats. A successful read replaces them. */
export function applyStatsRead(current: StatsSnapshot | null, health: StoredHealth | null, at: number): StatsSnapshot | null {
  if (!health) return current;
  return { at, health };
}

export function loadStatsSnapshot(publicKey: string): StatsSnapshot | null {
  if (typeof window === "undefined" || !publicKey) return null;
  try {
    return statsFor(readStatsBook(window.localStorage.getItem(BOOK_KEY)), publicKey);
  } catch {
    return null;
  }
}

export function saveStatsSnapshot(publicKey: string, snapshot: StatsSnapshot): void {
  if (typeof window === "undefined" || !publicKey) return;
  try {
    const book = readStatsBook(window.localStorage.getItem(BOOK_KEY));
    window.localStorage.setItem(BOOK_KEY, JSON.stringify(mergeStatsBook(book, publicKey, snapshot)));
  } catch {
    // The numbers still show for this visit.
  }
}
