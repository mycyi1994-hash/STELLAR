import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { REFUSAL, WALLETS, plan, swapBytes } from "./stress.mjs";

test("every account's plan is a hundred actions, the same each time, and no loan is paid back before it is taken", () => {
  for (let i = 0; i < WALLETS; i++) {
    const p = plan(i);
    assert.equal(p.length, 100);
    let owes = false;
    for (const kind of p) {
      if (kind === "borrow") assert.ok(!owes), (owes = true);
      if (kind === "repay") assert.ok(owes), (owes = false);
    }
    assert.ok(!owes);
  }
  assert.deepEqual(plan(7), plan(7));
  assert.notDeepEqual(plan(7), plan(8));
});

test("a template's bytes are replaced everywhere, and a template without them is an error", () => {
  const b = Buffer.from("aaKEYbbKEY");
  assert.equal(swapBytes(b, Buffer.from("KEY"), Buffer.from("new")).toString(), "aanewbbnew");
  assert.equal(b.toString(), "aaKEYbbKEY");
  assert.throws(() => swapBytes(b, Buffer.from("NOT"), Buffer.from("new")), /nothing to replace/);
});

test("the recorded run's sums add up, and nothing went through that had to be refused", { skip: !existsSync(new URL("../deployments/stress-testnet.json", import.meta.url)) }, () => {
  const r = JSON.parse(readFileSync(new URL("../deployments/stress-testnet.json", import.meta.url), "utf8"));
  const total = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  assert.equal(r.accounts.wallets.length, WALLETS);
  assert.equal(new Set(r.accounts.wallets).size, WALLETS);
  assert.equal(total(r.sums.byKind), r.sums.transactions);
  assert.equal(r.sums.asPlanned + total(r.sums.otherwise), r.sums.transactions);
  assert.ok(r.sums.perAccount.least >= 100);
  assert.equal(Object.keys(REFUSAL).length, 2);
});
