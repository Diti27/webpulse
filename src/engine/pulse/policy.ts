// ACT: turns a forecast into decisions for the 7 levers named in the problem statement.

import type { Forecast, Level } from "./forecast";

export interface Levers {
  resourceLoading: "on-demand" | "prefetching" | "cache-only";
  apiCalls: "send-all" | "defer-low-priority" | "queue-all";
  syncIntervalMs: number | null; // null = paused
  media: "full" | "lite" | "text";
  compression: boolean;
  caching: "normal" | "precache" | "offline-ready";
  compute: "cloud" | "device";
}

const TABLE: Record<Level, Levers> = {
  good: {
    resourceLoading: "on-demand",
    apiCalls: "send-all",
    syncIntervalMs: 2000,
    media: "full",
    compression: false,
    caching: "normal",
    compute: "cloud",
  },
  recovering: {
    resourceLoading: "on-demand",
    apiCalls: "defer-low-priority",
    syncIntervalMs: 4000,
    media: "lite",
    compression: true,
    caching: "normal",
    compute: "cloud",
  },
  watch: {
    resourceLoading: "prefetching",
    apiCalls: "send-all",
    syncIntervalMs: 5000,
    media: "lite",
    compression: true,
    caching: "precache",
    compute: "cloud",
  },
  imminent: {
    resourceLoading: "prefetching",
    apiCalls: "defer-low-priority",
    syncIntervalMs: 15000,
    media: "lite",
    compression: true,
    caching: "offline-ready",
    compute: "device",
  },
  degraded: {
    resourceLoading: "cache-only",
    apiCalls: "queue-all",
    syncIntervalMs: null,
    media: "text",
    compression: true,
    caching: "offline-ready",
    compute: "device",
  },
};

/** Trend-only signal: cheap, invisible caution — no big downloads, no alerts. */
const CAUTIOUS: Levers = {
  resourceLoading: "on-demand",
  apiCalls: "defer-low-priority",
  syncIntervalMs: 5000,
  media: "lite",
  compression: true,
  caching: "normal",
  compute: "cloud",
};

export function decide(f: Forecast, modelReady: boolean): Levers {
  const trendOnly = f.source === "trend" && (f.level === "watch" || f.level === "imminent");
  const l = { ...(trendOnly ? CAUTIOUS : TABLE[f.level]) };
  if (l.compute === "device" && !modelReady) l.compute = "cloud";
  return l;
}

// ---- Smart download budget ----------------------------------------------------------
// "We have ~eta seconds at ~kbps before the drop. Which resources are worth fetching?"
// A 0/1 knapsack, solved greedily by value per KB (fast, and near-optimal for small lists).

export interface PrefetchItem {
  id: string;
  label: string;
  sizeKB: number;
  value: number;
}

export function budgetKB(f: Forecast): number {
  if (f.etaS === null) return 0;
  const usableSeconds = Math.max(0, f.etaS - 1); // keep a safety margin
  return (f.predictedKbps * usableSeconds) / 8 * 0.6;
}

export function planPrefetch(items: PrefetchItem[], budget: number): PrefetchItem[] {
  const sorted = [...items].sort((a, b) => b.value / b.sizeKB - a.value / a.sizeKB);
  const chosen: PrefetchItem[] = [];
  let used = 0;
  for (const it of sorted) {
    if (it.value <= 0) continue;
    if (used + it.sizeKB <= budget) {
      chosen.push(it);
      used += it.sizeKB;
    }
  }
  return chosen;
}
