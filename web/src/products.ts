// The products beside sMAG7: two baskets and the seven single stocks, each a vault of its own
// (deployments/products-testnet.json). Data and arithmetic only: no network here.
import file from "../../deployments/products-testnet.json";
import blend from "../../deployments/blend-testnet.json";
import type { Lend } from "./units";

export type Product = {
  /** The page it lives on, `#market/<key>`: the stock's ticker, or the basket's symbol without its "s". */
  key: string;
  /** The token: sAAPL, sCLOUD3. */
  symbol: string;
  title: string;
  vault: string;
  navfeed: string;
  components: string[];
};

export const PRODUCTS: Product[] = file.products.map((p) => ({
  key: p.components.length === 1 ? p.components[0] : p.symbol.slice(1),
  symbol: p.symbol,
  title: p.title,
  vault: p.vault,
  navfeed: p.navfeed,
  components: p.components,
}));
export const BASKETS = PRODUCTS.filter((p) => p.components.length > 1);
/** The router over every product's feed: the one oracle address of a lending pool. */
export const ROUTER: string = file.router;

/** The product whose page `focus` is, or null for the index's own page. */
export const productFor = (focus: string | null | undefined): Product | null => (focus ? PRODUCTS.find((p) => p.key === focus) ?? null : null);
export const basketFor = (focus: string | null | undefined): Product | null => (focus ? BASKETS.find((p) => p.key === focus) ?? null : null);

/** The Blend pool that lends against the products, or null while there is none. */
const POOL = (blend as { products?: { pool?: string; router?: string; reserves?: Record<string, { index: number; c_factor: number; l_factor: number }> } }).products;
/** Where `p`'s token is lent against: the products' pool, which asks the router. */
export function lendFor(p: Product): Lend | null {
  const mine = POOL?.reserves?.[p.vault];
  const usdc = POOL?.reserves?.[blend.blend.USDC];
  if (!POOL?.pool || !POOL.router || !mine || !usdc) return null;
  return { pool: POOL.pool, token: p.vault, symbol: p.symbol, feed: POOL.router, index: mine.index, usdcIndex: usdc.index, cFactor: mine.c_factor, lFactor: usdc.l_factor };
}

export { basketSeries } from "./basket";
