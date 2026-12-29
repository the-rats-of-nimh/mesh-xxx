const SCOPE_PACKET = 0x1c;

/** Case is kept: the firmware hashes the name as written, so #IMW and #imw are different regions. */
export function normalizeRegion(raw: string): string {
  return raw.trim().replace(/^#+/, "");
}

/** A default-scope frame is either just the code, or the code plus a 31-byte name. */
export function parseScopeFrame(frame: Uint8Array): { handled: true; name: string | null } | { handled: false } {
  if (frame.length === 0 || frame[0] !== SCOPE_PACKET) return { handled: false };
  if (frame.length < 32) return { handled: true, name: null };
  const nameBytes = frame.subarray(1, 32);
  const end = nameBytes.indexOf(0);
  const slice = end === -1 ? nameBytes : nameBytes.subarray(0, end);
  const name = normalizeRegion(new TextDecoder().decode(slice));
  return { handled: true, name: name || null };
}

export async function regionTransportKey(name: string): Promise<Uint8Array> {
  const region = normalizeRegion(name);
  const bytes = new TextEncoder().encode(`#${region}`);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(hash).subarray(0, 16);
}

export function scopeCommand(name: string, key: Uint8Array): Uint8Array {
  const frame = new Uint8Array(1 + 31 + 16);
  frame[0] = 0x3f;
  const encoded = new TextEncoder().encode(normalizeRegion(name)).subarray(0, 30);
  frame.set(encoded, 1);
  frame.set(key.subarray(0, 16), 32);
  return frame;
}
