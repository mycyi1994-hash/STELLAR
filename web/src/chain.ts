// Reads from the Orbit7 contracts on Stellar testnet. Every number on screen comes from here.
import { contract, rpc } from "@stellar/stellar-sdk";
import deploy from "../../deployments/testnet.json";

export const DEPLOY = deploy;
export const C = deploy.contracts;
export const server = new rpc.Server(deploy.rpcUrl);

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
export type Market = { nav: NavInfo; components: Component[]; pool: Pool; fills: Fill[]; now: number };
export type Holdings = { usd: bigint; shares: bigint; lp: bigint; lpValue: bigint; order: Order | null; ready: boolean };

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const clients = new Map<string, Promise<Any>>();
/** A read-only client for one contract (simulations need no account). */
export function reader(id: string): Promise<Any> {
  if (!clients.has(id)) {
    clients.set(id, contract.Client.from({ contractId: id, networkPassphrase: deploy.passphrase, rpcUrl: deploy.rpcUrl }));
  }
  return clients.get(id)!;
}

const res = async <T,>(p: Promise<{ result: T }>): Promise<T> => (await p).result;

export async function readMarket(): Promise<Market> {
  const v = await reader(C.vault);
  const [nav, components, pool, fills] = await Promise.all([
    res<NavInfo>(v.nav_info()),
    res<Component[]>(v.components()),
    res<Pool>(v.pool()),
    res<Fill[]>(v.recent_fills()),
  ]);
  return { nav, components, pool, fills, now: Math.floor(Date.now() / 1000) };
}

export async function readHoldings(addr: string): Promise<Holdings> {
  const [v, u] = await Promise.all([reader(C.vault), reader(C.usd)]);
  const [usd, shares, lp, lpValue, order] = await Promise.all([
    res<bigint>(u.balance({ id: addr })),
    res<bigint>(v.balance({ id: addr })),
    res<bigint>(v.lp_balance({ who: addr })),
    res<bigint>(v.lp_value({ who: addr })),
    res<Order | undefined>(v.order({ user: addr })),
  ]);
  const ready = order ? await res<boolean>(v.order_ready({ user: addr })) : false;
  return { usd, shares, lp, lpValue, order: order ?? null, ready };
}

export const quoteBuy = async (usd: bigint) => res<bigint>((await reader(C.vault)).quote_buy({ usd_in: usd }));
export const quoteSell = async (shares: bigint) => res<bigint>((await reader(C.vault)).quote_sell({ shares }));

// Contract error codes: contracts/index/src/lib.rs, contracts/test-usd, contracts/sep41.
const VAULT_ERRORS: Record<number, string> = {
  4: "The market is closed.",
  5: "Prices are not confirmed yet. Try again in a minute.",
  6: "New buys are paused. Selling still works.",
  7: "Enter an amount.",
  8: "That is over the $1,000 limit per order.",
  9: "The two price sources disagree, so orders wait.",
  10: "The pool cannot take that much right now. Try less.",
  11: "The pool is short. Buys are off.",
  12: "You do not have that many pool shares.",
  15: "You already have an order waiting. Cancel it or let it fill first.",
  16: "There is no order to cancel.",
  17: "Too late to cancel: your price has arrived and it fills in a moment.",
  18: "Too many orders are waiting. Try again in a minute.",
  102: "Not enough balance.",
};

export function explainError(e: unknown): string {
  const msg = String((e as Error)?.message ?? e);
  const m = msg.match(/Error\(Contract, #(\d+)\)/);
  if (m) {
    const code = Number(m[1]);
    if (msg.includes(C.usd) && code === 1) return "You already took test dollars today.";
    return VAULT_ERRORS[code] ?? `The contract refused (error #${code}).`;
  }
  if (/NotAllowedError|AbortError|cancel/i.test(msg)) return "Cancelled.";
  return msg.split("\n")[0].slice(0, 160);
}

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
