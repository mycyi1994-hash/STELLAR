// The guard's vote on one stock (`vote` in contracts/guard), as a pure function: the lab, the gap
// chart and their tests share it.

/** A share of the larger price, truncated as Soroban does. */
export const gapBps = (x: number, y: number) => Math.floor((Math.abs(x - y) * 10000) / Math.max(x, y));

/** `prices` and `fresh` are in the guard's order: Coinbase, Binance, Arbitrum. With three votes the
 *  price is the median, with two it is the first; the nearest other vote must be within `maxGap` bps.
 *  `pair` names the source used and the one that agrees. Held, the gap shown is the first two votes'. */
export function vote(prices: number[], fresh: boolean[], maxGap: number) {
  const on = [0, 1, 2].filter((s) => fresh[s]);
  if (on.length < 2) return { reason: 5, pair: [] as number[], gap: 0, price: null };
  const middle = on.length === 3 ? [...prices].sort((a, b) => a - b)[1] : prices[on[0]];
  const used = on.find((s) => prices[s] === middle)!;
  let near = -1;
  for (const s of on) if (s !== used && (near < 0 || gapBps(middle, prices[s]) < gapBps(middle, prices[near]))) near = s;
  const gap = gapBps(middle, prices[near]);
  if (gap <= maxGap) return { reason: 0, pair: [used, near], gap, price: middle };
  return { reason: 9, pair: [] as number[], gap: gapBps(prices[on[0]], prices[on[1]]), price: null };
}
