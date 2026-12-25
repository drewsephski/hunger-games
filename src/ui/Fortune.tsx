'use client';
import { Check, Download, Sparkle, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useMemo, useState } from 'react';
import { game } from '@/game/game';
import type { Prophecy } from '@/game/prophecy';
import { sagaText, titles, type Page } from '@/game/saga';
import { useGame, useUI } from '@/game/ui-store';
import { pretty } from '@/game/words';
import { clock, dayOf } from '@/sim/config';
import { download, IconBtn } from './bits';

const dot = (s: string) => pretty(s).replace(/([^.!?”])$/, '$1.');

function Card({ p }: { p: Prophecy }) {
  const t = game.sim!.w.t, over = p.answer !== null, locked = over || t >= p.closes, hit = over && p.pick === p.answer;
  return <div className="proph" data-over={over ? 1 : 0}><p className="ask">{pretty(p.q)}</p>
    <div className="opts" role="radiogroup" aria-label={p.q}>{p.opts.map((o, i) => <button key={o} role="radio" aria-checked={p.pick === i} disabled={locked} data-on={p.pick === i ? 1 : 0} data-true={p.answer === i ? 1 : 0} onClick={() => game.foresee(p.id, i)}>{p.answer === i && <Check size={13} strokeWidth={2.6} />}{o}</button>)}</div>
    <p className="t-mute text-xs mt-2">{p.void ? 'Nothing settled it, so it does not count.' : over ? (hit ? 'You foresaw it.' : 'Not as you foresaw.') : locked ? `Sealed. Known by day ${dayOf(p.due)}, ${clock(p.due)}.` : `You can change your mind until ${clock(p.closes)}.`}</p></div>;
}
export function Prophecies() {
  const g = useGame(), s = g.score, t = g.sim!.w.t, open = g.prophecies.filter((p) => p.answer === null && (p.pick !== null || t < p.closes)), past = g.prophecies.filter((p) => p.answer !== null && p.pick !== null);
  return <div className="scroll flex-1 px-4 pb-5">
    <div className="grid grid-cols-3 gap-2 pt-2 pb-4">{([['Points', s.points], ['Foreseen', `${s.hits} of ${s.asked}`], ['Best run', s.best]] as [string, string | number][]).map(([k, v]) => <div key={k}><div className="t-display text-[23px] leading-tight">{v}</div><div className="t-mute text-xs">{k}</div></div>)}</div>
    {open.map((p) => <Card key={p.id} p={p} />)}
    {!open.length && <p className="t-soft py-3">Nothing to foresee right now. New questions come at every dawn.</p>}
    {past.length > 0 && <><div className="dayrule !px-0">Settled</div>{past.map((p) => <Card key={p.id} p={p} />)}</>}
    <p className="t-mute text-xs mt-4">The world’s own counters settle these. Nobody on the island knows you are guessing.</p>
  </div>;
}

export function Saga() {
  const g = useGame(), w = g.sim!.w; let season = '';
  const Leaf = ({ p }: { p: Page }) => { const turn = p.season !== season; season = p.season; return <section>{turn && <h3 className="chapter">{p.season}</h3>}<p className="leaf"><b>Day {p.day}.</b> {p.lines.length ? p.lines.map(dot).join(' ') : 'A quiet day.'}</p>{p.quote && <blockquote>“{pretty(p.quote.text)}”<cite>{p.quote.who}</cite></blockquote>}</section>; };
  return <><div className="scroll flex-1 px-5 pb-6">{g.pages.length ? g.pages.map((p) => <Leaf key={p.t} p={p} />) : <p className="t-soft py-3">The first page is written at the next dawn.</p>}</div>
    {g.pages.length > 0 && <div className="p-3 border-t border-[var(--line)]"><button className="btn w-full" onClick={() => download(`${w.genesis.name}-saga.txt`, sagaText(w, g.pages, pretty))}><Download size={15} />Save the saga as text</button></div>}</>;
}

/** Yesterday, in one glance. Leaves by itself. */
function Recap() {
  const g = useGame(), u = useUI(), r = g.recap, [gone, setGone] = useState(0), id = r?.t ?? 0;
  useEffect(() => { if (!id) return; const h = setTimeout(() => setGone(id), g.speed >= 4 ? 9000 : 17000); return () => clearTimeout(h); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!r || gone === id || !u.recaps || g.skip) return null; const open = g.prophecies.filter((p) => p.answer === null && p.pick === null && g.sim!.w.t < p.closes).length, n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  return <article className="recap panel" key={id} aria-label={`Day ${r.day} in short`}><header><h2>Day {r.day}, as it was</h2><IconBtn icon={X} tip="Dismiss" side="top" onClick={() => setGone(id)} /></header>
    {r.lines.length ? <ul>{r.lines.slice(0, 4).map((l, i) => <li key={i} style={{ animationDelay: `${0.15 + i * 0.12}s` }}>{dot(l)}</li>)}</ul> : <p className="t-soft">A quiet day. Nobody did anything they will be remembered for.</p>}
    {r.quote && <p className="t-serif text-[15.5px] leading-snug mt-2.5">“{pretty(r.quote.text)}” <span className="t-mute not-italic" style={{ font: '450 12.5px var(--sans)' }}>{r.quote.who}</span></p>}
    <p className="t-mute text-xs mt-2.5">{n(r.pop, 'soul')} alive, {n(r.built, 'building')} finished, {n(r.kind, 'kindness', 'kindnesses')}, {n(r.harm, 'cruelty', 'cruelties')}</p>
    {open > 0 && <button className="btn sm mt-3" onClick={() => u.set({ tab: 'prophecies', feed: true, selected: null, place: null, director: false })}><Sparkle size={13} />Foresee today ({open})</button>}
  </article>;
}

const TIPS: { id: string; t: string; k?: string }[] = [{ id: 'meet', t: 'Click someone to read their mind' }, { id: 'foresee', t: 'Foresee something', k: 'P' }, { id: 'skip', t: 'Skip to the next turning point', k: 'G' }, { id: 'bonds', t: 'See who trusts whom', k: 'B' }, { id: 'power', t: 'Use a power from the bar below' }];
function Tips() {
  const g = useGame(), u = useUI(), did = (id: string) => ({ meet: !!u.selected, foresee: g.prophecies.some((p) => p.pick !== null), skip: !!g.skip || !!g.arrived, bonds: u.bonds, power: g.sim!.w.inputs.some((i) => 'god' in i) })[id], now = TIPS.filter((t) => !u.tips.includes(t.id) && did(t.id)).map((t) => t.id).join();
  useEffect(() => { if (now) u.keep({ tips: [...u.tips, ...now.split(',')] }); }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  if (TIPS.every((t) => u.tips.includes(t.id))) return null;
  return <section className="tips panel"><header><h2>Things to try</h2><IconBtn icon={X} tip="Do not show again" side="top" onClick={() => u.keep({ tips: TIPS.map((t) => t.id) })} /></header>{TIPS.map((t) => <p key={t.id} data-done={u.tips.includes(t.id) ? 1 : 0}><Check size={14} strokeWidth={2.4} /><span>{t.t}</span>{t.k && <kbd>{t.k}</kbd>}</p>)}</section>;
}
export function Corner() {
  const g = useGame(), u = useUI(); const r = g.recap && u.recaps;
  return <div className="corner" data-dir={u.director ? 1 : 0} data-under={u.selected || u.place || (u.feed && !u.director) ? 1 : 0}>{r ? <Recap /> : null}{!u.director && !g.recap && <Tips />}</div>;
}

export const useTitles = () => { const g = useGame(), w = g.sim!.w, k = Math.floor(w.t / 100); return useMemo(() => titles(w), [w, k]); }; // eslint-disable-line react-hooks/exhaustive-deps

export function Postcard() {
  const u = useUI(), src = u.postcard; if (!src || src === 'shoot') return null; const close = () => u.set({ postcard: null }), w = game.sim!.w;
  return <Dialog.Root open onOpenChange={(o) => !o && close()}><Dialog.Portal><Dialog.Overlay className="scrim" /><Dialog.Content aria-describedby={undefined} className="post"><Dialog.Title className="sr-only">Postcard</Dialog.Title>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={src} alt={`${w.genesis.name} on day ${dayOf(w.t)}`} /><div className="flex gap-2 justify-center mt-5"><a className="btn key" href={src} download={`${w.genesis.name}-day-${dayOf(w.t)}.jpg`}><Download size={15} />Save postcard</a><button className="btn" onClick={close}>Close</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>;
}
