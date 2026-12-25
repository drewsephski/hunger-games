'use client';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, BrightnessContrast, EffectComposer, HueSaturation, N8AO, SMAA, TiltShift2, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { game } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import { CameraRig } from './Camera';
import { Precipitation, Wildlife, Wrath } from './Effects';
import { env, updateEnv } from './env';
import { Flora, Grass } from './Flora';
import { Bonds, Darkroom, Ears } from './Lens';
import { People } from './People';
import { Structures } from './Structures';
import { Sky, Terrain, Water } from './Terrain';

export type Tier = 'high' | 'mid' | 'low';

function Light({ tier }: { tier: Tier }) {
  const sun = useRef<THREE.DirectionalLight>(null!), hemi = useRef<THREE.HemisphereLight>(null!), { scene } = useThree(), fog = useMemo(() => new THREE.FogExp2('#abc', 0.004), []);
  useEffect(() => { scene.fog = fog; return () => { scene.fog = null; }; }, [scene, fog]);
  useFrame((_, dt) => {
    game.update(dt); updateEnv(Math.min(0.05, dt));
    const L = sun.current, R = Math.max(16, Math.min(78, env.camDist * 0.92)), T = env.target;
    // Snap the shadow frustum to its own texels so shadows do not shimmer as the camera glides.
    const tx = (R * 2) / L.shadow.mapSize.x, sx = Math.round(T.x / tx) * tx, sz = Math.round(T.z / tx) * tx;
    L.target.position.set(sx, T.y, sz); L.target.updateMatrixWorld(); L.position.set(sx, T.y, sz).addScaledVector(env.sunDir, 110); L.color.copy(env.sun); L.intensity = env.si + env.flash * 5;
    const c = L.shadow.camera; if (Math.abs(c.right - R) > 0.5) { c.left = -R; c.right = R; c.top = R; c.bottom = -R; c.updateProjectionMatrix(); }
    hemi.current.color.copy(env.amb); hemi.current.groundColor.copy(env.gnd); hemi.current.intensity = env.ai * 1.15 + env.flash * 2.5;
    fog.color.copy(env.hor).lerp(env.top, 0.22); fog.density = (0.0022 + env.overcast * 0.0009 + env.fog * 0.013) * Math.min(1.3, 48 / env.camDist);
  }, -1);
  const s = tier === 'high' ? 2048 : tier === 'mid' ? 1536 : 1024;
  return <><directionalLight key={s} ref={sun} castShadow shadow-mapSize={[s, s]} shadow-camera-near={1} shadow-camera-far={240} shadow-bias={-0.0004} shadow-normalBias={0.05} shadow-radius={3} /><hemisphereLight ref={hemi} /></>;
}

function Post({ tier }: { tier: Tier }) {
  if (tier === 'low') return <EffectComposer multisampling={0}><ToneMapping mode={ToneMappingMode.AGX} /><HueSaturation saturation={0.2} /><BrightnessContrast brightness={0.035} contrast={0.16} /><Vignette darkness={0.45} offset={0.3} /></EffectComposer>;
  return <EffectComposer multisampling={0} enableNormalPass={false}>
    {tier === 'high' ? <N8AO halfRes aoRadius={1.6} intensity={2.1} distanceFalloff={1} aoSamples={8} denoiseSamples={4} denoiseRadius={8} color="#0a1020" /> : <></>}
    <Bloom mipmapBlur intensity={0.55} luminanceThreshold={1.05} luminanceSmoothing={0.3} radius={0.72} />
    <TiltShift2 blur={0.075} taper={0.62} samples={5} />
    <ToneMapping mode={ToneMappingMode.AGX} />
    <HueSaturation saturation={0.2} />
    <BrightnessContrast brightness={0.035} contrast={0.16} />
    <Vignette darkness={0.5} offset={0.28} />
    <SMAA />
  </EffectComposer>;
}

/** Steps detail down when the frame rate sags, and back up once it has clearly recovered. */
function Governor({ tier, setTier }: { tier: Tier; setTier: (t: Tier) => void }) {
  const q = useUI((s) => s.quality), st = useRef({ n: 0, t: 0, bad: 0, good: 0, ups: 0 });
  useEffect(() => { if (q !== 'auto') setTier(q); }, [q, setTier]);
  useFrame((_, dt) => { if (q !== 'auto' || dt > 0.5) return; const s = st.current; s.n++; s.t += dt; if (s.t < 2) return; const fps = s.n / s.t; s.n = s.t = 0; if (fps < 42) { s.bad++; s.good = 0; } else if (fps > 57) { s.good++; s.bad = 0; } if (s.bad >= 2 && tier !== 'low') { setTier(tier === 'high' ? 'mid' : 'low'); s.bad = 0; } if (s.good >= 8 && tier !== 'high' && s.ups < 2) { setTier(tier === 'low' ? 'mid' : 'high'); s.good = 0; s.ups++; } });
  return null;
}

function World({ tier }: { tier: Tier }) {
  const g = useGame(), ret = useRef<THREE.Group>(null), seed = g.sim?.w.genesis.seed; const ids = g.sim ? Object.keys(g.sim.w.nodes) : [];
  if (!seed) return null; const key = `${ids.length}-${ids.at(-1)}`;
  return <><Terrain seed={seed} /><Water /><Flora seed={seed} nodeKey={key} /><Grass key={tier} count={tier === 'high' ? 17000 : tier === 'mid' ? 10000 : 3500} /><Structures /><People /><Precipitation count={tier === 'low' ? 1400 : 3600} /><Wildlife /><Wrath /><Bonds /><CameraRig reticle={ret} />
    <group ref={ret} visible={false}><mesh rotation-x={-Math.PI / 2}><ringGeometry args={[0.93, 1, 64]} /><meshBasicMaterial color="#fff" transparent opacity={0.95} depthTest={false} toneMapped={false} /></mesh>{[0, 1, 2, 3].map((i) => <mesh key={i} rotation={[-Math.PI / 2, 0, i * 1.5708]}><ringGeometry args={[1.08, 1.2, 8, 1, -0.12, 0.24]} /><meshBasicMaterial color="#fff" transparent opacity={0.9} depthTest={false} toneMapped={false} /></mesh>)}</group></>;
}

export default function Scene() {
  const [tier, setTier] = useState<Tier>('mid');
  useEffect(() => { document.documentElement.dataset.tier = tier; }, [tier]);
  return <Canvas shadows={{ type: THREE.PCFShadowMap }} dpr={tier === 'low' ? 1 : tier === 'mid' ? [1, 1.25] : [1, 1.5]} gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }} onCreated={(s) => { (window as unknown as { genesisView: unknown }).genesisView = s; }} camera={{ fov: 32, near: 0.5, far: 900 }} style={{ position: 'fixed', inset: 0, touchAction: 'none' }}>
    <Light tier={tier} /><Sky /><World tier={tier} /><Post tier={tier} /><Governor tier={tier} setTier={setTier} /><Ears /><Darkroom />
  </Canvas>;
}
