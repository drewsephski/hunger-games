import 'server-only';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { ModelInfo } from '@/minds/models';

export const apiKey = () => process.env.OPENROUTER_API_KEY?.trim() || null;

/** A public deployment must not become an open relay for someone's credits. */
export function gate(req: Request): string | null {
  if (!apiKey()) return 'No OPENROUTER_API_KEY on the server. Offline minds still work.';
  const code = process.env.GENESIS_ACCESS_CODE;
  if (process.env.VERCEL && !code) return 'Live minds are off on hosted deployments until GENESIS_ACCESS_CODE is set.';
  if (code && req.headers.get('x-genesis-code') !== code) return 'This server needs an access code for live minds.';
  const origin = req.headers.get('origin'), host = req.headers.get('host');
  if (origin && host && new URL(origin).host !== host) return 'Cross-origin requests are not allowed.';
  return null;
}
export const openrouter = () => createOpenRouter({ apiKey: apiKey()! });

let cache: { at: number; models: ModelInfo[] } | null = null;
interface Raw { id: string; name: string; created: number; context_length: number; pricing: { prompt: string; completion: string }; supported_parameters?: string[]; architecture?: { output_modalities?: string[] }; reasoning?: { mandatory?: boolean } | null }
/** Live catalogue, limited to models that can return schema-checked JSON text. */
export async function catalogue(): Promise<ModelInfo[]> {
  if (cache && Date.now() - cache.at < 36e5) return cache.models;
  const res = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(12000), cache: 'no-store' });
  if (!res.ok) throw new Error(`OpenRouter catalogue: ${res.status}`);
  const { data } = (await res.json()) as { data: Raw[] };
  const models = data.filter((m) => m.supported_parameters?.includes('structured_outputs') && /^[\w.-]+\/[\w.-]+(:free)?$/.test(m.id) && (m.architecture?.output_modalities ?? ['text']).every((x) => x === 'text') && +m.pricing.completion >= 0)
    .map((m) => ({ id: m.id, name: m.name.replace(/^[^:]+:\s*/, ''), prompt: +m.pricing.prompt * 1e6, completion: +m.pricing.completion * 1e6, context: m.context_length, created: m.created, reasoning: !!m.supported_parameters?.includes('reasoning'), mustReason: !!m.reasoning?.mandatory }))
    .sort((a, b) => b.created - a.created);
  cache = { at: Date.now(), models };
  return models;
}

/** Hard ceiling for this server process, independent of whatever the browser believes. Survives dev hot reloads. */
const g = globalThis as unknown as { __genesis?: { spent: number; held: number; calls: number } };
export const ledger = (g.__genesis ??= { spent: 0, held: 0, calls: 0 });
export const serverCap = () => { const n = Number(process.env.GENESIS_MAX_USD ?? '10'); return Number.isFinite(n) && n >= 0 ? n : 10; };
