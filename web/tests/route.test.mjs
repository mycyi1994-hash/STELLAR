import { test } from "node:test";
import assert from "node:assert/strict";
import { bestRoute, minOut } from "../src/route.ts";

test("an order goes to the pool only when the pool can fill it", () => {
  assert.equal(bestRoute(true, 100n, null), "vault");
  assert.equal(bestRoute(true, 100n, undefined), "vault");
  assert.equal(bestRoute(true, 100n, 0n), "vault");
  assert.equal(bestRoute(false, null, null), "vault");
});

test("while the vault cannot fill now, the pool takes the order", () => {
  assert.equal(bestRoute(false, 100n, 90n), "pool");
  assert.equal(bestRoute(true, null, 90n), "pool");
  assert.equal(bestRoute(true, undefined, 90n), "pool");
});

test("while both can fill, the one that gives more", () => {
  assert.equal(bestRoute(true, 100n, 101n), "pool");
  assert.equal(bestRoute(true, 100n, 100n), "pool"); // the same, and at once
  assert.equal(bestRoute(true, 100n, 99n), "vault");
});

test("a swap is refused when it would give half a percent less than quoted", () => {
  assert.equal(minOut(1_000_000n), 995_000n);
  assert.equal(minOut(1n), 0n);
});
