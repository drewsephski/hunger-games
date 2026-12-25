'use client';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { game } from '@/game/game';
import { useUI } from '@/game/ui-store';
import { clock, dayOf } from '@/sim/config';
import { env, groundY } from './env';
import { updateSound, wake } from './sound';
import { vis } from './shared';

const SEG = 18, MAX = 120, BLUE = new THREE.Color('#6db0f2'), RED = new THREE.Color('#f0745f');
/** Trust drawn in the world itself: an arc between two people, wider the more strongly they feel. */
export function Bonds() {
  const on = useUI((s) => s.bonds);
  const { geo, mat, pos, col } = useMemo(() => {
    const pos = new Float32Array(MAX * (SEG + 1) * 6), col = new Float32Array(MAX * (SEG + 1) * 8), ix: number[] = []; for (let m = 0; m < MAX; m++) for (let s = 0; s < SEG; s++) { const a = (m * (SEG + 1) + s) * 2; ix.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); geo.setAttribute('color', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage)); geo.setIndex(ix); return { geo, pos, col, mat: new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, toneMapped: false, fog: false }) };
  }, []);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  useFrame(() => {
    if (!on || !game.sim) return; const L = game.sim.living, sel = useUI.getState().selected; let m = 0; const p = new THREE.Vector3(), q = new THREE.Vector3(), d = new THREE.Vector3(), side = new THREE.Vector3(), eye = new THREE.Vector3();
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length && m < MAX; j++) {
      const a = L[i], b = L[j], x = a.regard[b.id]?.trust, y = b.regard[a.id]?.trust; if (x === undefined && y === undefined) continue; if (sel && sel !== a.id && sel !== b.id) continue; const v = ((x ?? y)! + (y ?? x)!) / 2; if (Math.abs(v) < 5) continue; const A = vis.get(a.id), B = vis.get(b.id); if (!A || !B) continue;
      const c = v > 0 ? BLUE : RED, len = A.distanceTo(B), lift = 0.8 + len * 0.2, w = (0.02 + (Math.abs(v) / 100) * 0.075) * Math.max(1, env.camDist / 22), al = 0.3 + Math.abs(v) / 160;
      for (let s = 0; s <= SEG; s++) { const t = s / SEG, at = (k: number, o: THREE.Vector3) => { o.lerpVectors(A, B, k); o.y = Math.max(o.y, groundY(o.x, o.z)) + 0.9 + Math.sin(k * Math.PI) * lift; return o; }; at(t, p); at(Math.min(1, t + 0.02), q); if (t === 1) { q.copy(p); at(0.98, p); d.subVectors(q, p); p.copy(q); } else d.subVectors(q, p); eye.subVectors(env.camPos, p); side.crossVectors(d, eye).normalize().multiplyScalar(w * (0.45 + 0.55 * Math.sin(t * Math.PI)));
        const o = (m * (SEG + 1) + s) * 2; pos.set([p.x + side.x, p.y + side.y, p.z + side.z, p.x - side.x, p.y - side.y, p.z - side.z], o * 3); const pulse = al * (0.72 + 0.28 * Math.sin(t * 9 - env.time * 2.4)); col.set([c.r, c.g, c.b, pulse, c.r, c.g, c.b, pulse], o * 4); }
      m++;
    }
    geo.setDrawRange(0, m * SEG * 6); geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true;
  });
  return on ? <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={7} /> : null;
}

export function Ears() {
  useEffect(() => { const f = () => wake(); addEventListener('pointerdown', f); addEventListener('keydown', f); return () => { removeEventListener('pointerdown', f); removeEventListener('keydown', f); }; }, []);
  useFrame(() => updateSound()); return null;
}

/** Develops a postcard straight after the frame is drawn, while the picture is still in the buffer. */
export function Darkroom() {
  const gl = useThree((s) => s.gl);
  useFrame(() => {
    const u = useUI.getState(); if (u.postcard !== 'shoot' || !game.sim) return;
    const src = gl.domElement, W = 1600, H = 1000, B = 128, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!, k = Math.max((W - 48) / src.width, (H - B - 24) / src.height), sw = (W - 48) / k, sh = (H - B - 24) / k, w = game.sim.w;
    x.fillStyle = '#f3eee1'; x.fillRect(0, 0, W, H); x.imageSmoothingQuality = 'high'; x.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 24, 24, W - 48, H - B - 24);
    x.fillStyle = '#1b1a16'; x.textBaseline = 'middle'; x.font = '400 44px Marcellus, serif'; x.letterSpacing = '6px'; const name = w.genesis.name.toUpperCase(); x.fillText(name, 40, H - B / 2 + 2); const nw = x.measureText(name).width; x.letterSpacing = '0px';
    const hot = u.selected ? w.agents[u.selected] : null, line = hot ? `${hot.name}, ${hot.alive ? hot.act.label || 'idle' : 'remembered'}` : `${game.sim.living.length} souls`; x.font = 'italic 420 27px "Newsreader Variable", Georgia, serif'; x.fillStyle = 'rgba(27,26,22,.72)'; x.fillText(line, 64 + nw, H - B / 2 + 4); x.textAlign = 'right'; x.fillText(`Day ${dayOf(w.t)}, ${clock(w.t)}, ${game.sim.season}`, W - 40, H - B / 2 + 4);
    u.set({ postcard: c.toDataURL('image/jpeg', 0.92) });
  }, 2);
  return null;
}
