// Validation for the Orbit7 v1 deployment. All simulated reads still depend on the configured RPC.
import { StrKey } from "@stellar/stellar-sdk";
import type { Symbol } from "./index.js";

export interface FactoryPins {
  factory: string;
  guard: string;
  usd: string;
  factoryHash: string;
  vaultHash: string;
}
export const FACTORY: Readonly<FactoryPins> = Object.freeze({
  factory: "CA25CBZ3RZOU4MPNOHATP3AEWPEC5DV4S3DEJEB25EK63IYSJX6CGDK4",
  guard: "CCXFZNEFZT7LG6BRFLH4LK3B4GMPCVSIQWNSHBO24GHIHE4TS64ASOCP",
  usd: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  factoryHash: "cf3d548a4abb2ee56c510d443ee4c5ded7167b1aa60c5092690017409218e03a",
  vaultHash: "f3f0646032cf8672a36b1a9ef83a3147e3ed21003ca8954b1a05ab5c5aef036b",
});
export const QUORUM_HASH = "ef57d124840ce43911f063742e22eb1a016a8e4f763d820203c2a3963cf52501";
export const BACKING_HASH = "4f0e4191947d617ff72b3936a2e14166b30d930baee88a14e3cc8180a0e1be84";

export interface VaultConfig {
  admin: string;
  usd: string;
  guard: string;
  components: Symbol[];
  launch_nav: bigint;
  fee_bps: number;
  fill_delay: bigint;
  max_trade: bigint;
  cap_bps: number;
  rebalance_interval: bigint;
}
export interface WeightedRisk {
  enabled: boolean;
  buy_fee_bps: number;
  sell_fee_bps: number;
  issue_cap_bps: number;
  reserve_usd: bigint;
  reserve_cut_bps: number;
}
export interface VerifiedVault {
  vault: string;
  symbol: string;
  config: VaultConfig;
  weights_bps: number[];
  risk: WeightedRisk;
}
export interface QuorumConfig {
  signers: string[];
  symbols: Symbol[];
  source: string;
}
export interface Health {
  since: bigint;
  as_of: bigint;
  last_seen: bigint[];
  active_minutes: bigint[];
  confirmed_minutes: bigint;
  confirmed_at: bigint;
  participants: number;
}
export interface Reserve {
  leg: { token: string; synthetic: boolean; units: bigint };
  held: bigint;
  required: bigint;
}

const inRange = (n: number, lo: number, hi: number) => Number.isSafeInteger(n) && n >= lo && n <= hi;
const amount = (n: bigint) => typeof n === "bigint" && n >= 0n && n < 1n << 127n;
const timestamp = (x: bigint) => typeof x === "bigint" && x >= 0n && x < 1n << 64n;
export function checkOwner(owner: string) {
  if (!StrKey.isValidEd25519PublicKey(owner) && !StrKey.isValidContract(owner))
    throw new TypeError("Expected an account or contract address");
}
export function checkTicker(creator: string, symbol: string) {
  checkOwner(creator);
  if (typeof symbol !== "string" || !/^s[A-Z0-9]{2,9}$/.test(symbol) || symbol === "sMAG7")
    throw new TypeError("Invalid custom index ticker");
}
export function digestText(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) throw new TypeError("Invalid WASM digest");
  return Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
}
export function checkRisk(r: WeightedRisk): WeightedRisk {
  if (
    r.enabled !== true ||
    !inRange(r.sell_fee_bps, 0, 100) ||
    !inRange(r.buy_fee_bps, r.sell_fee_bps, r.sell_fee_bps + 100) ||
    !inRange(r.issue_cap_bps, 4000, 8000) ||
    r.reserve_cut_bps !== 2000 ||
    !amount(r.reserve_usd)
  )
    throw new TypeError("Unexpected weighted vault risk policy");
  return r;
}
export function checkVault(pins: FactoryPins, creator: string, symbol: string, data: VerifiedVault) {
  const { config: c, weights_bps: w, risk } = data;
  if (
    c.admin !== creator ||
    data.symbol !== symbol ||
    c.guard !== pins.guard ||
    c.usd !== pins.usd ||
    c.fill_delay !== 20n ||
    c.max_trade !== 10_000_000_000n ||
    c.cap_bps !== 8000 ||
    c.launch_nav !== 10_000_000_000n ||
    c.fee_bps !== risk.sell_fee_bps ||
    !timestamp(c.rebalance_interval) ||
    c.rebalance_interval % 86400n !== 0n ||
    c.rebalance_interval < 86400n ||
    c.rebalance_interval > 365n * 86400n
  )
    throw new Error("Unexpected vault identity or configuration");
  if (
    !Array.isArray(w) ||
    w.length < 2 ||
    w.length !== c.components.length ||
    !w.every((weight) => inRange(weight, 1, 9999)) ||
    w.reduce((s, n) => s + n, 0) !== 10_000
  )
    throw new Error("Invalid target weights");
  return data;
}

/** Participation is the share of observed UTC minutes with a submitted report.
 * Two signers agreeing on the last snapshot need not still be online. */
export function participation(config: QuorumConfig, h: Health, maxAge: bigint) {
  if (!timestamp(maxAge) || !maxAge) throw new RangeError("Invalid confirmation age limit");
  if (
    !Array.isArray(config.signers) ||
    config.signers.length !== 3 ||
    new Set(config.signers).size !== 3 ||
    !config.source ||
    typeof config.source !== "string"
  )
    throw new Error("Malformed quorum config");
  config.signers.forEach(checkOwner);
  if (
    !timestamp(h.since) ||
    !timestamp(h.as_of) ||
    h.since > h.as_of ||
    !timestamp(h.confirmed_at) ||
    h.confirmed_at > h.as_of ||
    !Array.isArray(h.last_seen) ||
    !Array.isArray(h.active_minutes) ||
    h.last_seen.length !== 3 ||
    h.active_minutes.length !== 3
  )
    throw new Error("Malformed quorum timestamps");
  const minutes = h.as_of / 60n - h.since / 60n + 1n;
  if (
    !timestamp(h.confirmed_minutes) ||
    h.confirmed_minutes > minutes ||
    (h.confirmed_at === 0n
      ? h.participants !== 0 || h.confirmed_minutes !== 0n
      : h.confirmed_at < h.since || ![3, 5, 6, 7].includes(h.participants) || h.confirmed_minutes === 0n)
  )
    throw new Error("Inconsistent quorum confirmation");
  const age = h.confirmed_at === 0n ? null : h.as_of - h.confirmed_at;
  const status = age === null ? "waiting" : age <= maxAge ? "fresh" : "stale";
  const bps = (n: bigint) => Number((n * 10000n) / minutes);
  const operators = config.signers.map((signer, i) => {
    const last = h.last_seen[i],
      active = h.active_minutes[i];
    const signed_latest = Boolean(h.participants & (1 << i));
    if (
      !timestamp(last) ||
      last > h.as_of ||
      (last !== 0n && last < h.since) ||
      (signed_latest && last < h.confirmed_at) ||
      !timestamp(active) ||
      active > minutes ||
      (active === 0n) !== (last === 0n)
    )
      throw new Error("Inconsistent signer activity");
    return {
      signer,
      signed_latest,
      participation_bps: bps(active),
      seconds_ago: last === 0n ? null : h.as_of - last,
    };
  });
  return { status, config, health: h, age, minutes, confirmation_bps: bps(h.confirmed_minutes), operators } as const;
}

/** Derive supply from one atomic reserves() response, so all legs use the same ledger. */
export function reserveReport(basket: string, reserves: Reserve[]) {
  if (!StrKey.isValidContract(basket)) throw new TypeError("Expected a basket contract ID");
  if (!Array.isArray(reserves) || !inRange(reserves.length, 2, 7)) throw new Error("Invalid reserve count");
  const seen = new Set<string>();
  let lots: bigint | undefined;
  let synthetic = 0;
  const legs = reserves.map(({ leg, held, required }) => {
    if (
      !StrKey.isValidContract(leg.token) ||
      leg.token === basket ||
      seen.has(leg.token) ||
      typeof leg.synthetic !== "boolean" ||
      (leg.synthetic && ++synthetic > 1) ||
      !amount(leg.units) ||
      !leg.units ||
      !amount(held) ||
      !amount(required) ||
      required % leg.units !== 0n
    )
      throw new Error("Invalid reserve leg");
    seen.add(leg.token);
    lots ??= required / leg.units;
    if (lots * leg.units !== required) throw new Error("Inconsistent reserve liabilities");
    return { leg, held, required, shortfall: held < required ? required - held : 0n };
  });
  const status = legs.some((r) => r.shortfall > 0n) ? "shortfall" : lots === 0n ? "empty" : "covered";
  if (lots === undefined) throw new Error("Missing liabilities");
  return { basket, lots, status, hybrid: synthetic === 1, legs } as const;
}
