// A simulated clock. Everything in the simulation waits on this clock instead of real time,
// so the demo can run at 1x/4x speed in the browser, or as fast as possible in the benchmark.

interface Timer {
  at: number;
  seq: number;
  fn: () => void;
}

export class SimClock {
  now = 0; // milliseconds since the trip started
  private timers: Timer[] = [];
  private seq = 0;

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.timers.push({ at: this.now + Math.max(0, ms), seq: this.seq++, fn: resolve });
    });
  }

  /**
   * Like advance(), but lets each woken task run (and schedule its next sleep) before moving on,
   * so a 23 ms network wait really takes 23 ms of simulated time, not a whole step.
   */
  async advanceAsync(ms: number, flush: () => Promise<void> = yieldMacrotask): Promise<void> {
    const target = this.now + ms;
    for (;;) {
      if (this.timers.length === 0) break;
      this.timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      const next = this.timers[0];
      if (next.at > target) break;
      this.timers.shift();
      this.now = Math.max(this.now, next.at);
      next.fn();
      await flush();
    }
    this.now = target;
  }

  /** Move time forward, waking every sleeper whose time has come (in order). */
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      if (this.timers.length === 0) break;
      this.timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      const next = this.timers[0];
      if (next.at > target) break;
      this.timers.shift();
      this.now = Math.max(this.now, next.at);
      next.fn();
    }
    this.now = target;
  }
}

/** Yield to the event loop so pending promise chains can run (no 4ms browser clamping). */
export function yieldMacrotask(): Promise<void> {
  const g = globalThis as unknown as { setImmediate?: (fn: () => void) => void };
  if (typeof g.setImmediate === "function") {
    return new Promise((r) => g.setImmediate!(r));
  }
  return new Promise((r) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      r();
    };
    ch.port2.postMessage(0);
  });
}
