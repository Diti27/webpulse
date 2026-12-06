// WebPulse SDK — the browser-facing API any web app can use.
//
//   const pulse = createPulse();
//   pulse.start();
//   pulse.on("forecast", (f) => showBanner(f));
//   await pulse.fetch("/api/rpc/deliver", { method: "POST", body, priority: "critical" });
//
// It measures the REAL connection (timed probes, works in every browser), forecasts with the same
// engine as the simulation, and protects writes: every write carries an Idempotency-Key and goes
// through a persistent outbox, so it is never lost and never applied twice.

import { Forecaster, type Forecast, type Sample } from "@/engine/pulse/forecast";
import { decide, type Levers } from "@/engine/pulse/policy";
import { qualityFromRtt } from "@/engine/network";
import type { Cell } from "@/engine/world";

export type Priority = "critical" | "normal" | "low";

export interface PulseFetchInit extends Omit<RequestInit, "priority"> {
  priority?: Priority;
  idempotencyKey?: string;
  label?: string;
}

export type PulseResult =
  | { status: "sent"; key?: string; response: Response }
  | { status: "queued"; key: string } // stored on the device, will sync automatically
  | { status: "unknown"; key: string }; // may have reached the server — retried safely with the same key

export interface OutboxEntry {
  key: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  priority: Priority;
  label: string;
  createdAt: number;
  attempts: number;
}

export interface ProbeSample extends Sample {
  rttMs: number | null;
}

/** Fault injection for demos and testing (clearly NOT the real network). */
export interface Faults {
  extraLatencyMs: number;
  dropRate: number; // 0..1
  offline: boolean;
}

export interface PulseOptions {
  probeUrl?: string;
  probeTimeoutMs?: number;
  storageKey?: string;
  /** Position along a known route + speed (from GPS / navigation), enables the map layer. */
  position?: () => { s: number; speed: number } | null;
  /** Crowd-sourced coverage map for the route. */
  cells?: Cell[];
}

interface Events {
  forecast: Forecast;
  levers: Levers;
  probe: ProbeSample;
  outbox: OutboxEntry[];
  synced: { entry: OutboxEntry; response: Response };
  /** The server answered but refused the request (4xx): retrying would not help, so the app must handle it. */
  rejected: { entry: OutboxEntry; response: Response };
}

const PRIORITY_ORDER: Record<Priority, number> = { critical: 0, normal: 1, low: 2 };

class FaultError extends Error {}

export class Pulse {
  forecast: Forecast = {
    level: "good",
    etaS: null,
    durationS: null,
    confidence: 0,
    source: null,
    measuredQ: 1,
    predictedKbps: 0,
    pastBadRate: null,
  };
  levers: Levers = decide(this.forecast, false);
  samples: ProbeSample[] = [];
  outbox: OutboxEntry[] = [];
  faults: Faults = { extraLatencyMs: 0, dropRate: 0, offline: false };
  probeCount = 0;

  private forecaster = new Forecaster();
  private listeners = new Map<keyof Events, Set<(v: never) => void>>();
  private timers: ReturnType<typeof setTimeout>[] = [];
  private running = false;
  private flushing = false;
  private readonly opts: Required<Pick<PulseOptions, "probeUrl" | "probeTimeoutMs" | "storageKey">> & PulseOptions;

  constructor(opts: PulseOptions = {}) {
    this.opts = { probeUrl: "/api/ping", probeTimeoutMs: 3000, storageKey: "webpulse-outbox", ...opts };
    this.outbox = this.load();
  }

  // ---------------------------------------------------------------- lifecycle
  start() {
    if (this.running) return;
    this.running = true;
    const probeLoop = async () => {
      if (!this.running) return;
      await this.probe();
      // Cost control: probe every 2 s when fine, every 1 s when trouble is near,
      // and only every 15 s while the tab is in the background (Page Visibility API).
      const hidden = typeof document !== "undefined" && document.hidden;
      const next = hidden ? 15000 : this.forecast.level === "good" ? 2000 : 1000;
      this.probeCount++;
      this.timers.push(setTimeout(probeLoop, next));
    };
    const flushLoop = async () => {
      if (!this.running) return;
      await this.flush();
      this.timers.push(setTimeout(flushLoop, 1000));
    };
    void probeLoop();
    void flushLoop();
    window.addEventListener("online", this.onConnectivity);
    window.addEventListener("offline", this.onConnectivity);
  }

  stop() {
    this.running = false;
    this.timers.forEach(clearTimeout);
    this.timers = [];
    window.removeEventListener("online", this.onConnectivity);
    window.removeEventListener("offline", this.onConnectivity);
  }

  on<K extends keyof Events>(event: K, cb: (v: Events[K]) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(cb as (v: never) => void);
    return () => {
      set.delete(cb as (v: never) => void);
    };
  }

  setFaults(f: Partial<Faults>) {
    this.faults = { ...this.faults, ...f };
    void this.probe();
  }

  // ---------------------------------------------------------------- sensing
  private onConnectivity = () => void this.probe();

  private isOffline() {
    return this.faults.offline || (typeof navigator !== "undefined" && navigator.onLine === false);
  }

  /** Low-level send with fault injection applied. */
  private async send(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    if (this.isOffline()) throw new FaultError("offline");
    if (this.faults.dropRate > 0 && Math.random() < this.faults.dropRate) {
      await sleep(Math.min(timeoutMs, 1500));
      throw new FaultError("dropped (fault injection)");
    }
    if (this.faults.extraLatencyMs > 0) await sleep(this.faults.extraLatencyMs);
    return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  }

  async probe(): Promise<ProbeSample> {
    const t0 = performance.now();
    let sample: ProbeSample;
    try {
      const res = await this.send(`${this.opts.probeUrl}?t=${Date.now()}`, { cache: "no-store" }, this.opts.probeTimeoutMs);
      if (!res.ok) throw new Error(String(res.status));
      await res.arrayBuffer();
      const rtt = performance.now() - t0;
      sample = { t: Date.now(), q: qualityFromRtt(rtt), ok: true, rttMs: rtt };
    } catch {
      sample = { t: Date.now(), q: 0, ok: false, rttMs: null };
    }
    this.samples.push(sample);
    if (this.samples.length > 60) this.samples.shift();
    this.emit("probe", sample);
    this.recompute();
    return sample;
  }

  private recompute() {
    const pos = this.opts.position?.() ?? null;
    this.forecast = this.forecaster.update(Date.now(), pos?.s ?? 0, pos?.speed ?? 0, this.samples, pos ? this.opts.cells ?? [] : []);
    this.levers = decide(this.forecast, false);
    this.emit("forecast", this.forecast);
    this.emit("levers", this.levers);
    if (this.forecast.level !== "degraded") void this.flush();
  }

  // ---------------------------------------------------------------- protected fetch
  /**
   * Reads (GET) go straight through. Writes get an Idempotency-Key and are protected:
   * offline or degraded → stored in the outbox; failure in flight → outcome unknown, retried with the same key.
   */
  async fetch(url: string, init: PulseFetchInit = {}): Promise<PulseResult> {
    const method = (init.method ?? "GET").toUpperCase();
    const { priority = "normal", idempotencyKey, label, ...rest } = init;
    if (method === "GET") {
      return { status: "sent", response: await this.send(url, rest, 8000) };
    }

    const key = idempotencyKey ?? crypto.randomUUID();
    const headers: Record<string, string> = { "Content-Type": "application/json", ...(rest.headers as Record<string, string>), "Idempotency-Key": key };
    const entry: OutboxEntry = {
      key,
      url,
      method,
      headers,
      body: typeof rest.body === "string" ? rest.body : undefined,
      priority,
      label: label ?? `${method} ${url}`,
      createdAt: Date.now(),
      attempts: 0,
    };

    const holdBack =
      this.forecast.level === "degraded" || this.isOffline() || (priority === "low" && this.levers.apiCalls !== "send-all");
    if (holdBack) {
      this.enqueue(entry);
      return { status: "queued", key };
    }

    try {
      entry.attempts++;
      const response = await this.send(url, { method, headers, body: entry.body }, 8000);
      if (response.status >= 500) throw new Error(`server ${response.status}`);
      return { status: "sent", key, response };
    } catch {
      // We can't know whether the server applied it. Safe to retry: the server dedupes by key.
      this.enqueue(entry);
      return { status: "unknown", key };
    }
  }

  private enqueue(e: OutboxEntry) {
    if (!this.outbox.some((x) => x.key === e.key)) this.outbox.push(e);
    this.save();
  }

  async flush() {
    if (this.flushing || this.outbox.length === 0) return;
    if (this.forecast.level === "degraded" || this.isOffline()) return;
    this.flushing = true;
    try {
      const queue = [...this.outbox].sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
      for (const entry of queue) {
        if (entry.priority === "low" && this.levers.apiCalls !== "send-all") continue;
        entry.attempts++;
        try {
          const response = await this.send(entry.url, { method: entry.method, headers: entry.headers, body: entry.body }, 8000);
          if (response.status >= 500) throw new Error(`server ${response.status}`);
          this.outbox = this.outbox.filter((x) => x.key !== entry.key);
          this.save();
          if (response.ok) this.emit("synced", { entry, response });
          else this.emit("rejected", { entry, response });
        } catch {
          this.save();
          break; // network still bad — try again on the next round
        }
      }
    } finally {
      this.flushing = false;
    }
  }

  // ---------------------------------------------------------------- persistence + events
  private load(): OutboxEntry[] {
    try {
      return JSON.parse(localStorage.getItem(this.opts.storageKey) ?? "[]") as OutboxEntry[];
    } catch {
      return [];
    }
  }

  private save() {
    try {
      localStorage.setItem(this.opts.storageKey, JSON.stringify(this.outbox));
    } catch {
      /* storage full or unavailable: keep in memory */
    }
    this.emit("outbox", this.outbox);
  }

  private emit<K extends keyof Events>(event: K, v: Events[K]) {
    this.listeners.get(event)?.forEach((cb) => (cb as (x: Events[K]) => void)(v));
  }
}

export function createPulse(opts?: PulseOptions) {
  return new Pulse(opts);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
