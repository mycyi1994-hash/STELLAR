import { test } from "node:test";
import assert from "node:assert/strict";
import { aprText, borrowApr, rateAt, used, bundle, byDay, nyClock, nyDay, parseShape, pctOf, pnl, pricedWhole, repayPlan, tenths, trades, worth, NEW_SHAPE } from "../src/portfolioModel.ts";

const D = 10_000_000n;
const NAV = 10_000_000_000n; // $100.00, 8 decimals
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

test("allocation shares always add up to exactly 100.0%", () => {
  // The audit's case: $995 cash and a $5 open order rounded to 100% + 0.5% = 100.5%.
  assert.deepEqual(tenths([995n * D, 5n * D]), [995, 5]);
  // Thirds: largest remainder hands the spare tenth to one row.
  const t = tenths([1n, 1n, 1n]);
  assert.equal(sum(t), 1000);
  assert.deepEqual([...t].sort(), [333, 333, 334]);
  for (const vs of [[1n, 2n, 3n, 4n, 5n, 6n, 7n], [123_456n, 7n, 99_999_999n], [250n, 750n], [1n, 999_999n]]) assert.equal(sum(tenths(vs)), 1000);
  // A sliver shows as 0.1%, never 0.0%, and the total stays 100.0.
  const s = tenths([1n, 999_999n]);
  assert.deepEqual(s, [1, 999]);
  // Nothing held: no shares; zero and negative values take none.
  assert.deepEqual(tenths([0n, 0n]), [0, 0]);
  assert.deepEqual(tenths([0n, 5n, -3n]), [0, 1000, 0]);
  assert.equal(pctOf(995), "99.5");
  assert.equal(pctOf(1000), "100.0");
});

test("each vault's order is folded into its own outcome", async () => {
  const { trades } = await import("../src/portfolioModel.ts");
  // Newest first: sNVDA's fill, sMAG7's fill, then the two buy orders, sMAG7's placed last.
  const items = [
    { id: "4", kind: "fill", at: 4, tx: "", buy: true, usd: 25n * D, shares: D, token: "sNVDA" },
    { id: "3", kind: "fill", at: 3, tx: "", buy: true, usd: 50n * D, shares: D },
    { id: "2", kind: "order", at: 2, tx: "", buy: true, usd: 50n * D },
    { id: "1", kind: "order", at: 1, tx: "", buy: true, usd: 25n * D, token: "sNVDA" },
  ];
  const rows = trades(items, false);
  assert.deepEqual(rows.map((r) => [r.state, r.a.id, r.order?.id]), [["filled", "4", "1"], ["filled", "3", "2"]]);
});

test("account value counts sMAG7 on Blend and Blend cash, and subtracts the loan; Cash stays Circle's USDC", () => {
  const h = { usd: 750n * D, shares: 0n, lp: 0n, lpValue: 0n, order: null, ready: false };
  const loan = { collateral: 25n * D / 10n, debt: 80n * D, cash: 80n * D, price: NAV, limit: 0n };
  const w = worth(h, loan, NAV);
  assert.equal(w.shares, 25n * D / 10n);
  assert.equal(w.total, 250n * D + 830n * D - 80n * D);
  assert.deepEqual(w.parts.map((p) => p.key), ["smag7", "usd", "blendUsd", "loan"]);
  // Cash is the test USDC the vault takes (the Market ticket's figure); the borrowed Blend USDC is its own row.
  assert.equal(w.parts.find((p) => p.key === "usd").v, h.usd);
  assert.equal(w.parts.find((p) => p.key === "blendUsd").v, 80n * D);
  assert.equal(w.parts.find((p) => p.key === "loan").v, -80n * D);
  assert.equal(w.parts.find((p) => p.key === "loan").tenths, null);
  assert.equal(sum(w.parts.filter((p) => p.tenths !== null).map((p) => p.tenths)), 1000);
  // Before the Blend read, or with nothing there, the same account is just cash.
  assert.equal(worth(h, null, NAV).total, 750n * D);
  // An open buy is the cash it locked; an open sell, the sMAG7 it locked at the price.
  const buy = worth({ ...h, usd: 995n * D, order: { buy: true, amount: 5n * D, placed_at: 0n } }, null, NAV);
  assert.deepEqual(buy.parts.map((p) => [p.key, p.tenths]), [["usd", 995], ["order", 5]]);
  const sell = worth({ ...h, usd: 0n, order: { buy: false, amount: D, placed_at: 0n } }, null, NAV);
  assert.equal(sell.total, 100n * D);
  // Liquidity in the sMAG7 / USDC pool: its sMAG7 at the price and its dollars, as one row.
  const lp = worth({ ...h, bins: { x: D, y: 50n * D } }, null, NAV);
  assert.equal(lp.total, 750n * D + 150n * D);
  assert.deepEqual(lp.parts.map((p) => p.key), ["usd", "bins"]);
  assert.equal(lp.parts.find((p) => p.key === "bins").v, 150n * D);
  assert.equal(worth({ ...h, bins: { x: 0n, y: 0n } }, null, NAV).parts.some((p) => p.key === "bins"), false);
  // The baskets' and single stocks' tokens are one row, at the worth their vaults give them.
  const more = worth(h, null, NAV, 40n * D);
  assert.equal(more.total, 750n * D + 40n * D);
  assert.deepEqual(more.parts.map((p) => p.key), ["products", "usd"]);
  // What is owed against them on their own Blend pool is part of the loan row.
  const owing = worth(h, { ...loan, debt: 80n * D }, NAV, 40n * D, 15n * D);
  assert.equal(owing.parts.find((p) => p.key === "loan").v, -95n * D);
  assert.equal(worth(h, null, NAV, 40n * D, 15n * D).total, 750n * D + 40n * D - 15n * D);
  // Deposits in the other tokens' vaults are with sMAG7's vault's, in the same row.
  const vaults = worth({ ...h, lpValue: 10n * D }, null, NAV, 0n, 0n, 25n * D);
  assert.equal(vaults.parts.find((p) => p.key === "pool").v, 35n * D);
  assert.equal(vaults.total, worth({ ...h, lpValue: 10n * D }, null, NAV).total + 25n * D);
  // Dollars supplied to the lending pool are a row of their own, and count.
  const lent = worth(h, null, NAV, 0n, 0n, 0n, 60n * D);
  assert.equal(lent.parts.find((p) => p.key === "lent").v, 60n * D);
  assert.equal(lent.total, 750n * D + 60n * D);
  assert.equal(worth(h, null, NAV).parts.some((p) => p.key === "lent"), false);
  // sMAG7 posted on the pool that lends the app's dollar still counts as sMAG7, and that pool's one debt is owed once.
  const moved = worth(h, null, NAV, 0n, 30n * D, 0n, 0n, D);
  assert.equal(moved.shares, h.shares + D);
  assert.equal(moved.posted, D);
  assert.equal(moved.total, worth(h, null, NAV).total + (D * NAV) / 100_000_000n - 30n * D);
  // A repay leaves a sliver of debt under a cent: no loan row.
  assert.equal(worth(h, { ...loan, debt: 99_999n }, NAV).parts.some((p) => p.key === "loan"), false);
});

const ev = (id, kind, extra = {}) => ({ id: String(id).padStart(3, "0"), kind, at: 1_766_000_000 + id * 60, tx: `t${id}`, ...extra });

test("an order and its outcome read as one trade", () => {
  // Newest first, as the feed comes: cash in, buy, cancel.
  const items = [ev(3, "cancel", { buy: true, usd: 5n * D }), ev(2, "order", { buy: true, usd: 5n * D }), ev(1, "cash_in", { usd: 1000n * D })];
  const rows = trades(items, false);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].kind, "trade");
  assert.equal(rows[0].state, "cancelled");
  assert.equal(rows[0].order.id, "002");
  assert.equal(rows[1].a.kind, "cash_in");

  // A fill takes its order; a later open order is the one queued.
  const later = [ev(6, "order", { buy: true, usd: 25n * D }), ev(5, "fill", { buy: true, usd: 250n * D, shares: D }), ev(4, "order", { buy: true, usd: 250n * D }), ...items];
  const r2 = trades(later, true);
  assert.deepEqual(r2.map((r) => r.kind === "trade" ? r.state : r.a.kind), ["queued", "filled", "cancelled", "cash_in"]);
  assert.equal(r2[1].order.id, "004");
  // No open order on the account: nothing shows as queued (no pending mark on a closed order).
  assert.deepEqual(trades(later, false).map((r) => r.kind === "trade" ? r.state : r.a.kind), ["open", "filled", "cancelled", "cash_in"]);

  // A refund pairs with an order on its own side only.
  const sides = [ev(9, "refund", { buy: false, shares: D, reason: 12 }), ev(8, "order", { buy: true, usd: D }), ev(7, "order", { buy: false, shares: D })];
  const r3 = trades(sides, true);
  assert.equal(r3.length, 2);
  assert.equal(r3[0].state, "refunded");
  assert.equal(r3[0].order.id, "007");
  assert.equal(r3[1].state, "queued");
  assert.equal(r3[1].a.id, "008");
});

test("activity times use the New York clock and New York days", () => {
  // 2026-12-19 19:32 UTC is 14:32 in New York (EST).
  const t = Date.UTC(2026, 11, 19, 19, 32) / 1000;
  assert.equal(nyClock(t), "14:32");
  assert.equal(nyDay(t, t + 60), "Today");
  // 03:00 UTC on Dec 20 is still Dec 19 in New York.
  assert.equal(nyDay(t, Date.UTC(2026, 11, 20, 3, 0) / 1000), "Today");
  assert.equal(nyDay(t, t + 86400), "Yesterday");
  assert.equal(nyDay(t, t + 3 * 86400), "Dec 19");
  assert.equal(nyDay(Date.UTC(2025, 10, 14, 17) / 1000, t), "Nov 14, 2025");
  const groups = byDay([{ at: t }, { at: t - 60 }, { at: t - 86400 }], (x) => x.at, t + 60);
  assert.deepEqual(groups.map((g) => [g.label, g.rows.length]), [["Today", 2], ["Yesterday", 1]]);
});

test("a saved page shape is read defensively", () => {
  assert.deepEqual(parseShape(null), NEW_SHAPE);
  assert.deepEqual(parseShape("{bad"), NEW_SHAPE);
  assert.deepEqual(parseShape(JSON.stringify({ rows: 3, under: true, first: false, borrow: "loan", order: false })), { rows: 3, under: true, first: false, borrow: "loan", order: false });
  assert.equal(parseShape(JSON.stringify({ borrow: "ahead" })).borrow, "ahead");
  assert.equal(parseShape(JSON.stringify({ rows: 99 })).rows, 0);
  assert.equal(parseShape(JSON.stringify({ borrow: "x" })).borrow, "none");
});

test("Blend's borrow rate follows the v2 curve, read from the live USDC reserve", () => {
  // get_reserve for Blend USDC on the testnet pool, 20 Dec 2026 (utilisation ~0.2%, under the 80% target).
  const r = {
    config: { util: 8_000_000, r_base: 5_000, r_one: 400_000, r_two: 2_000_000, r_three: 10_000_000 },
    data: { b_rate: 1_000_000_003_745n, d_rate: 1_000_002_091_304n, b_supply: 200_000_000_000n, d_supply: 397_603_602n, ir_mod: 8_243_642n },
  };
  const apr = borrowApr(r);
  assert.ok(Math.abs(apr - 0.000494) < 0.000002, String(apr));
  assert.equal(aprText(apr), "0.05%");
  // At the target, base + r_one; at 95%, + r_two; full, + r_three (modifier 1).
  const at = (debt) => borrowApr({ ...r, data: { b_rate: 1_000_000_000_000n, d_rate: 1_000_000_000_000n, b_supply: 1000n, d_supply: debt, ir_mod: 10_000_000n } });
  assert.ok(Math.abs(at(800n) - 0.0405) < 1e-9);
  assert.ok(Math.abs(at(950n) - 0.2405) < 1e-9);
  assert.ok(Math.abs(at(1000n) - 1.2405) < 1e-9);
  assert.equal(at(0n), 0.0005);
  assert.equal(aprText(0.042), "4.20%");
  assert.equal(aprText(0.125), "12.5%");
  assert.equal(aprText(0.00001), "under 0.01%");
});

test("a repay clears the debt whenever it lands, or clearly does not", () => {
  const debt = 99_400_871n, collateral = 2_500_000n, price = 9_985_000_000n;
  // How the debt has grown by the time the transaction lands: 0 to 10 minutes at 100% a year.
  const grown = [0n, 1n, 20n, 1_900n].map((x) => debt + x);
  const clears = (plan, d) => plan.pay >= d;
  // Enough cash: everything back, and Blend refunds the excess.
  const full = repayPlan({ debt, cash: 200_000_000n, collateral }, price, true);
  assert.ok(grown.every((d) => clears(full, d)));
  assert.equal(full.take, collateral);
  // Only the borrowed cash, a stroop more or less than the debt: it never clears, at any time.
  for (const cash of [debt - 1n, debt, debt + 1n, debt + 50_000n]) {
    const p = repayPlan({ debt, cash, collateral }, price, true);
    assert.ok(p.pay <= cash);
    assert.ok(grown.every((d) => !clears(p, d)));
    const kept = collateral - p.take;
    assert.ok(kept >= 10_000n && kept < 20_000n);
    // What stays posted covers what stays owed, twice over.
    assert.ok((kept * price) / 100_000_000n > 2n * (grown.at(-1) - p.pay));
  }
  // No price: pay back, and leave the collateral, which Blend would refuse to release.
  assert.equal(repayPlan({ debt, cash: debt, collateral }, price, false).take, 0n);
  // Half the cash is gone: pay what there is and keep enough posted.
  const half = repayPlan({ debt, cash: debt / 2n, collateral }, price, true);
  assert.equal(half.pay, debt / 2n);
  assert.ok(((collateral - half.take) * price) / 100_000_000n >= 2n * (debt - half.pay));
  // No debt, no cash: only the collateral comes home.
  assert.deepEqual(repayPlan({ debt: 0n, cash: 0n, collateral }, price, true), { pay: 0n, take: collateral });
});

test("a loan can grow only while the pool has a price for everything posted", () => {
  const price = 9_985_000_000n;
  assert.equal(pricedWhole({ price, unpriced: 0 }), true);
  // This token has no price.
  assert.equal(pricedWhole({ price: null, unpriced: 0 }), false);
  // This one has, and another token posted with it has none: the pool refuses just the same.
  assert.equal(pricedWhole({ price, unpriced: 1 }), false);
  // Then a part repayment leaves the collateral where it is, as with no price at all.
  const debt = 99_400_871n, collateral = 2_500_000n;
  const loan = { debt, cash: debt / 2n, collateral, price, unpriced: 1 };
  assert.deepEqual(repayPlan(loan, price, pricedWhole(loan)), { pay: debt / 2n, take: 0n });
});

test("orders placed together on several tokens read as one row: a basket of one's own", () => {
  // Newest first. One transaction (t10) placed buys on three stocks; two have filled, one waits.
  // Before it, a single buy of sMAG7 on its own.
  const items = [
    ev(13, "fill", { buy: true, usd: 10n * D, shares: D, token: "sNVDA" }),
    ev(12, "fill", { buy: true, usd: 15n * D, shares: D, token: "sMSFT" }),
    { ...ev(11, "order", { buy: true, usd: 25n * D, token: "sGOOGL" }), tx: "t10" },
    { ...ev(10, "order", { buy: true, usd: 15n * D, token: "sMSFT" }), tx: "t10" },
    { ...ev(9, "order", { buy: true, usd: 10n * D, token: "sNVDA" }), tx: "t10" },
    ev(8, "fill", { buy: true, usd: 5n * D, shares: D }),
    ev(7, "order", { buy: true, usd: 5n * D }),
  ];
  const rows = bundle(trades(items, true));
  assert.deepEqual(rows.map((r) => r.kind), ["mix", "trade"]);
  const mix = rows[0];
  assert.equal(mix.rows.length, 3);
  assert.deepEqual(mix.rows.map((r) => r.state).sort(), ["filled", "filled", "queued"]);
  // It stands where the newest of them stood, and every order in it is the one transaction's.
  assert.equal(mix.a.id, "013");
  assert.ok(mix.rows.every((r) => r.order.tx === "t10"));
  // One order alone, and two orders of the same token in one transaction, stay as they are.
  assert.equal(bundle(trades([ev(2, "fill", { buy: true, usd: D, shares: D, token: "sAAPL" }), ev(1, "order", { buy: true, usd: D, token: "sAAPL" })], false)).length, 1);
  assert.deepEqual(bundle([{ kind: "event", a: ev(1, "cash_in", { usd: D }) }]).map((r) => r.kind), ["event"]);
});

test("sMAG7's return counts sMAG7's own trades, not another token's", () => {
  const held = { usd: 875n * D, shares: 9_936_000n, lp: 0n, lpValue: 0n, order: null };
  const fill = (usd, extra = {}) => ({ id: String(usd), kind: "fill", at: 1, tx: "t", buy: true, usd, ...extra });
  // $100 of sMAG7 now worth $100.92, and $25 of a basket bought beside it.
  const nav = 10_157_000_000n; // $101.57 a share
  const both = { items: [fill(100n * D), fill(25n * D, { token: "sCLOUD3" })], complete: true, since: 0 };
  const r = pnl(both, held, nav);
  assert.equal(r.spent, 100n * D);
  assert.ok(r.pl > 0n && r.pl < 2n * D, `a small gain, not the basket's $25 as a loss: ${r.pl}`);
  assert.ok(r.pct > 0 && r.pct < 2);
  // Only another token was bought: sMAG7 has no cost to measure against.
  assert.equal(pnl({ items: [fill(25n * D, { token: "sCLOUD3" })], complete: true, since: 0 }, held, nav), null);
  // Another token sent away does not make sMAG7's cost unknown; sMAG7 sent away does.
  const sent = (extra = {}) => ({ id: "s", kind: "send", at: 2, tx: "t", shares: D, ...extra });
  assert.ok(pnl({ items: [fill(100n * D), sent({ token: "sNVDA" })], complete: true, since: 0 }, held, nav));
  assert.equal(pnl({ items: [fill(100n * D), sent()], complete: true, since: 0 }, held, nav), null);
  // A log that does not reach the first trade says nothing.
  assert.equal(pnl({ items: [fill(100n * D)], complete: false, since: 0 }, held, nav), null);
});

test("the rate at any use is the reserve's own curve, and the rate now is that curve at the use now", () => {
  const config = { util: 8_000_000, r_base: 5_000, r_one: 400_000, r_two: 2_000_000, r_three: 10_000_000 };
  const R12 = 1_000_000_000_000n;
  const at = (debt) => ({ config, data: { b_rate: R12, d_rate: R12, b_supply: 1_000n, d_supply: debt, ir_mod: 10_000_000n } });
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);
  near(rateAt(at(0n), 0), 0.0005);
  near(rateAt(at(0n), 0.8), 0.0405);
  near(rateAt(at(0n), 0.95), 0.2405);
  near(rateAt(at(0n), 1), 1.2405);
  assert.equal(used(at(400n)), 0.4);
  assert.equal(borrowApr(at(400n)), rateAt(at(400n), 0.4));
  assert.equal(used(at(2_000n)), 1);
  assert.equal(used({ ...at(0n), data: { ...at(0n).data, b_supply: 0n } }), 0);
});
