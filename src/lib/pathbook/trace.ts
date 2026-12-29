import { pathIdFor, recordReturn } from "./book.ts";
import { kmBetween, type Place } from "./los.ts";
import type { Book, Hop, Repeater, TraceAttempt } from "./types.ts";

export type TraceNode = { hash: string; name: string; lat: number; lon: number };
export type SnrReading = { hash: string; snr: number };

function km(a: Place, b: Place): number {
  return kmBetween(a, b);
}

/** Outbound hashes, then the return leg back toward us, without repeating the far end. */
export function roundTrip(outbound: string[]): string[] {
  const hops = outbound.map((hash) => hash.toLowerCase()).filter((hash) => hash.length >= 2);
  if (hops.length <= 1) return hops;
  return [...hops, ...hops.slice(0, -1).reverse()];
}

export function traceBytes(outbound: string[]): Uint8Array {
  const full = roundTrip(outbound);
  const bytes = new Uint8Array(full.length);
  full.forEach((hash, index) => {
    bytes[index] = Number.parseInt(hash.slice(0, 2), 16);
  });
  return bytes;
}

export function snrDb(byte: number): number {
  const signed = byte > 127 ? byte - 256 : byte;
  return signed / 4;
}

/** SNRs for the outbound hops only. Later bytes belong to the return leg. */
export function outboundSnrs(outboundLength: number, raw: ArrayLike<number>): number[] {
  const snrs: number[] = [];
  const count = Math.min(outboundLength, raw.length);
  for (let index = 0; index < count; index += 1) snrs.push(snrDb(raw[index] ?? 0));
  return snrs;
}

export function readingsFrom(full: string[], raw: ArrayLike<number>): SnrReading[] {
  const readings: SnrReading[] = [];
  const count = Math.min(full.length, raw.length);
  for (let index = 0; index < count; index += 1) {
    const hash = full[index]?.toLowerCase().slice(0, 2);
    if (!hash) continue;
    readings.push({ hash, snr: snrDb(raw[index] ?? 0) });
  }
  return readings;
}

const HEAR_KM = 28;
/** Clear line of sight at SF7, 62.5 kHz, 22 dBm. About 50 miles. */
const HOP_KM = 80;
const NEXT_HOP_KM = 161;

function keyOf(hash: string): string {
  return hash.toLowerCase().slice(0, 2);
}

export type PathPlan = { paths: string[][]; note: string };
export type TraceMemory = { reached?: string[][]; missed?: string[] };

type Row = { node: TraceNode; fromPin: number };
type Sight = (a: Place, b: Place) => boolean | null;
type Frontier = { place: Place; hash: string | null; name: string };

function crossTrackKm(from: Place, to: Place, point: Place): number {
  const span = km(from, to);
  if (span < 0.5) return km(from, point);
  const aside = km(from, point);
  const beyond = km(to, point);
  const along = (aside * aside + span * span - beyond * beyond) / (2 * span);
  const square = aside * aside - along * along;
  return square > 0 ? Math.sqrt(square) : 0;
}

function pathKey(hashes: string[]): string {
  return hashes.map(keyOf).join("-");
}

/** Repeaters on the corridor from here toward the pin, not the whole mesh. */
export function corridorNodes(self: Place, target: Place, nodes: TraceNode[]): TraceNode[] {
  return nodes.filter((node) => {
    if (!node.hash || !Number.isFinite(node.lat) || !Number.isFinite(node.lon)) return false;
    if (km(self, node) > 220) return false;
    return km(self, node) <= 30 || crossTrackKm(self, target, node) <= 35;
  });
}

export function sightPairs(self: Place, nodes: TraceNode[]): Array<{ a: Place; b: Place }> {
  const pairs: Array<{ a: Place; b: Place }> = [];
  for (const node of nodes) {
    if (km(self, node) <= HOP_KM) pairs.push({ a: self, b: node });
  }
  for (let left = 0; left < nodes.length; left += 1) {
    for (let right = left + 1; right < nodes.length; right += 1) {
      const a = nodes[left];
      const b = nodes[right];
      if (a && b && km(a, b) <= HOP_KM) pairs.push({ a, b });
    }
  }
  return pairs.sort((a, b) => km(a.a, a.b) - km(b.a, b.b)).slice(0, 36);
}

function rememberKey(book: Book, hashes: string[]): Book {
  const key = pathKey(hashes);
  const misses = book.misses ?? [];
  if (!key || misses.includes(key)) return book;
  return { ...book, misses: [...misses, key].slice(-80) };
}

export function rememberMiss(book: Book, hashes: string[]): Book {
  return rememberKey(book, hashes);
}

export function recordAttempt(book: Book, attempt: TraceAttempt): Book {
  const log = book.log ?? [];
  const next = log.some((item) => item.id === attempt.id)
    ? log.map((item) => (item.id === attempt.id ? attempt : item))
    : [...log, attempt];
  return { ...book, log: next.slice(-80) };
}

/** Shortest untried prefix first. A missed long path still leaves its shorter prefixes to try. */
export function probeOrder(paths: string[][], missed: string[], reached: string[]): string[][] {
  const skip = new Set([...missed, ...reached]);
  const seen = new Set<string>();
  const work: string[][] = [];
  const add = (hashes: string[], includeLast: boolean) => {
    const end = includeLast ? hashes.length : hashes.length - 1;
    for (let length = 1; length <= end; length += 1) {
      const prefix = hashes.slice(0, length).map((hash) => hash.toLowerCase().slice(0, 2));
      const key = prefix.join("-");
      if (!prefix[0] || skip.has(key) || seen.has(key)) continue;
      seen.add(key);
      work.push(prefix);
    }
  };
  for (const path of paths) add(path, true);
  for (const key of missed) add(key.split("-").filter(Boolean), false);
  return work.sort((a, b) => a.length - b.length);
}

/**
 * One segment per call. The target is the repeater nearest the pin that is still
 * inside one clear hop of the frontier (~50 miles, or 50–100 miles once a segment
 * has answered). Paths are walked backward from that target, and a path already
 * traced is not returned again.
 */
export function proposePaths(
  self: Place,
  pin: Place,
  nodes: TraceNode[],
  memory: TraceMemory = {},
  sees?: Sight,
): PathPlan {
  const rows: Row[] = nodes
    .filter((node) => node.hash && Number.isFinite(node.lat) && Number.isFinite(node.lon))
    .map((node) => ({ node: { ...node, hash: keyOf(node.hash) }, fromPin: km(node, pin) }));
  const byHash = new Map(rows.map((row) => [row.node.hash, row]));
  const reached = (memory.reached ?? []).map((path) => path.map(keyOf)).filter((path) => path.length > 0);
  const missed = new Set(memory.missed ?? []);
  for (const path of reached) missed.add(pathKey(path));
  const sight = (a: Place, b: Place) => (sees ? sees(a, b) !== false : true);

  const furthest = (): Frontier => {
    let best: Row | null = null;
    for (const path of reached) {
      const row = byHash.get(path[path.length - 1] ?? "");
      if (!row) continue;
      if (!best || row.fromPin < best.fromPin) best = row;
    }
    return best ? { place: best.node, hash: best.node.hash, name: best.node.name } : { place: self, hash: null, name: "you" };
  };

  const targetsFrom = (frontier: Frontier, minKm: number, maxKm: number): Row[] =>
    rows
      .filter((row) => row.node.hash !== frontier.hash)
      .filter((row) => row.fromPin + 3 < km(frontier.place, pin))
      .filter((row) => {
        const step = km(frontier.place, row.node);
        return step >= minKm && step <= maxKm;
      })
      .filter((row) => crossTrackKm(frontier.place, pin, row.node) <= 35 || km(frontier.place, row.node) <= 20)
      .sort((a, b) => a.fromPin - b.fromPin);

  const prefixOf = (frontier: Frontier): string[] | null => {
    if (!frontier.hash) return [];
    const paths = reached.filter((path) => path[path.length - 1] === frontier.hash);
    return paths.sort((a, b) => a.length - b.length)[0] ?? null;
  };

  const backs = (frontier: Frontier, target: Row): string[][] => {
    const found: string[][] = [];
    const queue: Array<{ path: string[]; head: Row }> = [{ path: [target.node.hash], head: target }];
    const seen = new Set<string>();
    while (queue.length > 0 && found.length < 6) {
      const state = queue.shift();
      if (!state) break;
      const key = state.path.join("-");
      if (seen.has(key)) continue;
      seen.add(key);
      const home = frontier.hash
        ? state.head.node.hash === frontier.hash && state.path.length > 1
        : km(self, state.head.node) <= HEAR_KM;
      if (home) {
        found.push([...state.path].reverse());
        continue;
      }
      if (state.path.length >= 4) continue;
      const next = rows
        .filter((row) => !state.path.includes(row.node.hash))
        .filter((row) => {
          const step = km(state.head.node, row.node);
          return step > 0.4 && step <= HOP_KM && km(frontier.place, row.node) + 2 < km(frontier.place, state.head.node);
        })
        .filter((row) => sight(row.node, state.head.node))
        .filter((row) => !frontier.hash || row.node.hash === frontier.hash || crossTrackKm(frontier.place, target.node, row.node) <= 30)
        .sort((a, b) => km(a.node, state.head.node) - km(b.node, state.head.node));
      for (const row of next.slice(0, 3)) queue.push({ path: [...state.path, row.node.hash], head: row });
    }
    return found;
  };

  let frontier = { place: self, hash: null as string | null, name: "you" };
  for (let hop = 0; hop < 5; hop += 1) {
    const minKm = frontier.hash ? HOP_KM * 0.6 : 8;
    const maxKm = frontier.hash ? NEXT_HOP_KM : HOP_KM + 10;
    let targets = targetsFrom(frontier, minKm, maxKm);
    if (targets.length === 0 && !frontier.hash) targets = targetsFrom(frontier, 8, NEXT_HOP_KM);
    const lead = targets[0];
    if (!lead) {
      const where = frontier.hash ? frontier.name : "you";
      return { paths: [], note: `No repeater within 100 miles of ${where} is closer to this pin.` };
    }
    const prefix = prefixOf(frontier);
    if (prefix == null) {
      frontier = furthest();
      continue;
    }
    const fresh: string[][] = [];
    for (const target of targets.slice(0, 4)) {
      for (const segment of backs(frontier, target)) {
        const full = frontier.hash ? [...prefix.slice(0, -1), ...segment] : segment;
        const first = byHash.get(full[0] ?? "");
        if (!first || km(self, first.node) > HEAR_KM) continue;
        if (!frontier.hash && !sight(self, first.node)) continue;
        if (missed.has(pathKey(full)) || fresh.some((path) => pathKey(path) === pathKey(full))) continue;
        fresh.push(full);
        if (fresh.length >= 3) break;
      }
      if (fresh.length >= 3) break;
    }
    const solid = reached.filter((path) => targets.some((target) => path[path.length - 1] === target.node.hash)).length;
    if (solid >= 3 || (fresh.length === 0 && solid > 0)) {
      const advanced = furthest();
      if (advanced.hash && advanced.hash !== frontier.hash) {
        frontier = advanced;
        continue;
      }
    }
    if (fresh.length === 0) {
      return {
        paths: [],
        note: `Every line of sight from ${frontier.name} toward ${lead.node.name} has already been traced.`,
      };
    }
    const miles = Math.round(km(frontier.place, lead.node) / 1.609);
    const from = frontier.hash ? frontier.name : "you";
    return {
      paths: fresh,
      note: `Segment from ${from} to ${lead.node.name}, ${miles} mi. ${fresh.length} new path${fresh.length === 1 ? "" : "s"}.`,
    };
  }
  return { paths: [], note: "No further segment is in range." };
}

export function paintRepeaters(repeaters: Repeater[], readings: SnrReading[]): Repeater[] {
  if (readings.length === 0) return repeaters;
  const latest = new Map<string, number>();
  for (const reading of readings) latest.set(reading.hash.toLowerCase().slice(0, 2), reading.snr);
  return repeaters.map((repeater) => {
    const snr = latest.get(repeater.hash.toLowerCase().slice(0, 2));
    return snr == null ? repeater : { ...repeater, snr };
  });
}

export function storeTrace(book: Book, repeaters: Repeater[], outbound: string[], snrs: number[], at: number): Book {
  const hops: Hop[] = outbound.map((hash) => {
    const key = hash.toLowerCase().slice(0, 2);
    const match = repeaters.find((repeater) => repeater.hash.toLowerCase().slice(0, 2) === key);
    return { hash: key, name: match?.name ?? key };
  });
  if (hops.length === 0) return book;
  const next = recordReturn(book, hops, at);
  const id = pathIdFor(hops);
  return {
    ...next,
    candidates: next.candidates.map((candidate) =>
      candidate.id === id ? { ...candidate, trace: { at, snrs: snrs.slice(0, hops.length) } } : candidate,
    ),
  };
}
