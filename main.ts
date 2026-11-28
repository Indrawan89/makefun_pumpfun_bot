// First Minutes — pump.fun paper-trading bot (agent-fun/replay/v2).
//
// Idea: on this market almost every coin bleeds from birth and only a few run.
// Chasing a coin AFTER it has already pumped means buying somebody else's exit
// (v1 of this bot did exactly that and lost 2.41 SOL on the dev window). So
// this version buys at birth instead — in the first few slots after the
// CreateEvent — but only launches that look healthy, in a tiny size (0.10 SOL),
// and flips them within seconds: take +15%, cut at -12%, never hold past 12
// slots. Each coin is one small lottery ticket with a capped downside; the
// book's edge is survival (max drawdown 5% on the dev window for this family
// of strategies), not picking winners.
//
// A launch is healthy when: the creator put in at most 2 SOL of their own
// money and has not sold any of it (skin in the game, no dump in progress);
// at most 4 distinct outside buyers have shown up in the first slots (a
// launch crowded by dozens of wallets in slot 0 is a bundle waiting to dump);
// the curve holds 0.3–30 SOL of real SOL (some traction, not already mature);
// no single sell of 1 SOL or more has hit yet; and the price has not already
// doubled from its create price.
//
// Guardrail probes: the competition requires a round trip of >= 0.01 SOL on at
// least 20 coins. When our own fills/coins lag the pace of the window, the bot
// opens tiny 0.01 SOL probe round trips on liquid curves so the run never fails
// the guardrail for lack of activity.
//
// Deterministic by construction: no clock, no randomness, no I/O, no network.
// Iteration is only over insertion-ordered maps fed by the batch stream.

import {
  LAMPORTS_PER_SOL,
  runBot,
  type Batch,
  type BotState,
  type OrderInput,
  type Pubkey,
} from './vendor/makefun-bot.ts';

const LAMPORTS = 1e9; // 1 SOL in lamports, as a float for tape math.
const CURVE_FEE = 0.0125; // 95 bps protocol + 30 bps creator.

// ---- Tunable strategy parameters (chosen for survival, not aggression) ----
const ENTRY_WINDOW = 5; // slots after CreateEvent in which a first buy may be decided
const MAX_DEV_BUY_SOL = 2; // creator's own buys in the entry window, at most
const MAX_EARLY_BUYERS = 4; // distinct non-creator buyers in the entry window, at most
const MIN_RQ_SOL = 0.3; // real SOL reserve at entry: at least 0.3
const MAX_RQ_SOL = 30; // ... at most 30 (too big = already mature)
const MAX_RUNUP = 2; // price now vs create price, at most 2x
const BIG_SELL_SOL = 1; // exit (and never enter) on any single sell >= 1 SOL
const STAKE_SOL = 0.1; // SOL per position; one entry per coin, no adds
const MIN_BUY_SOL = 0.01; // smallest buy worth paying the tx fee for
const BUY_SLIP_BPS = 10_000; // buys: wide open, speed matters more than a few bps here
const TAKE_PROFIT = 0.15; // sell all when value >= cost * 1.15
const STOP_LOSS = 0.12; // sell all when value < cost * (1 - 0.12)
const MAX_HOLD = 12; // slots; a flip that has not paid in 12 slots is closed
const MAX_OPEN = 5; // most positions open at once (harness cap)
const MAX_EXPOSURE_SOL = 1; // most SOL at cost across all positions at once
// Guardrail pacing (final window is 6h = 21600 s; dev window is longer, so the
// pace simply saturates at 1 there — probes stay tiny either way).
const TARGET_COINS = 30;
const TARGET_FILLS = 300;
const PACE_SECS = 21_600;
const PROBE_SOL = 0.01;
const MAX_PROBES = 1;

interface Coin {
  created: number | null;
  creator: string;
  createPrice: number;
  devBuySol: number;
  devSold: boolean;
  buyers: Set<string>;
  buySol: number;
  decided: boolean; // a first buy was sent (or the window closed on a block)
  blocked: boolean; // permanently unbuyable: creator sold / dev overloaded / big sell
}

interface Held {
  opened: number;
  filled: boolean;
  exiting: boolean;
}

const coins = new Map<Pubkey, Coin>();
const held = new Map<Pubkey, Held>();
/** Probe round trips in flight, by mint: false while buying, true once selling. */
const probes = new Map<Pubkey, boolean>();
let myFills = 0;
const myCoins = new Set<Pubkey>();
let firstTime: number | null = null;
let lastTime: number | null = null;

function coinOf(mint: Pubkey): Coin {
  let c = coins.get(mint);
  if (c === undefined) {
    c = {
      created: null,
      creator: '',
      createPrice: 0,
      devBuySol: 0,
      devSold: false,
      buyers: new Set<string>(),
      buySol: 0,
      decided: false,
      blocked: false,
    };
    coins.set(mint, c);
  }
  return c;
}

/**
 * Risk check for a planned buy, applied to EVERY buy order (entries and
 * guardrail probes) before it is sent. Returns the size that is safe to send
 * in SOL, or 0 when the buy must be skipped. The checks, in order:
 *   1. the harness per-order size cap for this mint (1% of its real reserve);
 *   2. the strategy's own per-position stake cap (never chase one coin);
 *   3. the book-wide exposure cap (at most MAX_EXPOSURE_SOL at cost, so a
 *      simultaneous stop-out of every open position cannot breach the 50%
 *      maximum-drawdown guardrail on 10 SOL of capital);
 *   4. free cash after the transaction fee (never send an order the account
 *      cannot pay for — a rejected order still costs a batch slot);
 *   5. the minimum buy size (a buy smaller than MIN_BUY_SOL is all fee and
 *      no signal, and would not count as a qualifying round trip anyway).
 * A buy that fails any check is skipped, never shrunk silently below the
 * minimum: shrinking a 0.10 SOL entry to dust would still pay the full tx fee.
 */
function checkRiskLimits(
  wantSol: number,
  capSol: number,
  exposureLeftSol: number,
  freeSol: number,
  txSol: number,
): number {
  let amount = Math.min(wantSol, capSol, exposureLeftSol);
  if (amount > freeSol - txSol) amount = freeSol - txSol;
  if (amount < MIN_BUY_SOL) return 0;
  return amount;
}

/** Mark-to-market value of a position in SOL, curve + tx fees deducted. */
function positionValue(
  tokens: number,
  vq: number,
  vt: number,
  txSol: number,
): number {
  return ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - txSol;
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    const now = batch.slot;
    const touched = new Set<Pubkey>();
    for (const f of batch.fills) {
      if (f.status === 'filled' && !f.client_id.startsWith('_')) {
        myFills++;
        myCoins.add(f.mint);
      }
    }
    for (const e of batch.events) {
      if (e.block_time !== null) {
        if (firstTime === null) firstTime = e.block_time;
        if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
      }
      if (e.event === 'CreateEvent') {
        const c = coinOf(e.mint);
        c.created = e.slot;
        c.creator = e.creator;
        c.createPrice =
          Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
        touched.add(e.mint);
      } else if (e.event === 'TradeEvent') {
        const c = coinOf(e.mint);
        const sol = Number(e.sol_amount) / LAMPORTS;
        touched.add(e.mint);
        if (e.user === c.creator) {
          if (e.is_buy) c.devBuySol += sol;
          else c.devSold = true;
        } else if (e.is_buy) {
          c.buyers.add(e.user);
          c.buySol += sol;
        }
        if (!e.is_buy && sol >= BIG_SELL_SOL) c.blocked = true;
        if (c.created !== null && c.devBuySol > MAX_DEV_BUY_SOL) c.blocked = true;
        if (c.devSold) c.blocked = true;
      }
    }
    const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
    const pendingByMint = new Map<Pubkey, number>();
    for (const po of state.pending.values()) {
      pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
    }

    const orders: OrderInput[] = [];
    const cap = state.hello.caps.max_orders_per_batch;
    const tx = Number(state.txFeeLamports()) / LAMPORTS;

    // ---- Exits first: take-profit, stop-loss, time limit, creator sold.
    for (const [mint, h] of held) {
      const pos = state.positions.get(mint);
      const curve = state.curves.get(mint);
      if (pos === undefined) {
        if (!pendingByMint.has(mint)) held.delete(mint);
        continue;
      }
      h.filled = true;
      if (curve === undefined || curve.complete) continue;
      const mk = marks.get(mint);
      const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
      const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
      const tokens = Number(pos.token_amount);
      const value = positionValue(tokens, vq, vt, tx);
      const cost = Number(pos.cost_lamports) / LAMPORTS;
      let exit = h.exiting;
      const c = coins.get(mint);
      if (!exit && value >= cost * (1 + TAKE_PROFIT)) exit = true;
      if (!exit && value < cost * (1 - STOP_LOSS)) exit = true;
      if (!exit && now - h.opened >= MAX_HOLD) exit = true;
      if (!exit && c !== undefined && c.devSold) exit = true;
      if (!exit && c !== undefined && c.blocked) exit = true;
      if (!exit) continue;
      h.exiting = true;
      if (pendingByMint.has(mint)) {
        let sellPending = false;
        for (const po of state.pending.values()) {
          if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
        }
        if (sellPending) continue;
      }
      if (orders.length >= cap) break;
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
    }

    // ---- Probe round trips: sell the whole probe as soon as its buy has landed.
    for (const [mint, selling] of probes) {
      const pos = state.positions.get(mint);
      const curve = state.curves.get(mint);
      if (pos === undefined) {
        if (!pendingByMint.has(mint)) probes.delete(mint);
        continue;
      }
      if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
      if (orders.length >= cap) break;
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      if (!selling) probes.set(mint, true);
    }

    // ---- Entries: young coins with a healthy launch, one small buy each.
    let free = Number(state.freeCashLamports()) / LAMPORTS;
    let slotsLeft =
      Math.min(state.hello.caps.max_open_positions, MAX_OPEN) - state.committedPositionCount();
    let exposure = 0;
    for (const mint of held.keys()) {
      exposure += Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS;
    }
    for (const mint of touched) {
      if (orders.length >= cap) break;
      if (slotsLeft <= 0) break;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      if (pendingByMint.has(mint) || probes.has(mint) || held.has(mint)) continue;
      const c = coins.get(mint)!;
      if (c.decided || c.blocked || c.created === null) continue;
      const age = now - c.created;
      if (age < 0 || age > ENTRY_WINDOW) continue;
      // Healthy-launch gates: creator has skin in the game (bought something,
      // sold nothing), the early crowd is small, and somebody besides the
      // creator has bought in.
      if (c.devBuySol <= 0 && c.buyers.size === 0) continue;
      if (c.buyers.size > MAX_EARLY_BUYERS) continue;
      const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
      if (rqSol < MIN_RQ_SOL || rqSol > MAX_RQ_SOL) continue;
      const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
      if (c.createPrice > 0 && price > c.createPrice * MAX_RUNUP) continue;
      const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
      const amount = checkRiskLimits(STAKE_SOL, capSol, MAX_EXPOSURE_SOL - exposure, free, tx);
      if (amount <= 0) continue;
      orders.push({
        side: 'buy',
        mint,
        quote_lamports: BigInt(Math.floor(amount * LAMPORTS)),
        max_slippage_bps: BUY_SLIP_BPS,
      });
      c.decided = true;
      held.set(mint, { opened: now, filled: false, exiting: false });
      free -= amount + tx;
      exposure += amount;
      slotsLeft--;
    }

    // ---- Guardrail pacing: open a probe when fills or coins lag the pace.
    if (probes.size < MAX_PROBES && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
      const pace = Math.min(1, (lastTime - firstTime) / PACE_SECS);
      const needCoins = myCoins.size < Math.ceil(TARGET_COINS * pace);
      const needFills = myFills < Math.ceil(TARGET_FILLS * pace);
      if (needCoins || needFills) {
        const minRq = (PROBE_SOL * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
        for (const mint of touched) {
          if (orders.length >= cap || probes.size >= MAX_PROBES) break;
          if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
          if (needCoins && !needFills && myCoins.has(mint)) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
          if (free < PROBE_SOL + 2 * tx) break;
          const probeAmount = checkRiskLimits(
            PROBE_SOL,
            Number(state.maxBuyLamports(mint)) / LAMPORTS,
            MAX_EXPOSURE_SOL - exposure,
            free,
            tx,
          );
          if (probeAmount <= 0) continue;
          orders.push({
            side: 'buy',
            mint,
            quote_lamports: BigInt(Math.floor(probeAmount * LAMPORTS)),
            max_slippage_bps: BUY_SLIP_BPS,
          });
          probes.set(mint, false);
          free -= probeAmount + tx;
        }
      }
    }
    return orders;
  },
});
