// The guard's vote on one stock (`vote` in contracts/guard), as a pure function for the gap chart.

/** A share of the larger price, truncated as Soroban does. */
export const gapBps = (x: number, y: number) => Math.floor((Math.abs(x - y) * 10000) / Math.max(x, y));

const PRIMARY = 0, WITNESS = 1, CHECK = 2;
/** `prices` in the guard's order: Coinbase, Binance, Arbitrum; null for a source that cannot vote. The
 *  price is a signed one, never Binance's (the witness): Coinbase's, or with three votes the middle one,
 *  or the signed one nearest to the middle if that is Binance's. Another source must be within `maxGap`
 *  bps, and none that votes further than `maxSpread` from it. Held, the gap shown is that of the first
 *  two that voted, or of the source that is too far. */
export function vote(prices: (number | null)[], maxGap: number, maxSpread: number) {
  const on = [PRIMARY, WITNESS, CHECK].filter((s) => prices[s] !== null);
  const at = (s: number) => prices[s]!;
  const nearest = (s: number) => on.filter((o) => o !== s).reduce((a, o) => (gapBps(at(s), at(o)) < gapBps(at(s), at(a)) ? o : a));
  if (on.length < 2) return { reason: 5, gap: 0, price: null };
  let used = on.includes(PRIMARY) ? PRIMARY : CHECK;
  if (on.length === 3) {
    const middle = [...on].sort((a, b) => at(a) - at(b))[1];
    used = middle === WITNESS ? nearest(WITNESS) : middle;
  }
  const gap = gapBps(at(used), at(nearest(used)));
  const spread = Math.max(...on.map((s) => gapBps(at(used), at(s))));
  if (gap <= maxGap && spread > maxSpread) return { reason: 9, gap: spread, price: null };
  if (gap <= maxGap) return { reason: 0, gap, price: at(used) };
  return { reason: 9, gap: gapBps(at(on[0]), at(on[1])), price: null };
}
