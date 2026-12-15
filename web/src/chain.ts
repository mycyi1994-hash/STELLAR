// Reads from the Orbit7 contracts on Stellar testnet. Every number on screen comes from here.
import { Address, contract, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";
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

/* ---------- the market calendar, from the MarketClock contract ---------- */
export type MarketStatus = { state: number; stretch_open: bigint; closes_at: bigint; next_open: bigint };
/** Open stretches [start, end) between two times, walking status_at from one boundary to the next. */
export async function readSessions(from: number, to: number): Promise<[number, number][]> {
  const clock = await reader(C.clock);
  const out: [number, number][] = [];
  for (let x = from, n = 0; x < to && n < 40; n++) {
    const s = await res<MarketStatus>(clock.status_at({ t: BigInt(x) }));
    if (s.state === 0) {
      const end = Number(s.closes_at);
      out.push([Math.max(x, Number(s.stretch_open)), end]);
      x = end;
    } else {
      const next = Number(s.next_open);
      if (!next) break;
      x = next;
    }
  }
  return out;
}

/* ---------- your activity, from contract events ---------- */
export type Activity = {
  id: string;
  kind: "cash_in" | "cash_out" | "order" | "fill" | "cancel" | "refund" | "lp_add" | "lp_remove" | "send" | "receive";
  at: number;
  tx: string;
  buy?: boolean;
  /** Dollars (7 decimals): paid or received, order amount for a buy, pool deposit or withdrawal. */
  usd?: bigint;
  /** sMAG7 (7 decimals), or pool shares for lp_*. */
  shares?: bigint;
  fee?: bigint;
  nav?: bigint;
  reason?: number;
  other?: string;
};
/** `complete`: every event since the deployment is still kept, so totals over `items` are whole. */
export type ActivityLog = { items: Activity[]; complete: boolean; since: number };

// The first ledger of this deployment; events before it belong to no Orbit7 contract.
const EVENTS_FROM = (deploy as { eventsFrom?: number }).eventsFrom ?? 0;
const CHUNK = 10_000;
const sym = (s: string) => nativeToScVal(s, { type: "symbol" }).toXDR("base64");

/**
 * Everything this address did with Orbit7 that the RPC still keeps (testnet keeps about 7 days),
 * newest first. `since` is when the searched ledgers begin.
 */
export async function readActivity(addr: string): Promise<ActivityLog> {
  const health = await server.getHealth();
  const latest = health.latestLedger;
  const start = Math.max(health.oldestLedger + 1, EVENTS_FROM);
  const me = new Address(addr).toScVal().toXDR("base64");
  const filters = [
    { type: "contract" as const, contractIds: [C.vault], topics: [["*", me]] },
    { type: "contract" as const, contractIds: [C.vault], topics: [[sym("transfer"), me, "*"], [sym("transfer"), "*", me]] },
    // USDC (its Stellar Asset Contract): transfer | from | to | asset
    { type: "contract" as const, contractIds: [C.usd], topics: [[sym("transfer"), "*", me, "*"], [sym("transfer"), me, "*", "*"]] },
  ];
  const ranges: [number, number][] = [];
  for (let a = start; a <= latest; a += CHUNK) ranges.push([a, Math.min(a + CHUNK, latest + 1)]);
  const pages = await Promise.all(
    ranges.map(async ([a, b]) => {
      const evs: rpc.Api.EventResponse[] = [];
      let r = await server.getEvents({ startLedger: a, endLedger: b, filters, limit: 200 });
      evs.push(...r.events);
      while (r.events.length === 200) {
        r = await server.getEvents({ cursor: r.cursor, filters, limit: 200 });
        evs.push(...r.events.filter((e) => e.ledger < b));
      }
      return evs;
    }),
  );
  const items: Activity[] = [];
  for (const e of pages.flat()) {
    const topic = e.topic.map((t) => scValToNative(t));
    const kind = String(topic[0]);
    const v = scValToNative(e.value);
    const cid = String((e.contractId as unknown as { contractId?: () => string })?.contractId?.() ?? e.contractId);
    const base = { id: e.id, at: Math.floor(Date.parse(e.ledgerClosedAt) / 1000), tx: e.txHash };
    if (cid === C.usd) {
      // Dollars moved by an order, a fill or the pool show as those; the rest is USDC in or out.
      const from = String(topic[1]);
      const to = String(topic[2]);
      if (kind !== "transfer" || from === C.vault || to === C.vault) continue;
      const amount = BigInt((v as { amount?: bigint })?.amount ?? v);
      items.push(to === addr ? { ...base, kind: "cash_in", usd: amount, other: from } : { ...base, kind: "cash_out", usd: amount, other: to });
      continue;
    }
    switch (kind) {
      case "order":
        items.push({ ...base, kind, buy: v[0], ...(v[0] ? { usd: BigInt(v[1]) } : { shares: BigInt(v[1]) }) });
        break;
      case "fill":
        items.push({ ...base, kind, buy: v[0], usd: BigInt(v[1]), shares: BigInt(v[2]), fee: BigInt(v[3]), nav: BigInt(v[4]) });
        break;
      case "cancel":
        items.push({ ...base, kind, buy: v[0], ...(v[0] ? { usd: BigInt(v[1]) } : { shares: BigInt(v[1]) }) });
        break;
      case "refund":
        items.push({ ...base, kind, buy: v[0], ...(v[0] ? { usd: BigInt(v[1]) } : { shares: BigInt(v[1]) }), reason: Number(v[2]) });
        break;
      case "lp_add":
        items.push({ ...base, kind, usd: BigInt(v[0]), shares: BigInt(v[1]) });
        break;
      case "lp_remove":
        items.push({ ...base, kind, shares: BigInt(v[0]), usd: BigInt(v[1]) });
        break;
      case "transfer": {
        // Moves to and from the vault are the sell orders themselves; only transfers between people count.
        const from = String(topic[1]);
        const to = String(topic[2]);
        if (from === C.vault || to === C.vault) break;
        const amount = BigInt((v as { amount: bigint }).amount ?? v);
        items.push(from === addr ? { ...base, kind: "send", shares: amount, other: to } : { ...base, kind: "receive", shares: amount, other: from });
        break;
      }
    }
  }
  items.sort((a, b) => (a.id < b.id ? 1 : -1));
  const complete = health.oldestLedger < EVENTS_FROM;
  const oldestAt = Number((health as { oldestLedgerCloseTime?: string }).oldestLedgerCloseTime ?? 0);
  return { items, complete, since: complete ? Math.floor(Date.parse(deploy.deployedAt) / 1000) : oldestAt };
}

export const quoteBuy = async (usd: bigint) => res<bigint>((await reader(C.vault)).quote_buy({ usd_in: usd }));
export const quoteSell = async (shares: bigint) => res<bigint>((await reader(C.vault)).quote_sell({ shares }));

// Contract error codes: contracts/index/src/lib.rs, contracts/sep41, and the Stellar Asset Contract.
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
    if (msg.includes(C.usd) && code === 10) return "Not enough USDC.";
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
