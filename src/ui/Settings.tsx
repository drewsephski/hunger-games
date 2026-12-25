'use client';
import { X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { game, type Settings as S } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { IconBtn, money, Range, Seg } from './bits';

export function Settings() {
  const g = useGame(), u = useUI(), s = g.settings, put = (p: Partial<S>) => { Object.assign(game.settings, p); game.emit(); };
  return <Dialog.Root open onOpenChange={(o) => !o && u.set({ overlay: null })}><Dialog.Portal><Dialog.Overlay className="scrim" /><Dialog.Content aria-describedby={undefined} className="pop fixed left-1/2 top-1/2 w-[min(470px,calc(100vw-24px))] max-h-[88dvh] scroll p-5" style={{ translate: '-50% -50%' }}>
    <div className="flex items-center mb-4"><Dialog.Title className="t-display text-[22px] flex-1">Settings</Dialog.Title><IconBtn icon={X} tip="Close" onClick={() => u.set({ overlay: null })} /></div>
    <div className="grid gap-5">
      <div className="f"><div className="label flex justify-between"><span>Spending limit for this timeline</span><span className="t-sky">{money(s.budget)}</span></div><Range label="Spending limit" min={Math.max(0.05, Math.ceil(g.spent * 20) / 20)} max={Math.max(5, u.server?.cap ?? 0)} step={0.05} value={s.budget} onChange={(budget) => put({ budget })} /><p className="t-mute mt-1">{money(g.spent)} spent here. The server also refuses to pass {money(u.server?.cap ?? 0)} between restarts.</p></div>
      <div className="f"><div className="label">Reasoning effort</div><Seg label="Effort" value={s.effort} onChange={(effort) => put({ effort })} options={[{ v: 'none', label: 'None' }, { v: 'low', label: 'Low' }, { v: 'medium', label: 'Medium' }, { v: 'high', label: 'High' }]} /></div>
      <div className="f"><div className="label">Clock</div><Seg label="Clock" value={s.pace} onChange={(pace) => put({ pace })} options={[{ v: 'flow', label: 'Flowing' }, { v: 'fair', label: 'Fair' }]} /><p className="t-mute mt-2">{s.pace === 'fair' ? 'Every decision takes the same in-world time, and the clock waits for late answers. Speed is no advantage.' : 'The world never waits. Models that answer slowly act later.'}</p></div>
      <div className="f"><div className="label flex justify-between"><span>Minds thinking at once</span><span className="t-sky">{s.concurrency}</span></div><Range label="Concurrent requests" min={1} max={10} step={1} value={s.concurrency} onChange={(concurrency) => put({ concurrency })} /></div>
      <div className="f"><div className="label">Decisions by</div><Seg label="Decisions" value={g.autopilot ? 'i' : 'm'} onChange={(v) => { game.autopilot = v === 'i'; game.emit(); }} options={[{ v: 'm', label: 'Their own minds' }, { v: 'i', label: 'Instinct', tip: 'Everyone runs on the offline planner. Free.' }]} /></div>
      <div className="f"><div className="label flex justify-between"><span>Sound</span><span className="t-sky">{u.sound ? `${Math.round(u.volume * 100)}%` : 'Muted'}</span></div><Range label="Volume" min={0} max={1} step={0.05} value={u.sound ? u.volume : 0} onChange={(volume) => u.keep({ volume, sound: volume > 0 })} /></div>
      <div className="f"><div className="label">Morning recap</div><Seg label="Morning recap" value={u.recaps ? 'y' : 'n'} onChange={(v) => u.keep({ recaps: v === 'y' })} options={[{ v: 'y', label: 'Every dawn' }, { v: 'n', label: 'Never' }]} /></div>
      <div className="f"><div className="label">Private thoughts in the world</div><Seg label="Private thoughts" value={u.thoughts ? 'y' : 'n'} onChange={(v) => u.set({ thoughts: v === 'y' })} options={[{ v: 'n', label: 'The one you follow' }, { v: 'y', label: 'Everyone' }]} /></div>
      <div className="f"><div className="label">Picture</div><Seg label="Quality" value={u.quality} onChange={(quality) => u.set({ quality })} options={[{ v: 'auto', label: 'Adapts' }, { v: 'high', label: 'Finest' }, { v: 'low', label: 'Lightest' }]} /></div>
      <div className="f"><div className="label">Names in the world</div><Seg label="Names" value={u.labels ? 'y' : 'n'} onChange={(v) => u.set({ labels: v === 'y' })} options={[{ v: 'y', label: 'Shown' }, { v: 'n', label: 'Hidden' }]} /></div>
      <button className="btn" onClick={() => { game.leave(); u.set({ overlay: null, selected: null, place: null, director: false, power: null }); }}>Save and return to the beginning</button>
    </div></Dialog.Content></Dialog.Portal></Dialog.Root>;
}
