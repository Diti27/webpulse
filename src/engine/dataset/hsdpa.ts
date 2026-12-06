// Parser + geometry for the Riiser et al. (MMSys 2013) HSDPA commute-path bandwidth logs.
// Line format: unixSec  monoMs  lat  lon  bytesSincePrev  msSincePrev

export interface TraceSample {
  t: number; // seconds since trip start
  lat: number;
  lon: number;
  kbps: number;
}

export interface Trace {
  route: string;
  id: string;
  startedAt: number; // unix seconds
  samples: TraceSample[];
}

export function parseLog(route: string, id: string, text: string): Trace {
  const samples: TraceSample[] = [];
  let t0 = -1;
  for (const line of text.split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 6) continue;
    const unix = Number(p[0]);
    const lat = Number(p[2]);
    const lon = Number(p[3]);
    const bytes = Number(p[4]);
    const ms = Number(p[5]);
    if (!Number.isFinite(unix) || !Number.isFinite(bytes) || !(ms > 0)) continue;
    if (t0 < 0) t0 = unix;
    samples.push({ t: unix - t0, lat, lon, kbps: (bytes * 8) / ms });
  }
  return { route, id, startedAt: t0, samples };
}

/** Metres between two GPS points (equirectangular approximation, fine for < 50 km). */
export function distM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371000;
  const x = ((bLon - aLon) * Math.PI) / 180 * Math.cos((((aLat + bLat) / 2) * Math.PI) / 180);
  const y = ((bLat - aLat) * Math.PI) / 180;
  return Math.sqrt(x * x + y * y) * R;
}

export interface RefPoint {
  lat: number;
  lon: number;
  s: number; // metres from route start
}

/** Reference path for a route: one trip's GPS track, de-duplicated, with cumulative distance. */
export function buildReference(trace: Trace): RefPoint[] {
  const pts: RefPoint[] = [];
  for (const x of trace.samples) {
    if (!x.lat || !x.lon) continue;
    const last = pts[pts.length - 1];
    if (last) {
      const d = distM(last.lat, last.lon, x.lat, x.lon);
      if (d < 5) continue;
      if (d > 2000) continue; // GPS glitch
      pts.push({ lat: x.lat, lon: x.lon, s: last.s + d });
    } else pts.push({ lat: x.lat, lon: x.lon, s: 0 });
  }
  return pts;
}

/** Project a GPS point onto the reference path → distance along the route (and how far off it is). */
export function project(ref: RefPoint[], lat: number, lon: number): { s: number; off: number } {
  let best = { s: 0, off: Infinity };
  for (let i = 0; i < ref.length - 1; i++) {
    const a = ref[i];
    const b = ref[i + 1];
    // local planar coordinates in metres relative to a
    const kx = 111320 * Math.cos((a.lat * Math.PI) / 180);
    const ky = 110540;
    const bx = (b.lon - a.lon) * kx;
    const by = (b.lat - a.lat) * ky;
    const px = (lon - a.lon) * kx;
    const py = (lat - a.lat) * ky;
    const L2 = bx * bx + by * by;
    const f = L2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / L2)) : 0;
    const dx = px - f * bx;
    const dy = py - f * by;
    const off = Math.sqrt(dx * dx + dy * dy);
    if (off < best.off) best = { s: a.s + f * (b.s - a.s), off };
  }
  return best;
}
