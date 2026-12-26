'use client';
import { Camera, Clapperboard, Command as Cmd, FastForward, GitBranch, Pause, Play, ScrollText, Settings2, Telescope, Volume2, VolumeX, Waypoints } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { game } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { clock, DAWN, dayOf, DAYS_PER_SEASON, DUSK, timeOfDay } from '@/sim/config';
import { labelEls, placeEls } from '@/world/shared';
import { colorOf } from '@/minds/models';
import { isOffline } from '@/minds/offline';
import { useTitles } from './Fortune';
import type { Agent } from '@/sim/types';
import { fate, IconBtn, money, Portrait, Tip } from './bits';

export const SPEEDS = [1, 2, 4, 8];
const WX = { clear: 'clear', cloudy: 'cloudy', rain: 'rain', storm: 'storm', snow: 'snow', fog: 'fog' };

function SunArc({ t }: { t: number }) {
  const tod = timeOfDay(t), day = tod >= DAWN && tod <= DUSK, p = day ? (tod - DAWN) / (DUSK - DAWN) : ((tod - DUSK + 1) % 1) / (1 - DUSK + DAWN), a = Math.PI * (1 - p), x = 22 + Math.cos(a) * 17, y = 21 - Math.sin(a) * 15;
  return <svg width="44" height="27" viewBox="0 0 44 27" aria-hidden><path d="M5 21a17 15 0 0 1 34 0" fill="none" stroke="var(--line2)" strokeWidth="1.2" /><path d="M1 22.500h42" stroke="var(--line2)" strokeWidth="1.2" />{day ? <circle cx={x} cy={y} r="4.600" fill="var(--sky)" /> : <path d={`M${x + 1.500} ${y - 4.500}a4.600 4.600 0 1 0 3 7.200 4 4 0 0 1-3-7.200z`} fill="var(--sky)" />}</svg>;
}

export function TopBar() {
  const g = useGame(), u = useUI(), w = g.sim!.w, S = g.sim!.season, part = ['Early', 'Mid', 'Late'][(dayOf(w.t) - 1) % DAYS_PER_SEASON] ?? '', live = g.sim!.living.some((a) => !isOffline(a.model)), f = Math.min(1, g.spent / g.settings.budget);
  const waiting = g.waitingOn && !g.paused ? w.agents[g.waitingOn]?.name : null;
  return <>
    <Tip text="Timelines" k="T"><button className="brand" onClick={() => u.set({ overlay: 'timelines' })}><b>{w.genesis.name}</b><span><GitBranch size={13} />{g.meta!.name}</span></button></Tip>
    <div className="dial panel">
      <SunArc t={w.t} />
      <div><div className="day">Day {dayOf(w.t)}<span className="t-mute" style={{ font: '450 12.5px var(--sans)', marginLeft: 8 }}>{clock(w.t)}</span></div><div className="wx">{g.skip ? 'Looking for a turning point' : waiting ? `Waiting for ${waiting}` : `${part} ${S}, ${WX[w.weather]}`}</div></div>
      <div className="ctl">
        <IconBtn icon={g.paused ? Play : Pause} tip={g.paused ? 'Resume' : 'Pause'} k="Space" on={g.paused} onClick={() => game.togglePause()} />
        {SPEEDS.map((s, i) => <Tip key={s} text={`${s} times speed`} k={`${i + 1}`}><button className="speed" data-on={g.speed === s && !g.paused && !g.skip ? 1 : 0} aria-pressed={g.speed === s} onClick={() => game.setSpeed(s)}>{s}×</button></Tip>)}
        <IconBtn icon={FastForward} tip={g.skip ? 'Stop here' : 'Skip to the next turning point'} k="G" on={!!g.skip} onClick={() => game.skipAhead()} />
      </div>
    </div>
    <div className="tools panel">
      {live && <Tip text={<>{money(g.spent)} of {money(g.settings.budget)} spent on this timeline.{g.inflight ? ` ${g.inflight} thinking now.` : ''}</>}><button className="purse" data-hot={f > 0.85 ? 1 : 0} onClick={() => u.set({ overlay: 'settings' })}><span className="flex justify-between gap-2 text-[12.5px]"><b className="font-semibold">{money(g.spent)}</b><span className="t-mute">{money(g.settings.budget)}</span></span><span className="bar"><i style={{ width: `${f * 100}%` }} /></span></button></Tip>}
      <IconBtn icon={Clapperboard} tip="Sit back and watch" k="C" on={u.director} onClick={() => u.set({ director: !u.director, selected: null, caption: '' })} />
      <IconBtn icon={ScrollText} tip="Chronicle" k="J" on={u.feed && !u.director && !u.selected && !u.place} onClick={() => (u.selected || u.place ? u.set({ selected: null, place: null, following: false, feed: true }) : u.set(u.director ? { director: false, feed: true } : { feed: !u.feed }))} />
      <IconBtn className="opt" icon={Waypoints} tip="Who trusts whom" k="B" on={u.bonds} onClick={() => u.set({ bonds: !u.bonds })} />
      <IconBtn icon={Telescope} tip="Observatory" k="O" onClick={() => u.set({ overlay: 'observatory' })} />
      <IconBtn className="opt" icon={Cmd} tip="Commands" k="⌘K" onClick={() => u.set({ palette: true })} />
      <IconBtn className="opt" icon={Camera} tip="Take a postcard" k="I" onClick={() => u.set({ postcard: 'shoot' })} />
      <IconBtn className="opt" icon={u.sound ? Volume2 : VolumeX} tip={u.sound ? 'Mute' : 'Sound on'} k="M" onClick={() => u.keep({ sound: !u.sound })} />
      <IconBtn icon={Settings2} tip="Settings" onClick={() => u.set({ overlay: 'settings' })} />
    </div>
  </>;
}

const fighting = (a: Agent, t: number) => !!a.foe && t - a.foe.t < 40;
export function Roster() {
  const g = useGame(), T = useTitles(), w = g.sim!.w, sel = useUI((s) => s.selected), select = useUI((s) => s.select), L = g.sim!.w.order.map((i) => g.sim!.w.agents[i]).sort((a, b) => +b.alive - +a.alive);
  return <nav className="roster panel scroll" aria-label="Inhabitants">{L.map((a) => <button key={a.id} className="soul" data-on={sel === a.id ? 1 : 0} data-dead={a.alive ? 0 : 1} aria-label={a.name} onClick={() => select(sel === a.id ? null : a.id)}><Portrait a={a} size={38} /><div className="min-w-0"><b className={a.awaiting ? 'thinking' : ''}>{a.name}{T.has(a.id) && <span className="epi"> {T.get(a.id)!.name}</span>}</b><small>{a.alive ? a.act.label || 'idle' : fate(a, w.agents)}</small>{a.alive && <span className="vit" data-fight={fighting(a, w.t) ? 1 : 0} role="meter" aria-label={`${a.name}'s health`} aria-valuenow={Math.round(a.health)}><i style={{ width: `${a.health}%` }} /></span>}</div></button>)}</nav>;
}

/** Names, speech and place names live in the DOM so type stays crisp; the camera moves them. */
export function Labels() {
  const g = useGame(), w = g.sim?.w; if (!w || !g.meta) return null;
  return <div className="labels" aria-hidden>
    {Object.values(w.communities).filter((c) => c.members.length).map((c) => <div key={c.id} className="town" ref={(e) => { if (e) placeEls.set(c.id, e); else placeEls.delete(c.id); }}><span>{c.name}</span></div>)}
    {g.sim!.living.map((a) => <div key={a.id} className="tag" ref={(e) => { if (e) labelEls.set(a.id, e); else labelEls.delete(a.id); }}><div className="say" /><div className="muse" /><div className="nm"><i style={{ background: colorOf(a.model) }} /><span>{a.name}</span></div></div>)}
  </div>;
}

export function Notices() {
  const g = useGame(); const [more, setMore] = useState(0.5);
  return <div className="notes" role="status">{g.notices.map((n) => <div key={n.id} className="note panel"><p>{n.text}</p>{n.action === 'budget' ? <div className="flex gap-2 items-center"><button className="btn sm key" onClick={() => { game.raiseBudget(more); setMore(more); }}>Add {money(more)}</button><button className="btn sm" onClick={() => game.letInstinct()}>Let instinct take over</button></div> : <button className="btn sm" onClick={() => game.dismiss(n.id)}>Dismiss</button>}</div>)}</div>;
}

export function Caption() {
  const c = useUI((s) => s.caption), on = useUI((s) => s.director), last = useRef(''); const [t, setT] = useState('');
  useEffect(() => { if (c !== last.current) { last.current = c; setT(c); } }, [c]);
  return on && t ? <div key={t} className="caption">{t.length > 170 ? `${t.slice(0, 168)}…` : t}</div> : null;
}
