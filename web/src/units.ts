// Contract ids, data shapes and number formatting: no Stellar SDK, so the front page can load
// them without the network code. chain.ts re-exports all of it.
import deploy from "../../deployments/testnet.json";

export const DEPLOY = deploy;
export const C = deploy.contracts;

export type NavInfo = {
  nav: bigint;
  oldest_source_time: bigint;
  oldest_check: bigint;
  max_gap_bps: number;
  stretch_open: bigint;
  live: boolean;
  blocked_by: number;
  state: number;
  next_open: bigint;
  closes_at: bigint;
  tradable: boolean;
};
export type Component = {
  symbol: string;
  units: bigint;
  price: bigint;
  check_price: bigint;
  gap_bps: number;
  value: bigint;
  weight_bps: number;
  source_time: bigint;
};
export type Pool = {
  assets: bigint;
  liability: bigint;
  lp_equity: bigint;
  supply: bigint;
  lp_supply: bigint;
  exposure_bps: bigint;
  pending_usd: bigint;
  open_orders: number;
  paused: boolean;
  last_rebalance: bigint;
};
export type Order = { buy: boolean; amount: bigint; placed_at: bigint };
export type Fill = { user: string; buy: boolean; usd: bigint; shares: bigint; nav: bigint; at: bigint };
/** USDC on the guard's dollar oracle (Reflector): 8-decimal price, its time, distance from $1. */
export type Dollar = { price: bigint; time: number; depeg_bps: number };
/** Per stock, from the guard: the source that priced it, the one that agreed (0 Coinbase, 1 Binance,
 * 2 Arbitrum, 3 none), and a bit per source that could vote. */
export type Pick = { price: number; check: number; fresh: number; /** The stock it is for. */ symbol?: string };
/** What the guard answers for the seven stocks together: 0, or the code that stops them. */
export type Verdict = { reason: number; prices: bigint[]; checks: bigint[]; gaps: number[]; max_gap_bps: number; oldest_confirmed: bigint };
export type Market = { nav: NavInfo; components: Component[]; pool: Pool; fills: Fill[]; now: number; dollar?: Dollar | null; sources?: Pick[]; verdict?: Verdict };
export type Holdings = { usd: bigint; shares: bigint; lp: bigint; lpValue: bigint; /** What this account's liquidity in the sMAG7 / USDC pool holds now: sMAG7 and dollars. */ bins?: { x: bigint; y: bigint }; order: Order | null; ready: boolean; /** Refunded, but its dollars could not be delivered: `cancel` pays them out. */ parked: boolean };

/** Where a token is lent against: a Blend pool, the token's and the dollar's places among its
 * reserves, the feed the pool asks about the token, and Blend's two factors (7 decimals). */
export type Lend = { pool: string; token: string; symbol: string; feed: string; index: number; usdcIndex: number; cFactor: number; lFactor: number;
  /** The dollar the pool lends, when it is not Blend's own test USDC: the app's dollar, which a loan then pays out as cash. */
  usdc?: string };

export const D7 = 10_000_000n;
export const P8 = 100_000_000n;

/** Fixed-point bigint to a grouped decimal string. */
export function fmt(v: bigint, decimals: number, shown = 2): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const scaled = (a * 10n ** BigInt(shown) + base / 2n) / base;
  const s = scaled.toString().padStart(shown + 1, "0");
  const int = s.slice(0, s.length - shown).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + int + (shown ? "." + s.slice(-shown) : "");
}
export const usd7 = (v: bigint, shown = 2) => "$" + fmt(v, 7, shown);

export function parse7(s: string): bigint {
  const t = s.trim().replace(/[$,]/g, "");
  if (!/^\d*\.?\d*$/.test(t) || t === "" || t === ".") return 0n;
  const [i, f = ""] = t.split(".");
  return BigInt(i || "0") * D7 + BigInt((f + "0000000").slice(0, 7));
}

export const NAMES: Record<string, string> = {
  AAPL: "Apple",
  MSFT: "Microsoft",
  NVDA: "NVIDIA",
  AMZN: "Amazon",
  META: "Meta",
  TSLA: "Tesla",
  GOOGL: "Alphabet",
};

export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractUrl = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;

/** Where account.ts keeps the saved account. Read here too, so pages without the signing code can
 * tell a returning visitor without loading it. */
export const ACCOUNT_KEYS = { fee: "orbit7.fee", kind: "orbit7.kind" } as const;
export function savedAccount(): boolean {
  try {
    return !!localStorage.getItem(ACCOUNT_KEYS.kind) && !!localStorage.getItem(ACCOUNT_KEYS.fee);
  } catch {
    return false;
  }
}
