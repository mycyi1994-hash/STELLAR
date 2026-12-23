// How a deposit is laid out over the pool's bins. Pure, so that the page and the tests share it.

export type Shape = "spot" | "curve" | "bidask";
export type Offer = { id: number; x: bigint; y: bigint };

/** Weights for `n` bins counted away from the active one: even, most next to the price, or most at
 * the far end. */
export function weights(n: number, shape: Shape): number[] {
  return Array.from({ length: n }, (_, k) => (shape === "spot" ? 1 : shape === "curve" ? n - k : k + 1));
}

/** `total` split by `w`, in whole units; what rounding leaves goes to the first bin. */
export function split(total: bigint, w: number[]): bigint[] {
  const sum = BigInt(w.reduce((a, b) => a + b, 0));
  if (sum === 0n || total <= 0n) return w.map(() => 0n);
  const parts = w.map((k) => (total * BigInt(k)) / sum);
  parts[0] += total - parts.reduce((a, b) => a + b, 0n);
  return parts;
}

/** The offers that put `x` of the token over `above` bins over the active one and `y` dollars over
 * `below` bins under it. The active bin is left to trading: a bin that holds both takes more only
 * in its own mix. */
export function layout(active: number, below: number, above: number, x: bigint, y: bigint, shape: Shape): Offer[] {
  const xs = split(x, weights(above, shape)).map((v, i) => ({ id: active + 1 + i, x: v, y: 0n }));
  const ys = split(y, weights(below, shape)).map((v, i) => ({ id: active - 1 - i, x: 0n, y: v }));
  return [...xs, ...ys].filter((o) => o.x > 0n || o.y > 0n);
}
