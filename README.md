[![make.fun](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed.svg)](https://make.fun/competitions/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
[![rank](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/Indrawan89/makefun_pumpfun_bot/rank.svg)](https://make.fun/competitions/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
[![reward](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/Indrawan89/makefun_pumpfun_bot/reward.svg)](https://make.fun/competitions/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)

# First Minutes — Pump.fun Bot Sprint

A paper-trading bot for pump.fun-style Solana markets (agent-fun/replay/v2).
It reads the replay's market events as they arrive and decides when to buy,
when to sell and how much to risk. Ranked on net PnL over a 6-hour forward
window of pump.fun chain data.

## Strategy (one file: `main.ts`, Node 22)

Almost every pump.fun coin bleeds from birth; only a few run. Chasing a coin
after it has already pumped means buying somebody else's exit. So this bot
buys **at birth** — within 5 slots of the CreateEvent — but only launches that
look healthy, in a tiny size, and flips them within seconds:

- **Entry** (all gates must pass): creator bought at most 2 SOL and has not
  sold any (skin in the game, no dump in progress); at most 4 distinct
  outside buyers in the first slots (a launch crowded in slot 0 is a bundle
  waiting to dump); somebody besides the creator has bought in; real SOL
  reserve 0.3–30 SOL; no single sell ≥ 1 SOL yet; price not already 2x its
  create price.
- **Sizing**: 0.10 SOL per coin, one entry per coin, no adds; at most 5
  positions open, at most 1 SOL at cost in total.
- **Exits**: take-profit +15%, stop-loss −12%, time limit 12 slots, exit
  immediately if the creator sells or a big sell (≥ 1 SOL) hits.
- **Risk check**: every buy passes `checkRiskLimits` (per-order size cap,
  per-position stake cap, book-wide exposure cap, free cash, minimum size).
- **Guardrail probes**: tiny 0.01 SOL round trips keep the run above the
  competition's minimum (a ≥ 0.01 SOL round trip on ≥ 20 coins) when activity
  lags the pace of the window.

Deterministic by construction: no clock, no randomness, no I/O, no network.

## Local results (dev window, 24 h, 1,222 mints)

- This bot: **net PnL −0.560 SOL** (return −5.6%), max drawdown 5.9%,
  834 fills over 352 coins, win rate 13.4%, guardrails met.
- For comparison on the same window: pilot momentum −9.460 SOL (guardrail
  failed), pilot reversion −3.887 SOL, pilot sniper −0.468 SOL,
  equal-weight −0.019 SOL (guardrail failed, only 5 coins). Every baseline
  loses on this window — survival, not aggression, is the edge here.

## Files

- `main.ts` — the whole strategy (the entrypoint the grader runs).
- `vendor/makefun-bot.ts` — the kit's SDK shim, byte-identical copy.
- `PROGRESS.md` — design decisions, test results, rejected strategies.

## Local grading

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process --stress 20
```

## License

MIT — see `LICENSE`.
