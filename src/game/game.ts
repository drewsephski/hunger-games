import { Sim, replay, type StepOutcome } from '@/sim/engine';
import { observe, renderObservation } from '@/sim/observe';
import { DAY, DAYS_PER_SEASON, SEASONS, TPS, dayOf } from '@/sim/config';
import type { Genesis, GodCommand, Input, World, WorldEvent } from '@/sim/types';
import type { MindDecision } from '@/sim/protocol';
import { isOffline, offlineMind } from '@/minds/offline';
import { estimateCall, type ModelInfo } from '@/minds/models';
import { DAWN_TICK, writePage, type Page } from './saga';
import { ask, blankRecord, settle, type Prophecy, type Record_ } from './prophecy';
import { kvDel, kvGet, kvSet } from './storage';

export interface Usage { input: number; output: number; cached: number; reasoning: number }
export interface DecisionRecord {
  id: string; agent: string; name: string; model: string; t: number; why: string; observation: string;
  status: 'thinking' | 'ok' | 'failed'; decision: MindDecision | null; fallback: boolean; repaired: boolean;
  error: string; raw: string; latency: number; usage: Usage; cost: number; outcomes: StepOutcome[]; at: number;
}
export interface Ops { calls: number; ok: number; failed: number; repaired: number; fallbacks: number; latencies: number[]; input: number; output: number; cached: number; reasoning: number; cost: number }
export interface TimelineMeta { id: string; name: string; parent: string | null; forkT: number; created: number; seed: string; world: string; models: string[]; note: string; checkpoints: number[]; t: number; pop: number }
export interface Settings { budget: number; concurrency: number; effort: 'none' | 'low' | 'medium' | 'high'; pace: 'flow' | 'fair'; minGap: number }
export interface Notice { id: number; tone: 'info' | 'warn'; text: string; action?: 'budget' }

const blankOps = (): Ops => ({ calls: 0, ok: 0, failed: 0, repaired: 0, fallbacks: 0, latencies: [], input: 0, output: 0, cached: 0, reasoning: 0, cost: 0 });
const THINK_TICKS = 40;
export const DEFAULTS: Settings = { budget: 0.5, concurrency: 6, effort: 'none', pace: 'flow', minGap: 0 };
interface Pending { agent: string; id: string; due: number; ready: null | (() => void); model: string; abort: AbortController; hold: number }
interface SaveBlob { meta: TimelineMeta; world: World; decisions: DecisionRecord[]; ops: Record<string, Ops>; settings: Settings; pages?: Page[]; prophecies?: Prophecy[]; score?: Record_ }

/** Owns the running world: clock, mind scheduling, budget, timelines. Framework-free; React subscribes to `version`. */
export class Game {
  sim: Sim | null = null;
  speed = 1; paused = false; autopilot = false;
  settings: Settings = { ...DEFAULTS };
  decisions: DecisionRecord[] = [];
  ops: Record<string, Ops> = {};
  meta: TimelineMeta | null = null;
  timelines: TimelineMeta[] = [];
  notices: Notice[] = [];
  catalogue: ModelInfo[] = [];
  accessCode = '';
  /** who the clock is waiting for in fair mode */
  waitingOn: string | null = null;
  /** racing towards the next turning point: where the search began */
  skip: { t: number; id: number } | null = null;
  /** the event that ended the last skip */
  arrived: WorldEvent | null = null;
  /** history, one page a day; the newest is what the morning recap shows */
  pages: Page[] = []; recap: Page | null = null;
  prophecies: Prophecy[] = []; score: Record_ = blankRecord();
  /** the latest private thought of each person, for the bubbles over their heads */
  thoughts = new Map<string, { text: string; at: number }>();
  alpha = 0;
  version = 0;
  private listeners = new Set<() => void>();
  private pending = new Map<string, Pending>();
  private fails = new Map<string, number>();
  private cool = new Map<string, number>();
  private acc = 0; private lastEmit = 0; private seq = 0; private lastSave = 0; private dirty = false;
  private index = new Map<string, DecisionRecord>();

  subscribe = (f: () => void) => { this.listeners.add(f); return () => this.listeners.delete(f); };
  getVersion = () => this.version;
  emit() { this.version++; this.lastEmit = performance.now(); for (const f of this.listeners) f(); }

  get spent() { return Object.values(this.ops).reduce((s, o) => s + o.cost, 0); }
  get held() { let s = 0; for (const p of this.pending.values()) s += p.hold; return s; }
  get inflight() { return this.pending.size; }
  notify(text: string, tone: Notice['tone'] = 'info', action?: Notice['action']) {
    if (this.notices.some((n) => n.text === text)) return;
    const n = { id: ++this.seq, tone, text, action }; this.notices = [...this.notices.slice(-2), n];
    if (!action) setTimeout(() => this.dismiss(n.id), 6500); this.emit();
  }
  dismiss(id: number) { this.notices = this.notices.filter((n) => n.id !== id); this.emit(); }

  // ── lifecycle
  async begin(genesis: Genesis, settings: Settings) {
    this.halt(); this.settings = { ...settings }; this.sim = Sim.create(genesis); this.reset();
    this.meta = { id: uid(), name: 'First timeline', parent: null, forkT: this.sim.w.t, created: Date.now(), seed: genesis.seed, world: genesis.name, models: genesis.roster.map((r) => r.model), note: 'Genesis', checkpoints: [], t: this.sim.w.t, pop: this.sim.living.length };
    this.prophecies = ask(this.sim.w, this.nextDawn());
    await this.checkpoint(); this.paused = false; this.speed = 1; this.emit();
  }
  private nextDawn() { const t = this.sim!.w.t, d = Math.floor(t / DAY) * DAY + DAWN_TICK; return d > t ? d : d + DAY; }
  private reset() { this.decisions = []; this.index.clear(); this.ops = {}; this.autopilot = false; this.fails.clear(); this.cool.clear(); this.notices = []; this.acc = 0; this.waitingOn = null; this.skip = null; this.arrived = null; this.pages = []; this.recap = null; this.prophecies = []; this.score = blankRecord(); this.thoughts.clear(); }
  private halt() { for (const p of this.pending.values()) p.abort.abort(); this.pending.clear(); }
  leave() { void this.save(); this.halt(); this.sim = null; this.meta = null; this.emit(); }

  // ── frame
  update(dt: number) {
    const sim = this.sim; if (!sim) return;
    const t0 = performance.now();
    if (!this.paused) {
      this.acc += Math.min(dt, 0.1) * TPS * (this.skip ? 40 : this.speed);
      while (this.acc >= 1) {
        this.minds(sim);
        const late = this.settings.pace === 'fair' || this.skip ? [...this.pending.values()].find((p) => !p.ready && sim.w.t >= p.due) : undefined;
        this.waitingOn = late ? late.agent : null;
        if (late) { this.acc = Math.min(this.acc, 1); break; }
        const day = dayOf(sim.w.t);
        sim.tick(); this.acc -= 1; this.dirty = true;
        this.collect(sim);
        if (dayOf(sim.w.t) !== day) void this.checkpoint();
        if (sim.w.t % DAY === DAWN_TICK) this.dawn(sim);
        if (sim.w.t % 20 === 0) this.fulfil(sim);
        if (this.skip && this.landed(sim)) break;
        if (performance.now() - t0 > 9) { this.acc = Math.min(this.acc, 2); break; }
      }
      this.alpha = Math.min(1, this.acc);
    } else if (this.settings.pace === 'flow') this.deliver(sim);
    const now = performance.now();
    if (now - this.lastEmit > 220 && (this.dirty || this.inflight)) { this.dirty = false; this.emit(); }
    if (now - this.lastSave > 20000 && !this.paused) { this.lastSave = now; void this.save(); }
  }
  /** Turn the page: write up yesterday, then put new questions to the player. */
  private dawn(sim: Sim) {
    const w = sim.w; this.recap = writePage(w, SEASONS[(Math.floor((w.t - DAY) / DAY / DAYS_PER_SEASON) + w.seasonShift) % 4], w.t - DAY, w.t); this.pages.push(this.recap); this.fulfil(sim);
    this.prophecies = [...this.prophecies.filter((p) => p.answer === null && p.pick !== null), ...ask(w, w.t + DAY), ...this.prophecies.filter((p) => p.answer !== null && p.pick !== null)].slice(0, 40);
  }
  private fulfil(sim: Sim) {
    for (const p of this.prophecies) {
      if (p.answer !== null || p.void) continue; const a = settle(sim.w, p); if (a === null) continue;
      if (a < 0) { p.void = true; p.answer = -1; if (p.pick !== null) this.notify(`No answer to “${p.q}” It does not count.`); continue; }
      p.answer = a; if (p.pick === null) continue;
      const s = this.score, hit = p.pick === a; s.asked++; if (hit) { s.hits++; s.streak++; s.best = Math.max(s.best, s.streak); s.points += p.opts.length * 5 + (s.streak - 1) * 5; } else s.streak = 0;
      this.notify(hit ? `You foresaw it. ${p.q} ${p.opts[a]}.${s.streak > 1 ? ` That is ${s.streak} in a row.` : ''}` : `Not as you foresaw. ${p.q} ${p.opts[a]}.`);
    }
  }
  foresee(id: string, n: number) { const p = this.prophecies.find((x) => x.id === id); if (p && p.answer === null && this.sim!.w.t < p.closes) { p.pick = p.pick === n ? null : n; this.emit(); } }

  /** Run fast to the next event that matters, or a day at most. Minds keep all the in-world time they are owed. */
  skipAhead() { if (!this.sim) return; if (this.skip) { this.skip = null; this.speed = 1; } else { this.skip = { t: this.sim.w.t, id: this.sim.w.seq }; this.arrived = null; this.paused = false; } this.emit(); }
  private landed(sim: Sim) {
    const w = sim.w, s = this.skip!; let hit: WorldEvent | null = null;
    for (let i = w.events.length - 1; i >= 0 && w.events[i].id > s.id; i--) { const e = w.events[i]; if (e.weight === 3 || (e.weight === 2 && w.t - s.t > DAY / 6 && !['naming', 'season', 'god', 'build'].includes(e.kind))) hit = e; }
    if (!hit && w.t - s.t < DAY) return false;
    this.skip = null; this.speed = 1; this.acc = 0; this.arrived = hit; if (!hit) this.notify('A whole day passed without a turning point.'); this.emit(); return true;
  }

  private collect(sim: Sim) {
    for (const o of sim.outbox.splice(0)) { const r = this.index.get(o.step.did); if (r && o.step.n >= 0) r.outcomes.push(o); }
  }

  // ── minds
  private deliver(sim: Sim) { for (const p of [...this.pending.values()]) if (p.ready && (this.settings.pace === 'flow' || sim.w.t >= p.due)) { this.pending.delete(p.agent); p.ready(); } }
  private minds(sim: Sim) {
    this.deliver(sim);
    const queue: [number, string][] = [];
    for (const a of sim.living) {
      const w = sim.wants(a); if (w === null) continue;
      if ((this.cool.get(a.id) ?? 0) > performance.now()) continue;
      queue.push([w * 1e6 + a.lastAsk, a.id]);
    }
    queue.sort((x, y) => x[0] - y[0]);
    for (const [, id] of queue) {
      const a = sim.w.agents[id];
      if (isOffline(a.model) || this.autopilot) { this.think(sim, id, isOffline(a.model) ? a.model : 'offline/planner', !isOffline(a.model)); continue; }
      if (this.pending.size >= this.settings.concurrency) continue;
      const hold = estimateCall(this.catalogue.find((m) => m.id === a.model)) * 1.6;
      if (this.spent + this.held + hold > this.settings.budget) {
        if (!this.pending.size) { this.paused = true; this.notify(`The $${this.settings.budget.toFixed(2)} budget for this timeline is used up.`, 'warn', 'budget'); }
        continue;
      }
      void this.call(sim, id, hold);
    }
  }
  private record(sim: Sim, id: string, model: string, observation: string, why: string): DecisionRecord {
    const a = sim.w.agents[id];
    const r: DecisionRecord = { id: `d${sim.w.t}-${id}-${++this.seq}`, agent: id, name: a.name, model, t: sim.w.t, why, observation, status: 'thinking', decision: null, fallback: false, repaired: false, error: '', raw: '', latency: 0, usage: { input: 0, output: 0, cached: 0, reasoning: 0 }, cost: 0, outcomes: [], at: Date.now() };
    this.decisions.push(r); this.index.set(r.id, r);
    if (this.decisions.length > 3000) for (const d of this.decisions.splice(0, 500)) this.index.delete(d.id);
    return r;
  }
  /** Heuristic decision: instant, free, deterministic. */
  private think(sim: Sim, id: string, model: string, fallback: boolean) {
    const a = sim.w.agents[id], o = observe(sim, a), why = o.triggers.map((t) => t.text).join(' ') || 'Nothing planned.';
    const r = this.record(sim, id, a.model, '', why); r.observation = renderObservation(o);
    const d = offlineMind(model, o);
    sim.ask(id, r.id); sim.submit(id, r.id, d); this.collect(sim);
    r.status = 'ok'; r.decision = d; r.fallback = fallback; r.name = a.name; if (d.thought) this.thoughts.set(id, { text: d.thought, at: performance.now() });
    const ops = (this.ops[a.model] ??= blankOps()); if (fallback) ops.fallbacks++; else { ops.calls++; ops.ok++; }
  }
  private async call(sim: Sim, id: string, hold: number) {
    const a = sim.w.agents[id], model = a.model, o = observe(sim, a), text = renderObservation(o);
    const r = this.record(sim, id, model, text, o.triggers.map((t) => t.text).join(' ') || 'Nothing planned.');
    const triggers = a.triggers.map((t) => ({ ...t }));
    sim.ask(id, r.id);
    const p: Pending = { agent: id, id: r.id, due: sim.w.t + THINK_TICKS, ready: null, model, abort: new AbortController(), hold };
    this.pending.set(id, p);
    const ops = (this.ops[model] ??= blankOps()); ops.calls++;
    interface Reply { ok: boolean; decision: MindDecision; usage?: Usage; cost?: number; latency?: number; kind?: string; error?: string; raw?: string; repaired?: boolean }
    let j: Reply;
    try {
      const res = await fetch('/api/mind', { method: 'POST', signal: p.abort.signal, headers: { 'content-type': 'application/json', ...(this.accessCode ? { 'x-genesis-code': this.accessCode } : {}) }, body: JSON.stringify({ model, observation: text, effort: this.settings.effort }) });
      j = (await res.json()) as Reply;
    } catch (e) { j = { ok: false, decision: null as never, kind: 'network', error: e instanceof Error ? e.message : 'network error' }; }
    if (this.sim !== sim || this.pending.get(id) !== p) return;           // the world moved on without us
    r.latency = j.latency ?? 0; r.cost = j.cost ?? 0; if (j.usage) { r.usage = j.usage; ops.input += j.usage.input; ops.output += j.usage.output; ops.cached += j.usage.cached; ops.reasoning += j.usage.reasoning; }
    ops.cost += r.cost; p.hold = 0; if (r.latency) { ops.latencies.push(r.latency); if (ops.latencies.length > 400) ops.latencies.shift(); }
    if (j.ok) {
      ops.ok++; if (j.repaired) { ops.repaired++; r.repaired = true; } this.fails.delete(id);
      p.ready = () => { sim.submit(id, r.id, j.decision); r.status = 'ok'; r.decision = j.decision; r.name = sim.w.agents[id].name; if (j.decision.thought) this.thoughts.set(id, { text: j.decision.thought, at: performance.now() }); this.collect(sim); this.emit(); };
    } else {
      ops.failed++; r.error = `${j.kind}: ${j.error}`; r.raw = j.raw ?? '';
      const n = (this.fails.get(id) ?? 0) + 1; this.fails.set(id, n);
      const fatal = ['blocked', 'server-cap', 'no-credit', 'bad-key'].includes(j.kind ?? '');
      p.ready = () => {
        r.status = 'failed'; sim.drop(id);
        const me = sim.w.agents[id];
        if (fatal) { me.triggers.push(...triggers); if (!this.paused) { this.paused = true; this.notify(j.error ?? 'Live minds are unavailable.', 'warn', 'budget'); } return; }
        if (n >= 2) { this.fails.delete(id); if (me.alive) { this.think(sim, id, 'offline/planner', true); this.notify(`${me.name}'s model failed twice. Instinct chose this once.`, 'warn'); } }
        else { me.triggers.push(...triggers); this.cool.set(id, performance.now() + 2500); }
        this.emit();
      };
    }
    this.emit();
  }

  // ── god
  command(g: GodCommand) { if (!this.sim) return; this.sim.command(g); this.dirty = true; this.emit(); }
  setSpeed(n: number) { this.skip = null; this.speed = n; this.paused = false; this.emit(); }
  togglePause() { this.skip = null; this.paused = !this.paused; this.emit(); }
  raiseBudget(by: number) { this.settings.budget = Math.round((Math.max(this.settings.budget, this.spent) + by) * 100) / 100; this.notices = this.notices.filter((n) => n.action !== 'budget'); this.paused = false; this.emit(); }
  letInstinct() { this.autopilot = true; this.notices = this.notices.filter((n) => n.action !== 'budget'); this.paused = false; this.emit(); }

  // ── timelines
  async loadIndex() { try { this.timelines = (await kvGet<TimelineMeta[]>('timelines')) ?? []; } catch { this.timelines = []; } this.emit(); }
  private async putIndex(m: TimelineMeta) { this.timelines = [m, ...this.timelines.filter((x) => x.id !== m.id)]; await kvSet('timelines', this.timelines); }
  private snapshot(): SaveBlob { return structuredClone({ meta: this.meta!, world: this.sim!.w, decisions: this.decisions.slice(-900), ops: this.ops, settings: this.settings, pages: this.pages, prophecies: this.prophecies, score: this.score }); }
  async save() {
    if (!this.sim || !this.meta) return;
    this.meta.t = this.sim.w.t; this.meta.pop = this.sim.living.length; this.meta.models = [...new Set(this.sim.living.map((a) => a.model))];
    try { const b = this.snapshot(); await kvSet(`world:${b.meta.id}`, b); await this.putIndex(b.meta); } catch (e) { this.notify(`Could not save: ${e instanceof Error ? e.message : 'storage unavailable'}`, 'warn'); }
  }
  private async checkpoint() {
    if (!this.sim || !this.meta) return;
    const t = this.sim.w.t, m = this.meta; if (m.checkpoints.includes(t)) return;
    const w = structuredClone(this.sim.w); m.checkpoints.push(t);
    const drop = m.checkpoints.length > 24 ? m.checkpoints.splice(1, 1)[0] : null;
    try { await kvSet(`cp:${m.id}:${t}`, w); if (drop !== null) await kvDel(`cp:${m.id}:${drop}`); await this.save(); } catch { /* reported by save */ }
  }
  async open(id: string) {
    await this.save(); const b = await kvGet<SaveBlob>(`world:${id}`); if (!b) { this.notify('That timeline could not be read.', 'warn'); return; }
    this.halt(); this.reset(); this.sim = new Sim(b.world); this.meta = b.meta; this.settings = b.settings; this.ops = b.ops; this.decisions = b.decisions; this.pages = b.pages ?? this.rewrite(); this.prophecies = b.prophecies ?? []; this.score = b.score ?? blankRecord(); for (const d of b.decisions) { if (d.status === 'thinking') { d.status = 'failed'; d.error = 'interrupted'; } this.index.set(d.id, d); }
    this.unstick(); this.paused = true; this.emit();
  }
  /** Rebuild the pages of a world that was saved or exported without them. */
  private rewrite() { const w = this.sim!.w, out: Page[] = []; for (let t = DAY + DAWN_TICK; t <= w.t; t += DAY) if (w.events.some((e) => e.t > t - DAY && e.t <= t)) out.push(writePage(w, SEASONS[(Math.floor((t - DAY) / DAY / DAYS_PER_SEASON) + w.seasonShift) % 4], t - DAY, t)); return out; }
  /** Anyone mid-thought when a snapshot was taken gets asked again. */
  private unstick() { for (const a of this.sim!.living) if (a.awaiting) this.sim!.drop(a.id); }
  /** Branch from a past dawn (or right now), optionally putting different minds in the same bodies. */
  async fork(from: { timeline: string; t: number | null }, name: string, minds: { kind: 'same' } | { kind: 'rotate' } | { kind: 'all'; model: string }) {
    await this.save();
    const src = this.timelines.find((x) => x.id === from.timeline) ?? this.meta; if (!src) return;
    const blob = await kvGet<SaveBlob>(`world:${src.id}`), w = from.t === null ? blob?.world : await kvGet<World>(`cp:${src.id}:${from.t}`);
    if (!w || !blob) { this.notify('That moment could not be read.', 'warn'); return; }
    this.halt(); this.reset(); this.settings = blob.settings; this.sim = new Sim(structuredClone(w)); this.unstick();
    const L = this.sim.living, models = L.map((a) => a.model);
    let note = 'Same minds';
    if (minds.kind === 'rotate') { note = 'Minds rotated one body along'; L.forEach((a, i) => this.sim!.command({ type: 'transplant', agent: a.id, model: models[(i + 1) % models.length] })); }
    if (minds.kind === 'all') { note = `Everyone is ${minds.model}`; L.forEach((a) => this.sim!.command({ type: 'transplant', agent: a.id, model: minds.model })); this.sim.w.genesis.roster = this.sim.w.genesis.roster.map((r) => ({ ...r })); }
    const t = this.sim.w.t;
    this.meta = { id: uid(), name: name || `Fork of ${src.name}`, parent: src.id, forkT: t, created: Date.now(), seed: src.seed, world: src.world, models: [...new Set(L.map((a) => a.model))], note, checkpoints: [], t, pop: L.length };
    this.pages = (blob.pages ?? this.rewrite()).filter((p) => p.t <= t); this.prophecies = ask(this.sim.w, this.nextDawn());
    await this.checkpoint(); this.paused = false; this.emit();
  }
  async remove(id: string) {
    const m = this.timelines.find((x) => x.id === id); if (!m || id === this.meta?.id) return;
    this.timelines = this.timelines.filter((x) => x.id !== id); await kvSet('timelines', this.timelines); await kvDel(`world:${id}`); for (const t of m.checkpoints) await kvDel(`cp:${id}:${t}`); this.emit();
  }
  async samplesOf(id: string) { if (id === this.meta?.id) return this.sim!.w.samples; return (await kvGet<SaveBlob>(`world:${id}`))?.world.samples ?? []; }

  /** Seed + every input + final hash: enough for anyone to replay this exact history. */
  exportRun() {
    const w = this.sim!.w; return JSON.stringify({ format: 'genesis-run/1', genesis: w.genesis, inputs: w.inputs, until: w.t, hash: this.sim!.hash(), ops: this.ops, decisions: this.decisions.map(({ raw: _raw, ...d }) => d) });
  }
  async importRun(text: string) {
    const j = JSON.parse(text) as { format: string; genesis: Genesis; inputs: Input[]; until: number; hash: string; ops: Record<string, Ops>; decisions: Omit<DecisionRecord, 'raw'>[] };
    if (j.format !== 'genesis-run/1' || j.until > DAY * 2000) throw new Error('Not a GENESIS run file');
    const sim = replay(j.genesis, j.inputs, j.until), same = sim.hash() === j.hash;
    await this.save(); this.halt(); this.reset(); this.sim = sim; this.ops = j.ops ?? {}; this.decisions = (j.decisions ?? []).map((d) => ({ ...d, raw: '' })); for (const d of this.decisions) this.index.set(d.id, d); sim.outbox = []; this.unstick(); this.pages = this.rewrite();
    this.meta = { id: uid(), name: 'Imported run', parent: null, forkT: 0, created: Date.now(), seed: j.genesis.seed, world: j.genesis.name, models: j.genesis.roster.map((r) => r.model), note: same ? 'Replay verified' : 'Replay diverged', checkpoints: [], t: sim.w.t, pop: sim.living.length };
    await this.checkpoint(); this.paused = true; this.notify(same ? 'Replayed exactly. The hashes match.' : 'Replayed, but the hash differs from the file.', same ? 'info' : 'warn'); this.emit();
  }
}
const uid = () => Math.random().toString(36).slice(2, 10);
export const game = new Game();
if (typeof window !== 'undefined') (window as unknown as { genesis: Game }).genesis = game;
