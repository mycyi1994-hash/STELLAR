// A map of tiles: what an account or a basket is made of, drawn so that the area of each tile is
// its share. The items are split into two groups of near-equal weight, laid side by side or one over
// the other, and each group is split again the other way, until every group is one item.

export type TileNode<T> =
  | { leaf: T; w: number }
  | { dir: "row" | "col"; a: TileNode<T>; b: TileNode<T>; w: number };

/** Each weight raised to at least `min` of the whole (0.08: eight percent), so the smallest tile
 * can still carry its name. Nothing held anywhere: every item the same. */
export function floored(weights: number[], min: number): number[] {
  const total = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0) return weights.map(() => 1);
  const floor = total * min;
  return weights.map((w) => Math.max(w, floor));
}

/** The tree of splits for `items`, largest first. `dir` is how the first split lies: "row" puts
 * the two groups side by side (a wide map), "col" one over the other (a narrow one). */
export function tileTree<T>(items: { item: T; w: number }[], dir: "row" | "col" = "row"): TileNode<T> | null {
  const kept = items.filter((x) => x.w > 0);
  if (!kept.length) return null;
  // Largest first; equal weights keep the order they came in.
  const sorted = kept.map((x, i) => ({ ...x, i })).sort((x, y) => y.w - x.w || x.i - y.i);
  return build(sorted, dir);
}

function build<T>(items: { item: T; w: number }[], dir: "row" | "col"): TileNode<T> {
  const total = items.reduce((a, x) => a + x.w, 0);
  if (items.length === 1) return { leaf: items[0].item, w: total };
  // The first group takes the largest items while it stays within half of the whole.
  let k = 1;
  let acc = items[0].w;
  while (k < items.length - 1 && acc + items[k].w <= total / 2) acc += items[k++].w;
  const other = dir === "row" ? "col" : "row";
  return { dir, a: build(items.slice(0, k), other), b: build(items.slice(k), other), w: total };
}

/** Whether the weights are near enough to equal (the largest within a quarter over the smallest)
 * that a map of them is better drawn as even rows than as unequal tiles. */
export function nearEqual(weights: number[]): boolean {
  const ws = weights.filter((w) => w > 0);
  return ws.length > 1 && Math.max(...ws) <= Math.min(...ws) * 1.25;
}

/** Even rows of up to `cols` items, in the order given: for items of near-equal weight, where a map
 * of unequal tiles would only be noise. Within a row each item still takes its own share. */
export function tileRows<T>(items: { item: T; w: number }[], cols: number): TileNode<T> | null {
  const kept = items.filter((x) => x.w > 0);
  if (!kept.length) return null;
  const chain = (xs: { item: T; w: number }[], dir: "row" | "col"): TileNode<T> => {
    const total = xs.reduce((a, x) => a + x.w, 0);
    return xs.length === 1 ? { leaf: xs[0].item, w: total } : { dir, a: { leaf: xs[0].item, w: xs[0].w }, b: chain(xs.slice(1), dir), w: total };
  };
  const rows: TileNode<T>[] = [];
  for (let i = 0; i < kept.length; i += Math.max(1, cols)) rows.push(chain(kept.slice(i, i + Math.max(1, cols)), "row"));
  // Rows are equal in height whatever they hold: each is given the same weight in the column.
  const stack = (rs: TileNode<T>[]): TileNode<T> => (rs.length === 1 ? rs[0] : { dir: "col", a: { ...rs[0], w: 1 }, b: { ...stack(rs.slice(1)), w: rs.length - 1 }, w: rs.length });
  return stack(rows);
}

/** The leaves of a tree with the share of the whole each one is drawn at, for checking the drawing. */
export function tileShares<T>(n: TileNode<T> | null, share = 1): { leaf: T; share: number }[] {
  if (!n) return [];
  if ("leaf" in n) return [{ leaf: n.leaf, share }];
  return [...tileShares(n.a, (share * n.a.w) / n.w), ...tileShares(n.b, (share * n.b.w) / n.w)];
}

/** How far a line of prices moved from its first to its last, in percent; null without two prices. */
export function moved(line: number[] | undefined): number | null {
  if (!line || line.length < 2 || !(line[0] > 0)) return null;
  return (line[line.length - 1] / line[0] - 1) * 100;
}

/** How strongly a tile is tinted for a move of `pct` percent: 10 at rest, up to 34 at ten percent or more. */
export const heat = (pct: number | null) => (pct === null ? 0 : Math.round(10 + Math.min(10, Math.abs(pct)) * 2.4));
