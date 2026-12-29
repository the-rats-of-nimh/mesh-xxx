import { describeRadio } from "./self.ts";
import type { RadioSelf } from "../pathbook/types.ts";

/** Mountain West mesh. Frequency is kHz (MHz × 1000). Bandwidth is Hz (kHz × 1000). */
export const US_MESH = { freqKhz: 910_525, bwHz: 62_500, sf: 7, cr: 5 } as const;

const BANDWIDTHS = [62_500, 125_000, 250_000, 500_000];

export type RadioSetup = {
  name: string;
  region: string;
  freqHz: number;
  bwHz: number;
  sf: number;
  cr: number;
  txPower: number;
  lat: number | null;
  lon: number | null;
};

export type SetupDraft = {
  name: string;
  region: string;
  mhz: string;
  bwKhz: string;
  sf: string;
  cr: string;
  txPower: string;
  writePin: boolean;
  lat: number | null;
  lon: number | null;
  maxTxPower: number;
};

export function cleanSetup(draft: SetupDraft): { ok: true; setup: RadioSetup } | { ok: false; error: string } {
  const name = draft.name.trim();
  if (!name || name.length > 31) return { ok: false, error: "The name has to be 1 to 31 characters." };
  const region = draft.region.trim().replace(/^#+/, "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,14}$/.test(region)) return { ok: false, error: "The region looks wrong." };
  const freqKhz = hzFrom(draft.mhz, 1000);
  if (freqKhz == null || freqKhz < 300_000 || freqKhz > 960_000) return { ok: false, error: "Frequency has to be in MHz." };
  const bwHz = hzFrom(draft.bwKhz, 1000);
  if (bwHz == null || !BANDWIDTHS.includes(bwHz)) return { ok: false, error: "Bandwidth has to be 62.5, 125, 250, or 500 kHz." };
  const sf = whole(draft.sf);
  if (sf == null || sf < 7 || sf > 12) return { ok: false, error: "Spreading factor has to be 7 to 12." };
  const cr = whole(draft.cr);
  if (cr == null || cr < 5 || cr > 8) return { ok: false, error: "Coding rate has to be 5 to 8." };
  const txPower = whole(draft.txPower);
  const cap = draft.maxTxPower > 0 ? draft.maxTxPower : 22;
  if (txPower == null || txPower < 1 || txPower > cap) return { ok: false, error: `TX power has to be 1 to ${cap} dBm.` };
  if (draft.writePin && (draft.lat == null || draft.lon == null)) return { ok: false, error: "Set a pin before writing one to the radio." };
  return {
    ok: true,
    setup: {
      name,
      region,
      freqHz: freqKhz,
      bwHz,
      sf,
      cr,
      txPower,
      lat: draft.writePin ? draft.lat : null,
      lon: draft.writePin ? draft.lon : null,
    },
  };
}

/** Ready only when the radio reports the settings that were just written. */
export function setupVerdict(self: RadioSelf | undefined, region: string, expected: RadioSetup): string {
  const radio = self?.radio;
  if (!radio) return "The radio came back, but it did not report its settings.";
  const problems: string[] = [];
  if (radio.freqHz !== expected.freqHz || radio.bwHz !== expected.bwHz || radio.sf !== expected.sf || radio.cr !== expected.cr) {
    problems.push(describeRadio(self) || "The radio settings did not stick.");
  }
  if (region.trim().toLowerCase() !== expected.region) problems.push(`Region is ${region || "unset"}, not ${expected.region}.`);
  if (problems.length > 0) return problems.join(" ");
  return `Ready. ${describeRadio(self)} Region ${expected.region}.`;
}

function hzFrom(text: string, scale: number): number | null {
  const value = Number(text.trim());
  if (!Number.isFinite(value)) return null;
  return Math.round(value * scale);
}

function whole(text: string): number | null {
  const value = Number(text.trim());
  if (!Number.isInteger(value)) return null;
  return value;
}
