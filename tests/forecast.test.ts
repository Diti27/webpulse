import { describe, expect, it } from "vitest";
import { Forecaster, type Sample } from "@/engine/pulse/forecast";
import type { Cell } from "@/engine/world";

/** A 1 km route in 20 m cells, all good except a dead patch at 200–220 m. */
function map(dead: Partial<Cell> = { q: 0.1 }, samples = 100): Cell[] {
  return Array.from({ length: 50 }, (_, i) => ({
    index: i,
    start: i * 20,
    end: (i + 1) * 20,
    q: 0.86,
    samples,
    ...(i === 10 ? dead : {}),
  }));
}

const goodSamples = (now: number): Sample[] => [0, 1, 2, 3].map((k) => ({ t: now - (3 - k) * 1000, q: 0.9, ok: true }));

describe("forecast: map layer (known bad places + position + speed)", () => {
  it("warns 15 s before reaching a known dead patch", () => {
    const f = new Forecaster().update(10000, 50, 10, goodSamples(10000), map());
    expect(f.level).toBe("imminent");
    expect(f.etaS).toBeCloseTo(15);
    expect(f.source).toBe("map");
  });

  it("further away it is only a 'watch'", () => {
    const f = new Forecaster().update(10000, 0, 10, goodSamples(10000), map());
    expect(f.level).toBe("watch");
    expect(f.etaS).toBeCloseTo(20);
  });

  it("ignores map cells with too little evidence", () => {
    const f = new Forecaster().update(10000, 50, 10, goodSamples(10000), map({ q: 0.1 }, 2));
    expect(f.level).toBe("good");
  });

  it("uses how OFTEN a place was bad (sensitivity is adjustable)", () => {
    const cells = map({ q: 0.6, badRate: 0.3 });
    expect(new Forecaster().update(10000, 50, 10, goodSamples(10000), cells).level).toBe("imminent");
    expect(new Forecaster({ badRateThreshold: 0.5 }).update(10000, 50, 10, goodSamples(10000), cells).level).toBe("good");
  });

  it("keeps looking ahead while the vehicle waits at a stop", () => {
    const f = new Forecaster().update(10000, 160, 0, goodSamples(10000), map());
    expect(f.level).toBe("imminent");
  });
});

describe("forecast: trend layer (signal falling fast, no map needed)", () => {
  it("predicts a drop once the fall persists for 2 probes (debounced)", () => {
    const falling: Sample[] = [0.9, 0.8, 0.7, 0.6, 0.5].map((q, k) => ({ t: k * 1000, q, ok: true }));
    const fc = new Forecaster({ useMap: false });
    expect(fc.update(3000, 0, 10, falling.slice(0, 4), map()).level).toBe("good"); // one probe: not yet
    const f = fc.update(4000, 0, 10, falling, map());
    expect(f.source).toBe("trend");
    expect(f.level).toBe("imminent");
    expect(f.etaS).toBeCloseTo(2, 0); // (0.5 − 0.3) / 0.1 per second
  });

  it("trend-only signals are NOT user alerts — they only make the app quietly cautious", async () => {
    const { isAlert } = await import("@/engine/pulse/forecast");
    const { decide } = await import("@/engine/pulse/policy");
    const falling: Sample[] = [0.9, 0.8, 0.7, 0.6, 0.5].map((q, k) => ({ t: k * 1000, q, ok: true }));
    const fc = new Forecaster({ useMap: false });
    fc.update(3000, 0, 10, falling.slice(0, 4), map());
    const f = fc.update(4000, 0, 10, falling, map());
    expect(isAlert(f)).toBe(false);
    const l = decide(f, true);
    expect(l.resourceLoading).toBe("on-demand"); // no big prefetch
    expect(l.compute).toBe("cloud"); // no model switch
    expect(l.compression).toBe(true); // but cheap savings are on
  });

  it("map-backed warnings show the spot's real track record", async () => {
    const { describeEvidence } = await import("@/engine/pulse/forecast");
    const f = new Forecaster().update(10000, 50, 10, goodSamples(10000), map({ q: 0.6, badRate: 0.41 }));
    expect(describeEvidence(f)).toContain("41% of past trips");
  });

  it("stays calm when the signal is stable", () => {
    const f = new Forecaster({ useMap: false }).update(4000, 0, 10, goodSamples(4000), map());
    expect(f.level).toBe("good");
  });
});

describe("forecast: live state does not flap", () => {
  it("needs two good probes in a row before leaving offline mode", () => {
    const fc = new Forecaster({ useMap: false });
    const s: Sample[] = [{ t: 0, q: 0.9, ok: true }];
    fc.update(0, 0, 0, s, []);
    s.push({ t: 1000, q: 0, ok: false });
    expect(fc.update(1000, 0, 0, s, []).level).toBe("degraded");
    s.push({ t: 2000, q: 0.9, ok: true });
    expect(fc.update(2000, 0, 0, s, []).level).toBe("degraded");
    s.push({ t: 3000, q: 0.9, ok: true });
    expect(fc.update(3000, 0, 0, s, []).level).toBe("recovering");
  });
});
