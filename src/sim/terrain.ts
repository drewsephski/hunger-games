import { SIZE, NODES } from './config';
import { hashString, makeNoise, next, range, int, type RngState } from './rng';
import type { NodeKind, ResourceNode } from './types';

export interface Terrain {
  seed: string;
  /** height at cell centres; sea level is 0 */
  h: Float32Array;
  /** moisture 0..1, used for biome tint */
  m: Float32Array;
  /** walk cost, 0 = impassable */
  cost: Float32Array;
  river: { x: number; z: number }[];
  start: { x: number; z: number };
  reach: Uint8Array;
}
export const idx = (x: number, z: number) => Math.max(0, Math.min(SIZE - 1, Math.floor(z))) * SIZE + Math.max(0, Math.min(SIZE - 1, Math.floor(x)));
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const cache = new Map<string, Terrain>();
export function getTerrain(seed: string): Terrain {
  let t = cache.get(seed);
  if (!t) {
    if (cache.size > 4) cache.clear();
    t = generate(seed);
    cache.set(seed, t);
  }
  return t;
}

/** Bilinear height at a world position. */
export function heightAt(t: Terrain, x: number, z: number): number {
  const fx = Math.max(0, Math.min(SIZE - 1.001, x - 0.5)), fz = Math.max(0, Math.min(SIZE - 1.001, z - 0.5));
  const xi = Math.floor(fx), zi = Math.floor(fz), u = fx - xi, v = fz - zi;
  const i = zi * SIZE + xi, h = t.h;
  return (h[i] * (1 - u) + h[i + 1] * u) * (1 - v) + (h[i + SIZE] * (1 - u) + h[i + SIZE + 1] * u) * v;
}
export function slopeAt(t: Terrain, x: number, z: number): number {
  return Math.hypot(heightAt(t, x + 1, z) - heightAt(t, x - 1, z), heightAt(t, x, z + 1) - heightAt(t, x, z - 1)) / 2;
}

function generate(seed: string): Terrain {
  const s = hashString(seed);
  const rng: RngState = { s };
  const n = makeNoise(s);
  const N = SIZE, C = N / 2;
  const h = new Float32Array(N * N), m = new Float32Array(N * N), cost = new Float32Array(N * N);

  const peakA = range(rng, 0, Math.PI * 2);
  const px = C + Math.cos(peakA) * 34, pz = C + Math.sin(peakA) * 34;
  const p2x = C + Math.cos(peakA + 0.7) * 40, p2z = C + Math.sin(peakA + 0.7) * 40;

  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const wx = x + (n.fbm(x * 0.022 + 9, z * 0.022, 3) - 0.5) * 34, wz = z + (n.fbm(x * 0.022, z * 0.022 + 40, 3) - 0.5) * 34;
    const d = Math.hypot(wx - C, wz - C) / (C * 0.86);
    const island = 1 - smooth(0.62, 1.0, d);
    const hills = n.fbm(x * 0.028 + 100, z * 0.028 + 7, 4);
    const fine = n.fbm(x * 0.11, z * 0.11, 2) - 0.5;
    let y = -3.2 + island * (4.1 + Math.pow(hills, 1.8) * 7) + fine * 0.5 * island;
    const ridge = 1 - Math.abs(n.fbm(x * 0.045 + 50, z * 0.045 + 50, 3) * 2 - 1);
    const mt = Math.exp(-((x - px) ** 2 + (z - pz) ** 2) / 330) + 0.75 * Math.exp(-((x - p2x) ** 2 + (z - p2z) ** 2) / 200);
    y += mt * (7 + ridge * 11) * island;
    h[z * N + x] = y;
    m[z * N + x] = n.fbm(x * 0.03 + 300, z * 0.03 + 11, 3);
  }

  // A river from the high ground to the far coast, meandering, with its valley cut down to sea level.
  const river: { x: number; z: number }[] = [];
  let rx = C + (px - C) * 0.72, rz = C + (pz - C) * 0.72;
  let ang = peakA + Math.PI + range(rng, -0.35, 0.35);
  for (let i = 0; i < 260; i++) {
    river.push({ x: rx, z: rz });
    const want = peakA + Math.PI;
    ang += (want - ang) * 0.05 + (n.noise(i * 0.09, 77) - 0.5) * 0.42;
    rx += Math.cos(ang); rz += Math.sin(ang);
    if (rx < 3 || rz < 3 || rx > N - 4 || rz > N - 4 || h[idx(rx, rz)] < -1.6) break;
  }
  const L = river.length;
  const fords = [0.3, 0.52, 0.74].map((f) => Math.floor(L * f));
  const rd = new Float32Array(N * N).fill(99), rk = new Int16Array(N * N);
  river.forEach((p, k) => {
    for (let dz = -13; dz <= 13; dz++) for (let dx = -13; dx <= 13; dx++) {
      const x = Math.floor(p.x) + dx, z = Math.floor(p.z) + dz;
      if (x < 0 || z < 0 || x >= N || z >= N) continue;
      const d = Math.hypot(x + 0.5 - p.x, z + 0.5 - p.z), i = z * N + x;
      if (d < rd[i]) { rd[i] = d; rk[i] = k; }
    }
  });
  for (let i = 0; i < N * N; i++) {
    if (rd[i] > 13) continue;
    const f = rk[i] / L, w = 1.3 + f * 1.5;
    const ford = Math.min(...fords.map((k) => Math.abs(rk[i] - k)));
    const bed = ford < 2.6 ? -0.18 : -1.1;
    const v = smooth(w * 0.55, w + 2 + (1 - f) * 7, rd[i]);
    const bank = rd[i] < w ? bed : 0.45;
    const floor = rd[i] < w ? bed + smooth(w * 0.45, w, rd[i]) * (0.4 - bed) : bank;
    h[i] = h[i] < 0 ? Math.min(h[i], floor) : floor + (Math.max(h[i], floor) - floor) * v;
    m[i] = Math.min(1, m[i] + (1 - rd[i] / 13) * 0.3);
  }

  const terrain: Terrain = { seed, h, m, cost, river, start: { x: C, z: C }, reach: new Uint8Array(N * N) };
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const i = z * N + x, y = h[i];
    if (x < 2 || z < 2 || x > N - 3 || z > N - 3 || y < -0.32) { cost[i] = 0; continue; }
    const sl = Math.hypot(h[i + 1] - h[i - 1], h[i + N] - h[i - N]) / 2;
    cost[i] = sl > 1.5 || y > 13 ? 0 : 1 + sl * 2.4 + (y < 0.05 ? 1.6 : 0);
  }

  // Best starting meadow: flat, low, near fresh water and the middle.
  let best = -1e9;
  for (let z = 24; z < N - 24; z += 2) for (let x = 24; x < N - 24; x += 2) {
    const i = z * N + x;
    if (h[i] < 0.5 || h[i] > 4.5) continue;
    let flat = 0;
    for (let dz = -6; dz <= 6; dz += 3) for (let dx = -6; dx <= 6; dx += 3) { const j = (z + dz) * N + x + dx; flat += Math.abs(h[j] - h[i]) + (cost[j] === 0 ? 2 : 0); }
    const sc = -flat - Math.hypot(x - C, z - C) * 0.18 - Math.abs(rd[i] - 9) * 0.7;
    if (sc > best) { best = sc; terrain.start = { x: x + 0.5, z: z + 0.5 }; }
  }
  // Everything reachable on foot from the start.
  const q = [idx(terrain.start.x, terrain.start.z)];
  terrain.reach[q[0]] = 1;
  while (q.length) {
    const i = q.pop()!;
    for (const j of [i - 1, i + 1, i - N, i + N]) if (j >= 0 && j < N * N && !terrain.reach[j] && cost[j] > 0) { terrain.reach[j] = 1; q.push(j); }
  }
  return terrain;
}

export function makeNode(t: Terrain, rng: RngState, id: string, kind: NodeKind, x: number, z: number): ResourceNode {
  const spec = NODES[kind];
  const max = int(rng, ...spec.max), count = int(rng, ...spec.spots);
  const spots: ResourceNode['spots'] = [];
  for (let k = 0; k < count * 6 && spots.length < count; k++) {
    const a = range(rng, 0, Math.PI * 2), r = Math.sqrt(next(rng)) * spec.r;
    const sx = count === 1 ? x : x + Math.cos(a) * r, sz = count === 1 ? z : z + Math.sin(a) * r;
    const s = range(rng, 0.8, 1.25);
    if (kind !== 'shoal' && (heightAt(t, sx, sz) < 0.25 || t.cost[idx(sx, sz)] === 0)) continue;
    if (spots.some((p) => Math.hypot(p.x - sx, p.z - sz) < (kind === 'grove' ? 1.35 : 0.9))) continue;
    spots.push({ x: sx, z: sz, s });
  }
  if (!spots.length) spots.push({ x, z, s: 1 });
  return { id, kind, x, z, amount: max, max, spots };
}

export function placeNodes(t: Terrain, rng: RngState): Record<string, ResourceNode> {
  const nodes: Record<string, ResourceNode> = {};
  let seq = 0;
  const far = (x: number, z: number, d: number, kind?: NodeKind) => Object.values(nodes).every((n) => (kind && n.kind !== kind) || Math.hypot(n.x - x, n.z - z) >= d);
  const put = (kind: NodeKind, x: number, z: number) => { const id = `R${++seq}`; nodes[id] = makeNode(t, rng, id, kind, x, z); };
  const ok: Record<NodeKind, (h: number, sl: number, m: number, ds: number) => boolean> = {
    grove: (h, sl) => h > 0.7 && h < 7.5 && sl < 0.8,
    outcrop: (h, sl) => h > 1.2 && sl < 1.3 && (h > 3 || sl > 0.25),
    vein: (h) => h > 4.2,
    thicket: (h, sl) => h > 0.6 && h < 5 && sl < 0.6,
    herbs: (h, _s, m) => h > 0.5 && h < 6 && m > 0.45,
    amber: (h, _s, _m, ds) => h > 0.2 && h < 1.6 && ds > 38,
    shoal: () => false,
  };
  const S = t.start;
  // Guaranteed essentials within sight of the start so every beginning is survivable but not comfortable.
  const near: [NodeKind, number, number][] = [['thicket', 9, 15], ['grove', 12, 18], ['outcrop', 16, 30], ['thicket', 18, 28]];
  for (const [kind, a, b] of near) for (let k = 0; k < 400; k++) {
    const an = range(rng, 0, Math.PI * 2), r = range(rng, a, b + k * 0.04), x = S.x + Math.cos(an) * r, z = S.z + Math.sin(an) * r;
    if (!t.reach[idx(x, z)] || heightAt(t, x, z) < 0.6 || slopeAt(t, x, z) > 0.9 || !far(x, z, 9)) continue;
    put(kind, x, z); break;
  }
  // Shore cells for fishing.
  const shore: [number, number][] = [];
  for (let z = 4; z < SIZE - 4; z++) for (let x = 4; x < SIZE - 4; x++) {
    const i = z * SIZE + x;
    if (t.reach[i] && t.h[i] > 0 && [i - 1, i + 1, i - SIZE, i + SIZE].some((j) => t.h[j] < -0.35)) shore.push([x + 0.5, z + 0.5]);
  }
  shore.sort((a, b) => Math.hypot(a[0] - S.x, a[1] - S.z) - Math.hypot(b[0] - S.x, b[1] - S.z));
  for (const [k, [x, z]] of shore.entries()) {
    if (Object.values(nodes).filter((n) => n.kind === 'shoal').length >= NODES.shoal.count) break;
    if ((k > 40 && next(rng) < 0.6) || !far(x, z, 17, 'shoal')) continue;
    put('shoal', x, z);
  }
  for (const kind of ['grove', 'vein', 'outcrop', 'thicket', 'herbs', 'amber'] as NodeKind[]) {
    const want = NODES[kind].count;
    let have = Object.values(nodes).filter((n) => n.kind === kind).length;
    for (let k = 0; k < 6000 && have < want; k++) {
      const x = range(rng, 6, SIZE - 6), z = range(rng, 6, SIZE - 6), i = idx(x, z);
      if (!t.reach[i] || !ok[kind](t.h[i], slopeAt(t, x, z), t.m[i], Math.hypot(x - S.x, z - S.z))) continue;
      if (Math.hypot(x - S.x, z - S.z) < 9 || !far(x, z, kind === 'grove' ? 8 : 6) || !far(x, z, kind === 'grove' ? 9 : 14, kind)) continue;
      put(kind, x, z); have++;
    }
  }
  return nodes;
}
