import type { Fill, Holdings, Pool } from "./chain";

// Pool math, mirroring contracts/index/src/lib.rs (lp_deposit, lp_withdraw, lp_value, fill).
// All amounts are 7-decimal fixed point; every division truncates, as the contract's i128 `/` does.

const D7 = 10_000_000n;
const BPS = 10_000n;
const PRICE_SCALE = 100_000_000n;

// lp_withdraw requires claims <= remaining equity * cap / 10,000.
// Round required equity up and never offer more than the holder's share.
export function exitLimit(p: Pick<Pool, "liability" | "lp_equity">, h: Pick<Holdings, "lpValue">, capBps: number) {
  if (capBps <= 0 || p.lp_equity <= 0n || h.lpValue <= 0n) return 0n;
  const cap = BigInt(capBps);
  const room = p.lp_equity - (p.liability * 10000n + cap - 1n) / cap;
  return room < 0n ? 0n : room < h.lpValue ? room : h.lpValue;
}

// An LP move pays the trade fee on the holders' claims it takes over (deposit) or hands back
// (withdrawal): `part` of `whole` of the pool's liability. Nothing when holders are owed nothing.
export function lpFee(liability: bigint, part: bigint, whole: bigint, feeBps: number) {
  if (liability <= 0n || whole <= 0n || part <= 0n) return 0n;
  return (((liability * part) / whole) * BigInt(feeBps)) / 10000n;
}

/** LP shares the first deposit leaves in the pool for good, held by no one (0.1 share). */
export const LP_LOCKED = 1_000_000n;
type PoolNow = Pick<Pool, "liability" | "lp_equity" | "lp_supply">;

/** What `lp_deposit(usdIn)` mints and charges, and the depositor's `lp_value` right after, at
 * the pool's current reading. The first deposit mints 1:1 less the locked
 * 0.1 share, and pays no fee. */
export function lpDeposit(p: PoolNow, lp: bigint, usdIn: bigint, feeBps: number) {
  // The contract refuses a deposit into a deficit (and, past the first LP, into zero equity).
  if (usdIn <= 0n || p.lp_equity < 0n || (p.lp_supply > 0n && p.lp_equity === 0n)) return { shares: 0n, fee: 0n, after: 0n };
  let shares = usdIn > LP_LOCKED ? usdIn - LP_LOCKED : 0n;
  let fee = 0n;
  if (p.lp_supply > 0n) {
    fee = lpFee(p.liability, usdIn, p.lp_equity + usdIn, feeBps);
    if (fee > usdIn) fee = usdIn;
    shares = ((usdIn - fee) * p.lp_supply) / (p.lp_equity + fee);
  }
  const supply = (p.lp_supply > 0n ? p.lp_supply : LP_LOCKED) + shares;
  const equity = p.lp_equity + usdIn;
  const after = supply > 0n ? ((lp + shares) * equity) / supply : 0n;
  return { shares, fee, after };
}

/** What `lp_withdraw(lpShares)` pays out and charges, and the holder's `lp_value` right after. */
export function lpWithdraw(p: PoolNow, lp: bigint, lpShares: bigint, feeBps: number) {
  if (lpShares <= 0n || p.lp_supply <= 0n || p.lp_equity <= 0n) return { usd: 0n, fee: 0n, after: 0n };
  const owed = (lpShares * p.lp_equity) / p.lp_supply;
  let fee = lpFee(p.liability, lpShares, p.lp_supply, feeBps);
  if (fee > owed) fee = owed;
  const usd = owed - fee;
  const supply = p.lp_supply - lpShares;
  const equity = p.lp_equity - usd;
  const after = supply > 0n && equity > 0n ? ((lp - lpShares) * equity) / supply : 0n;
  return { usd, fee, after };
}

/** Pool value per LP share, to 7 decimals. The first deposit makes one per dollar (0.1 of them locked), so it starts at $1. */
export function sharePrice(p: Pick<Pool, "lp_equity" | "lp_supply">): number | null {
  if (p.lp_supply <= 0n) return null;
  const e = p.lp_equity < 0n ? 0n : p.lp_equity;
  return Number((e * D7) / p.lp_supply) / 1e7;
}

/** The trade fees the pool kept on `fills` (the vault's recent fills), exactly as `fill` charged
 * them: a buy pays fee_bps of its dollars; a sell, fee_bps of its gross (shares × NAV). Null when a
 * sell's gross cannot be rebuilt from the record (an insolvent-pool payout), so nothing is guessed. */
export function tradeFees(fills: Pick<Fill, "buy" | "usd" | "shares" | "nav">[], feeBps: number): bigint | null {
  if (!fills.length) return null;
  const bps = BigInt(feeBps);
  let sum = 0n;
  for (const f of fills) {
    if (f.buy) {
      sum += (f.usd * bps) / BPS;
    } else {
      const gross = (f.shares * f.nav) / PRICE_SCALE;
      const fee = (gross * bps) / BPS;
      if (gross - fee !== f.usd) return null;
      sum += fee;
    }
  }
  return sum;
}

/** Pool assets − owed = pool value, rounded so the shown numbers add up. Whole dollars when all
 * three are $1,000 or more, cents otherwise; the shown value is the difference of the shown
 * inputs, which is never more than one unit from the rounded true value. */
export function equation(assets: bigint, liability: bigint, equity: bigint) {
  const big = 1000n * D7;
  const dp = assets >= big && liability >= big && equity >= big ? 0 : 2;
  const unit = dp === 0 ? D7 : D7 / 100n;
  const r = (x: bigint) => (x < 0n ? -((-x + unit / 2n) / unit) : (x + unit / 2n) / unit);
  const a = r(assets);
  const b = r(liability);
  const c = a - b;
  const off = c - r(equity);
  // equity is assets − liability on chain, so this always holds; if it ever did not, show the
  // chain's own value rather than a difference that hides it.
  return { dp, assets: a * unit, liability: b * unit, value: off >= -1n && off <= 1n ? c * unit : equity };
}
