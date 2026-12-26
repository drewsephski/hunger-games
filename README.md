# GENESIS

A living 3D island whose inhabitants are run by different language models. They get needs, memories, hands and each other. Nothing about who befriends, robs or outlives whom is scripted.

## Run it

```bash
npm install
cp .env.example .env.local   # paste your OPENROUTER_API_KEY, or skip this and play offline
npm run build && npm start   # http://localhost:3000
```

Needs Node 22 or later. `npm run dev` works too, but the production build is noticeably smoother.

## How it fits together

| | |
|---|---|
| `src/sim` | The world. A deterministic engine, 10 ticks a second, no React, no network. It alone changes state. |
| `src/sim/observe.ts` | Builds what one person can know: what they see, remember, heard and are carrying. This text is all a model receives. |
| `src/sim/protocol.ts` | The decision a mind may return (35 verbs, one flat schema). Everything is validated twice: shape here, meaning in the engine. |
| `src/minds` | The model catalogue, rosters, and four offline baselines that double as experimental controls. |
| `src/server`, `src/app/api` | The only code that sees your key. Calls OpenRouter through the AI SDK, tracks real cost, enforces a hard ceiling. |
| `src/game` | Clock, decision scheduling, budget, saved timelines, export and replay. |
| `src/world`, `src/ui` | Rendering and interface. They read the world and send commands. |

A model never touches the world. It returns a plan such as `offer P3 6 wood for 4 fish`; the engine checks that the wood exists, that P3 is near, and that P3 accepts. Attempts to do the impossible fail, and the person is told why.

## Fairness

- Every mind gets the same system prompt, the same body and the same opportunities. No model is told what it is, and no prompt gives one mind a personality the others lack.
- Names, ambitions and opinions are chosen by the models.
- **Fair clock**: every decision takes the same in-world time and the world waits for slow answers.
- **Rotate the minds**: fork any dawn and move every mind one body along. One run is an anecdote; compare several.

## Conflict

Set on the start screen, before a world begins: **Calm**, **Tense** or **Brutal** (the default).

Above Calm, food grows back more slowly, crates of goods wash up to be fought over, and every mind reads the same extra paragraph telling it that it is on edge (Tense) or frightened, proud and quick to violence (Brutal), plus a list of what force could win from where it stands. So the aggression is prompted, not discovered. What you can compare is how differently each model acts on identical words. For how models behave unprompted, use Calm.

People can threaten, rob, fight to wound or to kill, flee, give in, loot the dead and set buildings alight. Wounds slow them and can kill later. Victims remember who did it, so do witnesses, and friends of the dead hold it against the killer. Fights show blood. Pick Calm for a gentler world.

## Things that only you see

Prophecies, titles such as "the Builder", the morning recap and the Saga are all read off the world's own counters. None of them is ever shown to a mind. **Fate** (under Conditions) is different: shipwrecks, gales, fevers and private dreams are real events in the world. They are drawn from the seed, so a replay meets the same luck. Set it to Quiet when you compare models.

## Reproducing a run

Seed plus recorded inputs gives an identical history. Export a run from Timelines and anyone can replay it to the same hash without calling a model. Asking live models the same thing twice will not give the same answers, so a fork with live minds will drift.

## Money

The default roster is the eight cheapest OpenRouter models that passed `scripts/audition.ts`, one per lab, with reasoning off and every call routed to the lowest-priced provider that supports structured output. Expect well under a cent per in-world day for eight people. Prices and models change, so rerun the audition with the server up:

```bash
npx tsx scripts/audition.ts --url http://localhost:3000 --effort none --models vendor/a,vendor/b
```

A world pauses when it reaches its spending limit, counting calls still in flight. `GENESIS_MAX_USD` is a second ceiling the browser cannot raise; it resets when the server restarts. On a hosted deployment, live minds stay off until `GENESIS_ACCESS_CODE` is set. With several server instances the ceiling applies to each one, so also set a limit on the OpenRouter key.

## Controls

Drag to pan, right-drag or Shift-drag to orbit, scroll to zoom. `WASD`, `Q` `E`, `R` `F` do the same.

`Space` pause, `1` to `4` speed, `G` skip to the next turning point, `P` prophecies, `B` who trusts whom, `V` everyone's private thoughts, `I` postcard, `M` mute, `C` sit back and watch, `N` next person, `J` chronicle, `O` observatory, `T` timelines, `H` hide the interface, `L` names, `⌘K` commands.

## Checks

```bash
npm test                                   # engine rules, determinism, replay
npx tsx scripts/headless.ts --days 12 --seed alder --verbose
```
# hunger-games
