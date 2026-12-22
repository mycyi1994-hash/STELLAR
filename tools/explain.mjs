// Plain sentences for what the contracts answer: every error code the sMAG7 vault
// (contracts/index) and PriceGuard (contracts/guard) can return, and the MarketClock states.
// Pure functions, no network: tools/explain.test.mjs checks them.
import { tooDear } from "./fee.mjs";

/**
 * Error codes of the vault and the guard, as one sentence each. The guard uses the vault's numbers
 * for the codes they share (1, 4, 5, 9, 14, 19, 24), so one table covers both. 25 to 29 are the
 * guard's alone: its answers to a split ratio being announced, called off or applied.
 */
export const ERRORS = {
  1: "The contract was set up with an invalid configuration.",
  2: "The vault has not started yet.",
  3: "The vault has already started.",
  4: "The US market is closed, so no price may be used.",
  5: "A price is too old, or nobody has confirmed it in the last five minutes.",
  6: "New buys are paused. Selling, cancelling and withdrawing still work.",
  7: "The amount is zero.",
  8: "The order is over the vault's per-order limit.",
  9: "The price sources disagree, so orders wait.",
  10: "The pool cannot take that much: holders' claims would pass 80% of LP equity.",
  11: "The pool is short, so buys are off and sellers are paid pro rata.",
  12: "You do not have that many pool shares.",
  13: "The vault was rebalanced too recently.",
  14: "A source reported an invalid price.",
  15: "You already have an order waiting. Cancel it or let it fill first.",
  16: "There is no order to cancel.",
  17: "The order is about to fill, so it cannot be cancelled. It can be whenever the guard holds prices, or once it could have filled for 15 minutes.",
  18: "Too many orders are waiting. Try again in a minute.",
  19: "USDC is more than 2% off $1 on Reflector, so every price is refused.",
  21: "Order below the $1 minimum.",
  22: "The dollars could not be delivered (no USDC trustline?), so they wait in the vault for the account to cancel, which collects them.",
  23: "A stock split is announced and the price does not say whether it has happened, so orders wait.",
  24: "The calendar says the market is open, but no price has moved since it should have opened.",
  25: "Only one of the guard's watchers can announce a split ratio or call one off.",
  26: "A split ratio is already announced for this stock.",
  27: "No split ratio is announced for this stock.",
  28: "The announced split ratio cannot be applied before its week is over.",
  29: "The prices do not show the announced split ratio now, so it is not applied. It takes regular hours and both signed prices of the last hour.",
  90: "A number was too large to compute.",
};

/** One sentence for a contract error code; unknown codes say their number. */
export function explainCode(code) {
  const n = Number(code);
  return ERRORS[n] ?? `The contract refused with error #${n}.`;
}

/** The code inside an error thrown by a failed call ("Error(Contract, #19)"), or null. */
export function errorCode(err) {
  const m = /Error\(Contract, #(\d+)\)/.exec(String(err?.message ?? err));
  return m ? Number(m[1]) : null;
}

/** A thrown call error as a sentence: the contract's reason when it has one, else its first line. */
export function explainError(err) {
  const dear = tooDear(err?.message ?? err);
  if (dear) return dear;
  const code = errorCode(err);
  return code == null ? String(err?.message ?? err).split("\n")[0].slice(0, 200) : `#${code}: ${explainCode(code)}`;
}

/** `MarketClock::status().state`. */
export const STATES = ["open", "closed for the weekend", "closed for a holiday", "closed after an early close", "outside the calendar (2026-2035)"];

export const stateText = (state) => STATES[Number(state)] ?? `in state ${state}`;

/** A unix time as New York wall-clock time, e.g. "Sun 20 Dec 20:00 New York". */
export function nyTime(unix) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/New_York",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(Number(unix) * 1000));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month} ${p.hour}:${p.minute} New York`;
}

/** "in 16h 29m", "in 3m", or "now". */
export function until(unix, now) {
  const s = Number(unix) - Number(now);
  if (s <= 0) return "now";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `in ${h}h ${m}m` : `in ${Math.max(m, 1)}m`;
}

/**
 * What the demo should do, from `vault.nav_info()`: "trade" when an order can fill now, else
 * "explain" with the lines that say why it cannot and when it can.
 */
export function plan(nav, now) {
  if (nav.tradable) return { action: "trade", lines: ["orders fill at the next confirmed price"] };
  const lines = [];
  const state = Number(nav.state);
  if (state !== 0) lines.push(`the US market is ${stateText(state)}`);
  if (Number(nav.blocked_by) !== 0) lines.push(`guard verdict: #${nav.blocked_by}: ${explainCode(nav.blocked_by)}`);
  else if (!nav.tradable) lines.push(explainCode(6));
  if (state !== 0 && Number(nav.next_open) > 0) lines.push(`next open: ${nyTime(nav.next_open)} (${until(nav.next_open, now)})`);
  return { action: "explain", lines };
}
