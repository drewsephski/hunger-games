'use client';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { game } from '@/game/game';
import { DAY, SIZE } from '@/sim/config';
import { env, groundY, NOISE_GLSL, U } from './env';

const rand = (n: number, k: number) => { const s = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };

/** Rain and snow fall in a box around the camera; all motion happens in the vertex shader. */
export function Precipitation({ count }: { count: number }) {
  const amt = useMemo(() => ({ value: 0 }), []), snow = useMemo(() => ({ value: 0 }), []), mesh = useRef<THREE.Mesh>(null!);
  const geo = useMemo(() => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3)); const o = new Float32Array(count * 4); for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) o[i * 4 + k] = rand(i, k); g.setAttribute('o', new THREE.InstancedBufferAttribute(o, 4)); g.instanceCount = count; return g; }, [count]);
  const mat = useMemo(() => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uCenter: U.uCenter, uAmt: amt, uSn: snow, uNight: U.uNight },
    vertexShader: `attribute vec4 o; uniform float uTime,uAmt,uSn; uniform vec2 uCenter; varying float vA; varying vec2 vQ; void main(){ vec3 B=vec3(56.,26.,56.); float sp=mix(26.,1.9,uSn)*(.8+o.w*.4); vec3 p; p.xz=uCenter-28.+mod(o.xz*56.-uCenter+28.+vec2(uTime*mix(3.,.9,uSn),uTime*.6)+uSn*vec2(sin(uTime*.8+o.w*30.),cos(uTime*.6+o.w*50.))*.9,56.); p.y=mod(o.y*26.-uTime*sp,26.); vec4 c=viewMatrix*vec4(p,1.); vec2 q=position.xy; vec4 d=viewMatrix*vec4(p+vec3(-.11,1.,-.02)*.62,1.); vQ=vec2(position.x*2.,position.y*2.-1.); vec4 r=mix(c,d,q.y); r.x+=q.x*.014; vec4 s=c; s.xy+=vec2(q.x,q.y-.5)*(.07+o.w*.06); gl_Position=projectionMatrix*mix(r,s,uSn); vA=step(o.w*.999,uAmt)*mix(.24,.85,uSn)*smoothstep(5.,14.,-c.z); }`,
    fragmentShader: 'varying float vA; varying vec2 vQ; uniform float uSn,uNight; void main(){ if(vA<.01) discard; float a=vA*mix(1.,smoothstep(1.,.2,length(vQ)),uSn); gl_FragColor=vec4(mix(vec3(.72,.82,.92),vec3(1.),uSn)*mix(1.,.5,uNight),a); }' }), [amt, snow]);
  useFrame(() => { snow.value = env.snowfall > env.rain ? 1 : 0; amt.value = Math.max(env.rain, env.snowfall); mesh.current.visible = amt.value > 0.02; });
  return <mesh ref={mesh} geometry={geo} material={mat} frustumCulled={false} renderOrder={6} />;
}

/** Birds by day, fireflies on warm nights, fish turning in the shoals. */
export function Wildlife() {
  const birds = useRef<THREE.InstancedMesh>(null!), flies = useRef<THREE.Points>(null!), rings = useRef<THREE.InstancedMesh>(null!), fish = useRef<THREE.InstancedMesh>(null!);
  const NB = 26, NF = 150;
  const bg = useMemo(() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.16, 0, 0, -0.1, 0.5, 0.0, -0.06, 0, 0, 0.16, -0.5, 0.0, -0.06, 0, 0, -0.1], 3)); return g; }, []);
  const bm = useMemo(() => new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { uTime: U.uTime, uHor: U.uHor }, vertexShader: 'uniform float uTime; void main(){ vec3 p=position; float k=instanceMatrix[3].x+instanceMatrix[3].z; p.y+=abs(p.x)*sin(uTime*7.+k)*.75; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(p,1.); }', fragmentShader: 'uniform vec3 uHor; void main(){ gl_FragColor=vec4(mix(vec3(.07,.08,.10),uHor,.22),1.); }' }), []);
  const fg = useMemo(() => { const g = new THREE.BufferGeometry(), p = new Float32Array(NF * 3); for (let i = 0; i < NF * 3; i++) p[i] = rand(i, 3); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); return g; }, []);
  const fm = useMemo(() => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...U }, vertexShader: `uniform float uTime,uNight,uSnow; uniform vec2 uCenter; uniform sampler2D uHeight; varying float vA; void main(){ vec3 s=position; vec2 g=uCenter-22.+mod(s.xz*44.-uCenter+22.+vec2(sin(uTime*.3+s.y*40.),cos(uTime*.24+s.x*40.))*1.6,44.); float h=texture2D(uHeight,g/${SIZE}.).r; float y=h+.35+s.y*1.3+sin(uTime*.9+s.x*30.)*.25; vec4 c=viewMatrix*vec4(g.x,y,g.y,1.); gl_Position=projectionMatrix*c; vA=uNight*(1.-uSnow)*step(.4,h)*step(h,5.)*smoothstep(.1,1.,sin(uTime*(1.+s.x)+s.z*50.)); gl_PointSize=min(14.,150./-c.z); }`, fragmentShader: 'varying float vA; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=exp(-d*d*4.5)*vA; if(a<.01) discard; gl_FragColor=vec4(vec3(1.,.92,.4)*a*1.7,a); }' }), []);
  const m = useMemo(() => new THREE.Matrix4(), []), q = useMemo(() => new THREE.Quaternion(), []), e = useMemo(() => new THREE.Euler(), []), p = useMemo(() => new THREE.Vector3(), []), one = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const t = env.time; for (let i = 0; i < NB; i++) { const f = i % 3, a = t * (0.055 + f * 0.012) + f * 2.1 + (i % 9) * 0.045, R = 34 + f * 17 + Math.sin(t * 0.07 + f) * 9 + ((i * 7) % 5) * 1.3, cx = SIZE / 2 + Math.sin(f * 3) * 16, cz = SIZE / 2 + Math.cos(f * 5) * 16; p.set(cx + Math.cos(a) * R, 17 + f * 3 + Math.sin(t * 0.4 + i) * 0.8 + (i % 4) * 0.5, cz + Math.sin(a) * R); e.set(0, -a, Math.sin(t * 0.3 + f) * 0.2); q.setFromEuler(e); birds.current.setMatrixAt(i, m.compose(p, q, one.setScalar(1 - env.night * 0.999))); } birds.current.instanceMatrix.needsUpdate = true; birds.current.visible = env.night < 0.9 && env.rain < 0.6;
    const N = Object.values(game.sim?.w.nodes ?? {}).filter((n) => n.kind === 'shoal').slice(0, 12); let k = 0, j = 0;
    for (const n of N) { const rich = n.amount / n.max; if (rich < 0.08) continue; let wx = n.x, wz = n.z, lo = 0; for (let a = 0; a < 8; a++) { const x = n.x + Math.cos(a * 0.785) * 2.1, z = n.z + Math.sin(a * 0.785) * 2.1, h = groundY(x, z); if (h < lo) { lo = h; wx = x; wz = z; } }
      for (let c = 0; c < 2; c++) { const f = (t * 0.32 + c * 0.5 + rand(k, 1)) % 1, r = 0.12 + f * 1.05; q.identity(); m.compose(p.set(wx + (rand(k, 2) - 0.5) * 1.2, 0.025, wz + (rand(k, 4) - 0.5) * 1.2), q, one.set(r, 1 - f, r)); rings.current.setMatrixAt(k++, m); }
      const ju = (t * 0.21 + rand(j, 9) * 5) % (2.4 + (1 - rich) * 5); const up = ju < 0.16 ? ju / 0.16 : -1; e.set(up < 0 ? 0 : -1.1 + up * 2.2, j * 2, 0); q.setFromEuler(e); m.compose(p.set(wx + Math.sin(j * 2) * (up - 0.5) * 0.9, up < 0 ? -9 : Math.sin(up * Math.PI) * 0.6, wz + Math.cos(j * 2) * (up - 0.5) * 0.9), q, one.set(0.6, 0.9, 1.9)); fish.current.setMatrixAt(j++, m); }
    rings.current.count = k; fish.current.count = j; rings.current.instanceMatrix.needsUpdate = fish.current.instanceMatrix.needsUpdate = true;
  });
  const rm = useMemo(() => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, vertexShader: 'varying float vA; void main(){ vA=instanceMatrix[1].y; vec3 p=(instanceMatrix*vec4(position.x,0.,position.z,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }', fragmentShader: 'varying float vA; void main(){ gl_FragColor=vec4(.9,.97,1.,vA*.42); }' }), []);
  const rg = useMemo(() => { const g = new THREE.RingGeometry(0.88, 1, 32); g.rotateX(-Math.PI / 2); return g; }, []);
  return <><instancedMesh ref={birds} args={[bg, bm, NB]} frustumCulled={false} /><points ref={flies} geometry={fg} material={fm} frustumCulled={false} renderOrder={5} /><instancedMesh ref={rings} args={[rg, rm, 30]} frustumCulled={false} renderOrder={2} /><instancedMesh ref={fish} args={[undefined, undefined, 14]} frustumCulled={false}><sphereGeometry args={[0.13, 8, 6]} /><meshStandardMaterial color="#9fb6c4" roughness={0.35} metalness={0.3} /></instancedMesh></>;
}

/** Bolts and falling stars, triggered by new scorch marks in the world state. */
export function Wrath() {
  const last = useRef<{ t: number; n: number; sim: unknown }>({ t: 0, n: 0, sim: null }), fx = useRef<{ x: number; z: number; big: boolean; age: number }[]>([]);
  const bolt = useRef<THREE.Mesh>(null!), wave = useRef<THREE.Mesh>(null!), light = useRef<THREE.PointLight>(null!), star = useRef<THREE.Mesh>(null!);
  const bm = useMemo(() => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 0 }, uS: { value: 0 } }, vertexShader: 'varying vec2 vU; void main(){ vU=uv; vec4 c=modelMatrix*vec4(0.,0.,0.,1.); vec4 v=viewMatrix*(c+vec4(0.,position.y,0.,0.)); v.x+=position.x; gl_Position=projectionMatrix*v; }', fragmentShader: `varying vec2 vU; uniform float uA,uS; ${NOISE_GLSL} void main(){ float y=vU.y*14.+uS; float o=(vn(vec2(y,uS))-.5)*.5+(vn(vec2(y*3.,uS+4.))-.5)*.2; float d=abs(vU.x-.5-o*smoothstep(0.,.12,vU.y)*.8); float a=.0035/(d*d+.0016)*.32+smoothstep(.02,.0,d); gl_FragColor=vec4(vec3(.72,.82,1.)*a*2.2,a)*uA; }` }), []);
  useFrame(() => {
    const w = game.sim?.w; if (!w) return; const L = last.current;
    if (L.sim !== game.sim) { L.sim = game.sim; L.n = w.scorch.at(-1)?.t ?? 0; }
    for (const s of w.scorch) if (w.t - s.t < 60) if (s.t > L.n || (s.t === w.t && !fx.current.some((f) => f.x === s.x && f.z === s.z) && s.t >= L.n)) { if (!fx.current.some((f) => f.x === s.x && f.z === s.z)) fx.current.push({ x: s.x, z: s.z, big: s.r > 5, age: 0 }); }
    L.n = Math.max(L.n, w.scorch.at(-1)?.t ?? 0); fx.current = fx.current.filter((f) => (f.age += env.dt) < 2.6);
    const f = fx.current.at(-1); bolt.current.visible = !!f && !f.big && f.age < 0.55; wave.current.visible = !!f; star.current.visible = false; light.current.intensity = 0; if (!f) return;
    const y = Math.max(0, groundY(f.x, f.z)); if (bolt.current.visible) { bolt.current.position.set(f.x, y, f.z); bm.uniforms.uA.value = (f.age < 0.12 || (f.age > 0.2 && f.age < 0.3) ? 1 : 0.35) * (1 - f.age / 0.55); bm.uniforms.uS.value = Math.floor(f.age * 18) * 3.7 + f.x; if (f.age < 0.05) env.flash = 1; }
    const r = f.big ? 14 : 5, p = Math.min(1, f.age / (f.big ? 1.6 : 0.9)); wave.current.position.set(f.x, y + 0.25, f.z); wave.current.scale.setScalar(0.3 + r * (1 - Math.pow(1 - p, 3))); (wave.current.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.75; light.current.position.set(f.x, y + 3, f.z); light.current.color.set(f.big ? '#ff8b3d' : '#b9ccff'); light.current.intensity = (f.big ? 900 : 420) * Math.exp(-f.age * 3.4); if (f.big && f.age < 0.05) env.flash = 1.4;
    if (f.big && f.age < 0.35) { star.current.visible = true; const u = 1 - f.age / 0.35; star.current.position.set(f.x - u * 24, y + u * 42, f.z - u * 14); }
  });
  return <><mesh ref={bolt} material={bm} position-y={15} frustumCulled={false} renderOrder={9}><planeGeometry args={[7, 32, 1, 24]} onUpdate={(g) => { if (!g.userData.up) { g.translate(0, 16, 0); g.userData.up = 1; } }} /></mesh><mesh ref={wave} rotation-x={-Math.PI / 2} renderOrder={8}><ringGeometry args={[0.86, 1, 64]} /><meshBasicMaterial color="#fff1d8" transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} /></mesh><mesh ref={star}><icosahedronGeometry args={[0.9, 1]} /><meshBasicMaterial color={[6, 3, 1.2]} toneMapped={false} /></mesh><pointLight ref={light} distance={60} decay={1.6} intensity={0} /></>;
}

/** What a fight leaves: a brief spray with each wounding blow, and stains that dry and fade over a couple of days. */
export function Blood() {
  const NS = 90, ND = 150, stain = useRef<THREE.InstancedMesh>(null!), drops = useRef<THREE.InstancedMesh>(null!), st = useRef<{ sim: unknown; t: number; i: number; laid: string }>({ sim: null, t: 0, i: 0, laid: '' });
  const pool = useMemo(() => Array.from({ length: ND }, () => ({ x: 0, y: -9, z: 0, vx: 0, vy: 0, vz: 0, life: 0, s: 0, dust: 0 })), []);
  const sm = useMemo(() => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { uNight: U.uNight, uSunCol: U.uSunCol }, vertexShader: 'attribute vec2 age; varying vec2 vU; varying vec2 vA; void main(){ vU=uv*2.-1.; vA=age; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.); }',
    fragmentShader: `varying vec2 vU; varying vec2 vA; uniform float uNight; ${NOISE_GLSL} void main(){ float an=atan(vU.y,vU.x), d=length(vU); float e=.50+.22*vn(vec2(an*1.6+vA.y*40.,vA.y*9.))+.16*vn(vec2(an*5.+vA.y*7.,3.)); float a=smoothstep(e,e-.13,d); float sp=smoothstep(.72,.78,vn(vU*8.+vA.y*31.))*smoothstep(1.,.55,d); a=max(a,sp*.85)*(1.-vA.x); if(a<.02) discard; vec3 c=mix(vec3(.040,.003,.003),vec3(.045,.014,.010),smoothstep(.0,.35,vA.x)); gl_FragColor=vec4(c*mix(1.,.35,uNight),a*.88); }` }), []);
  const dm = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.35 }), []), ages = useMemo(() => new THREE.InstancedBufferAttribute(new Float32Array(NS * 2), 2), []);
  const m = useMemo(() => new THREE.Matrix4(), []), q = useMemo(() => new THREE.Quaternion(), []), n = useMemo(() => new THREE.Vector3(), []), v = useMemo(() => new THREE.Vector3(), []), sc = useMemo(() => new THREE.Vector3(), []), Z = useMemo(() => new THREE.Vector3(0, 0, 1), []), red = useMemo(() => new THREE.Color('#5a0806'), []), tan = useMemo(() => new THREE.Color('#8a7a5e'), []);
  useFrame(() => {
    const w = game.sim?.w; if (!w) return; const S = st.current; if (S.sim !== game.sim) { S.sim = game.sim; S.t = w.t; S.laid = ''; }
    for (const h of w.hits ?? []) if (h.t > S.t) { const by = w.agents[h.by], gy = groundY(h.x, h.z), dx = by ? h.x - by.x : 0, dz = by ? h.z - by.z : 0, L = Math.hypot(dx, dz) || 1, c = !h.dmg ? 3 : h.arm ? 9 + Math.min(12, h.dmg) : 4; for (let k = 0; k < c; k++) { const d = pool[S.i++ % ND], r = rand(S.i, 5), r2 = rand(S.i, 8), dust = !h.dmg || (!h.arm && k > 0) ? 1 : 0; Object.assign(d, { x: h.x, y: gy + (dust ? 0.05 : 0.72 + r * 0.25), z: h.z, vx: (dx / L) * (0.6 + r * 1.8) + (r2 - 0.5) * 1.7, vy: dust ? 0.5 : 0.6 + r2 * 1.9, vz: (dz / L) * (0.6 + r * 1.8) + (rand(S.i, 11) - 0.5) * 1.7, life: 1, s: dust ? 0.018 : 0.006 + r2 * 0.012, dust }); } } S.t = w.t;
    const dt = game.paused ? 0 : env.dt * Math.min(2.5, Math.max(1, game.speed * 0.5)); let live = false; q.identity();
    pool.forEach((d, i) => { if (d.life > 0) { live = true; d.life -= dt * (d.dust ? 1.8 : 0.75); d.vy -= dt * (d.dust ? 1 : 7.5); d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; const g = groundY(d.x, d.z) + 0.012; if (d.y < g) { d.y = g; d.vx = d.vz = d.vy = 0; } } const s = d.life > 0 ? d.s * Math.min(1, d.life * 3) : 0; drops.current.setMatrixAt(i, m.compose(v.set(d.x, d.y, d.z), q, sc.set(s, d.dust ? s * 0.6 : s * (1 + Math.min(2, Math.abs(d.vy) * 0.6)), s))); drops.current.setColorAt(i, d.dust ? tan : red); });
    drops.current.visible = live; if (live) { drops.current.instanceMatrix.needsUpdate = true; if (drops.current.instanceColor) drops.current.instanceColor.needsUpdate = true; }
    const B = w.blood ?? [], key = `${B.length}:${B.at(-1)?.t ?? 0}:${Math.floor(w.t / 40)}`; if (key === S.laid) return; S.laid = key; let c = 0;
    for (const b of B) { const old = (w.t - b.t) / (DAY * 2); if (old >= 1 || c >= NS) continue; const g = groundY(b.x, b.z); if (g < 0) continue; n.set(groundY(b.x - 0.4, b.z) - groundY(b.x + 0.4, b.z), 0.8, groundY(b.x, b.z - 0.4) - groundY(b.x, b.z + 0.4)).normalize(); q.setFromUnitVectors(Z, n); const r = b.r * 0.62; stain.current.setMatrixAt(c, m.compose(v.set(b.x, g, b.z).addScaledVector(n, 0.035), q, sc.set(r, r, r))); ages.setXY(c, old, (b.x * 7.31 + b.z * 3.17) % 1); c++; }
    stain.current.count = c; stain.current.instanceMatrix.needsUpdate = true; ages.needsUpdate = true;
  });
  return <><instancedMesh ref={stain} args={[undefined, sm, NS]} frustumCulled={false} renderOrder={1}><planeGeometry args={[2, 2]}><primitive object={ages} attach="attributes-age" /></planeGeometry></instancedMesh><instancedMesh ref={drops} args={[undefined, dm, ND]} frustumCulled={false}><icosahedronGeometry args={[1, 1]} /></instancedMesh></>;
}
