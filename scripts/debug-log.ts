import { ServerCore, LocalTransport } from "../src/engine/server";
import { Simulation } from "../src/engine/simulation";
import { yieldMacrotask } from "../src/engine/clock";
(async () => {
  const core = new ServerCore();
  const sim = new Simulation({ seed: Number(process.argv[2] ?? 1), learn: false, transport: (l) => new LocalTransport(core, "dbg", l) });
  while (!sim.finished) { await sim.step(100); await yieldMacrotask(); }
  for (const lane of ["normal", "pulse"] as const) {
    console.log(`\n=== ${lane} ===`);
    for (const e of [...sim[lane].log].reverse()) console.log(`${(e.t / 1000).toFixed(1).padStart(6)}s ${e.kind.padEnd(4)} ${e.text}`);
  }
  console.log(sim.stats);
})();
