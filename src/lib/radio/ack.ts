/** A flood's reply is itself flooded back, and has been seen to take over 4 seconds. */
const FLOOD_FLOOR_MS = 10_000;

/** How long to wait before the next path. A short radio estimate cannot retire a multi-hop route. */
export function ackDeadline(estimate: number, hops: number, flood = false): number {
  let radio = 5000;
  if (Number.isFinite(estimate) && estimate > 0) {
    const ms = estimate >= 50 ? estimate : estimate * 1000;
    radio = Math.round(ms) + 1000;
  }
  const floor = flood ? FLOOD_FLOOR_MS : Math.max(4000, (Math.max(0, hops) + 1) * 3000);
  return Math.min(20000, Math.max(radio, floor));
}
