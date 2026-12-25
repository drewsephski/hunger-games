import type { RngState } from './rng';
import type { ActionStep, MindDecision } from './protocol';

export const ITEMS = ['berries', 'fish', 'grain', 'bread', 'wood', 'stone', 'ore', 'tool', 'herbs', 'amber'] as const;
export type Item = (typeof ITEMS)[number];
export type Bag = Partial<Record<Item, number>>;

export type NodeKind = 'grove' | 'outcrop' | 'vein' | 'thicket' | 'shoal' | 'herbs' | 'amber';
export interface ResourceNode {
  id: string; kind: NodeKind; x: number; z: number;
  amount: number; max: number;
  /** Individual trees / bushes / rocks. Units deplete from the last spot to the first. */
  spots: { x: number; z: number; s: number }[];
}

export type StructureKind =
  | 'campfire' | 'hut' | 'house' | 'farm' | 'storehouse' | 'workshop' | 'hall'
  | 'tower' | 'monument' | 'dock' | 'sign' | 'grave' | 'cache';
export type Access = 'private' | 'community' | 'everyone';
export interface Structure {
  id: string; kind: StructureKind; x: number; z: number; rot: number;
  name: string; inscription: string; inscribedBy: string | null;
  owner: string | null; community: string | null; access: Access;
  /** materials still required before labour can finish */
  needs: Bag; progress: number; done: boolean; hp: number;
  store: Bag; fuel: number;
  /** farm: 0 fallow → 1 ripe */
  growth: number; planted: boolean;
  builtTick: number; builders: string[]; variant: number;
}

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type Weather = 'clear' | 'cloudy' | 'rain' | 'storm' | 'snow' | 'fog';

export interface Memory { t: number; text: string; weight: number; who: string[]; kind: 'event' | 'note' | 'diary' | 'heard' | 'voice'; seen?: number }
export interface Regard { trust: number; view: string; met: number; last: number }
export interface Heard { t: number; from: string; text: string; direct: boolean }

export type ActivityKind = 'idle' | 'walk' | 'gather' | 'build' | 'farm' | 'craft' | 'sleep' | 'talk' | 'eat' | 'think' | 'trade' | 'fight' | 'tend' | 'watch' | 'dead';
export type PlannedStep = ActionStep & { did: string; n: number };
export interface StepResult { step: PlannedStep; status: 'running' | 'done' | 'failed' | 'dropped'; detail: string; t0: number; t1?: number }

export interface Agent {
  id: string; name: string; model: string; provisional: boolean;
  alive: boolean; born: number; died: number | null; cause: string;
  x: number; z: number; heading: number;
  look: { skin: number; hair: number; style: number; height: number };
  food: number; energy: number; warmth: number; health: number; sick: boolean;
  inv: Bag; toolUses: number;
  skills: Record<'gathering' | 'fishing' | 'farming' | 'building' | 'crafting', number>;
  plan: PlannedStep[]; decisionId: string | null; results: StepResult[];
  act: { kind: ActivityKind; label: string; t: number; n: number; path: number[] | null; pi: number; goal: { x: number; z: number } | null; ref: string | null; stuck: number };
  sleeping: boolean; chat: number;
  home: string | null; community: string | null;
  ambition: string; creed: string; mood: string;
  regard: Record<string, Regard>;
  memories: Memory[]; heard: Heard[];
  known: { nodes: Record<string, { amount: number; t: number }>; places: Record<string, number>; people: Record<string, { x: number; z: number; t: number }>; seen: number[] };
  triggers: { kind: TriggerKind; text: string; t: number; urgent: boolean }[];
  awaiting: boolean; lastAsk: number; asks: number; lastDiaryDay: number;
  rng: RngState;
  stats: AgentStats;
}
export interface AgentStats {
  gathered: number; crafted: number; built: number; harvested: number; labour: number;
  gifts: number; giftValue: number; received: number; trades: number; tradeValue: number;
  promises: number; kept: number; broken: number; thefts: number; attacks: number; heals: number;
  words: number; talks: number; partners: string[]; steps: number; stepsOk: number;
  laws: number; votes: number; explored: number; walked: number; taught: number;
}

export type TriggerKind = 'awakening' | 'plan-finished' | 'plan-failed' | 'spoken-to' | 'offer' | 'attacked' | 'robbed' | 'witnessed' | 'crisis' | 'dawn' | 'voice' | 'omen' | 'vote' | 'loss' | 'promise';

export interface Offer { id: string; kind: 'trade' | 'invite'; from: string; to: string; give: Bag; want: Bag; text: string; t: number; expires: number; community?: string }
export interface Pledge { id: string; from: string; to: string; items: Bag; left: Bag; text: string; t: number; due: number; status: 'open' | 'kept' | 'broken' }
export interface Proposal { id: string; community: string; by: string; kind: 'law' | 'leader' | 'expel'; subject: string; text: string; votes: Record<string, boolean>; t: number; closes: number; status: 'open' | 'passed' | 'rejected' }
export interface Community { id: string; name: string; charter: string; founder: string; leader: string | null; members: string[]; laws: { text: string; by: string; t: number }[]; t: number; hue: number; x: number; z: number }

export type EventKind =
  | 'arrival' | 'naming' | 'speech' | 'build' | 'gift' | 'trade' | 'pledge' | 'theft' | 'attack' | 'death'
  | 'community' | 'law' | 'discovery' | 'craft' | 'harvest' | 'weather' | 'season' | 'god' | 'diary' | 'inscription' | 'heal' | 'sick' | 'fire';
export interface WorldEvent { id: number; t: number; kind: EventKind; who: string[]; x: number; z: number; text: string; weight: 0 | 1 | 2 | 3 }

export type GodCommand =
  | { type: 'weather'; weather: Weather; days: number }
  | { type: 'skip-season' }
  | { type: 'bounty' | 'blight' }
  | { type: 'lightning' | 'meteor' | 'cache'; x: number; z: number }
  | { type: 'grow'; kind: NodeKind; x: number; z: number }
  | { type: 'spawn'; model: string; x: number; z: number; name?: string }
  | { type: 'whisper'; agent: string; text: string }
  | { type: 'proclaim'; text: string }
  | { type: 'memory'; agent: string; text: string }
  | { type: 'heal' | 'plague' | 'smite' | 'revive'; agent: string }
  | { type: 'grant'; agent: string; items: Bag }
  | { type: 'transplant'; agent: string; model: string }
  | { type: 'omen' };

/** Everything that enters the world from outside. Seed + inputs ⇒ identical history. */
export type Input = { t: number; god: GodCommand } | { t: number; mind: { agent: string; id: string; decision: MindDecision } } | { t: number; asked: { agent: string; id: string } } | { t: number; dropped: { agent: string } };

export interface Genesis {
  seed: string; name: string; roster: { model: string; name?: string }[];
  start: 'together' | 'scattered' | 'camps';
  arrivals: boolean; maxPopulation: number; harshness: number;
  /** how often the island itself stirs things up: 0 never, 1 now and then, 2 often */
  fate?: 0 | 1 | 2;
}
export interface Sample { t: number; pop: number; food: number; structures: number; communities: number; trust: number; byModel: Record<string, { wealth: number; alive: number; trust: number; gifts: number; harms: number }> }

export interface World {
  v: 1; genesis: Genesis; t: number; rng: RngState; seq: number;
  seasonShift: number; weather: Weather; weatherUntil: number; omenUntil: number;
  agents: Record<string, Agent>; order: string[];
  nodes: Record<string, ResourceNode>;
  structures: Record<string, Structure>;
  offers: Record<string, Offer>; pledges: Record<string, Pledge>;
  proposals: Record<string, Proposal>; communities: Record<string, Community>;
  events: WorldEvent[]; samples: Sample[]; inputs: Input[];
  /** footfall per cell; trails emerge where people actually walk */
  wear: Uint8Array; scorch: { x: number; z: number; r: number; t: number }[];
  arrivalsCount: number;
}
