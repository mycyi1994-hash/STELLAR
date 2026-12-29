// The products beside sMAG7: the other baskets and the seven single stocks, each a vault of its own
// (deployments/products-testnet.json). Data and arithmetic only: no network here.
import file from "../../deployments/products-testnet.json";
import blend from "../../deployments/blend-testnet.json";
import main from "../../deployments/testnet.json";
import demo from "../../deployments/demo-testnet.json";
import coins from "../../deployments/coins-testnet.json";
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
  /** One of the testnet demo's tokens: the same vault over a price our key copies from Binance, not
   * the guard's. It has no lending and no swap pool. */
  demo?: boolean;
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
type Shelved = { symbol: string; title: string; vault: string; components: string[]; guard?: string; seed?: unknown };
const shelf = (tokens: Shelved[]): Product[] => tokens.filter((p) => p.seed).map((p) => ({
  key: p.components.length === 1 ? p.components[0] : p.symbol.slice(1), symbol: p.symbol, title: p.title, vault: p.vault, navfeed: "", components: p.components, ...(p.guard ? {} : { demo: true }),
}));
/** The coins a token can follow, by ticker, in the order they are offered. */
export const COINS: string[] = coins.assets.filter((a) => !demo.assets.includes(a));
export const isCoin = (symbol: string): boolean => COINS.includes(symbol);
/** What a token follows: stocks, coins, or both. */
export const kindOf = (p: { components: string[] }): "stock" | "coin" | "mixed" => (p.components.every(isCoin) ? "coin" : p.components.some(isCoin) ? "mixed" : "stock");
/** The other shelves (tools/demo-stocks.mjs): the demo's stocks, the coins, and the baskets of them.
 * A demo token's price is our key's copy; the few that are not are on the guard over Stellar's own
 * oracles. Neither kind has lending or a swap pool. */
export const DEMO: Product[] = [...shelf(coins.tokens), ...shelf(demo.tokens)];
/** The contracts the copied prices are in, with what each is read for. */
export const DEMO_PRICES: { contract: string; assets: string[] }[] = [
  { contract: demo.prices, assets: demo.assets }, { contract: coins.prices, assets: COINS.filter((c) => DEMO.some((p) => p.key === c && p.demo)) },
];
/** The guard over Stellar's own oracles, and the coins it prices. */
export const OPEN_GUARD: { contract: string; assets: string[] } = { contract: main.open.guard, assets: COINS.filter((c) => DEMO.some((p) => p.key === c && !p.demo)) };
export const DEMO_ASSETS: string[] = [...demo.assets, ...COINS];
/** Everything a basket of one's own can hold, in the order it is offered: what a guard prices first,
 * then the largest coins, the demo's stocks and the rest. */
export const OFFERED: Product[] = (() => {
  const single = (k: string) => PRODUCTS.find((p) => p.key === k) ?? DEMO.find((p) => p.key === k);
  const guarded = [...PRODUCTS, ...DEMO].filter((p) => p.components.length === 1 && !p.demo).map((p) => p.key);
  const big = ["SOL", "BNB", "XRP"];
  const stocks = DEMO.filter((p) => p.demo && p.components.length === 1 && !COINS.includes(p.key)).map((p) => p.key);
  const rest = COINS.filter((c) => !guarded.includes(c) && !big.includes(c));
  return [...guarded, ...big, ...stocks, ...rest].flatMap((k) => single(k) ?? []);
})();
/** Where an asset trades on Binance: a coin in its own pair, a stock as its token. */
export const marketOf = (symbol: string): string => (isCoin(symbol) ? `${symbol}USDT` : `${symbol}BUSDT`);
const withSymbol = new Map([...PRODUCTS, ...DEMO].map((p) => [p.symbol, p]));
/** The product a token's symbol names; the index is none. */
export const ofSymbol = (symbol: string): Product | undefined => withSymbol.get(symbol);
/** A basket by its page's key, the demo's included: what its mark is drawn from. */
const withStocks = new Map([...BASKETS, ...DEMO.filter((p) => p.components.length > 1)].map((p) => [p.key, p]));
export const anyBasket = (key: string): Product | undefined => withStocks.get(key);
/** The router over every product's feed: the one oracle address of a lending pool. */
export const ROUTER: string = file.router;

/** The product whose page `focus` is, or null for the index's own page. */
export const demoFor = (focus: string | null | undefined): Product | null => (focus ? DEMO.find((p) => p.key === focus) ?? null : null);
export const productFor = (focus: string | null | undefined): Product | null => (focus ? PRODUCTS.find((p) => p.key === focus) ?? demoFor(focus) : null);
export const basketFor = (focus: string | null | undefined): Product | null => (focus ? BASKETS.find((p) => p.key === focus) ?? null : null);

type LendPool = { pool?: string; router?: string; reserves?: Record<string, { index: number; c_factor: number; l_factor: number }> };
/** The Blend pools that lend against the products: the one that lends the app's own dollar, and
 * before it the one that lends Blend's test USDC. */
const CASH = (blend as { cash?: LendPool }).cash;
const POOL = (blend as { products?: LendPool }).products;
const USD: string = main.contracts.usd;
/** Where `p`'s token is lent against, by a pool that asks the router: the app's dollar where that
 * pool is deployed (the loan is then cash in the account), else Blend's test USDC. */
export function lendFor(p: Product): Lend | null {
  for (const [from, dollar] of [[CASH, USD], [POOL, blend.blend.USDC]] as const) {
    const mine = from?.reserves?.[p.vault];
    const usdc = from?.reserves?.[dollar];
    if (!from?.pool || !from.router || !mine || !usdc) continue;
    return { pool: from.pool, token: p.vault, symbol: p.symbol, feed: from.router, index: mine.index, usdcIndex: usdc.index, cFactor: mine.c_factor, lFactor: usdc.l_factor,
      ...(dollar === USD ? { usdc: USD } : {}) };
  }
  return null;
}

export { basketSeries } from "./basket";
