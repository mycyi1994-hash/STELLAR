// Reads from the Orbit7 contracts on Stellar testnet. Every number on screen comes from here.
import { Address, SorobanDataBuilder, Transaction, TransactionBuilder, contract, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import deploy from "../../deployments/testnet.json";
import blend from "../../deployments/blend-testnet.json";
import { OLD_POOLS, POOLS, poolOf } from "./pools";
import { DEMO, PRODUCTS } from "./products";
import specs from "./specs.json";
import { patient, value } from "./retry";
import { BID, offer, tooDear } from "./fee";
import { CHUNK_BYTES, besideBins } from "./beside";

export * from "./units";
import { C, D7, P8, type Lend, type Component, type Dollar, type Fill, type Holdings, type Market, type NavInfo, type Order, type Pick, type Pool, type Verdict } from "./units";
export const server = new rpc.Server(deploy.rpcUrl);
// Our contract clients, the ones that read and the ones that sign, all use this one server, so one
// rule covers them. The passkey kit makes a server of its own, given the same rule where the kit is
// made (account.ts).
server.httpClient.interceptors.response.use(...patient((config) => server.httpClient.defaults.adapter!(config as never)));


/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const clients = new Map<string, Promise<Any>>();
/** A read-only client for one contract (simulations need no account). */
export function reader(id: string): Promise<Any> {
  if (!clients.has(id)) {
    // Deployed contracts ship their interface in specs.json (tools/specs.mjs), so the first read is
    // one simulation. Any other id loads its interface from the chain.
    // The demo's vaults run the same code as sMAG7's, with a name of their own.
    const kept = specs as Record<string, string[] | string>, own = kept[DEMO.some((p) => p.vault === id) ? PRODUCTS[0].vault : id];
    // The same code as another contract's: the interface is kept under that one.
    const spec = typeof own === "string" ? (kept[own] as string[]) : own;
    const opts = { contractId: id, networkPassphrase: deploy.passphrase, rpcUrl: deploy.rpcUrl, server };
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

const res = async <T,>(p: Promise<{ result: T }>): Promise<T> => value((await p).result);

async function readGuard(assets: string[]): Promise<[Verdict, Pick[]] | []> {
  try {
    const [verdict, picks] = await res<[Verdict, Pick[]]>((await reader(C.guard)).verdict_and_sources({ assets }));
    return [verdict, picks.map((p, i) => ({ ...p, symbol: assets[i] }))];
  } catch {
    return [];
  }
}

export async function readMarket(vault = C.vault): Promise<Market> {
  // The guard's client loads alongside the vault's, so the dollar and source reads start at once.
  // The main vault's stocks are known from the deployment, so the dollar and source reads run in the
  // same round as the vault's. The vault already enforces the dollar check; these reads only show it,
  // so a failure hides them.
  const main = vault === C.vault;
  const extra = main
    ? Promise.all([readDollar(), readGuard(deploy.config.components)])
    : Promise.resolve([null, [] as [Verdict, Pick[]] | []] as const);
  const v = await reader(vault);
  const [nav, components, pool, fills] = await Promise.all([
    res<NavInfo>(v.nav_info()),
    res<Component[]>(v.components()),
    res<Pool>(v.pool()),
    res<Fill[]>(v.recent_fills()),
  ]);
  const [dollar, [verdict, sources]] = await extra;
  return { nav, components, pool, fills, now: Math.floor(Date.now() / 1000), dollar, sources, verdict };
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
  const [usd, shares, lp, lpValue, order, bins] = await Promise.all([
    // An account with no USDC trustline has no dollars: the asset contract answers with its error 13.
    res<bigint>(u.balance({ id: addr })).catch((e) => {
      if (/Error\(Contract, #13\)/.test(String((e as Error)?.message ?? e))) return 0n;
      throw e;
    }),
    res<bigint>(v.balance({ id: addr })),
    res<bigint>(v.lp_balance({ who: addr })),
    res<bigint>(v.lp_value({ who: addr })),
    res<Order | undefined>(v.order({ user: addr })),
    // Liquidity in the token's pool; a read that fails leaves it out rather than hold up the rest.
    binHoldings(addr, vault).catch(() => undefined),
  ]);
  // An order outside the queue is a refund whose dollars could not be delivered; `cancel` pays it out.
  const [ready, queue] = order
    ? await Promise.all([res<boolean>(v.order_ready({ user: addr })), res<string[]>(v.queue())])
    : [false, []];
  return { usd, shares, lp, lpValue, bins, order: order ?? null, ready, parked: !!order && !queue.includes(addr) };
}

/** What `addr` has in the pool of `token`: its tokens and its dollars. Undefined where there is no pool. */
export async function binHoldings(addr: string, token: string): Promise<{ x: bigint; y: bigint } | undefined> {
  const at = poolOf(token);
  if (!at) return undefined;
  const held = await res<{ x: bigint; y: bigint }[]>((await reader(at.pool)).position({ user: addr }));
  return held.reduce((a, b) => ({ x: a.x + b.x, y: a.y + b.y }), { x: 0n, y: 0n });
}

/* ---------- resource margin ---------- */
// A transaction carries the resources its simulation measured. When many people trade at once the
// vault's order queue changes between simulation and inclusion, and a transaction sized to the
// exact simulation fails with RESOURCE_LIMIT_EXCEEDED (seen under load on testnet).
// So every transaction the app sends gets a margin; unused resource fee is refunded.
export function padData(d: xdr.SorobanTransactionData): xdr.SorobanTransactionData {
  const b = new SorobanDataBuilder(d);
  const x = b.build() as unknown as { resources: { instructions: number; diskReadBytes: number; writeBytes: number }; resourceFee: bigint };
  const beside = besideBins(b.getReadWrite());
  b.appendFootprint([], beside);
  b.setResources(
    Math.ceil(Number(x.resources.instructions) * 1.25),
    Math.ceil(Number(x.resources.diskReadBytes) * 1.2) + 1000,
    Math.ceil(Number(x.resources.writeBytes) * 1.2) + 1000 + CHUNK_BYTES * beside.length,
  );
  b.setResourceFee(String(offer(BigInt(x.resourceFee))));
  return b.build();
}

/** The same transaction with a resource margin and our bid to be included (unsigned envelope; signed auth entries are kept). */
export function padTx(tx: Transaction): Transaction {
  const env = tx.toEnvelope() as unknown as { type: string; value: { tx: { ext: { type: string; value: xdr.SorobanTransactionData } } } };
  const ext = env.value?.tx?.ext;
  if (env.type !== "envelopeTypeTx" || ext?.type !== "sorobanData") return tx;
  return TransactionBuilder.cloneFrom(tx, { fee: BID, sorobanData: padData(ext.value) }).build();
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
  /** The test stock token the pool also takes: ours, backed by nothing. */
  stock: blend.stock as { token: string; ticker: string },
  /** sMAG7 counts at c_factor of its value; USDC debt at 1 / l_factor. Nothing is lent on it while the
   *  recorded pool still belongs to an earlier vault, between a redeploy and `node tools/blend.mjs`. */
  cFactor: (blend.reserves as Record<string, { c_factor: number } | undefined>)[C.vault]?.c_factor ?? 0,
  lFactor: blend.reserves[blend.blend.USDC as keyof typeof blend.reserves].l_factor,
};
/** sMAG7 on its own Blend pool. */
export const MAIN_LEND: Lend = { pool: BLEND.pool, token: C.vault, symbol: "sMAG7", feed: BLEND.navfeed, index: 0, usdcIndex: 1, cFactor: BLEND.cFactor, lFactor: BLEND.lFactor };
type LendPool = { pool?: string; router?: string; reserves?: Record<string, { index: number; c_factor: number; l_factor: number }> };
const cashPool = (blend as { cash?: LendPool }).cash;
/** sMAG7 on the pool that lends the app's own dollar: what is borrowed there is cash in the account.
 *  Null while there is no such pool. */
export const CASH_LEND: Lend | null = cashPool?.pool && cashPool.router && cashPool.reserves?.[C.vault] && cashPool.reserves[C.usd]
  ? { pool: cashPool.pool, token: C.vault, symbol: "sMAG7", feed: cashPool.router, index: cashPool.reserves[C.vault].index, usdcIndex: cashPool.reserves[C.usd].index,
      cFactor: cashPool.reserves[C.vault].c_factor, lFactor: cashPool.reserves[C.usd].l_factor, usdc: C.usd }
  : null;
/** The pools sMAG7 is posted to: a transfer to one is a posting, from one a return. */
const LEND_POOLS: string[] = [BLEND.pool, ...(cashPool?.pool ? [cashPool.pool] : [])];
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
  /** The most that can be owed now against everything the account has posted on this pool (Blend's
   *  own health limit): this token and any other. */
  limit: bigint;
  /** What else is posted on the same pool, in dollars (7 decimals) at the pool's prices: a pool has
   *  one debt, backed by all of it. */
  others: bigint;
  /** How many of those other tokens the pool has no price for now. They are not in `others` or in
   *  `limit`, and the pool prices everything posted before it lends or gives collateral back: with
   *  one of them it does neither while anything is owed. */
  unpriced: number;
};
const pairs = (m: unknown): Map<number, bigint> => new Map((m as [number, bigint][]) ?? []);

export async function readLoan(addr: string, lend: Lend = MAIN_LEND): Promise<Loan> {
  const dollar = lend.usdc ?? BLEND.usdc;
  const [pool, feed, usdc] = await Promise.all([reader(lend.pool), reader(lend.feed), reader(dollar)]);
  type Reserve = { config: { c_factor: number }; data: { b_rate: bigint; d_rate: bigint } };
  const [pos, rv, ru, pd, cash] = await Promise.all([
    res<{ collateral: unknown; liabilities: unknown }>(pool.get_positions({ address: addr })),
    res<Reserve>(pool.get_reserve({ asset: lend.token })),
    res<Reserve>(pool.get_reserve({ asset: dollar })),
    res<{ price: bigint } | undefined>(feed.lastprice({ asset: { tag: "Stellar", values: [lend.token] } })),
    // A key account without a Blend USDC trustline cannot hold it: the token contract refuses the read.
    res<bigint>(usdc.balance({ id: addr })).catch(() => 0n),
  ]);
  const collateral = ((pairs(pos.collateral).get(lend.index) ?? 0n) * rv.data.b_rate) / R12;
  const d = pairs(pos.liabilities).get(lend.usdcIndex) ?? 0n;
  const debt = (d * ru.data.d_rate + R12 - 1n) / R12;
  const price = pd?.price ?? null;
  let limit = price === null ? 0n : (((collateral * price) / P8) * BigInt(lend.cFactor) * BigInt(lend.lFactor)) / 100_000_000_000_000n;
  // Other tokens posted on the same pool back the same debt: each at the pool's own price and factor.
  let others = 0n;
  let unpriced = 0;
  const rest = [...pairs(pos.collateral)].filter(([i, n]) => i !== lend.index && n > 0n);
  if (rest.length) {
    const list = await res<string[]>(pool.get_reserve_list());
    await Promise.all(rest.map(async ([i, n]) => {
      const asset = list[i];
      if (!asset) return;
      const [r, p] = await Promise.all([
        res<Reserve>(pool.get_reserve({ asset })),
        res<{ price: bigint } | undefined>(feed.lastprice({ asset: { tag: "Stellar", values: [asset] } })),
      ]);
      if (!p) {
        unpriced += 1;
        return;
      }
      const value = (((n * r.data.b_rate) / R12) * p.price) / P8;
      others += value;
      limit += (value * BigInt(r.config.c_factor) * BigInt(lend.lFactor)) / 100_000_000_000_000n;
    }));
  }
  return { collateral, debt, cash, price, limit, others, unpriced };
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
  kind: "cash_in" | "cash_out" | "lend_in" | "lend_out" | "order" | "fill" | "cancel" | "refund" | "lp_add" | "lp_remove" | "send" | "receive" | "post" | "unpost" | "swap" | "bin_add" | "bin_remove";
  at: number;
  tx: string;
  buy?: boolean;
  /** Dollars (7 decimals): paid or received, order amount for a buy, pool deposit or withdrawal. */
  usd?: bigint;
  /** sMAG7 (7 decimals), or pool units for lp_*. */
  shares?: bigint;
  fee?: bigint;
  nav?: bigint;
  reason?: number;
  other?: string;
  /** The token traded, when it is not sMAG7: a basket's or a single stock's. */
  token?: string;
  /** The liquidity pool it happened in (bin_add, bin_remove). */
  pool?: string;
};
/** `complete`: every event since the deployment is still kept, so totals over `items` are whole. */
export type ActivityLog = { items: Activity[]; complete: boolean; since: number };

// The first ledger of this deployment; events before it belong to no Orbit7 contract.
const EVENTS_FROM = (deploy as { eventsFrom?: number }).eventsFrom ?? 0;
const CHUNK = 10_000;
const sym = (s: string) => nativeToScVal(s, { type: "symbol" }).toXDR("base64");

/** A swap in one of the pools: its dollars and tokens, and what the bins kept of it in dollars (7 decimals). */
export type Swap = { id: string; pool: string; at: number; tx: string; buy: boolean; usd: bigint; shares: bigint; fee: bigint };
/** Every swap in every pool over the last day, newest first. */
export async function readSwaps(seconds = 86_400): Promise<Swap[]> {
  const { latestLedger, oldestLedger } = await server.getHealth();
  const since = Math.floor(Date.now() / 1000) - seconds;
  // A ledger closes about every five seconds; some to spare, and the time decides.
  const start = Math.max(oldestLedger + 1, latestLedger - Math.ceil(seconds / 4.8));
  const ids = POOLS.map((p) => p.pool);
  // A filter takes five contracts, a request five filters.
  const filters = Array.from({ length: Math.ceil(ids.length / 5) }, (_, i) => ({ type: "contract" as const, contractIds: ids.slice(i * 5, i * 5 + 5), topics: [[sym("swapped"), "*"]] }));
  const all: Swap[] = [];
  const seen = new Set<string>();
  for (let a = start; a <= latestLedger; a += CHUNK) {
    let r = await server.getEvents({ startLedger: a, endLedger: Math.min(a + CHUNK, latestLedger + 1), filters, limit: 200 });
    for (;;) {
      for (const e of r.events) {
        const at = Math.floor(Date.parse(e.ledgerClosedAt) / 1000);
        if (seen.has(e.id) || at < since) continue;
        seen.add(e.id);
        const d = scValToNative(e.value) as { buy: boolean; amount_in: bigint; out: bigint; fee: bigint };
        // The fee is taken from what came in; a sale's is sMAG7, worth what the rest of it was sold for.
        const net = d.amount_in - d.fee;
        all.push({ id: e.id, pool: contractOf(e), at, tx: e.txHash, buy: d.buy, usd: d.buy ? d.amount_in : d.out, shares: d.buy ? d.out : d.amount_in, fee: d.buy ? d.fee : net > 0n ? (d.fee * d.out) / net : 0n });
      }
      if (r.events.length < 200) break;
      r = await server.getEvents({ cursor: r.cursor, filters, limit: 200 });
    }
  }
  return all.sort((a, b) => b.at - a.at);
}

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
    // The sMAG7 / USDC pool: swapped | added | removed, each with the user as its second topic
    { type: "contract" as const, contractIds: [BINPOOL, ...OLD_POOLS], topics: [["*", me]] },
  ];
  // The vaults of the baskets and single stocks, their orders and fills, and those tokens' pools, in a
  // request of their own (a request takes five filters, a filter five contracts).
  const others = new Map([...PRODUCTS, ...DEMO].map((p) => [p.vault, p.symbol]));
  const ids = [...PRODUCTS.map((p) => p.vault), ...POOLS.filter((p) => p.pool !== BINPOOL).map((p) => p.pool)];
  const more = Array.from({ length: Math.ceil(ids.length / 5) }, (_, i) => ({ type: "contract" as const, contractIds: ids.slice(i * 5, i * 5 + 5), topics: [["*", me]] }));
  // The demo's forty vaults are too many to name: their orders are found by what happened and to whom.
  const demo = [{ type: "contract" as const, topics: ["order", "fill", "cancel", "refund"].map((k) => [sym(k), me]) }];
  const ranges: [number, number][] = [];
  for (let a = start; a <= latest; a += CHUNK) ranges.push([a, Math.min(a + CHUNK, latest + 1)]);
  const pull = async (f: rpc.Api.EventFilter[], [a, b]: [number, number]) => {
    const evs: rpc.Api.EventResponse[] = [];
    let r = await server.getEvents({ startLedger: a, endLedger: b, filters: f, limit: 200 });
    evs.push(...r.events);
    while (r.events.length === 200) {
      r = await server.getEvents({ cursor: r.cursor, filters: f, limit: 200 });
      evs.push(...r.events.filter((e) => e.ledger < b));
    }
    return evs;
  };
  const pages = await Promise.all(ranges.flatMap((range) => [pull(filters, range), ...(more.length ? [pull(more, range)] : []), pull(demo, range)]));
  const items: Activity[] = [];
  const seen = new Set<string>();
  for (const e of pages.flat()) {
    // Neighbouring ledger windows can both return the event on their boundary.
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const topic = e.topic.map((t) => scValToNative(t));
    const kind = String(topic[0]);
    const v = scValToNative(e.value);
    const cid = contractOf(e);
    const token = others.get(cid) ?? POOLS.find((p) => p.pool === cid && p.product)?.symbol;
    // An order with some other contract that also calls it one.
    if (cid !== C.vault && cid !== C.usd && !token && !BINPOOLS.includes(cid)) continue;
    const base = { id: e.id, at: Math.floor(Date.parse(e.ledgerClosedAt) / 1000), tx: e.txHash, ...(token ? { token } : {}) };
    // Of another vault, only the trades are shown: its pool is not one this app deposits into.
    if (others.has(cid) && !["order", "fill", "cancel", "refund"].includes(kind)) continue;
    if (BINPOOLS.includes(cid)) {
      // One line for the swap or the liquidity; the token transfers under it are skipped below.
      const d = v as { buy?: boolean; amount_in?: bigint; out?: bigint; fee?: bigint; x?: bigint; y?: bigint };
      if (kind === "swapped") items.push({ ...base, kind: "swap", buy: !!d.buy, usd: BigInt(d.buy ? d.amount_in! : d.out!), shares: BigInt(d.buy ? d.out! : d.amount_in!) });
      else if (kind === "added" || kind === "removed") items.push({ ...base, kind: kind === "added" ? "bin_add" : "bin_remove", pool: cid, shares: BigInt(d.x ?? 0n), usd: BigInt(d.y ?? 0n) });
      continue;
    }
    if (cid === C.usd) {
      // Dollars moved by an order, a fill or the pool show as those; the rest is USDC in or out.
      const from = String(topic[1]);
      const to = String(topic[2]);
      // A path payment also emits a self-transfer; it is not money in or out.
      if (kind !== "transfer" || from === to || from === C.vault || to === C.vault || BINPOOLS.includes(from) || BINPOOLS.includes(to) || others.has(from) || others.has(to)) continue;
      const amount = BigInt((v as { amount?: bigint })?.amount ?? v);
      // Dollars to and from the lending pool: supplied or repaid, and lent or withdrawn.
      if (cashPool?.pool && (from === cashPool.pool || to === cashPool.pool)) items.push({ ...base, kind: to === addr ? "lend_in" : "lend_out", usd: amount, other: cashPool.pool });
      else items.push(to === addr ? { ...base, kind: "cash_in", usd: amount, other: from } : { ...base, kind: "cash_out", usd: amount, other: to });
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
        if (from === C.vault || to === C.vault || BINPOOLS.includes(from) || BINPOOLS.includes(to)) break;
        const amount = BigInt((v as { amount: bigint }).amount ?? v);
        // Collateral posted on Blend and taken back.
        if (LEND_POOLS.includes(to)) items.push({ ...base, kind: "post", shares: amount, other: to });
        else if (LEND_POOLS.includes(from)) items.push({ ...base, kind: "unpost", shares: amount, other: from });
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

/** The sMAG7 / USDC pool, and every pool there is or was: liquidity in price bins, trades at once. */
const BINPOOL = POOLS[0].pool;
const BINPOOLS: string[] = [...POOLS.map((p) => p.pool), ...OLD_POOLS];
/** The contract an event came from. */
const contractOf = (e: { contractId?: unknown }) => String((e.contractId as { contractId?: () => string } | undefined)?.contractId?.() ?? e.contractId);
export type PoolQuote = { out: bigint; fee: bigint; active: number; anchored: boolean };
/** What the pool would give for `amountIn` (dollars for a buy, the token for a sell), or null when it
 * cannot fill it: not enough liquidity in reach, or too far from the guard's price. */
export async function quotePool(pool: string, buy: boolean, amountIn: bigint): Promise<PoolQuote | null> {
  try {
    const q = (await (await reader(pool)).quote({ buy, amount_in: amountIn })).result as PoolQuote;
    return q && q.out > 0n ? q : null;
  } catch {
    return null;
  }
}

export const quoteBuy = async (usd: bigint, vault = C.vault) => res<bigint>((await reader(vault)).quote_buy({ usd_in: usd }));
export const quoteSell = async (shares: bigint, vault = C.vault) => res<bigint>((await reader(vault)).quote_sell({ shares }));

// Contract error codes: contracts/index/src/lib.rs, contracts/sep41, and the Stellar Asset Contract.
const VAULT_ERRORS: Record<number, string> = {
  4: "The market is closed.",
  5: "Too few sources have a current price, so orders wait.",
  6: "New buys are paused. Selling still works.",
  7: "Enter an amount.",
  8: "That is over the $1,000 limit per order.",
  9: "The price sources disagree, so orders wait.",
  10: "The pool cannot take that much right now. Try less.",
  11: "The pool is short. Buys are off.",
  12: "You do not have that many pool units.",
  15: "You already have an order waiting. Cancel it or let it fill first.",
  16: "There is no order to cancel.",
  17: "This order is about to fill, so it cannot be cancelled now.",
  18: "Too many orders are waiting. Try again in a minute.",
  19: "USDC is more than 2% off $1 on Reflector, so orders wait.",
  21: "Order below the $1 minimum.",
  22: "Your dollars could not be delivered. Add USDC to this account, then collect them.",
  23: "A stock split is due and the price has not settled, so orders wait.",
  24: "No price has moved since the open, so orders wait.",
  90: "That amount is too large to compute. Try less.",
  102: "Not enough balance.",
};
/** MyBasket's own errors (contracts/basket), numbered from 201 so that no vault's is one of them. */
const BASKET_ERRORS: Record<number, string> = {
  202: "Give the basket a name of up to 32 characters.",
  203: "A basket takes two stocks or more, and shares that add up to 100%.",
  204: "That stock is not on the list.",
  205: "You have no basket yet.",
  206: "Enter an amount.",
  207: "Nothing to sell right now.",
  208: "That amount is too large to compute. Try less.",
};
/** AutoBuy's own errors (contracts/auto), numbered from 301. */
const AUTO_ERRORS: Record<number, string> = {
  302: "Auto-buy takes $1 to $1,000 a time, every hour to every thirty days, for 24 weeks at most.",
  303: "There is no auto-buy to stop.",
  305: "The last buys are still being handed out. Try again in a minute.",
};
/** The pool asked its oracle for a price and got none: for the token borrowed against, or for another
 *  one the account has posted. */
const NO_LOAN_PRICE = "Blend has no live price for one of your tokens right now.";
/** Blend pool errors (blend-contracts-v2 pool/src/errors.rs). */
const BLEND_ERRORS: Record<number, string> = {
  1205: "That is more than your tokens can back.",
  1206: "Blend is paused.",
  1207: "Blend has no more USDC to lend right now.",
  1210: NO_LOAN_PRICE,
  1220: "Blend is full for this token.",
};

const POOL_ERRORS: Record<number, string> = {
  4: "The price moved past those bins. Try again.",
  5: "Too small for those bins.",
  7: "The pool's price is too far from the confirmed price.",
  8: "The pool cannot fill that much.",
  9: "The price moved. Try again.",
  11: "Too many bins for one position.",
  12: "The pool waits for a confirmed price.",
};

export function explainError(e: unknown): string {
  const msg = String((e as Error)?.message ?? e);
  const dear = tooDear(msg);
  if (dear) return dear;
  const m = msg.match(/Error\(Contract, #(\d+)\)/);
  if (m) {
    const code = Number(m[1]);
    if (msg.includes(C.usd) && code === 10) return "Not enough USDC.";
    // Stellar asset contract: the account has no trustline for that asset.
    if (code === 13 && /trustline/i.test(msg)) return "This account cannot hold that asset yet.";
    // The liquidity pools number their own errors (contracts/pool).
    if (POOL_ERRORS[code] && BINPOOLS.some((id) => msg.includes(id))) return POOL_ERRORS[code];
    if (BLEND_ERRORS[code]) return BLEND_ERRORS[code];
    if (BASKET_ERRORS[code]) return BASKET_ERRORS[code];
    if (AUTO_ERRORS[code]) return AUTO_ERRORS[code];
    return VAULT_ERRORS[code] ?? `The contract refused (error #${code}).`;
  }
  if (/NotAllowedError|AbortError|cancel/i.test(msg)) return "Cancelled.";
  // The network's own answer to a transaction it turned away, as it comes: never shown as it is.
  if (/^AAAA[A-Za-z0-9+/]{8,}=*$/.test(msg.trim())) return "The network turned the transaction away. Try again.";
  // A dropped connection never shows the browser's own text.
  if (/Failed to fetch|NetworkError|Load failed|ERR_|timed? ?out|Network request failed|ECONN|socket/i.test(msg))
    return "Testnet unreachable.";
  // NavFeed answered "no price" (PriceGuard refused) and Blend stopped rather than guess.
  if (msg.includes(BLEND.navfeed) || /UnreachableCodeReached/.test(msg)) return NO_LOAN_PRICE;
  return msg.split("\n")[0].slice(0, 160);
}

