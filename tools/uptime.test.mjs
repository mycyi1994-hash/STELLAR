import assert from "node:assert/strict";
import test from "node:test";
import { over, record, together } from "./uptime.mjs";

test("a post confirms only the stocks that traded the floor in its hour", () => {
  const posts = [{ asset: "AAPL", volume: 25_000_000_000n }, { asset: "MSFT", volume: 24_999_999_999n }, { asset: "NVDA", volume: 90_000_000_000n }];
  assert.deepEqual(over(posts, 25_000_000_000n), ["AAPL", "NVDA"]);
  assert.deepEqual(over(posts, 0n), ["AAPL", "MSFT", "NVDA"]);
});

test("the seven are as fresh as the stock confirmed longest ago", () => {
  const posts = [
    { time: 100, stocks: ["AAPL"] },
    { time: 160, stocks: ["AAPL", "MSFT"] },
    { time: 220, stocks: ["AAPL"] },
    { time: 280, stocks: ["AAPL", "MSFT"] },
  ];
  assert.deepEqual(together(posts, ["AAPL", "MSFT"]), [[160, 160], [220, 160], [280, 280]]);
  assert.deepEqual(together(posts, ["AAPL", "MSFT", "NVDA"]), []);
});

test("a quiet stock costs the minutes from five after its last post to its next one", () => {
  // Posts every minute for an hour; one stock is under the floor from minute 20 to minute 39.
  const posts = Array.from({ length: 61 }, (_, i) => ({ time: i * 60, stocks: i >= 20 && i < 40 ? ["AAPL"] : ["AAPL", "MSFT"] }));
  const times = [...new Set(together(posts, ["AAPL", "MSFT"]).map(([, t]) => t))];
  const r = record(times, 0, 3600, () => true, 300);
  assert.equal(r.open_minutes, 60);
  // Its last post was at minute 19: fresh to minute 24, and again from minute 40.
  assert.equal(r.fresh_pct, 75);
  assert.equal(r.longest_wait_s, 20 * 60);
});
