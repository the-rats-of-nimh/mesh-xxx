import type { Hop } from "../pathbook/types.ts";

/** Null when the radio has no path. Zero is a direct path, with no repeater in between. */
export function pathHopCount(outPathLen: number): number | null {
  if (outPathLen === -1) return null;
  const raw = (outPathLen < 0 ? outPathLen + 256 : outPathLen) & 0xff;
  if (raw === 0xff) return null;
  return raw & 0x3f;
}
export function decodePath(outPathLen: number, outPath: ArrayLike<number>): string[] {
  if (outPathLen === -1) return [];
  const raw = (outPathLen < 0 ? outPathLen + 256 : outPathLen) & 0xff;
  if (raw === 0xff) return [];
  const hopCount = raw & 0x3f;
  const hashSize = ((raw >> 6) & 0x03) + 1;
  const bytesNeeded = hopCount * hashSize;
  if (hashSize <= 3 && hopCount > 0 && bytesNeeded <= 64 && bytesNeeded <= outPath.length) {
    const hops: string[] = [];
    for (let hop = 0; hop < hopCount; hop += 1) {
      let hex = "";
      for (let byte = 0; byte < hashSize; byte += 1) {
        hex += (outPath[hop * hashSize + byte] ?? 0).toString(16).padStart(2, "0");
      }
      hops.push(hex);
    }
    return hops;
  }
  if (raw < 64) return [];
  let end = Math.min(outPath.length, 64);
  while (end > 0 && outPath[end - 1] === 0) end -= 1;
  const hops: string[] = [];
  for (let index = 0; index < end; index += 1) hops.push((outPath[index] ?? 0).toString(16).padStart(2, "0"));
  return hops;
}

/**
 * What to write before a stats or neighbor request.
 * Null means the repeater is already on the radio: leave its path alone.
 * 0xFF is a flood, used only when the repeater is not stored yet.
 * A zero-hop path reaches a repeater next to this radio and nothing further,
 * so an unknown path must not be replaced with one.
 */
export function pathLenToInstall(existing: number | null | undefined): number | null {
  if (existing == null) return 0xff;
  return null;
}

/** A direct send that got no answer may be a flood that was overwritten. Try once as a flood. */
export function refloodDirectMiss(outPathLen: number): boolean {
  return pathHopCount(outPathLen) === 0;
}

export function packPath(hops: Hop[], direct = false): { len: number; bytes: Uint8Array } {
  const bytes = new Uint8Array(64);
  if (hops.length === 0) return { len: direct ? 0 : 0xff, bytes };
  const hashSize = Math.max(1, Math.round(hops[0]?.hash.length ?? 2) / 2);
  let offset = 0;
  for (const hop of hops) {
    for (let index = 0; index < hop.hash.length; index += 2) {
      if (offset >= 64) break;
      bytes[offset] = Number.parseInt(hop.hash.slice(index, index + 2), 16);
      offset += 1;
    }
  }
  const len = ((hashSize - 1) << 6) | (hops.length & 0x3f);
  return { len, bytes };
}

export const FAVORITE_FLAG = 0x01;

export function isFavorite(flags: number): boolean {
  return (flags & FAVORITE_FLAG) !== 0;
}
