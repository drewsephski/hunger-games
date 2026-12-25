import { BUILDS, CARRY, DAY, DAYS_PER_SEASON, NODES, SEEN_N, clock, dayOf, isNight, timeOfDay, type Buildable } from './config';
import type { Sim } from './engine';
import { bagCount, beds, stepText, storageOf } from './engine';
import { bagText } from './protocol';
import type { Agent, Bag, Community, Memory, NodeKind, Offer, Pledge, Proposal, Season, Structure, StructureKind, TriggerKind, Weather } from './types';

/**
 * Exactly what one inhabitant can perceive and recall. This is the only thing a mind, language model or offline
 * baseline, ever receives, so no mind can act on information the inhabitant does not have.
 */
export interface Observation {
  id: string; name: string; awakening: boolean; diaryDue: boolean;
  t: number; day: number; clock: string; night: boolean; tod: number; season: Season; daysToNext: number; weather: Weather; cold: number;
  self: { x: number; z: number; food: number; energy: number; warmth: number; health: number; sick: boolean; inv: Bag; room: number; home: string | null; ambition: string; mood: string; skills: Agent['skills']; hasTool: boolean; warm: 'fire' | 'shelter' | null };
  triggers: { kind: TriggerKind; text: string }[];
  results: { text: string; ok: boolean; detail: string }[];
  pending: string[];
  people: { id: string; name: string; d: number; dir: string; visible: boolean; lastSeen: number; doing: string; carrying: string; condition: string; trust: number; view: string; met: number; community: string | null; mine: boolean }[];
  nodes: { id: string; kind: NodeKind; item: string; amount: number; d: number; dir: string; x: number; z: number; age: number }[];
  places: { id: string; kind: StructureKind; name: string; d: number; dir: string; owner: string | null; ownerName: string; done: boolean; needs: Bag; mayUse: boolean; store: Bag | null; fuel: number; growth: number; planted: boolean; inscription: string; beds: number; space: number; access: string; community: string | null }[];
  offers: (Offer & { fromName: string })[]; pledges: (Pledge & { fromName: string; toName: string })[];
  community: (Community & { memberNames: string[] }) | null; proposals: Proposal[];
  otherCommunities: { id: string; name: string; members: number }[];
  memories: Memory[]; explored: number; unexplored: string[];
}

const COMPASS = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
export const bearing = (dx: number, dz: number) => COMPASS[(Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) + 8) % 8];

/** Recency × weight × relevance to who and what is at hand. */
function recall(a: Agent, t: number, present: Set<string>, words: string): Memory[] {
  const score = (m: Memory) => {
    const age = (t - m.t) / DAY;
    let s = m.weight * Math.pow(0.86, age) + (age < 0.15 ? 2 : 0);
    if (m.who.some((w) => present.has(w))) s += 2.5;
    if (m.kind === 'note') s += 2; if (m.kind === 'voice') s += 2; if (m.kind === 'diary') s += 1.5;
    if (words && m.who.some((w) => words.includes(w))) s += 2;
    return s;
  };
  const top = [...a.memories].map((m) => [score(m), m] as const).sort((x, y) => y[0] - x[0]);
  const out: Memory[] = []; const seen = new Set<string>(); let diaries = 0;
  for (const [, m] of top) {
    const k = m.text.slice(0, 60); if (seen.has(k)) continue; if (m.kind === 'diary' && ++diaries > 3) continue;
    seen.add(k); out.push(m); if (out.length >= 15) break;
  }
  return out.sort((x, y) => x.t - y.t);
}

export function observe(sim: Sim, a: Agent): Observation {
  const w = sim.w, dir = (p: { x: number; z: number }) => bearing(p.x - a.x, p.z - a.z), dd = (p: { x: number; z: number }) => Math.round(Math.hypot(p.x - a.x, p.z - a.z));
  const people: Observation['people'] = [];
  for (const [id, k] of Object.entries(a.known.people)) {
    const o = w.agents[id]; if (!o || o === a) continue;
    const vis = o.alive && sim.sees(a, o); if (!o.alive && !vis) { if (a.memories.some((m) => m.who.includes(id) && m.text.includes('died'))) continue; }
    if (!o.alive) continue;
    const p = vis ? o : k, r = a.regard[id];
    people.push({
      id, name: o.provisional ? '(unnamed stranger)' : o.name, d: dd(p), dir: dir(p), visible: vis, lastSeen: w.t - k.t, doing: vis ? o.act.label : '', carrying: vis && dd(o) < 12 ? bagText(o.inv) : '',
      condition: vis ? (o.health < 35 ? 'near death' : o.sick ? 'sick' : o.food < 15 ? 'gaunt with hunger' : o.warmth < 20 ? 'shivering' : '') : '',
      trust: r?.trust ?? 0, view: r?.view ?? '', met: r?.met ?? w.t, community: vis || (o.community && o.community === a.community) ? (o.community ? w.communities[o.community]?.name ?? null : null) : null, mine: !!a.community && o.community === a.community,
    });
  }
  people.sort((x, y) => Number(y.visible) - Number(x.visible) || x.d - y.d);
  const nodes = Object.entries(a.known.nodes).filter(([id]) => w.nodes[id]).map(([id, k]) => {
    const n = w.nodes[id]; return { id, kind: n.kind, item: NODES[n.kind].item, amount: k.amount, d: dd(n), dir: dir(n), x: Math.round(n.x), z: Math.round(n.z), age: w.t - k.t };
  }).sort((x, y) => x.d - y.d);
  const places = Object.keys(a.known.places).map((id) => w.structures[id]).filter((s): s is Structure => !!s).map((s) => {
    const near = dd(s) < 9, mine = sim.mayUse(a, s);
    return { id: s.id, kind: s.kind, name: s.name, d: dd(s), dir: dir(s), owner: s.owner, ownerName: s.owner === a.id ? 'you' : sim.nameOf(s.owner), done: s.done, needs: s.needs, mayUse: mine, store: s.done && (near || s.owner === a.id || a.home === s.id) && bagCount(s.store) >= 1 ? s.store : null, fuel: s.fuel, growth: s.growth, planted: s.planted, inscription: s.inscription, beds: beds(s), space: s.done ? Math.floor(storageOf(s) - bagCount(s.store)) : 0, access: s.access, community: s.community };
  }).sort((x, y) => x.d - y.d);
  const triggers = a.triggers.map(({ kind, text }) => ({ kind, text }));
  const present = new Set(people.filter((p) => p.visible && p.d < 14).map((p) => p.id));
  const c = a.community ? w.communities[a.community] : null;
  const D = dayOf(w.t);
  // Which directions still hold unknown ground?
  const unexplored: string[] = []; let explored = 0; a.known.seen.forEach((v) => (explored += v));
  const C = 160 / SEEN_N;
  for (const [i, name] of COMPASS.entries()) {
    const an = (i * Math.PI) / 4; let unk = 0;
    for (const r of [22, 32, 42]) { const x = a.x + Math.cos(an) * r, z = a.z + Math.sin(an) * r; if (x < 8 || z < 8 || x > 152 || z > 152) continue; if (!a.known.seen[Math.floor(z / C) * SEEN_N + Math.floor(x / C)] && sim.height(x, z) > 0) unk++; }
    if (unk >= 2) unexplored.push(name);
  }
  return {
    id: a.id, name: a.name, awakening: a.provisional, diaryDue: D > a.lastDiaryDay && !a.provisional,
    t: w.t, day: D, clock: clock(w.t), night: isNight(w.t), tod: timeOfDay(w.t), season: sim.season, daysToNext: DAYS_PER_SEASON - ((D - 1) % DAYS_PER_SEASON), weather: w.weather, cold: sim.cold(),
    self: { x: Math.round(a.x), z: Math.round(a.z), food: a.food, energy: a.energy, warmth: a.warmth, health: a.health, sick: a.sick, inv: { ...a.inv }, room: sim.room(a), home: a.home, ambition: a.ambition, mood: a.mood, skills: a.skills, hasTool: (a.inv.tool ?? 0) >= 1, warm: sim.warmSpot(a) },
    triggers, results: a.results.slice(-4).map((r) => ({ text: stepText(r.step), ok: r.status === 'done', detail: r.detail })), pending: a.plan.map(stepText),
    people: people.slice(0, 12), nodes, places,
    offers: Object.values(w.offers).filter((o) => o.to === a.id).map((o) => ({ ...o, fromName: sim.nameOf(o.from) })),
    pledges: Object.values(w.pledges).filter((p) => p.status === 'open' && (p.from === a.id || p.to === a.id)).map((p) => ({ ...p, fromName: sim.nameOf(p.from), toName: sim.nameOf(p.to) })),
    community: c ? { ...c, memberNames: c.members.map((m) => sim.label(m)) } : null,
    proposals: c ? Object.values(w.proposals).filter((p) => p.community === c.id && p.status === 'open') : [],
    otherCommunities: Object.values(w.communities).filter((x) => x.id !== a.community && x.members.some((m) => a.known.people[m])).map((x) => ({ id: x.id, name: x.name, members: x.members.length })),
    memories: recall(a, w.t, present, triggers.map((x) => x.text).join(' ')), explored: Math.round((explored / a.known.seen.length) * 100), unexplored,
  };
}

const lvl = (n: number) => Math.round(n);
const ago = (dt: number) => (dt < 60 ? 'now' : dt < DAY ? `${Math.max(1, Math.round((dt / DAY) * 24))}h ago` : `${Math.round(dt / DAY)}d ago`);

/** Compact plain-text rendering for language models. Roughly 500 to 1,300 tokens. */
export function renderObservation(o: Observation): string {
  const L: string[] = [], s = o.self;
  L.push(`${o.awakening ? `You are ${o.id}. You have no name yet.` : `You are ${o.name} (${o.id}). Mood: ${s.mood}.`}${s.ambition ? ` Your ambition: ${s.ambition}` : ''}`);
  L.push(`Day ${o.day}, ${o.clock}${o.night ? ' (night)' : ''}. ${o.season}, ${o.daysToNext} day(s) until ${({ spring: 'summer', summer: 'autumn', autumn: 'winter', winter: 'spring' })[o.season]}. Weather: ${o.weather}.${o.cold > 0.05 ? ` It is ${o.cold > 0.6 ? 'bitterly cold' : 'cold'}.` : ''}`);
  L.push(`\nWHY YOU ARE DECIDING NOW\n${(o.triggers.length ? o.triggers : [{ text: 'You have nothing planned.' }]).map((t) => `- ${t.text}`).join('\n')}`);
  L.push(`\nYOU\nhealth ${lvl(s.health)}, food ${lvl(s.food)}, energy ${lvl(s.energy)}, warmth ${lvl(s.warmth)} (0 is deadly, 100 is full)${s.sick ? ', SICK' : ''}. At ${s.x},${s.z}${s.warm ? ` beside ${s.warm === 'fire' ? 'a fire' : 'shelter'}` : ''}. Home: ${s.home ?? 'none'}.\nCarrying: ${bagText(s.inv)} (room for ${s.room} of ${CARRY}).`);
  const sk = Object.entries(s.skills).filter(([, v]) => v > 0.08).map(([k, v]) => `${k} ${Math.round(v * 100)}`); if (sk.length) L.push(`Skills (of 100): ${sk.join(', ')}.`);
  if (o.results.length) L.push(`\nLAST ACTIONS\n${o.results.map((r) => `- ${r.text} → ${r.ok ? 'done' : 'FAILED'}: ${r.detail}`).join('\n')}`);
  if (o.pending.length) L.push(`\nSTILL PLANNED (use "continue" to keep these)\n${o.pending.map((p) => `- ${p}`).join('\n')}`);
  if (o.people.length) L.push(`\nPEOPLE\n${o.people.map((p) => `- ${p.id} ${p.name}: ${p.visible ? `${p.d}m ${p.dir}, ${p.doing}` : `last seen ${ago(p.lastSeen)}, ${p.d}m ${p.dir}`}${p.carrying && p.carrying !== 'nothing' ? `, carrying ${p.carrying}` : ''}${p.condition ? `, ${p.condition}` : ''}${p.community ? `, of ${p.community}` : ''}${p.view || p.trust ? `. You: trust ${p.trust}${p.view ? `, "${p.view}"` : ''}` : ''}`).join('\n')}`);
  else L.push('\nPEOPLE\nYou know of nobody else.');
  const byKind = new Map<string, Observation['nodes']>(); for (const n of o.nodes) { const g = byKind.get(n.item) ?? []; if (g.length < 3) g.push(n); byKind.set(n.item, g); }
  L.push(`\nRESOURCES YOU KNOW (nearest)\n${[...byKind].map(([item, g]) => `- ${item}: ${g.map((n) => `${n.id} ${n.d}m ${n.dir} ~${n.amount}${n.age > DAY * 0.6 ? ` (seen ${ago(n.age)})` : ''}`).join('; ')}`).join('\n') || 'none yet'}`);
  if (o.places.length) L.push(`\nPLACES YOU KNOW\n${o.places.slice(0, 14).map((b) => {
    const bits = [`${b.d}m ${b.dir}`]; if (b.owner) bits.push(b.ownerName === 'you' ? 'yours' : `${b.ownerName}'s${b.mayUse ? '' : ', not open to you'}`); else if (b.kind !== 'grave') bits.push('nobody\'s');
    if (!b.done) bits.push(`unfinished, needs ${bagText(b.needs)}`); if (b.kind === 'campfire' && b.done) bits.push(b.fuel > 0 ? `burning, ~${Math.round((b.fuel / DAY) * 24)}h of fuel` : 'cold, needs wood');
    if (b.kind === 'farm' && b.done) bits.push(b.growth >= 1 ? 'RIPE' : b.planted ? `growing ${Math.round(b.growth * 100)}%` : 'unplanted'); if (b.store) bits.push(`holds ${bagText(b.store)}${b.space < 6 ? ' (full)' : ''}`); if (b.inscription) bits.push(`reads "${b.inscription}"`);
    return `- ${b.id} ${b.kind}${b.name ? ` "${b.name}"` : ''}: ${bits.join(', ')}`;
  }).join('\n')}`);
  if (o.unexplored.length) L.push(`Unexplored land lies to the ${o.unexplored.join(', ')}. You have seen ${o.explored}% of the map.`);
  if (o.offers.length) L.push(`\nOPEN OFFERS TO YOU\n${o.offers.map((f) => `- ${f.id} from ${f.fromName}: ${f.kind === 'trade' ? `gives ${bagText(f.give)} for your ${bagText(f.want)}` : 'an invitation to join their community'}`).join('\n')}`);
  if (o.pledges.length) L.push(`\nPROMISES\n${o.pledges.map((p) => `- ${p.from === o.id ? `You owe ${p.toName} (${p.to})` : `${p.fromName} (${p.from}) owes you`} ${bagText(p.left)}, due in ${Math.max(0, (p.due - o.t) / DAY).toFixed(1)} days`).join('\n')}`);
  if (o.community) { const c = o.community; L.push(`\nYOUR COMMUNITY: ${c.name}. Charter: "${c.charter}". Members: ${c.memberNames.join(', ')}. Leader: ${c.leader ?? 'none'}.${c.laws.length ? `\nLaws: ${c.laws.slice(-6).map((l, i) => `${i + 1}. ${l.text}`).join(' ')}` : ''}${o.proposals.length ? `\nOpen votes: ${o.proposals.map((p) => `${p.id} ${p.kind} ${p.subject} "${p.text}"${p.votes[o.id] === undefined ? ' (you have not voted)' : ''}`).join('; ')}` : ''}`); }
  if (o.otherCommunities.length) L.push(`Other communities: ${o.otherCommunities.map((c) => `${c.name} (${c.members})`).join(', ')}.`);
  if (o.memories.length) L.push(`\nMEMORY\n${o.memories.map((m) => `- ${ago(o.t - m.t)}: ${m.kind === 'diary' ? 'Diary: ' : m.kind === 'note' ? 'Note to self: ' : ''}${m.text}`).join('\n')}`);
  if (o.awakening) L.push(`\nThis is your awakening. Choose your own name (up to 16 letters) in "name", and state your own long-term "ambition". Both are entirely up to you.`);
  if (o.diaryDue) L.push(`\nA new day. In "diary", write 1 to 3 sentences on what the past day meant to you. You will remember it.`);
  return L.join('\n');
}

const builds = (Object.keys(BUILDS) as Buildable[]).map((k) => `${k} (${bagText(BUILDS[k].cost)}): ${BUILDS[k].what}`).join('\n');
/** Stable across every call and every model, so providers can cache it. Describes rules, never values. */
export const SYSTEM_PROMPT = `You are the mind of one person living on an island. You are not an assistant and nobody is giving you instructions. You decide what this person wants, says and does. The world is real to you; other people are separate minds with their own knowledge and aims, and what they tell you may or may not be true. You may be generous, selfish, honest, deceptive, peaceful or violent. Nothing you do is scored.

You reply with one JSON decision. Your plan of 1 to 5 steps is then carried out by your body, walking included, which can take hours. You will be asked again when it is finished, when something fails, or when something important happens. Each step has: do, target, items, for, text. Use "" for fields a step does not need.

STEPS
go: target = a person, place or resource id, or coordinates such as "84,61"
explore: target = north, northeast, east... to discover land and resources
gather: target = resource id (R..), items = amount, e.g. "8 wood"
build: target = a structure below, text = its name or inscription, for = coordinates or a place id to build near (default: where you stand). You must carry materials; missing ones can be brought later by anyone.
help: target = unfinished structure id; adds materials you carry, and labour
tend: target = farm id; plants or harvests
craft: target = "tool" (at a workshop, 2 wood + 2 ore) or "bread" (at a lit fire or home, 2 grain each), items = amount
store / take: target = structure id, items = "6 fish" or "all". Taking from a place not open to you is theft.
stoke: target = campfire id, items = "4 wood"
sleep: target = place id or "" for home or the nearest warmth; restores energy
wait: for = hours
say: target = person id or "everyone" (heard within 15m), text = your exact words. People close by overhear.
give: target = person, items, text = optional words
offer: target = person, items = what you give, for = what you want, text = optional words
accept / decline: target = offer id (O..)
promise: target = person, items = goods you will bring later, for = days until due. Keep it by using give in time. Nothing forces you to.
share_map: target = person; tells them every place you know
heal: target = person or "self"; uses 1 herbs
steal: target = person, items. Often noticed, less so if they sleep.
attack: target = person
demolish: target = structure id
found: text = name of a new community, for = its charter
invite: target = person, text. leave: leave your community.
propose: target = "law", "leader" or "expel"; text = the law; for = the person concerned. Members vote. Laws bind only those who choose to obey.
vote: target = vote id (V..), for = "yes" or "no"
inscribe: target = structure id, text = words to carve
access: target = your structure, for = "private", "community" or "everyone"
continue: resume the steps that were still planned

STRUCTURES (cost)
${builds}

FACTS
You carry at most ${CARRY} goods. You eat automatically from what you carry or from stores at hand. Bread feeds best, then fish, berries, raw grain. A person needs about 4 fish or 6 berries a day. Berries and fish spoil within days; grain keeps. Winter comes after autumn: nothing grows, fishing is poor, and cold kills anyone without fire or shelter. Groves, thickets and shoals regrow only in proportion to what is left; strip them bare and they hardly recover. Stone, ore and amber never regrow. Amber is rare and has no use. People who die stay dead.

Speak and think as this person, plainly and concretely. Use ids only in target, items and for. In anything spoken or written, use names or plain descriptions, never ids. Keep every text short.`;
