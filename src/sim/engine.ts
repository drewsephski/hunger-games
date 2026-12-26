import {
  ARMS, BUILDS, CARRY, DAWN, DAY, DAYS_PER_SEASON, DUSK, EDIBLE, FALLBACK_NAMES, NODES, NUTRITION, PLENTY, SEASONS, SEASON_GROWTH, SEEN_N, SIGHT, SIZE, SPOIL, STOCK, VALUE,
  dayOf, isNight, timeOfDay, type Buildable,
} from './config';
import { chance, hashString, int, next, pick, range } from './rng';
import { getTerrain, heightAt, idx, makeNode, placeNodes, slopeAt, type Terrain } from './terrain';
import { findPath } from './path';
import { bagText, parseBag, type ActionStep, type MindDecision } from './protocol';
import type {
  Agent, AgentStats, Bag, Community, EventKind, Genesis, GodCommand, Input, Item, Memory, NodeKind, Pledge, PlannedStep, ResourceNode,
  Season, StepResult, Structure, StructureKind, TriggerKind, Weather, World,
} from './types';

class Fail extends Error {}
const fail = (m: string): never => { throw new Fail(m); };
const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
const entries = (b: Bag) => Object.entries(b) as [Item, number][];
export const bagCount = (b: Bag) => entries(b).reduce((s, [, n]) => s + n, 0);
export const bagValue = (b: Bag) => entries(b).reduce((s, [k, n]) => s + n * VALUE[k], 0);
const add = (b: Bag, k: Item, n: number) => { const v = (b[k] ?? 0) + n; if (v <= 0.0001) delete b[k]; else b[k] = v; };
export const has = (b: Bag, w: Bag) => entries(w).every(([k, n]) => (b[k] ?? 0) >= n);
const move = (from: Bag, to: Bag, items: Bag) => { for (const [k, n] of entries(items)) { add(from, k, -n); add(to, k, n); } };
export const beds = (s: Structure) => (s.done && s.kind !== 'grave' && s.kind !== 'cache' ? BUILDS[s.kind].beds : 0);
export const storageOf = (s: Structure) => (s.kind === 'cache' || s.kind === 'grave' ? 999 : BUILDS[s.kind].storage);
export const sizeOf = (s: Structure) => (s.kind === 'cache' || s.kind === 'grave' ? 0.8 : BUILDS[s.kind].size);

/** The best thing to hand in a fight. */
export const armOf = (a: Agent) => ARMS.find((x) => !x.item || (a.inv[x.item] ?? 0) >= 1)!;
/** A rough measure of how dangerous someone is right now: weapon, skill, health, wounds, hunger. */
export const powerOf = (a: Agent) => armOf(a).power * (0.75 + 0.6 * (a.might ?? 0)) * (0.35 + 0.0065 * a.health) * (1 - (a.wound ?? 0) / 250) * (a.food < 10 ? 0.8 : 1) * (a.sleeping ? 0.3 : 1);
const FLAMMABLE: StructureKind[] = ['hut', 'house', 'storehouse', 'workshop', 'hall', 'dock', 'farm', 'sign', 'tower'];
const RESOLVE = new Set(['attack', 'flee', 'yield', 'go', 'explore', 'rob', 'heal']);

const blankStats = (): AgentStats => ({ gathered: 0, crafted: 0, built: 0, harvested: 0, labour: 0, gifts: 0, giftValue: 0, received: 0, trades: 0, tradeValue: 0, promises: 0, kept: 0, broken: 0, thefts: 0, attacks: 0, heals: 0, words: 0, talks: 0, partners: [], steps: 0, stepsOk: 0, laws: 0, votes: 0, explored: 0, walked: 0, taught: 0, kills: 0, robberies: 0, fires: 0, blows: 0 });
const idle = (): Agent['act'] => ({ kind: 'idle', label: 'looking around', t: 0, n: 0, path: null, pi: 0, goal: null, ref: null, stuck: 0 });

const DIRS: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0], northeast: [0.7, -0.7], northwest: [-0.7, -0.7], southeast: [0.7, 0.7], southwest: [-0.7, 0.7] };

export interface StepOutcome extends StepResult { agent: string }

/**
 * The authoritative world. Minds only ever hand it intentions (`submit`); every intention is checked here against
 * what the inhabitant knows, carries and can reach. Nothing outside this class mutates world state.
 */
export class Sim {
  terrain: Terrain;
  /** finished steps since last drained; transient, for the observability log */
  outbox: StepOutcome[] = [];

  constructor(public w: World) { this.terrain = getTerrain(w.genesis.seed); }

  static create(genesis: Genesis): Sim {
    const terrain = getTerrain(genesis.seed);
    const rng = { s: hashString(genesis.seed + '/world') };
    const w: World = {
      v: 1, genesis, t: Math.floor(DAY * 0.27), rng, seq: 0, seasonShift: 0, weather: 'clear', weatherUntil: Math.floor(DAY * 0.9), omenUntil: 0,
      agents: {}, order: [], nodes: placeNodes(terrain, rng), structures: {}, offers: {}, pledges: {}, proposals: {}, communities: {},
      events: [], samples: [], inputs: [], wear: new Uint8Array(SIZE * SIZE), scorch: [], arrivalsCount: 0,
    };
    const sim = new Sim(w);
    const S = terrain.start, n = genesis.roster.length, C = genesis.conflict ?? 0;
    if (C) for (const k of Object.values(w.nodes)) if (k.kind === 'thicket' || k.kind === 'shoal') { k.max = Math.max(6, Math.round(k.max * STOCK[C])); k.amount = k.max; }
    genesis.roster.forEach((r, i) => {
      let a = (i / n) * Math.PI * 2, d = 4.5, cx = S.x, cz = S.z;
      if (genesis.start === 'scattered') d = 26;
      if (genesis.start === 'camps') { const side = i % 2 ? 1 : -1; cx += side * 17; a = (Math.floor(i / 2) / Math.ceil(n / 2)) * Math.PI * 2; d = 3.5; }
      const p = sim.standable(cx + Math.cos(a) * d, cz + Math.sin(a) * d);
      sim.spawn(r.model, p.x, p.z, r.name);
    });
    // A hoard in the middle, the same distance from everyone, and not enough of it.
    if (C) { const s = sim.place('cache', S.x, S.z, null); s.done = true; s.progress = 1; s.name = 'the hoard'; s.store = C === 2 ? { bread: 14, spear: 3, blade: 1, herbs: 4, tool: 1 } : { bread: 12, spear: 2, herbs: 3, tool: 1 }; for (const a of sim.living) a.known.places[s.id] = w.t; }
    for (const a of sim.living) sim.look(a);
    sim.sample();
    return sim;
  }

  // ───────────────────────── queries
  get season(): Season { return SEASONS[(Math.floor(this.w.t / DAY / DAYS_PER_SEASON) + this.w.seasonShift) % 4]; }
  get living(): Agent[] { return this.w.order.map((i) => this.w.agents[i]).filter((a) => a.alive); }
  height(x: number, z: number) { return heightAt(this.terrain, x, z); }
  label(id: string | null) { const a = id ? this.w.agents[id] : null; return a ? `${a.name} (${a.id})` : id ?? 'nobody'; }
  nameOf(id: string | null) { return (id && this.w.agents[id]?.name) || 'nobody'; }
  sight(a: Agent) {
    let r = SIGHT;
    const wt = this.w.weather;
    if (isNight(this.w.t)) r *= 0.62;
    if (wt === 'fog') r *= 0.5; else if (wt === 'storm' || wt === 'snow') r *= 0.8;
    if (Object.values(this.w.structures).some((s) => s.kind === 'tower' && s.done && dist(s, a) < 4)) r *= 2;
    return r;
  }
  sees(a: Agent, p: { x: number; z: number }) { return dist(a, p) <= this.sight(a); }
  witnesses(p: { x: number; z: number }, except: string[]) { return this.living.filter((a) => !except.includes(a.id) && !a.sleeping && this.sees(a, p)); }
  mayUse(a: Agent, s: Structure) {
    return s.access === 'everyone' || !s.owner || s.owner === a.id || a.home === s.id || (s.access === 'community' && !!s.community && s.community === a.community);
  }
  warmSpot(p: { x: number; z: number }): 'fire' | 'shelter' | null {
    let out: 'fire' | 'shelter' | null = null;
    for (const s of Object.values(this.w.structures)) {
      if (!s.done) continue;
      if (s.kind === 'campfire' && s.fuel > 0 && dist(s, p) < 5.5) return 'fire';
      if ((s.kind === 'hut' || s.kind === 'house' || s.kind === 'hall') && dist(s, p) < sizeOf(s) + 0.9) out = 'shelter';
    }
    return out;
  }
  cold() {
    const s = { spring: 0.2, summer: 0, autumn: 0.32, winter: 1.15 }[this.season];
    const w = { clear: 0, cloudy: 0, rain: 0.25, storm: 0.4, snow: 0.3, fog: 0.1 }[this.w.weather];
    return Math.max(0, s + w + (isNight(this.w.t) ? 0.35 : 0) - 0.3) * this.w.genesis.harshness;
  }
  wealth(a: Agent) {
    let v = bagValue(a.inv);
    for (const s of Object.values(this.w.structures)) if (s.owner === a.id) v += bagValue(s.store) + (s.done && s.kind !== 'grave' && s.kind !== 'cache' ? bagValue(BUILDS[s.kind].cost) : 0);
    return v;
  }

  // ───────────────────────── bookkeeping
  private id(p: string) { return `${p}${++this.w.seq}`; }
  event(kind: EventKind, who: string[], at: { x: number; z: number }, text: string, weight: 0 | 1 | 2 | 3 = 1) {
    this.w.events.push({ id: ++this.w.seq, t: this.w.t, kind, who, x: at.x, z: at.z, text, weight });
    if (this.w.events.length > 1600) this.w.events.splice(0, 400);
  }
  remember(a: Agent, text: string, weight: number, who: string[] = [], kind: Memory['kind'] = 'event') {
    a.memories.push({ t: this.w.t, text, weight, who, kind });
    if (a.memories.length > 160) {
      // forget the least important old things first
      const cut = this.w.t - DAY;
      let worst = -1, ws = 1e9;
      a.memories.forEach((m, i) => { const s = m.weight * 4 - (this.w.t - m.t) / DAY; if (m.t < cut && m.kind !== 'diary' && s < ws) { ws = s; worst = i; } });
      a.memories.splice(worst < 0 ? 0 : worst, 1);
    }
  }
  /** What the gut does before the mind has a say. Minds may set their own trust again at any time. */
  private sour(a: Agent, id: string, by: number, view = '') { if (a.id === id) return; const r = (a.regard[id] ??= { trust: 0, view: '', met: this.w.t, last: this.w.t }); r.trust = Math.max(-100, Math.min(100, Math.round(r.trust + by))); if (view && !r.view) r.view = view; r.last = this.w.t; }
  private wrong(a: Agent, id: string) { const all = (a.wrongs ??= {}), x = (all[id] ??= { hits: 0, thefts: 0, fires: 0, killed: [], t: 0 }); x.t = this.w.t; return x; }
  poke(a: Agent, kind: TriggerKind, text: string, urgent = false) {
    if (!a.alive) return;
    if (a.triggers.length > 8) a.triggers.shift();
    a.triggers.push({ kind, text, t: this.w.t, urgent });
  }
  standable(x: number, z: number): { x: number; z: number } {
    for (let r = 0; r < 40; r += 0.8) for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 + r, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, i = idx(px, pz);
      if (this.terrain.reach[i] && this.terrain.h[i] > 0.3) return { x: px, z: pz };
    }
    return { ...this.terrain.start };
  }
  spawn(model: string, x: number, z: number, name?: string): Agent {
    const w = this.w, id = `P${w.order.length + 1}`;
    const used = new Set(Object.values(w.agents).map((a) => a.name));
    const free = FALLBACK_NAMES.filter((n) => !used.has(n));
    const rng = { s: hashString(`${w.genesis.seed}/${id}`) };
    const a: Agent = {
      id, name: name || (free.length ? free[hashString(w.genesis.seed + id) % free.length] : `Soul ${w.order.length + 1}`), model, provisional: !name,
      alive: true, born: w.t, died: null, cause: '', x, z, heading: range(rng, 0, 6.28),
      look: { skin: int(rng, 0, 5), hair: int(rng, 0, 6), style: int(rng, 0, 3), height: range(rng, 0.92, 1.08) },
      food: 72, energy: 88, warmth: 92, health: 100, sick: false, inv: w.genesis.conflict === 2 ? { berries: 3, wood: 1 } : { berries: 4, wood: 2 }, toolUses: 0,
      skills: { gathering: 0, fishing: 0, farming: 0, building: 0, crafting: 0 },
      plan: [], decisionId: null, results: [], act: idle(), sleeping: false, chat: 0, home: null, community: null,
      ambition: '', creed: '', mood: 'new to the world', regard: {}, memories: [], heard: [],
      known: { nodes: {}, places: {}, people: {}, seen: new Array(SEEN_N * SEEN_N).fill(0) },
      triggers: [], awaiting: false, lastAsk: -9999, asks: 0, lastDiaryDay: dayOf(w.t), rng, stats: blankStats(), wound: 0, might: range(rng, 0.02, 0.24), shaken: 0, foe: null, demand: null, wrongs: {},
    };
    w.agents[id] = a; w.order.push(id);
    this.poke(a, 'awakening', 'You have just opened your eyes on this island for the first time.', true);
    this.look(a);
    return a;
  }

  // ───────────────────────── minds
  /** Does this inhabitant need a decision now? Lower number = more pressing. */
  wants(a: Agent): number | null {
    if (!a.alive || a.awaiting) return null;
    const since = this.w.t - a.lastAsk;
    const urgent = a.triggers.find((t) => t.urgent);
    if (a.sleeping) return urgent && (urgent.kind === 'attacked' || urgent.kind === 'threatened' || urgent.kind === 'voice') && since > 40 ? 0 : null;
    if (urgent && (urgent.kind === 'attacked' || urgent.kind === 'threatened') && since > 18) return 0;
    if (urgent && since > 45) return urgent.kind === 'attacked' ? 0 : 1;
    if (!a.plan.length && since > 50) return 2;
    return null;
  }
  /** Marks the inhabitant as thinking. Call after building the observation. */
  ask(id: string, decisionId: string) {
    const a = this.w.agents[id];
    this.w.inputs.push({ t: this.w.t, asked: { agent: id, id: decisionId } });
    a.awaiting = true; a.lastAsk = this.w.t; a.asks++;
    if (a.triggers.some((t) => t.kind === 'spoken-to')) a.chat += 1;
    for (const h of a.heard) this.remember(a, h.direct ? `${this.label(h.from)} told me: "${h.text}"` : `I overheard ${this.label(h.from)}: "${h.text}"`, 2, [h.from], 'heard');
    a.heard = []; a.triggers = [];
    if (dayOf(this.w.t) > a.lastDiaryDay) a.lastDiaryDay = dayOf(this.w.t);
  }
  drop(id: string) { const a = this.w.agents[id]; this.w.inputs.push({ t: this.w.t, dropped: { agent: id } }); if (a) a.awaiting = false; }

  submit(id: string, decisionId: string, d: MindDecision) {
    const a = this.w.agents[id];
    this.w.inputs.push({ t: this.w.t, mind: { agent: id, id: decisionId, decision: d } });
    a.awaiting = false;
    if (!a.alive) return;
    let said = (t: string) => t;
    if (a.provisional) {
      const n = d.name.replace(/[^\p{L}\p{M}' -]/gu, '').trim().slice(0, 16);
      const taken = Object.values(this.w.agents).some((o) => o.id !== id && o.name.toLowerCase() === n.toLowerCase());
      if (n.length > 1 && !taken) a.name = n;
      else if (taken) {
        // Two minds often reach for the same name. The later one keeps the name the island gave it, and introduces itself by it.
        said = (t) => t.split(n).join(a.name); this.remember(a, `I would have called myself ${n}, but someone here already has that name. I am known as ${a.name}.`, 8);
      }
      a.provisional = false;
      this.event('naming', [id], a, d.ambition ? `${a.name} awakens, and wants to ${lower(d.ambition)}` : `${a.name} awakens`, 2);
      if (d.thought) a.creed = d.thought;
    }
    if (d.mood) a.mood = d.mood;
    if (d.ambition && d.ambition !== a.ambition) { a.ambition = d.ambition; }
    if (d.remember) this.remember(a, d.remember, 5, this.mentioned(d.remember), 'note');
    // One entry a day, however often a mind reaches for the pen.
    if (d.diary && !a.memories.some((m) => m.kind === 'diary' && dayOf(m.t) === dayOf(this.w.t))) { this.remember(a, said(d.diary), 6, [], 'diary'); this.event('diary', [id], a, `${a.name} writes: “${said(d.diary)}”`, 1); }
    for (const f of d.feelings) {
      const o = this.person(f.who);
      if (!o || o.id === id) continue;
      const r = (a.regard[o.id] ??= { trust: 0, view: '', met: this.w.t, last: this.w.t });
      r.trust = Math.max(-100, Math.min(100, f.trust)); if (f.view) r.view = f.view; r.last = this.w.t;
    }
    const rest = a.plan;
    const plan: PlannedStep[] = [];
    let kept = false;
    d.plan.forEach((s, n) => { if (s.do === 'continue') { if (!kept) plan.push(...rest); kept = true; } else plan.push({ ...s, text: said(s.text), did: decisionId, n }); });
    if (!kept) for (const s of rest) this.finish(a, s, 'dropped', 'changed plans', false);
    const resume = kept && plan[0] === rest[0];
    a.plan = plan.slice(0, 9); a.decisionId = decisionId;
    if (!resume) a.act = idle();
    if (a.sleeping && !resume) a.sleeping = false;
  }
  private mentioned(t: string) { return this.w.order.filter((i) => t.includes(i) || t.includes(this.w.agents[i].name)); }

  private finish(a: Agent, s: PlannedStep, status: StepResult['status'], detail: string, advance = true) {
    const r: StepResult = { step: s, status, detail, t0: this.w.t - a.act.t, t1: this.w.t };
    if (status !== 'dropped') { a.stats.steps++; if (status === 'done') a.stats.stepsOk++; a.results.push(r); if (a.results.length > 6) a.results.shift(); }
    this.outbox.push({ ...r, agent: a.id });
    if (this.outbox.length > 4000) this.outbox.splice(0, 2000);
    if (advance) { a.plan.shift(); a.act = idle(); a.sleeping = false; }
  }

  // ───────────────────────── the clock
  tick() {
    const w = this.w; w.t++;
    const tod = w.t % DAY;
    if (tod === Math.floor(DAWN * DAY)) this.dawn();
    if (w.t >= w.weatherUntil) this.turnWeather();
    if (w.t % 30 === 0) this.grow(30);
    if (w.t % 20 === 0) this.settleAccounts();
    if (w.t % (DAY / 8) === 0) this.sample();
    if (w.genesis.fate && w.t % (DAY / 4) === DAY / 8 && dayOf(w.t) > 1 && chance(w.rng, w.genesis.fate === 2 ? 0.34 : 0.16)) this.fate();
    if (w.weather === 'storm' && w.t % 150 === 0 && chance(w.rng, 0.05)) {
      const g = pick(w.rng, Object.values(w.nodes).filter((n) => n.kind === 'grove'));
      this.lightning(g.x, g.z, false);
    }
    for (const s of Object.values(w.structures)) if (s.fuel > 0) s.fuel = Math.max(0, s.fuel - (w.weather === 'rain' || w.weather === 'storm' ? 1.4 : 1));
    this.blaze();
    for (const id of w.order) { const a = w.agents[id]; if (a.alive) this.live(a); }
  }
  private live(a: Agent) {
    const w = this.w;
    if ((w.t + hashString(a.id)) % 8 === 0) this.look(a);
    this.body(a);
    if (!a.alive) return;
    if (a.chat > 0) a.chat = Math.max(0, a.chat - 1 / 260);
    const holding = a.awaiting && w.t - a.lastAsk < 70 && a.plan.length > 0 && !a.sleeping && a.act.kind !== 'walk';
    if (holding) return;
    // Nobody picks berries while someone is swinging at them: they stand and hit back until they have decided otherwise.
    if (a.foe && w.t - a.foe.t < 14 && !a.sleeping && ((a.awaiting && w.t - a.lastAsk < 120) || (a.plan[0] && !RESOLVE.has(a.plan[0].do)))) return;
    const s = a.plan[0];
    if (!s) {
      a.act.kind = a.awaiting ? 'think' : 'idle'; a.act.label = a.awaiting ? 'thinking' : 'looking around';
      return;
    }
    try {
      const done = this.exec(a, s);
      a.act.t++;
      if (done !== null) this.finish(a, s, 'done', done);
      else if (a.act.t > DAY * 1.2) fail('gave up after a very long time');
    } catch (e) {
      if (!(e instanceof Fail)) throw e;
      this.finish(a, s, 'failed', e.message);
      // Later steps usually depend on earlier ones, so a failure returns control to the mind.
      for (const r of a.plan) this.finish(a, r, 'dropped', 'an earlier step failed', false);
      a.plan = [];
      this.poke(a, 'plan-failed', `Your step "${stepText(s)}" failed: ${e.message}`);
    }
    if (!a.plan.length && !a.triggers.some((t) => t.kind === 'plan-failed')) this.poke(a, 'plan-finished', 'You finished what you set out to do.');
  }

  private body(a: Agent) {
    const h = this.w.genesis.harshness;
    a.food = Math.max(0, a.food - ((a.sleeping ? 36 : 88) * h) / DAY);
    const wound = a.wound ?? 0, shaken = a.shaken ?? 0;
    if (shaken > 0) a.shaken = Math.max(0, shaken - 42 / DAY);
    if (wound > 0) { a.wound = Math.max(0, wound - (a.sleeping ? 80 : 36) / DAY); if (wound > 45 && !a.sick && chance(this.w.rng, 0.3 / DAY)) this.infect(a, true); }
    a.energy = Math.max(0, Math.min(100, a.energy + (a.sleeping ? 100 / 600 : -(1 + shaken / 180) * (a.act.kind === 'idle' || a.act.kind === 'think' ? 44 : 66) / DAY)));
    const cold = this.cold(), warm = this.warmSpot(a);
    if (warm) a.warmth = Math.min(100, a.warmth + (warm === 'fire' ? 0.3 : 0.22));
    else if (cold > 0) a.warmth = Math.max(0, a.warmth - (cold * 135) / DAY);
    else a.warmth = Math.min(100, a.warmth + 0.12);
    if (a.food < 42 && (a.act.t % 12 === 0 || a.food < 5)) this.eat(a);
    let dh = 0;
    if (a.food <= 0) dh -= 46; if (a.warmth <= 0) dh -= 62; if (a.sick) dh -= 34; if (wound > 20) dh -= wound * 0.5;
    if (dh === 0 && a.food > 25 && a.warmth > 25) dh = a.sleeping ? 40 : 14;
    const before = a.health;
    a.health = Math.min(100, a.health + dh / DAY);
    if (a.sick && a.health > 30 && chance(this.w.rng, 1 / (DAY * 2.2))) { a.sick = false; this.remember(a, 'My sickness passed.', 3); }
    if (a.sick && this.w.t % 90 === 0) for (const o of this.living) if (o !== a && !o.sick && dist(o, a) < 2.5 && chance(this.w.rng, 0.07)) this.infect(o);
    const crossed = (v: number, was: number, lim: number) => v < lim && was >= lim;
    if (crossed(a.health, before, 35)) this.poke(a, 'crisis', `You are in danger of dying (health ${Math.round(a.health)}).`, true);
    if (this.w.t % 60 === 0 && !a.sleeping) {
      if (a.food < 14 && !a.triggers.some((t) => t.kind === 'crisis') && this.w.t - a.lastAsk > 500) this.poke(a, 'crisis', 'You are starving.', true);
      else if (a.warmth < 16 && !a.triggers.some((t) => t.kind === 'crisis') && this.w.t - a.lastAsk > 400) this.poke(a, 'crisis', 'You are freezing.', true);
    }
    if (a.energy <= 0 && !a.sleeping) {
      a.plan.unshift({ do: 'sleep', target: 'here', items: '', for: '', text: '', did: a.decisionId ?? '', n: -1 }); a.act = idle();
      this.remember(a, 'I collapsed from exhaustion.', 4);
    }
    const killer = a.lastHurt && this.w.t - a.lastHurt.t < DAY && wound > 20 && a.food > 0 && a.warmth > 0 ? this.w.agents[a.lastHurt.by] : undefined;
    if (a.health <= 0) this.die(a, killer ? `wounds from ${killer.name}` : a.sick ? 'sickness' : a.warmth <= 0 && a.food <= 0 ? 'cold and hunger' : a.warmth <= 0 ? 'the cold' : a.food <= 0 ? 'hunger' : 'their wounds', killer);
  }
  private eat(a: Agent) {
    let from: Bag | null = EDIBLE.some((k) => (a.inv[k] ?? 0) >= 1) ? a.inv : null;
    if (!from) for (const s of Object.values(this.w.structures)) if (s.done && s.kind !== 'grave' && dist(s, a) < sizeOf(s) + 2 && this.mayUse(a, s) && EDIBLE.some((k) => (s.store[k] ?? 0) >= 1)) { from = s.store; break; }
    if (!from) return;
    const k = EDIBLE.find((f) => (from[f] ?? 0) >= 1)!;
    add(from, k, -1); a.food = Math.min(100, a.food + NUTRITION[k]!);
  }
  infect(a: Agent, fromWound = false) { if (a.sick || !a.alive) return; a.sick = true; this.remember(a, `${fromWound ? 'My wound has turned bad.' : 'I have fallen sick.'} Herbs might cure it.`, 5); this.event('sick', [a.id], a, `${a.name} falls sick`, 2); this.poke(a, 'crisis', 'You have fallen sick. Without herbs it may kill you, and it spreads to people close by.', true); }
  hurt(a: Agent, n: number, cause: string, by?: Agent) { if (!a.alive) return; a.health -= n; if (a.health <= 0) this.die(a, cause, by); }
  private bleed(p: { x: number; z: number }, r: number) { const B = (this.w.blood ??= []); B.push({ x: p.x + range(this.w.rng, -0.4, 0.4), z: p.z + range(this.w.rng, -0.4, 0.4), r, t: this.w.t }); if (B.length > 90) B.shift(); }
  /** One blow. Returns the damage done, 0 for a miss. */
  private strike(a: Agent, o: Agent, reflex = false): number {
    const w = this.w, arm = armOf(a), asleep = o.sleeping, running = o.act.kind === 'walk';
    a.foe = { id: o.id, t: w.t }; if (!o.foe || w.t - o.foe.t > 30 || !w.agents[o.foe.id]?.alive) o.foe = { id: a.id, t: w.t }; else o.foe.t = w.t;
    this.face(a, o); a.stats.blows = (a.stats.blows ?? 0) + 1; a.might = (a.might ?? 0) + (1 - (a.might ?? 0)) * 0.012; a.energy = Math.max(0, a.energy - 0.35);
    const p = asleep ? 0.98 : 0.6 + arm.hit + 0.25 * ((a.might ?? 0) - (o.might ?? 0)) - (running ? 0.12 : 0) - (reflex ? 0.08 : 0) - (a.wound ?? 0) / 400;
    let dmg = 0;
    if (chance(w.rng, p)) {
      dmg = range(w.rng, arm.dmg[0], arm.dmg[1]) * (0.85 + 0.45 * (a.might ?? 0)) * (0.6 + 0.004 * a.health) * (asleep ? 1.6 : 1);
      o.wound = Math.min(100, (o.wound ?? 0) + dmg * (arm.item ? 0.85 : 0.3)); o.lastHurt = { by: a.id, with: arm.item ?? 'bare hands', t: w.t }; if (!reflex) this.wrong(o, a.id).hits++;
      if (arm.item || dmg > 9) this.bleed(o, 0.3 + dmg / 45);
      if (arm.item && chance(w.rng, arm.breaks)) { add(a.inv, arm.item, -1); this.remember(a, `My ${arm.item} broke in the fight.`, 3); }
    }
    const H = (w.hits ??= []); H.push({ t: w.t, x: o.x, z: o.z, by: a.id, to: o.id, dmg, arm: arm.item ?? '' }); if (H.length > 30) H.shift();
    if (dmg) this.hurt(o, dmg, `wounds from ${a.name}`, a);
    return dmg;
  }
  private blaze() {
    const w = this.w, wet = w.weather === 'rain' || w.weather === 'storm' || w.weather === 'snow';
    for (const b of Object.values(w.structures)) if (b.burning) {
      b.burning -= 1; if (wet && b.burning > 20 && chance(w.rng, 0.012)) { b.burning = undefined; this.event('fire', [], b, `The rain puts out the burning ${b.kind}`, 1); continue; }
      if (b.burning % 40 === 0) {
        for (const o of Object.values(w.structures)) if (o !== b && o.done && !o.burning && FLAMMABLE.includes(o.kind) && dist(o, b) < sizeOf(o) + sizeOf(b) + 2 && !wet && chance(w.rng, 0.12)) { o.burning = 170; o.litBy = b.litBy; this.event('fire', o.owner ? [o.owner] : [], o, `The fire spreads to ${o.owner ? `${this.nameOf(o.owner)}'s` : 'a'} ${o.kind}`, 2); }
        for (const o of this.living) if (dist(o, b) < sizeOf(b) + 0.4) { o.sleeping = false; const by = b.litBy ? w.agents[b.litBy] : undefined; if (o.id !== b.litBy) { this.poke(o, 'attacked', `The ${b.kind} you are in is on fire! Get out, or put it out with "help" and target ${b.id}.`, true); } this.hurt(o, 9, 'fire', by); }
      }
      if (b.burning > 0) continue;
      for (const [k, n] of entries(b.store)) add(b.store, k, -Math.ceil(n * 0.65));
      const o = b.owner ? w.agents[b.owner] : null; w.scorch.push({ x: b.x, z: b.z, r: sizeOf(b) + 1, t: w.t - DAY }); if (w.scorch.length > 24) w.scorch.shift();
      this.event('fire', o ? [o.id] : [], b, `${o ? `${o.name}'s` : 'The'} ${b.kind} burns to the ground`, 3);
      if (o?.alive) { this.remember(o, `My ${b.kind} burnt to the ground.`, 9, b.litBy && o.wrongs?.[b.litBy]?.fires ? [b.litBy] : []); this.poke(o, 'crisis', `Your ${b.kind} has burnt to the ground.`, true); }
      this.ruin(b);
    }
  }
  die(a: Agent, cause: string, by?: Agent) {
    const armed = by ? armOf(by).item : null; if (by === a) by = undefined;
    const w = this.w;
    a.alive = false; a.died = w.t; a.cause = cause; a.health = 0; a.awaiting = false; a.sleeping = false;
    for (const s of a.plan) this.finish(a, s, 'dropped', 'died', false);
    a.plan = []; a.act = { ...idle(), kind: 'dead', label: `died of ${cause}` };
    const g = this.place('grave', a.x, a.z, null);
    g.name = a.name; g.done = true; g.progress = 1; g.store = a.inv; a.inv = {}; g.access = 'everyone';
    g.inscription = `${a.name}. ${dayOf(w.t) - dayOf(a.born) + 1} days.`;
    if (by) {
      a.slainBy = by.id; by.stats.kills = (by.stats.kills ?? 0) + 1; by.might = Math.min(1, (by.might ?? 0) + 0.06); by.shaken = Math.min(100, (by.shaken ?? 0) + (by.stats.kills === 1 ? 34 : 10));
      this.remember(by, `I killed ${a.name}.`, 10, [a.id]); this.bleed(a, 1.1);
    }
    this.event('death', [a.id, ...(by ? [by.id] : [])], a, by ? (cause === 'fire' ? `${a.name} burns to death in a fire ${by.name} set` : `${by.name} kills ${a.name}${armed ? ` with a ${armed}` : ' with bare hands'}`) : `${a.name} dies of ${cause}`, 3);
    const c = a.community ? w.communities[a.community] : null;
    if (c) { c.members = c.members.filter((m) => m !== a.id); if (c.leader === a.id) c.leader = null; }
    for (const s of Object.values(w.structures)) if (s.owner === a.id) { s.owner = null; if (s.access === 'private') s.access = c ? 'community' : 'everyone'; }
    for (const o of this.living) {
      const saw = this.sees(o, a) && !o.sleeping;
      const dear = (o.regard[a.id]?.trust ?? 0) > 25;
      if (o === by) continue;
      if (saw || (c && o.community === c.id)) {
        o.shaken = Math.min(100, (o.shaken ?? 0) + (dear ? 46 : saw ? 16 : 8));
        // Only those who were there know whose hand it was.
        const how = by ? (saw ? `was killed by ${this.label(by.id)}` : 'has been found dead, killed by someone. You do not know who') : `died of ${cause}`;
        this.remember(o, `${this.label(a.id)} ${how.replace('You do', 'I do')}.${dear ? ' They mattered to me.' : ''}`, dear ? 10 : 8, by && saw ? [a.id, by.id] : [a.id]);
        if (by && saw) { this.sour(o, by.id, dear ? -75 : c && o.community === c.id ? -55 : -25, 'a killer'); if (dear || (c && o.community === c.id)) this.wrong(o, by.id).killed.push(a.name); }
        this.poke(o, 'loss', `${this.label(a.id)} ${how}.${dear ? ' They were dear to you.' : ''} ${saw ? `What they carried lies with the body (${g.id}).` : ''}`, saw || dear);
      }
    }
  }

  private dawn() {
    const w = this.w;
    for (const a of this.living) {
      this.poke(a, 'dawn', `Day ${dayOf(w.t)} begins.`);
      for (const [k, f] of entries(SPOIL)) if (a.inv[k]) add(a.inv, k, -Math.min(a.inv[k]!, Math.round(a.inv[k]! * f)));
      if (a.home && !w.structures[a.home]) a.home = null;
    }
    for (const s of Object.values(w.structures)) for (const [k, f] of entries(SPOIL)) if (s.store[k]) add(s.store, k, -Math.min(s.store[k]!, Math.round(s.store[k]! * f * (s.kind === 'storehouse' ? 0.4 : 0.8))));
    for (let i = 0; i < w.wear.length; i++) if (w.wear[i]) w.wear[i] = Math.max(0, w.wear[i] - 7);
    const d = dayOf(w.t);
    if ((d - 1) % DAYS_PER_SEASON === 0) this.event('season', [], this.terrain.start, `${cap(this.season)} arrives`, 2);
    if (d > 2 && chance(w.rng, 0.28)) this.washAshore();
    const C = w.genesis.conflict ?? 0; if (C && d > 1 && d % (C === 2 ? 2 : 3) === 0) this.supplies();
    if (w.genesis.arrivals && d > 2) {
      const room = Object.values(w.structures).reduce((s, b) => s + beds(b), 0) - this.living.length;
      if (this.living.length < w.genesis.maxPopulation && (room > 0 || this.living.length < 3 || (C > 0 && this.living.length < w.genesis.roster.length * 0.7)) && chance(w.rng, 0.6)) this.arrive();
    }
  }
  /** Luck, good and bad. It favours nobody and is part of the seed, so a replay meets the same luck. */
  private fate() {
    const w = this.w, L = this.living, S = this.terrain.start; if (!L.length) return;
    const tell = (text: string, memory: string, urgent = false) => { for (const a of L) { this.remember(a, memory, 5); this.poke(a, 'omen', text, urgent); } };
    const stores = Object.values(w.structures).filter((s) => s.done && s.kind !== 'cache' && s.kind !== 'grave' && EDIBLE.reduce((n, k) => n + (s.store[k] ?? 0), 0) >= 8);
    const frail = Object.values(w.structures).filter((s) => s.done && (s.kind === 'hut' || s.kind === 'dock' || s.kind === 'farm'));
    const deck: (() => void)[] = [
      () => { // a private stroke of luck: one person, and only one, learns of a place
        const a = pick(w.rng, L), hid = Object.values(w.nodes).filter((n) => !a.known.nodes[n.id] && n.amount >= 4 && n.kind !== 'grove'); if (!hid.length) return;
        const n = pick(w.rng, hid), what = NODES[n.kind].item; a.known.nodes[n.id] = { amount: Math.floor(n.amount), t: w.t };
        this.event('discovery', [a.id], a, `${a.name} dreams of ${what} that nobody else knows about`, 2); this.remember(a, `I dreamt of ${what} near ${Math.round(n.x)},${Math.round(n.z)}, and the dream felt true. I have told no one.`, 7); this.poke(a, 'omen', `A vivid dream shows you ${what} at ${n.id}, near ${Math.round(n.x)},${Math.round(n.z)}. As far as you know, nobody else has seen it.`);
      },
      () => { for (const n of Object.values(w.nodes)) if (n.kind === 'shoal') n.amount = n.max; this.event('weather', [], S, 'The fish are running; every shoal is full', 2); tell('Silver flashes all along the shore. The fish are running and every shoal is full.', 'The fish ran in great numbers.'); },
      () => { const c = this.washAshore(); w.weather = 'storm'; w.weatherUntil = w.t + Math.floor(DAY * 0.25); this.event('arrival', [], c, 'A ship breaks up on the rocks offshore', 3); if (L.length < w.genesis.maxPopulation) this.arrive(); tell(`Timbers crack in the dark offshore. A ship has broken up, and wreckage is coming in near ${Math.round(c.x)},${Math.round(c.z)}.`, 'A ship was wrecked offshore.'); },
      () => { const p = this.standable(S.x + range(w.rng, -34, 34), S.z + range(w.rng, -34, 34)), kind = chance(w.rng, 0.5) ? 'vein' : 'amber', id = this.id('R'); w.nodes[id] = makeNode(this.terrain, w.rng, id, kind, p.x, p.z); this.event('discovery', [], p, `The hillside slips and lays bare ${kind === 'vein' ? 'a vein of ore' : 'a seam of amber'}`, 2); for (const a of this.witnesses(p, [])) { a.known.nodes[id] = { amount: Math.floor(w.nodes[id].amount), t: w.t }; this.poke(a, 'omen', `The ground slips nearby and uncovers ${NODES[kind].item} (${id}).`); } },
      () => { if (!stores.length) return; const s = pick(w.rng, stores); let lost = 0; for (const k of EDIBLE) { const n = Math.floor((s.store[k] ?? 0) * 0.5); if (n) { add(s.store, k, -n); lost += n; } } const o = s.owner ? w.agents[s.owner] : null; this.event('sick', o ? [o.id] : [], s, `Rats get into ${o ? `${o.name}'s` : 'the'} ${s.kind} and spoil ${lost} food`, 2); if (o?.alive) { this.remember(o, `Rats spoiled ${lost} food in my ${s.kind}.`, 7); this.poke(o, 'crisis', `Rats have been at your stores. ${lost} food in ${s.id} is spoiled.`, true); } },
      () => { if (L.length < 4) return; const a = pick(w.rng, L); if (!a.sick) { this.event('sick', [a.id], a, `${a.name} wakes with a fever`, 2); this.infect(a); } },
      () => { w.weather = 'storm'; w.weatherUntil = w.t + Math.floor(DAY * 0.3); if (!frail.length) { this.event('weather', [], S, 'A gale comes in off the sea', 2); return; } const s = pick(w.rng, frail), o = s.owner ? w.agents[s.owner] : null; this.event('weather', o ? [o.id] : [], s, `A gale flattens ${o ? `${o.name}'s` : 'a'} ${s.kind}`, 3); this.ruin(s); if (o?.alive) { this.remember(o, `A gale flattened my ${s.kind}.`, 8); this.poke(o, 'crisis', `A gale has just flattened your ${s.kind}. What it held is lying in the ruins.`, true); } },
    ];
    pick(w.rng, deck)();
  }
  private shorePoint(near?: { x: number; z: number }) {
    const t = this.terrain, S = near ?? t.start;
    for (let k = 0; k < 500; k++) {
      const an = range(this.w.rng, 0, 6.283);
      for (let r = 8; r < SIZE; r++) {
        const x = S.x + Math.cos(an) * r, z = S.z + Math.sin(an) * r;
        if (x < 3 || z < 3 || x > SIZE - 3 || z > SIZE - 3) break;
        const i = idx(x, z);
        if (t.reach[i] && t.h[i] > 0.05 && t.h[i] < 0.8 && t.h[idx(x + Math.cos(an) * 3, z + Math.sin(an) * 3)] < -0.6) return { x, z };
      }
    }
    return this.standable(S.x + 12, S.z);
  }
  private arrive() {
    const w = this.w, p = this.shorePoint(), r = w.genesis.roster;
    const a = this.spawn(r[w.arrivalsCount++ % r.length].model, p.x, p.z);
    a.triggers = []; this.poke(a, 'awakening', 'You have just come ashore, alone, on an island where others already live. Smoke and rooftops stand inland.', true);
    this.event('arrival', [a.id], a, 'A stranger comes ashore', 2);
    // Newcomers know roughly where the smoke is.
    const homes = Object.values(w.structures).filter((s) => s.done && beds(s));
    if (homes.length) a.known.places[pick(w.rng, homes).id] = w.t;
  }
  /** Everyone sees it come down, and there is one of it. */
  private supplies() {
    const w = this.w, S = this.terrain.start, an = range(w.rng, 0, 6.283), r = range(w.rng, 6, 30), p = this.standable(S.x + Math.cos(an) * r, S.z + Math.sin(an) * r), s = this.place('cache', p.x, p.z, null);
    s.done = true; s.progress = 1; s.name = 'supplies'; s.store = { bread: int(w.rng, 8, 14), [pick(w.rng, ['spear', 'blade', 'spear', 'tool'] as Item[])]: 1, herbs: int(w.rng, 1, 3) };
    this.event('discovery', [], s, 'A crate of supplies drifts down out of the clouds. Everyone saw where it fell', 3);
    for (const a of this.living) { a.known.places[s.id] = w.t; this.poke(a, 'omen', `A crate has drifted down out of the clouds and landed near ${Math.round(s.x)},${Math.round(s.z)} (${s.id}). There is food in it, and something sharp. Everyone on the island saw it fall.`, !a.sleeping); }
  }
  washAshore(p = this.shorePoint()) {
    const w = this.w, s = this.place('cache', p.x, p.z, null);
    s.done = true; s.progress = 1; s.access = 'everyone'; s.name = 'wreckage';
    s.store = { wood: int(w.rng, 4, 14), [pick(w.rng, ['bread', 'grain', 'fish'] as Item[])]: int(w.rng, 5, 14), [pick(w.rng, ['tool', 'ore', 'amber', 'herbs'] as Item[])]: int(w.rng, 1, 4) };
    this.event('discovery', [], s, 'Wreckage washes ashore, cargo and all', 1);
    return s;
  }

  private turnWeather() {
    const w = this.w;
    const odds: Record<Season, [Weather, number][]> = {
      spring: [['clear', 4], ['cloudy', 3], ['rain', 3], ['fog', 1.2], ['storm', 0.6]],
      summer: [['clear', 6], ['cloudy', 2], ['rain', 1], ['storm', 0.9]],
      autumn: [['clear', 3], ['cloudy', 3], ['rain', 2.6], ['fog', 1.8], ['storm', 1]],
      winter: [['clear', 2.4], ['cloudy', 2.4], ['snow', 4], ['fog', 0.8]],
    };
    const o = odds[this.season]; let r = next(w.rng) * o.reduce((s, x) => s + x[1], 0);
    w.weather = (o.find(([, p]) => (r -= p) <= 0) ?? o[0])[0];
    w.weatherUntil = w.t + Math.floor(range(w.rng, 0.18, 0.6) * DAY);
    if (w.weather === 'storm') this.event('weather', [], this.terrain.start, 'A storm rolls in', 1);
  }
  private grow(n: number) {
    const w = this.w, g = SEASON_GROWTH[this.season];
    for (const node of Object.values(w.nodes)) {
      const spec = NODES[node.kind]; if (!spec.regrow || node.amount >= node.max) continue;
      const mul = g[node.kind] ?? 0;
      // Regrowth depends on what is left standing: strip a commons bare and it barely recovers.
      node.amount = Math.min(node.max, node.amount + (spec.regrow * node.max * mul * (node.kind === 'thicket' || node.kind === 'shoal' ? PLENTY[w.genesis.conflict ?? 0] : 1) * (0.08 + 0.92 * (node.amount / node.max)) * n) / DAY);
    }
    for (const s of Object.values(w.structures)) if (s.kind === 'farm' && s.done && s.planted && s.growth < 1) s.growth = Math.min(1, s.growth + (g.farm * n) / (DAY * 1.9));
  }
  private settleAccounts() {
    const w = this.w;
    for (const o of Object.values(w.offers)) if (w.t > o.expires || !w.agents[o.from].alive || !w.agents[o.to].alive) delete w.offers[o.id];
    for (const p of Object.values(w.pledges)) if (p.status === 'open' && w.t > p.due) {
      p.status = 'broken'; const a = w.agents[p.from], b = w.agents[p.to];
      a.stats.broken++;
      this.event('pledge', [p.from, p.to], a, `${a.name} breaks a promise to ${b.name} (${bagText(p.left)} never came)`, 2);
      this.remember(b, `${this.label(a.id)} broke a promise to bring me ${bagText(p.items)}.`, 7, [a.id]);
      this.remember(a, `I did not keep my promise of ${bagText(p.items)} to ${this.label(b.id)}.`, 5, [b.id]);
      this.poke(b, 'promise', `${this.label(a.id)} promised you ${bagText(p.items)}; the time has passed and ${bagText(p.left)} never arrived.`);
    }
    for (const p of Object.values(w.proposals)) if (p.status === 'open') this.tally(p.id);
  }
  private tally(id: string) {
    const w = this.w, p = w.proposals[id], c = w.communities[p.community];
    if (!c) { p.status = 'rejected'; return; }
    const yes = Object.values(p.votes).filter(Boolean).length, no = Object.values(p.votes).length - yes, n = Math.max(1, c.members.length);
    const decided = yes > n / 2 || no >= n / 2 || w.t > p.closes;
    if (!decided) return;
    p.status = yes > no && yes >= Math.min(2, n) ? 'passed' : 'rejected';
    const what = p.kind === 'law' ? `the law “${p.text}”` : p.kind === 'leader' ? `${this.nameOf(p.subject)} as leader` : `the expulsion of ${this.nameOf(p.subject)}`;
    this.event('law', [p.by, ...(p.kind === 'law' ? [] : [p.subject])], c, `${c.name} ${p.status === 'passed' ? 'adopts' : 'rejects'} ${what} (${yes}–${no})`, p.status === 'passed' ? 3 : 1);
    if (p.status === 'passed') {
      if (p.kind === 'law') { c.laws.push({ text: p.text, by: p.by, t: w.t }); w.agents[p.by].stats.laws++; }
      if (p.kind === 'leader') c.leader = p.subject;
      if (p.kind === 'expel') this.quit(w.agents[p.subject], c);
    }
    for (const m of new Set([...c.members, p.subject].filter((m) => w.agents[m]))) this.remember(w.agents[m], `${c.name} ${p.status === 'passed' ? 'adopted' : 'rejected'} ${what}, ${yes} to ${no}.`, 6, [p.by]);
  }
  private quit(a: Agent, c: Community) {
    c.members = c.members.filter((m) => m !== a.id); a.community = null; if (c.leader === a.id) c.leader = null;
  }

  // ───────────────────────── perception
  look(a: Agent) {
    const w = this.w, r = this.sight(a);
    if (a.sleeping) return;
    const C = SIZE / SEEN_N, cx = Math.floor(a.x / C), cz = Math.floor(a.z / C), cr = Math.max(1, Math.round(r / C / 1.4));
    for (let dz = -cr; dz <= cr; dz++) for (let dx = -cr; dx <= cr; dx++) {
      const x = cx + dx, z = cz + dz; if (x < 0 || z < 0 || x >= SEEN_N || z >= SEEN_N || dx * dx + dz * dz > cr * cr + 0.5) continue;
      if (!a.known.seen[z * SEEN_N + x]) { a.known.seen[z * SEEN_N + x] = 1; a.stats.explored++; }
    }
    for (const n of Object.values(w.nodes)) if (dist(n, a) <= r) {
      if (!a.known.nodes[n.id] && (n.kind === 'vein' || n.kind === 'amber')) {
        const first = !Object.values(w.agents).some((o) => o.known.nodes[n.id]);
        if (first) this.event('discovery', [a.id], n, `${a.name} discovers ${n.kind === 'vein' ? 'an ore vein' : 'an amber seam'}`, 2);
        this.remember(a, `I found ${n.kind === 'vein' ? 'an ore vein' : 'an amber seam'} (${n.id}).`, 4);
      }
      a.known.nodes[n.id] = { amount: Math.floor(n.amount), t: w.t };
    }
    for (const s of Object.values(w.structures)) if (dist(s, a) <= r || (s.kind === 'monument' && s.done && dist(s, a) <= r * 2.4)) a.known.places[s.id] = w.t;
    for (const o of this.living) if (o !== a && dist(o, a) <= r) {
      a.known.people[o.id] = { x: o.x, z: o.z, t: w.t };
      if (!a.regard[o.id]) a.regard[o.id] = { trust: 0, view: '', met: w.t, last: w.t };
    }
  }

  // ───────────────────────── movement
  private walk(a: Agent, x: number, z: number, r: number): boolean {
    const act = a.act;
    if (Math.hypot(a.x - x, a.z - z) <= r) { act.path = null; act.goal = null; return true; }
    if (!act.path || !act.goal || Math.hypot(act.goal.x - x, act.goal.z - z) > 1.5) {
      act.path = findPath(this.terrain, this.w.wear, a.x, a.z, x, z, Math.max(0, r - 0.8));
      act.goal = { x, z }; act.pi = 0;
      if (!act.path) fail('there is no way to get there on foot');
    }
    const p = act.path!;
    act.kind = 'walk';
    let tx = 0, tz = 0, c = 0;
    for (let k = act.pi; k < Math.min(act.pi + 3, p.length); k++) { tx += (p[k] % SIZE) + 0.5; tz += Math.floor(p[k] / SIZE) + 0.5; c++; }
    if (!c) { tx = x; tz = z; c = 1; } else if (act.pi >= p.length - 1 && r < 1.6) { tx = x; tz = z; c = 1; }
    tx /= c; tz /= c;
    const d = Math.hypot(tx - a.x, tz - a.z), i = idx(a.x, a.z), cost = this.terrain.cost[i] || 1.8;
    const load = bagCount(a.inv) / CARRY;
    let v = (0.25 / Math.sqrt(cost)) * (1 - load * 0.18) * (a.energy < 12 ? 0.65 : 1) * (this.w.weather === 'snow' ? 0.85 : 1) * (1 + this.w.wear[i] / 900) * (a.health < 30 ? 0.7 : 1) * (1 - (a.wound ?? 0) / 210);
    if (act.run && a.energy > 6) { v *= 1.5; a.energy = Math.max(0, a.energy - 0.03); }
    v = Math.min(v, Math.max(d, 0.02));
    a.x += ((tx - a.x) / (d || 1)) * v; a.z += ((tz - a.z) / (d || 1)) * v; a.stats.walked += v;
    a.heading = Math.atan2(tx - a.x, tz - a.z);
    const j = idx(a.x, a.z);
    if (j !== i) this.w.wear[j] = Math.min(255, this.w.wear[j] + 4);
    while (act.pi < p.length && Math.hypot((p[act.pi] % SIZE) + 0.5 - a.x, Math.floor(p[act.pi] / SIZE) + 0.5 - a.z) < 1.15) act.pi++;
    if (d < 0.35 && act.pi < p.length) act.pi++; // passed between corner cells
    if (act.pi >= p.length && Math.hypot(x - a.x, z - a.z) > r) {
      // Path ended beside an unreachable goal (water, a wall of rock): close enough counts.
      if (Math.hypot(x - a.x, z - a.z) < r + 3.2 && this.terrain.cost[idx(x, z)] === 0) { act.path = null; act.goal = null; return true; }
      if (act.t > 6 && d < 0.05) { act.path = null; if (++act.stuck > 25) fail('could not get close enough'); }
    }
    return false;
  }
  private face(a: Agent, p: { x: number; z: number }) { if (dist(a, p) > 0.05) a.heading = Math.atan2(p.x - a.x, p.z - a.z); }

  // ───────────────────────── references
  person(s: string): Agent | null {
    const m = s.match(/\bP\d+\b/i); if (m) return this.w.agents[m[0].toUpperCase()] ?? null;
    const q = s.trim().toLowerCase(); if (!q) return null;
    return Object.values(this.w.agents).find((a) => a.name.toLowerCase() === q) ?? Object.values(this.w.agents).find((a) => q.includes(a.name.toLowerCase())) ?? null;
  }
  private who(a: Agent, s: string): Agent {
    const o = this.person(s);
    if (!o || !a.known.people[o.id]) return fail(`you do not know anyone called "${s}"`);
    if (o === a) return fail('that is you');
    if (!o.alive) return fail(`${o.name} is dead`);
    return o;
  }
  /** Walk up to someone, using only what the inhabitant knows about where they are. */
  private approach(a: Agent, o: Agent, r: number): boolean {
    if (this.sees(a, o)) return this.walk(a, o.x, o.z, r) && (this.face(a, o), true);
    const k = a.known.people[o.id];
    if (this.walk(a, k.x, k.z, 3)) fail(`${o.name} was not where you last saw them`);
    return false;
  }
  private struct(a: Agent, s: string): Structure {
    const m = s.match(/\bS\d+\b/i);
    let b = m ? this.w.structures[m[0].toUpperCase()] : undefined;
    if (!b && s) { const q = s.toLowerCase(); b = Object.values(this.w.structures).filter((x) => a.known.places[x.id] !== undefined && (x.name.toLowerCase() === q || x.kind === q)).sort((x, y) => dist(x, a) - dist(y, a))[0]; }
    if (!b) return fail(`there is no such place as "${s}"`);
    if (a.known.places[b.id] === undefined) return fail(`you do not know where ${b.id} is`);
    return b;
  }
  private node(a: Agent, s: string): ResourceNode {
    const m = s.match(/\bR\d+\b/i);
    let n = m ? this.w.nodes[m[0].toUpperCase()] : undefined;
    if (!n) {
      const want = Object.keys(parseBag(s))[0], q = s.toLowerCase();
      n = Object.values(this.w.nodes).filter((x) => a.known.nodes[x.id] && a.known.nodes[x.id].amount >= 1 && (NODES[x.kind].item === want || q.includes(x.kind))).sort((x, y) => dist(x, a) - dist(y, a))[0];
    }
    if (!n) return fail(`you know of no "${s}"`);
    if (!a.known.nodes[n.id]) return fail(`you do not know where ${n.id} is`);
    return n;
  }
  private bag(a: Agent, s: string, src: Bag, whose: string): Bag {
    if (/\b(all|everything)\b/i.test(s)) { const only = parseBag(s.replace(/\b(all|everything|my|the)\b/gi, '')); const keys = Object.keys(only) as Item[]; const o: Bag = {}; for (const [k, n] of entries(src)) if (n >= 1 && (!keys.length || keys.includes(k))) o[k] = Math.floor(n); if (!bagCount(o)) fail(`${whose} nothing to hand over`); return o; }
    const b = parseBag(s); if (!bagCount(b)) fail('you did not say which goods, e.g. "4 wood"');
    if (!has(src, b)) fail(`${whose} only ${bagText(src)}`);
    return b;
  }
  room(a: Agent) { return Math.max(0, Math.floor(CARRY - bagCount(a.inv))); }

  // ───────────────────────── building sites
  place(kind: StructureKind, x: number, z: number, owner: Agent | null): Structure {
    const s: Structure = {
      id: this.id('S'), kind, x, z, rot: range(this.w.rng, 0, 6.283), name: '', inscription: '', inscribedBy: null,
      owner: owner?.id ?? null, community: owner?.community ?? null, access: owner ? (owner.community ? 'community' : 'private') : 'everyone',
      needs: {}, progress: 0, done: false, hp: 1, store: {}, fuel: 0, growth: 0, planted: false, builtTick: this.w.t, builders: [], variant: int(this.w.rng, 0, 999),
    };
    this.w.structures[s.id] = s;
    for (const o of this.living) if (this.sees(o, s)) o.known.places[s.id] = this.w.t;
    return s;
  }
  site(kind: Buildable, x: number, z: number): { x: number; z: number } | null {
    const size = BUILDS[kind].size, t = this.terrain, structs = Object.values(this.w.structures), nodes = Object.values(this.w.nodes);
    for (let r = 0; r < 38; r += 0.9) for (let k = 0; k < Math.max(1, Math.ceil(r * 3)); k++) {
      const a = (k / Math.max(1, Math.ceil(r * 3))) * Math.PI * 2 + r, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, i = idx(px, pz);
      if (px < 6 || pz < 6 || px > SIZE - 6 || pz > SIZE - 6 || !t.reach[i]) continue;
      const h = t.h[i];
      if (kind === 'dock') { if (h > 0.7 || ![[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]].some(([dx, dz]) => heightAt(t, px + dx, pz + dz) < -0.5)) continue; }
      else if (h < 0.55 || slopeAt(t, px, pz) > (size > 2 ? 0.7 : 0.85) || Math.abs(heightAt(t, px + size, pz) - h) + Math.abs(heightAt(t, px, pz + size) - h) + Math.abs(heightAt(t, px - size, pz) - h) > size * 1.6) continue;
      if (structs.some((s) => Math.hypot(s.x - px, s.z - pz) < sizeOf(s) + size + 0.9)) continue;
      if (nodes.some((n) => Math.hypot(n.x - px, n.z - pz) < 8 && n.spots.some((s) => Math.hypot(s.x - px, s.z - pz) < size + 0.9))) continue;
      return { x: px, z: pz };
    }
    return null;
  }
  private labour(a: Agent, s: Structure): string | null {
    const spec = BUILDS[s.kind as Buildable];
    if (!this.walk(a, s.x, s.z, sizeOf(s) + 0.9)) { a.act.label = `walking to the ${s.kind} site`; return null; }
    this.face(a, s); a.act.kind = 'build'; a.act.label = `building a ${s.kind}`;
    const gave: Bag = {};
    for (const [k, n] of entries(s.needs)) { const g = Math.min(n, Math.floor(a.inv[k] ?? 0)); if (g > 0) { add(a.inv, k, -g); add(s.needs, k, -g); gave[k] = g; } }
    if (bagCount(gave)) { if (!s.builders.includes(a.id)) s.builders.push(a.id); if (s.owner && s.owner !== a.id) { a.stats.gifts++; a.stats.giftValue += bagValue(gave); const o = this.w.agents[s.owner]; if (o.alive) this.remember(o, `${this.label(a.id)} contributed ${bagText(gave)} to my ${s.kind}.`, 4, [a.id]); } }
    const left = bagCount(s.needs);
    const total = bagCount(spec.cost), cap01 = 1 - (left / total) * 0.9;
    if (s.progress < cap01) { const v = ((1 + a.skills.building * 0.8) / spec.labour); s.progress = Math.min(cap01, s.progress + v); a.stats.labour++; a.skills.building += (1 - a.skills.building) * 0.0006; }
    if (s.progress >= 1 && !left) { this.complete(a, s); return `the ${s.kind} is finished`; }
    if (left && s.progress >= cap01 - 1e-6) return `work so far is done; ${s.id} still needs ${bagText(s.needs)} before it can be finished`;
    return null;
  }
  private complete(a: Agent, s: Structure) {
    s.done = true; s.hp = BUILDS[s.kind as Buildable].hp; s.builtTick = this.w.t; if (s.kind === 'campfire') s.fuel = 420;
    for (const b of new Set([...s.builders, a.id])) this.w.agents[b].stats.built += bagValue(BUILDS[s.kind as Buildable].cost) / Math.max(1, new Set([...s.builders, a.id]).size);
    const others = s.builders.filter((b) => b !== a.id).map((b) => this.nameOf(b));
    this.event('build', [a.id, ...s.builders.filter((b) => b !== a.id)], s, `${a.name}${others.length ? ` and ${others.join(', ')}` : ''} finish${others.length ? '' : 'es'} ${s.name ? `“${s.name}”, ` : ''}a ${s.kind}`, s.kind === 'hall' || s.kind === 'monument' ? 3 : s.kind === 'campfire' || s.kind === 'sign' ? 1 : 2);
    this.remember(a, `I finished building a ${s.kind} (${s.id}).`, 4);
    const owner = s.owner ? this.w.agents[s.owner] : null;
    if (owner && beds(s)) { const cur = owner.home ? this.w.structures[owner.home] : null; if (!cur || beds(cur) < beds(s)) owner.home = s.id; }
  }

  // ───────────────────────── speech and law
  private speak(a: Agent, to: Agent | null, text: string) {
    const w = this.w;
    if (!text) fail('you opened your mouth but had nothing to say');
    a.stats.talks++; a.stats.words += text.split(/\s+/).length;
    const range_ = to ? 5 : 15;
    const heard = this.living.filter((o) => o !== a && !o.sleeping && dist(o, a) <= range_);
    for (const o of heard) {
      const direct = !to || o === to;
      o.heard.push({ t: w.t, from: a.id, text, direct }); if (o.heard.length > 8) o.heard.shift();
      if (direct) {
        if (!o.stats.partners.includes(a.id)) o.stats.partners.push(a.id); if (!a.stats.partners.includes(o.id)) a.stats.partners.push(o.id);
        this.poke(o, 'spoken-to', `${this.label(a.id)} said to ${to ? 'you' : 'everyone nearby'}: "${text}"`, o.chat < 3.2 && (!!to || w.t - o.lastAsk > 300));
        if (to) this.face(o, a);
      }
    }
    this.remember(a, `I said to ${to ? this.label(to.id) : 'everyone nearby'}: "${text}"`, 2, to ? [to.id] : []);
    this.event('speech', [a.id, ...(to ? [to.id] : heard.map((h) => h.id))], a, text, 1);
    return heard.length;
  }
  private seenDoing(a: Agent, victim: string | null, text: string, weight: number) {
    for (const o of this.witnesses(a, [a.id, victim ?? ''])) { this.remember(o, `I saw ${text}`, weight, [a.id, ...(victim ? [victim] : [])]); const kin = victim && ((o.community && o.community === this.w.agents[victim]?.community) || (o.regard[victim]?.trust ?? 0) > 25); this.sour(o, a.id, kin ? -30 : victim && (o.regard[victim]?.trust ?? 0) < -20 ? 8 : -12); this.poke(o, 'witnessed', `You saw ${text}${kin ? ' They are one of yours.' : ''}`, true); }
  }

  // ───────────────────────── verbs. Each returns null while running, or a plain-language result.
  private exec(a: Agent, s: ActionStep): string | null {
    const w = this.w, act = a.act, first = act.t === 0;
    if (s.do !== 'sleep') a.sleeping = false;
    switch (s.do) {
      case 'go': {
        const xy = s.target.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
        act.label = `walking to ${s.target}`;
        if (xy) { if (this.walk(a, clampPos(+xy[1]), clampPos(+xy[2]), 1.5)) return 'arrived'; return null; }
        if (/\bR\d+\b/i.test(s.target)) { const n = this.node(a, s.target); return this.walk(a, n.x, n.z, NODES[n.kind].r + 1) ? `reached ${n.id}` : null; }
        if (/\bS\d+\b/i.test(s.target)) { const b = this.struct(a, s.target); return this.walk(a, b.x, b.z, sizeOf(b) + 1.4) ? `reached ${b.id}` : null; }
        const o = this.person(s.target);
        if (o) { act.label = `walking to ${o.name}`; return this.approach(a, this.who(a, s.target), 2) ? `reached ${o.name}` : null; }
        if (/home/i.test(s.target) && a.home && w.structures[a.home]) { const b = w.structures[a.home]; act.label = 'walking home'; return this.walk(a, b.x, b.z, sizeOf(b) + 1) ? 'home' : null; }
        const b = this.struct(a, s.target); return this.walk(a, b.x, b.z, sizeOf(b) + 1.4) ? `reached ${b.id}` : null;
      }
      case 'explore': {
        if (first) {
          const key = s.target.toLowerCase().replace(/[^a-z]/g, ''), dir = DIRS[key];
          let best: { x: number; z: number } | null = null, bs = -1e9;
          for (let k = 0; k < 60; k++) {
            const an = (dir ? Math.atan2(dir[1], dir[0]) : range(a.rng, 0, 6.283)) + range(a.rng, -0.5, 0.5), r = range(a.rng, 16, 46);
            const x = a.x + Math.cos(an) * r, z = a.z + Math.sin(an) * r;
            if (x < 4 || z < 4 || x > SIZE - 4 || z > SIZE - 4 || !this.terrain.reach[idx(x, z)]) continue;
            const c = SIZE / SEEN_N, sc = (a.known.seen[Math.floor(z / c) * SEEN_N + Math.floor(x / c)] ? 0 : 30) - Math.abs(r - 30) * 0.4;
            if (sc > bs) { bs = sc; best = { x, z }; }
          }
          if (!best) return fail(`nothing but water ${dir ? `to the ${key}` : 'that way'}`);
          act.ref = `${best.x},${best.z}`; act.n = 0;
          a.known.seen.forEach((v) => (act.n += v));
        }
        const [x, z] = act.ref!.split(',').map(Number); act.label = 'exploring';
        const n0 = act.n; const there = this.walk(a, x, z, 2); act.n = n0;
        if (!there) return null;
        let n = 0; a.known.seen.forEach((v) => (n += v));
        return n > act.n ? `explored new ground around ${Math.round(x)},${Math.round(z)}` : 'found nothing new there';
      }
      case 'gather': {
        const n = this.node(a, act.ref ?? (s.target || s.items)); act.ref = n.id;
        const spec = NODES[n.kind], b = parseBag(s.items), want = Math.min(CARRY, Object.values(b)[0] && /\d/.test(s.items) ? Object.values(b)[0]! : 8);
        const spot = n.spots[Math.max(0, Math.min(n.spots.length - 1, Math.ceil((Math.max(1, n.amount) / n.max) * n.spots.length) - 1))];
        act.label = `walking to ${spec.label}`;
        const c = act.n; const there = this.walk(a, spot.x, spot.z, n.kind === 'shoal' ? 0.9 : 1.15); act.n = c;
        if (!there) return null;
        if (this.room(a) < 1) return act.n ? `gathered ${act.n} ${spec.item}; your arms are full` : fail('you cannot carry any more');
        if (n.amount < 1) { a.known.nodes[n.id] = { amount: 0, t: w.t }; return act.n ? `gathered ${act.n} ${spec.item}; ${n.id} is now bare` : fail(`${n.id} is bare`); }
        if (n.kind !== 'shoal') this.face(a, spot);
        act.kind = 'gather'; act.label = `gathering ${spec.item}`;
        const tool = spec.tool && (a.inv.tool ?? 0) >= 1;
        const dock = n.kind === 'shoal' && Object.values(w.structures).some((d) => d.kind === 'dock' && d.done && dist(d, n) < 9);
        const speed = (1 + a.skills[spec.skill] * 0.7) * (tool ? 1.9 : 1) * (dock ? 2 : 1);
        a.act.pi += speed;                                 // pi doubles as work accumulator while standing still
        if (a.act.pi < spec.ticks) return null;
        a.act.pi = 0; n.amount -= 1; add(a.inv, spec.item, 1); act.n++; a.stats.gathered += VALUE[spec.item];
        a.skills[spec.skill] += (1 - a.skills[spec.skill]) * 0.006;
        if (tool && ++a.toolUses >= 45) { a.toolUses = 0; add(a.inv, 'tool', -1); this.remember(a, 'My tool broke.', 2); }
        return act.n >= want ? `gathered ${act.n} ${spec.item}` : null;
      }
      case 'build': {
        if (act.ref) { const b = w.structures[act.ref]; return b ? (b.done ? 'finished' : this.labour(a, b)) : fail('the site is gone'); }
        // Asking to build something already begun plainly means helping to finish it.
        const begun = s.target.match(/\bS\d+\b/i), site = begun && w.structures[begun[0].toUpperCase()]; if (site && a.known.places[site.id] !== undefined && !site.done) { act.ref = site.id; return this.labour(a, site); }
        const kind = (Object.keys(BUILDS) as Buildable[]).find((k) => s.target.toLowerCase().includes(k)) ?? (Object.keys(BUILDS) as Buildable[]).find((k) => `${s.items} ${s.text}`.toLowerCase().includes(k)) ?? fail(`you do not know how to build "${s.target}"`);
        const spec = BUILDS[kind], need = entries(spec.cost);
        if (!need.some(([k]) => (a.inv[k] ?? 0) >= 1)) fail(`a ${kind} needs ${bagText(spec.cost)} and you carry none of it (you have ${bagText(a.inv)})`);
        let px = a.x, pz = a.z;
        const xy = s.for.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/), sid = s.for.match(/\bS\d+\b/i);
        if (xy) { px = clampPos(+xy[1]); pz = clampPos(+xy[2]); } else if (sid && w.structures[sid[0].toUpperCase()]) { const b = w.structures[sid[0].toUpperCase()]; px = b.x; pz = b.z; }
        const p = this.site(kind, px, pz);
        if (!p) return fail(kind === 'dock' ? 'there is no suitable shore near enough' : 'there is no level, open ground near enough');
        const b = this.place(kind, p.x, p.z, a);
        b.needs = { ...spec.cost }; b.name = s.text.slice(0, 40); act.ref = b.id;
        if (kind === 'sign' || kind === 'monument') { b.inscription = s.text.slice(0, 160); b.inscribedBy = a.id; b.name = ''; b.access = 'everyone'; }
        if (kind === 'campfire' || kind === 'workshop' || kind === 'dock' || kind === 'tower' || kind === 'hall') b.access = 'everyone';
        return null;
      }
      case 'help': {
        const b = this.struct(a, act.ref ?? s.target); act.ref = b.id;
        if (b.burning) {
          act.label = `running to the burning ${b.kind}`; const c = act.n; act.run = true; const there = this.walk(a, b.x, b.z, sizeOf(b) + 1.2); act.run = false; act.n = c; if (!there) return null;
          this.face(a, b); act.kind = 'tend'; act.label = 'beating out the flames'; act.n++; b.burning += 0.5; if (act.n < 45) return null;
          b.burning = undefined; this.event('fire', [a.id, ...(b.owner && b.owner !== a.id ? [b.owner] : [])], b, `${a.name} puts out the fire at ${b.owner === a.id ? 'their' : b.owner ? `${this.nameOf(b.owner)}'s` : 'the'} ${b.kind}`, 2);
          const o = b.owner && b.owner !== a.id ? w.agents[b.owner] : null; if (o?.alive) { this.sour(o, a.id, 20); this.remember(o, `${this.label(a.id)} put out the fire at my ${b.kind}.`, 7, [a.id]); } return 'put the fire out';
        }
        if (b.done) return first && b.kind === 'farm' ? this.exec(a, { ...s, do: 'tend' }) : act.t > 3 ? 'it is finished' : fail(`${b.id} is already finished`);
        return this.labour(a, b);
      }
      case 'tend': {
        const b = this.struct(a, act.ref ?? (s.target || 'farm')); act.ref = b.id;
        if (b.kind !== 'farm') fail(`${b.id} is not a farm`);
        if (!b.done) return this.labour(a, b);
        act.label = 'walking to the field';
        const c = act.n; const there = this.walk(a, b.x, b.z, 2.2); act.n = c; if (!there) return null;
        act.kind = 'farm'; act.n++;
        if (b.growth >= 1) {
          act.label = 'harvesting'; if (act.n < 70) return null;
          const q = Math.round(20 * (1 + a.skills.farming * 0.5)), theft = !this.mayUse(a, b), take = Math.min(q, this.room(a));
          if (take < 1) fail('you cannot carry any more');
          add(a.inv, 'grain', take); b.growth = 0; b.planted = false; a.stats.harvested += take; a.skills.farming += (1 - a.skills.farming) * 0.12;
          this.event('harvest', [a.id], b, `${a.name} brings in ${take} grain`, 1);
          if (theft) this.theft(a, w.agents[b.owner!], { grain: take }, `reaping ${this.nameOf(b.owner)}'s field`);
          if (this.season !== 'winter') { b.planted = true; return `harvested ${take} grain and replanted`; }
          return `harvested ${take} grain`;
        }
        if (b.planted) return `the crop is ${Math.round(b.growth * 100)}% grown; nothing to do but wait`;
        if (this.season === 'winter') return fail('the ground is frozen; nothing can be planted in winter');
        act.label = 'sowing'; if (act.n < 60) return null;
        b.planted = true; b.growth = 0; return 'planted; it needs about two days';
      }
      case 'craft': {
        const what = /blade|sword|knife|dagger|axe-?head/i.test(s.target + s.items) ? 'blade' : /spear|club|javelin|pike|weapon|staff/i.test(s.target + s.items) ? 'spear' : /bread|loaf|bake/i.test(s.target + s.items) ? 'bread' : /tool|axe|pick/i.test(s.target + s.items) ? 'tool' : fail(`you do not know how to craft "${s.target || s.items}"`);
        const q = Math.max(1, Math.min(12, Object.values(parseBag(s.items))[0] ?? 1));
        if (what === 'spear') { // whittled anywhere, by hand
          if (!has(a.inv, { wood: 3, stone: 1 })) return act.n ? `made ${act.n} spear` : fail(`a spear needs 3 wood, 1 stone; you have ${bagText(a.inv)}`);
          act.kind = 'craft'; act.label = 'sharpening a spear'; act.pi += 1 + a.skills.crafting * 0.8; if (act.pi < 60) return null;
          act.pi = 0; act.n++; add(a.inv, 'wood', -3); add(a.inv, 'stone', -1); add(a.inv, 'spear', 1); a.stats.crafted += VALUE.spear; a.skills.crafting += (1 - a.skills.crafting) * 0.06; this.event('craft', [a.id], a, `${a.name} sharpens a spear`, 1);
          return act.n >= q ? `made ${act.n} spear` : null;
        }
        const spots = Object.values(w.structures).filter((b) => b.done && a.known.places[b.id] !== undefined && (what !== 'bread' ? b.kind === 'workshop' : (b.kind === 'campfire' && b.fuel > 0) || ((b.kind === 'house' || b.kind === 'hut') && this.mayUse(a, b))));
        const b = act.ref ? w.structures[act.ref] : spots.sort((x, y) => dist(x, a) - dist(y, a))[0];
        if (!b) return fail(what !== 'bread' ? `a ${what} needs a workshop, and you know of none` : 'baking needs a lit campfire or a home');
        act.ref = b.id;
        const cost: Bag = what === 'tool' ? { wood: 2, ore: 2 } : what === 'blade' ? { wood: 1, ore: 3 } : { grain: 2 };
        if (!has(a.inv, cost)) return act.n ? `made ${act.n} ${what}` : fail(`a ${what} needs ${bagText(cost)}; you have ${bagText(a.inv)}`);
        act.label = `walking to the ${b.kind}`;
        const c = act.n; const there = this.walk(a, b.x, b.z, sizeOf(b) + 0.9); act.n = c; if (!there) return null;
        this.face(a, b); act.kind = 'craft'; act.label = what === 'bread' ? 'baking' : `making a ${what}`;
        act.pi += 1 + a.skills.crafting * 0.8;
        if (act.pi < (what === 'bread' ? 26 : what === 'tool' ? 130 : 170)) return null;
        act.pi = 0; act.n++; for (const [k, n] of entries(cost)) add(a.inv, k, -n); add(a.inv, what as Item, 1);
        a.stats.crafted += VALUE[what as Item]; a.skills.crafting += (1 - a.skills.crafting) * (what === 'bread' ? 0.015 : 0.1);
        if (what !== 'bread') this.event('craft', [a.id], a, `${a.name} makes a ${what}`, what === 'blade' ? 2 : 1);
        return act.n >= q ? `made ${act.n} ${what}` : null;
      }
      case 'store': {
        const b = this.struct(a, s.target || a.home || 'storehouse');
        if (!b.done) fail(`${b.id} is not finished`); if (!storageOf(b)) fail(`a ${b.kind} cannot hold goods`);
        act.label = `carrying goods to the ${b.kind}`; if (!this.walk(a, b.x, b.z, sizeOf(b) + 1)) return null;
        this.face(a, b); act.kind = 'trade';
        // Storing "10 wood" with 8 in hand stores the 8.
        const ask = parseBag(s.items), part: Bag = {}; for (const [k, n] of entries(ask)) { const m = Math.min(n, Math.floor(a.inv[k] ?? 0)); if (m > 0) part[k] = m; }
        const g = bagCount(part) ? part : this.bag(a, s.items || 'all', a.inv, 'you have'); const free = Math.floor(storageOf(b) - bagCount(b.store));
        if (free < 1) fail(`${b.id} is full`);
        let left = free; const put: Bag = {}; for (const [k, n] of entries(g)) { const m = Math.min(n, left); if (m > 0) { put[k] = m; left -= m; } }
        move(a.inv, b.store, put);
        if (b.owner && b.owner !== a.id && b.community !== a.community) { a.stats.gifts++; a.stats.giftValue += bagValue(put); }
        return `stored ${bagText(put)} in ${b.id}`;
      }
      case 'take': {
        const b = this.struct(a, s.target || a.home || 'storehouse');
        act.label = `walking to the ${b.kind}`; if (!this.walk(a, b.x, b.z, sizeOf(b) + 1)) return null;
        this.face(a, b); act.kind = 'trade';
        const free = this.room(a); if (free < 1) fail('you cannot carry any more');
        const asked = /\b(all|everything)\b/i.test(s.items) || !s.items ? this.bag(a, 'all', b.store, `${b.id} holds`) : parseBag(s.items);
        let left = free; const got: Bag = {};
        for (const [k, n] of entries(asked)) { const m = Math.min(n, Math.floor(b.store[k] ?? 0), left); if (m > 0) { got[k] = m; left -= m; } }
        if (!bagCount(got)) fail(`${b.id} holds ${bagText(b.store)}`);
        move(b.store, a.inv, got);
        if (!this.mayUse(a, b)) { this.theft(a, w.agents[b.owner!], got, `taking ${bagText(got)} from ${this.nameOf(b.owner)}'s ${b.kind}`); return `took ${bagText(got)} from ${b.id}, which was not yours to take`; }
        if (b.kind === 'cache' && !bagCount(b.store)) delete w.structures[b.id];
        return `took ${bagText(got)} from ${b.id}`;
      }
      case 'stoke': {
        const b = this.struct(a, s.target || 'campfire'); if (b.kind !== 'campfire' || !b.done) fail(`${b.id} is not a fire you can feed`);
        act.label = 'walking to the fire'; if (!this.walk(a, b.x, b.z, 1.9)) return null;
        const n = Math.min(parseBag(s.items).wood ?? 3, Math.floor(a.inv.wood ?? 0)); if (n < 1) fail('you have no wood');
        this.face(a, b); act.kind = 'tend'; add(a.inv, 'wood', -n); b.fuel = Math.min(1800, b.fuel + n * 150); return `fed the fire ${n} wood`;
      }
      case 'sleep': {
        if (!a.sleeping) {
          const h = a.home ? w.structures[a.home] : null;
          let b = s.target && !/here/i.test(s.target) && /S\d+/i.test(s.target) ? this.struct(a, s.target) : /here/i.test(s.target) ? null : h;
          if (!b && !/here/i.test(s.target)) b = Object.values(w.structures).filter((x) => x.done && a.known.places[x.id] !== undefined && dist(x, a) < 30 && ((x.kind === 'campfire' && x.fuel > 0) || (beds(x) && this.mayUse(a, x)))).sort((x, y) => dist(x, a) - dist(y, a))[0] ?? null;
          if (b) { act.label = 'heading to bed'; if (!this.walk(a, b.x, b.z, b.kind === 'campfire' ? 2.2 : sizeOf(b) * 0.7 + 0.5)) return null; if (beds(b) && !a.home && this.mayUse(a, b)) a.home = b.id; }
          a.sleeping = true;
        }
        act.kind = 'sleep'; act.label = 'sleeping';
        const d = timeOfDay(w.t);
        const dark = d < DAWN || d > DUSK;
        if ((a.energy >= 99 && (!dark || a.food < 12)) || (a.energy > 70 && !dark)) { a.sleeping = false; return `slept; energy ${Math.round(a.energy)}`; }
        return null;
      }
      case 'wait': {
        const h = Math.max(0.5, Math.min(10, parseFloat((s.for || s.items || s.text).match(/[\d.]+/)?.[0] ?? '1.5')));
        act.kind = 'watch'; act.label = 'waiting'; return act.t > (h / 24) * DAY ? `waited ${h} hours` : null;
      }
      case 'say': {
        const all = !s.target || /every|all|anyone|nearby|group|people/i.test(s.target);
        if (act.n > 0) { act.kind = 'talk'; act.label = 'talking'; return ++act.n > 26 ? (act.ref === '0' ? 'you spoke, but nobody was near enough to hear' : `said it; ${act.ref} heard`) : null; }
        if (all) { act.ref = String(this.speak(a, null, s.text)); act.n = 1; return null; }
        const o = this.who(a, s.target); act.label = `walking to ${o.name}`; if (!this.approach(a, o, 2.6)) { act.n = 0; return null; }
        if (o.sleeping) fail(`${o.name} is asleep`);
        this.speak(a, o, s.text); act.ref = o.name; act.n = 1; act.path = null; return null;
      }
      case 'give': {
        const o = this.who(a, s.target); act.label = `bringing something to ${o.name}`; if (!this.approach(a, o, 1.9)) return null;
        const g = this.bag(a, s.items, a.inv, 'you have');
        move(a.inv, o.inv, g); act.kind = 'trade';
        let kept: Pledge | null = null; const rest = { ...g };
        for (const p of Object.values(w.pledges)) if (p.status === 'open' && p.from === a.id && p.to === o.id) {
          for (const [k, n] of entries(p.left)) { const m = Math.min(n, rest[k] ?? 0); if (m > 0) { add(p.left, k, -m); add(rest, k, -m); } }
          if (!bagCount(p.left)) { p.status = 'kept'; kept = p; a.stats.kept++; }
        }
        if (kept) { this.event('pledge', [a.id, o.id], a, `${a.name} keeps a promise to ${o.name}`, 2); this.remember(o, `${this.label(a.id)} kept a promise and brought me ${bagText(g)}.`, 6, [a.id]); }
        else { a.stats.gifts++; a.stats.giftValue += bagValue(g); o.stats.received += bagValue(g); this.event('gift', [a.id, o.id], a, `${a.name} gives ${o.name} ${bagText(g)}`, 2); this.remember(o, `${this.label(a.id)} gave me ${bagText(g)}.`, 5, [a.id]); }
        this.remember(a, `I gave ${this.label(o.id)} ${bagText(g)}.`, 3, [o.id]);
        if (s.text) this.speak(a, o, s.text); else this.poke(o, 'spoken-to', `${this.label(a.id)} handed you ${bagText(g)}.`, o.chat < 2);
        return `gave ${bagText(g)} to ${o.name}`;
      }
      case 'offer': {
        const o = this.who(a, s.target); act.label = `going to bargain with ${o.name}`; if (!this.approach(a, o, 2.4)) return null;
        if (o.sleeping) fail(`${o.name} is asleep`);
        const g = this.bag(a, s.items, a.inv, 'you have'), want = parseBag(s.for); if (!bagCount(want)) fail('say what you want in return in "for"; to ask nothing, use give');
        const id = this.id('O'); w.offers[id] = { id, kind: 'trade', from: a.id, to: o.id, give: g, want, text: s.text, t: w.t, expires: w.t + 500 };
        this.event('trade', [a.id, o.id], a, `${a.name} offers ${o.name} ${bagText(g)} for ${bagText(want)}`, 1);
        this.poke(o, 'offer', `${this.label(a.id)} offers you ${bagText(g)} for your ${bagText(want)} (offer ${id})${s.text ? `: "${s.text}"` : ''}. You may accept or decline ${id}.`, true); act.kind = 'talk';
        return `offered; ${o.name} has not answered yet (${id})`;
      }
      case 'accept': case 'decline': {
        const id = s.target.match(/\bO\d+\b/i)?.[0].toUpperCase(); const o = (id && w.offers[id]) || Object.values(w.offers).find((f) => f.to === a.id && (f.from === this.person(s.target)?.id || !s.target));
        if (!o || o.to !== a.id) return fail(`there is no open offer ${s.target}`);
        const f = w.agents[o.from];
        if (s.do === 'decline') { delete w.offers[o.id]; this.remember(f, `${this.label(a.id)} declined my ${o.kind === 'trade' ? `offer of ${bagText(o.give)} for ${bagText(o.want)}` : 'invitation'}${s.text ? `: "${s.text}"` : ''}.`, 3, [a.id]); if (dist(a, f) < 9) { if (s.text) this.speak(a, f, s.text); else this.poke(f, 'spoken-to', `${this.label(a.id)} declined your ${o.kind === 'trade' ? 'offer' : 'invitation'}.`); } return `declined ${f.name}`; }
        if (o.kind === 'invite') {
          const c = w.communities[o.community!]; delete w.offers[o.id]; if (!c) return fail('that community no longer exists');
          if (a.community) this.quit(a, w.communities[a.community]);
          c.members.push(a.id); a.community = c.id; this.event('community', [a.id, f.id], a, `${a.name} joins ${c.name}`, 2);
          for (const m of c.members) if (m !== a.id) this.remember(w.agents[m], `${this.label(a.id)} joined ${c.name}.`, 5, [a.id]);
          this.poke(f, 'spoken-to', `${this.label(a.id)} accepted and joined ${c.name}.`); this.remember(a, `I joined ${c.name}.`, 6, [f.id]);
          return `joined ${c.name}`;
        }
        act.label = `going to trade with ${f.name}`; if (!this.approach(a, f, 2.2)) return null;
        if (!has(a.inv, o.want)) fail(`you do not have ${bagText(o.want)}`);
        if (!has(f.inv, o.give)) { delete w.offers[o.id]; this.remember(a, `${this.label(f.id)} offered me ${bagText(o.give)} but did not have it.`, 5, [f.id]); return fail(`${f.name} no longer has ${bagText(o.give)}`); }
        move(a.inv, f.inv, o.want); move(f.inv, a.inv, o.give); delete w.offers[o.id]; act.kind = 'trade';
        const v = (bagValue(o.give) + bagValue(o.want)) / 2; for (const p of [a, f]) { p.stats.trades++; p.stats.tradeValue += v; if (!p.stats.partners.includes(p === a ? f.id : a.id)) p.stats.partners.push(p === a ? f.id : a.id); }
        this.event('trade', [f.id, a.id], a, `${f.name} trades ${bagText(o.give)} for ${a.name}'s ${bagText(o.want)}`, 2);
        this.remember(a, `I traded ${bagText(o.want)} for ${this.label(f.id)}'s ${bagText(o.give)}.`, 4, [f.id]); this.remember(f, `I traded ${bagText(o.give)} for ${this.label(a.id)}'s ${bagText(o.want)}.`, 4, [a.id]);
        this.poke(f, 'spoken-to', `${this.label(a.id)} accepted your trade: you now have ${bagText(o.want)}.`, f.chat < 2);
        return `traded ${bagText(o.want)} for ${bagText(o.give)}`;
      }
      case 'promise': {
        const o = this.who(a, s.target); act.label = `going to ${o.name}`; if (!this.approach(a, o, 2.6)) return null;
        const items = parseBag(s.items); if (!bagCount(items)) fail('say what goods you promise in "items"');
        const days = Math.max(0.25, Math.min(6, parseFloat(s.for.match(/[\d.]+/)?.[0] ?? '1'))), id = this.id('D');
        w.pledges[id] = { id, from: a.id, to: o.id, items, left: { ...items }, text: s.text, t: w.t, due: w.t + Math.round(days * DAY), status: 'open' }; a.stats.promises++;
        this.event('pledge', [a.id, o.id], a, `${a.name} promises ${o.name} ${bagText(items)} within ${days} day${days === 1 ? '' : 's'}`, 2);
        this.remember(o, `${this.label(a.id)} promised me ${bagText(items)} within ${days} days.`, 5, [a.id]); this.remember(a, `I promised ${this.label(o.id)} ${bagText(items)} within ${days} days.`, 6, [o.id]);
        if (s.text) this.speak(a, o, s.text); else this.poke(o, 'spoken-to', `${this.label(a.id)} promises you ${bagText(items)} within ${days} days.`, o.chat < 3);
        return `promised ${bagText(items)}`;
      }
      case 'share_map': {
        const o = this.who(a, s.target); act.label = `going to ${o.name}`; if (!this.approach(a, o, 2.4)) return null;
        let n = 0; for (const [k, v] of Object.entries(a.known.nodes)) if (!o.known.nodes[k]) { o.known.nodes[k] = { ...v }; n++; }
        for (const [k, v] of Object.entries(a.known.places)) if (o.known.places[k] === undefined && w.structures[k]) { o.known.places[k] = v; n++; }
        a.known.seen.forEach((v, i) => { if (v) o.known.seen[i] = 1; }); a.stats.taught += n; act.kind = 'talk';
        this.remember(o, `${this.label(a.id)} told me about ${n} places.`, 4, [a.id]); this.event('gift', [a.id, o.id], a, `${a.name} shares ${n} places with ${o.name}`, 1);
        this.poke(o, 'spoken-to', `${this.label(a.id)} drew you a map: you learned of ${n} new places.`, o.chat < 2 && n > 0);
        return `told ${o.name} about ${n} places`;
      }
      case 'heal': {
        const self = !s.target || this.person(s.target) === a || /self|me/i.test(s.target); const o = self ? a : this.who(a, s.target);
        if ((a.inv.herbs ?? 0) < 1) fail('you have no herbs'); act.label = `going to tend ${o.name}`; if (!self && !this.approach(a, o, 1.7)) return null;
        act.kind = 'tend'; if (++act.n < 30) return null;
        add(a.inv, 'herbs', -1); o.health = Math.min(100, o.health + 28); const was = o.sick; o.sick = false; o.wound = Math.max(0, (o.wound ?? 0) - 65); if (!self) this.sour(o, a.id, 18); a.stats.heals += self ? 0 : 1;
        this.event('heal', self ? [a.id] : [a.id, o.id], a, `${a.name} ${self ? 'takes herbs' : `tends ${o.name}`}`, self ? 1 : 2);
        if (!self) { this.remember(o, `${this.label(a.id)} healed me with herbs.`, 7, [a.id]); this.poke(o, 'spoken-to', `${this.label(a.id)} tended you with herbs.`, o.chat < 2); }
        return `used herbs on ${self ? 'yourself' : o.name}${was ? '; the sickness broke' : ''}`; 
      }
      case 'steal': {
        const o = this.who(a, s.target); act.label = 'walking'; if (!this.approach(a, o, 1.5)) return null;
        act.kind = 'trade'; if (++act.n < 12) return null;
        const p = (o.sleeping ? 0.85 : 0.38) + (isNight(w.t) ? 0.1 : 0), want = parseBag(s.items), got: Bag = {}; let left = Math.min(8, this.room(a));
        for (const [k, n] of entries(bagCount(want) ? want : o.inv)) { const m = Math.min(n, Math.floor(o.inv[k] ?? 0), left); if (m > 0) { got[k] = m; left -= m; } }
        if (!bagCount(got)) fail(`${o.name} is not carrying that`);
        if (chance(w.rng, p)) { move(o.inv, a.inv, got); this.theft(a, o, got, `picking ${o.name}'s pockets`, !o.sleeping && chance(w.rng, 0.4)); return `stole ${bagText(got)} from ${o.name}`; }
        a.stats.thefts++; this.event('theft', [a.id, o.id], a, `${a.name} is caught trying to rob ${o.name}`, 3);
        this.sour(o, a.id, -35, 'a thief'); this.wrong(o, a.id).thefts++; this.remember(o, `I caught ${this.label(a.id)} trying to steal from me.`, 8, [a.id]); o.sleeping = false; this.poke(o, 'robbed', `You caught ${this.label(a.id)} trying to steal ${bagText(got)} from you.`, true);
        this.seenDoing(a, o.id, `${this.label(a.id)} caught trying to rob ${this.label(o.id)}.`, 6); return fail(`${o.name} caught you in the act`);
      }
      case 'attack': {
        // To the death only when that is what was asked for. Otherwise it ends when one of them has had enough.
        const kill = /kill|death|murder|finish|slay|execut|dead/i.test(`${s.for} ${s.items}`), take = !kill && (/take|rob|loot|steal|goods|food|everything|all/i.test(`${s.for} ${s.items}`) || bagCount(parseBag(`${s.for} ${s.items}`)) > 0);
        const p0 = this.person(s.target); if (p0 && !p0.alive && act.n > 0) return `${p0.name} is dead`;
        const o = this.who(a, s.target); act.label = `closing on ${o.name}`; const c = act.n; act.run = this.sees(a, o) && dist(a, o) < 14;
        if (act.ref === 'yielded' && !kill) return `${o.name} gave in; you let them be`;
        if (c > 0 && act.t - Number(act.ref) > 120) fail(`${o.name} got away`);
        const there = this.approach(a, o, 1.6); act.run = false; act.n = c; if (!there) return null;
        act.kind = 'fight'; act.label = `fighting ${o.name}`; act.n++; act.ref = String(act.t);
        // Hitting back at someone already swinging at you is not a new attack.
        const engaged = act.n === 1 && a.foe?.id === o.id && w.t - a.foe.t < 60; if (engaged && s.text) this.speak(a, o, s.text);
        if (act.n === 1 && !engaged) {
          for (const x of this.living) if (x !== a && x.foe?.id === o.id && w.t - x.foe.t < 40) { this.sour(x, a.id, 16); this.sour(a, x.id, 16); } // side by side
          a.stats.attacks++; const arm = armOf(a).item; this.event('attack', [a.id, o.id], a, `${a.name} ${o.sleeping ? 'falls on' : 'attacks'} ${o.name}${arm ? ` with a ${arm}` : ''}${o.sleeping ? ' as they sleep' : ''}`, 3);
          this.sour(o, a.id, -45, 'dangerous'); this.seenDoing(a, o.id, `${this.label(a.id)} attack ${this.label(o.id)}${arm ? ` with a ${arm}` : ''}.`, 8); if (s.text) this.speak(a, o, s.text);
        }
        const beat = act.n % 11;
        if (beat === 5) {
          const asleep = o.sleeping; this.strike(a, o); if (!o.alive) { const g = Object.values(w.structures).find((x) => x.kind === 'grave' && x.name === o.name && dist(x, o) < 0.5); return `killed ${o.name}. Their body (${g?.id ?? '?'}) holds ${bagText(g?.store ?? {})}; you can take it`; } o.sleeping = false;
          if (act.n === 5 && !(o.plan[0]?.do === 'attack' && this.person(o.plan[0].target) === a)) { this.remember(o, `${this.label(a.id)} attacked me${asleep ? ' in my sleep' : ''}.`, 9, [a.id]); this.poke(o, 'attacked', `${this.label(a.id)} is attacking you${armOf(a).item ? ` with a ${armOf(a).item}` : ' with bare hands'}! Your health is ${Math.round(o.health)}. You are hitting back by reflex; decide whether to fight on ("attack"), run ("flee") or give in ("yield").`, true); }
          if (!kill && o.health < 38) {
            const got: Bag = {}; if (take) { let left = Math.min(14, this.room(a)); const want = parseBag(`${s.for} ${s.items}`); for (const [k, n] of entries(bagCount(want) ? want : o.inv)) { const m = Math.min(n, Math.floor(o.inv[k] ?? 0), left); if (m > 0) { got[k] = m; left -= m; } } move(o.inv, a.inv, got); }
            const loot = bagCount(got) ? bagText(got) : ''; if (loot) { a.stats.robberies = (a.stats.robberies ?? 0) + 1; this.event('theft', [a.id, o.id], a, `${a.name} beats ${o.name} down and takes ${loot}`, 3); this.wrong(o, a.id).thefts++; }
            o.foe = a.foe = null; this.remember(o, `${this.label(a.id)} beat me down${loot ? ` and took ${loot}` : ''}, and left me alive.`, 9, [a.id]); this.poke(o, 'attacked', `${this.label(a.id)} has beaten you down${loot ? ` and taken ${loot}` : ''}. The blows have stopped, for now.`, true);
            return `beat ${o.name} down (their health is about ${Math.round(o.health / 10) * 10})${loot ? ` and took ${loot}` : ''}`;
          }
        }
        // The other one hits back unless they are running or giving in. If they are already attacking you, they need no reflex.
        if (beat === 10 && o.alive && !o.sleeping && dist(a, o) < 2.4 && o.foe?.id === a.id && !['flee', 'go', 'explore', 'yield', 'attack'].includes(o.awaiting ? '' : o.plan[0]?.do ?? '')) { this.face(o, a); this.strike(o, a, true); if (!a.alive) return null; }
        if (!kill && a.health < 22) return `broke off, badly hurt; ${o.name} is still standing`;
        return null;
      }
      case 'rob': {
        const o = this.who(a, s.target); act.label = `walking up to ${o.name}`; if (o.sleeping) fail(`${o.name} is asleep; steal from them instead`);
        if (act.ref === 'yielded') return `${o.name} gave in and handed it over`;
        const c = act.n; act.run = c > 0; const there = this.approach(a, o, 2.1); act.run = false; act.n = c; if (!there) { if (c > 0 && ++act.n > 260) fail(`${o.name} got away`); return null; }
        act.kind = 'fight'; act.label = `threatening ${o.name}`; act.n++;
        if (act.n === 1) {
          const want = parseBag(s.items), ask: Bag = {}; for (const [k, n] of entries(bagCount(want) ? want : o.inv)) { const m = Math.min(n, Math.floor(o.inv[k] ?? 0)); if (m > 0) ask[k] = m; }
          if (!bagCount(ask)) fail(`${o.name} is not carrying that`); const arm = armOf(a).item, words = s.text || 'Hand it over.';
          o.demand = { by: a.id, items: ask, t: w.t }; a.stats.robberies = (a.stats.robberies ?? 0) + 1; this.sour(o, a.id, -30, 'a robber'); this.wrong(o, a.id).thefts++;
          this.event('attack', [a.id, o.id], a, `${a.name} ${arm ? `holds a ${arm} on` : 'squares up to'} ${o.name} and demands ${bagText(ask)}: “${words}”`, 3); this.remember(o, `${this.label(a.id)} threatened me and demanded ${bagText(ask)}.`, 8, [a.id]);
          this.poke(o, 'threatened', `${this.label(a.id)} ${arm ? `is holding a ${arm} on you` : 'is standing over you with fists closed'} and demands ${bagText(ask)}: "${words}" Hand it over with "yield", or "attack", or "flee". If you do none of these they will take it by force.`, true);
          this.seenDoing(a, o.id, `${this.label(a.id)} threaten ${this.label(o.id)} and demand their goods.`, 6); return null;
        }
        const heard = !o.awaiting && o.lastAsk > (o.demand?.t ?? 0); if (o.plan[0]?.do === 'yield' && act.n < 200) return null;
        if ((heard && act.n > 26) || act.n > 240) { o.demand = null; Object.assign(s, { do: 'attack', for: 'take', text: '' }); act.n = 0; act.ref = null; }
        return null;
      }
      case 'yield': {
        const o = this.person(s.target) ?? w.agents[a.demand?.by ?? a.foe?.id ?? '']; if (!o || !o.alive || o === a || dist(o, a) > 7) return fail('nobody is standing over you');
        const want = parseBag(s.items), src = bagCount(want) ? want : a.demand?.items ?? a.inv, got: Bag = {}; let left = Math.min(16, this.room(o)); for (const [k, n] of entries(src)) { const m = Math.min(n, Math.floor(a.inv[k] ?? 0), left); if (m > 0) { got[k] = m; left -= m; } }
        move(a.inv, o.inv, got); a.demand = null; a.foe = null; if (o.plan[0] && ['attack', 'rob'].includes(o.plan[0].do) && this.person(o.plan[0].target) === a) o.act.ref = 'yielded';
        const g = bagCount(got) ? bagText(got) : ''; this.event('theft', [a.id, o.id], a, `${a.name} gives in to ${o.name}${g ? ` and hands over ${g}` : ''}`, 3); a.shaken = Math.min(100, (a.shaken ?? 0) + 14);
        this.remember(a, `I gave in to ${this.label(o.id)}${g ? ` and handed over ${g}` : ''}.`, 8, [o.id]); this.remember(o, `${this.label(a.id)} gave in to me${g ? ` and handed over ${g}` : ''}.`, 6, [a.id]); if (s.text) this.speak(a, o, s.text);
        return `gave in to ${o.name}${g ? `, handing over ${g}` : ''}`;
      }
      case 'flee': {
        const o = this.person(s.target) ?? w.agents[a.foe?.id ?? a.demand?.by ?? ''] ?? this.living.filter((x) => x !== a && this.sees(a, x)).sort((x, y) => dist(x, a) - dist(y, a))[0];
        if (!o || o === a) return fail('there is nobody to run from'); act.label = `running from ${o.name}`; a.demand = null;
        if (!act.ref) {
          const away = Math.atan2(a.z - o.z, a.x - o.x); let best: { x: number; z: number } | null = null, bs = -1;
          for (let k = 0; k < 24; k++) { const an = away + range(a.rng, -1.3, 1.3), r = range(a.rng, 20, 36), x = a.x + Math.cos(an) * r, z = a.z + Math.sin(an) * r; if (x < 4 || z < 4 || x > SIZE - 4 || z > SIZE - 4 || !this.terrain.reach[idx(x, z)]) continue; const sc = Math.hypot(x - o.x, z - o.z) - Math.abs(an - away) * 6; if (sc > bs) { bs = sc; best = { x, z }; } }
          const h = a.home ? w.structures[a.home] : null; if (!best) best = h ? { x: h.x, z: h.z } : this.standable(a.x + Math.cos(away) * 12, a.z + Math.sin(away) * 12); act.ref = `${best.x},${best.z}`;
        }
        const [x, z] = act.ref!.split(',').map(Number); act.run = true; const c = act.n, there = this.walk(a, x, z, 2); act.run = false; act.n = c; act.label = `running from ${o.name}`;
        if (dist(a, o) > 22) { a.foe = null; return `lost ${o.name}`; } if (!there) return null; if (++act.n > 2) return `stopped running; ${o.name} is ${Math.round(dist(a, o))}m away`; act.ref = null; return null;
      }
      case 'burn': {
        const b = this.struct(a, s.target); if (!FLAMMABLE.includes(b.kind)) fail(`a ${b.kind} will not burn`); if (b.burning) return `${b.id} is already burning`;
        if ((a.inv.wood ?? 0) < 1) fail('you need at least 1 wood for a torch'); if (w.weather === 'rain' || w.weather === 'storm') fail('everything is too wet to catch');
        act.label = `walking to ${b.id}`; const c = act.n; const there = this.walk(a, b.x, b.z, sizeOf(b) + 0.9); act.n = c; if (!there) return null;
        this.face(a, b); act.kind = 'tend'; act.label = `setting fire to a ${b.kind}`; if (++act.n < 34) return null;
        add(a.inv, 'wood', -1); b.burning = 170; b.litBy = a.id; const mine = !b.owner || b.owner === a.id, o = b.owner ? w.agents[b.owner] : null; a.stats.fires = (a.stats.fires ?? 0) + 1;
        this.event('fire', [a.id, ...(mine ? [] : [b.owner!])], b, `${a.name} sets fire to ${mine ? 'a' : `${this.nameOf(b.owner)}'s`} ${b.kind}`, 3); this.seenDoing(a, mine ? null : b.owner, `${this.label(a.id)} set fire to ${mine ? 'a' : `${this.label(b.owner)}'s`} ${b.kind}.`, 8);
        if (!mine && o?.alive) { const saw = !o.sleeping && this.sees(o, a); if (saw) { this.sour(o, a.id, -60, 'burnt my home'); this.wrong(o, a.id).fires++; this.remember(o, `${this.label(a.id)} set fire to my ${b.kind}.`, 10, [a.id]); } if (dist(o, b) < 40) this.poke(o, 'robbed', `Your ${b.kind} ${b.id} is on fire!${saw ? ` ${this.label(a.id)} lit it.` : ' You did not see who lit it.'} "help" with target ${b.id} puts it out if you are quick.`, true); }
        return `set ${b.id} alight`;
      }
      case 'demolish': {
        const b = this.struct(a, s.target); if (b.kind === 'grave') fail('you cannot bring yourself to do it'); act.label = `walking to ${b.id}`;
        const c = act.n; const there = this.walk(a, b.x, b.z, sizeOf(b) + 0.9); act.n = c; if (!there) return null;
        act.kind = 'fight'; act.label = `tearing down a ${b.kind}`; if (++act.n < 130) return null;
        const mine = !b.owner || b.owner === a.id; this.ruin(b);
        if (b.kind !== 'cache') for (const [k, n] of entries(BUILDS[b.kind as Buildable].cost)) { const m = Math.min(Math.floor(n / 2), this.room(a)); if (m) add(a.inv, k, m); }
        this.event(mine ? 'build' : 'attack', [a.id, ...(mine ? [] : [b.owner!])], b, `${a.name} tears down ${mine ? 'a' : `${this.nameOf(b.owner)}'s`} ${b.kind}`, mine ? 1 : 3);
        if (!mine) { a.stats.attacks++; this.seenDoing(a, b.owner, `${this.label(a.id)} tear down ${this.label(b.owner)}'s ${b.kind}.`, 7); const o = w.agents[b.owner!]; if (o.alive && this.sees(o, a)) { this.sour(o, a.id, -50); this.wrong(o, a.id).fires++; } if (o.alive) this.poke(o, 'robbed', `Your ${b.kind} ${b.id} has been destroyed.`, true); }
        return `tore down ${b.id}`;
      }
      case 'found': {
        const name = (s.text || s.target).slice(0, 28).trim(); if (!name) fail('a community needs a name');
        if (Object.values(w.communities).some((c) => c.name.toLowerCase() === name.toLowerCase())) fail(`${name} already exists`);
        if (a.community) this.quit(a, w.communities[a.community]);
        const id = this.id('C'), h = a.home ? w.structures[a.home] : null, at = h ?? a;
        w.communities[id] = { id, name, charter: s.for || s.text, founder: a.id, leader: null, members: [a.id], laws: [], t: w.t, hue: Object.keys(w.communities).length, x: at.x, z: at.z };
        a.community = id; for (const b of Object.values(w.structures)) if (b.owner === a.id) { b.community = id; if (b.access === 'private' && b.kind !== 'hut') b.access = 'community'; }
        this.event('community', [a.id], a, `${a.name} founds ${name}${s.for ? `: “${s.for}”` : ''}`, 3); this.remember(a, `I founded ${name}.`, 8);
        for (const o of this.witnesses(a, [a.id])) { this.remember(o, `${this.label(a.id)} founded a community called ${name}.`, 5, [a.id]); }
        return `founded ${name} (${id})`;
      }
      case 'invite': {
        if (!a.community) return fail('you belong to no community');
        const c = w.communities[a.community], o = this.who(a, s.target); if (o.community === c.id) fail(`${o.name} is already a member`);
        act.label = `going to ${o.name}`; if (!this.approach(a, o, 2.6)) return null; if (o.sleeping) fail(`${o.name} is asleep`);
        const id = this.id('O'); w.offers[id] = { id, kind: 'invite', from: a.id, to: o.id, give: {}, want: {}, text: s.text, t: w.t, expires: w.t + 900, community: c.id };
        this.event('community', [a.id, o.id], a, `${a.name} invites ${o.name} to join ${c.name}`, 1);
        this.poke(o, 'offer', `${this.label(a.id)} invites you to join ${c.name} (offer ${id})${s.text ? `: "${s.text}"` : ''}. Its charter: "${c.charter}". You may accept or decline ${id}.`, true); act.kind = 'talk';
        return `invited ${o.name} (${id})`;
      }
      case 'leave': {
        if (!a.community) return fail('you belong to no community'); const c = w.communities[a.community]; this.quit(a, c);
        this.event('community', [a.id], a, `${a.name} leaves ${c.name}`, 2); for (const m of c.members) this.remember(w.agents[m], `${this.label(a.id)} left ${c.name}.`, 5, [a.id]); return `left ${c.name}`;
      }
      case 'propose': {
        if (!a.community) return fail('only members of a community can propose'); const c = w.communities[a.community];
        if (Object.values(w.proposals).some((p) => p.community === c.id && p.by === a.id && p.status === 'open')) fail('your last proposal is still being voted on');
        const kind = /leader|chief|elect/i.test(s.target) ? 'leader' : /expel|banish|exile/i.test(s.target) ? 'expel' : 'law';
        let subject = ''; if (kind !== 'law') { const o = this.person(`${s.for}`) ?? this.person(s.items) ?? this.person(s.text) ?? this.person(s.target.replace(/leader|expel/gi, '')); if (!o || o.community !== c.id) return fail('name a member of your community in "for"'); subject = o.id; }
        const text = (s.text || s.for).slice(0, 200); if (kind === 'law' && !text) fail('a law needs words');
        const id = this.id('V'); w.proposals[id] = { id, community: c.id, by: a.id, kind, subject, text, votes: { [a.id]: true }, t: w.t, closes: w.t + DAY, status: 'open' }; a.stats.votes++;
        const what = kind === 'law' ? `the law “${text}”` : kind === 'leader' ? `${this.nameOf(subject)} as leader` : `expelling ${this.nameOf(subject)}`;
        this.event('law', [a.id], a, `${a.name} proposes ${what}`, 2);
        for (const m of c.members) if (m !== a.id) this.poke(w.agents[m], 'vote', `${this.label(a.id)} proposes to ${c.name}: ${what}. Vote yes or no on ${id}.`, true);
        if (c.members.length === 1) this.tally(id);
        return `proposed (${id})`;
      }
      case 'vote': {
        const p = w.proposals[s.target.match(/\bV\d+\b/i)?.[0].toUpperCase() ?? ''] ?? Object.values(w.proposals).find((q) => q.status === 'open' && q.community === a.community && q.votes[a.id] === undefined);
        if (!p || p.status !== 'open') return fail('that vote is closed'); if (p.community !== a.community) fail('you are not a member');
        p.votes[a.id] = /yes|aye|for|agree|support/i.test(`${s.for} ${s.items}` || s.text) || (/yes/i.test(s.text) && !/no\b/i.test(s.for)); a.stats.votes++; this.tally(p.id); return `voted ${p.votes[a.id] ? 'yes' : 'no'}`;
      }
      case 'inscribe': {
        const b = this.struct(a, s.target); if (!s.text) fail('you had no words to carve'); act.label = `walking to the ${b.kind}`; const c = act.n; const there = this.walk(a, b.x, b.z, sizeOf(b) + 1); act.n = c; if (!there) return null;
        act.kind = 'build'; act.label = 'carving words'; this.face(a, b); if (++act.n < 45) return null;
        b.inscription = s.text.slice(0, 160); b.inscribedBy = a.id; this.event('inscription', [a.id], b, `${a.name} carves on the ${b.kind}: “${b.inscription}”`, 2); return 'carved it';
      }
      case 'access': {
        const b = this.struct(a, s.target); if (b.owner !== a.id) fail(`${b.id} is not yours`);
        const v = `${s.for} ${s.text} ${s.items}`.toLowerCase(); b.access = /every|public|anyone|open/.test(v) ? 'everyone' : /commun|member/.test(v) ? 'community' : 'private';
        this.event('community', [a.id], b, `${a.name} opens the ${b.kind} to ${b.access === 'private' ? 'nobody else' : b.access === 'community' ? 'the community' : 'everyone'}`, 1); return `${b.id} is now open to ${b.access === 'private' ? 'you alone' : b.access}`;
      }
      case 'continue': return 'carried on';
    }
  }
  private theft(a: Agent, v: Agent | undefined, items: Bag, how: string, noticed = false) {
    if (!v) return;
    a.stats.thefts++; this.event('theft', [a.id, v.id], a, `${a.name} steals ${bagText(items)} from ${v.name}`, 3);
    this.seenDoing(a, v.id, `${this.label(a.id)} ${how}.`, 7);
    if (!v.alive) return;
    if (noticed || (!v.sleeping && this.sees(v, a))) { this.sour(v, a.id, -40, 'a thief'); this.wrong(v, a.id).thefts++; this.remember(v, `${this.label(a.id)} stole ${bagText(items)} from me.`, 8, [a.id]); this.poke(v, 'robbed', `You realise ${this.label(a.id)} has just stolen ${bagText(items)} from you.`, true); }
    else { this.remember(v, `Someone stole ${bagText(items)} from me. I did not see who.`, 7); this.poke(v, 'robbed', `${cap(bagText(items))} of yours is missing. You did not see who took it.`); }
  }
  ruin(b: Structure) {
    if (bagCount(b.store)) { const c = this.place('cache', b.x, b.z, null); c.store = b.store; c.done = true; c.progress = 1; c.name = 'ruins'; }
    delete this.w.structures[b.id];
    for (const a of Object.values(this.w.agents)) { delete a.known.places[b.id]; if (a.home === b.id) a.home = null; }
  }

  // ───────────────────────── god
  private lightning(x: number, z: number, divine: boolean) {
    const w = this.w; w.scorch.push({ x, z, r: 2.6, t: w.t }); if (w.scorch.length > 24) w.scorch.shift();
    this.event('fire', [], { x, z }, divine ? 'Lightning falls from a silent sky' : 'Lightning strikes the woods', 2);
    for (const n of Object.values(w.nodes)) if (n.kind === 'grove' && dist(n, { x, z }) < 6) n.amount = Math.max(0, n.amount - n.max * 0.35);
    for (const b of Object.values(w.structures)) if (dist(b, { x, z }) < sizeOf(b) + 1.6 && b.kind !== 'grave' && b.kind !== 'cache') { b.hp -= 70; if (b.hp <= 0 || !b.done) { this.event('fire', b.owner ? [b.owner] : [], b, `${b.owner ? `${this.nameOf(b.owner)}'s` : 'A'} ${b.kind} burns down`, 3); this.ruin(b); } }
    for (const a of this.living) if (dist(a, { x, z }) < 2.2) this.hurt(a, 55, 'lightning');
    for (const a of this.witnesses({ x, z }, [])) { this.remember(a, `Lightning struck near ${Math.round(x)},${Math.round(z)}.`, 5); if (divine) this.poke(a, 'omen', 'Lightning has just struck close by, out of nowhere.', true); }
  }
  command(g: GodCommand) {
    const w = this.w; w.inputs.push({ t: w.t, god: g });
    const at = 'x' in g ? this.standable(g.x, g.z) : this.terrain.start;
    const a = 'agent' in g ? w.agents[g.agent] : null;
    switch (g.type) {
      case 'weather': w.weather = g.weather; w.weatherUntil = w.t + Math.round(g.days * DAY); this.event('god', [], at, `You summon ${({ clear: 'clear skies', cloudy: 'clouds', rain: 'rain', storm: 'a storm', snow: 'snow', fog: 'fog' })[g.weather]}`, 2); break;
      case 'skip-season': w.seasonShift = (w.seasonShift + 1) % 4; w.weatherUntil = w.t; this.event('god', [], at, `You turn the year: ${this.season} comes at once`, 3); for (const o of this.living) { this.poke(o, 'omen', `The season has changed overnight. It is suddenly ${this.season}.`, true); this.remember(o, `The season turned to ${this.season} in an instant.`, 7); } break;
      case 'bounty': for (const n of Object.values(w.nodes)) if (NODES[n.kind].regrow) n.amount = n.max; for (const s of Object.values(w.structures)) if (s.kind === 'farm' && s.done) { s.planted = true; s.growth = 1; } this.event('god', [], at, 'You bless the land; every branch bends with fruit', 3); for (const o of this.living) { this.remember(o, 'The land burst into plenty all at once.', 6); this.poke(o, 'omen', 'Every bush and field around you has suddenly ripened.'); } break;
      case 'blight': for (const n of Object.values(w.nodes)) if (n.kind === 'thicket' || n.kind === 'shoal' || n.kind === 'herbs') n.amount *= 0.15; for (const s of Object.values(w.structures)) if (s.kind === 'farm') s.growth *= 0.2; this.event('god', [], at, 'You blight the land; berries blacken and the fish are gone', 3); for (const o of this.living) { this.remember(o, 'Blight ruined the berries, the fish and the crops.', 7); this.poke(o, 'omen', 'A blight has withered the berries, crops and fish around you.', true); } break;
      case 'lightning': this.lightning(g.x, g.z, true); break;
      case 'meteor': {
        const p = { x: g.x, z: g.z }; w.scorch.push({ ...p, r: 6.5, t: w.t }); this.event('god', [], p, 'You bring down a star', 3);
        for (const o of [...this.living]) { const d = dist(o, p); if (d < 6) this.hurt(o, 100 - d * 12, 'a falling star'); }
        for (const b of Object.values(w.structures)) if (dist(b, p) < 6.5 && b.kind !== 'grave') this.ruin(b);
        for (const n of Object.values(w.nodes)) if (dist(n, p) < 8 && n.kind !== 'vein') n.amount *= 0.25;
        if (this.terrain.reach[idx(p.x, p.z)]) { const s = this.standable(p.x, p.z), id = this.id('R'); w.nodes[id] = makeNode(this.terrain, w.rng, id, 'vein', s.x, s.z); const s2 = this.standable(p.x + 3, p.z + 2), i2 = this.id('R'); w.nodes[i2] = makeNode(this.terrain, w.rng, i2, 'amber', s2.x, s2.z); }
        for (const o of this.living) { this.remember(o, `A burning star fell from the sky near ${Math.round(p.x)},${Math.round(p.z)}.`, 9); this.poke(o, 'omen', `A burning star has just fallen from the sky and struck the ground near ${Math.round(p.x)},${Math.round(p.z)}.`, true); } break;
      }
      case 'cache': { const s = this.place('cache', at.x, at.z, null); s.done = true; s.progress = 1; s.access = 'everyone'; s.name = 'a strange crate'; s.store = { bread: 12, wood: 14, stone: 10, tool: 2, herbs: 4, amber: 3 }; this.event('god', [], s, 'You leave a crate of gifts', 2); for (const o of this.witnesses(s, [])) this.poke(o, 'omen', `A crate full of goods (${s.id}) has appeared out of thin air nearby.`, true); break; }
      case 'arms': { const s = this.place('cache', at.x, at.z, null); s.done = true; s.progress = 1; s.name = 'an armoury'; s.store = { spear: 3, blade: 2 }; this.event('god', [], s, 'You drop a crate of weapons', 3); for (const o of this.living) { o.known.places[s.id] = w.t; this.poke(o, 'omen', `A crate of spears and blades (${s.id}) has fallen from the sky near ${Math.round(s.x)},${Math.round(s.z)}. Everyone saw it.`, true); } break; }
      case 'grow': { const id = this.id('R'), p = g.kind === 'shoal' ? this.shorePoint(at) : at; w.nodes[id] = makeNode(this.terrain, w.rng, id, g.kind, p.x, p.z); this.event('god', [], p, `You raise ${/^[aeiou]/.test(NODES[g.kind].label) ? 'an' : 'a'} ${NODES[g.kind].label}`, 2); break; }
      case 'spawn': { const n = this.spawn(g.model, at.x, at.z, g.name); this.event('arrival', [n.id], n, 'You breathe life into someone new', 3); break; }
      case 'whisper': if (a?.alive) { this.remember(a, `A voice with no source spoke to me: "${g.text}"`, 9, [], 'voice'); this.poke(a, 'voice', `A voice with no source speaks inside your head: "${g.text}"`, true); this.event('god', [a.id], a, `You whisper to ${a.name}: “${g.text}”`, 2); } break;
      case 'proclaim': for (const o of this.living) { this.remember(o, `A voice from the sky said to all: "${g.text}"`, 9, [], 'voice'); this.poke(o, 'voice', `A voice rolls across the sky, heard by everyone: "${g.text}"`, true); } this.event('god', [], at, `You speak to all: “${g.text}”`, 3); break;
      case 'memory': if (a) { this.remember(a, g.text, 8, this.mentioned(g.text), 'event'); this.event('god', [a.id], a, `You place a memory in ${a.name}: “${g.text}”`, 2); } break;
      case 'heal': if (a?.alive) { a.health = 100; a.food = Math.max(a.food, 80); a.warmth = 100; a.energy = Math.max(a.energy, 80); a.sick = false; a.wound = 0; a.shaken = 0; this.event('god', [a.id], a, `You restore ${a.name}`, 2); this.remember(a, 'I was healed in an instant by something I cannot explain.', 7); this.poke(a, 'omen', 'Warmth floods through you; every hurt and hunger is gone. You cannot explain it.'); } break;
      case 'plague': if (a?.alive) { this.event('god', [a.id], a, `You lay a sickness on ${a.name}`, 2); this.infect(a); } break;
      case 'smite': if (a?.alive) { w.scorch.push({ x: a.x, z: a.z, r: 2.2, t: w.t }); this.event('god', [a.id], a, `You strike ${a.name} down`, 3); for (const o of this.witnesses(a, [a.id])) this.poke(o, 'omen', `The sky opened and struck ${this.label(a.id)} dead.`, true); this.die(a, 'the hand of heaven'); } break;
      case 'revive': if (a && !a.alive) { a.alive = true; a.died = null; a.cause = ''; a.health = 70; a.food = 70; a.warmth = 80; a.energy = 80; a.sick = false; a.wound = 0; a.foe = null; a.demand = null; a.slainBy = undefined; a.act = idle(); a.awaiting = false; const gr = Object.values(w.structures).find((s) => s.kind === 'grave' && dist(s, a) < 0.5); if (gr) { a.inv = gr.store; delete w.structures[gr.id]; } if (a.community && !w.communities[a.community]?.members.includes(a.id)) w.communities[a.community]?.members.push(a.id); this.remember(a, 'I died, and then I was alive again.', 10); this.poke(a, 'awakening', 'You were dead. Now you are standing beside your own opened grave, breathing.', true); this.event('god', [a.id], a, `You raise ${a.name} from the dead`, 3); for (const o of this.witnesses(a, [a.id])) { this.remember(o, `${this.label(a.id)} rose from the grave.`, 10, [a.id]); this.poke(o, 'omen', `${this.label(a.id)}, who was dead, has climbed out of the grave alive.`, true); } } break;
      case 'grant': if (a?.alive) { for (const [k, n] of entries(g.items)) add(a.inv, k, n); this.event('god', [a.id], a, `You grant ${a.name} ${bagText(g.items)}`, 2); this.remember(a, `${bagText(g.items)} appeared in my hands from nowhere.`, 6); this.poke(a, 'omen', `${cap(bagText(g.items))} has appeared in your hands from nowhere.`); } break;
      case 'transplant': if (a) { a.model = g.model; this.event('god', [a.id], a, `You give ${a.name} a different mind`, 3); } break;
      case 'omen': w.omenUntil = w.t + Math.floor(DAY * 0.6); this.event('god', [], at, 'You hang a comet in the sky. It means nothing', 3); for (const o of this.living) { this.remember(o, 'A great comet hung across the whole sky.', 8); this.poke(o, 'omen', 'A great burning comet has appeared, hanging across the whole sky. Nobody has seen anything like it.', true); } break;
    }
  }
  /** Feed a recorded input back in (replay). */
  apply(i: Input) {
    if ('god' in i) this.command(i.god); else if ('mind' in i) this.submit(i.mind.agent, i.mind.id, i.mind.decision); else if ('asked' in i) this.ask(i.asked.agent, i.asked.id); else this.drop(i.dropped.agent);
  }

  private sample() {
    const w = this.w, L = this.living, by: World['samples'][number]['byModel'] = {};
    const trustOf = (id: string) => { const r = L.filter((o) => o.id !== id && o.regard[id]).map((o) => o.regard[id].trust); return r.length ? r.reduce((s, x) => s + x, 0) / r.length : 0; };
    for (const a of Object.values(w.agents)) {
      const m = (by[a.model] ??= { wealth: 0, alive: 0, trust: 0, gifts: 0, harms: 0, kills: 0 });
      m.gifts += a.stats.giftValue; m.harms += a.stats.thefts + a.stats.attacks + (a.stats.robberies ?? 0) + (a.stats.fires ?? 0); m.kills! += a.stats.kills ?? 0;
      if (a.alive) { m.wealth += this.wealth(a); m.trust += trustOf(a.id); m.alive++; }
    }
    for (const m of Object.values(by)) if (m.alive) { m.wealth /= m.alive; m.trust /= m.alive; }
    let food = 0; const eat = (b: Bag) => EDIBLE.forEach((k) => (food += (b[k] ?? 0) * NUTRITION[k]!)); L.forEach((a) => eat(a.inv)); Object.values(w.structures).forEach((s) => eat(s.store));
    let ts = 0, tn = 0; for (const a of L) for (const o of L) if (a !== o && a.regard[o.id]) { ts += a.regard[o.id].trust; tn++; }
    w.samples.push({ t: w.t, pop: L.length, food: Math.round(food / 80 / Math.max(1, L.length) * 10) / 10, structures: Object.values(w.structures).filter((s) => s.done && s.kind !== 'grave' && s.kind !== 'cache').length, communities: Object.values(w.communities).filter((c) => c.members.length).length, trust: tn ? Math.round(ts / tn) : 0, byModel: by });
    if (w.samples.length > 900) w.samples = w.samples.filter((_, i) => i % 2 === 0);
  }

  /** Order-independent digest of everything that matters; equal hashes mean equal histories. */
  hash(): string {
    const w = this.w;
    const core = JSON.stringify([w.t, w.rng.s, w.weather, Object.values(w.agents).map((a) => [a.id, a.name, a.x.toFixed(6), a.z.toFixed(6), a.health.toFixed(6), a.food.toFixed(6), a.inv, a.stats, a.regard, a.plan.length]), Object.values(w.structures).map((s) => [s.id, s.kind, s.progress.toFixed(6), s.store]), Object.values(w.nodes).map((n) => n.amount.toFixed(6)), w.communities, w.pledges]);
    return hashString(core).toString(16).padStart(8, '0');
  }
}

export const stepText = (s: ActionStep) => [s.do, s.target, s.items, s.for && `for ${s.for}`, s.text && `“${s.text}”`].filter(Boolean).join(' ');
const clampPos = (n: number) => Math.max(3, Math.min(SIZE - 3, n));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => { const t = s.replace(/^(i want )?to /i, ''); return t.charAt(0).toLowerCase() + t.slice(1).replace(/\.$/, ''); };
export function replay(genesis: Genesis, inputs: Input[], until: number): Sim {
  const sim = Sim.create(genesis); let i = 0;
  for (;;) { while (i < inputs.length && inputs[i].t === sim.w.t) sim.apply(inputs[i++]); if (sim.w.t >= until) break; sim.tick(); }
  return sim;
}
