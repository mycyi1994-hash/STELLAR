// Deterministic examples. No account, RPC or wall clock. The fixture uses the same relative
// ages and checks calendar state independently with orbit7-session on the testnet ledger.
export const cases = [
  { id: "fill", name: "Buy sMAG7", control: "Buy order", min: 25, max: 400, step: 5, start: 50, compare: 250, action: "Exceed the cap", unit: "usd" },
  { id: "closed", name: "Weekend", control: "Sunday, Dec 20 · New York", min: 1080, max: 1320, step: 1, start: 1140, compare: 1205, action: "Reopen the market", unit: "clock" },
  { id: "outvoted", name: "One source wrong", control: "Coinbase NVDA price", min: 8500, max: 11500, step: 1, start: 11000, compare: 11000, action: "Binance wrong too", unit: "cents" },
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
  /** A third voting input (the Arbitrum check source), only in the three-source scene. */
  third?: Scene;
  /** NVDA's price in cents when it is priced, else null (three-source scene only). */
  price?: number | null;
  /** The chain's answer when the testnet ledger is outside regular NYSE hours and the check sits out. */
  offHours?: { reason: number; price: number | null };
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
const MONDAY = REOPEN + 52_200; // Monday, Dec 21 2026 at 10:30 New York: regular hours
const BUY = 5000;
const WHEN = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** When a scene is set, as shown next to its title: "Mon, Dec 21, 10:30 New York (regular hours)". */
export function sceneWhen(instant: number) {
  return `${WHEN.format(new Date(instant * 1000))} New York (${isRegular(instant) ? "regular hours" : "outside regular hours"})`;
}
const SOURCES = ["Coinbase", "Binance", "Arbitrum"] as const;
// The guard's pairs, in its order: the first fresh pair within the gap limit prices with its first source.
const PAIRS = [[0, 1], [0, 2], [1, 2]] as const;
// Soroban truncates the ratio with the second price of the pair as denominator.
const gapBps = (x: number, y: number) => Math.floor(Math.abs(x - y) * 10000 / y);
/** PriceGuard's two-of-three vote for one stock (`judge` in contracts/guard). Prices in cents. */
export function vote(prices: number[], fresh: boolean[], maxGap: number) {
  for (const [a, b] of PAIRS) {
    const g = gapBps(prices[a], prices[b]);
    if (fresh[a] && fresh[b] && g <= maxGap) return { reason: 0, pair: [a, b], gap: g, price: prices[a] };
  }
  const order = [0, 1, 2].filter((s) => fresh[s]);
  if (order.length < 2) return { reason: 5, pair: [] as number[], gap: 0, price: null };
  return { reason: 9, pair: [] as number[], gap: gapBps(prices[order[0]], prices[order[1]]), price: null };
}

// --- Regular NYSE hours, ported from contracts/session (`is_regular`), so the probe can tell whether
// the testnet ledger lets the check source vote. Integer day numbers since 1970-01-01.
const BEFORE = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const div = (a: number, b: number) => Math.floor(a / b);
const leaps = (y: number) => div(y, 4) - div(y, 100) + div(y, 400);
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const date = (y: number, m: number, d: number) =>
  (y - 1970) * 365 + leaps(y - 1) - leaps(1969) + BEFORE[m - 1] + (m > 2 && isLeap(y) ? 1 : 0) + d - 1;
function yearOf(day: number) { let y = 1970 + div(day, 366); while (date(y + 1, 1, 1) <= day) y++; return y; }
const weekday = (day: number) => (day + 4) % 7;
const nth = (y: number, m: number, wd: number, n: number) => { const f = date(y, m, 1); return f + (wd + 7 - weekday(f)) % 7 + 7 * (n - 1); };
const observed = (day: number) => weekday(day) === 6 ? day - 1 : weekday(day) === 0 ? day + 1 : day;
function easter(y: number) {
  const a = y % 19, b = div(y, 100), c = y % 100;
  const h = (19 * a + b - div(b, 4) - div(b - div(b + 8, 25) + 1, 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * div(c, 4) - h - c % 4) % 7;
  const n = h + l - 7 * div(a + 11 * h + 22 * l, 451) + 114;
  return date(y, div(n, 31), n % 31 + 1);
}
function holiday(day: number) {
  const y = yearOf(day), ny = date(y, 1, 1), last = date(y, 5, 31);
  return (weekday(ny) !== 6 && day === observed(ny)) || day === nth(y, 1, 1, 3) || day === nth(y, 2, 1, 3)
    || day === easter(y) - 2 || day === last - (weekday(last) + 6) % 7 || day === observed(date(y, 6, 19))
    || day === observed(date(y, 7, 4)) || day === nth(y, 9, 1, 1) || day === nth(y, 11, 4, 4)
    || day === observed(date(y, 12, 25));
}
/** Whether a unix time falls in regular NYSE hours (09:30 to 16:00 New York, 13:00 on an early close). */
export function isRegular(t: number) {
  const y = yearOf(div(t, 86400));
  const dst = t >= nth(y, 3, 0, 2) * 86400 + 7 * 3600 && t < nth(y, 11, 0, 1) * 86400 + 6 * 3600;
  const local = t - (dst ? 4 : 5) * 3600, day = div(local, 86400), minute = div(local % 86400, 60);
  const early = day === nth(yearOf(day), 11, 4, 4) + 1
    || (weekday(day) >= 1 && weekday(day) <= 4 && (day === date(yearOf(day), 7, 3) || day === date(yearOf(day), 12, 24)));
  const trading = day >= date(2026, 1, 1) && day < date(2036, 1, 1) && weekday(day) % 6 !== 0 && !holiday(day);
  return trading && minute >= 570 && minute < (early ? 780 : 960);
}

export function evaluate(item: Episode, value: number, settings: Settings, opts: { both?: boolean } = {}): Result {
  const { id } = item;
  if (!Number.isInteger(value) || value < item.min || value > item.max || (value - item.min) % item.step)
    throw new RangeError("Outside the scenario range.");
  const { fill_delay, fee_bps, cap_bps } = settings.config;
  const { max_age, max_gap_bps, check_max_age } = settings.guard;
  const instant = id === "closed" ? REOPEN + (value - 1200) * 60
    : id === "early" ? EARLY + (value - 780) * 60 : id === "outvoted" ? MONDAY : REOPEN + 7200;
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

  if (id === "outvoted") {
    // Coinbase (primary) moves; Binance (backup) stays at $100 or, when also wrong, moves the other way.
    // Arbitrum (check) stays at $100 and votes in regular hours only.
    const prices = [value, opts.both ? 20000 - value : 10000, 10000];
    const v = vote(prices, [true, true, true], max_gap_bps);
    const off = vote(prices, [true, true, false], max_gap_bps);
    const [a, b] = v.pair;
    const at = (cents: number) => ({ ...scene, marked_price: BigInt(cents) * 1_000_000n });
    return {
      scene: at(prices[0]), check: at(prices[1]), third: at(prices[2]), reason: v.reason, price: v.price,
      offHours: { reason: off.reason, price: off.price },
      allowed: !v.reason,
      decision: v.reason ? "Price held" : "NVDA at " + cash(v.price!),
      detail: v.reason ? "No two sources agree within " + pc(max_gap_bps) + ", so NVDA is held."
        : a ? "Binance and Arbitrum agree, so they outvote Coinbase."
        : SOURCES[a] + " and " + SOURCES[b] + " agree within " + pc(max_gap_bps) + ", so " + SOURCES[a] + " prices NVDA.",
      facts: SOURCES.map((name, i) => [name, cash(prices[i])]),
      guard: [
        ["Session", "Regular hours", true],
        ["Agreeing pair", v.reason ? "None" : SOURCES[a] + " + " + SOURCES[b], !v.reason],
        ["Source gap", pc(v.gap), v.gap <= max_gap_bps],
      ],
    };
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
