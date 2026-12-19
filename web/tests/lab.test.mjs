import assert from "node:assert/strict";
import test from "node:test";
import { cases, display, evaluate } from "../src/labModel.ts";
import { probe, STAGES, stepOf } from "../src/labProbe.ts";
import config from "../../deployments/testnet.json" with { type: "json" };

function run(id, value) {
  const c = cases.find((c) => c.id === id);
  return evaluate(c, value ?? c.start, config);
}

test("each scenario has an opposite action and renders its whole range", () => {
  assert.equal(cases.length, 8);
  for (const item of cases) {
    const initial = run(item.id);
    assert.notEqual(initial.allowed, run(item.id, item.compare).allowed);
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
  assert.deepEqual(STAGES.map(stepOf), [1, 1, 2, 3]);
  assert.equal(stepOf("anything else"), 1);
});
