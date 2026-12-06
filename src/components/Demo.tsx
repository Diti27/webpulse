"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Simulation, runHeadless, type Score, type LaneName } from "@/engine/simulation";
import { DEFAULT_ZONES, type Cell, type Zone } from "@/engine/world";
import { fmtKB, type LaneClient, type LogKind } from "@/engine/clients";
import { describeEvidence } from "@/engine/pulse/forecast";
import { HttpTransport } from "@/lib/httpTransport";
import { RouteMap, SignalChart } from "./RouteMap";

const SPEEDS = [1, 2, 4, 8];

function makeSim(seed: number, zones: Zone[], learned?: Cell[]) {
  const session = Math.random().toString(36).slice(2);
  return new Simulation({
    seed,
    zones,
    learned,
    transport: (lane) => new HttpTransport(session, lane),
  });
}

export default function Demo() {
  const [chaos, setChaos] = useState<Zone[]>([]);
  const [seed, setSeed] = useState(1);
  const simRef = useRef<Simulation | null>(null);
  if (!simRef.current) simRef.current = makeSim(1, DEFAULT_ZONES);
  const sim = simRef.current;
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(4);

  // /demo?autoplay=8 starts the trip immediately at 8× (handy for presentations and screenshots)
  useEffect(() => {
    const v = Number(new URLSearchParams(window.location.search).get("autoplay"));
    if (v > 0) {
      setSpeed(SPEEDS.includes(v) ? v : 4);
      setRunning(true);
    }
  }, []);
  const [, setTick] = useState(0);
  const [trip, setTrip] = useState(1);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const s = simRef.current!;
      void s.step(50 * speed).then(() => {
        if (s.finished) setRunning(false);
        setTick((t) => t + 1);
      });
    }, 50);
    return () => clearInterval(id);
  }, [running, speed]);

  const restart = useCallback(
    (opts: { learned?: Cell[]; newSeed?: number; zones?: Zone[] } = {}) => {
      const sd = opts.newSeed ?? seed;
      simRef.current = makeSim(sd, [...DEFAULT_ZONES, ...(opts.zones ?? chaos)], opts.learned);
      setSeed(sd);
      setTrip((t) => (opts.learned ? t + 1 : 1));
      setRunning(true);
      setTick((t) => t + 1);
    },
    [seed, chaos],
  );

  const addChaos = (s: number) => {
    const z: Zone = {
      id: `chaos-${Date.now()}`,
      start: s,
      end: Math.min(1600, s + 60),
      depth: 0.02,
      label: "Your dead zone",
      inMap: false,
      kind: "chaos",
      rampIn: 6,
    };
    setChaos((c) => [...c, z]);
    sim.addZone(z);
    setTick((t) => t + 1);
  };

  const f = sim.pulse.forecast;
  const remaining = Math.max(0, (sim.world.tripMs - sim.clock.now) / 1000);

  return (
    <main className="mx-auto max-w-[1400px] px-4 py-5 space-y-4">
      <header className="flex flex-wrap items-center gap-3 justify-between">
        <div>
          <div className="flex gap-4 text-sm text-sky-400">
            <Link href="/" className="hover:underline">
              ← WebPulse
            </Link>
            <Link href="/results" className="hover:underline">
              📊 Results on real data
            </Link>
            <Link href="/live" className="hover:underline">
              📡 Live mode
            </Link>
          </div>
          <h1 className="text-2xl font-bold">Live demo · Rider on a route with dead zones</h1>
          <p className="text-slate-400 text-sm">
            Same rider, same route, same network — a normal app vs. the same app with WebPulse. Click anywhere on the route to drop
            your own surprise dead zone.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Simulation controls">
          <button
            onClick={() => (sim.finished ? restart() : setRunning((r) => !r))}
            className="rounded-lg bg-sky-500 px-4 py-2 font-semibold text-slate-950 hover:bg-sky-400"
          >
            {sim.finished ? "▶ Run again" : running ? "❚❚ Pause" : sim.clock.now > 0 ? "▶ Resume" : "▶ Start trip"}
          </button>
          <label className="text-sm text-slate-300 flex items-center gap-1">
            Speed
            <select
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="rounded-md bg-slate-800 px-2 py-1.5"
            >
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
          </label>
          <button onClick={() => restart({ newSeed: seed + 1 })} className="rounded-lg bg-slate-800 px-3 py-2 text-sm hover:bg-slate-700">
            ↻ New trip
          </button>
          <button
            onClick={() => restart({ learned: sim.world.cells })}
            disabled={!sim.finished}
            title="Start a new trip using the coverage map learned from this trip (surprise zones become known)"
            className="rounded-lg bg-slate-800 px-3 py-2 text-sm hover:bg-slate-700 disabled:opacity-40"
          >
            🧠 Replay with learned map
          </button>
          {chaos.length > 0 && (
            <button
              onClick={() => {
                setChaos([]);
                restart({ zones: [] });
              }}
              className="rounded-lg bg-slate-800 px-3 py-2 text-sm hover:bg-slate-700"
            >
              Clear my zones
            </button>
          )}
        </div>
      </header>

      <ForecastBanner sim={sim} />

      <section className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-3">
          <div className="flex items-center justify-between px-1 text-xs text-slate-400">
            <span>
              Crowd-sourced coverage map · <span className="text-green-400">good</span> · <span className="text-amber-400">weak</span> ·{" "}
              <span className="text-red-400">dead</span>
            </span>
            <span className="mono">
              trip {trip} · {Math.round(sim.position)} m · {remaining.toFixed(0)} s left
            </span>
          </div>
          <RouteMap sim={sim} onAddZone={addChaos} />
          <div className="mt-1 px-1 text-xs text-slate-400 flex justify-between">
            <span>
              <span className="text-slate-400">━</span> real network &nbsp; <span className="text-sky-400">━</span> what WebPulse measures
            </span>
            <span>last 60 s</span>
          </div>
          <SignalChart sim={sim} />
        </div>
        <AdaptationPanel sim={sim} />
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <LaneCard title="Normal app" subtitle="Reacts after the network fails" lane="normal" sim={sim} />
        <LaneCard title="With WebPulse" subtitle="Predict · Protect · Recover" lane="pulse" sim={sim} />
      </section>

      <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Scoreboard sim={sim} />
        <AccuracyCard sim={sim} />
      </section>

      <Benchmark />

      <p className="text-xs text-slate-400">
        Network degradation is simulated (as required by the problem statement): a seeded model of latency, bandwidth, packet loss and
        drops along the route. API calls go to the real backend; the simulated link decides whether each request and reply arrives.
        Payments use a mock gateway. On-device captions are simulated (a model download + local processing time). The prototype
        server keeps records in memory, so a server restart clears them; production would need a database with a uniqueness rule.
      </p>
    </main>
  );
}

const LEVEL_UI: Record<string, { bg: string; text: string; icon: string }> = {
  good: { bg: "bg-emerald-500/15 border-emerald-500/40", text: "Network good — no degradation expected in the next 60 s", icon: "🟢" },
  watch: { bg: "bg-yellow-500/15 border-yellow-500/40", text: "Degradation ahead", icon: "🟡" },
  imminent: { bg: "bg-orange-500/20 border-orange-500/50", text: "Degradation imminent", icon: "⚠️" },
  degraded: { bg: "bg-red-500/20 border-red-500/50", text: "Offline-first mode — the app keeps working locally", icon: "🔴" },
  recovering: { bg: "bg-sky-500/15 border-sky-500/40", text: "Signal back — syncing safely", icon: "🔵" },
};

function ForecastBanner({ sim }: { sim: Simulation }) {
  const f = sim.pulse.forecast;
  const ui = LEVEL_UI[f.level];
  const warn = (f.level === "watch" || f.level === "imminent") && f.etaS !== null;
  if (warn && f.source === "trend") {
    return (
      <div className="rounded-xl border border-slate-600 bg-slate-800/60 px-4 py-3 text-lg font-semibold" aria-live="polite">
        <span aria-hidden>〰️</span> WebPulse: <span className="font-normal text-slate-300">{describeEvidence(f)}</span>
      </div>
    );
  }
  const detail = warn
    ? ` in ~${f.etaS!.toFixed(0)} s · ${describeEvidence(f)}${f.durationS ? ` · lasts ~${f.durationS.toFixed(0)} s` : ""}`
    : "";
  return (
    <div className={`rounded-xl border px-4 py-3 text-lg font-semibold ${ui.bg}`} aria-live="polite">
      <span aria-hidden>{ui.icon}</span> WebPulse forecast: {ui.text}
      <span className="font-normal text-slate-300">{detail}</span>
    </div>
  );
}

function AdaptationPanel({ sim }: { sim: Simulation }) {
  const p = sim.pulse;
  const L = p.levers;
  const rows: { name: string; value: string; detail: string; active: boolean }[] = [
    {
      name: "Resource loading",
      value: L.resourceLoading,
      detail: p.lastPlan.items.length
        ? `budget ${fmtKB(p.lastPlan.budgetKB)} → ${fmtKB(p.lastPlan.usedKB)} prefetched`
        : "loads on demand",
      active: L.resourceLoading !== "on-demand",
    },
    {
      name: "API calls",
      value: L.apiCalls,
      detail: `${p.outbox.length} queued · ${p.unknownPayments} payment(s) verifying`,
      active: L.apiCalls !== "send-all",
    },
    {
      name: "Sync frequency",
      value: L.syncIntervalMs === null ? "paused" : `every ${L.syncIntervalMs / 1000} s`,
      detail: `${p.syncs} batched syncs sent`,
      active: L.syncIntervalMs !== 2000,
    },
    { name: "Media quality", value: L.media, detail: "delivery photo: 1.2 MB / 250 KB / 120 KB", active: L.media !== "full" },
    {
      name: "Data compression",
      value: L.compression ? "on" : "off",
      detail: `${fmtKB(p.compressionSavedKB)} saved`,
      active: L.compression,
    },
    { name: "Caching", value: L.caching, detail: `${p.cache.size} items cached`, active: L.caching !== "normal" },
    {
      name: "Computation location",
      value: L.compute === "device" ? "on-device" : "cloud",
      detail: p.modelReady ? "speech model on device ✓" : "speech model not downloaded",
      active: L.compute === "device",
    },
  ];
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <h2 className="font-semibold">Adaptation panel</h2>
      <p className="text-xs text-slate-400 mb-3">The 7 things WebPulse changes before the network drops</p>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li
            key={r.name}
            className={`rounded-lg border px-3 py-2 transition-colors ${
              r.active ? "border-orange-400/50 bg-orange-400/10" : "border-slate-800 bg-slate-950/40"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">
                {r.active ? "✅" : "▫️"} {r.name}
              </span>
              <span className="mono text-xs rounded bg-slate-800 px-1.5 py-0.5">{r.value}</span>
            </div>
            <div className="text-xs text-slate-400">{r.detail}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

const KIND_CLASS: Record<LogKind, string> = {
  ok: "text-emerald-300",
  warn: "text-amber-300",
  err: "text-red-300",
  info: "text-slate-300",
};

function LaneCard({ title, subtitle, lane, sim }: { title: string; subtitle: string; lane: LaneName; sim: Simulation }) {
  const app: LaneClient = lane === "normal" ? sim.normal : sim.pulse;
  const cap = app.caption;
  const capStyle =
    cap.source === "gap"
      ? "border-red-500/50 bg-red-500/10 text-red-200"
      : cap.source === "device"
        ? "border-violet-500/50 bg-violet-500/10"
        : "border-slate-700 bg-slate-950/50";
  const capBadge = cap.source === "device" ? "📱 on-device (simulated)" : cap.source === "cloud" ? "☁️ cloud speech-to-text" : cap.source === "gap" ? "✖ no captions" : "";
  return (
    <div className={`rounded-2xl border p-4 ${lane === "pulse" ? "border-sky-500/40 bg-sky-950/20" : "border-slate-800 bg-slate-900/60"}`}>
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-bold">{title}</h2>
        <span className="text-xs text-slate-400">{subtitle}</span>
      </div>
      <div className={`mt-2 rounded-lg px-3 py-2 text-sm ${KIND_CLASS[app.status.kind]} bg-slate-950/50`} aria-live="polite">
        {app.status.text}
      </div>

      <div className={`mt-3 rounded-lg border px-3 py-2 ${capStyle}`}>
        <div className="flex justify-between text-xs text-slate-400">
          <span>🧏 LiveCaption — Priya (deaf) on a call</span>
          <span>{capBadge}</span>
        </div>
        <div className="min-h-6 text-base">{cap.text || "…"}</div>
      </div>

      {lane === "pulse" && (
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <Chip label="Outbox" value={sim.pulse.outbox.length} />
          <Chip label="Payments verifying" value={sim.pulse.unknownPayments} warn={sim.pulse.unknownPayments > 0} />
          <Chip label="Cached" value={sim.pulse.cache.size} />
          <Chip label="Probe quality" value={`${Math.round(sim.pulse.forecast.measuredQ * 100)}%`} />
        </div>
      )}

      <ol className="mt-3 h-64 overflow-y-auto space-y-1 text-sm mono pr-1" aria-label={`${title} event log`}>
        {app.log.map((e, i) => (
          <li key={app.log.length - i} className={KIND_CLASS[e.kind]}>
            <span className="text-slate-400">{(e.t / 1000).toFixed(0).padStart(3, " ")}s</span> {e.text}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Chip({ label, value, warn }: { label: string; value: string | number; warn?: boolean }) {
  return (
    <span className={`rounded-full px-2.5 py-1 ${warn ? "bg-amber-500/20 text-amber-200" : "bg-slate-800 text-slate-300"}`}>
      {label}: <b>{value}</b>
    </span>
  );
}

const SCORE_ROWS: { label: string; k: keyof Score; d: number; unit?: string }[] = [
  { label: "Errors shown to rider", k: "errorsShown", d: 0 },
  { label: "Customers charged twice", k: "doubleCharges", d: 0 },
  { label: "Duplicate deliveries", k: "duplicateDeliveries", d: 0 },
  { label: "Lost actions", k: "lostActions", d: 0 },
  { label: "Time rider stuck waiting", k: "blockedS", d: 0, unit: "s" },
  { label: "Caption gap (deaf user)", k: "captionGapS", d: 0, unit: "s" },
  { label: "Location points lost", k: "pointsLost", d: 0 },
  { label: "Data uploaded", k: "dataUpMB", d: 2, unit: "MB" },
  { label: "Failed network requests", k: "failedRequests", d: 0 },
];

function Scoreboard({ sim }: { sim: Simulation }) {
  const n = sim.score("normal");
  const sf = sim.score("safe");
  const p = sim.score("pulse");
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <h2 className="font-semibold">
        Scoreboard {sim.finished ? <span className="text-emerald-400">· final</span> : <span className="text-slate-400">· live</span>}
      </h2>
      <p className="text-xs text-slate-400">
        Middle column = a strong baseline: the same offline-first app with safe queues and payment checks, but <b>no prediction</b>.
      </p>
      <div className="overflow-x-auto">
        <table className="mt-2 w-full text-sm min-w-[520px]">
          <thead className="text-slate-400 text-left">
            <tr>
              <th className="py-1 font-normal">Metric (this trip)</th>
              <th className="py-1 font-normal text-right">Normal app</th>
              <th className="py-1 font-normal text-right">Offline-first, no prediction</th>
              <th className="py-1 font-normal text-right">WebPulse</th>
            </tr>
          </thead>
          <tbody>
            {SCORE_ROWS.map((r) => {
              const pending = !sim.finished && (r.k === "lostActions" || r.k === "pointsLost");
              const cell = (v: number) => (pending ? "…" : `${v.toFixed(r.d)}${r.unit ? ` ${r.unit}` : ""}`);
              const best = Math.min(n[r.k], sf[r.k], p[r.k]);
              const cls = (v: number) => (v === best && v < Math.max(n[r.k], sf[r.k], p[r.k]) ? "text-emerald-300 font-semibold" : "");
              return (
                <tr key={r.k} className="border-t border-slate-800">
                  <td className="py-1.5">{r.label}</td>
                  <td className={`py-1.5 text-right mono ${cls(n[r.k])}`}>{cell(n[r.k])}</td>
                  <td className={`py-1.5 text-right mono ${cls(sf[r.k])}`}>{cell(sf[r.k])}</td>
                  <td className={`py-1.5 text-right mono ${cls(p[r.k])}`}>{cell(p[r.k])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AccuracyCard({ sim }: { sim: Simulation }) {
  const a = sim.accuracy();
  const precision = a.alarmSeconds ? ((a.alarmSeconds - a.falseAlarmSeconds) / a.alarmSeconds) * 100 : 100;
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <h2 className="font-semibold">Is the forecast honest?</h2>
      <p className="text-xs text-slate-400">Every prediction is checked against what really happened.</p>
      <dl className="mt-3 grid grid-cols-2 gap-3">
        <Stat label="Drops warned ≥3 s ahead" value={`${a.warned} / ${a.drops}`} />
        <Stat label="Average warning time" value={`${a.avgLeadS.toFixed(1)} s`} />
        <Stat label="Alarm seconds followed by a drop" value={`${precision.toFixed(0)}%`} />
        <Stat label="Unmapped zones" value="trend layer only" />
      </dl>
      <p className="mt-3 text-xs text-slate-400">
        Surprise zones (the lift, or the ones you click in) are not on the map, so they can&apos;t be predicted from location. WebPulse then
        falls back to safe handling: payments go to &ldquo;verifying&rdquo; instead of &ldquo;failed&rdquo;. After a trip, use{" "}
        <b>Replay with learned map</b> — the crowd map now knows them.
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-950/50 px-3 py-2">
      <dt className="text-xs text-slate-400">{label}</dt>
      <dd className="text-xl font-bold mono">{value}</dd>
    </div>
  );
}

type BenchRow = Awaited<ReturnType<typeof runHeadless>>;

function Benchmark() {
  const [rows, setRows] = useState<BenchRow[]>([]);
  const [busy, setBusy] = useState(false);
  const N = 20;
  async function run() {
    setBusy(true);
    setRows([]);
    const out: BenchRow[] = [];
    for (let s = 1; s <= N; s++) {
      out.push(await runHeadless(1000 + s));
      setRows([...out]);
    }
    setBusy(false);
  }
  const avg = (lane: LaneName, k: keyof Score) => rows.reduce((a, r) => a + r[lane][k], 0) / Math.max(1, rows.length);
  const drops = rows.reduce((a, r) => a + r.accuracy.drops, 0);
  const warned = rows.reduce((a, r) => a + r.accuracy.warned, 0);
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Benchmark · {N} trips with different random networks</h2>
          <p className="text-xs text-slate-400">One lucky run proves nothing — this runs the whole trip {N} times in your browser and averages.</p>
        </div>
        <button onClick={run} disabled={busy} className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
          {busy ? `Running… ${rows.length}/${N}` : `Run ${N}-trip benchmark`}
        </button>
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="mt-3 w-full text-sm min-w-[560px]">
            <thead className="text-slate-400 text-left">
              <tr>
                <th className="font-normal">Average per trip ({rows.length} trips)</th>
                <th className="font-normal text-right">Normal app</th>
                <th className="font-normal text-right">Offline-first, no prediction</th>
                <th className="font-normal text-right">WebPulse</th>
              </tr>
            </thead>
            <tbody>
              {SCORE_ROWS.map((r) => (
                <tr key={r.k} className="border-t border-slate-800">
                  <td className="py-1">{r.label}</td>
                  {(["normal", "safe", "pulse"] as const).map((lane) => (
                    <td key={lane} className={`py-1 text-right mono ${lane === "pulse" ? "text-emerald-300" : ""}`}>
                      {avg(lane, r.k).toFixed(r.d === 0 ? 1 : r.d)}
                      {r.unit ? ` ${r.unit}` : ""}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="border-t border-slate-800">
                <td className="py-1">Drops warned ≥3 s ahead</td>
                <td className="py-1 text-right mono">—</td>
                <td className="py-1 text-right mono">—</td>
                <td className="py-1 text-right mono text-emerald-300">
                  {warned}/{drops} ({drops ? Math.round((warned / drops) * 100) : 0}%)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
