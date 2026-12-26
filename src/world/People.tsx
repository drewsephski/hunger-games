'use client';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { game } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { bagCount } from '@/sim/engine';
import { DAY } from '@/sim/config';
import { colorOf } from '@/minds/models';
import type { Agent } from '@/sim/types';
import { env, NOISE_GLSL, patch, standY, groundY } from './env';
import { kit, person } from './geo';
import { bubbles, vis } from './shared';

let K: ReturnType<typeof kit> | null = null, gear: THREE.MeshStandardMaterial | null = null;
const SKIN = ['#e6bd9d', '#d09b76', '#b57b54', '#93603f', '#6e4329', '#4a2d1e'], HAIR = ['#1e1612', '#3f2819', '#6b4526', '#a07a45', '#8c3f22', '#77736f', '#c9c1b2'], HIDE = ['#6b5138', '#54422f', '#7d6446', '#463a30'];
const SCALE = 1.0, HIP = 0.53;
/** How long a body lies where it fell before a stone is raised over it. */
export const LIE = DAY * 0.7;

/** Cloth and skin with a weave, grime at the hem, and blood that shows how badly hurt someone is. */
const bodyMaterial = (blood: { value: number }) => patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide }), 'body', (s) => {
  s.uniforms.uBlood = blood;
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vL;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvL=position;');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vL; uniform float uBlood,uWet;${NOISE_GLSL}`).replace('#include <color_fragment>', `#include <color_fragment>
    diffuseColor.rgb*=.86+.24*vn(vL.xy*46.+vL.z*30.)*vn(vL.zy*21.+3.); diffuseColor.rgb*=1.-uWet*.25;
    float bl=smoothstep(.93-uBlood*.36,1.0-uBlood*.32,fbm2(vL.xy*11.+vL.z*8.+2.)+.18)*step(.02,uBlood); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.085,.010,.008),bl*.82);`);
});

const G3 = () => useRef<THREE.Group>(null!), M3 = () => useRef<THREE.Mesh>(null!);
function Person({ a, selected }: { a: Agent; selected: boolean }) {
  K ??= kit(); gear ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 });
  const root = G3(), body = G3(), torso = G3(), head = G3(), al = G3(), ar = G3(), el = G3(), er = G3(), ll = G3(), lr = G3(), kl = G3(), kr = G3(), spear = G3(), blade = G3(); // eslint-disable-line react-hooks/rules-of-hooks
  const sack = M3(), wood = M3(), axe = M3(), rod = M3(), ham = M3(), ring = useRef<THREE.Mesh>(null); // eslint-disable-line react-hooks/rules-of-hooks
  const blood = useMemo(() => ({ value: 0 }), []), mat = useMemo(() => bodyMaterial(blood), [blood]);
  const P = useMemo(() => {
    const hsl = { h: 0, s: 0, l: 0 }; new THREE.Color(colorOf(a.model)).getHSL(hsl); const dye = (s: number, l: number) => `#${new THREE.Color().setHSL(hsl.h, hsl.s * s, l).getHexString()}`;
    return person({ skin: SKIN[a.look.skin], hair: HAIR[a.look.hair], cloth: dye(0.5, 0.36), cape: dye(0.62, 0.25), hide: HIDE[(a.look.hair + a.look.style) % 4], style: a.look.style, beard: a.look.style !== 1 && (a.look.hair * 3 + a.look.skin) % 5 < 2 });
  }, [a.model, a.look]);
  useEffect(() => () => { for (const g of Object.values(P)) g.dispose(); }, [P]); useEffect(() => () => mat.dispose(), [mat]);
  const st = useRef({ walk: 0, run: 0, ph: Math.random() * 6, lie: 0, h: a.heading, pop: a.alive ? 0 : 1, fall: a.alive ? 0 : 1, hit: 9, hurt: 9, seen: game.sim?.w.t ?? 0, guard: 0, side: 1, miss: false, seed: (a.look.height * 977) % 1 });
  useFrame(() => {
    const s = st.current, dt = env.dt, sp = Math.max(1, game.speed), kind = a.act.kind, w = game.sim?.w; if (!w) return; let v = vis.get(a.id);
    if (!v) { v = new THREE.Vector3(a.x, standY(a.x, a.z), a.z); vis.set(a.id, v); }
    const k = 1 - Math.exp(-dt * 9 * Math.max(1, sp * 0.6)), ox = v.x, oz = v.z;
    if (Math.hypot(a.x - v.x, a.z - v.z) > 14) v.set(a.x, 0, a.z); else { v.x += (a.x - v.x) * k; v.z += (a.z - v.z) * k; } v.y = standY(v.x, v.z);
    const dead = !a.alive, clk = dt * Math.min(3, 0.7 + sp * 0.3), ease = (c: number, to: number, r: number) => c + (to - c) * Math.min(1, dt * r);
    // New blows since the last frame drive the swing and the flinch.
    for (const h of w.hits ?? []) if (h.t > s.seen) { if (h.by === a.id) { s.hit = 0; s.side = -s.side; s.miss = !h.dmg; } if (h.to === a.id && h.dmg) s.hurt = 0; } s.seen = w.t; if (!game.paused) { s.hit += clk; s.hurt += clk; }
    const foe = a.foe && w.t - a.foe.t < 26 ? w.agents[a.foe.id] : null, fighting = !dead && !a.sleeping && !!foe?.alive && Math.hypot(foe.x - a.x, foe.z - a.z) < 3.2; s.guard = ease(s.guard, fighting ? 1 : 0, 9);
    const moved = Math.hypot(v.x - ox, v.z - oz), going = kind === 'walk' && moved > 0.0005 && !game.paused && !dead; s.walk = ease(s.walk, going ? 1 : 0, 9); s.run = ease(s.run, going && (a.act.run || kind === 'walk' && !!foe) ? 1 : 0, 5); s.ph += Math.min(0.5, moved * (4.9 - s.run * 1.3));
    let dh = a.heading - s.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); s.h += dh * Math.min(1, dt * (fighting ? 14 : 8)); s.lie = ease(s.lie, !dead && (a.sleeping || kind === 'sleep') ? 1 : 0, 4); s.pop = Math.min(1, s.pop + dt * 1.6); s.fall = dead ? Math.min(1, s.fall + clk * 1.25) : 0;
    const home = a.home ? w.structures[a.home] : null, indoor = !dead && a.sleeping && !!home && Math.hypot(home.x - a.x, home.z - a.z) < 3.4;
    root.current.visible = !indoor; root.current.position.copy(v); root.current.rotation.y = s.h; root.current.scale.setScalar(SCALE * a.look.height * (s.pop < 1 ? 1 - Math.pow(1 - s.pop, 3) : 1));
    blood.value = ease(blood.value, dead && a.slainBy ? 0.95 : Math.min(0.85, (a.wound ?? 0) / 62), 4);

    const t = env.time * Math.min(2.2, 0.8 + sp * 0.25), g = !game.paused, W = s.walk, R = s.run, G = s.guard, sn = Math.sin(s.ph), cs = Math.cos(s.ph), limp = Math.min(0.55, (a.wound ?? 0) / 90) * W, tired = a.energy < 22 || a.health < 35 ? 1 : 0, breath = Math.sin(env.time * (1.7 + G * 3 + tired) + s.seed * 40) * 0.5 + 0.5;
    // Legs: hips swing, knees fold on the way through.
    const amp = 0.5 + R * 0.38; let hl = -sn * amp * W, hr = sn * amp * W * (1 - limp), fl = (Math.max(0, cs) * (0.75 + R * 0.75) + 0.08) * W, fr = (Math.max(0, -cs) * (0.75 + R * 0.75) * (1 - limp * 0.7) + 0.08) * W;
    let y = (Math.abs(cs) * 0.022 - 0.012 - R * 0.015) * W, lean = 0.03 * W + R * 0.2 + tired * 0.1 + limp * 0.16, twist = sn * 0.11 * W, roll = cs * 0.03 * W + Math.max(0, sn) * limp * 0.14, nod = tired * 0.16 - R * 0.1, look = Math.sin(env.time * 0.5 + s.seed * 60) * 0.25 * (1 - W);
    let AL = sn * (0.42 + R * 0.4) * W, AR = -sn * (0.42 + R * 0.4) * W, EL = -0.16 - W * 0.2 - R * 1.15, ER = EL, zl = 0.09, zr = -0.09;
    const act = a.act.label, fish = act.includes('fish'), low = kind === 'gather' && (act.includes('berries') || act.includes('herbs')) || kind === 'farm' || kind === 'tend', swing = !fighting && !dead && (kind === 'build' || (kind === 'gather' && !fish && !low));
    if (g && swing) { const c = (t * 0.85 + s.seed) % 1, u = c < 0.62 ? c / 0.62 : 1 - (c - 0.62) / 0.38, e = c < 0.62 ? u * u * (3 - 2 * u) : u * u; AR = -0.55 - e * 1.75; ER = -0.35 - e * 0.95; AL = AR * 0.85; EL = ER - 0.2; zl = -0.32; lean = 0.34 - e * 0.36; twist = -0.25 + e * 0.4; hl = -0.32; hr = 0.18; fl = 0.28; y = -0.03; }
    else if (kind === 'gather' && fish) { AR = -0.75 + Math.sin(t * 1.1) * 0.05; ER = -0.6; AL = -0.55; EL = -0.85; zl = -0.2; }
    else if (low && !dead) { const c = Math.sin(t * 3.2 + s.seed * 9); lean = 0.78; hl = -1.25; fl = 1.5; hr = -0.35; fr = 1.55; y = -0.21; AR = -0.95 + c * 0.22; AL = -0.95 - c * 0.22; ER = -0.35 - c * 0.2; EL = -0.35 + c * 0.2; nod = -0.2; }
    else if (kind === 'craft') { const c = Math.sin(t * 4.2); lean = 0.3; AR = -0.72 + c * 0.16; AL = -0.72; ER = -1.05 - c * 0.3; EL = -1.1; zl = -0.3; zr = 0.2; nod = 0.3; }
    else if (kind === 'talk') { const c = Math.sin(t * 2.7), d = Math.sin(t * 1.9 + 1); AR = -0.35 - Math.max(0, c) * 0.4; ER = -1.05 + c * 0.35; zr = -0.2 - d * 0.12; AL = -0.15; EL = -0.45 + d * 0.15; nod = Math.sin(t * 2.4) * 0.07; twist = d * 0.08; }
    else if (kind === 'trade') { AR = AL = -0.7; ER = EL = -0.75; } else if (kind === 'think') { AR = -0.55; ER = -2.1; zr = 0.22; AL = -0.42; EL = -1.45; zl = -0.4; nod = 0.12; look = Math.sin(t * 0.6) * 0.3; } else if (kind === 'watch') look = Math.sin(t * 0.5) * 0.75;
    // A fighting stance: side on, knees bent, weapon up. The blow itself is a fast, committed lunge.
    const arm = a.inv.blade ? 'blade' : a.inv.spear ? 'spear' : a.inv.tool ? 'tool' : '', mixG = (from: number, to: number) => from + (to - from) * G; let thrust = 0;
    if (G > 0.01) {
      const q = s.hit, wind = q < 0.12 ? q / 0.12 : 1, go = q < 0.12 ? 0 : q < 0.24 ? (q - 0.12) / 0.12 : Math.max(0, 1 - (q - 0.24) / 0.4), sway = Math.sin(env.time * 3.1 + s.seed * 20); thrust = go; const live = q < 0.64;
      hl = mixG(hl, -0.42 - go * 0.45); fl = mixG(fl, 0.52 + go * 0.12); hr = mixG(hr, 0.3 + go * 0.3); fr = mixG(fr, 0.42 - go * 0.3); y = mixG(y, -0.055 - go * 0.05 + sway * 0.006); lean = mixG(lean, 0.16 + go * 0.3 - (live ? (1 - go) * wind * 0.08 : 0)); nod = mixG(nod, -0.12); look *= 1 - G;
      if (arm === 'spear') { AR = mixG(AR, 0.35 - go * 1.35); ER = mixG(ER, -1.5 + go * 1.15); AL = mixG(AL, -0.75 - go * 0.35); EL = mixG(EL, -0.75 + go * 0.4); zl = mixG(zl, -0.42); twist = mixG(twist, -0.55 + go * 0.95); }
      else if (arm) { AR = mixG(AR, live ? -2.5 * wind + go * 1.95 : -0.85 + sway * 0.06); ER = mixG(ER, live ? -1.15 + go * 0.95 : -1.05); zr = mixG(zr, -0.18 + s.side * go * 0.38); AL = mixG(AL, -0.62); EL = mixG(EL, -1.2); twist = mixG(twist, -0.4 + go * 0.95); }
      else { const l = s.side > 0; AR = mixG(AR, -0.95 - (l ? 0 : go * 0.6)); ER = mixG(ER, -1.95 + (l ? 0 : go * 1.8)); AL = mixG(AL, -0.95 - (l ? go * 0.6 : 0)); EL = mixG(EL, -1.95 + (l ? go * 1.8 : 0)); twist = mixG(twist, (l ? -1 : 1) * go * 0.6); }
    }
    if (s.hurt < 0.5 && !dead) { const q = Math.exp(-s.hurt * 7) * Math.min(1, s.hurt * 22); lean -= q * 0.55; twist += q * 0.6 * s.side; nod -= q * 0.5; AL -= q * 0.7; AR -= q * 0.3; y -= q * 0.05; hr += q * 0.35; }
    if (a.demand && w.t - a.demand.t < 90 && !fighting && !dead) { AL = -0.25; nod = 0.18; }

    // Falling: the knees go first, then the body rolls down onto its side and is still.
    const f = s.fall, kn = Math.min(1, f / 0.42), dn = Math.max(0, (f - 0.3) / 0.7), D = dn * dn * (3 - 2 * dn), lie = s.lie, still = 1 - Math.max(D, lie), sd = s.seed > 0.5 ? 1 : -1;
    if (dead) { const m = (x: number, up: number, down: number) => (x * (1 - kn) + up * kn) * (1 - D) + down * D; hl = m(0, -0.5, -0.62); fl = m(0, 1.7, 0.95); hr = m(0, -0.2, 0.12); fr = m(0, 1.6, 0.35); y = m(0, -0.24, 0); lean = m(0, 0.4, 0.12); twist = m(0, 0.2, 0.32 * sd); nod = m(0, 0.5, 0.12); look = m(0, 0, 0.6 * sd); AL = m(0, -0.3, -2.95); EL = m(-0.2, -0.6, -0.25); AR = m(0, -0.2, 0.08); ER = m(-0.2, -0.6, -0.2); zl = m(0.09, 0.2, 0.75); zr = m(-0.09, -0.2, -0.85); roll = 0; }
    if (lie > 0.01) { const m = (x: number, to: number) => x + (to - x) * lie; hl = m(hl, -0.55); fl = m(fl, 0.95); hr = m(hr, -0.2); fr = m(fr, 0.4); lean = m(lean, 0.1); AL = m(AL, -0.5); EL = m(EL, -1.5); AR = m(AR, -0.2); ER = m(ER, -0.6); nod = m(nod, 0.15); look = m(look, 0.3); y = m(y, 0); }
    const flat = Math.max(D, lie), tilt = flat * (Math.PI / 2 - 0.03);
    body.current.rotation.set(-tilt, 0, dead ? D * 0.42 * sd : lie * 0.5); body.current.position.set(0, y * (1 - flat) + flat * 0.1, flat * 0.52);
    const e = Math.min(1, dt * (s.hit < 0.4 || s.hurt < 0.3 ? 40 : 14)), to = (o: THREE.Object3D, x: number) => { o.rotation.x += (x - o.rotation.x) * e; };
    to(ll.current, hl); to(lr.current, hr); to(kl.current, fl); to(kr.current, fr); to(al.current, AL); to(ar.current, AR); to(el.current, EL); to(er.current, ER); to(torso.current, lean + breath * 0.012 * still); al.current.rotation.z += (zl - al.current.rotation.z) * e; ar.current.rotation.z += (zr - ar.current.rotation.z) * e;
    torso.current.rotation.y += (twist - torso.current.rotation.y) * e; torso.current.rotation.z = roll; torso.current.scale.set(1, 1, 1 + breath * 0.025 * still); head.current.rotation.set(nod - lean * 0.5, look - twist * 0.7, 0);

    const n = bagCount(a.inv), busy = swing || low || kind === 'craft' || (kind === 'gather' && fish), hands = !dead && !lie && !busy;
    wood.current.visible = !dead && (a.inv.wood ?? 0) >= 4; sack.current.visible = !dead && !wood.current.visible && n > 6; const z = 0.8 + Math.min(1, n / 36) * 0.5; sack.current.scale.set(z, 0.92 + z * 0.1, z);
    axe.current.visible = (swing && kind !== 'build') || (fighting && arm === 'tool'); ham.current.visible = kind === 'build' && !fighting && !dead; rod.current.visible = kind === 'gather' && fish && !fighting && !dead;
    // A spear is carried upright and levelled to fight; a blade hangs at the hip until it is wanted. Hands that are working leave both on the back.
    const ready = G > 0.25, hold = (o: THREE.Group, inHand: boolean, by: THREE.Group) => { const want = inHand ? er.current : by; if (o.parent !== want) want.add(o); };
    spear.current.visible = !!a.inv.spear; hold(spear.current, arm === 'spear' && hands, torso.current); if (spear.current.parent === er.current) { spear.current.position.set(0, -0.22, 0.01); if (ready) spear.current.rotation.set(Math.PI - 0.15 - (AR + ER + lean + Math.PI / 2) * 1, 0, 0); else spear.current.rotation.set(-(AR + ER + lean) - 0.06, 0, 0); } else { spear.current.position.set(0, 0.12, -0.12); spear.current.rotation.set(0, 0, 0.5); }
    blade.current.visible = !!a.inv.blade; hold(blade.current, ready && hands, torso.current); if (blade.current.parent === er.current) { blade.current.position.set(0, -0.222, 0.01); blade.current.rotation.set(Math.PI / 2 + 0.35 + thrust * 0.7, Math.PI / 2, 0, 'XYZ'); } else { blade.current.position.set(0.125, -0.02, 0.02); blade.current.rotation.set(Math.PI + 0.45, 0, 0.12); }
    if (ring.current) { ring.current.position.set(v.x, Math.max(0.03, groundY(v.x, v.z)) + 0.05, v.z); ring.current.rotation.z = env.time * 0.4; ring.current.visible = !indoor; }
  });
  const leg = (h: React.RefObject<THREE.Group>, j: React.RefObject<THREE.Group>, x: number) => <group ref={h} position={[x, HIP, 0]}><mesh geometry={P.thigh} material={mat} castShadow /><group ref={j} position={[0, -0.25, 0]}><mesh geometry={P.shin} material={mat} castShadow /></group></group>;
  return <><group ref={root}><group ref={body}>
    <group ref={torso} position={[0, HIP, 0]}>
      <mesh geometry={P.torso} material={mat} castShadow /><mesh geometry={P.cape} material={mat} castShadow /><group ref={head} position={[0, 0.42, 0]}><mesh geometry={P.head} material={mat} castShadow /></group>
      <group ref={al} position={[0.158, 0.315, 0]}><mesh geometry={P.arm} material={mat} castShadow /><group ref={el} position={[0, -0.2, 0]}><mesh geometry={P.fore} material={mat} castShadow /></group></group>
      <group ref={ar} position={[-0.158, 0.315, 0]}><mesh geometry={P.arm} material={mat} castShadow /><group ref={er} position={[0, -0.2, 0]}><mesh geometry={P.fore} material={mat} castShadow /><mesh ref={axe} geometry={K.axe} material={gear} castShadow /><mesh ref={ham} geometry={K.hammer} material={gear} /><mesh ref={rod} geometry={K.rod} material={gear} /></group></group>
      <group ref={spear}><mesh geometry={K.spear} material={gear} castShadow /></group><group ref={blade}><mesh geometry={K.blade} material={gear} castShadow /></group>
      <mesh ref={sack} geometry={K.sack} material={gear} castShadow /><mesh ref={wood} geometry={K.wood} material={gear} castShadow />
    </group>
    {leg(ll, kl, 0.062)}{leg(lr, kr, -0.062)}
  </group></group>
    {selected && a.alive && <mesh ref={ring} rotation-x={-Math.PI / 2}><ringGeometry args={[0.52, 0.58, 48, 1, 0, 5.4]} /><meshBasicMaterial color="#ffffff" transparent opacity={0.85} depthTest={false} toneMapped={false} /></mesh>}
  </>;
}

/** Those who died within the last while, and have not been brought back or buried. */
export const fallen = () => { const w = game.sim?.w; return w ? Object.values(w.agents).filter((a) => !a.alive && a.died !== null && w.t - a.died < LIE) : []; };

export function People() {
  useGame(); const sel = useUI((s) => s.selected), seen = useRef(-1), who = useRef<unknown>(null);
  useFrame(() => {
    const w = game.sim?.w; if (!w) return;
    if (who.current !== game.sim) { who.current = game.sim; seen.current = w.events.at(-1)?.id ?? -1; vis.clear(); bubbles.clear(); }
    for (let i = w.events.length - 1; i >= 0 && w.events[i].id > seen.current; i--) { const e = w.events[i]; if (e.kind === 'speech') { const now = performance.now(); bubbles.set(e.who[0], { text: e.text, from: now, until: now + Math.min(8000, 2400 + e.text.length * 42) }); } }
    seen.current = w.events.at(-1)?.id ?? seen.current;
  });
  return <>{[...(game.sim?.living ?? []), ...fallen()].map((a) => <Person key={a.id + a.model} a={a} selected={sel === a.id} />)}</>;
}
