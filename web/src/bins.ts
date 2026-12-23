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

/** The bins a deposit reaches: `above` over the active one and `below` under it, nearest first,
 * less the ones left out by hand. The active bin is never one of them: a bin that holds both
 * tokens takes more only in its own mix, so it is left to trading. */
export function reach(active: number, below: number, above: number, skip: ReadonlySet<number> = new Set()) {
  const side = (n: number, dir: 1 | -1) => Array.from({ length: Math.max(0, n) }, (_, i) => active + dir * (i + 1)).filter((id) => !skip.has(id));
  return { up: side(above, 1), down: side(below, -1) };
}

/** The offers that put `x` of the token over the bins above the active one and `y` dollars over
 * the bins under it, in `shape`, counted over the bins that are left after `skip`. */
export function layout(active: number, below: number, above: number, x: bigint, y: bigint, shape: Shape, skip: ReadonlySet<number> = new Set()): Offer[] {
  const { up, down } = reach(active, below, above, skip);
  const xs = split(x, weights(up.length, shape)).map((v, i) => ({ id: up[i], x: v, y: 0n }));
  const ys = split(y, weights(down.length, shape)).map((v, i) => ({ id: down[i], x: 0n, y: v }));
  return [...xs, ...ys].filter((o) => o.x > 0n || o.y > 0n);
}

/** One block turned on or off by hand: the reach and the left-out bins after it. Turning on a bin
 * beyond the reach extends the reach to it and leaves out the bins passed on the way. */
export function toggle(active: number, below: number, above: number, skip: ReadonlySet<number>, id: number, on: boolean) {
  const next = new Set(skip);
  if (id === active) return { below, above, skip: next };
  const dir = id > active ? 1 : -1;
  const far = Math.abs(id - active);
  const had = dir > 0 ? above : below;
  if (!on) {
    if (far <= had) next.add(id);
    return { below, above, skip: next };
  }
  for (let k = had + 1; k < far; k++) next.add(active + dir * k);
  next.delete(id);
  const now = Math.max(had, far);
  return { below: dir < 0 ? now : below, above: dir > 0 ? now : above, skip: next };
}
