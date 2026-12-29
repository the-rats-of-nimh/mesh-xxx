const PAGE = "#10110f";

/** The bubble color used when you have not picked one. */
export const DEFAULT_BUBBLE = "#6eb0c4";

export type BubblePaint = {
  fill: string;
  ink: string;
  flood: string;
  floodInk: string;
};

function channel(hex: string, index: number): number {
  const raw = Number.parseInt(hex.slice(index, index + 2), 16);
  const value = raw / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

function contrast(left: number, right: number): number {
  const [hi, lo] = left > right ? [left, right] : [right, left];
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads more clearly on this fill. */
export function bubbleInk(hex: string): "#10110f" | "#ffffff" {
  const light = luminance(hex);
  return contrast(light, 1) > contrast(light, 0) ? "#ffffff" : "#10110f";
}

function mix(hex: string, into: string, amount: number): string {
  const byte = (index: number) =>
    Math.round(Number.parseInt(hex.slice(index, index + 2), 16) * amount + Number.parseInt(into.slice(index, index + 2), 16) * (1 - amount));
  return `#${[1, 3, 5].map((index) => byte(index).toString(16).padStart(2, "0")).join("")}`;
}

export function normalizeBubble(value: string | null | undefined): string | null {
  if (!value) return null;
  const hex = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(hex) && hex !== DEFAULT_BUBBLE ? hex : null;
}

export function bubblePaint(value: string | null | undefined): BubblePaint {
  const fill = normalizeBubble(value) ?? DEFAULT_BUBBLE;
  const flood = mix(fill, PAGE, 0.32);
  return { fill, ink: bubbleInk(fill), flood, floodInk: bubbleInk(flood) };
}
