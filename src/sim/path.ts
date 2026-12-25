import { SIZE } from './config';
import { idx, type Terrain } from './terrain';

const N = SIZE, G = new Float32Array(N * N), FROM = new Int32Array(N * N), STAMP = new Uint32Array(N * N), CLOSED = new Uint32Array(N * N);
let stamp = 0;

/** A* on the walk grid. Worn ground is cheaper, so trails attract more feet and reinforce themselves. */
export function findPath(t: Terrain, wear: Uint8Array, x0: number, z0: number, x1: number, z1: number, near = 0): number[] | null {
  const start = idx(x0, z0); let goal = idx(x1, z1);
  if (t.cost[goal] === 0) {
    let bd = 1e9, bi = -1;
    const gx = goal % N, gz = (goal / N) | 0;
    for (let dz = -5; dz <= 5; dz++) for (let dx = -5; dx <= 5; dx++) {
      const x = gx + dx, z = gz + dz;
      if (x < 0 || z < 0 || x >= N || z >= N) continue;
      const i = z * N + x, d = dx * dx + dz * dz;
      if (t.reach[i] && d < bd) { bd = d; bi = i; }
    }
    if (bi < 0) return null;
    goal = bi;
  }
  if (start === goal) return [goal];
  stamp++;
  const gx = goal % N, gz = (goal / N) | 0;
  const H = (i: number) => { const dx = Math.abs((i % N) - gx), dz = Math.abs(((i / N) | 0) - gz); return (dx + dz - 0.586 * Math.min(dx, dz)) * 0.55; };
  const heap: number[] = [start], F: number[] = [H(start)];
  const push = (i: number, f: number) => {
    let k = heap.length; heap.push(i); F.push(f);
    while (k > 0) { const p = (k - 1) >> 1; if (F[p] <= f) break; heap[k] = heap[p]; F[k] = F[p]; k = p; }
    heap[k] = i; F[k] = f;
  };
  const pop = () => {
    const top = heap[0], li = heap.pop()!, lf = F.pop()!, n = heap.length;
    if (n) { let k = 0; for (;;) { let c = 2 * k + 1; if (c >= n) break; if (c + 1 < n && F[c + 1] < F[c]) c++; if (F[c] >= lf) break; heap[k] = heap[c]; F[k] = F[c]; k = c; } heap[k] = li; F[k] = lf; }
    return top;
  };
  G[start] = 0; STAMP[start] = stamp; FROM[start] = -1;
  while (heap.length) {
    const i = pop();
    if (CLOSED[i] === stamp) continue;
    CLOSED[i] = stamp;
    const x = i % N, z = (i / N) | 0;
    if (i === goal || (near > 0 && Math.hypot(x - gx, z - gz) <= near)) {
      const out: number[] = [];
      for (let j = i; j !== -1; j = FROM[j]) out.push(j);
      return out.reverse();
    }
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
      const j = nz * N + nx, c = t.cost[j];
      if (c === 0 || CLOSED[j] === stamp) continue;
      if (dx && dz && (t.cost[z * N + nx] === 0 || t.cost[nz * N + x] === 0)) continue;
      const g = G[i] + (dx && dz ? 1.414 : 1) * c * (1 - Math.min(0.4, wear[j] / 400));
      if (STAMP[j] !== stamp || g < G[j]) { STAMP[j] = stamp; G[j] = g; FROM[j] = i; push(j, g + H(j)); }
    }
  }
  return null;
}
