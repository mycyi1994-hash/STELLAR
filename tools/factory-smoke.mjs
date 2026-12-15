// Round trip in the example vault. Runs only on Stellar testnet using a fresh disposable key.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { buyUsdc, client, deployment, explorer, friendbot, send } from "./stellar.mjs";
import sample from "../deployments/factory-example-testnet.json" with { type: "json" };

if (process.argv.length !== 3 || process.argv[2] !== "--send") {
  console.log(
    "node tools/factory-smoke.mjs --send  # buys and sells 25 test USDC of sAI using a fresh account",
  );
  process.exit(0);
}
const net = deployment();
assert.equal(net.passphrase, Networks.TESTNET);
await import("./factory-verify.mjs");
const kp = Keypair.random();
const user = kp.publicKey();
const seed = 25;
const unit = 10_000_000n;
const receipt = { user, vault: sample.vault, symbol: sample.symbol, testnet: true, seed };
const trace = (name, tx) => {
  receipt[name] = tx;
  console.log(name, explorer(tx));
};

console.log("Disposable test user", user);
await friendbot(user);
const [vault, dollars] = await Promise.all([
  client(net, sample.vault, kp.secret()),
  client(net, net.contracts.usd),
]);
const balances = async () => {
  const [cash, shares, risk] = await Promise.all([
    dollars.balance({ id: user }),
    vault.balance({ id: user }),
    vault.risk_info(),
  ]);
  return {
    cash: cash.result,
    shares: shares.result,
    buyFeeBps: risk.result.buy_fee_bps,
    sellFeeBps: risk.result.sell_fee_bps,
    reserve: risk.result.reserve_usd,
  };
};
if (!(await vault.nav_info()).result.tradable) throw new Error("Wait for live prices before starting");
trace("fund", await buyUsdc(net, kp, seed));
receipt.before = await balances();
assert.equal(receipt.before.cash, BigInt(seed) * unit);
assert.equal(receipt.before.shares, 0n);

async function trade(name, tx) {
  trace(name, await send(tx));
  const until = Date.now() + 180_000;
  while (Date.now() < until) {
    const order = (await vault.order({ user })).result;
    if (!order) return;
    if ((await vault.order_ready({ user })).result) {
      const s = await vault.settle({ max: 10 });
      if (s.result > 0) trace(name + "Settle", await send(s));
    } else {
      await sleep(5000);
    }
  }
  if ((await vault.order({ user })).result && !(await vault.order_ready({ user })).result)
    trace("cancel", await send(await vault.cancel({ user })));
  throw new Error("Timeout waiting for a fresh price");
}

await trade("buy", await vault.place_buy({ user, usd_in: receipt.before.cash }));
receipt.holding = await balances();
console.log("After buy", receipt.holding);
assert(receipt.holding.shares > 0n && receipt.holding.cash === 0n);
await trade("sell", await vault.place_sell({ user, shares: receipt.holding.shares }));
receipt.after = await balances();
assert(receipt.after.shares === 0n && receipt.after.cash > 0n);
assert.equal((await vault.order({ user })).result ?? null, null);
console.log(JSON.stringify(receipt, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
