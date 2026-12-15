// Validate the isolated keeper exercise against a public testnet RPC. No keys or writes.
import assert from "node:assert/strict";
import { Address, Networks, TransactionBuilder, scValToNative } from "@stellar/stellar-sdk";
import { checkFactory, dependencies, inspect } from "./keeper.mjs";
import receipt from "../deployments/keeper-testnet.json" with { type: "json" };
import factory from "../deployments/factory-testnet.json" with { type: "json" };

assert.equal(receipt.network, "testnet");
assert.equal(receipt.factory, factory.factory);
assert.notEqual(receipt.creator, receipt.signer);
assert.equal(receipt.settledCount, 1);
assert.ok(BigInt(receipt.shares) > 0n);
const deps = dependencies();
const f = await checkFactory(deps);
const verified = await inspect(deps, f, receipt.vault);
const vault = await deps.get(receipt.vault);
assert.equal(verified.symbol, receipt.symbol);
const [config, holding] = await Promise.all([vault.config(), vault.balance({ id: receipt.creator })]);
assert.equal(config.result.admin, receipt.creator);
assert.equal(holding.result, BigInt(receipt.shares));
console.log("Factory, registry, policy, keeper target and test holder balance verified.");
const expected = [
  [receipt.createTx, receipt.creator, receipt.factory, "create"],
  [receipt.orderTx, receipt.creator, receipt.vault, "place_buy"],
  [receipt.settleTx, receipt.signer, receipt.vault, "settle"],
];
const txs = await Promise.all(expected.map(([id]) => deps.server.getTransaction(id)));
for (const [i, r] of txs.entries()) {
  const [id, signer, target, method] = expected[i];
  assert.equal(r.status, "SUCCESS", method + " record no longer available or not successful");
  assert.equal(r.txHash, id);
  const tx = TransactionBuilder.fromXDR(r.envelopeXdr.toXDR("base64"), Networks.TESTNET);
  assert.equal(tx.source, signer);
  assert.equal(tx.operations.length, 1);
  const call = r.envelopeXdr.v1.tx.operations[0].body.value.hostFunction.value;
  assert.equal(Address.fromScAddress(call.contractAddress).toString(), target);
  assert.equal(call.functionName.toString(), method);
  const args = call.args.map((x) => scValToNative(x));
  if (i === 0) {
    assert.equal(scValToNative(r.returnValue), receipt.vault);
    assert.equal(args[0], receipt.creator);
    assert.equal(args[1].symbol, receipt.symbol);
    assert.deepEqual(args[1].weights_bps, [6000, 4000]);
    assert.deepEqual(args[1].components, ["AAPL", "MSFT"]);
    assert.equal(args[2], 1000000000n);
    assert.equal(Number(r.createdAt) + Number(args[1].rebalance_interval), receipt.nextRebalance);
  }
  if (i === 1) assert.deepEqual(args, [receipt.creator, 250000000n]);
  if (i === 2) {
    assert.deepEqual(args, [5]);
    assert.equal(Number(tx.fee), receipt.feeStroops);
    assert.equal(scValToNative(r.returnValue), 1);
    assert.ok(Number(r.createdAt) - Number(txs[1].createdAt) >= 20);
  }
  console.log(method, id, "verified");
}
const { events } = await deps.server.getEvents({
  startLedger: txs[2].ledger,
  endLedger: txs[2].ledger + 1,
  filters: [{ type: "contract", contractIds: [receipt.vault] }],
});
const fills = events.filter((e) => e.txHash === receipt.settleTx && scValToNative(e.topic[0]) === "fill");
assert.equal(fills.length, 1);
assert.equal(scValToNative(fills[0].topic[1]), receipt.creator);
const [buy, usd, shares, fee] = scValToNative(fills[0].value);
assert.equal(buy, true);
assert.equal(usd, 250000000n);
assert.equal(shares, BigInt(receipt.shares));
assert.equal(fee, 500000n);
console.log("Settlement fill matched the test buyer, shares and fee.");
