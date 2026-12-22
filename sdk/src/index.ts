// Orbit7 for apps on Stellar testnet: a stock price, or the reason there is none, and a way to carry
// the newest signed prices along in the user's own transaction.
//
// Reading needs no key: every read is a simulation. The SDK is a convenience, not a source of trust.
// What makes a price safe is checked by the contracts, so a lending contract asks PriceGuard itself
// (examples/lender) and uses this package for the screen and for `withPrices`.
import { Address, contract, rpc } from "@stellar/stellar-sdk";
import { SOURCES, SYMBOLS, type SourceKey } from "./feeds.mjs";
import { round, signedReport, toContract, type ContractReport } from "./reports.mjs";

export { SOURCES, SYMBOLS } from "./feeds.mjs";
export { signedReport, toContract, contents } from "./reports.mjs";

/** Orbit7's contracts on testnet (deployments/testnet.json). */
export const TESTNET = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  contracts: {
    clock: "CDAQG5BOPRYSFGCHVZUGUQHRWN54YRTZHDNF26GTQGGSP5I527OTCPR6",
    primaryFeed: "CC5AYBDR4CIMDV6RXNJ4EXWYOHC34KQ3MDXFKSZV4TOJP4DNZPXVB6QL",
    checkFeed: "CA6Q3L67AQIRDOSFO7JRCLZRINUCEDUDSDB5DK4F3JI63AJVJ45BZD3V",
    guard: "CA7B7QY6KFKA44TTPFBWGEJOSARZADS4CDVTRNIFN4BQC5BKTTFRWTSG",
    /** The same sources under the stricter rule: no unsigned word lets a price through. */
    strictGuard: "CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L",
    /** The same code over Chainlink, RedStone and Reflector on Stellar, for OPEN_ASSETS. */
    openGuard: "CAFSLUXPAKRHTKBKJMWSDQZGLJFNVWJN6VRMCPK3DEBVOJIYUOABL4SK",
    bundle: "CALLY6NDQTUJYCT5ZXFTYXQJSVFWRDPP7AX6JWVOO3OADMJD436WR5AL",
  },
};
export type Contracts = typeof TESTNET.contracts;
/** What the guard over Stellar's own oracles prices. These markets never close, and nobody posts
 *  for them: each oracle keeps its price on Stellar itself. */
export const OPEN_ASSETS = ["XLM", "BTC", "ETH", "USDC"];

/** Why there is no price: the guard's error codes. */
export const REASONS = {
  4: "MarketClosed",
  5: "StalePrice",
  9: "PriceMismatch",
  14: "BadPrice",
  19: "DollarOffPeg",
  24: "NotTrading",
} as const;
export type Reason = (typeof REASONS)[keyof typeof REASONS] | "Unknown";
const reasonOf = (code: number): Reason => (REASONS as Record<number, Reason>)[code] ?? "Unknown";

export type Refused = { ok: false; reason: Reason; code: number };
export type Price = { ok: true; /** US dollars. */ price: number; /** The same with 8 decimals, as contracts see it. */ raw: bigint } | Refused;
export type Prices = { ok: true; prices: Record<string, number> } | Refused;
export type Market = {
  open: boolean;
  /** Regular NYSE hours now (09:30 to 16:00 New York, 13:00 on an early close). The strict guard has prices in these only. */
  regularHours: boolean;
  /** When it next opens, or null while it is open. */
  opensAt: Date | null;
  /** When it closes, or null while it is shut. */
  closesAt: Date | null;
};
/** Signed reports for one feed contract, as `Bundle.call` takes them. */
export type FeedReports = { feed: string; reports: ContractReport[] };

type Verdict = { reason: number; prices: bigint[]; market: Status };
type Status = { state: number; closes_at: bigint; next_open: bigint; regular_open: bigint };
type Tx = contract.AssembledTransaction<unknown>;

export interface Options {
  rpcUrl?: string;
  /** The network of `rpcUrl`, if it is not testnet. */
  networkPassphrase?: string;
  /** Another deployment of the same contracts. */
  contracts?: Partial<Contracts>;
  /** Which guard answers for stocks. By default the strict one: two signed prices must agree, so
   *  it has prices in regular New York hours only (09:30 to 16:00) and no unsigned source can let
   *  one through. `false` asks the 24/5 guard, whose second source at night is a copy of
   *  Binance's price that no signature covers. Given a `guard` of your own in `contracts` and no
   *  `strictGuard`, yours is the one asked. */
  strict?: boolean;
}

export class Orbit7 {
  readonly contracts: Contracts;
  readonly rpcUrl: string;
  readonly networkPassphrase: string;
  readonly strict: boolean;
  private readonly clients = new Map<string, Promise<contract.Client>>();

  constructor({ rpcUrl = TESTNET.rpcUrl, networkPassphrase = TESTNET.networkPassphrase, contracts = {}, strict = !contracts.guard || !!contracts.strictGuard }: Options = {}) {
    this.rpcUrl = rpcUrl;
    this.networkPassphrase = networkPassphrase;
    this.strict = strict;
    this.contracts = { ...TESTNET.contracts, ...contracts };
  }

  /** The price of one stock (or of one of OPEN_ASSETS), or why there is none. A network failure rejects. */
  async price(symbol: string): Promise<Price> {
    const v = await this.verdict([symbol]);
    return v.reason ? { ok: false, reason: reasonOf(v.reason), code: v.reason } : { ok: true, price: Number(v.prices[0]) / 1e8, raw: v.prices[0] };
  }

  /** The prices of several stocks, all or none: one that fails stops them all. */
  async prices(symbols: string[]): Promise<Prices> {
    const v = await this.verdict(symbols);
    if (v.reason) return { ok: false, reason: reasonOf(v.reason), code: v.reason };
    return { ok: true, prices: Object.fromEntries(symbols.map((s, i) => [s, Number(v.prices[i]) / 1e8])) };
  }

  async market(): Promise<Market> {
    const s = await this.read<Status>(this.contracts.clock, "status");
    const date = (t: bigint) => (t ? new Date(Number(t) * 1000) : null);
    const regularHours = s.state === 0 && s.regular_open > 0n;
    return s.state === 0 ? { open: true, regularHours, opensAt: null, closesAt: date(s.closes_at) } : { open: false, regularHours, opensAt: date(s.next_open), closesAt: null };
  }

  /**
   * Signed reports that Chainlink's nodes have made for these stocks and that Stellar does not have
   * yet, per feed. Read from public endpoints on Base and Arbitrum. The contracts check the signatures.
   */
  async newer(symbols: string[]): Promise<FeedReports[]> {
    const feeds: [string, SourceKey][] = [
      [this.contracts.primaryFeed, "index"],
      [this.contracts.checkFeed, "check"],
    ];
    const found = await Promise.all(
      feeds.map(async ([feed, source]) => {
        const stored = await this.read<{ source_time: bigint }[]>(feed, "quotes", { assets: known(symbols) });
        const reports = await Promise.all(
          symbols.map(async (symbol, i) => {
            const { feed: address } = SOURCES[source].feeds.find((f) => f.symbol === symbol)!;
            const newest = await round(source, address);
            return newest.time > Number(stored[i].source_time) ? toContract(symbol, await signedReport(source, address, newest)) : null;
          }),
        );
        return { feed, reports: reports.filter((r) => r !== null) };
      }),
    );
    return found.filter((f) => f.reports.length > 0);
  }

  /**
   * Your contract call, with the newest signed prices in the same transaction. `call` comes from your own
   * `contract.Client`, made with `{ simulate: false }` so that it is not tried against the old prices.
   * Both happen or neither. Returns `call` itself, simulated, when Stellar has the newest prices already.
   */
  async withPrices(symbols: string[], call: Tx, reports?: FeedReports[]): Promise<Tx> {
    const prices = reports ?? (await this.newer(symbols));
    call.built ??= call.raw?.build();
    const user = call.options.publicKey;
    if (!call.built || !user) throw new TypeError("withPrices needs a call made with { simulate: false } by a client that has a publicKey");
    if (!prices.length) return call.simulate();
    const op = call.built.operations[0];
    if (op.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") throw new TypeError("withPrices needs a contract call");
    const { contractAddress, functionName, args } = op.func.invokeContract;
    const { signTransaction, signAuthEntry } = call.options;
    const bundle = await contract.Client.from({
      contractId: this.contracts.bundle,
      rpcUrl: this.rpcUrl,
      networkPassphrase: this.networkPassphrase,
      publicKey: user,
      signTransaction,
      signAuthEntry,
    });
    const run = (bundle as unknown as { call: (a: object) => Promise<Tx> }).call;
    return run({ user, prices, contract: Address.fromScAddress(contractAddress).toString(), function: String(functionName), args });
  }

  private verdict(symbols: string[]) {
    if (symbols.length && symbols.every((s) => OPEN_ASSETS.includes(s))) return this.read<Verdict>(this.contracts.openGuard, "verdict", { assets: symbols });
    return this.read<Verdict>(this.strict ? this.contracts.strictGuard : this.contracts.guard, "verdict", { assets: known(symbols) });
  }

  private async read<T>(contractId: string, method: string, args?: object): Promise<T> {
    let client = this.clients.get(contractId);
    if (!client) {
      client = contract.Client.from({ contractId, rpcUrl: this.rpcUrl, networkPassphrase: this.networkPassphrase, server: new rpc.Server(this.rpcUrl) });
      this.clients.set(contractId, client);
      // A failed connection is tried again on the next read.
      client.catch(() => this.clients.delete(contractId));
    }
    const call = (await client) as unknown as Record<string, (a?: object) => Promise<{ result: T }>>;
    return (await call[method](args)).result;
  }
}

function known(symbols: string[]): string[] {
  const wrong = symbols.filter((s) => !SYMBOLS.includes(s));
  if (!symbols.length || wrong.length) throw new RangeError(`Orbit7 prices ${SYMBOLS.join(", ")} (and, asked apart, ${OPEN_ASSETS.join(", ")})${wrong.length ? `, not ${wrong.join(", ")}` : ""}`);
  return symbols;
}
