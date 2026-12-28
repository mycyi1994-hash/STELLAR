// What one transaction can pay, and what the network asks for storage. The app uses the same
// rule: web/src/fee.ts is this file.
//
// A transaction's fee field is 32 bits of stroops: 429.4967295 XLM for the inclusion fee and the
// resource fee together. The network prices new storage (rent) by how full its Soroban state is.
// Up to the target the price runs from `low` to `high`; above it, it climbs `growth` times as
// fast, with no ceiling (soroban-env-host, fees.rs, compute_rent_write_fee_per_1kb).

export const MAX_FEE = 4_294_967_295n;
/** Kept under the limit for the inclusion fee: 1 XLM, where ours is 0.5 at most. */
const INCLUSION = 10_000_000n;
/** The most a transaction bids to be included, in stroops an operation: 0.5 XLM. A bid is not a
 *  price. A ledger with room charges the least there is, 100, and a full one what its lowest bid
 *  taken was. The SDK bids 100 unless told, and on 28 Dec 2026, with most others on testnet
 *  bidding 200, transactions of ours waited minutes or were dropped. By that evening half of the bids on testnet
 *  were over 0.14 XLM and a tenth over 0.39. */
export const BID = "5000000";

/**
 * The resource fee to offer for a simulated one: half as much again, and what is unused comes
 * back. When that margin no longer fits the fee field it shrinks to what does. A simulated fee
 * past that room goes as it is, with no margin: in the last XLM under the limit it may still fit
 * with the inclusion fee and be sent, and past the limit the SDK refuses to build the transaction.
 */
export function offer(simulated) {
  const room = MAX_FEE - INCLUSION;
  const wanted = (simulated * 3n) / 2n;
  if (wanted <= room) return wanted;
  return simulated <= room ? room : simulated;
}

/** The SDK's refusal of a fee past the field, as a sentence; null for any other error. */
export function tooDear(message) {
  const m = /exceeds the maximum uint32 value[\s\S]*?Got (\d+)/.exec(String(message));
  if (!m) return null;
  return `Testnet asks ${Math.ceil(Number(m[1]) / 1e7)} XLM to store this. One transaction can pay 429 at most, so nothing was sent.`;
}

const ceilDiv = (a, b) => (a + b - 1n) / b;

/** Stroops of rent for 1 kB, by the protocol's rule. Every argument is a BigInt from the ledger's settings. */
export function rentPerKb({ size, target, low, high, growth }) {
  const span = high - low;
  const t = target > 1n ? target : 1n;
  const fee = size < target ? ceilDiv(span * size, t) + low : high + ceilDiv(span * (size - target) * growth, t);
  return fee > 1000n ? fee : 1000n;
}

/** Stroops of rent for `bytes` kept `ledgers` ledgers (rent_fee_for_size_and_ledgers). */
export const rentFor = (bytes, ledgers, perKb, denominator) => ceilDiv(bytes * perKb * ledgers, 1024n * denominator);
