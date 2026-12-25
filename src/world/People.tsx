'use client';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { game } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { bagCount } from '@/sim/engine';
import { colorOf } from '@/minds/models';
import type { Agent } from '@/sim/types';
import { env, standY, groundY } from './env';
import { person } from './geo';
import { bubbles, vis } from './shared';

let P: ReturnType<typeof person> | null = null;
const SKIN = ['#f2cfb1', '#e0ac86', '#c68a5f', '#a56b45', '#7d4c30', '#573524'], HAIR = ['#2a1d16', '#54331f', '#8a5a30', '#c99a55', '#b9502c', '#8f8b87', '#e6dfd2'];
const SCALE = 1.12;

function Person({ a, selected }: { a: Agent; selected: boolean }) {
  P ??= person();
  const root = useRef<THREE.Group>(null!), body = useRef<THREE.Group>(null!), al = useRef<THREE.Group>(null!), ar = useRef<THREE.Group>(null!), ll = useRef<THREE.Group>(null!), lr = useRef<THREE.Group>(null!), head = useRef<THREE.Group>(null!);
  const sack = useRef<THREE.Mesh>(null!), wood = useRef<THREE.Mesh>(null!), axe = useRef<THREE.Mesh>(null!), rod = useRef<THREE.Mesh>(null!), ham = useRef<THREE.Mesh>(null!), ring = useRef<THREE.Mesh>(null);
  const M = useMemo(() => {
    const c = new THREE.Color(colorOf(a.model)), hsl = { h: 0, s: 0, l: 0 }; c.getHSL(hsl); const cloth = new THREE.Color().setHSL(hsl.h, hsl.s * 0.72, 0.47), cape = new THREE.Color().setHSL(hsl.h, hsl.s * 0.8, 0.34);
    const mk = (k: THREE.Color | string) => new THREE.MeshStandardMaterial({ color: k, vertexColors: true, roughness: 0.85 });
    return { cloth: mk(cloth), cape: Object.assign(mk(cape), { side: THREE.DoubleSide }), skin: mk(SKIN[a.look.skin]), hair: mk(HAIR[a.look.hair]), raw: mk('#ffffff') };
  }, [a.model, a.look]);
  const st = useRef({ walk: 0, ph: Math.random() * 6, lie: 0, h: a.heading, pop: 0 });
  useFrame(() => {
    const s = st.current, dt = env.dt, sp = Math.max(1, game.speed), kind = a.act.kind; let v = vis.get(a.id);
    if (!v) { v = new THREE.Vector3(a.x, standY(a.x, a.z), a.z); vis.set(a.id, v); }
    const k = 1 - Math.exp(-dt * 9 * Math.max(1, sp * 0.6)); const ox = v.x, oz = v.z;
    if (Math.hypot(a.x - v.x, a.z - v.z) > 14) v.set(a.x, 0, a.z); else { v.x += (a.x - v.x) * k; v.z += (a.z - v.z) * k; } v.y = standY(v.x, v.z);
    const moved = Math.hypot(v.x - ox, v.z - oz), walking = kind === 'walk' && moved > 0.0005 && !game.paused; s.walk += ((walking ? 1 : 0) - s.walk) * Math.min(1, dt * 9); s.ph += Math.min(0.55, moved * 5.2);
    let dh = a.heading - s.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); s.h += dh * Math.min(1, dt * 8); s.lie += ((a.sleeping || kind === 'sleep' ? 1 : 0) - s.lie) * Math.min(1, dt * 4); s.pop = Math.min(1, s.pop + dt * 1.6);
    const indoor = a.sleeping && a.home && game.sim?.w.structures[a.home] && Math.hypot(game.sim.w.structures[a.home].x - a.x, game.sim.w.structures[a.home].z - a.z) < 3.4;
    root.current.visible = !indoor; root.current.position.copy(v); root.current.rotation.y = s.h; const pp = s.pop < 1 ? 1 - Math.pow(1 - s.pop, 3) : 1; root.current.scale.setScalar(SCALE * a.look.height * pp);
    const t = env.time * Math.min(2.2, 0.8 + sp * 0.25) + s.ph * 0, w = Math.sin(s.ph) * s.walk, bob = Math.abs(Math.cos(s.ph)) * 0.035 * s.walk + Math.sin(env.time * 1.8 + a.look.height * 40) * 0.006;
    body.current.position.set(0, bob + s.lie * 0.1, s.lie * 0.45); body.current.rotation.set(s.walk * 0.07 + s.lie * (Math.PI / 2 - 0.06) * -1, 0, w * 0.045);
    ll.current.rotation.x = w * 0.8; lr.current.rotation.x = -w * 0.8; let L = -w * 0.7, R = w * 0.7, Lz = 0.1, Rz = -0.1, lean = 0, hx = 0, hy = Math.sin(env.time * 0.5 + a.look.height * 60) * 0.18 * (1 - s.walk);
    const g = game.paused ? 0 : 1, chop = Math.sin(t * 6.2), sw = -1.25 + (chop > 0 ? chop * 1.0 : chop * 0.45), act = a.act.label; const fish = act.includes('fish'), swing = kind === 'build' || kind === 'fight' || (kind === 'gather' && !fish && !act.includes('berries') && !act.includes('herbs'));
    if (g && swing) { R = sw; L = sw * 0.75; lean = 0.12 + chop * 0.09; } else if (kind === 'gather' && fish) { R = -1.05 + Math.sin(t * 1.2) * 0.08; L = -0.8; } else if (kind === 'gather' || kind === 'farm' || kind === 'tend' || kind === 'craft') { R = -1.05 + Math.sin(t * 4) * 0.35; L = -1.05 - Math.sin(t * 4) * 0.35; lean = 0.42; hx = 0.18; }
    else if (kind === 'talk') { R = -0.6 + Math.sin(t * 3.1) * 0.42; Rz = -0.35; hx = Math.sin(t * 2.4) * 0.09; } else if (kind === 'trade') { R = -1.15; L = -1.15; } else if (kind === 'think') { R = -2.15; Rz = 0.42; hx = -0.12; hy = Math.sin(t * 0.7) * 0.3; } else if (kind === 'watch') { hy = Math.sin(t * 0.5) * 0.6; }
    const e = Math.min(1, dt * 14); al.current.rotation.x += (L - al.current.rotation.x) * e; ar.current.rotation.x += (R - ar.current.rotation.x) * e; al.current.rotation.z = Lz; ar.current.rotation.z += (Rz - ar.current.rotation.z) * e; body.current.rotation.x += lean; head.current.rotation.set(hx, hy, 0);
    const n = bagCount(a.inv); wood.current.visible = (a.inv.wood ?? 0) >= 4; sack.current.visible = !wood.current.visible && n > 6; const z = 0.75 + Math.min(1, n / 36) * 0.55; sack.current.scale.set(z, 0.9 + z * 0.12, z);
    axe.current.visible = swing && kind !== 'build'; ham.current.visible = kind === 'build'; rod.current.visible = kind === 'gather' && fish;
    if (ring.current) { ring.current.position.set(v.x, Math.max(0.03, groundY(v.x, v.z)) + 0.05, v.z); ring.current.rotation.z = env.time * 0.4; ring.current.visible = !indoor; }
  });
  const g = P;
  return <><group ref={root}><group ref={body}>
    <mesh geometry={g.robe} material={M.cloth} castShadow /><mesh geometry={g.cape} material={M.cape} castShadow />
    <group ref={head} position={[0, 0, 0]}><mesh geometry={g.head} material={M.skin} castShadow /><mesh geometry={g.eyes} material={M.raw} /><mesh geometry={g.hairs[a.look.style]} material={M.hair} castShadow /></group>
    <group ref={al} position={[0.16, 0.66, 0]}><mesh geometry={g.arm} material={M.cloth} castShadow /><mesh geometry={g.hand} material={M.skin} /></group>
    <group ref={ar} position={[-0.16, 0.66, 0]}><mesh geometry={g.arm} material={M.cloth} castShadow /><mesh geometry={g.hand} material={M.skin} /><mesh ref={axe} geometry={g.axe} material={M.raw} /><mesh ref={ham} geometry={g.hammer} material={M.raw} /><mesh ref={rod} geometry={g.rod} material={M.raw} /></group>
    <group ref={ll} position={[0.075, 0.29, 0]}><mesh geometry={g.leg} material={M.raw} /></group><group ref={lr} position={[-0.075, 0.29, 0]}><mesh geometry={g.leg} material={M.raw} /></group>
    <mesh ref={sack} geometry={g.sack} material={M.raw} castShadow /><mesh ref={wood} geometry={g.wood} material={M.raw} castShadow />
  </group></group>
    {selected && <mesh ref={ring} rotation-x={-Math.PI / 2}><ringGeometry args={[0.52, 0.6, 48, 1, 0, 5.4]} /><meshBasicMaterial color="#ffffff" transparent opacity={0.9} depthTest={false} toneMapped={false} /></mesh>}
  </>;
}

export function People() {
  useGame(); const sel = useUI((s) => s.selected), seen = useRef(-1), who = useRef<unknown>(null);
  useFrame(() => {
    const w = game.sim?.w; if (!w) return;
    if (who.current !== game.sim) { who.current = game.sim; seen.current = w.events.at(-1)?.id ?? -1; vis.clear(); bubbles.clear(); }
    for (let i = w.events.length - 1; i >= 0 && w.events[i].id > seen.current; i--) { const e = w.events[i]; if (e.kind === 'speech') { const now = performance.now(); bubbles.set(e.who[0], { text: e.text, from: now, until: now + Math.min(8000, 2400 + e.text.length * 42) }); } }
    seen.current = w.events.at(-1)?.id ?? seen.current;
  });
  return <>{(game.sim?.living ?? []).map((a) => <Person key={a.id + a.model} a={a} selected={sel === a.id} />)}</>;
}
