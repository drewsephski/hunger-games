'use client';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { game } from '@/game/game';
import { SIZE } from '@/sim/config';
import { sizeOf } from '@/sim/engine';
import { hashString, next, range } from '@/sim/rng';
import type { ResourceNode } from '@/sim/types';
import { env, getGround, groundY, NOISE_GLSL, patch, U } from './env';
import { flora } from './geo';

let G: ReturnType<typeof flora> | null = null; const geos = () => (G ??= flora());
/** Which part of a leaf card is air. z is 0 for solid parts, 1 for a cluster of leaves, 2 for a needled branch running along x. */
const CUT_GLSL = /* glsl */ `
bool leafAt(vec2 p){ vec2 i=floor(p), f=fract(p)-.5; float r=h21(i+7.3)*6.283; f=mat2(cos(r),-sin(r),sin(r),cos(r))*f; f.x*=1.+.6*f.y; return length(f*vec2(2.35,1.2))<.56; }
bool cut(vec3 u){ if(u.z<.5) return false; if(u.z<1.5){ if(length(u.xy)>.98) return true; return !(leafAt(u.xy*1.75+3.5)||leafAt(u.yx*1.75+7.1)||leafAt(u.xy*2.2+1.3)); }
  float x=u.x*.5+.5, w=(1.-pow(x,2.2))*(.45+.55*smoothstep(.0,.35,x)); float y=abs(u.y); float tw=fract(x*7.-y*1.1); return y>w*(.55+.45*step(tw,.62)) || (y>.07&&fract(x*24.-y*7.)>.66); }
`;
export function leafMaterial() {
  const f = (depth: boolean) => (s: THREE.WebGLProgramParametersWithUniforms) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute float leaf; attribute vec3 lu; attribute float glow; varying float vLeaf; varying float vGlow; varying float vUp; varying vec2 vI; varying vec3 vL; varying vec3 vLu; uniform float uTime,uWind;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vLeaf=leaf; vGlow=glow; vL=position; vLu=lu; vec2 ip=instanceMatrix[3].xz; vI=ip; float k=clamp(position.y,0.,4.); float sw=sin(uTime*1.3+ip.x*.35+ip.y*.27)*.5+sin(uTime*2.9+ip.x*.8+position.y)*.22;
      transformed.x+=sw*k*k*.013*uWind*step(.01,leaf); transformed.z+=cos(uTime*1.1+ip.y*.4)*k*k*.008*uWind*step(.01,leaf);
      ${depth ? '' : 'vUp=normalize(mat3(instanceMatrix)*normal).y;'}`);
    if (depth) s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vLu;${NOISE_GLSL}${CUT_GLSL}`).replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif(cut(vLu)) discard;');
    if (!depth) s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying float vLeaf; varying float vGlow; varying float vUp; varying vec2 vI; varying vec3 vL; varying vec3 vLu; uniform float uSnow,uAutumn,uSpring,uTime,uCloud,uNight,uNear;${NOISE_GLSL}${CUT_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float lf=step(.2,vLeaf); if(cut(vLu)) discard;
      // Whatever stands between the camera and what it is looking at thins out, so nobody fights behind a tree.
      if(uNear>0.){ vec2 sc=vViewPosition.xy/vViewPosition.z; float in1=smoothstep(.30,.12,length(sc))*smoothstep(uNear*.97,uNear*.86,vViewPosition.z); if(h21(gl_FragCoord.xy)<in1*.97) discard; }
      diffuseColor.rgb*=mix(.74+.34*vn(vL.xz*7.+vL.y*9.)+.16*vn(vL.xy*23.+vL.z*19.),1.,lf); vec2 lq=vLu.xy*3.; if(vLu.z>.5) diffuseColor.rgb*=.74+.5*vn(lq+vL.xz*9.);
      float r0=h21(floor(vI*3.)); float lum=dot(diffuseColor.rgb,vec3(.35,.5,.15)); vec3 fall=mix(mix(vec3(.95,.34,.08),vec3(1.05,.66,.12),r0),vec3(.62,.16,.07),step(.8,r0))*(lum*2.1+.06);
      diffuseColor.rgb=mix(diffuseColor.rgb,fall,uAutumn*smoothstep(.45,.9,vLeaf)*(1.-uSnow*.75)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.30,.255,.22)*(lum+.6),uSnow*smoothstep(.45,.9,vLeaf)*.75);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.84,.89,.95),uSnow*smoothstep(.12,.62,vUp)*(.35+.6*step(.05,vLeaf)));
      diffuseColor.rgb*=1.-uCloud*cloudShade(vI,uTime);`)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nif(vLu.z>.5) normal=normalize(vNormal);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=diffuseColor.rgb*vGlow*(.5+uNight*1.6);');
  };
  const m = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), 'leaf', f(false));
  const d = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), 'leafdepth', f(true));
  return { m, d };
}

interface Item { mesh: string; i: number; x: number; y: number; z: number; ry: number; s: number; cur: number; goal: number; tilt: number; ta: number; node?: string; spot?: number; count?: number; keep: number; under?: boolean }
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), QT = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), AX = new THREE.Vector3();

function layout(seed: string, nodes: ResourceNode[]) {
  const g = getGround(seed), t = g.terrain, items: Item[] = [], n: Record<string, number> = {}, tint: Record<string, number[]> = {};
  const push = (mesh: string, x: number, z: number, s: number, ry: number, color: [number, number, number], o: Partial<Item> = {}) => { const i = n[mesh] ?? 0; n[mesh] = i + 1; (tint[mesh] ??= []).push(...color); items.push({ mesh, i, x, y: groundY(x, z), z, ry, s, cur: s, goal: s, tilt: 0, ta: ry, keep: 0, ...o }); };
  for (const node of nodes) {
    const r = { s: hashString(seed + node.id) }, species = node.kind === 'grove' ? (groundY(node.x, node.z) > 3.4 ? 'pine' : next(r) < 0.4 ? 'oak' : next(r) < 0.45 ? 'birch' : 'pine') : '';
    node.spots.forEach((p, k) => {
      const v = range(r, 0.86, 1.14), ry = range(r, 0, 6.28), base = { node: node.id, spot: k, count: node.spots.length };
      if (node.kind === 'grove') { const sp = next(r) < 0.15 ? 'pine' : species; push(sp, p.x, p.z, p.s * (sp === 'pine' ? 0.98 : 0.92), ry, [v, v * range(r, 0.94, 1.06), v * 0.95], base); push('stump', p.x, p.z, p.s, ry, [1, 1, 1]);
        for (let q = 0; q < 2; q++) { const a = range(r, 0, 6.28), d = range(r, 0.7, 1.9), x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d; if (groundY(x, z) > 0.45) push(next(r) < 0.7 ? 'bush' : sp, x, z, range(r, 0.3, 0.62), a, [v * 0.9, v * 0.9, v * 0.8]); } }
      if (node.kind === 'thicket') { push('bush', p.x, p.z, p.s * 1.15, ry, [0.95, 1, 0.85]); push('berries', p.x, p.z, p.s * 1.15, ry, [1, 1, 1], base); }
      if (node.kind === 'outcrop') push('rock', p.x, p.z, p.s * 1.05, ry, [v, v, v], { ...base, keep: 0.3 });
      if (node.kind === 'vein') push('ore', p.x, p.z, p.s, ry, [1, 1, 1], { ...base, keep: 0.25 });
      if (node.kind === 'amber') push('amber', p.x, p.z, p.s * 1.1, ry, [1, 1, 1], base);
      if (node.kind === 'herbs') push('herb', p.x, p.z, p.s * 1.25, ry, [1, 1, 1], base);
    });
  }
  // Purely decorative growth, so wild ground looks wild.
  const r = { s: hashString(seed + '/deco') };
  const FL: [number, number, number][] = [[1, 0.93, 0.55], [1, 0.62, 0.62], [0.78, 0.74, 1], [1, 1, 1], [1, 0.72, 0.4]];
  for (let k = 0, b = 0, s = 0, f = 0, p = 0; k < 9000 && (b < 260 || s < 170 || f < 420 || p < 130); k++) {
    const x = range(r, 5, SIZE - 5), z = range(r, 5, SIZE - 5), y = groundY(x, z), sl = Math.hypot(groundY(x + 0.8, z) - groundY(x - 0.8, z), groundY(x, z + 0.8) - groundY(x, z - 0.8)) / 1.6, u = next(r);
    if (y < 0.5 || Math.hypot(x - t.start.x, z - t.start.z) < 6) continue;
    if (y > 4.5 && y < 9 && p < 130 && sl < 1.4) { push('pine', x, z, range(r, 0.55, 0.95), u * 6, [0.85, 0.92, 0.95]); p++; }
    else if (y < 5 && sl < 0.6 && u < 0.3 && b < 260) { push('bush', x, z, range(r, 0.35, 0.85), u * 20, [0.9, 1, 0.8]); b++; }
    else if (u < 0.5 && s < 170) { push('rock', x, z, range(r, 0.1, 0.36), u * 20, [1, 1, 1]); s++; }
    else if (y < 4.5 && sl < 0.4 && f < 420) { const c = FL[Math.floor(next(r) * FL.length)]; for (let q = 0; q < 4; q++) push('flower', x + range(r, -0.8, 0.8), z + range(r, -0.8, 0.8), range(r, 0.8, 1.3), q, c); f += 4; }
  }
  return { items, n, tint };
}

export function Flora({ seed, nodeKey }: { seed: string; nodeKey: string }) {
  const mats = useMemo(leafMaterial, []);
  const L = useMemo(() => layout(seed, Object.values(game.sim?.w.nodes ?? {})), [seed, nodeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const refs = useRef<Record<string, THREE.InstancedMesh | null>>({});
  const write = (it: Item) => { const m = refs.current[it.mesh]; if (!m) return; Q.setFromAxisAngle(UP, it.ry); if (it.tilt) { AX.set(Math.cos(it.ta), 0, Math.sin(it.ta)); QT.setFromAxisAngle(AX, it.tilt); Q.premultiply(QT); } m.setMatrixAt(it.i, M.compose(P.set(it.x, it.y - 0.05, it.z), Q, S.setScalar(Math.max(0.0001, it.cur)))); m.instanceMatrix.needsUpdate = true; };
  const built = useRef(-1);
  /** Nothing grows through a floor or a field. */
  const clear = () => { const B = Object.values(game.sim?.w.structures ?? {}).filter((s) => s.kind !== 'sign' && s.kind !== 'dock'); if (B.length === built.current) return; built.current = B.length; for (const it of L.items) { it.under = B.some((s) => Math.abs(s.x - it.x) < 5 && Math.hypot(s.x - it.x, s.z - it.z) < sizeOf(s) + (it.node ? 0.1 : 0.5)); if (!it.node) it.goal = it.under ? 0 : it.s; } };
  const goals = () => { const w = game.sim?.w; if (!w) return; clear(); for (const it of L.items) if (it.node) { if (it.under) { it.goal = 0; continue; } const n = w.nodes[it.node]; if (!n) continue; const alive = Math.ceil((n.amount / n.max) * it.count! - 0.05); it.goal = it.spot! < alive ? it.s : it.s * it.keep; } };
  useEffect(() => { built.current = -1; goals(); for (const it of L.items) { it.cur = it.goal; write(it); } for (const [k, m] of Object.entries(refs.current)) if (m && L.tint[k]) { m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(L.tint[k]), 3); m.computeBoundingSphere(); } }, [L]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = useRef(0);
  useFrame(() => {
    if (env.time - last.current > 0.3) { last.current = env.time; goals(); }
    for (const it of L.items) if (it.cur !== it.goal || it.tilt) {
      const tree = it.mesh === 'pine' || it.mesh === 'oak' || it.mesh === 'birch';
      if (tree && it.goal < it.cur) { it.tilt += (0.02 + it.tilt * 3.2) * env.dt * 1.6; if (it.tilt > 1.5) { it.cur = 0; it.tilt = 0; it.goal = 0; } }   // felled trees fall over
      else { it.tilt = 0; const d = it.goal - it.cur; it.cur = Math.abs(d) < 0.004 ? it.goal : it.cur + d * Math.min(1, env.dt * 2); }
      write(it);
    }
  });
  const g = geos() as Record<string, THREE.BufferGeometry>;
  return <>{Object.entries(L.n).map(([k, n]) => <instancedMesh key={`${seed}-${nodeKey}-${k}`} ref={(m) => { refs.current[k] = m; }} args={[g[k], mats.m, n]} customDepthMaterial={mats.d} castShadow={k !== 'flower' && k !== 'berries' && k !== 'herb'} receiveShadow frustumCulled={false} />)}</>;
}

/** A square of grass that travels with the camera; blades wrap around so the meadow is endless but cheap. */
export function Grass({ count }: { count: number }) {
  const span = 46;
  const geo = useMemo(() => {
    const g = new THREE.InstancedBufferGeometry(), v: number[] = [], h: number[] = [];
    for (let b = 0; b < 6; b++) { const a = b * 1.7, dx = Math.cos(a) * 0.02, dz = Math.sin(a) * 0.02, ox = Math.cos(a * 2.3) * 0.09, oz = Math.sin(a * 2.3) * 0.12, H = 0.17 + (b % 3) * 0.05; v.push(ox - dx, 0, oz - dz, ox + dx, 0, oz + dz, ox + Math.cos(a + 1) * 0.07, H, oz + Math.sin(a + 1) * 0.07); h.push(0, 0, 1); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('tip', new THREE.Float32BufferAttribute(h, 1)); g.setAttribute('normal', new THREE.Float32BufferAttribute(v.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const r = { s: 9 }, off = new Float32Array(count * 4); for (let i = 0; i < count; i++) { off[i * 4] = next(r) * span; off[i * 4 + 1] = next(r) * span; off[i * 4 + 2] = next(r) * 6.28; off[i * 4 + 3] = 0.65 + next(r) * 0.75; }
    g.setAttribute('off', new THREE.InstancedBufferAttribute(off, 4)); g.instanceCount = count; return g;
  }, [count]);
  const mat = useMemo(() => patch(new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide }), 'grass', (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute float tip; attribute vec4 off; uniform vec2 uCenter; uniform sampler2D uHeight,uWear; uniform float uTime,uWind,uAutumn,uSpring,uSnow; varying vec3 vC; varying vec2 vP2;${NOISE_GLSL}`)
      .replace('#include <begin_vertex>', `
      vec2 c0=uCenter-${span / 2}.; vec2 gp=c0+mod(off.xy-c0,${span}.); vec4 hm=texture2D(uHeight,gp/${SIZE}.); vec4 wr=texture2D(uWear,gp/${SIZE}.); vec2 e=vec2(1.,0.)/${SIZE}.;
      float sl=length(vec2(texture2D(uHeight,gp/${SIZE}.+e.xy).r-hm.r,texture2D(uHeight,gp/${SIZE}.+e.yx).r-hm.r));
      float k=smoothstep(.62,.95,hm.r)*smoothstep(6.8,5.4,hm.r)*smoothstep(.62,.35,sl)*smoothstep(.16,.03,wr.r+wr.g)*smoothstep(.25,.5,fbm2(gp*.21)+hm.g*.35); float ed=length(gp-uCenter)/${span / 2}.; k*=smoothstep(1.,.72,ed)*(1.-uSnow*.75);
      float ca=cos(off.z), sa=sin(off.z); vec3 q=position*off.w*(k*1.25+.0001); q.xz=mat2(ca,-sa,sa,ca)*q.xz;
      float gust=vn(gp*.16+vec2(uTime*.9,uTime*.35))-.3; q.xz+=vec2(.13,.06)*tip*k*uWind*(gust+sin(uTime*3.+gp.x*2.)*.1);
      vec3 transformed=vec3(gp.x,hm.r-.02,gp.y)+q; vec3 gc=grassTint(gp,hm.g,uAutumn,uSpring); vC=mix(gc*.66,gc*.98+vec3(.012,.013,.0),tip); vP2=gp;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vC; varying vec2 vP2; uniform float uTime,uCloud,uWet;${NOISE_GLSL}`).replace('#include <color_fragment>', 'diffuseColor.rgb=vC*(1.-uCloud*cloudShade(vP2,uTime))*(1.-uWet*.25);')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);');
  }), []);
  useFrame(() => { U.uCenter.value.set(env.target.x, env.target.z); });
  return <mesh geometry={geo} material={mat} frustumCulled={false} receiveShadow />;
}
