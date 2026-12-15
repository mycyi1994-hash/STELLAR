import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cycle, inspect, limits, scale, targetUnits } from "./hedge-core.mjs";

const cfg = { ...limits(5000, 100, 200), markets: [{ symbol: "A", asset: "mock" }] };
const leg = {
  symbol: "A",
  asset: "mock",
  units: 10n ** 12n,
  price: 100n * 10n ** 8n,
  before: 0n,
  target: scale / 4n,
  pay: 250250000n,
};
const p = {
  supply: scale,
  lp_balance: scale / 2n,
  lp_supply: scale,
  cash: leg.pay,
  turnover: leg.pay,
  legs: [leg],
};

test("delta covers the requested fraction of LP exposure, flooring at each fixed-point conversion", () => {
  assert.equal(inspect(p, cfg), "trade");
  assert.equal(targetUnits({ ...p, lp_balance: 0n, lp_supply: 0n, supply: 0n }, leg, 5000), 0n);
  assert.equal(targetUnits({ ...p, lp_balance: 1n, lp_supply: 3n }, leg, 3333), 1110999n);
  assert.throws(() => targetUnits({ ...p, lp_supply: 1n }, leg, 5000));
});
test("turnover, price, target and token identity are independently checked before signing", () => {
  for (const bad of [{ target: 1n }, { pay: 0n }, { price: 0n }, { symbol: "B" }, { asset: "other" }]) {
    assert.throws(() => inspect({ ...p, legs: [{ ...leg, ...bad }] }, cfg));
  }
  assert.throws(() => inspect({ ...p, turnover: 1n }, cfg));
  assert.throws(() => inspect({ ...p, cash: 1n }, cfg));
  assert.throws(() => inspect(p, { ...cfg, max_order: 1n }));
});
test("halt, no-op, dry-run and kill request never sign", async () => {
  const venue = {
    state: async () => ({ result: { halted: false } }),
    preview: async () => ({ result: p }),
    execute: async () => assert.fail("signing path"),
  };
  assert.equal((await cycle({ venue, cfg }, false)).action, "preview");
  assert.equal((await cycle({ venue, cfg }, true, () => true)).action, "preview");
  venue.preview = async () => ({
    result: { ...p, cash: 0n, turnover: 0n, legs: [{ ...leg, before: leg.target, pay: 0n }] },
  });
  assert.equal((await cycle({ venue, cfg }, true)).action, "balanced");
  venue.state = async () => ({ result: { halted: true } });
  venue.preview = async () => assert.fail("should not quote a halted venue");
  assert.equal((await cycle({ venue, cfg }, true)).action, "halted");
});
test("guard refusal is a hold, and unexpected preflight errors stop the worker", async () => {
  const venue = {
    state: async () => ({ result: { halted: false } }),
    preview: async () => {
      throw Error("Error(Contract, #404)");
    },
  };
  await assert.rejects(cycle({ venue, cfg }, true), (e) => e.hold === true);
  venue.preview = async () => {
    throw Error("RPC unavailable");
  };
  await assert.rejects(cycle({ venue, cfg }, true), (e) => !e.hold);
});
test("oversized policies and reversed limits are rejected", () => {
  for (const a of [
    [0, 10, 10],
    [10001, 10, 20],
    [7500, 0, 1],
    [7500, 1001, 2000],
    [7500, 50, 49],
    [7500, 100, 5001],
    [100, 2.5, 10],
  ])
    assert.throws(() => limits(...a));
});
test("demo defaults to offline preview without opening a signer", () => {
  const app = new URL("./hedge.mjs", import.meta.url);
  assert.match(
    execFileSync(process.execPath, [app.pathname, "demo"], {
      encoding: "utf8",
      env: { HEDGE_TESTNET_SECRET: "invalid" },
    }),
    /Dry run/,
  );
});

import { verify } from "./hedge-check.mjs";
import proof from "../deployments/hedge-testnet.json" with { type: "json" };

test("recorded position opened at 75% coverage of a three-quarter LP share and was closed in full", () => {
  verify(proof);
  for (const mutation of [
    (r) => {
      r.open.legs[0].target = "1";
    },
    (r) => {
      r.close.legs[0].after = "1";
    },
    (r) => {
      r.close.legs[1].price = "0";
    },
    (r) => {
      r.coverageBps = 8000;
    },
    (r) => {
      r.close.nonce = "3";
    },
    (r) => {
      r.config.markets[0].asset = r.config.quote;
    },
    (r) => {
      r.transactions.close = r.transactions.open;
    },
    (r) => {
      r.network = "mainnet";
    },
  ]) {
    const bad = structuredClone(proof);
    mutation(bad);
    assert.throws(() => verify(bad));
  }
});

test("typed SDK simulation failures wait for the next fresh plan before any signature", async () => {
  const simulation = { error: "HostError: Error(Contract, #404)" };
  const venue = { state: async () => ({ result: { halted: false } }), preview: async () => ({ simulation }) };
  await assert.rejects(cycle({ venue, cfg }, true), (e) => e.hold === true);
  venue.preview = async () => ({ result: p });
  venue.execute = async () => ({ simulation: { error: "HostError: Error(Contract, #408)" } });
  await assert.rejects(cycle({ venue, cfg }, true), (e) => e.hold === true);
});
