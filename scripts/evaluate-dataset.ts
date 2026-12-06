// Evaluates WebPulse on REAL recorded commute trips (Riiser et al., MMSys 2013, Oslo 3G/HSDPA).
//
// Method (leave-one-out, like a fair ML test):
//   for every trip on a route:
//     1. build the crowd coverage map from all OTHER trips on that route
//     2. replay this trip second by second: the forecaster sees only what a phone would see live
//     3. compare its warnings with what really happened next (recall, precision, F1, false alarms/hour,
//        lead-time spread, calibration)
//     4. replay the same trip through three apps and score them:
//          normal app · strong offline-first app WITHOUT prediction · WebPulse
//
// Output: src/data/dataset-results.json (read by the /results page)
// Usage:  npm run evaluate

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseLog, type Trace } from "../src/engine/dataset/hsdpa";
import { buildCells, chooseReference, prepare, TraceWorld, DATASET_CELL_M, type PreparedTrace } from "../src/engine/dataset/traceWorld";
import { Forecaster, isAlert, type ForecasterOptions, type Sample } from "../src/engine/pulse/forecast";
import { BAD_Q } from "../src/engine/network";
import { Simulation, type Score } from "../src/engine/simulation";
import { LocalTransport, ServerCore } from "../src/engine/server";
import { yieldMacrotask } from "../src/engine/clock";
import type { Cell } from "../src/engine/world";

const DATA = "data/hsdpa";
const MIN_TRIPS = 5;
const OUTAGE_S = 5; // an outage = unusable (<100 kbps) for ≥ 5 s in a row
const SWEEP = [0.1, 0.15, 0.2, 0.25, 0.35, 0.5];
const EPISODE_WINDOW_S = 30; // an alarm is "correct" if a real outage starts within 30 s of it
const MERGE_S = 10; // warnings less than 10 s apart count as ONE alarm (what a user would perceive)
const CALIB_BUCKETS = 5; // confidence 0–20%, 20–40%, …, 80–100%
const LEAD_EDGES = [3, 5, 10, 20, 30, 61]; // warning time buckets: 3–5, 5–10, 10–20, 20–30, 30–60 s

const LABELS: Record<string, { label: string; mode: string }> = {
  "metro.kalbakken-jernbanetorget": { label: "Metro: Kalbakken → Jernbanetorget (tunnels)", mode: "Metro" },
  "tram.ljabru-jernbanetorget": { label: "Tram: Ljabru → Jernbanetorget", mode: "Tram" },
  "tram.jernbanetorget-ljabru": { label: "Tram: Jernbanetorget → Ljabru", mode: "Tram" },
  "bus.ljansbakken-oslo": { label: "Bus: Ljansbakken → Oslo centre", mode: "Bus" },
  "ferry.nesoddtangen-oslo": { label: "Ferry: Nesoddtangen → Oslo", mode: "Ferry" },
  "car.snaroya-smestad": { label: "Car: Snarøya → Smestad", mode: "Car" },
};

type Variant = "reactive" | "trend" | "map" | "webpulse" | "alerts";
const VARIANTS: Record<Variant, ForecasterOptions | null> = {
  reactive: null,
  trend: { useMap: false },
  map: { useTrend: false },
  webpulse: {},
  alerts: {}, // same forecaster, but only what the USER sees: map-backed alerts (trend-only = silent caution)
};

interface ForecastStats {
  drops: number; // real outages
  warned: number; // outages announced ≥ 3 s before they started (true positives)
  leads: number[]; // seconds of warning for each warned outage
  episodes: number; // alarms raised (one continuous warning = one alarm)
  goodEpisodes: number; // alarms followed by a real outage within EPISODE_WINDOW_S
  hours: number; // hours of test data
  calibN: number[]; // per confidence bucket: warning-seconds
  calibHit: number[]; // … of which a real degradation followed within 30 s
}

const emptyStats = (): ForecastStats => ({
  drops: 0,
  warned: 0,
  leads: [],
  episodes: 0,
  goodEpisodes: 0,
  hours: 0,
  calibN: new Array(CALIB_BUCKETS).fill(0),
  calibHit: new Array(CALIB_BUCKETS).fill(0),
});

function mergeInto(a: ForecastStats, b: ForecastStats) {
  a.drops += b.drops;
  a.warned += b.warned;
  a.leads.push(...b.leads);
  a.episodes += b.episodes;
  a.goodEpisodes += b.goodEpisodes;
  a.hours += b.hours;
  for (let i = 0; i < CALIB_BUCKETS; i++) {
    a.calibN[i] += b.calibN[i];
    a.calibHit[i] += b.calibHit[i];
  }
}

const LEVEL_CODE = { good: 0, watch: 1, imminent: 2, degraded: 3, recovering: 4 } as const;

/** Replays one trip through the forecaster. Returns accuracy stats (+ a per-second timeline). */
function evalForecast(p: PreparedTrace, cells: Cell[], opts: ForecasterOptions | null, alertsOnly = false) {
  const st = emptyStats();
  st.hours = (p.t[p.t.length - 1] - p.t[0] + 1) / 3600;
  const isBad = (i: number) => p.q[i] < BAD_Q;

  // Ground truth first: when did real outages start?
  const dropAt: boolean[] = [];
  const outageStarts: number[] = [];
  let lastBad = -1e9;
  for (let i = 0; i < p.q.length; i++) {
    const t = p.t[i] * 1000;
    let sustained = true;
    for (let k = 0; k < OUTAGE_S; k++) if (i + k >= p.q.length || !isBad(i + k)) sustained = false;
    const drop = sustained && t - lastBad > 3000 && (i === 0 || !isBad(i - 1));
    dropAt.push(drop);
    if (drop) outageStarts.push(t);
    if (isBad(i)) lastBad = t;
  }
  const badWithin = (i: number, s: number) => {
    for (let j = i + 1; j < p.q.length && p.t[j] - p.t[i] <= s; j++) if (isBad(j)) return true;
    return false;
  };

  const f = new Forecaster(opts ?? {});
  const samples: Sample[] = [];
  const levels: number[] = [];
  let warnStart: number | null = null;
  let lastWarnT = -1e9;
  let speed = 0;

  for (let i = 0; i < p.q.length; i++) {
    const t = p.t[i] * 1000;

    // 1. An outage starting now counts as warned if a warning began ≥ 3 s earlier.
    if (dropAt[i]) {
      st.drops++;
      if (opts && warnStart !== null && t - warnStart >= 3000) {
        st.warned++;
        st.leads.push(Math.min(60, (t - warnStart) / 1000));
      }
      warnStart = null;
    }

    // 2. The phone measures this second, then forecasts (it never sees the future).
    samples.push({ t, q: p.q[i], ok: p.kbps[i] >= 10 });
    if (samples.length > 40) samples.shift();
    if (i > 0) {
      const dt = p.t[i] - p.t[i - 1];
      if (dt > 0) speed = speed * 0.6 + Math.max(0, (p.sLive[i] - p.sLive[i - 1]) / dt) * 0.4;
    }
    if (!opts) {
      levels.push(isBad(i) ? 3 : 0);
      continue;
    }
    const fc = f.update(t, p.sLive[i], speed, samples, cells);
    levels.push(LEVEL_CODE[fc.level]);
    const raw = fc.level === "watch" || fc.level === "imminent";
    const warning = (alertsOnly ? isAlert(fc) : raw) && fc.etaS !== null && fc.etaS <= 30 && !isBad(i);

    if (warning) {
      warnStart ??= t;
      if (t - lastWarnT > MERGE_S * 1000) {
        // a new alarm — was it followed by a real outage?
        st.episodes++;
        if (outageStarts.some((o) => o >= t && o - t <= EPISODE_WINDOW_S * 1000)) st.goodEpisodes++;
      }
      // calibration: when it says X% confident, how often does degradation really follow?
      // alerts are labelled with the spot's real track record ("unusable on X% of past trips")
      const score = alertsOnly && fc.pastBadRate !== null ? fc.pastBadRate : fc.confidence;
      const b = Math.min(CALIB_BUCKETS - 1, Math.floor(score * CALIB_BUCKETS));
      st.calibN[b]++;
      if (badWithin(i, 30)) st.calibHit[b]++;
      lastWarnT = t;
    } else if (!isBad(i)) warnStart = null;
  }
  return { st, levels, dropAt };
}

async function replayApps(p: PreparedTrace, cells: Cell[], routeLength: number, seed: number) {
  const core = new ServerCore();
  const sim = new Simulation({
    seed,
    world: new TraceWorld(p, cells, routeLength),
    learn: false,
    transport: (lane) => new LocalTransport(core, `ds-${seed}`, lane),
  });
  while (!sim.finished) {
    await sim.step(200);
    await yieldMacrotask();
  }
  return { normal: sim.score("normal"), safe: sim.score("safe"), pulse: sim.score("pulse") };
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

function summarizeOne(s: ForecastStats) {
  const recall = s.drops ? s.warned / s.drops : 0;
  const precision = s.episodes ? s.goodEpisodes / s.episodes : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const sorted = [...s.leads].sort((a, b) => a - b);
  const q = (x: number) => (sorted.length ? sorted[Math.floor(x * (sorted.length - 1))] : 0);
  return {
    drops: s.drops,
    warned: s.warned,
    warnedPct: r1(recall * 100), // recall
    precisionPct: r1(precision * 100),
    f1: Math.round(f1 * 100) / 100,
    alarmsPerHour: s.hours ? r1(s.episodes / s.hours) : 0,
    falseAlarmsPerHour: s.hours ? r1((s.episodes - s.goodEpisodes) / s.hours) : 0,
    medianLeadS: r1(median(s.leads)),
    leadP25: r1(q(0.25)),
    leadP75: r1(q(0.75)),
    leadBuckets: LEAD_EDGES.slice(0, -1).map((lo, k) => ({
      range: `${lo}–${LEAD_EDGES[k + 1] === 61 ? 60 : LEAD_EDGES[k + 1]} s`,
      n: s.leads.filter((x) => x >= lo && x < LEAD_EDGES[k + 1]).length,
    })),
    calibration: s.calibN
      .map((n, k) => ({ range: `${k * 20}–${(k + 1) * 20}%`, n, observedPct: n ? r1((s.calibHit[k] / n) * 100) : 0 }))
      .filter((c) => c.n > 0),
  };
}

function summarize(m: Record<Variant, ForecastStats>) {
  const o = {} as Record<Variant, ReturnType<typeof summarizeOne>>;
  for (const v of Object.keys(m) as Variant[]) o[v] = summarizeOne(m[v]);
  return o;
}

function sweepSummary(m: Record<string, ForecastStats>) {
  return SWEEP.map((thr) => ({ threshold: thr, ...summarizeOne(m[thr]) }));
}

function avgScore(list: Score[]): Score {
  const keys = Object.keys(list[0]) as (keyof Score)[];
  const o = {} as Score;
  for (const k of keys) o[k] = r1(list.reduce((a, s) => a + s[k], 0) / list.length);
  return o;
}

async function main() {
  const routesOut = [];
  const totals = { routes: 0, trips: 0, hours: 0, samples: 0, allRoutes: 0, allTrips: 0, allHours: 0 };
  const ablation: Record<Variant, ForecastStats> = { reactive: emptyStats(), trend: emptyStats(), map: emptyStats(), webpulse: emptyStats(), alerts: emptyStats() };
  const sweepAll: Record<string, ForecastStats> = {};
  const appTotals: { normal: Score[]; safe: Score[]; pulse: Score[] } = { normal: [], safe: [], pulse: [] };

  for (const route of readdirSync(DATA).sort()) {
    if (!readdirSync(join(DATA, route), { withFileTypes: true }).length) continue;
    const files = readdirSync(join(DATA, route)).filter((f) => f.endsWith(".log")).sort();
    if (!files.length) continue;
    const traces: Trace[] = files.map((f) => parseLog(route, f.replace(/^report\.|\.log$/g, ""), readFileSync(join(DATA, route, f), "utf8")));
    const secs = traces.reduce((a, t) => a + t.samples.length, 0);
    totals.allRoutes++;
    totals.allTrips += traces.length;
    totals.allHours += secs / 3600;
    if (traces.length < MIN_TRIPS || !LABELS[route]) continue;

    const ref = chooseReference(traces);
    const routeLength = ref[ref.length - 1].s;
    const prepared = traces.map((t) => prepare(t, ref));
    totals.routes++;
    totals.trips += traces.length;
    totals.hours += secs / 3600;
    totals.samples += secs;

    const perVariant: Record<Variant, ForecastStats> = { reactive: emptyStats(), trend: emptyStats(), map: emptyStats(), webpulse: emptyStats(), alerts: emptyStats() };
    const routeApps: { normal: Score[]; safe: Score[]; pulse: Score[] } = { normal: [], safe: [], pulse: [] };
    const sweep: Record<string, ForecastStats> = {};
    let repeatHits = 0;
    let repeatTotal = 0;
    let showcase: { id: string; drops: number; timeline: unknown } | null = null;

    for (let i = 0; i < prepared.length; i++) {
      const test = prepared[i];
      const cells = buildCells(prepared.filter((_, j) => j !== i), routeLength);

      // Do outage seconds happen where OTHER trips were also bad? ("dead zones are places")
      for (let k = 0; k + OUTAGE_S <= test.q.length; k++) {
        let out = true;
        for (let m = 0; m < OUTAGE_S; m++) if (test.q[k + m] >= BAD_Q) out = false;
        if (!out || !test.sKnown[k]) continue;
        const c = cells[Math.floor(test.sTrue[k] / DATASET_CELL_M)];
        if (!c || c.samples < 5) continue;
        repeatTotal++;
        if ((c.badRate ?? 0) >= 0.2) repeatHits++;
      }

      for (const v of Object.keys(VARIANTS) as Variant[]) {
        const { st, levels, dropAt } = evalForecast(test, cells, VARIANTS[v], v === "alerts");
        mergeInto(perVariant[v], st);
        if (v === "webpulse" && (!showcase || st.drops > showcase.drops)) {
          showcase = {
            id: test.trace.id,
            drops: st.drops,
            timeline: {
              t: test.t,
              kbps: test.kbps.map((x) => Math.round(x)),
              level: levels,
              drop: dropAt.map((d) => (d ? 1 : 0)),
              noFix: test.noFix.map((d) => (d ? 1 : 0)),
            },
          };
        }
      }

      for (const thr of SWEEP) {
        const { st } = evalForecast(test, cells, { badRateThreshold: thr }, true);
        mergeInto((sweep[thr] ??= emptyStats()), st);
        mergeInto((sweepAll[thr] ??= emptyStats()), st);
      }

      const apps = await replayApps(test, cells, routeLength, i + 1);
      for (const lane of ["normal", "safe", "pulse"] as const) {
        routeApps[lane].push(apps[lane]);
        appTotals[lane].push(apps[lane]);
      }
      process.stdout.write(".");
    }

    for (const v of Object.keys(VARIANTS) as Variant[]) mergeInto(ablation[v], perVariant[v]);

    // Map for display: built from ALL trips of the route, sampled along the reference path.
    const allCells = buildCells(prepared, routeLength);
    const noFixCnt = new Array(allCells.length).fill(0);
    const totCnt = new Array(allCells.length).fill(0);
    for (const p of prepared)
      for (let k = 0; k < p.q.length; k++) {
        const c = Math.floor(p.sTrue[k] / DATASET_CELL_M);
        if (c < 0 || c >= allCells.length) continue;
        totCnt[c]++;
        if (p.noFix[k]) noFixCnt[c]++;
      }
    const step = Math.max(1, Math.ceil(ref.length / 400));
    const path = ref
      .filter((_, k) => k % step === 0 || k === ref.length - 1)
      .map((pt) => {
        const c = Math.min(allCells.length - 1, Math.floor(pt.s / DATASET_CELL_M));
        return [r3(pt.lat * 1000) / 1000, r3(pt.lon * 1000) / 1000, r3(allCells[c].q), totCnt[c] ? r3(noFixCnt[c] / totCnt[c]) : 0];
      });

    const allK = prepared.flatMap((p) => p.kbps);
    routesOut.push({
      id: route,
      ...LABELS[route],
      trips: traces.length,
      minutes: Math.round(secs / 60),
      lengthKm: r1(routeLength / 1000),
      medianKbps: Math.round(median(allK)),
      pctBad: r1((allK.filter((k) => k < 100).length / allK.length) * 100),
      repeatRate: repeatTotal ? r1((repeatHits / repeatTotal) * 100) : 0,
      forecast: summarize(perVariant),
      sweep: sweepSummary(sweep),
      apps: { normal: avgScore(routeApps.normal), safe: avgScore(routeApps.safe), pulse: avgScore(routeApps.pulse) },
      path,
      showcase,
    });
    console.log(`\n${route}: done`);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    dataset: {
      name: "Commute Path Bandwidth Traces from 3G Networks (HSDPA)",
      authors: "H. Riiser, P. Vigmostad, C. Griwodz, P. Halvorsen",
      venue: "ACM MMSys 2013, Oslo",
      doi: "10.1145/2483977.2483991",
      url: "https://skulddata.cs.umass.edu/traces/mmsys/2013/pathbandwidth/",
      collected: "Sep 2010 – Apr 2011, Telenor 3G/HSDPA, Oslo (Norway)",
      allRoutes: totals.allRoutes,
      allTrips: totals.allTrips,
      allHours: r1(totals.allHours),
    },
    evaluated: { routes: totals.routes, trips: totals.trips, hours: r1(totals.hours), samples: totals.samples },
    method: { badKbps: 100, outageS: OUTAGE_S, cellM: DATASET_CELL_M, minTrips: MIN_TRIPS, episodeWindowS: EPISODE_WINDOW_S, mergeS: MERGE_S },
    ablation: summarize(ablation),
    sweep: sweepSummary(sweepAll),
    apps: { normal: avgScore(appTotals.normal), safe: avgScore(appTotals.safe), pulse: avgScore(appTotals.pulse), trips: appTotals.normal.length },
    routes: routesOut,
  };
  mkdirSync("src/data", { recursive: true });
  writeFileSync("src/data/dataset-results.json", JSON.stringify(out));
  const w = out.ablation.alerts;
  console.log(`\nWebPulse: recall ${w.warnedPct}% precision ${w.precisionPct}% F1 ${w.f1} alarms/h ${w.alarmsPerHour} false/h ${w.falseAlarmsPerHour} lead median ${w.medianLeadS}s (IQR ${w.leadP25}–${w.leadP75})`);
  console.log("Lead buckets:", JSON.stringify(w.leadBuckets));
  console.log("Calibration:", JSON.stringify(w.calibration));
  for (const v of ["trend", "map", "webpulse"] as const) console.log(v, JSON.stringify({ recall: out.ablation[v].warnedPct, prec: out.ablation[v].precisionPct, f1: out.ablation[v].f1, fph: out.ablation[v].falseAlarmsPerHour }));
  console.log("Sweep:", out.sweep.map((x) => `thr ${x.threshold}: recall ${x.warnedPct}% prec ${x.precisionPct}% F1 ${x.f1} FA/h ${x.falseAlarmsPerHour}`).join(" | "));
  console.log("Apps:", JSON.stringify(out.apps));
}

main();
