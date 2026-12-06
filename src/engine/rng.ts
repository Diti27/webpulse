// Deterministic randomness, so every simulated run can be replayed exactly (same seed = same trip).

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable pseudo-random number in [0,1) for an integer position. */
export function hash01(seed: number, x: number): number {
  let h = (Math.imul(seed | 0, 374761393) + Math.imul(x | 0, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 1-D value noise in [0,1). `period` = how many units between random points. */
export function valueNoise(seed: number, x: number, period: number): number {
  const p = x / period;
  const i = Math.floor(p);
  const f = p - i;
  const s = f * f * (3 - 2 * f);
  return hash01(seed, i) * (1 - s) + hash01(seed, i + 1) * s;
}

export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
