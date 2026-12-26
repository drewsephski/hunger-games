'use client';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { game } from '@/game/game';
import { SIZE } from '@/sim/config';
import { env, getGround, NOISE_GLSL, patch, RES, U } from './env';

export function Terrain({ seed }: { seed: string }) {
  const g = useMemo(() => getGround(seed), [seed]);
  const geo = useMemo(() => {
    const G = new THREE.BufferGeometry(), pos = new Float32Array(RES * RES * 3), ix = new Uint32Array((RES - 1) * (RES - 1) * 6);
    for (let j = 0; j < RES; j++) for (let i = 0; i < RES; i++) { const o = (j * RES + i) * 3; pos[o] = (i + 0.5) / 2; pos[o + 1] = g.y[j * RES + i]; pos[o + 2] = (j + 0.5) / 2; }
    let k = 0; for (let j = 0; j < RES - 1; j++) for (let i = 0; i < RES - 1; i++) { const a = j * RES + i; ix[k++] = a; ix[k++] = a + RES; ix[k++] = a + 1; ix[k++] = a + 1; ix[k++] = a + RES; ix[k++] = a + RES + 1; }
    G.setAttribute('position', new THREE.BufferAttribute(pos, 3)); G.setIndex(new THREE.BufferAttribute(ix, 1)); G.computeVertexNormals(); return G;
  }, [g]);
  useEffect(() => () => geo.dispose(), [geo]);
  const mat = useMemo(() => patch(new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 }), 'terrain', (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vN2;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=position; vN2=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vW; varying vec3 vN2; uniform sampler2D uWear,uHeight; uniform float uTime,uSnow,uAutumn,uSpring,uWet,uCloud;${NOISE_GLSL}
      float vn3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); vec2 o=vec2(37.,17.); float z=i.z; vec2 a=i.xy+o*z, b=a+o; return mix(mix(mix(h21(a),h21(a+vec2(1,0)),f.x),mix(h21(a+vec2(0,1)),h21(a+vec2(1,1)),f.x),f.y),mix(mix(h21(b),h21(b+vec2(1,0)),f.x),mix(h21(b+vec2(0,1)),h21(b+vec2(1,1)),f.x),f.y),f.z); }`)
      .replace('#include <color_fragment>', `
      vec2 p=vW.xz; float y=vW.y; vec3 n=normalize(vN2); float sl=1.-n.y; float a=fbm2(p*.16), fine=vn(p*2.6), grit=vn(p*7.);
      float moist=texture2D(uHeight,p/${SIZE}.).g; vec4 w=texture2D(uWear,p/${SIZE}.);
      vec3 grass=grassTint(p,moist,uAutumn,uSpring);
      vec3 sand=mix(vec3(.62,.52,.35),vec3(.72,.62,.44),fine)*(.92+grit*.12);
      vec3 strat=vec3(1.+.13*(vn(vec2(y*5.5+a*7.,p.x*.35+p.y*.3))-.5)*smoothstep(.2,.5,sl)*2.);
      vec3 rock=strat*mix(vec3(.235,.225,.225),vec3(.40,.375,.345),a)*(.66+.30*vn3(vW*vec3(.7,1.5,.7))+.26*vn3(vW*3.1));
      vec3 dirt=mix(vec3(.36,.265,.165),vec3(.45,.345,.225),fine);
      grass*=(.60+.30*vn(p*1.15+9.)+.26*vn(p*5.3)+.30*vn(p*17.+vn(p*4.)*3.))*mix(.70,.90,smoothstep(20.,90.,length(vViewPosition))); grass=mix(grass,dirt*.85,smoothstep(.60,.80,fbm2(p*.42+17.))*.55);
      vec3 c=mix(sand,grass,smoothstep(.34,.78,y+(a-.5)*.55));
      c=mix(c,rock,smoothstep(.15,.30,sl+(a-.5)*.13)); c=mix(c,rock*1.04,smoothstep(6.8,9.6,y+(a-.5)*3.));
      c=mix(c,dirt,smoothstep(.05,.42,w.r+(fine-.5)*.16)*.88); c=mix(c,vec3(.045,.04,.04),smoothstep(.12,.7,w.g+(fine-.5)*.3)*.86);
      float sn=max(uSnow*smoothstep(.62,.25,sl+(a-.5)*.3)*smoothstep(.05,.55,y+a*.3), smoothstep(10.2,12.4,y+(a-.5)*2.6)*smoothstep(.62,.3,sl)); sn*=1.-smoothstep(.15,.6,w.r)*.7;
      c=mix(c,vec3(.80,.86,.93),sn*.94);
      c=mix(c,c*vec3(.34,.40,.38),smoothstep(.22,-.12,y)); c=mix(c,vec3(.035,.10,.12),smoothstep(-.4,-3.,y)*.9);
      c*=1.-uWet*.28*(1.-sn); c*=1.-uCloud*cloudShade(p,uTime);
      diffuseColor.rgb=c;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { // relief finer than the mesh: tussocks, pebbles, cracked rock
        float far=smoothstep(95.,18.,length(vViewPosition)); if(far>.01){ float st=smoothstep(.15,.4,1.-vN2.y), e=.06, k=mix(3.6,2.1,st), A=mix(.05,.15,st)*far; vec3 q=vW*k;
        float h0=vn3(q); vec3 g=vec3(vn3(q+vec3(e*k,0.,0.)),vn3(q+vec3(0.,e*k,0.)),vn3(q+vec3(0.,0.,e*k)))-h0; g=g/e*A; g-=n*dot(g,n); normal=normalize(normal-(viewMatrix*vec4(g,0.)).xyz*1.5); } }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.55,uWet*.7);');
  }), []);
  const last = useRef(0);
  useFrame(() => {
    if (env.time - last.current < 0.5) return; last.current = env.time;
    const d = g.wear.image.data as Uint8Array, sim = game.sim; if (!sim) return; const w = sim.w;
    for (let i = 0; i < w.wear.length; i++) { d[i * 4] = w.wear[i]; d[i * 4 + 1] = 0; d[i * 4 + 3] = 255; }
    const stamp = (x: number, z: number, r: number, ch: number, v: number) => { for (let j = Math.floor(z - r); j <= z + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) { if (i < 0 || j < 0 || i >= SIZE || j >= SIZE) continue; const q = 1 - Math.hypot(i + 0.5 - x, j + 0.5 - z) / r; if (q > 0) { const o = (j * SIZE + i) * 4 + ch; d[o] = Math.max(d[o], Math.min(255, q * 1.7 * v)); } } };
    for (const s of w.scorch) stamp(s.x, s.z, s.r * 1.3, 1, 255 * Math.max(0.25, 1 - (w.t - s.t) / 14000));
    for (const s of Object.values(w.structures)) if (s.kind !== 'sign' && s.kind !== 'cache' && s.kind !== 'dock') stamp(s.x, s.z, s.kind === 'campfire' ? 2.4 : s.kind === 'farm' ? 4 : 2.9, 0, s.done ? 110 : 40);
    g.wear.needsUpdate = true;
  });
  return <mesh geometry={geo} material={mat} receiveShadow frustumCulled={false} />;
}

/** Sea, river and shallows are one plane; depth comes from the height map. */
export function Water() {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...U },
    vertexShader: `#include <common>
#include <fog_pars_vertex>
varying vec3 vP; void main(){ vP=position; vec4 mvPosition=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `#include <common>
#include <fog_pars_fragment>
varying vec3 vP; uniform sampler2D uHeight; uniform float uTime,uNight,uWet,uSnow; uniform vec3 uHor,uTop,uSunCol,uSunDir;
${NOISE_GLSL}
float wv(vec2 p,float t){ return vn(p*.32+vec2(t*.22,t*.13))*.6+vn(p*.85-vec2(t*.3,-t*.17))*.28+vn(p*2.1+vec2(-t*.42,t*.36))*.13+vn(p*5.3+vec2(t*.7,-t*.5))*.055; }
void main(){ vec2 p=vP.xz; float t=uTime; vec2 uv=p/${SIZE}.; float inside=step(0.,uv.x)*step(uv.x,1.)*step(0.,uv.y)*step(uv.y,1.);
 float h=mix(-3.4,texture2D(uHeight,clamp(uv,.002,.998)).r,inside); float edge=smoothstep(0.,.05,min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y))); h=mix(-3.4,h,edge*inside);
 float depth=max(0.,-h); float e=.22; float w0=wv(p,t); vec3 n=normalize(vec3((w0-wv(p+vec2(e,0.),t))*1.15,1.,(w0-wv(p+vec2(0.,e),t))*1.15));
 vec3 V=normalize(cameraPosition-vP); float fr=pow(1.-max(dot(n,V),0.),4.);
 float lum=mix(1.,.20,uNight);
 vec3 shallow=vec3(.098,.205,.175)*lum, mid=vec3(.028,.108,.124)*lum, deep=vec3(.010,.048,.072)*lum;
 vec3 c=mix(shallow,mid,smoothstep(.08,1.1,depth)); c=mix(c,deep,smoothstep(.9,3.1,depth)); c*=.86+w0*.3;
 vec3 sky=mix(uHor,uTop,.45); c=mix(c,sky,clamp(fr*.9+.05,0.,.88));
 vec3 H=normalize(uSunDir+V); c+=uSunCol*pow(max(dot(n,H),0.),260.)*1.7*(1.-uWet*.8);
 float wash=sin(depth*9.5-t*1.15+vn(p*.55)*5.)*.5+.5; float fn=vn(p*3.2+t*.12);
 float foam=smoothstep(.34,.02,depth)*smoothstep(.42,.78,wash*.65+fn*.5); foam=max(foam,smoothstep(.11,.0,depth)*.75*smoothstep(.2,.6,fn+.2)); foam+=smoothstep(.86,.97,w0+.1*vn(p*6.))*.16*smoothstep(1.,2.8,depth);
 c=mix(c,vec3(.93,.97,.98)*mix(1.,.34,uNight),clamp(foam,0.,1.)*.85);
 float al=mix(.50,.97,smoothstep(.0,1.5,depth)); al=max(al,foam*.9); if(h>.12) al=0.;
 gl_FragColor=vec4(c,al);
#include <fog_fragment>
}`,
  }), []);
  const geo = useMemo(() => { const G = new THREE.PlaneGeometry(1400, 1400, 1, 1); G.rotateX(-Math.PI / 2); G.translate(SIZE / 2, 0, SIZE / 2); return G; }, []);
  // UniformsUtils.clone copies the fog block; the shared uniforms must stay shared by reference.
  return <mesh geometry={geo} material={mat} renderOrder={1} />;
}

export function Sky() {
  const ref = useRef<THREE.Mesh>(null!), comet = useMemo(() => ({ value: 0 }), []), over = useMemo(() => ({ value: 0 }), []);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { ...U, uComet: comet, uOver: over },
    vertexShader: 'varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position=p.xyww; }',
    fragmentShader: `varying vec3 vD; uniform vec3 uTop,uHor,uSunCol,uSunDir; uniform float uTime,uNight,uComet,uOver; ${NOISE_GLSL}
void main(){ vec3 d=normalize(vD); float y=max(d.y,0.); vec3 c=mix(uHor,uTop,smoothstep(0.,.52,y)); float s=max(dot(d,uSunDir),0.);
 c+=uSunCol*(pow(s,900.)*2.4*(1.-uNight*.4)+pow(s,14.)*.16*(1.-uNight*.75));
 vec2 q=d.xz/(d.y+.12); float cl=smoothstep(.5,.85,fbm2(q*1.1+uTime*.006)+uOver*.22)*smoothstep(.0,.22,d.y); c=mix(c,mix(uHor,vec3(1.),.35*(1.-uNight)),cl*.42);
 vec2 g=vec2(atan(d.z,d.x)*34.,asin(d.y)*42.); vec2 id=floor(g); float r=h21(id); vec2 f=fract(g)-.5; float tw=.6+.4*sin(uTime*(1.+r*3.)+r*40.);
 c+=vec3(.85,.9,1.)*smoothstep(.09,.0,length(f+(r-.5)*.6))*step(.86,r)*uNight*tw*smoothstep(.02,.2,d.y)*(1.-uOver*.9);
 if(uComet>.01){ vec3 k=normalize(vec3(-.55,.46,-.7)); vec3 T=normalize(cross(k,vec3(.25,1.,.1))); vec3 B=cross(k,T); vec2 u=vec2(dot(d-k,T),dot(d-k,B)); float tail=smoothstep(.62,.0,u.x)*step(0.,u.x)*smoothstep(.012+u.x*.15,.0,abs(u.y+u.x*u.x*.25)); tail*=.55+.45*vn(vec2(u.x*22.-uTime*.8,u.y*60.));
  c+=uComet*step(0.,dot(d,k))*(vec3(.75,.9,1.)*tail*.9+vec3(1.,.95,.85)*exp(-length(u)*70.)*2.4); }
 gl_FragColor=vec4(c,1.); }`,
  }), [comet, over]);
  useFrame(() => { comet.value = env.comet; over.value = env.overcast; });
  return <mesh ref={ref} material={mat} frustumCulled={false} renderOrder={-10}><icosahedronGeometry args={[1, 5]} /></mesh>;
}
