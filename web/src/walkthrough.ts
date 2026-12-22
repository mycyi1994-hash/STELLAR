// Fixed $100 NAV. Dollar balances in seven-decimal units, positions valued at NAV. Practice only.
// Buys and sells both queue first and fill at the next price, as on the real vault; the guard can
// hold either fill.
export type Fault = "none" | "gap" | "closed" | "stale";
export type State = {
  repaid: boolean;
  cash: number;
  /** Dollars reserved by a queued buy. */
  escrow: number;
  /** sMAG7 (dollar units at $100 NAV) reserved by a queued sell. */
  escrowShares: number;
  position: number;
  debt: number;
  fees: number;
  fault: Fault;
  online: boolean[];
  history: string[];
  completed: boolean;
  /** The loan steps were skipped on purpose. */
  skipped: boolean;
};
export type Action =
  | { type: "buy"; amount: number }
  | { type: "fault"; value: Fault }
  | { type: "switch"; index: number }
  | { type: "settle" | "cancel" | "borrow" | "repay" | "sell" | "skip" };

export const unit = 10_000_000;
export const initial: State = {
  repaid: false,
  cash: 1000 * unit,
  escrow: 0,
  escrowShares: 0,
  position: 0,
  debt: 0,
  fees: 0,
  fault: "none",
  online: [true, true, true],
  history: [],
  completed: false,
  skipped: false,
};
export const dollars = (n: number) =>
  "$" + (n / unit).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fee = (amount: number) => Math.floor((amount * 30) / 10000);
/** The practice loan: 40% of the sMAG7 value, against a 47.5% limit (Blend's 50% collateral factor x 95%). */
export const LTV = 40;
export const LIMIT = 47.5;
/** How far sMAG7 can fall before the loan reaches the limit: 1 - 40 / 47.5, about 16%. */
export const FALL = Math.round((1 - LTV / LIMIT) * 100);
export const loan = (s: State) => Math.floor((s.position * LTV) / 100);
/** The three practice sources, named as in the live guard (the app calls them sources, never signers). */
export const SOURCE_NAMES = ["Coinbase", "Binance", "Arbitrum"] as const;
/** The simulated NVDA quotes (Coinbase, Binance, Arbitrum). With a source gap no two agree. */
export const nvda = (gap: boolean) => (gap ? [100, 104, 108] : [100, 100, 100]);
/** The smallest gap between any two quotes, in percent of the lower one: the guard needs it within its limit. */
export function sourceGap(q: number[]) {
  let min = Infinity;
  for (let i = 0; i < q.length; i++)
    for (let j = i + 1; j < q.length; j++) min = Math.min(min, (Math.abs(q[i] - q[j]) / Math.min(q[i], q[j])) * 100);
  return min;
}
export function hold(s: State) {
  if (s.fault === "closed") return "US market closed.";
  if (s.fault === "stale") return "Price 6 min old. Max 5 min.";
  const on = s.online.filter(Boolean).length;
  if (on < 2) return on === 0 ? "No sources live. Need 2." : `Only ${on} of 3 sources live. Need 2.`;
  if (s.fault === "gap") return "NVDA's prices disagree: no sMAG7 price.";
  return "";
}
export function advance(s: State, a: Action): State {
  const record = (text: string, change: Partial<State>) => ({ ...s, ...change, history: [text, ...s.history] });
  const pending = s.escrow || s.escrowShares;
  switch (a.type) {
    case "fault":
      return { ...s, fault: a.value };
    case "switch":
      return { ...s, online: s.online.map((v, i) => (i === a.index ? !v : v)) };
    case "buy":
      if (
        s.position ||
        pending ||
        !Number.isInteger(a.amount) ||
        a.amount < 25 * unit ||
        a.amount % unit !== 0 ||
        a.amount > s.cash
      )
        return s;
      return record("Buy order queued · " + dollars(a.amount), {
        cash: s.cash - a.amount,
        escrow: a.amount,
        completed: false,
        repaid: false,
        skipped: false,
      });
    case "cancel":
      if (s.escrow) return record("Buy cancelled · " + dollars(s.escrow) + " refunded", { cash: s.cash + s.escrow, escrow: 0 });
      if (s.escrowShares) return record("Sell cancelled · sMAG7 kept", { position: s.escrowShares, escrowShares: 0 });
      return s;
    case "settle": {
      if (!pending || hold(s)) return s;
      if (s.escrow) {
        const cost = fee(s.escrow);
        return record("Buy filled · " + dollars(cost) + " fee", {
          position: s.escrow - cost,
          fees: s.fees + cost,
          escrow: 0,
        });
      }
      const cost = fee(s.escrowShares);
      return record("Sell filled · " + dollars(cost) + " fee", {
        cash: s.cash + s.escrowShares - cost,
        escrowShares: 0,
        fees: s.fees + cost,
        completed: true,
      });
    }
    case "borrow":
      if (!s.position || s.debt || s.repaid || hold(s)) return s;
      return record("Borrowed · " + dollars(loan(s)), { cash: s.cash + loan(s), debt: loan(s) });
    case "skip":
      // Borrowing is optional: skipping goes straight to the sell step.
      if (!s.position || s.debt || s.repaid || pending) return s;
      return record("Loan skipped", { repaid: true, skipped: true });
    case "repay":
      if (!s.debt) return s;
      return record("Loan repaid · sMAG7 unlocked", { cash: s.cash - s.debt, debt: 0, repaid: true });
    case "sell":
      // Placing a sell is never held: like a buy, it waits in the queue for a price the guard accepts.
      if (!s.position || s.debt || pending) return s;
      return record("Sell order queued · " + (s.position / (100 * unit)).toFixed(4) + " sMAG7", {
        escrowShares: s.position,
        position: 0,
      });
  }
}
