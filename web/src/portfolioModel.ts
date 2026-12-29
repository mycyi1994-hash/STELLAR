// The Portfolio tab's arithmetic, kept free of React and of network code so node tests can load it:
// what the account is worth and how it splits, percentages that add up to exactly 100.0, and the
// activity feed with each order and its outcome read as one trade.
import type { Activity, ActivityLog, Holdings, Loan } from "./chain";

const P8 = 100_000_000n;

/**
 * Shares of a whole in tenths of a percent, summing to exactly 1000 (100.0%), by largest remainder.
 * Zero and negative values get 0. A positive value never shows as 0.0%: it takes a tenth from the
 * largest share, so a sliver stays visible and the sum stays 100.0.
 */
export function tenths(values: bigint[]): number[] {
  const pos = values.map((v) => (v > 0n ? v : 0n));
  const sum = pos.reduce((a, b) => a + b, 0n);
  if (sum === 0n) return values.map(() => 0);
  const raw = pos.map((v) => v * 1000n);
  const out = raw.map((r) => Number(r / sum));
  const rem = raw.map((r, i) => ({ i, r: r % sum }));
  let left = 1000 - out.reduce((a, b) => a + b, 0);
  // Largest remainders first; ties go to the larger value, then the earlier row.
  rem.sort((a, b) => (a.r === b.r ? (pos[a.i] === pos[b.i] ? a.i - b.i : pos[a.i] > pos[b.i] ? -1 : 1) : a.r > b.r ? -1 : 1));
  for (const { i } of rem) {
    if (left <= 0) break;
    if (pos[i] === 0n) continue;
    out[i] += 1;
    left -= 1;
  }
  for (let i = 0; i < out.length; i++) {
    if (pos[i] > 0n && out[i] === 0) {
      let big = 0;
      for (let j = 1; j < out.length; j++) if (out[j] > out[big]) big = j;
      if (out[big] > 1) {
        out[big] -= 1;
        out[i] = 1;
      }
    }
  }
  return out;
}

/** "25.0" from 250 tenths. */
export const pctOf = (t: number) => (t / 10).toFixed(1);

/**
 * What the sMAG7 held has made or lost against the dollars paid for it, and that as a percent of
 * them. Null when it cannot be told: the log does not reach back to the first trade, nothing was
 * bought, or sMAG7 came or went without a price (a transfer, or the pool's bins). Only sMAG7's own
 * trades count: a buy of a basket or of a single stock is that token's cost, not this one's.
 */
export function pnl(log: ActivityLog | null, h: Holdings, nav: bigint, posted = 0n) {
  if (!log || !log.complete) return null;
  let spent = 0n;
  let got = 0n;
  let moved = false;
  for (const a of log.items) {
    if (a.token) continue;
    // A fill in the vault and a swap in the pool are both sMAG7 for dollars.
    if (a.kind === "fill" || a.kind === "swap") {
      if (a.buy) spent += a.usd!;
      else got += a.usd!;
    }
    // sMAG7 put into the pool's bins comes back as a different amount, at no one price.
    if (a.kind === "send" || a.kind === "receive" || ((a.kind === "bin_add" || a.kind === "bin_remove") && (a.shares ?? 0n) > 0n)) moved = true;
  }
  // sMAG7 that came or went without a price has no cost to measure against.
  if (moved || spent === 0n) return null;
  const pendingSell = h.order && !h.order.buy ? h.order.amount : 0n;
  // sMAG7 posted on Blend is still yours.
  const value = ((h.shares + pendingSell + posted) * nav) / P8;
  const pl = value + got - spent;
  return { pl, pct: Number((pl * 1_000_000n) / spent) / 10_000, spent };
}

export type PartKey = "smag7" | "products" | "usd" | "blendUsd" | "pool" | "lent" | "bins" | "order" | "loan";
export type Part = { key: PartKey; v: bigint; tenths: number | null };
export type Worth = {
  /** sMAG7 in the wallet plus sMAG7 posted on Blend (7 decimals). */
  shares: bigint;
  /** sMAG7 posted on Blend (7 decimals). */
  posted: bigint;
  /** Everything held, at the vault's price; the loan is not subtracted. */
  assets: bigint;
  /** Account value: assets less what is owed on Blend. */
  total: bigint;
  debt: bigint;
  /** The allocation rows: holdings with their share of the assets, then the loan (no share). */
  parts: Part[];
};

/**
 * Account value and its split. sMAG7 counts whether it sits in the wallet or is posted on Blend.
 * Cash is Circle's test USDC only, the same figure as the Market ticket's, because the vault takes
 * nothing else; the Blend test USDC a loan pays out is its own row. An open buy is the cash it
 * locked, an open sell the sMAG7 it locked; the Blend loan is a negative row and is not part of the
 * percentages.
 */
export function worth(h: Holdings, loan: Loan | null, nav: bigint, products = 0n, productDebt = 0n, otherVaults = 0n, lent = 0n, postedMore = 0n, otherBins = 0n): Worth {
  // sMAG7 posted: on its first pool (`loan`), and on the pool that lends the app's dollar (`postedMore`,
  // whose debt is `productDebt`: that pool has one debt for everything posted on it).
  const posted = (loan?.collateral ?? 0n) + postedMore;
  const shares = h.shares + posted;
  const smag7 = (shares * nav) / P8;
  const usd = h.usd;
  const blendUsd = loan?.cash ?? 0n;
  // What is deposited in the USDC vaults: sMAG7's, and the other tokens' own.
  const pool = h.lpValue + otherVaults;
  // Liquidity in the pools: in sMAG7's, its sMAG7 at the index's price and its dollars; and the other tokens' own.
  const bins = (h.bins ? (h.bins.x * nav) / P8 + h.bins.y : 0n) + otherBins;
  const order = h.order ? (h.order.buy ? h.order.amount : (h.order.amount * nav) / P8) : 0n;
  // Owed on sMAG7's Blend pool, and on the pool that lends against the other tokens.
  const debt = (loan?.debt ?? 0n) + productDebt;
  const held = ([
    ["smag7", smag7],
    // The baskets' and single stocks' tokens, at their own vaults' prices.
    ["products", products],
    ["usd", usd],
    ["blendUsd", blendUsd],
    ["pool", pool],
    // Dollars supplied to the lending pool, with their interest.
    ["lent", lent],
    ["bins", bins],
    ["order", order],
  // Under a cent is not a row: a repaid loan and an emptied bin leave slivers.
  ] as [PartKey, bigint][]).filter(([, v]) => v >= 100_000n);
  const t = tenths(held.map(([, v]) => v));
  const parts: Part[] = held.map(([key, v], i) => ({ key, v, tenths: t[i] }));
  // Interest leaves a sliver of debt after a repay; under a cent is not a loan worth a row.
  if (debt >= 100_000n) parts.push({ key: "loan", v: -debt, tenths: null });
  const assets = smag7 + products + usd + blendUsd + pool + lent + bins + order;
  return { shares, posted, assets, total: assets - debt, debt, parts };
}

/**
 * What to pay back and how much sMAG7 to take home, out of `cash`. The debt grows every second, and a
 * transaction lands some seconds after it was simulated. If the simulation cleared the debt and the
 * transaction does not, Blend needs a price the transaction did not say it would read, and all of it
 * fails. So either pay enough to clear the debt whenever it lands (Blend refunds the excess), or
 * clearly less than all of it, which leaves a sliver of debt and of sMAG7 behind.
 */
/** Whether the pool can price everything behind a loan now: this token and whatever else is posted
 * with it. It prices all of it before it lends or gives collateral back, so one token without a price
 * stops both. */
export const pricedWhole = (loan: { price: bigint | null; unpriced: number }): boolean => loan.price !== null && loan.unpriced === 0;

export function repayPlan(loan: { debt: bigint; cash: bigint; collateral: bigint }, price: bigint, live: boolean) {
  const soon = loan.debt > 0n ? loan.debt + loan.debt / 1000n + 1n : 0n;
  if (loan.cash >= soon) return { pay: soon, take: loan.collateral };
  const most = loan.debt - loan.debt / 100_000n - 100n;
  const pay = loan.cash < most ? loan.cash : most > 0n ? most : 0n;
  // Taking collateral needs a price. Blend rounds the collateral it burns up, so keep 0.001 sMAG7 at least.
  const need = ((soon - pay) * 100_000_000n * 3n) / price + 1n;
  const keep = live ? (need > 10_000n ? need : 10_000n) : loan.collateral;
  return { pay, take: loan.collateral > keep ? loan.collateral - keep : 0n };
}

/* ---------- activity: one row per trade ---------- */
export type TradeRow = { kind: "trade"; state: "queued" | "open" | "filled" | "cancelled" | "refunded"; a: Activity; order: Activity | null };
export type Row =
  | TradeRow
  /** Orders on several tokens placed in one transaction: a basket of one's own. `a` is the newest of what became of them. */
  | { kind: "mix"; a: Activity; rows: TradeRow[] }
  | { kind: "event"; a: Activity };

/**
 * Trades whose orders were placed in one transaction, on two tokens or more, as one row: a basket
 * of one's own is bought and sold that way, with one signature. The row stands where the newest of
 * them stood, and keeps them all.
 */
export function bundle(rows: Row[]): Row[] {
  const together = new Map<string, TradeRow[]>();
  for (const r of rows) {
    if (r.kind !== "trade" || !r.order) continue;
    together.set(r.order.tx, [...(together.get(r.order.tx) ?? []), r]);
  }
  const out: Row[] = [];
  const done = new Set<string>();
  for (const r of rows) {
    const tx = r.kind === "trade" && r.order ? r.order.tx : null;
    const group = tx ? together.get(tx)! : null;
    if (!tx || !group || group.length < 2 || new Set(group.map((g) => g.a.token)).size < 2) {
      out.push(r);
    } else if (!done.has(tx)) {
      done.add(tx);
      out.push({ kind: "mix", a: r.a, rows: group });
    }
  }
  return out;
}

/**
 * The feed (newest first) with each order folded into what became of it: a fill, a cancel or a
 * refund takes the closest earlier order on the same side, so a trade reads as one row. An order
 * with no outcome yet is "queued" only while the account has an open order (only the newest one
 * can be); otherwise its outcome is not in the feed yet ("open", shown without a pending mark).
 */
export function trades(items: Activity[], hasOpenOrder: boolean): Row[] {
  const used = new Set<string>();
  const outcome = new Map<string, Activity>();
  // Oldest first, so each outcome pairs with the order placed just before it.
  const old = [...items].reverse();
  const waiting: Activity[] = [];
  for (const a of old) {
    if (a.kind === "order") waiting.push(a);
    else if (a.kind === "fill" || a.kind === "cancel" || a.kind === "refund") {
      for (let i = waiting.length - 1; i >= 0; i--) {
        // The same side, of the same token: each vault has its own order.
        if (!!waiting[i].buy === !!a.buy && waiting[i].token === a.token) {
          outcome.set(a.id, waiting[i]);
          used.add(waiting[i].id);
          waiting.splice(i, 1);
          break;
        }
      }
    }
  }
  const newestOpen = hasOpenOrder ? items.find((a) => a.kind === "order" && !used.has(a.id))?.id : undefined;
  const rows: Row[] = [];
  for (const a of items) {
    if (a.kind === "order") {
      if (used.has(a.id)) continue;
      rows.push({ kind: "trade", state: a.id === newestOpen ? "queued" : "open", a, order: a });
    } else if (a.kind === "fill") rows.push({ kind: "trade", state: "filled", a, order: outcome.get(a.id) ?? null });
    else if (a.kind === "cancel") rows.push({ kind: "trade", state: "cancelled", a, order: outcome.get(a.id) ?? null });
    else if (a.kind === "refund") rows.push({ kind: "trade", state: "refunded", a, order: outcome.get(a.id) ?? null });
    else rows.push({ kind: "event", a });
  }
  return rows;
}

/* ---------- the app's one clock: New York ---------- */
const NY_PARTS = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
function ny(t: number) {
  const p = Object.fromEntries(NY_PARTS.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]));
  return { y: p.year, mon: p.month, d: p.day, hm: `${p.hour}:${p.minute}` };
}
/** "14:32", New York, 24 h (the clock of "Sun 20:00 New York"). */
export const nyClock = (t: number) => ny(t).hm;
/** "Today", "Yesterday", "Dec 16", or "Nov 14, 2025" in another year: New York calendar days. */
export function nyDay(t: number, now: number) {
  const a = ny(t);
  const key = (x: ReturnType<typeof ny>) => `${x.y}-${x.mon}-${x.d}`;
  if (key(a) === key(ny(now))) return "Today";
  if (key(a) === key(ny(now - 86400))) return "Yesterday";
  return `${a.mon} ${a.d}` + (a.y !== ny(now).y ? `, ${a.y}` : "");
}
/** Rows grouped under their New York day, in feed order. */
export function byDay<T>(rows: T[], at: (r: T) => number, now: number) {
  const days: { label: string; rows: T[] }[] = [];
  for (const r of rows) {
    const label = nyDay(at(r), now);
    const last = days[days.length - 1];
    if (last && last.label === label) last.rows.push(r);
    else days.push({ label, rows: [r] });
  }
  return days;
}

/* ---------- what the loading skeleton should look like for this account ---------- */
export type Shape = {
  /** Allocation rows under the balance (0 when the list is hidden). */
  rows: number;
  /** The seven-stock card is shown (the account holds sMAG7). */
  under: boolean;
  /** The first-buy card is shown (no sMAG7, no order). */
  first: boolean;
  /** The Borrow card: none, the explainer before any sMAG7, before a loan, or with a loan. */
  borrow: "none" | "ahead" | "pre" | "loan";
  /** An order card or the fill card sits in the side column. */
  order: boolean;
};
export const NEW_SHAPE: Shape = { rows: 0, under: false, first: true, borrow: "none", order: false };
export function parseShape(s: string | null): Shape {
  try {
    const x = JSON.parse(s ?? "null");
    if (!x || typeof x !== "object") return NEW_SHAPE;
    return {
      rows: Number.isInteger(x.rows) && x.rows >= 0 && x.rows <= 6 ? x.rows : 0,
      under: x.under === true,
      first: x.first !== false,
      borrow: x.borrow === "ahead" || x.borrow === "pre" || x.borrow === "loan" ? x.borrow : "none",
      order: x.order === true,
    };
  } catch {
    return NEW_SHAPE;
  }
}

/* ---------- Blend's borrow rate, from the reserve the pool returns ---------- */
/** The parts of a Blend v2 `get_reserve` result the rate needs (config in 7 decimals, rates in 12). */
export type BlendReserve = {
  config: { util: number; r_base: number; r_one: number; r_two: number; r_three: number };
  data: { b_rate: bigint; d_rate: bigint; b_supply: bigint; d_supply: bigint; ir_mod: bigint };
};
/**
 * The yearly interest rate a borrower pays now, as a fraction (0.0005 = 0.05%), by Blend v2's own
 * curve (`pool/src/pool/interest.rs` calc_accrual): below target use it rises by r_one, up to 95% by
 * r_two, past 95% by r_three, all scaled by the reserve's rate modifier. It moves as people borrow
 * and repay, so it is a rate "now", not a promise.
 */
export function borrowApr(r: BlendReserve): number {
  return rateAt(r, used(r));
}
/** The part of what is supplied that is borrowed, 0 to 1. */
export function used(r: BlendReserve): number {
  const R12 = 1_000_000_000_000n;
  const debt = Number((r.data.d_supply * r.data.d_rate) / R12);
  const supply = Number((r.data.b_supply * r.data.b_rate) / R12);
  return debt <= 0 ? 0 : supply <= debt ? 1 : debt / supply;
}
/** What a borrower would pay a year with `util` of the pool borrowed, by the same curve. */
export function rateAt(r: Pick<BlendReserve, "config"> & { data: Pick<BlendReserve["data"], "ir_mod"> }, util: number): number {
  const S7 = 1e7;
  const c = r.config;
  const target = c.util / S7;
  const mod = Number(r.data.ir_mod) / S7;
  const [base, one, two, three] = [c.r_base / S7, c.r_one / S7, c.r_two / S7, c.r_three / S7];
  if (util <= target) return (base + (target > 0 ? util / target : 0) * one) * mod;
  if (util <= 0.95) return (base + one + ((util - target) / (0.95 - target)) * two) * mod;
  return (base + one + two) * mod + ((util - 0.95) / 0.05) * three;
}
/** "0.05%", "4.20%", "12.5%": two decimals under 10%, one above; never "0.00%" for a positive rate. */
export function aprText(f: number) {
  const p = f * 100;
  if (p > 0 && p < 0.01) return "under 0.01%";
  return (p < 10 ? p.toFixed(2) : p.toFixed(1)) + "%";
}
