/** How long to wait before the next path. A short radio estimate cannot retire a multi-hop route. */
export function ackDeadline(estimate: number, hops: number): number {
  let radio = 5000;
  if (Number.isFinite(estimate) && estimate > 0) {
    const ms = estimate >= 50 ? estimate : estimate * 1000;
    radio = Math.round(ms) + 1000;
  }
  const floor = Math.max(4000, (Math.max(0, hops) + 1) * 3000);
  return Math.min(20000, Math.max(radio, floor));
}

/**
 * The acknowledgement does not name a path. Prefer the path the radio just learned
 * when it is one of the paths this send already tried. Revise it if it was counted as a miss.
 */
export function ackCredit(tried: readonly string[], current: string | null, learned: string | null): string | null {
  const pathId = learned && tried.includes(learned) ? learned : current;
  if (!pathId) return null;
  return pathId;
}

export function ackWasMiss(pathId: string, failed: readonly string[]): boolean {
  return failed.includes(pathId);
}
