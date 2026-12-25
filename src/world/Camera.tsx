'use client';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { game } from '@/game/game';
import { useUI } from '@/game/ui-store';
import { pretty } from '@/game/words';
import { SIZE } from '@/sim/config';
import { sizeOf } from '@/sim/engine';
import type { WorldEvent } from '@/sim/types';
import { env, groundY, pickGround } from './env';
import { bubbles, labelEls, placeEls, vis } from './shared';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Current camera intent; everything eases toward `g`. */
export const rig = { g: { x: 80, z: 80, d: 74, az: 0.7, tilt: 0 }, c: { x: 80, y: 1, z: 80, d: 150, az: 0.2, tilt: 0 }, key: new Set<string>(), hover: null as THREE.Vector3 | null, seed: '' };

export function CameraRig({ reticle }: { reticle: React.RefObject<THREE.Group | null> }) {
  const { camera, gl, size } = useThree(); const shot = useRef<{ until: number; ev: number; id: string | null; spin: number; sim: unknown }>({ sim: null, until: 0, ev: 0, id: null, spin: 1 }), idle = useRef(0), focusN = useRef(0), met = useRef<WorldEvent | null>(null), off = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const el = gl.domElement, ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down: { x: number; y: number; b: number; moved: number } | null = null; const touches = new Map<number, { x: number; y: number }>(); let pinch = 0;
    const cast = (e: { clientX: number; clientY: number }) => { const r = el.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera); return ray.ray; };
    const touch = () => { idle.current = env.time; const u = useUI.getState(); if (u.director) u.set({ director: false, caption: '' }); };
    const pd = (e: PointerEvent) => { el.setPointerCapture(e.pointerId); touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); down = { x: e.clientX, y: e.clientY, b: e.button === 2 || e.shiftKey || e.altKey || e.ctrlKey ? 2 : e.button, moved: 0 }; };
    const pm = (e: PointerEvent) => {
      const u = useUI.getState(); if (u.power) rig.hover = pickGround(cast(e)); 
      const prev = touches.get(e.pointerId); if (prev) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) { const [a, b] = [...touches.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) rig.g.d = clamp(rig.g.d * (pinch / d), 5, 150); pinch = d; if (down) down.moved = 99; return; }
      if (!down || !prev) return; const dx = e.clientX - prev.x, dy = e.clientY - prev.y; down.moved += Math.abs(dx) + Math.abs(dy); if (down.moved < 5) return; touch();
      if (down.b === 2) { rig.g.az -= dx * 0.0055; rig.g.tilt = clamp(rig.g.tilt + dy * 0.004, -0.75, 0.75); }
      else { const k = rig.g.d * 0.00155, s = Math.sin(rig.g.az), c = Math.cos(rig.g.az); rig.g.x = clamp(rig.g.x - (dx * c + dy * s) * k, 4, SIZE - 4); rig.g.z = clamp(rig.g.z - (-dx * s + dy * c) * k, 4, SIZE - 4); if (u.following) u.set({ following: false }); }
    };
    const pu = (e: PointerEvent) => { touches.delete(e.pointerId); pinch = 0; if (down && down.moved < 5 && down.b === 0) click(e); down = null; };
    const click = (e: PointerEvent) => {
      const u = useUI.getState(), r = cast(e), p = pickGround(r); if (!game.meta) return;
      if (u.power) { if (!p) return; const x = p.x, z = p.z; if (u.power === 'spawn') game.command({ type: 'spawn', model: u.spawnModel, x, z }); else if (u.power.startsWith('grow:')) game.command({ type: 'grow', kind: u.power.slice(5) as 'grove', x, z }); else game.command({ type: u.power as 'lightning', x, z }); if (!e.shiftKey) u.set({ power: null }); return; }
      let best: string | null = null, bd = 0.95; const q = new THREE.Vector3(); for (const a of game.sim?.living ?? []) { const v = vis.get(a.id); if (!v) continue; const d = r.distanceToPoint(q.set(v.x, v.y + 0.6, v.z)) - rig.c.d * 0.006; if (d < bd) { bd = d; best = a.id; } }
      if (best) { u.select(best); return; }
      if (p) { const s = Object.values(game.sim!.w.structures).filter((s) => Math.hypot(s.x - p.x, s.z - p.z) < sizeOf(s) + 0.7).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0]; if (s) { u.set({ place: s.id, selected: null, following: false }); return; } }
      u.set({ selected: null, place: null, following: false });
    };
    const wh = (e: WheelEvent) => { e.preventDefault(); touch(); const pinchZoom = e.ctrlKey; if (!pinchZoom && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.4) { rig.g.az += e.deltaX * 0.0022; return; }
      const f = Math.exp(clamp(e.deltaY, -120, 120) * (pinchZoom ? 0.011 : 0.0019)), nd = clamp(rig.g.d * f, 5, 150), u = useUI.getState(); if (!u.following && f < 1) { const p = pickGround(cast(e)); if (p) { const k = 1 - nd / rig.g.d; rig.g.x += (p.x - rig.g.x) * k; rig.g.z += (p.z - rig.g.z) * k; } } rig.g.d = nd; };
    const typing = () => { const a = document.activeElement; return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT'); };
    const kd = (e: KeyboardEvent) => { if (typing() || e.metaKey || e.ctrlKey || useUI.getState().overlay || useUI.getState().palette) return; const k = e.key.toLowerCase(); if ('wasdqerf'.includes(k) || k.startsWith('arrow')) { rig.key.add(k); touch(); } };
    const ku = (e: KeyboardEvent) => rig.key.delete(e.key.toLowerCase()), bl = () => rig.key.clear(), cm = (e: Event) => e.preventDefault();
    el.addEventListener('pointerdown', pd); el.addEventListener('pointermove', pm); el.addEventListener('pointerup', pu); el.addEventListener('pointercancel', pu); el.addEventListener('wheel', wh, { passive: false }); el.addEventListener('contextmenu', cm); addEventListener('keydown', kd); addEventListener('keyup', ku); addEventListener('blur', bl);
    return () => { el.removeEventListener('pointerdown', pd); el.removeEventListener('pointermove', pm); el.removeEventListener('pointerup', pu); el.removeEventListener('pointercancel', pu); el.removeEventListener('wheel', wh); el.removeEventListener('contextmenu', cm); removeEventListener('keydown', kd); removeEventListener('keyup', ku); removeEventListener('blur', bl); };
  }, [camera, gl]);

  const v = useRef(new THREE.Vector3());
  useFrame((_, raw) => {
    const dt = Math.min(0.05, raw), sim = game.sim, u = useUI.getState(), g = rig.g, c = rig.c, K = rig.key;
    if (sim && sim.w.genesis.seed !== rig.seed) { rig.seed = sim.w.genesis.seed; g.x = sim.terrain.start.x; g.z = sim.terrain.start.z; }
    if (!game.meta) { g.d = 78; g.az += dt * 0.035; g.tilt = -0.12; if (sim) { g.x = SIZE / 2; g.z = SIZE / 2 + 6; } }
    else {
      const k = dt * g.d * 0.95, s = Math.sin(g.az), co = Math.cos(g.az); let mx = 0, mz = 0; if (K.has('w') || K.has('arrowup')) mz -= 1; if (K.has('s') || K.has('arrowdown')) mz += 1; if (K.has('a') || K.has('arrowleft')) mx -= 1; if (K.has('d') || K.has('arrowright')) mx += 1;
      if (mx || mz) { g.x = clamp(g.x + (mx * co + mz * s) * k, 4, SIZE - 4); g.z = clamp(g.z + (-mx * s + mz * co) * k, 4, SIZE - 4); if (u.following) u.set({ following: false }); } if (K.has('q')) g.az -= dt * 1.4; if (K.has('e')) g.az += dt * 1.4; if (K.has('r')) g.d = clamp(g.d * (1 - dt * 1.2), 5, 150); if (K.has('f')) g.d = clamp(g.d * (1 + dt * 1.2), 5, 150);
      if (u.focus && u.focus.n !== focusN.current) { focusN.current = u.focus.n; g.x = u.focus.x; g.z = u.focus.z; if (u.focus.close || g.d > 40) g.d = u.focus.close ? 17 : 32; }
      if (game.arrived && game.arrived !== met.current) { met.current = game.arrived; if (u.director) shot.current.until = 0; else { const e = game.arrived, who = e.who.find((x) => sim!.w.agents[x]?.alive); g.d = 15; if (who) { u.select(who); } else { g.x = e.x; g.z = e.z; u.set({ following: false }); } } }
      if (!u.director && u.onStage) u.set({ onStage: null });
      if (u.director) direct(u, dt);
      else if (u.following && u.selected) { const p = vis.get(u.selected); if (p) { g.x = p.x; g.z = p.z; if (g.d > 34) g.d = 20; } }
    }
    const e = 1 - Math.exp(-dt * (u.director ? 1.7 : 6)), ez = 1 - Math.exp(-dt * (game.meta ? (u.director ? 1.4 : 5) : 1.2)); c.x += (g.x - c.x) * e; c.z += (g.z - c.z) * e; c.d += (g.d - c.d) * ez; c.az += (g.az - c.az) * ez; c.tilt += (g.tilt - c.tilt) * ez; const ty = Math.max(0, groundY(c.x, c.z)) + 0.8; c.y += (ty - c.y) * e;
    const zoom = clamp((c.d - 6) / 90, 0, 1), el = clamp(0.36 + Math.pow(zoom, 0.55) * 0.56 + c.tilt, 0.1, 1.48), ch = Math.cos(el) * c.d; let px = c.x + Math.sin(c.az) * ch, pz = c.z + Math.cos(c.az) * ch, py = c.y + Math.sin(el) * c.d; py = Math.max(py, groundY(px, pz) + 1.2);
    // keep hills from swallowing the view
    for (let k = 0.25; k < 1; k += 0.15) { const hx = c.x + (px - c.x) * k, hz = c.z + (pz - c.z) * k, need = groundY(hx, hz) + 0.7, at = c.y + (py - c.y) * k; if (at < need) py += (need - at) / k; }
    camera.position.set(px, py, pz); camera.lookAt(c.x, c.y, c.z); const cam = camera as THREE.PerspectiveCamera, small = size.width < 760, open = !!game.meta && !u.director && u.chrome && !!(u.selected || u.place || u.feed);
    // Panels cover part of the picture, so the subject is centred in what is left.
    const wx = !game.meta ? (size.width > 900 ? -size.width * 0.17 : 0) : open && !small ? 76 : 0, wy = open && small ? size.height * 0.2 : 0; off.current.x += (wx - off.current.x) * ez; off.current.y += (wy - off.current.y) * ez;
    cam.setViewOffset(size.width, size.height, off.current.x, off.current.y, size.width, size.height);
    env.target.set(c.x, c.y, c.z); env.camDist = c.d; env.camPos.copy(camera.position); env.camera = camera; env.w = size.width; env.h = size.height;
    if (reticle.current) { const on = !!u.power && !!rig.hover; reticle.current.visible = on; if (on) { reticle.current.position.set(rig.hover!.x, Math.max(0.05, rig.hover!.y) + 0.15, rig.hover!.z); reticle.current.scale.setScalar((u.power === 'meteor' ? 6 : 2) * (1 + Math.sin(env.time * 4) * 0.03)); reticle.current.rotation.y = env.time * 0.5; } }
    labels();
  });

  /** Drama picks the shot: new notable events first, otherwise whoever is doing something. */
  function direct(u: ReturnType<typeof useUI.getState>, dt: number) {
    const w = game.sim!.w, s = shot.current, g = rig.g; let ev: WorldEvent | undefined; for (let i = w.events.length - 1; i >= 0 && w.events[i].id > s.ev; i--) { const e = w.events[i]; if (w.t - e.t > 260 || e.kind === 'season' || e.kind === 'diary') continue; if (!ev || e.weight > ev.weight) ev = e; }
    if (s.sim !== w) { s.sim = w; s.until = 0; s.ev = Math.max(0, (w.events.at(-1)?.id ?? 0) - 6); }
    const need = ev && ev.weight >= 2 ? s.until - 5 : s.until; 
    if (env.time > need) {
      s.ev = w.events.at(-1)?.id ?? 0; s.spin = Math.random() < 0.5 ? -1 : 1; let id: string | null = null, cap = '';
      if (ev && (ev.weight >= 2 || Math.random() < 0.6)) { id = ev.who.find((x) => w.agents[x]?.alive) ?? null; cap = ev.kind === 'speech' ? `${w.agents[ev.who[0]].name}: “${ev.text}”` : ev.text; if (!id) { g.x = ev.x; g.z = ev.z; } }
      else { const L = game.sim!.living.filter((a) => !a.sleeping); const pickd = L.sort((a, b) => score(b.act.kind) - score(a.act.kind) + (Math.random() - 0.5) * 3)[0] ?? game.sim!.living[0]; if (pickd) { id = pickd.id; cap = `${pickd.name}, ${pickd.act.label}`; } }
      s.id = id; s.until = env.time + 9 + Math.random() * 5; const wide = Math.random() < 0.28; g.d = wide ? 34 + Math.random() * 16 : 11 + Math.random() * 10; g.az += s.spin * (0.5 + Math.random() * 0.9); g.tilt = wide ? -0.05 : -0.12 - Math.random() * 0.1; u.set({ caption: pretty(cap), selected: null, place: null, onStage: id });
    }
    if (s.id) { const p = vis.get(s.id); if (p) { g.x = p.x; g.z = p.z; } } g.az += dt * 0.045 * s.spin;
  }
  function labels() {
    const w = game.sim?.w, now = performance.now(), W = size.width, H = size.height, u = useUI.getState(); if (!w) return;
    const put = (el: HTMLElement, x: number, y: number, z: number, vmax: number) => { v.current.set(x, y, z).project(camera); const d = Math.hypot(x - camera.position.x, y - camera.position.y, z - camera.position.z), on = v.current.z < 1 && Math.abs(v.current.x) < 1.1 && Math.abs(v.current.y) < 1.1 && d < vmax; el.style.opacity = on ? '1' : '0'; if (on) { el.style.transform = `translate3d(${((v.current.x + 1) / 2) * W}px,${((1 - v.current.y) / 2) * H}px,0)`; el.style.zIndex = String(Math.round(1000 - d)); } return on; };
    for (const [id, el] of labelEls) { const a = w.agents[id], p = vis.get(id); if (!a?.alive || !p) { el.style.opacity = '0'; continue; } const b = bubbles.get(id), talk = b && b.until > now; el.dataset.talk = talk ? '1' : ''; el.dataset.far = rig.c.d > 44 ? '1' : ''; el.dataset.on = u.selected === id ? '1' : ''; el.dataset.think = a.awaiting ? '1' : ''; const th = game.thoughts.get(id), mine = u.thoughts || u.selected === id || u.onStage === id, muse = !talk && mine && th && now - th.at < 9000 && rig.c.d < 60; el.dataset.muse = muse ? '1' : ''; const q = el.children[1] as HTMLElement; if (muse && q.dataset.s !== String(th.at)) { q.dataset.s = String(th.at); q.textContent = pretty(th.text); }
      const t = el.firstElementChild as HTMLElement; if (talk && t.dataset.s !== String(b.from)) { t.dataset.s = String(b.from); t.textContent = pretty(b.text); }
      const on = put(el, p.x, p.y + (a.sleeping ? 0.8 : 1.42), p.z, talk ? 130 : 105); if (on && talk) el.style.zIndex = String(2000 + Math.round((b.from / 100) % 900)); if (on && muse) el.style.zIndex = '1900'; if (!u.labels && !talk && !muse) el.style.opacity = '0'; }
    for (const [id, el] of placeEls) { const c = w.communities[id]; if (!c) { el.style.opacity = '0'; continue; } put(el, c.x, groundY(c.x, c.z) + 5.4, c.z, 190); if (rig.c.d < 26 || !u.labels) el.style.opacity = '0'; }
  }
  return null;
}
const score = (k: string) => ({ talk: 5, fight: 9, trade: 5, build: 3, craft: 3, farm: 2, gather: 2, walk: 1 })[k] ?? 0;
if (typeof window !== 'undefined') (window as unknown as { genesisRig: unknown }).genesisRig = rig;
