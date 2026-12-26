import { game } from '@/game/game';
import { useUI } from '@/game/ui-store';
import type { EventKind, Season } from '@/sim/types';
import { env } from './env';

/** Everything you hear is synthesised here from the state of the world. No audio files. */
type Bed = { g: GainNode; f?: BiquadFilterNode };
let ac: AudioContext | null = null, out: GainNode, wet: GainNode, music: GainNode, beds: Record<'wind' | 'sea' | 'rain' | 'fire', Bed>, noise: AudioBuffer;
let nextBird = 0, nextCricket = 0, nextChord = 0, nextNote = 0, lastEvent = -1, lastSim: unknown = null, wasFlash = 0, lastHit = 0, step = 0, tension = 0;

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
/** Each season has its own scale, so the year changes key as it turns. */
const SCALE: Record<Season, number[]> = { spring: [0, 2, 4, 7, 9], summer: [0, 2, 4, 6, 7, 11], autumn: [0, 2, 3, 7, 9], winter: [0, 2, 3, 7, 8] };
const ROOT: Record<Season, number> = { spring: 50, summer: 52, autumn: 48, winter: 45 };
const CHORDS = [[0, 2, 4], [3, 5, 7], [1, 3, 5], [4, 6, 8]];
const deg = (s: Season, d: number) => { const S = SCALE[s], n = S.length; return ROOT[s] + S[((d % n) + n) % n] + 12 * Math.floor(d / n); };

function bed(type: BiquadFilterType, freq: number, q: number): Bed { const s = ac!.createBufferSource(), f = ac!.createBiquadFilter(), g = ac!.createGain(); s.buffer = noise; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0; s.connect(f).connect(g).connect(out); s.start(0, Math.random() * 3); return { g, f }; }
function boot() {
  ac = new AudioContext(); const n = ac.sampleRate * 4; noise = ac.createBuffer(1, n, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0, b = 0; i < n; i++) { b = b * 0.97 + (Math.random() * 2 - 1) * 0.12; d[i] = b * 1.6 + (Math.random() * 2 - 1) * 0.12; }
  const lim = ac.createDynamicsCompressor(); lim.threshold.value = -16; out = ac.createGain(); out.gain.value = 0; out.connect(lim).connect(ac.destination);
  const ir = ac.createBuffer(2, ac.sampleRate * 3.2, ac.sampleRate); for (let c = 0; c < 2; c++) { const x = ir.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * (1 - i / x.length) ** 2.8; }
  const rv = ac.createConvolver(); rv.buffer = ir; wet = ac.createGain(); wet.gain.value = 0.5; wet.connect(rv).connect(out); music = ac.createGain(); music.gain.value = 0.55; music.connect(out); music.connect(wet);
  beds = { wind: bed('bandpass', 380, 0.7), sea: bed('lowpass', 520, 0.3), rain: bed('highpass', 2600, 0.3), fire: bed('bandpass', 900, 1.2) };
}
function tone(f: number, t: number, len: number, vol: number, o: { type?: OscillatorType; attack?: number; to?: AudioNode; slide?: number; cut?: number; pan?: number } = {}) {
  const c = ac!, os = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter(), p = c.createStereoPanner(), a = o.attack ?? 0.01; os.type = o.type ?? 'sine'; os.frequency.setValueAtTime(f, t); if (o.slide) os.frequency.exponentialRampToValueAtTime(f * o.slide, t + len);
  lp.type = 'lowpass'; lp.frequency.value = o.cut ?? 6000; p.pan.value = o.pan ?? 0; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + len); os.connect(lp).connect(g).connect(p).connect(o.to ?? music); os.start(t); os.stop(t + len + 0.05);
}
function thump(t: number, vol: number, len: number, cut: number) { const s = ac!.createBufferSource(), f = ac!.createBiquadFilter(), g = ac!.createGain(); s.buffer = noise; f.type = 'lowpass'; f.frequency.setValueAtTime(cut, t); f.frequency.exponentialRampToValueAtTime(50, t + len); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len); s.connect(f).connect(g); g.connect(out); g.connect(wet); s.start(t, Math.random() * 2, len + 0.1); }

/** A short figure for each kind of turning point. */
function sting(kind: EventKind, weight: number, s: Season, t: number) {
  const n = (d: number, at: number, len = 1.8, v = 0.075, type: OscillatorType = 'triangle') => tone(hz(deg(s, d) + 12), t + at, len, v, { type, attack: 0.008, cut: 3200 });
  if (kind === 'death') { tone(hz(deg(s, 0) - 12), t, 5, 0.2, { attack: 0.02 }); n(4, 0.2, 3); n(2, 0.9, 3); n(0, 1.7, 4.5); }
  else if (kind === 'attack' || kind === 'theft') { tension = 1; tone(hz(deg(s, 0) - 12), t, 1.6, 0.2, { type: 'sawtooth', cut: 260 }); tone(hz(deg(s, 0) - 11), t + 0.05, 1.8, 0.14, { type: 'sawtooth', cut: 300 }); }
  else if (kind === 'community' || kind === 'law') { [0, 2, 4, 5, 7].forEach((d, i) => n(d, i * 0.13, 2.6)); }
  else if (kind === 'arrival' || kind === 'naming') { n(2, 0); n(4, 0.18, 2.4); }
  else if (kind === 'gift' || kind === 'trade' || kind === 'pledge' || kind === 'heal') { n(5, 0, 1.4, 0.05, 'sine'); n(7, 0.12, 1.8, 0.05, 'sine'); }
  else if (kind === 'discovery') { [4, 6, 9].forEach((d, i) => n(d, i * 0.09, 2, 0.05, 'sine')); }
  else if (kind === 'build') thump(t, 0.35, 0.25, 700);
  else if (kind === 'god' || (kind === 'fire' && weight > 2)) { thump(t, 0.6, 2.2, 400); n(0, 0.05, 4, 0.07, 'sine'); n(4, 0.05, 4, 0.06, 'sine'); }
  else if (kind === 'season') [0, 4, 7, 9].forEach((d, i) => n(d, i * 0.32, 4, 0.06, 'sine'));
}

export function wake() { if (!useUI.getState().sound) return; if (!ac) boot(); if (ac!.state === 'suspended') void ac!.resume(); }
/** Called every frame; everything here is cheap parameter smoothing and a little look-ahead scheduling. */
export function updateSound() {
  const u = useUI.getState(); if (!ac) return; const t = ac.currentTime, sim = game.sim, on = u.sound && !document.hidden ? u.volume : 0; out.gain.setTargetAtTime(on, t, 0.25); if (!on || !sim || ac.state !== 'running') return;
  const near = Math.max(0, 1 - env.camDist / 90), day = 1 - env.night, S = sim.season, set = (b: Bed, v: number) => b.g.gain.setTargetAtTime(v, t, 0.6);
  const gust = 0.5 + 0.5 * Math.sin(env.time * 0.23) * Math.sin(env.time * 0.071), swell = 0.5 + 0.5 * Math.sin(env.time * 0.62), T = sim.terrain, i = Math.round(env.target.z) * 160 + Math.round(env.target.x); let shore = 0; for (const o of [0, 14, -14, 14 * 160, -14 * 160]) if ((T.h[i + o] ?? -1) < 0) shore += 0.2;
  set(beds.wind, 0.05 + gust * 0.07 + env.overcast * 0.08 + env.snowfall * 0.06 + (1 - near) * 0.05); beds.wind.f!.frequency.setTargetAtTime(280 + gust * 320 + env.rain * 200, t, 0.8); set(beds.sea, (0.05 + shore * 0.32) * (0.45 + swell * 0.55)); set(beds.rain, env.rain * 0.13);
  // Blows, each one only as loud as it is near: a dull thud, with a ring of metal when a weapon is in it.
  if (lastSim !== sim) lastHit = sim.w.t; let heard = 0; for (const h of sim.w.hits ?? []) if (h.t > lastHit && heard < 3) { const v = near * Math.max(0, 1 - Math.hypot(h.x - env.target.x, h.z - env.target.z) / 26); if (v < 0.05) continue; const at = t + 0.1 + heard++ * 0.05 + Math.random() * 0.03; if (h.dmg) { thump(at, 0.5 * v, 0.13, 420); thump(at, 0.16 * v, 0.05, 2600); } else tone(180, at, 0.16, 0.03 * v, { type: 'triangle', slide: 0.5, to: out, cut: 900 }); if (h.arm === 'blade' || h.arm === 'tool' || (h.arm && !h.dmg)) for (const f of [2130, 3370, 5120]) tone(f * (0.96 + Math.random() * 0.08), at, 0.35, 0.011 * v, { type: 'triangle', attack: 0.002, to: wet, cut: 9000 }); } lastHit = sim.w.t;
  let fire = 0; for (const s of Object.values(sim.w.structures)) if (s.burning) fire = Math.max(fire, 2.6 * (1 - Math.hypot(s.x - env.target.x, s.z - env.target.z) / 34)); for (const s of Object.values(sim.w.structures)) if (s.kind === 'campfire' && s.fuel > 0) fire = Math.max(fire, 1 - Math.hypot(s.x - env.target.x, s.z - env.target.z) / 16); fire = Math.max(0, fire) * near; set(beds.fire, fire * 0.05); if (fire > 0.1 && Math.random() < 0.09 * fire) thump(t, 0.12 * fire * Math.random(), 0.04, 5000);
  if (env.flash > 0.5 && wasFlash <= 0.5) thump(t + 0.35 + Math.random() * 0.7, 0.9, 3.4, 260); wasFlash = env.flash;
  if (t > nextBird) { nextBird = t + 0.8 + Math.random() * 5; const v = day * (1 - env.rain) * (1 - env.snow * 0.85) * (0.4 + near * 0.6); if (v > 0.15) { const f = 2100 + Math.random() * 1900, pan = Math.random() * 1.6 - 0.8, n = 2 + Math.floor(Math.random() * 4); for (let k = 0; k < n; k++) tone(f * (1 + (Math.random() - 0.5) * 0.22), t + k * (0.09 + Math.random() * 0.07), 0.08, 0.016 * v, { slide: 0.75 + Math.random() * 0.6, pan, to: wet, cut: 9000 }); } }
  if (t > nextCricket) { nextCricket = t + 0.55 + Math.random() * 0.5; const v = env.night * (1 - env.snow) * (1 - env.rain) * near; if (v > 0.1) for (let k = 0; k < 3; k++) tone(4300, t + k * 0.045, 0.035, 0.009 * v, { to: out, cut: 9000, pan: Math.sin(t) * 0.6 }); }
  tension = Math.max(0, tension - env.dt / 26);
  if (t > nextChord) { const len = 9 + env.night * 4; nextChord = t + len; const c = CHORDS[step++ % 4]; for (const d of c) for (const x of [-0.05, 0.06]) tone(hz(deg(S, d) + x), t + Math.random() * 0.4, len + 3.5, 0.027, { type: 'triangle', attack: 3.2, cut: 500 + day * 700, pan: x * 9 }); tone(hz(deg(S, c[0]) - 12), t, len + 2, 0.05, { attack: 2.5, cut: 300 }); if (tension > 0.2) tone(hz(deg(S, c[0]) - 11), t + 1, len, 0.028 * tension, { attack: 3, type: 'sawtooth', cut: 240 }); nextNote = t + 1.5; }
  if (t > nextNote) { nextNote = t + [0.75, 1.5, 1.5, 3, 4.5][Math.floor(Math.random() * 5)] * (1 + env.night * 0.6); if (Math.random() < 0.62) tone(hz(deg(S, CHORDS[(step + 3) % 4][Math.floor(Math.random() * 3)] + 5)), t, 3.2, 0.03, { attack: 0.012, cut: 2200, pan: Math.random() - 0.5 }); }
  const E = sim.w.events; if (lastSim !== sim) { lastSim = sim; lastEvent = E.at(-1)?.id ?? 0; } let best: (typeof E)[number] | null = null; for (let k = E.length - 1; k >= 0 && E[k].id > lastEvent; k--) if (E[k].weight >= 2 && (!best || E[k].weight > best.weight)) best = E[k]; lastEvent = E.at(-1)?.id ?? lastEvent; if (best) sting(best.kind, best.weight, S, t + 0.02);
}
