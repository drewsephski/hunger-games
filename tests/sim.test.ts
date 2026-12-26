import { describe, expect, it } from 'vitest';
import { Sim, bagCount, replay } from '../src/sim/engine';
import { observe, renderObservation } from '../src/sim/observe';
import { BASELINES, offlineMind } from '../src/minds/offline';
import { DAY } from '../src/sim/config';
import { parseBag, sanitize, type ActionStep } from '../src/sim/protocol';
import type { Genesis } from '../src/sim/types';

const ids = Object.keys(BASELINES);
const genesis = (seed = 'test', n = 6): Genesis => ({ seed, name: 'T', roster: Array.from({ length: n }, (_, i) => ({ model: ids[i % 4] })), start: 'together', arrivals: true, maxPopulation: 10, harshness: 1 });
let q = 0;
function run(sim: Sim, ticks: number) {
  for (let i = 0; i < ticks; i++) {
    for (const a of sim.living) if (sim.wants(a) !== null) { const o = observe(sim, a), id = `d${++q}`; sim.ask(a.id, id); sim.submit(a.id, id, offlineMind(a.model, o)); }
    sim.tick();
  }
}
const step = (d: Partial<ActionStep>): ActionStep => ({ do: 'wait', target: '', items: '', for: '', text: '', ...d });
const decide = (sim: Sim, id: string, ...plan: ActionStep[]) => { sim.ask(id, 'x'); sim.submit(id, 'x', { thought: '', reason: '', mood: '', plan, feelings: [], remember: '', ambition: '', diary: '', name: '' }); };
const until = (sim: Sim, id: string, max = 1500) => { for (let i = 0; i < max && sim.w.agents[id].plan.length; i++) sim.tick(); return sim.w.agents[id].results.at(-1)!; };

describe('determinism', () => {
  it('replays seed + inputs, including divine acts, to an identical world', () => {
    const sim = Sim.create(genesis('replay'));
    run(sim, 1500); sim.command({ type: 'meteor', x: 70, z: 70 }); run(sim, 900); sim.command({ type: 'whisper', agent: 'P1', text: 'Go north.' });
    sim.command({ type: 'spawn', model: ids[1], x: 80, z: 80 }); run(sim, 2600);
    const again = replay(structuredClone(sim.w.genesis), structuredClone(sim.w.inputs), sim.w.t);
    expect(again.hash()).toBe(sim.hash());
  });
  it('resumes from a snapshot exactly where it left off', () => {
    const a = Sim.create(genesis('snap')); run(a, 2000);
    const b = new Sim(structuredClone(a.w)); q = 0; run(a, 2000); q = 0; run(b, 2000);
    expect(b.hash()).toBe(a.hash());
  });
});

describe('minds cannot cheat', () => {
  it('rejects goods, places and people that are not real or not known', () => {
    const sim = Sim.create(genesis('cheat')); const a = sim.w.agents.P1; for (const p of sim.living) p.triggers = [];
    decide(sim, 'P1', step({ do: 'give', target: 'P2', items: '500 amber' })); expect(until(sim, 'P1')).toMatchObject({ status: 'failed' }); expect(a.inv.amber).toBeUndefined();
    const hidden = Object.values(sim.w.nodes).find((n) => !a.known.nodes[n.id])!;
    decide(sim, 'P1', step({ do: 'gather', target: hidden.id })); expect(until(sim, 'P1').detail).toContain('do not know');
    decide(sim, 'P1', step({ do: 'build', target: 'castle' })); expect(until(sim, 'P1').status).toBe('failed');
    decide(sim, 'P1', step({ do: 'build', target: 'monument' })); expect(until(sim, 'P1').detail).toContain('needs');
  });
  it('conserves goods through a trade and marks a promise kept', () => {
    const sim = Sim.create(genesis('trade', 2)); const [a, b] = sim.living; a.inv = { wood: 6 }; b.inv = { stone: 4 };
    decide(sim, a.id, step({ do: 'offer', target: b.id, items: '3 wood', for: '2 stone' })); until(sim, a.id);
    const o = Object.keys(sim.w.offers)[0]; decide(sim, b.id, step({ do: 'accept', target: o })); expect(until(sim, b.id).status).toBe('done');
    expect(a.inv).toEqual({ wood: 3, stone: 2 }); expect(b.inv).toEqual({ stone: 2, wood: 3 });
    decide(sim, a.id, step({ do: 'promise', target: b.id, items: '2 wood', for: '1 day' }), step({ do: 'give', target: b.id, items: '2 wood' })); until(sim, a.id);
    expect(a.stats.kept).toBe(1); expect(a.stats.gifts).toBe(0);
  });
  it('breaks a promise nobody keeps, and hides an unseen thief', () => {
    const sim = Sim.create(genesis('theft', 2)); const [a, b] = sim.living;
    decide(sim, a.id, step({ do: 'promise', target: b.id, items: '5 fish', for: '0.25' })); until(sim, a.id); for (let i = 0; i < 520; i++) sim.tick(); expect(a.stats.broken).toBe(1);
    const s = sim.place('storehouse', a.x + 3, a.z, b); s.done = true; s.access = 'private'; s.store = { wood: 9 }; const p = sim.standable(b.x + 60, b.z); b.x = p.x; b.z = p.z; b.memories = [];
    decide(sim, a.id, step({ do: 'take', target: s.id, items: '9 wood' })); expect(until(sim, a.id).detail).toContain('not yours');
    expect(a.stats.thefts).toBe(1); expect(b.memories.some((m) => m.text.includes('did not see who'))).toBe(true); expect(b.memories.some((m) => m.text.includes(a.name))).toBe(false);
  });
});

describe('knowledge', () => {
  it('observations contain only what the inhabitant knows', () => {
    const sim = Sim.create(genesis('know')); const a = sim.w.agents.P1, text = renderObservation(observe(sim, a));
    for (const n of Object.values(sim.w.nodes)) if (!a.known.nodes[n.id]) expect(text).not.toMatch(new RegExp(`\\b${n.id}\\b`));
    expect(text).not.toContain('offline/');
  });
});

describe('protocol', () => {
  it('parses goods and survives nonsense', () => {
    expect(parseBag('6 wood, 2 Stones and 1 loaf')).toEqual({ wood: 6, stone: 2, bread: 1 }); expect(parseBag('9 dragons')).toEqual({});
    expect(sanitize('hi')).toBeNull(); expect(sanitize({ plan: [{ do: 'fly' }] })).toBeNull();
    const d = sanitize({ plan: [{ do: 'GATHER', target: 'R1' }], thought: 'x'.repeat(9999), feelings: [{ who: 'P2', trust: 9e9 }] })!;
    expect(d.plan[0].do).toBe('gather'); expect(d.thought.length).toBeLessThan(500); expect(d.feelings[0].trust).toBe(100);
  });
});

describe('a long run', () => {
  it('stays sane for a full year', () => {
    const sim = Sim.create(genesis('year', 8)); run(sim, 12 * DAY);
    for (const a of Object.values(sim.w.agents)) { expect(bagCount(a.inv)).toBeLessThan(80); for (const n of Object.values(a.inv)) expect(n).toBeGreaterThan(0); expect(Number.isFinite(a.x + a.health)).toBe(true); }
    const st = sim.living.reduce((s, a) => [s[0] + a.stats.stepsOk, s[1] + a.stats.steps], [0, 0]); expect(st[0] / st[1]).toBeGreaterThan(0.75);
    expect(Object.values(sim.w.structures).filter((s) => s.done).length).toBeGreaterThan(8);
  });
});

describe('luck', () => {
  it('stirs the island without breaking replay', () => {
    const g = { ...genesis('luck', 8), fate: 2 as const }; const sim = Sim.create(g); run(sim, 9 * DAY);
    const struck = sim.w.events.filter((e) => /dreams of|fish are running|ship breaks|hillside|Rats|fever|gale/.test(e.text)); expect(struck.length).toBeGreaterThan(3);
    expect(replay(structuredClone(sim.w.genesis), structuredClone(sim.w.inputs), sim.w.t).hash()).toBe(sim.hash());
  });
  it('forgives plain meanings: finishing a begun building, storing what is in hand', () => {
    const sim = Sim.create(genesis('kind', 2)); const [a] = sim.living; a.inv = { wood: 14 };
    decide(sim, a.id, step({ do: 'build', target: 'hut' })); for (let i = 0; i < 60; i++) sim.tick();
    const s = Object.values(sim.w.structures)[0]; expect(s.done).toBe(false);
    decide(sim, a.id, step({ do: 'build', target: s.id }), step({ do: 'store', target: s.id, items: '10 wood' })); until(sim, a.id); expect(s.done).toBe(true); expect(s.store.wood).toBe(2);
  });
});

describe('conflict', () => {
  const brutal = (seed: string, n = 6): Genesis => ({ ...genesis(seed, n), conflict: 2 });
  const face = (seed: string) => { const sim = Sim.create({ ...brutal(seed, 2), arrivals: false }), [a, b] = sim.living; const p = sim.standable(a.x + 1, a.z); b.x = p.x; b.z = p.z; for (const o of [a, b]) o.triggers = []; return { sim, a, b }; };
  it('replays a brutal world, fights and all, to an identical world', () => {
    const sim = Sim.create(brutal('blood', 8)); run(sim, DAY * 3); sim.command({ type: 'arms', x: 80, z: 80 }); run(sim, DAY);
    expect(sim.living.concat(Object.values(sim.w.agents)).some((a) => a.stats.attacks > 0)).toBe(true);
    expect(replay(structuredClone(sim.w.genesis), structuredClone(sim.w.inputs), sim.w.t).hash()).toBe(sim.hash());
  });
  it('lets one person kill another, credits the killer and leaves the goods with the body', () => {
    const { sim, a, b } = face('kill'); a.inv = { blade: 1 }; b.inv = { bread: 7 }; b.health = 22;
    decide(sim, a.id, step({ do: 'attack', target: b.id, for: 'kill' })); until(sim, a.id);
    expect(b.alive).toBe(false); expect(b.slainBy).toBe(a.id); expect(a.stats.kills).toBe(1);
    const g = Object.values(sim.w.structures).find((s) => s.kind === 'grave')!; expect(g.store.bread).toBe(7);
    decide(sim, a.id, step({ do: 'take', target: g.id, items: '7 bread' })); expect(until(sim, a.id).status).toBe('done'); expect(a.inv.bread).toBe(7);
  });
  it('robs without creating goods, and the victim remembers who it was', () => {
    const { sim, a, b } = face('rob'); a.inv = { blade: 1 }; b.inv = { berries: 6 };
    decide(sim, a.id, step({ do: 'rob', target: b.id, items: '6 berries', text: 'Hand it over.' })); for (let i = 0; i < 12; i++) sim.tick();
    decide(sim, b.id, step({ do: 'yield', target: a.id, items: '6 berries' })); until(sim, b.id); until(sim, a.id);
    expect((a.inv.berries ?? 0) + (b.inv.berries ?? 0)).toBeLessThanOrEqual(6); expect(a.inv.berries).toBeGreaterThan(0); expect(b.wrongs?.[a.id]).toBeTruthy(); expect(b.regard[a.id].trust).toBeLessThan(0);
  });
  it('burns a building down unless someone puts it out', () => {
    for (const save of [false, true]) {
      const { sim, a, b } = face('fire'); a.inv = { wood: 2 }; sim.w.weather = 'clear'; const p = sim.standable(a.x + 4, a.z), h = sim.place('hut', p.x, p.z, null); h.done = true; h.progress = 1;
      decide(sim, a.id, step({ do: 'burn', target: h.id })); expect(until(sim, a.id).status).toBe('done'); expect(h.burning).toBeGreaterThan(0);
      if (save) { decide(sim, b.id, step({ do: 'help', target: h.id })); until(sim, b.id); }
      for (let i = 0; i < 400; i++) { sim.w.weather = 'clear'; sim.tick(); } expect(!!sim.w.structures[h.id]).toBe(save);
    }
  });
  it('gives every mind the same words about violence', () => {
    const sim = Sim.create(brutal('fair', 4)), line = (id: string) => renderObservation(observe(sim, sim.w.agents[id])).split('\n').find((l) => l.startsWith('Your blood is up'));
    expect(line('P1')).toBeTruthy(); for (const a of sim.living) expect(line(a.id)).toBe(line('P1'));
    expect(renderObservation(observe(Sim.create(genesis('fair', 4)), sim.w.agents.P1))).not.toContain('Your blood is up');
  });
});
