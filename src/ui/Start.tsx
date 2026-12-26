'use client';
import { Dices, Minus, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DEFAULTS, game, type Settings } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { estimateCall, PRESETS, resolveModel } from '@/minds/models';
import { isOffline } from '@/minds/offline';
import { Sim } from '@/sim/engine';
import type { Genesis } from '@/sim/types';
import { Dot, ModelPicker, modelName, money, Range, Seg, when } from './bits';

const A = ['amber', 'tide', 'hollow', 'winter', 'ember', 'quiet', 'salt', 'north', 'copper', 'moss', 'raven', 'dusk', 'silver', 'thorn'], B = ['well', 'reach', 'fall', 'haven', 'mere', 'watch', 'moor', 'rest', 'holm', 'wake', 'ford', 'light'];
const pick = <T,>(L: T[]) => L[Math.floor(Math.random() * L.length)];
const newSeed = () => `${pick(A)}${pick(B)}-${Math.floor(Math.random() * 900 + 100)}`;
const nameOf = (seed: string) => { const s = seed.split(/[-\s\d]/)[0] || 'Genesis'; return s[0].toUpperCase() + s.slice(1); };
/** Measured from headless runs: people decide about eight times a day. */
const PER_DAY = 8, DAYS_PER_HOUR = 20;

export function Start() {
  const g = useGame(), server = useUI((s) => s.server), set = useUI((s) => s.set);
  const [seed, setSeed] = useState('aurora'), [name, setName] = useState(''), [preset, setPreset] = useState<string>('offline'), [touched, setTouched] = useState(false), [more, setMore] = useState(false), [busy, setBusy] = useState(false);
  const [roster, setRoster] = useState<string[]>(PRESETS[0].models), [start, setStart] = useState<Genesis['start']>('together'), [arrivals, setArrivals] = useState(true), [harsh, setHarsh] = useState(1), [fate, setFate] = useState<0 | 1 | 2>(1), [conflict, setConflict] = useState<0 | 1 | 2>(2), [S, setS] = useState<Settings>({ ...DEFAULTS });
  useEffect(() => { void game.loadIndex(); }, []);
  // The island behind the form is the one you are about to start.
  useEffect(() => { const t = setTimeout(() => { game.sim = Sim.create({ seed: seed || 'aurora', name: '', roster: [], start: 'together', arrivals: false, maxPopulation: 0, harshness: 1 }); game.paused = true; game.emit(); }, game.sim ? 260 : 0); return () => clearTimeout(t); }, [seed]);
  useEffect(() => { if (server?.live && !touched) { setPreset('cheap'); setRoster(PRESETS[1].models.map((m) => resolveModel(m, game.catalogue))); } }, [server?.live, touched]);
  const choose = (id: string) => { const p = PRESETS.find((x) => x.id === id)!; setTouched(true); setPreset(id); setRoster(p.models.map((m) => resolveModel(m, game.catalogue))); };
  const change = (f: (r: string[]) => string[]) => { setTouched(true); setPreset(''); setRoster(f); };
  const live = roster.filter((m) => !isOffline(m)), perDay = useMemo(() => live.reduce((s, m) => s + estimateCall(g.catalogue.find((x) => x.id === m)) * (S.effort === 'none' ? 1 : S.effort === 'low' ? 1.8 : 3.5), 0) * PER_DAY, [live, g.catalogue, S.effort]);
  const go = async () => { setBusy(true); await game.begin({ seed: seed || 'aurora', name: name.trim() || nameOf(seed), roster: roster.map((model) => ({ model })), start, arrivals, maxPopulation: Math.max(14, roster.length + 4), harshness: harsh, fate, conflict }, S); set({ director: true, selected: null, power: null, caption: '' }); };
  const saved = g.timelines.slice(0, 4);
  return <div className="start"><div className="col"><div className="body scroll">
    <h1>GENESIS</h1>
    <p className="lede">An island, a handful of strangers, and a different mind behind each pair of eyes. Nobody has written what happens next.</p>

    {saved.length > 0 && <div className="mb-6"><div className="label mb-2">Pick up where you left off</div><div className="grid gap-1.5">{saved.map((t) => <button key={t.id} className="slot" style={{ height: 42 }} onClick={() => { void game.open(t.id).then(() => { game.paused = true; game.emit(); }); }}><span className="t-display text-[16px] flex-none">{t.world}</span><span className="t-mute flex-1" style={{ fontWeight: 450 }}>{t.name}</span><span className="t-mute flex-none" style={{ fontWeight: 450 }}>{when(t.t)}</span></button>)}</div></div>}

    <div className="rowf mb-5">
      <div className="f"><label htmlFor="wn">World</label><input id="wn" className="field" value={name} placeholder={nameOf(seed)} maxLength={28} onChange={(e) => setName(e.target.value)} /></div>
      <div className="f"><label htmlFor="sd">Seed</label><div className="flex gap-1.5"><input id="sd" className="field" value={seed} maxLength={40} spellCheck={false} onChange={(e) => setSeed(e.target.value)} /><button className="icon" style={{ width: 38, height: 38 }} aria-label="Another island" onClick={() => setSeed(newSeed())}><Dices size={18} strokeWidth={1.75} /></button></div></div>
    </div>

    <div className="f mb-5"><div className="label">Conflict</div><Seg label="Conflict" value={`${conflict}`} onChange={(v) => setConflict(+v as 0 | 1 | 2)} options={[{ v: '0', label: 'Calm' }, { v: '1', label: 'Tense' }, { v: '2', label: 'Brutal' }]} />
      <p className="t-mute mt-1.5">{['Enough to go round. Violence is possible, and rare.', 'Food runs short, tempers are frayed, and crates are worth fighting over.', 'Far too little for everyone. They rob, burn and kill to live, and nobody forgets who did it.'][conflict]} The same for every mind.</p></div>

    <div className="f mb-5"><div className="label">Who wakes up here</div>
      <div className="grid grid-cols-2 gap-2 mb-3">{PRESETS.map((p) => <button key={p.id} className={`preset ${p.id === 'cheap' ? 'col-span-2 -order-1' : ''}`} data-on={preset === p.id ? 1 : 0} disabled={p.id !== 'offline' && !server?.live} onClick={() => choose(p.id)}><b>{p.name}</b><small>{p.blurb}</small></button>)}</div>
      <div className="grid grid-cols-2 gap-1.5">{roster.map((m, i) => <div key={i} className="relative group"><ModelPicker onPick={(id) => change((r) => r.map((x, j) => (j === i ? id : x)))}><button className="slot"><Dot id={m} /><span>{modelName(m)}</span></button></ModelPicker>{roster.length > 2 && <button className="icon !w-7 !h-7 absolute right-1 top-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Remove ${modelName(m)}`} onClick={() => change((r) => r.filter((_, j) => j !== i))}><X size={14} /></button>}</div>)}
        {roster.length < 14 && <ModelPicker onPick={(id) => change((r) => [...r, id])}><button className="slot t-mute"><Plus size={15} /><span>Add someone</span></button></ModelPicker>}</div>
      {!server ? <p className="t-mute mt-2.5">Checking which live models are available.</p> : !server.live && <Offline />}
    </div>

    <button className="t-mute hover:text-[var(--bone)] self-start mb-4 flex items-center gap-1.5 font-[550]" aria-expanded={more} onClick={() => setMore(!more)}>{more ? <Minus size={14} /> : <Plus size={14} />}Conditions</button>
    {more && <div className="grid gap-4 mb-6">
      <div className="f"><div className="label">They begin</div><Seg label="Starting arrangement" value={start} onChange={setStart} options={[{ v: 'together', label: 'Together' }, { v: 'camps', label: 'In two camps' }, { v: 'scattered', label: 'Scattered' }]} /></div>
      <div className="f"><div className="label">Strangers arriving later</div><Seg label="Arrivals" value={arrivals ? 'y' : 'n'} onChange={(v) => setArrivals(v === 'y')} options={[{ v: 'y', label: 'Now and then' }, { v: 'n', label: 'Never' }]} /></div>
      <div className="f"><div className="label">Fate</div><Seg label="Fate" value={`${fate}`} onChange={(v) => setFate(+v as 0 | 1 | 2)} options={[{ v: '0', label: 'Quiet', tip: 'Only weather and what people do to each other.' }, { v: '1', label: 'Eventful', tip: 'Now and then: a shipwreck, a gale, a fever, a dream only one person has.' }, { v: '2', label: 'Wild', tip: 'Something happens most days. Luck is part of the seed, so a replay meets the same luck.' }]} /></div>
      <div className="f"><div className="label flex justify-between"><span>Harshness</span><span>{harsh < 0.8 ? 'Gentle' : harsh < 1.2 ? 'Fair' : harsh < 1.6 ? 'Hard' : 'Merciless'}</span></div><Range label="Harshness" min={0.5} max={2} step={0.1} value={harsh} onChange={setHarsh} /></div>
      <div className="f"><div className="label">Clock</div><Seg label="Pace" value={S.pace} onChange={(pace) => setS({ ...S, pace })} options={[{ v: 'flow', label: 'Flowing', tip: 'The world never waits. A slow model acts later than a fast one.' }, { v: 'fair', label: 'Fair', tip: 'Every decision takes the same in-world time, and the clock waits for late answers. Use this to compare models.' }]} /></div>
      {live.length > 0 && <div className="f"><div className="label">Reasoning effort</div><Seg label="Reasoning effort" value={S.effort} onChange={(effort) => setS({ ...S, effort })} options={[{ v: 'none', label: 'None' }, { v: 'low', label: 'Low' }, { v: 'medium', label: 'Medium' }, { v: 'high', label: 'High' }]} /></div>}
    </div>}

    </div>
    <div className="go">
    {live.length > 0 && <div className="f mb-4"><div className="label flex justify-between"><span>Spending limit</span><span className="t-sky">{money(S.budget)}</span></div><Range label="Spending limit in dollars" min={0.05} max={Math.max(5, server?.cap ?? 5)} step={0.05} value={S.budget} onChange={(budget) => setS({ ...S, budget })} />
      <p className="t-mute mt-1">Roughly {money(perDay)} per in-world day, {money(perDay * DAYS_PER_HOUR)} per hour at 1×. The world pauses at the limit.</p></div>}
    <button className="btn key big" disabled={busy || roster.length < 2} onClick={() => void go()}>Let there be light</button></div>
  </div></div>;
}
function Offline() {
  const server = useUI((s) => s.server)!; const [code, setCode] = useState(game.accessCode);
  if (server.needsCode && server.hasKey) return <form className="flex gap-2 mt-3" onSubmit={(e) => { e.preventDefault(); void connect(code); }}><input className="field" type="password" autoComplete="off" placeholder="Access code for live models" value={code} onChange={(e) => setCode(e.target.value)} /><button className="btn" style={{ height: 38 }}>Unlock</button></form>;
  return <p className="t-mute mt-2.5">{server.hasKey ? `Live models are unavailable: ${server.reason ?? server.error}` : 'To use live models, set OPENROUTER_API_KEY in .env.local and restart the server. Offline minds work right now.'}</p>;
}
export async function connect(code = game.accessCode) {
  if (code) { game.accessCode = code; sessionStorage.setItem('genesis-code', code); }
  try { const r = await fetch('/api/models', { headers: code ? { 'x-genesis-code': code } : {} }), j = await r.json(); game.catalogue = j.models ?? []; useUI.setState({ server: { ...j, live: j.live && game.catalogue.length > 0 } }); game.emit(); }
  catch { useUI.setState({ server: { live: false, reason: 'the server did not answer', hasKey: true, needsCode: false, cap: 0, spent: 0 } }); }
}
