// Runs one delivery trip: the same rider, the same route and the same network, through both apps,
// and keeps score. Used by the live demo (step by step) and by the benchmark (as fast as possible).

import { SimClock, yieldMacrotask } from "./clock";
import { BAD_Q, SimNetwork } from "./network";
import { mulberry32 } from "./rng";
import { LocalTransport, ServerCore, type LaneStats, type Transport } from "./server";
import { NormalApp, PulseApp, type Intent } from "./clients";
import { DEFAULT_ZONES, ROUTE_LENGTH, World, type Cell, type WorldLike, type Zone } from "./world";

export type LaneName = "normal" | "safe" | "pulse";

export interface ScriptStep {
  s: number; // metres along the route where the rider does this
  intent: Intent;
  label: string;
}

export const SCRIPT: ScriptStep[] = [
  { s: 40, intent: { kind: "orders" }, label: "Load today's orders" },
  { s: 120, intent: { kind: "open", orderId: "1" }, label: "Open order #1" },
  { s: 250, intent: { kind: "deliver", orderId: "1" }, label: "Deliver #1 + photo" },
  { s: 300, intent: { kind: "open", orderId: "2" }, label: "Open order #2" },
  { s: 405, intent: { kind: "pay", orderId: "2", amount: 320 }, label: "Collect ₹320 (entering basement)" },
  { s: 470, intent: { kind: "deliver", orderId: "2" }, label: "Deliver #2 in basement" },
  { s: 520, intent: { kind: "open", orderId: "3" }, label: "Open order #3 (no signal)" },
  { s: 1040, intent: { kind: "deliver", orderId: "3" }, label: "Deliver #3 in tunnel" },
  { s: 1100, intent: { kind: "open", orderId: "4" }, label: "Open order #4 (no signal)" },
  { s: 1340, intent: { kind: "pay", orderId: "4", amount: 560 }, label: "Collect ₹560 (lift lobby)" },
  { s: 1480, intent: { kind: "deliver", orderId: "4" }, label: "Deliver #4" },
];

const SETTLE_MS = 30000; // after the route ends, give queued work time to finish

export interface Score {
  errorsShown: number;
  failedActions: number;
  lostActions: number;
  duplicateDeliveries: number;
  doubleCharges: number;
  blockedS: number;
  captionGapS: number;
  pointsLost: number;
  dataUpMB: number;
  failedRequests: number;
}

export interface Accuracy {
  drops: number;
  warned: number; // drops announced at least 3 s in advance
  avgLeadS: number;
  alarmSeconds: number;
  falseAlarmSeconds: number;
}

/** Spread the same rider actions over a route of a different length. */
export function scaleScript(routeLength: number): ScriptStep[] {
  const k = routeLength / ROUTE_LENGTH;
  return SCRIPT.map((st) => ({ ...st, s: st.s * k }));
}

export interface SimOptions {
  seed: number;
  world?: WorldLike; // a real recorded trip instead of the synthetic city
  script?: ScriptStep[];
  zones?: Zone[];
  learned?: Cell[];
  learn?: boolean;
  transport: (lane: LaneName) => Transport;
}

export class Simulation {
  readonly clock = new SimClock();
  readonly world: WorldLike;
  readonly script: ScriptStep[];
  readonly normal: NormalApp;
  readonly safe: PulseApp; // strong baseline: offline-first + idempotent, but no prediction
  readonly pulse: PulseApp;
  readonly normalNet: SimNetwork;
  readonly pulseNet: SimNetwork;
  readonly safeNet: SimNetwork;
  finished = false;
  history: { t: number; trueQ: number; measuredQ: number }[] = [];
  stats: Partial<Record<LaneName, LaneStats>> = {};
  firedSteps = new Set<number>();

  private stopped = false;
  private finishing = false;
  private transports: Record<LaneName, Transport>;
  private lastHistory = -1e9;
  private lastAcc = -1e9;
  private lastStats = -1e9;
  // accuracy tracking
  private acc = { drops: 0, warned: 0, leadSum: 0, alarmSec: 0, falseSec: 0 };
  private warnStart: number | null = null;
  private wasBad = false;
  private lastBadAt = -1e9;
  private badTimes: number[] = [];
  private pendingAlarms: number[] = [];

  constructor(opts: SimOptions) {
    this.world = opts.world ?? new World(opts.seed, opts.zones ?? DEFAULT_ZONES, opts.learned);
    this.script = opts.script ?? (opts.world ? scaleScript(opts.world.routeLength) : SCRIPT);
    this.transports = { normal: opts.transport("normal"), safe: opts.transport("safe"), pulse: opts.transport("pulse") };
    this.normalNet = new SimNetwork(this.world, this.clock, mulberry32(opts.seed * 7 + 1));
    this.pulseNet = new SimNetwork(this.world, this.clock, mulberry32(opts.seed * 7 + 1));
    this.safeNet = new SimNetwork(this.world, this.clock, mulberry32(opts.seed * 7 + 1));
    const base = {
      clock: this.clock,
      world: this.world,
      tripOver: () => this.clock.now >= this.world.tripMs,
      stopped: () => this.stopped,
      learn: opts.learn ?? true,
    };
    this.normal = new NormalApp({ ...base, net: this.normalNet, transport: this.transports.normal });
    this.pulse = new PulseApp({ ...base, net: this.pulseNet, transport: this.transports.pulse });
    this.safe = new PulseApp({ ...base, learn: false, net: this.safeNet, transport: this.transports.safe }, false);
    this.normal.start();
    this.safe.start();
    this.pulse.start();
  }

  get position() {
    return this.world.position(this.clock.now);
  }

  get trueQ() {
    return this.world.trueQuality(this.clock.now);
  }

  get progress() {
    return Math.min(1, this.clock.now / this.world.tripMs);
  }

  private stepping = false;

  async step(dtMs: number) {
    if (this.finished || this.finishing || this.stepping) return;
    this.stepping = true;
    try {
      await this.clock.advanceAsync(dtMs);
      this.afterAdvance();
    } finally {
      this.stepping = false;
    }
  }

  private afterAdvance() {
    const now = this.clock.now;
    const s = this.position;

    this.script.forEach((step, idx) => {
      if (!this.firedSteps.has(idx) && s >= step.s) {
        this.firedSteps.add(idx);
        this.normal.enqueue(step.intent);
        this.safe.enqueue(step.intent);
        this.pulse.enqueue(step.intent);
      }
    });

    this.pulse.tick();
    this.safe.tick();

    if (now - this.lastHistory >= 500) {
      this.lastHistory = now;
      this.history.push({ t: now, trueQ: this.trueQ, measuredQ: this.pulse.forecast.measuredQ });
    }
    if (now - this.lastAcc >= 1000) {
      this.lastAcc = now;
      this.trackAccuracy(now);
    }
    if (now - this.lastStats >= 1000) {
      this.lastStats = now;
      void this.refreshStats();
    }

    const settled =
      now >= this.world.tripMs + 5000 &&
      this.normal.idle &&
      this.pulse.idle &&
      this.safe.idle &&
      [this.pulse, this.safe].every((a) => a.outbox.length === 0 && a.payments.every((p) => p.state === "paid"));
    if (now >= this.world.tripMs + SETTLE_MS || settled) void this.finish();
  }

  private async finish() {
    this.finishing = true;
    this.stopped = true;
    await this.refreshStats();
    this.finished = true;
  }

  async refreshStats() {
    const [n, s, p] = await Promise.all([
      this.transports.normal.call<LaneStats>("stats"),
      this.transports.safe.call<LaneStats>("stats"),
      this.transports.pulse.call<LaneStats>("stats"),
    ]);
    this.stats = { normal: n, safe: s, pulse: p };
  }

  /** Chaos Lab: add a dead zone the coverage map doesn't know about (or does, if inMap). */
  addZone(z: Zone) {
    this.world.addZone(z);
  }

  private trackAccuracy(now: number) {
    const bad = this.trueQ < BAD_Q;
    const f = this.pulse.forecast;
    const warning = (f.level === "watch" || f.level === "imminent") && f.etaS !== null && f.etaS <= 30;

    if (!bad) {
      if (warning) this.warnStart ??= now;
      else this.warnStart = null;
      if (f.level === "imminent") {
        this.acc.alarmSec++;
        this.pendingAlarms.push(now);
      }
    }
    if (bad && !this.wasBad && now - this.lastBadAt > 3000) {
      this.acc.drops++;
      const lead = this.warnStart !== null ? (now - this.warnStart) / 1000 : 0;
      if (lead >= 3) {
        this.acc.warned++;
        this.acc.leadSum += lead;
      }
      this.warnStart = null;
    }
    if (bad) {
      this.lastBadAt = now;
      this.badTimes.push(now);
    }
    this.wasBad = bad;

    // An "imminent" alarm is false if no degradation happened within the next 20 s.
    while (this.pendingAlarms.length && now - this.pendingAlarms[0] >= 20000) {
      const a = this.pendingAlarms.shift()!;
      if (!this.badTimes.some((t) => t > a && t <= a + 20000)) this.acc.falseSec++;
    }
  }

  accuracy(): Accuracy {
    const a = this.acc;
    return {
      drops: a.drops,
      warned: a.warned,
      avgLeadS: a.warned ? a.leadSum / a.warned : 0,
      alarmSeconds: a.alarmSec,
      falseAlarmSeconds: a.falseSec,
    };
  }

  score(lane: LaneName): Score {
    const app = lane === "normal" ? this.normal : lane === "safe" ? this.safe : this.pulse;
    const net = lane === "normal" ? this.normalNet : lane === "safe" ? this.safeNet : this.pulseNet;
    const st = this.stats[lane];
    const deliveries = st?.deliveries ?? {};
    const charges = st?.charges ?? {};
    const sumExtra = (r: Record<string, number>) => Object.values(r).reduce((a, n) => a + Math.max(0, n - 1), 0);

    let lost = 0;
    let pointsLost = 0;
    if (this.finished) {
      for (const id of app.intended.deliveries) if (!(deliveries[id] > 0)) lost++;
      for (const id of app.intended.payments) if (!(charges[id] > 0)) lost++;
      const stillOnDevice = app instanceof PulseApp ? app.bufferedPoints : 0;
      pointsLost = Math.max(0, app.metrics.pointsGenerated - (st?.locationPoints ?? 0) - stillOnDevice);
    } else {
      lost = app.metrics.failedActions && lane === "normal" ? countAbandoned(this.normal.log) : 0;
    }

    return {
      errorsShown: app.metrics.errorsShown,
      failedActions: app.metrics.failedActions,
      lostActions: lost,
      duplicateDeliveries: sumExtra(deliveries),
      doubleCharges: sumExtra(charges),
      blockedS: app.metrics.blockedMs / 1000,
      captionGapS: app.metrics.captionGapMs / 1000,
      pointsLost,
      dataUpMB: net.upKB / 1000,
      failedRequests: net.failed,
    };
  }
}

function countAbandoned(log: { text: string }[]) {
  return log.filter((l) => l.text.includes("NOT saved") || l.text.includes("abandoned")).length;
}

/** Run a whole trip without UI, as fast as possible (benchmark). */
export async function runHeadless(seed: number, zones?: Zone[]) {
  const core = new ServerCore();
  const sim = new Simulation({
    seed,
    zones,
    learn: false,
    transport: (lane) => new LocalTransport(core, `bench-${seed}`, lane),
  });
  while (!sim.finished) {
    await sim.step(100);
    await yieldMacrotask();
  }
  return { normal: sim.score("normal"), safe: sim.score("safe"), pulse: sim.score("pulse"), accuracy: sim.accuracy() };
}
