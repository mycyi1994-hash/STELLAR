// Deterministic examples. No account, RPC or wall clock. The fixture uses the same relative
// ages and checks calendar state independently with orbit7-session on the testnet ledger.
export const cases = [
  { id: "fill", name: "Buy sMAG7", control: "Buy order", min: 25, max: 400, step: 5, start: 50, compare: 250, action: "Exceed the cap", unit: "usd" },
  { id: "closed", name: "Weekend", control: "Sunday, Dec 20 · New York", min: 1080, max: 1320, step: 1, start: 1140, compare: 1205, action: "Reopen the market", unit: "clock" },
  { id: "gap", name: "Sources disagree", control: "NVDA check price", min: 9600, max: 10800, step: 1, start: 10500, compare: 10200, action: "Bring prices closer", unit: "cents" },
  { id: "stale", name: "Old price", control: "Quote time vs. reopening", min: -120, max: 120, step: 1, start: -60, compare: 10, action: "Refresh the quote", unit: "minutes" },
  { id: "early", name: "Early close", control: "Thursday, Dec 24 · New York", min: 660, max: 900, step: 1, start: 795, compare: 765, action: "Before the close", unit: "clock" },
  { id: "offline", name: "Relayer offline", control: "Price age", min: 0, max: 600, step: 1, start: 360, compare: 10, action: "Restore the relay", unit: "seconds" },
  { id: "borrow", name: "Borrow on Blend", control: "Loan request", min: 500, max: 12000, step: 1, start: 7976, compare: 9571, action: "Ask for 20% more", unit: "cents" },
  { id: "crash", name: "Market crash", control: "Cumulative index loss", min: 0, max: 75, step: 1, start: 30, compare: 5, action: "Recover to −5%", unit: "loss" },
] as const;
export type Episode = (typeof cases)[number];
export type Scene = { instant: number; marked_price: bigint; confirm_age: number; source_age: number };
export type Settings = {
  config: { components: string[]; fee_bps: number; cap_bps: number; fill_delay: number };
  guard: { max_age: number; max_gap_bps: number; check_max_age: number };
};
export type Result = {
  scene: Scene;
  check: Scene;
  reason: number;
  allowed: boolean;
  decision: string;
  detail: string;
  facts: [string, string][];
  guard: [string, string, boolean][];
};

const cash = (cents: number) => "$" + (cents / 100).toFixed(2);
const pc = (bps: number) => (bps / 100).toFixed(2) + "%";
const minutes = (s: number) => (s % 60 ? s + " s" : s / 60 + " min");
export function display(item: Episode, v: number) {
  switch (item.unit) {
    case "clock": return Math.floor(v / 60) + ":" + String(v % 60).padStart(2, "0");
    case "cents": return cash(v);
    case "usd": return "$" + v;
    case "loss": return (v > 0 ? "−" : "") + v + "%";
    case "minutes": return (v > 0 ? "+" : "") + v + "m";
    case "seconds": return v + " s";
  }
}

const REOPEN = 1_797_814_800; // Sunday, Dec 20 2026 at 20:00 New York
const EARLY = 1_798_135_200; // Thursday, Dec 24 2026 at 13:00 New York
const BUY = 5000;
export function evaluate(item: Episode, value: number, settings: Settings): Result {
  const { id } = item;
  if (!Number.isInteger(value) || value < item.min || value > item.max || (value - item.min) % item.step)
    throw new RangeError("Outside the scenario range.");
  const { fill_delay, fee_bps, cap_bps } = settings.config;
  const { max_age, max_gap_bps, check_max_age } = settings.guard;
  const instant = id === "closed" ? REOPEN + (value - 1200) * 60
    : id === "early" ? EARLY + (value - 780) * 60 : REOPEN + 7200;
  const open = instant >= REOPEN && instant < EARLY;
  const confirm_age = id === "offline" ? value : 0;
  const source_age = id === "stale" ? 7200 - value * 60 : confirm_age;
  const check = id === "gap" ? value : 10000;
  // Soroban truncates the ratio with the check price as denominator.
  const gap = Math.floor(Math.abs(10000 - check) * 10000 / check);
  const fresh = source_age <= instant - REOPEN && confirm_age <= max_age && source_age <= check_max_age;
  const reason = !open ? 4 : !fresh ? 5 : gap > max_gap_bps ? 9 : 0;
  const scene = { instant, marked_price: 10_000_000_000n, confirm_age, source_age };
  const guard: Result["guard"] = [
    ["Session", open ? "Open" : "Closed", open],
    ["Price age", id === "stale" && value < 0 ? "Pre-open" : confirm_age + " s", fresh || !open],
    ["Source gap", pc(gap), gap <= max_gap_bps],
  ];
  const common = { scene, check: { ...scene, marked_price: BigInt(check) * 1_000_000n }, reason, guard };
  function output(allowed: boolean, decision: string, detail: string, facts: Result["facts"]): Result {
    return { ...common, allowed, decision, detail, facts };
  }

  if (id === "borrow" || id === "crash") {
    // The recorded Blend collateral and two reserve factors, with interest ignored.
    const collateral = 19940 * (100 - (id === "crash" ? value : 0)) / 100;
    const debt = id === "borrow" ? value : 7976;
    const limit = collateral * 475 / 1000;
    const ok = debt <= limit;
    const info: Result["facts"] = [
      ["Collateral", cash(collateral)], ["Debt limit", cash(Math.floor(limit))], ["Health ratio", (limit / debt).toFixed(3) + "×"],
    ];
    if (id === "borrow") return output(ok, ok ? "Within limit" : "Loan refused",
      "Blend counts 50% of collateral and weights debt by 1 ÷ 0.95: a 47.5% ceiling.", info);
    const gain = 80000 * value / 100;
    return output(ok, ok ? "Debt covered" : "At risk",
      "With $79.76 owed, falling prices shrink coverage; an unhedged $80,000 pool gains $" +
      gain.toLocaleString("en-US") + ".", info);
  }

  const buy = id === "fill" ? value * 100 : BUY;
  const fee = buy * fee_bps / 10000;
  const shares = (buy - fee) / 10000; // $100 NAV
  const capped = (buy - fee) * 10000 > (30000 + fee) * cap_bps;
  const facts: Result["facts"] = [["Order", cash(buy)], ["Fee", "$" + (fee / 100).toFixed(fee % 1 === 0 ? 2 : 3)], ["sMAG7 minted", capped ? "0" : shares.toFixed(4)]];
  if (id === "fill" && capped) return output(false, "Refunded", "Over " + pc(cap_bps) + " of a new $300 pool's value, so the whole order is refunded.", [["Order", cash(buy)], ["Fee charged", "$0.00"], ["Refund", cash(buy)]]);
  // The vault fills at a live price confirmed at least fill_delay after the order (is_ready in the
  // weighted vault); it need not be the first such check, so the line does not say "first".
  const completed = "Fills at a price confirmed " + fill_delay + " s or more after the order.";
  if (id === "fill") return output(true, "Filled", completed, facts);
  let why: string;
  if (id === "closed") {
    why = "The feed session reopens Sunday 20:00 New York. The order waits until then.";
    facts.splice(1, 2, ["Reopens", "20:00 New York"], ["Order time", display(item, value) + " New York"]);
  } else if (id === "early") {
    why = "Dec 24 closes at 13:00 New York. A fresh quote cannot reopen it.";
    facts.splice(1, 2, ["Early close", "13:00 New York"], ["Order time", display(item, value) + " New York"]);
  } else if (id === "stale") {
    why = "A fresh heartbeat cannot revive a price set before the session opened.";
    facts.splice(1, 2, ["Session opens", "20:00 New York"], ["Price set", display(cases[1], 1200 + value) + " New York"]);
  } else if (id === "offline") {
    why = "The price is over " + minutes(max_age) + " old. The order waits for the relayer.";
    facts.splice(1, 2, ["Price age", value + " s"], ["Max age", minutes(max_age)]);
  } else {
    why = "NVDA is " + pc(gap) + " from its check price. One stock over " + pc(max_gap_bps) + " holds the basket.";
    facts.splice(0, 3, ["NVDA primary", "$100.00"], ["NVDA check", cash(check)], ["Max source gap", pc(max_gap_bps)]);
  }
  return output(!reason, reason ? "Order held" : "Filled", reason ? why : completed, facts);
}
