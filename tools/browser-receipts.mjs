// Recheck both browser round trips, including smart-contract authorization paths.
// Reads only. Testnet transaction history is retained for a limited time.
import assert from "node:assert/strict";
import { rpc, StrKey, scValToNative } from "@stellar/stellar-sdk";
import record from "../deployments/basket-browser-testnet.json" with { type: "json" };
import proof from "../deployments/issuer-testnet.json" with { type: "json" };
import { rpcUrl, legs } from "./issuer-adapter.mjs";
assert.equal(record.network, "testnet");
const server = new rpc.Server(rpcUrl, { timeout: 30000 });
const recipe = legs();
for (const type of ["testKey", "virtualPasskey"]) {
  const receipts = await Promise.all(record[type].map((h) => server.getTransaction(h)));
  let holder;
  assert.equal(receipts.length, 2);
  assert.ok(receipts[1].ledger > receipts[0].ledger);
  for (const [i, r] of receipts.entries()) {
    assert.equal(r.status, "SUCCESS");
    assert.equal(r.txHash, record[type][i]);
    const events = r.events.contractEventsXdr
      .flat()
      .filter((e) => e.contractId)
      .map((e) => ({
        address: StrKey.encodeContract(e.contractId.toBytes()),
        topics: e.body.value.topics.map((x) => scValToNative(x)),
        data: scValToNative(e.body.value.data),
      }));
    const basket = events.filter((e) => e.address === proof.contract);
    const issue = i === 0,
      lots = BigInt(record.lots);
    const address = basket.find((e) => e.topics[0] === "basket")?.topics[1];
    assert.ok(type === "testKey" ? StrKey.isValidEd25519PublicKey(address) : StrKey.isValidContract(address));
    if (!i) holder = address;
    assert.equal(address, holder);
    assert.deepEqual(
      basket.map((e) => e.topics),
      [
        [issue ? "mint" : "burn", holder],
        ["basket", holder],
      ],
    );
    assert.deepEqual(
      basket.map((e) => e.data),
      [lots, [issue, lots]],
    );
    for (const leg of recipe) {
      const [from, to] = issue ? [holder, proof.contract] : [proof.contract, holder];
      const matches = events.filter(
        (e) => e.address === leg.token && e.topics[0] === "transfer" && e.topics[1] === from && e.topics[2] === to,
      );
      assert.equal(matches.length, 1);
      assert.equal(matches[0].data, lots * leg.units);
    }
    console.log(type, issue ? "issue" : "redeem", record.lots, "receipts verified on ledger", r.ledger);
  }
}
