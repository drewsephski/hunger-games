'use client';
import { CloudRain, Swords, Flame, Gem, Megaphone, Package, Sparkle, Sprout, Sun, UserPlus, Zap, type LucideIcon } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { game } from '@/game/game';
import { useGame, useUI, type Power } from '@/game/ui-store';
import type { GodCommand, NodeKind, Weather } from '@/sim/types';
import { ModelMenu, modelName, Tip } from './bits';

const HINT: Record<string, string> = { lightning: 'Click where the lightning should fall.', meteor: 'Click where the star should land.', cache: 'Click where the crate should wash up.', arms: 'Click where the weapons should fall.', spawn: 'Click where they should wake up.', grow: 'Click where it should grow.' };
function Menu({ icon: I, tip, children }: { icon: LucideIcon; tip: string; children: (close: () => void) => ReactNode }) {
  const [open, set] = useState(false);
  return <Popover.Root open={open} onOpenChange={set}><Tip text={tip} side="top"><Popover.Trigger asChild><button className="icon" data-on={open ? 1 : 0} aria-label={tip}><I size={18} strokeWidth={1.7} /></button></Popover.Trigger></Tip><Popover.Portal><Popover.Content className="pop p-1.5" side="top" sideOffset={12} collisionPadding={12}>{children(() => set(false))}</Popover.Content></Popover.Portal></Popover.Root>;
}
const Row = ({ t, d, onClick }: { t: string; d?: string; onClick: () => void }) => <button className="block w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--wash2)]" onClick={onClick}><span className="font-[550] block">{t}</span>{d && <span className="t-mute text-xs">{d}</span>}</button>;

export function Powers() {
  const u = useUI(), g = useGame(); const [say, setSay] = useState('');
  const aim = (power: Power) => u.set({ power: u.power === power ? null : power, director: false }), do_ = (c: GodCommand, close: () => void) => { game.command(c); close(); };
  const Aim = ({ p, icon: I, tip }: { p: Power; icon: LucideIcon; tip: string }) => <Tip text={tip} side="top"><button className="icon" data-on={u.power === p ? 1 : 0} aria-label={tip} aria-pressed={u.power === p} onClick={() => aim(p)}><I size={18} strokeWidth={1.7} /></button></Tip>;
  return <>
    {u.power && <div className="hint panel">{u.power === 'spawn' ? `${modelName(u.spawnModel)}. ` : ''}{HINT[u.power.split(':')[0]]} <span className="t-mute">Shift for several, Esc to stop.</span></div>}
    <div className="powers panel" role="toolbar" aria-label="Powers" data-under={u.selected || u.place || u.feed ? 1 : 0}>
      <Menu icon={UserPlus} tip="Breathe life into someone">{(close) => <div className="w-[min(380px,calc(100vw-40px))] -m-1.5"><ModelMenu onPick={(id) => { u.set({ power: 'spawn', spawnModel: id, director: false }); close(); }} /></div>}</Menu>
      <Menu icon={Megaphone} tip="Speak from the sky">{(close) => <form className="w-[320px] p-2" onSubmit={(e) => { e.preventDefault(); if (say.trim()) { do_({ type: 'proclaim', text: say.trim() }, close); setSay(''); } }}><label className="label block mb-1.5" htmlFor="sky">Everyone alive will hear this</label><textarea id="sky" className="field" rows={3} maxLength={240} autoFocus value={say} onChange={(e) => setSay(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); } }} /><button className="btn key w-full mt-2" disabled={!say.trim()}>Speak</button></form>}</Menu>
      <span className="sep" />
      <Menu icon={CloudRain} tip="Weather">{(close) => <div className="w-44">{([['clear', 'Clear skies'], ['rain', 'Rain'], ['storm', 'Storm'], ['fog', 'Fog'], ['snow', 'Snow']] as [Weather, string][]).map(([k, t]) => <Row key={k} t={t} onClick={() => do_({ type: 'weather', weather: k, days: 0.7 }, close)} />)}</div>}</Menu>
      <Menu icon={Sun} tip="Seasons and fortune">{(close) => <div className="w-64"><Row t="Turn the season" d={`End ${g.sim!.season} now`} onClick={() => do_({ type: 'skip-season' }, close)} /><Row t="Bless the land" d="Every bush, shoal and field fills up" onClick={() => do_({ type: 'bounty' }, close)} /><Row t="Blight the land" d="Wild food and crops wither" onClick={() => do_({ type: 'blight' }, close)} /></div>}</Menu>
      <Menu icon={Sprout} tip="Raise something from the ground">{(close) => <div className="w-48">{([['grove', 'A grove'], ['thicket', 'Berry bushes'], ['outcrop', 'Stone'], ['vein', 'An ore vein'], ['herbs', 'Healing herbs'], ['shoal', 'A shoal of fish']] as [NodeKind, string][]).map(([k, t]) => <Row key={k} t={t} onClick={() => { u.set({ power: `grow:${k}`, director: false }); close(); }} />)}</div>}</Menu>
      <Aim p="cache" icon={Package} tip="Wash a crate ashore, open to whoever finds it" />
      <Aim p="arms" icon={Swords} tip="Drop a crate of weapons and let them sort it out" />
      <Tip text="Amber: a rare thing of no use at all. See what they make of it." side="top"><button className="icon" data-on={u.power === 'grow:amber' ? 1 : 0} aria-label="Raise an amber seam" onClick={() => aim('grow:amber')}><Gem size={18} strokeWidth={1.7} /></button></Tip>
      <span className="sep" />
      <Aim p="lightning" icon={Zap} tip="Lightning" />
      <Aim p="meteor" icon={Flame} tip="Bring down a star" />
      <Tip text="Hang a comet in the sky. It means nothing, but they do not know that." side="top"><button className="icon" aria-label="Hang a comet" onClick={() => game.command({ type: 'omen' })}><Sparkle size={18} strokeWidth={1.7} /></button></Tip>
    </div>
  </>;
}
