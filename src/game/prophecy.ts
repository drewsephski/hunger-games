import { DAY } from '@/sim/config';
import { hashString, next, pick } from '@/sim/rng';
import type { Agent, World } from '@/sim/types';

/** A question about the next day, put to the player and settled by the world's own counters. Nobody on the island knows it was asked. */
export type Rule =
  | { k: 'most'; stat: 'gathered' | 'talks' | 'walked'; ids: string[]; base: number[] }
  | { k: 'pledge' | 'vote'; id: string }
  | { k: 'any'; ev: 'theft' | 'gift' | 'trade' | 'community' | 'attack' | 'discovery' | 'death'; from: number }
  | { k: 'built'; from: number }
  | { k: 'trust'; a: string; b: string; base: number };
export interface Prophecy { id: string; q: string; opts: string[]; rule: Rule; made: number; closes: number; due: number; pick: number | null; answer: number | null; void?: boolean }
export interface Record_ { hits: number; asked: number; streak: number; best: number; points: number }
export const blankRecord = (): Record_ => ({ hits: 0, asked: 0, streak: 0, best: 0, points: 0 });

const ANY: Record<Extract<Rule, { k: 'any' }>['ev'], string> = { death: 'Will anyone die before the next dawn?', theft: 'Will anyone steal before the next dawn?', attack: 'Will anyone come to blows before the next dawn?', gift: 'Will anyone give something away before the next dawn?', trade: 'Will two people strike a trade before the next dawn?', community: 'Will a community be founded or change its members before the next dawn?', discovery: 'Will someone find ore or amber before the next dawn?' };
const MOST = { gathered: 'Who will gather the most before the next dawn?', talks: 'Who will do the most talking before the next dawn?', walked: 'Who will walk the farthest before the next dawn?' };
const happened = (w: World, ev: string, from: number) => w.events.some((e) => e.id > from && e.kind === ev && (ev === 'discovery' ? /discovers/.test(e.text) : ev === 'trade' || ev === 'community' ? e.weight >= 2 : ev === 'gift' ? / gives /.test(e.text) : true));

export function ask(w: World, nextDawn: number): Prophecy[] {
  const r = { s: hashString(`${w.genesis.seed}/ask/${w.t}`) }, L = w.order.map((i) => w.agents[i]).filter((a) => a.alive), from = w.seq, out: Prophecy[] = [], name = (i: string) => w.agents[i].name;
  const put = (q: string, opts: string[], rule: Rule, due = nextDawn) => { if (out.length < 3 && !out.some((x) => x.q === q)) out.push({ id: `${w.t}-${out.length}`, q, opts, rule, made: w.t, closes: w.t + Math.floor(DAY * 0.3), due, pick: null, answer: null }); };
  if (L.length < 2) return out;
  const shuffled = <T,>(A: T[]) => { const B = [...A]; for (let i = B.length - 1; i > 0; i--) { const j = Math.floor(next(r) * (i + 1)); [B[i], B[j]] = [B[j], B[i]]; } return B; };
  // Real loose ends make the best questions, so they go first.
  const owed = Object.values(w.pledges).filter((p) => p.status === 'open' && w.agents[p.from].alive && w.agents[p.to].alive); if (owed.length) { const p = pick(r, owed); put(`Will ${name(p.from)} keep their promise to ${name(p.to)}?`, ['Kept', 'Broken'], { k: 'pledge', id: p.id }, Math.max(nextDawn, p.due + 40)); }
  const open = Object.values(w.proposals).filter((p) => p.status === 'open'); if (open.length) { const p = pick(r, open); put(p.kind === 'law' ? `Will ${w.communities[p.community]?.name ?? 'they'} adopt the law “${p.text.slice(0, 90)}”?` : p.kind === 'leader' ? `Will ${name(p.subject)} be chosen to lead?` : `Will ${name(p.subject)} be cast out?`, ['Yes', 'No'], { k: 'vote', id: p.id }, Math.max(nextDawn, p.closes + 40)); }
  const stat = pick(r, ['gathered', 'talks', 'walked'] as const), three = shuffled(L).slice(0, 3); if (three.length === 3) put(MOST[stat], three.map((a) => a.name), { k: 'most', stat, ids: three.map((a) => a.id), base: three.map((a) => a.stats[stat]) });
  const pairs: [Agent, Agent][] = []; for (const a of L) for (const id of Object.keys(a.regard)) if (w.agents[id]?.alive) pairs.push([a, w.agents[id]]);
  const later = shuffled([
    ...shuffled(Object.keys(ANY) as (keyof typeof ANY)[]).slice(0, 2).map((ev) => () => put(ANY[ev], ['Yes', 'No'], { k: 'any', ev, from })),
    () => put('How many buildings will be finished before the next dawn?', ['None or one', 'Two or three', 'Four or more'], { k: 'built', from }),
    () => { if (pairs.length) { const [a, b] = pick(r, pairs); put(`By the next dawn, will ${a.name} trust ${b.name} more, less or the same?`, ['More', 'Less', 'The same'], { k: 'trust', a: a.id, b: b.id, base: a.regard[b.id].trust }); } },
  ]);
  for (const f of later) f();
  return out;
}
/** The index of the option that came true, null while undecided, or -1 when the question no longer makes sense. */
export function settle(w: World, p: Prophecy): number | null {
  const u = p.rule, end = w.t >= p.due;
  switch (u.k) {
    case 'pledge': { const x = w.pledges[u.id]; return !x ? -1 : x.status === 'kept' ? 0 : x.status === 'broken' ? 1 : end ? -1 : null; }
    case 'vote': { const x = w.proposals[u.id]; return !x ? -1 : x.status === 'passed' ? 0 : x.status === 'rejected' ? 1 : end ? -1 : null; }
    case 'any': return happened(w, u.ev, u.from) ? 0 : end ? 1 : null;
    case 'built': { if (!end) return null; const n = w.events.filter((e) => e.id > u.from && e.kind === 'build').length; return n < 2 ? 0 : n < 4 ? 1 : 2; }
    case 'most': { if (!end) return null; const v = u.ids.map((i, n) => w.agents[i].stats[u.stat] - u.base[n]), m = Math.max(...v); return m <= 0 || v.filter((x) => x === m).length > 1 ? -1 : v.indexOf(m); }
    case 'trust': { if (!end) return null; if (!w.agents[u.a].alive || !w.agents[u.b].alive) return -1; const d = (w.agents[u.a].regard[u.b]?.trust ?? u.base) - u.base; return d > 0.5 ? 0 : d < -0.5 ? 1 : 2; }
  }
}
