import { DAWN, DAY, dayOf } from '@/sim/config';
import type { Agent, EventKind, World, WorldEvent } from '@/sim/types';

export const DAWN_TICK = Math.floor(DAWN * DAY);
/** One day of the world's history, written down at the following dawn. The recap card and the Saga read the same page. */
export interface Page { day: number; season: string; t: number; lines: string[]; quote: { who: string; text: string } | null; pop: number; built: number; kind: number; harm: number }

const DULL: EventKind[] = ['speech', 'diary', 'naming', 'inscription'];
const RANK: Partial<Record<EventKind, number>> = { death: 9, attack: 6, theft: 6, community: 5, law: 5, fire: 4, pledge: 3, arrival: 3, discovery: 2, gift: 1, trade: 1 };
export function writePage(w: World, season: string, from: number, to: number): Page {
  const E = w.events.filter((e) => e.t > from && e.t <= to), score = (e: WorldEvent) => e.weight * 5 + (RANK[e.kind] ?? 0);
  const seen: Partial<Record<EventKind, number>> = {}, top: WorldEvent[] = [];
  for (const e of E.filter((x) => x.weight >= 2 && !DULL.includes(x.kind)).sort((a, b) => score(b) - score(a) || a.t - b.t)) {
    if ((seen[e.kind] ?? 0) >= 2 || top.some((x) => x.text === e.text)) continue; seen[e.kind] = (seen[e.kind] ?? 0) + 1; top.push(e); if (top.length >= 5) break;
  }
  const said = E.filter((e) => (e.kind === 'speech' || e.kind === 'inscription') && e.text.length > 34 && e.text.length < 190), near = (e: WorldEvent) => (top.some((x) => Math.abs(x.t - e.t) < 60 && x.who.some((k) => e.who.includes(k))) ? 60 : 0) + Math.min(110, e.text.length);
  const q = said.sort((a, b) => near(b) - near(a))[0], n = (...k: EventKind[]) => E.filter((e) => k.includes(e.kind)).length;
  return { day: dayOf(from + 1), season, t: to, lines: top.sort((a, b) => a.t - b.t).map((e) => e.text), quote: q ? { who: w.agents[q.who[0]]?.name ?? 'Someone', text: q.text.replace(/^.*?: “(.*)”$/s, '$1') } : null, pop: Object.values(w.agents).filter((a) => a.alive).length, built: n('build'), kind: n('gift', 'heal'), harm: n('theft', 'attack', 'death') };
}
export const sagaText = (w: World, pages: Page[], pretty: (s: string) => string) => {
  let season = ''; const out = [`THE SAGA OF ${w.genesis.name.toUpperCase()}`, `Seed ${w.genesis.seed}. First souls: ${w.order.slice(0, w.genesis.roster.length).map((i) => w.agents[i].name).join(', ')}.`, ''];
  for (const p of pages) { if (p.season !== season) { season = p.season; out.push(`${season.toUpperCase()}`, ''); } out.push(`Day ${p.day}. ${p.lines.length ? p.lines.map((l) => pretty(l).replace(/([^.!?”])$/, '$1.')).join(' ') : 'A quiet day.'}`); if (p.quote) out.push(`    “${pretty(p.quote.text)}” (${p.quote.who})`); out.push(''); }
  return out.join('\n');
};

export interface Title { name: string; why: string }
const TITLES: { name: string; min: number; f: (a: Agent) => number; why: (n: number) => string }[] = [
  { name: 'the Killer', min: 1, f: (a) => (a.stats.kills ?? 0) * 1.6, why: (n) => { const k = Math.round(n / 1.6); return `killed ${k === 1 ? 'someone' : `${k} people`}`; } },
  { name: 'the Robber', min: 1, f: (a) => a.stats.robberies ?? 0, why: (n) => `robbed others ${n === 1 ? 'once' : `${n} times`}` },
  { name: 'the Arsonist', min: 1, f: (a) => a.stats.fires ?? 0, why: (n) => `set fire to ${n === 1 ? 'a building' : `${n} buildings`}` },
  { name: 'the Violent', min: 2, f: (a) => a.stats.attacks * 1, why: (n) => `attacked others ${n} times` },
  { name: 'the Light-Fingered', min: 1, f: (a) => a.stats.thefts, why: (n) => `stole ${n === 1 ? 'once' : `${n} times`}` },
  { name: 'the Healer', min: 1, f: (a) => a.stats.heals, why: (n) => `tended the sick ${n === 1 ? 'once' : `${n} times`}` },
  { name: 'the Lawgiver', min: 2, f: (a) => a.stats.laws, why: (n) => `put ${n} proposals to a vote` },
  { name: 'the Faithful', min: 2, f: (a) => (a.stats.broken ? 0 : a.stats.kept), why: (n) => `kept all ${n} promises` },
  { name: 'the Faithless', min: 2, f: (a) => (a.stats.broken > a.stats.kept ? a.stats.broken : 0), why: (n) => `broke ${n} promises` },
  { name: 'the Generous', min: 3, f: (a) => a.stats.gifts, why: (n) => `gave ${n} gifts` },
  { name: 'the Trader', min: 2, f: (a) => a.stats.trades, why: (n) => `closed ${n} trades` },
  { name: 'the Farmer', min: 20, f: (a) => a.stats.harvested, why: (n) => `brought in ${Math.round(n)} grain` },
  { name: 'the Builder', min: 3, f: (a) => a.stats.built, why: (n) => `finished ${Math.round(n)} buildings` },
  { name: 'the Maker', min: 14, f: (a) => a.stats.crafted, why: (n) => `crafted goods worth ${Math.round(n)}` },
  { name: 'the Wanderer', min: 40, f: (a) => a.stats.explored, why: (n) => `saw ${n} corners of the island` },
  { name: 'the Talker', min: 10, f: (a) => a.stats.talks, why: (n) => `spoke ${n} times` },
  { name: 'the Provider', min: 70, f: (a) => a.stats.gathered, why: (n) => `gathered goods worth ${Math.round(n)}` },
];
/** Names earned by counted deeds alone. Each title goes to whoever leads it, and nobody on the island ever hears it. */
export function titles(w: World): Map<string, Title> {
  const L = w.order.map((i) => w.agents[i]), out = new Map<string, Title>(), C: { id: string; s: number; t: Title }[] = [];
  for (const T of TITLES) { const v = L.map(T.f), mx = Math.max(...v), mean = v.reduce((s, x) => s + x, 0) / Math.max(1, v.length); if (mx < T.min) continue; const i = v.indexOf(mx); if (v.filter((x) => x === mx).length > 1) continue; C.push({ id: L[i].id, s: (mx / Math.max(0.2, mean)) * Math.min(2, mx / T.min), t: { name: T.name, why: T.why(mx) } }); }
  for (const c of C.sort((a, b) => b.s - a.s)) if (!out.has(c.id)) out.set(c.id, c.t);
  return out;
}
