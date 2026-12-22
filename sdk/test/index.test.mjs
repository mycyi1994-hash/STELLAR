import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Account, Address, Operation, TransactionBuilder, contract, nativeToScVal } from "@stellar/stellar-sdk";
import { OPEN_ASSETS, Orbit7, REASONS, TESTNET } from "../dist/index.js";

const deployment = JSON.parse(readFileSync(new URL("../../deployments/testnet.json", import.meta.url)));
/** An Orbit7 whose contracts answer from a table of method names. */
const answering = (answers) => Object.assign(new Orbit7(), { read: async (_id, method, args) => answers[method](args) });
const verdict = (reason, prices = []) => ({ verdict: () => ({ reason, prices }) });

test("it reads the deployed contracts", () => {
  for (const [name, id] of Object.entries(TESTNET.contracts)) assert.equal(id, name === "openGuard" ? deployment.open.guard : deployment.contracts[name], name);
  assert.deepEqual(OPEN_ASSETS, deployment.open.assets);
  assert.equal(TESTNET.networkPassphrase, deployment.passphrase);
});

test("each question goes to the guard that answers it", async () => {
  const asked = [];
  const sdk = (options) => Object.assign(new Orbit7(options), { read: async (id, _method, args) => (asked.push([id, args.assets]), { reason: 0, prices: args.assets.map(() => 100_000_000n) }) });
  await sdk({ strict: false }).price("NVDA");
  // A deployment of one's own with one guard: that guard, not testnet's strict one.
  await sdk({ contracts: { guard: "CMINE" } }).price("NVDA");
  await sdk({ contracts: { guard: "CMINE", strictGuard: "CSTRICT" } }).price("NVDA");
  // The strict guard is the one asked unless the caller says otherwise.
  await sdk().prices(["NVDA", "AAPL"]);
  await sdk().price("XLM");
  await sdk().prices(["BTC", "ETH"]);
  assert.deepEqual(asked, [
    [TESTNET.contracts.guard, ["NVDA"]],
    ["CMINE", ["NVDA"]],
    ["CSTRICT", ["NVDA"]],
    [TESTNET.contracts.strictGuard, ["NVDA", "AAPL"]],
    [TESTNET.contracts.openGuard, ["XLM"]],
    [TESTNET.contracts.openGuard, ["BTC", "ETH"]],
  ]);
  await assert.rejects(sdk().prices(["XLM", "NVDA"]), /not XLM/);
});

test("a price, or the reason there is none", async () => {
  assert.deepEqual(await answering(verdict(0, [14_012_000_000n])).price("NVDA"), { ok: true, price: 140.12, raw: 14_012_000_000n });
  assert.deepEqual(await answering(verdict(4, [14_012_000_000n])).price("NVDA"), { ok: false, reason: "MarketClosed", code: 4 });
  assert.deepEqual(await answering(verdict(77)).price("NVDA"), { ok: false, reason: "Unknown", code: 77 });
});

test("several prices pass together or not at all", async () => {
  assert.deepEqual(await answering(verdict(0, [100_000_000n, 200_000_000n])).prices(["AAPL", "TSLA"]), { ok: true, prices: { AAPL: 1, TSLA: 2 } });
  assert.deepEqual(await answering(verdict(9, [1n, 2n])).prices(["AAPL", "TSLA"]), { ok: false, reason: "PriceMismatch", code: 9 });
});

test("the reasons are the guard's own error codes", () => {
  const source = readFileSync(new URL("../../contracts/guard/src/lib.rs", import.meta.url), "utf8");
  for (const [code, name] of Object.entries(REASONS)) assert.match(source, new RegExp(`\\b${name} = ${code},`));
});

test("a stock Orbit7 does not price is refused before any call", async () => {
  await assert.rejects(new Orbit7().price("GME"), /not GME/);
  await assert.rejects(new Orbit7().prices([]), RangeError);
});

test("the market's hours are dates", async () => {
  const market = (s) => answering({ status: () => ({ state: 0, closes_at: 0n, next_open: 0n, regular_open: 0n, ...s }) }).market();
  assert.deepEqual(await market({ closes_at: 1_797_600_000n }), { open: true, regularHours: false, opensAt: null, closesAt: new Date(1_797_600_000_000) });
  assert.deepEqual(await market({ closes_at: 1_797_600_000n, regular_open: 1_797_517_800n }), { open: true, regularHours: true, opensAt: null, closesAt: new Date(1_797_600_000_000) });
  assert.deepEqual(await market({ state: 1, next_open: 1_797_814_800n }), { open: false, regularHours: false, opensAt: new Date(1_797_814_800_000), closesAt: null });
});

test("withPrices puts the reports and the call in one Bundle call", async (t) => {
  const user = deployment.admin;
  const lender = TESTNET.contracts.clock;
  const args = [Address.fromString(user).toScVal(), nativeToScVal(5n, { type: "i128" })];
  const raw = new TransactionBuilder(new Account(user, "1"), { fee: "100", networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(Operation.invokeContractFunction({ contract: lender, function: "borrow", args }))
    .setTimeout(30);
  const call = { raw, options: { publicKey: user }, simulate: () => "the call alone" };
  let opened;
  t.mock.method(contract.Client, "from", async (o) => ((opened = o), { call: async (a) => a }));

  const reports = [{ feed: TESTNET.contracts.primaryFeed, reports: [{ asset: "NVDA" }] }];
  const got = await new Orbit7().withPrices(["NVDA"], call, reports);
  assert.equal(opened.contractId, TESTNET.contracts.bundle);
  assert.deepEqual({ ...got, args: got.args.map((a) => a.toXDR("base64")) }, { user, prices: reports, contract: lender, function: "borrow", args: args.map((a) => a.toXDR("base64")) });

  assert.equal(await new Orbit7().withPrices(["NVDA"], call, []), "the call alone");
  await assert.rejects(new Orbit7().withPrices(["NVDA"], { ...call, options: {} }, reports), /publicKey/);
});

test("newer() brings only what the chain does not have", async (t) => {
  // Every feed's newest round is from second 1000, and so is the one the chain has.
  const word = (n) => BigInt(n).toString(16).padStart(64, "0");
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    const { method } = JSON.parse(body);
    if (method === "eth_call") return Response.json({ result: "0x" + [1, 5, 1000, 1010, 1].map(word).join("") });
    throw new Error("nothing is newer, so no report is needed");
  });
  const o = answering({ quotes: ({ assets }) => assets.map(() => ({ source_time: 1000n })) });
  assert.deepEqual(await o.newer(["NVDA"]), []);
});
