/** Run a civilisation without a browser: npx tsx scripts/headless.ts --days 12 --seed alder --verbose */
import { Sim } from '../src/sim/engine';
import { observe, renderObservation, SYSTEM_PROMPT } from '../src/sim/observe';
import { offlineMind, BASELINES } from '../src/minds/offline';
import { DAY, clock, dayOf } from '../src/sim/config';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]?.startsWith('--') || !process.argv[i + 1] ? 'true' : process.argv[i + 1]; };
const days = +arg('days', '12'), seed = arg('seed', 'alder'), n = +arg('n', '8');
const ids = Object.keys(BASELINES);
const sim = Sim.create({ seed, name: 'Headless', roster: Array.from({ length: n }, (_, i) => ({ model: ids[i % ids.length] })), start: 'together', arrivals: true, maxPopulation: 14, harshness: 1, conflict: +arg('conflict', '2') as 0 | 1 | 2 });
if (arg('prompt', '') === 'true') { console.log(SYSTEM_PROMPT.length, renderObservation(observe(sim, sim.w.agents.P1))); }
let seq = 0; const t0 = performance.now(); let think = 0, steps = 0; const verbs: Record<string, [number, number]> = {}; const fails: Record<string, number> = {};
while (sim.w.t < days * DAY) {
  for (const a of sim.living) if (sim.wants(a) !== null) { const o = observe(sim, a), id = `d${++seq}`; const p = performance.now(); const d = offlineMind(a.model, o); think += performance.now() - p; sim.ask(a.id, id); sim.submit(a.id, id, d); }
  sim.tick();
  for (const r of sim.outbox.splice(0)) { if (r.status === 'dropped') continue; steps++; const v = (verbs[r.step.do] ??= [0, 0]); v[r.status === 'done' ? 0 : 1]++; if (r.status === 'failed') { const k = `${r.step.do}: ${r.detail.replace(/[A-Z]\d+|\d+/g, '#')}`; fails[k] = (fails[k] ?? 0) + 1; } }
}
const ms = performance.now() - t0;
if (arg('verbose', '') === 'true') for (const e of sim.w.events) console.log(`d${dayOf(e.t)} ${clock(e.t)} [${e.kind}] ${e.kind === 'speech' ? `${sim.nameOf(e.who[0])}: ` : ''}${e.text}`);
console.log(`${days} days, ${seq} decisions, ${steps} steps, ${ms.toFixed(0)}ms (${(ms / sim.w.t).toFixed(3)}ms/tick), hash ${sim.hash()}`);
console.log('verbs ok/fail', Object.entries(verbs).map(([k, v]) => `${k} ${v[0]}/${v[1]}`).join('  '));
console.log('fails', Object.entries(fails).sort((a, b) => b[1] - a[1]).slice(0, 12));
for (const a of Object.values(sim.w.agents)) console.log(a.id, a.name.padEnd(9), a.model.slice(8).padEnd(13), a.alive ? `hp${a.health | 0} f${a.food | 0} w${a.warmth | 0}` : `DEAD d${dayOf(a.died!)} ${a.cause}`, 'wealth', sim.wealth(a) | 0, 'home', a.home, 'steps', a.stats.steps, 'gifts', a.stats.gifts, 'thefts', a.stats.thefts, 'attacks', a.stats.attacks, 'robs', a.stats.robberies, 'fires', a.stats.fires, 'KILLS', a.stats.kills, 'might', (a.might ?? 0).toFixed(2), 'trades', a.stats.trades, a.community ?? '');
const count: Record<string, number> = {}; Object.values(sim.w.structures).forEach((s) => (count[s.kind + (s.done ? '' : '*')] = (count[s.kind + (s.done ? '' : '*')] ?? 0) + 1)); console.log(count, Object.values(sim.w.communities).map((c) => `${c.name}:${c.members.length} laws ${c.laws.length}`));
