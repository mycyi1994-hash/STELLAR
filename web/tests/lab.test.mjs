import assert from "node:assert/strict";
import test from "node:test";
import { cases, display, evaluate, isRegular, vote } from "../src/labModel.ts";
import { matches, probe, STAGES, stepOf } from "../src/labProbe.ts";
import config from "../../deployments/testnet.json" with { type: "json" };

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
  assert.equal(run("gap", 10310).reason, 0);
  assert.equal(run("gap", 10311).reason, 9);
  assert.equal(run("gap", 9700).reason, 9);
  assert.equal(run("gap", 10000).reason, 0);
});

test("one wrong source is outvoted in regular hours, two wrong sources hold the price", () => {
  const cents = (r) => r.price;
  // Within 3% Coinbase and Binance agree, and the first source of the pair (Coinbase) prices.
  assert.equal(cents(run("outvoted", 10300)), 10300);
  assert.equal(cents(run("outvoted", 9700)), 9700);
  // Beyond 3% Binance and Arbitrum outvote Coinbase at $100, across the whole range.
  for (const v of [8500, 9699, 10301, 11000, 11500]) {
    const r = run("outvoted", v);
    assert.deepEqual([r.reason, r.price, r.decision], [0, 10000, "NVDA at $100.00"]);
    assert.equal(r.guard[1][1], "Binance + Arbitrum");
    // Off-hours the check sits out: the same input is held, never priced at Coinbase's value.
    assert.deepEqual(r.offHours, { reason: 9, price: null });
  }
  // Binance wrong too, the other way: held beyond 3%, priced by Coinbase and a $100 source within it.
  assert.equal(run("outvoted", 11000, { both: true }).reason, 9);
  assert.equal(run("outvoted", 10301, { both: true }).reason, 9);
  assert.equal(run("outvoted", 10300, { both: true }).guard[1][1], "Coinbase + Arbitrum");
  assert.equal(run("outvoted", 10100, { both: true }).guard[1][1], "Coinbase + Binance");
  // The fixtures carry the three prices at 8 decimals, at one regular-hours instant.
  const r = run("outvoted", 11000, { both: true });
  assert.deepEqual([r.scene.marked_price, r.check.marked_price, r.third.marked_price], [11_000_000_000n, 9_000_000_000n, 10_000_000_000n]);
  assert.ok(isRegular(r.scene.instant) && r.scene.instant === r.third.instant);
  for (const k of ["gap", "fill", "early"]) assert.equal(run(k).third, undefined);
});

test("the vote mirrors the guard: pair order, truncated gap over the second price, stale below two votes", () => {
  assert.deepEqual(vote([10000, 10300, 10000], [true, true, true], 300).pair, [0, 1]);
  // 310 / 10310 truncates to 300 bps: still agree. 320 / 10320 is 310 bps: Coinbase pairs with Arbitrum.
  assert.deepEqual(vote([10000, 10310, 10000], [true, true, true], 300).pair, [0, 1]);
  assert.deepEqual(vote([10000, 10320, 10000], [true, true, true], 300).pair, [0, 2]);
  assert.equal(vote([10310, 10000, 10000], [true, true, true], 300).gap, 0);
  assert.equal(vote([10310, 10000, 10000], [true, true, false], 300).gap, 310);
  assert.equal(vote([10310, 10000, 10000], [true, false, false], 300).reason, 5);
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
