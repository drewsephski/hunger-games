import { apiKey, catalogue, gate, ledger, serverCap } from '@/server/openrouter';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const blocked = gate(req);
  const base = { live: !blocked, reason: blocked, hasKey: !!apiKey(), needsCode: !!process.env.GENESIS_ACCESS_CODE, cap: serverCap(), spent: ledger.spent };
  try { return Response.json({ ...base, models: await catalogue() }); }
  catch (e) { return Response.json({ ...base, models: [], error: e instanceof Error ? e.message : 'catalogue unavailable' }); }
}
