const GAP_MS = 1500;
const LATE_MS = 2000;

let context: AudioContext | null = null;
let lastAt = -Infinity;

/** Browsers keep sound off until the page is clicked or a key is pressed, so start it on the first one. */
export function armChime(): () => void {
  const wake = () => {
    context ??= new AudioContext();
    if (context.state !== "running") void context.resume().catch(() => undefined);
  };
  window.addEventListener("pointerdown", wake);
  window.addEventListener("keydown", wake);
  return () => {
    window.removeEventListener("pointerdown", wake);
    window.removeEventListener("keydown", wake);
  };
}

/** Two soft notes. Messages that arrive together share one. */
export async function playChime(): Promise<void> {
  if (typeof AudioContext === "undefined") return;
  const now = performance.now();
  if (now - lastAt < GAP_MS) return;
  lastAt = now;
  try {
    context ??= new AudioContext();
    if (context.state !== "running") await context.resume();
    // The browser may hold this until a click. A late sound would point at nothing.
    if (performance.now() - now > LATE_MS) return;
    const start = context.currentTime;
    for (const [index, pitch] of [660, 880].entries()) {
      const at = start + index * 0.16;
      const tone = context.createOscillator();
      const level = context.createGain();
      tone.frequency.value = pitch;
      level.gain.setValueAtTime(0.0001, at);
      level.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
      level.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
      tone.connect(level).connect(context.destination);
      tone.start(at);
      tone.stop(at + 0.42);
    }
  } catch {
    // No sound device, or sound is blocked. The contact still flashes.
  }
}
