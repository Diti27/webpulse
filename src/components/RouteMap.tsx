"use client";

import type { Simulation } from "@/engine/simulation";
import { SCRIPT } from "@/engine/simulation";
import { BAD_Q } from "@/engine/network";
import { ROUTE_LENGTH } from "@/engine/world";

const PTS: [number, number][] = [
  [30, 200], [180, 200], [260, 120], [420, 110], [500, 190], [640, 210], [720, 130], [860, 90], [970, 150],
];

const SEG = PTS.slice(1).map((p, i) => Math.hypot(p[0] - PTS[i][0], p[1] - PTS[i][1]));
const TOTAL = SEG.reduce((a, b) => a + b, 0);

export function pointAt(s: number): [number, number] {
  let d = (Math.max(0, Math.min(ROUTE_LENGTH, s)) / ROUTE_LENGTH) * TOTAL;
  for (let i = 0; i < SEG.length; i++) {
    if (d <= SEG[i] || i === SEG.length - 1) {
      const f = SEG[i] ? Math.min(1, d / SEG[i]) : 0;
      return [PTS[i][0] + (PTS[i + 1][0] - PTS[i][0]) * f, PTS[i][1] + (PTS[i + 1][1] - PTS[i][1]) * f];
    }
    d -= SEG[i];
  }
  return PTS[PTS.length - 1];
}

function pathBetween(a: number, b: number) {
  const n = Math.max(2, Math.ceil((b - a) / 5));
  const pts = Array.from({ length: n + 1 }, (_, i) => pointAt(a + ((b - a) * i) / n));
  return "M" + pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" L");
}

function qColor(q: number) {
  if (q < BAD_Q) return "#ef4444";
  if (q < 0.6) return "#f59e0b";
  return "#22c55e";
}

const LEVEL_COLOR: Record<string, string> = {
  good: "#22c55e",
  watch: "#eab308",
  imminent: "#f97316",
  degraded: "#ef4444",
  recovering: "#38bdf8",
};

export function RouteMap({ sim, onAddZone }: { sim: Simulation; onAddZone: (s: number) => void }) {
  const [x, y] = pointAt(sim.position);
  const level = sim.pulse.forecast.level;

  function handleClick(e: React.MouseEvent<SVGSVGElement>) {
    const svg = e.currentTarget;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const p = pt.matrixTransform(ctm.inverse());
    let best = 0;
    let bestD = Infinity;
    for (let s = 0; s <= ROUTE_LENGTH; s += 5) {
      const [px, py] = pointAt(s);
      const d = Math.hypot(px - p.x, py - p.y);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (bestD < 30) onAddZone(best);
  }

  return (
    <svg
      viewBox="0 0 1000 250"
      className="w-full cursor-crosshair select-none"
      role="img"
      aria-label="Delivery route with crowd-sourced network quality. Click on the route to add a surprise dead zone."
      onClick={handleClick}
    >
      <path d={pathBetween(0, ROUTE_LENGTH)} stroke="#1e293b" strokeWidth={22} fill="none" strokeLinecap="round" />
      {sim.world.cells.map((c) => (
        <path
          key={c.index}
          d={pathBetween(c.start, c.end)}
          stroke={qColor(c.q)}
          strokeOpacity={0.85}
          strokeWidth={10}
          fill="none"
        />
      ))}

      {sim.world.zones.map((z) => {
        const [lx, ly] = pointAt((z.start + z.end) / 2);
        const hidden = !z.inMap;
        return (
          <g key={z.id}>
            {hidden && (
              <path
                d={pathBetween(z.start, z.end)}
                stroke={z.kind === "chaos" ? "#a855f7" : "#e2e8f0"}
                strokeWidth={26}
                strokeDasharray="4 5"
                strokeOpacity={0.7}
                fill="none"
              />
            )}
            <text x={lx} y={ly + (ly > 150 ? 34 : -22)} textAnchor="middle" fontSize={13} fill={hidden ? "#c4b5fd" : "#cbd5e1"}>
              {z.label}
              {hidden ? " · not on map" : ""}
            </text>
          </g>
        );
      })}

      {SCRIPT.map((st, i) => {
        const [sx, sy] = pointAt(st.s);
        const done = sim.firedSteps.has(i);
        return (
          <g key={i}>
            <circle cx={sx} cy={sy} r={4} fill={done ? "#94a3b8" : "#f8fafc"} stroke="#0f172a" strokeWidth={1.5} />
            <title>{st.label}</title>
          </g>
        );
      })}

      <circle cx={x} cy={y} r={9} fill={LEVEL_COLOR[level]} className="rider-ping" />
      <circle cx={x} cy={y} r={9} fill={LEVEL_COLOR[level]} stroke="#fff" strokeWidth={2.5} />
      <text x={x} y={y + 4} textAnchor="middle" fontSize={10}>
        🛵
      </text>
    </svg>
  );
}

export function SignalChart({ sim }: { sim: Simulation }) {
  const W = 600;
  const H = 120;
  const span = 60000;
  const now = sim.clock.now;
  const pts = sim.history.filter((h) => now - h.t <= span);
  const X = (t: number) => W - ((now - t) / span) * W;
  const Y = (q: number) => H - 6 - q * (H - 12);
  const line = (k: "trueQ" | "measuredQ") => pts.map((h, i) => `${i ? "L" : "M"}${X(h.t).toFixed(1)},${Y(h[k]).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Network quality over the last 60 seconds">
      <rect x={0} y={0} width={W} height={H} fill="#0b1220" rx={8} />
      <line x1={0} x2={W} y1={Y(BAD_Q)} y2={Y(BAD_Q)} stroke="#ef4444" strokeDasharray="4 4" strokeOpacity={0.6} />
      <text x={6} y={Y(BAD_Q) - 4} fontSize={10} fill="#fca5a5">
        unusable below this line
      </text>
      <path d={line("trueQ")} stroke="#64748b" strokeWidth={2} fill="none" />
      <path d={line("measuredQ")} stroke="#38bdf8" strokeWidth={2} fill="none" />
    </svg>
  );
}
