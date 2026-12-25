import { generateText, NoObjectGeneratedError, Output } from 'ai';
import { z } from 'zod';
import { catalogue, gate, ledger, openrouter, serverCap } from '@/server/openrouter';
import { DecisionSchema, sanitize } from '@/sim/protocol';
import { SYSTEM_PROMPT } from '@/sim/observe';
import { estimateCall } from '@/minds/models';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

const Body = z.object({ model: z.string().regex(/^[\w.-]+\/[\w.-]+(:free)?$/).max(100), observation: z.string().min(20).max(24000), effort: z.enum(['none', 'low', 'medium', 'high']) });

export async function POST(req: Request) {
  const blocked = gate(req);
  if (blocked) return Response.json({ ok: false, kind: 'blocked', error: blocked }, { status: 403 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ ok: false, kind: 'bad-request', error: 'Malformed request' }, { status: 400 });
  const { model, observation } = body.data;

  const info = (await catalogue().catch(() => [])).find((m) => m.id === model);
  if (!info) return Response.json({ ok: false, kind: 'unknown-model', error: `${model} is not in OpenRouter's current catalogue` }, { status: 400 });

  // Some models refuse to answer without reasoning; give those the least they accept.
  const effort = body.data.effort === 'none' && info.mustReason ? 'low' : body.data.effort;

  // Reserve before calling, so parallel requests cannot run past the ceiling together.
  const hold = estimateCall(info) * (effort === 'none' ? 1.2 : 2.5);
  if (ledger.spent + ledger.held + hold > serverCap()) return Response.json({ ok: false, kind: 'server-cap', error: `Server ceiling of $${serverCap()} reached (GENESIS_MAX_USD)` }, { status: 402 });
  ledger.held += hold; ledger.calls++;

  const t0 = performance.now();
  const price = (i = 0, o = 0) => (i * info.prompt + o * info.completion) / 1e6;
  let cost = 0;
  try {
    const r = await generateText({
      model: openrouter()(model, { usage: { include: true }, provider: { sort: 'price', require_parameters: true }, ...(info.reasoning ? { reasoning: effort === 'none' ? { enabled: false, effort: 'none' } : { effort } } : {}) } as Parameters<ReturnType<typeof openrouter>>[1]),
      output: Output.object({ schema: DecisionSchema, name: 'decision' }),
      messages: [{ role: 'user', content: observation }],
      instructions: { role: 'system', content: SYSTEM_PROMPT, providerOptions: { openrouter: { cacheControl: { type: 'ephemeral' } } } },
      maxOutputTokens: effort === 'none' ? 1100 : effort === 'low' ? 4000 : 8000,
      maxRetries: 1, abortSignal: AbortSignal.any([req.signal, AbortSignal.timeout(75000)]),
    });
    const u = r.usage, meta = r.providerMetadata?.openrouter as { usage?: { cost?: number }; provider?: string } | undefined;
    cost = meta?.usage?.cost ?? price(u.inputTokens, u.outputTokens);
    const usage = { input: u.inputTokens ?? 0, output: u.outputTokens ?? 0, cached: u.inputTokenDetails?.cacheReadTokens ?? 0, reasoning: u.outputTokenDetails?.reasoningTokens ?? 0 };
    // A model can spend its whole allowance reasoning and never answer. It is billed all the same, so the cost above still counts.
    let output: unknown = null; try { output = r.output; } catch { return Response.json({ ok: false, kind: 'no-answer', error: `The model stopped without answering (${r.finishReason})`, raw: r.text.slice(0, 1500), usage, cost, latency: performance.now() - t0 }); }
    const decision = sanitize(output);
    if (!decision) return Response.json({ ok: false, kind: 'empty-plan', error: 'The model returned no usable plan', raw: JSON.stringify(output).slice(0, 1500), usage, cost, latency: performance.now() - t0 });
    return Response.json({ ok: true, decision, usage, cost, latency: performance.now() - t0, provider: meta?.provider ?? '' });
  } catch (e) {
    const latency = performance.now() - t0;
    if (NoObjectGeneratedError.isInstance(e)) {
      const u = e.usage; cost = price(u?.inputTokens, u?.outputTokens);
      const usage = { input: u?.inputTokens ?? 0, output: u?.outputTokens ?? 0, cached: 0, reasoning: u?.outputTokenDetails?.reasoningTokens ?? 0 };
      const m = e.text?.match(/\{[\s\S]*\}/); let rescued = null; try { rescued = m ? sanitize(JSON.parse(m[0])) : null; } catch { /* unrecoverable */ }
      return rescued ? Response.json({ ok: true, decision: rescued, usage, cost, latency, repaired: true, provider: '' }) : Response.json({ ok: false, kind: 'invalid-json', error: 'Response did not match the decision schema', raw: e.text?.slice(0, 1500), usage, cost, latency });
    }
    const err = e as { statusCode?: number; message?: string; name?: string };
    if (req.signal.aborted) return new Response(null, { status: 499 });
    const kind = err.name === 'TimeoutError' ? 'timeout' : err.statusCode === 429 ? 'rate-limited' : err.statusCode === 401 ? 'bad-key' : err.statusCode === 402 ? 'no-credit' : 'provider-error';
    return Response.json({ ok: false, kind, error: (err.message ?? 'Unknown error').slice(0, 300), latency, cost: 0 });
  } finally { ledger.held -= hold; ledger.spent += cost; }
}
