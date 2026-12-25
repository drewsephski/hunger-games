/** Which cheap models can actually live here? Puts each through the same real moments and plays their plans out.
 *  Needs the app running with a key: npx tsx scripts/audition.ts --url http://localhost:3000 --effort none --models a/b,c/d */
import { Sim } from '../src/sim/engine';
import { observe, renderObservation } from '../src/sim/observe';
import { offlineMind, BASELINES } from '../src/minds/offline';
import { DAY } from '../src/sim/config';
import type { MindDecision } from '../src/sim/protocol';
import type { World } from '../src/sim/types';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? d : process.argv[i + 1];
};
const url = arg('url', 'http://localhost:3000');
const effort = arg('effort', 'none');
const ids = Object.keys(BASELINES);

/** Let everyone except `skip` act on instinct for one tick. */
let q = 0;
function turn(sim: Sim, skip?: string) {
  for (const a of sim.living) {
    if (a.id === skip || sim.wants(a) === null) continue;
    const o = observe(sim, a), id = `q${++q}`;
    sim.ask(a.id, id);
    sim.submit(a.id, id, offlineMind(a.model, o));
  }
  sim.tick();
}

interface Scene { world: World; id: string; text: string }
const scenes: Scene[] = [];
for (const [seed, day, want] of [['aurora', 0, 'awakening'], ['alder', 1.4, 'spoken-to'], ['raven', 3.4, ''], ['moss', 9.3, '']] as const) {
  const sim = Sim.create({ seed, name: 'Audition', roster: Array.from({ length: 6 }, (_, i) => ({ model: ids[i % 4] })), start: 'together', arrivals: false, maxPopulation: 6, harshness: 1 });
  const ready = () => sim.living.find((a) => sim.wants(a) !== null && (!want || a.triggers.some((t) => t.kind === want)));
  while (sim.w.t < day * DAY || !ready()) turn(sim);
  sim.outbox = [];
  const a = ready()!;
  scenes.push({ world: structuredClone(sim.w), id: a.id, text: renderObservation(observe(sim, a)) });
}

interface Reply { ok: boolean; decision?: MindDecision; cost?: number; latency?: number; error?: string; kind?: string; usage?: { input: number; output: number } }
async function ask(model: string, s: Scene) {
  let r: Reply;
  try {
    const res = await fetch(`${url}/api/mind`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, observation: s.text, effort }) });
    r = (await res.json()) as Reply;
  } catch (e) { r = { ok: false, error: String(e) }; }
  let done = 0, bad = 0;
  const why: string[] = [];
  if (r.ok && r.decision) {
    const sim = new Sim(structuredClone(s.world));
    sim.ask(s.id, 'x');
    sim.submit(s.id, 'x', r.decision);
    const end = sim.w.t + 1500;
    while (sim.w.t < end && sim.w.agents[s.id].plan.length) {
      turn(sim, s.id);
      for (const o of sim.outbox.splice(0)) {
        if (o.step.did !== 'x') continue;
        if (o.status === 'done') done++;
        else if (o.status === 'failed') { bad++; why.push(`${o.step.do} ${o.step.target}: ${o.detail}`); }
      }
    }
  }
  return { r, done, bad, why };
}

async function audition(model: string) {
  const rs = await Promise.all(scenes.map((s) => ask(model, s)));
  const ok = rs.filter((x) => x.r.ok);
  const sum = (f: (x: (typeof rs)[number]) => number) => rs.reduce((n, x) => n + f(x), 0);
  return {
    model, ok: ok.length, done: sum((x) => x.done), bad: sum((x) => x.bad),
    per1k: (sum((x) => x.r.cost ?? 0) / rs.length) * 1000, sec: sum((x) => x.r.latency ?? 0) / rs.length / 1000,
    input: Math.round(sum((x) => x.r.usage?.input ?? 0) / rs.length), out: Math.round(sum((x) => x.r.usage?.output ?? 0) / rs.length),
    thought: ok[1]?.r.decision!.thought ?? '',
    say: ok.flatMap((x) => x.r.decision!.plan.filter((p) => p.do === 'say').map((p) => p.text)).slice(0, 2),
    why: rs.flatMap((x) => x.why).slice(0, 3),
    errors: rs.filter((x) => !x.r.ok).map((x) => `${x.r.kind}: ${x.r.error}`.slice(0, 160)).slice(0, 2),
  };
}

const queue = arg('models', '').split(',').filter(Boolean);
const out: Awaited<ReturnType<typeof audition>>[] = [];
await Promise.all(Array.from({ length: +arg('parallel', '6') }, async () => {
  while (queue.length) out.push(await audition(queue.shift()!));
}));
out.sort((a, b) => b.ok - a.ok || a.per1k - b.per1k);
for (const r of out) {
  console.log(`${r.ok}/4 valid, steps ${r.done} ok ${r.bad} failed, $${r.per1k.toFixed(3)} per 1000, ${r.sec.toFixed(1)}s, in ${r.input} out ${r.out}, ${r.model}`);
  if (process.argv.includes('--verbose')) console.log(`   thought: ${r.thought}\n   says: ${r.say.join(' | ')}\n   failed: ${r.why.join(' | ')}\n   errors: ${r.errors.join(' | ')}`);
}
