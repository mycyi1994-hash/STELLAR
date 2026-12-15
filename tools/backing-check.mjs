// Read-only proof checker. Supply --rpc while testnet still retains these transactions.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Address, Asset, Networks, rpc, scValToNative } from "@stellar/stellar-sdk";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const wasm = new URL("../target/wasm32v1-none/release/orbit7_backing.wasm", import.meta.url);
const server = process.argv.includes("--rpc") ? new rpc.Server("https://soroban-testnet.stellar.org") : null;

async function check(hybrid) {
  const file = new URL("../deployments/backing-" + (hybrid ? "hybrid-" : "") + "testnet.json", import.meta.url);
  const proof = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(proof.network, "testnet");
  assert.equal(proof.mockAssets, true);
  assert.equal(proof.hybrid, hybrid);
  assert.equal(proof.assets.length, 2);
  assert.equal(proof.assets.filter((leg) => leg.synthetic).length, Number(hybrid));
  if (existsSync(wasm)) assert.equal(sha256(readFileSync(wasm)), proof.wasmHash);
  for (const leg of proof.assets) {
    assert.equal(new Asset(leg.code, proof.issuer).contractId(Networks.TESTNET), leg.token);
  }
  const calls = proof.transactions.slice(-3);
  assert.deepEqual(calls.map((t) => t.step), ["issue 8", "redeem 3", "redeem 5"]);
  assert.deepEqual(proof.checks.map((c) => c.remaining), ["8", "5", "0"]);
  for (const { remaining, reserves } of proof.checks) {
    assert.equal(reserves.length, proof.assets.length);
    for (const [i, r] of reserves.entries()) {
      const { code, ...leg } = proof.assets[i];
      assert.deepEqual(r.leg, leg);
      assert.equal(r.required, String(BigInt(leg.units) * BigInt(remaining)));
      assert.equal(r.held, r.required);
    }
  }

  if (server) {
    const [code, ...receipts] = await Promise.all([
      server.getContractWasmByContractId(proof.contract),
      ...calls.map(({ hash }) => server.getTransaction(hash)),
    ]);
    assert.equal(sha256(code), proof.wasmHash);
    for (const [i, tx] of receipts.entries()) {
      assert.equal(tx.status, "SUCCESS", calls[i].hash + ": " + tx.status);
      assert.equal(tx.txHash, calls[i].hash);
      const operations = tx.envelopeXdr.v1.tx.operations;
      assert.equal(operations.length, 1);
      const call = operations[0].body.value.hostFunction.value;
      assert.equal(Address.fromScAddress(call.contractAddress).toString(), proof.contract);
      assert.equal(scValToNative(call.args[0]), proof.holder);
      assert.equal(call.functionName.toString() + " " + scValToNative(call.args[1]), calls[i].step);
    }
  }
  console.log(hybrid ? "hTEST" : "bTEST", proof.contract, server ? "RPC calls and proof verified" : "offline proof checked");
}

await Promise.all([check(false), check(true)]);
