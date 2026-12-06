// Two versions of the same delivery-rider app, driven by the same rider on the same route:
//   NormalApp  — how most web apps behave today (react to failures, retry blindly).
//   PulseApp   — the same app using the WebPulse SDK (predict, protect, recover).

import type { SimClock } from "./clock";
import { qualityFromRtt, type SimNetwork } from "./network";
import type { Transport } from "./server";
import { ORDERS } from "./server";
import type { WorldLike } from "./world";
import { Forecaster, describeEvidence, isAlert, type Forecast, type Sample } from "./pulse/forecast";
import { budgetKB, decide, planPrefetch, type Levers, type PrefetchItem } from "./pulse/policy";

export type LogKind = "ok" | "warn" | "err" | "info";
export interface LogEntry {
  t: number;
  text: string;
  kind: LogKind;
}

export interface Metrics {
  errorsShown: number; // error messages the rider saw
  failedActions: number; // tasks the rider had to abandon
  blockedMs: number; // time the rider stood waiting on the app
  captionGapMs: number; // seconds of conversation the deaf user missed
  pointsGenerated: number;
  analyticsGenerated: number;
  prefetchedKB: number;
}

export interface CaptionView {
  text: string;
  source: "cloud" | "device" | "gap" | "idle";
}

export type Intent =
  | { kind: "orders" }
  | { kind: "open"; orderId: string }
  | { kind: "deliver"; orderId: string }
  | { kind: "pay"; orderId: string; amount: number };

export interface Ctx {
  clock: SimClock;
  world: WorldLike;
  net: SimNetwork;
  transport: Transport;
  tripOver: () => boolean;
  stopped: () => boolean;
  learn: boolean;
}

const TRANSCRIPT = [
  "Hi Priya! Did you get the parcel?",
  "Yes, the rider is just coming in now.",
  "Great. Can you check the medicines are sealed?",
  "One second, we're going under the bridge.",
  "No problem, I'm still here.",
  "The box looks fine. Thank you!",
  "Shall we meet at the station after?",
  "Sure, around six works for me.",
  "Perfect. Message me when you leave.",
  "Will do. See you soon!",
];

const PHOTO_KB = { full: 1200, lite: 250, text: 120 } as const;

export abstract class LaneClient {
  log: LogEntry[] = [];
  status: { text: string; kind: LogKind } = { text: "Ready", kind: "info" };
  caption: CaptionView = { text: "", source: "idle" };
  metrics: Metrics = {
    errorsShown: 0,
    failedActions: 0,
    blockedMs: 0,
    captionGapMs: 0,
    pointsGenerated: 0,
    analyticsGenerated: 0,
    prefetchedKB: 0,
  };
  intended = { deliveries: new Set<string>(), payments: new Set<string>() };
  private queue: Intent[] = [];
  private busy = false;

  constructor(protected ctx: Ctx) {}

  get idle() {
    return !this.busy && this.queue.length === 0;
  }

  enqueue(i: Intent) {
    if (i.kind === "deliver") this.intended.deliveries.add(i.orderId);
    if (i.kind === "pay") this.intended.payments.add(i.orderId);
    this.queue.push(i);
    if (!this.busy) void this.runQueue();
  }

  private async runQueue() {
    this.busy = true;
    while (this.queue.length && !this.ctx.stopped()) {
      await this.perform(this.queue.shift()!);
    }
    this.busy = false;
  }

  protected abstract perform(i: Intent): Promise<void>;
  abstract start(): void;
  tick(): void {}

  protected say(text: string, kind: LogKind = "info") {
    this.log.unshift({ t: this.ctx.clock.now, text, kind });
    if (this.log.length > 60) this.log.pop();
  }

  protected setStatus(text: string, kind: LogKind = "info") {
    this.status = { text, kind };
  }

  protected get now() {
    return this.ctx.clock.now;
  }

  protected sleep(ms: number) {
    return this.ctx.clock.sleep(ms);
  }

  /** Runs `fn` while the rider is stuck waiting; adds the time to blockedMs. */
  protected async blocking<T>(fn: () => Promise<T>): Promise<T> {
    const t0 = this.now;
    try {
      return await fn();
    } finally {
      this.metrics.blockedMs += this.now - t0;
    }
  }

  /** Background loop helper: repeat `fn` every `intervalMs()` while the trip runs. */
  protected loop(fn: () => Promise<void> | void, intervalMs: () => number, untilTripOver = true) {
    void (async () => {
      while (!this.ctx.stopped() && !(untilTripOver && this.ctx.tripOver())) {
        await fn();
        await this.sleep(intervalMs());
      }
    })();
  }

  protected captionLine(i: number) {
    return TRANSCRIPT[i % TRANSCRIPT.length];
  }
}

// ======================================================================================
// NORMAL APP — reacts to problems after they happen
// ======================================================================================
export class NormalApp extends LaneClient {
  start() {
    // Location ping every 2 s, sent immediately, lost if it fails.
    this.loop(() => {
      this.metrics.pointsGenerated++;
      void this.ctx.net.request({
        upKB: 1.5,
        downKB: 0.2,
        timeoutMs: 5000,
        server: () => this.ctx.transport.call("ping", { points: 1 }),
      });
    }, () => 2000);

    // Analytics event every 6 s, sent immediately.
    this.loop(() => {
      this.metrics.analyticsGenerated++;
      void this.ctx.net.request({
        upKB: 4,
        downKB: 0.2,
        timeoutMs: 5000,
        server: () => this.ctx.transport.call("analytics", { events: 1 }),
      });
    }, () => 6000);

    // Live captions: always cloud speech-to-text.
    let i = 0;
    let t0 = 0;
    this.loop(async () => {
      t0 = this.now;
      const line = this.captionLine(i++);
      const r = await this.ctx.net.request({ upKB: 16, downKB: 0.3, timeoutMs: 1800 });
      if (r.ok) this.caption = { text: line, source: "cloud" };
      else {
        this.metrics.captionGapMs += 2000;
        this.caption = { text: "Connection lost — captions paused", source: "gap" };
      }
    }, () => Math.max(0, 2000 - (this.now - t0)));
  }

  protected async perform(i: Intent) {
    const net = this.ctx.net;
    const T = this.ctx.transport;
    switch (i.kind) {
      case "orders": {
        this.setStatus("Loading orders…");
        const r = await this.blocking(() =>
          net.request({ upKB: 0.3, downKB: 5, timeoutMs: 8000, server: () => T.call("orders") }),
        );
        if (r.ok) this.say("Orders loaded", "ok");
        else this.fail("Couldn't load orders");
        this.setStatus("Ready");
        return;
      }
      case "open": {
        for (let a = 1; a <= 2; a++) {
          this.setStatus(`Opening order #${i.orderId}…`);
          const r = await this.blocking(() =>
            net.request({ upKB: 0.5, downKB: 30, timeoutMs: 8000, server: () => T.call("order", { orderId: i.orderId }) }),
          );
          if (r.ok) {
            this.say(`Opened order #${i.orderId} (${(r.ms / 1000).toFixed(1)} s)`, "ok");
            this.setStatus("Ready");
            return;
          }
          this.error(`Couldn't load order #${i.orderId}. Try again.`);
          if (a < 2) await this.blocking(() => this.sleep(3000));
        }
        this.fail(`Order #${i.orderId} never loaded`);
        return;
      }
      case "deliver": {
        for (let a = 1; a <= 2; a++) {
          this.setStatus(`Uploading delivery photo #${i.orderId} (1.2 MB)…`);
          const r = await this.blocking(() =>
            net.request({
              upKB: PHOTO_KB.full,
              downKB: 0.3,
              timeoutMs: 10000,
              server: () => T.call("deliver", { orderId: i.orderId }),
            }),
          );
          if (r.ok) {
            this.say(`Delivery #${i.orderId} saved`, "ok");
            this.setStatus("Ready");
            return;
          }
          this.error(`Upload failed for delivery #${i.orderId}`);
          if (a < 2) await this.blocking(() => this.sleep(5000));
        }
        this.fail(`Delivery #${i.orderId} NOT saved — rider gave up`);
        return;
      }
      case "pay": {
        for (let a = 1; a <= 3; a++) {
          this.setStatus(`Collecting ₹${i.amount} for order #${i.orderId}…`);
          const r = await this.blocking(() =>
            net.request({
              upKB: 1,
              downKB: 1,
              timeoutMs: 8000,
              processingMs: 3000,
              server: () => T.call("pay", { orderId: i.orderId, amount: i.amount }),
            }),
          );
          if (r.ok) {
            this.say(`Payment ₹${i.amount} successful (order #${i.orderId})`, "ok");
            this.setStatus("Ready");
            return;
          }
          this.error(`Payment failed ❌ — customer asked to pay again`);
          if (a < 3) await this.blocking(() => this.sleep(4000));
        }
        this.fail(`Payment for order #${i.orderId} abandoned`);
        return;
      }
    }
  }

  private error(text: string) {
    this.metrics.errorsShown++;
    this.say(text, "err");
    this.setStatus(text, "err");
  }

  private fail(text: string) {
    this.metrics.failedActions++;
    this.say(text, "err");
    this.setStatus(text, "err");
  }
}

// ======================================================================================
// PULSE APP — same app with the WebPulse SDK: Sense → Forecast → Act → Recover
// ======================================================================================

type Priority = 0 | 1 | 2; // 0 critical, 1 normal, 2 can-wait

interface OutboxItem {
  key: string; // idempotency key — the server applies each key at most once
  op: string;
  body: Record<string, unknown>;
  upKB: number;
  priority: Priority;
  label: string;
  attempts: number;
}

interface PendingPayment {
  key: string;
  orderId: string;
  amount: number;
  state: "holding" | "sending" | "unknown" | "verifying" | "paid";
}

export const MODEL_KB = 30000; // on-device speech model (~30 MB, e.g. a quantised Whisper-tiny)

export class PulseApp extends LaneClient {
  samples: Sample[] = [];
  forecast: Forecast = {
    level: "good",
    etaS: null,
    durationS: null,
    confidence: 0,
    source: null,
    measuredQ: 0.8,
    predictedKbps: 0,
    pastBadRate: null,
  };
  levers: Levers = decide(this.forecast, false);
  outbox: OutboxItem[] = [];
  payments: PendingPayment[] = [];
  cache = new Set<string>();
  modelReady = false;
  modelProgress = 0;
  lastPlan = { budgetKB: 0, usedKB: 0, items: [] as string[] };
  compressionSavedKB = 0;
  syncs = 0;

  private forecaster: Forecaster;

  /**
   * predictive = false gives the STRONG BASELINE: the same well-built offline-first app
   * (durable outbox, idempotency keys, safe payment verification, batching) but it only
   * reacts to what it measures now — no trend layer, no map, so nothing happens in advance.
   */
  constructor(
    ctx: Ctx,
    readonly predictive = true,
  ) {
    super(ctx);
    this.forecaster = new Forecaster(predictive ? {} : { useMap: false, useTrend: false });
  }
  private lastS = 0;
  private lastSAt = 0;
  private speed = 0;
  private points = 0;
  private analytics = 0;
  private batchSeq = 0;
  private downloadingModel = false;
  private prevLevel: Forecast["level"] = "good";

  start() {
    // SENSE: active probes (tiny timed requests) — works in every browser, unlike navigator.connection.
    this.loop(
      async () => {
        const s0 = this.gpsPosition();
        const r = await this.ctx.net.request({ upKB: 0.1, downKB: 0.4, timeoutMs: 2000 });
        const q = r.ok ? qualityFromRtt(r.ms) : 0;
        this.samples.push({ t: this.now, q, ok: r.ok });
        if (this.samples.length > 40) this.samples.shift();
        if (this.ctx.learn) this.ctx.world.report(s0, this.gpsPosition(), q); // crowd map learns from every trip
      },
      () => (this.forecast.level === "good" ? 2000 : 1000),
      false,
    );

    // ADAPTIVE SYNC: location points buffered locally, flushed in compressed batches.
    this.loop(() => {
      this.metrics.pointsGenerated++;
      this.points++;
    }, () => 2000);
    this.loop(() => this.flushBatch(), () => this.levers.syncIntervalMs ?? 1000, false);

    // Analytics = "can wait" traffic.
    this.loop(() => {
      this.metrics.analyticsGenerated++;
      this.analytics++;
    }, () => 6000);

    // OUTBOX: critical actions first, retried with the same idempotency key (never duplicated).
    this.loop(() => this.flushOutbox(), () => 400, false);

    // RESOURCE LOADING: prefetch inside the download budget before the drop.
    this.loop(() => this.prefetch(), () => 1000);

    // PAYMENTS: verify unknown outcomes after reconnecting.
    this.loop(() => this.verifyPayments(), () => 1000, false);

    // COMPUTATION LOCATION: captions in the cloud, or on-device before a drop.
    let i = 0;
    let t0 = 0;
    this.loop(async () => {
      t0 = this.now;
      const line = this.captionLine(i++);
      if (this.levers.compute === "device" && this.modelReady) {
        await this.sleep(250);
        this.caption = { text: line, source: "device" };
        return;
      }
      const r = await this.ctx.net.request({ upKB: 16, downKB: 0.3, timeoutMs: 1800 });
      if (r.ok) this.caption = { text: line, source: "cloud" };
      else if (this.modelReady) this.caption = { text: line, source: "device" };
      else {
        this.metrics.captionGapMs += 2000;
        this.caption = { text: "Connection lost — captions paused", source: "gap" };
      }
    }, () => Math.max(0, 2000 - (this.now - t0)));
  }

  private gpsPosition() {
    return this.ctx.world.position(this.now);
  }

  /** Called every simulation step: refresh the forecast and the lever decisions. */
  tick() {
    const s = this.gpsPosition();
    if (this.now - this.lastSAt >= 1000) {
      const dt = (this.now - this.lastSAt) / 1000;
      const v = dt > 0 ? (s - this.lastS) / dt : 0;
      this.speed = this.speed === 0 ? v : this.speed * 0.6 + v * 0.4;
      this.lastS = s;
      this.lastSAt = this.now;
    }
    this.forecast = this.forecaster.update(this.now, s, this.speed, this.samples, this.ctx.world.cells);
    this.levers = decide(this.forecast, this.modelReady);

    const lvl = this.forecast.level;
    if (lvl !== this.prevLevel) {
      if (lvl === "imminent" && isAlert(this.forecast))
        this.say(`⚠️ Network drop in ~${this.forecast.etaS?.toFixed(0)} s (${describeEvidence(this.forecast)}) — preparing`, "warn");
      else if (lvl === "degraded") this.say("Offline-first mode: work continues locally", "warn");
      else if (lvl === "recovering" && this.prevLevel === "degraded") this.say("Signal back — syncing safely", "ok");
      this.prevLevel = lvl;
    }

    // Start the on-device model download while the network is still good — only for map-backed alerts:
    // a noisy trend-only signal must not trigger a big (30 MB) download.
    if (!this.modelReady && !this.downloadingModel && isAlert(this.forecast) && this.forecast.measuredQ > 0.5) {
      void this.downloadModel();
    }
  }

  private async downloadModel() {
    this.downloadingModel = true;
    this.say("Downloading on-device speech model (30 MB) before the network drops", "info");
    const r = await this.ctx.net.request({ upKB: 0.5, downKB: MODEL_KB, timeoutMs: 45000 });
    if (r.ok) {
      this.modelReady = true;
      this.modelProgress = 1;
      this.say("On-device speech model ready (captions can run offline)", "ok");
    }
    this.downloadingModel = false;
  }

  private prefetchCandidates(): PrefetchItem[] {
    const items: PrefetchItem[] = [];
    for (const o of ORDERS) {
      const id = `order-${o.id}`;
      if (!this.cache.has(id)) items.push({ id, label: `Order #${o.id} details`, sizeKB: 30, value: 10 });
    }
    const zone = Math.floor((this.gpsPosition() + (this.forecast.etaS ?? 0) * this.speed) / 200);
    const tiles = `tiles-${zone}`;
    if (!this.cache.has(tiles)) items.push({ id: tiles, label: "Offline map tiles (next 500 m)", sizeKB: 400, value: 6 });
    const thumbs = `thumbs-${zone}`;
    if (!this.cache.has(thumbs)) items.push({ id: thumbs, label: "Customer building photos", sizeKB: 600, value: 2 });
    if (!this.cache.has("promo")) items.push({ id: "promo", label: "Promo banner video", sizeKB: 8000, value: 0.2 });
    return items;
  }

  private async prefetch() {
    if (this.levers.resourceLoading !== "prefetching") return;
    const budget = budgetKB(this.forecast);
    const plan = planPrefetch(this.prefetchCandidates(), budget);
    if (plan.length === 0) return;
    this.lastPlan = {
      budgetKB: budget,
      usedKB: plan.reduce((a, x) => a + x.sizeKB, 0),
      items: plan.map((p) => p.label),
    };
    this.say(
      `Download budget ${fmtKB(budget)} → fetching ${plan.length} item(s), ${fmtKB(this.lastPlan.usedKB)}`,
      "info",
    );
    for (const it of plan) {
      if (this.levers.resourceLoading !== "prefetching") break;
      const orderId = it.id.startsWith("order-") ? it.id.slice(6) : null;
      const r = await this.ctx.net.request({
        upKB: 0.3,
        downKB: it.sizeKB,
        timeoutMs: 6000,
        server: orderId ? () => this.ctx.transport.call("order", { orderId }) : undefined,
      });
      if (r.ok) {
        this.cache.add(it.id);
        this.metrics.prefetchedKB += it.sizeKB;
      }
    }
  }

  private async flushBatch() {
    const L = this.levers;
    if (L.syncIntervalMs === null) return; // paused while offline: data stays safely on the device
    if (this.points > 0) {
      const n = this.points;
      const raw = 0.3 * n + 0.5;
      const up = L.compression ? raw * 0.35 : raw;
      const key = `pts-${++this.batchSeq}`;
      const r = await this.ctx.net.request({
        upKB: up,
        downKB: 0.2,
        timeoutMs: 5000,
        server: () => this.ctx.transport.call("ping", { points: n, key }),
      });
      if (r.ok) {
        this.points -= n;
        this.syncs++;
        this.compressionSavedKB += raw - up;
      }
    }
    if (this.analytics > 0 && L.apiCalls === "send-all") {
      const n = this.analytics;
      const key = `an-${++this.batchSeq}`;
      const r = await this.ctx.net.request({
        upKB: (4 * n) * (L.compression ? 0.35 : 1),
        downKB: 0.2,
        timeoutMs: 5000,
        server: () => this.ctx.transport.call("analytics", { events: n, key }),
      });
      if (r.ok) this.analytics -= n;
    }
  }

  private async flushOutbox() {
    if (this.levers.apiCalls === "queue-all" || this.outbox.length === 0) return;
    const next = [...this.outbox].sort((a, b) => a.priority - b.priority)[0];
    if (next.priority === 2 && this.levers.apiCalls !== "send-all") return;
    next.attempts++;
    const r = await this.ctx.net.request({
      upKB: next.upKB,
      downKB: 0.3,
      timeoutMs: 12000,
      server: () => this.ctx.transport.call(next.op, { ...next.body, key: next.key }),
    });
    if (r.ok) {
      this.outbox = this.outbox.filter((x) => x !== next);
      this.say(`Synced: ${next.label} ✓${next.attempts > 1 ? ` (attempt ${next.attempts}, same key — no duplicate)` : ""}`, "ok");
    } else {
      await this.sleep(1000);
    }
  }

  private isOffline() {
    return this.forecast.level === "degraded";
  }

  /** Location points still safely stored on the device, waiting for signal (not lost). */
  get bufferedPoints() {
    return this.points;
  }

  get unknownPayments() {
    return this.payments.filter((p) => p.state === "unknown" || p.state === "verifying").length;
  }

  protected async perform(i: Intent) {
    const net = this.ctx.net;
    const T = this.ctx.transport;
    switch (i.kind) {
      case "orders": {
        const r = await this.blocking(() =>
          net.request({ upKB: 0.3, downKB: 5, timeoutMs: 8000, server: () => T.call("orders") }),
        );
        this.say(r.ok ? "Orders loaded" : "Orders unavailable — showing cached list", r.ok ? "ok" : "warn");
        return;
      }
      case "open": {
        const id = `order-${i.orderId}`;
        if (this.cache.has(id)) {
          this.say(`Opened order #${i.orderId} instantly (prefetched before the drop)`, "ok");
          this.setStatus(`Order #${i.orderId} open`, "ok");
          return;
        }
        const timeoutMs = this.forecast.level === "degraded" ? 3000 : 8000;
        const r = await this.blocking(() =>
          net.request({ upKB: 0.5, downKB: 30, timeoutMs, server: () => T.call("order", { orderId: i.orderId }) }),
        );
        if (r.ok) {
          this.cache.add(id);
          this.say(`Opened order #${i.orderId} (${(r.ms / 1000).toFixed(1)} s)`, "ok");
        } else {
          this.metrics.errorsShown++;
          this.metrics.failedActions++;
          this.say(`Order #${i.orderId} not available offline`, "err");
        }
        return;
      }
      case "deliver": {
        const media = this.levers.media;
        const kb = PHOTO_KB[media];
        this.outbox.push({
          key: `deliver-${i.orderId}`,
          op: "deliver",
          body: { orderId: i.orderId },
          upKB: kb,
          priority: 0,
          label: `Delivery #${i.orderId} (${media} photo ${kb} KB)`,
          attempts: 0,
        });
        this.say(`Delivery #${i.orderId} saved on device ✓ — will sync automatically`, "ok");
        this.setStatus(`Delivery #${i.orderId} saved`, "ok");
        return;
      }
      case "pay":
        return this.pay(i.orderId, i.amount);
    }
  }

  // ---- Payment safety: never charge twice, never show a false "failed" ------------------
  private async pay(orderId: string, amount: number) {
    const key = `pay-${orderId}`; // idempotency key
    const p: PendingPayment = { key, orderId, amount, state: "holding" };
    this.payments.push(p);
    await this.blocking(async () => {
      let announced = false;
      // No signal at all: a payment request can't even leave the phone, so wait for signal.
      // (If the signal is merely ABOUT to drop, we send anyway: a lost reply is handled safely below
      //  by server-side verification, so holding the rider back would only waste their time.)
      for (;;) {
        const f = this.forecast;
        if (f.level !== "degraded") {
          const estMs = 3000 + 2 * (40 + 1800 * Math.pow(1 - f.measuredQ, 3));
          if (f.etaS !== null && f.etaS * 1000 < estMs)
            this.say(`⚠️ Signal drops in ~${f.etaS.toFixed(0)} s — if the reply is lost, the payment will be verified, never repeated`, "warn");
          break;
        }
        if (!announced) {
          this.say(`Holding ₹${amount} payment — no signal. Will request it once signal is back.`, "warn");
          this.setStatus(`Waiting for signal to take ₹${amount}`, "warn");
          announced = true;
        }
        await this.sleep(1000);
      }
    });

    p.state = "sending";
    this.setStatus(`Collecting ₹${amount} for order #${orderId}…`);
    const r = await this.blocking(() =>
      this.ctx.net.request({
        upKB: 1,
        downKB: 1,
        timeoutMs: 8000,
        processingMs: 3000,
        server: () => this.ctx.transport.call("pay", { orderId, amount, key }),
      }),
    );
    if (r.ok) {
      p.state = "paid";
      this.say(`✅ ₹${amount} paid (order #${orderId})`, "ok");
      this.setStatus(`₹${amount} received`, "ok");
    } else {
      // We do NOT know whether the bank charged the customer. Never say "failed", never re-charge.
      p.state = "unknown";
      this.say(`❓ Payment status unknown — verifying. Do NOT collect again.`, "warn");
      this.setStatus(`₹${amount}: verifying, don't pay again`, "warn");
    }
  }

  private async verifyPayments() {
    const p = this.payments.find((x) => x.state === "unknown");
    if (!p) return;
    if (this.forecast.level === "degraded") return;
    p.state = "verifying";
    // NPCI asks PSPs to wait before the first status check and to back off; scaled down for the demo.
    const waits = [3000, 6000, 12000];
    for (const w of waits) {
      await this.sleep(w);
      if (this.isOffline()) continue;
      const r = await this.ctx.net.request<{ status: string; paymentId?: string }>({
        upKB: 0.3,
        downKB: 0.5,
        timeoutMs: 5000,
        server: () => this.ctx.transport.call("payStatus", { key: p.key }),
      });
      if (!r.ok || !r.value) continue;
      if (r.value.status === "success") {
        p.state = "paid";
        this.say(`✅ Verified with the server: ₹${p.amount} was charged once (${r.value.paymentId})`, "ok");
        this.setStatus(`₹${p.amount} confirmed — charged once`, "ok");
        return;
      }
      // Not found → the request never reached the bank. Safe to retry with the SAME key.
      const again = await this.ctx.net.request({
        upKB: 1,
        downKB: 1,
        timeoutMs: 8000,
        processingMs: 3000,
        server: () => this.ctx.transport.call("pay", { orderId: p.orderId, amount: p.amount, key: p.key }),
      });
      if (again.ok) {
        p.state = "paid";
        this.say(`✅ ₹${p.amount} paid on safe retry (same idempotency key)`, "ok");
        return;
      }
    }
    p.state = "unknown"; // try again later
  }
}

export function fmtKB(kb: number) {
  return kb >= 1000 ? `${(kb / 1000).toFixed(1)} MB` : `${Math.round(kb)} KB`;
}
