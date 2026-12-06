"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPulse, type OutboxEntry, type Pulse, type ProbeSample } from "@/sdk/pulse";
import type { Forecast } from "@/engine/pulse/forecast";
import type { Levers } from "@/engine/pulse/policy";

interface LogLine {
  t: number;
  text: string;
  kind: "ok" | "warn" | "err" | "info";
}

interface NetInfo {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
}

function sessionId() {
  let id = localStorage.getItem("webpulse-live-session");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("webpulse-live-session", id);
  }
  return id;
}

const LEVEL: Record<string, { cls: string; text: string }> = {
  good: { cls: "bg-emerald-500/15 border-emerald-500/40", text: "🟢 Your network is good" },
  watch: { cls: "bg-yellow-500/15 border-yellow-500/40", text: "🟡 Degradation ahead" },
  imminent: { cls: "bg-orange-500/20 border-orange-500/50", text: "⚠️ Signal falling fast — degradation imminent" },
  degraded: { cls: "bg-red-500/20 border-red-500/50", text: "🔴 Offline / unusable — writes are kept safely on this device" },
  recovering: { cls: "bg-sky-500/15 border-sky-500/40", text: "🔵 Signal back — syncing safely" },
};

export default function LiveMode() {
  const pulseRef = useRef<Pulse | null>(null);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [levers, setLevers] = useState<Levers | null>(null);
  const [samples, setSamples] = useState<ProbeSample[]>([]);
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  const [log, setLog] = useState<LogLine[]>([]);
  const [server, setServer] = useState<Record<string, number>>({});
  const [faults, setFaults] = useState({ extraLatencyMs: 0, dropRate: 0, offline: false });
  const [net, setNet] = useState<NetInfo | null>(null);
  const [orderNo, setOrderNo] = useState(1);
  const [session, setSession] = useState("");
  const [online, setOnline] = useState(true);

  const say = (text: string, kind: LogLine["kind"] = "info") => setLog((l) => [{ t: Date.now(), text, kind }, ...l].slice(0, 40));

  useEffect(() => {
    const id = sessionId();
    setSession(id);
    const pulse = createPulse();
    pulseRef.current = pulse;
    const off = [
      pulse.on("forecast", setForecast),
      pulse.on("levers", setLevers),
      pulse.on("probe", () => setSamples([...pulse.samples])),
      pulse.on("outbox", (o) => setOutbox([...o])),
      pulse.on("synced", ({ entry }) => {
        say(`Synced: ${entry.label} ✓ (attempt ${entry.attempts}, same key — server applies it once)`, "ok");
        void refreshServer(id);
      }),
    ];
    setOutbox([...pulse.outbox]);
    pulse.start();
    const c = (navigator as Navigator & { connection?: NetInfo }).connection;
    if (c) setNet({ effectiveType: c.effectiveType, downlink: c.downlink, rtt: c.rtt });
    void refreshServer(id);
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      off.forEach((f) => f());
      pulse.stop();
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  async function refreshServer(id: string) {
    try {
      const r = await fetch("/api/rpc/stats", { method: "POST", body: JSON.stringify({ session: id, lane: "live" }) });
      const s = (await r.json()) as { deliveries: Record<string, number> };
      setServer(s.deliveries ?? {});
    } catch {
      /* offline: keep last known */
    }
  }

  async function deliver() {
    const pulse = pulseRef.current!;
    const n = orderNo;
    setOrderNo(n + 1);
    const res = await pulse.fetch("/api/rpc/deliver", {
      method: "POST",
      priority: "critical",
      label: `Delivery #${n}`,
      idempotencyKey: `${session}-deliver-${n}`,
      body: JSON.stringify({ session, lane: "live", orderId: String(n) }),
    });
    if (res.status === "sent") say(`Delivery #${n} saved on the server`, "ok");
    else if (res.status === "queued") say(`Delivery #${n} saved on this device ✓ — will sync automatically`, "warn");
    else say(`Delivery #${n}: reply lost — outcome unknown, will retry with the same key (no duplicate possible)`, "warn");
    void refreshServer(session);
  }

  async function analytics() {
    const res = await pulseRef.current!.fetch("/api/rpc/analytics", {
      method: "POST",
      priority: "low",
      label: "Analytics event",
      body: JSON.stringify({ session, lane: "live", events: 1 }),
    });
    say(res.status === "sent" ? "Analytics event sent" : "Analytics event deferred (low priority) until the network is good", "info");
  }

  function applyFaults(f: Partial<typeof faults>) {
    const next = { ...faults, ...f };
    setFaults(next);
    pulseRef.current?.setFaults(next);
  }

  const f = forecast;
  const last = samples[samples.length - 1];
  const trendOnly = !!f && (f.level === "watch" || f.level === "imminent") && f.source === "trend";
  const ui = trendOnly
    ? { cls: "bg-slate-800/60 border-slate-600", text: "〰️ Signal weakening — quietly saving data (no alert)" }
    : LEVEL[f?.level ?? "good"];

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 space-y-5">
      <nav className="flex flex-wrap gap-4 text-sm text-sky-400">
        <Link href="/" className="hover:underline">
          ← Home
        </Link>
        <Link href="/demo" className="hover:underline">
          Simulated demo
        </Link>
        <Link href="/results" className="hover:underline">
          Results on real data
        </Link>
      </nav>
      <header>
        <h1 className="text-2xl md:text-3xl font-bold">Live mode · your real network</h1>
        <p className="text-slate-300 mt-1 max-w-3xl">
          No simulation here. The WebPulse SDK measures <b>this browser&apos;s real connection</b> to the server every 1–2 seconds and protects
          every write. Try it: turn off your Wi-Fi (or DevTools → Network → Offline), mark a delivery, then turn Wi-Fi back on.
        </p>
      </header>

      <div className={`rounded-xl border px-4 py-3 text-lg font-semibold ${ui.cls}`} aria-live="polite">
        {ui.text}
        {f && !trendOnly && (f.level === "imminent" || f.level === "watch") && f.etaS !== null && (
          <span className="font-normal text-slate-300"> · in ~{f.etaS.toFixed(0)} s</span>
        )}
      </div>

      <section className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <h2 className="font-semibold">Real measurements</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
            <Stat k="Round trip" v={last?.rttMs != null ? `${Math.round(last.rttMs)} ms` : last ? "failed" : "…"} />
            <Stat k="Quality" v={last ? `${Math.round(last.q * 100)}%` : "…"} />
            <Stat k="Probe cost" v={probeCost(samples.length)} />
            <Stat k="Browser says" v={online ? "online" : "offline"} />
          </div>
          <RttChart samples={samples} />
          <p className="text-xs text-slate-400">
            {net
              ? `Network Information API (Chromium only): ${net.effectiveType ?? "?"}, ~${net.downlink ?? "?"} Mbps, ~${net.rtt ?? "?"} ms. WebPulse doesn't rely on it.`
              : "This browser doesn't support the Network Information API — WebPulse doesn't need it: it measures with timed probes."}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="font-semibold">Levers right now</h2>
          {levers && (
            <ul className="mt-2 space-y-1.5 text-sm">
              <Lever k="Resource loading" v={levers.resourceLoading} active={levers.resourceLoading !== "on-demand"} />
              <Lever k="API calls" v={levers.apiCalls} active={levers.apiCalls !== "send-all"} />
              <Lever k="Sync frequency" v={levers.syncIntervalMs === null ? "paused" : `every ${levers.syncIntervalMs / 1000} s`} active={levers.syncIntervalMs !== 2000} />
              <Lever k="Media quality" v={levers.media} active={levers.media !== "full"} />
              <Lever k="Compression" v={levers.compression ? "on" : "off"} active={levers.compression} />
              <Lever k="Caching" v={levers.caching} active={levers.caching !== "normal"} />
              <Lever k="Computation" v={levers.compute} active={levers.compute !== "cloud"} />
            </ul>
          )}
          <p className="mt-3 text-xs text-slate-400">
            A laptop doesn&apos;t move, so only the live + trend layers run here. The map layer needs a route and GPS (see the demo and the
            real-data results).
          </p>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-sky-500/40 bg-sky-950/20 p-4 space-y-3">
          <h2 className="font-semibold">Try it</h2>
          <button onClick={deliver} className="w-full rounded-lg bg-sky-500 px-4 py-2.5 font-semibold text-slate-950 hover:bg-sky-400">
            ✅ Mark delivery #{orderNo} as done (critical)
          </button>
          <button onClick={analytics} className="w-full rounded-lg bg-slate-800 px-4 py-2 text-sm hover:bg-slate-700">
            📈 Send an analytics event (low priority)
          </button>
          <fieldset className="rounded-lg border border-slate-700 p-3 text-sm space-y-2">
            <legend className="px-1 text-xs text-slate-400">Fault injection (simulated, for demos without unplugging)</legend>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={faults.offline} onChange={(e) => applyFaults({ offline: e.target.checked })} /> Go offline
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={faults.extraLatencyMs > 0}
                onChange={(e) => applyFaults({ extraLatencyMs: e.target.checked ? 1500 : 0 })}
              />{" "}
              Add 1.5 s latency
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={faults.dropRate > 0} onChange={(e) => applyFaults({ dropRate: e.target.checked ? 0.5 : 0 })} /> Drop
              50% of requests
            </label>
          </fieldset>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="font-semibold">Outbox on this device ({outbox.length})</h2>
          <p className="text-xs text-slate-400">Stored in the browser — survives a page reload. Each entry keeps its Idempotency-Key.</p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {outbox.length === 0 && <li className="text-slate-400">Empty — everything is synced.</li>}
            {outbox.map((e) => (
              <li key={e.key} className="rounded bg-slate-950/50 px-2 py-1">
                <span className={e.priority === "critical" ? "text-amber-300" : "text-slate-300"}>{e.label}</span>
                <span className="text-xs text-slate-400">
                  {" "}
                  · {e.priority} · tries {e.attempts} · key …{e.key.slice(-6)}
                </span>
              </li>
            ))}
          </ul>
          <h2 className="font-semibold mt-4">On the server</h2>
          <p className="text-xs text-slate-400">How many times the server recorded each delivery (once per key). Prototype storage is in memory: a server restart clears it.</p>
          <ul className="mt-2 flex flex-wrap gap-2 text-sm">
            {Object.keys(server).length === 0 && <li className="text-slate-400">No deliveries yet.</li>}
            {Object.entries(server).map(([id, n]) => (
              <li key={id} className={`rounded-full px-2.5 py-1 ${n === 1 ? "bg-emerald-500/20 text-emerald-200" : "bg-red-500/20 text-red-200"}`}>
                #{id}: ×{n}
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="font-semibold">Event log</h2>
          <ol className="mt-2 h-72 overflow-y-auto space-y-1 text-sm mono" aria-live="polite">
            {log.map((l, i) => (
              <li
                key={log.length - i}
                className={l.kind === "ok" ? "text-emerald-300" : l.kind === "warn" ? "text-amber-300" : l.kind === "err" ? "text-red-300" : "text-slate-300"}
              >
                <span className="text-slate-400">{new Date(l.t).toLocaleTimeString()}</span> {l.text}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="font-semibold">Use it in any app</h2>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs mono text-slate-200">{`import { createPulse } from "@/sdk/pulse";

const pulse = createPulse();
pulse.start();
pulse.on("forecast", (f) => showBanner(f.level, f.etaS));

// Writes are never lost and never applied twice:
const r = await pulse.fetch("/api/rpc/deliver", {
  method: "POST",
  priority: "critical",              // critical | normal | low
  body: JSON.stringify({ orderId: "42" }),
});
// r.status: "sent" | "queued" (stored on device) | "unknown" (retried safely with the same key)`}</pre>
      </section>
    </main>
  );
}

/** Measured download size of probes (Resource Timing API) + ~0.5 KB request headers each (estimate). */
function probeCost(fallbackCount: number) {
  if (typeof performance === "undefined" || fallbackCount === 0) return "…";
  const e = performance.getEntriesByType("resource").filter((r) => r.name.includes("/api/ping")) as PerformanceResourceTiming[];
  const count = e.length || fallbackCount;
  const downKB = e.reduce((a, r) => a + (r.transferSize || 340), 0) / 1000;
  const totalKB = downKB + count * 0.5;
  const perProbe = count ? totalKB / count : 0.84;
  return `${totalKB.toFixed(0)} KB · ~${((perProbe * 1800) / 1000).toFixed(1)} MB/h`;
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-lg bg-slate-950/50 px-3 py-2">
      <div className="text-xs text-slate-400">{k}</div>
      <div className="font-bold mono">{v}</div>
    </div>
  );
}

function Lever({ k, v, active }: { k: string; v: string; active: boolean }) {
  return (
    <li className={`flex justify-between rounded px-2 py-1 ${active ? "bg-orange-400/10 text-orange-200" : "bg-slate-950/40"}`}>
      <span>
        {active ? "✅" : "▫️"} {k}
      </span>
      <span className="mono text-xs">{v}</span>
    </li>
  );
}

function RttChart({ samples }: { samples: ProbeSample[] }) {
  const W = 600;
  const H = 110;
  const max = Math.max(200, ...samples.map((s) => s.rttMs ?? 0));
  const n = Math.max(1, samples.length - 1);
  const X = (i: number) => (i / n) * W;
  const Y = (ms: number) => H - 8 - (ms / max) * (H - 16);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Measured round-trip time of the last probes">
      <rect width={W} height={H} rx={8} fill="#0b1220" />
      {samples.map((s, i) =>
        s.rttMs === null ? <rect key={i} x={X(i) - 3} y={8} width={6} height={H - 16} fill="#ef4444" opacity={0.5} /> : null,
      )}
      <path
        d={samples
          .map((s, i) => (s.rttMs === null ? null : `${X(i).toFixed(1)},${Y(s.rttMs).toFixed(1)}`))
          .filter(Boolean)
          .map((p, i) => `${i ? "L" : "M"}${p}`)
          .join(" ")}
        stroke="#38bdf8"
        strokeWidth={2}
        fill="none"
      />
      <text x={6} y={14} fontSize={10} fill="#94a3b8">
        round trip (ms) · red = probe failed
      </text>
    </svg>
  );
}
