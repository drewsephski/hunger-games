'use client';
import { Anchor, Baby, BookOpen, Bug, CloudLightning, Flame, Gem, Gift, Hammer, Handshake, HeartPulse, Landmark, MessageCircle, PenLine, Scale, Skull, Snowflake, Sparkles, Swords, Users, VenetianMask, Wheat, Wrench, X, type LucideIcon } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { game } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { pretty } from '@/game/words';
import { clock, dayOf } from '@/sim/config';
import type { EventKind, WorldEvent } from '@/sim/types';
import { colorOf } from '@/minds/models';
import { IconBtn, Seg } from './bits';
import { Prophecies, Saga } from './Fortune';

export const GLYPH: Record<EventKind, LucideIcon> = { arrival: Anchor, naming: Baby, speech: MessageCircle, build: Hammer, gift: Gift, trade: Handshake, pledge: PenLine, theft: VenetianMask, attack: Swords, death: Skull, community: Users, law: Scale, discovery: Gem, craft: Wrench, harvest: Wheat, weather: CloudLightning, season: Snowflake, god: Sparkles, diary: BookOpen, inscription: Landmark, heal: HeartPulse, sick: Bug, fire: Flame };

export function Entry({ e, fresh, showTime = true }: { e: WorldEvent; fresh?: boolean; showTime?: boolean }) {
  const I = GLYPH[e.kind], w = game.sim!.w, a = w.agents[e.who[0]], to = e.kind === 'speech' && e.who.length === 2 ? w.agents[e.who[1]] : null, set = useUI((s) => s.set), lookAt = useUI((s) => s.lookAt);
  const diary = e.kind === 'diary' ? e.text.match(/^(.*?) writes: “(.*)”$/s) : null;
  return <button className={`entry ${fresh ? 'new' : ''}`} data-w={e.weight} onClick={() => { const alive = a?.alive && Math.abs(w.t - e.t) < 400; if (alive) useUI.getState().select(a.id); else lookAt(e.x, e.z, true); if (window.innerWidth < 760) set({ feed: false }); }}>
    <span className="g"><I size={15} strokeWidth={1.75} /></span>
    <span>{e.kind === 'speech' && a ? <><b className="font-semibold"><i className="dot inline-block mr-1.5" style={{ width: 7, height: 7, background: colorOf(a.model) }} />{a.name}</b>{to && <span className="t-mute"> to {to.name}</span>}{showTime && <time>{clock(e.t)}</time>}<span className="q block">{pretty(e.text)}</span></> : diary ? <><b className="font-semibold">{diary[1]}’s diary</b>{showTime && <time>{clock(e.t)}</time>}<span className="q block t-soft">{pretty(diary[2])}</span></> : <><span className="x">{pretty(e.text)}</span>{showTime && <time>{clock(e.t)}</time>}</>}</span>
  </button>;
}

const VOICES: EventKind[] = ['speech', 'diary', 'inscription'];
export function Chronicle() {
  const g = useGame(), tab = useUI((s) => s.tab), set = useUI((s) => s.set), t = g.sim!.w.t, open = g.prophecies.filter((p) => p.answer === null && p.pick === null && t < p.closes).length;
  return <aside className="side panel" aria-label="Chronicle">
    <header style={{ paddingBottom: 0 }}><div className="tabs !px-0 !border-0 flex-1 heads" role="tablist">{([['events', 'Chronicle'], ['prophecies', 'Prophecies'], ['saga', 'Saga']] as const).map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} data-on={tab === k ? 1 : 0} onClick={() => set({ tab: k })}>{n}{k === 'prophecies' && open > 0 && <i>{open}</i>}</button>)}</div><IconBtn icon={X} tip="Close" onClick={() => set({ feed: false })} /></header>
    {tab === 'events' ? <Events /> : tab === 'prophecies' ? <Prophecies /> : <Saga />}
  </aside>;
}
function Events() {
  const g = useGame(); const [f, setF] = useState<'all' | 'turns' | 'voices'>('all'), seen = useRef(g.sim!.w.events.at(-1)?.id ?? 0), [n, setN] = useState(90);
  const E = g.sim!.w.events, last = E.at(-1)?.id ?? 0;
  const L = useMemo(() => { const out: WorldEvent[] = []; for (let i = E.length - 1; i >= 0 && out.length < n; i--) { const e = E[i]; if (f === 'all' ? e.weight > 0 : f === 'turns' ? e.weight >= 2 : VOICES.includes(e.kind)) out.push(e); } return out; }, [E, last, f, n]); // eslint-disable-line react-hooks/exhaustive-deps
  let day = -1;
  return <>
    <div className="px-4 pt-2.5 pb-2"><Seg label="Filter" value={f} onChange={setF} options={[{ v: 'all', label: 'Everything' }, { v: 'turns', label: 'Turning points' }, { v: 'voices', label: 'Voices' }]} /></div>
    <div className="scroll flex-1 pb-4">
      {L.map((e) => { const d = dayOf(e.t), rule = d !== day; day = d; return <div key={e.id}>{rule && <div className="dayrule">Day {d}</div>}<Entry e={e} fresh={e.id > seen.current} /></div>; })}
      {!L.length && <p className="t-mute px-4 py-6">{f === 'voices' ? 'Nobody has spoken yet.' : 'The island is quiet. Resume time to see what they do.'}</p>}
      {L.length >= n && <button className="btn sm mx-4 mt-2" onClick={() => setN(n + 200)}>Show earlier</button>}
    </div>
  </>;
}
