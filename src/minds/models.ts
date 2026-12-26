import { BASELINES, isOffline, type BaselineId } from './offline';

export interface ModelInfo { id: string; name: string; prompt: number; completion: number; context: number; created: number; reasoning: boolean; mustReason?: boolean }

/** Labs get a fixed colour so identity survives any roster. Order and hues validated for colour-blind separation on dark. */
export const LABS: Record<string, { name: string; color: string }> = {
  google: { name: 'Google', color: '#338ced' }, anthropic: { name: 'Anthropic', color: '#e76624' }, openai: { name: 'OpenAI', color: '#00a888' },
  mistralai: { name: 'Mistral', color: '#d28e05' }, 'x-ai': { name: 'xAI', color: '#e24d8b' }, deepseek: { name: 'DeepSeek', color: '#0aac23' },
  qwen: { name: 'Qwen', color: '#9887ef' }, meta: { name: 'Meta', color: '#eb6263' },
  nvidia: { name: 'NVIDIA', color: '#0aac23' }, tencent: { name: 'Tencent', color: '#00a888' }, upstage: { name: 'Upstage', color: '#e24d8b' }, thinkingmachines: { name: 'Thinking Machines', color: '#e76624' },
  moonshotai: { name: 'Moonshot', color: '#8f9aa3' }, 'z-ai': { name: 'Z.ai', color: '#8f9aa3' }, minimax: { name: 'MiniMax', color: '#8f9aa3' },
};
const OFFLINE_COLORS: Record<BaselineId, string> = { 'offline/forager': '#e24d8b', 'offline/planner': '#0aac23', 'offline/reciprocator': '#9887ef', 'offline/opportunist': '#eb6263' };
export const labOf = (id: string) => id.split('/')[0];
export const colorOf = (id: string) => (isOffline(id) ? OFFLINE_COLORS[id] : LABS[labOf(id)]?.color ?? '#8f9aa3');
export const labName = (id: string) => (isOffline(id) ? 'Offline' : LABS[labOf(id)]?.name ?? labOf(id));
export const shortName = (id: string) => (isOffline(id) ? BASELINES[id].name : id.split('/')[1]?.replace(/-\d{4}$/, '').replace(/^(\w)/, (c) => c.toUpperCase()).replace(/-/g, ' ') ?? id);

/** Cheapest first. Each returned a valid decision in all four scenes of scripts/audition.ts, 2026-12-25, for $0.04 to $0.14 per thousand. */
export const CHEAP = ['nvidia/nemotron-3.5-lightning', 'mistralai/mistral-nemo', 'deepseek/deepseek-v4.1-flash-1214', 'tencent/hy4.1-flash', 'qwen/qwen4-35b-a3b', 'upstage/solar-mini-4-5', 'thinkingmachines/inkling-2-mini', 'google/gemma-4-26b-a4b-it'];

/** Verified against OpenRouter's live catalogue on 2026-12-25. Anything that later disappears is replaced at load time. */
export const PRESETS: { id: string; name: string; blurb: string; models: string[] }[] = [
  { id: 'offline', name: 'Offline', blurb: 'Four heuristic baselines. No key, no cost, fully reproducible.', models: ['offline/forager', 'offline/planner', 'offline/reciprocator', 'offline/opportunist', 'offline/forager', 'offline/planner', 'offline/reciprocator', 'offline/opportunist'] },
  { id: 'cheap', name: 'Lowest cost', blurb: 'The eight cheapest models that passed an audition of real decisions, one per lab.', models: CHEAP },
  { id: 'thrifty', name: 'Household names', blurb: 'Small models from the eight best-known labs. Several times the price.', models: ['openai/gpt-6-luna', 'anthropic/claude-haiku-5.5', 'google/gemini-3.1-flash-lite', 'x-ai/grok-4.7', 'deepseek/deepseek-v4.1-flash-1214', 'qwen/qwen3.8-flash', 'meta/muse-ember-1.1', 'mistralai/mistral-5-flash'] },
  { id: 'frontier', name: 'Frontier', blurb: 'Each lab\'s stronger model. Many times the price.', models: ['openai/gpt-6.2-sol', 'anthropic/claude-opus-5.6', 'google/gemini-4-carbon', 'x-ai/grok-4.7', 'deepseek/deepseek-v4-pro-0813', 'qwen/qwen4-max', 'meta/muse-wonder', 'mistralai/mistral-large-4-0'] },
  { id: 'control', name: 'Against a control', blurb: 'Four models living beside four offline baselines.', models: ['tencent/hy4.1-flash', 'offline/planner', 'thinkingmachines/inkling-2-mini', 'offline/reciprocator', 'google/gemma-4-26b-a4b-it', 'offline/opportunist', 'mistralai/mistral-nemo', 'offline/forager'] },
];

/** Typical decision without reasoning: ~3,000 tokens in, ~400 out. */
export const estimateCall = (m: ModelInfo | undefined) => (m ? (3000 * m.prompt + 400 * m.completion) / 1e6 : 0.002);

/** Swap any model that has left the catalogue for the closest-priced one from the same lab. */
export function resolveModel(id: string, catalogue: ModelInfo[]): string {
  if (isOffline(id) || !catalogue.length || catalogue.some((m) => m.id === id)) return id;
  const same = catalogue.filter((m) => labOf(m.id) === labOf(id)).sort((a, b) => b.created - a.created);
  return same[0]?.id ?? catalogue[0].id;
}
