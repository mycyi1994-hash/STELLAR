// Pool page math against the vault's own formulas (contracts/index/src/lib.rs: lp_deposit,
// lp_withdraw, lp_value, fill). Expected values were worked by hand with truncating division.
import { test } from "node:test";
import assert from "node:assert/strict";
import { equation, exitLimit, lpDeposit, lpWithdraw, sharePrice, tradeFees } from "../src/poolLimits.ts";

// $250.53 owed, $11,700.67 pool value, 11,699 LP shares; 7-decimal fixed point.
const pool = { liability: 2_505_300_000n, lp_equity: 117_006_700_000n, lp_supply: 116_990_000_000n };

test("a deposit preview mints what lp_deposit mints, charges its fee, and values the new position as lp_value", () => {
  // fee = liab × usd / (equity + usd) × 30 / 10,000; shares = (usd − fee) × supply / (equity + fee)
  const d = lpDeposit(pool, 5_000_000_000n, 1_000_000_000n, 30);
  assert.equal(d.fee, 63_690n);
  assert.equal(d.shares, 999_793_048n);
  // (500 + new shares) × (equity + $100) / (supply + new shares)
  assert.equal(d.after, 6_000_652_768n);
});

test("the first deposit mints 1:1 less the locked 0.1 share, with no fee; a deficit or an empty pool takes none", () => {
  assert.deepEqual(lpDeposit({ liability: 0n, lp_equity: 0n, lp_supply: 0n }, 0n, 250_000_000n, 30), { shares: 249_000_000n, fee: 0n, after: 249_000_000n });
  assert.equal(lpDeposit({ ...pool, lp_equity: -1n }, 0n, 250_000_000n, 30).shares, 0n);
  assert.equal(lpDeposit({ ...pool, lp_equity: 0n }, 0n, 250_000_000n, 30).shares, 0n);
  assert.equal(lpDeposit(pool, 0n, 0n, 30).shares, 0n);
});

test("a withdrawal preview pays what lp_withdraw pays and leaves what lp_value would show", () => {
  // owed = shares × equity / supply; fee = (liab × shares / supply) × 30 / 10,000
  const w = lpWithdraw(pool, 5_000_000_000n, 2_000_000_000n, 30);
  assert.equal(w.fee, 128_487n);
  assert.equal(w.usd, 2_000_285_494n - 128_487n);
  assert.equal(w.after, 3_000_431_593n);
  assert.deepEqual(lpWithdraw(pool, 0n, 0n, 30), { usd: 0n, fee: 0n, after: 0n });
});

test("withdrawable now is the pool's room under the 80% limit", () => {
  // equity − ceil(liab × 10,000 / 8,000)
  assert.equal(exitLimit(pool, { lpValue: pool.lp_equity }, 8000), 117_006_700_000n - 3_131_625_000n);
});

test("the share price is pool value per share, from $1 at the 1:1 launch", () => {
  assert.equal(sharePrice({ lp_equity: 10_002_000n, lp_supply: 10_000_000n }), 1.0002);
  assert.equal(sharePrice({ lp_equity: 5n, lp_supply: 0n }), null);
  assert.equal(sharePrice({ lp_equity: -5n, lp_supply: 10n }), 0);
});

test("trade fees are rebuilt exactly from the fills, or not at all", () => {
  const buy = { buy: true, usd: 250_000_000n, shares: 0n, nav: 0n };
  const sell = { buy: false, usd: 1_231_015_257n, shares: 1_234_567n, nav: 100_012_345_678n };
  assert.equal(tradeFees([buy, sell], 30), 750_000n + 3_704_158n);
  // a payout that is not gross − fee at the fill NAV (an insolvent-pool sell): no number
  assert.equal(tradeFees([buy, { ...sell, usd: sell.usd - 1n }], 30), null);
  assert.equal(tradeFees([], 30), null);
});

test("the balance sheet's shown numbers always add up", () => {
  // $11,951.20 − $250.53 = $11,700.67 (cents: one side is under $1,000)
  const e = equation(119_512_000_000n, 2_505_300_000n, 117_006_700_000n);
  assert.equal(e.dp, 2);
  assert.equal(e.assets - e.liability, e.value);
  // whole dollars when every figure is $1,000 or more: 11,951.6 − 1,250.6 rounds to 11,952 − 1,251 = 10,701
  const w = equation(119_516_000_000n, 12_506_000_000n, 107_010_000_000n);
  assert.equal(w.dp, 0);
  assert.equal(w.value, 107_010_000_000n);
  assert.equal(w.assets - w.liability, w.value);
  for (let i = 0; i < 2000; i++) {
    const a = BigInt(Math.floor(Math.random() * 1e13));
    const l = BigInt(Math.floor(Math.random() * Number(a)));
    const r = equation(a, l, a - l);
    const unit = r.dp === 0 ? 10_000_000n : 100_000n;
    assert.equal(r.assets - r.liability, r.value);
    assert.ok(r.value % unit === 0n);
    const diff = r.value - (a - l);
    assert.ok(diff <= unit && diff >= -unit);
  }
});
