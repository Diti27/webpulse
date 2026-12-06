// The simulated world: a delivery route through a city with places where the network is bad.
// "trueQuality" is the real network the phone experiences (hidden from the app).
// "coverage map" is what the crowd has measured before — that is what WebPulse can see.

import { clamp, hash01, valueNoise } from "./rng";

export const ROUTE_LENGTH = 1600; // metres
export const SPEED = 8; // metres per second (~29 km/h, a scooter in city traffic)
export const TRIP_MS = (ROUTE_LENGTH / SPEED) * 1000; // 200 s
export const CELL_M = 20; // coverage map resolution (metres along the route)

export type ZoneKind = "basement" | "tunnel" | "weak" | "surprise" | "chaos";

export interface Zone {
  id: string;
  start: number; // metres
  end: number;
  depth: number; // network quality inside the zone (0 = dead)
  label: string;
  inMap: boolean; // has the crowd measured it before?
  kind: ZoneKind;
  rampIn?: number; // metres over which signal fades before the zone (small = sudden drop, e.g. a lift)
}

export interface Cell {
  index: number;
  start: number;
  end: number;
  q: number; // average quality measured by the crowd (0..1)
  samples: number; // how many measurements back this cell
  badRate?: number; // share of past measurements here that were unusable (0..1)
}

export const DEFAULT_ZONES: Zone[] = [
  { id: "z1", start: 440, end: 560, depth: 0, label: "Basement parking", inMap: true, kind: "basement" },
  { id: "z2", start: 720, end: 810, depth: 0.22, label: "Crowded flyover", inMap: true, kind: "weak" },
  { id: "z3", start: 1000, end: 1180, depth: 0, label: "Underpass tunnel", inMap: true, kind: "tunnel" },
  { id: "z4", start: 1350, end: 1420, depth: 0.03, label: "Lift lobby (sudden, unmapped)", inMap: false, kind: "surprise", rampIn: 6 },
];

const RAMP_IN = 70; // signal fades over ~70 m before a dead zone
const RAMP_OUT = 25;

function smooth(x: number) {
  const c = clamp(x);
  return c * c * (3 - 2 * c);
}

/** Multiplier (0..1) a zone applies at position s. */
export function zoneFactor(z: Zone, s: number): number {
  const rampIn = z.rampIn ?? RAMP_IN;
  if (s < z.start - rampIn || s > z.end + RAMP_OUT) return 1;
  if (s < z.start) return 1 - (1 - z.depth) * smooth((s - (z.start - rampIn)) / rampIn);
  if (s <= z.end) return z.depth;
  return z.depth + (1 - z.depth) * smooth((s - z.end) / RAMP_OUT);
}

/** Anything the apps can ride through: the synthetic city route, or a real recorded trip. */
export interface WorldLike {
  zones: Zone[];
  cells: Cell[];
  routeLength: number; // metres
  tripMs: number; // when the ride ends
  position(tMs: number): number;
  trueQuality(tMs: number): number;
  report(s0: number, s1: number, measuredQ: number): void;
  addZone(z: Zone): void;
}

export class World implements WorldLike {
  zones: Zone[];
  routeLength = ROUTE_LENGTH;
  tripMs = TRIP_MS;
  readonly seed: number;
  cells: Cell[];

  constructor(seed: number, zones: Zone[] = DEFAULT_ZONES, learned?: Cell[]) {
    this.seed = seed;
    this.zones = zones.map((z) => ({ ...z }));
    this.cells = learned ? learned.map((c) => ({ ...c })) : this.buildCrowdMap();
  }

  position(tMs: number): number {
    return Math.min(ROUTE_LENGTH, (SPEED * tMs) / 1000);
  }

  /** The real network quality at time t (0 = no signal, 1 = excellent). */
  trueQuality(tMs: number): number {
    const s = this.position(tMs);
    const tSec = tMs / 1000;
    const base = 0.8 + 0.15 * valueNoise(this.seed, tSec, 7);
    let cap = 1;
    for (const z of this.zones) cap = Math.min(cap, zoneFactor(z, s));
    const jitter = (valueNoise(this.seed + 11, tSec, 1.3) - 0.5) * 0.08;
    return clamp(base * cap + jitter * cap);
  }

  /** Historical, crowd-sourced coverage map. Slightly imperfect on purpose (real maps are). */
  private buildCrowdMap(): Cell[] {
    const cells: Cell[] = [];
    const known = this.zones.filter((z) => z.inMap);
    for (let i = 0; i * CELL_M < ROUTE_LENGTH; i++) {
      const mid = i * CELL_M + CELL_M / 2;
      let cap = 1;
      for (const z of known) {
        const shift = (hash01(this.seed + 3, i) - 0.5) * 16; // historical boundary error ±8 m
        cap = Math.min(cap, zoneFactor(z, mid + shift));
      }
      const q = clamp(0.86 * cap + (hash01(this.seed + 5, i) - 0.5) * 0.06);
      const samples = Math.round(40 + hash01(this.seed + 9, i) * 260);
      cells.push({ index: i, start: i * CELL_M, end: (i + 1) * CELL_M, q, samples });
    }
    return cells;
  }

  addZone(z: Zone) {
    this.zones.push({ ...z });
    if (z.inMap) {
      for (const c of this.cells) {
        const mid = (c.start + c.end) / 2;
        c.q = Math.min(c.q, clamp(0.86 * zoneFactor(z, mid)));
      }
    }
  }

  /** Crowd learning: a phone reports the quality it measured while travelling from s0 to s1. */
  report(s0: number, s1: number, measuredQ: number) {
    const a = Math.max(0, Math.floor(Math.min(s0, s1) / CELL_M));
    const b = Math.min(this.cells.length - 1, Math.floor(Math.max(s0, s1) / CELL_M));
    for (let i = a; i <= b; i++) {
      const c = this.cells[i];
      // A "dead" reading is trusted more: a false alarm costs a little prefetching, a missed one costs lost work.
      const w = measuredQ < 0.3 ? 0.75 : 0.5;
      c.q = c.q * (1 - w) + measuredQ * w;
      c.samples += 1;
    }
  }
}
