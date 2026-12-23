// How a deposit is laid out over the pool's bins. Pure, so that the page and the tests share it.
//
// A deposit is drawn as columns of blocks, one column a bin: half the columns below the price
// (dollars), half above it (the token), lowest price first. A column's height is its bin's part of
// what goes to its side. The three shapes are drawings to start from.

export type Shape = "spot" | "curve" | "bidask";
export type Offer = { id: number; x: bigint; y: bigint };

/** The most blocks in a column. */
export const LEVELS = 10;

/**
 * How heavy the bin `k` steps from the price is among the `n` on its side, from 0 to 1: the same
 * everywhere for Spot, a bell that peaks beside the price for Curve, and its mirror for Bid-Ask,
 * which is heaviest at the far end.
 */
export function heft(shape: Shape, k: number, n: number): number {
  if (shape === "spot") return 0.5;
  const t = n <= 1 ? 0 : k / (n - 1);
  const bell = 0.5 + 0.5 * Math.cos(Math.PI * t);
  return shape === "curve" ? bell : 1 - bell;
}

/** A shape as columns of blocks for `n` bins a side. Every column has at least one block. */
export function blocksFrom(shape: Shape, n: number): number[] {
  const side = Array.from({ length: n }, (_, k) => Math.max(1, Math.round(heft(shape, k, n) * LEVELS)));
  return [...[...side].reverse(), ...side];
}

/** A drawing fitted to `n` columns a side: each side resampled along its length, so the picture stays. */
export function fitBlocks(levels: readonly number[], n: number): number[] {
  const clamp = (v: number) => Math.max(0, Math.min(LEVELS, Math.round(Number.isFinite(v) ? v : 0)));
  const half = levels.length / 2;
  if (half === n) return levels.map(clamp);
  if (half < 1 || !Number.isInteger(half)) return blocksFrom("spot", n);
  const resample = (side: readonly number[]) => Array.from({ length: n }, (_, i) => {
    const at = n === 1 ? (half - 1) / 2 : (i * (half - 1)) / (n - 1);
    const lo = Math.floor(at), hi = Math.min(half - 1, lo + 1);
    return clamp(side[lo] + (side[hi] - side[lo]) * (at - lo));
  });
  return [...resample(levels.slice(0, half)), ...resample(levels.slice(half))];
}

/** `total` split by `w`, in whole units; what rounding leaves goes to the first. */
export function split(total: bigint, w: number[]): bigint[] {
  const sum = BigInt(w.reduce((a, b) => a + b, 0));
  if (sum === 0n || total <= 0n) return w.map(() => 0n);
  const parts = w.map((k) => (total * BigInt(k)) / sum);
  parts[0] += total - parts.reduce((a, b) => a + b, 0n);
  return parts;
}

/**
 * The offers a drawing makes of `x` of the token and `y` dollars: the token over the columns above
 * the active bin and the dollars over those below it, each bin in proportion to its blocks. A
 * column with no block is left out. The active bin itself is left to trading: a bin that holds
 * both tokens takes more only in its own mix.
 */
export function layoutBlocks(active: number, levels: readonly number[], x: bigint, y: bigint): Offer[] {
  const n = levels.length / 2;
  const below = levels.slice(0, n).map((blocks, i) => ({ id: active - (n - i), blocks })).filter((c) => c.blocks > 0);
  const above = levels.slice(n).map((blocks, i) => ({ id: active + 1 + i, blocks })).filter((c) => c.blocks > 0);
  const ys = split(y, below.map((c) => c.blocks)), xs = split(x, above.map((c) => c.blocks));
  return [...above.map((c, i) => ({ id: c.id, x: xs[i], y: 0n })), ...below.map((c, i) => ({ id: c.id, x: 0n, y: ys[i] }))].filter((o) => o.x > 0n || o.y > 0n);
}
