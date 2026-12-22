import assert from "node:assert/strict";
import { test } from "node:test";
import { missing, nodeStep } from "./relay.mjs";

test("a report is fetched for each stock whose newest round the contract does not have", () => {
  const newest = [{ symbol: "AAPL", time: 100 }, { symbol: "NVDA", time: 200 }, { symbol: "TSLA", time: 300 }, { symbol: "META", time: 50 }];
  const stored = [{ source_time: 100n }, { source_time: 199n }, null, { source_time: 60n }];
  assert.deepEqual(missing(newest, stored).map((n) => n.symbol), ["NVDA", "TSLA"]);
});

test("a node list is announced only when Chainlink uses it, and called off when it does not", () => {
  assert.equal(nodeStep({ live: "a", present: "a", next: null }), null);
  assert.equal(nodeStep({ live: "b", present: "a", next: null }), "propose");
  assert.equal(nodeStep({ live: "b", present: "a", next: "b" }), null); // waiting out the three days
  assert.equal(nodeStep({ live: "b", present: "a", next: "c" }), "withdraw");
  assert.equal(nodeStep({ live: "a", present: "a", next: "c" }), "withdraw"); // a list nobody uses
});
