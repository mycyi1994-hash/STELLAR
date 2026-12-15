// Create an isolated weighted testnet vault and one buy. A separate account settles via the real keeper.
// Two fresh disposable keys. The CLI has no path to trigger this without --send.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { blank, checkFactory, dependencies, tick } from "./keeper.mjs";
import { client, buyUsdc, friendbot } from "./stellar.mjs";
import factory from "../deployments/factory-testnet.json" with { type: "json" };
import market from "../deployments/testnet.json" with { type: "json" };

if (process.argv.length !== 3 || process.argv[2] !== "--send") {
  console.log("node tools/keeper-proof.mjs --send    # isolated testnet only. Requires live guard prices.");
  process.exit(0);
}
const deps = dependencies();
assert.equal(market.passphrase, Networks.TESTNET);
await checkFactory(deps);
const holder = Keypair.random(),
  payer = Keypair.random();
const creator = holder.publicKey();
const spec = {
  symbol: "sTICK",
  components: ["AAPL", "MSFT"],
  weights_bps: [6000, 4000],
  fee_bps: 20,
  rebalance_interval: 86400n,
};
const guard = await deps.get(factory.guard);
assert.equal((await guard.verdict({ assets: spec.components })).result.reason, 0, "Prices are on hold");
const receipt = {
  network: "testnet",
  factory: factory.factory,
  creator,
  signer: payer.publicKey(),
  symbol: spec.symbol,
};
const trace = (key, value) => {
  receipt[key] = value;
  console.log(key, value);
};
async function submit(name, tx) {
  const res = await tx.signAndSend();
  assert.equal(res.getTransactionResponse?.status, "SUCCESS");
  trace(name, res.sendTransactionResponse.hash);
  return res.result;
}
console.log("Two new accounts", creator, payer.publicKey());
await Promise.all([friendbot(creator), friendbot(payer.publicKey())]);
trace("fundTx", await buyUsdc(market, holder, 125));
const creatorClient = await client(market, factory.factory, holder.secret());
trace("vault", await submit("createTx", await creatorClient.create({ creator, spec, seed: 1000000000n })));
const v = await client(market, receipt.vault, holder.secret());
await submit("orderTx", await v.place_buy({ user: creator, usd_in: 250000000n }));
const state = blank(),
  allowed = [receipt.vault];
const deadline = Date.now() + 5 * 60 * 1000;
while (Date.now() < deadline) {
  // A newly allocated vault is the only allowed write target. Wait for the first confirmed price.
  const report = await tick(deps, { state, allowed, signer: payer });
  console.log(JSON.stringify(report));
  assert.ok(state.registry.includes(receipt.vault), "No matching creation event in RPC history");
  if (state.history.length) {
    const settled = state.history.at(-1);
    assert.equal(settled.status, "SUCCESS");
    assert.equal(settled.id, receipt.vault);
    assert.equal(settled.action, "settle");
    assert.equal(settled.result, "1");
    trace("settleTx", settled.hash);
    trace("settledCount", Number(settled.result));
    trace("feeStroops", settled.fee);
    const [shares, order, after] = await Promise.all([
      v.balance({ id: creator }),
      v.order({ user: creator }),
      tick(deps, { state, allowed }),
    ]);
    assert.ok(shares.result > 0n);
    assert.equal(order.result ?? null, null);
    assert.equal(after.results[0].action, "idle");
    trace("shares", String(shares.result));
    trace("nextRebalance", after.results[0].next);
    trace("observedAt", new Date().toISOString());
    writeFileSync(
      new URL("../deployments/keeper-testnet.json", import.meta.url),
      JSON.stringify(receipt, null, 2) + "\n",
    );
    console.log("A testnet buy settled and a second pass did not submit again");
    break;
  }
  if (report.results.some((r) => r.error)) console.log("Retrying after a fresh ledger read");
  await wait(4_000);
}
assert.ok(receipt.settleTx, "No settlement before timeout");
