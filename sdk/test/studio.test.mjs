import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { contract, rpc } from "@stellar/stellar-sdk";
import { Orbit7, FACTORY, QUORUM_HASH, BACKING_HASH, SYMBOLS, participation, reserveReport } from "@orbit7/sdk";

const manifest = (name) => JSON.parse(readFileSync(new URL("../../deployments/" + name + ".json", import.meta.url)));
const sample = manifest("factory-example-testnet");
const basket = manifest("backing-testnet");
const proof = manifest("quorum-proof");
const creator = sample.creator;
const config = { signers: proof.signers, source: "Demo only", symbols: SYMBOLS };
const health = {
  since: 600n,
  as_of: 900n,
  last_seen: [620n, 600n, 0n],
  active_minutes: [1n, 1n, 0n],
  confirmed_at: 600n,
  confirmed_minutes: 1n,
  participants: 3,
};
const reserve = (leg, quantity = 8n) => ({ leg, held: leg.units * quantity, required: leg.units * quantity });
const legs = basket.assets.map(({ token, synthetic, units }) => ({ token, synthetic, units: BigInt(units) }));

test("deployment pins match the published testnet manifests", () => {
  const deployed = manifest("factory-testnet");
  for (const [key, value] of Object.entries(FACTORY)) assert.equal(value, deployed[key]);
  assert.equal(BACKING_HASH, basket.wasmHash);
  assert.equal(QUORUM_HASH, proof.wasm.quorum);
  assert.equal(sample.factory, FACTORY.factory);
});

test("invalid deployment, identity, and duration inputs are rejected before any RPC", async () => {
  assert.throws(() => new Orbit7({ factory: { ...FACTORY, vaultHash: "invalid" } }), /factory pins/);
  assert.throws(() => new Orbit7({ factory: { ...FACTORY, guard: FACTORY.usd } }), /factory pins/);
  const client = new Orbit7();
  await assert.rejects(client.factory.verify(creator, "sAI", "bad"), /contract ID/);
  await assert.rejects(client.factory.lookup("bad", "sAI"), /account or contract/);
  for (const ticker of ["sMAG7", "AAPL", "sA", "sTSLa", "sLONGERTHAN9"]) {
    await assert.rejects(client.factory.lookup(creator, ticker), /ticker/);
  }
  await assert.rejects(client.quorum.health(proof.contracts.indexRelay, 0n), /age limit/);
  await assert.rejects(client.index.risk("bad"), /contract ID/);
  await assert.rejects(client.backing.reserves("bad"), /contract ID/);
});

function mocked(t) {
  const digest = (value) => createHash("sha256").update(value).digest("hex");
  const factoryBytes = Buffer.from("mock factory build"),
    vaultBytes = Buffer.from("mock vault build");
  const pins = { ...FACTORY, factoryHash: digest(factoryBytes), vaultHash: digest(vaultBytes) };
  const data = {
    lookup: sample.vault,
    template: { usd: pins.usd, guard: pins.guard, vault_hash: Buffer.from(pins.vaultHash, "hex") },
    config: {
      admin: creator,
      usd: pins.usd,
      guard: pins.guard,
      components: ["NVDA", "MSFT", "GOOGL"],
      fee_bps: 30,
      max_trade: 10_000_000_000n,
      launch_nav: 10_000_000_000n,
      cap_bps: 8000,
      fill_delay: 20n,
      rebalance_interval: 2592000n,
    },
    symbol: "sAI",
    risk_info: {
      enabled: true,
      sell_fee_bps: 30,
      buy_fee_bps: 80,
      reserve_cut_bps: 2000,
      reserve_usd: 0n,
      issue_cap_bps: 7000,
    },
    target_weights: [5000, 3000, 2000],
    health,
    reserves: legs.map((l) => reserve(l)),
  };
  const bytes = new Map([
    [sample.factory, factoryBytes],
    [sample.vault, vaultBytes],
  ]);
  const calls = [];
  t.mock.method(
    rpc.Server.prototype,
    "getContractWasmByContractId",
    async (id) => bytes.get(id) ?? Buffer.from("unknown"),
  );
  t.mock.method(contract.Client, "from", async (opts) => opts.contractId);
  t.mock.method(contract.Client, "invoke", async (id, method, args) => {
    calls.push([id, method, args]);
    const key = method === "config" && id === sample.factory ? "template" : method;
    if (method === "config" && id === proof.contracts.indexRelay) return { result: config };
    return { result: data[key] };
  });
  return { client: new Orbit7({ factory: pins }), bytes, data, calls, pins };
}

test("lookup is scoped to creator and ticker, handles tombstones and distinguishes template verification", async (t) => {
  const { client, calls, data, pins } = mocked(t);
  assert.equal(await client.factory.lookup(creator, "sAI"), sample.vault);
  assert.deepEqual(calls[0], [sample.factory, "lookup", { creator, symbol: "sAI" }]);
  data.lookup = undefined;
  assert.equal(await client.factory.lookup(sample.vault, "sAI"), null);
  await assert.rejects(client.factory.verify(creator, "sAI"), /registry entry/);
  assert.deepEqual(await client.factory.verifyTemplate(), pins);
  data.lookup = sample.vault;
  await assert.rejects(client.factory.verify(creator, "sAI", basket.contract), /registry entry/);
});

test("verification checks the actual bytes of both contracts on each read", async (t) => {
  const { client, data, bytes } = mocked(t);
  const verify = () => client.factory.verify(creator, "sAI", sample.vault);
  const result = await verify();
  assert.deepEqual(result, {
    vault: sample.vault,
    symbol: "sAI",
    config: data.config,
    risk: data.risk_info,
    weights_bps: data.target_weights,
  });
  for (const id of [sample.factory, sample.vault]) {
    const previous = bytes.get(id);
    bytes.set(id, Buffer.from("changed bytes"));
    await assert.rejects(verify(), /WASM mismatch/);
    bytes.set(id, previous);
  }
  data.template.vault_hash = Buffer.alloc(32);
  await assert.rejects(verify(), /factory configuration/);
});

test("verification rejects mismatched identity, fees, invalid components and weights", async (t) => {
  const { client, data } = mocked(t);
  const verify = () => client.factory.verify(creator, "sAI");
  for (const [field, changes] of Object.entries({
    config: [
      { admin: sample.vault },
      { guard: proof.contracts.guard },
      { fee_bps: 20 },
      { fill_delay: 30n },
      { rebalance_interval: 89999n },
      { components: ["AAPL", "AAPL", "GOOGL"] },
    ],
    risk_info: [
      { enabled: false },
      { buy_fee_bps: 131 },
      { reserve_cut_bps: 0 },
      { reserve_usd: -1n },
      { issue_cap_bps: 3000 },
    ],
  })) {
    const initial = data[field];
    for (const patch of changes) {
      data[field] = { ...initial, ...patch };
      await assert.rejects(verify());
    }
    data[field] = initial;
  }
  for (const bad of [null, [], [5000, 5000], [5000, 4999, 0], [5000, 2500.1, 2499.9]]) {
    data.target_weights = bad;
    await assert.rejects(verify(), /weights/);
  }
});

test("health and reserve reads pin each implementation", async (t) => {
  const { client } = mocked(t);
  await assert.rejects(client.quorum.health(proof.contracts.indexRelay), /WASM mismatch/);
  await assert.rejects(client.backing.reserves(basket.contract), /WASM mismatch/);
});

test("quorum report breaks out signed slots, stale status and missing participants", () => {
  const view = participation(config, health, 300n);
  assert.equal(view.status, "fresh");
  assert.equal(view.age, 300n);
  assert.equal(view.minutes, 6n);
  assert.equal(view.confirmation_bps, 1666);
  assert.equal(view.operators[2].seconds_ago, null);
  assert.equal(view.operators[1].signed_latest, true);
  assert.equal(participation(config, { ...health, as_of: 901n }, 300n).status, "stale");
  assert.equal(
    participation(config, { ...health, confirmed_at: 0n, confirmed_minutes: 0n, participants: 0 }, 300n).status,
    "waiting",
  );
  for (const mutation of [
    { participants: 1 },
    { participants: 8 },
    { since: 901n },
    { last_seen: [620n, 598n, 0n] },
    { confirmed_at: 902n },
    { confirmed_minutes: 7n },
    { active_minutes: [6n, 7n, 0n] },
  ]) {
    assert.throws(() => participation(config, { ...health, ...mutation }, 300n));
  }
});

test("reserves use one atomic read and distinguish surplus, zero liabilities and deficits", () => {
  const report = (items) => reserveReport(basket.contract, items);
  assert.equal(report(legs.map((l) => reserve(l, 0n))).status, "empty");
  const rows = legs.map((l) => reserve(l));
  rows[0].held += 2n;
  const full = report(rows);
  assert.equal(full.status, "covered");
  assert.equal(full.lots, 8n);
  rows[1].held -= 1n;
  const deficit = report(rows);
  assert.equal(deficit.status, "shortfall");
  assert.equal(deficit.legs[1].shortfall, 1n);
  assert.equal(deficit.legs[0].shortfall, 0n);
  assert.equal(report([rows[0], reserve({ ...legs[1], synthetic: true })]).hybrid, true);
});

test("reject mixed observations, rounding, duplicates and multiple synthetic legs", () => {
  const rows = legs.map((l) => reserve(l));
  for (const bad of [
    [rows[0]],
    [rows[0], rows[0]],
    [rows[0], reserve(legs[1], 3n)],
    [rows[0], { ...rows[1], required: 1n }],
    [{ ...rows[0], held: -1n }, rows[1]],
    legs.map((l) => reserve({ ...l, synthetic: true })),
  ])
    assert.throws(() => reserveReport(basket.contract, bad));
});
