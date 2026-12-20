// Reads from the Orbit7 contracts on Stellar testnet. Every number on screen comes from here.
import { Address, SorobanDataBuilder, Transaction, TransactionBuilder, contract, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import deploy from "../../deployments/testnet.json";
import blend from "../../deployments/blend-testnet.json";
import specs from "./specs.json";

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
/** USDC on the guard's dollar oracle (Reflector): 8-decimal price, its time, distance from $1. */
export type Dollar = { price: bigint; time: number; depeg_bps: number };
/** Per stock, from the guard: the source that priced it, the one that agreed (0 Coinbase, 1 Binance,
 * 2 Arbitrum, 3 none), and a bit per source that was live. */
export type Pick = { price: number; check: number; fresh: number };
export type Market = { nav: NavInfo; components: Component[]; pool: Pool; fills: Fill[]; now: number; dollar?: Dollar | null; sources?: Pick[] };
export type Holdings = { usd: bigint; shares: bigint; lp: bigint; lpValue: bigint; order: Order | null; ready: boolean };

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const clients = new Map<string, Promise<Any>>();
/** A read-only client for one contract (simulations need no account). */
export function reader(id: string): Promise<Any> {
  if (!clients.has(id)) {
    // Deployed contracts ship their interface in specs.json (tools/specs.mjs), so the first read is
    // one simulation. Any other id (a Studio vault, a launched index) loads its interface from the chain.
    const spec = (specs as Record<string, string[]>)[id];
    const opts = { contractId: id, networkPassphrase: deploy.passphrase, rpcUrl: deploy.rpcUrl };
    if (spec) {
      clients.set(id, Promise.resolve(new contract.Client(new contract.Spec(spec), opts)));
      return clients.get(id)!;
    }
    clients.set(id, contract.Client.from(opts).catch((error) => {
      clients.delete(id);
      throw error;
    }));
  }
  return clients.get(id)!;
}

const res = async <T,>(p: Promise<{ result: T }>): Promise<T> => (await p).result;

async function readSources(assets: string[]): Promise<Pick[] | undefined> {
  try {
    return await res<Pick[]>((await reader(C.guard)).sources({ assets }));
  } catch {
    return undefined;
  }
}

export async function readMarket(vault = C.vault): Promise<Market> {
  // The guard's client loads alongside the vault's, so the dollar and source reads start at once.
  // The main vault's stocks are known from the deployment, so the dollar and source reads run in the
  // same round as the vault's. The vault already enforces the dollar check; these reads only show it,
  // so a failure hides them.
  const main = vault === C.vault;
  const extra = main
    ? Promise.all([readDollar(), readSources(deploy.config.components)])
    : Promise.resolve([null, undefined] as const);
  const v = await reader(vault);
  const [nav, components, pool, fills] = await Promise.all([
    res<NavInfo>(v.nav_info()),
    res<Component[]>(v.components()),
    res<Pool>(v.pool()),
    res<Fill[]>(v.recent_fills()),
  ]);
  const [dollar, sources] = await extra;
  return { nav, components, pool, fills, now: Math.floor(Date.now() / 1000), dollar, sources };
}

/** The three reads Home shows (price, weights, pool), without fills, dollar or sources. */
export async function readNav(vault = C.vault): Promise<Market> {
  const v = await reader(vault);
  const [nav, components, pool] = await Promise.all([
    res<NavInfo>(v.nav_info()),
    res<Component[]>(v.components()),
    res<Pool>(v.pool()),
  ]);
  return { nav, components, pool, fills: [], now: Math.floor(Date.now() / 1000), dollar: null, sources: undefined };
}

async function readDollar(): Promise<Dollar | null> {
  try {
    const d = await res<{ price: bigint; time: bigint; depeg_bps: number } | undefined>((await reader(C.guard)).dollar());
    return d ? { price: BigInt(d.price), time: Number(d.time), depeg_bps: Number(d.depeg_bps) } : null;
  } catch {
    return null;
  }
}

export async function readHoldings(addr: string, vault = C.vault): Promise<Holdings> {
  const [v, u] = await Promise.all([reader(vault), reader(C.usd)]);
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

/* ---------- resource margin ---------- */
// A transaction carries the resources its simulation measured. When many people trade at once the
// vault's order queue changes between simulation and inclusion, and a transaction sized to the
// exact simulation fails with RESOURCE_LIMIT_EXCEEDED (found by the stress test, tools/stress.mjs).
// So every transaction the app sends gets a margin; unused resource fee is refunded.
export function padData(d: xdr.SorobanTransactionData): xdr.SorobanTransactionData {
  const b = new SorobanDataBuilder(d);
  const x = b.build() as unknown as { resources: { instructions: number; diskReadBytes: number; writeBytes: number }; resourceFee: bigint };
  b.setResources(
    Math.ceil(Number(x.resources.instructions) * 1.25),
    Math.ceil(Number(x.resources.diskReadBytes) * 1.2) + 1000,
    Math.ceil(Number(x.resources.writeBytes) * 1.2) + 1000,
  );
  b.setResourceFee(String((BigInt(x.resourceFee) * 3n) / 2n));
  return b.build();
}

/** The same transaction with a resource margin (unsigned envelope; signed auth entries are kept). */
export function padTx(tx: Transaction): Transaction {
  const env = tx.toEnvelope() as unknown as { type: string; value: { tx: { ext: { type: string; value: xdr.SorobanTransactionData } } } };
  const ext = env.value?.tx?.ext;
  if (env.type !== "envelopeTypeTx" || ext?.type !== "sorobanData") return tx;
  return TransactionBuilder.cloneFrom(tx, { sorobanData: padData(ext.value) }).build();
}

/** Give an assembled contract call a resource margin before it is signed and sent. */
export function padAssembled<T>(tx: T): T {
  const t = tx as unknown as { simulationData: unknown; simulationTransactionData?: xdr.SorobanTransactionData };
  void t.simulationData; // simulates if needed and caches the transaction data
  if (t.simulationTransactionData) t.simulationTransactionData = padData(t.simulationTransactionData);
  return tx;
}

/* ---------- borrowing on Blend against sMAG7 ---------- */
/** The Blend pool that lends Blend's testnet USDC against sMAG7, priced by NavFeed. */
export const BLEND = {
  pool: blend.pool,
  usdc: blend.blend.USDC,
  navfeed: blend.navfeed,
  /** sMAG7 counts at c_factor of its value; USDC debt at 1 / l_factor. */
  cFactor: blend.reserves[C.vault as keyof typeof blend.reserves].c_factor,
  lFactor: blend.reserves[blend.blend.USDC as keyof typeof blend.reserves].l_factor,
};
const R12 = 1_000_000_000_000n;
export type Loan = {
  /** sMAG7 posted as collateral. */
  collateral: bigint;
  /** Blend USDC owed, interest included. */
  debt: bigint;
  /** Blend USDC in the wallet. */
  cash: bigint;
  /** NavFeed's sMAG7 price (8 decimals), or null while PriceGuard refuses: then Blend lends nothing. */
  price: bigint | null;
  /** The most that can be owed against the collateral now (Blend's own health limit). */
  limit: bigint;
};
const pairs = (m: unknown): Map<number, bigint> => new Map((m as [number, bigint][]) ?? []);

export async function readLoan(addr: string): Promise<Loan> {
  const [pool, feed, usdc] = await Promise.all([reader(BLEND.pool), reader(BLEND.navfeed), reader(BLEND.usdc)]);
  type Reserve = { data: { b_rate: bigint; d_rate: bigint } };
  const [pos, rv, ru, pd, cash] = await Promise.all([
    res<{ collateral: unknown; liabilities: unknown }>(pool.get_positions({ address: addr })),
    res<Reserve>(pool.get_reserve({ asset: C.vault })),
    res<Reserve>(pool.get_reserve({ asset: BLEND.usdc })),
    res<{ price: bigint } | undefined>(feed.lastprice({ asset: { tag: "Stellar", values: [C.vault] } })),
    // A key account without a Blend USDC trustline cannot hold it: the token contract refuses the read.
    res<bigint>(usdc.balance({ id: addr })).catch(() => 0n),
  ]);
  const collateral = ((pairs(pos.collateral).get(0) ?? 0n) * rv.data.b_rate) / R12;
  const d = pairs(pos.liabilities).get(1) ?? 0n;
  const debt = (d * ru.data.d_rate + R12 - 1n) / R12;
  const price = pd?.price ?? null;
  const limit = price === null ? 0n : (((collateral * price) / P8) * BigInt(BLEND.cFactor) * BigInt(BLEND.lFactor)) / 100_000_000_000_000n;
  return { collateral, debt, cash, price, limit };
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
  kind: "cash_in" | "cash_out" | "order" | "fill" | "cancel" | "refund" | "lp_add" | "lp_remove" | "send" | "receive" | "post" | "unpost";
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
  const seen = new Set<string>();
  for (const e of pages.flat()) {
    // Neighbouring ledger windows can both return the event on their boundary.
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const topic = e.topic.map((t) => scValToNative(t));
    const kind = String(topic[0]);
    const v = scValToNative(e.value);
    const cid = String((e.contractId as unknown as { contractId?: () => string })?.contractId?.() ?? e.contractId);
    const base = { id: e.id, at: Math.floor(Date.parse(e.ledgerClosedAt) / 1000), tx: e.txHash };
    if (cid === C.usd) {
      // Dollars moved by an order, a fill or the pool show as those; the rest is USDC in or out.
      const from = String(topic[1]);
      const to = String(topic[2]);
      // A path payment also emits a self-transfer; it is not money in or out.
      if (kind !== "transfer" || from === to || from === C.vault || to === C.vault) continue;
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
        items.push({ ...base, kind, usd: BigInt(v[0]), shares: BigInt(v[1]), fee: BigInt(v[2] ?? 0) });
        break;
      case "lp_remove":
        items.push({ ...base, kind, shares: BigInt(v[0]), usd: BigInt(v[1]), fee: BigInt(v[2] ?? 0) });
        break;
      case "transfer": {
        // Moves to and from the vault are the sell orders themselves; only transfers between people count.
        const from = String(topic[1]);
        const to = String(topic[2]);
        if (from === C.vault || to === C.vault) break;
        const amount = BigInt((v as { amount: bigint }).amount ?? v);
        // Collateral posted on Blend and taken back.
        if (to === BLEND.pool) items.push({ ...base, kind: "post", shares: amount, other: to });
        else if (from === BLEND.pool) items.push({ ...base, kind: "unpost", shares: amount, other: from });
        else items.push(from === addr ? { ...base, kind: "send", shares: amount, other: to } : { ...base, kind: "receive", shares: amount, other: from });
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
  9: "No two price sources agree, so orders wait.",
  10: "The pool cannot take that much right now. Try less.",
  11: "The pool is short. Buys are off.",
  12: "You do not have that many pool shares.",
  15: "You already have an order waiting. Cancel it or let it fill first.",
  16: "There is no order to cancel.",
  17: "Too late to cancel: your price has arrived and it fills in a moment.",
  18: "Too many orders are waiting. Try again in a minute.",
  19: "USDC is more than 2% off $1 on Reflector, so orders wait.",
  20: "A price relay changed hands, so every price is stopped.",
  90: "That amount is too large to compute. Try less.",
  102: "Not enough balance.",
};
/** Blend pool errors (blend-contracts-v2 pool/src/errors.rs). */
const BLEND_ERRORS: Record<number, string> = {
  1205: "That is more than your sMAG7 can back.",
  1206: "Blend is paused.",
  1207: "Blend has no more USDC to lend right now.",
  1210: "Blend has no live sMAG7 price right now.",
  1220: "Blend is full for sMAG7.",
};

/** Studio contracts number their errors on their own; these apply only where the caller says so. */
const AREA_ERRORS: Record<"factory" | "backing", Record<number, string>> = {
  factory: {
    201: "That basket is not valid.",
    202: "That ticker or seed is not valid.",
    203: "That ticker is already taken.",
    204: "The factory is not set up.",
    90: "That amount is too large to compute. Try less.",
  },
  backing: {
    1: "That basket is not valid.",
    2: "Enter a whole number of lots.",
    3: "That amount is too large to compute. Try less.",
    4: "The reserve is short for that redemption.",
    5: "A transfer did not arrive in full.",
  },
};

export function explainError(e: unknown, area?: keyof typeof AREA_ERRORS): string {
  const msg = String((e as Error)?.message ?? e);
  const m = msg.match(/Error\(Contract, #(\d+)\)/);
  if (m) {
    const code = Number(m[1]);
    if (msg.includes(C.usd) && code === 10) return "Not enough USDC.";
    // Stellar asset contract: the account has no trustline for that asset.
    if (code === 13 && /trustline/i.test(msg)) return "This account cannot hold that asset yet.";
    if (area) return AREA_ERRORS[area][code] ?? `The contract refused (error #${code}).`;
    if (BLEND_ERRORS[code]) return BLEND_ERRORS[code];
    return VAULT_ERRORS[code] ?? `The contract refused (error #${code}).`;
  }
  if (/NotAllowedError|AbortError|cancel/i.test(msg)) return "Cancelled.";
  // A dropped connection never shows the browser's own text.
  if (/Failed to fetch|NetworkError|Load failed|ERR_|timed? ?out|Network request failed|ECONN|socket/i.test(msg))
    return "Testnet unreachable.";
  // NavFeed answered "no price" (PriceGuard refused) and Blend stopped rather than guess.
  if (msg.includes(BLEND.navfeed) || /UnreachableCodeReached/.test(msg)) return "Blend has no live sMAG7 price right now.";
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
