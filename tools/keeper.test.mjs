import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account, Address, Keypair, SorobanDataBuilder, nativeToScVal } from "@stellar/stellar-sdk";
import {
  allowlist,
  blank,
  checkpoint,
  decide,
  discover,
  inspect,
  parseEvent,
  prepare,
  readState,
  reconcile,
  reserve,
  targets,
  tick,
  signIntent,
} from "./keeper.mjs";
import f from "../deployments/factory-testnet.json" with { type: "json" };
import sample from "../deployments/factory-example-testnet.json" with { type: "json" };
import market from "../deployments/testnet.json" with { type: "json" };

const LIMIT = market.guard.max_gap_bps;

const event = {
  ledger: 12,
  contractId: f.factory,
  topic: [
    nativeToScVal("created", { type: "symbol" }),
    ...[sample.creator, sample.vault].map((v) => new Address(v).toScVal()),
  ],
};
const now = Math.floor(Date.now() / 1000);
const health = { status: "healthy", latestLedgerCloseTime: String(now) };
const nav = {
  live: true,
  state: 0,
  blocked_by: 0,
  nav: 10000000000n,
  oldest_check: BigInt(now - 60),
  max_gap_bps: LIMIT - 1,
  closes_at: BigInt(now + 300),
};
const pool = { last_rebalance: BigInt(now - 86400), paused: false, open_orders: 0 };
test("event discovery accepts factory creations once, scans bounded pages without gaps", async () => {
  assert.equal(parseEvent(event), sample.vault);
  assert.equal(parseEvent({ ...event, inSuccessfulContractCall: false }), null);
  assert.equal(parseEvent({ ...event, contractId: f.usd }), null);
  const s = { ...blank(), from: 1 };
  const calls = [];
  await discover(
    {
      getEvents: async (q) => {
        calls.push(q);
        return q.startLedger === 11 ? { events: Array(200).fill(event), cursor: "alpha" } : { events: [event] };
      },
    },
    s,
    { oldestLedger: 10, latestLedger: 80000 },
  );
  assert.equal(calls[1].cursor, "alpha");
  assert.equal(calls[2].startLedger, 10011);
  assert.equal(s.gapBefore, 11);
  assert.equal(s.from, 40011);
  assert.deepEqual(s.registry, [sample.vault]);
  await assert.rejects(discover({}, s, { oldestLedger: 1, latestLedger: 3 }), /regressed/);
});
test("a failed scan does not advance the persistent checkpoint", async () => {
  const s = blank(),
    start = s.from;
  await assert.rejects(
    discover(
      {
        getEvents: async (q) => {
          if (q.startLedger > start) throw Error("offline");
          return { events: [] };
        },
      },
      s,
      { oldestLedger: start - 1, latestLedger: start + 20000 },
    ),
    /offline/,
  );
  assert.equal(s.from, start);
});
test("keeper rotates work fairly and requires explicit signing scope", async () => {
  const s = blank();
  s.registry = ["a", "b", "c", "d", "e", "f"];
  assert.deepEqual(targets(s, null), ["a", "b", "c", "d"]);
  s.rotation = 4;
  assert.deepEqual(targets(s, null), ["e", "f", "a", "b"]);
  assert.deepEqual(targets(s, [sample.vault]), [sample.vault]);
  assert.deepEqual(allowlist(sample.vault + "," + sample.vault), [sample.vault]);
  assert.deepEqual(allowlist(""), []);
  assert.equal(allowlist("registered"), null);
  assert.throws(() => allowlist(sample.creator), /Invalid/);
  await assert.rejects(tick({}, { state: s, allowed: [], signer: Keypair.random() }), /allowlist/);
  assert.equal((await tick({}, { state: s, halt: () => true })).halted, true);
});
test("a rebalance runs exactly when due. Open orders go first, a pause allows only settlement", () => {
  assert.deepEqual(decide(nav, pool, 86400n, now), { next: now, action: "rebalance" });
  assert.equal(decide(nav, pool, 86400n, now - 1).action, "idle");
  assert.equal(decide(nav, { ...pool, paused: true }, 86400n, now).action, "paused");
  assert.equal(decide(nav, { ...pool, open_orders: 2 }, 86400n, now).action, "settle");
  assert.equal(decide(nav, { ...pool, open_orders: 2, paused: true }, 86400n, now).action, "settle");
});
test("stale, missing and disputed reports or closed market stop all actions", () => {
  for (const bad of [
    { state: 1 },
    { live: false },
    { blocked_by: 4 },
    { nav: 0n },
    { oldest_check: undefined },
    { max_gap_bps: undefined },
    { max_gap_bps: LIMIT + 1 },
    { oldest_check: BigInt(now - 301) },
    { closes_at: BigInt(now) },
  ]) {
    assert.equal(decide({ ...nav, ...bad }, { ...pool, open_orders: 1 }, 86400n, now).action, "guard-held");
  }
});
test("unexpected vault code is refused before any transaction", async () => {
  const deps = {
    server: { getContractWasmByContractId: async () => new Uint8Array([1]) },
    get: async () => ({}),
  };
  await assert.rejects(inspect(deps, {}, sample.vault), /Unrecognized/);
  await assert.rejects(prepare({}, sample.creator, sample.vault, "withdraw"), /Only settlement/);
});
test("on-chain fee ceiling caps proposals, rolls over in UTC and rejects time regression", () => {
  const s = blank();
  assert.throws(() => reserve(s, 2_000_001, 86400), /transaction fee/);
  for (let i = 0; i < 50; i++) reserve(s, 2_000_000, 86400);
  assert.throws(() => reserve(s, 1, 86400), /daily/);
  reserve(s, 1, 172800);
  assert.equal(s.spent, 1);
  assert.throws(() => reserve(s, 1, 86400), /day/);
});
test("an interrupted broadcast blocks all new signatures until reconciled", async () => {
  const s = blank();
  s.pending = { hash: "a".repeat(64), expires: now + 30 };
  const server = { getHealth: async () => health, getTransaction: async () => ({ status: "NOT_FOUND" }) };
  const result = await tick({ server }, { state: s });
  assert.equal(result.reconciled.status, "waiting");
  assert.ok(s.pending);
  server.getTransaction = async () => ({
    status: "SUCCESS",
    returnValue: nativeToScVal(2, { type: "u32" }),
    ledger: 345,
  });
  assert.equal((await reconcile(server, s, () => {})).result, "2");
  assert.equal(s.pending, null);
  assert.equal(s.history.length, 1);
  s.pending = { hash: "b".repeat(64), expires: now - 60 };
  server.getTransaction = async () => ({ status: "NOT_FOUND" });
  assert.equal((await reconcile(server, s, () => {})).status, "expired-unconfirmed");
  assert.equal(s.pending, null);
});
test("checkpoint survives restart, invalid state fails closed", () => {
  const path = mkdtempSync(join(tmpdir(), "o7-test-"));
  try {
    const file = join(path, "keeper.json");
    const s = readState(file);
    s.registry.push(sample.vault);
    s.rotation = 4;
    checkpoint(file, s);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readState(file), s);
    assert.equal(readFileSync(file, "utf8").includes("secret"), false);
    writeFileSync(file, "{}");
    assert.throws(() => readState(file), /Invalid/);
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
});
test("a simulated call requesting signing authority must be refused", async () => {
  const server = {
    getAccount: async () => new Account(sample.creator, "10"),
    getHealth: async () => health,
    simulateTransaction: async () => ({ transactionData: {}, result: { auth: [{}] } }),
  };
  await assert.rejects(prepare(server, sample.creator, sample.vault, "settle"), /authorization/);
});
test("simulated settle and due rebalance generate bounded transaction hashes and skip a no-op", async () => {
  const kp = Keypair.random();
  const result = { auth: [], retval: nativeToScVal(0, { type: "u32" }) };
  const server = {
    getAccount: async () => new Account(kp.publicKey(), "10"),
    getHealth: async () => health,
    simulateTransaction: async () => ({
      _parsed: true,
      transactionData: new SorobanDataBuilder(),
      result,
      minResourceFee: "50000",
    }),
  };
  assert.equal(await prepare(server, kp.publicKey(), sample.vault, "settle"), null);
  for (const [method, value, type] of [
    ["settle", 2, "u32"],
    ["rebalance", 9990000000n, "i128"],
  ]) {
    result.retval = nativeToScVal(value, { type });
    const { tx, expires } = await prepare(server, kp.publicKey(), sample.vault, method);
    assert.equal(expires, now + 60);
    assert.equal(tx.timeBounds.maxTime, String(expires));
    assert.equal(tx.source, kp.publicKey());
    assert.equal(tx.operations.length, 1);
    const signed = signIntent(tx, kp);
    assert.match(signed, /^[0-9a-f]{64}$/);
    assert.equal(signed, Buffer.from(tx.hash()).toString("hex"));
    assert.equal(tx.operations[0].func.value.functionName.toString(), method);
  }
});
