import * as THREE from 'three';
import { game } from '@/game/game';
import { DAWN, DAY, DUSK, SIZE } from '@/sim/config';
import { getTerrain, type Terrain } from '@/sim/terrain';

const C = (h: string) => new THREE.Color(h);
/** Sky keyed by time of day. Everything lit in the scene, and the interface accent, comes from this one table. */
const KEYS: { t: number; top: THREE.Color; hor: THREE.Color; sun: THREE.Color; si: number; amb: THREE.Color; gnd: THREE.Color; ai: number; ui: THREE.Color }[] = [
  { t: 0.0,  top: C('#080c16'), hor: C('#17202f'), sun: C('#a9bbdb'), si: 1.9, amb: C('#5c6f92'), gnd: C('#343c4b'), ai: 2.1, ui: C('#a9bdf5') },
  { t: 0.17, top: C('#0d1422'), hor: C('#2b3347'), sun: C('#a6b6d8'), si: 1.7,  amb: C('#5f7092'), gnd: C('#343b4a'), ai: 1.95, ui: C('#b3bdf0') },
  { t: 0.225, top: C('#36507f'), hor: C('#f0a184'), sun: C('#ff9c68'), si: 1.5, amb: C('#8e86ad'), gnd: C('#4c4450'), ai: 1.15, ui: C('#f4b49c') },
  { t: 0.3,  top: C('#4a86bd'), hor: C('#f1d3b0'), sun: C('#ffd3a0'), si: 2.9,  amb: C('#a3bcd8'), gnd: C('#6c6a58'), ai: 1.25, ui: C('#f3d3ae') },
  { t: 0.5,  top: C('#3f86c6'), hor: C('#bfdcea'), sun: C('#fff0d6'), si: 3.5,  amb: C('#b3d0ea'), gnd: C('#7b7a5e'), ai: 1.35, ui: C('#f0e3c4') },
  { t: 0.68, top: C('#4580b8'), hor: C('#ecd3ac'), sun: C('#ffdca6'), si: 3.1,  amb: C('#a9bfd8'), gnd: C('#746c55'), ai: 1.25, ui: C('#f3d9ac') },
  { t: 0.775, top: C('#39487c'), hor: C('#e08a63'), sun: C('#ff9a62'), si: 2.0, amb: C('#8f7fa8'), gnd: C('#51424e'), ai: 1.1, ui: C('#f5a887') },
  { t: 0.83, top: C('#141a2d'), hor: C('#453f56'), sun: C('#a3b1d6'), si: 1.45, amb: C('#5f6b8e'), gnd: C('#343847'), ai: 1.8, ui: C('#c0b2ec') },
  { t: 1.0,  top: C('#080c16'), hor: C('#17202f'), sun: C('#a9bbdb'), si: 1.9, amb: C('#5c6f92'), gnd: C('#343c4b'), ai: 2.1, ui: C('#a9bdf5') },
];

export const env = {
  tod: 0.3, night: 0, time: 0, dt: 0.016,
  sunDir: new THREE.Vector3(0.4, 0.8, 0.2), top: C('#4a86bd'), hor: C('#f1d3b0'), sun: C('#ffd3a0'), amb: C('#a3bcd8'), gnd: C('#6c6a58'), ui: C('#f3d3ae'),
  si: 3, ai: 1, overcast: 0, rain: 0, snowfall: 0, fog: 0, snow: 0, autumn: 0, spring: 0.5, flash: 0, comet: 0, frame: 0,
  target: new THREE.Vector3(SIZE / 2, 0, SIZE / 2), camDist: 60, camPos: new THREE.Vector3(), camera: null as THREE.Camera | null, w: 1, h: 1,
};
/** Shared by every patched material, so one write per frame updates the whole world. */
export const U = {
  uTime: { value: 0 }, uSnow: { value: 0 }, uAutumn: { value: 0 }, uSpring: { value: 0 }, uWet: { value: 0 }, uWind: { value: 1 }, uNight: { value: 0 }, uCloud: { value: 0.35 }, uNear: { value: 0 },
  uCenter: { value: new THREE.Vector2(80, 80) }, uHeight: { value: null as THREE.Texture | null }, uWear: { value: null as THREE.DataTexture | null },
  uSunCol: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uTop: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
};

const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const tmp = new THREE.Color(), GREY = C('#8c98a3'), DARKGREY = C('#3a4452');
let lastSim: unknown = null, lastT = 0;
export function updateEnv(dt: number) {
  const sim = game.sim; env.dt = dt; env.time += dt;
  const running = sim && game.meta;
  const tod = running ? ((sim.w.t + game.alpha) % DAY) / DAY : 0.285 + Math.sin(env.time * 0.03) * 0.035;
  env.tod = tod;
  let i = 0; while (i < KEYS.length - 2 && KEYS[i + 1].t <= tod) i++;
  const a = KEYS[i], b = KEYS[i + 1], k = (tod - a.t) / (b.t - a.t);
  const wx = running ? sim.w.weather : 'clear', season = running ? sim.season : 'spring';
  // Opening or forking a world lands in its season at once; living through it fades.
  const jump = !!sim && (sim !== lastSim || Math.abs(sim.w.t - lastT) > 300); lastSim = sim; lastT = sim?.w.t ?? 0;
  const e = jump ? 1 : 1 - Math.exp(-dt * 0.9), slow = jump ? 2 : 1 - Math.exp(-dt * 0.35 * Math.max(1, Math.min(4, game.speed)));
  env.overcast = mix(env.overcast, { clear: 0, cloudy: 0.55, rain: 0.8, storm: 1, snow: 0.7, fog: 0.6 }[wx], e);
  env.rain = mix(env.rain, wx === 'rain' ? 0.6 : wx === 'storm' ? 1 : 0, e); env.snowfall = mix(env.snowfall, wx === 'snow' ? 1 : 0, e); env.fog = mix(env.fog, wx === 'fog' ? 1 : wx === 'storm' ? 0.35 : wx === 'snow' ? 0.3 : 0, e);
  env.snow = mix(env.snow, season === 'winter' ? 1 : wx === 'snow' ? 0.4 : 0, slow * 0.5); env.autumn = mix(env.autumn, season === 'autumn' ? 1 : season === 'winter' ? 0.75 : 0, slow * 0.5); env.spring = mix(env.spring, season === 'spring' ? 1 : 0, slow * 0.5);
  env.comet = mix(env.comet, running && sim.w.omenUntil > sim.w.t ? 1 : 0, e);
  env.top.lerpColors(a.top, b.top, k); env.hor.lerpColors(a.hor, b.hor, k); env.sun.lerpColors(a.sun, b.sun, k); env.amb.lerpColors(a.amb, b.amb, k); env.gnd.lerpColors(a.gnd, b.gnd, k); env.ui.lerpColors(a.ui, b.ui, k);
  env.si = mix(a.si, b.si, k); env.ai = mix(a.ai, b.ai, k);
  env.night = tod < DAWN ? Math.min(1, (DAWN + 0.03 - tod) / 0.06) : tod > DUSK - 0.03 ? Math.min(1, (tod - DUSK + 0.03) / 0.06) : 0;
  tmp.lerpColors(GREY, DARKGREY, env.night); const o = env.overcast;
  env.top.lerp(tmp, o * 0.62); env.hor.lerp(tmp, o * 0.6); env.sun.lerp(tmp, o * 0.45); env.si *= 1 - o * 0.62; env.ai *= 1 + o * 0.1;
  if (wx === 'storm' && Math.random() < dt * 0.12) env.flash = 1; env.flash *= Math.exp(-dt * 7);
  // By day the sun crosses the sky; by night the same lamp stands in for the moon.
  const day = tod > DAWN - 0.012 && tod < DUSK + 0.012, p = day ? (tod - DAWN) / (DUSK - DAWN) : ((tod - DUSK + 1) % 1) / (1 - DUSK + DAWN);
  const an = Math.PI * Math.min(0.94, Math.max(0.06, p)); env.sunDir.set(Math.cos(an) * 0.86, Math.sin(an) * (day ? 0.95 : 0.8) + 0.16, 0.42).normalize();
  U.uTime.value = env.time; U.uNear.value = env.camDist < 32 ? env.camDist : 0; U.uSnow.value = env.snow; U.uAutumn.value = env.autumn; U.uSpring.value = env.spring; U.uWet.value = env.rain; U.uWind.value = 0.6 + env.rain * 1.6 + o * 0.4; U.uNight.value = env.night; U.uCloud.value = 0.3 * (1 - o) * (1 - env.night * 0.7);
  U.uSunCol.value.copy(env.sun).multiplyScalar(env.si / 3); U.uHor.value.copy(env.hor); U.uTop.value.copy(env.top); U.uSunDir.value.copy(env.sunDir);
  if (typeof document !== 'undefined' && ++env.frame % 30 === 0) document.documentElement.style.setProperty('--sky', `#${env.ui.getHexString()}`);
}

// ───────── ground: the simulation grid, smoothed for rendering
export const RES = SIZE * 2;
export interface Ground { terrain: Terrain; y: Float32Array; tex: THREE.DataTexture; wear: THREE.DataTexture }
const cr = (a: number, b: number, c: number, d: number, t: number) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
let ground: Ground | null = null;
export function getGround(seed: string): Ground {
  if (ground?.terrain.seed === seed) return ground;
  const t = getTerrain(seed), y = new Float32Array(RES * RES), N = SIZE, H = (x: number, z: number) => t.h[Math.max(0, Math.min(N - 1, z)) * N + Math.max(0, Math.min(N - 1, x))];
  const half = new Uint16Array(RES * RES * 4);
  for (let j = 0; j < RES; j++) for (let i = 0; i < RES; i++) {
    const fx = (i + 0.5) / 2 - 0.5, fz = (j + 0.5) / 2 - 0.5, xi = Math.floor(fx), zi = Math.floor(fz), u = fx - xi, v = fz - zi;
    const row = (k: number) => cr(H(xi - 1, zi + k), H(xi, zi + k), H(xi + 1, zi + k), H(xi + 2, zi + k), u);
    const h = cr(row(-1), row(0), row(1), row(2), v), o = j * RES + i; y[o] = h;
    half[o * 4] = THREE.DataUtils.toHalfFloat(h); half[o * 4 + 1] = THREE.DataUtils.toHalfFloat(t.m[Math.max(0, Math.min(N - 1, zi)) * N + Math.max(0, Math.min(N - 1, xi))]); half[o * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const tex = new THREE.DataTexture(half, RES, RES, THREE.RGBAFormat, THREE.HalfFloatType); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const wear = new THREE.DataTexture(new Uint8Array(SIZE * SIZE * 4), SIZE, SIZE, THREE.RGBAFormat); wear.magFilter = wear.minFilter = THREE.LinearFilter; wear.needsUpdate = true;
  ground?.tex.dispose(); ground?.wear.dispose();
  ground = { terrain: t, y, tex, wear }; U.uHeight.value = tex; U.uWear.value = wear;
  return ground;
}
export function groundY(x: number, z: number): number {
  const g = ground; if (!g) return 0;
  const fx = Math.max(0, Math.min(RES - 1.001, x * 2 - 0.5)), fz = Math.max(0, Math.min(RES - 1.001, z * 2 - 0.5)), i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, o = j * RES + i, y = g.y;
  return (y[o] * (1 - u) + y[o + 1] * u) * (1 - v) + (y[o + RES] * (1 - u) + y[o + RES + 1] * u) * v;
}
export const standY = (x: number, z: number) => Math.max(-0.16, groundY(x, z));
/** March a camera ray onto the ground. Cheaper than raycasting the mesh, and good enough to place a meteor. */
export function pickGround(ray: THREE.Ray): THREE.Vector3 | null {
  const p = new THREE.Vector3(); let last = 0;
  for (let d = 0; d < 420; d += 0.7) {
    ray.at(d, p); if (p.x < -20 || p.z < -20 || p.x > SIZE + 20 || p.z > SIZE + 20) { if (p.y < 0) return null; last = d; continue; }
    if (p.y <= Math.max(0, groundY(p.x, p.z))) { let a = last, b = d; for (let k = 0; k < 8; k++) { const m = (a + b) / 2; ray.at(m, p); if (p.y <= Math.max(0, groundY(p.x, p.z))) b = m; else a = m; } return ray.at(b, p); }
    last = d;
  }
  return null;
}

export const NOISE_GLSL = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fbm2(vec2 p){ return vn(p)*.55+vn(p*2.07+3.1)*.29+vn(p*4.3+7.7)*.16; }
float cloudShade(vec2 p, float t){ return smoothstep(.46,.68,fbm2(p*.018+vec2(t*.012,t*.006))); }
vec3 grassTint(vec2 p, float m, float autumn, float spring){
  float a=fbm2(p*.055), b=vn(p*.4);
  vec3 lush=vec3(.175,.262,.092), dry=vec3(.345,.332,.155), deep=vec3(.092,.178,.082);
  vec3 c=mix(dry,lush,smoothstep(.28,.66,m*.6+a*.5)); c=mix(c,deep,smoothstep(.58,.86,m)*.6); c*=.88+b*.26;
  c=mix(c,mix(vec3(.50,.36,.12),vec3(.38,.30,.12),a),autumn*.62); c=mix(c,c*vec3(.97,1.08,.94)+vec3(.0,.008,.0),spring*.6); return c; }
`;
/** Patch a built-in material: shared uniforms plus snippets at known chunks. */
export function patch(m: THREE.Material, key: string, f: (s: THREE.WebGLProgramParametersWithUniforms) => void) {
  m.onBeforeCompile = (s) => { Object.assign(s.uniforms, U); f(s); }; m.customProgramCacheKey = () => key; return m;
}
