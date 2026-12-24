# BotArena — a replayable duel arena for autonomous bots

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/aldiyhudapratama/botarena-duel/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/aldiyhudapratama/botarena-duel/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

BotArena is a complete static browser app in which autonomous bot strategies
compete in replayable duels. Developers use it to watch a duel order by order,
replay a loss move by move from its seed, and compare two versions of their own
bot on identical tasks.

**Open it:** open [`game/index.html`](game/index.html) in desktop Chrome.
No build step, no server, no network requests — it runs from its own files.

## The discipline: sealed-bid delivery orders

- A duel has exactly **30 delivery orders**. Each order needs 1–5 capacity
  units and pays at most 8–28 points (its price ceiling).
- Each bot starts a leg with **24 capacity units**.
- On every order both bots see the order size, the price ceiling and their own
  remaining capacity. Each submits one hidden integer bid, or passes.
- A bid is valid only if it is **above the bot's cost** (3 points per capacity
  unit), **not above the ceiling**, and the bot has enough capacity left.
- The **lowest valid bid wins**; on equal bids, fixed seat priority decides
  (seat A wins ties).
- The winner spends the capacity and earns `bid − cost`.
- Every order sequence is played **twice with the seats swapped**. The higher
  total score wins the duel; equal totals are a draw.

Example: Marge vs Taktik on seed 42 finishes 122–123
(duel-log hash `ac8b39872858`) — open the Replay screen with seed 42 to watch
exactly how.

## Screens

1. **Arena / live duel** — choose bot A, bot B and a seed; play, pause, step
   forward and back through all 60 orders with both bids, the winner, capacity
   left and running score visible.
2. **Replay** — open any finished duel from its seed and step through every
   order; each order says why it was won or lost. The seed and a short hash of
   the duel log are shown.
3. **Leaderboard** — round-robin of all built-in bots (each pair, both seat
   orders, over editable seeds) with wins, draws, losses, league points
   (3 per win, 1 per draw) and average score.
4. **Version comparison** — run bot version v1 and v2 against the same three
   opponents on the same seeds; see the total difference and every order where
   the result changed.
5. **Developer** — the bot interface, how to add a bot, and JSON export/import
   of a full duel log (import verifies the log hash and rebuilds the duel from
   its seed).

Deep links work too, e.g. `game/index.html?screen=replay&seed=42&a=marge&b=taktik&step=40`.

## Built-in bots

Six deterministic bots, each with a `v1` and a tuned `v2`:

| Bot | Behaviour |
| --- | --- |
| **Sprint** | Bids `cost + 1` to win volume |
| **Marge** | Bids for margin, passes on thin orders |
| **Taktik** | Adapts to remaining capacity and orders left |
| **Zufall-fix** | Seeded pseudo-random bids (fully deterministic) |
| **Spiegel** | Mirrors the opponent's last winning margin, undercuts by 1 |
| **Tresor** | Hoards capacity; only bids on rich orders |

A finding the arena makes obvious: margin beats volume. Sprint wins almost
every order it contests and still finishes near the bottom of the leaderboard,
because capacity spent on `cost + 1` wins is capacity that cannot earn real
margin later. Every bot's `v2` — which charges more and passes thinner orders —
outscores its `v1` against the same opponents on the same seeds; the Version
comparison screen shows the difference order by order.

## Determinism

The same seed and the same two bots always produce exactly the same duel log.
The engine uses only seeded PRNGs (mulberry32 over an FNV-1a hash of
seed/leg/order/seat) — no `Math.random()`, no clock, no network. The seed and
a 12-hex-character hash of the duel log are shown on the arena and replay
screens, and are readable in `screenshots/01-live-duel.png` and
`screenshots/02-replay.png`.

## The bot interface

A bot is a JavaScript function that receives the visible state and returns an
integer bid, or `null` to pass:

```js
// state = {
//   seed, leg (1|2), seat ("A"|"B"),
//   orderIndex, ordersLeft,
//   order: { size, ceiling, cost },
//   ownCapacity, ownScore,
//   history: [past events of this leg],
//   rand: deterministic number in [0, 1)
// }
function myBot(state) {
  if (state.ownCapacity < state.order.size) return null;
  return state.order.cost + 2; // bid, or null to pass
}
```

**Add a bot:** append an entry to `BOTS` in
[`game/engine.js`](game/engine.js) with an `id`, `name`, `tagline`, `color` and
`versions: { v1, v2 }` functions. Keep it pure and deterministic — use
`state.rand`, never `Math.random()` or the clock — and it appears in every
screen, the leaderboard and the version comparison automatically.

## Repository layout

```
game/index.html   the app (all five screens, no external requests)
game/engine.js    deterministic duel engine + built-in bots (browser + Node)
main.ts           Node 22 entrypoint (kit starter wiring): copies game/ and
                  screenshots/ to /output and writes dossier.json there with
                  buildDossier; MAKEFUN_OUTPUT_DIR stands in locally
vendor/makefun-game.ts  make.fun kit library, copied byte-for-byte; do not edit
screenshots/      01 live duel · 02 replay · 03 leaderboard · 04 version comparison
test/             engine tests (node --test test/engine.test.mjs)
LICENSE           MIT
```

## Run / test

```sh
# open the app
open game/index.html            # or just double-click it

# engine tests (rules, determinism, leaderboard, comparison, log round-trip)
node --test test/engine.test.mjs

# produce the deliverable bundle (game/ + screenshots/ + dossier.json)
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
