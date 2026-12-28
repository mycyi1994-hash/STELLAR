import { test } from "node:test";
import assert from "node:assert/strict";
import { contract } from "@stellar/stellar-sdk";
import { landed, patient, value } from "../src/retry.ts";

const config = { url: "rpc" };
const refused = { response: { status: 429 }, config };
const full = { status: 200, config, data: { error: { code: -32004, message: "preflight queue full; retry later" } } };
const fine = { status: 200, config, data: { result: 1 } };
const now = () => Promise.resolve();

test("a 429 is asked again, and the answer that comes is the answer", async () => {
  let asked = 0;
  const [, failed] = patient(async (c) => {
    assert.equal(c, config);
    if (++asked < 2) throw refused;
    return fine;
  }, now);
  assert.deepEqual([await failed(refused), asked], [fine, 2]);
});
test("an answer that says the queue is full is asked again too", async () => {
  let asked = 0;
  const [answered] = patient(async () => (++asked < 2 ? full : fine), now);
  assert.deepEqual([await answered(full), asked], [fine, 2]);
  // An answer that is not busy is given back as it is, and nothing is asked.
  assert.deepEqual([await answered(fine), asked], [fine, 2]);
});
test("after two more it gives up, with what the RPC said last", async () => {
  let asked = 0;
  const [answered, failed] = patient(async () => {
    asked++;
    throw refused;
  }, now);
  await assert.rejects(failed(refused), (e) => e === refused);
  assert.equal(asked, 2);
  await assert.rejects(answered(full), (e) => e === refused);
  const [still] = patient(async () => full, now);
  assert.equal(await still(full), full);
});
test("any other failure is not asked again", async () => {
  let asked = 0;
  const down = { response: { status: 503 }, config };
  const [, quiet] = patient(async () => {
    asked++;
    return fine;
  }, now);
  await assert.rejects(quiet(down), (e) => e === down);
  assert.equal(asked, 0);
  const other = new Error("no such contract");
  const [, failed] = patient(async () => {
    throw other;
  }, now);
  await assert.rejects(failed(refused), (e) => e === other);
});

test("a transaction the ledger took in and failed is not called done", () => {
  assert.throws(() => landed({ status: "FAILED" }), /did not go through/);
  assert.equal(landed({ status: "SUCCESS" }), true);
  assert.equal(landed(undefined), true);
});

test("a refusal handed back in a number's place is thrown, and an answer is not", () => {
  assert.throws(() => value(new contract.Err({ message: "Diverged" })), /Diverged/);
  assert.equal(value(100n), 100n);
  assert.equal(value(0n), 0n);
  assert.equal(value(null), null);
  assert.deepEqual(value([1, 2]), [1, 2]);
});
