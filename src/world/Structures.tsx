'use client';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { game } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { sizeOf, bagCount } from '@/sim/engine';
import { LIE } from './People';
import type { Structure, StructureKind } from '@/sim/types';
import { env, groundY, NOISE_GLSL, patch, U } from './env';
import { building, scaffold, stalks } from './geo';

const cache = new Map<string, THREE.BufferGeometry>();
const geoOf = (k: StructureKind, v: number) => { const key = `${k}${k === 'monument' ? v % 4 : k === 'house' ? v % 3 : 0}`; let g = cache.get(key); if (!g) { g = building(k, v); g.computeBoundingBox(); cache.set(key, g); } return g; };
let grain: THREE.BufferGeometry | null = null;
const scaffolds = new Map<string, THREE.BufferGeometry>();

function buildMaterial(reveal: { value: number }) {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 }), 'build', (s) => {
    s.uniforms.uReveal = reveal;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow; varying float vGlow; varying vec3 vL; varying vec3 vW3; varying float vUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow=glow; vL=position; vW3=(modelMatrix*vec4(position,1.)).xyz; vUp=normalize(mat3(modelMatrix)*normal).y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying float vGlow; varying vec3 vL; varying vec3 vW3; varying float vUp; uniform float uReveal,uNight,uSnow,uTime,uCloud,uWet;${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      if(vL.y>uReveal+(vn(vL.xz*5.)-.5)*.22) discard; 
      // Weathering: grain along the boards, damp and mud creeping up from the ground, soot-dark hollows.
      float gr=vn(vec2((vL.x+vL.z)*19.,vL.y*3.1))*.55+vn(vec2((vL.x-vL.z)*5.3,vL.y*23.))*.45, blot=fbm2(vL.xz*1.7+vL.y*1.3); diffuseColor.rgb*=mix(.74+.42*gr,1.,vGlow)*(.82+.32*blot); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.10,.085,.06),(1.-vGlow)*.5*smoothstep(.62,.0,vL.y-.1+(blot-.5)*.5)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.83,.88,.94),uSnow*smoothstep(.3,.7,vUp)*.9*(1.-vGlow)*step(.05,vL.y)); diffuseColor.rgb*=(1.-uCloud*cloudShade(vW3.xz,uTime))*(1.-uWet*.2*(1.-vGlow)); diffuseColor.rgb*=mix(1.,.35,vGlow*(1.-uNight));`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=vec3(1.,.58,.22)*vGlow*(uNight*2.1+.04)*(.86+.14*sin(uTime*5.+vW3.x*3.));');
  });
}
const DONE = { value: 99 }; let doneMat: THREE.Material | null = null;

function One({ s, selected }: { s: Structure; selected: boolean }) {
  const reveal = useMemo(() => ({ value: s.done ? 99 : 0 }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const mat = useMemo(() => (s.done ? (doneMat ??= buildMaterial(DONE)) : buildMaterial(reveal)), [s.done, reveal]);
  const geo = geoOf(s.kind, s.variant), size = sizeOf(s), h = geo.boundingBox!.max.y;
  const body = s.kind === 'grave', crop = useRef<THREE.Mesh>(null), grp = useRef<THREE.Group>(null!), pop = useRef(s.done ? 1 : 0);
  const y = useMemo(() => { if (s.kind === 'dock') return 0; let m = 0; for (let i = 0; i < 8; i++) m += groundY(s.x + Math.cos(i * 0.785) * size * 0.5, s.z + Math.sin(i * 0.785) * size * 0.5); return m / 8; }, [s, size]);
  const rot = useMemo(() => { if (s.kind !== 'dock') return s.rot; let b = 0, bd = 9; for (let k = 0; k < 16; k++) { const a = (k / 16) * 6.283, d = groundY(s.x + Math.sin(a) * 3, s.z + Math.cos(a) * 3); if (d < bd) { bd = d; b = a; } } return b; }, [s]);
  // Fields follow the slope they are dug into; buildings stand upright on a footing.
  const quat = useMemo(() => { const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot); if (s.kind === 'farm') { const d = size * 0.8, n = new THREE.Vector3(groundY(s.x - d, s.z) - groundY(s.x + d, s.z), 2 * d, groundY(s.x, s.z - d) - groundY(s.x, s.z + d)).normalize(); q.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n)); } return q; }, [s, rot, size]);
  const sk = `${size}`; if (!s.done && !scaffolds.has(sk)) scaffolds.set(sk, scaffold(size * 0.62, 2));
  if (s.kind === 'farm' && !grain) grain = stalks();
  useFrame(() => {
    if (!s.done) reveal.value += (Math.max(0.05, s.progress * (h + 0.35)) - reveal.value) * Math.min(1, env.dt * 3);
    if (s.done && pop.current < 1) pop.current = Math.min(1, pop.current + env.dt * 1.8);
    if (body) { const w = game.sim?.w; grp.current.visible = !w || w.t - s.builtTick > LIE; }
    const k = s.done && pop.current < 1 ? 1 + Math.sin(pop.current * Math.PI) * 0.045 : 1; grp.current.scale.set(1 / Math.sqrt(k), k, 1 / Math.sqrt(k));
    if (crop.current) { const g = s.planted ? Math.max(0.06, s.growth) : 0.0001; crop.current.scale.y += (g - crop.current.scale.y) * Math.min(1, env.dt * 2); crop.current.rotation.x = Math.sin(env.time * 1.4 + s.x) * 0.02 * U.uWind.value; }
  });
  return <group ref={grp} position={[s.x, y + (s.kind === 'farm' ? 0.07 : 0), s.z]} quaternion={quat}>
    <mesh geometry={geo} material={mat} castShadow receiveShadow />
    {!s.done && s.kind !== 'campfire' && s.kind !== 'sign' && s.kind !== 'farm' && <mesh geometry={scaffolds.get(sk)} castShadow><meshStandardMaterial vertexColors roughness={0.9} /></mesh>}
    {s.kind === 'farm' && s.done && <mesh ref={crop} geometry={grain!} castShadow position-y={0.08}><meshStandardMaterial vertexColors roughness={0.9} /></mesh>}
    {selected && <mesh rotation-x={-Math.PI / 2} position-y={0.12}><ringGeometry args={[size + 0.35, size + 0.46, 64]} /><meshBasicMaterial color="#fff" transparent opacity={0.75} toneMapped={false} depthTest={false} /></mesh>}
    {s.community && s.done && (s.kind === 'hall' || s.kind === 'house' || s.kind === 'storehouse' || s.kind === 'tower') && <Banner id={s.community} x={size * 0.62} h={h} />}
  </group>;
}
export const HUES = ['#d9b45c', '#7fb7d6', '#d77f72', '#9cc27a', '#b99ae0', '#e0a0bd'];
function Banner({ id, x, h }: { id: string; x: number; h: number }) {
  const ref = useRef<THREE.Mesh>(null!); const c = game.sim?.w.communities[id];
  useFrame(() => { ref.current.rotation.y = Math.sin(env.time * 1.6 + x) * 0.28 * U.uWind.value; });
  if (!c) return null; const col = HUES[c.hue % HUES.length], H = Math.min(h, 3) + 0.7;
  return <group position={[x, 0, x * 0.7]}><mesh position-y={H / 2} castShadow><cylinderGeometry args={[0.03, 0.04, H, 5]} /><meshStandardMaterial color="#4d3625" /></mesh><mesh ref={ref} position-y={H - 0.35} castShadow><boxGeometry args={[0.02, 0.62, 0.42]} /><meshStandardMaterial color={col} side={2} roughness={0.8} /></mesh></group>;
}

export function Structures() {
  useGame(); const place = useUI((s) => s.place); const list = Object.values(game.sim?.w.structures ?? {});
  return <>{list.map((s) => <One key={s.id + (s.done ? 'd' : '')} s={s} selected={place === s.id} />)}<Fires /></>;
}

/** Flames and smoke for every hearth, one draw call each. The four fires nearest the camera also cast light. */
function Fires() {
  const N = 90, flame = useRef<THREE.InstancedMesh>(null!), smoke = useRef<THREE.InstancedMesh>(null!), lights = useRef<(THREE.PointLight | null)[]>([]);
  const fm = useMemo(() => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: U.uTime }, toneMapped: false,
    vertexShader: 'varying vec2 vU; varying float vS; varying float vG; void main(){ vU=uv; vS=instanceMatrix[3].x; vec4 c=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.); float s=length(instanceMatrix[0].xyz); vG=mix(2.1,.8,smoothstep(.95,1.3,s)); c.xy+=(position.xy+vec2(0.,.46))*vec2(.95,1.35)*s; c.z+=max(0.,s-.95)*1.6; gl_Position=projectionMatrix*c; }',
    fragmentShader: `varying vec2 vU; varying float vS; varying float vG; uniform float uTime; ${NOISE_GLSL} void main(){ vec2 u=vU*2.-1.; float t=uTime*1.8+vS*7.; float n=vn(vec2(u.x*2.3,u.y*1.7-t*1.5))*.62+vn(vec2(u.x*5.,u.y*3.4-t*2.6))*.38; float y=vU.y; float w=(1.-y)*.62+.03; float b=smoothstep(w,w*.12,abs(u.x+(n-.5)*.75*y))*smoothstep(1.,.35,y+(1.-n)*.62)*smoothstep(0.,.2,y); vec3 c=mix(vec3(1.,.20,.03),mix(vec3(1.,.46,.09),vec3(1.,.80,.32),step(1.,vG)),b*n*1.5); gl_FragColor=vec4(c*b*vG,b); }` }), []);
  const sm = useMemo(() => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uHor: U.uHor, uNight: U.uNight },
    vertexShader: 'varying vec2 vU; varying float vA; void main(){ vU=uv; vA=instanceMatrix[1].y; float s=length(instanceMatrix[0].xyz); vec4 c=modelViewMatrix*vec4(instanceMatrix[3].xyz,1.); c.xy+=position.xy*s; gl_Position=projectionMatrix*c; }',
    fragmentShader: `varying vec2 vU; varying float vA; uniform vec3 uHor; uniform float uNight,uTime; ${NOISE_GLSL} void main(){ vec2 u=vU*2.-1.; float d=length(u)+(vn(vU*4.+uTime*.3)-.5)*.5; float a=smoothstep(1.,.15,d)*vA; gl_FragColor=vec4(mix(mix(uHor*.72,vec3(.72),.3*(1.-uNight)),vec3(.035,.032,.03),smoothstep(.85,1.3,vA)),min(.8,a*.34)); }` }), []);
  const m = useMemo(() => new THREE.Matrix4(), []);
  useFrame(() => {
    const w = game.sim?.w; if (!w) return; let f = 0, k = 0; const src: [number, number, number, number][] = [];
    for (const s of Object.values(w.structures)) { if (!s.done) continue; const gy = groundY(s.x, s.z);
      // A building on fire: a dozen tongues over the roof and walls, and a black column you can see across the island.
      if (s.burning) { const R = sizeOf(s) * 0.62, H = geoOf(s.kind, s.variant).boundingBox!.max.y, hot = Math.min(1, (175 - s.burning) / 45 + 0.25) * Math.min(1, s.burning / 25 + 0.3); src.push([s.x, gy + H * 0.7, s.z, 3.2 * hot]);
        for (let q = 0; q < 14 && f < N; q++) { const a2 = q * 2.4 + s.x, r2 = R * 1.25 * Math.sqrt(((q * 7) % 14) / 14), hh = q % 3 === 0 ? 0.05 : H * (0.35 + ((q * 5) % 9) / 16) * (1 - r2 / R * 0.35), z = (1.25 + ((q * 3) % 5) * 0.24 + Math.sin(env.time * 8 + q * 2) * 0.12) * hot; m.makeScale(z, z, z).setPosition(s.x + Math.cos(a2) * r2, gy + hh, s.z + Math.sin(a2) * r2); flame.current.setMatrixAt(f++, m); }
        for (let q = 0; q < 14 && k < N * 5; q++) { const p = (env.time * 0.1 + q / 14) % 1, r = 0.7 + p * 2.7; m.makeScale(r, Math.sin(Math.min(1, p * 1.15) * Math.PI) * 2.6 * hot, r).setPosition(s.x + p * p * 5 * U.uWind.value + Math.sin(p * 9 + q) * 0.35, gy + H * 0.7 + p * 9, s.z + p * 1.6 + Math.cos(q * 3) * 0.4); smoke.current.setMatrixAt(k++, m); } continue; }
      const lit = s.kind === 'campfire' && s.fuel > 0; if (lit && f < N) { const z = 0.62 + Math.min(0.5, s.fuel / 1400) + Math.sin(env.time * 9 + s.x) * 0.04; m.makeScale(z, z, z).setPosition(s.x, gy + 0.08, s.z); flame.current.setMatrixAt(f++, m); src.push([s.x, gy + 0.9, s.z, 1]); }
      const home = (s.kind === 'house' || s.kind === 'workshop') && (env.night > 0.2 || env.snow > 0.3); if (lit || home) { const co = Math.cos(s.rot), si = Math.sin(s.rot), ox = s.kind === 'house' ? 0.82 : s.kind === 'workshop' ? -0.95 : 0, oz = s.kind === 'campfire' ? 0 : -0.38, sx = s.x + ox * co + oz * si, sz = s.z - ox * si + oz * co, sy = gy + (s.kind === 'house' ? 2.8 : s.kind === 'workshop' ? 2.6 : 0.9);
        for (let q = 0; q < 5 && k < N * 5; q++) { const p = (env.time * 0.16 + q / 5 + (s.x % 1)) % 1, r = 0.2 + p * 0.75; m.makeScale(r, Math.sin(p * Math.PI) * (lit ? 1 : 0.8), r).setPosition(sx + p * p * 1.5 * U.uWind.value + Math.sin(p * 7 + q) * 0.12, sy + p * 3.4, sz + p * 0.5); smoke.current.setMatrixAt(k++, m); } } }
    flame.current.count = f; smoke.current.count = k; flame.current.instanceMatrix.needsUpdate = smoke.current.instanceMatrix.needsUpdate = true;
    src.sort((a, b) => (a[0] - env.target.x) ** 2 + (a[2] - env.target.z) ** 2 - (b[0] - env.target.x) ** 2 - (b[2] - env.target.z) ** 2);
    lights.current.forEach((l, i) => { if (!l) return; const p = src[i]; if (p) { l.position.set(p[0], p[1], p[2]); l.intensity = p[3] * (5 + env.night * 20) * (0.88 + Math.sin(env.time * 11 + i * 3) * 0.07 + Math.sin(env.time * 23) * 0.05); } else l.intensity = 0; });
  });
  return <><instancedMesh ref={flame} args={[undefined, fm, N]} frustumCulled={false} renderOrder={4}><planeGeometry /></instancedMesh><instancedMesh ref={smoke} args={[undefined, sm, N * 5]} frustumCulled={false} renderOrder={3}><planeGeometry args={[2, 2]} /></instancedMesh>{[0, 1, 2, 3].map((i) => <pointLight key={i} ref={(l) => { lights.current[i] = l; }} color="#ff9a4d" distance={15} decay={1.7} intensity={0} />)}</>;
}
export const structureSummary = (s: Structure) => bagCount(s.store);
