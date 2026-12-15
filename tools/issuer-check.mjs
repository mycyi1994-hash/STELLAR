// Every write in issuer.mjs targets a fresh test account. This command is read-only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Address, StrKey, contract, rpc, scValToNative } from "@stellar/stellar-sdk";
import { legs, passphrase, rpcUrl } from "./issuer-adapter.mjs";
import registry from "../deployments/issuer-registry.json" with { type: "json" };
import original from "../deployments/issuer-testnet.json" with { type: "json" };

const args = process.argv.slice(2);
const proof = args[0] && !args[0].startsWith("-") ? JSON.parse(readFileSync(args.shift(), "utf8")) : original;
if (args.length > 1 || (args.length === 1 && args[0] !== "--rpc"))
  throw Error("Use node tools/issuer-check.mjs [proof.json] [--rpc]");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const wasm = new URL("../target/wasm32v1-none/release/orbit7_backing.wasm", import.meta.url);
const recipe = legs(registry);
assert.equal(proof.network, "testnet");
assert.equal(StrKey.isValidContract(proof.contract), true);
assert.equal(StrKey.isValidEd25519PublicKey(proof.holder), true);
assert.equal(proof.wasmHash, registry.basketWasmHash);
if (existsSync(wasm)) assert.equal(digest(readFileSync(wasm)), proof.wasmHash);
assert.deepEqual(
  proof.assets,
  registry.assets.map(({ code, issuer, token, units, decimals, kind, synthetic }) => ({
    code,
    issuer,
    token,
    units,
    decimals,
    kind,
    synthetic,
  })),
);
const calls = proof.transactions.slice(-3);
assert.deepEqual(
  calls.map((t) => t.step),
  ["issue 8", "redeem 3", "redeem 5"],
);
assert.equal(new Set(calls.map((t) => t.hash)).size, 3);
for (const t of proof.transactions) assert.match(t.hash, /^[a-f0-9]{64}$/);
assert.deepEqual(
  proof.checks.map((c) => c.remaining),
  ["8", "5", "0"],
);
assert.equal(proof.openingCash, "50000000");
assert.deepEqual(proof.policy, proof.checks[0].policy);
for (const c of proof.checks) {
  assert.equal(c.reserves.length, recipe.length);
  assert.equal(c.policy.length, recipe.length);
  assert.equal(BigInt(c.cash), BigInt(proof.openingCash) - BigInt(c.remaining) * recipe[0].units);
  for (const [i, r] of c.reserves.entries()) {
    assert.deepEqual(r.leg, { ...recipe[i], units: recipe[i].units.toString() });
    assert.equal(r.held, r.required);
    assert.equal(BigInt(r.required), BigInt(c.remaining) * recipe[i].units);
    assert.equal(c.policy[i].code, registry.assets[i].code);
    assert.equal(c.policy[i].issuerActive, true);
    assert.equal(c.policy[i].authorized, true);
  }
}
console.log("Testnet asset identities, balances and recorded reserve snapshots match");
if (args.includes("--rpc")) {
  const server = new rpc.Server(rpcUrl, { timeout: 30000 });
  const [implementation, basket, ...transactions] = await Promise.all([
    server.getContractWasmByContractId(proof.contract),
    contract.Client.from({ contractId: proof.contract, server, rpcUrl, networkPassphrase: passphrase }),
    ...calls.map((t) => server.getTransaction(t.hash)),
  ]);
  assert.equal(digest(implementation), proof.wasmHash);
  assert.deepEqual((await basket.legs()).result, recipe);
  let last = 0;
  for (const [i, tx] of transactions.entries()) {
    assert.equal(tx.status, "SUCCESS", calls[i].hash + " returned " + tx.status + " (check RPC retention)");
    assert.equal(tx.txHash, calls[i].hash);
    assert.ok(tx.ledger > last);
    last = tx.ledger;
    const operations = tx.envelopeXdr.v1.tx.operations;
    assert.equal(operations.length, 1);
    const call = operations[0].body.value.hostFunction.value;
    assert.equal(Address.fromScAddress(call.contractAddress).toString(), proof.contract);
    assert.equal(call.args.length, 2);
    assert.equal(scValToNative(call.args[0]), proof.holder);
    assert.equal(call.functionName.toString() + " " + scValToNative(call.args[1]), calls[i].step);
    const lots = scValToNative(call.args[1]);
    const issuance = i === 0;
    const [from, to] = issuance ? [proof.holder, proof.contract] : [proof.contract, proof.holder];
    const events = tx.events.contractEventsXdr.flat().map((e) => ({
      id: StrKey.encodeContract(e.contractId.toBytes()),
      topics: e.body.value.topics.map((v) => scValToNative(v)),
      data: scValToNative(e.body.value.data),
    }));
    for (const [index, leg] of recipe.entries()) {
      const asset = proof.assets[index];
      const name = asset.kind === "native" ? "native" : asset.code + ":" + asset.issuer;
      assert.deepEqual(
        events.filter((e) => e.id === leg.token),
        [{ id: leg.token, topics: ["transfer", from, to, name], data: lots * leg.units }],
      );
    }
    const basketEvents = events.filter((e) => e.id === proof.contract);
    assert.deepEqual(
      basketEvents.map((e) => e.topics),
      [
        [issuance ? "mint" : "burn", proof.holder],
        ["basket", proof.holder],
      ],
    );
    assert.deepEqual(
      basketEvents.map((e) => e.data),
      [lots, [issuance, lots]],
    );
    console.log(calls[i].step, "and both token transfers verified on ledger", last);
  }
}
