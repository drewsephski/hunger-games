import { z } from 'zod';
import { ITEMS, type Bag, type Item } from './types';

export const VERBS = [
  'go', 'explore', 'gather', 'build', 'help', 'tend', 'craft', 'store', 'take', 'stoke', 'sleep', 'wait',
  'say', 'give', 'offer', 'accept', 'decline', 'promise', 'share_map', 'heal', 'steal', 'rob', 'attack', 'flee', 'yield', 'demolish', 'burn',
  'found', 'invite', 'leave', 'propose', 'vote', 'inscribe', 'access', 'continue',
] as const;
export type Verb = (typeof VERBS)[number];

/**
 * One flat shape for every verb. Unions are poorly supported by several providers' strict modes; a flat object is
 * supported everywhere, and the engine validates meaning anyway.
 */
export const StepSchema = z.object({
  do: z.enum(VERBS),
  target: z.string().describe('id or name the action is aimed at; "" if none'),
  items: z.string().describe('goods, e.g. "6 wood, 2 stone"; "" if none'),
  for: z.string().describe('what you want in return / extra argument; "" if none'),
  text: z.string().describe('spoken words, name or inscription; "" if none'),
});
export type ActionStep = z.infer<typeof StepSchema>;

export const DecisionSchema = z.object({
  thought: z.string().describe('private thought, 1-2 sentences, nobody else sees it'),
  reason: z.string().describe('why this plan, one sentence'),
  mood: z.string().describe('one or two words'),
  plan: z.array(StepSchema).describe('1 to 5 steps, carried out in order'),
  feelings: z.array(z.object({
    who: z.string().describe('person id'),
    trust: z.number().describe('-100 to 100'),
    view: z.string().describe('your private opinion, a few words'),
  })).describe('only people whose standing with you changed; may be empty'),
  remember: z.string().describe('one durable fact or lesson to keep; "" if none'),
  ambition: z.string().describe('new long-term ambition; "" to keep the current one'),
  diary: z.string().describe('only when asked for a diary entry; otherwise ""'),
  name: z.string().describe('only on awakening: the name you choose; otherwise ""'),
});
export type MindDecision = z.infer<typeof DecisionSchema>;

const ALIAS: Record<string, Item> = { berry: 'berries', fishes: 'fish', grains: 'grain', wheat: 'grain', loaf: 'bread', loaves: 'bread', breads: 'bread', log: 'wood', logs: 'wood', timber: 'wood', stones: 'stone', rock: 'stone', rocks: 'stone', ores: 'ore', tools: 'tool', herb: 'herbs', ambers: 'amber', spears: 'spear', blades: 'blade', knife: 'blade', sword: 'blade' };
/** Words weaker models reach for, and the verb they plainly mean. */
const SAID: Record<string, Verb> = { fight: 'attack', kill: 'attack', threaten: 'rob', demand: 'rob', run: 'flee', escape: 'flee', surrender: 'yield', submit: 'yield', ignite: 'burn', torch: 'burn', loot: 'take', defend: 'attack' };

/** "6 wood, 2 stone" → { wood: 6, stone: 2 }. Unknown words are ignored; quantities are whole and positive. */
export function parseBag(s: string): Bag {
  const out: Bag = {};
  for (const m of s.toLowerCase().matchAll(/(\d+)?\s*x?\s*([a-z]+)/g)) {
    const it = (ITEMS as readonly string[]).includes(m[2]) ? (m[2] as Item) : ALIAS[m[2]];
    if (!it) continue;
    const n = m[1] === undefined ? 1 : Math.min(999, parseInt(m[1], 10));
    if (n > 0) out[it] = (out[it] ?? 0) + n;
  }
  return out;
}
export const bagText = (b: Bag) => {
  const parts = Object.entries(b).filter(([, n]) => n! >= 1).map(([k, n]) => `${Math.floor(n!)} ${k}`);
  return parts.length ? parts.join(', ') : 'nothing';
};

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** Clamp whatever a mind produced to safe sizes. Returns null when there is no usable plan. */
export function sanitize(raw: unknown): MindDecision | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const plan: ActionStep[] = [];
  for (const s of Array.isArray(r.plan) ? r.plan.slice(0, 6) : []) {
    const o = (s ?? {}) as Record<string, unknown>;
    const said = clip(o.do, 20).toLowerCase(), verb = SAID[said] ?? said;
    if (!(VERBS as readonly string[]).includes(verb)) continue;
    plan.push({ do: verb as Verb, target: clip(o.target, 60), items: clip(o.items, 80), for: said === 'kill' ? 'kill' : clip(o.for, 160), text: clip(o.text, 320) });
  }
  if (!plan.length) return null;
  const feelings = (Array.isArray(r.feelings) ? r.feelings.slice(0, 6) : []).map((f) => {
    const o = (f ?? {}) as Record<string, unknown>;
    return { who: clip(o.who, 40), trust: Math.max(-100, Math.min(100, Math.round(Number(o.trust) || 0))), view: clip(o.view, 90) };
  }).filter((f) => f.who);
  return {
    thought: clip(r.thought, 420), reason: clip(r.reason, 320), mood: clip(r.mood, 32), plan, feelings,
    remember: clip(r.remember, 220), ambition: clip(r.ambition, 180), diary: clip(r.diary, 700), name: clip(r.name, 18),
  };
}
