// A basket's chart, from its stocks' recorded prices. Pure, so that the page and the tests share it.

/**
 * A basket's value over time, from its stocks' recorded prices: what today's basket would have been
 * worth at each time. `weights` are each stock's part of the basket now (they sum to 1) and `now`
 * its price now; a time at which any stock has no price has no value (NaN).
 */
export function basketSeries(prices: Record<string, (number | null)[] | undefined>, symbols: string[], weights: number[], now: number[], value: number): number[] {
  const series = symbols.map((s) => prices[s]);
  if (series.some((x) => !x) || !symbols.length) return [];
  const n = Math.min(...series.map((x) => x!.length));
  return Array.from({ length: n }, (_, t) => {
    let v = 0;
    for (let i = 0; i < symbols.length; i++) {
      const p = series[i]![t];
      if (p == null || !Number.isFinite(p) || !(now[i] > 0)) return NaN;
      v += weights[i] * (p / now[i]);
    }
    return value * v;
  });
}
