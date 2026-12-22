import { contract, hash, rpc, StrKey } from "@stellar/stellar-sdk";

import {
  BACKING_HASH, FACTORY, QUORUM_HASH, checkRisk, checkTicker, checkVault, digestText, participation, reserveReport,
  type FactoryPins, type Health, type QuorumConfig, type Reserve, type VaultConfig, type WeightedRisk
} from "./studio.js";
export { BACKING_HASH, FACTORY, QUORUM_HASH, participation, reserveReport } from "./studio.js";
export type { FactoryPins, Health, QuorumConfig, Reserve, VaultConfig, VerifiedVault, WeightedRisk } from "./studio.js";

export const SYMBOLS = Object.freeze(["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"] as const);
export type Symbol = typeof SYMBOLS[number];
export type Contracts = { clock: string; guard: string; vault: string; navfeed: string };
export const TESTNET = Object.freeze({
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  contracts: Object.freeze({
    clock: "CBOGTZQEKSZYD6EJMTPUW724BUIAMOWJP6RFCGB47VCJHIVFUYQVHYMA",
    guard: "CD6OMIQP2FIBLCA3BHKZRJ5RGDFJZHFR4QCF3FKNRQBXPFDCCCY5YTNV",
    vault: "CCOVQY6ACOPJ22RFZCIO3ZJQI24S2H4S6HDFD5WVEIEKDJVIOIYP6ZOQ",
    navfeed: "CBZWEJ2BHSZTT2QY3WQ3TVT37Z2S3FQW42CNGBJHUZIK3PEY37NQF7RX",
  }),
});

export interface Options {
  network?: "testnet";
  rpcUrl?: string;
  /** Individual request deadline, default 12 seconds. */
  timeoutMs?: number;
  /** Override when deploying to another set of testnet addresses. */
  contracts?: Partial<Contracts>;
  /** Override the complete set of pins together for another compatible deployment. */
  factory?: FactoryPins;
}

/** Times are Unix seconds. States: open, weekend, holiday, early close, out of range. */
export interface MarketStatus {
  state: 0 | 1 | 2 | 3 | 4;
  stretch_open: bigint;
  closes_at: bigint;
  next_open: bigint;
}
/**
 * A guard's relay pins: one relayer key per relay, all three different, and the move limit. Guards
 * deployed before that change pin one `relayer` for all three relays.
 */
export type RelayPins =
  | { primary_relayer: string; backup_relayer: string; check_relayer: string; max_move_bps: number }
  | { relayer: string; max_move_bps: number };
export interface GuardConfig {
  clock: string;
  /** Coinbase NAV (Base): the price used when only two sources vote. With three, the median is. */
  primary: string;
  /** Binance bStocks: votes at any hour. */
  backup: string;
  /** Chainlink (Arbitrum): a third vote in regular NYSE hours. */
  check: string;
  /** Largest gap allowed between the price used and the nearest other source. */
  max_gap_bps: number;
  max_age: bigint;
  /** The primary's own round may be at most this old to vote (guards from before this rule omit it). */
  primary_max_age?: bigint;
  /** The backup's last trade may be at most this old to vote. */
  backup_max_age: bigint;
  check_max_age: bigint;
  /** What each relay must keep to vote: its own relayer and the move limit; too few votes left is reason 20. */
  pins?: { tag: "Pinned"; values: [RelayPins] } | { tag: "Unpinned"; values?: void };
  /** A SEP-40 oracle (Reflector) that must show the dollar within max_depeg_bps of $1 (reason 19). */
  dollar?: { tag: "Checked"; values: [{ oracle: string; asset: string; max_depeg_bps: number; max_age: bigint }] } | { tag: "Unchecked"; values?: void };
}
/** The guard's dollar oracle now: USD at 8 decimals, its time, and its distance from $1. */
export interface DollarQuote {
  price: bigint;
  time: bigint;
  depeg_bps: number;
}
export interface PriceData {
  /** USD at 8 decimals. */
  price: bigint;
  timestamp: bigint;
}
/** Diagnostics. Raw prices remain visible when blocked. */
export interface Verdict {
  reason: number;
  prices: bigint[];
  checks: bigint[];
  gaps: number[];
  source_times: bigint[];
  max_gap_bps: number;
  oldest_source: bigint;
  primary_confirmed: bigint;
  oldest_confirmed: bigint;
  check_oldest_source: bigint;
  market: MarketStatus;
}
export interface NavInfo extends MarketStatus {
  nav: bigint;
  oldest_source_time: bigint;
  oldest_check: bigint;
  max_gap_bps: number;
  live: boolean;
  blocked_by: number;
  tradable: boolean;
}
export interface Component {
  symbol: string;
  units: bigint;
  price: bigint;
  check_price: bigint;
  gap_bps: number;
  value: bigint;
  weight_bps: number;
  source_time: bigint;
}
export interface Pool {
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
}

const reasons = new Map([[0, "Accepted"], [4, "Market closed"], [5, "Stale price"], [9, "Price mismatch"], [14, "Invalid price"],
  [19, "Dollar off peg"], [20, "Relay changed"]]);
export function reasonName(code: number): string {
  return reasons.get(code) ?? `Unknown reason #${code}`;
}

/** JSON.stringify replacer for lossless integer display. */
export const jsonReplacer = (_key: string, value: unknown) => typeof value === "bigint" ? String(value) : value;

/** Format an 8-decimal price without passing through floating point. */
export function formatPrice(raw: bigint): string {
  const digits = (raw < 0n ? -raw : raw).toString().padStart(9, "0");
  return (raw < 0n ? "-" : "") + digits.slice(0, -8) + "." + digits.slice(-8);
}

function basket(symbols: readonly Symbol[]) {
  if (!symbols.length || symbols.some(s => !SYMBOLS.includes(s)) || new Set(symbols).size !== symbols.length) {
    throw new RangeError("Select one or more distinct supported tickers");
  }
  return [...symbols];
}
function address(id: string) {
  if (!StrKey.isValidContract(id)) throw new TypeError("Expected a Stellar contract ID");
  return id;
}
function quote(value: PriceData | undefined): PriceData | null {
  if (value == null) return null;
  if (typeof value.price !== "bigint" || value.price <= 0n || typeof value.timestamp !== "bigint" || value.timestamp <= 0n)
    throw new TypeError("Invalid SEP-40 price");
  return value;
}

const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });
/** Whether `t` (unix seconds) is in regular NYSE hours, 09:30 to 16:00 New York on a weekday. The
 * guard's own calendar also drops holidays; a verdict outside the session is refused anyway. */
export function regularHours(t: bigint): boolean {
  const p = Object.fromEntries(NY.formatToParts(new Date(Number(t) * 1000)).map(x => [x.type, x.value]));
  const min = Number(p.hour) * 60 + Number(p.minute);
  return !["Sat", "Sun"].includes(p.weekday) && min >= 570 && min < 960;
}

/** Per stock: which source priced it and which agreed (0 Coinbase, 1 Binance, 2 Arbitrum, 3 none),
 * and a bit `1 << source` for each source that was live. */
export interface SourcePick {
  price: number;
  check: number;
  fresh: number;
}
export const SOURCE_NAMES = ["Coinbase", "Binance", "Arbitrum", "none"] as const;

/**
 * Recheck a diagnostic response against a consumer's limits and current time: each price and the
 * source that agreed with it are within `max_gap_bps`, confirmed within `max_age`, and the agreeing
 * round is at most `check_max_age` old (the longest any source may be).
 * This can reject a malformed or expired observation, never override the guard.
 * It does not authenticate an RPC server or a relayer.
 */
export function verifyVerdict(
  verdict: Verdict,
  config: Pick<GuardConfig, "max_gap_bps" | "max_age" | "check_max_age">,
  now: bigint = BigInt(Math.floor(Date.now() / 1000)),
): { accepted: boolean; reason: string } {
  const reject = (reason: string) => ({ accepted: false, reason });
  const v = verdict;
  if (v.reason !== 0) return reject(reasonName(v.reason));
  if (!Number.isInteger(config.max_gap_bps) || config.max_gap_bps <= 0 || config.max_gap_bps > 10_000 ||
      typeof config.max_age !== "bigint" || config.max_age <= 0n ||
      typeof config.check_max_age !== "bigint" || config.check_max_age <= 0n || typeof now !== "bigint")
    return reject("Invalid policy");
  const limit = BigInt(config.max_gap_bps);
  const m = v.market;
  if (!m || m.state !== 0 || typeof m.stretch_open !== "bigint" || m.stretch_open <= 0n ||
      typeof m.closes_at !== "bigint" || now < m.stretch_open || now >= m.closes_at)
    return reject("Market closed");
  const { prices, checks, gaps, source_times } = v;
  if (!Array.isArray(prices) || !prices.length || prices.length > SYMBOLS.length ||
      ![checks, gaps, source_times].every(a => Array.isArray(a) && a.length === prices.length))
    return reject("Incomplete basket");
  const times = [v.check_oldest_source, v.oldest_confirmed, v.primary_confirmed, ...source_times];
  if (times.some(t => typeof t !== "bigint" || t <= 0n || t > now) || v.primary_confirmed < v.oldest_confirmed ||
      v.oldest_source !== source_times.reduce((a, b) => a < b ? a : b))
    return reject("Invalid timestamp");
  if (v.oldest_source < m.stretch_open || now - v.oldest_confirmed > config.max_age ||
      now - v.check_oldest_source > config.check_max_age) return reject("Stale price");
  for (let i = 0; i < prices.length; ++i) {
    const p = prices[i], c = checks[i];
    if (typeof p !== "bigint" || typeof c !== "bigint" || p <= 0n || c <= 0n) return reject("Invalid price");
    // Match the Soroban contract's integer truncation.
    const gap = (p > c ? p - c : c - p) * 10_000n / (p > c ? p : c);
    if (gap > limit) return reject("Price mismatch");
    if (!Number.isSafeInteger(gaps[i]) || gap !== BigInt(gaps[i])) return reject("Inconsistent gap");
  }
  if (v.max_gap_bps !== Math.max(...gaps)) return reject("Inconsistent gap");
  return { accepted: true, reason: reasonName(0) };
}

/** Compare separate reads of the public basket and lending quote. Reject a mixed
 * snapshot even when both individual reads succeeded. No authentication of RPC providers.
 * The lending quote is what the vault pays for one sMAG7 (NAV less its fee, or less if the
 * pool is short), so it is never above NAV; `price` is that quote. */
export function collateralCheck(v: Verdict, nav: NavInfo, quote: PriceData | null, now = BigInt(Math.floor(Date.now()/1000))) {
  const reject = (reason:string) => ({ accepted:false as const, reason, price:null });
  const guard = verifyVerdict(v, {max_age:300n,check_max_age:172800n,max_gap_bps:100}, now);
  if (!guard.accepted) return reject(guard.reason);
  if (v.prices.length !== SYMBOLS.length) return reject("Incomplete basket");
  if (!nav.live || nav.blocked_by !== 0 || nav.state !== 0 || !quote) return reject("Quote withheld");
  if (typeof nav.nav !== "bigint" || nav.nav <= 0n || typeof quote.price !== "bigint" ||
      quote.price <= 0n || quote.price > nav.nav ||
      nav.oldest_check !== quote.timestamp || nav.oldest_check !== v.oldest_confirmed ||
      nav.max_gap_bps !== v.max_gap_bps || nav.oldest_source_time !== v.oldest_source)
    return reject("Inconsistent reads");
  return {accepted:true as const, reason:"Quotes agree", price:quote.price};
}

/** Read-only Soroban simulations. Contract clients are shared, prices never are. */
export class Orbit7 {
  readonly contracts: Readonly<Contracts>;
  readonly pins: Readonly<FactoryPins>;
  private readonly server: rpc.Server;
  private readonly rpcUrl: string;
  private readonly clients = new Map<string, Promise<contract.Client>>();

  constructor(options: Options = {}) {
    if (options.network && options.network !== "testnet") throw new RangeError("Only Stellar testnet is supported");
    this.contracts = Object.freeze({ ...TESTNET.contracts, ...options.contracts });
    Object.values(this.contracts).forEach(address);
    this.pins = Object.freeze({ ...(options.factory ?? FACTORY) });
    const {factory, usd, guard, factoryHash, vaultHash} = this.pins;
    [factory,usd,guard].forEach(address);
    if (new Set([factory, usd, guard]).size !== 3 || ![factoryHash,vaultHash].every(h=>typeof h === "string" && /^[0-9a-f]{64}$/.test(h)))
      throw new TypeError("Invalid factory pins");
    this.rpcUrl = options.rpcUrl ?? TESTNET.rpcUrl;
    const timeout = options.timeoutMs ?? 12_000;
    if (!Number.isSafeInteger(timeout) || timeout <= 0) throw new RangeError("Expected a positive timeout");
    this.server = new rpc.Server(this.rpcUrl, { timeout });
  }

  private async read<T>(id: string, method: string, args?: Record<string, unknown>) {
    let ready = this.clients.get(id);
    if (!ready) {
      ready = contract.Client.from({
        contractId: id, rpcUrl: this.rpcUrl, server: this.server, networkPassphrase: TESTNET.passphrase,
      }).catch(error => {
        this.clients.delete(id);
        throw error;
      });
      this.clients.set(id, ready);
    }
    return (await contract.Client.invoke<T>(await ready, method, args)).result;
  }

  private async checkCode(id: string, expected: string) {
    const bytes = await this.server.getContractWasmByContractId(address(id));
    if (digestText(hash(bytes)) !== expected) throw new Error("WASM mismatch for " + id);
  }

  readonly factory = {
    /** Verify the factory code and immutable configuration before constructing a launch. */
    verifyTemplate: async () => {
      const pins = this.pins;
      const [cfg] = await Promise.all([
        this.read<{ guard: string; usd: string; vault_hash: Uint8Array }>(pins.factory, "config"),
        this.checkCode(pins.factory, pins.factoryHash),
      ]);
      if (cfg.guard !== pins.guard || cfg.usd !== pins.usd || digestText(cfg.vault_hash) !== pins.vaultHash)
        throw new Error("Unexpected factory configuration");
      return pins;
    },
    /** Registry only. Use verify() to check code, ownership and policy. */
    lookup: async (creator: string, symbol: string) => {
      checkTicker(creator, symbol);
      const result = await this.read<string | undefined>(this.pins.factory, "lookup", { creator, symbol });
      return result == null ? null : address(result);
    },
    /** Fails closed on any mismatch. Optionally require a specific known child address. */
    verify: async (creator: string, symbol: string, expectedVault?: string) => {
      checkTicker(creator, symbol);
      if (expectedVault !== undefined) address(expectedVault);
      const [vault, pins] = await Promise.all([this.factory.lookup(creator, symbol), this.factory.verifyTemplate()]);
      if (!vault || (expectedVault !== undefined && expectedVault !== vault))
        throw new Error("Missing or unexpected registry entry");
      const [config, ticker, weights_bps, risk] = await Promise.all([
        this.read<VaultConfig>(vault, "config"),
        this.read<string>(vault, "symbol"),
        this.read<number[]>(vault, "target_weights"),
        this.index.risk(vault),
        this.checkCode(vault, pins.vaultHash),
      ]);
      basket(config.components);
      return checkVault(pins, creator, symbol, { vault, symbol: ticker, config, weights_bps, risk });
    },
  };

  readonly quorum = {
    /** A health report never authorizes use of prices. Check PriceGuard separately. */
    health: async (relay: string, maxAge = 300n) => {
      address(relay);
      if (typeof maxAge !== "bigint" || maxAge <= 0n || maxAge >= 1n << 64n)
        throw new RangeError("Invalid confirmation age limit");
      const [config, health] = await Promise.all([
        this.read<QuorumConfig>(relay, "config"),
        this.read<Health>(relay, "health"),
        this.checkCode(relay, QUORUM_HASH),
      ]);
      basket(config.symbols);
      return participation(config, health, maxAge);
    },
  };

  readonly backing = {
    /** Checks the receipt WASM. The caller must separately approve the assets and issuer. */
    reserves: async (id: string) => {
      const [rows] = await Promise.all([
        this.read<Reserve[]>(address(id), "reserves"),
        this.checkCode(id, BACKING_HASH),
      ]);
      return reserveReport(id, rows);
    },
  };

  readonly market = {
    status: () => this.read<MarketStatus>(this.contracts.clock, "status"),
    statusAt: async (t: bigint) => {
      if (typeof t !== "bigint" || t < 0n || t > (1n << 64n) - 1n) throw new RangeError("Expected u64 Unix seconds");
      return this.read<MarketStatus>(this.contracts.clock, "status_at", { t });
    },
  };

  readonly guard = {
    config: () => this.read<GuardConfig>(this.contracts.guard, "config"),
    /** Per stock: which source priced it, which agreed, and which were live. */
    sources: (symbols: readonly Symbol[] = SYMBOLS) =>
      this.read<SourcePick[]>(this.contracts.guard, "sources", { assets: basket(symbols) }),
    /** USDC on the guard's dollar oracle (Reflector), or null if the guard has no dollar check. */
    dollar: async () => (await this.read<DollarQuote | undefined>(this.contracts.guard, "dollar")) ?? null,
    /** Returns null if the guard withholds this SEP-40 price. */
    price: async (symbol: Symbol) => {
      const asset = { tag: "Other", values: basket([symbol]) };
      return quote(await this.read<PriceData | undefined>(this.contracts.guard, "lastprice", { asset }));
    },
    /** Atomic check across the basket (`checked_prices` on the guard). Rejects if any individual price is blocked. */
    prices: async (symbols: readonly Symbol[] = SYMBOLS) => {
      const assets = basket(symbols);
      const result = await this.read<bigint[]>(this.contracts.guard, "checked_prices", { assets });
      if (!Array.isArray(result) || result.length !== assets.length || result.some(p => typeof p !== "bigint" || p <= 0n))
        throw new TypeError("Invalid basket prices");
      return result;
    },
    verdict: async (symbols: readonly Symbol[] = SYMBOLS) => {
      const assets = basket(symbols);
      const result = await this.read<Verdict>(this.contracts.guard, "verdict", { assets });
      if (result.prices.length !== assets.length) throw new TypeError("Incomplete verdict");
      return result;
    },
  };

  async collateral() {
    const [v, nav, quote] = await Promise.all([this.guard.verdict(), this.index.info(), this.navfeed.price()]);
    return collateralCheck(v, nav, quote);
  }

  readonly index = {
    /** Current weighted vault parameters only. Pin the vault via factory.verify() first. */
    risk: async (vault:string) => checkRisk(await this.read<WeightedRisk>(address(vault), "risk_info")),
    /** Returns null unless the vault's NAV is live. This does not establish order eligibility. */
    nav: async (symbol: "sMAG7" = "sMAG7") => {
      if (symbol !== "sMAG7") throw new RangeError("Expected sMAG7. Use index.info(vaultId) for another vault.");
      const n = await this.index.info();
      return n.live === true && n.blocked_by === 0 && typeof n.nav === "bigint" && n.nav > 0n ? n.nav : null;
    },
    info: (vault = this.contracts.vault) => this.read<NavInfo>(address(vault), "nav_info"),
    components: (vault = this.contracts.vault) => this.read<Component[]>(address(vault), "components"),
    pool: (vault = this.contracts.vault) => this.read<Pool>(address(vault), "pool"),
  };

  readonly navfeed = {
    /** SEP-40 lastprice, denominated in USD. Null indicates no available quote for this token. */
    price: async (token = this.contracts.vault) => {
      const asset = { tag: "Stellar", values: [address(token)] };
      return quote(await this.read<PriceData | undefined>(this.contracts.navfeed, "lastprice", { asset }));
    },
  };
}
