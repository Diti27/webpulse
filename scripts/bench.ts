// Benchmark: run the same trip N times (different random seeds) through both apps and average.
// Usage: npm run bench -- 10

import { runHeadless, type Score } from "../src/engine/simulation";

const runs = Number(process.argv[2] ?? 10);

async function main() {
  const results: Awaited<ReturnType<typeof runHeadless>>[] = [];
  const t0 = Date.now();
  for (let seed = 1; seed <= runs; seed++) {
    results.push(await runHeadless(seed));
    process.stdout.write(".");
  }
  console.log(`\n${runs} runs in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);

  const avg = (lane: "normal" | "safe" | "pulse", k: keyof Score) =>
    results.reduce((a, r) => a + r[lane][k], 0) / results.length;

  const rows: [string, keyof Score, number][] = [
    ["Errors shown to rider", "errorsShown", 1],
    ["Tasks abandoned", "failedActions", 1],
    ["Lost actions (never reached server)", "lostActions", 1],
    ["Duplicate deliveries", "duplicateDeliveries", 1],
    ["Customers charged twice", "doubleCharges", 1],
    ["Time rider stuck waiting (s)", "blockedS", 1],
    ["Caption gap for deaf user (s)", "captionGapS", 1],
    ["Location points lost", "pointsLost", 1],
    ["Data uploaded (MB)", "dataUpMB", 2],
    ["Failed network requests", "failedRequests", 1],
  ];

  console.log("| Metric (average per trip) | Normal app | Offline-first app (no prediction) | WebPulse |");
  console.log("|---|---:|---:|---:|");
  for (const [label, k, d] of rows) {
    console.log(`| ${label} | ${avg("normal", k).toFixed(d)} | ${avg("safe", k).toFixed(d)} | ${avg("pulse", k).toFixed(d)} |`);
  }

  const acc = results.map((r) => r.accuracy);
  const drops = acc.reduce((a, x) => a + x.drops, 0);
  const warned = acc.reduce((a, x) => a + x.warned, 0);
  const lead = acc.reduce((a, x) => a + x.avgLeadS * x.warned, 0) / Math.max(1, warned);
  const alarms = acc.reduce((a, x) => a + x.alarmSeconds, 0);
  const falseA = acc.reduce((a, x) => a + x.falseAlarmSeconds, 0);
  console.log(`\nForecast: ${warned}/${drops} drops warned ≥3 s ahead (${((warned / Math.max(1, drops)) * 100).toFixed(0)}%), avg lead ${lead.toFixed(1)} s, alarm seconds followed by a drop ${(((alarms - falseA) / Math.max(1, alarms)) * 100).toFixed(0)}%`);
}

main();
