// FORECAST: combines three signals into "network will degrade in X seconds (Y% sure)".
//  1. Live    — what the probes measure right now.
//  2. Trend   — is quality falling fast? (works even where the map knows nothing)
//  3. Map     — crowd-sourced coverage map + the user's position, speed and direction.

import { BAD_Q } from "../network";
import type { Cell } from "../world";

export type Level = "good" | "watch" | "imminent" | "degraded" | "recovering";

export interface Sample {
  t: number; // ms
  q: number; // estimated quality 0..1 (0 when the probe failed)
  ok: boolean;
}

export interface Forecast {
  level: Level;
  etaS: number | null; // seconds until degradation (null = none expected within horizon)
  durationS: number | null; // how long the bad patch is expected to last
  confidence: number; // 0..1
  source: "map" | "trend" | "map+trend" | "live" | null;
  measuredQ: number;
  predictedKbps: number; // conservative usable bandwidth until the drop
  /** Map layer: share of past visits where this upcoming spot was unusable (real track record), if known. */
  pastBadRate: number | null;
}

/**
 * Tiered response: only warnings backed by the crowd map become user-visible ALERTS.
 * Trend-only signals (noisy on real data) just make the app quietly cautious.
 */
export function isAlert(f: Forecast): boolean {
  return (f.level === "watch" || f.level === "imminent") && f.source !== "trend";
}

/** Plain-language evidence for a warning. Shows the real track record — never an uncalibrated "% confidence". */
export function describeEvidence(f: Forecast): string {
  if (f.source === "trend") return "signal weakening — quietly saving data (no alert)";
  if (f.pastBadRate !== null) return `known weak spot · unusable on ${Math.round(f.pastBadRate * 100)}% of past trips here`;
  if (f.source === "map" || f.source === "map+trend") return "known dead zone on the crowd map";
  return "";
}

export const HORIZON_S = 60;
const IMMINENT_S = 15;
const MIN_SAMPLES = 5;
const TREND_PERSIST = 2; // probes in a row
const BAD_RATE = 0.25; // default: a place is risky if ≥25% of past visits were unusable there
const MIN_LOOKAHEAD_SPEED = 3; // m/s — a vehicle waiting at a stop will move on; keep looking ahead

function risky(c: Cell, threshold: number): boolean {
  return c.badRate !== undefined ? c.badRate >= threshold : c.q < BAD_Q;
}

export interface ForecasterOptions {
  useMap?: boolean; // ablation switches, used by the dataset evaluation
  useTrend?: boolean;
  /** How often a place must have been bad before we warn about it (sensitivity knob). */
  badRateThreshold?: number;
  /** How many probes in a row the signal must keep falling before the trend layer warns. */
  trendPersist?: number;
}

export class Forecaster {
  constructor(private opts: ForecasterOptions = {}) {}

  private degraded = false;
  private goodStreak = 0;
  private recoveringUntil = 0;
  private lastSample: Sample | null = null; // identity, not timestamp: two probes can share a millisecond
  private trendStreak = 0; // consecutive probes in which the trend layer saw a fall
  private trendStreakSample: Sample | null = null;

  update(now: number, s: number, speed: number, samples: Sample[], cells: Cell[]): Forecast {
    const last = samples[samples.length - 1];
    const measuredQ = last ? last.q : 0.8;

    // ---- 1. Live state with hysteresis (don't flap between offline/online) ----
    if (last && last !== this.lastSample) {
      this.lastSample = last;
      if (!last.ok || last.q < BAD_Q) {
        this.degraded = true;
        this.goodStreak = 0;
      } else if (this.degraded) {
        this.goodStreak++;
        if (this.goodStreak >= 2) {
          this.degraded = false;
          this.recoveringUntil = now + 5000;
        }
      }
    }

    // ---- 2. Map layer: look ahead along the route ----
    let mapEta: number | null = null;
    let mapDur: number | null = null;
    let mapConf = 0;
    let pastBadRate: number | null = null;
    const thr = this.opts.badRateThreshold ?? BAD_RATE;
    if (this.opts.useMap !== false) {
      speed = Math.max(speed, MIN_LOOKAHEAD_SPEED);
      const ahead = s + speed * HORIZON_S;
      for (const c of cells) {
        if (c.end <= s || c.start > ahead) continue;
        if (c.samples < MIN_SAMPLES || !risky(c, thr)) continue;
        mapEta = Math.max(0, (c.start - s) / speed);
        let end = c.end;
        for (const d of cells) if (d.index > c.index && d.start === end && risky(d, thr)) end = d.end;
        mapDur = (end - Math.max(s, c.start)) / speed;
        const evidence = Math.min(1, Math.log10(c.samples) / 2);
        pastBadRate = c.badRate ?? null;
        mapConf = c.badRate !== undefined ? Math.min(0.95, (0.35 + 0.6 * c.badRate) * (0.6 + 0.4 * evidence)) : Math.min(0.95, 0.55 + Math.log10(c.samples) / 6);
        break;
      }
    }

    // ---- 3. Trend layer: linear regression over the last ~6 s of probes ----
    let trendEta: number | null = null;
    let trendConf = 0;
    const recent = samples.filter((x) => now - x.t <= 6000);
    if (recent.length >= 3 && measuredQ >= BAD_Q && this.opts.useTrend !== false) {
      const n = recent.length;
      const mt = recent.reduce((a, x) => a + x.t, 0) / n;
      const mq = recent.reduce((a, x) => a + x.q, 0) / n;
      let num = 0;
      let den = 0;
      for (const x of recent) {
        num += (x.t - mt) * (x.q - mq);
        den += (x.t - mt) ** 2;
      }
      const slopePerS = den > 0 ? (num / den) * 1000 : 0;
      if (slopePerS < -0.025) {
        const eta = (measuredQ - BAD_Q) / -slopePerS;
        if (eta <= 30) {
          trendEta = eta;
          trendConf = Math.min(0.8, 0.35 + -slopePerS * 3);
        }
      }
    }
    // Debounce: one noisy probe must not raise an alarm — the fall has to persist for TREND_PERSIST probes.
    if (last && last !== this.trendStreakSample) {
      this.trendStreakSample = last;
      this.trendStreak = trendEta !== null ? this.trendStreak + 1 : 0;
    }
    if (this.trendStreak < (this.opts.trendPersist ?? TREND_PERSIST)) {
      trendEta = null;
      trendConf = 0;
    }

    // ---- Combine ----
    let etaS: number | null = null;
    let confidence = 0;
    let source: Forecast["source"] = null;
    if (mapEta !== null && trendEta !== null && Math.abs(mapEta - trendEta) < 6) {
      etaS = Math.min(mapEta, trendEta);
      confidence = 1 - (1 - mapConf) * (1 - trendConf);
      source = "map+trend";
    } else if (mapEta !== null) {
      // The map has real evidence of a weak spot ahead: it leads, even if a noisy trend fires earlier.
      // (Previously an earlier trend signal could hide a valid map warning from the user.)
      etaS = mapEta;
      confidence = mapConf;
      source = "map";
    } else if (trendEta !== null) {
      etaS = trendEta;
      confidence = trendConf;
      source = "trend";
    }

    let level: Level;
    if (this.degraded) {
      level = "degraded";
      source = "live";
      confidence = 0.99;
    } else if (etaS !== null && etaS <= IMMINENT_S) level = "imminent";
    else if (etaS !== null) level = "watch";
    else if (now < this.recoveringUntil) level = "recovering";
    else level = "good";

    const predictedKbps = 30000 * measuredQ * measuredQ * 0.7;
    return {
      level,
      etaS: level === "degraded" ? 0 : etaS,
      durationS: mapDur,
      confidence,
      source,
      measuredQ,
      predictedKbps,
      pastBadRate: source === "map" || source === "map+trend" ? pastBadRate : null,
    };
  }
}
