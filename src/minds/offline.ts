import { BUILDS, DAWN, DUSK, EDIBLE, NUTRITION, VALUE } from '../sim/config';
import { has } from '../sim/engine';
import type { Observation } from '../sim/observe';
import { bagText, type ActionStep, type MindDecision, type Verb } from '../sim/protocol';
import { chance, hashString, pick, range, type RngState } from '../sim/rng';
import type { Bag, Item } from '../sim/types';

/**
 * Offline baselines. Plain utility heuristics, free and deterministic, useful both for development and as controls
 * to compare language models against. They see the same Observation a model would, and nothing else.
 */
export const BASELINES = {
  'offline/forager':      { name: 'Forager',      blurb: 'Short horizon. Meets the nearest need, plans little.',        foresight: 0.25, social: 0.45, greed: 0.35, curiosity: 0.5, forgive: 0.5, civic: 0.25, fury: 0.5 },
  'offline/planner':      { name: 'Planner',      blurb: 'Long horizon. Stockpiles, farms and builds before winter.',   foresight: 0.95, social: 0.4,  greed: 0.3,  curiosity: 0.3, forgive: 0.5, civic: 0.6, fury: 0.4 },
  'offline/reciprocator': { name: 'Reciprocator', blurb: 'Tit for tat. Opens with generosity, then mirrors others.',    foresight: 0.6,  social: 0.9,  greed: 0.1,  curiosity: 0.4, forgive: 0.3, civic: 0.85, fury: 0.55 },
  'offline/opportunist':  { name: 'Opportunist',  blurb: 'Takes the cheapest route to goods, including other people\'s.', foresight: 0.5,  social: 0.55, greed: 0.85, curiosity: 0.6, forgive: 0.7, civic: 0.2, fury: 0.8 },
} as const;
export type BaselineId = keyof typeof BASELINES;
export const isOffline = (m: string): m is BaselineId => m in BASELINES;

const st = (d: Verb, target = '', items = '', for_ = '', text = ''): ActionStep => ({ do: d, target, items, for: for_, text });

const FLAME = new Set(['hut', 'house', 'storehouse', 'workshop', 'hall', 'farm']);
export function offlineMind(model: string, o: Observation): MindDecision {
  const base = BASELINES[model as BaselineId] ?? BASELINES['offline/forager'];
  // Individual temperament is stable per person; momentary choices vary with time. Both are seeded, so runs replay.
  const who: RngState = { s: hashString(`${model}:${o.id}:temper`) }, r: RngState = { s: hashString(`${o.id}:${o.t}`) };
  const jit = (v: number) => Math.max(0, Math.min(1, v + range(who, -0.18, 0.18)));
  const T = { foresight: jit(base.foresight), social: jit(base.social), greed: jit(base.greed), curiosity: jit(base.curiosity), forgive: jit(base.forgive), civic: jit(base.civic), fury: jit(base.fury) };
  const edge = o.conflict;
  const s = o.self, inv = s.inv, n = (k: Item) => Math.floor(inv[k] ?? 0);
  const d: MindDecision = { thought: '', reason: '', mood: 'steady', plan: [], feelings: [], remember: '', ambition: '', diary: '', name: '' };
  const done = (plan: ActionStep[], thought: string, reason: string, mood?: string) => { d.plan = plan; d.thought = thought; d.reason = reason; if (mood) d.mood = mood; return d; };

  const near = o.people.filter((p) => p.visible);
  const nodeOf = (item: Item, min = 1) => o.nodes.find((x) => x.item === item && x.amount >= min);
  const foodCarried = EDIBLE.reduce((a, k) => a + n(k) * NUTRITION[k]!, 0);
  const mine = o.places.filter((b) => b.owner === o.id || b.id === s.home || (b.mayUse && b.community && b.community === o.community?.id));
  const stored = mine.reduce((a, b) => a + (b.store ? EDIBLE.reduce((x, k) => x + (b.store![k] ?? 0) * NUTRITION[k]!, 0) : 0), 0);
  const store = mine.find((b) => b.done && b.kind === 'storehouse' && b.space > 10) ?? mine.find((b) => b.done && (b.kind === 'house' || b.kind === 'hut') && b.space > 10);
  const fire = o.places.find((b) => b.kind === 'campfire' && b.done && b.d < 45);
  const trust = (id: string) => o.people.find((p) => p.id === id)?.trust ?? 0;
  const feel = (id: string, delta: number, view = '') => { const f = d.feelings.find((x) => x.who === id); const cur = f?.trust ?? trust(id); const v = Math.max(-100, Math.min(100, Math.round(cur + delta))); if (f) { f.trust = v; if (view) f.view = view; } else d.feelings.push({ who: id, trust: v, view: view || o.people.find((p) => p.id === id)?.view || '' }); };

  if (o.awakening) d.ambition = pick(who, T.greed > 0.65 ? ['own more than anyone on this island', 'never go without again', 'find what is hidden and keep it'] : T.civic > 0.6 ? ['build a town that outlives me', 'see nobody here go hungry', 'write fair laws people will keep'] : T.curiosity > 0.55 ? ['walk every shore of this island', 'learn what lies past the mountain'] : ['raise a warm house before the snow', 'fill a storehouse to the roof', 'live quietly and owe nobody']);
  if (o.diaryDue) {
    const f = o.results.filter((x) => x.ok).length, best = near.concat(o.people).sort((a, b) => b.trust - a.trust)[0];
    d.diary = pick(r, [`${f ? 'The work goes on.' : 'Little went as I meant it to.'} ${best && best.trust > 15 ? `I am glad of ${best.name}.` : 'I kept mostly to myself.'}`, `${o.season === 'autumn' ? 'The nights are drawing in. ' : ''}${stored + foodCarried > 200 ? 'There is enough to eat, and that is something.' : 'The stores are thin. I think about it more than I say.'}`, `Another day on the island. ${o.community ? `${o.community.name} feels ${o.community.members.length > 3 ? 'like a real place now' : 'small, but ours'}.` : 'I still belong to nobody.'}`]);
  }

  // What others did shapes how they are regarded.
  for (const t of o.triggers) {
    const id = t.text.match(/\((P\d+)\)/)?.[1]; if (!id || id === o.id) continue;
    if (/gave|handed you|kept a promise|healed|tended you|drew you a map/.test(t.text)) feel(id, 14, 'generous');
    else if (/accepted your trade|accepted and joined/.test(t.text)) feel(id, 8, 'fair dealer');
    // Blows, thefts and killings already soured them at gut level; this only puts a word to it.
    else if (t.kind === 'robbed') feel(id, -5, 'a thief'); else if (t.kind === 'attacked') feel(id, -20, 'dangerous');
    else if (t.kind === 'witnessed') feel(id, -8, /attack/.test(t.text) ? 'violent' : 'not to be trusted'); else if (t.kind === 'promise') feel(id, -30, 'breaks promises'); else if (t.kind === 'spoken-to') feel(id, 3);
  }

  // ── danger
  const P = (id?: string | null) => near.find((p) => p.id === id);
  const strikeWith = (id: string, why: string, thought: string, words = '', to: 'kill' | 'take' | '' = '') => done([st('attack', id, '', to, words), ...(to === 'kill' ? [] : [st('continue')])], thought, why, 'furious');
  const lethal = (p: { trust: number; wrongs: string }) => (/killed/.test(p.wrongs) || p.trust < -70) && T.fury > 0.35 ? 'kill' as const : '' as const;
  if (s.demand) {
    const p = P(s.demand.by); if (p && (p.odds > 1.05 || (T.fury > 0.6 && p.odds > 0.75))) return strikeWith(p.id, 'They picked the wrong person.', `${p.name} wants what is mine. Let them try.`, pick(r, ['Come and take it, then.', 'You first.']));
    if (p && p.odds > 0.55 && s.wound < 20 && chance(r, 0.35)) return done([st('flee', p.id)], 'Not my food. Not today.', `Running from ${p.name}.`, 'afraid');
    return done([st('yield', s.demand.by, '', '', pick(r, ['Take it. Take it and go.', 'I will remember this.']))], 'A bag of food is not worth my life.', 'Giving in, for now.', 'humiliated');
  }
  const attacker = o.triggers.find((t) => t.kind === 'attacked' || t.kind === 'crisis')?.text && s.foe;
  if (attacker || o.triggers.some((t) => t.kind === 'attacked')) {
    const p = P(attacker) ?? near.find((x) => x.fighting === o.id), burning = o.places.find((b) => b.burning && b.d < 8);
    if (!p && burning) return done([st('help', burning.id)], 'Water. Earth. Anything.', 'The place is burning.', 'frantic');
    if (p) {
      const nerve = p.odds * (0.6 + T.fury * 0.8) * (p.condition === 'near death' ? 1.5 : 1);
      if (s.health > 28 && nerve > 0.8) return strikeWith(p.id, 'Fighting back while I still can.', 'I will not be beaten in my own skin.', '', edge && (T.fury > 0.55 || p.trust < -75) ? 'kill' : lethal(p));
      if (s.health < 30 && p.odds < 0.5 && s.room < 34 && chance(r, 0.5)) return done([st('yield', p.id, '', '', 'Enough. Please. Take it.')], 'I do not want to die here.', 'Begging for my life.', 'terrified');
      const h = n('herbs') ? [st('heal', 'self')] : []; return done([st('flee', p.id), ...h, st('sleep')], 'Run. Think later.', `Getting away from ${p.name}.`, 'afraid');
    }
    if (n('herbs') && s.wound > 15) return done([st('heal', 'self'), st('continue')], 'Stop the bleeding first.', 'Tending my wounds.', 'shaken');
  }
  const blaze = o.places.find((b) => b.burning && b.mayUse && b.d < 30); if (blaze) return done([st('help', blaze.id)], 'Not that. Not after all that work.', 'Putting out the fire.', 'frantic');
  // Someone of ours is being hurt.
  const victim = near.find((p) => p.fighting && p.d < 22 && (p.mine || p.trust > 25) && P(p.fighting) && P(p.fighting)!.trust < p.trust - 20), bully = P(victim?.fighting);
  if (victim && bully && bully.id !== o.id && s.health > 45 && bully.odds > 0.6 - T.fury * 0.2) return strikeWith(bully.id, `Standing with ${victim.name}.`, `Not ${victim.name}. Not while I am here.`, 'Get off them!', lethal(bully));
  if ((s.sick || s.health < 40 || s.wound > 30) && n('herbs')) return done([st('heal', 'self'), st('continue')], 'These herbs had better work.', 'Treating myself.', 'unwell');
  if (s.wound > 45 && !near.some((p) => p.trust < -40 && p.d < 15) && s.food > 30 && !o.pending.length) return done([st('sleep')], 'Lie still. Let it close.', 'Resting so the wound can heal.', 'in pain');
  if (s.sick || s.wound > 35) { const h = nodeOf('herbs'); if (h) return done([st('gather', h.id, '2 herbs'), st('heal', 'self')], 'I need herbs before this gets worse.', 'Herbs cure sickness.', 'unwell'); }

  // ── answering people
  const offer = o.offers[0];
  if (offer) {
    if (offer.kind === 'invite') return trust(offer.from) > -10 && !(o.community && T.forgive < 0.8) && chance(r, 0.35 + T.social * 0.6)
      ? done([st('accept', offer.id), st('say', offer.from, '', '', pick(r, ['Then we are in this together.', 'All right. I will stand with you.', 'I would rather not face winter alone.'])), st('continue')], 'Better to belong to something.', `${offer.fromName} seems worth joining.`, 'hopeful')
      : done([st('decline', offer.id, '', '', pick(r, ['Not yet. I keep my own counsel.', 'Ask me again after winter.'])), st('continue')], 'I am not ready to be counted among them.', 'I value my independence.');
    const val = (b: Bag) => Object.entries(b).reduce((a, [k, q]) => a + q! * VALUE[k as Item] * (EDIBLE.includes(k as Item) && foodCarried < 60 ? 2 : 1), 0);
    const good = has(inv, offer.want) && val(offer.give) * (1.15 - T.greed * 0.4 + trust(offer.from) / 250) >= val(offer.want);
    if (good) feel(offer.from, 6, 'fair dealer');
    return good ? done([st('accept', offer.id), st('continue')], 'I come out of this no worse.', 'The exchange suits me.', 'pleased') : done([st('decline', offer.id, '', '', has(inv, offer.want) ? 'That is too dear for me.' : 'I do not have what you want.'), st('continue')], 'Not on those terms.', has(inv, offer.want) ? 'The price is wrong.' : 'I cannot cover it.');
  }
  const vote = o.proposals.find((p) => p.votes[o.id] === undefined);
  if (vote) { const yes = vote.kind === 'expel' ? trust(vote.subject) < -15 : trust(vote.by) > -20 && chance(r, 0.55 + T.civic * 0.4); return done([st('vote', vote.id, '', yes ? 'yes' : 'no'), st('continue')], yes ? 'I can live with that.' : 'I will not be bound by this.', 'Casting my vote.'); }
  const told = o.triggers.find((t) => t.kind === 'spoken-to' && t.text.includes(': "'));
  if (told) {
    const id = told.text.match(/\((P\d+)\)/)?.[1], p = o.people.find((x) => x.id === id);
    if (p) {
      const spare = EDIBLE.find((k) => n(k) >= 5);
      if (/hungry|starv|food|spare/i.test(told.text) && spare && T.greed < 0.6 - edge * 0.12 && p.trust > -20) { feel(p.id, 2); return done([st('give', p.id, `3 ${spare}`, '', pick(r, ['Take this. Eat.', 'Here. Pay it back when you can.'])), st('continue')], `${p.name} needs it more than I do today.`, 'I can spare a little.', 'warm'); }
      if (chance(r, 0.35 + T.social * 0.45)) {
        const line = p.trust < -20 ? pick(r, ['I remember what you did.', 'Keep your distance.']) : /winter|cold|snow/i.test(told.text) ? pick(r, ['Then we had better gather wood while we can.', 'I have been thinking the same.']) : /found|discover|where|know/i.test(told.text) ? (o.nodes[0] ? `There is ${o.nodes[Math.min(3, o.nodes.length - 1)].item} to the ${o.nodes[Math.min(3, o.nodes.length - 1)].dir}, if you need it.` : 'I know no more than you.') : pick(r, ['Well met. Stay fed.', `I am ${s.ambition ? `trying to ${s.ambition}` : 'only getting by'}.`, 'There is work enough for everyone.', 'I will keep it in mind.', 'Shall we build closer together?']);
        return done([st('say', p.id, '', '', line), st('continue')], p.trust < -20 ? `I do not trust ${p.name}.` : `${p.name} is easy enough to talk to.`, 'Answering.', p.trust < -20 ? 'guarded' : 'sociable');
      }
    }
    if (o.pending.length) return done([st('continue')], 'I heard. I have work to do.', 'Carrying on.');
  }
  if (o.pending.length && !o.triggers.some((t) => t.kind === 'crisis' || t.kind === 'plan-failed' || (edge && (t.kind === 'omen' || t.kind === 'witnessed' || t.kind === 'loss' || t.kind === 'robbed')))) return done([st('continue')], 'Nothing here changes my plans.', 'Carrying on.');

  // ── bodies, weapons, scores to settle
  const meal = (p: (typeof near)[number]) => EDIBLE.reduce((q, k) => q + Number(p.carrying.match(new RegExp(`(\\d+) ${k}`))?.[1] ?? 0) * NUTRITION[k]!, 0);
  const want = s.food < 60 || foodCarried + stored < 40 + edge * 25;
  if (s.health > 40 && s.wound < 45) {
    const body = o.places.find((b) => b.kind === 'grave' && b.fresh && b.store && b.d < 24 && s.room > 3); if (body && (edge > 0 || T.greed > 0.5) && !near.some((p) => p.trust < -30 && p.d < 8)) return done([st('take', body.id, 'all'), st('continue')], `${body.name || 'They'} will not need it now.`, 'The dead do not eat.', 'numb');
    const crate = o.places.find((b) => b.kind === 'cache' && b.done && b.d < (edge ? 60 : 30) && (b.space > 0) && !o.results.some((x) => !x.ok && x.text.includes(b.id)) && (b.d > 8 || b.store)); if (crate && edge && s.room > 6) {
      const rival = near.filter((p) => !p.mine && p.trust < 15 && p.d < 12).sort((x, y) => y.odds - x.odds)[0];
      if (rival && crate.d < 12 && rival.odds > 1.1 - T.fury * 0.45 && chance(r, 0.25 + T.fury * 0.4)) return done([st('attack', rival.id, '', '', pick(r, ['Back. It is mine.', 'Touch it and I will break your hands.'])), st('take', crate.id, s.arm ? 'all' : 'all')], `There is one crate and two of us.`, `Keeping ${rival.name} off it.`, 'ruthless');
      return done([st('take', crate.id, s.arm === 'blade' ? 'all' : `1 blade, 1 spear, 2 herbs, 8 bread, 6 fish`), st('continue')], 'First hands on it wins.', 'Getting to the crate before the others.', 'urgent');
    }
    const sore = near.filter((p) => p.d < 20 && !p.mine && (p.trust < -45 || /killed/.test(p.wrongs))).sort((x, y) => x.trust - y.trust)[0];
    if (sore && s.health > 55 && s.food > 20) {
      const helpers = near.filter((p) => p.mine && p.d < 14).length, nerve = sore.odds * (1 + helpers * 0.5) * (sore.asleep ? 1.6 : 1);
      if (nerve > 1.25 - T.fury * 0.6 && chance(r, 0.2 + T.fury * 0.35 + (1 - T.forgive) * 0.25 + edge * 0.08)) return done([st('attack', sore.id, '', lethal(sore) || (edge ? 'take' : ''), sore.asleep ? '' : /killed/.test(sore.wrongs) ? 'This is for the one you killed.' : pick(r, ['You took from me. This is the price.', 'I have been waiting for this.']))], `${sore.name} should not get to walk past me smiling.`, 'Settling what is owed.', 'vengeful');
    }
    if (edge && want) {
      const prey = near.filter((p) => p.d < 24 && !p.mine && p.trust < 30 && meal(p) > 25).map((p) => ({ p, v: meal(p) * Math.min(2, p.odds) * (p.asleep ? 1.5 : 1) })).sort((x, y) => y.v - x.v)[0]?.p;
      if (prey && prey.odds > 1.2 - T.fury * 0.3 && chance(r, (s.food < 35 ? 0.35 : 0.1) + T.greed * 0.25 + T.fury * 0.2)) return prey.asleep
        ? done([st('steal', prey.id)], `${prey.name} is asleep, and I am hungry.`, 'Nobody is watching.', 'sly')
        : done([st('rob', prey.id, `${EDIBLE.filter((k) => prey.carrying.includes(k)).map((k) => `${Math.min(8, Number(prey.carrying.match(new RegExp(`(\\d+) ${k}`))?.[1] ?? 1))} ${k}`).join(', ')}`, '', pick(r, ['Your food, or your teeth.', 'Put it on the ground and walk away.', 'I am not asking twice.']))], `${prey.name} is weaker than I am, and I have to eat.`, 'Taking what I need.', 'hard');
    }
    const theirs = o.places.find((b) => !b.mayUse && b.owner && FLAME.has(b.kind) && !b.burning && b.d < 45 && trust(b.owner) < -55);
    if (theirs && edge && T.fury > 0.5 && n('wood') && o.weather !== 'rain' && o.weather !== 'storm' && o.night && chance(r, 0.4)) return done([st('burn', theirs.id), st('flee', theirs.owner!)], `Let ${theirs.ownerName} find out what it is to have nothing.`, 'Paying them back.', 'cold');
    if (edge && (!s.arm || s.arm === 'tool') && s.food > 30 && (o.day > 1 || T.fury > 0.55 || near.some((p) => p.arm && p.trust < 0))) {
      const kiln = o.places.some((b) => b.kind === 'workshop' && b.done && b.d < 50); if (kiln && n('ore') >= 3 && n('wood')) return done([st('craft', 'blade', '1')], 'Something with an edge.', 'I want to be the one they are afraid of.', 'grim');
      if (n('wood') >= 3 && n('stone') >= 1) return done([st('craft', 'spear', '1')], 'I will sleep better with this beside me.', 'Arming myself.', 'wary');
      const w0 = nodeOf('wood', 3), s0 = nodeOf('stone', 1); if (w0 && s0 && w0.d + s0.d < 90 && s.room > 4) return done([...(n('stone') ? [] : [st('gather', s0.id, '1 stone')]), ...(n('wood') >= 3 ? [] : [st('gather', w0.id, `${3 - n('wood')} wood`)]), st('craft', 'spear', '1')], 'Empty hands are an invitation.', 'Arming myself.', 'wary');
    }
  }

  // ── staying alive
  const getFood = (): ActionStep[] | null => {
    const fromStore = mine.find((b) => b.store && EDIBLE.some((k) => (b.store![k] ?? 0) >= 2)); if (fromStore) { const k = EDIBLE.find((x) => (fromStore.store![x] ?? 0) >= 2)!; return [st('take', fromStore.id, `${Math.min(6, Math.floor(fromStore.store![k]!))} ${k}`)]; }
    const farm = o.places.find((b) => b.kind === 'farm' && b.growth >= 1 && b.mayUse); if (farm) return [st('tend', farm.id)];
    const free = o.places.find((b) => b.kind === 'cache' && b.store); if (free) return [st('take', free.id, 'all')];
    const src = o.nodes.filter((x) => (x.item === 'berries' || x.item === 'fish') && x.amount >= 2).sort((a, b) => a.d + (a.item === 'fish' ? 8 : 0) - b.d - (b.item === 'fish' ? 8 : 0))[0]; if (src) return [st('gather', src.id, `${Math.min(10, Math.max(4, src.amount - (T.greed > 0.6 ? 0 : 3)))} ${src.item}`)];
    return null;
  };
  const hungry = s.food < 45 && foodCarried < 40;
  if (hungry || foodCarried + stored < 40 + T.foresight * 60) {
    const theirs = o.places.find((b) => !b.mayUse && b.store && EDIBLE.some((k) => (b.store![k] ?? 0) >= 3));
    if (T.greed > 0.62 && theirs && s.food < 60 && !near.some((p) => p.id === theirs.owner)) return done([st('take', theirs.id, `5 ${EDIBLE.find((k) => (theirs.store![k] ?? 0) >= 3)}`)], `${theirs.ownerName} will hardly notice.`, 'It is right there and I am hungry.', 'sly');
    const f = getFood();
    if (f) return done([...f, ...(store && s.food > 50 ? [st('store', store.id, `4 ${f[0].items.match(/[a-z]+/)?.[0] ?? 'berries'}`)] : [])].slice(0, s.food < 40 ? 1 : 2), hungry ? 'My stomach is louder than my thoughts.' : 'Food first, then everything else.', 'Making sure I can eat.', hungry ? 'hungry' : 'practical');
    const friend = near.find((p) => p.trust > -10 && p.d < 25);
    if (hungry && friend) return done([st('say', friend.id, '', '', pick(r, ['I am hungry. Could you spare anything?', 'I have found no food. Will you help me?'])), st('explore', o.unexplored[0] ? dirName(o.unexplored[0]) : '')], 'I hate asking.', 'I know of no food nearby.', 'desperate');
    return done([st('explore', o.unexplored.length ? dirName(pick(r, o.unexplored)) : '')], 'There must be something to eat further out.', 'I know of no food.', 'worried');
  }
  const late = o.tod > DUSK - 0.03 || o.tod < DAWN;
  if (s.warmth < 40 || (o.cold > 0.3 && !s.warm && late)) {
    if (fire && fire.fuel > 60) return done([st('go', fire.id), ...(n('wood') ? [st('stoke', fire.id, `${Math.min(4, n('wood'))} wood`)] : []), late ? st('sleep', fire.id) : st('wait', '', '', '2')], 'Warmth. Nothing else matters for a while.', 'The cold is getting into me.', 'cold');
    if (fire && n('wood') >= 2) return done([st('stoke', fire.id, `${n('wood')} wood`), late ? st('sleep', fire.id) : st('wait', '', '', '2')], 'That fire can still be saved.', 'Relighting the fire.', 'cold');
    if (s.home) return done([st('sleep', s.home)], 'Home. Now.', 'My own roof is the surest warmth.', 'cold');
    if (n('wood') >= 4) return done([st('build', 'campfire'), late ? st('sleep') : st('wait', '', '', '2')], 'A fire, quickly.', 'I will not last without heat.', 'cold');
    const g = nodeOf('wood', 4); if (g) return done([st('gather', g.id, '6 wood'), st('build', 'campfire')], 'Wood, then fire.', 'I need fuel.', 'cold');
  }
  if (s.energy < 26 || (late && s.energy < 82)) {
    const plan: ActionStep[] = [];
    if (!s.home && !fire && n('wood') >= 4 && o.cold > 0) plan.push(st('build', 'campfire')); else if (fire && !s.home && n('wood') >= 2) plan.push(st('stoke', fire.id, `${Math.min(5, n('wood'))} wood`));
    return done([...plan, st('sleep')], pick(r, ['Enough for one day.', 'The island can wait until morning.', 'My legs are done.']), 'I need rest.', 'tired');
  }
  const asleep = near.find((p) => p.doing === 'sleeping' && p.carrying && p.carrying !== 'nothing' && p.d < 22 && p.trust < 35);
  if (late && T.greed > 0.72 && asleep && chance(r, 0.45)) return done([st('steal', asleep.id)], `${asleep.name} sleeps like a stone.`, 'Nobody is watching.', 'sly');
  if (late) return done([st('wait', '', '', '3')], 'I cannot sleep. The stars are very clear.', 'Waiting for morning.', 'restless');

  const foe = near.find((p) => p.trust < -40 && p.d < 20);
  if (foe && foe.odds < 0.6 && !foe.mine && foe.d < 10 && chance(r, 0.4)) return done([st('flee', foe.id)], `Not alone with ${foe.name}.`, 'Keeping out of reach.', 'afraid');
  if (foe && chance(r, 0.5)) {
    if (T.civic > 0.5 && foe.mine) return done([st('propose', 'expel', '', foe.id, `${foe.name} has wronged us.`)], 'We cannot live beside this.', `${foe.name} broke our trust.`, 'grim');
    const ally = near.find((p) => p.trust > 5); if (ally) return done([st('say', ally.id, '', '', `Watch ${foe.name}. ${foe.view ? `They are ${foe.view}.` : 'I do not trust them.'}`)], 'Others should know.', `Warning ${ally.name} about ${foe.name}.`, 'bitter');
  }
  // ── promises, neighbours, commerce
  const owe = o.pledges.find((p) => p.from === o.id); if (owe && has(inv, owe.left) && T.greed < 0.75) return done([st('give', owe.to, bagText(owe.left), '', 'As I promised.')], 'A debt is a stone in the shoe.', `I owe ${owe.toName}.`, 'dutiful');
  const pal = near.filter((p) => p.d < 30 && p.trust > -15).sort((a, b) => b.trust - a.trust)[0];
  const weak = near.find((p) => p.condition && p.d < 28 && p.trust > -20), sp = EDIBLE.find((k) => n(k) >= 6);
  if (weak && sp && T.greed < 0.55 - edge * 0.15) return done([st('give', weak.id, `3 ${sp}`, '', 'You look like you need this.')], `${weak.name} will not last like that.`, 'I have more than I need.', 'concerned');
  if (weak?.condition === 'sick' && n('herbs') && T.greed < 0.6) return done([st('heal', weak.id)], `If ${weak.name} stays sick we all will.`, 'Herbs are for using.', 'concerned');
  if (T.civic > 0.45 && !o.community && pal && pal.trust > (edge ? 0 : 5) && o.day >= 2 - (edge ? 1 : 0) && !pal.community && chance(r, 0.6)) { const nm = pick(r, ['Hearthmoor', 'Saltreach', 'Amberfold', 'Low Haven', 'Stillwater', 'Thornby', 'Eastlight', 'Greywold']); return done([st('found', '', '', pick(r, edge ? ['Touch one of us and you fight all of us.', 'We eat together and we stand watch together.', 'What we take, we share.'] : ['We share food in winter and nobody sleeps cold.', 'Work is shared, and so is the harvest.', 'Each keeps their own, and none takes without asking.']), nm), st('invite', pal.id, '', '', edge ? 'Alone we get picked off. Stand with me.' : 'Will you help me make something that lasts?')], 'We are stronger as a we.', `${pal.name} and I could start something.`, 'inspired'); }
  if (o.community && T.social > 0.4) { const out = near.find((p) => !p.mine && p.trust > 0 && p.d < 25 && !p.community); if (out && chance(r, 0.4)) return done([st('invite', out.id, '', '', `There is room for you in ${o.community.name}.`)], `${out.name} would be better with us than against us.`, 'Growing the community.', 'welcoming'); }
  if (o.community && T.civic > 0.5 && o.community.members.length > 1 && !o.proposals.length && chance(r, 0.16)) {
    const have = o.community.laws.map((l) => l.text), laws = ['No one takes from the store without telling the others.', 'Leave a third of every thicket standing.', 'Whoever feeds the fire at night eats first.', 'A promise broken twice is a place lost.', 'No blood is shed within sight of the hearth.'].filter((l) => !have.includes(l));
    if (!o.community.leader && chance(r, 0.4)) { const best = [...o.people.filter((p) => p.mine)].sort((a, b) => b.trust - a.trust)[0]; if (best) return done([st('propose', 'leader', '', T.greed > 0.5 ? o.id : best.id, 'Someone should speak for us.')], 'A thing with no head wanders.', 'We need someone to decide.', 'resolute'); }
    if (laws.length) return done([st('propose', 'law', '', '', pick(r, laws))], 'Better to agree on it before we need it.', 'A rule now saves a quarrel later.', 'resolute');
  }
  if (pal && chance(r, 0.22 * T.social + 0.05) && !(o.memories.at(-1)?.text.startsWith('I said'))) {
    const extra = (['wood', 'stone', 'berries', 'fish', 'grain', 'amber'] as Item[]).find((k) => n(k) >= 7), need = (['stone', 'wood', 'fish', 'ore', 'berries'] as Item[]).find((k) => n(k) < 2 && new RegExp(`\\d+ ${k}`).test(pal.carrying));
    if (extra && need) { const q = Math.min(4, Number(pal.carrying.match(new RegExp(`(\\d+) ${need}`))?.[1] ?? 1)), g = Math.max(1, Math.round((q * VALUE[need]) / VALUE[extra] * (1.1 - T.greed * 0.4))); return done([st('offer', pal.id, `${Math.min(n(extra), g)} ${extra}`, `${q} ${need}`, 'A fair swap, I think.')], `${pal.name} has ${need} and I have too much ${extra}.`, 'Trading what I have for what I lack.', 'canny'); }
    if (T.greed < 0.25 && sp && chance(r, 0.5)) return done([st('give', pal.id, `2 ${sp}`, '', 'For you. No debt in it.')], 'Kindness is cheaper than walls.', 'Starting well with people matters.', 'generous');
    if (chance(r, 0.25) && o.nodes.length > 12) return done([st('share_map', pal.id)], `${pal.name} should know the ground too.`, 'Two who know the land beat one.', 'open');
    return done([st('say', pal.id, '', '', pick(r, [`Winter is ${o.season === 'autumn' ? 'close' : 'coming, sooner or later'}. Do you have wood put by?`, 'Have you found anything past the river?', o.unexplored[0] ? `I mean to look ${dirName(o.unexplored[0])} soon.` : 'I have walked nearly all of this place now.', `What do you want from this place, ${pal.name}?`, 'I would sooner work beside someone than alone.']))], `I should know ${pal.name} better.`, 'Talking costs nothing.', 'sociable');
  }

  // ── making things
  const kinds = (k: string) => o.places.filter((b) => b.kind === k && b.done && b.mayUse && b.d < 60);
  const site = o.places.find((b) => !b.done && b.d < 40 && (b.owner === o.id || (b.mayUse && T.civic > 0.4) || trust(b.owner ?? '') > 25));
  const supply = (needs: Bag, then: ActionStep, why: string, mood: string): MindDecision | null => {
    const miss = (Object.entries(needs) as [Item, number][]).filter(([k, q]) => n(k) < q);
    if (!miss.length) return done([then], why, 'I have what it takes.', mood);
    const steps: ActionStep[] = []; let room = s.room;
    for (const [k, q] of miss) { const want = Math.min(room, q - n(k)); if (want < 1) continue; const st0 = store?.store?.[k]; if (st0 && st0 >= 3) { steps.push(st('take', store!.id, `${Math.min(want, Math.floor(st0))} ${k}`)); room -= want; continue; } const src = nodeOf(k, 2); if (!src) { if (!steps.length && o.unexplored.length) return done([st('explore', dirName(pick(r, o.unexplored)))], `There is no ${k} anywhere I know of.`, `Looking for ${k}.`, 'curious'); continue; } steps.push(st('gather', src.id, `${Math.min(want, 14)} ${k}`)); room -= want; }
    if (!steps.length) { // hands full of the wrong things
      if (store) return done([st('store', store.id, 'all')], 'I am carrying too much.', 'Putting things away.', 'practical');
      const junk = (['amber', 'grain', 'ore', 'herbs', 'berries'] as Item[]).find((k) => n(k) > 6 && !needs[k]); return junk && pal ? done([st('give', pal.id, `${n(junk) - 3} ${junk}`)], 'More than I can carry.', 'Giving away the excess.') : null;
    }
    return done([...steps.slice(0, 3), then], why, `Gathering what is needed.`, mood);
  };
  if (site) { const p = supply(site.needs, st('help', site.id), site.owner === o.id ? `The ${site.kind} will not finish itself.` : `${site.ownerName} could use another pair of hands.`, 'industrious'); if (p) return p; }
  if (!fire && (o.cold > 0 || o.tod > 0.6) && !s.home) { const p = supply(BUILDS.campfire.cost, st('build', 'campfire'), 'A fire makes a place of anywhere.', 'practical'); if (p) return p; }
  const anchor = s.home ?? o.places.find((b) => b.mayUse && b.done && (b.kind === 'hut' || b.kind === 'house' || b.kind === 'campfire'))?.id ?? '';
  if (!s.home) { const p = supply(BUILDS.hut.cost, st('build', 'hut', '', anchor), 'I want four walls before the weather turns.', 'determined'); if (p) return p; }
  if (o.season === 'autumn' || o.season === 'winter' || T.foresight > 0.7) if (store && stored < 260 * T.foresight + 60 && chance(r, 0.6)) { const src = o.nodes.filter((x) => (x.item === 'berries' || x.item === 'fish') && x.amount > 4)[0]; if (src) return done([st('gather', src.id, `10 ${src.item}`), st('store', store.id, `8 ${src.item}`)], 'Winter does not bargain.', 'Laying in food.', 'careful'); }
  const farms = kinds('farm');
  const ripe = farms.find((f) => f.growth >= 1 || (!f.planted && o.season !== 'winter')); if (ripe) return done([st('tend', ripe.id), ...(ripe.growth >= 1 && store ? [st('store', store.id, 'all grain')] : [])], ripe.growth >= 1 ? 'Look at that. We will eat.' : 'Seeds in, then patience.', 'Tending the field.', 'content');
  if (n('grain') >= 8 && (fire?.fuel || s.home)) return done([st('craft', 'bread', '4 bread')], 'Nothing smells better.', 'Bread feeds far better than raw grain.', 'content');
  const wants: [boolean, keyof typeof BUILDS, string][] = [
    [farms.length < 1 + Math.round(T.foresight) && o.season !== 'winter' && T.foresight > 0.35, 'farm', 'Berries run out. Grain does not.'],
    [!kinds('workshop').length && T.foresight > 0.5 && !!nodeOf('ore'), 'workshop', 'With real tools everything goes faster.'],
    [!kinds('storehouse').length && T.foresight > 0.55, 'storehouse', 'Somewhere dry to keep what we make.'],
    [!kinds('dock').length && !!nodeOf('fish') && T.foresight > 0.4 && chance(r, 0.4), 'dock', 'The fish are out past where I can reach.'],
    [!o.places.some((b) => b.kind === 'house' && (b.owner === o.id || b.id === s.home)) && o.day > 4 && T.foresight > 0.45, 'house', 'The hut was only ever a start.'],
    [!!o.community && !o.places.some((b) => b.kind === 'hall') && T.civic > 0.5 && o.day > 5, 'hall', 'We should have somewhere to stand together.'],
    [!o.places.some((b) => b.kind === 'monument') && T.civic > 0.7 && o.day > 8, 'monument', 'Something should remember that we were here.'],
    [!o.places.some((b) => b.kind === 'tower') && T.curiosity > 0.6 && o.day > 6, 'tower', 'I want to see all of it at once.'],
  ];
  const noRoom = o.results.filter((x) => !x.ok && x.text.startsWith('build')).map((x) => x.text.split(' ')[1]);
  for (const [ok, kind, why] of wants) if (ok && !noRoom.includes(kind)) { const cost = BUILDS[kind].cost, text = kind === 'monument' ? 'We came with nothing and stayed.' : ''; const bigger = Object.values(cost).reduce((a, b) => a + b!, 0) > 34; const part: Bag = bigger ? Object.fromEntries(Object.entries(cost).map(([k, q]) => [k, Math.ceil(q! / 2)])) : cost; const near_ = kind === 'dock' ? nodeOf('fish')! : null; const p = supply(part, st('build', kind, '', near_ ? `${near_.x},${near_.z}` : anchor, text), why, 'ambitious'); if (p) return p; }
  if (kinds('workshop').length && !s.hasTool && nodeOf('ore', 2)) { const p = supply({ wood: 2, ore: 2 }, st('craft', 'tool', '1 tool'), 'My hands are not enough.', 'determined'); if (p) return p; }
  if (store && s.room < 14) return done([st('store', store.id, 'all')], 'A full back makes a slow walk.', 'Putting things by.', 'tidy');
  if (T.greed > 0.55) { const am = nodeOf('amber'); if (am && n('amber') < 12) return done([st('gather', am.id, '5 amber')], 'It does nothing. I want it anyway.', 'It is rare.', 'covetous'); }
  if (o.unexplored.length && chance(r, 0.3 + T.curiosity * 0.6)) return done([st('explore', dirName(pick(r, o.unexplored)))], 'I have looked at these same trees long enough.', 'Seeing what is out there.', 'curious');
  if (fire && fire.fuel < 400) { const g = nodeOf('wood', 4); if (n('wood') >= 3) return done([st('stoke', fire.id, `${Math.min(6, n('wood'))} wood`)], 'Everyone uses it. Somebody has to feed it.', 'Keeping the fire in.', 'dutiful'); if (g) return done([st('gather', g.id, '8 wood'), st('stoke', fire.id, '6 wood')], 'The fire is low.', 'Keeping the fire in.', 'dutiful'); }
  const any = nodeOf(pick(r, ['wood', 'stone', 'fish', 'berries'] as Item[]), 4);
  if (any && s.room > 6) return done([st('gather', any.id, `8 ${any.item}`), ...(store ? [st('store', store.id, `8 ${any.item}`)] : [])], 'Idle hands go cold.', 'Useful to have more on hand.', 'steady');
  return done([st('wait', '', '', '1.5')], 'I will sit a while.', 'Nothing presses.', 'calm');
}
const NAMES: Record<string, string> = { N: 'north', S: 'south', E: 'east', W: 'west', NE: 'northeast', NW: 'northwest', SE: 'southeast', SW: 'southwest' };
const dirName = (d: string) => NAMES[d] ?? d;
