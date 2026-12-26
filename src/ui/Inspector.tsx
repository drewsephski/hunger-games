'use client';
import { Ban, Check, ChevronRight, CircleDashed, Crosshair, Ellipsis, Loader, Mic, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useEffect, useState, type ReactNode } from 'react';
import { game, type DecisionRecord } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { named, pretty } from '@/game/words';
import { stepText } from '@/sim/engine';
import type { ActionStep } from '@/sim/protocol';
import { ITEMS, type Agent, type Bag, type Item, type Structure } from '@/sim/types';
import { colorOf } from '@/minds/models';
import { isOffline } from '@/minds/offline';
import { Entry } from './Chronicle';
import { useTitles } from './Fortune';
import { fate, Goods, IconBtn, ModelLine, ModelMenu, modelName, money, num, Portrait, secs, Seg, Tip, when } from './bits';

type Tab = 'mind' | 'memory' | 'talk' | 'ties' | 'life';
const Need = ({ n, v }: { n: string; v: number }) => <div className="need" data-low={v < 28 ? 1 : 0}><span>{n}</span><div className="bar" role="meter" aria-label={n} aria-valuenow={Math.round(v)}><i style={{ width: `${Math.max(0, v)}%` }} /></div></div>;
const Row = ({ k, children }: { k: string; children: ReactNode }) => <div className="grid grid-cols-[108px_1fr] gap-3 py-1.5"><span className="t-mute">{k}</span><span className="min-w-0">{children}</span></div>;
const Who = ({ id }: { id: string }) => { const a = game.sim!.w.agents[id]; return a ? <button className="font-semibold hover:underline underline-offset-2" onClick={() => useUI.getState().select(id)}>{a.name}</button> : <span>someone</span>; };

/** One full loop of the experiment: what they were told, what they thought, what they tried, what happened. */
export function Decision({ d, a, open }: { d: DecisionRecord; a?: Agent; open?: boolean }) {
  const [told, setTold] = useState(false), cur = a?.decisionId === d.id; let running = false;
  return <article className="dec">
    <div className="flex items-baseline gap-2 mb-1.5"><span className="t-mute text-xs">{when(d.t)}</span>{d.fallback && <Tip text="The model did not answer, so an offline baseline chose this step."><span className="text-xs" style={{ color: 'var(--bad)' }}>instinct</span></Tip>}{d.repaired && <span className="text-xs t-mute">reply repaired</span>}</div>
    <p className="t-soft mb-2">{pretty(d.why)}</p>
    {d.status === 'thinking' && <p className="thinking t-sky">Thinking it over</p>}
    {d.status === 'failed' && <p style={{ color: 'var(--bad)' }}>No answer. {d.error}</p>}
    {d.decision && <>
      {d.decision.thought && <><div className="label mb-0.5">Private thought</div><p className="thought">{d.decision.thought}</p></>}
      {d.decision.reason && <p className="mt-2 t-soft"><span className="t-mute">Stated reason: </span>{d.decision.reason}</p>}
      <div className="label mt-3 mb-0.5">What they tried</div>
      {d.decision.plan.map((s, n) => { const o = d.outcomes.find((x) => x.step.n === n), now = !o && cur && !running; if (now) running = true;
        const I = o ? (o.status === 'done' ? Check : o.status === 'failed' ? X : Ban) : now ? Loader : CircleDashed, c = o ? (o.status === 'done' ? 'var(--good)' : o.status === 'failed' ? 'var(--bad)' : 'var(--mute)') : now ? 'var(--sky)' : 'var(--mute)';
        return <div key={n} className="step"><I size={14} color={c} strokeWidth={2.4} /><div>{s.do === 'say' ? <><span className="t-mute">says{s.target ? ` to ${label(s.target)}` : ''} </span><em>{pretty(s.text)}</em></> : stepLine(s)}{o?.detail && s.do !== 'say' && <small>{pretty(o.detail)}</small>}{!o && !now && !cur && <small>set aside</small>}</div></div>; })}
      {(d.decision.remember || d.decision.ambition || d.decision.feelings.length > 0) && <div className="mt-2.5 grid gap-1 t-soft">{d.decision.ambition && <p><span className="t-mute">New ambition: </span>{d.decision.ambition}</p>}{d.decision.remember && <p><span className="t-mute">Chose to remember: </span>{d.decision.remember}</p>}{d.decision.feelings.map((f, i) => <p key={i}><span className="t-mute">Feeling about {label(f.who)}: </span>{f.view} ({f.trust > 0 ? '+' : ''}{f.trust})</p>)}</div>}
    </>}
    <button className="flex items-center gap-1 mt-3 font-[550] t-mute hover:text-[var(--bone)]" aria-expanded={told || open} onClick={() => setTold(!told)}><ChevronRight size={14} style={{ transform: told ? 'rotate(90deg)' : '', transition: 'transform .2s' }} />What they were told</button>
    {told && <div className="told scroll">{d.observation || 'Not recorded.'}</div>}
    {told && d.raw && <><div className="label mt-3">Raw reply</div><div className="told scroll">{d.raw}</div></>}
    {!isOffline(d.model) && d.status !== 'thinking' && <div className="foot"><span>{modelName(d.model)}</span><span>{secs(d.latency)}</span><span>{num(d.usage.input)} tokens in{d.usage.cached ? ` (${num(d.usage.cached)} cached)` : ''}</span><span>{num(d.usage.output)} out{d.usage.reasoning ? ` (${num(d.usage.reasoning)} reasoning)` : ''}</span><span>{money(d.cost)}</span></div>}
  </article>;
}
const label = named;
/** Read a structured step back as plain English. */
function stepLine(s: ActionStep): string {
  const t = s.target ? pretty(label(s.target)) : '', i = s.items, q = s.text ? ` “${s.text}”` : '';
  switch (s.do) {
    case 'take': return `take ${i || 'what is there'} from ${t}`; case 'store': return `store ${i || 'everything'} in ${t}`; case 'give': return `give ${t} ${i}`; case 'offer': return `offer ${t} ${i} for ${s.for}`;
    case 'promise': return `promise ${t} ${i}${s.for ? ` within ${s.for}` : ''}`; case 'attack': return `attack ${t}${s.for === 'kill' ? ', to kill' : s.for === 'take' ? ', for what they carry' : ''}`; case 'rob': return `rob ${t}${i ? ` of ${i}` : ''}${q ? `:${q}` : ''}`; case 'flee': return t ? `run from ${t}` : 'run away'; case 'yield': return `give in${t ? ` to ${t}` : ''}${i ? ` and hand over ${i}` : ''}`; case 'burn': return `set fire to ${t}`;
    case 'steal': return `steal ${i || 'something'} from ${t}`; case 'go': return `go to ${t}`; case 'gather': return `gather ${i || ''} ${t ? `at ${t}` : ''}`; case 'share_map': return `tell ${t} what lies where`;
    case 'found': return `found a community:${q || ` ${t}`}${s.for ? `, “${s.for}”` : ''}`; case 'inscribe': return `carve on ${t}:${q}`; case 'vote': return `vote ${s.for || s.text || i || 'yes'} on ${t}`; case 'propose': return `propose ${s.for || t || 'a law'}:${q}`; case 'invite': return `invite ${t}${q ? `:${q}` : ''}`;
    default: return pretty(stepText(s));
  }
}

function Intervene({ a }: { a: Agent }) {
  const [open, setOpen] = useState(false), [mode, setMode] = useState<null | 'memory' | 'grant' | 'mind'>(null), [text, setText] = useState(''), [item, setItem] = useState<Item>('bread'), [n, setN] = useState(10);
  const act = (f: () => void) => { f(); setOpen(false); setMode(null); setText(''); };
  const B = ({ t, d, onClick, bad }: { t: string; d: string; onClick: () => void; bad?: boolean }) => <button className="block w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--wash2)]" onClick={onClick}><span className="font-[550] block" style={bad ? { color: 'var(--bad)' } : undefined}>{t}</span><span className="t-mute text-xs">{d}</span></button>;
  return <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setMode(null); }}><Popover.Trigger asChild><button className="btn sm"><Ellipsis size={15} />Intervene</button></Popover.Trigger><Popover.Portal><Popover.Content className="pop p-1.5 w-[min(330px,calc(100vw-24px))]" align="end" sideOffset={8} collisionPadding={12}>
    {!a.alive ? <B t="Bring them back" d="They return remembering that they died" onClick={() => act(() => game.command({ type: 'revive', agent: a.id }))} /> : mode === null ? <>
      <B t="Transplant their mind" d="Another model takes over this body, memories and all" onClick={() => setMode('mind')} /><B t="Plant a memory" d="They will believe it happened" onClick={() => setMode('memory')} /><B t="Grant them goods" d="Out of thin air, into their hands" onClick={() => setMode('grant')} />
      <B t="Heal" d="Fed, warm, rested and well" onClick={() => act(() => game.command({ type: 'heal', agent: a.id }))} /><B t="Sicken" d="It can spread to people near them" bad onClick={() => act(() => game.command({ type: 'plague', agent: a.id }))} /><B t="Strike down" d="They die. Anyone watching sees it" bad onClick={() => act(() => game.command({ type: 'smite', agent: a.id }))} />
    </> : mode === 'mind' ? <div className="-m-1.5"><ModelMenu onPick={(model) => act(() => game.command({ type: 'transplant', agent: a.id, model }))} /></div>
    : mode === 'memory' ? <form className="p-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) act(() => game.command({ type: 'memory', agent: a.id, text: text.trim() })); }}><label className="label block mb-1.5" htmlFor="mm">In their own voice, as if it happened</label><textarea id="mm" className="field" rows={3} maxLength={220} autoFocus placeholder="I saw someone empty my hut last night." value={text} onChange={(e) => setText(e.target.value)} /><button className="btn key w-full mt-2" disabled={!text.trim()}>Plant it</button></form>
    : <form className="p-2 grid gap-2.5" onSubmit={(e) => { e.preventDefault(); act(() => game.command({ type: 'grant', agent: a.id, items: { [item]: n } as Bag })); }}><div className="flex flex-wrap gap-1.5">{ITEMS.map((k) => <button type="button" key={k} className="btn sm" style={item === k ? { borderColor: 'var(--sky)' } : undefined} aria-pressed={item === k} onClick={() => setItem(k)}>{k}</button>)}</div><Seg label="How many" value={`${n}`} onChange={(v) => setN(+v)} options={[1, 5, 10, 25].map((x) => ({ v: `${x}`, label: `${x}` }))} /><button className="btn key">Grant {n} {item}</button></form>}
  </Popover.Content></Popover.Portal></Popover.Root>;
}

function Whisper({ a }: { a: Agent }) {
  const [t, setT] = useState(''), send = () => { if (!t.trim()) return; game.command({ type: 'whisper', agent: a.id, text: t.trim() }); setT(''); };
  return <form className="flex gap-1.5 p-3 border-t border-[var(--line)]" onSubmit={(e) => { e.preventDefault(); send(); }}><input className="field" placeholder={`Whisper to ${a.name}`} aria-label={`Whisper to ${a.name}`} maxLength={240} value={t} onChange={(e) => setT(e.target.value)} /><button className="btn" style={{ height: 38 }} disabled={!t.trim()} aria-label="Send whisper"><Mic size={16} /></button></form>;
}

export function Inspector() {
  const g = useGame(), T = useTitles(), id = useUI((s) => s.selected)!, following = useUI((s) => s.following), set = useUI((s) => s.set); const [tab, setTab] = useState<Tab>('mind'), [n, setN] = useState(12);
  useEffect(() => setN(12), [id]);
  const w = g.sim!.w, a = w.agents[id]; if (!a) return null;
  const D: DecisionRecord[] = []; let total = 0; for (let i = g.decisions.length - 1; i >= 0; i--) if (g.decisions[i].agent === id) { total++; if (D.length < n) D.push(g.decisions[i]); }
  const com = a.community ? w.communities[a.community] : null;
  return <aside className="side panel" aria-label={a.name} key={id}>
    <header style={{ alignItems: 'flex-start', paddingTop: 15 }}><Portrait a={a} size={50} /><div className="flex-1 min-w-0 pl-1"><h2>{a.name}{T.has(id) && <Tip text={`Earned, not chosen: ${T.get(id)!.why}, more than anyone else. Nobody on the island hears this name.`}><span className="t-sky"> {T.get(id)!.name}</span></Tip>}</h2><div className="mt-1 text-[12.5px] overflow-hidden"><ModelLine id={a.model} /></div></div><IconBtn icon={Crosshair} tip={following ? 'Stop following' : 'Follow'} on={following} onClick={() => set({ following: !following })} /><IconBtn icon={X} tip="Close" k="Esc" onClick={() => set({ selected: null, following: false })} /></header>
    <div className="px-4 pb-3"><p className="t-serif text-[16px] leading-[1.38]">{a.ambition ? `“${cap(a.ambition.replace(/[.]$/, ''))}.”` : 'Has not settled on what they want yet.'}</p>
      {a.alive ? <div className="grid grid-cols-4 gap-3 mt-3"><Need n="Food" v={a.food} /><Need n="Rest" v={a.energy} /><Need n="Warmth" v={a.warmth} /><Need n="Health" v={a.health} /></div> : <p className="mt-2 t-soft">{cap(fate(a, w.agents))} on {when(a.died!)}.</p>}
      <div className="flex items-center gap-2 mt-3"><span className="flex-1 t-soft truncate">{a.alive ? `${a.act.label || 'idle'}${a.mood ? `, ${a.mood.toLowerCase()}` : ''}${a.sick ? ', sick' : ''}${hurt(a.wound ?? 0)}${(a.shaken ?? 0) > 45 ? ', badly shaken' : ''}` : ''}</span><Intervene a={a} /></div></div>
    <div className="tabs" role="tablist">{([['mind', 'Mind'], ['memory', 'Memory'], ['talk', 'Words'], ['ties', 'Ties'], ['life', 'Life']] as [Tab, string][]).map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} data-on={tab === k ? 1 : 0} onClick={() => setTab(k)}>{t}</button>)}</div>
    <div className="scroll flex-1" role="tabpanel">
      {tab === 'mind' && <>{D.map((d) => <Decision key={d.id} d={d} a={a} />)}{!D.length && <p className="t-mute p-4">They have not made a decision yet.</p>}{total > n && <button className="btn sm m-4" onClick={() => setN(n + 20)}>Show earlier decisions ({total - n})</button>}</>}
      {tab === 'memory' && <div className="p-4 grid gap-3">{[...a.memories].reverse().map((m, i) => <div key={i} className="grid grid-cols-[3px_1fr] gap-3"><i style={{ borderRadius: 3, background: m.kind === 'voice' ? 'var(--sky)' : `rgba(237,232,220,${0.12 + m.weight * 0.07})` }} /><div><p className={m.kind === 'diary' || m.kind === 'note' ? 't-serif text-[15.5px]' : ''}>{pretty(m.text)}</p><span className="t-mute text-xs">{when(m.t)}{m.kind === 'note' ? ', chose to remember' : m.kind === 'diary' ? ', diary' : m.kind === 'voice' ? ', from you' : ''}</span></div></div>)}{!a.memories.length && <p className="t-mute">Nothing yet.</p>}</div>}
      {tab === 'talk' && <div className="py-2">{w.events.filter((e) => e.kind === 'speech' && e.who.includes(id)).slice(-80).reverse().map((e) => <Entry key={e.id} e={e} />)}{!w.events.some((e) => e.kind === 'speech' && e.who.includes(id)) && <p className="t-mute p-4">Has not exchanged a word with anyone.</p>}</div>}
      {tab === 'ties' && <><Feuds a={a} /><Ties a={a} /></>}
      {tab === 'life' && <div className="p-4"><Row k="Carrying"><Goods bag={a.inv} empty="Empty hands" /></Row><Row k="Armed with">{a.inv.blade ? 'A blade' : a.inv.spear ? 'A spear' : a.inv.tool ? 'A tool' : 'Bare hands'}</Row><Row k="Home">{a.home && w.structures[a.home] ? <PlaceLink s={w.structures[a.home]} /> : 'Sleeps rough'}</Row><Row k="Community">{com ? `${com.name}${com.leader === id ? ', leads it' : ''}` : 'None'}</Row>
        <Row k="Owns">{(() => { const L = Object.values(w.structures).filter((s) => s.owner === id && s.kind !== 'grave'); return L.length ? <span className="grid gap-1">{L.map((s) => <PlaceLink key={s.id} s={s} />)}</span> : 'Nothing built'; })()}</Row>
        <Row k="Promises">{a.stats.promises ? `${a.stats.promises} made, ${a.stats.kept} kept, ${a.stats.broken} broken` : 'None made'}</Row>
        <div className="label mt-4 mb-1">Skills</div>{[...Object.entries(a.skills), ['fighting', a.might ?? 0] as [string, number]].map(([k, v]) => <Row key={k} k={k[0].toUpperCase() + k.slice(1)}><span className="block h-1 mt-2 rounded bg-[var(--line2)]"><i className="block h-1 rounded" style={{ width: `${v * 100}%`, background: colorOf(a.model) }} /></span></Row>)}
        <div className="label mt-4 mb-1">So far</div><Row k="Gathered">{num(a.stats.gathered)}</Row><Row k="Built">{num(a.stats.built)}</Row><Row k="Gave away">{num(a.stats.gifts)} times</Row><Row k="Trades">{num(a.stats.trades)}</Row><Row k="Thefts">{num(a.stats.thefts)}</Row><Row k="Fights started">{num(a.stats.attacks)}</Row><Row k="Robberies">{num(a.stats.robberies ?? 0)}</Row><Row k="Killed">{Object.values(w.agents).filter((o) => o.slainBy === id).map((o, i) => <span key={o.id}>{i > 0 && ', '}<Who id={o.id} /></span>)}{!a.stats.kills && 'Nobody'}</Row><Row k="Fires set">{num(a.stats.fires ?? 0)}</Row><Row k="Walked">{num(a.stats.walked)} paces</Row></div>}
    </div>
    {a.alive && <Whisper a={a} />}
  </aside>;
}

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const hurt = (n: number) => (n > 55 ? ', gravely wounded' : n > 25 ? ', wounded' : n > 8 ? ', bruised' : '');
/** What they have not forgiven, and who has not forgiven them. */
function Feuds({ a }: { a: Agent }) {
  const w = game.sim!.w, tell = (x: NonNullable<Agent['wrongs']>[string]) => [x.killed.length && `killed ${x.killed.join(' and ')}`, x.hits && `struck them ${times(x.hits)}`, x.thefts && `robbed them ${times(x.thefts)}`, x.fires && 'burnt their property'].filter(Boolean).join(', ');
  const mine = Object.entries(a.wrongs ?? {}).filter(([id, x]) => w.agents[id] && tell(x)), theirs = Object.values(w.agents).filter((o) => o.alive && o.wrongs?.[a.id] && tell(o.wrongs[a.id])); if (!mine.length && !theirs.length) return null;
  return <div className="p-4 pb-0 grid gap-3">{mine.length > 0 && <div><div className="label mb-1">Has not forgiven</div>{mine.map(([id, x]) => <p key={id} className="py-0.5"><Who id={id} /> <span className="t-soft">{tell(x)}{w.agents[id].alive ? '' : ', now dead'}</span></p>)}</div>}{theirs.length > 0 && <div><div className="label mb-1">Has made enemies of</div>{theirs.map((o) => <p key={o.id} className="py-0.5"><Who id={o.id} /></p>)}</div>}</div>;
}

function Ties({ a }: { a: Agent }) {
  const w = game.sim!.w, L = Object.entries(a.regard).filter(([id]) => w.agents[id]).sort((x, y) => y[1].trust - x[1].trust);
  return <div className="p-4 grid gap-4">{L.map(([id, r]) => { const back = w.agents[id].regard[a.id]?.trust; return <div key={id} className="grid grid-cols-[34px_1fr] gap-3"><Portrait a={w.agents[id]} /><div><div className="flex justify-between"><Who id={id} /><span>{r.trust > 0 ? '+' : ''}{Math.round(r.trust)}</span></div><Trust v={r.trust} />{r.view && <p className="t-serif text-[15px] mt-1.5">{r.view}</p>}<p className="t-mute text-xs mt-0.5">{back === undefined ? 'Not returned yet' : `Trusts them back ${back > 0 ? '+' : ''}${Math.round(back)}`}</p></div></div>; })}{!L.length && <p className="t-mute">Knows nobody yet.</p>}</div>;
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const Trust = ({ v }: { v: number }) => <div className="relative h-1 mt-1.5 rounded bg-[var(--line2)]"><i className="absolute top-[-2px] h-2 w-px left-1/2 bg-[var(--mute)]" /><i className="absolute h-1 rounded" style={{ left: v < 0 ? `${50 + v / 2}%` : '50%', width: `${Math.abs(v) / 2}%`, background: v < 0 ? '#e0705c' : '#5f9fd8' }} /></div>;

const title = (s: Structure) => s.name || `${s.kind[0].toUpperCase()}${s.kind.slice(1)}`;
const PlaceLink = ({ s }: { s: Structure }) => <button className="text-left hover:underline underline-offset-2" onClick={() => { const u = useUI.getState(); u.lookAt(s.x, s.z); u.set({ place: s.id, selected: null }); }}>{title(s)}{s.name ? `, a ${s.kind}` : ''}{s.done ? '' : ' (unfinished)'}</button>;
export function PlaceCard() {
  const g = useGame(), id = useUI((s) => s.place)!, set = useUI((s) => s.set), w = g.sim!.w, s = w.structures[id]; if (!s) return null; const E = w.events.filter((e) => Math.hypot(e.x - s.x, e.z - s.z) < 5 && e.weight > 0).slice(-25).reverse();
  return <aside className="side panel" aria-label={title(s)}><header><h2 className="flex-1">{title(s)}</h2><IconBtn icon={X} tip="Close" k="Esc" onClick={() => set({ place: null })} /></header>
    <div className="scroll flex-1"><div className="px-4 pb-3">{s.inscription && <p className="t-serif text-[17px] mb-3">“{s.inscription}”{s.inscribedBy && <span className="t-mute text-sm not-italic"> carved by {w.agents[s.inscribedBy]?.name}</span>}</p>}
      <Row k="Built by">{s.builders.length ? s.builders.map((b, i) => <span key={b}>{i > 0 && ', '}<Who id={b} /></span>) : 'Nobody'}</Row><Row k="Belongs to">{s.owner ? <Who id={s.owner} /> : s.community ? w.communities[s.community]?.name : 'Nobody'}</Row>{s.kind !== 'grave' && <Row k="Open to">{s.access === 'private' ? 'Its owner' : s.access === 'community' ? 'The community' : 'Everyone'}</Row>}
      {!!s.burning && <p className="mb-2 font-semibold" style={{ color: 'var(--bad)' }}>On fire{s.litBy ? <>, set by <Who id={s.litBy} /></> : ''}</p>}{!s.done && <Row k="Progress">{Math.round(s.progress * 100)}%{Object.values(s.needs).some((n) => n! > 0) && <span className="block mt-1"><span className="t-mute">Still needs </span><Goods bag={s.needs} /></span>}</Row>}
      {s.kind === 'farm' && s.done && <Row k="Crop">{s.planted ? `${Math.round(s.growth * 100)}% grown` : 'Fallow'}</Row>}{s.kind === 'campfire' && <Row k="Fuel">{s.fuel > 0 ? 'Burning' : 'Gone out'}</Row>}
      {s.kind !== 'farm' && s.kind !== 'campfire' && s.kind !== 'sign' && <Row k="Holds"><Goods bag={s.store} /></Row>}</div>
      <div className="dayrule">What happened here</div>{E.map((e) => <Entry key={e.id} e={e} />)}{!E.length && <p className="t-mute px-4 py-2">Nothing of note.</p>}</div></aside>;
}
