// What an account holds, as the Portfolio's glass shows it: every position on its own while they are
// few; by kind when they are many, each kind opening into its positions and a basket into what is in
// it; and never more than eight layers at once. Free of React and of network code, so that node tests
// can load it.

export type Kind = "cash" | "baskets" | "stocks" | "coins" | "earning" | "order";
/** A position, or a part of one. */
export type Item = {
  id: string;
  name: string;
  /** Dollars, 7 decimals. */
  usd: bigint;
  /** How it moved this week, in percent; null when that is not known or it does not move. */
  up: number | null;
  /** The stocks and coins it follows, for its marks. */
  syms: string[];
  /** Its own page. */
  href?: string;
  /** What is in it: opened by a tap. */
  parts?: Item[];
};
export type Position = Item & { kind: Kind };
/** A layer: a position, one kind of them ("kind"), or those there was no room for ("more"). */
export type Layer = Item & { kind: Kind | "part"; as?: "kind" | "more" };
export type View = { layers: Layer[]; /** What is open, from the outside in; empty at the first level. */ open: Layer[] };

/** This many positions stand on their own, and this many layers in the glass at most. */
export const FEW = 7, MOST = 8;
/** Under a cent is not a position: a repaid loan and an emptied bin leave slivers. */
const DUST = 100_000n;
export const KIND_NAME: Record<Kind, string> = { cash: "Cash", baskets: "Baskets", stocks: "Stocks", coins: "Coins", earning: "Earning", order: "Orders" };

const total = (items: Item[]) => items.reduce((a, x) => a + x.usd, 0n);
const sorted = <T extends Item>(items: T[]): T[] => items.filter((x) => x.usd >= DUST).sort((a, b) => (b.usd > a.usd ? 1 : b.usd < a.usd ? -1 : a.name < b.name ? -1 : 1));

/** How far a line of prices went from its first to its last, in percent; null when it cannot be told. */
export function moved(line: number[] | undefined): number | null {
  if (!line || line.length < 2 || !(line[0] > 0)) return null;
  return (line[line.length - 1] / line[0] - 1) * 100;
}
/** How several moved together: what they are worth now over what those same ones were worth before. */
export function together(items: Item[]): number | null {
  let now = 0, then = 0;
  for (const x of items) {
    if (x.up === null || x.up <= -100) continue;
    now += Number(x.usd);
    then += Number(x.usd) / (1 + x.up / 100);
  }
  return then > 0 ? (now / then - 1) * 100 : null;
}

/** `usd` over `weights`, the parts adding up to it exactly. */
export function spread(usd: bigint, weights: number[]): bigint[] {
  const all = weights.reduce((a, w) => a + BigInt(w), 0n) || 1n;
  let seen = 0n, given = 0n;
  return weights.map((w) => { seen += BigInt(w); const upTo = (usd * seen) / all, mine = upTo - given; given = upTo; return mine; });
}

/** Positions as text, to be kept on this device, and back; null when that is not what the text is. */
export const pack = (all: Position[]): string => JSON.stringify(all, (_, v) => (typeof v === "bigint" ? `${v}n` : v));
export function unpack(text: string | null): Position[] | null {
  try {
    const all = JSON.parse(text ?? "null", (k, v) => (k === "usd" ? BigInt(/^(-?\d+)n$/.exec(v)![1]) : v)) as Position[] | null;
    const sound = (x: Item): boolean => typeof x.id === "string" && typeof x.name === "string" && typeof x.usd === "bigint" && Array.isArray(x.syms) && (x.up === null || typeof x.up === "number") && (x.parts ?? []).every(sound);
    return Array.isArray(all) && all.length > 0 && all.every((x) => x.kind in KIND_NAME && sound(x)) ? all : null;
  } catch {
    return null;
  }
}

/** The first level: every position while they are few; else a layer a kind, and a kind with one in it as that one. */
function outside(all: Position[]): Layer[] {
  const held = sorted(all);
  if (held.length <= FEW) return held;
  const kinds = [...new Set(held.map((x) => x.kind))].map((kind): Layer => {
    const of = held.filter((x) => x.kind === kind);
    return of.length === 1 ? of[0] : { id: `k:${kind}`, kind, as: "kind", name: KIND_NAME[kind], usd: total(of), up: together(of), syms: [...new Set(of.flatMap((x) => (kind === "stocks" || kind === "coins" ? x.syms : [])))], parts: of };
  });
  return sorted(kinds);
}
/** Eight layers at most: the largest seven, and the rest as one that opens. */
function fitted(items: Layer[]): Layer[] {
  if (items.length <= MOST) return items;
  const rest = items.slice(MOST - 1);
  return [...items.slice(0, MOST - 1), { id: "more", kind: rest[0].kind, as: "more", name: `${rest.length} more`, usd: total(rest), up: together(rest), syms: [...new Set(rest.flatMap((x) => x.syms))], parts: rest }];
}

/** What the glass shows with `path` open: the ids tapped, from the outside in. A step that is not
 *  there any more (the position was sold) ends the path before it. */
export function view(all: Position[], path: string[]): View {
  let layers = fitted(outside(all));
  const open: Layer[] = [];
  for (const id of path) {
    const next = layers.find((x) => x.id === id);
    if (!next?.parts?.length) break;
    open.push(next);
    layers = fitted(sorted(next.parts).map((x) => ({ ...x, kind: (x as Position).kind ?? "part" })));
  }
  return { layers, open };
}
