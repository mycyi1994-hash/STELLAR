// The whole user flow against the live testnet deployment, with a brand-new account:
// fund it (Friendbot), buy $1,000 of Circle's testnet USDC on the Stellar DEX with that test XLM,
// buy $100 of the index, wait for the fill at the next confirmed price, then sell it all back.
// Prints a link for every transaction. Needs no key.
//
//   node demo.mjs
//
// The vault fills orders only while the market is open and both price sources agree. When it
// cannot fill, the demo says why, cancels the order (your dollars come back) and exits.
import { Keypair } from "@stellar/stellar-sdk";
import { buyUsdc, client, deployment, explorer, friendbot, send } from "./stellar.mjs";

const d = deployment();
const D = 10_000_000; // 7 decimals
const BLOCKED = { 4: "the market is closed", 5: "a price is stale (is the relayer running?)", 9: "no two price sources agree" };
const STATE = ["open", "weekend", "holiday", "early close", "outside 2026-2035"];
const usd = (x) => `$${(Number(x) / D).toFixed(2)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (s) => console.log(`\n> ${s}`);

const kp = Keypair.random();
step(`new account ${kp.publicKey()}`);
await friendbot(kp.publicKey());
console.log("  funded with 10,000 test XLM (Friendbot)");

const me = kp.publicKey();
const dollars = await client(d, d.contracts.usd, kp.secret());
const vault = await client(d, d.contracts.vault, kp.secret());

step("buy $1,000 of testnet USDC on the Stellar DEX with test XLM");
console.log(`  ${explorer(await buyUsdc(d, kp, 1000))}`);
console.log(`  balance ${usd((await dollars.balance({ id: me })).result)} USDC`);

const n = (await vault.nav_info()).result;
step(`index now: $${(Number(n.nav) / 1e8).toFixed(2)} per sMAG7, market ${STATE[n.state] ?? n.state}`);
console.log(`  largest gap between a stock's two agreeing sources: ${(n.max_gap_bps / 100).toFixed(2)}%`);
console.log(`  ${n.tradable ? "orders fill at the next confirmed price" : `orders wait: ${n.live ? "the vault is paused" : BLOCKED[n.blocked_by]}`}`);

const myLastFill = async () => (await vault.recent_fills()).result.find((f) => f.user === me); // newest first

/** Place an order and wait up to `secs` for it to fill; cancel it if it does not. */
async function trade(place, label, secs = 120) {
  step(label);
  const before = await myLastFill();
  console.log(`  placed ${explorer(await send(place))}`);
  const until = Date.now() + secs * 1000;
  while (Date.now() < until) {
    await sleep(4000);
    // Anyone may settle: once this order's price has arrived, fill it instead of waiting for the relayer.
    if ((await vault.order_ready({ user: me })).result) {
      const s = await vault.settle({ max: 10 });
      if (s.result > 0) await send(s).catch(() => {}); // the relayer may have been first
    }
    if (!(await vault.order({ user: me })).result) {
      const fill = await myLastFill();
      if (!fill || fill.at === before?.at) {
        console.log("\n  refunded instead of filled: a pool limit stopped it (see the Refunded event)");
        return false;
      }
      console.log(`\n  filled at NAV ${(Number(fill.nav) / 1e8).toFixed(4)}: ${usd(fill.usd)} <-> ${(Number(fill.shares) / D).toFixed(4)} sMAG7`);
      return true;
    }
    process.stdout.write(".");
  }
  const why = (await vault.nav_info()).result;
  console.log(`\n  not filled after ${secs}s: ${why.tradable ? "no confirmed price yet (is the relayer running?)" : BLOCKED[why.blocked_by] ?? "the vault is paused"}`);
  if (why.next_open) console.log(`  the market next opens ${new Date(Number(why.next_open) * 1000).toISOString()}`);
  console.log(`  cancelled, dollars returned ${explorer(await send(await vault.cancel({ user: me })))}`);
  return false;
}

if (await trade(await vault.place_buy({ user: me, usd_in: BigInt(100 * D) }), "buy $100 of the index")) {
  const shares = (await vault.balance({ id: me })).result;
  console.log(`  you hold ${(Number(shares) / D).toFixed(4)} sMAG7`);
  await trade(await vault.place_sell({ user: me, shares }), "sell it all back");
}
console.log(`\n  final balance ${usd((await dollars.balance({ id: me })).result)} USDC (fees: 0.30% each way)`);
