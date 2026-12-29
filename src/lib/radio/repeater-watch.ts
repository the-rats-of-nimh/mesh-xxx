import { useEffect, useState } from "react";
import { readNeighbours, readRepeater } from "@/lib/radio/link";
import {
  applyNeighborRead,
  loadNeighborSnapshot,
  nextRefreshAt,
  saveNeighborSnapshot,
  type NeighborSnapshot,
} from "@/lib/radio/neighbor-cache";
import { applyStatsRead, loadStatsSnapshot, saveStatsSnapshot, type StatsSnapshot } from "@/lib/radio/stats-cache";

export type RepeaterWatch = {
  stats: StatsSnapshot | null;
  error: string;
  reading: boolean;
  nextAt: number;
  busy: boolean;
  neighbors: NeighborSnapshot | null;
  neighborNote: string;
  listeners: Set<() => void>;
};

const watches = new Map<string, RepeaterWatch>();
let activeKey = "";
let timer = 0;

function notify(watch: RepeaterWatch) {
  for (const listener of watch.listeners) listener();
}

function clearTimer() {
  window.clearTimeout(timer);
  timer = 0;
}

function createWatch(key: string): RepeaterWatch {
  return {
    stats: loadStatsSnapshot(key),
    error: "",
    reading: false,
    nextAt: 0,
    busy: false,
    neighbors: loadNeighborSnapshot(key),
    neighborNote: "",
    listeners: new Set(),
  };
}

function watchFor(key: string): RepeaterWatch {
  const id = key.toLowerCase();
  const existing = watches.get(id);
  if (existing) {
    if (!existing.stats) existing.stats = loadStatsSnapshot(id);
    if (!existing.neighbors) existing.neighbors = loadNeighborSnapshot(id);
    return existing;
  }
  const created = createWatch(id);
  watches.set(id, created);
  return created;
}

async function pull(key: string, watch: RepeaterWatch) {
  if (watch.busy) return;
  watch.busy = true;
  watch.reading = true;
  notify(watch);
  try {
    try {
      const health = await readRepeater(key);
      const snapshot = applyStatsRead(watch.stats, health, Date.now());
      if (snapshot) {
        watch.stats = snapshot;
        saveStatsSnapshot(key, snapshot);
      }
      watch.error = "";
    } catch (error) {
      watch.error = error instanceof Error ? error.message : "No answer.";
    }
    notify(watch);
    try {
      const result = await readNeighbours(key);
      const snapshot = applyNeighborRead(watch.neighbors, result, Date.now());
      if (snapshot) {
        watch.neighbors = snapshot;
        saveNeighborSnapshot(key, snapshot);
      }
      watch.neighborNote = "";
    } catch (error) {
      watch.neighborNote = error instanceof Error ? error.message : "This repeater did not send a neighbor list.";
    }
  } finally {
    watch.busy = false;
    watch.reading = false;
    notify(watch);
  }
}

function arm(key: string, watch: RepeaterWatch) {
  clearTimer();
  const wait = Math.max(0, watch.nextAt - Date.now());
  timer = window.setTimeout(() => {
    if (activeKey !== key) return;
    const current = watches.get(key);
    if (!current) return;
    current.nextAt = nextRefreshAt(Date.now());
    notify(current);
    arm(key, current);
    void pull(key, current);
  }, wait);
}

function refreshNow(key: string, watch: RepeaterWatch) {
  activeKey = key;
  watch.nextAt = nextRefreshAt(Date.now());
  arm(key, watch);
  void pull(key, watch);
  notify(watch);
}

function focus(key: string, watch: RepeaterWatch) {
  activeKey = key;
  const due = watch.nextAt <= Date.now();
  if (due) {
    refreshNow(key, watch);
    return;
  }
  arm(key, watch);
  if ((watch.error || watch.neighborNote) && !watch.busy) void pull(key, watch);
}

/** Ask again now. The next automatic read is fifteen minutes after this one. */
export function refreshRepeater(publicKey: string) {
  const key = publicKey.toLowerCase();
  if (!key) return;
  const watch = watchFor(key);
  if (watch.busy) return;
  refreshNow(key, watch);
}

function ensureWatch(key: string): RepeaterWatch {
  const watch = watchFor(key);
  if (activeKey === key && watch.nextAt > Date.now()) {
    if ((watch.error || watch.neighborNote) && !watch.busy) void pull(key, watch);
    return watch;
  }
  focus(key, watch);
  return watch;
}

export function useRepeaterWatch(publicKey: string, linked: boolean): RepeaterWatch | null {
  const [, setTick] = useState(0);
  useEffect(() => {
    const key = publicKey.toLowerCase();
    if (!key) return;
    const watch = linked ? ensureWatch(key) : watchFor(key);
    if (!linked && activeKey === key) {
      clearTimer();
      activeKey = "";
    }
    const listener = () => setTick((value) => value + 1);
    watch.listeners.add(listener);
    listener();
    return () => {
      watch.listeners.delete(listener);
      if (watch.listeners.size === 0 && activeKey === key) {
        clearTimer();
        activeKey = "";
      }
    };
  }, [publicKey, linked]);
  if (!publicKey) return null;
  return watches.get(publicKey.toLowerCase()) ?? null;
}
