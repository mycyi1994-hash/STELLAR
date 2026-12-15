// Independent verification of the optional factory bound to the two-of-three guard.
// The operators used in the proof no longer sign. No freshness assumption is made now.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rpc, Networks, scValToNative, Address } from "@stellar/stellar-sdk";
import { client } from "./stellar.mjs";
import d from "../deployments/testnet.json" with { type: "json" };
import f from "../deployments/threshold-factory.json" with { type: "json" };
import v from "../deployments/threshold-vault.json" with { type: "json" };
import q from "../deployments/quorum-live.json" with { type: "json" };
import deployed from "../deployments/factory-testnet.json" with { type: "json" };
import plan from "../docs/factory-example.json" with { type: "json" };
assert.equal(d.passphrase, Networks.TESTNET);
assert.ok([v, f, q].every((x) => x.network === "testnet"));
assert.equal(f.guard, q.contracts.guard);
assert.notEqual(f.guard, deployed.guard);
assert.notEqual(f.factory, deployed.factory);
assert.equal(f.usd, d.contracts.usd);
assert.equal(f.vaultHash, deployed.vaultHash);
assert.equal(f.factoryHash, deployed.factoryHash);
assert.equal(q.scripted, false);
assert.equal(v.symbol, plan.symbol);
assert.equal(q.phases[1].verdict.reason, 0);
for (const name of ["index", "check"]) {
  const a = q.phases[0].feeds[name],
    b = q.phases[1].feeds[name];
  assert.equal(a.participants, 7);
  assert.equal(b.participants, 3);
  assert.ok(b.confirmedAt > a.confirmedAt);
  assert.equal(a.lastSeen[2], b.lastSeen[2]);
}
console.log(
  "Live-source testnet run, two signers after failover. Pinned factory manifest and vault template match.",
);
if (process.argv.includes("--rpc")) {
  const server = new rpc.Server(d.rpcUrl, { timeout: 30000 });
  const code = async (id, digest) =>
    assert.equal(
      createHash("sha256")
        .update(await server.getContractWasmByContractId(id))
        .digest("hex"),
      digest,
    );
  const [factory, vault, guard, tx] = await Promise.all([
    client(d, f.factory),
    client(d, v.vault),
    client(d, f.guard),
    server.getTransaction(v.createTx),
    code(f.factory, f.factoryHash),
    code(v.vault, f.vaultHash),
  ]);
  const [cfg, reg, vc, weights, policy, lp, g] = await Promise.all([
    factory.config(),
    factory.lookup({ creator: v.creator, symbol: v.symbol }),
    vault.config(),
    vault.target_weights(),
    vault.risk_info(),
    vault.lp_balance({ who: v.creator }),
    guard.config(),
  ]);
  assert.equal(reg.result, v.vault);
  assert.equal(cfg.result.guard, f.guard);
  assert.equal(Buffer.from(cfg.result.vault_hash).toString("hex"), f.vaultHash);
  assert.equal(cfg.result.usd, f.usd);
  assert.equal(vc.result.guard, f.guard);
  assert.equal(vc.result.admin, v.creator);
  assert.equal(vc.result.usd, f.usd);
  assert.deepEqual(vc.result.components, plan.components);
  assert.deepEqual(weights.result, plan.weights_bps);
  assert.equal(policy.result.enabled, true);
  assert.equal(lp.result, BigInt(plan.seed_usdc) * 10_000_000n);
  assert.equal(g.result.primary, q.contracts.indexRelay);
  assert.equal(g.result.check, q.contracts.checkRelay);
  assert.equal(g.result.clock, q.contracts.clock);
  if (tx.status === "NOT_FOUND")
    console.log("Receipt outside RPC history. Only current contract state and code were verified.");
  else {
    assert.equal(tx.status, "SUCCESS");
    assert.equal(scValToNative(tx.returnValue), v.vault);
    const ops = tx.envelopeXdr.v1.tx.operations;
    assert.equal(ops.length, 1);
    const op = ops[0].body.value.hostFunction.value;
    assert.equal(Address.fromScAddress(op.contractAddress).toString(), f.factory);
    assert.equal(op.functionName.toString(), "create");
    const [creator, spec, seed] = op.args.map((a) => scValToNative(a));
    assert.equal(creator, v.creator);
    assert.equal(seed, BigInt(plan.seed_usdc) * 10000000n);
    assert.equal(spec.symbol, plan.symbol);
    assert.deepEqual(spec.weights_bps, plan.weights_bps);
    console.log("Launch verified on ledger", tx.ledger);
  }
  console.log("Pool, guard, signer relays, code and liquidity verified.");
}
