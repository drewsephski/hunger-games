'use client';
import { Command } from 'cmdk';
import { Cherry, Croissant, Fish, Gem, Hammer, Leaf, Mountain, MoveUpRight, Pickaxe, Sword, TreePine, Wheat, type LucideIcon } from 'lucide-react';
import { Popover, Tooltip } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { game } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { BASELINES, isOffline } from '@/minds/offline';
import { CHEAP, colorOf, labName, LABS, labOf, shortName } from '@/minds/models';
import { clock, dayOf } from '@/sim/config';
import type { Agent, Bag, Item } from '@/sim/types';

export const SKIN = ['#f2cfb1', '#e0ac86', '#c68a5f', '#a56b45', '#7d4c30', '#573524'], HAIR = ['#2a1d16', '#54331f', '#8a5a30', '#c99a55', '#b9502c', '#8f8b87', '#e6dfd2'];
export const when = (t: number) => `Day ${dayOf(t)}, ${clock(t)}`;
export const money = (n: number) => (n === 0 ? '$0' : n < 0.01 ? `$${n.toFixed(4)}` : n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
export const secs = (ms: number) => (ms ? `${(ms / 1000).toFixed(1)}s` : '');
export const num = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 10000 ? `${Math.round(n / 1000)}k` : n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 1 : 0 }));
/** Prefer the catalogue's own name for a model; fall back to its id. */
export const modelName = (id: string) => { const m = game.catalogue.find((x) => x.id === id); return isOffline(id) ? shortName(id) : m ? m.name.replace(/^[^:]+:\s*/, '') : shortName(id); };

/** A small painted bust ringed by hunger, so trouble shows at a glance. */
export function Portrait({ a, size = 34 }: { a: Agent; size?: number }) {
  const worst = Math.max(0, Math.min(a.food, a.energy, a.warmth, a.health)) / 100, c = colorOf(a.model), R = 17.4, L = 2 * Math.PI * R, hair = HAIR[a.look.hair], id = `p${a.id}${size}`;
  return <svg width={size} height={size} viewBox="0 0 38 38" aria-hidden style={{ flex: 'none' }}>
    <defs><clipPath id={id}><circle cx="19" cy="19" r="14.6" /></clipPath></defs>
    <circle cx="19" cy="19" r="14.6" fill={`color-mix(in srgb, ${c} 26%, #0e1718)`} />
    <g clipPath={`url(#${id})`} opacity={a.alive ? 1 : 0.5}><path d="M6 38c0-9 6-12.5 13-12.5S32 29 32 38z" fill={c} /><circle cx="19" cy="18.4" r="7" fill={SKIN[a.look.skin]} />
      {a.look.style % 4 === 0 ? <path d="M11.4 19c-.6-8 3.6-10 7.6-10s8.300 2 7.600 10c-1.200-4-3-5.400-7.600-5.400s-6.400 1.400-7.600 5.400z" fill={hair} /> : a.look.style % 4 === 1 ? <path d="M11.300 25c-1.400-12 2-16 7.700-16s9.100 4 7.700 16c-2.200-2-1.600-8-2.900-10.400-3 .8-6.600.8-9.600 0-1.300 2.400-.7 8.400-2.900 10.400z" fill={hair} /> : a.look.style % 4 === 2 ? <g fill={hair}><circle cx="19" cy="8.300" r="3.100" /><path d="M11.700 17.500c0-5.500 3-7.700 7.300-7.700s7.300 2.200 7.300 7.700c-2-3.200-4-4-7.300-4s-5.300.8-7.300 4z" /></g> : <path d="M12 16.500c.4-5 3.300-6.700 7-6.700 4 0 6.700 2 7 6.700-4-1.400-9-3.200-14 0z" fill={hair} />}</g>
    <circle cx="19" cy="19" r={R} fill="none" stroke="rgba(237,232,220,.14)" strokeWidth="2" />
    {a.alive && <circle cx="19" cy="19" r={R} fill="none" stroke={worst < 0.28 ? 'var(--bad)' : c} strokeWidth="2" strokeLinecap="round" strokeDasharray={`${L * worst} ${L}`} transform="rotate(-90 19 19)" style={{ transition: 'stroke-dasharray .5s' }} />}
  </svg>;
}

export const Dot = ({ id }: { id: string }) => <i className="dot" style={isOffline(id) ? { background: 'transparent', boxShadow: `inset 0 0 0 2.5px ${colorOf(id)}` } : { background: colorOf(id) }} />;

export function Tip({ text, k, children, side = 'bottom' }: { text: ReactNode; k?: string; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return <Tooltip.Root><Tooltip.Trigger asChild>{children}</Tooltip.Trigger><Tooltip.Portal><Tooltip.Content className="tip" side={side} sideOffset={8} collisionPadding={10}>{text}{k && <kbd>{k}</kbd>}</Tooltip.Content></Tooltip.Portal></Tooltip.Root>;
}
export function IconBtn({ icon: I, tip, k, on, onClick, side, className = '' }: { icon: LucideIcon; tip: string; k?: string; on?: boolean; onClick?: () => void; side?: 'top' | 'bottom' | 'left' | 'right'; className?: string }) {
  return <Tip text={tip} k={k} side={side}><button className={`icon ${className}`} data-on={on ? 1 : 0} aria-label={tip} aria-pressed={on} onClick={onClick}><I size={17} strokeWidth={1.75} /></button></Tip>;
}
export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { v: T; label: string; tip?: string }[]; label: string }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map((o) => { const b = <button key={o.v} type="button" role="radio" aria-checked={value === o.v} data-on={value === o.v ? 1 : 0} onClick={() => onChange(o.v)}>{o.label}</button>; return o.tip ? <Tip key={o.v} text={o.tip}>{b}</Tip> : b; })}</div>;
}
export function Range({ value, min, max, step, onChange, label }: { value: number; min: number; max: number; step: number; onChange: (n: number) => void; label: string }) {
  return <input type="range" className="range" aria-label={label} min={min} max={max} step={step} value={value} style={{ '--p': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(+e.target.value)} />;
}

const ICON: Record<Item, [LucideIcon, string]> = { berries: [Cherry, '#e58088'], fish: [Fish, '#8fbcd6'], grain: [Wheat, '#e2bd63'], bread: [Croissant, '#dba468'], wood: [TreePine, '#a9855d'], stone: [Mountain, '#b3b0aa'], ore: [Pickaxe, '#c98662'], tool: [Hammer, '#cbd0d2'], herbs: [Leaf, '#97c78c'], amber: [Gem, '#f0ab3c'], spear: [MoveUpRight, '#d9c3a0'], blade: [Sword, '#d5dde2'] };
export function Goods({ bag, empty = 'Nothing' }: { bag: Bag; empty?: string }) {
  const L = Object.entries(bag).filter(([, n]) => n! >= 1) as [Item, number][]; if (!L.length) return <span className="t-mute">{empty}</span>;
  return <div className="flex flex-wrap gap-x-3.5 gap-y-1.5">{L.map(([k, n]) => { const [I, c] = ICON[k]; return <span key={k} className="inline-flex items-center gap-1.5"><I size={14} color={c} strokeWidth={2} />{Math.floor(n)} {k}</span>; })}</div>;
}

/** Searchable list of every mind: offline baselines first, then OpenRouter's live catalogue. */
const price = (m: { id: string; prompt: number; completion: number }) => (m.id.endsWith(':free') ? 'free, rate limited' : `$${m.prompt < 1 ? m.prompt.toFixed(2) : m.prompt.toFixed(1)} in, $${m.completion < 10 ? m.completion.toFixed(m.completion < 1 ? 2 : 1) : Math.round(m.completion)} out`);
export function ModelMenu({ onPick }: { onPick: (id: string) => void }) {
  useGame(); const live = useUI((s) => s.server?.live), groups = new Map<string, typeof game.catalogue>();
  if (live) for (const m of game.catalogue) { const l = labOf(m.id); if (!groups.has(l)) groups.set(l, []); groups.get(l)!.push(m); }
  const order = [...groups.keys()].sort((a, b) => (a in LABS ? Object.keys(LABS).indexOf(a) : 99) - (b in LABS ? Object.keys(LABS).indexOf(b) : 99));
  return <Command loop filter={(v, s) => (s.toLowerCase().split(/\s+/).every((w) => v.toLowerCase().includes(w)) ? 1 : 0)}>
    <Command.Input autoFocus placeholder={live ? `Search ${game.catalogue.length} live models` : 'Search minds'} />
    <Command.List><Command.Empty>No model by that name.</Command.Empty>
      <Command.Group heading="Offline baselines, free">{(Object.keys(BASELINES) as (keyof typeof BASELINES)[]).map((id) => <Command.Item key={id} value={`offline ${BASELINES[id].name}`} onSelect={() => onPick(id)}><Dot id={id} /><div><div className="font-[550]">{BASELINES[id].name}</div><div className="t-mute text-xs">{BASELINES[id].blurb}</div></div></Command.Item>)}</Command.Group>
      {live && <Command.Group heading="Cheapest that play well">{CHEAP.map((id) => game.catalogue.find((m) => m.id === id)).filter((m) => !!m).map((m) => <Command.Item key={`c${m.id}`} value={`cheap ${m.id} ${m.name}`} onSelect={() => onPick(m.id)}><Dot id={m.id} /><span className="flex-1 truncate">{modelName(m.id)}</span><span className="t-mute text-xs">{price(m)}</span></Command.Item>)}</Command.Group>}
      {order.map((l) => <Command.Group key={l} heading={LABS[l]?.name ?? l}>{groups.get(l)!.map((m) => <Command.Item key={m.id} value={`${m.id} ${m.name}`} onSelect={() => onPick(m.id)}><Dot id={m.id} /><span className="flex-1 truncate">{modelName(m.id)}</span><span className="t-mute text-xs">{price(m)}</span></Command.Item>)}</Command.Group>)}
    </Command.List>
  </Command>;
}
export function ModelPicker({ children, onPick, side = 'bottom' }: { children: ReactNode; onPick: (id: string) => void; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  return <Popover.Root open={open} onOpenChange={setOpen}><Popover.Trigger asChild>{children}</Popover.Trigger><Popover.Portal><Popover.Content className="pop w-[min(400px,calc(100vw-24px))]" side={side} align="start" sideOffset={8} collisionPadding={12}><ModelMenu onPick={(id) => { onPick(id); setOpen(false); }} /></Popover.Content></Popover.Portal></Popover.Root>;
}
export const ModelLine = ({ id }: { id: string }) => <span className="flex items-center gap-1.5 min-w-0"><Dot id={id} /><span className="truncate">{modelName(id)}</span><span className="t-mute flex-none">{isOffline(id) ? 'offline' : labName(id)}</span></span>;
export const download = (name: string, text: string) => { const u = URL.createObjectURL(new Blob([text], { type: 'application/json' })), a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); };

/** How a life ended, in a few words. */
export const fate = (a: Agent, all: Record<string, Agent>) => { const k = a.slainBy ? all[a.slainBy]?.name : null; return k ? `killed by ${k}` : `died of ${a.cause}`; };
