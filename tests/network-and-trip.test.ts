import { describe, expect, it } from "vitest";
import { SimClock } from "@/engine/clock";
import { SimNetwork, BAD_Q } from "@/engine/network";
import { mulberry32 } from "@/engine/rng";
import { World, type Zone } from "@/engine/world";
import { LocalTransport, ServerCore } from "@/engine/server";
import { Simulation, runHeadless } from "@/engine/simulation";
import { parseLog } from "@/engine/dataset/hsdpa";
import { qFromKbps } from "@/engine/dataset/traceWorld";

async function drive<T>(clock: SimClock, p: Promise<T>): Promise<T> {
  let done = false;
  let value!: T;
  p.then((v) => {
    done = true;
    value = v;
  });
  while (!done) await clock.advanceAsync(100);
  return value;
}

const LIFT: Zone = { id: "lift", start: 100, end: 300, depth: 0, label: "Lift", inMap: false, kind: "surprise", rampIn: 1 };

describe("simulated network", () => {
  it("reproduces the dangerous case: server processed the payment, but the reply was lost", async () => {
    const clock = new SimClock();
    const world = new World(1, [LIFT]);
    const net = new SimNetwork(world, clock, mulberry32(1));
    clock.advance(11000); // rider at 88 m: good signal, lift starts at 100 m (8 m/s)
    let serverCalls = 0;
    const r = await drive(
      clock,
      net.request({ upKB: 1, downKB: 1, timeoutMs: 8000, processingMs: 3000, server: async () => ++serverCalls }),
    );
    expect(serverCalls).toBe(1);
    expect(r.ok).toBe(false);
    expect(r.serverCalled).toBe(true); // the app sees "error", but the money moved
  });

  it("a request on a good network simply succeeds", async () => {
    const clock = new SimClock();
    const net = new SimNetwork(new World(1, []), clock, mulberry32(1));
    const r = await drive(clock, net.request({ upKB: 1, downKB: 30, timeoutMs: 8000 }));
    expect(r.ok).toBe(true);
  });
});

describe("whole trip (normal app vs WebPulse, same network)", () => {
  it("WebPulse never double-charges, never loses work and keeps captions running", async () => {
    const { normal, pulse } = await runHeadless(1);
    expect(normal.doubleCharges).toBeGreaterThan(0);
    expect(pulse.doubleCharges).toBe(0);
    expect(pulse.duplicateDeliveries).toBe(0);
    expect(pulse.lostActions).toBe(0);
    expect(pulse.errorsShown).toBe(0);
    expect(pulse.captionGapS).toBe(0);
    expect(normal.captionGapS).toBeGreaterThan(0);
    expect(pulse.dataUpMB).toBeLessThan(normal.dataUpMB);
  });

  it("the crowd map learns an unmapped dead spot after one trip", async () => {
    const core = new ServerCore();
    const run = async (learned?: World["cells"]) => {
      const sim = new Simulation({ seed: 6, learned, learn: true, transport: (l) => new LocalTransport(core, `learn-${!!learned}`, l) });
      while (!sim.finished) await sim.step(100);
      return sim;
    };
    const first = await run();
    const second = await run(first.world.cells);
    expect(second.accuracy().warned).toBeGreaterThan(first.accuracy().warned);
  });
});

describe("real dataset parsing (Riiser et al. log format)", () => {
  it("turns bytes/ms into kbps and times into seconds since start", () => {
    const tr = parseLog("metro", "x", "1289406399 549692 59.851754 10.781778 248069 1008\n1289406400 550772 59.851864 10.781833 191698 1080\n");
    expect(tr.samples).toHaveLength(2);
    expect(tr.samples[0].kbps).toBeCloseTo((248069 * 8) / 1008);
    expect(tr.samples[1].t).toBe(1);
    expect(tr.samples[1].lat).toBeCloseTo(59.851864);
  });

  it("maps 100 kbps (3G-era 'unusable') onto the app's bad-network threshold", () => {
    expect(qFromKbps(100)).toBeCloseTo(BAD_Q);
    expect(qFromKbps(5000)).toBe(1);
  });
});
