// What the Portfolio's glass shows of an account (web/src/positions.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { moved, pack, spread, together, unpack, view } from "../src/positions.ts";

const usd = (n) => BigInt(Math.round(n * 1e7));
const at = (kind, id, n, up = null, more = {}) => ({ kind, id, name: id, usd: usd(n), up, syms: [id], ...more });
const ids = (v) => v.layers.map((x) => x.id);

test("a few positions stand on their own, the largest first, and slivers are left out", () => {
  const v = view([at("cash", "usd", 20), at("stocks", "NVDA", 45, 2), at("baskets", "MAG7", 130, 1), at("earning", "lent", 0.004)], []);
  assert.deepEqual(ids(v), ["MAG7", "NVDA", "usd"]);
  assert.deepEqual(v.open, []);
});

test("many are gathered by kind; a kind with one in it is that one", () => {
  const all = [at("cash", "usd", 500), ...["A", "B", "C", "D", "E"].map((s, i) => at("stocks", s, 100 - i, 5)), at("coins", "BTC", 90), at("coins", "ETH", 80, -3)];
  const v = view(all, []);
  assert.deepEqual(ids(v), ["usd", "k:stocks", "k:coins"]);
  assert.equal(v.layers[1].usd, usd(490));
  assert.deepEqual(v.layers[1].syms, ["A", "B", "C", "D", "E"]);
  assert.ok(Math.abs(v.layers[1].up - 5) < 1e-6);
  // Every dollar is in the first level, and every one of a kind's in the kind.
  assert.equal(v.layers.reduce((a, x) => a + x.usd, 0n), all.reduce((a, x) => a + x.usd, 0n));
  const coins = view(all, ["k:coins"]);
  assert.deepEqual(ids(coins), ["BTC", "ETH"]);
  assert.deepEqual(coins.open.map((x) => x.name), ["Coins"]);
});

test("never more than eight layers, however many there are, and none is lost behind the last", () => {
  const all = [at("cash", "usd", 5), ...Array.from({ length: 40 }, (_, i) => at("stocks", `S${i}`, 400 - i))];
  let path = ["k:stocks"], seen = new Set(), v = view(all, path);
  for (let k = 0; k < 10; k++) {
    assert.ok(v.layers.length <= 8);
    v.layers.filter((x) => x.id !== "more").forEach((x) => seen.add(x.id));
    if (!v.layers.some((x) => x.id === "more")) break;
    path = [...path, "more"];
    v = view(all, path);
  }
  assert.equal(seen.size, 40);
});

test("a basket opens into what is in it, from the first level or from its kind", () => {
  const parts = [{ id: "MSFT", name: "Microsoft", usd: usd(60), up: 1, syms: ["MSFT"] }, { id: "AMZN", name: "Amazon", usd: usd(70), up: 2, syms: ["AMZN"] }];
  const basket = at("baskets", "CLOUD", 130, 1.5, { parts });
  assert.deepEqual(ids(view([basket], ["CLOUD"])), ["AMZN", "MSFT"]);
  const all = [basket, at("baskets", "AI", 20), ...["A", "B", "C", "D", "E", "F"].map((s) => at("stocks", s, 10))];
  assert.deepEqual(ids(view(all, ["k:baskets", "CLOUD"])), ["AMZN", "MSFT"]);
});

test("a step to something that was sold ends there", () => {
  const v = view([at("cash", "usd", 5), at("stocks", "NVDA", 9)], ["k:stocks", "more"]);
  assert.deepEqual(ids(v), ["NVDA", "usd"]);
  assert.equal(v.open.length, 0);
});

test("several moves together weigh what each was worth before, and unknown ones are left out", () => {
  assert.ok(Math.abs(together([at("stocks", "A", 110, 10), at("stocks", "B", 90, -10), at("stocks", "C", 50)]) - 0) < 1e-9);
  assert.equal(together([at("cash", "usd", 1)]), null);
});

test("a basket's dollars are given out to the last unit", () => {
  assert.equal(spread(1_000_000_1n, [1429, 1428, 1429, 1428, 1429, 1428, 1429]).reduce((a, b) => a + b, 0n), 1_000_000_1n);
  assert.deepEqual(spread(10n, []), []);
});

test("a week's move is from the first price to the last, and none without two", () => {
  assert.ok(Math.abs(moved([100, 90, 110]) - 10) < 1e-9);
  assert.equal(moved([100]), null);
  assert.equal(moved(undefined), null);
  assert.equal(moved([0, 5]), null);
});

test("what the device keeps of the glass comes back as it was, and anything else as nothing", () => {
  const part = { id: "TSLA", name: "Tesla", usd: 12_345n, up: -1.5, syms: ["TSLA"], href: "#market/TSLA" };
  const all = [{ id: "cash", kind: "cash", name: "Cash", usd: 90_071_992_547_409_931n, up: null, syms: [] }, { id: "X", kind: "baskets", name: "X", usd: 12_345n, up: -1.5, syms: ["TSLA"], parts: [part] }];
  assert.deepEqual(unpack(pack(all)), all);
  for (const bad of [null, "", "[]", "{}", "nonsense", '[{"id":"a"}]', '[{"id":"a","kind":"cash","name":"A","usd":5,"up":null,"syms":[]}]', '[{"id":"a","kind":"other","name":"A","usd":"5n","up":null,"syms":[]}]']) assert.equal(unpack(bad), null);
});
