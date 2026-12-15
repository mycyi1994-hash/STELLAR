// Verify the saved script receipts against Stellar testnet while RPC history is retained.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Address, Networks, contract, rpc, scValToNative } from "@stellar/stellar-sdk";
import { signersFrom } from "./quorum.mjs";

const p = JSON.parse(readFileSync(new URL("../deployments/quorum-proof.json", import.meta.url)));
const rpcUrl = "https://soroban-testnet.stellar.org";
const server = new rpc.Server(rpcUrl);
assert.equal(p.network, "testnet");
assert.equal(p.scripted, true);
signersFrom(p.signers.join());
for (const [k, feed] of Object.entries(p.feeds)) {
  const id = p.contracts[k + "Relay"];
  assert.equal(feed.participants, 3);
  assert.equal(feed.transactions.length, 2);
  const client = await contract.Client.from({ contractId: id, server, rpcUrl, networkPassphrase: Networks.TESTNET });
  const [wasm, first, second, config, health] = await Promise.all([
    server.getContractWasmByContractId(id), ...feed.transactions.map(hash => server.getTransaction(hash)),
    client.config(), client.health(),
  ]);
  assert.equal(createHash("sha256").update(wasm).digest("hex"), p.wasm.quorum);
  assert.deepEqual(config.result.signers, p.signers);
  assert.equal(config.result.source, "Scripted test: " + k + "Relay");
  assert.equal(health.result.participants, feed.participants);
  assert.equal(health.result.last_seen[2], 0n);
  assert.equal(Number(health.result.confirmed_at), feed.confirmedAt);
  const voters = new Set();
  const votes = [];
  for (const [i, tx] of [first, second].entries()) {
    assert.equal(tx.status, "SUCCESS");
    assert.equal(tx.txHash, feed.transactions[i]);
    const operations = tx.envelopeXdr.v1.tx.operations;
    assert.equal(operations.length, 1);
    const invocation = operations[0].body.value.hostFunction.value;
    assert.equal(Address.fromScAddress(invocation.contractAddress).toString(), id);
    assert.equal(invocation.functionName.toString(), "post");
    const [signer, at, snapshot] = invocation.args.map(arg => scValToNative(arg));
    assert.equal(Number(at), feed.confirmedAt);
    voters.add(signer);
    votes.push(snapshot);
    assert.equal(scValToNative(tx.returnValue), i === 1);
  }
  assert.deepEqual(voters, new Set(p.signers.slice(0, 2)));
  assert.deepEqual(votes[0], votes[1]);
  console.log(k, "validated two distinct authenticated votes and quorum result");
}
