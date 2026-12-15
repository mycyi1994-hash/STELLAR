import test from "node:test";
import assert from "node:assert/strict";
import { quote, health, checkIssuer, validateBalances } from "../src/operations/model.ts";
import registry from "../../deployments/issuer-registry.json" with { type: "json" };
const { assets, maxLots } = registry;
const b = {
  owned: 2n,
  supply: 3n,
  available: [10000000n, 5000000n],
  rows: assets.map(({ units, token }) => ({
    held: BigInt(units) * 3n,
    required: BigInt(units) * 3n,
    leg: { token, units: BigInt(units), synthetic: false },
  })),
};
test("fixed lots move both tokens atomically in exact units", () => {
  const issue = quote(assets, b, "4", maxLots, "issue");
  assert.equal(issue.after, 6n);
  assert.deepEqual(
    issue.assets.map((a) => a.after),
    [0n, 0n],
  );
  assert.deepEqual(
    quote(assets, b, "2", maxLots, "redeem").assets.map((a) => a.after),
    [15000000n, 7500000n],
  );
});
test("empty, fractional, oversized, overdrawn and paused issues fail closed", () => {
  for (const raw of ["", "0", "01", "1e2", "1.1", "101", "-2", "5"])
    assert.throws(() => quote(assets, b, raw, maxLots, "issue"));
  assert.throws(() => quote(assets, b, "3", maxLots, "redeem"));
  const held = assets.map((a) => ({ ...a, status: "exit-only" }));
  assert.throws(() => quote(held, b, "1", maxLots, "issue"));
  assert.throws(() =>
    quote(
      held.map((a) => ({ ...a, status: "blocked" })),
      b,
      "1",
      maxLots,
      "redeem",
    ),
  );
  assert.equal(quote(held, b, "1", maxLots, "redeem").after, 1n);
});
test("a mismatched token, a supply race and a shortfall stop the quote", () => {
  for (const tamper of [
    (x) => x.rows.reverse(),
    (x) => x.rows[0].held--,
    (x) => x.supply++,
    (x) => (x.rows[0].leg.synthetic = true),
  ]) {
    const copy = structuredClone(b);
    tamper(copy);
    assert.throws(() => validateBalances(assets, copy));
  }
});
test("USDC permissions, available trustline limit and selling liabilities", () => {
  const f = { auth_revocable: true, auth_clawback_enabled: false, auth_required: false };
  const line = {
    asset_code: "USDC",
    asset_issuer: assets[0].issuer,
    balance: "1.0000000",
    selling_liabilities: "0.3",
    buying_liabilities: "0.2",
    limit: "1.5",
    is_authorized: true,
  };
  const apply = (side, lots, changes = {}) => checkIssuer(assets[0], f, [{ ...line, ...changes }], side, lots);
  apply("issue", 2n);
  apply("redeem", 1n);
  assert.throws(() => apply("issue", 3n));
  assert.throws(() => apply("redeem", 2n));
  assert.throws(() => apply("issue", 1n, { is_authorized: false }));
  assert.throws(() => apply("issue", 1n, { asset_issuer: "other" }));
  assert.throws(() => checkIssuer(assets[0], { ...f, auth_clawback_enabled: true }, null, "issue", 1n));
});
test("relay age uses the ledger clock and the signer field is a mask", () => {
  const f = { since: 0n, as_of: 600n, confirmed_at: 300n, active_minutes: [11n, 9n, 0n], participants: 3 };
  assert.deepEqual(
    health(f).workers.map((w) => w.signed),
    [true, true, false],
  );
  assert.ok(health(f).ok);
  assert.equal(health(f).minutes, 11);
  for (const p of [{ participants: 1 }, { confirmed_at: 299n }, { confirmed_at: 0n }])
    assert.equal(health({ ...f, ...p }).ok, false);
  assert.throws(() => health({ ...f, confirmed_at: 601n }));
});
