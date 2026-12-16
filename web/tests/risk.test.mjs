import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { history } from "../scripts/risk-history.mjs";
import { basketReplay, mark, policy } from "../src/riskMath.ts";
const sample = { equity: 100000, claims: 80000, hedgePct: 75, frictionBps: 10, carryPct: 5 };
const unit = 10000000n;
test("offline marks match the underlying round file, with the weekend omitted", () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL("../src/riskHistory.json", import.meta.url))), history);
  assert.equal(history.marks.length, 238);
  assert.equal(history.marks[0].r, 1);
  assert.ok(
    history.marks.every(
      (p) => p.r > 0 && !history.closures.some(([start, end]) => p.t >= start && p.t < end),
    ),
  );
});
test("LP deficit and external hedge remain separate", () => {
  const m = mark(sample, 2.25, 365 * 86400);
  assert.equal(m.vaultEquity, 0);
  assert.equal(m.openClose, 195);
  assert.equal(m.financing, 3000);
  assert.equal(m.combinedEquity, 75000 - 3195);
  assert.equal(mark(sample, 2.5, 0).vaultEquity, -20000);
  assert.equal(mark(sample, 0.5, 0).vaultEquity, 140000);
});
test("zero coverage has no costs and a perfect match leaves only costs", () => {
  for (const { r } of history.marks) {
    const none = mark({ ...sample, hedgePct: 0 }, r, 86400);
    const all = mark({ ...sample, hedgePct: 100 }, r, 86400);
    assert.equal(none.naked, none.net);
    assert.equal(none.cost, 0);
    assert.equal(all.net, -all.cost);
  }
});
test("weighted vault issuance, quadratic charge and reserve match Soroban test vectors", () => {
  const equity = 100000n * unit,
    claims = 40000n * unit;
  assert.deepEqual(policy(equity, claims, 0), {
    cap: 8000,
    buy: 55,
    reserve: 1.1,
    passes: true,
    fee: 5.5,
    room: 40000,
  });
  assert.equal(policy(equity, claims, 150).cap, 6000);
  assert.deepEqual(policy(equity, claims, 300), {
    cap: 4000,
    buy: 130,
    reserve: 2.6,
    passes: false,
    fee: 13,
    room: 0,
  });
  assert.equal(policy(0n, 0n, 0).passes, false);
  assert.equal(policy(1000n * unit, 100n * unit, 0).passes, false);
});
test("custom legs use ticker order, rebalance at marks and preserve NAV", () => {
  const h = {
    names: ["A", "B"],
    marks: [
      { t: 100, legs: [1, 1] },
      { t: 150, legs: [2, 1] },
      { t: 201, legs: [4, 1] },
      { t: 205, legs: [8, 1] },
    ],
  };
  const plan = { components: ["B", "A"], weights_bps: [7500, 2500], rebalance_interval: 100 };
  assert.deepEqual(
    basketReplay(h, plan).map((p) => p.r),
    [1, 1.25, 1.75, 2.1875],
  );
  assert.deepEqual(
    basketReplay(h, plan).map((p) => p.turnover),
    [0, 0, 0, 1.125],
  );
  assert.equal(mark(sample, 1, 0, 1.125).rebalanceCost, 67.5);
  assert.equal(basketReplay(history, null).at(-1).r, history.marks.at(-1).r);
});

test("exit liquidity is capped on remaining equity and frozen without prices", async()=>{
  const {shock}=await import("../src/riskMath.ts");
  const run=(move,pct,halt=false)=>shock(100000,60000,1,move,pct,halt);
  assert.equal(run(0,25).allowed,true);
  assert.equal(run(0,26).allowed,false);
  assert.equal(run(-20,10,true).capacity,0);
  assert.equal(run(50,10).capacity,0);
  assert.equal(run(50,10).pnl,-30000);
  assert.ok(Math.abs(shock(100000,70000,1/7,-30,25,false).pnl-3000)<0.001);
});
