import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contract } from "@stellar/stellar-sdk";
import { Orbit7, SYMBOLS, TESTNET, verifyVerdict, regularHours, jsonReplacer, formatPrice } from "@orbit7/sdk";

const json = (file, reviver) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"), reviver);
const recording = json("./recording.json", (_, v) => typeof v === "string" && /^-?\d+$/.test(v) ? BigInt(v) : v);
const { verdict, config, capturedAt } = recording;
const time = BigInt(Math.floor(Date.parse(capturedAt) / 1000));

test("package defaults match Orbit7's deployment records", () => {
  const d = json("../../deployments/testnet.json");
  const b = json("../../deployments/blend-testnet.json");
  assert.equal(d.rpcUrl, TESTNET.rpcUrl);
  assert.equal(d.passphrase, TESTNET.passphrase);
  assert.deepEqual(d.config.components, SYMBOLS);
  assert.equal(b.vault, TESTNET.contracts.vault);
  assert.equal(b.navfeed, TESTNET.contracts.navfeed);
  for (const id of ["clock", "guard", "vault"]) assert.equal(d.contracts[id], TESTNET.contracts[id]);
});

test("exact formatting and JSON transport for large prices", () => {
  assert.equal(formatPrice(0n), "0.00000000");
  assert.equal(formatPrice(-19n), "-0.00000019");
  assert.equal(formatPrice(170141183460469231731687303715884105727n), "1701411834604692317316873037158.84105727");
  assert.equal(JSON.stringify([0n, -1n, 2], jsonReplacer), '["0","-1",2]');
});

test("contract addresses, network, inputs and timeout are checked ahead of RPC", async () => {
  assert.throws(() => new Orbit7({ network: "mainnet" }), /testnet/);
  assert.throws(() => new Orbit7({ timeoutMs: -1 }), /timeout/);
  assert.throws(() => new Orbit7({ contracts: { vault: "bad id" } }), /contract ID/);
  const orbit = new Orbit7();
  await assert.rejects(orbit.guard.price("TSLA_USD"), /tickers/);
  await assert.rejects(orbit.guard.verdict([]), /tickers/);
  await assert.rejects(orbit.guard.prices(["META", "META"]), /tickers/);
  await assert.rejects(orbit.market.statusAt(-1n), /Unix/);
  await assert.rejects(orbit.market.statusAt(2n ** 64n), /Unix/);
  await assert.rejects(orbit.index.nav("XYZ"), /sMAG7/);
});

test("recorded testnet basket passes at capture time and expires at boundary + 1", () => {
  assert.equal(verifyVerdict(verdict, config, time).accepted, true);
  const last = verdict.oldest_confirmed + config.max_age;
  assert.equal(verifyVerdict(verdict, config, last).accepted, true);
  assert.equal(verifyVerdict(verdict, config, last + 1n).reason, "Stale price");
  assert.equal(verifyVerdict(verdict, config, verdict.market.closes_at).reason, "Market closed");
});

test("a stricter consumer can stop quotes but cannot override a refusal", () => {
  assert.equal(verifyVerdict(verdict, { ...config, max_gap_bps: verdict.max_gap_bps }, time).accepted, true);
  assert.equal(verifyVerdict(verdict, { ...config, max_gap_bps: verdict.max_gap_bps - 1 }, time).reason, "Price mismatch");
  for (const reason of [4, 5, 9, 14, 999]) {
    assert.equal(verifyVerdict({ ...verdict, reason }, config, time).accepted, false);
  }
});

test("one gap limit at every hour; regular hours are still known", () => {
  assert.equal(regularHours(1_797_346_800n), true); // Tuesday 15 Dec 2026, 10:00 New York
  assert.equal(regularHours(1_797_346_800n - 4n * 3600n), false); // 06:00, pre-market
  assert.equal(regularHours(1_797_346_800n + 7n * 3600n), false); // 17:00, after-hours
  assert.equal(regularHours(1_797_692_400n), false); // Saturday
  const g = verdict.max_gap_bps;
  const tight = { ...config, max_gap_bps: Math.max(1, g - 1) };
  assert.equal(verifyVerdict(verdict, tight, time).reason, g > 1 ? "Price mismatch" : "Accepted");
  assert.equal(verifyVerdict(verdict, { ...config, max_gap_bps: 0 }, time).reason, "Invalid policy");
});

test("incomplete, inconsistent or future data fails closed", () => {
  for (const mutation of [
    { prices: [] }, { checks: verdict.checks.slice(1) },
    { gaps: verdict.gaps.map(() => 0) }, { max_gap_bps: 0 },
    { prices: verdict.prices.map(() => 0n) }, { oldest_source: 1n },
    { oldest_confirmed: time + 1n }, { check_oldest_source: time - 172801n },
  ]) {
    assert.equal(verifyVerdict({ ...verdict, ...mutation }, config, time).accepted, false);
  }
  assert.equal(verifyVerdict(verdict, { ...config, max_age: 0n }, time).accepted, false);
});

test("wire encoding uses separate Stellar and Other SEP-40 variants, null quotes are preserved", async t => {
  const sdk = new Orbit7();
  const factory = t.mock.method(contract.Client, "from", async opts => opts.contractId);
  const calls = [];
  const results = [recording.price, undefined, recording.sep, null, { price: -1n, timestamp: time }];
  t.mock.method(contract.Client, "invoke", async (...args) => {
    calls.push(args);
    return { result: results.shift() };
  });
  assert.deepEqual(await sdk.guard.price("AAPL"), recording.price);
  assert.equal(await sdk.guard.price("AAPL"), null);
  assert.deepEqual(await sdk.navfeed.price(), recording.sep);
  assert.equal(await sdk.navfeed.price(), null);
  await assert.rejects(sdk.navfeed.price(), /Invalid SEP-40/);
  assert.deepEqual(calls[0], [sdk.contracts.guard, "lastprice", { asset: { tag: "Other", values: ["AAPL"] } }]);
  assert.deepEqual(calls[2], [sdk.contracts.navfeed, "lastprice", { asset: { tag: "Stellar", values: [sdk.contracts.vault] } }]);
  assert.equal(factory.mock.callCount(), 2);
});

test("RPC startup can recover, transport errors do not return cached prices", async t => {
  const sdk = new Orbit7();
  let loaded = false;
  t.mock.method(contract.Client, "from", async () => {
    if (!loaded) { loaded = true; throw new Error("startup"); }
    return {};
  });
  let n = 0;
  t.mock.method(contract.Client, "invoke", async () => {
    if (++n === 3) throw new Error("disconnected");
    return { result: { ...recording.nav, live: n === 1 } };
  });
  await assert.rejects(sdk.index.nav(), /startup/);
  assert.equal(await sdk.index.nav(), recording.nav.nav);
  assert.equal(await sdk.index.nav(), null);
  await assert.rejects(sdk.index.nav(), /disconnected/);
});

test("guard checks a basket in one call, rejects truncated results", async t => {
  const sdk = new Orbit7();
  t.mock.method(contract.Client, "from", async () => ({}));
  t.mock.method(contract.Client, "invoke", async (_, method, args) => {
    if (method === "verdict") return { result: { ...verdict, prices: [] } };
    assert.equal(method, "checked_prices");
    assert.deepEqual(args.assets, ["META", "GOOGL"]);
    return { result: [1n] };
  });
  await assert.rejects(sdk.guard.prices(["META", "GOOGL"]), /Invalid basket/);
  await assert.rejects(sdk.guard.verdict(), /Incomplete verdict/);
});

test("statusAt uses Unix seconds and alternate vault reads stay scoped", async t => {
  const custom = TESTNET.contracts.clock; // unique valid ID for this mock
  const sdk = new Orbit7();
  t.mock.method(contract.Client, "from", async opts => opts.contractId);
  const calls = [];
  t.mock.method(contract.Client, "invoke", async (...args) => {
    calls.push(args);
    return { result: recording.status };
  });
  await sdk.market.statusAt(time);
  await sdk.index.info(custom);
  await sdk.index.components(custom);
  await sdk.index.pool();
  assert.deepEqual(calls, [
    [sdk.contracts.clock, "status_at", { t: time }],
    [custom, "nav_info", undefined],
    [custom, "components", undefined],
    [sdk.contracts.vault, "pool", undefined],
  ]);
});

test("the primary source must be from this session even if just confirmed", () => {
  const badTime = verdict.market.stretch_open - 1n;
  const source_times = [badTime, ...verdict.source_times.slice(1)];
  const result = verifyVerdict({ ...verdict, source_times, oldest_source: badTime }, config, time);
  assert.deepEqual(result, { accepted: false, reason: "Stale price" });
});

test("collateral snapshot rejects stale, partial, withheld and inconsistent reads", async () => {
  const {collateralCheck} = await import("@orbit7/sdk");
  const {nav,sep}=recording;
  assert.equal(collateralCheck(verdict,nav,sep,time).price,sep.price);
  assert.ok(sep.price > 0n && sep.price <= nav.nav);
  // The lender's quote is what the vault pays for one sMAG7: at most NAV, never above it.
  const paid = nav.nav - (nav.nav * 30n) / 10000n;
  assert.equal(collateralCheck(verdict,nav,{...sep,price:paid},time).price,paid);
  for(const quote of [null,{...sep,price:nav.nav+1n},{...sep,price:0n},{...sep,timestamp:sep.timestamp-1n}]){
    assert.equal(collateralCheck(verdict,nav,quote,time).accepted,false);
  }
  assert.equal(collateralCheck(verdict,nav,sep,time+301n).accepted,false);
  assert.equal(collateralCheck({...verdict,prices:[]},nav,sep,time).accepted,false);
  assert.equal(collateralCheck(verdict,{...nav,live:false},sep,time).accepted,false);
});
