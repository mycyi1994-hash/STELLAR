import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { provable } from "./nodes.mjs";
import { missing, nodeStep } from "./relay.mjs";

test("a report is fetched for each stock whose newest round the contract does not have", () => {
  const newest = [{ symbol: "AAPL", time: 100 }, { symbol: "NVDA", time: 200 }, { symbol: "TSLA", time: 300 }, { symbol: "META", time: 50 }];
  const stored = [{ source_time: 100n }, { source_time: 199n }, null, { source_time: 60n }];
  assert.deepEqual(missing(newest, stored).map((n) => n.symbol), ["NVDA", "TSLA"]);
});

test("a node list is announced only when Chainlink uses it, and called off when it does not", () => {
  assert.equal(nodeStep({ live: "a", present: "a", next: null }), null);
  assert.equal(nodeStep({ live: "b", present: "a", next: null }), "propose");
  assert.equal(nodeStep({ live: "b", present: "a", next: "b" }), null); // waiting out the week
  assert.equal(nodeStep({ live: "b", present: "a", next: "c" }), "withdraw");
  assert.equal(nodeStep({ live: "a", present: "a", next: "c" }), "withdraw"); // a list nobody uses
  // The present nodes signed for the new list: no wait, announced or not.
  assert.equal(nodeStep({ live: "b", present: "a", next: null, proof: true }), "replace");
  assert.equal(nodeStep({ live: "b", present: "a", next: "b", proof: true }), "replace");
  assert.equal(nodeStep({ live: "a", present: "a", next: null, proof: true }), null);
});

test("the present nodes can show a change if it is their contract's, later, and enough of them stay", () => {
  const { before, after } = JSON.parse(readFileSync(new URL("../replays/rotation.json", import.meta.url), "utf8")).TSLA;
  assert.equal(provable(before, after), true); // what happened on 18 June 2026
  assert.equal(provable(after, before), false);
  assert.equal(provable(before, { ...after, aggregator: "00".repeat(20) }), false);
  assert.equal(provable(before, { ...after, chain: 8453 }), false);
  assert.equal(provable(before, { ...after, signers: before.signers.slice(0, before.need + 1) }), true);
  assert.equal(provable(before, { ...after, signers: before.signers.slice(0, before.need) }), false);
  assert.equal(provable(before, { ...after, need: before.need - 1 }), false); // its reports then carry too few
});

test("the record counts open minutes with a recent confirmation, and the longest wait while open", async () => {
  const { record } = await import("./uptime.mjs");
  const open = (t) => t < 600 || t >= 1200; // closed from minute 10 to minute 20
  // Confirmed at 30 s, 90 s, then nothing until 1,230 s.
  const r = record([30, 90, 1230], 0, 1500, open, 120);
  assert.equal(r.open_minutes, 15); // minutes 0..9 and 20..24
  // Fresh at 60, 120, 180 (90 + 120 = 210), 1260 and 1320.
  assert.equal(r.fresh_pct, Math.round((5 / 15) * 100_000) / 1000);
  // The closure is nobody's wait: the longest is from 90 to the last open minute before it.
  assert.equal(r.longest_wait_s, 540 - 90);
  assert.equal(r.longest_wait_until, new Date(540_000).toISOString());
  assert.equal(record([], 0, 600, () => false, 120).fresh_pct, null);
});
