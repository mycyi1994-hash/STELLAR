// Candles of several stocks on one clock. Pure, so that the tests load it.

/**
 * `rows` of [open time, close] as one price a step for each stock, over the time every stock with
 * candles covers. A step nobody traded in keeps the price before it. Null when there are none.
 */
export function series(rows: [number, number][][], step: number): { t0: number; n: number; rows: number[][] } | null {
  const full = rows.filter((r) => r.length);
  if (!full.length) return null;
  const t0 = Math.max(...full.map((r) => r[0][0]));
  const end = Math.max(...full.map((r) => r[r.length - 1][0]));
  const n = Math.floor((end - t0) / step) + 1;
  if (n < 1) return null;
  return {
    t0, n,
    rows: rows.map((r) => {
      if (!r.length) return [];
      let k = 0;
      return Array.from({ length: n }, (_, i) => {
        const t = t0 + i * step;
        while (k + 1 < r.length && r[k + 1][0] <= t) k++;
        return r[k][1];
      });
    }),
  };
}
