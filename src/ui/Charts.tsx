'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DAY } from '@/sim/config';
import { num, when } from './bits';

export interface Series { id: string; name: string; color: string; dash?: boolean; pts: [number, number][] }
/** Line chart: one axis, direct end labels when they fit, crosshair with every value. */
export function Lines({ series, height = 230, unit = '' }: { series: Series[]; height?: number; unit?: string }) {
  const box = useRef<HTMLDivElement>(null), [W, setW] = useState(760); useEffect(() => { const o = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width)))); if (box.current) o.observe(box.current); return () => o.disconnect(); }, []);
  const H = height, L = 38, R = 118, T = 12, B = 24; const [hx, setHx] = useState<number | null>(null);
  const { x0, x1, y0, y1, ticks } = useMemo(() => {
    const X = series.flatMap((s) => s.pts.map((p) => p[0])), Y = series.flatMap((s) => s.pts.map((p) => p[1])), hi = Math.max(1, ...Y), lo = Math.min(0, ...Y), raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw)!; const a = Math.floor(lo / st) * st, b = Math.ceil(hi / st) * st, t: number[] = []; for (let v = a; v <= b + 1e-9; v += st) t.push(+v.toFixed(6));
    return { x0: Math.min(...X), x1: Math.max(...X, Math.min(...X) + 1), y0: a, y1: b, ticks: t };
  }, [series]);
  const sx = (t: number) => L + ((t - x0) / (x1 - x0)) * (W - L - R), sy = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  if (!series.some((s) => s.pts.length > 1)) return <div ref={box} className="grid place-items-center text-center t-mute" style={{ height: H }}>Let some time pass and a trend will appear here.</div>;
  const ends = series.filter((s) => s.pts.length).map((s) => ({ s, y: sy(s.pts.at(-1)![1]) })).sort((a, b) => a.y - b.y); for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 15); const over = ends.length ? ends.at(-1)!.y - (H - B + 4) : 0; if (over > 0) for (let i = ends.length - 1; i >= 0; i--) { ends[i].y = Math.min(ends[i].y, H - B + 4 - (ends.length - 1 - i) * 15); }
  const at = (s: Series, t: number) => { let b = s.pts[0]; for (const p of s.pts) if (Math.abs(p[0] - t) < Math.abs(b[0] - t)) b = p; return b; };
  const ht = hx === null ? null : x0 + ((hx - L) / (W - L - R)) * (x1 - x0), days: number[] = [], span = (x1 - x0) / DAY, every = Math.max(1, Math.ceil(span / 9)); for (let d = Math.ceil(x0 / DAY); d * DAY <= x1; d += every) days.push(d);
  return <div ref={box} className="relative">
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label={series.map((s) => `${s.name} ${num(s.pts.at(-1)?.[1] ?? 0)}${unit}`).join(', ')} onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W; setHx(x >= L && x <= W - R ? x : null); }} onPointerLeave={() => setHx(null)}>
      {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} stroke={v === 0 ? 'var(--line2)' : 'var(--line)'} /><text x={L - 7} y={sy(v) + 4} textAnchor="end" fontSize="11" fill="var(--mute)">{num(v)}</text></g>)}
      {days.map((d) => <text key={d} x={sx(d * DAY)} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--mute)">Day {d + 1}</text>)}
      {series.map((s) => <path key={s.id} d={s.pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}`).join('')} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeDasharray={s.dash ? '5 4' : undefined} />)}
      {ends.map(({ s, y }) => <g key={s.id}><circle cx={sx(s.pts.at(-1)![0])} cy={sy(s.pts.at(-1)![1])} r="4" fill={s.color} stroke="#111b1c" strokeWidth="2" /><text x={W - R + 12} y={y + 4} fontSize="12" fill="var(--soft)">{s.name.length > 17 ? `${s.name.slice(0, 16)}…` : s.name}</text></g>)}
      {ht !== null && <g><line x1={hx!} x2={hx!} y1={T} y2={H - B} stroke="var(--line2)" />{series.filter((s) => s.pts.length).map((s) => { const p = at(s, ht); return <circle key={s.id} cx={sx(p[0])} cy={sy(p[1])} r="4" fill={s.color} stroke="#111b1c" strokeWidth="2" />; })}</g>}
    </svg>
    {ht !== null && <div className="pop absolute px-3 py-2 pointer-events-none text-[12.5px]" style={{ animation: 'none', top: 8, left: `${(hx! / W) * 100}%`, transform: hx! > W / 2 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}><div className="t-mute mb-1">{when(ht)}</div>{series.filter((s) => s.pts.length).map((s) => ({ s, v: at(s, ht)[1] })).sort((a, b) => b.v - a.v).map(({ s, v }) => <div key={s.id} className="flex items-center gap-2"><i className="dot" style={{ background: s.color, width: 8, height: 8 }} /><span className="flex-1 pr-3">{s.name}</span><b className="font-semibold">{num(v)}{unit}</b></div>)}</div>}
  </div>;
}
