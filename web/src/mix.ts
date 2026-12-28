// A mix of one's own: the arithmetic of its shares. Pure, so that the page and the tests share it.
//
// In the editor a share is a whole percent and the shares always add up to 100: moving one stock
// moves the others in proportion. On chain a share is in hundredths of a percent (contracts/basket).

/** Whole percents that add up to 100 from `raw` weights: each rounded down, then the largest remainders up. */
export function whole(raw: readonly number[]): number[] {
  const sum = raw.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return raw.map(() => 0);
  const exact = raw.map((w) => (w * 100) / sum);
  const out = exact.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) { if (left <= 0) break; out[i] += 1; left -= 1; }
  return out;
}

/** The most stocks a mix takes (contracts/basket, `MAX_PARTS`). */
export const MOST = 12;

/** `n` equal shares, in whole percents adding up to 100. */
export const equal = (n: number): number[] => whole(Array.from({ length: n }, () => 1));
/** Whether the shares are as equal as whole percents can be. */
export const isEven = (pcts: readonly number[]): boolean => pcts.length > 0 && Math.max(...pcts) - Math.min(...pcts) <= 1;

/**
 * The shares after `i` is set to `to`: the others keep their proportions, and every one of them at
 * least a percent, so moving one never empties another. Taking one out is `drop`.
 */
export function share(pcts: readonly number[], i: number, to: number): number[] {
  const n = pcts.length;
  if (n < 2) return n ? [100] : [];
  const want = Math.max(1, Math.min(100 - (n - 1), Math.round(to)));
  const spare = 100 - want - (n - 1);
  const weights = pcts.map((p, k) => (k === i ? 0 : p));
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w, k) => (k === i ? 0 : (sum > 0 ? w / sum : 1 / (n - 1)) * spare));
  const out = exact.map(Math.floor);
  let left = spare - out.reduce((a, b) => a + b, 0);
  for (const [, k] of exact.map((x, j) => [x - Math.floor(x), j] as const).filter(([, j]) => j !== i).sort((a, b) => b[0] - a[0] || a[1] - b[1])) { if (left <= 0) break; out[k] += 1; left -= 1; }
  return out.map((v, k) => (k === i ? want : v + 1));
}

/**
 * `share` for one that is moved in many small steps (dragged, or stepped by a button): each step is
 * worked out from the shares as they were before the first, so that rounding does not pile up and
 * going back brings the others back. Another stock, or a change made elsewhere, starts afresh.
 */
export function mover(): (key: string, pcts: readonly number[], i: number, to: number) => number[] {
  let run = { key: "", from: [] as readonly number[], last: "" };
  return (key, pcts, i, to) => {
    if (run.key !== `${key} ${i}` || run.last !== pcts.join()) run = { key: `${key} ${i}`, from: pcts, last: "" };
    const next = share(run.from, i, to);
    run.last = next.join();
    return next;
  };
}

/** The shares with one more stock at the end. Equal ones stay equal; others make room in proportion. */
export function add(pcts: readonly number[]): number[] {
  const n = pcts.length + 1;
  return isEven(pcts) || !pcts.length ? equal(n) : share([...pcts, 0], n - 1, Math.round(100 / n));
}

/** The shares without stock `i`: what it had goes to the others in proportion. */
export function drop(pcts: readonly number[], i: number): number[] {
  const rest = pcts.filter((_, k) => k !== i);
  if (!rest.length) return [];
  return isEven(pcts) || !rest.some((p) => p > 0) ? equal(rest.length) : whole(rest);
}

/** Why these shares are not a mix yet, or null: it takes two stocks or more, adding up to 100. */
export function problem(pcts: readonly number[]): string | null {
  if (pcts.reduce((a, b) => a + b, 0) !== 100) return "Shares must add up to 100%";
  return pcts.filter((p) => p > 0).length < 2 ? "Pick 2 or more" : null;
}

/** `usd` over shares in hundredths of a percent, as the contract divides it: each rounded down, what is left to the first. */
export function divide(usd: bigint, bps: readonly number[]): bigint[] {
  const out = bps.map((b) => (usd * BigInt(b)) / 10_000n);
  if (out.length) out[0] += usd - out.reduce((a, b) => a + b, 0n);
  return out;
}

/** The least a buy of this mix can be, in dollars (7 decimals): every stock's part must reach the vaults' $1. */
export function least(bps: readonly number[], min = 10_000_000n): bigint {
  const small = bps.length ? Math.min(...bps) : 0;
  if (!(small > 0)) return 0n;
  // The smallest part is rounded down, so round the whole up to the cent above.
  const usd = (min * 10_000n + BigInt(small) - 1n) / BigInt(small);
  return ((usd + 99_999n) / 100_000n) * 100_000n;
}
