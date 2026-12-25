/** Small serialisable PRNG (mulberry32). State lives in the world so every timeline is reproducible. */
export type RngState = { s: number };

export function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function next(r: RngState): number {
  r.s = (r.s + 0x6d2b79f5) >>> 0;
  let t = r.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const range = (r: RngState, a: number, b: number) => a + next(r) * (b - a);
export const int = (r: RngState, a: number, b: number) => Math.floor(range(r, a, b + 1));
export const pick = <T>(r: RngState, arr: readonly T[]): T => arr[Math.floor(next(r) * arr.length)];
export const chance = (r: RngState, p: number) => next(r) < p;

/** Stateless 2D value noise + fbm, seeded. */
export function makeNoise(seed: number) {
  const h = (x: number, y: number) => {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x: number, y: number, oct = 4) => {
    let a = 0.5, f = 1, s = 0, t = 0;
    for (let i = 0; i < oct; i++) { s += a * noise(x * f, y * f); t += a; a *= 0.5; f *= 2.03; }
    return s / t;
  };
  return { noise, fbm };
}
