// Fixed $100 NAV. Dollar balances in seven-decimal units, positions valued at NAV. Demo only.
export type Fault = "none" | "gap" | "closed" | "stale";
export type State = {
  repaid: boolean;
  cash: number;
  escrow: number;
  position: number;
  debt: number;
  fees: number;
  fault: Fault;
  online: boolean[];
  history: string[];
  completed: boolean;
};
export type Action =
  | { type: "buy"; amount: number }
  | { type: "fault"; value: Fault }
  | { type: "switch"; index: number }
  | { type: "settle" | "cancel" | "borrow" | "repay" | "sell" };

export const unit = 10_000_000;
export const initial: State = {
  repaid: false,
  cash: 1000 * unit,
  escrow: 0,
  position: 0,
  debt: 0,
  fees: 0,
  fault: "none",
  online: [true, true, true],
  history: [],
  completed: false,
};
export const dollars = (n: number) =>
  "$" + (n / unit).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fee = (amount: number) => Math.floor((amount * 30) / 10000);
export const loan = (s: State) => Math.floor((s.position * 40) / 100);
export function hold(s: State) {
  if (s.fault === "closed") return "Session closed. Wait for the next open.";
  if (s.fault === "stale") return "Last confirmation 360s ago. Limit 300s.";
  if (s.online.filter(Boolean).length < 2) return "No fresh quorum. Bring a second signer online.";
  if (s.fault === "gap") return "NVDA gap 4.76% exceeds the 3% limit.";
  return "";
}
export function advance(s: State, a: Action): State {
  const record = (text: string, change: Partial<State>) => ({ ...s, ...change, history: [text, ...s.history] });
  switch (a.type) {
    case "fault":
      return { ...s, fault: a.value };
    case "switch":
      return { ...s, online: s.online.map((v, i) => (i === a.index ? !v : v)) };
    case "buy":
      if (
        s.position ||
        s.escrow ||
        !Number.isInteger(a.amount) ||
        a.amount < 25 * unit ||
        a.amount % unit !== 0 ||
        a.amount > s.cash
      )
        return s;
      return record(dollars(a.amount) + " reserved for purchase", {
        cash: s.cash - a.amount,
        escrow: a.amount,
        completed: false,
        repaid: false,
      });
    case "cancel":
      if (!s.escrow) return s;
      return record("Order cancelled · full refund", { cash: s.cash + s.escrow, escrow: 0 });
    case "settle": {
      if (!s.escrow || hold(s)) return s;
      const cost = fee(s.escrow);
      return record("Order filled · " + dollars(cost) + " fee", {
        position: s.escrow - cost,
        fees: s.fees + cost,
        escrow: 0,
      });
    }
    case "borrow":
      if (!s.position || s.debt || s.repaid || hold(s)) return s;
      return record(dollars(loan(s)) + " borrowed on Blend", { cash: s.cash + loan(s), debt: loan(s) });
    case "repay":
      if (!s.debt) return s;
      return record("Debt repaid · collateral released", { cash: s.cash - s.debt, debt: 0, repaid: true });
    case "sell": {
      if (!s.position || s.debt || hold(s)) return s;
      const cost = fee(s.position);
      return record("Sold at next quote · " + dollars(cost) + " fee", {
        cash: s.cash + s.position - cost,
        position: 0,
        fees: s.fees + cost,
        completed: true,
      });
    }
  }
}
