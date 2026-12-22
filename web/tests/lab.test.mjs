import assert from "node:assert/strict";
import test from "node:test";
import { cases, display, evaluate, isRegular, vote } from "../src/labModel.ts";
import { matches, probe, STAGES, stepOf } from "../src/labProbe.ts";
import deployed from "../../deployments/testnet.json" with { type: "json" };

// Fixed to a 1% limit, so a redeploy with another one does not move the figures below.
const config = { ...deployed, guard: { ...deployed.guard, max_gap_bps: 100 } };

function run(id, value, opts) {
  const c = cases.find((c) => c.id === id);
  return evaluate(c, value ?? c.start, config, opts);
}

test("each scenario has an opposite action and renders its whole range", () => {
  assert.equal(cases.length, 9);
  for (const item of cases) {
    const initial = run(item.id);
    // One source wrong's action is its second control (Binance wrong too), not a slider preset.
    const other = item.id === "outvoted" ? run(item.id, item.start, { both: true }) : run(item.id, item.compare);
    assert.notEqual(initial.allowed, other.allowed);
    for (let i = item.min; i <= item.max; i += item.step) {
      const scene = evaluate(item, i, config);
      assert.equal(scene.facts.length, 3);
      assert.ok(display(item, i).length);
      assert.ok(scene.scene.confirm_age <= scene.scene.source_age);
    }
  }
});

test("a new $300 pool charges a trading fee on successful orders and refunds amounts beyond its cap", () => {
  assert.equal(run("fill").facts[2][1], "0.4985");
  assert.equal(run("fill", 240).decision, "Filled");
  assert.equal(run("fill", 245).decision, "Refunded");
  assert.equal(run("fill", 245).facts[1][1], "$0.00");
  // $250 is a preset on the live ticket: here it is refused by the lab's own small pool, and says so.
  assert.match(run("fill", 250).detail, /lab's own \$300 pool/);
  assert.throws(() => run("fill", 241), RangeError);
  assert.throws(() => run("fill", Infinity), RangeError);
});

test("20:00 Sunday opening is inclusive, 13:00 Christmas Eve closing is exclusive", () => {
  assert.equal(run("closed", 1199).reason, 4);
  assert.equal(run("closed", 1200).reason, 0);
  assert.equal(run("early", 779).reason, 0);
  assert.equal(run("early", 780).reason, 4);
});

test("a quote set at reopening is usable, but a heartbeat cannot revive a pre-open price", () => {
  assert.equal(run("stale", 0).reason, 0);
  assert.equal(run("stale", -1).reason, 5);
  assert.equal(run("stale", -1).scene.confirm_age, 0);
  assert.equal(run("offline", 300).reason, 0);
  assert.equal(run("offline", 301).reason, 5);
});

test("gap denominator is the check price, with truncation to whole basis points", () => {
  assert.equal(run("gap").guard[2][1], "4.76%");
  assert.equal(run("gap", 10101).reason, 0); // 101 / 10101 truncates to 99 bps
  assert.equal(run("gap", 10102).reason, 0); // 102 / 10102: 100 bps
  assert.equal(run("gap", 10103).reason, 9); // 103 / 10103: 101 bps
  assert.equal(run("gap", 9900).reason, 9);
  assert.equal(run("gap", 10000).reason, 0);
});

test("one wrong source never moves the price in regular hours, two wrong sources hold it", () => {
  // Whatever Coinbase says, the middle of the three prices is $100.
  for (const v of [8500, 9899, 9950, 10050, 10102, 11000, 11500]) {
    const r = run("outvoted", v);
    assert.deepEqual([r.reason, r.price, r.decision], [0, 10000, "NVDA at $100.00"]);
    assert.equal(r.guard[1][1], "Binance + Arbitrum");
  }
  // Off-hours the check sits out: within the limit Coinbase prices, beyond it the price is held.
  assert.deepEqual(run("outvoted", 10050).offHours, { reason: 0, price: 10050 });
  assert.deepEqual(run("outvoted", 11000).offHours, { reason: 9, price: null });
  // Binance wrong too, the other way: Arbitrum's $100 is the middle; held once neither is near it.
  assert.equal(run("outvoted", 11000, { both: true }).reason, 9);
  assert.equal(run("outvoted", 10050, { both: true }).price, 10000);
  assert.equal(run("outvoted", 10050, { both: true }).guard[1][1], "Arbitrum + Coinbase");
  // The fixtures carry the three prices at 8 decimals, at one regular-hours instant.
  const r = run("outvoted", 11000, { both: true });
  assert.deepEqual([r.scene.marked_price, r.check.marked_price, r.third.marked_price], [11_000_000_000n, 9_000_000_000n, 10_000_000_000n]);
  assert.ok(isRegular(r.scene.instant) && r.scene.instant === r.third.instant);
  for (const k of ["gap", "fill", "early"]) assert.equal(run(k).third, undefined);
});

test("the vote mirrors the guard: median of three, first of two, gap to the nearest other vote", () => {
  const all = [true, true, true];
  assert.deepEqual(vote([10050, 9990, 10100], all, 100), { reason: 0, pair: [0, 2], gap: 49, price: 10050 });
  assert.deepEqual(vote([10000, 10000, 12000], all, 100), { reason: 0, pair: [0, 1], gap: 0, price: 10000 });
  assert.deepEqual(vote([12000, 10050, 10000], all, 100).pair, [1, 2]);
  // Two votes: the first prices, whichever is missing.
  assert.equal(vote([10050, 10000, 9000], [true, true, false], 100).price, 10050);
  assert.deepEqual(vote([1, 10050, 10000], [false, true, true], 100).pair, [1, 2]);
  assert.equal(vote([10310, 10000, 10000], [true, true, false], 100).gap, 300); // of the larger
  assert.equal(vote([10000, 10400, 10800], all, 100).reason, 9);
  assert.equal(vote([10310, 10000, 10000], [true, false, false], 100).reason, 5);
});

test("regular NYSE hours follow the exchange calendar and New York daylight time", () => {
  const at = (iso) => Date.parse(iso) / 1000;
  for (const [iso, open] of [
    ["2026-12-21T14:29:59Z", false], ["2026-12-21T14:30:00Z", true], ["2026-12-21T20:59:59Z", true], ["2026-12-21T21:00:00Z", false],
    ["2026-12-24T17:59:59Z", true], ["2026-12-24T18:00:00Z", false], ["2026-12-25T15:00:00Z", false], ["2026-12-20T15:00:00Z", false],
    ["2027-01-01T15:00:00Z", false], ["2027-03-26T15:00:00Z", false], ["2027-03-15T13:30:00Z", true], ["2027-11-26T17:59:00Z", true],
    ["2025-12-22T15:00:00Z", false],
  ]) assert.equal(isRegular(at(iso)), open, iso);
});

test("a receipt matches on the reason and, with three sources, on the price", () => {
  const base = { tx: "t", reason: 0, expected: 0, gap: 0, guard: "g", primary: "p", check: "c" };
  assert.ok(matches(base));
  assert.ok(!matches({ ...base, reason: 9 }));
  assert.ok(matches({ ...base, third: "x", price: 10000, expectedPrice: 10000 }));
  assert.ok(!matches({ ...base, third: "x", price: 11000, expectedPrice: 10000 }));
  assert.ok(matches({ ...base, reason: 9, expected: 9, third: "x", price: null, expectedPrice: null }));
});

test("Blend reserve factors bound borrowing, a decline erodes coverage", () => {
  assert.equal(run("borrow", 9471).allowed, true);
  assert.equal(run("borrow", 9472).allowed, false);
  assert.equal(run("crash", 15).allowed, true);
  assert.equal(run("crash", 16).allowed, false);
});

test("probe refuses other networks and missing fixture bytes before an RPC call", async () => {
  const noop = () => {};
  const empty = new Uint8Array();
  await assert.rejects(probe({ ...config, network: "public" }, run("fill"), empty, noop), /testnet only/);
  await assert.rejects(probe({ ...config, passphrase: "other" }, run("fill"), empty, noop), /testnet only/);
  await assert.rejects(probe(config, run("fill"), empty, noop), /Build lab-fixture/);
});

test("every scenario speaks one clock and keeps its detail to one short line", () => {
  for (const item of cases) {
    for (let i = item.min; i <= item.max; i += item.step) {
      const scene = evaluate(item, i, config);
      const text = [scene.detail, ...scene.facts.flat()].join(" | ");
      assert.doesNotMatch(text, / ET\b|Local time/, item.id + " at " + i);
      assert.ok(scene.detail.split(/\s+/).length <= 15, item.id + ": " + scene.detail);
    }
  }
});

test("testnet check stages map to three visible steps", () => {
  assert.deepEqual(STAGES.map(stepOf), [1, 1, 2, 3, 3]);
  assert.equal(stepOf("anything else"), 1);
});
