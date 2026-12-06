import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseLog } from "../src/engine/dataset/hsdpa";
const dir = "data/hsdpa";
for (const route of readdirSync(dir)) {
  const files = readdirSync(join(dir, route));
  const traces = files.map((f) => parseLog(route, f, readFileSync(join(dir, route, f), "utf8")));
  const n = traces.reduce((a, t) => a + t.samples.length, 0);
  const all = traces.flatMap((t) => t.samples.map((s) => s.kbps)).sort((a, b) => a - b);
  const pct = (p: number) => all[Math.floor(p * (all.length - 1))]?.toFixed(0);
  const below = (k: number) => ((all.filter((x) => x < k).length / all.length) * 100).toFixed(1);
  const frozen = traces.flatMap((t) => t.samples.slice(1).map((s, i) => s.lat === t.samples[i].lat && s.lon === t.samples[i].lon)).filter(Boolean).length;
  const zero = traces.flatMap((t) => t.samples).filter((s) => !s.lat).length;
  console.log(`${route.padEnd(42)} trips=${String(traces.length).padStart(2)} min=${(n / 60).toFixed(0).padStart(4)} kbps p10/p50/p90=${pct(0.1)}/${pct(0.5)}/${pct(0.9)} <100kbps=${below(100)}% <25=${below(25)}% gpsFrozen=${((frozen / n) * 100).toFixed(0)}% gps0=${zero}`);
}
