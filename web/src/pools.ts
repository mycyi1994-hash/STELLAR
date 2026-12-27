// The liquidity pools: each token of ours against USDC, in price bins (contracts/pool). One for sMAG7
// (deployments/pool-testnet.json) and one for each basket and single stock beside it
// (deployments/pools-testnet.json). Addresses only: no network here.
import main from "../../deployments/pool-testnet.json";
import more from "../../deployments/pools-testnet.json";
import { PRODUCTS, type Product } from "./products";
import { C } from "./units";

export type BinPool = {
  /** Its page, `#pool/liquidity/<key>`: the token's page key on Trade ("MAG7" for the index). */
  key: string;
  symbol: string;
  /** The token's vault, which is the token. */
  token: string;
  pool: string;
  /** Null for sMAG7. */
  product: Product | null;
};
/** The key of sMAG7 among the baskets. */
export const MAIN_KEY = "MAG7";
export const POOLS: BinPool[] = [
  { key: MAIN_KEY, symbol: "sMAG7", token: C.vault, pool: main.pool, product: null },
  ...PRODUCTS.flatMap((p) => {
    const at = more.pools.find((x) => x.config.token_x === p.vault);
    return at ? [{ key: p.key, symbol: p.symbol, token: p.vault, pool: at.pool, product: p }] : [];
  }),
];
/** The builds of the sMAG7 pool this one replaced: an account's trades there are still its history. */
export const OLD_POOLS: string[] = ((main as { previous?: { pool: string }[] }).previous ?? []).map((p) => p.pool);
export const poolOf = (token: string): BinPool | null => POOLS.find((p) => p.token === token) ?? null;
