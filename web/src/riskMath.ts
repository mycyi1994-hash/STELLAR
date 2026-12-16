// Dollar P/L of a constant number of outstanding shares. The offset is an
// external long position in the same basket, never a credit to vault assets.
export type Scenario = {
  equity: number;
  claims: number;
  hedgePct: number;
  frictionBps: number;
  carryPct: number;
};
export function mark(s: Scenario, ratio: number, seconds: number, turnover = 0) {
  const hedge = (s.claims * s.hedgePct) / 100;
  const openClose = (hedge * (1 + ratio) * s.frictionBps) / 10000;
  const financing = (hedge * (s.carryPct / 100) * seconds) / (365 * 86400);
  const rebalanceCost = (hedge * turnover * s.frictionBps) / 10000;
  const cost = openClose + financing + rebalanceCost;
  const naked = s.claims * (1 - ratio) || 0;
  const net = naked + hedge * (ratio - 1) - cost;
  return {
    hedge,
    cost,
    openClose,
    financing,
    rebalanceCost,
    naked,
    net,
    vaultEquity: s.equity + naked,
    combinedEquity: s.equity + net,
  };
}

// A factory-vault policy preview at $100 NAV. Inputs in seven-decimal USDC
// units. Only the issuance cap is tested here. PriceGuard also gates every fill.
export function policy(equity: bigint, claims: bigint, gapBps: number, baseBps = 30, orderUsd = 1000) {
  const cap = Math.floor((8000 * (600 - Math.min(300, gapBps))) / 600);
  const capacity = (equity * BigInt(cap)) / 10000n;
  const use = claims === 0n ? 0n : claims >= capacity ? 10000n : (claims * 10000n) / capacity;
  const buy = baseBps + Number((use * use) / 1000000n);
  const amount = BigInt(orderUsd) * 10_000_000n;
  const fee = (amount * BigInt(buy)) / 10000n;
  const reserve = (fee * 2000n) / 10000n;
  const newClaims = ((amount - fee) / 100n) * 100n;
  const newEquity = equity + amount - newClaims - reserve;
  const passes = equity > 0n && (claims + newClaims) * 10000n <= newEquity * BigInt(cap);
  return {
    cap,
    buy,
    reserve: Number(reserve) / 1e7,
    passes,
    fee: Number(fee) / 1e7,
    room: Math.max(0, Number(capacity - claims) / 1e7),
  };
}

// The draft holds fixed units between rebalances. Reprice each position using
// only information available at the current mark. The optional rebalance occurs
// at the first recorded price at or after the configured minimum interval.
export function basketReplay(
  h: { names: string[]; marks: { t: number; r: number; legs: number[] }[] },
  plan: { components: string[]; weights_bps: number[]; rebalance_interval: number } | null,
) {
  if (!plan) return h.marks.map(({ t, r }) => ({ t, r, turnover: 0 }));
  const fractions = h.names.map((name) => (plan.weights_bps[plan.components.indexOf(name)] ?? 0) / 10000);
  let last = h.marks[0].t;
  let turnover = 0;
  let units = fractions;
  return h.marks.map(({ t, legs }) => {
    const r = units.reduce((sum, u, i) => sum + u * legs[i], 0);
    // Unwind this sample before any rebalance at the same price.
    const point = { t, r, turnover };
    if (t - last >= plan.rebalance_interval) {
      last = t;
      turnover += units.reduce((sum, u, i) => sum + Math.abs(u * legs[i] - r * fractions[i]), 0);
      units = fractions.map((w, i) => (r * w) / legs[i]);
    }
    return point;
  });
}

// Fixed-unit balance sheet. The hedge sits outside the vault. Withdrawals cannot use it.
export function shock(equity:number, claims:number, weight:number, move:number, exitPct:number, halted:boolean, capBps=8000) {
  if (![equity,claims,weight,move,exitPct,capBps].every(Number.isFinite) ||
      claims<0 || weight<0 || weight>1 || move < -100 || exitPct<0 || exitPct>100 || capBps<=0 || capBps>10000)
    throw new RangeError("Invalid stress inputs");
  const ratio=1+weight*move/100;
  const adjusted=claims*ratio;
  const pnl=claims-adjusted;
  const after=equity+pnl;
  const capacity=halted?0:Math.max(0,after-adjusted*10000/capBps);
  const requested=Math.max(0,after)*exitPct/100;
  const allowed=!halted && after>0 && requested<=capacity;
  return {ratio,pnl,after,capacity,requested,allowed,coverage:adjusted>0?(claims+equity)/adjusted:null};
}
