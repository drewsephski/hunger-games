'use client';
import { Tooltip } from 'radix-ui';
import { Component, useEffect, type ReactNode } from 'react';
import { game } from '@/game/game';
import { useGame, useUI } from '@/game/ui-store';
import Scene from '@/world/Scene';
import { Chronicle } from './Chronicle';
import { Caption, Labels, Notices, Roster, SPEEDS, TopBar } from './Hud';
import { Corner, Postcard } from './Fortune';
import { Inspector, PlaceCard } from './Inspector';
import { Observatory } from './Observatory';
import { Palette } from './Palette';
import { Powers } from './Powers';
import { Settings } from './Settings';
import { connect, Start } from './Start';
import { Timelines } from './Timelines';

class Guard extends Component<{ children: ReactNode }, { bad: string }> {
  state = { bad: '' };
  static getDerivedStateFromError(e: Error) { return { bad: e.message }; }
  render() { return this.state.bad ? <div className="fixed inset-0 grid place-content-center gap-3 text-center p-8"><h1 className="t-display text-3xl">The world could not be drawn</h1><p className="t-soft max-w-[46ch]">GENESIS needs WebGL 2. Check that hardware acceleration is on in your browser, then reload.</p><p className="t-mute text-xs">{this.state.bad}</p></div> : this.props.children; }
}

function useKeys() {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const u = useUI.getState(), a = document.activeElement, typing = !!a && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName); if (!game.meta) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); u.set({ palette: !u.palette }); return; }
      if (e.key === 'Escape') { if (document.querySelector('[data-radix-popper-content-wrapper]') || u.palette || u.overlay === 'settings') return; if (!u.chrome) u.set({ chrome: true }); else if (u.power) u.set({ power: null }); else if (u.overlay) u.set({ overlay: null }); else u.set({ selected: null, place: null, following: false, director: false }); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || u.palette) return; const k = e.key.toLowerCase();
      if (k === ' ') { if (a instanceof HTMLButtonElement && !a.closest('.dial')) a.blur(); e.preventDefault(); game.togglePause(); } else if (/^[1-4]$/.test(k)) game.setSpeed(SPEEDS[+k - 1]);
      else if (k === 'o') u.set({ overlay: u.overlay === 'observatory' ? null : 'observatory' }); else if (k === 't') u.set({ overlay: u.overlay === 'timelines' ? null : 'timelines' });
      else if (u.overlay) return; else if (k === 'c') u.set({ director: !u.director, selected: null }); else if (k === 'h') u.set({ chrome: !u.chrome }); else if (k === 'l') u.set({ labels: !u.labels }); else if (k === 'j') u.set({ feed: u.tab !== 'events' || !u.feed || !!u.selected || !!u.place, tab: 'events', selected: null, place: null, director: false });
      else if (k === 'p') u.set({ feed: u.tab !== 'prophecies' || !u.feed || !!u.selected || !!u.place || u.director, tab: 'prophecies', selected: null, place: null, director: false });
      else if (k === 'g') game.skipAhead(); else if (k === 'b') u.set({ bonds: !u.bonds }); else if (k === 'v') u.set({ thoughts: !u.thoughts }); else if (k === 'm') u.keep({ sound: !u.sound }); else if (k === 'i') u.set({ postcard: 'shoot' });
      else if (k === 'n') { const L = game.sim!.living, i = L.findIndex((x) => x.id === u.selected); if (L.length) u.select(L[(i + 1) % L.length].id); }
    };
    const bye = () => { if (document.visibilityState === 'hidden') void game.save(); };
    addEventListener('keydown', f); document.addEventListener('visibilitychange', bye); return () => { removeEventListener('keydown', f); document.removeEventListener('visibilitychange', bye); };
  }, []);
}

export default function App() {
  useKeys(); const g = useGame(), u = useUI(), playing = !!g.sim && !!g.meta;
  useEffect(() => { void connect(sessionStorage.getItem('genesis-code') ?? ''); if (window.innerWidth < 760) useUI.setState({ feed: false }); }, []);
  return <Guard><Tooltip.Provider delayDuration={350} skipDelayDuration={200}>
    <Scene />
    {playing && <>
      <Labels />
      <div className="hud" data-off={u.chrome ? 0 : 1} inert={!u.chrome}>
        <TopBar />{!u.director && <Roster />}
        {u.selected ? <Inspector key="i" /> : u.place ? <PlaceCard /> : u.feed && !u.director ? <Chronicle /> : null}
        {!u.director && <Powers />}<Corner /><Notices />
      </div>
      <div className="hud" style={{ pointerEvents: 'none', zIndex: 15 }}><Caption />{u.director && <div className="cue">Drag the world to take over, or press C</div>}</div>
      {u.overlay === 'observatory' && <Observatory />}{u.overlay === 'timelines' && <Timelines />}{u.overlay === 'settings' && <Settings />}
      <Palette /><Postcard />
    </>}
    {!playing && <Start />}
    {!playing && g.notices.length > 0 && <div className="hud" style={{ zIndex: 40 }}><Notices /></div>}
  </Tooltip.Provider></Guard>;
}
