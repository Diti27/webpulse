// Simulated mobile network link. Turns "quality" into latency, bandwidth, packet loss and drops,
// and reproduces the nasty real-world case: the request reached the server, but the reply was lost.

import { SimClock } from "./clock";
import type { WorldLike } from "./world";

export const BAD_Q = 0.3; // below this the app is effectively unusable
export const ONLINE_Q = 0.08; // below this there is no connectivity at all

export interface Link {
  online: boolean;
  rttMs: number;
  downKbps: number;
  upKbps: number;
  loss: number;
}

export function linkFor(q: number): Link {
  return {
    online: q >= ONLINE_Q,
    rttMs: 40 + 1800 * Math.pow(1 - q, 3),
    downKbps: Math.max(1, 30000 * q * q),
    upKbps: Math.max(1, 12000 * q * q),
    loss: q < BAD_Q ? (BAD_Q - q) * 1.2 : 0,
  };
}

/** Inverse of the latency model: estimate quality from a measured round trip. */
export function qualityFromRtt(rttMs: number): number {
  const x = Math.max(0, rttMs - 40) / 1800;
  return Math.max(0, Math.min(1, 1 - Math.cbrt(x)));
}

export type NetError = "offline" | "timeout" | "dropped" | "lost";

export interface NetResult<T> {
  ok: boolean;
  value?: T;
  error?: NetError;
  /** Ground truth only (the app cannot see this): did the server process the request? */
  serverCalled: boolean;
  ms: number;
}

export interface RequestOptions<T> {
  upKB: number;
  downKB: number;
  timeoutMs: number;
  server?: () => Promise<T>;
  /** Time the server needs before replying (e.g. a bank authorising a payment). */
  processingMs?: number;
}

export class SimNetwork {
  upKB = 0;
  downKB = 0;
  failed = 0;

  constructor(
    private world: WorldLike,
    private clock: SimClock,
    private rng: () => number,
  ) {}

  link(): Link {
    return linkFor(this.world.trueQuality(this.clock.now));
  }

  async request<T>(opts: RequestOptions<T>): Promise<NetResult<T>> {
    const clock = this.clock;
    const t0 = clock.now;
    const deadline = t0 + opts.timeoutMs;

    const failAfterTimeout = async (error: NetError, serverCalled: boolean): Promise<NetResult<T>> => {
      const wait = deadline - clock.now;
      if (wait > 0) await clock.sleep(wait);
      this.failed++;
      return { ok: false, error, serverCalled, ms: clock.now - t0 };
    };

    let link = this.link();
    if (!link.online) return failAfterTimeout("offline", false);

    // Upload phase
    this.upKB += opts.upKB;
    const upMs = link.rttMs / 2 + ((opts.upKB * 8) / link.upKbps) * 1000;
    if (t0 + upMs > deadline) {
      await clock.sleep(deadline - clock.now);
      this.failed++;
      return { ok: false, error: "timeout", serverCalled: false, ms: clock.now - t0 };
    }
    await clock.sleep(upMs);
    link = this.link();
    if (!link.online || this.rng() < link.loss) return failAfterTimeout("dropped", false);

    // The server processes the request
    let value: T | undefined;
    try {
      value = opts.server ? await opts.server() : undefined;
    } catch {
      // Backend unreachable or errored: to the app this looks exactly like a failed request.
      return failAfterTimeout("dropped", false);
    }
    if (opts.processingMs) {
      if (clock.now + opts.processingMs > deadline) {
        await clock.sleep(Math.max(0, deadline - clock.now));
        this.failed++;
        return { ok: false, error: "timeout", serverCalled: true, ms: clock.now - t0 };
      }
      await clock.sleep(opts.processingMs);
      link = this.link();
    }

    // Download phase (the reply)
    const downMs = link.rttMs / 2 + ((opts.downKB * 8) / link.downKbps) * 1000;
    if (clock.now + downMs > deadline) {
      await clock.sleep(Math.max(0, deadline - clock.now));
      this.failed++;
      return { ok: false, error: "timeout", serverCalled: true, ms: clock.now - t0 };
    }
    await clock.sleep(downMs);
    link = this.link();
    if (!link.online) return failAfterTimeout("lost", true); // reply lost: server DID process it

    this.downKB += opts.downKB;
    return { ok: true, value, serverCalled: true, ms: clock.now - t0 };
  }
}
