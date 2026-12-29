import type { RadioSelf } from "../pathbook/types.ts";

function pair(lat: number, lon: number): { lat: number; lon: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  if (Math.abs(lat) < 0.01 && Math.abs(lon) < 0.01) return null;
  return { lat, lon };
}

function micro(view: DataView, offset: number): { lat: number; lon: number } | null {
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  return pair(view.getInt32(offset, true) / 1_000_000, view.getInt32(offset + 4, true) / 1_000_000);
}

function floats(view: DataView, offset: number): { lat: number; lon: number } | null {
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  return pair(view.getFloat32(offset, true), view.getFloat32(offset + 4, true));
}

function publicKeyOf(frame: Uint8Array): string | undefined {
  if (frame.length < 36) return undefined;
  const key = [...frame.subarray(4, 36)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return /^0+$/.test(key) ? undefined : key;
}

function readName(frame: Uint8Array): string {
  if (frame.length <= 58) return "This radio";
  const text = new TextDecoder().decode(frame.subarray(58)).replace(/\0/g, "").trim();
  if (!text || text.length > 40) return "This radio";
  return text;
}

/** Pinned advert position from a SELF_INFO frame. Not a GPS fix. */
export function parseSelfFrame(frame: Uint8Array): RadioSelf {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  // Current firmware: lat/lon immediately after the 32-byte key (offset 36).
  // Older frames left 12 reserved bytes there and stored the pin after them.
  const found =
    micro(view, 36) ??
    floats(view, 36) ??
    micro(view, 48) ??
    floats(view, 48) ??
    null;
  return {
    name: readName(frame),
    lat: found?.lat ?? null,
    lon: found?.lon ?? null,
    answered: true,
    publicKey: publicKeyOf(frame),
  };
}

/** What this radio is actually transmitting. The wire stores MHz × 1000, and kHz × 1000 for bandwidth. */
export function describeRadio(self: RadioSelf | undefined): string {
  const radio = self?.radio;
  if (!radio || !radio.freqHz) return "";
  const mhz = (radio.freqHz / 1000).toFixed(3);
  const bw = (radio.bwHz / 1000).toFixed(1);
  const text = `${mhz} MHz · BW ${bw} kHz · SF${radio.sf} · CR${radio.cr}`;
  return onUsFrequency(self) && radio.bwHz === 62_500 && radio.sf === 7 ? text : `${text}. Not the US mesh preset.`;
}

export function onUsFrequency(self: RadioSelf | undefined): boolean {
  return self?.radio?.freqHz === 910_525;
}
