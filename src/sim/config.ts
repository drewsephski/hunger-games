import type { Bag, Item, NodeKind, Season, StructureKind } from './types';

export const SIZE = 160;           // world units and grid cells per side
export const TPS = 10;             // ticks per second at 1×
export const DAY = 1800;           // ticks per day (3 minutes at 1×)
export const DAWN = 0.22, DUSK = 0.8;
export const DAYS_PER_SEASON = 3;
export const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];
export const CARRY = 36;
export const SIGHT = 19;
export const SEEN_N = 20;          // coarse exploration grid

/** Rough labour cost of each good. Only used by analytics and offline minds, never shown to a language model. */
export const VALUE: Record<Item, number> = { berries: 1, fish: 1.6, grain: 1, bread: 2.6, wood: 1, stone: 1.3, ore: 2.4, tool: 9, herbs: 2, amber: 3, spear: 6, blade: 13 };
/** What each thing does in a fight: damage range, and how much likelier it is to land. The best one carried is used. */
export const ARMS: { item: Item | null; dmg: [number, number]; hit: number; breaks: number; power: number }[] = [
  { item: 'blade', dmg: [16, 28], hit: 0.06, breaks: 1 / 45, power: 2.2 }, { item: 'spear', dmg: [12, 21], hit: 0.1, breaks: 1 / 16, power: 1.75 },
  { item: 'tool', dmg: [9, 16], hit: 0, breaks: 1 / 30, power: 1.3 }, { item: null, dmg: [6, 12], hit: 0, breaks: 0, power: 1 },
];
/** Conflict setting: how fast wild food returns, and how much of it there is to begin with. */
export const PLENTY = [1, 0.62, 0.4], STOCK = [1, 0.8, 0.6];
export const NUTRITION: Bag = { bread: 34, fish: 22, berries: 13, grain: 8 };
export const EDIBLE: Item[] = ['berries', 'fish', 'bread', 'grain'];
/** fraction lost per day when carried or stored */
export const SPOIL: Bag = { berries: 0.3, fish: 0.35, bread: 0.08, grain: 0.02, herbs: 0.05 };

export interface NodeSpec { item: Item; label: string; ticks: number; skill: 'gathering' | 'fishing'; regrow: number; count: number; max: [number, number]; spots: [number, number]; r: number; tool: boolean }
export const NODES: Record<NodeKind, NodeSpec> = {
  grove:   { item: 'wood',    label: 'grove',        ticks: 26, skill: 'gathering', regrow: 0.10, count: 30, max: [36, 70], spots: [9, 18], r: 6.5, tool: true },
  outcrop: { item: 'stone',   label: 'stone outcrop', ticks: 34, skill: 'gathering', regrow: 0,    count: 13, max: [50, 90], spots: [3, 5],  r: 2.4, tool: true },
  vein:    { item: 'ore',     label: 'ore vein',      ticks: 52, skill: 'gathering', regrow: 0,    count: 5,  max: [20, 36], spots: [3, 4],  r: 2.0, tool: true },
  thicket: { item: 'berries', label: 'berry thicket', ticks: 20, skill: 'gathering', regrow: 0.42, count: 13, max: [14, 26], spots: [4, 7],  r: 2.6, tool: false },
  shoal:   { item: 'fish',    label: 'fishing spot',  ticks: 42, skill: 'fishing',   regrow: 0.38, count: 7,  max: [18, 30], spots: [1, 1],  r: 1,   tool: false },
  herbs:   { item: 'herbs',   label: 'herb patch',    ticks: 28, skill: 'gathering', regrow: 0.4,  count: 7,  max: [5, 9],   spots: [4, 6],  r: 1.8, tool: false },
  amber:   { item: 'amber',   label: 'amber seam',    ticks: 60, skill: 'gathering', regrow: 0,    count: 5,  max: [6, 12],  spots: [3, 4],  r: 1.4, tool: false },
};
export const SEASON_GROWTH: Record<Season, Partial<Record<NodeKind, number>> & { farm: number }> = {
  spring: { thicket: 1, shoal: 1.2, herbs: 1.4, grove: 1.4, farm: 1 },
  summer: { thicket: 1.4, shoal: 1, herbs: 1, grove: 1.2, farm: 1.25 },
  autumn: { thicket: 0.8, shoal: 0.9, herbs: 0.7, grove: 0.6, farm: 0.9 },
  winter: { thicket: 0, shoal: 0.15, herbs: 0, grove: 0, farm: 0 },
};

export interface BuildSpec { cost: Bag; labour: number; hp: number; size: number; storage: number; beds: number; what: string }
export const BUILDS: Record<Exclude<StructureKind, 'grave' | 'cache'>, BuildSpec> = {
  campfire:   { cost: { wood: 4 }, labour: 40, hp: 20, size: 1, storage: 0, beds: 0, what: 'warms everyone near it while it has fuel (1 wood burns ~2 hours); food can be baked here' },
  hut:        { cost: { wood: 12 }, labour: 160, hp: 50, size: 2, storage: 40, beds: 2, what: 'shelter for 2, keeps sleepers warm, small private store' },
  house:      { cost: { wood: 22, stone: 14 }, labour: 340, hp: 120, size: 2.6, storage: 80, beds: 4, what: 'sturdy home for 4, larger store' },
  farm:       { cost: { wood: 6 }, labour: 120, hp: 30, size: 3, storage: 0, beds: 0, what: 'plant it, wait ~2 days (not in winter), harvest ~22 grain; grain keeps almost forever' },
  storehouse: { cost: { wood: 18, stone: 8 }, labour: 260, hp: 100, size: 2.6, storage: 400, beds: 0, what: 'big store that halves spoilage; its owner sets who may take from it' },
  workshop:   { cost: { wood: 16, stone: 12 }, labour: 280, hp: 100, size: 2.6, storage: 30, beds: 0, what: 'lets anyone craft tools (2 wood + 2 ore each); a tool makes gathering wood, stone and ore much faster' },
  hall:       { cost: { wood: 36, stone: 26 }, labour: 620, hp: 200, size: 4, storage: 100, beds: 0, what: 'a gathering place; warm inside' },
  tower:      { cost: { wood: 20, stone: 16 }, labour: 340, hp: 120, size: 1.8, storage: 0, beds: 0, what: 'whoever stands near it sees twice as far' },
  monument:   { cost: { stone: 40 }, labour: 700, hp: 300, size: 2.4, storage: 0, beds: 0, what: 'serves no practical purpose; carries an inscription and is visible from afar' },
  dock:       { cost: { wood: 14 }, labour: 180, hp: 60, size: 2, storage: 20, beds: 0, what: 'must be by water; fishing near it is twice as fast' },
  sign:       { cost: { wood: 2 }, labour: 24, hp: 15, size: 0.6, storage: 0, beds: 0, what: 'carries an inscription anyone can read' },
};
export type Buildable = keyof typeof BUILDS;

export const FALLBACK_NAMES = ['Ansel', 'Brisa', 'Corin', 'Dalia', 'Edda', 'Faro', 'Greta', 'Halden', 'Ilse', 'Joren', 'Kestrel', 'Liora', 'Marek', 'Nadia', 'Orrin', 'Petra', 'Quill', 'Runa', 'Soren', 'Tamsin', 'Ulla', 'Viggo', 'Wren', 'Yara', 'Zev', 'Alder', 'Bettina', 'Cato', 'Drusa', 'Emeric'];

export const dayOf = (t: number) => Math.floor(t / DAY) + 1;
export const timeOfDay = (t: number) => (t % DAY) / DAY;
export const isNight = (t: number) => { const d = timeOfDay(t); return d < DAWN || d > DUSK; };
export const clock = (t: number) => { const m = Math.floor(timeOfDay(t) * 1440); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor((m % 60) / 10) * 10).padStart(2, '0')}`; };
