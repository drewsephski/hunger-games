import { NODES } from '@/sim/config';
import { game } from './game';

export const named = (id: string) => game.sim?.w.agents[id]?.name ?? Object.values(game.sim?.w.agents ?? {}).find((x) => x.name.toLowerCase() === id.toLowerCase())?.name ?? id;
const thing = (id: string): { name: string; kind: string } | null => {
  const w = game.sim!.w, s = w.structures[id], n = w.nodes[id], c = w.communities[id];
  return s ? { name: s.name || `the ${s.kind}`, kind: s.kind } : n ? { name: `the ${NODES[n.kind].label}`, kind: NODES[n.kind].label } : c ? { name: c.name, kind: 'community' } : /^O/.test(id) ? { name: 'the offer', kind: 'offer' } : /^V/.test(id) ? { name: 'the proposal', kind: 'proposal' } : null;
};
/** Minds work with ids. Readers should not have to: swap each for its name, or drop it where the name was already said. */
export function pretty(text: string): string {
  if (!game.sim) return text;
  return text.replace(/\s?\(P\d+\)/g, '').replace(/\bP\d+\b/g, named)
    .replace(/([\w' ]{0,40}?)(\s?)\(?\b([SRCOV]\d+)\b\)?/g, (m, before: string, gap: string, id: string) => { const t = thing(id); if (!t) return m; const b = before.trimEnd().toLowerCase(), last = t.kind.split(' ').at(-1)!; return b.endsWith(t.name.toLowerCase()) || b.endsWith(last) || (t.kind === 'campfire' && b.endsWith('fire')) ? before.trimEnd() : `${before}${gap || (before && !before.endsWith(' ')) ? ' ' : ''}${t.name}`; })
    .replace(/\bthe the\b/g, 'the').replace(/_/g, ' ');
}
