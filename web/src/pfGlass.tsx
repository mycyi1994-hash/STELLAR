// What the account holds, in one glass (positions.ts says which layers): a tap opens a kind, or a
// basket into its stocks, and the glass empties and fills with what is in it. A single position leads
// to its page.
import "./pfGlass.css";
import type { ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, Banknote, Boxes, Coins, Hourglass, Landmark, TrendingUp } from "lucide-react";
import { type MyMix, MY } from "./mine";
import { Glass } from "./glass";
import { type Market, NAMES, usd7 } from "./chain";
import { pctText } from "./lib";
import { type Item, type Kind, type Layer, type Position, spread, together, view } from "./positions";
import type { ProductHoldings } from "./productTrade";
import { BASKETS, DEMO, anyBasket, isCoin } from "./products";
import { deep } from "./tankModel";
import { Four, Logo, fluid } from "./viz";

const SEVEN = "MAG7";
const COLOR: Record<Kind, string> = { cash: "#2775ca", baskets: "#dba400", stocks: "#7a5cf0", coins: "#e07b12", earning: "#149a6d", order: "#6b7280" };
const ICON: Record<Kind, typeof Coins> = { cash: Banknote, baskets: Boxes, stocks: TrendingUp, coins: Coins, earning: Landmark, order: Hourglass };
/** A basket has no colour of its own: ours take these, in their order on the shelf. */
const SHELF = ["#1d9bd6", "#5b9d12", "#8b5cf6", "#e0661b", "#0f8f8c", "#c23a6b", "#3b62d8", "#b07a10", "#4a9a4f", "#d0502f", "#7050c8", "#2f8fb0"];
const ORDER = [...BASKETS, ...DEMO.filter((p) => p.components.length > 1)].map((p) => p.key);
const titleOf = (key: string) => (key === SEVEN ? "Magnificent 7" : NAMES[key] ?? anyBasket(key)?.title ?? DEMO.find((p) => p.key === key)?.title ?? key);

/** Everything the account holds, as positions. `moves`: how each stock and coin went this week. */
export function positionsOf({ cash, blendUsd, order, seven, others, mix, markets, lent, vault, bins, moves }: {
  cash: bigint; /** Blend's own test dollars, from a loan on its first pool. */ blendUsd: bigint;
  order: { buy: boolean; usd: bigint } | null;
  /** The index: what is held of it, and what it follows. */
  seven: { usd: bigint; m: Market };
  others: ProductHoldings | null; mix: MyMix | null | undefined;
  /** What each basket held follows, by key, once read. */
  markets: Record<string, Market | undefined>;
  lent: bigint; vault: bigint; bins: bigint; moves: Record<string, number>;
}): Position[] {
  const up = (s: string) => moves[s] ?? null;
  const single = (key: string, usd: bigint): Item => ({ id: key, name: titleOf(key), usd, up: up(key), syms: [key], href: `#market/${key}` });
  /** A basket's worth over what it follows, and its move as those shares of them moved. */
  const basket = (key: string, usd: bigint, m: Market | undefined, href: string): Position => {
    const of = m?.components ?? [], each = spread(usd, of.map((c) => c.weight_bps));
    const parts = of.map((c, i) => single(c.symbol, each[i]));
    return { id: key, kind: "baskets", name: titleOf(key), usd, up: whole(parts),
      syms: m ? of.map((c) => c.symbol) : anyBasket(key)?.components ?? [], href, ...(parts.length ? { parts } : {}) };
  };
  const rows = others?.rows ?? [];
  const own = (mix?.parts ?? []).flatMap((x) => rows.filter((r) => r.p.vault === x.p.vault));
  const mine = own.reduce((a, r) => a + r.value, 0n);
  const mineParts = own.map((r) => single(r.p.key, r.value));
  return [
    { id: "cash", kind: "cash", name: "Cash", usd: cash, up: null, syms: [] },
    { id: "blend", kind: "cash", name: "Blend USDC", usd: blendUsd, up: null, syms: [] },
    ...(order ? [{ id: "order", kind: "order" as const, name: order.buy ? "Buy order" : "Sell order", usd: order.usd, up: null, syms: [] }] : []),
    basket(SEVEN, seven.usd, seven.m, "#market"),
    ...(mix && mine > 0n ? [{ id: MY, kind: "baskets" as const, name: mix.name, usd: mine, up: whole(mineParts), syms: own.map((r) => r.p.key), href: `#market/${MY}`, parts: mineParts }] : []),
    ...rows.filter((r) => !own.includes(r)).map((r): Position => r.p.components.length > 1 ? basket(r.p.key, r.value, markets[r.p.key], `#market/${r.p.key}`)
      : { ...single(r.p.key, r.value), kind: isCoin(r.p.key) ? "coins" : "stocks" }),
    { id: "lent", kind: "earning", name: "Lent USDC", usd: lent, up: null, syms: [], href: "#pool/lend" },
    { id: `bins:${SEVEN}`, kind: "earning", name: "Magnificent 7 pool", usd: bins, up: null, syms: [SEVEN], href: `#pool/liquidity/${SEVEN}` },
    ...(others?.bins ?? []).map((x): Position => ({ id: `bins:${x.p.key}`, kind: "earning", name: `${titleOf(x.p.key)} pool`, usd: x.value, up: null, syms: [x.p.key], href: `#pool/liquidity/${x.p.key}` })),
    { id: `vault:${SEVEN}`, kind: "earning", name: "Magnificent 7 vault", usd: vault, up: null, syms: [SEVEN], href: `#pool/vault/${SEVEN}` },
    ...(others?.vaults ?? []).map((x): Position => ({ id: `vault:${x.p.key}`, kind: "earning", name: `${titleOf(x.p.key)} vault`, usd: x.value, up: null, syms: [x.p.key], href: `#pool/vault/${x.p.key}` })),
  ];
}
/** A basket's move is told only when all of it is known. */
const whole = (parts: Item[]) => (parts.every((x) => x.up !== null) ? together(parts) : null);

function markOf(l: Layer, size: number): ReactNode {
  if (l.as === "more") return <span className="logo pg-n">+{l.parts!.length}</span>;
  const key = l.id.split(":").pop()!;
  if (l.as !== "kind") {
    if (key === SEVEN) return <img src="./smag7.svg" alt="" />;
    const basket = anyBasket(key);
    if (basket || l.id === MY) return <Four syms={basket?.components ?? l.syms} size={size} />;
    if (l.syms.length === 1) return <Logo sym={l.syms[0]} size={size} />;
  }
  const I = ICON[l.kind as Kind];
  return <span className="logo" style={{ color: COLOR[l.kind as Kind] }}><I size={24} strokeWidth={2.2} /></span>;
}
function colorOf(l: Layer, dark: boolean): string {
  if (l.as === "more") return COLOR.order;
  if (l.as === "kind") return deep(COLOR[l.kind as Kind]);
  const key = l.id.split(":").pop()!;
  if (key === SEVEN) return l.kind === "earning" ? "#0f7f8c" : COLOR.baskets;
  if (l.id === MY) return dark ? "#4a4f5b" : "#1e2025";
  if (anyBasket(key)) return SHELF[ORDER.indexOf(key) % SHELF.length];
  return l.syms.length === 1 ? fluid(l.syms[0], dark) : l.id === "blend" ? "#2f9fc4" : COLOR[l.kind as Kind];
}
const Stack = ({ syms, count }: { syms: string[]; count: boolean }) => <span className="pg-stack" aria-hidden>{syms.slice(0, 3).map((s) => <Logo key={s} sym={s} size={26} />)}{count && syms.length > 3 && <span className="logo pg-n">+{syms.length - 3}</span>}</span>;
const said = (up: number | null) => (up === null ? "" : `, ${pctText(up)} this week`);

/** `standing`: it was on the page already, as this device last knew it. */
export function PfGlass({ all, narrow, path, go, standing = false, pour = false }: { all: Position[]; narrow: boolean; path: string[]; go: (path: string[]) => void; standing?: boolean; /** The first time it is shown here: each layer is poured in. */ pour?: boolean }) {
  const { layers, open } = view(all, path);
  const dark = document.documentElement.dataset.theme !== "light";
  const at = open.map((x) => x.id);
  // The room for a week's move is kept only where one of them has it.
  const moves = layers.some((l) => l.up !== null);
  // Two that lie on each other are never of one colour.
  const colors: string[] = [];
  for (const l of layers) { const c = colorOf(l, dark); colors.push(c === colors[colors.length - 1] ? SHELF[(SHELF.indexOf(c) + 5) % SHELF.length] : c); }
  return (
    <div className="pg" data-few={layers.length < 3 && !open.length ? "" : undefined}>
      <Glass start={standing ? "stand" : pour ? "pour" : "rise"} label={open.length ? `In ${open[open.length - 1].name}` : "What the account holds"}
        fit={narrow ? { x: 74, mark: 40, floor: 40, f: 20, air: 22 } : { x: 160, mark: 54, floor: 46, f: 26, air: 26 }}
        layers={layers.map((l, i) => ({
          id: [...at, l.id].join("/"), share: Number(l.usd), color: colors[i], mark: markOf(l, narrow ? 40 : 54),
          name: <><b>{l.name}</b>{!narrow && (l.as === "more" || (l.as === "kind" && l.syms.length > 0)) && <Stack syms={l.syms} count={l.as === "kind"} />}</>,
          end: <><span className="gl-end">{usd7(l.usd)}</span>{!narrow && (l.up === null ? moves && <i className="pg-up none" /> : <i className={`pg-up ${l.up < 0 ? "down" : "up"}`}>{pctText(l.up)}</i>)}</>,
          label: `${l.name}: ${usd7(l.usd)}${said(l.up)}`,
          ...(l.parts?.length ? { open: () => go([...at, l.id]) } : l.href ? { href: l.href } : {}),
        }))} />
    </div>
  );
}

/** What is open, and the way back out of it; a basket's own page is beside it. */
export function PfBack({ all, path, go, made }: { all: Position[]; path: string[]; go: (path: string[]) => void; /** What the index held has made since it was bought, where that can be told. */ made?: bigint }) {
  const { open } = view(all, path);
  const last = open[open.length - 1];
  if (!last) return null;
  return (
    <span className="pg-back">
      <button type="button" onClick={() => go(open.slice(0, -1).map((x) => x.id))} aria-label={`Back from ${last.name}`}><ArrowLeft size={18} /><span className="pg-name">{last.name}</span><span>{usd7(last.usd)}</span>{last.id === SEVEN && made !== undefined && <span className={made < 0n ? "down" : "up"}>{(made < 0n ? "−" : "+") + usd7(made < 0n ? -made : made)}</span>}</button>
      {last.href && <a href={last.href} aria-label={`Trade ${last.name}`} title="Trade"><ArrowUpRight size={19} /></a>}
    </span>
  );
}
