// Turns a real recorded trip into something the apps can "ride through".
// Ground truth = the throughput the phone really measured each second.
// What the app knows live = GPS (when available) + dead reckoning in tunnels + a crowd map built
// ONLY from other trips on the same route (the trip being tested is never in its own map).

import { BAD_Q } from "../network";
import type { Cell, WorldLike, Zone } from "../world";
import { buildReference, project, type RefPoint, type Trace } from "./hsdpa";

/** 100 kbps (3G-era "unusable") maps to the app's BAD_Q threshold. */
export const REF_KBPS = 100 / (BAD_Q * BAD_Q);
export const DATASET_CELL_M = 50;

export function qFromKbps(kbps: number): number {
  return Math.max(0, Math.min(1, Math.sqrt(kbps / REF_KBPS)));
}

export interface PreparedTrace {
  trace: Trace;
  t: number[]; // seconds since start
  kbps: number[];
  q: number[];
  sTrue: number[]; // position along the route, gaps interpolated afterwards (for maps + truth)
  sLive: number[]; // position the app would know in real time (dead reckoning when GPS is lost)
  noFix: boolean[]; // no new GPS fix this second (tunnel / indoor)
  sKnown: boolean[]; // position is trustworthy (a fix, or between two fixes ≤ 120 s apart)
}

export function chooseReference(traces: Trace[]): RefPoint[] {
  let best: RefPoint[] = [];
  for (const tr of traces) {
    const ref = buildReference(tr);
    const len = ref.length ? ref[ref.length - 1].s : 0;
    const bestLen = best.length ? best[best.length - 1].s : 0;
    if (len > bestLen) best = ref;
  }
  return best;
}

export function prepare(trace: Trace, ref: RefPoint[]): PreparedTrace {
  const n = trace.samples.length;
  const raw: number[] = new Array(n).fill(NaN);
  const noFix: boolean[] = new Array(n).fill(true);
  for (let i = 0; i < n; i++) {
    const x = trace.samples[i];
    const prev = trace.samples[i - 1];
    const fresh = x.lat !== 0 && x.lon !== 0 && !(prev && prev.lat === x.lat && prev.lon === x.lon);
    if (!fresh) continue;
    const p = project(ref, x.lat, x.lon);
    if (p.off < 250) {
      raw[i] = p.s;
      noFix[i] = false;
    }
  }

  // sTrue: interpolate between fixes (uses the future — only for building maps and ground truth)
  const sTrue = raw.slice();
  const known = raw.map((v, i) => (Number.isNaN(v) ? -1 : i)).filter((i) => i >= 0);
  if (known.length) {
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(sTrue[i])) continue;
      const after = known.find((k) => k > i);
      const before = [...known].reverse().find((k) => k < i);
      if (before === undefined) sTrue[i] = raw[after!];
      else if (after === undefined) sTrue[i] = raw[before];
      else sTrue[i] = raw[before] + ((raw[after] - raw[before]) * (i - before)) / (after - before);
    }
  } else sTrue.fill(0);

  // sLive: what a phone knows right now — last fix + speed × time since (capped at 40 s)
  const sLive: number[] = new Array(n).fill(0);
  let lastS = known.length ? raw[known[0]] : 0;
  let lastT = trace.samples[0]?.t ?? 0;
  let v = 0;
  for (let i = 0; i < n; i++) {
    const t = trace.samples[i].t;
    if (!Number.isNaN(raw[i])) {
      const dt = t - lastT;
      if (dt > 0) v = v * 0.7 + Math.max(0, Math.min(40, (raw[i] - lastS) / dt)) * 0.3;
      lastS = raw[i];
      lastT = t;
      sLive[i] = lastS;
    } else {
      sLive[i] = lastS + v * Math.min(40, t - lastT);
    }
  }

  const sKnown: boolean[] = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(raw[i])) {
      sKnown[i] = true;
      continue;
    }
    const after = known.find((k) => k > i);
    const before = [...known].reverse().find((k) => k < i);
    if (after !== undefined && before !== undefined) {
      sKnown[i] = trace.samples[after].t - trace.samples[before].t <= 120;
    }
  }

  const kbps = trace.samples.map((x) => x.kbps);
  return { trace, t: trace.samples.map((x) => x.t), kbps, q: kbps.map(qFromKbps), sTrue, sLive, noFix, sKnown };
}

export function buildCells(train: PreparedTrace[], routeLength: number): Cell[] {
  const nCells = Math.ceil(routeLength / DATASET_CELL_M) + 1;
  const sum = new Array(nCells).fill(0);
  const cnt = new Array(nCells).fill(0);
  const bad = new Array(nCells).fill(0);
  for (const p of train) {
    for (let i = 0; i < p.q.length; i++) {
      if (!p.sKnown[i]) continue; // don't pile up samples whose position is unknown
      const c = Math.floor(p.sTrue[i] / DATASET_CELL_M);
      if (c < 0 || c >= nCells) continue;
      sum[c] += p.q[i];
      cnt[c] += 1;
      if (p.q[i] < BAD_Q) bad[c] += 1;
    }
  }
  return sum.map((s, i) => ({
    index: i,
    start: i * DATASET_CELL_M,
    end: (i + 1) * DATASET_CELL_M,
    q: cnt[i] ? s / cnt[i] : 0.86,
    samples: cnt[i],
    badRate: cnt[i] ? bad[i] / cnt[i] : 0,
  }));
}

/** A real recorded trip as a world the simulation can run. */
export class TraceWorld implements WorldLike {
  zones: Zone[] = [];
  cells: Cell[];
  routeLength: number;
  tripMs: number;

  constructor(
    private p: PreparedTrace,
    cells: Cell[],
    routeLength: number,
  ) {
    this.cells = cells.map((c) => ({ ...c }));
    this.routeLength = routeLength;
    this.tripMs = (p.t[p.t.length - 1] + 1) * 1000;
  }

  private idx(tMs: number) {
    const sec = tMs / 1000;
    let i = Math.min(this.p.t.length - 1, Math.max(0, Math.floor(sec)));
    while (i > 0 && this.p.t[i] > sec) i--;
    while (i < this.p.t.length - 1 && this.p.t[i + 1] <= sec) i++;
    return i;
  }

  position(tMs: number) {
    return Math.min(this.routeLength, this.p.sLive[this.idx(tMs)]);
  }

  trueQuality(tMs: number) {
    return this.p.q[this.idx(tMs)];
  }

  report() {
    // Evaluation is leave-one-out: the test trip must not teach its own map.
  }

  addZone() {}
}
