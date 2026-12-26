import { create } from 'zustand';
import { useSyncExternalStore } from 'react';
import { game } from './game';
import type { NodeKind } from '@/sim/types';

export type Power = 'lightning' | 'meteor' | 'cache' | 'arms' | 'spawn' | `grow:${NodeKind}`;
export interface ServerInfo { live: boolean; reason: string | null; hasKey: boolean; needsCode: boolean; cap: number; spent: number; error?: string }
interface UI {
  selected: string | null; following: boolean; place: string | null; power: Power | null; spawnModel: string;
  overlay: null | 'observatory' | 'timelines' | 'settings'; palette: boolean; director: boolean; labels: boolean; chrome: boolean;
  quality: 'auto' | 'high' | 'low'; focus: { x: number; z: number; n: number; close?: boolean } | null; caption: string; feed: boolean; server: ServerInfo | null;
  tab: 'events' | 'prophecies' | 'saga'; sound: boolean; volume: number; bonds: boolean; thoughts: boolean; recaps: boolean; tips: string[]; postcard: string | null; onStage: string | null;
  /** remember a preference across visits */
  keep: (p: Partial<Pick<UI, 'sound' | 'volume' | 'recaps' | 'tips'>>) => void;
  set: (p: Partial<UI>) => void; select: (id: string | null, follow?: boolean) => void; lookAt: (x: number, z: number, close?: boolean) => void;
}
function prefs(): Partial<UI> { try { return typeof window === 'undefined' ? {} : (JSON.parse(localStorage.getItem('genesis-prefs') ?? '{}') as Partial<UI>); } catch { return {}; } }
export const useUI = create<UI>((set, get) => ({
  selected: null, following: false, place: null, power: null, spawnModel: 'offline/planner', overlay: null, palette: false, director: false, labels: true, chrome: true, quality: 'auto', focus: null, caption: '', feed: true, server: null,
  tab: 'events', sound: true, volume: 0.6, bonds: false, thoughts: false, recaps: true, tips: [], postcard: null, onStage: null, ...prefs(),
  keep: (p) => { set(p); const { sound, volume, recaps, tips } = get(); try { localStorage.setItem('genesis-prefs', JSON.stringify({ sound, volume, recaps, tips })); } catch { /* private window */ } },
  set, select: (id, follow = true) => set({ selected: id, following: !!id && follow, place: null, director: false }),
  lookAt: (x, z, close) => set({ focus: { x, z, n: (get().focus?.n ?? 0) + 1, close }, following: false, director: false }),
}));
/** Re-render on the game's throttled heartbeat (about 4 Hz). */
export const useGame = () => { useSyncExternalStore(game.subscribe, game.getVersion, () => 0); return game; };
if (typeof window !== 'undefined') (window as unknown as { genesisUI: unknown }).genesisUI = useUI;
