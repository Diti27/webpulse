import { describe, expect, it } from "vitest";
import { budgetKB, decide, planPrefetch, type PrefetchItem } from "@/engine/pulse/policy";
import type { Forecast, Level } from "@/engine/pulse/forecast";

function forecast(level: Level, etaS: number | null, predictedKbps = 8000): Forecast {
  return { level, etaS, durationS: null, confidence: 0.9, source: "map", measuredQ: 0.8, predictedKbps, pastBadRate: null };
}

const ITEMS: PrefetchItem[] = [
  { id: "order", label: "Order details", sizeKB: 30, value: 10 },
  { id: "tiles", label: "Map tiles", sizeKB: 400, value: 6 },
  { id: "promo", label: "Promo video", sizeKB: 8000, value: 0.2 },
  { id: "junk", label: "Worthless", sizeKB: 1, value: 0 },
];

describe("download budget", () => {
  it("is zero when no drop is expected", () => {
    expect(budgetKB(forecast("good", null))).toBe(0);
  });

  it("= bandwidth × (seconds left − 1 s margin) × 60% safety", () => {
    // 8000 kbps × 10 s / 8 bits × 0.6 = 6000 KB
    expect(budgetKB(forecast("imminent", 11))).toBeCloseTo(6000);
  });

  it("picks the most valuable items per KB that fit", () => {
    expect(planPrefetch(ITEMS, 500).map((i) => i.id)).toEqual(["order", "tiles"]);
    expect(planPrefetch(ITEMS, 100).map((i) => i.id)).toEqual(["order"]);
  });

  it("never wastes budget on items worth nothing", () => {
    expect(planPrefetch(ITEMS, 100000).map((i) => i.id)).not.toContain("junk");
  });
});

describe("lever decisions", () => {
  it("good network: normal behaviour", () => {
    const l = decide(forecast("good", null), false);
    expect(l).toMatchObject({ resourceLoading: "on-demand", apiCalls: "send-all", syncIntervalMs: 2000, media: "full", compute: "cloud" });
  });

  it("drop imminent: prefetch, defer low-priority calls, sync less, compress", () => {
    const l = decide(forecast("imminent", 10), true);
    expect(l).toMatchObject({ resourceLoading: "prefetching", apiCalls: "defer-low-priority", syncIntervalMs: 15000, compression: true, compute: "device" });
  });

  it("moves AI on-device only if the model is already downloaded", () => {
    expect(decide(forecast("imminent", 10), false).compute).toBe("cloud");
    expect(decide(forecast("degraded", 0), true).compute).toBe("device");
  });

  it("offline: queue everything and pause sync", () => {
    const l = decide(forecast("degraded", 0), true);
    expect(l.apiCalls).toBe("queue-all");
    expect(l.syncIntervalMs).toBeNull();
    expect(l.media).toBe("text");
  });
});
