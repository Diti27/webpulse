"use client";

import { useMemo, useState } from "react";

export interface RouteResult {
  id: string;
  label: string;
  mode: string;
  trips: number;
  minutes: number;
  lengthKm: number;
  medianKbps: number;
  pctBad: number;
  repeatRate: number;
  forecast: Record<string, { drops: number; warned: number; warnedPct: number; medianLeadS: number; precisionPct: number; falseAlarmsPerHour: number }>;
  path: number[][]; // [lat, lon, quality 0..1, share of samples without GPS]
  showcase: {
    id: string;
    drops: number;
    timeline: { t: number[]; kbps: number[]; level: number[]; drop: number[]; noFix: number[] };
  } | null;
}

function qColor(q: number) {
  if (q < 0.3) return "#ef4444";
  if (q < 0.6) return "#f59e0b";
  return "#22c55e";
}

function RoutePath({ r }: { r: RouteResult }) {
  const W = 520;
  const H = 300;
  const pad = 16;
  const pts = r.path;
  const lat0 = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p[1] * k);
  const ys = pts.map((p) => p[0]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const scale = Math.min((W - 2 * pad) / (maxX - minX || 1), (H - 2 * pad) / (maxY - minY || 1));
  const P = pts.map((p, i) => [pad + (xs[i] - minX) * scale, H - pad - (ys[i] - minY) * scale]);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`GPS track of ${r.label}, coloured by measured network quality`}>
      <rect width={W} height={H} rx={10} fill="#0b1220" />
      {P.slice(1).map((p, i) => {
        const tunnel = pts[i + 1][3] > 0.5;
        return (
          <line
            key={i}
            x1={P[i][0]}
            y1={P[i][1]}
            x2={p[0]}
            y2={p[1]}
            stroke={qColor(pts[i + 1][2])}
            strokeWidth={tunnel ? 7 : 5}
            strokeDasharray={tunnel ? "3 3" : undefined}
            strokeLinecap="round"
          />
        );
      })}
      <circle cx={P[0][0]} cy={P[0][1]} r={6} fill="#f8fafc" />
      <text x={P[0][0] + 9} y={P[0][1] + 4} fontSize={12} fill="#e2e8f0">
        start
      </text>
      <circle cx={P[P.length - 1][0]} cy={P[P.length - 1][1]} r={6} fill="#38bdf8" />
      <text x={P[P.length - 1][0] + 9} y={P[P.length - 1][1] + 4} fontSize={12} fill="#e2e8f0">
        end
      </text>
    </svg>
  );
}

function spans(flags: number[], t: number[], test: (v: number) => boolean) {
  const out: [number, number][] = [];
  let start: number | null = null;
  for (let i = 0; i < flags.length; i++) {
    if (test(flags[i])) start ??= t[i];
    else if (start !== null) {
      out.push([start, t[i]]);
      start = null;
    }
  }
  if (start !== null) out.push([start, t[t.length - 1] + 1]);
  return out;
}

function Timeline({ r }: { r: RouteResult }) {
  const s = r.showcase;
  if (!s) return null;
  const { t, kbps, level, noFix } = s.timeline;
  const W = 1000;
  const H = 210;
  const top = 26;
  const bottom = H - 22;
  const T = t[t.length - 1] || 1;
  const X = (x: number) => (x / T) * W;
  const lo = Math.log10(10);
  const hi = Math.log10(6000);
  const Y = (k: number) => bottom - ((Math.log10(Math.max(10, Math.min(6000, k))) - lo) / (hi - lo)) * (bottom - top);
  const line = t.map((x, i) => `${i ? "L" : "M"}${X(x).toFixed(1)},${Y(kbps[i]).toFixed(1)}`).join(" ");
  const bad = spans(kbps, t, (k) => k < 100);
  const warn = spans(level, t, (l) => l === 1 || l === 2);
  const gps = spans(noFix, t, (v) => v === 1);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Measured bandwidth over one real trip, with WebPulse warnings and real outages">
      <rect width={W} height={H} rx={10} fill="#0b1220" />
      {bad.map(([a, b], i) => (
        <rect key={`b${i}`} x={X(a)} y={top} width={Math.max(1, X(b) - X(a))} height={bottom - top} fill="#ef4444" opacity={0.22} />
      ))}
      {warn.map(([a, b], i) => (
        <rect key={`w${i}`} x={X(a)} y={6} width={Math.max(1, X(b) - X(a))} height={12} rx={3} fill="#f97316" />
      ))}
      {gps.map(([a, b], i) => (
        <rect key={`g${i}`} x={X(a)} y={bottom + 6} width={Math.max(1, X(b) - X(a))} height={8} fill="#64748b" />
      ))}
      <line x1={0} x2={W} y1={Y(100)} y2={Y(100)} stroke="#ef4444" strokeDasharray="5 4" opacity={0.7} />
      <text x={6} y={Y(100) - 4} fontSize={11} fill="#fca5a5">
        100 kbps — unusable below
      </text>
      <path d={line} stroke="#38bdf8" strokeWidth={1.6} fill="none" />
      <text x={W - 6} y={top + 12} fontSize={11} fill="#94a3b8" textAnchor="end">
        {Math.round(T / 60)} min trip
      </text>
    </svg>
  );
}

export default function RouteExplorer({ routes }: { routes: RouteResult[] }) {
  const [id, setId] = useState(routes.find((r) => r.mode === "Metro")?.id ?? routes[0].id);
  const r = useMemo(() => routes.find((x) => x.id === id)!, [routes, id]);
  const f = r.forecast.alerts ?? r.forecast.webpulse; // what the user actually sees
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Choose a real route">
        {routes.map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={x.id === id}
            onClick={() => setId(x.id)}
            className={`rounded-full px-3 py-1.5 text-sm ${x.id === id ? "bg-sky-500 text-slate-950 font-semibold" : "bg-slate-800 hover:bg-slate-700"}`}
          >
            {x.mode} · {x.trips} trips
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h3 className="font-semibold">{r.label}</h3>
          <p className="text-xs text-slate-400 mb-2">
            Real GPS track · colour = crowd map learned from {r.trips} trips · dashed = GPS lost (tunnel / underground)
          </p>
          <RoutePath r={r} />
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h3 className="font-semibold">This route in numbers</h3>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <Stat k="Recorded" v={`${r.trips} trips · ${r.minutes} min`} />
            <Stat k="Route length" v={`${r.lengthKm} km`} />
            <Stat k="Median speed" v={`${r.medianKbps} kbps`} />
            <Stat k="Time unusable (<100 kbps)" v={`${r.pctBad}%`} />
            <Stat k="Outages (≥5 s) in test trips" v={`${f.drops}`} />
            <Stat k="Alerted ≥3 s ahead" v={f.drops ? `${f.warned} (${f.warnedPct}%)` : "—"} />
            <Stat k="Median warning time" v={f.warned ? `${f.medianLeadS} s` : "—"} />
            <Stat k="False alerts per hour" v={`${f.falseAlarmsPerHour}`} />
          </dl>
        </div>
      </div>

      {r.showcase && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex flex-wrap justify-between gap-2">
            <h3 className="font-semibold">One real trip, replayed second by second ({r.showcase.id.replace("_", " ")})</h3>
            <div className="flex flex-wrap gap-3 text-xs text-slate-300">
              <span>
                <span className="inline-block h-2.5 w-4 rounded bg-sky-400 align-middle" /> measured bandwidth (log scale)
              </span>
              <span>
                <span className="inline-block h-2.5 w-4 rounded bg-red-500/50 align-middle" /> really unusable
              </span>
              <span>
                <span className="inline-block h-2.5 w-4 rounded bg-orange-500 align-middle" /> WebPulse warning (map or trend)
              </span>
              <span>
                <span className="inline-block h-2.5 w-4 rounded bg-slate-500 align-middle" /> GPS lost
              </span>
            </div>
          </div>
          <p className="text-xs text-slate-400 mb-2">
            The forecaster only sees what a phone would see at that moment, and a map built from the <b>other</b> trips on this route.
          </p>
          <Timeline r={r} />
        </div>
      )}
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-lg bg-slate-950/50 px-3 py-2">
      <dt className="text-xs text-slate-400">{k}</dt>
      <dd className="font-bold mono">{v}</dd>
    </div>
  );
}
